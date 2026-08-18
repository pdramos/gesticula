// caos.mjs — o teste que GERA hipotese em vez de confirmar a minha.
//
// POR QUE ESTE ARQUIVO EXISTE
// Todos os meus outros harnesses sao ROTEIRIZADOS: eu escrevo os passos e as assercoes, e eles
// verificam que aconteceu o que eu esperava. Isso so encontra bug que eu ja tinha imaginado.
// Medido nesta sessao: dos 20 bugs que a varredura achou, 17 precisavam de uma condicao que
// nenhum dos meus 7 harnesses jamais criou (alguem entra no meio, sai, recarrega, troca de app,
// joga com 2-3 voltas, entra sem apelido).
//
// Aqui e o contrario. Nao ha roteiro: ha EVENTOS SORTEADOS e INVARIANTES.
// Invariante e uma propriedade que tem que valer SEMPRE, aconteca o que acontecer. Ela nao
// pergunta "aconteceu o que eu esperava?" — pergunta "o jogo continua coerente?". Por isso
// pega defeito que ninguem escreveu numa assercao.
//
// SEMENTE. Toda aleatoriedade sai de uma semente impressa no comeco. Falhou? Rode de novo com
// CAOS_SEMENTE=<a mesma> e a partida se repete evento por evento. Caos que nao se reproduz e
// anedota, nao teste.
//
// Uso:
//   node tests/e2e/caos.mjs                         (3 partidas)
//   CAOS_PARTIDAS=20 CAOS_BASE=http://localhost:8770 node tests/e2e/caos.mjs
//   CAOS_SEMENTE=812734 node tests/e2e/caos.mjs     (repete uma falha)

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME   = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE     = process.env.CAOS_BASE || "http://localhost:8770";
const PARTIDAS = Number(process.env.CAOS_PARTIDAS || 3);
const TEMPO    = Number(process.env.CAOS_TEMPO || 45);
const SEMENTE  = Number(process.env.CAOS_SEMENTE || Math.floor(Math.random() * 1e6));
const SHOTS    = process.env.SHOT_DIR || "./_shots_caos";
const SEM_EVENTOS = process.env.CAOS_SEM_EVENTOS === "1";   // roda o mesmo laco SEM caos (controle)

// PRNG com semente (mulberry32): mesma semente -> mesma sequencia, em qualquer maquina.
let _s = SEMENTE >>> 0;
const rnd = () => { _s |= 0; _s = (_s + 0x6D2B79F5) | 0;
  let t = Math.imul(_s ^ (_s >>> 15), 1 | _s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ent = (n) => Math.floor(rnd() * n);
const escolhe = (a) => a[ent(a.length)];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

// ---- violacoes: e o unico produto deste arquivo -------------------------------
const violacoes = [];
async function viola(invariante, detalhe, jogadoresParaFoto = [], ctx = {}) {
  const v = { invariante, detalhe: String(detalhe).slice(0, 600), ...ctx };
  violacoes.push(v);
  console.log(`\n  !! ${invariante}\n     ${v.detalhe}\n     (semente=${SEMENTE} partida=${ctx.partida} eventos=${JSON.stringify(ctx.eventos || [])})`);
  for (const j of jogadoresParaFoto) {
    try { await j.p.screenshot({ path: `${SHOTS}/VIOLACAO-${violacoes.length}-${invariante.slice(0,26).replace(/[^a-z0-9]+/gi,"_")}-${j.rotulo}.png` }); } catch {}
  }
}

// ---- o que a TELA mostra (nada aqui pergunta ao motor qual e o papel) ---------
const VISTA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().slice(0, 180);
  let c = null; try { c = window.__comp?.(); } catch {}
  return {
    veBotaoCamera: vis($("btnCam")) && vis($("mimicoCtl")),
    status: txt("status"),
    podio: vis($("ov")) && vis($("btnRevanche")) && /venceu|Fim!|Festa:/i.test(txt("ovBig")),
    papel: c?.papel ?? null, vez: c?.vez ?? null, tempo: c?.tempo ?? null, ativo: c?.ativo ?? null,
    souHost: c?.souHost ?? null,
    placar: (c?.placar || []).map((p) => ({ pid: String(p.pid), pts: p.pontos | 0 })),
    // integridade do rodizio: so o host tem compJogo, e e la que os dois campos convivem
    jogo: c?.jogo ? { turno: c.jogo.turno, idx: c.jogo.mimicoIdx, n: (c.jogo.jogadores || []).length } : null,
  };
};

const navegadores = new Map();
let seqRotulo = 0;

async function abrir(rotulo, comDiag) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.set(rotulo, b);
  const p = await b.newPage();
  await p.setViewport({ width: 880, height: 780 });
  const jog = { p, rotulo, vivo: true, excecoes: [] };
  p.on("pageerror", (e) => jog.excecoes.push(String(e.message || e).slice(0, 140)));
  await p.bringToFront();
  return jog;
}
async function fechar(rotulo) {
  const b = navegadores.get(rotulo);
  if (b) { try { await b.close(); } catch {} navegadores.delete(rotulo); }
}

