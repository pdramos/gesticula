// revanche_test.mjs — prova o BUG-I resolvido: partida competitiva 2 jogadores -> pódio -> host clica "Revanche"
// -> TODOS (host + convidado) voltam pro turno 1 de um novo campeonato (antes: convidado travava no pódio).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="REVANCHE";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };
const papel=(p)=>ev(p,()=>window.__comp?window.__comp().papel:null);
const palavra=(p)=>ev(p,()=>window.__comp?window.__comp().palavra:null);
const chuta=(p,w)=>ev(p,(x)=>{const i=document.getElementById('palpite'); if(i&&!i.disabled){ i.value=x; i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); }},w);

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);

async function jogaTurno(players, vez){
  // UX-1: o turno N precisa CHEGAR em todos antes de agir (o reveal->próximo agora leva ~4.2s; sleep cego dava papel STALE)
  for(const [n,p] of players) await waitOk(p,(v)=>window.__comp && window.__comp().vez===v, 15000, vez);
  let mim=null; for(const [n,p] of players){ if(await papel(p)==="mimico"){ mim=p; break; } }
  if(!mim) return false;
  const w=await palavra(mim); if(!w) return false;
  await ev(mim,()=>document.getElementById('btnCam').click());   // câmera liga -> "pronto" -> host destrava o VALENDO (UX-1)
  const adiv=players.find(([n,p])=>p!==mim)[1];
  await sleep(1500); await chuta(adiv, w);
  await waitOk(players[0][1],()=>/Fim|venceu|Era:|acertou/i.test(document.getElementById('status').textContent),8000);
  return true;
}

try{
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnCriar').click()); await nick(H,"Host"); await sleep(200);
  const G=await pag(BASE+"?cp=1#"+RM); await nick(G,"Guest");
  const players=[["Host",H],["Guest",G]];
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000),"setup: 2 jogadores");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  await waitOk(H,()=>!document.getElementById('ajuda').classList.contains('hidden'),8000); await sleep(1600);
  await ev(H,()=>document.getElementById('ajudaOk')?.click());
  ok(await waitOk(H,()=>window.__comp().papel!==null,8000),"jogo começou");

  // 2 jogadores => 2 turnos => pódio
  await jogaTurno(players,1); await jogaTurno(players,2);
  const noPodio=await waitOk(H,()=>/Fim do competitivo|venceu/i.test(document.getElementById('status').textContent),12000);
  ok(noPodio,"chegou ao pódio: "+(await ev(H,()=>document.getElementById('status').textContent.slice(0,40))));
  // o convidado também está no pódio (overlay visível)
  ok(await ev(G,()=>!document.getElementById('ov').classList.contains('hidden')),"convidado no pódio (overlay visível)");

  console.log("== HOST clica REVANCHE ==");
  await ev(H,()=>document.getElementById('btnRevanche').click());
  const hostVoltou=await waitOk(H,()=>window.__comp().papel!==null && !/Fim do competitivo|venceu/i.test(document.getElementById('status').textContent),8000);
  ok(hostVoltou,"BUG-I: host voltou pro jogo (turno 1 do novo campeonato)");
  const guestVoltou=await waitOk(G,()=>window.__comp().papel!==null && document.getElementById('ov').classList.contains('hidden'),8000);
  ok(guestVoltou,"BUG-I RESOLVIDO: convidado SAIU do pódio e voltou pro jogo (papel="+await papel(G)+") — antes travava aqui");

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ revanche competitiva OK":"❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
