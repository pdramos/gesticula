// diag-verifica.mjs — a caixa-preta (?diag=1) grava mesmo? E sobrevive ao reload?
//
// A pergunta que importa nao e "o modulo carrega". E: depois de uma partida de verdade, o
// relatorio conta a HISTORIA? E quando a aba morre — que e justamente o caso mais importante
// de diagnosticar — o registro sobrevive, ou o bug apaga a propria prova?
//
// Uso: DV_BASE=http://localhost:8770 node tests/e2e/diag-verifica.mjs

import puppeteer from "puppeteer-core";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.DV_BASE || "http://localhost:8770";
const N      = 3;
const sala   = "DV" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [];
const passo = (n, ok, d = "") => { passos.push({ n, ok }); console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " — " + d : ""}`); };

const navegadores = [], jogadores = [];
async function abrir(rotulo) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 800 });
  await p.bringToFront();
  return { p, rotulo };
}
const relatorio = (j) => ev(j.p, () => { try { return window.__diag ? window.__diag() : null; } catch (_) { return null; } });

console.log(`\nGESTICULA! — a caixa-preta do playtest grava?`);
console.log(`sala=${sala}  alvo=${BASE}\n`);

try {
  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html?diag=1`, { waitUntil: "load", timeout: 120000 });
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 25000 });

  passo("o botao do relatorio aparece com ?diag=1",
    await ev(host.p, () => { const b = document.getElementById("diagBtn"); return !!b && b.getBoundingClientRect().height > 0; }));

  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "45"; s.dispatchEvent(new Event("change", { bubbles: true })); } });

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html?diag=1`, { waitUntil: "load", timeout: 90000 });
    await j.p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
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

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  // joga UM turno de verdade: liga camera, espera valer, todos acertam
  let mimico = null;
  for (const j of jogadores) { const p = await ev(j.p, () => { try { return window.__comp?.()?.papel; } catch { return null; } }); if (p === "mimico") { mimico = j; break; } }
  if (!mimico) throw new Error("sem mimico");
  await mimico.p.bringToFront();
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  const adiv = jogadores.filter((j) => j !== mimico);
  // VALENDO = relogio diminuindo
  { const fim = Date.now() + 60000; let ant = null;
    while (Date.now() < fim) { const t = await ev(adiv[0].p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
      if (ant != null && t != null && t > 0 && t < ant) break; ant = t; await sleep(1200); } }
  const palavra = await ev(mimico.p, () => { try { return window.__comp?.()?.palavra ?? null; } catch { return null; } });
  for (const a of adiv) {
    await ev(a.p, () => { const i = document.getElementById("palpite"); if (i) { i.value = ""; i.focus(); } });
    await a.p.keyboard.type(palavra, { delay: 12 }); await a.p.keyboard.press("Enter"); await sleep(900);
  }
  await sleep(7000);   // deixa o turno fechar e a revelacao passar

  const rel = await relatorio(adiv[0]);
  passo("o relatorio existe e tem conteudo", !!rel && rel.length > 200, rel ? `${rel.length} chars` : "vazio");
  if (!rel) throw new Error("sem relatorio");

  for (const marca of ["peers", "turno", "valendo", "turno-fechou", "meu-cid"]) {
    passo(`o relatorio registra "${marca}"`, rel.includes(marca));
  }
  passo("o relatorio anota a contagem de quadros do turno", /quadros/.test(rel),
    (rel.match(/turno-fechou.*/) || [""])[0].slice(0, 120));

  // PRIVACIDADE: a palavra sorteada NAO pode estar no relatorio
  passo("a palavra sorteada NAO vaza pro relatorio", !!palavra && !rel.toLowerCase().includes(String(palavra).toLowerCase()),
    `palavra do turno: "${palavra}"`);

  // SOBREVIVE AO RELOAD? (o caso que mais importa: a aba morre e leva a prova junto)
  const antes = rel.length;
  await adiv[0].p.reload({ waitUntil: "load", timeout: 60000 });
  await sleep(2500);
  const depois = await relatorio(adiv[0]);
  passo("o relatorio SOBREVIVE ao recarregamento da aba", !!depois && depois.length >= antes * 0.6,
    `${antes} chars antes -> ${depois ? depois.length : 0} depois`);
  passo("e marca onde a pagina recarregou", !!depois && /recarregou/.test(depois));

  // e sem ?diag=1 nao custa nada
  const limpo = await abrir("semDiag"); jogadores.push(limpo);
  await limpo.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await sleep(1500);
  passo("sem ?diag=1 o botao nao aparece", !(await ev(limpo.p, () => !!document.getElementById("diagBtn"))));

  console.log("\n----- amostra do relatorio -----");
  console.log((depois || rel).split("\n").slice(0, 26).join("\n"));
} catch (e) {
  passo("execucao", false, e.message);
  console.log(e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const f = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`PASSOS: ${passos.length - f.length}/${passos.length}`);
if (f.length) { console.log("\nFALHOU:"); for (const x of f) console.log("  - " + x.n); process.exit(1); }
console.log("a caixa-preta grava, sobrevive ao reload e nao vaza a palavra");
process.exit(0);
