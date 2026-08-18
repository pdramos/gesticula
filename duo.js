// GESTICULA! — TIJOLO 2: o recorte de UM navegador aparece em OUTRO via WebRTC.
// Reusa o recorte do tijolo 1 (recorte.js). MÍMICO manda SÓ a pessoa (recorte sobre COR-CHAVE
// magenta, porque vídeo WebRTC não carrega alfa); ADIVINHADOR faz chroma-key e põe a pessoa
// sobre o cenário DELE. Sinalização: BroadcastChannel (2 janelas do MESMO navegador).
import { initPose, grabMask, RecorteGL, makeSyntheticFrame } from "./recorte.js";

const $ = (id)=>document.getElementById(id);
const statusEl=$("status"), perfEl=$("perf"), logEl=$("log"), canvas=$("out"), video=$("vid"), rvid=$("rvid");
const KEY = [1.0, 0.0, 1.0];
const ICE = { iceServers:[] };   // localhost/LAN só precisa de candidatos HOST (sem STUN/TURN)
const MYID = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()));
const bc = new BroadcastChannel("gesticula-duo");
let role=null, pose=null, filter=0, pendingIceM=[], pendingIceA=[];
function status(t){ statusEl.textContent=t; }
let _log=[]; function log(m){ _log.push(m); if(_log.length>8)_log.shift(); logEl.textContent=_log.join("\n"); }
function send(o){ o.from=MYID; o.role=role; bc.postMessage(o); }
setInterval(()=>{ if(role) send({type:"hello"}); }, 1000);   // presença

// ===================== MÍMICO (emissor) =====================
let recPreview, recEmit, emitCanvas, stream, pcM, streaming=false, source=null, mirror=true, testFrame=null, running=false, mAnswered=false, offerTimer=null, offerN=0;
async function beMimico(){
  role="mimico"; $("rolePick").classList.add("hidden"); $("mimicoCtl").classList.remove("hidden");
  recPreview = new RecorteGL(canvas);
  emitCanvas = document.createElement("canvas"); recEmit = new RecorteGL(emitCanvas);
  status("🎭 carregando MediaPipe…"); try{ pose = await initPose(); }catch(e){}
  pcM = new RTCPeerConnection(ICE);
  pcM.onicecandidate = e=> e.candidate && send({type:"ice", candidate:e.candidate.toJSON()});
  pcM.onconnectionstatechange = ()=>{ log("mímico conexão: "+pcM.connectionState);
    if(pcM.connectionState==="connected") status("🎭 CONECTADO ✅ — seu recorte está indo pro adivinhador."); };
  pcM.oniceconnectionstatechange = ()=> log("mímico ICE: "+pcM.iceConnectionState);
  bc.onmessage = async (ev)=>{ const m=ev.data; if(m.from===MYID || m.role!=="adivinhador") return;
    if(m.type==="answer"){ if(!mAnswered && pcM.signalingState==="have-local-offer"){
        try{ await pcM.setRemoteDescription(m.sdp); mAnswered=true; log("mímico: RESPOSTA recebida ✅ (conectando…)");
          for(const c of pendingIceM){ try{ await pcM.addIceCandidate(c); }catch(e){} } pendingIceM=[]; }catch(e){ log("mímico erro answer: "+e.message); } } }
    else if(m.type==="ice"){ if(pcM.remoteDescription){ try{ await pcM.addIceCandidate(m.candidate); }catch(e){} } else pendingIceM.push(m.candidate); }
  };
  status("🎭 MÍMICO pronto — clique 📷 Câmera (ou 🧪 Teste) pra transmitir. (abra a OUTRA janela como 🔍)");
  log("mímico pronto. clique Câmera/Teste.");
}
function startTransmit(){
  if(streaming) return;
  stream = emitCanvas.captureStream(30);
  stream.getTracks().forEach(t=> pcM.addTrack(t, stream));
  streaming = true; log("mímico: transmitindo — mandando oferta a cada 1s até responder…");
  offerTick(); if(!offerTimer) offerTimer=setInterval(offerTick, 1000);
}
async function offerTick(){
  if(!streaming || mAnswered || !pcM) return;
  try{
    if(pcM.signalingState==="stable"){ const o=await pcM.createOffer(); await pcM.setLocalDescription(o); }
    if(pcM.localDescription && pcM.localDescription.type==="offer"){ offerN++; send({type:"offer", sdp:{type:pcM.localDescription.type, sdp:pcM.localDescription.sdp}});
      if(pcM.connectionState!=="connected") status("📡 transmitindo — mandei oferta "+offerN+" (esperando o adivinhador responder…)"); }
  }catch(e){ log("mímico erro offer: "+e.message); }
}
let mFps={t:0,n:0};
function mimicoLoop(){
  if(!running || role!=="mimico") return;
  let mask,mw,mh,src;
  try{
    if(source==="cam"){ if(video.readyState<2){ requestAnimationFrame(mimicoLoop); return; }
      const g=grabMask(pose, video, performance.now());
      if(!g){ requestAnimationFrame(mimicoLoop); return; }
      mask=g.mask; mw=g.mw; mh=g.mh; src=video;
    } else { mask=testFrame.mask; mw=testFrame.mw; mh=testFrame.mh; src=testFrame.canvas; }
    recPreview.render(src, mask, mw, mh, {filter, mirror, keyColor:null});
    recEmit.render(src, mask, mw, mh, {filter, mirror, keyColor:KEY});
  }catch(e){ log("erro no mímico: "+e.message); running=false; return; }
  mFps.n++; const now=performance.now(); if(now-mFps.t>1000){ perfEl.textContent=`enviando ~${Math.round(mFps.n*1000/(now-mFps.t))} fps · conexão ${pcM?pcM.connectionState:"-"}`; mFps.t=now; mFps.n=0; }
  requestAnimationFrame(mimicoLoop);
}
async function startCam(){ if(!pose){ status("MediaPipe carregando…"); return; }
  try{ const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:960,height:540},audio:false});
    video.srcObject=s; await video.play(); source="cam"; mirror=true; running=true; startTransmit(); mimicoLoop();
  }catch(e){ status("câmera não abriu: "+e.message+" (aceite a permissão)"); log("câmera falhou: "+e.message); } }
