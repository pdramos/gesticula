// GESTICULA! — módulo COMPARTILHADO do recorte (usado pelo tijolo 1 = app.js E pelo
// tijolo 2 = duo.js). Mesma técnica provada no tijolo 1: MediaPipe PoseLandmarker (WASM,
// com segmentação) -> máscara -> shader WebGL que recorta (fundo transparente) + filtro
// Quadrinho + defringe. Modo extra pro WebRTC: compor sobre uma COR-CHAVE opaca (o vídeo
// WebRTC não carrega alfa), pra o receptor fazer chroma-key.
const MP   = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
// SelfieSegmenter: modelo feito SÓ pra recortar pessoa (borda limpa, pega cabelo).
// Antes: PoseLandmarker (achava o ESQUELETO, que a gente nem usava) -> máscara grosseira/batata.
const MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite";

// mantém o nome initPose pros chamadores não mudarem o import; agora devolve um ImageSegmenter.
export async function initPose(){
  const { FilesetResolver, ImageSegmenter } = await import(MP);
  const vision = await FilesetResolver.forVisionTasks(WASM);
  // iPhone/iPad Safari: o delegate GPU EMBARALHA as categorias da máscara (bug google-ai-edge/mediapipe #6142)
  // -> no iOS usar CPU. Em Android/desktop, GPU é mais rápido.
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
  return await ImageSegmenter.createFromOptions(vision, {
    baseOptions:{ modelAssetPath:MODEL, delegate: isIOS ? "CPU" : "GPU" },
    runningMode:"VIDEO", outputConfidenceMasks:true, outputCategoryMask:false });
}

// Segmenta 1 frame e devolve {mask:Uint8Array(0..255, 255=pessoa), mw, mh} — ou null se não veio máscara.
// Centraliza a conversão confiança(float 0..1) -> R8 pro shader não mudar, e FECHA a máscara (sem vazar GPU).
export function grabMask(model, source, ts){
  const res = model.segmentForVideo(source, ts);
  const cm = res.confidenceMasks && res.confidenceMasks[0];
  if(!cm){ if(res.close) res.close(); return null; }
  const f = cm.getAsFloat32Array(), mw = cm.width, mh = cm.height;
  const u = new Uint8Array(mw*mh);
  for(let i=0;i<u.length;i++){ const x=f[i]*255; u[i] = x<0?0 : x>255?255 : x; }
  cm.close();
  return { mask:u, mw, mh };
}

const VERT = `#version 300 es
in vec2 pos; out vec2 uv;
void main(){ uv = vec2((pos.x+1.0)*0.5, 1.0-(pos.y+1.0)*0.5); gl_Position = vec4(pos,0.0,1.0); }`;

