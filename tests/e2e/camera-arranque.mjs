// camera-arranque.mjs - o video TRAVA nos primeiros segundos depois de ligar a camera?
//
// RELATO DO DONO, jogando de verdade: "ligo a camera, primeiros segundos estao travados,
// depois destrava".
//
// MEDIDO (antes de qualquer conserto), com video de gente de verdade na camera:
//    0s: 5 quadros | 1s: 0 | 2s: 0 | 3s: 0 | 4s: 0 | 5s: 8 | 6s+: 11-12/s
// Quatro segundos com ZERO quadros saindo. Nao e engasgo: e a ultima imagem congelada na tela
// de todo mundo. Depois volta ao normal e nunca mais trava.
//
// CAUSA (pipe.js:265 _prepMatte): initMatting baixa o modelo, warmupMatting "compila os shaders
// (lento 1x)", as vezes re-tenta no WebGL, e ainda mede 5 quadros. Tudo disputando GPU com o
// _loop de render, que simplesmente nao roda. O status que aparece diz "ja da pra jogar enquanto
// isso" - e nao da.
//
// ESTE ARQUIVO NAO DEDUZ, CONTA. Mede o que o ADIVINHADOR ve, segundo a segundo, a partir do
// clique em Camera: quantos quadros chegaram e quantos eram DIFERENTES do anterior. Quadro
// repetido = imagem parada. Assim da pra dizer ONDE trava, POR QUANTO tempo, e se destrava.
//
// PERFIL PERSISTENTE (CA_PERFIL): o veredito do PRO fica no localStorage. Navegador limpo a cada
// execucao esconde justamente o conserto - o jogador de verdade guarda o perfil e so paga o
// pedagio UMA vez. Rodando duas vezes com o mesmo CA_PERFIL, a segunda execucao mostra o que o
// jogador ve no segundo dia.
//
// Uso:
//   CA_VIDEO=_media/silent_cif.y4m node tests/e2e/camera-arranque.mjs
//   CA_PERFIL=./_perfil_teste node tests/e2e/camera-arranque.mjs    (rode 2x pra comparar)

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.CA_BASE || "http://localhost:8770";
const VIDEO  = resolve(process.env.CA_VIDEO || "_media/silent_cif.y4m");
const SEG    = Number(process.env.CA_SEG || 20);
const SHOTS  = process.env.SHOT_DIR || "./_shots_arranque";
const PERFIL = process.env.CA_PERFIL ? resolve(process.env.CA_PERFIL) : null;
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const BASE_ARGS = [
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [];
const passo = (n, ok, d = "") => { passos.push({ n, ok, d }); console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " - " + d : ""}`); };

const navegadores = [];
async function abrir(rotulo, comVideo) {
  const args = comVideo ? BASE_ARGS.concat([`--use-file-for-fake-video-capture=${VIDEO}`]) : BASE_ARGS;
  const opc = { executablePath: CHROME, headless: "new", protocolTimeout: 90000, args };
  if (PERFIL && comVideo) opc.userDataDir = PERFIL;   // so o MIMICO precisa lembrar o veredito
  const b = await puppeteer.launch(opc);
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 800 });
  await p.bringToFront();
  return { p, rotulo };
}

// SONDA no ADIVINHADOR: para cada quadro que chega, guarda um resumo barato do conteudo e o
// instante. Resumo = amostra dos bytes do data-URL; quadro identico ao anterior tem resumo
// identico. Nao preciso decodificar imagem pra saber que nada mudou.
const SONDA = () => {
  window.__ar = { t0: null, eventos: [] };
  const OrigWS = window.WebSocket;
  window.WebSocket = function (...a) {
    const ws = new OrigWS(...a);
    let ultimo = null;
    ws.addEventListener("message", (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (!m || m.type !== "frame" || typeof m.d !== "string") return;
      let h = 0;
      for (let i = 0; i < m.d.length; i += 977) h = (h * 31 + m.d.charCodeAt(i)) | 0;
      h = (h * 31 + m.d.length) | 0;
      const agora = performance.now();
      if (window.__ar.t0 == null) window.__ar.t0 = agora;
      window.__ar.eventos.push({ ms: Math.round(agora - window.__ar.t0), novo: h !== ultimo });
      ultimo = h;
    });
    return ws;
  };
  window.WebSocket.prototype = OrigWS.prototype;
  Object.assign(window.WebSocket, OrigWS);
};

console.log(`\nGESTICULA! - o ARRANQUE da camera trava?`);
console.log(`video: ${VIDEO}`);
console.log(`perfil: ${PERFIL || "limpo (cada execucao do zero)"}`);
console.log(`observando ${SEG}s a partir do clique em Camera\n`);

try {
  await mkdir(SHOTS, { recursive: true });
  if (!existsSync(VIDEO)) throw new Error(`video nao encontrado: ${VIDEO}`);

  const sala = "AR" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const mim = await abrir("mimico", true);
  await mim.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await mim.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 40000 });
  const veredito0 = await ev(mim.p, () => { try { return localStorage.getItem("gest_pro_veredito"); } catch (_) { return null; } });
  console.log(`  veredito guardado deste perfil ANTES de ligar a camera: ${veredito0 || "(nenhum)"}\n`);
  await ev(mim.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(mim.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(mim.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Mimico"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(mim.p, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "90"; s.dispatchEvent(new Event("change", { bubbles: true })); } });

  const adiv = await abrir("adivinhador", false);
  await adiv.p.evaluateOnNewDocument(SONDA);
  await adiv.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await adiv.p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 30000 });
  await ev(adiv.p, () => document.getElementById("btnEntrar")?.click());
  await sleep(400);
  await ev(adiv.p, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
    i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
  await sleep(1500);
  await ev(adiv.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Amigo"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(1800);

  await ev(mim.p, () => document.getElementById("festaComecar")?.click());
  await sleep(2800);
  for (const j of [mim, adiv]) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  const papel = await ev(mim.p, () => { try { return window.__comp?.()?.papel ?? null; } catch { return null; } });
  if (papel !== "mimico") throw new Error(`o criador nao virou mimico (papel=${papel})`);

  // ---- instante zero: o clique em Camera -----------------------------------
  await mim.p.bringToFront();
  await ev(adiv.p, () => { window.__ar = { t0: null, eventos: [] }; });
  const tClique = Date.now();
  await ev(mim.p, () => document.getElementById("btnCam")?.click());

  // acompanha o status do mimico e QUANDO o relogio destrava (o dano so conta se o turno ja vale)
  const motor = [];
  let valendoEm = null, ant = null;
  for (let s = 1; s <= SEG; s++) {
    await sleep(1000);
    const st = await ev(mim.p, () => (document.getElementById("status")?.textContent || "").trim().slice(0, 62)).catch(() => "");
    const t = await ev(mim.p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } }).catch(() => null);
    if (valendoEm == null && ant != null && t != null && t > 0 && t < ant) valendoEm = s;
    ant = t;
    motor.push({ s, st });
  }

  const ev2 = await ev(adiv.p, () => window.__ar.eventos);
  const vereditoFim = await ev(mim.p, () => { try { return localStorage.getItem("gest_pro_veredito"); } catch (_) { return null; } });
  await adiv.p.screenshot({ path: `${SHOTS}/adivinhador-fim.png` });

  const baldes = [];
  for (let s = 0; s < SEG; s++) baldes.push({ s, chegaram: 0, novos: 0 });
  for (const e of ev2) { const s = Math.floor(e.ms / 1000); if (s >= 0 && s < SEG) { baldes[s].chegaram++; if (e.novo) baldes[s].novos++; } }

  console.log("  segundo | chegaram | DIFERENTES | status do mimico");
  console.log("  " + "-".repeat(76));
  for (const b of baldes) {
    const m = (motor.find((x) => x.s === b.s + 1) || {}).st || "";
    console.log(`   ${String(b.s).padStart(4)}s  | ${String(b.chegaram).padStart(7)}  | ${String(b.novos).padStart(9)}  ${"#".repeat(Math.min(18, b.novos))}  ${m}`);
  }

  // O QUE IMPORTA: segundos PARADOS (zero quadros novos) DEPOIS que o relogio destravou.
  // Congelar antes de valer custa espera; congelar com o cronometro correndo custa TURNO.
  const parados = baldes.filter((b) => b.novos === 0);
  const paradosValendo = valendoEm == null ? [] : parados.filter((b) => b.s >= valendoEm);

  console.log(`\n  veredito do PRO: antes="${veredito0 || "(nenhum)"}"  depois="${vereditoFim || "(nenhum)"}"`);
  console.log(`  o relogio destravou no segundo ${valendoEm == null ? "(nao destravou na janela)" : valendoEm}`);
  console.log(`  segundos SEM nenhum quadro novo: ${parados.length ? parados.map((b) => b.s + "s").join(", ") : "nenhum"}`);
  console.log(`  destes, COM o relogio ja correndo: ${paradosValendo.length ? paradosValendo.map((b) => b.s + "s").join(", ") : "nenhum"}\n`);

  passo("o video comeca a andar assim que a camera liga", (baldes[0]?.novos || 0) >= 2,
    `s0=${baldes[0]?.novos} quadros diferentes`);
  passo("nao ha congelamento COM O RELOGIO CORRENDO", paradosValendo.length === 0,
    paradosValendo.length ? `${paradosValendo.length}s parados durante o turno: ${paradosValendo.map((b) => b.s + "s").join(", ")}` : "");
  passo("o aparelho GUARDOU o veredito do PRO (nao repete o pedagio)", !!vereditoFim,
    `veredito=${vereditoFim}`);
  if (veredito0) passo("com veredito ja guardado, nao ha congelamento nenhum", parados.length === 0,
    parados.length ? `ainda parou em: ${parados.map((b) => b.s + "s").join(", ")}` : "arranque limpo");
} catch (e) {
  passo("execucao", false, e.message);
  console.log(e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const f = passos.filter((p) => !p.ok);
console.log("=".repeat(78));
console.log(`PASSOS: ${passos.length - f.length}/${passos.length}`);
if (f.length) { console.log("\nFALHOU:"); for (const x of f) console.log(`  - ${x.n}${x.d ? " - " + x.d : ""}`); }
process.exit(f.length ? 1 : 0);
