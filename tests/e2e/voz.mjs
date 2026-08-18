// voz.mjs - o bate-papo por voz da sala funciona, e o mimico fica mudo na vez dele?
//
// O PEDIDO DO DONO, literal:
//   "adcione para a gente conseguir conversar tambem no lobby para ajeitar o microfone"
//   "no looby todos falam e ouvem"
//   "quando comeca a partida todos falam e ouvem menos o mimico que so ouve e nao fala"
//   "no looby vc precisa mostrar onde que e para ativar o bate papo"
//
// Cada uma dessas quatro frases vira uma assercao aqui. E nenhuma pergunta ao jogo o que ele
// acha: conta PACOTE DE VOZ chegando no relay, por remetente. Se o mimico deveria estar mudo,
// o numero de pacotes dele nos OUTROS tem que ser zero - nao "o flag esta certo".
//
// A camera falsa do Chrome traz microfone falso junto (um tom continuo), entao ha som de verdade
// pra medir sem precisar de gente falando.
//
// Uso: VZ_BASE=http://localhost:8770 node tests/e2e/voz.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.VZ_BASE || "http://localhost:8770";
const SHOTS  = process.env.SHOT_DIR || "./_shots_voz";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [];
async function passo(n, ok, d = "", fotos = []) {
  passos.push({ n, ok, d });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " - " + d : ""}`);
  if (!ok) for (const j of fotos) {
    try { await j.p.screenshot({ path: `${SHOTS}/FALHA-${n.slice(0, 36).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` }); } catch {}
  }
}

// conta pacotes de VOZ que chegam, por remetente (o relay carimba o cid)
const SONDA = () => {
  window.__vz = { porCid: {}, total: 0 };
  const OrigWS = window.WebSocket;
  window.WebSocket = function (...a) {
    const ws = new OrigWS(...a);
    ws.addEventListener("message", (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m && m.type === "voz") {
        window.__vz.total++;
        const c = m.cid || "(sem cid)";
        window.__vz.porCid[c] = (window.__vz.porCid[c] || 0) + 1;
      }
    });
    return ws;
  };
  window.WebSocket.prototype = OrigWS.prototype;
  Object.assign(window.WebSocket, OrigWS);
};

const navegadores = [], jogadores = [];
async function abrir(rotulo) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 820 });
  await p.evaluateOnNewDocument(SONDA);
  const j = { p, rotulo, erros: [] };
  p.on("pageerror", (e) => j.erros.push(String(e.message || e).slice(0, 120)));
  await p.bringToFront();
  return j;
}
const zera = (j) => ev(j.p, () => { window.__vz = { porCid: {}, total: 0 }; });
const conta = (j) => ev(j.p, () => JSON.parse(JSON.stringify(window.__vz)));
const meuCid = (j) => ev(j.p, () => { try { return window.__comp?.()?.meu ?? null; } catch { return null; } });
const ligaVoz = (j) => ev(j.p, () => document.getElementById("vozBtn")?.click());

console.log(`\nGESTICULA! - bate-papo por VOZ da sala`);
console.log(`alvo: ${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });
  const sala = "VZ" + Math.random().toString(36).slice(2, 6).toUpperCase();

  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 40000 });
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());   // MODO UNICO: a unica porta ja nasce com a voz
  await sleep(2000);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "45"; s.dispatchEvent(new Event("change", { bubbles: true })); } });

  for (let i = 1; i <= 2; i++) {
    const j = await abrir(`jogador${i}`); jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html?fm=1#${sala}`, { waitUntil: "load", timeout: 90000 });
    await sleep(2200);
    await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1000);
  }
  await sleep(2000);

  // ===== 1) "no lobby voce precisa mostrar onde que e para ativar" ============
  const cartao = await ev(host.p, () => {
    const c = document.getElementById("vozCard"), b = document.getElementById("vozBtn");
    const vis = (el) => { if (!el || el.classList.contains("hidden")) return false;
      const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") return false;
      const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    return { card: vis(c), botao: vis(b), texto: (b?.textContent || "").trim(),
             altura: b ? Math.round(b.getBoundingClientRect().height) : 0,
             dica: (document.getElementById("vozDica")?.textContent || "").trim().slice(0, 90) };
  });
  await passo("o lobby MOSTRA onde ativa o bate-papo (card visivel, nao icone escondido)",
    cartao.card && cartao.botao, `botao="${cartao.texto}" altura=${cartao.altura}px`, [host]);
  await passo("o botao tem alvo de toque confortavel no celular (>=44px)", cartao.altura >= 44, `${cartao.altura}px`, [host]);
  await passo("a tela explica o que o bate-papo faz", (cartao.dica || "").length > 20, `"${cartao.dica}"`, [host]);
  await host.p.screenshot({ path: `${SHOTS}/lobby-com-voz.png` });

  // ===== 2) "no lobby todos falam e ouvem" ===================================
  for (const j of jogadores) { await ligaVoz(j); await sleep(600); }
  await sleep(1500);
  for (const j of jogadores) await zera(j);
  await sleep(5000);

  const cids = {};
  for (const j of jogadores) cids[j.rotulo] = await meuCid(j);
  const noLobby = {};
  for (const j of jogadores) noLobby[j.rotulo] = await conta(j);
  console.log(`\n  cids: ${JSON.stringify(cids)}`);
  for (const j of jogadores) console.log(`  ${j.rotulo} recebeu: ${JSON.stringify(noLobby[j.rotulo])}`);

  for (const j of jogadores) {
    const outros = jogadores.filter((x) => x !== j).length;
    const remetentes = Object.keys(noLobby[j.rotulo].porCid || {}).length;
    await passo(`${j.rotulo} ouve TODO MUNDO no lobby`, remetentes >= outros,
      `${remetentes} remetentes de ${outros} esperados, ${noLobby[j.rotulo].total} pacotes em 5s`, [j]);
  }

  // ===== 3) comeca a partida: o mimico so OUVE =================================
  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(3000);

  let mimico = null;
  for (const j of jogadores) { const p = await ev(j.p, () => { try { return window.__comp?.()?.papel; } catch { return null; } }); if (p === "mimico") { mimico = j; break; } }
  await passo("a partida definiu um mimico", !!mimico, mimico?.rotulo || "nenhum", jogadores);
  if (!mimico) throw new Error("sem mimico");
  const cidMimico = await meuCid(mimico);
  console.log(`\n  mimico: ${mimico.rotulo} (cid ${cidMimico})`);

  for (const j of jogadores) await zera(j);
  await sleep(6000);
  const naPartida = {};
  for (const j of jogadores) naPartida[j.rotulo] = await conta(j);
  for (const j of jogadores) console.log(`  ${j.rotulo} recebeu: ${JSON.stringify(naPartida[j.rotulo])}`);

  // o teste que importa: pacote do MIMICO chegando nos outros tem que ser ZERO
  let vazou = 0;
  for (const j of jogadores.filter((x) => x !== mimico)) vazou += (naPartida[j.rotulo].porCid || {})[cidMimico] || 0;
  await passo("o MIMICO fica mudo na vez dele (ninguem recebe voz dele)", vazou === 0,
    `${vazou} pacotes do mimico chegaram nos outros`, jogadores);

  // e ele continua OUVINDO
  const ouviu = naPartida[mimico.rotulo].total;
  await passo("o mimico continua OUVINDO a sala", ouviu > 0, `${ouviu} pacotes recebidos em 6s`, [mimico]);

  // e os adivinhadores seguem se ouvindo
  for (const j of jogadores.filter((x) => x !== mimico)) {
    await passo(`${j.rotulo} (adivinhador) continua ouvindo a sala`, naPartida[j.rotulo].total > 0,
      `${naPartida[j.rotulo].total} pacotes`, [j]);
  }

  // a tela do mimico EXPLICA por que ele esta mudo
  const dicaMim = await ev(mimico.p, () => (document.getElementById("vozDica")?.textContent || "").trim().slice(0, 100));
  await passo("a tela do mimico explica que ele so ouve", /ouvindo|s[oó] ouve|fecha sozinho/i.test(dicaMim),
    `"${dicaMim}"`, [mimico]);

  for (const j of jogadores) { try { await j.p.screenshot({ path: `${SHOTS}/partida-${j.rotulo}.png` }); } catch {} }
  for (const j of jogadores) if (j.erros.length) await passo(`sem excecao de JS em ${j.rotulo}`, false, j.erros.join(" | "), [j]);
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
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(f.length ? 1 : 0);
