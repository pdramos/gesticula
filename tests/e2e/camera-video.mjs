// camera-video.mjs — a CAMERA e o VIDEO, que e a parte que nenhum teste olhava.
//
// O partida-completa.mjs clica em #btnCam e segue. Isso nao prova nada: nao prova que a
// camera subiu, que tem imagem, que o recorte rodou, e sobretudo NAO prova que o video do
// mimico CHEGA nos outros jogadores. Este arquivo prova ou desmente cada um desses.
//
// Como ele mede, sem inventar:
//   1. getUserMedia foi chamado e devolveu track de video? (instrumentado antes do load)
//   2. pipe.running virou true? (o jogo so avisa "pronto" com isso — jogonet.js:1661)
//   3. o canvas do MIMICO tem pixel diferente de preto?
//   4. o canvas de cada ADIVINHADOR tem pixel diferente de preto? (= o video chegou)
//   5. a imagem MUDA ao longo do tempo, ou congelou? (2 amostras, distancia entre elas)
//
// A camera e a falsa do Chrome (--use-fake-device-for-media-stream): um padrao que se MOVE.
// Isso importa para a checagem 5: se a imagem nao muda, ou congelou ou nunca chegou.
//
// Uso:
//   node tests/e2e/camera-video.mjs
//   CV_MODO=festa CV_N=4 CV_BASE=http://localhost:8770 node tests/e2e/camera-video.mjs
//   CV_VER=1 node tests/e2e/camera-video.mjs      (Chrome visivel)

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.CV_BASE || "https://gesticula.onrender.com";
const MODO   = process.env.CV_MODO || "competitivo";
const N      = Math.max(2, Math.min(5, Number(process.env.CV_N || 3)));
const VER    = process.env.CV_VER === "1";
const SHOTS  = process.env.SHOT_DIR || "./_shots_camera";

const sala  = "CV" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function ate(p, fn, ms, ...a) {
  try { await p.waitForFunction(fn, { timeout: ms, polling: 250 }, ...a); return true; } catch { return false; }
}

const passos = [];
function passo(nome, ok, detalhe = "") {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
}
const achados = [];
const achado = (tipo, quem, texto) => achados.push({ tipo, quem, texto: String(texto).slice(0, 400) });

// Le o canvas do palco e devolve uma assinatura da imagem: media de luz e quantos pixels
// nao sao pretos. Serve para distinguir "tem video", "tela preta" e "congelou".
const AMOSTRA = `(() => {
  const alvos = ["out", "outr", "vid", "rvid"];
  const res = {};
  for (const id of alvos) {
    const el = document.getElementById(id);
    if (!el) { res[id] = null; continue; }
    try {
      let cv = el;
      if (el.tagName === "VIDEO") {
        cv = document.createElement("canvas");
        cv.width = el.videoWidth || 160; cv.height = el.videoHeight || 120;
        cv.getContext("2d").drawImage(el, 0, 0, cv.width, cv.height);
      }
      const w = Math.min(64, cv.width || 0), h = Math.min(64, cv.height || 0);
      if (!w || !h) { res[id] = { w: cv.width, h: cv.height, vazio: true }; continue; }
      const tmp = document.createElement("canvas"); tmp.width = w; tmp.height = h;
      const cx = tmp.getContext("2d", { willReadFrequently: true });
      cx.drawImage(cv, 0, 0, w, h);
      const d = cx.getImageData(0, 0, w, h).data;
      let soma = 0, naoPretos = 0, hash = 2166136261;
      for (let i = 0; i < d.length; i += 4) {
        const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
        soma += v; if (v > 12) naoPretos++;
        // FNV-1a sobre os pixels. Brilho MEDIO de um padrao que gira e constante — foi assim
        // que a versao anterior nao distinguiu "video andando" de "quadro congelado".
        hash ^= d[i]; hash = Math.imul(hash, 16777619);
        hash ^= d[i + 1]; hash = Math.imul(hash, 16777619);
        hash ^= d[i + 2]; hash = Math.imul(hash, 16777619);
      }
      const n = d.length / 4;
      res[id] = { w: cv.width, h: cv.height, luz: +(soma / n).toFixed(1),
                  naoPretos: +(naoPretos / n * 100).toFixed(1), hash: (hash >>> 0).toString(16) };
    } catch (e) { res[id] = { erro: e.message }; }
  }
  return res;
})()`;

console.log(`\nGESTICULA! — CAMERA e VIDEO`);
console.log(`modo=${MODO}  jogadores=${N}  sala=${sala}  alvo=${BASE}\n`);

