// host_forge_kill.mjs — REGRESSOR do bug achado na revisão do /festa:
// o gate de eventos-de-host protegia SÓ o convidado. O HOST — a única autoridade da sala — aceitava
// turno/placar/revela/fim_jogo vindos de qualquer um. Com UMA mensagem, um convidado punha o host num
// pódio falso, matava o compTimer e CONGELAVA a festa inteira (nenhum turno novo saía). Também dava pra
// travar o palpite do host (placar forjado) e trocar o papel dele no meio da vez (turno forjado).
// Fix: `if(souHost && eventoDoHost) return` — o host aplica os próprios eventos por chamada local, então
// evento-de-host chegando pela rede é sempre forjado.
// Uso:  PORT=8794 node server.js &   node tests/e2e/host_forge_kill.mjs
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = process.env.FESTA_BROWSER_PORT || 8794;
const BASE = `http://localhost:${PORT}/jogonet.html`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SALA = "HOSTFORGE";
let pass = 0, fail = 0;
const ok = (c, m) => { if(c){ pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
const waitOk = async (p, fn, ms, ...a) => { try{ await p.waitForFunction(fn, { timeout:ms, polling:150 }, ...a); return true; }catch(_){ return false; } };

function bot(nome, pid){
  return new Promise((res, rej) => {
    const ws = new WebSocket(WS);
    const b = { nome, pid, me:null,
      send:o => { try{ ws.send(JSON.stringify(o)); }catch{} },
      close(){ clearInterval(b._k); try{ ws.close(); }catch{} } };
    ws.addEventListener("message", e => { let m; try{ m = JSON.parse(e.data); }catch{ return; }
      if(m.type === "sys"){ if(m.you) b.me = m.you;
        b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); } });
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
  const H = await browser.newPage(); await H.setViewport({ width:1100, height:850 });
  H.on("pageerror", e => console.log("  [ERRO JS]", String(e).slice(0, 120)));
  await H.goto(BASE + "#" + SALA, { waitUntil:"load", timeout:20000 }); await sleep(300);
  await ev(H, () => document.getElementById("btnFesta").click());
  await ev(H, () => { const e = document.getElementById("festaNick"); e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles:true })); });
  for(let i = 0; i < 3; i++) bots.push(await bot("Bot" + (i + 1), "pk" + i));
  ok(await waitOk(H, () => document.getElementById("festaCount").textContent === "4", 9000), "setup: festa de 4 (host real + 3 bots)");
  await ev(H, () => document.getElementById("festaComecar").click());
  await waitOk(H, () => !document.getElementById("ajuda").classList.contains("hidden"), 9000);
  await sleep(600); await ev(H, () => document.getElementById("ajudaOk")?.click());
  ok(await waitOk(H, () => window.__comp && window.__comp().papel !== null, 12000), "o jogo começou (turno 1)");
  const vez0 = await ev(H, () => window.__comp().vez);
  const papel0 = await ev(H, () => window.__comp().papel);

  // ---- ataque 1: fim_jogo forjado (o que CONGELAVA a festa) ----
  bots[0].send({ type:"comp", ev:"fim_jogo", ranking:[{ pid:"pk0", nome:"INVASOR", pontos:999 }] });
  await sleep(1200);
  const podioFalso = await ev(H, () => /INVASOR|999|Fim da festa/i.test(document.getElementById("ovBig").textContent + " " + document.getElementById("ovSub").textContent + " " + document.getElementById("status").textContent));
  ok(!podioFalso, "fim_jogo FORJADO por convidado NÃO leva o host a um pódio falso");
  ok(await ev(H, () => window.__comp().jogo && window.__comp().jogo.ativo === true), "…e o turno do host continua ativo (a festa não congelou)");

  // ---- ataque 2: placar forjado (travava o palpite do host e mentia o troféu) ----
  bots[1].send({ type:"comp", ev:"placar", placar:[{ pid:"pk1", nome:"INVASOR", pontos:9999 }], ultimo:{ pid:await ev(H, () => JSON.parse(window.__gs()) && window.__comp().placar[0].pid), nome:"INVASOR", pts:9999 } });
  await sleep(900);
  ok(await ev(H, () => document.getElementById("placar").textContent.trim() !== "9999"), "placar FORJADO não mexe no troféu do host");
  ok(await ev(H, () => !/9999/.test(document.getElementById("status").textContent)), "…nem escreve '+9999 pontos' no status dele");

  // ---- ataque 3: turno forjado (trocava o papel do host no meio da vez dele) ----
  bots[2].send({ type:"comp", ev:"turno", mimico:"pk2", mimicoCid:bots[2].me, turnoN:98, tempo:60, placar:[{ pid:"pk2", nome:"INVASOR", pontos:0 }] });
  await sleep(900);
  ok(await ev(H, (p) => window.__comp().papel === p, 0, papel0) || (await ev(H, () => window.__comp().papel)) === papel0,
     `turno FORJADO não troca o papel do host no meio da vez (segue ${await ev(H, () => window.__comp().papel)})`);
  ok(await ev(H, (v) => window.__comp().vez === v, 0, vez0) || (await ev(H, () => window.__comp().vez)) === vez0,
     `…nem adianta o contador de vez (segue ${await ev(H, () => window.__comp().vez)})`);

  // ---- a festa continua VIVA: o host toca a câmera e o jogo anda normalmente ----
  await ev(H, () => document.getElementById("btnTest").click());
  ok(await waitOk(H, () => window.__comp().valendo === true, 9000), "depois dos 3 ataques a festa segue jogável (o VALENDO do host sai normal)");
}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e && e.stack || e); }
finally{ bots.forEach(b => { try{ b.close(); }catch{} }); await browser.close(); }
console.log(`\n${fail === 0 ? "✅ host blindado contra evento-de-host forjado" : "❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
