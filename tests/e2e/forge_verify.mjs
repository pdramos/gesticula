// forge_verify.mjs — prova que o FIX fecha o buraco, END-TO-END pelo relay REAL:
// host + convidado reais entram numa partida competitiva; um ATACANTE (ws cru) entra na sala e forja
// placar gigante / acerto / fim_jogo. Depois do fix, o convidado IGNORA tudo (auth de cid).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="FORGEVERIFY";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌ FALHOU:",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);

try{
  const H=await pag(BASE+"#"+RM); await ev(H,()=>document.getElementById('btnCriar').click()); await nick(H,"Host"); await sleep(200);
  const G=await pag(BASE+"?cp=1#"+RM); await nick(G,"Guest");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000), "roster = 2 (host + convidado)");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  await waitOk(H,()=>!document.getElementById('ajuda').classList.contains('hidden'),8000);
  await sleep(1600);   // compEsperaGuia precisa fiar o handler do ajudaOk antes do clique
  await ev(H,()=>document.getElementById('ajudaOk')?.click());
  ok(await waitOk(H,()=>window.__comp().papel!==null,8000), "host começou o turno (papel="+"...)");
  ok(await waitOk(G,()=>window.__comp && window.__comp().papel!==null,9000), "convidado entrou no turno (compRecebe ligado, host-cid travado)");

  const guestPid=await ev(G,()=>{ try{ return sessionStorage.getItem('gest_pid'); }catch(_){ return null; } });
  const scoreBefore=await ev(G,()=>{ const j=(window.__comp().placar||[]).find(x=>String(x.pid)===sessionStorage.getItem('gest_pid')); return j?(j.pontos|0):0; });

  console.log("== ATACANTE (ws cru) entra na sala e forja mensagens ==");
  await ev(G,async(room)=>{
    const url=(location.origin.replace(/^http/,"ws"))+"/ws";
    const w=new WebSocket(url); await new Promise(r=>w.onopen=r);
    w.send(JSON.stringify({type:"join",room}));
    await new Promise(r=>setTimeout(r,300));
    const gp=sessionStorage.getItem('gest_pid');
    // A: placar gigante forjado
    w.send(JSON.stringify({type:"comp",ev:"placar",placar:new Array(20000).fill(0).map((_,i)=>({pid:"z"+i,nome:"x",pontos:1}))}));
    // B: acerto forjado dando pontos ao convidado
    w.send(JSON.stringify({type:"comp",ev:"acerto",quem:gp}));
    // B2: fim_jogo forjado
    w.send(JSON.stringify({type:"comp",ev:"fim_jogo",ranking:[{pid:gp,nome:"Guest",pontos:99}]}));
    await new Promise(r=>setTimeout(r,600));
    window.__atacou=true;
  }, RM);
  await sleep(800);

  // A: a tabela do convidado NÃO explodiu (cap 32; a partida tem 2)
  const rows=await ev(G,()=>document.getElementById('compScore').childElementCount);
  ok(rows<=32, "A FECHADO: #compScore do convidado = "+rows+" linhas (cap ≤32; array de 20000 IGNORADO)");
  // B: o convidado NÃO ganhou pontos forjados
  const scoreAfter=await ev(G,()=>{ const j=(window.__comp().placar||[]).find(x=>String(x.pid)===sessionStorage.getItem('gest_pid')); return j?(j.pontos|0):0; });
  ok(scoreAfter===scoreBefore, "B FECHADO: pontos do convidado seguem "+scoreAfter+" (acerto forjado IGNORADO; antes="+scoreBefore+")");
  // B2: o convidado NÃO foi jogado pro pódio
  const noPodio=await ev(G,()=>document.getElementById('ov').classList.contains('hidden') || !/venceu|Fim do competitivo/i.test(document.getElementById('status').textContent));
  ok(noPodio, "B2 FECHADO: convidado NÃO foi pro pódio forçado (fim_jogo forjado IGNORADO)");

  console.log("== sanidade: o jogo continua jogável depois do ataque? ==");
  const vivo=await ev(G,()=>window.__comp().papel!==null);   // convidado não guarda compJogo (só o host) — papel vivo = consistente
  ok(vivo, "partida segue viva/consistente após o ataque (papel="+await ev(G,()=>window.__comp().papel)+")");

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ FIX VERIFICADO — buraco fechado":"❌ o fix NÃO segurou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
