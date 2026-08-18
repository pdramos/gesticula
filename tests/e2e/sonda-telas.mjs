// sonda-telas.mjs - mede a LANDING e o LOBBY: contraste computado, posicao e enquadramento.
//
// Existe porque o bug que o dono viu ("A sala e fechada..." sumindo no fundo) nao aparece em
// asserçao de logica NEM em foto pequena: o texto esta la, com a cor errada. Aqui se calcula o
// contraste real entre a cor do texto e o fundo efetivo (subindo a arvore ate achar quem pinta),
// pela formula de luminancia relativa da WCAG. Abaixo de 4.5 pra texto normal e reprovado.
//
// A sonda-v2.mjs mede a tela EM PARTIDA. Nenhuma das duas cobre o que a outra ve.
//
// Uso: CHROME_PATH="..." ST_BASE=http://localhost:8770 node tests/e2e/sonda-telas.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.ST_BASE || "http://localhost:8770";
const SHOTS  = process.env.SHOT_DIR || "./_shots_telas";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const MEDE = (ids) => {
  const lum = (c) => {
    const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const cores = (s) => [...String(s || "").matchAll(/rgba?\(([^)]+)\)/g)].map((m) => {
    const p = m[1].split(",").map((x) => parseFloat(x));
    return { c: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 };
  });
  // Fundo EFETIVO: sobe a arvore ate achar quem realmente pinta. GRADIENTE conta: um elemento com
  // linear-gradient tem backgroundColor TRANSPARENTE, e a versao anterior desta sonda subia pro pai
  // e comparava texto branco contra a placa clara - reprovava 1.1:1 um botao que na tela esta certo.
  // Falso-positivo treina a gente a ignorar a medicao, o que e pior do que nao medir. Agora devolve
  // TODAS as paradas do gradiente e o contraste reportado e o PIOR caso entre elas.
  const fundoDe = (el) => {
    let n = el;
    while (n && n !== document.documentElement) {
      const cs = getComputedStyle(n);
      const g = cores(cs.backgroundImage).filter((x) => x.a > 0.5);
      if (g.length) return g.map((x) => x.c);
      const b = cores(cs.backgroundColor).find((x) => x.a > 0.5);
      if (b) return [b.c];
      n = n.parentElement;
    }
    return [[26, 18, 46]];   // o palco escuro do tema
  };
  const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };

  const out = [];
  for (const id of ids) {
    const el = id.startsWith(".") ? document.querySelector(id) : document.getElementById(id);
    if (!el) { out.push({ id, existe: false }); continue; }
    if (!vis(el)) { out.push({ id, existe: true, vis: false }); continue; }
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const f = cores(cs.color).find((x) => x.a > 0.5), fundos = fundoDe(el);
    let razao = null;
    if (f) {
      const a = lum(f.c) + 0.05;
      razao = Math.min(...fundos.map((fu) => { const b = lum(fu) + 0.05; return Math.max(a, b) / Math.min(a, b); }));
      razao = Math.round(razao * 10) / 10;   // pior parada do gradiente
    }
    // so cobra contraste de quem tem TEXTO proprio (nao de contêiner vazio)
    const temTexto = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
    // WCAG: texto GRANDE exige 3:1, nao 4.5:1. Grande = >=24px, ou >=18.66px em negrito (14pt bold).
    // Sem esta regra a sonda reprova titulo e botao que a norma aprova - e falso-positivo custa a
    // credibilidade da medicao inteira.
    const px = parseFloat(cs.fontSize) || 16, peso = parseInt(cs.fontWeight, 10) || 400;
    const minimo = (px >= 24 || (px >= 18.66 && peso >= 700)) ? 3 : 4.5;
    out.push({ id, existe: true, vis: true, x: Math.round(r.x), y: Math.round(r.y),
               w: Math.round(r.width), h: Math.round(r.height),
               dentro: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1,
               centrado: Math.abs((r.left + r.right) / 2 - innerWidth / 2) < 24,
               razao, temTexto, minimo, cor: cs.color });
  }
  return { tela: { w: innerWidth, h: innerHeight }, itens: out };
};

const falhas = [];
function mostra(rotulo, m) {
  console.log(`\n===== ${rotulo} (${m.tela.w}x${m.tela.h}) =====`);
  for (const i of m.itens) {
    if (!i.existe) { console.log(`  ${i.id.padEnd(12)} NAO EXISTE`); continue; }
    if (!i.vis) { console.log(`  ${i.id.padEnd(12)} escondido`); continue; }
    const av = [];
    if (!i.dentro) { av.push("FORA DA TELA"); falhas.push(`${rotulo}: ${i.id} fora da tela`); }
    if (i.temTexto && i.razao !== null && i.razao < i.minimo) { av.push(`CONTRASTE ${i.razao}:1`); falhas.push(`${rotulo}: ${i.id} contraste ${i.razao}:1 (minimo ${i.minimo})`); }
    console.log(`  ${i.id.padEnd(12)} ${String(i.w).padStart(4)}x${String(i.h).padStart(3)} em (${i.x},${i.y})` +
      (i.temTexto && i.razao !== null ? `  contraste ${String(i.razao).padStart(4)}:1 (min ${i.minimo})` : "") +
      (av.length ? `   <-- ${av.join(" · ")}` : ""));
  }
}

