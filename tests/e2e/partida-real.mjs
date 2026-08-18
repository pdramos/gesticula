// partida-real.mjs — a PARTIDA INTEIRA, ate o podio, com TODO MUNDO chutando junto.
//
// Por que este arquivo existe (o partida-completa.mjs nao bastava):
//   1. La so UM adivinhador chutava. A corrida por ordem do competitivo (5 ao 1o, 4 ao 2o,
//      3 ao 3o — placar.js) NUNCA rodava. E a mecanica central do modo e estava sem teste.
//   2. La todo turno acabava em acerto imediato. O caminho "o tempo acabou e ninguem
//      acertou" nunca rodava.
//   3. La a partida NUNCA TERMINAVA. Toda execucao terminou com
//      podio: {existe:true, visivel:false, linhas:0} — ou seja, o fim de partida, o podio
//      e a revanche nunca foram exercitados uma vez sequer.
//   Com compVoltas=1 (padrao), acabou() fecha a partida em N turnos para N jogadores.
//   Este arquivo joga os N turnos.
//
// O que ele faz de diferente:
//   - UM navegador por jogador (aba de fundo mata o requestAnimationFrame e o mimico para
//     de transmitir — medido: 1 quadro contra 114)
//   - TODOS os adivinhadores chutam ERRADO ao mesmo tempo, com palavras diferentes
//   - depois 2 ou mais acertam EM SEQUENCIA, para medir a ordem de pontuacao
//   - um turno escolhido nao recebe palpite nenhum: exercita o estouro de tempo
//   - no fim, verifica PODIO de verdade: visivel e com linhas
//
// Uso:
//   node tests/e2e/partida-real.mjs
//   PR_MODO=festa PR_N=4 PR_BASE=http://localhost:8770 node tests/e2e/partida-real.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.PR_BASE || "https://gesticula.onrender.com";
const MODO   = process.env.PR_MODO || "competitivo";
const N      = Math.max(3, Math.min(5, Number(process.env.PR_N || 3)));
const SHOTS  = process.env.SHOT_DIR || "./_shots_real";
// qual turno fica SEM palpite (para o tempo estourar). 0 = nenhum.
const TURNO_MUDO = Number(process.env.PR_MUDO || 2);

const sala  = "PR" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms, ...a) { try { await p.waitForFunction(fn, { timeout: ms, polling: 200 }, ...a); return true; } catch { return false; } }

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [];
function passo(nome, ok, detalhe = "") {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
}
const achados = [];
const achado = (tipo, quem, texto) => achados.push({ tipo, quem, texto: String(texto).slice(0, 500) });

const navegadores = [], jogadores = [];

async function abrir(rotulo) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(browser);
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 800 });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("console", (m) => { if (m.type() === "error") achado("console-erro", rotulo, m.text()); });
  await p.bringToFront();
  return { p, rotulo };
}

const estado = (j) => ev(j.p, () => {
  try {
    const c = window.__comp?.();
    if (c && c.papel != null) return { papel: c.papel, tempo: c.tempo ?? null, placar: c.placar ?? null, vez: c.vez ?? null, ativo: c.ativo ?? null };
  } catch {}
  return null;
});

const palavraDe = (j) => ev(j.p, () => { try { return window.__comp?.()?.palavra ?? null; } catch { return null; } });

// digita de verdade e devolve se o campo limpou (prova de que o jogo processou o Enter)
async function chuta(j, texto) {
  try {
    await ev(j.p, () => { const i = document.getElementById("palpite"); if (i) { i.value = ""; i.focus(); } });
    await j.p.keyboard.type(texto, { delay: 12 });
    await j.p.keyboard.press("Enter");
  } catch (e) { return { enviou: false, erro: e.message }; }
  await sleep(300);
  const sobrou = await ev(j.p, () => document.getElementById("palpite")?.value ?? null);
  return { enviou: sobrou === "" };
}

const ERRADOS = ["abacaxi voador", "guarda roupa azul", "trator de neve", "peixe eletrico", "nuvem quadrada"];

console.log(`\nGESTICULA! — PARTIDA REAL ate o podio`);
console.log(`modo=${MODO}  jogadores=${N}  sala=${sala}  alvo=${BASE}`);
console.log(`turno sem palpite (estoura o tempo): ${TURNO_MUDO || "nenhum"}\n`);

