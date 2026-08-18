// prod-gameplay.mjs — N NAVEGADORES REAIS jogando no SITE PUBLICADO, com celular simulado.
//
// Por que existe: todo teste que existia rodava contra localhost, e os que rodavam contra o deploy
// (prod-smoke) so falavam WebSocket cru — nenhum abria o cliente de verdade. Os amigos do dono
// jogaram no gesticula.onrender.com, de celular, e deu MUITO erro. Este harness reproduz isso:
// abas reais do Chrome, viewport de celular, rede estrangulada, camera falsa, jogando uma partida.
//
// A regra deste arquivo: SO REPORTA O QUE ACONTECEU. Cada achado carrega a evidencia literal
// (mensagem de console, request que falhou, estado do DOM). Suspeita sem evidencia nao entra.
//
// Uso:
//   node tests/e2e/prod-gameplay.mjs
//   PG_MODO=desktop PG_REDE=nenhuma PG_N=3 node tests/e2e/prod-gameplay.mjs
//   PG_BASE=http://localhost:8770 node tests/e2e/prod-gameplay.mjs   (para comparar com a bancada)
//
// Variaveis:
//   PG_BASE   default https://gesticula.onrender.com
//   PG_MODO   celular (default) | desktop
//   PG_REDE   4g (default) | 3g | nenhuma
//   PG_N      quantos jogadores reais (2..6, default 3)
//   PG_CAM    ok (default) | negada       — camera liberada ou recusada
//   CHROME_PATH  caminho do Chrome

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.PG_BASE || "https://gesticula.onrender.com";
const MODO   = process.env.PG_MODO || "celular";
const REDE   = process.env.PG_REDE || "4g";
const CAM    = process.env.PG_CAM  || "ok";
const N      = Math.max(2, Math.min(6, Number(process.env.PG_N || 3)));
const SHOTS  = process.env.SHOT_DIR || "./_prod_shots";

// Perfis de rede reais (Chrome DevTools Protocol). "4g" aqui e 4G de rua, nao de laboratorio.
const REDES = {
  "4g":     { downloadThroughput: 1.6e6/8, uploadThroughput: 750e3/8, latency: 150 },
  "3g":     { downloadThroughput: 780e3/8, uploadThroughput: 330e3/8, latency: 400 },
  "nenhuma": null,
};
const VIEWPORT = MODO === "celular"
  ? { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }
  : { width: 1280, height: 900 };
const UA_CELULAR = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const sala = "PG" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- coletor de evidencia ----------------------------------------------------
// Tudo que o navegador reclamar entra aqui com a origem. Nada e inferido.
const achados = [];
function achado(tipo, quem, texto, extra = {}) {
  achados.push({ tipo, quem, texto: String(texto).slice(0, 400), ...extra });
}

// Ruido conhecido que NAO e problema do jogo — filtrar para nao inflar o relatorio.
const RUIDO = [
  /favicon/i,
  /Download the React DevTools/i,
  /\[Violation\]/i,
];
const ehRuido = (t) => RUIDO.some((r) => r.test(t));

async function novaAba(rotulo) {
  const p = await browser.newPage();
  await p.setViewport(VIEWPORT);
  if (MODO === "celular") await p.setUserAgent(UA_CELULAR);

  if (REDES[REDE]) {
    const cdp = await p.createCDPSession();
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, ...REDES[REDE] });
  }

  p.on("console", (m) => {
    if (m.type() !== "error" && m.type() !== "warning") return;
    const t = m.text();
    if (ehRuido(t)) return;
    achado(m.type() === "error" ? "console-erro" : "console-aviso", rotulo, t);
  });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("requestfailed", (r) => {
    const t = `${r.method()} ${r.url()} — ${r.failure()?.errorText}`;
    if (ehRuido(t)) return;
    achado("request-falhou", rotulo, t);
  });
  p.on("response", (r) => {
    if (r.status() >= 400) achado("http-erro", rotulo, `${r.status()} ${r.url()}`);
  });
  return p;
}

const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
async function esperaOk(p, fn, ms, ...a) {
  try { await p.waitForFunction(fn, { timeout: ms, polling: 200 }, ...a); return true; }
  catch { return false; }
}

