// GESTICULA! — SPIKE tijolo 1: recorte da câmera no navegador.
// A lógica do recorte (MediaPipe + shader) mora em recorte.js (compartilhada com o tijolo 2).
// Aqui fica só a UI, a câmera e o modo teste.
import { initPose, grabMask, RecorteGL, makeSyntheticFrame } from "./recorte.js";

const $ = (id) => document.getElementById(id);
const statusEl = $("status"), perfEl = $("perf"), video = $("vid"), canvas = $("out");
let pose = null, running = false, source = null, mirror = true, filter = 0, lastTs = 0;
function status(t, err=false){ statusEl.textContent = t; statusEl.style.color = err ? "#ffb3a6" : "#cfd6df"; if(err) console.error(t); }

let rec = null;
try { rec = new RecorteGL(canvas); }
catch(e){ status("Seu navegador não tem WebGL2 — o recorte precisa dele.", true); }

async function boot(){
  status("carregando MediaPipe (WASM + modelo ~6MB)…");
  try { pose = await initPose(); status("MediaPipe pronto ✅ — ligue a câmera ou use o modo teste."); }
  catch(e){ status("falha ao iniciar o MediaPipe: "+e.message+"  (checar internet/CDN)", true); }
}

const perf = { mp:0, gl:0, fps:0, t:0, n:0 };
function loop(){
  if(!running) return;
  const now = performance.now();
  if(source===video && video.readyState < 2){ requestAnimationFrame(loop); return; }
  let mp=0, glms=0;
  try{
    const ts = Math.max(now, lastTs+1); lastTs = ts;
    const t0 = performance.now();
    const g = grabMask(pose, source, ts);
    mp = performance.now()-t0;
    if(g){ glms = rec.render(source, g.mask, g.mw, g.mh, {filter, mirror}); }
  }catch(e){ status("erro no loop: "+e.message, true); running=false; return; }
  perf.mp = perf.mp*0.9 + mp*0.1; perf.gl = perf.gl*0.9 + glms*0.1;
  perf.n++; if(now-perf.t>500){ perf.fps = perf.n*1000/(now-perf.t); perf.t=now; perf.n=0;
    perfEl.textContent = `MediaPipe ${perf.mp.toFixed(1)} ms  ·  recorte+filtro (GL) ${perf.gl.toFixed(2)} ms  ·  ${perf.fps.toFixed(0)} fps`; }
  requestAnimationFrame(loop);
}

async function startCam(){
  if(!pose){ status("MediaPipe ainda carregando…"); return; }
  try{
    const stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:"user", width:960, height:540 }, audio:false });
    video.srcObject = stream; await video.play();
    source = video; mirror = true; running = true; status("câmera ligada ✅ — se aparecer você sem fundo, o recorte funcionou."); loop();
  }catch(e){ status("não consegui abrir a câmera: "+e.message+"  (precisa https/localhost + permissão)", true); }
}
function stopAll(){ running=false; if(video.srcObject){ video.srcObject.getTracks().forEach(t=>t.stop()); video.srcObject=null; } status("parado."); }

function testMode(){
  running=false;
  const f = makeSyntheticFrame(); mirror=false; source=f.canvas;
  const glms = rec.render(f.canvas, f.mask, f.mw, f.mh, {filter, mirror:false});
  status("modo teste: figura sintética recortada (fundo claro removido). Custo GL "+glms.toFixed(2)+" ms. — Isto prova o RECORTE+filtro; MediaPipe você testa com câmera.");
  perfEl.textContent = `recorte+filtro (GL) ${glms.toFixed(2)} ms  (modo teste, 1 quadro)`;
  if(pose){ try{
    const N=12, times=[];
    for(let i=0;i<N;i++){ lastTs = Math.max(lastTs+40, performance.now());
      const t0=performance.now(); grabMask(pose, f.canvas, lastTs); times.push(performance.now()-t0); }
    const warm = times.slice(3), avg = warm.reduce((a,b)=>a+b,0)/warm.length;
    perfEl.textContent += `  ·  MediaPipe ~${avg.toFixed(0)} ms/quadro (quente, bruto no navegador, imagem sintética; cold-start ~${times[0].toFixed(0)}ms)`;
  }catch(e){ perfEl.textContent += "  ·  (benchmark MediaPipe: "+e.message+")"; } }
}

// ---------- UI ----------
$("btnCam").onclick = startCam;
$("btnTest").onclick = testMode;
$("btnStop").onclick = stopAll;
$("segFiltro").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; filter=+b.dataset.f;
  [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); if(source && !running) testMode(); };
$("segCena").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return;
  $("scene").className = "scene " + b.dataset.c;   // aplica a CLASSE .scene.<tipo> (mantém id="scene")
  [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };

boot();