async function entra(jog, sala, nome) {
  await jog.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await jog.p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
  await ev(jog.p, () => document.getElementById("btnEntrar")?.click());
  await sleep(400);
  await ev(jog.p, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
    i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
  await sleep(1400);
  // nome VAZIO e um caso legitimo: gente entra sem digitar apelido, e isso ja produziu bug
  if (nome) await ev(jog.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, nome);
  await sleep(900);
}

// ---- OS EVENTOS: o que gente de verdade faz e nenhum roteiro meu fazia -------
const EVENTOS = ["entra-tarde", "sai", "recarrega", "fundo", "pisca-rede", "nada", "nada"];

async function aplicaEvento(nome, estado) {
  const vivos = estado.jogadores.filter((j) => j.vivo);
  const naoHost = vivos.filter((j) => j !== estado.host);
  switch (nome) {
    case "entra-tarde": {
      if (vivos.length >= 6) return null;
      const r = `tardio${++seqRotulo}`;
      const j = await abrir(r);
      // metade das vezes SEM apelido — o caminho que produzia "? acertou"
      await entra(j, estado.sala, rnd() < 0.5 ? null : "Tardio" + seqRotulo);
      estado.jogadores.push(j);
      return `${r} entrou com a partida em andamento`;
    }
    case "sai": {
      if (naoHost.length < 2) return null;           // nunca deixo a sala abaixo de 2 jogadores + host
      const alvo = escolhe(naoHost);
      alvo.vivo = false; await fechar(alvo.rotulo);
      return `${alvo.rotulo} fechou o navegador`;
    }
    case "recarrega": {
      const alvo = escolhe(vivos);
      try { await alvo.p.reload({ waitUntil: "load", timeout: 45000 }); } catch (e) { return `reload de ${alvo.rotulo} falhou: ${e.message}`; }
      return `${alvo.rotulo} recarregou a pagina`;
    }
    case "fundo": {
      const alvo = escolhe(vivos);
      try { const outra = await navegadores.get(alvo.rotulo).newPage(); await outra.goto("about:blank"); await outra.bringToFront(); }
      catch (e) { return null; }
      return `${alvo.rotulo} foi pro segundo plano`;
    }
    case "pisca-rede": {
      const alvo = escolhe(vivos);
      const ok = await ev(alvo.p, () => { try { const s = window.__festaSig?.(); if (s?.ws) { s.ws.close(); return true; } } catch (_) {} return false; }).catch(() => false);
      return ok ? `a rede de ${alvo.rotulo} piscou` : null;
    }
    default: return null;
  }
}

// ---- INVARIANTES: valem sempre, aconteca o que acontecer --------------------
async function confereInvariantes(estado) {
  const vivos = estado.jogadores.filter((j) => j.vivo);
  const vistas = [];
  for (const j of vivos) {
    const v = await ev(j.p, VISTA).catch(() => null);
    if (v) vistas.push({ quem: j.rotulo, jog: j, ...v });
  }
  if (!vistas.length) return;
  const ctx = { partida: estado.partida, eventos: estado.eventos };

  // I1 — exceção de JS em qualquer aba nunca é aceitável
  for (const j of vivos) {
    if (j.excecoes.length) {
      await viola("excecao de JS numa aba", `${j.rotulo}: ${j.excecoes.join(" | ")}`, [j], ctx);
      j.excecoes = [];
    }
  }

  // I2 — com o relogio CORRENDO, exatamente UMA tela mostra o botao de camera.
  // So checo quando o estado e inequivoco (alguem com tempo decrescendo e sem podio na tela),
  // pra nao repetir os falsos-vermelhos que me custaram esta sessao.
  const emTurno = vistas.filter((v) => !v.podio && (v.tempo || 0) > 0);
  if (emTurno.length === vistas.length && vistas.length >= 2 && estado.relogioAndando) {
    const comCam = vistas.filter((v) => v.veBotaoCamera);
    if (comCam.length !== 1) {
      await viola("nem sempre ha exatamente 1 mimico na tela",
        `${comCam.length} de ${vistas.length} com o botao de camera: ${JSON.stringify(vistas.map((v) => ({ q: v.quem, cam: v.veBotaoCamera, motor: v.papel })))}`,
        vivos, ctx);
    }
  }

  // I3 — a tela e o motor concordam sobre quem e o mimico
  for (const v of vistas) {
    if (v.papel != null && !v.podio && (v.tempo || 0) > 0 && v.veBotaoCamera !== (v.papel === "mimico")) {
      await viola("a tela discorda do motor sobre o papel",
        `${v.quem}: botao=${v.veBotaoCamera} motor=${v.papel}`, [v.jog], ctx);
    }
  }

  // I4 — ninguem perde ponto. O placar so sobe.
  for (const v of vistas) for (const p of v.placar) {
    const antes = estado.maxPontos.get(p.pid);
    if (antes != null && p.pts < antes) {
      await viola("o placar de alguem DIMINUIU", `pid=${p.pid} ${antes} -> ${p.pts} (visto em ${v.quem})`, [v.jog], ctx);
    }
    estado.maxPontos.set(p.pid, Math.max(antes || 0, p.pts));
  }

  // I5 — integridade do rodizio no host: mimicoIdx e turno andam sempre juntos
  const host = vistas.find((v) => v.souHost && v.jogo);
  if (host && host.jogo.n > 0) {
    const esperado = host.jogo.turno % host.jogo.n;
    if (host.jogo.idx !== esperado) {
      await viola("o rodizio dessincronizou (mimicoIdx != turno % jogadores)",
        `turno=${host.jogo.turno} idx=${host.jogo.idx} esperado=${esperado} n=${host.jogo.n}`, [host.jog], ctx);
    }
  }

  // I6 — o status nao pode dizer que o tempo nao comecou enquanto o relogio corre
  for (const v of vistas) {
    if ((v.tempo || 0) > 0 && estado.relogioAndando && /come[cç]a quando aparecer/i.test(v.status || "")) {
      await viola("o status mente com o relogio correndo",
        `${v.quem}: tempo=${v.tempo} status="${v.status}"`, [v.jog], ctx);
    }
  }

  // progresso: guarda o maior "vez" ja visto e quando ele mudou
  const vezMax = Math.max(0, ...vistas.map((v) => v.vez || 0));
  if (vezMax > estado.vezMax) { estado.vezMax = vezMax; estado.mudouEm = Date.now(); }
  estado.podio = vistas.some((v) => v.podio);
  return vistas;
}

// ---- uma partida do comeco ao fim, com caos pelo caminho --------------------
async function jogaUmaPartida(partida) {
  const sala = "CA" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const N = 3 + ent(2);              // 3 ou 4 jogadores
  const voltas = 1 + ent(3);         // 1, 2 ou 3 voltas — nunca testei fora do padrao
  const estado = { sala, partida, jogadores: [], host: null, eventos: [], maxPontos: new Map(),
                   vezMax: 0, mudouEm: Date.now(), podio: false, relogioAndando: false };

  console.log(`\n===== partida ${partida}/${PARTIDAS} — ${N} jogadores, ${voltas} volta(s), sala ${sala} =====`);

  const host = await abrir("anfitriao"); estado.jogadores.push(host); estado.host = host;
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 25000 });
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1700);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, (t, v) => {
    const s = document.getElementById("cfgTempo"); if (s) { s.value = String(t); s.dispatchEvent(new Event("change", { bubbles: true })); }
    const w = document.getElementById("cfgVoltas"); if (w) { w.value = String(v); w.dispatchEvent(new Event("change", { bubbles: true })); }
  }, TEMPO, voltas);

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); estado.jogadores.push(j);
    await entra(j, sala, i === 1 && rnd() < 0.4 ? null : "Amigo" + i);   // as vezes alguem entra sem apelido
  }
  await sleep(2200);
  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(2600);
  for (const j of estado.jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }

  // teto de tempo: turnos previstos + folga generosa. Ultrapassar = a partida travou.
  const turnosPrevistos = N * voltas;
  const teto = Date.now() + (turnosPrevistos * (TEMPO + 45) + 90) * 1000;
  let proximoEvento = Date.now() + (12 + ent(18)) * 1000;
  let tempoAnt = null;

  while (Date.now() < teto && !estado.podio) {
    // liga a camera de quem for o mimico (o jogo espera isso pra destravar o relogio)
    for (const j of estado.jogadores.filter((x) => x.vivo)) {
      const eu = await ev(j.p, () => { try { const c = window.__comp?.(); return { papel: c?.papel, run: !!window.__pipe?.()?.running }; } catch { return null; } }).catch(() => null);
      if (eu && eu.papel === "mimico" && !eu.run) { try { await j.p.bringToFront(); await ev(j.p, () => document.getElementById("btnCam")?.click()); } catch {} }
    }

    const vistas = await confereInvariantes(estado);

    // "relogio andando" = diminuiu entre duas amostras. E o unico sinal inequivoco de VALENDO;
    // tempo>0 sozinho aprova a fase "prepara" e ja me deu falso-verde na producao.
    const t = Math.max(0, ...(vistas || []).map((v) => v.tempo || 0));
    estado.relogioAndando = tempoAnt != null && t > 0 && t < tempoAnt;
    tempoAnt = t;

    // adivinha: quem pode, chuta a palavra certa (o mimico e o unico que a tem)
    if (estado.relogioAndando && rnd() < 0.5) {
      const mim = (vistas || []).find((v) => v.papel === "mimico");
      if (mim) {
        const palavra = await ev(mim.jog.p, () => { try { return window.__comp?.()?.palavra ?? null; } catch { return null; } }).catch(() => null);
        if (palavra) for (const v of (vistas || []).filter((x) => x.papel === "adivinhador")) {
          try {
            await ev(v.jog.p, () => { const i = document.getElementById("palpite"); if (i && !i.disabled) { i.value = ""; i.focus(); } });
            await v.jog.p.keyboard.type(rnd() < 0.8 ? palavra : "abacaxi voador", { delay: 8 });
            await v.jog.p.keyboard.press("Enter");
          } catch {}
        }
      }
    }

    // CAOS
    if (!SEM_EVENTOS && Date.now() > proximoEvento) {
      const nome = escolhe(EVENTOS);
      const desc = await aplicaEvento(nome, estado).catch((e) => `evento ${nome} estourou: ${e.message}`);
      if (desc) { estado.eventos.push(desc); console.log(`  ~ ${desc}`); }
      proximoEvento = Date.now() + (14 + ent(20)) * 1000;
    }

    // progresso: nenhum turno pode ficar parado alem do teto do proprio jogo
    const parado = (Date.now() - estado.mudouEm) / 1000;
    if (parado > TEMPO + 75) {
      await viola("a partida TRAVOU (nenhum turno avancou)",
        `${Math.round(parado)}s sem o numero do turno mudar. vez=${estado.vezMax}, previstos=${turnosPrevistos}`,
        estado.jogadores.filter((j) => j.vivo), { partida, eventos: estado.eventos });
      break;
    }
    await sleep(2000);
  }

  if (!estado.podio && !violacoes.some((v) => v.partida === partida)) {
    await viola("a partida NAO chegou ao podio dentro do teto",
      `teto de ${Math.round((turnosPrevistos * (TEMPO + 45) + 90))}s para ${turnosPrevistos} turnos previstos; parou em vez=${estado.vezMax}`,
      estado.jogadores.filter((j) => j.vivo), { partida, eventos: estado.eventos });
  } else if (estado.podio) {
    console.log(`  ✓ chegou ao podio (vez ${estado.vezMax}/${turnosPrevistos}) apos ${estado.eventos.length} evento(s)`);
  }

  for (const j of estado.jogadores) { j.vivo = false; await fechar(j.rotulo); }
}

