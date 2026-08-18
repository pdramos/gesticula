// sem-camera.mjs — o mimico NEGA a camera. O que os outros veem?
//
// Por que este arquivo existe: em TODA execucao anterior a camera foi concedida
// automaticamente, porque a flag --use-fake-ui-for-media-stream concede no nivel do
// NAVEGADOR, antes da pagina pedir. Nao existe variavel de ambiente que negue: a flag
// precisa SAIR e a negacao tem que vir do CDP (Browser.grantPermissions com a lista
// vazia = tudo que nao esta na lista fica negado).
//
// Isso importa porque gente de verdade nega. Toca "bloquear" sem ler, ou o navegador ja
// tinha a camera bloqueada daquele site. O codigo tem um caminho especifico pra isso:
//   jogonet.js:1501  compProntoSafety = setTimeout(compHostValendo(true), mimCid?20000:6000)
// ou seja, o turno COMECA mesmo sem o mimico no ar. A pergunta e o que os OUTROS veem
// durante os 45-90s seguintes, e se alguem e avisado.
//
// Uso: SC_BASE=http://localhost:8770 node tests/e2e/sem-camera.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.SC_BASE || "http://localhost:8770";
const N      = Math.max(3, Math.min(5, Number(process.env.SC_N || 3)));
const TEMPO  = Number(process.env.SC_TEMPO || 45);
const SHOTS  = process.env.SHOT_DIR || "./_shots_semcam";

const sala  = "SC" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms) { try { await p.waitForFunction(fn, { timeout: ms, polling: 250 }); return true; } catch { return false; } }

// SEM --use-fake-ui-for-media-stream: a permissao volta a ser decidida por quem manda,
// e quem manda passa a ser o CDP.
const ARGS = [
  "--use-fake-device-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [], achados = [];
const achado = (tipo, quem, texto) => achados.push({ tipo, quem, texto: String(texto).slice(0, 700) });

const TELA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().slice(0, 200);
  let c = null; try { c = window.__comp?.(); } catch {}
  // o palco do adivinhador e o #outr; do mimico e o #out
  const pinta = (id) => { const cv = $(id); if (!cv || !cv.width) return null;
    try { const g = cv.getContext("2d"); if (!g) return { semCtx2d: true, w: cv.width, h: cv.height };
      const d = g.getImageData(0, 0, cv.width, cv.height).data; let claros = 0;
      for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i+1] + d[i+2] > 45) claros++;
      return { w: cv.width, h: cv.height, pctClaro: Math.round(claros / (d.length / (4 * 97)) * 100) };
    } catch (e) { return { erro: e.message }; } };
  return {
    papel: c?.papel ?? null, vez: c?.vez ?? null, tempo: c?.tempo ?? null, valendo: c?.valendo ?? null,
    status: txt("status"), ov: { visivel: vis($("ov")), big: txt("ovBig"), sub: txt("ovSub") },
    camAjudaVisivel: vis($("camAjuda")), camAjudaTexto: txt("camAjuda"),
    vazioVisivel: vis($("vazio")), vazioTexto: txt("vazio"),
    palco: { out: pinta("out"), outr: pinta("outr") },
    relogio: txt("tval"),
  };
};
const tela = (j) => ev(j.p, TELA);

async function passo(nome, ok, detalhe = "", fotos = []) {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
  if (!ok) for (const j of fotos) {
    try { await j.p.screenshot({ path: `${SHOTS}/FALHA-${nome.slice(0, 40).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` });
          console.log(`        tela de ${j.rotulo}: ${JSON.stringify(await tela(j))}`); } catch {}
  }
}

const navegadores = [], jogadores = [];

async function abrir(rotulo, negarCamera) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(browser);
  const ctx = browser.defaultBrowserContext();
  // lista vazia = NADA concedido para esta origem. E a unica forma de negar de verdade:
  // sem isto o prompt fica pendente pra sempre no headless, que e outro cenario.
  if (negarCamera) await ctx.overridePermissions(BASE, []);
  else await ctx.overridePermissions(BASE, ["camera", "microphone"]);
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 800 });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  await p.bringToFront();
  return { p, rotulo };
}

