// frame-drop.mjs — os quadros do mimico CHEGAM no adivinhador e sao DESCARTADOS?
//
// Medicao anterior (camera-video.mjs, producao, competitivo, 3 jogadores):
//   mimico  #vid  960x540 -> 6 hashes distintos em 6 amostras (video andando)
//   jogador #outr 384x216 -> 6 amostras com o MESMO hash em 15s (quadro parado)
// Ou seja: um quadro chegou e nunca mais.
//
// HIPOTESE, de jogonet.js:1430-1432:
//   if(m && m.type==="frame"){
//     if(compMimicoCid && m.cid && m.cid!==compMimicoCid) return;   // <- descarta calado
//     if(compPapel!=="mimico" && pipe && pipe._drawFrame) pipe._drawFrame(m); return; }
// Com compMimicoCid vazio o quadro passa; depois de preenchido, todo quadro com cid
// diferente e descartado. Se o cid do mimico no turno nao bater com o cid de quem envia,
// o video congela no primeiro quadro.
//
// ESTE ARQUIVO NAO DEDUZ: ele CONTA. No adivinhador, instrumenta o transporte e o desenho,
// e reporta quantos quadros chegaram, de quais cids, e quantos foram desenhados.
//
// Uso: node tests/e2e/frame-drop.mjs        (producao)
//      FD_BASE=http://localhost:8770 node tests/e2e/frame-drop.mjs

import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.FD_BASE || "https://gesticula.onrender.com";
const N      = Math.max(2, Math.min(4, Number(process.env.FD_N || 3)));
const sala   = "FD" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms) { try { await p.waitForFunction(fn, { timeout: ms, polling: 250 }); return true; } catch { return false; } }

console.log(`\nGESTICULA! — os quadros chegam e sao descartados?`);
console.log(`alvo=${BASE}  jogadores=${N}  sala=${sala}\n`);

// Um navegador POR JOGADOR. Ler pixel de canvas se mostrou traicoeiro (o #outr do
// adivinhador tem imagem estatica de espera que passa por "video chegou"), entao este
// arquivo NAO le canvas: ele CONTA quadros no transporte e no desenho. E o unico numero
// que nao mente ate agora.
const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
const navegadores = [];
const abas = [];

// Instrumentacao injetada ANTES do script da pagina: embrulha o WebSocket para contar
// TODA mensagem type:"frame" que entra, com o cid do remetente. Assim da para separar
// "nao chegou" de "chegou e foi descartado" — que sao bugs diferentes, em lugares diferentes.
const SONDA = () => {
  window.__fd = { recebidos: 0, porCid: {}, desenhados: 0, primeiroCid: null, ultimoCid: null };
  const OrigWS = window.WebSocket;
  window.WebSocket = function (...a) {
    const ws = new OrigWS(...a);
    ws.addEventListener("message", (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m && m.type === "frame") {
        window.__fd.recebidos++;
        const c = m.cid || "(sem cid)";
        window.__fd.porCid[c] = (window.__fd.porCid[c] || 0) + 1;
        if (!window.__fd.primeiroCid) window.__fd.primeiroCid = c;
        window.__fd.ultimoCid = c;
      }
    });
    return ws;
  };
  window.WebSocket.prototype = OrigWS.prototype;
  Object.assign(window.WebSocket, OrigWS);
};

async function abrir(rotulo) {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: "new", protocolTimeout: 60000, args: ARGS,
  });
  navegadores.push(browser);
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 780 });
  await p.evaluateOnNewDocument(SONDA);
  await p.bringToFront();   // headless "new" marca a pagina como oculta ate ser ativada
  return { p, rotulo };
}

try {
  const host = await abrir("anfitriao"); abas.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await ate(host.p, () => !!document.getElementById("btnCriar"), 25000);
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); abas.push(j);
    await j.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
    await ate(j.p, () => !!document.getElementById("btnEntrar"), 25000);
    await ev(j.p, () => document.getElementById("btnEntrar")?.click());
    await sleep(400);
    await ev(j.p, (s) => {
      const i = document.getElementById("codeIn"); if (!i) return;
      i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }, sala);
    await sleep(1500);
    await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1200);
  }
  await sleep(2500);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of abas) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  // quem e o mimico, e qual o cid dele segundo cada aba
  let mimico = null;
  for (const j of abas) {
    const papel = await ev(j.p, () => { try { return window.__comp?.()?.papel ?? null; } catch { return null; } });
    if (papel === "mimico") { mimico = j; break; }
  }
  if (!mimico) throw new Error("sem mimico");
  console.log(`  mimico: ${mimico.rotulo}`);

  // conta o desenho: embrulha pipe._drawFrame na aba de cada adivinhador
  for (const j of abas) {
    if (j === mimico) continue;
    await ev(j.p, () => {
      const p = window.__pipe?.();               // __pipe e FUNCAO (jogonet.js:803)
      if (!p || !p._drawFrame || p.__fdWrap) return;
      const orig = p._drawFrame.bind(p);
      p._drawFrame = (m) => { window.__fd.desenhados++; return orig(m); };
      p.__fdWrap = true;
    });
  }

  // ABA EM PRIMEIRO PLANO. Sem isto o requestAnimationFrame da aba do mimico fica MORTO
  // (documentado no CLAUDE.md do projeto, medido em 05/08/2026) — o pipe._loop nao roda e
  // NENHUM quadro e transmitido. Com 3 abas abertas so a ultima fica visivel, entao o
  // mimico ficava atras e o teste media a limitacao do harness, nao o jogo.
  if (process.env.FD_FRENTE !== "0") { await mimico.p.bringToFront(); await sleep(500); }
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  console.log(`  camera ligada (aba do mimico em ${process.env.FD_FRENTE === "0" ? "SEGUNDO" : "PRIMEIRO"} plano) — coletando 20s...\n`);
  await sleep(20000);

  // o que cada aba viu
  for (const j of abas) {
    const fd = await ev(j.p, () => window.__fd);
    const est = await ev(j.p, () => {
      try {
        const c = window.__comp?.();
        const p = window.__pipe?.();
        return { papel: c?.papel ?? null, mimCid: c?.mimCid ?? null, meuCid: c?.meu ?? null,
                 pipeRunning: !!p?.running, pipeModo: p?.modo ?? null, pipeRole: p?.role ?? null };
      } catch (e) { return { erro: e.message }; }
    });
    console.log(`  ${j.rotulo}${j === mimico ? " (MIMICO)" : ""}`);
    console.log(`     estado : ${JSON.stringify(est)}`);
    console.log(`     quadros: recebidos=${fd.recebidos}  desenhados=${fd.desenhados}`);
    console.log(`     por cid: ${JSON.stringify(fd.porCid)}`);
  }

  console.log("\n  LEITURA:");
  console.log("   recebidos=0                    -> o mimico nao esta transmitindo");
  console.log("   recebidos>0 e desenhados=0     -> chegam e sao DESCARTADOS (o gate do cid)");
  console.log("   recebidos>0 e desenhados=1     -> so o primeiro passa; o resto e descartado");
  console.log("   recebidos ~= desenhados        -> o video anda; o congelamento e outra coisa");
} catch (e) {
  console.log(`\n  [abortou] ${e.message}`);
} finally {
  for (const j of abas) { try { await j.p.close(); } catch {} }
  for (const b of navegadores) { try { await b.close(); } catch {} }
}