try {
  await mkdir(SHOTS, { recursive: true });

  // --- monta a sala ---------------------------------------------------------
  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await ate(host.p, () => !!document.getElementById("btnCriar"), 25000);
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, (id) => document.getElementById(id)?.click(), MODO === "festa" ? "btnFesta" : "btnCriar");
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); jogadores.push(j);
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
  passo(`sala com ${N} jogadores`, true);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  // --- joga a partida INTEIRA: N turnos (compVoltas=1) -----------------------
  const historico = [];
  for (let turno = 1; turno <= N; turno++) {
    console.log(`\n  ===== turno ${turno} de ${N} =====`);

    let mimico = null;
    for (const j of jogadores) { const s = await estado(j); if (s?.papel === "mimico") { mimico = j; break; } }
    if (!mimico) {
      const snap = []; for (const j of jogadores) snap.push({ quem: j.rotulo, ...(await estado(j)) });
      passo(`turno ${turno}: ha um mimico`, false, JSON.stringify(snap));
      achado("gameplay", "partida", `turno ${turno} sem mimico: ${JSON.stringify(snap)}`);
      break;
    }
    console.log(`  mimico: ${mimico.rotulo}`);
    const adivinhadores = jogadores.filter((j) => j !== mimico);

    await mimico.p.bringToFront();
    await ev(mimico.p, () => document.getElementById("btnCam")?.click());
    // "tempo > 0" nao prova VALENDO: compRevela so faz clearInterval (jogonet.js:1733), entao
    // compTempoS fica com a sobra do turno anterior enquanto compPreparaEComeca pinta o
    // mostrador cheio (:1646). Medido na producao: aprovou um turno que estava em "prepara".
    // O relogio DIMINUINDO e a unica leitura sem ambiguidade.
    const valendo = await (async () => {
      const fim = Date.now() + 60000; let ant = null;
      while (Date.now() < fim) {
        const t = await ev(adivinhadores[0].p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
        if (ant != null && t != null && t > 0 && t < ant) return true;
        ant = t; await sleep(1500);
      }
      return false;
    })();
    passo(`turno ${turno}: a rodada ficou valendo`, valendo);
    if (!valendo) { achado("gameplay", "partida", `turno ${turno}: relogio parado apos 60s`); break; }

    const palavra = await palavraDe(mimico);
    passo(`turno ${turno}: o mimico tem palavra`, !!palavra, palavra || "vazio");

    // ---- TODO MUNDO chuta errado AO MESMO TEMPO ----------------------------
    const errados = await Promise.all(adivinhadores.map((a, i) => chuta(a, ERRADOS[i % ERRADOS.length])));
    const enviados = errados.filter((e) => e.enviou).length;
    passo(`turno ${turno}: os ${adivinhadores.length} palpites errados simultaneos foram enviados`,
          enviados === adivinhadores.length, `${enviados}/${adivinhadores.length}`);
    await sleep(2000);

    if (turno === TURNO_MUDO) {
      // ---- turno SEM acerto: o tempo tem que estourar sozinho ---------------
      console.log(`  (turno mudo: ninguem acerta, esperando o tempo estourar)`);
      const fechou = await ate(mimico.p, () => { try { return window.__comp?.()?.papel !== "mimico"; } catch { return false; } }, 120000);
      passo(`turno ${turno}: o turno fecha sozinho quando ninguem acerta`, fechou,
            fechou ? "" : `${mimico.rotulo} continua mimico apos 120s`);
      if (!fechou) achado("gameplay", "partida", `turno ${turno}: sem acerto, o turno nao fechou em 120s — a partida trava`);
      historico.push({ turno, mimico: mimico.rotulo, palavra, tipo: "sem acerto", fechou });
      await sleep(2500);
      continue;
    }

    // ---- ACERTOS EM ORDEM: mede a corrida 5 / 4 / 3 ------------------------
    const antes = await estado(adivinhadores[0]);
    const ordem = [];
    for (const [i, a] of adivinhadores.entries()) {
      const r = await chuta(a, palavra);
      ordem.push({ quem: a.rotulo, enviou: r.enviou });
      await sleep(1800);   // intervalo para o servidor registrar a ORDEM
    }
    await sleep(2500);
    const depois = await estado(adivinhadores[0]);

    const mudou = JSON.stringify(antes?.placar) !== JSON.stringify(depois?.placar);
    passo(`turno ${turno}: o placar mudou com os acertos`, mudou,
          mudou ? `${JSON.stringify(antes?.placar)} -> ${JSON.stringify(depois?.placar)}` : "nada mudou");
    if (!mudou) achado("gameplay", "partida", `turno ${turno}: ${ordem.length} acertos enviados e o placar nao mexeu. placar=${JSON.stringify(depois?.placar)}`);

    // no COMPETITIVO a ordem tem que dar pontuacoes diferentes (5, 4, 3...)
    if (MODO === "competitivo" && Array.isArray(depois?.placar) && depois.placar.length >= 2) {
      const pontos = depois.placar.map((p) => p.pontos ?? p[1] ?? null).filter((v) => v != null);
      const distintos = new Set(pontos.filter((v) => v > 0)).size;
      passo(`turno ${turno}: quem acertou primeiro pontuou mais que o segundo`, distintos >= 2,
            `pontos: ${JSON.stringify(pontos)}`);
      if (distintos < 2) achado("placar", "partida",
        `turno ${turno}: ${ordem.length} pessoas acertaram em momentos diferentes e a pontuacao nao diferenciou a ordem. placar=${JSON.stringify(depois.placar)}`);
    }

    historico.push({ turno, mimico: mimico.rotulo, palavra, tipo: "com acertos", ordem });
    await host.p.screenshot({ path: `${SHOTS}/turno${turno}.png` });

    // ultima volta: em vez de rodizio, a partida deve TERMINAR
    if (turno < N) {
      const rodou = await ate(mimico.p, () => { try { return window.__comp?.()?.papel !== "mimico"; } catch { return false; } }, 120000);
      passo(`turno ${turno}: passou a vez`, rodou, rodou ? "" : "travou");
      if (!rodou) { achado("gameplay", "partida", `turno ${turno}: rodizio travado apos 120s`); break; }
      await sleep(2500);
    }
  }

  // --- O PODIO: o que nenhuma execucao anterior alcancou --------------------
  console.log(`\n  ===== fim da partida: o podio apareceu? =====`);
  // #podioBars e o podio do COOPERATIVO 2P — o ovShow do competitivo o esconde de proposito
  // (jogonet.js:105). Assertar nele era um vermelho garantido: o modo esconde por construcao.
  // O podio do competitivo/festa e o overlay #ov (compMostraPodio, jogonet.js), com REVANCHE e Sair.
  const VE_PODIO = () => {
    const $ = (id) => document.getElementById(id);
    const vis = (el) => { if (!el || el.classList.contains("hidden")) return false; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    return {
      ovVisivel: vis($("ov")),
      big: ($("ovBig")?.textContent || "").trim().slice(0, 80),
      sub: ($("ovSub")?.textContent || "").trim().slice(0, 120),
      revanche: vis($("btnRevanche")),
      sair: vis($("btnSair")),
    };
  };
  const ehPodio = (v) => v.ovVisivel && v.revanche && /venceu|Fim!|Festa:/i.test(v.big);

  const chegouPodio = await ate(host.p, () => {
    const $ = (id) => document.getElementById(id);
    const vis = (el) => { if (!el || el.classList.contains("hidden")) return false; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const big = ($("ovBig")?.textContent || "");
    return vis($("ov")) && vis($("btnRevanche")) && /venceu|Fim!|Festa:/i.test(big);
  }, 90000);

  const pod = [];
  for (const j of jogadores) pod.push({ quem: j.rotulo, ...(await ev(j.p, VE_PODIO)) });
  console.log(`  podio por aba: ${JSON.stringify(pod)}`);
  passo(`o podio aparece no fim da partida`, chegouPodio, chegouPodio ? "" : JSON.stringify(pod));
  if (!chegouPodio) achado("fim-de-partida", "partida",
    `depois de ${N} turnos (compVoltas=1 fecha a partida em N turnos), o podio nao apareceu em nenhuma aba: ${JSON.stringify(pod)}`);

  const todosVeem = pod.filter(ehPodio).length;
  passo(`todos os ${N} jogadores veem o podio`, todosVeem === N, `${todosVeem}/${N} — ${JSON.stringify(pod)}`);
  if (todosVeem > 0 && todosVeem < N) achado("fim-de-partida", "partida",
    `o podio apareceu para ${todosVeem} de ${N} jogadores: ${JSON.stringify(pod)}`);

  for (const j of jogadores) { try { await j.p.screenshot({ path: `${SHOTS}/fim-${j.rotulo}.png` }); } catch {} }
  console.log(`\n  historico: ${JSON.stringify(historico)}`);
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [abortou] ${e.message}`);
} finally {
  for (const j of jogadores) { try { await j.p.close(); } catch {} }
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length}`);
if (!falhas.length && !achados.length) { console.log(`nenhum problema (modo=${MODO} n=${N})`); process.exit(0); }
if (falhas.length) { console.log(`\nFALHOU (${falhas.length}):`); for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`); }
if (achados.length) {
  const g = new Map();
  for (const a of achados) { const k = `${a.tipo}|${a.texto}`; if (!g.has(k)) g.set(k, { ...a, n: 0 }); g.get(k).n++; }
  console.log(`\nEVIDENCIAS (${g.size}):`);
  for (const a of g.values()) console.log(`  [${a.tipo}] x${a.n} ${a.quem}: ${a.texto}`);
}
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(1);
