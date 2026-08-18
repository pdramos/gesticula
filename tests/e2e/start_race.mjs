// start_race.mjs — prova o achado do painel: 'start' NAO autenticado -> corrida -> sequestro de compHostCid.
// Um convidado posta {type:festa,t:start} ANTES do host clicar. Vira "host" pras vitimas e forja fim_jogo.
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html", RM="STARTRACE";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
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
  const V=await pag(BASE+"?cp=1#"+RM); await nick(V,"Vitima");   // convidado-vitima
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000), "setup: host + vitima na sala (host AINDA NAO clicou comecar)");

  console.log("== ATACANTE posta 'start' forjado ANTES do host clicar ==");
  await ev(V,async(room)=>{   // abre o socket do atacante DENTRO da pagina da vitima (mesma origem)
    const w=new WebSocket((location.origin.replace(/^http/,"ws"))+"/ws"); await new Promise(r=>w.onopen=r);
    w.send(JSON.stringify({type:"join",room})); await new Promise(r=>setTimeout(r,300));
    w.send(JSON.stringify({type:"festa",t:"start",modo:"comp"}));   // vira "host" pras vitimas
    await new Promise(r=>setTimeout(r,1500));
    // agora forja o fim de jogo como se fosse o host
    w.send(JSON.stringify({type:"comp",ev:"fim_jogo",ranking:[{pid:"x",nome:"PWNED",pontos:999}]}));
    await new Promise(r=>setTimeout(r,800));
    window.__atk=true;
  }, RM);
  await sleep(1200);

  const seq=await ev(V,()=>{ const ov=!document.getElementById('ov').classList.contains('hidden');
    const st=document.getElementById('status').textContent; const hc=window.__comp?window.__comp():{};
    return { ov, st:st.slice(0,50), papel:hc.papel }; });
  const hijack = seq.ov && /PWNED|venceu|Fim do competitivo/i.test(seq.st);
  ok(!hijack, "start-race BLOQUEADO: a vitima NAO foi pro podio forjado (start/fim_jogo forjados ignorados — cid do host vem do servidor). status='"+seq.st+"' papel="+seq.papel);

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${pass>=1&&fail===0?"⚠️ EXPLOIT CONFIRMADO":"resultado"}: ${pass} pass / ${fail} fail`);
process.exit(0);
