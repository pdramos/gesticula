// desastre.mjs — o que gente de verdade faz e o harness feliz nunca fez.
//
// A partida-real.mjs provou o caminho feliz: 3 turnos, corrida de ordem, turno mudo,
// podio. Verde. Mas os amigos do dono jogaram em redes diferentes, em aparelhos
// diferentes, e o caminho feliz nao explica "MUITOS MUITOS ERROS".
//
// Este arquivo quebra a partida DE PROPOSITO, num ponto por vez, e MEDE o que sobra.
//
// Regra deste arquivo: toda FALHA vira screenshot + despejo do DOM que foi assertado,
// automaticamente. Nove falsos-vermelhos nesta sessao tiveram a mesma causa — asserção
// escrita antes de ler qual observavel o modo usa. Foto na hora mata o falso vermelho
// em 30 segundos.
//
// Cenas:
//   host-morre      o anfitriao fecha o navegador no meio de um turno em que ele NAO e o mimico
//   host-recarrega  o anfitriao recarrega a pagina (celular matando aba por memoria)
//   mimico-some     o mimico da vez fecha o navegador no meio do proprio turno
//   mimico-fundo    a aba do mimico vai pro segundo plano (trocou de app / tela apagou)
//
// Uso:
//   DS_CENA=host-morre DS_BASE=http://localhost:8770 node tests/e2e/desastre.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.DS_BASE || "http://localhost:8770";
const CENA   = process.env.DS_CENA || "host-morre";
const N      = Math.max(3, Math.min(5, Number(process.env.DS_N || 3)));
const TEMPO  = Number(process.env.DS_TEMPO || 45);   // 45s = o menor que o seletor oferece
const VOLTAS = Math.max(1, Math.min(3, Number(process.env.DS_VOLTAS || 1)));   // 2-3 voltas dao turnos suficientes pra testar reentrada
const ESPERA = Number(process.env.DS_ESPERA || 200000);  // quanto tempo se espera o jogo se recuperar
const SHOTS  = process.env.SHOT_DIR || "./_shots_desastre";

const sala  = "DS" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms, ...a) { try { await p.waitForFunction(fn, { timeout: ms, polling: 250 }, ...a); return true; } catch { return false; } }

// As tres ultimas flags mantem aba de fundo viva. Elas existem porque, sem elas, o
// requestAnimationFrame da aba oculta morre e o mimico para de transmitir — o que
// atrapalha TODO cenario menos um: justamente o "mimico-fundo", onde essa morte E o
// fenomeno que se quer medir. Entao na cena mimico-fundo elas SAEM.
const ANTI_THROTTLE = ["--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];
const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  ...(process.env.DS_CENA === "mimico-fundo" ? [] : ANTI_THROTTLE),
];

// conta quadros no transporte (WS) e no desenho — o unico numero que nao mentiu ate agora
const SONDA = () => {
  window.__fd = { recebidos: 0, desenhados: 0, porCid: {} };
  const OrigWS = window.WebSocket;
  window.WebSocket = function (...a) {
    const ws = new OrigWS(...a);
    ws.addEventListener("message", (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m && m.type === "frame") { window.__fd.recebidos++; const c = m.cid || "(sem cid)"; window.__fd.porCid[c] = (window.__fd.porCid[c] || 0) + 1; }
    });
    return ws;
  };
  window.WebSocket.prototype = OrigWS.prototype;
  Object.assign(window.WebSocket, OrigWS);
};

const passos = [], achados = [];
const achado = (tipo, quem, texto) => achados.push({ tipo, quem, texto: String(texto).slice(0, 700) });

