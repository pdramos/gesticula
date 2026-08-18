// ⚠️ SUPERADO POR partida-real.mjs — NAO CONFIE NA SAIDA DESTE ARQUIVO.
// Tres sondas erradas, identificadas e nao corrigidas (o sucessor ja nasce sem elas):
//   :319  condicao de VALENDO le __comp().tempo > 0. compRevela so faz clearInterval, entao
//         compTempoS guarda a sobra do turno ANTERIOR: aprova turno que esta na fase "prepara".
//         No classico 2P o campo e 0 permanente -> vermelho garantido, por construcao.
//   :391  aprova o rodizio com __comp().papel !== "mimico". No classico papel e null, e
//         null !== "mimico" e VERDADEIRO: verde silencioso sem nada ter acontecido.
//   :401  procura o podio em #podioBars, que e do cooperativo 2P — o ovShow do competitivo
//         esconde esse elemento de proposito (jogonet.js:105).
// Use tests/e2e/partida-real.mjs (partida inteira ate o podio) e tests/e2e/controles.mjs
// (clica nos controles e le o DOM em vez de perguntar ao motor do jogo).
//
// partida-completa.mjs — JOGA O JOGO DE VERDADE, do menu ao podio, com N navegadores reais.
//
// Nao e teste de protocolo. Aqui as abas fazem o que uma pessoa faz: uma cria a sala, as outras
// DIGITAM O CODIGO, todo mundo entra no lobby, a partida comeca, quem e mimico liga a camera,
// os outros DIGITAM PALPITE (errado primeiro, depois certo), o placar sobe, o turno roda para o
// proximo mimico, e no fim vem o podio.
//
// Por que existe: os testes anteriores eram 1 navegador real + bots de WebSocket. Numa partida
// real todos sao navegadores. E o caminho de entrada testado era o link (#SALA na URL) — mas
// gente de verdade digita o codigo, que e outro caminho no codigo (entraFesta(false,true)).
//
// REGRA: so reporta o que aconteceu. Cada achado carrega a evidencia literal (console, request,
// estado do DOM). Suspeita sem evidencia nao entra no relatorio.
//
// Uso:
//   node tests/e2e/partida-completa.mjs
//   PJ_MODO=festa PJ_N=5 node tests/e2e/partida-completa.mjs
//   PJ_BASE=http://localhost:8770 PJ_VER=1 node tests/e2e/partida-completa.mjs
//
// Variaveis:
//   PJ_MODO     competitivo (default) | festa | classico
//   PJ_N        quantos jogadores reais (2..6, default 3)
//   PJ_BASE     default https://gesticula.onrender.com
//   PJ_APARELHO misto (default) | celular | desktop
//   PJ_REDE     nenhuma (default) | 4g | 3g
//   PJ_VER      1 = abre o Chrome VISIVEL para voce assistir
//   PJ_TURNOS   quantos turnos jogar (default: ate o podio, teto 6)

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME    = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE      = process.env.PJ_BASE || "https://gesticula.onrender.com";
const MODO      = process.env.PJ_MODO || "competitivo";
const N         = Math.max(2, Math.min(6, Number(process.env.PJ_N || 3)));
const APARELHO  = process.env.PJ_APARELHO || "misto";
const REDE      = process.env.PJ_REDE || "nenhuma";
const VISIVEL   = process.env.PJ_VER === "1";
const MAX_TURNOS = Math.max(1, Math.min(6, Number(process.env.PJ_TURNOS || N)));
const SHOTS     = process.env.SHOT_DIR || "./_shots_partida";

const REDES = {
  "4g": { downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8, latency: 150 },
  "3g": { downloadThroughput: 780e3 / 8, uploadThroughput: 330e3 / 8, latency: 400 },
  nenhuma: null,
};
const CELULAR = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const DESKTOP = { width: 1280, height: 860 };
const UA_CEL  = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const sala = "PJ" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms, ...a) {
  try { await p.waitForFunction(fn, { timeout: ms, polling: 200 }, ...a); return true; } catch { return false; }
}

