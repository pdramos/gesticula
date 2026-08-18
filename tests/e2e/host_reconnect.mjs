// host_reconnect.mjs — prova que a REGRESSÃO de reconexão do host (introduzida pelo gate C) está RESOLVIDA
// pela identidade de host autenticada pelo servidor: host reconecta (cid novo), re-reivindica pelo token,
// o servidor re-carimba o host cid, o convidado re-ancora, e o VÍDEO/DADO do host volta a ser aceito.
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="HOSTRECON";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);
const catA=(p)=>ev(p,()=>document.getElementById('catA').textContent);

try{
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnFesta').click()); await nick(H,"Host"); await sleep(200);
  const G=await pag(BASE+"?f=1#"+RM); await nick(G,"Guest");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000), "setup: festa host + convidado");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  // UX-8: a festa agora roda no motor de turnos — espera o convidado entrar no jogo
  ok(await waitOk(G,()=>window.__comp && window.__comp().ativo===true, 9000), "festa começou no motor (convidado ativo)");

  // dado legítimo ANTES da reconexão: o TURNO (evento gateado por cid do host) chegar prova o caminho feliz
  await waitOk(H,()=>{ try{ return !!window.__comp().jogo; }catch(_){ return false; } },12000);   // host terminou o setup (o listener do guia existe)
  await sleep(200); await ev(H,()=>document.getElementById('ajudaOk')?.click());   // host fecha o guia -> turno 1
  ok(await waitOk(G,()=>{ try{ return window.__comp().papel!==null; }catch(_){ return false; } },12000),
     "antes: convidado aceita o evento do host (turno 1 chegou)");
  const hcAntes=await ev(G,()=>window.__comp().hostCid);

  console.log("== HOST reconecta (fecha o WS -> WSTransport reconecta com cid NOVO) ==");
  await ev(H,()=>{ try{ window.__festaSig().ws.close(); }catch(_){} });
  await sleep(3200);   // backoff (~800ms) + join + claimhost + broadcast + re-ancoragem no convidado

  const hcDepois=await ev(G,()=>window.__comp().hostCid);
  ok(!!hcDepois && hcDepois!==hcAntes, "o cid do host MUDOU no convidado após reconexão (antes="+hcAntes+" depois="+hcDepois+") — servidor re-carimbou");

  // evento legítimo DEPOIS da reconexão (cid novo) — TEM que passar o gate re-ancorado (senão a regressão persiste)
  await ev(H,()=>{ try{ window.__festaSig().post({type:"comp", ev:"placar", placar:[{pid:"zz",nome:"LEGIT2",pontos:2}]}); }catch(_){} });
  const passou=await waitOk(G,()=>{ try{ return (window.__comp().placar||[]).some(p=>p.nome==="LEGIT2"); }catch(_){ return false; } },5000);
  ok(passou, "REGRESSÃO RESOLVIDA: após reconexão do host, o evento dele (cid novo) VOLTA a ser aceito (LEGIT2)");

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ reconexão do host OK":"❌ regressão persiste"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