// O DESPEJO: tudo que o jogador REALMENTE ve. Nao adianta assertar estado interno e
// reportar bug sem saber o que estava na tela.
const TELA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().slice(0, 160);
  let c = null; try { c = window.__comp?.(); } catch {}
  return {
    papel: c?.papel ?? null,
    vez: c?.vez ?? null,                       // numero do turno visivel pro CONVIDADO (compTurnoN)
    turnoHost: c?.jogo?.turno ?? null,         // so o host tem compJogo
    tempo: c?.tempo ?? null,
    ativo: c?.ativo ?? null,
    souHost: c?.souHost ?? null,
    mimCid: c?.mimCid ?? null,
    meuCid: c?.meu ?? null,
    placar: c?.placar ?? null,
    ov: { visivel: vis($("ov")), big: txt("ovBig"), sub: txt("ovSub") },
    status: txt("status"),
    relogio: txt("tval"),
    feedback: txt("feedback"),
    peers: txt("peers"),
    ws: (() => { try { return window.__festaSig?.()?.ws?.readyState ?? null; } catch { return null; } })(),
  };
};
const tela = (j) => ev(j.p, TELA);

async function passo(nome, ok, detalhe = "", jogadoresParaFoto = []) {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
  if (!ok) {
    for (const j of jogadoresParaFoto) {
      try {
        await j.p.screenshot({ path: `${SHOTS}/FALHA-${nome.slice(0, 40).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` });
        console.log(`        tela de ${j.rotulo}: ${JSON.stringify(await tela(j))}`);
      } catch (e) { console.log(`        (foto de ${j.rotulo} falhou: ${e.message})`); }
    }
  }
}

const navegadores = new Map(), jogadores = [];

async function abrir(rotulo) {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.set(rotulo, browser);
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 800 });
  await p.evaluateOnNewDocument(SONDA);
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("console", (m) => { if (m.type() === "error") achado("console-erro", rotulo, m.text()); });
  await p.bringToFront();
  return { p, rotulo, vivo: true };
}

async function chuta(j, texto) {
  try {
    await ev(j.p, () => { const i = document.getElementById("palpite"); if (i) { i.value = ""; i.focus(); } });
    await j.p.keyboard.type(texto, { delay: 12 });
    await j.p.keyboard.press("Enter");
  } catch (e) { return { enviou: false, erro: e.message }; }
  await sleep(300);
  return { enviou: (await ev(j.p, () => document.getElementById("palpite")?.value ?? null)) === "" };
}