// --- evidencia ---------------------------------------------------------------
const achados = [];
const RUIDO = [/favicon/i, /\[Violation\]/i, /DevTools/i, /net::ERR_ABORTED.*\.map/i];
const ruido = (t) => RUIDO.some((r) => r.test(t));
function achado(tipo, quem, texto) {
  const t = String(texto).slice(0, 400);
  if (ruido(t)) return;
  achados.push({ tipo, quem, texto: t });
}

const passos = [];
function passo(nome, ok, detalhe = "") {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
}

// --- jogadores ---------------------------------------------------------------
function perfil(i) {
  if (APARELHO === "celular") return { vp: CELULAR, ua: UA_CEL, tipo: "celular" };
  if (APARELHO === "desktop") return { vp: DESKTOP, ua: null, tipo: "desktop" };
  return i % 2 === 0 ? { vp: CELULAR, ua: UA_CEL, tipo: "celular" } : { vp: DESKTOP, ua: null, tipo: "desktop" };
}

async function abrir(rotulo, i) {
  const { vp, ua, tipo } = perfil(i);
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: VISIVEL ? false : "new",
    protocolTimeout: 60000,   // o padrao curto derrubava chamadas durante o overlay do "VALENDO!"
    args: ARGS,
  });
  navegadores.push(browser);
  const p = await browser.newPage();
  await p.setViewport(vp);
  if (ua) await p.setUserAgent(ua);
  if (REDES[REDE]) {
    const cdp = await p.createCDPSession();
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, ...REDES[REDE] });
  }
  p.on("console", (m) => { if (m.type() === "error") achado("console-erro", rotulo, m.text()); });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("requestfailed", (r) => achado("request-falhou", rotulo, `${r.method()} ${r.url()} — ${r.failure()?.errorText}`));
  p.on("response", (r) => { if (r.status() >= 400) achado("http-erro", rotulo, `${r.status()} ${r.url()}`); });
  return { p, rotulo, tipo };
}

// o primeiro adivinhador do turno (todo mundo que nao e o mimico)
const adivinhadores0 = (todos, mimico) => todos.filter((j) => j !== mimico)[0];

// O jogo tem DOIS motores e DOIS ganchos de estado:
//   __comp()  -> competitivo e festa (papel, coop, tempo, turno, placar)
//   __gs()    -> classico 2P         (role, tempoS, placarRodada, palavra)
// Ler so o __comp no classico devolve papel=null sempre, e o harness acusa o jogo de nao
// dar papel a ninguem quando o jogo esta certo — so mora em outro lugar.
const estado = (j) => ev(j.p, () => {
  try {
    const c = window.__comp?.();
    if (c && c.papel != null) return { motor: "comp", papel: c.papel, coop: c.coop ?? null, tempo: c.tempo ?? null, turno: c.turno ?? null };
  } catch {}
  try {
    const g = JSON.parse(window.__gs?.() || "null");
    if (g && g.role) return { motor: "2p", papel: g.role, coop: null, tempo: g.tempoS ?? null, turno: g.rodada ?? null };
  } catch {}
  return null;
});

// A palavra vem do ESTADO, nao do rotulo. #mimicoWord e o bloco inteiro ("sua palavra" +
// palavra + categoria) — ler ele devolve "sua palavraleao🎯 · Animal" e o palpite vira lixo.
// #palavra e o span .txt, so a palavra; fica de reserva para o caso de __comp nao existir.
const palavraDoMimico = (j) => ev(j.p, () => {
  try {
    const c = window.__comp?.();
    if (c?.palavra) return String(c.palavra).trim();
  } catch {}
  try {
    const g = JSON.parse(window.__gs?.() || "null");     // classico 2P
    if (g?.palavra && g.palavra !== "(oculta)") return String(g.palavra).trim();
  } catch {}
  const el = document.getElementById("palavra");
  const t = el ? (el.textContent || "").trim() : "";
  return t && t !== "—" ? t : null;
});

