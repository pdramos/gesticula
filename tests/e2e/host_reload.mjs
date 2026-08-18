// host_reload.mjs — REGRESSOR do residual apontado na revisão do /festa:
// a "vaga reservada" cobre a reconexão do WebSocket, mas NÃO cobria o caso mais provável no celular —
// o anfitrião RECARREGA a página (F5, ou o sistema descarta a aba por memória). A URL dele não tem
// ?f=1/?cp=1, então ele voltava pelo menu como visitante comum: `souHost=false`, ninguém reivindicava a
// sala e a festa em andamento ficava SEM autoridade (nenhum turno novo sai).
// Fix: a aba lembra que é a dona da sala (sessionStorage gest_festa_host) e volta direto pro lobby dela
// como anfitrião — o token do host já sobrevivia ao reload, então ele reivindica a sala de volta.
// Uso:  PORT=8794 node server.js &   node tests/e2e/host_reload.mjs
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = process.env.FESTA_BROWSER_PORT || 8794;
const BASE = `http://localhost:${PORT}/jogonet.html`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SALA = "HOSTRELOAD";
let pass = 0, fail = 0;
const ok = (c, m) => { if(c){ pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
const waitOk = async (p, fn, ms, ...a) => { try{ await p.waitForFunction(fn, { timeout:ms, polling:150 }, ...a); return true; }catch(_){ return false; } };

function bot(nome, pid){
  return new Promise((res, rej) => {
    const ws = new WebSocket(WS);
    const b = { nome, pid, me:null, host:null, rx:[],
      send:o => { try{ ws.send(JSON.stringify(o)); }catch{} },
      ultima:(f) => [...b.rx].reverse().find(f),
      close(){ clearInterval(b._k); try{ ws.close(); }catch{} } };
    ws.addEventListener("message", e => { let m; try{ m = JSON.parse(e.data); }catch{ return; }
      if(m.type === "sys"){ if(m.you) b.me = m.you; if(m.host !== undefined) b.host = m.host;
        b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); return; }
      b.rx.push(m); });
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
  for(let i = 0; i < 3; i++) bots.push(await bot("Bot" + (i + 1), "pr" + i));
  ok(await waitOk(H, () => document.getElementById("festaCount").textContent === "4", 9000), "setup: festa de 4 com o anfitrião real");
  const hostAntes = bots[0].host;
  ok(!!hostAntes, "a sala reconhece o anfitrião antes do reload");
  await ev(H, () => document.getElementById("festaComecar").click());
  await waitOk(H, () => !document.getElementById("ajuda").classList.contains("hidden"), 9000);
  await sleep(600); await ev(H, () => document.getElementById("ajudaOk")?.click());
  ok(await waitOk(H, () => window.__comp && window.__comp().papel !== null, 12000), "a festa começou (turno 1)");

  // ---- O ANFITRIÃO RECARREGA (F5 / aba descartada pelo sistema) ----
  console.log("  == F5 no anfitrião ==");
  await H.reload({ waitUntil:"load", timeout:20000 });
  await sleep(1200);
  const souHost = await ev(H, () => { try{ return !!(window.__comp && window.__comp().souHost); }catch(_){ return false; } });
  ok(souHost, "depois do F5 a aba volta como ANFITRIÃO (não cai no menu como visitante)");
  ok(await ev(H, () => !document.getElementById("festaLobby").classList.contains("hidden")),
     "…direto no lobby da sala dele (com o roster e o botão de começar), não na tela 'Como vamos jogar?'");
  ok(await waitOk(H, () => document.getElementById("festaSalaIn").value === "HOSTRELOAD", 4000), "…e na MESMA sala (o código não muda)");
  // o `bots` vive no Node, não na página — espera aqui fora (waitForFunction roda no contexto do navegador)
  const reancorou = await (async () => { for(let i = 0; i < 40; i++){ if(bots[0].host && bots[0].host !== hostAntes) return true; await sleep(250); } return false; })();
  ok(reancorou, `o servidor re-carimba a autoridade no cid NOVO dele (antes=${hostAntes} depois=${bots[0].host}) — a sala tem dono de novo`);
  ok(await waitOk(H, () => Number(document.getElementById("festaCount").textContent) >= 4, 6000),
     `…e a galera continua lá (${await ev(H, () => document.getElementById("festaCount").textContent)} na sala)`);

  // ---- e a festa volta a andar: ele recomeça e os convidados recebem turno de novo ----
  bots.forEach(b => { b.rx.length = 0; });
  await ev(H, () => { const b = document.getElementById("festaComecar"); if(b){ b.disabled = false; b.click(); } });
  await waitOk(H, () => !document.getElementById("ajuda").classList.contains("hidden"), 9000);
  await sleep(500); await ev(H, () => document.getElementById("ajudaOk")?.click());
  ok(await waitOk(H, () => window.__comp().papel !== null, 15000), "o anfitrião consegue RECOMEÇAR a partida depois do reload");
  const chegou = await (async () => { for(let i = 0; i < 60; i++){ if(bots.some(b => b.ultima(m => m.type === "comp" && m.ev === "turno"))) return true; await sleep(250); } return false; })();
  ok(chegou, "…e o turno novo CHEGA nos convidados (a festa voltou a andar pra todo mundo)");
}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e && e.stack || e); }
finally{ bots.forEach(b => { try{ b.close(); }catch{} }); await browser.close(); }
console.log(`\n${fail === 0 ? "✅ anfitrião sobrevive ao reload" : "❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
