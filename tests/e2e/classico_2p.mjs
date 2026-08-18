// classico2p_test.mjs — prova o fluxo de DADOS do 2P clássico na bancada (WS relay; vídeo P2P fora do teste).
// H: btnComp -> beMimico -> 🧪 Teste (inicia rodada). G: ?g=1 -> beAdivinhador. Asserta: G recebe a rodada
// (categoria/rid) e o veredicto do palpite certo (placar sobe nos 2 lados).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT=process.env.PORT||8770;
const BASE=`http://localhost:${PORT}/jogonet.html`, RM="CLAS2P"+Math.floor(Math.random()*1000);
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:900,height:800});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,120))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }

try{
  const H=await pag(BASE+"?t=15#"+RM);
  await ev(H,()=>document.getElementById('btnComp').click());   // Criar sala — Clássico -> beMimico
  const G=await pag(BASE+"?g=1&t=15#"+RM);                       // convidado -> beAdivinhador
  ok(await waitOk(H,()=>document.getElementById('peers').textContent==="2",9000),"setup: 2 na sala (H vê o G)");
  await ev(H,()=>document.getElementById('ajudaOk')?.click());   // fecha o guia
  await ev(G,()=>document.getElementById('ajudaOk')?.click());
  await sleep(300);
  await ev(H,()=>document.getElementById('btnTest').click());    // 🧪 -> câmera sintética + iniciaRodada
  ok(await waitOk(H,()=>{ try{ const s=JSON.parse(window.__gs()); return s.rodando===true && s.rid>=1; }catch(_){ return false; } },15000),
     "mímico: rodada rodando (rid>=1)");
  // O CORAÇÃO do teste: o ADIVINHADOR recebe a rodada pelo relay (catA sai do '—' / lastRid avança)
  ok(await waitOk(G,()=>{ try{ const c=document.getElementById('catA').textContent; return c && c!=="—"; }catch(_){ return false; } },10000),
     "adivinhador: RECEBEU a rodada (categoria chegou: '"+await ev(G,()=>document.getElementById('catA').textContent)+"')");
  const palavra=await ev(H,()=>{ try{ return JSON.parse(window.__gs()).palavra; }catch(_){ return null; } });
  ok(!!palavra && palavra!=="(oculta)","mímico tem palavra: "+palavra);
  await ev(G,(w)=>window.__guess(w), palavra);
  ok(await waitOk(G,()=>document.getElementById('placar').textContent.trim()==="1",8000),"adivinhador: acerto subiu o placar (1)");
  ok(await waitOk(H,()=>document.getElementById('placar').textContent.trim()==="1",6000),"mímico: placar sincronizado (1)");
}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ 2P clássico OK":"❌ 2P clássico FALHOU"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