// Digita DE VERDADE, tecla por tecla, e aperta Enter pelo teclado do navegador.
// Evento sintetico (new KeyboardEvent) chega no listener, mas nao passa pelo caminho de
// input do Chrome — e qualquer falha vira duvida sobre o harness em vez de achado.
// O handler do jogo LIMPA o campo ao enviar (jogonet.js:742), entao o campo vazio depois
// e a prova de que o palpite saiu. Devolve essa prova.
async function digitaPalpite(j, texto) {
  try {
    // Foco por JS, NAO por p.click(): o clique do puppeteer faz teste de acerto e trava
    // quando o overlay do "VALENDO!" cobre o campo (medido: Runtime.callFunctionOn timed out).
    // O teclado continua sendo real — vai para o elemento em foco.
    await ev(j.p, () => { const i = document.getElementById("palpite"); if (i) { i.value = ""; i.focus(); } });
    await j.p.keyboard.type(texto, { delay: 20 });
    await j.p.keyboard.press("Enter");
  } catch (e) {
    achado("harness", j.rotulo, `nao consegui digitar no #palpite: ${e.message}`);
    return { enviou: false, motivo: e.message };
  }
  await sleep(400);
  const sobrou = await ev(j.p, () => document.getElementById("palpite")?.value ?? null);
  return { enviou: sobrou === "", sobrou };
}

console.log(`\nGESTICULA! — PARTIDA COMPLETA`);
console.log(`modo=${MODO}  jogadores=${N}  aparelhos=${APARELHO}  rede=${REDE}  sala=${sala}`);
console.log(`alvo: ${BASE}${VISIVEL ? "   [navegador VISIVEL]" : ""}\n`);

// UM NAVEGADOR POR JOGADOR. Um navegador tem UMA aba em primeiro plano; nas outras o
// requestAnimationFrame morre e o mimico transmite ZERO quadro. Medido em 2026-08-09
// contra a producao: aba do mimico atras = 1 quadro em 20s; na frente = 106 quadros.
// Processos separados sao o unico jeito de N jogadores terem video ao mesmo tempo — que
// e o que acontece de verdade com pessoas em aparelhos diferentes.
const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
const navegadores = [];
const jogadores = [];