function testMimico(){ testFrame=makeSyntheticFrame(); source="test"; mirror=false; running=true; startTransmit(); mimicoLoop(); }

// ===================== ADIVINHADOR (receptor) =====================
let pcA, chroma, mimicoPresent=false;
function beAdivinhador(){
  role="adivinhador"; $("rolePick").classList.add("hidden"); $("cenaCtl").classList.remove("hidden");
  chroma = new ChromaGL(canvas);
  pcA = new RTCPeerConnection(ICE);
  pcA.ontrack = (e)=>{ rvid.srcObject=e.streams[0]; rvid.play().catch(()=>{}); chromaLoop(); log("adiv: TRACK de vídeo recebida ✅"); status("🔍 recebendo vídeo do mímico… ✅"); };
  pcA.onicecandidate = e=> e.candidate && send({type:"ice", candidate:e.candidate.toJSON()});
  pcA.onconnectionstatechange = ()=>{ log("adiv conexão: "+pcA.connectionState);
    if(pcA.connectionState==="connected") status("🔍 CONECTADO ✅ — o recorte do mímico deve aparecer aqui."); };
  pcA.oniceconnectionstatechange = ()=> log("adiv ICE: "+pcA.iceConnectionState);
  let answered=false, lastAnswer=null;
  bc.onmessage = async (ev)=>{ const m=ev.data; if(m.from===MYID || m.role!=="mimico") return;
    mimicoPresent = true;
    if(m.type==="offer"){
      if(answered){ send({type:"answer", sdp:lastAnswer}); return; }   // oferta repetida -> re-manda resposta
      answered=true; log("adiv: OFERTA recebida — respondendo…"); status("🔍 recebi a oferta do mímico — conectando…");
      try{ await pcA.setRemoteDescription(m.sdp); const a=await pcA.createAnswer(); await pcA.setLocalDescription(a); lastAnswer={type:pcA.localDescription.type, sdp:pcA.localDescription.sdp}; send({type:"answer", sdp:lastAnswer}); log("adiv: resposta enviada");
        for(const c of pendingIceA){ try{ await pcA.addIceCandidate(c); }catch(e){} } pendingIceA=[]; }
      catch(e){ answered=false; log("adiv erro offer: "+e.message); }
    }
    else if(m.type==="ice"){ if(pcA.remoteDescription){ try{ await pcA.addIceCandidate(m.candidate); }catch(e){} } else pendingIceA.push(m.candidate); }
  };
  setInterval(()=>{ if(pcA.connectionState==="connected"||answered) return; send({type:"ready"}); }, 900);
  status("🔍 ADIVINHADOR pronto — procurando o mímico… (peça pra ele clicar 📷 Câmera/🧪 Teste)");
  log("adiv pronto. procurando o mímico…");
  setInterval(async ()=>{ if(!pcA) return; const s=await pcA.getStats(); let br=0,fps=0,w=0,h=0;
    s.forEach(r=>{ if(r.type==="inbound-rtp"&&r.kind==="video"){ br=r.bytesReceived||0; fps=r.framesPerSecond||0; }
                   if(r.type==="track"&&r.frameWidth){ w=r.frameWidth; h=r.frameHeight; } });
    if(br>0 || pcA.connectionState==="connected") perfEl.textContent=`recebido ${(br/1024).toFixed(0)} KB · ${w}×${h} · ${fps.toFixed(0)} fps · ${pcA.connectionState}`; }, 700);
}
function chromaLoop(){ if(role!=="adivinhador") return;
  if(rvid.videoWidth>0) chroma.draw(rvid, KEY);
  ("requestVideoFrameCallback" in rvid) ? rvid.requestVideoFrameCallback(()=>chromaLoop()) : requestAnimationFrame(chromaLoop);
}