// UM NAVEGADOR POR JOGADOR, nao N abas num navegador so.
// Motivo, medido em 2026-08-09 contra a producao: um navegador tem UMA aba em primeiro
// plano. Nas demais o requestAnimationFrame morre, o pipe._loop nao roda e o mimico
// transmite ZERO quadro (o CLAUDE.md do projeto ja registrava isso em 05/08). Com 3 abas
// o teste media a limitacao do harness, nao o jogo:
//     aba do mimico atras:    1 quadro em 20s
//     aba do mimico na frente: 106 quadros em 20s
// Processos separados dao um primeiro plano a cada jogador — que e o que acontece de
// verdade quando sao pessoas diferentes em aparelhos diferentes.
const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  // reforco: mesmo em janela oculta, nao estrangular temporizador nem render
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];
const navegadores = [];
const abas = [];

async function abrir(rotulo) {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: VER ? false : "new", protocolTimeout: 60000, args: ARGS,
  });
  navegadores.push(browser);
  const p = await browser.newPage();
  await p.setViewport({ width: 900, height: 800 });
  // Instrumenta getUserMedia ANTES de qualquer script da pagina rodar. Assim da para
  // separar "o jogo nem pediu camera" de "pediu e o navegador negou".
  await p.evaluateOnNewDocument(() => {
    window.__cam = { pedidos: 0, ok: 0, erros: [] };
    const orig = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (orig) {
      navigator.mediaDevices.getUserMedia = async (c) => {
        window.__cam.pedidos++;
        try {
          const s = await orig(c);
          window.__cam.ok++;
          window.__cam.trilhas = s.getVideoTracks().map((t) => ({ label: t.label, estado: t.readyState }));
          return s;
        } catch (e) { window.__cam.erros.push(String(e && e.name || e)); throw e; }
      };
    }
  });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("console", (m) => { if (m.type() === "error") achado("console-erro", rotulo, m.text()); });
  return { p, rotulo };
}

