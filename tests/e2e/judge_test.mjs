// judge_test.mjs — prova o 3c-3: o host só credita quem REALMENTE mandou palpite no turno (o mímico
// não pode inventar acertador), e a pontuação é ancorada no cid do palpite (não no pid forjável).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="JUDGE";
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
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnCriar').click()); await nick(H,"Host"); await sleep(200);
  const G=await pag(BASE+"?cp=1#"+RM); await nick(G,"Guest");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000),"setup 2 jogadores");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  await waitOk(H,()=>!document.getElementById('ajuda').classList.contains('hidden'),8000); await sleep(1600);
  await ev(H,()=>document.getElementById('ajudaOk')?.click());
  ok(await waitOk(H,()=>window.__comp().papel==="mimico",8000),"turno 1: host é mímico");
  const guestCid=await ev(G,()=>window.__comp().meu);

  // ATAQUE mímico-juiz: o host (mímico) tenta creditar o convidado que NÃO mandou palpite
  await ev(H,(gc)=>window.__compMsg({type:"comp",ev:"acerto",quemCid:gc}), guestCid);
  await sleep(300);
  const p1=await placar(H);
  ok(p1.every(s=>s.endsWith(":0")), "3c-3: acerto de quem NÃO mandou palpite é REJEITADO — placar segue zerado "+JSON.stringify(p1));

  // agora o convidado manda um palpite (mesmo errado) -> host registra o cid dele
  await ev(G,()=>{const i=document.getElementById('palpite'); i.value="zzzqualquercoisa"; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));});
  await sleep(600);
  // agora um acerto para o cid do convidado é honrado (ele participou)
  await ev(H,(gc)=>window.__compMsg({type:"comp",ev:"acerto",quemCid:gc}), guestCid);
  await sleep(400);
  const p2=await placar(H);
  const guestPts=(p2.find(s=>s.startsWith("Guest:"))||"Guest:0").split(":")[1];
  ok(Number(guestPts)>0, "3c-3: acerto de quem MANDOU palpite é creditado (Guest:"+guestPts+") — placar "+JSON.stringify(p2));

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ mímico-juiz mitigado":"❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
