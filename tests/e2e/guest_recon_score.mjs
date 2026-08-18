// guest_recon_score.mjs — prova a regressão #3 RESOLVIDA: um convidado que RECONECTA no meio do competitivo
// (cid novo) volta a PONTUAR (antes o cidToPid falhava porque o roster nao atualizava durante a partida).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="GRECON";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };
const papel=(p)=>ev(p,()=>window.__comp?window.__comp().papel:null);
const placar=(p)=>ev(p,()=>(window.__comp().placar||[]).map(x=>x.nome+":"+(x.pontos|0)));

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);

try{
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnCriar').click()); await nick(H,"Host"); await sleep(200);
  const G1=await pag(BASE+"?cp=1#"+RM); await nick(G1,"G1");
  const G2=await pag(BASE+"?cp=1#"+RM); await nick(G2,"G2");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="3",8000),"setup 3 jogadores");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  await waitOk(H,()=>!document.getElementById('ajuda').classList.contains('hidden'),8000); await sleep(1600);
  await ev(H,()=>document.getElementById('ajudaOk')?.click());
  ok(await waitOk(H,()=>window.__comp().papel==="mimico",8000),"turno 1: host é mímico");
  const w=await ev(H,()=>window.__comp().palavra);
  const cidAntes=await ev(G1,()=>window.__comp().meu);

  console.log("== G1 RECONECTA no meio do turno (cid novo) ==");
  await ev(G1,()=>{ try{ window.__festaSig().ws.close(); }catch(_){} });
  await sleep(3200);   // reconecta + re-anuncia t:eu + host atualiza o roster
  const cidDepois=await ev(G1,()=>window.__comp().meu);
  ok(!!cidDepois && cidDepois!==cidAntes, "G1 reconectou com cid NOVO (antes="+cidAntes+" depois="+cidDepois+")");
  ok((await papel(G1))==="adivinhador", "G1 segue adivinhador após reconectar");

  // G1 (cid novo) acerta -> tem que PONTUAR
  await ev(G1,(x)=>{const i=document.getElementById('palpite'); if(i){ i.value=x; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); }}, w);
  const pontuou=await waitOk(H,()=>window.__comp().placar.some(x=>x.nome==="G1"&&x.pontos>0),6000);
  ok(pontuou, "REGRESSÃO #3 RESOLVIDA: G1 reconectado (cid novo) VOLTA a pontuar — "+JSON.stringify(await placar(H)));

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ reconexão de convidado OK":"❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