try {
  await mkdir(SHOTS, { recursive: true });

  // --- monta a sala ---------------------------------------------------------
  const host = await abrir("anfitriao"); abas.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await ate(host.p, () => !!document.getElementById("btnCriar"), 25000);
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, (id) => document.getElementById(id)?.click(), MODO === "festa" ? "btnFesta" : "btnCriar");
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); abas.push(j);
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
  passo(`sala montada com ${N} jogadores`, true);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of abas) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(2500);

  // --- quem e o mimico ------------------------------------------------------
  let mimico = null;
  for (const j of abas) {
    const papel = await ev(j.p, () => { try { return window.__comp?.()?.papel ?? null; } catch { return null; } });
    if (papel === "mimico") { mimico = j; break; }
  }
  passo("a partida definiu um mimico", !!mimico);
  if (!mimico) throw new Error("sem mimico — o resto do teste nao faz sentido");
  console.log(`  mimico: ${mimico.rotulo}`);
  const adivinhadores = abas.filter((j) => j !== mimico);

  // --- 1) o jogo PEDIU a camera? -------------------------------------------
  // bringToFront tambem com navegadores separados: o headless "new" ainda marca a pagina
  // como oculta se ela nunca foi ativada, e ai o requestAnimationFrame nao roda. Medido:
  // sem isto o #out do mimico fica PRETO e ele transmite 1 quadro; com isto, 106 em 20s.
  await mimico.p.bringToFront();
  await sleep(500);
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  await sleep(6000);

  const cam = await ev(mimico.p, () => window.__cam);
  passo("o jogo pediu a camera (getUserMedia)", (cam?.pedidos || 0) > 0, `pedidos=${cam?.pedidos ?? 0}`);
  passo("a camera foi concedida", (cam?.ok || 0) > 0,
        (cam?.ok || 0) > 0 ? `trilhas: ${JSON.stringify(cam.trilhas)}` : `erros: ${JSON.stringify(cam?.erros)}`);
  if (!(cam?.ok > 0)) achado("camera", mimico.rotulo, `getUserMedia nao devolveu video. pedidos=${cam?.pedidos} erros=${JSON.stringify(cam?.erros)}`);

  // --- 2) o pipe do jogo esta rodando? (e o que destrava o "pronto") --------
  const rodando = await ate(mimico.p, () => { try { return !!window.__pipe?.().running; } catch { return false; } }, 20000);
  // __pipe e FUNCAO (jogonet.js:803: window.__pipe = ()=>pipe). Ler .running direto da
  // funcao devolve undefined e vira falso "pipe parado" — ja custou um falso positivo.
  const pipeInfo = await ev(mimico.p, () => { try { const p = window.__pipe?.(); return p ? { running: !!p.running, role: p.role ?? null, modo: p.modo ?? null, engine: p.engineTag ?? null } : null; } catch { return null; } });
  passo("o pipe de video do jogo esta rodando", rodando, JSON.stringify(pipeInfo));
  if (!rodando) achado("camera", mimico.rotulo, `pipe.running continua falso apos 20s — sem isso o jogo nunca manda ev:"pronto" (jogonet.js:1661). pipe=${JSON.stringify(pipeInfo)}`);

  // --- 3) o MIMICO ve a propria imagem? ------------------------------------
  await sleep(4000);
  const m1 = await ev(mimico.p, AMOSTRA);
  const temImagem = Object.values(m1).some((v) => v && v.naoPretos > 5);
  passo("o mimico tem imagem no palco (nao e tela preta)", temImagem, JSON.stringify(m1));
  if (!temImagem) achado("video", mimico.rotulo, `o palco do mimico esta preto/vazio: ${JSON.stringify(m1)}`);
  await mimico.p.screenshot({ path: `${SHOTS}/mimico.png` });

  // --- 4) o video CHEGA nos adivinhadores? ---------------------------------
  await sleep(6000);
  for (const a of adivinhadores) {
    const s = await ev(a.p, AMOSTRA);
    const chegou = Object.values(s).some((v) => v && v.naoPretos > 5);
    passo(`o video do mimico chegou em ${a.rotulo}`, chegou, JSON.stringify(s));
    if (!chegou) achado("video", a.rotulo, `nao recebeu imagem do mimico (palco preto/vazio): ${JSON.stringify(s)}`);
    await a.p.screenshot({ path: `${SHOTS}/${a.rotulo}.png` });
  }

  // --- 5) a imagem MUDA, ou congelou? --------------------------------------
  // 6 amostras em 15s, comparando o HASH dos pixels de cada canvas. Duas amostras nao bastam:
  // um video pode coincidir, e brilho medio nao distingue quadro parado de padrao girando.
  console.log("\n  amostrando 6x em 15s para separar 'andando' de 'congelado'...");
  const serie = {};
  for (const j of abas) serie[j.rotulo] = [];
  for (let k = 0; k < 6; k++) {
    for (const j of abas) serie[j.rotulo].push(await ev(j.p, AMOSTRA));
    if (k < 5) await sleep(3000);
  }

  for (const j of abas) {
    const amostras = serie[j.rotulo];
    // olha canvas por canvas: qual deles tinha imagem, e quantos hashes distintos deu
    const ids = Object.keys(amostras[0] || {});
    const vivos = ids.filter((id) => amostras.some((a) => a[id] && a[id].naoPretos > 5));
    if (!vivos.length) { console.log(`  (pulei ${j.rotulo}: nenhum canvas com imagem)`); continue; }

    for (const id of vivos) {
      const hashes = amostras.map((a) => a[id]?.hash).filter(Boolean);
      const distintos = new Set(hashes).size;
      const dim = `${amostras[0][id].w}x${amostras[0][id].h}`;
      passo(`${j.rotulo}: o canvas #${id} (${dim}) muda ao longo de 15s`, distintos > 1,
            distintos > 1 ? `${distintos} quadros distintos em 6 amostras` : `TODAS as 6 amostras identicas (hash ${hashes[0]})`);
      if (distintos === 1) {
        achado("video", j.rotulo,
          `#${id} (${dim}) CONGELADO: 6 amostras em 15s com o mesmo hash ${hashes[0]}, ` +
          `imagem presente (${amostras[0][id].naoPretos}% dos pixels com luz). Nao e tela preta — e quadro parado.`);
      }
    }
  }
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [abortou] ${e.message}`);
} finally {
  if (VER) { console.log("\n  (visivel — fecha em 15s)"); await sleep(15000); }
  for (const j of abas) { try { await j.p.close(); } catch {} }
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(66));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length}`);
if (!falhas.length && !achados.length) {
  console.log(`camera e video sem problema (modo=${MODO} n=${N})`);
  console.log(`ressalva: camera FALSA do Chrome, todas as abas na mesma maquina e na mesma rede`);
  process.exit(0);
}
if (falhas.length) { console.log(`\nFALHOU (${falhas.length}):`); for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`); }
if (achados.length) {
  console.log(`\nEVIDENCIAS (${achados.length}):`);
  for (const a of achados) console.log(`  [${a.tipo}] ${a.quem}: ${a.texto}`);
}
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(1);
