// camera-real.mjs — o RECORTE encontra e recorta uma pessoa de verdade?
//
// O BURACO QUE ESTE ARQUIVO FECHA
// Todo teste de navegador desta sessao usou --use-fake-device-for-media-stream: a camera falsa
// do Chrome, um padrao rolante de barras coloridas. Nao ha pessoa nenhuma ali. Ou seja: o
// recorte — que e o CORACAO do jogo, a coisa que faz o GESTICULA ser o GESTICULA — nunca rodou
// sobre um corpo humano em nada que eu executei. Eu media protocolo, placar, rodizio e contagem
// de quadros, e chamava aquilo de "testei o jogo".
//
// COMO SE RESOLVE
// O Chrome aceita um ARQUIVO como camera: --use-file-for-fake-video-capture=<abs>.y4m
// O acervo derf (media.xiph.org) e o corpus padrao de video de teste, publico, e tem sequencias
// com gente. Uso `silent_cif.y4m`: linguagem de sinais — bracos e maos em movimento, o analogo
// mais proximo de MIMICA no acervo inteiro. 352x288, a ordem de grandeza do que o jogo transmite.
//
// COMO MEDE — e por que NAO da pra medir "quanto do quadro esta preenchido"
// A primeira versao deste arquivo escolhia o cenario "sem fundo" e checava se sobrava so a
// silhueta. Estava errado: pipe.js:172 diz, em comentario, que "sem fundo" e camera CRUA de
// proposito — mascara toda opaca, segmentacao PULADA. Eu assertava contra um modo que o codigo
// documenta fazendo o oposto. Foi o 12o falso-vermelho meu nesta sessao, e da mesma familia de
// todos os outros: assercao escrita antes de ler o que o modo faz.
//
// O teste certo nao mede area, mede CAUSALIDADE: troca o CENARIO e ve se a imagem muda.
//   cenario A (praia) e cenario B (espaco), mesma pessoa, mesma sala:
//     - a BORDA do quadro tem que MUDAR muito  -> o fundo foi de fato substituido
//     - o CENTRO tem que mudar pouco           -> a pessoa continua la, nao foi comida junto
// Se a borda nao muda, o jogo nao esta compondo: estaria mandando a camera crua, e junto com ela
// o quarto de quem joga. Se o centro muda tanto quanto a borda, a segmentacao nao achou ninguem.
//
// O QUE ISTO PROVA, E O QUE NAO PROVA
// Prova: o pipeline aceita video de gente, a segmentacao acha um corpo, o fundo e substituido,
//   a pessoa sobrevive, e a transmissao sustenta isso com carga real de segmentacao.
// NAO prova que o recorte fica BONITO. Isso e olho humano no aparelho do dono.
//
// Uso: CR_VIDEO=_media/silent_cif.y4m node tests/e2e/camera-real.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.CR_BASE || "http://localhost:8770";
const VIDEO  = resolve(process.env.CR_VIDEO || "_media/silent_cif.y4m");
const SHOTS  = process.env.SHOT_DIR || "./_shots_camreal";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const passos = [];
const passo = (n, ok, d = "") => { passos.push({ n, ok, d }); console.log(`  ${ok ? "ok   " : "FALHA"} ${n}${d ? " — " + d : ""}`); };

const BASE_ARGS = [
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--use-fake-ui-for-media-stream",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const navegadores = [];
async function abrir(rotulo, comVideo) {
  // o --use-file-* ALIMENTA o dispositivo falso: os dois flags andam juntos
  const args = BASE_ARGS.concat(comVideo
    ? ["--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${VIDEO}`]
    : ["--use-fake-device-for-media-stream"]);
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 800 });
  await p.bringToFront();
  return { p, rotulo };
}