const passos = [];
function passo(nome, ok, detalhe = "") {
  passos.push({ nome, ok, detalhe });
  console.log(`  ${ok ? "ok  " : "FALHA"} ${nome}${detalhe ? " — " + detalhe : ""}`);
}

console.log(`\nGESTICULA! — partida real em ${BASE}`);
console.log(`modo=${MODO}  rede=${REDE}  jogadores=${N}  camera=${CAM}  sala=${sala}\n`);

const args = [
  "--autoplay-policy=no-user-gesture-required",
  "--no-sandbox",
  "--disable-dev-shm-usage",
];
if (CAM === "ok") args.push("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream");
else args.push("--use-fake-device-for-media-stream", "--deny-permission-prompts");

const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new", args });
const abas = [];

try {
  await mkdir(SHOTS, { recursive: true });

  // --- 1) o host abre o jogo (mede o carregamento, cold start incluido) ------
  const t0 = Date.now();
  const host = await novaAba("host");
  abas.push(host);
  await host.goto(`${BASE}/jogonet.html#${sala}`, { waitUntil: "load", timeout: 120000 });
  const carregou = Date.now() - t0;
  passo(`pagina carregou (${carregou}ms)`, true);
  if (carregou > 15000) achado("lentidao", "host", `carregamento levou ${carregou}ms — o jogador comum desiste antes`);

  // o botao de festa tem que existir; se nao, o resto do teste nao significa nada
  const temFesta = await esperaOk(host, () => !!document.getElementById("btnFesta"), 15000);
  passo("a tela inicial tem o botao de Festa", temFesta);
  if (!temFesta) throw new Error("interface nao carregou — abortando");

  await ev(host, () => document.getElementById("btnFesta").click());
  await ev(host, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await sleep(1200);

  // --- 2) os convidados entram pelo MESMO link ------------------------------
  for (let i = 1; i < N; i++) {
    const g = await novaAba(`jogador${i}`);
    abas.push(g);
    await g.goto(`${BASE}/jogonet.html#${sala}`, { waitUntil: "load", timeout: 90000 });
    await esperaOk(g, () => !!document.getElementById("btnFesta"), 20000);
    await ev(g, () => document.getElementById("btnFesta")?.click());
    await ev(g, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1500);
  }

  const contou = await esperaOk(host, (n) => document.getElementById("festaCount")?.textContent === String(n), 25000, N);
  const visto = await ev(host, () => document.getElementById("festaCount")?.textContent);
  passo(`o lobby conta ${N} pessoas`, contou, contou ? "" : `contador mostra "${visto}"`);

  const roster = await ev(host, () => document.querySelectorAll("#festaRoster li").length);
  passo(`o roster desenha ${N} linhas`, roster === N, roster === N ? "" : `desenhou ${roster}`);

  // --- 3) o celular aguenta o lobby? ----------------------------------------
  if (MODO === "celular") {
    const estoura = await ev(host, () => document.documentElement.scrollWidth > window.innerWidth + 1);
    passo("o lobby nao estoura a largura da tela", !estoura,
          estoura ? `scrollWidth=${await ev(host, () => document.documentElement.scrollWidth)} > ${VIEWPORT.width}` : "");
    if (estoura) achado("layout", "host", "lobby com rolagem lateral no celular");
  }
  await host.screenshot({ path: `${SHOTS}/1-lobby.png` });

  // --- 4) comeca a partida --------------------------------------------------
  const podeComecar = await ev(host, () => { const b = document.getElementById("festaComecar"); return !!b && !b.disabled; });
  passo("o botao Comecar esta liberado", podeComecar);

  if (podeComecar) {
    await ev(host, () => document.getElementById("festaComecar").click());
    await sleep(2500);
    for (const p of abas) { try { await ev(p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
    await sleep(1500);

    const comecou = await esperaOk(host, () => window.__comp && window.__comp()?.papel !== null, 30000);
    passo("a partida comecou para o anfitriao", comecou);

    let comecouTodos = 0;
    for (const p of abas.slice(1)) {
      if (await esperaOk(p, () => window.__comp && window.__comp()?.papel !== null, 20000)) comecouTodos++;
    }
    passo(`a partida comecou para os ${N - 1} convidados`, comecouTodos === N - 1,
          comecouTodos === N - 1 ? "" : `so ${comecouTodos} de ${N - 1} entraram no turno`);
    if (comecouTodos !== N - 1) achado("gameplay", "convidados", `${N - 1 - comecouTodos} jogador(es) ficaram fora do turno depois do Comecar`);

    // quem e o mimico? o relogio so pode andar depois que a camera dele entrar
    const estados = [];
    for (const [i, p] of abas.entries()) {
      const s = await ev(p, () => { try { const c = window.__comp?.(); return c ? { papel: c.papel, coop: c.coop, tempo: c.tempo ?? null } : null; } catch { return null; } });
      estados.push({ aba: i === 0 ? "host" : `jogador${i}`, ...(s || {}) });
    }
    console.log("\n  estado de cada aba:", JSON.stringify(estados));

    const temMimico = estados.some((e) => e.papel === "mimico");
    passo("alguem recebeu o papel de mimico", temMimico, temMimico ? "" : JSON.stringify(estados));

    await sleep(4000);
    await host.screenshot({ path: `${SHOTS}/2-partida.png` });

    // --- 5) o video do mimico chega nos outros? ------------------------------
    const comVideo = [];
    for (const [i, p] of abas.entries()) {
      const v = await ev(p, () => {
        const cv = document.querySelector("#palco canvas, #out, canvas");
        if (!cv) return { canvas: false };
        return { canvas: true, w: cv.width, h: cv.height, visivel: cv.offsetParent !== null };
      });
      comVideo.push({ aba: i === 0 ? "host" : `jogador${i}`, ...v });
    }
    console.log("  palco de cada aba:", JSON.stringify(comVideo));
    const semCanvas = comVideo.filter((c) => !c.canvas);
    passo("todas as abas tem o palco desenhado", semCanvas.length === 0,
          semCanvas.length ? `sem canvas em: ${semCanvas.map((c) => c.aba).join(", ")}` : "");
  }

  // --- 6) alguem recarrega no meio (o que sempre acontece de verdade) -------
  if (abas.length > 1) {
    const vitima = abas[1];
    await vitima.reload({ waitUntil: "load", timeout: 60000 });
    await sleep(4000);
    const voltou = await esperaOk(vitima, () => !!document.getElementById("btnFesta") || (window.__comp && window.__comp()), 20000);
    passo("quem recarregou volta para uma tela util", voltou);
    if (!voltou) achado("gameplay", "jogador1", "apos recarregar, a pagina nao volta para o lobby nem para a partida");
  }

  await sleep(2000);
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [harness abortou] ${e.message}`);
} finally {
  for (const p of abas) { try { await p.close(); } catch {} }
  try { await browser.close(); } catch {}
}

// --- relatorio ---------------------------------------------------------------
const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(64));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length} passaram`);

if (achados.length === 0 && falhas.length === 0) {
  console.log("nenhum problema encontrado nesta configuracao");
  console.log(`(modo=${MODO} rede=${REDE} jogadores=${N} camera=${CAM})`);
  process.exit(0);
}

if (falhas.length) {
  console.log(`\nPASSOS QUE FALHARAM (${falhas.length}):`);
  for (const f of falhas) console.log(`  - ${f.nome}${f.detalhe ? " — " + f.detalhe : ""}`);
}

if (achados.length) {
  // agrupa por texto para nao repetir o mesmo erro 40 vezes
  const grupos = new Map();
  for (const a of achados) {
    const k = `${a.tipo}|${a.texto}`;
    if (!grupos.has(k)) grupos.set(k, { ...a, n: 0, quems: new Set() });
    const g = grupos.get(k); g.n++; g.quems.add(a.quem);
  }
  console.log(`\nEVIDENCIAS DO NAVEGADOR (${grupos.size} distintas, ${achados.length} ocorrencias):`);
  for (const g of [...grupos.values()].sort((a, b) => b.n - a.n)) {
    console.log(`  [${g.tipo}] x${g.n} (${[...g.quems].join(", ")})`);
    console.log(`     ${g.texto}`);
  }
}
console.log(`\nconfiguracao: modo=${MODO} rede=${REDE} jogadores=${N} camera=${CAM}`);
console.log(`screenshots: ${SHOTS}`);
process.exit(1);
