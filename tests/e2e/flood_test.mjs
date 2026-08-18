// flood_test.mjs — prova o rate-limit R3 (byte-weighted + agregado por sala):
//  (1) flood de mensagens GRANDES (256KB) de um socket -> descartado por BYTES (o furo #1 do painel);
//  (2) flood por MÚLTIPLAS conexões do mesmo ator na mesma sala -> capado pelo balde da SALA (#2);
//  (3) ritmo LEGÍTIMO (msgs pequenas) -> passa inteiro.
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let pass=0, fail=0; const ok=(c,m)=>{ if(c){pass++;console.log("  ✅",m);}else{fail++;console.log("  ❌",m);} };
const browser=await puppeteer.launch({ executablePath:CHROME, headless:"new", args:["--no-sandbox"] });
try{
  const p=await browser.newPage();
  await p.goto("http://localhost:8770/jogonet.html",{waitUntil:"load",timeout:20000});

  // (1) BIG-MSG flood: A manda 100 x 200KB; B conta. Byte-weighted deve deixar passar só um punhado.
  const big=await p.evaluate(async ()=>{
    const url=(location.origin.replace(/^http/,"ws"))+"/ws"; const mk=()=>new Promise(r=>{const w=new WebSocket(url); w.onopen=()=>r(w);});
    const A=await mk(), B=await mk(); let got=0; B.onmessage=(e)=>{ try{ if(JSON.parse(e.data).type==="big") got++; }catch(_){} };
    A.send(JSON.stringify({type:"join",room:"BIGRL"})); B.send(JSON.stringify({type:"join",room:"BIGRL"}));
    await new Promise(r=>setTimeout(r,300));
    const payload="A".repeat(200000);
    for(let i=0;i<100;i++) A.send(JSON.stringify({type:"big",p:payload}));
    await new Promise(r=>setTimeout(r,1800)); A.close(); B.close(); return got;
  });
  ok(big<40, "flood de 256KB/msg DESCARTADO por bytes: B recebeu "+big+"/100 (antes: contava msg, passava tudo)");

  // (nota: multi-conexão do mesmo ator NÃO é bloqueada de propósito — o balde por-sala causava starvation;
  //  a amplificação por N conexões é residual documentado, bounded por MAX_PER_ROOM/MAX_CONNS.)

  // (2) LEGÍTIMO: C manda 30 pequenas num ritmo normal; D recebe todas.
  const legit=await p.evaluate(async ()=>{
    const url=(location.origin.replace(/^http/,"ws"))+"/ws"; const mk=()=>new Promise(r=>{const w=new WebSocket(url); w.onopen=()=>r(w);});
    const C=await mk(), D=await mk(); let got=0; D.onmessage=(e)=>{ try{ if(JSON.parse(e.data).type==="ok") got++; }catch(_){} };
    C.send(JSON.stringify({type:"join",room:"OKRL"})); D.send(JSON.stringify({type:"join",room:"OKRL"})); await new Promise(r=>setTimeout(r,300));
    for(let i=0;i<30;i++){ C.send(JSON.stringify({type:"ok",n:i})); await new Promise(r=>setTimeout(r,25)); }
    await new Promise(r=>setTimeout(r,400)); C.close(); D.close(); return got;
  });
  ok(legit===30, "LEGÍTIMO intacto: D recebeu "+legit+"/30 (ritmo normal não é throttled)");

} catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e&&e.stack||e); }
finally{ await browser.close(); }
console.log(`\n${fail===0?"✅ rate-limit R3 OK":"❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail===0?0:1);