// VALENDO de verdade. "tempo > 0" NAO serve: compTempoS guarda o valor do turno ANTERIOR
// (compRevela so faz clearInterval, jogonet.js:1733) enquanto compPreparaEComeca pinta o
// mostrador cheio (setTempo, :1646). Medido na producao: turno 2 na fase "prepara" com
// ov="SUA VEZ!", mostrador=45 e __comp().tempo=42 sobrando do turno 1 — e a sonda aprovou.
// A unica leitura sem ambiguidade e o relogio DIMINUINDO.
async function esperaValendo(j, ms) {
  const fim = Date.now() + ms;
  let ant = null;
  while (Date.now() < fim) {
    const t = await ev(j.p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
    if (ant != null && t != null && t > 0 && t < ant) return true;
    ant = t;
    await sleep(1500);
  }
  return false;
}

const achaMimico = async () => {
  for (const j of jogadores) { if (!j.vivo) continue; const t = await tela(j); if (t.papel === "mimico") return j; }
  return null;
};

console.log(`\nGESTICULA! — DESASTRE: ${CENA}`);
console.log(`jogadores=${N}  tempo/turno=${TEMPO}s  sala=${sala}  alvo=${BASE}`);
console.log(`espera de recuperacao: ${ESPERA / 1000}s\n`);

try {
  await mkdir(SHOTS, { recursive: true });

  // ---- monta a sala em COMPETITIVO ----------------------------------------
  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await ate(host.p, () => !!document.getElementById("btnCriar"), 25000);
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });

  // tempo curto: o <select> so oferece 45/60/90, entao usa o MENOR de verdade (45).
  // compAplicaCfg aceita 15..180, mas 45 e o unico numero que um jogador real consegue escolher.
  await ev(host.p, (t, v) => {
    const s = document.getElementById("cfgTempo"); if (s) { s.value = String(t); s.dispatchEvent(new Event("change", { bubbles: true })); }
    const w = document.getElementById("cfgVoltas"); if (w) { w.value = String(v); w.dispatchEvent(new Event("change", { bubbles: true })); }
  }, TEMPO, VOLTAS);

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
  await passo(`sala montada com ${N} jogadores em competitivo`, true);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  // ---- turno 1 normal: o host e o mimico (ordem 0). Joga inteiro pra chegar ao turno 2,
  //      onde o host e um ADIVINHADOR — assim o desastre isola "host sumiu" de "mimico sumiu".
  let mimico = await achaMimico();
  await passo("turno 1: a partida definiu um mimico", !!mimico, mimico?.rotulo || "nenhum", jogadores);
  if (!mimico) throw new Error("sem mimico no turno 1");

  await mimico.p.bringToFront();
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  const adiv1 = jogadores.filter((j) => j !== mimico);
  await esperaValendo(adiv1[0], 60000);
  const pal1 = await ev(mimico.p, () => { try { return window.__comp?.()?.palavra ?? null; } catch { return null; } });
  for (const a of adiv1) { await chuta(a, pal1); await sleep(1200); }
  const rodou = await ate(mimico.p, () => { try { return window.__comp?.()?.papel !== "mimico"; } catch { return false; } }, 90000);
  await passo("turno 1: fechou e passou a vez", rodou, "", jogadores);
  await sleep(3000);

  // ---- turno 2: quem mimica agora? -----------------------------------------
  mimico = await achaMimico();
  await passo("turno 2: ha um mimico novo", !!mimico && mimico !== host, mimico?.rotulo || "nenhum", jogadores);
  if (!mimico) throw new Error("sem mimico no turno 2");

  await mimico.p.bringToFront();
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  const adiv = jogadores.filter((j) => j !== mimico);
  const valendo = await esperaValendo(adiv[0], 60000);
  await passo("turno 2: a rodada ficou valendo (relogio DIMINUINDO)", valendo, "", jogadores);
  if (!valendo) throw new Error("turno 2 nao chegou a valer em 60s — o desastre cairia na fase errada");
  await sleep(2000);

  // conta o DESENHO nos adivinhadores (o transporte ja e contado pela SONDA)
  for (const a of adiv) await ev(a.p, () => {
    const p = window.__pipe?.();                 // __pipe e FUNCAO (jogonet.js:803)
    if (!p || !p._drawFrame || p.__dsWrap) return;
    const orig = p._drawFrame.bind(p);
    p._drawFrame = (m) => { window.__fd.desenhados++; return orig(m); };
    p.__dsWrap = true;
  });
  const fdAntes = {};
  for (const a of adiv) fdAntes[a.rotulo] = await ev(a.p, () => ({ ...window.__fd }));

  const antes = {};
  for (const j of jogadores) antes[j.rotulo] = await tela(j);
  console.log(`\n  --- ANTES do desastre ---`);
  for (const k of Object.keys(antes)) console.log(`  ${k}: papel=${antes[k].papel} vez=${antes[k].vez} tempo=${antes[k].tempo} peers=${antes[k].peers}`);

  // ================= O DESASTRE ==========================================
  let alvo = null, oQueFiz = "";
  if (CENA === "host-morre")           { alvo = host;   oQueFiz = "o anfitriao FECHOU o navegador (aba morta / app fechado)"; }
  else if (CENA === "host-recarrega")  { alvo = host;   oQueFiz = "o anfitriao RECARREGOU a pagina (celular matando a aba por memoria)"; }
  else if (CENA === "host-pisca")      { alvo = host;   oQueFiz = "a rede do anfitriao PISCOU (o WebSocket caiu e reconectou; a aba dele continua viva)"; }
  else if (CENA === "mimico-pisca")    { alvo = mimico; oQueFiz = "a rede do MIMICO piscou no meio do turno dele (socket caiu e reconectou com cid NOVO)"; }
  else if (CENA === "mimico-some")     { alvo = mimico; oQueFiz = "o mimico da vez FECHOU o navegador no meio do proprio turno"; }
  else if (CENA === "mimico-fundo")    { alvo = mimico; oQueFiz = "a aba do mimico foi pro SEGUNDO PLANO (trocou de app / tela apagou)"; }
  else throw new Error(`cena desconhecida: ${CENA}`);

  console.log(`\n  >>> DESASTRE: ${oQueFiz} <<<\n`);
  const tDesastre = Date.now();

  if (CENA === "host-morre" || CENA === "mimico-some") {
    alvo.vivo = false;
    await navegadores.get(alvo.rotulo).close();
    navegadores.delete(alvo.rotulo);
  } else if (CENA === "host-recarrega") {
    await alvo.p.reload({ waitUntil: "load", timeout: 60000 });
  } else if (CENA === "host-pisca") {
    // Isto e o que uma rede movel faz o tempo todo: derruba o socket sem matar a aba.
    // A pagina do host segue viva, com compJogo na memoria — se ele nao voltar sozinho,
    // qualquer oscilacao de 4G do anfitriao mata a partida, e ai a falha nao e rara.
    const fechou = await ev(alvo.p, () => { try { const s = window.__festaSig?.(); if (s?.ws) { s.ws.close(); return true; } } catch (_) {} return false; });
    console.log(`  (socket do anfitriao fechado a forca: ${fechou})`);
    if (!fechou) achado("harness", "host-pisca", "nao consegui fechar o WebSocket do anfitriao — __festaSig().ws nao existe");
  } else if (CENA === "mimico-pisca") {
    // O servidor sorteia um cid NOVO por conexao. Os convidados so atualizavam compMimicoCid no
    // ev:"turno" (uma vez por turno), entao o gate de frame passava a descartar 100% dos quadros do
    // mimico ate o turno seguinte. Medido antes do conserto, na producao: 119 quadros chegando, 0
    // desenhados. Esta cena existe pra provar a re-ancoragem (mimcid/turnocid).
    const fechou = await ev(alvo.p, () => { try { const s = window.__festaSig?.(); if (s?.ws) { s.ws.close(); return true; } } catch (_) {} return false; });
    console.log(`  (socket do mimico fechado a forca: ${fechou})`);
    if (!fechou) achado("harness", "mimico-pisca", "nao consegui fechar o WebSocket do mimico");
  } else if (CENA === "mimico-fundo") {
    // manda outra aba do MESMO navegador pra frente: o rAF da aba do mimico morre de verdade
    const outra = await navegadores.get(alvo.rotulo).newPage();
    await outra.goto("about:blank"); await outra.bringToFront();
  }

  const sobreviventes = jogadores.filter((j) => j.vivo);

  // ---- MEDE: alguem avanca? --------------------------------------------
  const vezAntes = Math.max(...sobreviventes.map((j) => antes[j.rotulo].vez || 0));
  console.log(`  esperando ate ${ESPERA / 1000}s por QUALQUER sinal de vida (vez > ${vezAntes})...`);

  let avancou = false;
  const linhaDoTempo = [];
  const fim = Date.now() + ESPERA;
  while (Date.now() < fim) {
    await sleep(10000);
    const snap = [];
    for (const j of sobreviventes) {
      const t = await tela(j).catch(() => ({ erro: true }));
      const fd = await ev(j.p, () => ({ ...window.__fd })).catch(() => null);
      const base = fdAntes[j.rotulo];
      snap.push({ quem: j.rotulo, vez: t.vez, papel: t.papel, tempo: t.tempo, ov: t.ov?.visivel ? t.ov.big : null, status: t.status, peers: t.peers, ws: t.ws,
                  ...(base && fd ? { quadros: `${fd.recebidos - base.recebidos} chegaram / ${fd.desenhados - base.desenhados} desenhados` } : {}) });
      if ((t.vez || 0) > vezAntes) avancou = true;
    }
    linhaDoTempo.push({ s: Math.round((Date.now() - tDesastre) / 1000), snap });
    console.log(`  +${Math.round((Date.now() - tDesastre) / 1000)}s  ${JSON.stringify(snap)}`);
    if (avancou) break;
  }

  const seg = Math.round((Date.now() - tDesastre) / 1000);

  // Na cena do segundo plano, "o turno avancou" NAO e a pergunta — o host fecha o turno
  // sozinho de qualquer jeito. A pergunta e se sobrou VIDEO, e se alguem foi avisado.
  // "os outros continuaram" NAO basta: quem recarregou tem que VOLTAR pro jogo. A primeira versao
  // desta cena passou 6/6 com o ex-anfitriao parado no lobby ("espera o anfitriao comecar"), 163
  // quadros chegando e 0 desenhados, enquanto a sala jogava sem ele. Verde que esconde alguem de
  // fora da partida e pior que vermelho.
  if (CENA === "host-recarrega") {
    // Dois desfechos sao CERTOS e o teste tem que aceitar os dois:
    //   (a) ele reentra numa partida ainda em andamento (papel definido)
    //   (b) a partida acabou antes e ele recebe o PODIO com a pontuacao dele preservada
    // Exigir so (a) me deu vermelho numa execucao em que o desfecho foi (b) — 3 jogadores,
    // 1 volta, desastre no turno 2: sobrava um turno e a partida fechou antes da reentrada.
    // Errado e o terceiro caso: ficar orfao, sem papel e sem podio, com a sala jogando sem ele.
    const desfecho = await (async () => {
      const fim = Date.now() + 75000;
      while (Date.now() < fim) {
        const t = await tela(alvo).catch(() => null);
        if (t && t.papel != null && (t.vez || 0) > 0) return { como: "reentrou", t };
        if (t && t.ov && t.ov.visivel && /venceu|Fim!|Festa:/i.test(t.ov.big || "")) return { como: "podio", t };
        await sleep(2500);
      }
      return null;
    })();
    await passo("quem recarregou nao fica ORFAO (reentra na partida, ou chega ao podio)", !!desfecho,
      desfecho ? `${desfecho.como}: papel=${desfecho.t.papel} vez=${desfecho.t.vez}` : `orfao: ${JSON.stringify(await tela(alvo).catch(() => null))}`,
      [alvo]);
    if (!desfecho) achado("recarregou-e-ficou-de-fora", alvo.rotulo,
      "a sala seguiu jogando e quem recarregou nunca reentrou nem viu o fim");
    // e a pontuacao dele tem que sobreviver ao reload em qualquer um dos dois desfechos
    if (desfecho) {
      const meu = (desfecho.t.placar || []).find((p) => /Anfitriao/i.test(p.nome || ""));
      await passo("os pontos de quem recarregou sobrevivem ao reload", !!meu,
        meu ? `${meu.nome}=${meu.pontos}` : `nao achei no placar: ${JSON.stringify(desfecho.t.placar)}`, [alvo]);
    }
  }

  // Na piscada do mimico o turno tambem avanca sozinho; a pergunta e se o VIDEO sobrevive.
  // Comparo a taxa DEPOIS da queda contra ~5,7 quadros/s de uma rodada normal.
  if (CENA === "mimico-pisca") {
    for (const a of adiv) {
      const fd = await ev(a.p, () => ({ ...window.__fd })).catch(() => null);
      const b = fdAntes[a.rotulo];
      const chegaram = fd && b ? fd.recebidos - b.recebidos : 0;
      const desenhados = fd && b ? fd.desenhados - b.desenhados : 0;
      const taxa = seg > 0 ? desenhados / seg : 0;
      await passo(`${a.rotulo} volta a VER o mimico depois da reconexao dele`, taxa >= 1,
        `${chegaram} chegaram / ${desenhados} desenhados em ${seg}s (${taxa.toFixed(2)}/s desenhados; normal ~5,7/s)`, [a]);
      if (taxa < 1) achado("cid-do-mimico", a.rotulo,
        `mimico reconectou com cid novo e o gate seguiu descartando: ${chegaram} quadros chegaram e so ${desenhados} foram desenhados em ${seg}s`);
    }
  }
  if (CENA === "mimico-fundo") {
    for (const a of adiv) {
      const fd = await ev(a.p, () => ({ ...window.__fd })).catch(() => null);
      const b = fdAntes[a.rotulo];
      const chegaram = fd && b ? fd.recebidos - b.recebidos : null;
      const desenhados = fd && b ? fd.desenhados - b.desenhados : null;
      // ">0" nao serve de limiar: 2 quadros em 60s passa por "recebeu" e e tela congelada.
      // Rodada normal medida no mesmo alvo: 114 quadros em 20s (~5,7/s). Exijo 1/s — folga de
      // quase 6x pra baixo — para que "passou" signifique video, e nao um resto em voo.
      const porSeg = seg > 0 ? (chegaram || 0) / seg : 0;
      const fluindo = porSeg >= 1;
      await passo(`${a.rotulo} continua recebendo video com o mimico em segundo plano`, fluindo,
        `${chegaram} quadros chegaram / ${desenhados} desenhados em ${seg}s (${porSeg.toFixed(2)}/s; normal ~5,7/s)`, [a]);
      if (!fluindo) {
        const t = await tela(a);
        const avisado = /segundo plano|voltou|c[aâ]mera|sem v[ií]deo|aguard/i.test((t.status || "") + " " + (t.ov?.sub || ""));
        await passo(`${a.rotulo} e avisado de que o mimico sumiu da tela`, avisado,
          `status="${t.status}" ov=${JSON.stringify(t.ov)} relogio=${t.relogio}`, [a]);
        achado("mimico-em-segundo-plano", a.rotulo,
          `mimico trocou de app: ${chegaram} quadros em ${seg}s (${porSeg.toFixed(2)}/s contra ~5,7/s normal), o relogio seguiu ` +
          `correndo ate o fim e a tela do adivinhador nao explicou nada. status="${t.status}" ov=${JSON.stringify(t.ov)}`);
      }
    }
  }

  await passo(`o jogo continua depois de "${oQueFiz}"`, avancou,
    avancou ? `voltou a andar em ~${seg}s` : `${seg}s sem o turno avancar para os ${sobreviventes.length} que ficaram`,
    sobreviventes);

  if (!avancou) {
    const finais = {};
    for (const j of sobreviventes) finais[j.rotulo] = await tela(j).catch(() => null);
    achado("fim-de-jogo", CENA,
      `${oQueFiz}: os ${sobreviventes.length} jogadores restantes ficaram ${seg}s sem o turno avancar. ` +
      `Telas finais: ${JSON.stringify(finais)}`);
  }

  for (const j of sobreviventes) { try { await j.p.screenshot({ path: `${SHOTS}/${CENA}-final-${j.rotulo}.png` }); } catch {} }
  console.log(`\n  linha do tempo: ${JSON.stringify(linhaDoTempo)}`);
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [abortou] ${e.message}\n${e.stack}`);
} finally {
  for (const b of navegadores.values()) { try { await b.close(); } catch {} }
}

const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`CENA: ${CENA}   PASSOS: ${passos.length - falhas.length}/${passos.length}`);
if (!falhas.length && !achados.length) { console.log(`o jogo aguentou`); process.exit(0); }
if (falhas.length) { console.log(`\nFALHOU (${falhas.length}):`); for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`); }
if (achados.length) {
  const g = new Map();
  for (const a of achados) { const k = `${a.tipo}|${a.texto}`; if (!g.has(k)) g.set(k, { ...a, n: 0 }); g.get(k).n++; }
  console.log(`\nEVIDENCIAS (${g.size}):`);
  for (const a of g.values()) console.log(`  [${a.tipo}] x${a.n} ${a.quem}: ${a.texto}`);
}
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(1);