const FRAG = `#version 300 es
precision highp float;
in vec2 uv; out vec4 frag;
uniform sampler2D uVideo, uMask, uScene;
uniform int uFilter, uMirror, uKey, uPack, uComposite;
uniform vec2 uMaskTexel;
uniform vec3 uKeyColor, uOutlineCol;
uniform float uOutline;
float mk(vec2 p){ return texture(uMask, p).r; }
// refino GUIADO (bilateral conjunto): a máscara vira uma média ponderada pela SIMILARIDADE DE COR
// no vídeo -> a borda gruda no contorno real (dedo/cabelo) e não vaza pro fundo. c0 = cor do centro.
#define GR 2
float guided(vec2 p, vec3 c0){ vec2 t=uMaskTexel; float sumW=1e-4, sumA=0.0;
  for(int dy=-GR;dy<=GR;dy++) for(int dx=-GR;dx<=GR;dx++){
    vec2 off = vec2(float(dx),float(dy))*t;
    vec3 dc = texture(uVideo, p+off).rgb - c0;
    float w = exp(-dot(dc,dc)*40.0) * exp(-float(dx*dx+dy*dy)*0.18);   // cor parecida E perto
    sumA += mk(p+off)*w; sumW += w; }
  return sumA/sumW; }
void main(){
  vec2 uvv = uv; int packHalf = 0;
  // modo empacotado: metade ESQ (uv.x<0.5) = cor; metade DIR = alpha. Cada metade remapeia p/ a imagem cheia.
  if(uPack==1){ if(uv.x<0.5){ uvv=vec2(uv.x*2.0,uv.y); } else { uvv=vec2((uv.x-0.5)*2.0,uv.y); packHalf=1; } }
  vec2 v = uvv; if(uMirror==1) v.x = 1.0 - v.x;
  vec3 col = texture(uVideo, v).rgb;
  vec3 c0 = col;                       // cor do centro, antes do defringe mexer em col
  float m0 = mk(v);
  float aL=mk(v-vec2(uMaskTexel.x,0.)), aR=mk(v+vec2(uMaskTexel.x,0.));
  float aU=mk(v-vec2(0.,uMaskTexel.y)), aD=mk(v+vec2(0.,uMaskTexel.y));
  // TRIMAP barato: o refino CARO roda SÓ na faixa da borda; miolo (a=1) e fora (a=0) saem de graça (celular).
  float a;
  if(m0 > 0.96){ a = 1.0; }
  else if(m0 < 0.04){ a = 0.0; }
  else {
    vec2 grad = vec2(aR-aL, aD-aU);
    if(length(grad)>0.002){ col = texture(uVideo, v - normalize(grad)*uMaskTexel*4.0).rgb; }   // defringe
    float am = guided(v, c0);                       // guided por cor na resolução CHEIA -> recupera dedo/cabelo
    a = smoothstep(0.42, 0.72, am);                 // erode leve + feather -> anti-serrilhado
  }
  if(uFilter==1){
    col = floor(col*5.0 + 0.5)/5.0;
    float edge = abs(aL-aR)+abs(aU-aD);
    if(edge > 0.15){ col = vec3(0.13,0.11,0.12); a = 1.0; }   // contorno preto do Quadrinho
  }
  if(uComposite==1){
    // compõe a pessoa sobre a CENA (saída OPACA). Cena NÃO espelhada (senão a praia inverte).
    vec3 scene = texture(uScene, uvv).rgb;
    vec3 outc = mix(scene, col, a);
    float rim = clamp(a*(1.0-a)*4.0, 0.0, 1.0);     // pico na borda (a~0.5)
    outc = mix(outc, scene, rim*0.12);              // light wrapping SUAVE (0.30 lavava a borda em movimento)
    float near = max(max(aL,aR),max(aU,aD));        // sinal de máscara a 1px (barato) -> gate do contorno
    if(uOutline > 0.001 && a < 0.7 && near > 0.02){ // CONTORNO fino (tinta) só na faixa da borda
      float dmax=0.0; vec2 t2=uMaskTexel*1.6;
      for(int i=0;i<8;i++){ float an=float(i)*0.7853982; dmax=max(dmax, mk(v+vec2(cos(an),sin(an))*t2)); }
      float ring = smoothstep(0.35,0.75,dmax)*(1.0-a);
      outc = mix(outc, uOutlineCol, ring*uOutline);
    }
    frag = vec4(outc, 1.0);
  }
  else if(uPack==1){ frag = (packHalf==0) ? vec4(col*a, 1.0) : vec4(a,a,a,1.0); }
  else if(uKey==1){ float ah = smoothstep(0.35, 0.70, a); frag = vec4(mix(uKeyColor, col, ah), 1.0); }
  else            frag = vec4(col, a);                        // transparente (tijolo 1)
}`;

