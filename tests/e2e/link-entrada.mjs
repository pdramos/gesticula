// link-entrada.mjs — a superficie que a galera REALMENTE usa: entrar por link.
//
// POR QUE ESTE ARQUIVO EXISTE
// O dono abriu o link de CONVIDADO (?cp=1) achando que era o de criar sala, entrou sozinho numa
// sala sem anfitriao e ficou esperando alguem que nunca ia comecar. Isso nao e um caso de borda:
// e o primeiro contato de todo mundo com o jogo. O link chega no WhatsApp e cada um clica na hora
// que quiser — antes do anfitriao criar, depois da partida acabar, duas vezes, com o codigo
// digitado errado. Nada disso tinha teste.
//
// Todos os cenarios medem a MESMA coisa: a pessoa fica sabendo o que fazer, ou fica olhando pra
// uma tela que nao explica nada? Tela parada sem explicacao e o pior defeito de um jogo de festa:
// ninguem depura, todo mundo desiste.
//
// Uso: LE_BASE=https://gesticula.onrender.com node tests/e2e/link-entrada.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.LE_BASE || "http://localhost:8770";
const SHOTS  = process.env.SHOT_DIR || "./_shots_link";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [], achados = [];
const achado = (t, q, x) => achados.push({ t, q, x: String(x).slice(0, 600) });
async function passo(n, ok, d = "", fotos = []) {
  passos.push({ n, ok, d });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " — " + d : ""}`);
  if (!ok) for (const j of fotos) {
    try { await j.p.screenshot({ path: `${SHOTS}/FALHA-${n.slice(0, 38).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` }); } catch {}
  }
}

// O que a pessoa VE. Inclui explicitamente os cards de ajuda: a pergunta central e
// "a tela explica o que fazer?".
const VISTA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().replace(/\s+/g, " ").slice(0, 200);
  let c = null; try { c = window.__comp?.(); } catch {}
  return {
    lobbyMenu: vis($("lobby")),                 // menu inicial (criar/entrar)
    lobbyFesta: vis($("festaLobby")),           // sala de espera
    cardAjuda: vis($("salaCheiaCard")),         // "essa sala esta vazia" / "ninguem comandando"
    cardHead: txt("salaCheiaHead"), cardTxt: txt("salaCheiaTxt"),
    botaoComecar: vis($("festaComecar")), textoComecar: txt("festaComecar"),
    espera: vis($("festaWait")), textoEspera: txt("festaWait"),
    convite: vis($("festaInvite")),
    peers: txt("festaCount"), roster: ($("festaRoster")?.children.length | 0),
    status: txt("status"),
    papel: c?.papel ?? null, ativo: c?.ativo ?? null, souHost: c?.souHost ?? null,
    ovBig: txt("ovBig"),
  };
};
const vista = (j) => ev(j.p, VISTA);

const navegadores = [];
async function abrir(rotulo) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 820 });
  const j = { p, rotulo, erros: [] };
  p.on("pageerror", (e) => j.erros.push(String(e.message || e).slice(0, 120)));
  await p.bringToFront();
  return j;
}
// espera ate `ms` por uma condicao sobre a VISTA; devolve a vista final e quanto demorou
async function ate(j, cond, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await vista(j).catch(() => null);
    if (v && cond(v)) return { ok: true, v, seg: Math.round((Date.now() - t0) / 1000) };
    await sleep(1500);
  }
  return { ok: false, v: await vista(j).catch(() => null), seg: Math.round((Date.now() - t0) / 1000) };
}

async function criaSala(host, sala, comDiag) {
  await host.p.goto(`${BASE}/jogonet.html${comDiag ? "?diag=1" : ""}`, { waitUntil: "load", timeout: 120000 });
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 40000 });
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(2200);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(800);
}

console.log(`\nGESTICULA! — entrar por LINK: o primeiro contato de todo mundo`);
console.log(`alvo: ${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });

  // ===== 1) o link de convidado NUMA SALA VAZIA (o que aconteceu com o dono) ======
  console.log("  [1] convidado abre o link de uma sala que nao existe");
  const sozinho = await abrir("sozinho");
  const salaFantasma = "LX" + Math.random().toString(36).slice(2, 6).toUpperCase();
  await sozinho.p.goto(`${BASE}/jogonet.html?cp=1&diag=1#${salaFantasma}`, { waitUntil: "load", timeout: 120000 });
  const ajuda = await ate(sozinho, (v) => v.cardAjuda, 45000);
  await passo("quem cai numa sala vazia recebe explicacao (nao fica esperando pra sempre)",
    ajuda.ok, ajuda.ok ? `card em ~${ajuda.seg}s: "${ajuda.v.cardHead}"` : `${ajuda.seg}s sem card. tela: ${JSON.stringify(ajuda.v)}`, [sozinho]);
  if (!ajuda.ok) achado("link-sala-vazia", "convidado",
    `abriu o link de uma sala inexistente e passou ${ajuda.seg}s sem nenhuma explicacao na tela: ${JSON.stringify(ajuda.v)}`);

  // ===== 2) o convidado clica ANTES do anfitriao criar a sala ====================
  // Cenario natural: o link chega no grupo e alguem clica na hora; o anfitriao ainda
  // esta abrindo o jogo. O card de "sala vazia" aparece — e depois o anfitriao chega.
  // A pergunta: o convidado ENTRA sozinho, ou fica preso no card?
  console.log("\n  [2] convidado clica ANTES do anfitriao criar a sala");
  const sala2 = "LY" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const cedo = await abrir("chegou-cedo");
  await cedo.p.goto(`${BASE}/jogonet.html?cp=1&diag=1#${sala2}`, { waitUntil: "load", timeout: 120000 });
  await ate(cedo, (v) => v.cardAjuda, 30000);   // deixa a armadilha disparar de proposito
  console.log("      (o card de sala vazia apareceu; agora o anfitriao chega)");
  const host2 = await abrir("anfitriao2");
  await criaSala(host2, sala2, true);
  const recuperou = await ate(cedo, (v) => !v.cardAjuda && v.roster >= 2, 60000);
  await passo("quem chegou CEDO entra sozinho quando o anfitriao aparece",
    recuperou.ok, recuperou.ok ? `entrou em ~${recuperou.seg}s apos o anfitriao criar` : `${recuperou.seg}s depois ainda: card=${recuperou.v?.cardAjuda} roster=${recuperou.v?.roster}`, [cedo, host2]);
  if (!recuperou.ok) achado("chegou-cedo-fica-preso", "convidado",
    `clicou no link antes do anfitriao criar a sala e nao entrou sozinho depois: ${JSON.stringify(recuperou.v)}`);

  // o anfitriao ve o convidado?
  const vh2 = await vista(host2);
  await passo("o anfitriao ve quem chegou cedo na lista", (vh2.roster | 0) >= 2,
    `roster=${vh2.roster} peers=${vh2.peers} botao="${vh2.textoComecar}"`, [host2]);

  // ===== 3) o ANFITRIAO abre o proprio link de convite ===========================
  // Foi o tropeço do dono. O ?cp=1 e testado ANTES do restore de anfitriao no boot,
  // entao mesmo o dono da sala vira convidado — e a sala fica sem quem comande.
  console.log("\n  [3] o anfitriao abre o PROPRIO link de convite");
  const sala3 = "LZ" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const host3 = await abrir("anfitriao3");
  await criaSala(host3, sala3, true);
  const antes3 = await vista(host3);
  await host3.p.goto(`${BASE}/jogonet.html?cp=1&diag=1#${sala3}`, { waitUntil: "load", timeout: 90000 });
  await sleep(6000);
  const depois3 = await vista(host3);
  const virouConvidado = depois3.souHost === false || depois3.souHost == null;
  await passo("o anfitriao que abre o proprio convite NAO perde a sala em silencio",
    !virouConvidado || depois3.cardAjuda,
    `souHost antes=${antes3.souHost} depois=${depois3.souHost} card=${depois3.cardAjuda} status="${depois3.status}"`, [host3]);
  if (virouConvidado && !depois3.cardAjuda) achado("anfitriao-abre-proprio-convite", "anfitriao",
    `o dono da sala abriu o proprio link de convite e virou convidado sem aviso; a sala fica sem anfitriao. tela: ${JSON.stringify(depois3)}`);

  // ===== 4) link com o codigo em MINUSCULAS ======================================
  console.log("\n  [4] link com o codigo em minusculas");
  const sala4 = "LW" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const host4 = await abrir("anfitriao4");
  await criaSala(host4, sala4, false);
  const minusc = await abrir("minusculas");
  await minusc.p.goto(`${BASE}/jogonet.html?cp=1#${sala4.toLowerCase()}`, { waitUntil: "load", timeout: 90000 });
  await ev(minusc.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Zezinho"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  const juntou = await ate(minusc, (v) => v.roster >= 2, 45000);
  const vh4 = await vista(host4);
  await passo("codigo em MINUSCULAS no link cai na mesma sala", juntou.ok,
    juntou.ok ? `entrou em ~${juntou.seg}s` : `roster do convidado=${juntou.v?.roster} roster do anfitriao=${vh4.roster}`, [minusc, host4]);
  if (!juntou.ok) achado("codigo-minusculo", "convidado",
    `o link com o codigo em minusculas nao juntou na sala do anfitriao (anfitriao roster=${vh4.roster})`);

  // ===== 5) duas abas do mesmo convidado no mesmo link ===========================
  console.log("\n  [5] a mesma pessoa abre o link em DUAS abas");
  const ab2 = await abrir("segunda-aba");
  await ab2.p.goto(`${BASE}/jogonet.html?cp=1#${sala4}`, { waitUntil: "load", timeout: 90000 });
  await ev(ab2.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Zezinho"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(9000);
  const vh5 = await vista(host4);
  await passo("duas abas nao viram dois jogadores fantasmas no anfitriao", (vh5.roster | 0) <= 3,
    `roster do anfitriao=${vh5.roster} (anfitriao + Zezinho + 2a aba = no maximo 3)`, [host4]);
  if ((vh5.roster | 0) > 3) achado("duas-abas", "anfitriao",
    `a mesma pessoa em 2 abas inflou o roster para ${vh5.roster}`);

  // excecoes de JS em qualquer aba
  for (const j of [sozinho, cedo, host2, host3, host4, minusc, ab2]) {
    if (j.erros.length) { await passo(`sem excecao de JS em ${j.rotulo}`, false, j.erros.join(" | "), [j]);
      achado("excecao-js", j.rotulo, j.erros.join(" | ")); }
  }
} catch (e) {
  await passo("execucao", false, e.message);
  console.log(e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const f = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(72));
console.log(`PASSOS: ${passos.length - f.length}/${passos.length}`);
if (f.length) { console.log("\nFALHOU:"); for (const x of f) console.log(`  - ${x.n}${x.d ? " — " + x.d : ""}`); }
if (achados.length) { console.log(`\nEVIDENCIAS (${achados.length}):`); for (const a of achados) console.log(`  [${a.t}] ${a.q}: ${a.x}`); }
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(f.length ? 1 : 0);