const navegadores = [];
async function abrir(w, h) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"] });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: w, height: h, deviceScaleFactor: 2 });
  return p;
}

const LANDING = [".hero", ".logo", ".tag", ".inicio", ".inicio-tit", "euAv", "festaNick", "euLang",
                 ".eu-nota", ".inicio-acoes", ".btn.acao.criar", ".btn.acao.entrar", ".privacy", ".foot"];
const LOBBY   = [".brand", "brand-sub-x", "lobby", "btnCriar", "btnEntrar", "status", ".privacy"];

console.log(`\nSONDA DAS TELAS - landing e lobby (contraste + enquadramento)\n`);
try {
  await mkdir(SHOTS, { recursive: true });
  for (const [w, h, nome] of [[1366, 900, "desktop"], [390, 844, "celular"]]) {
    const p = await abrir(w, h);
    await p.goto(`${BASE}/index.html`, { waitUntil: "load", timeout: 60000 });
    await sleep(2500);
    mostra(`LANDING ${nome}`, await ev(p, MEDE, LANDING));
    await p.screenshot({ path: `${SHOTS}/landing-${nome}.png` });

    const q = await abrir(w, h);
    await q.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 60000 });
    await q.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 30000 });
    await sleep(2000);
    mostra(`LOBBY ${nome}`, await ev(q, MEDE, [".brand-sub", ".lobby-q", ".lobby-sub",
      ".eu-card", "euAv", ".eu-l", "festaNick", "btnCriar", "btnEntrar", "status", ".privacy"]));
    await q.screenshot({ path: `${SHOTS}/lobby-${nome}.png` });
    // a grade de avatares so existe depois do clique: mede aberta, que e como a pessoa a ve
    await ev(q, () => document.getElementById("euAv")?.click());
    await sleep(500);
    mostra(`LOBBY ${nome} - grade de avatares aberta`, await ev(q, MEDE, [".eu-grade", ".eu-op"]));
    await q.screenshot({ path: `${SHOTS}/lobby-avatares-${nome}.png` });
  }
  // ===== A IDENTIDADE ATRAVESSA? =====
  // O ponto do cartao na tela inicial e nao precisar redigitar nada depois. Aqui se escolhe avatar
  // e nome no index.html, navega pro jogo NA MESMA ABA (que e o que o botao faz) e confere se
  // chegou. Sem isto, o cartao seria enfeite: bonito na landing e esquecido na sala.
  console.log(`\n===== A IDENTIDADE ATRAVESSA DA LANDING PRO JOGO? =====`);
  const p = await abrir(390, 844);
  await p.goto(`${BASE}/index.html`, { waitUntil: "load", timeout: 60000 });
  await sleep(1800);
  await ev(p, () => document.getElementById("euAv")?.click());
  await sleep(400);
  await ev(p, () => document.querySelectorAll("#euGrade .eu-op")[4]?.click());   // 5o avatar (indice 4)
  await ev(p, () => { const i = document.getElementById("festaNick");
    i.value = "Tia Cida"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await ev(p, () => { const s = document.getElementById("euLang");
    s.value = "en"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await sleep(400);
  const naLanding = await ev(p, () => ({ av: localStorage.getItem("gest_av"),
    nome: localStorage.getItem("gest_nome"), lang: localStorage.getItem("gest_lang") }));
  console.log(`  escolhido na landing: ${JSON.stringify(naLanding)}`);

  await p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 60000 });   // mesma aba, como o botao faz
  await p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 30000 });
  await sleep(1800);
  const noJogo = await ev(p, () => ({
    nome: document.getElementById("festaNick")?.value || "",
    avEmoji: document.getElementById("euAvEm")?.textContent || "",
    cfgIdioma: document.getElementById("cfgIdioma")?.value || "",
  }));
  console.log(`  chegou no jogo:       ${JSON.stringify(noJogo)}`);
  const okNome = noJogo.nome === "Tia Cida";
  const okAv   = !!noJogo.avEmoji && noJogo.avEmoji !== "🦊";   // trocou pro 5o, entao nao e mais o padrao
  const okLang = noJogo.cfgIdioma === "en";
  for (const [ok, o_que] of [[okNome, "o nome"], [okAv, "o avatar"], [okLang, "o idioma pre-preenche a opcao da partida"]]) {
    console.log(`  ${ok ? "ok   " : "FALHA"} ${o_que} atravessa`);
    if (!ok) falhas.push(`identidade: ${o_que} nao atravessou`);
  }
  await p.screenshot({ path: `${SHOTS}/identidade-no-jogo.png` });
} catch (e) {
  console.log("erro: " + e.message + "\n" + e.stack);
  falhas.push("execucao: " + e.message);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

console.log("\n" + "=".repeat(70));
if (falhas.length) { console.log("FALHOU:"); for (const f of falhas) console.log("  - " + f); }
else console.log("nenhum texto ilegivel e nada fora da tela");
console.log(`fotos em ${SHOTS}`);
process.exit(falhas.length ? 1 : 0);