console.log(`\nGESTICULA! — o mimico NEGA a camera`);
console.log(`jogadores=${N}  tempo/turno=${TEMPO}s  sala=${sala}  alvo=${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });

  // o anfitriao e o mimico do turno 1 (ordem 0) -> e ele quem nega
  const host = await abrir("anfitriao", true); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await ate(host.p, () => !!document.getElementById("btnCriar"), 25000);
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, (t) => { const s = document.getElementById("cfgTempo"); if (s) { s.value = String(t); s.dispatchEvent(new Event("change", { bubbles: true })); } }, TEMPO);

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`, false); jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
    await ate(j.p, () => !!document.getElementById("btnEntrar"), 25000);
    await ev(j.p, () => document.getElementById("btnEntrar")?.click());
    await sleep(400);
    await ev(j.p, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
      i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
    await sleep(1500);
    await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1200);
  }
  await sleep(2500);
  await passo(`sala montada com ${N} jogadores`, true);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  let mimico = null;
  for (const j of jogadores) { const t = await tela(j); if (t.papel === "mimico") { mimico = j; break; } }
  await passo("a partida definiu um mimico", !!mimico, mimico?.rotulo || "nenhum", jogadores);
  if (!mimico) throw new Error("sem mimico");
  const ehHost = mimico === host;
  await passo("quem nega a camera E o mimico do turno", ehHost, ehHost ? "anfitriao" : `mimico=${mimico.rotulo} (a negacao foi no anfitriao)`, []);
  if (!ehHost) throw new Error("o mimico do turno 1 nao foi o anfitriao — a negacao ficou na pessoa errada");

  const adiv = jogadores.filter((j) => j !== mimico);

  // o mimico TENTA ligar a camera e leva um nao do navegador
  await mimico.p.bringToFront();
  const t0 = Date.now();
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  console.log(`\n  o mimico clicou em Camera e o navegador NEGOU. Observando o turno inteiro...\n`);

  const linha = [];
  let valendoEm = null;
  const fim = Date.now() + (TEMPO + 70) * 1000;
  while (Date.now() < fim) {
    await sleep(5000);
    const s = Math.round((Date.now() - t0) / 1000);
    const snap = [];
    for (const j of jogadores) {
      const t = await tela(j).catch(() => ({ erro: true }));
      snap.push({ quem: j.rotulo, papel: t.papel, vez: t.vez, tempo: t.tempo, valendo: t.valendo,
                  status: t.status, ov: t.ov?.visivel ? t.ov.big : null,
                  camAjuda: t.camAjudaVisivel ? t.camAjudaTexto : null,
                  palco: j === mimico ? t.palco?.out : t.palco?.outr });
    }
    if (valendoEm === null && snap.some((x) => (x.tempo || 0) > 0)) valendoEm = s;
    linha.push({ s, snap });
    console.log(`  +${s}s  ${JSON.stringify(snap)}`);
  }

  await passo("o turno comeca mesmo com o mimico sem camera", valendoEm !== null,
    valendoEm !== null ? `o relogio destravou em ~${valendoEm}s` : "o relogio nunca destravou", jogadores);

  // o mimico foi orientado?
  const tm = await tela(mimico);
  await passo("o mimico e avisado do que aconteceu com a camera", !!tm.camAjudaVisivel,
    tm.camAjudaVisivel ? tm.camAjudaTexto : `camAjuda oculto; status="${tm.status}"`, [mimico]);
  if (!tm.camAjudaVisivel) achado("sem-camera", "mimico",
    `camera negada e nenhuma orientacao na tela do mimico. status="${tm.status}" ov=${JSON.stringify(tm.ov)}`);

  // os adivinhadores sabem por que a tela esta vazia?
  for (const a of adiv) {
    const t = await tela(a);
    const explicou = /c[aâ]mera|sem v[ií]deo|aguard|espera/i.test((t.status || "") + " " + (t.ov?.sub || "") + " " + (t.vazioTexto || ""));
    await passo(`${a.rotulo} sabe por que o palco esta vazio`, explicou,
      `status="${t.status}" ov=${JSON.stringify(t.ov)} vazio="${t.vazioTexto}" palco=${JSON.stringify(t.palco?.outr)}`, [a]);
    if (!explicou) achado("sem-camera", a.rotulo,
      `o mimico negou a camera; o adivinhador passou o turno inteiro sem nada no palco e sem explicacao. ` +
      `status="${t.status}" ov=${JSON.stringify(t.ov)} palco=${JSON.stringify(t.palco?.outr)}`);
  }

  // o turno ao menos ACABA?
  const rodou = await ate(mimico.p, () => { try { return window.__comp?.()?.papel !== "mimico"; } catch { return false; } }, 90000);
  await passo("o turno fecha e a vez passa mesmo sem video", rodou,
    rodou ? "" : "o mimico continua mimico depois de mais 90s — a partida trava", jogadores);
  if (!rodou) achado("sem-camera", "partida", "camera negada: o turno nunca fechou; a partida ficou presa no mesmo mimico");

  for (const j of jogadores) { try { await j.p.screenshot({ path: `${SHOTS}/semcam-${j.rotulo}.png` }); } catch {} }
  console.log(`\n  linha do tempo: ${JSON.stringify(linha)}`);
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [abortou] ${e.message}\n${e.stack}`);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length}`);
if (!falhas.length && !achados.length) { console.log(`o jogo aguentou a camera negada`); process.exit(0); }
if (falhas.length) { console.log(`\nFALHOU (${falhas.length}):`); for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`); }
if (achados.length) {
  const g = new Map();
  for (const a of achados) { const k = `${a.tipo}|${a.texto}`; if (!g.has(k)) g.set(k, { ...a, n: 0 }); g.get(k).n++; }
  console.log(`\nEVIDENCIAS (${g.size}):`);
  for (const a of g.values()) console.log(`  [${a.tipo}] x${a.n} ${a.quem}: ${a.texto}`);
}
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(1);