// chroma-key WebGL: tira a cor-chave (magenta) do vídeo recebido -> pessoa transparente sobre a cena
class ChromaGL{
  constructor(cv){ const gl=this.gl=cv.getContext("webgl2",{alpha:true,premultipliedAlpha:false}); this.cv=cv;
    const V=`#version 300 es\nin vec2 p;out vec2 uv;void main(){uv=vec2((p.x+1.)*.5,1.-(p.y+1.)*.5);gl_Position=vec4(p,0,1);}`;
    const F=`#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D t;uniform vec3 k;
      void main(){ vec3 c=texture(t,uv).rgb; float d=distance(c,k);
        float a=smoothstep(0.30,0.55,d);                 // key mais AGRESSIVO (come a franja magenta)
        float sp=min(c.r,c.b)-c.g; if(sp>0.0){ c.r-=sp; c.b-=sp; }   // DESPILL: tira o tom magenta que sobrou (r&b acima do verde)
        o=vec4(c,a); }`;
    const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o;};
    const pr=this.pr=gl.createProgram(); gl.attachShader(pr,sh(gl.VERTEX_SHADER,V)); gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,F)); gl.bindAttribLocation(pr,0,"p"); gl.linkProgram(pr); gl.useProgram(pr);
    const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    this.uk=gl.getUniformLocation(pr,"k"); gl.uniform1i(gl.getUniformLocation(pr,"t"),0);
    this.tex=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,this.tex);
    for(const [a,v] of [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D,a,v);
  }
  draw(vid,key){ const gl=this.gl,w=vid.videoWidth||vid.width,h=vid.videoHeight||vid.height; if(this.cv.width!==w||this.cv.height!==h){this.cv.width=w;this.cv.height=h;} gl.viewport(0,0,w,h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.tex); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,vid);
    gl.uniform3f(this.uk,key[0],key[1],key[2]); gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3); }
}

// verificação LOCAL do visual (sem WebRTC): recorte->magenta->chroma-key->cena
window.__verifyChroma = ()=>{ const f=makeSyntheticFrame(); const ec=document.createElement("canvas"); const re=new RecorteGL(ec);
  re.render(f.canvas, f.mask, f.mw, f.mh, {filter:0, mirror:false, keyColor:KEY}); const ch=new ChromaGL(canvas); ch.draw(ec, KEY); return "ok"; };
window.__dbg = ()=>JSON.stringify({role, streaming, mAnswered, pcM:pcM?{c:pcM.connectionState,s:pcM.signalingState}:null, pcA:pcA?{c:pcA.connectionState,s:pcA.signalingState}:null});

// ---------- UI ----------
$("btnMimico").onclick = beMimico;
$("btnAdiv").onclick = beAdivinhador;
$("btnCam").onclick = startCam;
$("btnTest").onclick = testMimico;
$("segFiltro").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; filter=+b.dataset.f; [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };
$("segCena").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; $("scene").className="scene "+b.dataset.c; [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };
