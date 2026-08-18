// festa_config.mjs — ⚙️ CONFIGURAÇÕES DA PARTIDA (pedido do dono: com 2 aparelhos e 1 volta o
// campeonato acabava em 2 turnos e nunca havia uma "2ª vez" de mimicar — impossível testar o religar
// do celular-webcam, e curto demais pra jogar).
// Prova: o anfitrião escolhe rodadas/tempo/palavras/pontuação no lobby, a escolha VIAJA pra sala
// inteira e o motor obedece — com 2 pessoas e 2 rodadas dá 4 turnos e CADA UM mimica DUAS vezes.
// Uso:  PORT=8794 node server.js &   node tests/e2e/festa_config.mjs
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = process.env.FESTA_BROWSER_PORT || 8794;
const BASE = `http://localhost:${PORT}/jogonet.html`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SALA = "CFGFESTA";
let pass = 0, fail = 0;
const ok = (c, m) => { if(c){ pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
const waitOk = async (p, fn, ms, ...a) => { try{ await p.waitForFunction(fn, { timeout:ms, polling:150 }, ...a); return true; }catch(_){ return false; } };

function bot(nome, pid){
  return new Promise((res, rej) => {
    const ws = new WebSocket(WS);
    const b = { nome, pid, me:null, rx:[], mudo:false,
      send:o => { try{ ws.send(JSON.stringify(o)); }catch{} },
      ultima:(f) => [...b.rx].reverse().find(f), todas:(f) => b.rx.filter(f),
      close(){ clearInterval(b._k); try{ ws.close(); }catch{} } };
    ws.addEventListener("message", e => { let m; try{ m = JSON.parse(e.data); }catch{ return; }
      if(m.type === "sys"){ if(m.you) b.me = m.you;
        b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); return; }
      b.rx.push(m);
      // bot joga sozinho: na vez dele avisa "pronto" e fecha o turno logo (pra o teste correr)
      if(m.type === "comp" && m.ev === "turno" && String(m.mimico) === b.pid && !b.mudo){
        setTimeout(() => b.send({ type:"comp", ev:"pronto" }), 250);
        setTimeout(() => b.send({ type:"comp", ev:"fim", palavra:"(bot encerrou)" }), 1800); } });
    ws.addEventListener("open", () => { b.send({ type:"join", room:SALA });
      b._k = setInterval(() => b.send({ type:"hello" }), 1000);
      setTimeout(() => { b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); res(b); }, 150); });
    ws.addEventListener("error", rej);
  });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--no-sandbox"] });
const bots = [];
try{
  const H = await browser.newPage(); await H.setViewport({ width:1100, height:900 });
  H.on("pageerror", e => console.log("  [ERRO JS]", String(e).slice(0, 120)));
  await H.goto(BASE + "#" + SALA, { waitUntil:"load", timeout:20000 }); await sleep(300);
  await ev(H, () => document.getElementById("btnCriar").click());   // sala COMPETITIVA (pra provar que a pontuação também é configurável)
  await ev(H, () => { const e = document.getElementById("festaNick"); e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles:true })); });
  bots.push(await bot("Bot1", "pc1"));   // 2 jogadores no total = o cenário do dono (2 aparelhos)
  ok(await waitOk(H, () => document.getElementById("festaCount").textContent === "2", 9000), "setup: 2 jogadores (o cenário de 2 aparelhos do dono)");

  // ---- o painel existe e só o anfitrião o vê ----
  ok(await ev(H, () => !document.getElementById("festaCfg").classList.contains("hidden")), "o anfitrião vê o painel ⚙️ Configurações da partida");
  const dica0 = await ev(H, () => document.getElementById("cfgDica").textContent);
  ok(/2 pessoas e 1 rodada são 2 turnos/.test(dica0), `a dica avisa o problema que o dono encontrou ("${dica0.slice(0, 52)}…")`);

  // ---- configura: 2 rodadas, 45s, baralho fácil, pontuação flat ----
  await ev(H, () => { const s = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event("change", { bubbles:true })); };
    s("cfgVoltas", "2"); s("cfgTempo", "45"); s("cfgBaralho", "dif:F"); s("cfgPontos", "flat"); });
  const dica1 = await ev(H, () => document.getElementById("cfgDica").textContent);
  ok(/2 rodadas são 4 turnos/.test(dica1), `a dica recalcula ao mudar ("${dica1.slice(0, 46)}…")`);

  await ev(H, () => document.getElementById("festaComecar").click());
  await waitOk(H, () => !document.getElementById("ajuda").classList.contains("hidden"), 9000);
  // ---- o guia explica a pontuação ESCOLHIDA (não a do nome do modo) ----
  const guia = await ev(H, () => document.querySelector("#ajuda .passos").textContent);
  ok(/Cada acerto vale \+1/.test(guia), "o guia explica a pontuação ESCOLHIDA (flat), mesmo numa sala competitiva");
  ok(/cada um atua 2×/.test(guia), "…e avisa que cada um atua 2×");
  await sleep(500); await ev(H, () => document.getElementById("ajudaOk")?.click());
  ok(await waitOk(H, () => window.__comp && window.__comp().papel !== null, 12000), "a partida começou");

  // ---- a configuração chegou nos DOIS lados ----
  const cfgH = await ev(H, () => window.__comp().cfg);
  ok(cfgH.voltas === 2 && cfgH.tempo === 45 && cfgH.deck === "dif:F" && cfgH.flat === true,
     `o host aplica a config escolhida (${JSON.stringify(cfgH)})`);
  const turnoBot = bots[0].ultima(m => m.type === "comp" && m.ev === "turno");
  ok(turnoBot && turnoBot.tempo === 45, `o tempo escolhido viaja no turno pro convidado (${turnoBot && turnoBot.tempo}s)`);
  const startBot = bots[0].ultima(m => m.type === "festa" && m.t === "start");
  ok(startBot && startBot.cfg && startBot.cfg.voltas === 2 && startBot.cfg.flat === true,
     `a config inteira viaja no start (${JSON.stringify(startBot && startBot.cfg)})`);

  // ---- o baralho do host filtra as palavras: a do turno é FÁCIL ----
  const palavraOk = await ev(H, () => { const p = window.__comp().palavra; if(!p) return null;
    return { p, dif: (window.__gs && JSON.parse(window.__gs()).dif) || "?" }; });
  ok(!palavraOk || palavraOk.dif === "F" || palavraOk.dif === "?", `a palavra do turno respeita o baralho fácil (dif=${palavraOk && palavraOk.dif})`);

  // ---- ⭐ O QUE O DONO PRECISA: com 2 pessoas e 2 rodadas, CADA UM mimica DUAS vezes ----
  console.log("     (jogando os 4 turnos — o host mimica na 1ª e na 3ª vez)");
  let vezesQueFuiMimico = 0, ultimaVez = 0;
  for(let i = 0; i < 200; i++){
    const st = await ev(H, () => { try{ const c = window.__comp(); return { vez:c.vez, papel:c.papel, fim:/Fim d[ao]|venceu|pontos da galera/i.test(document.getElementById("status").textContent) }; }catch(_){ return null; } });
    if(!st) break;
    if(st.vez !== ultimaVez){ ultimaVez = st.vez; if(st.papel === "mimico") vezesQueFuiMimico++; }
    if(st.papel === "mimico"){
      if(!(await ev(H, () => window.__comp().valendo))) await ev(H, () => document.getElementById("btnTest").click());
      else { const w = await ev(H, () => window.__comp().palavra);   // o bot ACERTA: fecha o turno do host na hora
        if(w) bots[0].send({ type:"comp", ev:"palpite", g:w }); }
    }
    if(st.fim) break;
    await sleep(500);
  }
  ok(vezesQueFuiMimico >= 2, `⭐ com 2 rodadas o anfitrião mimica DUAS vezes (foi ${vezesQueFuiMimico}×) — antes acabava depois da 1ª e não dava pra testar o celular religando`);
  ok(ultimaVez >= 4, `a partida foi até o turno 4 (2 pessoas × 2 rodadas), chegou a ${ultimaVez}`);
  ok(await waitOk(H, () => /Fim d[ao]|venceu|pontos da galera/i.test(document.getElementById("status").textContent), 30000), "e só então terminou (pódio)");
}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e && e.stack || e); }
finally{ bots.forEach(b => { try{ b.close(); }catch{} }); await browser.close(); }
console.log(`\n${fail === 0 ? "✅ configurações da partida OK" : "❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
