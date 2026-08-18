// familiar.mjs - o MODO FAMILIAR jogado de ponta a ponta, no navegador.
//
// As regras que o dono pediu, cada uma virando assercao:
//   "nao e para escrever o palpite, e para falar pelo bate-papo"
//   "o mimico clica em qual pessoa adivinhou"
//   "adivinhou, o mimico clica em quem adivinhou, e quem adivinhou agora faz a mimica"
//   "o jogo acaba a x pontos"
//   "no modo familiar todos precisam de microfone"
//
// E o inverso, que importa igual: o COMPETITIVO normal NAO pode ter bate-papo por voz.
//
// Nada aqui pergunta ao motor o que ele acha. Le-se o DOM (o campo de palpite existe? o painel de
// apontar aparece? o placar subiu?) e clica-se onde um jogador clicaria.
//
// Uso: FM_BASE=http://localhost:8770 node tests/e2e/familiar.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.FM_BASE || "http://localhost:8770";
const ALVO   = Number(process.env.FM_ALVO || 3);     // 3 pontos: partida curta pro teste
const SHOTS  = process.env.SHOT_DIR || "./_shots_familiar";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [], achados = [];
const achado = (t, q, x) => achados.push({ t, q, x: String(x).slice(0, 500) });
async function passo(n, ok, d = "", fotos = []) {
  passos.push({ n, ok, d });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " - " + d : ""}`);
  if (!ok) for (const j of fotos) {
    try { await j.p.screenshot({ path: `${SHOTS}/FALHA-${n.slice(0, 36).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` }); } catch {}
  }
}

const VISTA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 160);
  let c = null; try { c = window.__comp?.(); } catch {}
  return {
    veBotaoCamera: vis($("btnCam")),
    vePainelApontar: vis($("quemAcertou")),
    // .qa-nome e nao textContent: o botao ganhou um chip de avatar, e ler o botao inteiro
    // devolvia "🦊Amigo1" - que nunca casa com o nome no placar.
    nomesNoPainel: [...(document.querySelectorAll("#qaLista .qa-btn") || [])].map((b) => (b.querySelector(".qa-nome") || b).textContent.trim()),
    veCampoPalpite: vis($("palpite")),
    campoHabilitado: !!$("palpite") && !$("palpite").disabled,
    veTermometro: vis($("termo")),
    veBotaoVoz: vis($("vozJogo")),
    veCardVozLobby: vis($("vozBtn")),
    veCardCamLobby: vis($("camPrepBtn")),
    veAlvo: vis($("cfgAlvoL")),
    status: txt("status"), pill: txt("rodPill"),
    podio: vis($("ov")) && vis($("btnRevanche")) && /venceu|Fim!/i.test(txt("ovBig")),
    ovBig: txt("ovBig"),
    papel: c?.papel ?? null, vez: c?.vez ?? null, tempo: c?.tempo ?? null,
    placar: (c?.placar || []).map((p) => ({ nome: p.nome, pts: p.pontos | 0 })),
  };
};
const vista = (j) => ev(j.p, VISTA);

const navegadores = [], jogadores = [];
async function abrir(rotulo) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 860 });
  const j = { p, rotulo, erros: [] };
  p.on("pageerror", (e) => j.erros.push(String(e.message || e).slice(0, 130)));
  await p.bringToFront();
  return j;
}
// VALENDO de verdade = relogio DIMINUINDO
async function esperaValendo(j, ms = 60000) {
  const fim = Date.now() + ms; let ant = null;
  while (Date.now() < fim) {
    const t = await ev(j.p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } }).catch(() => null);
    if (ant != null && t != null && t > 0 && t < ant) return true;
    ant = t; await sleep(1200);
  }
  return false;
}
const achaMimico = async () => { for (const j of jogadores) { const v = await vista(j); if (v.papel === "mimico") return j; } return null; };

console.log(`\nGESTICULA! - modo FAMILIAR de ponta a ponta`);
console.log(`alvo: ${ALVO} pontos · ${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });
  const sala = "FM" + Math.random().toString(36).slice(2, 6).toUpperCase();

  // ===== 1) o anfitriao cria pelo botao FAMILIAR ============================
  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  // MODO UNICO: nao ha mais escolha de modo. "Criar uma sala" JA nasce com a regra do familiar -
  // palpite falado, o mimico aponta quem acertou, quem acertou mimica a seguir.
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 40000 });
  const soUmaPorta = await ev(host.p, () => !document.getElementById("btnFesta") &&
    !document.getElementById("btnComp") && !document.getElementById("btnFamiliar") &&
    !!document.getElementById("btnCriar") && !!document.getElementById("btnEntrar"));
  await passo("o menu tem UMA porta de criar sala (sem escolha de modo)", soUmaPorta, "", [host]);

  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(2200);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Pedro"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, (a) => {
    const s = document.getElementById("cfgAlvo"); if (s) { s.value = String(a); s.dispatchEvent(new Event("change", { bubbles: true })); }
    const t = document.getElementById("cfgTempo"); if (t) { t.value = "45"; t.dispatchEvent(new Event("change", { bubbles: true })); }
  }, ALVO);

  const vL = await vista(host);
  await passo("o lobby do familiar mostra ATE QUANTOS PONTOS se joga", vL.veAlvo, "", [host]);
  await passo("o lobby do familiar mostra o microfone (obrigatorio aqui)", vL.veCardVozLobby, "", [host]);
  await passo("e mostra tambem o preparo da camera", vL.veCardCamLobby, "", [host]);
  await host.p.screenshot({ path: `${SHOTS}/1-lobby-familiar.png` });

  // ===== 2) os outros entram pelo CONVITE (tem que trazer o modo) ===========
  const convite = await ev(host.p, () => document.getElementById("festaQr") ? (window.location.origin + window.location.pathname + "?fm=1#" + (document.getElementById("festaSalaIn")?.value || "")) : null);
  await passo("o link de convite do familiar carrega ?fm=1", !!convite && /\?fm=1/.test(convite), convite || "sem link");

  for (let i = 1; i <= 2; i++) {
    const j = await abrir(`jogador${i}`); jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html?fm=1#${sala}`, { waitUntil: "load", timeout: 90000 });
    await sleep(2200);
    await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1000);
  }
  await sleep(2200);
  const vG = await vista(jogadores[1]);
  await passo("quem entra pelo convite cai no lobby do FAMILIAR (microfone a vista)", vG.veCardVozLobby, "", [jogadores[1]]);

  // todo mundo liga o microfone (no familiar o palpite e falado)
  for (const j of jogadores) { await ev(j.p, () => document.getElementById("vozBtn")?.click()); await sleep(700); }
  await sleep(1500);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(3000);

  // ===== 3) a partida: ninguem digita, o mimico aponta =====================
  let mimico = await achaMimico();
  await passo("a partida definiu um mimico", !!mimico, mimico?.rotulo || "nenhum", jogadores);
  if (!mimico) throw new Error("sem mimico");

  await mimico.p.bringToFront();
  await esperaValendo(jogadores.find((j) => j !== mimico));
  await sleep(1200);

  const vMim = await vista(mimico);
  const vAdi = await vista(jogadores.find((j) => j !== mimico));
  await passo("o mimico ve o painel 'quem acertou?'", vMim.vePainelApontar,
    `nomes=${JSON.stringify(vMim.nomesNoPainel)}`, [mimico]);
  await passo("o painel lista os OUTROS jogadores (nao ele mesmo)",
    vMim.nomesNoPainel.length === jogadores.length - 1 && !vMim.nomesNoPainel.includes("Pedro") === (mimico.rotulo === "anfitriao"),
    `${vMim.nomesNoPainel.length} nomes: ${JSON.stringify(vMim.nomesNoPainel)}`, [mimico]);
  await passo("o adivinhador NAO pode digitar (o palpite e falado)", !vAdi.campoHabilitado,
    `campo habilitado=${vAdi.campoHabilitado}`, [vAdi && jogadores.find((j) => j !== mimico)]);
  await passo("nao ha termometro frio/quente no familiar", !vAdi.veTermometro, "", [jogadores.find((j) => j !== mimico)]);
  await passo("o bate-papo por voz esta disponivel na partida", vAdi.veBotaoVoz, "", [jogadores.find((j) => j !== mimico)]);
  await mimico.p.screenshot({ path: `${SHOTS}/2-mimico-aponta.png` });

  // ===== 4) aponta, e QUEM ACERTOU vira o proximo mimico ===================
  const alvoNome = vMim.nomesNoPainel[0];
  const antes = (await vista(mimico)).placar;
  await ev(mimico.p, () => document.querySelector("#qaLista .qa-btn")?.click());
  await sleep(3500);
  const depois = (await vista(mimico)).placar;
  const pts = (arr, nome) => (arr.find((p) => p.nome === nome) || {}).pts | 0;
  await passo(`quem acertou (${alvoNome}) ganhou +1`, pts(depois, alvoNome) === pts(antes, alvoNome) + 1,
    `${pts(antes, alvoNome)} -> ${pts(depois, alvoNome)}`, [mimico]);
  const nomeMim = mimico.rotulo === "anfitriao" ? "Pedro" : ("Amigo" + mimico.rotulo.slice(-1));
  await passo(`o MIMICO (${nomeMim}) tambem ganhou +1`, pts(depois, nomeMim) === pts(antes, nomeMim) + 1,
    `${pts(antes, nomeMim)} -> ${pts(depois, nomeMim)}  placar=${JSON.stringify(depois)}`, [mimico]);

  const novoMim = await (async () => {
    const fim = Date.now() + 40000;
    while (Date.now() < fim) { const m = await achaMimico(); if (m && m !== mimico) return m; await sleep(1500); }
    return null;
  })();
  await passo("quem acertou virou o PROXIMO mimico", !!novoMim,
    novoMim ? `${mimico.rotulo} -> ${novoMim.rotulo}` : "o mimico nao mudou", jogadores);

  // ===== 5) joga ate alguem chegar ao alvo ================================
  const fimDaPartida = Date.now() + 5 * 60 * 1000;
  let voltas = 0;
  while (Date.now() < fimDaPartida && voltas < 12) {
    const v0 = await vista(jogadores[0]);
    if (v0.podio) break;
    const m = await achaMimico();
    if (!m) { console.log(`    [laco] sem mimico; placar=${JSON.stringify(v0.placar)}`); await sleep(2000); continue; }
    await m.p.bringToFront();
    const valeu = await esperaValendo(jogadores.find((j) => j !== m), 40000);
    await sleep(1000);
    const vm = await vista(m);
    const temPainel = await ev(m.p, () => !!document.querySelector("#qaLista .qa-btn"));
    console.log(`    [laco] mimico=${m.rotulo} valendo=${valeu} painel=${temPainel}/${vm.vePainelApontar} botoes=${vm.nomesNoPainel.length} placar=${JSON.stringify(vm.placar)}`);
    if (temPainel) { await ev(m.p, () => document.querySelector("#qaLista .qa-btn")?.click()); voltas++; }
    else await sleep(2500);
    await sleep(3500);
  }

  const vFim = await vista(jogadores[0]);
  await passo(`a partida ACABA quando alguem chega a ${ALVO} pontos`, vFim.podio,
    `podio=${vFim.podio} ovBig="${vFim.ovBig}" placar=${JSON.stringify(vFim.placar)}`, jogadores);
  const campeao = (vFim.placar || []).find((p) => p.pts >= ALVO);
  await passo("o campeao tem mesmo os pontos do alvo", !!campeao,
    campeao ? `${campeao.nome}=${campeao.pts}` : JSON.stringify(vFim.placar), jogadores);
  for (const j of jogadores) { try { await j.p.screenshot({ path: `${SHOTS}/3-fim-${j.rotulo}.png` }); } catch {} }

  for (const j of jogadores) if (j.erros.length) { await passo(`sem excecao de JS em ${j.rotulo}`, false, j.erros.join(" | "), [j]); achado("excecao-js", j.rotulo, j.erros.join(" | ")); }
} catch (e) {
  await passo("execucao", false, e.message);
  console.log(e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const f = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(72));
console.log(`PASSOS: ${passos.length - f.length}/${passos.length}`);
if (f.length) { console.log("\nFALHOU:"); for (const x of f) console.log(`  - ${x.n}${x.d ? " - " + x.d : ""}`); }
if (achados.length) { console.log(`\nEVIDENCIAS:`); for (const a of achados) console.log(`  [${a.t}] ${a.q}: ${a.x}`); }
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(f.length ? 1 : 0);