try {
  await mkdir(SHOTS, { recursive: true });

  // ===== 1) o anfitriao cria a sala ==========================================
  const host = await abrir("anfitriao", 0);
  jogadores.push(host);
  const t0 = Date.now();
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  const carga = Date.now() - t0;
  passo(`a pagina abriu (${carga}ms, ${host.tipo})`, true);
  if (carga > 15000) achado("lentidao", "anfitriao", `abrir levou ${carga}ms`);

  const pronto = await ate(host.p, () => !!document.getElementById("btnCriar"), 20000);
  passo("o menu inicial carregou", pronto);
  if (!pronto) throw new Error("o menu nao carregou — nada depois disso faz sentido");

  // fixa o codigo da sala antes de criar, para os outros digitarem
  await ev(host.p, (s) => {
    const r = document.getElementById("sala");
    if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); }
  }, sala);
  await sleep(300);

  const BOTAO = { competitivo: "btnCriar", festa: "btnFesta", classico: "btnComp" }[MODO];
  await ev(host.p, (id) => document.getElementById(id)?.click(), BOTAO);
  await sleep(2000);
  passo(`o anfitriao criou a sala em modo ${MODO}`, true);

  if (MODO !== "classico") {
    await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
    await sleep(800);
  }

  // ===== 2) os outros DIGITAM O CODIGO (o caminho que gente de verdade usa) ==
  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`, i);
    jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
    await ate(j.p, () => !!document.getElementById("btnEntrar"), 25000);

    if (MODO === "classico") {
      await j.p.goto(`${BASE}/jogonet.html?g=1#${sala}`, { waitUntil: "load", timeout: 90000 });
    } else {
      await ev(j.p, () => document.getElementById("btnEntrar")?.click());
      await sleep(400);
      const digitou = await ev(j.p, (s) => {
        const i = document.getElementById("codeIn");
        if (!i) return false;
        i.value = s;
        i.dispatchEvent(new Event("input", { bubbles: true }));
        const f = document.getElementById("joinForm");
        if (!f) return false;
        f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        return true;
      }, sala);
      if (!digitou) achado("interface", `jogador${i}`, "nao achei #codeIn ou #joinForm para digitar o codigo");
      await sleep(1500);
      await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    }
    await sleep(1500);
    console.log(`  entrou: jogador${i} (${j.tipo})`);
  }

  await sleep(2500);

  // ===== 3) todo mundo chegou no lobby? =====================================
  if (MODO !== "classico") {
    const contou = await ate(host.p, (n) => document.getElementById("festaCount")?.textContent === String(n), 30000, N);
    const visto = await ev(host.p, () => document.getElementById("festaCount")?.textContent ?? "(sem contador)");
    passo(`o lobby conta ${N}`, contou, contou ? "" : `mostra "${visto}"`);
    if (!contou) achado("lobby", "anfitriao", `contador parou em "${visto}" com ${N} abas na sala ${sala}`);

    const linhas = await ev(host.p, () => document.querySelectorAll("#festaRoster li").length);
    passo(`o roster lista ${N}`, linhas === N, linhas === N ? "" : `listou ${linhas}`);
    await host.p.screenshot({ path: `${SHOTS}/1-lobby.png` });
  }

  // ===== 4) comeca a partida ================================================
  if (MODO !== "classico") {
    const liberado = await ev(host.p, () => { const b = document.getElementById("festaComecar"); return !!b && !b.disabled; });
    passo("o botao Comecar esta liberado", liberado);
    if (liberado) await ev(host.p, () => document.getElementById("festaComecar").click());
  }
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2000);

  // Espera cada aba receber papel. A checagem e SEQUENCIAL, entao a primeira aba e olhada
  // antes das outras — e o anfitriao chegou a ser acusado de nao entrar quando so tinha
  // sido perguntado cedo demais. Por isso o segundo passe: quem falhou na espera e
  // reconferido no fim, quando todas ja tiveram tempo.
  const entraram = [];
  for (const j of jogadores) {
    const ok = await ate(j.p, () => { try { return window.__comp?.()?.papel != null; } catch { return false; } }, 30000);
    entraram.push({ quem: j.rotulo, entrou: ok, j });
  }
  for (const e of entraram) {
    if (e.entrou) continue;
    const s = await estado(e.j);
    if (s?.papel != null) { e.entrou = true; e.tardio = true; }
  }
  const tardios = entraram.filter((e) => e.tardio).map((e) => e.quem);
  if (tardios.length) console.log(`  (entraram com atraso, dentro do limite: ${tardios.join(", ")})`);
  const dentro = entraram.filter((e) => e.entrou).length;
  passo(`os ${N} jogadores entraram na partida`, dentro === N,
        dentro === N ? "" : `so ${dentro} de ${N} — fora: ${entraram.filter((e) => !e.entrou).map((e) => e.quem).join(", ")}`);
  if (dentro !== N) {
    const snap = [];
    for (const j of jogadores) snap.push({ quem: j.rotulo, tipo: j.tipo, ...(await estado(j)) });
    achado("gameplay", "partida", `${N - dentro} jogador(es) ficaram fora do turno. Estado: ${JSON.stringify(snap)}`);
  }

  // ===== 5) JOGA: turno a turno =============================================
  const historico = [];
  for (let turno = 1; turno <= MAX_TURNOS; turno++) {
    console.log(`\n  --- turno ${turno} ---`);
    let mimico = null;
    for (const j of jogadores) {
      const s = await estado(j);
      if (s?.papel === "mimico") { mimico = j; break; }
    }
    if (!mimico) {
      const snap = [];
      for (const j of jogadores) snap.push({ quem: j.rotulo, ...(await estado(j)) });
      passo(`turno ${turno}: alguem e o mimico`, false, JSON.stringify(snap));
      achado("gameplay", "partida", `turno ${turno} sem mimico. Estado: ${JSON.stringify(snap)}`);
      break;
    }
    console.log(`  mimico: ${mimico.rotulo} (${mimico.tipo})`);

    // O mimico liga a camera. Isso importa: o jogo so manda ev:"pronto" se pipe.running for
    // verdadeiro (jogonet.js:1661), e so entao o host manda ev:"valendo" e o relogio anda.
    // Palpite antes do VALENDO e descartado — quem chuta cedo acusa o jogo pelo proprio erro.
    try { await ev(mimico.p, () => document.getElementById("btnCam")?.click()); } catch {}

    // Espera a rodada ficar VALENDO. Se a camera nao subir, o host tem um safety que
    // destrava sozinho (~20s), entao 45s cobre os dois caminhos.
    const valendo = await ate(adivinhadores0(jogadores, mimico).p,
      () => { try { return (window.__comp?.()?.tempo ?? 0) > 0; } catch { return false; } }, 45000);
    const relogio = await ev(mimico.p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
    passo(`turno ${turno}: a rodada ficou VALENDO (relogio andando)`, valendo, valendo ? `tempo=${relogio}` : "relogio parado em 0 apos 45s");
    if (!valendo) {
      achado("gameplay", "partida", `turno ${turno}: a rodada nunca ficou valendo — nem a camera do mimico subiu, nem o safety do host destravou em 45s`);
      break;
    }

    const palavra = await palavraDoMimico(mimico);
    passo(`turno ${turno}: o mimico recebeu uma palavra`, !!palavra, palavra ? `"${palavra}"` : "campo vazio");
    if (!palavra) { achado("gameplay", mimico.rotulo, `turno ${turno}: o mimico ficou sem palavra`); break; }

    const adivinhadores = jogadores.filter((j) => j !== mimico);

    // Diagnostico: o palpite so vale se a rodada estiver VALENDO (o relogio do mimico
    // destrava quando a camera dele entra no ar). Sem isto, um palpite certo e descartado
    // e o teste acusa o jogo por um erro do harness.
    const diag = {
      mimico: await estado(mimico),
      adivinhador: await estado(adivinhadores[0]),
      campo: await ev(adivinhadores[0].p, () => {
        const i = document.getElementById("palpite");
        if (!i) return { existe: false };
        return { existe: true, desabilitado: !!i.disabled, visivel: i.offsetParent !== null, placeholder: i.placeholder };
      }),
    };
    console.log(`  diagnostico: ${JSON.stringify(diag)}`);

    // palpite ERRADO primeiro (exercita o caminho da zoeira)
    const errado = await digitaPalpite(adivinhadores[0], "abacaxi voador");
    passo(`turno ${turno}: o palpite errado foi enviado`, errado.enviou,
          errado.enviou ? "" : `o campo nao limpou (sobrou "${errado.sobrou}") — o jogo nao processou o Enter`);
    await sleep(1500);

    // O placar do COMPETITIVO vive no estado (__comp().placar) e na tabela #compScore.
    // #placar e do modo 2P cooperativo — ler ele no competitivo devolve sempre "0" e acusa
    // o jogo de um erro que e do harness. Leio os tres e guardo todos como evidencia.
    const lePlacar = (j) => ev(j.p, () => {
      let estadoPlacar = null;
      try { estadoPlacar = window.__comp?.()?.placar ?? null; } catch {}
      if (estadoPlacar === null) {   // classico 2P: o placar da dupla vive no __gs
        try { estadoPlacar = JSON.parse(window.__gs?.() || "null")?.placarRodada ?? null; } catch {}
      }
      return {
        estado: estadoPlacar === null ? null : JSON.stringify(estadoPlacar),
        compScore: (document.getElementById("compScore")?.textContent || "").replace(/\s+/g, " ").trim(),
        placar2p: document.getElementById("placar")?.textContent ?? "",
      };
    });

    const antes = await lePlacar(adivinhadores[0]);
    const certo = await digitaPalpite(adivinhadores[0], palavra);
    passo(`turno ${turno}: o palpite certo foi enviado`, certo.enviou,
          certo.enviou ? "" : `o campo nao limpou (sobrou "${certo.sobrou}")`);
    await sleep(4000);
    const depois = await lePlacar(adivinhadores[0]);

    const pontuou = JSON.stringify(antes) !== JSON.stringify(depois);
    passo(`turno ${turno}: o palpite certo mudou o placar`, pontuou,
          pontuou ? `${antes.compScore || antes.estado} -> ${depois.compScore || depois.estado}` : `nada mudou`);
    if (!pontuou) {
      achado("gameplay", adivinhadores[0].rotulo,
        `turno ${turno}: acertou "${palavra}" (palpite comprovadamente enviado) e NADA mudou. ` +
        `antes=${JSON.stringify(antes)} depois=${JSON.stringify(depois)}`);
    }

    historico.push({ turno, mimico: mimico.rotulo, palavra, pontuou });
    await mimico.p.screenshot({ path: `${SHOTS}/turno${turno}-mimico.png` });
    await adivinhadores[0].p.screenshot({ path: `${SHOTS}/turno${turno}-adivinhador.png` });

    // Espera o turno rodar. Se ninguem acerta, o turno corre os 60s cheios + folga do host,
    // entao 45s dava falso positivo de "rodizio travado". 100s cobre o turno inteiro.
    const rodou = await ate(mimico.p, () => { try { return window.__comp?.()?.papel !== "mimico"; } catch { return false; } }, 100000);
    passo(`turno ${turno}: o rodizio passou a vez`, rodou, rodou ? "" : `${mimico.rotulo} continua mimico depois de 100s`);
    if (!rodou) { achado("gameplay", "partida", `turno ${turno}: o rodizio travou — ${mimico.rotulo} nao passou a vez`); break; }
    await sleep(2500);
  }

  // ===== 6) o podio apareceu? ===============================================
  await sleep(3000);
  const podio = await ev(host.p, () => {
    const el = document.getElementById("podioBars");
    return { existe: !!el, visivel: el ? el.offsetParent !== null : false, linhas: el ? el.children.length : 0 };
  });
  console.log(`\n  podio: ${JSON.stringify(podio)}`);
  await host.p.screenshot({ path: `${SHOTS}/9-final.png` });

  console.log(`\n  historico: ${JSON.stringify(historico)}`);
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [harness abortou] ${e.message}`);
} finally {
  if (VISIVEL) { console.log("\n  (navegador visivel — fechando em 15s)"); await sleep(15000); }
  for (const j of jogadores) { try { await j.p.close(); } catch {} }
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

// --- relatorio ---------------------------------------------------------------
const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length}`);

if (!falhas.length && !achados.length) {
  console.log(`nenhum problema encontrado (modo=${MODO} n=${N} aparelhos=${APARELHO} rede=${REDE})`);
  process.exit(0);
}
if (falhas.length) {
  console.log(`\nFALHOU (${falhas.length}):`);
  for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`);
}
if (achados.length) {
  const g = new Map();
  for (const a of achados) {
    const k = `${a.tipo}|${a.texto}`;
    if (!g.has(k)) g.set(k, { ...a, n: 0, quems: new Set() });
    const x = g.get(k); x.n++; x.quems.add(a.quem);
  }
  console.log(`\nEVIDENCIAS (${g.size} distintas):`);
  for (const x of [...g.values()].sort((a, b) => b.n - a.n)) {
    console.log(`  [${x.tipo}] x${x.n} (${[...x.quems].join(", ")})`);
    console.log(`     ${x.texto}`);
  }
}
console.log(`\nmodo=${MODO} jogadores=${N} aparelhos=${APARELHO} rede=${REDE} · screenshots em ${SHOTS}`);
process.exit(1);
