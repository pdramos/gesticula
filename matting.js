// matting.js — recorte PRO: Robust Video Matting (RVM) via TensorFlow.js, com DOIS backends e queda automática.
//   Backend "webgpu": rápido nos aparelhos novos (Android 12+ / iOS 26+); compilação de shader bem mais curta.
//   Backend "webgl" : qualquer WebGL2; a 1ª compilação é lenta (~20-40s, uma vez), depois anda.
// (O caminho onnxruntime-web/WebGPU foi testado e DESCARTADO: o RVM usa AveragePool com ceil, que o ORT-web
//  WebGPU não suporta — falha determinística. tfjs roda o MESMO modelo nos dois backends.)
// Contrato: initMatting(log, forceBackend?) -> st;  warmupMatting(st, video) (compila, lento 1x);
//           grabMatte(st, video) -> {mask:Uint8Array 0..255 (255=pessoa), mw, mh}  (ASSÍNCRONO)
// Processa em resolução REDUZIDA (lado maior ~512, múltiplos de 16, MESMO aspecto do vídeo — retrato ok);
// o shader (recorte.js) refina a borda na resolução cheia da câmera por cima. Modelo auto-hospedado (matting/).

const TFJS        = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/+esm";
const TFJS_WEBGPU = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-backend-webgpu@4.22.0/+esm";
const TFJS_MODEL  = "matting/model.json";
const RATIO = 0.5;                     // downsample interno do RVM (lado ~512 -> rede interna ~256)

// lado maior ~512, múltiplos de 16, preservando o aspecto (retrato do celular NÃO é espremido)
function procDims(w, h){
  const s = Math.min(1, 512/Math.max(w, h));
  const f = (v)=> Math.max(16, Math.round(v*s/16)*16);
  return { pw: f(w), ph: f(h) };
}

export async function initMatting(log = ()=>{}, forceBackend){
  const tf = await import(TFJS);
  let engine = "webgl";
  if (forceBackend !== "webgl" && navigator.gpu){
    try{
      await import(TFJS_WEBGPU);                 // registra o backend webgpu no MESMO core do tfjs
      await tf.setBackend("webgpu"); await tf.ready();
      engine = "webgpu";
    }catch(e){ log("RVM: backend WebGPU não deu ("+e.message+") — usando WebGL"); }
  }
  if (engine === "webgl"){ await tf.setBackend("webgl"); await tf.ready(); }
  const model = await tf.loadGraphModel(TFJS_MODEL);
  log("RVM: modelo carregado (backend "+engine+")");
  return { engine, tf, model, ratio: tf.tensor(RATIO) };
}

// 1ª inferência real = compilação dos shaders (webgpu: segundos; webgl: até ~40s). Chamar ATRÁS do status
// "preparando…", com o jogo já rodando no recorte padrão. 2ª chamada confirma que estabilizou.
export async function warmupMatting(st, video){
  await grabMatte(st, video);
  await grabMatte(st, video);
}

export async function grabMatte(st, video){
  const vw = video.videoWidth || video.width, vh = video.videoHeight || video.height;
  if (!st.cv){
    const d = procDims(vw, vh); st.pw = d.pw; st.ph = d.ph;
    st.cv = document.createElement("canvas"); st.cv.width = d.pw; st.cv.height = d.ph;
    st.ctx = st.cv.getContext("2d", { willReadFrequently: true });
  }
  st.ctx.drawImage(video, 0, 0, st.pw, st.ph);
  const { tf, model, pw, ph } = st;
  const src = tf.tidy(()=> tf.browser.fromPixels(st.cv).expandDims(0).div(255));
  if (!st.r) st.r = [tf.tensor(0.), tf.tensor(0.), tf.tensor(0.), tf.tensor(0.)];   // memória temporal (zera 1x)
  const out = await model.executeAsync(
    { src, r1i: st.r[0], r2i: st.r[1], r3i: st.r[2], r4i: st.r[3], downsample_ratio: st.ratio },
    ["fgr","pha","r1o","r2o","r3o","r4o"]);
  const [fgr, pha, r1o, r2o, r3o, r4o] = out;
  tf.dispose(st.r); st.r = [r1o, r2o, r3o, r4o];                 // memória -> próximo quadro (não treme)
  const data = await pha.data();                                 // Float32 [1,ph,pw,1] em 0..1
  const n = pw*ph;
  if (!st.buf || st.buf.length !== n) st.buf = new Uint8Array(n);
  const u = st.buf;
  for (let i=0; i<n; i++){ const x = data[i]*255; u[i] = x<0?0 : x>255?255 : x; }
  tf.dispose([src, fgr, pha]);
  return { mask: u, mw: pw, mh: ph };
}

export function disposeMatting(st){
  try{ st.tf.dispose(st.r || []); st.tf.dispose(st.ratio); if (st.model && st.model.dispose) st.model.dispose(); }
  catch(_){}
}
