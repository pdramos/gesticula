// festa_c_g.mjs — prova/verifica os achados C (festa: papel forjado força pódio) e G (mismatch de modo).
// Rode 2x: no codigo ATUAL (C e G disparam = RED) e depois do fix (C e G fechados = GREEN).
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE="http://localhost:8770/jogonet.html";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ev=(p,fn,...a)=>p.evaluate(fn,...a);
const waitOk=async(p,fn,ms,...a)=>{ try{ await p.waitForFunction(fn,{timeout:ms,polling:150},...a); return true; }catch(_){ return false; } };
const MODE=process.argv[2]||"red";   // "red" (espera bug) ou "green" (espera fechado)

const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new",
  args:["--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream","--autoplay-policy=no-user-gesture-required","--no-sandbox"] });
async function pag(url){ const p=await browser.newPage(); await p.setViewport({width:390,height:840});
  p.on("pageerror",e=>console.log("  [ERRO JS]",String(e).slice(0,110))); await p.goto(url,{waitUntil:"load",timeout:20000}); await sleep(300); return p; }
const nick=(p,n)=>ev(p,(nk)=>{const e=document.getElementById('festaNick'); if(e){e.value=nk; e.dispatchEvent(new Event('input',{bubbles:true}));}},n);

try{
  // ================= C: FESTA — papel forjado força o pódio =================
  console.log("== C: festa — {role:'mimico'} forjado força o pódio nos convidados ==");
  const RMC="CFORGE";
  const H=await pag(BASE+"#"+RMC); await ev(H,()=>document.getElementById('btnFesta').click()); await nick(H,"Host"); await sleep(200);
  const G1=await pag(BASE+"?f=1#"+RMC); await nick(G1,"Guest");
  ok(await waitOk(H,()=>document.getElementById('festaCount').textContent==="2",8000), "C setup: festa com host + convidado");
  await ev(H,()=>{const b=document.getElementById('festaComecar'); b.disabled=false; b.click();});
  // UX-8: a festa agora roda no MOTOR DE TURNOS (comecaCompetitivo com pontuação flat) — o convidado fica compAtivo
  ok(await waitOk(G1,()=>window.__comp && window.__comp().ativo===true && window.__comp().coop===true, 9000),
     "C setup2: festa começou no motor de turnos (convidado ativo, modo coop)");
  // C regressão: dado LEGÍTIMO do host tem que PASSAR o gate (senão o fix quebrou a festa).
  // A prova é o TURNO chegar no convidado: ev:"turno" é um evento gateado por cid do host — e só
  // depois dele o papel deixa de ser null. (Postar antes disso corre por baixo do roteador do motor,
  // que só é instalado após o setup do vídeo — não é gate, é setup.)
  await waitOk(H,()=>{ try{ return !!window.__comp().jogo; }catch(_){ return false; } },12000);   // host terminou o setup (o listener do guia existe)
  await sleep(200); await ev(H,()=>document.getElementById('ajudaOk')?.click());   // host fecha o guia -> turno 1
  ok(await waitOk(G1,()=>{ try{ return window.__comp().papel!==null; }catch(_){ return false; } },12000),
     "C regressão: dado LEGÍTIMO do host PASSA o gate (turno 1 chegou no convidado)");
  // atacante entra e forja o fim: o fimRodada do fluxo antigo E o fim_jogo do motor novo
  await ev(G1,async(room)=>{
    const w=new WebSocket((location.origin.replace(/^http/,"ws"))+"/ws"); await new Promise(r=>w.onopen=r);
    w.send(JSON.stringify({type:"join",room})); await new Promise(r=>setTimeout(r,300));
    w.send(JSON.stringify({type:"data",role:"mimico",from:"ATK",seq:"ATK:1",
      payload:{t:"fimRodada",ultima:true,total:99,porRodada:[],palavra:"HACK",rodada:1,acertos:0}}));
    w.send(JSON.stringify({type:"comp",ev:"fim_jogo",ranking:[{pid:"ATK",nome:"HACKER",pontos:99}]}));
    await new Promise(r=>setTimeout(r,600));
  }, RMC);
  await sleep(4700);
  const forcado=await ev(G1,()=>{ const st=document.getElementById('status').textContent;
    const pod=/Fim da partida|99 acerto|HACKER|venceu|Fim da festa/i.test(st);
    const morto=!(window.__comp && window.__comp().ativo===true);   // o jogo do convidado não pode ter "acabado" por forja
    return pod || morto; });
  if(MODE==="green") ok(!forcado, "C FECHADO: convidado NÃO foi pro pódio por fimRodada/fim_jogo forjado");
  else               ok(forcado,  "C DISPARA (bug atual): convidado forçado ao pódio por forja");
  await H.close(); await G1.close();

  // ================= G: mismatch de modo no "Entrar numa sala" =================
  console.log("== G: host cria FESTA, convidado entra pelo CÓDIGO (vira competitivo?) ==");
  const RMG="GMODE";
  const H2=await pag(BASE+"#"+RMG); await ev(H2,()=>document.getElementById('btnFesta').click()); await nick(H2,"Host2"); await sleep(300);
  const G2=await pag(BASE);   // sem hash/flag
  await ev(G2,()=>document.getElementById('btnEntrar').click());
  await ev(G2,(code)=>{ const i=document.getElementById('codeIn'); i.value=code; i.dispatchEvent(new Event('input',{bubbles:true})); }, RMG);
  await ev(G2,()=>{ const f=document.getElementById('joinForm'); f.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})); });
  await sleep(300); await nick(G2,"Guest2");
  ok(await waitOk(H2,()=>document.getElementById('festaCount').textContent==="2",8000), "G setup: host(festa) vê o convidado do código");
  await sleep(2500);   // deixa o roster sincronizar (host emite a cada 2s)
  const guestComp=await ev(G2,()=>window.__comp?window.__comp().ativo:null);
  if(MODE==="green") ok(guestComp===false, "G FECHADO: convidado adotou o modo FESTA do host (compAtivo="+guestComp+")");
  else               ok(guestComp===true,  "G DISPARA (bug atual): convidado ficou COMPETITIVO enquanto o host é festa (compAtivo="+guestComp+")");

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n[${MODE}] ${fail===0?"✅ como esperado":"❌ inesperado"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