// Cor media do CENTRO (onde a pessoa esta) e da BORDA (onde o cenario esta), no canvas que o
// adivinhador realmente ve. Nada aqui pergunta ao jogo o que ele acha que esta mostrando.
const MEDE = () => {
  const cv = document.getElementById("outr");
  if (!cv || !cv.width || !cv.height) return null;
  try {
    const g = cv.getContext("2d"); if (!g) return { sem2d: true };
    const W = cv.width, H = cv.height, d = g.getImageData(0, 0, W, H).data;
    const cx0 = Math.floor(W * 0.32), cx1 = Math.floor(W * 0.68);
    const cy0 = Math.floor(H * 0.28), cy1 = Math.floor(H * 0.95);
    const c = [0, 0, 0, 0], b = [0, 0, 0, 0];
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const i = (y * W + x) * 4;
      const alvo = (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) ? c : b;
      alvo[0] += d[i]; alvo[1] += d[i + 1]; alvo[2] += d[i + 2]; alvo[3]++;
    }
    const md = (a) => (a[3] ? [Math.round(a[0] / a[3]), Math.round(a[1] / a[3]), Math.round(a[2] / a[3])] : null);
    return { w: W, h: H, centro: md(c), borda: md(b) };
  } catch (e) { return { erro: e.message }; }
};
const dist = (a, b) => (a && b) ? Math.round(Math.sqrt((a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2)) : null;

async function montaSala(rotulo, comVideo) {
  const sala = "CR" + Math.random().toString(36).slice(2, 6).toUpperCase();
  const mim = await abrir(rotulo + "-mimico", comVideo);
  await mim.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await mim.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 25000 });
  await ev(mim.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(mim.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1700);
  await ev(mim.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Mimico"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(mim.p, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "90"; s.dispatchEvent(new Event("change", { bubbles: true })); } });

  const adiv = await abrir(rotulo + "-adivinha", false);
  await adiv.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await adiv.p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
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
  if (papel !== "mimico") throw new Error(`${rotulo}: o criador nao virou mimico (papel=${papel})`);

  await mim.p.bringToFront();
  await ev(mim.p, () => document.getElementById("btnCam")?.click());
  return { mim, adiv };
}

const trocaCena = (mim, c) => ev(mim.p, (cc) => {
  const b = document.querySelector('#segCena [data-c="' + cc + '"]'); if (b) b.click();
}, c);

async function amostra(adiv, n = 5, ms = 1500) {
  const out = [];
  for (let i = 0; i < n; i++) { const m = await ev(adiv.p, MEDE); if (m && m.centro) out.push(m); await sleep(ms); }
  if (!out.length) return null;
  // mediana, nao media: um quadro perdido no meio da troca de cena nao pode mover o resultado
  const mediana = (k, i) => { const v = out.map((a) => a[k][i]).sort((x, y) => x - y); return v[Math.floor(v.length / 2)]; };
  return { n: out.length, centro: [0,1,2].map((i) => mediana("centro", i)), borda: [0,1,2].map((i) => mediana("borda", i)) };
}

console.log(`\nGESTICULA! — a camera com GENTE DE VERDADE`);
console.log(`video: ${VIDEO}`);
console.log(`alvo: ${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });
  if (!existsSync(VIDEO)) throw new Error(`video nao encontrado: ${VIDEO}`);

  const A = await montaSala("real", true);
  await sleep(15000);   // a segmentacao precisa carregar e estabilizar

  await trocaCena(A.mim, "praia");  await sleep(3500);
  const praia = await amostra(A.adiv);
  await A.adiv.p.screenshot({ path: `${SHOTS}/pessoa-praia.png` });

  await trocaCena(A.mim, "espaco"); await sleep(3500);
  const espaco = await amostra(A.adiv);
  await A.adiv.p.screenshot({ path: `${SHOTS}/pessoa-espaco.png` });

  await trocaCena(A.mim, "nenhum"); await sleep(3500);
  const cru = await amostra(A.adiv, 3);
  await A.adiv.p.screenshot({ path: `${SHOTS}/pessoa-semfundo.png` });

  passo("o adivinhador recebe imagem com o video de gente", !!praia && !!espaco,
    praia ? `praia centro=${JSON.stringify(praia.centro)} borda=${JSON.stringify(praia.borda)}` : "sem amostra");
  if (!praia || !espaco) throw new Error("sem amostras suficientes");

  const dBorda  = dist(praia.borda, espaco.borda);
  const dCentro = dist(praia.centro, espaco.centro);
  console.log(`\n  trocando o cenario praia -> espaco, com a MESMA pessoa:`);
  console.log(`    borda  ${JSON.stringify(praia.borda)} -> ${JSON.stringify(espaco.borda)}   distancia ${dBorda}`);
  console.log(`    centro ${JSON.stringify(praia.centro)} -> ${JSON.stringify(espaco.centro)}   distancia ${dCentro}`);
  if (cru) console.log(`    (sem fundo / camera crua: centro=${JSON.stringify(cru.centro)} borda=${JSON.stringify(cru.borda)})`);
  console.log("");

  passo("trocar o cenario MUDA o fundo que o adivinhador ve (o recorte compoe)",
    dBorda != null && dBorda >= 25, `distancia da borda = ${dBorda} (esperado >= 25)`);

  passo("a pessoa SOBREVIVE a troca de cenario (o centro muda menos que a borda)",
    dBorda != null && dCentro != null && dCentro < dBorda, `centro=${dCentro} vs borda=${dBorda}`);

  if (cru) passo("o modo 'sem fundo' entrega a camera crua, diferente dos cenarios",
    dist(cru.borda, praia.borda) >= 20 && dist(cru.borda, espaco.borda) >= 20,
    `crua vs praia=${dist(cru.borda, praia.borda)}  crua vs espaco=${dist(cru.borda, espaco.borda)}`);

  const estado = await ev(A.mim.p, () => { try { const p = window.__pipe?.();
    return { running: !!p?.running, cena: p?.cenaNome ?? null, matte: !!p?.matteReady, fonte: p?.source ?? null }; } catch { return null; } });
  console.log(`  pipe do mimico: ${JSON.stringify(estado)}`);
  passo("o pipe do mimico transmite com a camera de arquivo", !!estado?.running, JSON.stringify(estado));
} catch (e) {
  passo("execucao", false, e.message);
  console.log(e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const f = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(72));
console.log(`PASSOS: ${passos.length - f.length}/${passos.length}`);
if (f.length) { console.log("\nFALHOU:"); for (const x of f) console.log(`  - ${x.n}${x.d ? " — " + x.d : ""}`); }
console.log(`\nscreenshots: ${SHOTS}  (pessoa-praia.png x pessoa-espaco.png: a prova visual)`);
process.exit(f.length ? 1 : 0);