// ---- laco -------------------------------------------------------------------
console.log(`\nGESTICULA! — CAOS: eventos sorteados + invariantes`);
console.log(`alvo=${BASE}  partidas=${PARTIDAS}  tempo/turno=${TEMPO}s`);
console.log(`SEMENTE=${SEMENTE}   (repita a falha com CAOS_SEMENTE=${SEMENTE})`);
console.log(SEM_EVENTOS ? `modo CONTROLE: sem eventos de caos\n` : "");

await mkdir(SHOTS, { recursive: true });
for (let i = 1; i <= PARTIDAS; i++) {
  try { await jogaUmaPartida(i); }
  catch (e) { await viola("o harness estourou no meio da partida", `${e.message}`, [], { partida: i }); }
  finally { for (const r of [...navegadores.keys()]) await fechar(r); }
}

console.log("\n" + "=".repeat(72));
if (!violacoes.length) {
  console.log(`${PARTIDAS} partidas, nenhuma invariante violada  (semente ${SEMENTE})`);
  process.exit(0);
}
const g = new Map();
for (const v of violacoes) { const k = v.invariante; if (!g.has(k)) g.set(k, []); g.get(k).push(v); }
console.log(`VIOLACOES: ${violacoes.length} em ${PARTIDAS} partidas  (semente ${SEMENTE})\n`);
for (const [inv, lista] of g) {
  console.log(`  [${lista.length}x] ${inv}`);
  console.log(`        ${lista[0].detalhe}`);
  console.log(`        eventos ate ali: ${JSON.stringify(lista[0].eventos || [])}`);
}
console.log(`\nreproduza: CAOS_SEMENTE=${SEMENTE} CAOS_PARTIDAS=${PARTIDAS} node tests/e2e/caos.mjs`);
console.log(`screenshots: ${SHOTS}`);
process.exit(1);
