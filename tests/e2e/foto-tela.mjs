// foto-tela.mjs - fotografa a tela REAL do jogo em partida, nos dois papeis.
// Existe pra decidir layout olhando, nao de memoria. Usa video de gente de verdade na camera,
// senao a foto mostra barras coloridas e nao da pra julgar o que compete com o palco.
//
// Uso: FT_BASE=http://localhost:8770 node tests/e2e/foto-tela.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.FT_BASE || "http://localhost:8770";
const VIDEO  = resolve(process.env.FT_VIDEO || "_media/silent_cif.y4m");
const SHOTS  = process.env.SHOT_DIR || "./_shots_tela";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const BASE_ARGS = [
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
const navegadores = [];
async function abrir(comVideo, w, h) {
  const args = comVideo ? BASE_ARGS.concat([`--use-file-for-fake-video-capture=${VIDEO}`]) : BASE_ARGS;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  await p.bringToFront();
  return p;
}

// inventario do que esta OCUPANDO a tela: cada elemento visivel, com area e posicao.
// E o dado que falta pra discutir "lixo na tela" sem achismo.
const INVENTARIO = () => {
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && r.top < innerHeight && r.bottom > 0; };
  const alvo = ["gamebar","tempo","rodPill","compScore","placar","peers","mimicoWord","palavra","catM",
                "mimicoCtl","cenaCtl","adivCtl","palpite","feedback","termo","reacoes","status","dev",
                "btnCam","btnCel","btnTest","btnPula","btnVoz","vozJogo","segCena","segFiltro","stats",
                "privCam","camAjuda","vazio","invite","zoeira","out","outr"];
  const itens = [];
  for (const id of alvo) {
    const el = document.getElementById(id); if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    itens.push({ id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
                 area: Math.round(r.width * r.height),
                 txt: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 44) });
  }
  itens.sort((a, b) => b.area - a.area);
  const tela = innerWidth * innerHeight;
  const palco = itens.find((i) => i.id === "out" || i.id === "outr");
  return { tela: { w: innerWidth, h: innerHeight },
           pctPalco: palco ? Math.round(palco.area / tela * 100) : 0,
           visiveis: itens.length, itens };
};

console.log(`\nGESTICULA! - foto da tela real em partida\n`);
try {
  await mkdir(SHOTS, { recursive: true });
  const sala = "FT" + Math.random().toString(36).slice(2, 6).toUpperCase();

  // celular retrato: e onde a bagunca aperta
  const mim = await abrir(true, 390, 844);
  await mim.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await mim.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 40000 });
  await ev(mim, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(mim, () => document.getElementById("btnCriar")?.click());
  await sleep(2000);
  await ev(mim, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Pedro"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(mim, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "90"; s.dispatchEvent(new Event("change", { bubbles: true })); } });
  await mim.screenshot({ path: `${SHOTS}/1-lobby-celular.png` });

  const adiv = await abrir(false, 390, 844);
  await adiv.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await adiv.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 30000 });
  await ev(adiv, () => document.getElementById("btnEntrar")?.click());
  await sleep(400);
  await ev(adiv, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
    i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
  await sleep(1500);
  await ev(adiv, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Ana"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(1500);

  const adiv2 = await abrir(false, 1280, 800);   // um no desktop, pra comparar
  await adiv2.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await adiv2.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 30000 });
  await ev(adiv2, () => document.getElementById("btnEntrar")?.click());
  await sleep(400);
  await ev(adiv2, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
    i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
  await sleep(1500);
  await ev(adiv2, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Rui"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(2000);

  await ev(mim, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const p of [mim, adiv, adiv2]) { try { await ev(p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(3000);
  await mim.screenshot({ path: `${SHOTS}/2-prepara-mimico.png` });

  await mim.bringToFront();
  await ev(mim, () => document.getElementById("btnCam")?.click());
  // espera o relogio ANDAR (unica prova de VALENDO)
  { const fim = Date.now() + 60000; let ant = null;
    while (Date.now() < fim) { const t = await ev(adiv, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
      if (ant != null && t != null && t > 0 && t < ant) break; ant = t; await sleep(1200); } }
  await sleep(2500);

  // um palpite errado, pra o termometro (frio/quente) aparecer na foto
  await ev(adiv, () => { const i = document.getElementById("palpite"); if (i && !i.disabled) { i.value = ""; i.focus(); } });
  await adiv.keyboard.type("cachorro pulando", { delay: 10 });
  await adiv.keyboard.press("Enter");
  await sleep(2500);

  await mim.screenshot({ path: `${SHOTS}/3-JOGO-mimico-celular.png` });
  await adiv.screenshot({ path: `${SHOTS}/4-JOGO-adivinhador-celular.png` });
  await adiv2.screenshot({ path: `${SHOTS}/5-JOGO-adivinhador-desktop.png` });

  const invMim = await ev(mim, INVENTARIO);
  const invAdiv = await ev(adiv, INVENTARIO);
  console.log("=== MIMICO (celular 390x844) ===");
  console.log(`palco ocupa ${invMim.pctPalco}% da tela | ${invMim.visiveis} elementos visiveis`);
  for (const i of invMim.itens) console.log(`  ${String(i.area).padStart(6)}px2  ${i.id.padEnd(12)} ${i.w}x${i.h} em (${i.x},${i.y})  ${i.txt}`);
  console.log("\n=== ADIVINHADOR (celular 390x844) ===");
  console.log(`palco ocupa ${invAdiv.pctPalco}% da tela | ${invAdiv.visiveis} elementos visiveis`);
  for (const i of invAdiv.itens) console.log(`  ${String(i.area).padStart(6)}px2  ${i.id.padEnd(12)} ${i.w}x${i.h} em (${i.x},${i.y})  ${i.txt}`);
} catch (e) {
  console.log("erro: " + e.message + "\n" + e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}
console.log(`\nfotos em ${SHOTS}`);
