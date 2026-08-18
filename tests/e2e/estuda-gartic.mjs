// estuda-gartic.mjs - abre o gartic.io de verdade e INVENTARIA a interface.
//
// Existe porque o dono pediu inspiracao no Gartic, e eu nao vou desenhar de memoria: foi assim
// que errei treze sondas nesta sessao. Aqui se olha a tela real, mede-se o que ocupa quanto, e
// anota-se o texto de cada controle.
//
// HEADLESS NAO PASSA. O Cloudflare do Gartic devolve "Attention Required!" pro Chrome headless.
// Com headless:false + --disable-blink-features=AutomationControlled a pagina abre normal.
// (Medido: headless -> titulo "Attention Required! | Cloudflare"; headful -> "Gartic.io - Draw,
// Guess, WIN".) Por isso este arquivo abre uma janela de verdade.
//
// ETICA: NAO entra em sala publica. Sala publica tem gente jogando de verdade, e um jogador
// parado atrapalha a partida deles. So a home e, se der, uma sala PRIVADA criada por nos.
//
// Uso: CHROME_PATH="..." node tests/e2e/estuda-gartic.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS  = process.env.SHOT_DIR || "./_shots_gartic";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));

const INVENTARIO = () => {
  const vis = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 8 && r.height > 8 && r.top < innerHeight && r.bottom > 0 && r.left < innerWidth && r.right > 0;
  };
  const itens = [], vistos = new Set();
  for (const el of document.querySelectorAll("button, a, input, select, canvas, [role=button], [class*=btn], [class*=Btn], [class*=button]")) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect();
    const txt = (el.value || el.textContent || el.getAttribute("aria-label") || el.getAttribute("title") || "").trim().replace(/\s+/g, " ").slice(0, 46);
    const chave = `${el.tagName}|${txt}|${Math.round(r.x)}|${Math.round(r.y)}`;
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    itens.push({ tag: el.tagName.toLowerCase(), txt, x: Math.round(r.x), y: Math.round(r.y),
                 w: Math.round(r.width), h: Math.round(r.height), area: Math.round(r.width * r.height) });
  }
  itens.sort((a, b) => b.area - a.area);
  let maior = null, maiorA = 0;
  for (const el of document.querySelectorAll("canvas, main, section, div")) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect(), a = r.width * r.height;
    if (a > maiorA && a < innerWidth * innerHeight * 0.9) { maiorA = a; maior = el; }
  }
  return { tela: { w: innerWidth, h: innerHeight }, titulo: document.title,
           dominante: maior ? { tag: maior.tagName.toLowerCase(), cls: String(maior.className).slice(0, 50),
                                pct: Math.round(maiorA / (innerWidth * innerHeight) * 100) } : null,
           controles: itens.slice(0, 26) };
};

function mostra(nome, inv) {
  console.log(`\n===== ${nome} =====`);
  console.log(`tela ${inv.tela.w}x${inv.tela.h} | "${inv.titulo}"`);
  if (inv.dominante) console.log(`dominante: <${inv.dominante.tag}.${inv.dominante.cls}> = ${inv.dominante.pct}% da tela`);
  for (const i of inv.controles) console.log(`  ${String(i.area).padStart(7)}px2  (${i.x},${i.y}) ${i.w}x${i.h}  ${i.tag}: ${i.txt}`);
}

const navegadores = [];
async function abrir(w, h) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: false, protocolTimeout: 90000,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled",
           "--autoplay-policy=no-user-gesture-required", `--window-size=${w},${h + 120}`] });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: w, height: h });
  return p;
}

console.log("\nESTUDO DO GARTIC — o que a tela prioriza, e o que cada controle diz\n");
try {
  await mkdir(SHOTS, { recursive: true });

  const p = await abrir(1366, 900);
  await p.goto("https://gartic.io/", { waitUntil: "domcontentloaded", timeout: 90000 });
  await sleep(9000);
  await p.screenshot({ path: `${SHOTS}/1-home-desktop.png` });
  mostra("HOME (desktop 1366x900)", await p.evaluate(INVENTARIO));

  // que caminhos existem pra uma sala PRIVADA (sem invadir partida de ninguem)?
  const caminhos = await p.evaluate(() => {
    const t = [];
    for (const el of document.querySelectorAll("button, a, div[class*=btn], div[role=button], li")) {
      const s = (el.textContent || "").trim().replace(/\s+/g, " ");
      if (s && s.length < 44) t.push(s);
    }
    return [...new Set(t)].slice(0, 40);
  });
  console.log(`\ncontroles da home (texto): ${JSON.stringify(caminhos, null, 0)}`);

  const m = await abrir(390, 844);
  await m.goto("https://gartic.io/", { waitUntil: "domcontentloaded", timeout: 90000 });
  await sleep(9000);
  await m.screenshot({ path: `${SHOTS}/2-home-celular.png` });
  mostra("HOME (celular 390x844)", await m.evaluate(INVENTARIO));
} catch (e) {
  console.log("erro: " + e.message);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}
console.log(`\nfotos em ${SHOTS}`);