// classe que embrulha um canvas + o shader do recorte. render() devolve ms do GL.
export class RecorteGL {
  constructor(canvas){
    const gl = this.gl = canvas.getContext("webgl2", { alpha:true, premultipliedAlpha:false, antialias:true });
    if(!gl) throw new Error("sem WebGL2");
    this.canvas = canvas;
    const sh = (t,s)=>{ const o=gl.createShader(t); gl.shaderSource(o,s); gl.compileShader(o);
      if(!gl.getShaderParameter(o,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const p = this.prog = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER,VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER,FRAG));
    gl.bindAttribLocation(p,0,"pos"); gl.linkProgram(p);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    this.u = {}; for(const n of ["uVideo","uMask","uScene","uFilter","uMirror","uMaskTexel","uKey","uKeyColor","uPack","uComposite","uOutline","uOutlineCol"]) this.u[n]=gl.getUniformLocation(p,n);
    this.texV=gl.createTexture(); this.texM=gl.createTexture(); this.texS=gl.createTexture();
    for(const t of [this.texV,this.texM,this.texS]){ gl.bindTexture(gl.TEXTURE_2D,t);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR); }
    gl.uniform1i(this.u.uVideo,0); gl.uniform1i(this.u.uMask,1); gl.uniform1i(this.u.uScene,2);
  }
  // source: video/img/canvas; maskArr: Uint8Array mono (mw*mh). opts: {filter,mirror,keyColor:[r,g,b]|null,pack}
  // pack:true -> saída 2W×H empacotada (esq=cor pré-mult, dir=alpha) p/ o vídeo carregar transparência sem chroma.
  render(source, maskArr, mw, mh, opts={}){
    const gl=this.gl, w=source.videoWidth||source.width, h=source.videoHeight||source.height;
    const pack=opts.pack?1:0, cw=pack?w*2:w;
    if(this.canvas.width!==cw||this.canvas.height!==h){ this.canvas.width=cw; this.canvas.height=h; }
    gl.viewport(0,0,cw,h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.texV);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this.texM);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,mw,mh,0,gl.RED,gl.UNSIGNED_BYTE,maskArr);
    gl.uniform1i(this.u.uFilter,opts.filter?1:0); gl.uniform1i(this.u.uMirror,opts.mirror?1:0);
    gl.uniform1i(this.u.uPack,pack);
    gl.uniform2f(this.u.uMaskTexel,1/mw,1/mh);
    const k=opts.keyColor; gl.uniform1i(this.u.uKey,k?1:0);
    gl.uniform3f(this.u.uKeyColor, k?k[0]:0, k?k[1]:0, k?k[2]:0);
    // composição na cena (Opção A no shader) + contorno de figurinha
    const comp = opts.scene ? 1 : 0; gl.uniform1i(this.u.uComposite, comp);
    if(comp){ gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,this.texS); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,opts.scene); }
    const oc=opts.outlineCol; gl.uniform1f(this.u.uOutline, opts.outline||0);
    gl.uniform3f(this.u.uOutlineCol, oc?oc[0]:1, oc?oc[1]:1, oc?oc[2]:1);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    const t0=performance.now(); gl.drawArrays(gl.TRIANGLES,0,3); gl.finish();
    return performance.now()-t0;
  }
}

// figura sintética (ninguém real) + máscara casada — pra provar o recorte/cano SEM câmera.
export function makeSyntheticFrame(){
  const W=960,H=540, c=document.createElement("canvas"); c.width=W; c.height=H; const x=c.getContext("2d");
  x.fillStyle="#d8cfc0"; x.fillRect(0,0,W,H);                                   // fundo claro (vai fora)
  x.fillStyle="#2a7f7f"; x.fillRect(W*0.34,H*0.52,W*0.32,H*0.5);
  x.fillStyle="#e6b58f"; x.beginPath(); x.ellipse(W*0.5,H*0.34,74,92,0,0,7); x.fill();
  x.fillStyle="#5a3a2a"; x.beginPath(); x.ellipse(W*0.5,H*0.27,76,52,0,0,7); x.fill();
  x.fillStyle="#20242e"; x.beginPath(); x.ellipse(W*0.46,H*0.34,7,8,0,0,7); x.ellipse(W*0.54,H*0.34,7,8,0,0,7); x.fill();
  x.strokeStyle="#e6b58f"; x.lineWidth=34; x.lineCap="round"; x.beginPath(); x.moveTo(W*0.4,H*0.62); x.lineTo(W*0.66,H*0.42); x.stroke();
  const mw=256,mh=256, mc=document.createElement("canvas"); mc.width=mw; mc.height=mh; const mx=mc.getContext("2d");
  mx.fillStyle="#000"; mx.fillRect(0,0,mw,mh); mx.fillStyle="#fff";
  mx.fillRect(mw*0.34,mh*0.52,mw*0.32,mh*0.5);
  mx.beginPath(); mx.ellipse(mw*0.5,mh*0.30,0.16*mw,0.20*mh,0,0,7); mx.fill();
  mx.lineWidth=0.07*mw; mx.lineCap="round"; mx.strokeStyle="#fff"; mx.beginPath(); mx.moveTo(mw*0.4,mh*0.62); mx.lineTo(mw*0.66,mh*0.42); mx.stroke();
  const md = mx.getImageData(0,0,mw,mh).data; const arr=new Uint8Array(mw*mh);
  for(let i=0;i<mw*mh;i++) arr[i]=md[i*4];
  return { canvas:c, mask:arr, mw, mh };
}
