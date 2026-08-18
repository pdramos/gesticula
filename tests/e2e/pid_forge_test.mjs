// pid_forge_test.mjs (v2, pós-R5) — modela o ATAQUE REAL que a revisão achou:
//  (A) LEAK: o t:"eu" (que carrega o seg) NÃO pode chegar a um convidado/atacante — só ao host (senão o atacante rouba o seg);
//  (B) FORGE: sem o seg da vítima, a forja do pid dela é ignorada e a vítima segue pontuando.
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="PIDFORGE2";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };
const placar=(p)=>ev(p,()=>(window.__comp().placar||[]).map(x=>x.nome+":"+(x.pontos|0)));

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);

try{
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnCriar').click()); await nick(H,"Host"); await sleep(300);
  const V=await pag(BASE+"?cp=1#"+RM); await nick(V,"Vitima");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000),"setup host + vítima");

  // (A) LEAK: um atacante (ws cru, convidado comum) entra e escuta ~2.5s. O re-anúncio t:"eu" da vítima (disparado
  //     pela mudança de peers) NÃO pode chegar nele (vai só pro host). Se o seg vazar, o fix é decorativo.
  const leak=await ev(V, async (room)=>{
    const w=new WebSocket((location.origin.replace(/^http/,"ws"))+"/ws"); const got=[];
    await new Promise(r=>w.onopen=r); w.onmessage=(e)=>{ try{ got.push(JSON.parse(e.data)); }catch(_){} };
    w.send(JSON.stringify({type:"join",room}));   // atacante entra -> muda peers -> host+vítima re-anunciam
    await new Promise(r=>setTimeout(r,2600)); w.close();
    const eus=got.filter(m=>m && m.type==="festa" && m.t==="eu");
    return { qtdEu:eus.length, segVazou:eus.some(m=>m.seg) };
  }, RM);
  ok(!leak.segVazou, "(A) LEAK FECHADO: atacante NÃO recebeu nenhum t:'eu' com seg (recebeu "+leak.qtdEu+" t:eu; segVazou="+leak.segVazou+")");

  // (B) FORGE: começa o jogo (host mímico); o atacante forja t:eu com o pid da vítima SEM seg -> deve ser ignorado.
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  await waitOk(H,()=>!document.getElementById('ajuda').classList.contains('hidden'),8000); await sleep(1600);
  await ev(H,()=>document.getElementById('ajudaOk')?.click());
  ok(await waitOk(H,()=>window.__comp().papel==="mimico",8000),"turno 1: host é mímico");
  const w=await ev(H,()=>window.__comp().palavra);
  const vitimaPid=await ev(V,()=>sessionStorage.getItem('gest_pid'));
  await ev(V,async(room,pid)=>{
    const w=new WebSocket((location.origin.replace(/^http/,"ws"))+"/ws"); await new Promise(r=>w.onopen=r);
    w.send(JSON.stringify({type:"join",room})); await new Promise(r=>setTimeout(r,300));
    w.send(JSON.stringify({type:"festa",t:"eu",pid,nome:"evil"}));   // forja: pid da vítima, SEM o seg dela
    await new Promise(r=>setTimeout(r,500));
  }, RM, vitimaPid);
  await sleep(500);
  await ev(V,(x)=>{const i=document.getElementById('palpite'); if(i){ i.value=x; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); }}, w);
  const pontuou=await waitOk(H,()=>window.__comp().placar.some(x=>x.nome==="Vitima"&&x.pontos>0),6000);
  ok(pontuou, "(B) FORGE IGNORADA: a vítima segue pontuando "+JSON.stringify(await placar(H)));

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ pid-forge REALMENTE fechado (sem vazamento de seg)":"❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
