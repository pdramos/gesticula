// sonda-v2.mjs - mede o LAYOUT v2 numa partida real: o que esta visivel, onde, e se o palco
// esta dentro da tela. Existe porque o foto-tela.mjs le textContent, que ignora display:none -
// texto na saida nao prova que o elemento aparece.
//
// Uso: CHROME_PATH="..." SV_BASE=http://localhost:8770 node tests/e2e/sonda-v2.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.SV_BASE || "http://localhost:8770";
const SHOTS  = process.env.SHOT_DIR || "./_shots_v2";
const FAM    = process.env.SV_FAM === "1";
const sleep  = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding"];

// mede de verdade: estilo computado + retangulo, e diz se cabe na janela
const MEDE = () => {
  const alvos = ["stage", "tempoBarra", "gamebar", "utilBar", "painel", "compScore", "eventos",
                 "mimicoCtl", "quemAcertou", "adivCtl", "palpite", "reacoes", "status", "tempo", "btnCam"];
  const vis = (el) => {
    if (!el) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const pega = (id) => {
    const el = id === "stage" ? document.querySelector(".stage") : document.getElementById(id);
    if (!el) return { id, existe: false };
    const r = el.getBoundingClientRect();
    return { id, existe: true, vis: vis(el), x: Math.round(r.x), y: Math.round(r.y),
             w: Math.round(r.width), h: Math.round(r.height),
             dentro: r.top >= 0 && r.bottom <= innerHeight };
  };
  const st = document.querySelector(".stage");
  const r = st ? st.getBoundingClientRect() : null;
  // quanto do palco esta REALMENTE visivel na janela (intersecao), nao a area dele
  let visivelPct = 0;
  if (r) {
    const alt = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    const lar = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    visivelPct = Math.round((alt * lar) / (innerWidth * innerHeight) * 100);
  }
  return { tela: { w: innerWidth, h: innerHeight }, scrollY: Math.round(scrollY),
           bodyClass: document.body.className, palcoVisivelPct: visivelPct,
           itens: alvos.map(pega) };
};

function mostra(rotulo, m) {
  console.log(`\n===== ${rotulo} (${m.tela.w}x${m.tela.h}) =====`);
  console.log(`body.class="${m.bodyClass}"  scrollY=${m.scrollY}  PALCO VISIVEL NA JANELA=${m.palcoVisivelPct}%`);
  for (const i of m.itens) {
    if (!i.existe) { console.log(`  ${i.id.padEnd(12)} NAO EXISTE`); continue; }
    if (!i.vis) { console.log(`  ${i.id.padEnd(12)} escondido`); continue; }
    console.log(`  ${i.id.padEnd(12)} ${String(i.w).padStart(4)}x${String(i.h).padStart(3)} em (${i.x},${i.y})${i.dentro ? "" : "   <-- FORA DA TELA"}`);
  }
}

const navegadores = [];
// semMic=true abre o Chrome SEM as flags de dispositivo falso: getUserMedia({audio}) falha por falta
// de aparelho, que e exatamente o caso "nao tenho microfone" do mundo real. E o unico jeito honesto
// de provar a saida por digitacao - forcar a flag interna seria testar minha funcao contra ela mesma.
async function abrir(semMic) {
  const args = semMic ? ARGS.filter((a) => !a.startsWith("--use-fake-")) : ARGS;
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  return p;
}

console.log(`\nSONDA DO LAYOUT v2 - modo ${FAM ? "FAMILIAR" : "COMPETITIVO"}\n`);
try {
  await mkdir(SHOTS, { recursive: true });
  const sala = "SV" + Math.random().toString(36).slice(2, 6).toUpperCase();

  // a sequencia que FUNCIONA e a do controles.mjs: btnCriar / btnEntrar + codeIn + submit do joinForm.
  // Entrar pelo hash (#SALA) nao monta o lobby - foi assim que a primeira versao desta sonda mediu
  // uma tela vazia e me fez achar que o layout tinha sumido.
  const mim = await abrir();
  await mim.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await mim.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 30000 });
  await ev(mim, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(mim, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  // MODO UNICO: btnCriar ja cria a sala com a regra do familiar. SV_FAM virou historico - as duas
  // medicoes passam a ser a mesma tela; mantido so pra nao quebrar quem chama com a variavel setada.
  void FAM;
  await ev(mim, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Pedro"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(mim, () => { const s = document.getElementById("cfgTempo"); if (s) { s.value = "45"; s.dispatchEvent(new Event("change", { bubbles: true })); } });
  // SV_LANG=en prova que o idioma da SALA chega no banco de palavras: o mimico recebe palavra do
  // data/words_en.txt, e nao do portugues. E o unico jeito de saber se o seletor faz algo de fato.
  const LANG = process.env.SV_LANG || "pt";
  await ev(mim, (l) => { const s = document.getElementById("cfgIdioma"); if (s) { s.value = l; s.dispatchEvent(new Event("change", { bubbles: true })); } }, LANG);

  const outros = [];
  for (const nome of ["Ana", "Rui"]) {
    const p = await abrir(nome === "Rui");   // Rui entra SEM microfone: e ele quem prova a saida digitada
    await p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
    await p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
    await ev(p, () => document.getElementById("btnEntrar")?.click());
    await sleep(400);
    await ev(p, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
      i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
    await sleep(1500);
    await ev(p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, nome);
    outros.push(p);
    await sleep(1200);
  }
  await sleep(2500);
  await ev(mim, () => document.getElementById("festaComecar")?.click());
  await sleep(3500);
  for (const p of [mim, ...outros]) { try { await ev(p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(6000);

  // quem e o mimico DE VERDADE (pelo motor), pra rotular certo
  const papeis = [];
  for (const p of [mim, ...outros]) papeis.push(await ev(p, () => { try { return window.__comp?.()?.papel ?? "?"; } catch { return "?"; } }));
  console.log(`papeis: ${JSON.stringify(papeis)}`);

  const paginas = [mim, ...outros];
  for (let i = 0; i < paginas.length; i++) {
    // o adivinhador digita: e o foco no campo que revelou o scroll do palco pra fora da tela
    if (papeis[i] === "adivinhador") {
      await ev(paginas[i], () => { const inp = document.getElementById("palpite"); if (inp && !inp.disabled) { inp.focus(); inp.value = "cachorro"; inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); } });
      await sleep(1200);
    }
    mostra(papeis[i], await ev(paginas[i], MEDE));
    const nomeArq = String(papeis[i]).replace(/[^a-z0-9]+/gi, "_") || "sem_papel";
    await paginas[i].screenshot({ path: `${SHOTS}/v2-${nomeArq}-${i}.png` });
  }
  // ===== IDIOMA DA SALA: a palavra do mimico saiu do banco certo? =====
  const palavraMim = await ev(mim, () => (document.getElementById("palavra")?.textContent || "").trim());
  console.log(`\n===== IDIOMA DA SALA (${LANG}) =====`);
  console.log(`  palavra do mimico: "${palavraMim}"`);

  // ===== SEM MICROFONE: quem nao tem ouve e DIGITA (e so ele ve o campo) =====
  // Decisao do dono: "microfone obrigatorio, porem quem nao tem microfone pode ouvir e vai ter como
  // escrever, so para quem nao tem microfone". Entao ha duas asserçoes, nao uma: o campo APARECE
  // pra quem nao tem, e NAO aparece pra quem tem.
  console.log(`\n===== SAIDA SEM MICROFONE =====`);
  const leEntrada = (p) => ev(p, () => {
    const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
    const i = document.getElementById("palpite");
    return { campo: vis(i), habilitado: !!i && !i.disabled, dica: i ? i.placeholder : "",
             papel: (() => { try { return window.__comp?.()?.papel ?? "?"; } catch { return "?"; } })() };
  });
  const semMic = await leEntrada(outros[1]);   // Rui, aberto sem dispositivo falso
  const comMic = await leEntrada(outros[0]);   // Ana, com microfone
  console.log(`  Rui  (sem microfone): campo=${semMic.campo} habilitado=${semMic.habilitado} papel=${semMic.papel} dica="${semMic.dica}"`);
  console.log(`  Ana  (com microfone): campo=${comMic.campo} habilitado=${comMic.habilitado} papel=${comMic.papel}`);
  const okSem = semMic.papel !== "mimico" ? (semMic.campo && semMic.habilitado) : true;
  const okCom = comMic.papel !== "mimico" ? !comMic.campo : true;
  console.log(`  ${okSem ? "ok   " : "FALHA"} quem esta SEM microfone recebe o campo de digitar`);
  console.log(`  ${okCom ? "ok   " : "FALHA"} quem TEM microfone nao ve caixa nenhuma`);

  // ===== 2P CLASSICO: a fileira de utilitarios existe fora do competitivo? =====
  // O 2P (rolePick -> btnMimico/btnAdiv) NAO passa por comecaCompetitivo, entao nao ganha a classe
  // em-jogo. Os botoes 🎤 e 🔊 vivem no #utilBar desde o LAYOUT v2 - se a barra so aparecesse com
  // em-jogo, o 2P teria perdido os dois em silencio (nenhum harness clica em btnMimico/btnAdiv).
  // WebRTC nao fecha em localhost, mas a VISIBILIDADE do controle nao depende do video conectar.
  const p2 = await abrir();
  await p2.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
  await p2.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
  await ev(p2, () => document.getElementById("btnEntrar")?.click());
  await sleep(400);
  await ev(p2, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
    i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
    document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, "P2" + sala.slice(2));
  await sleep(1500);
  await ev(p2, () => document.getElementById("btnAdiv")?.click());
  await sleep(3000);
  const dois = await ev(p2, () => {
    const vis = (el) => { if (!el) return false; const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return false;
      const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
    const g = (id) => document.getElementById(id);
    return { bodyClass: document.body.className, utilBar: vis(g("utilBar")),
             btnVoz: vis(g("btnVoz")), btnPapo: vis(g("btnPapo")),
             btnBloq: vis(g("btnBloq")), palpite: vis(g("palpite")) };
  });
  console.log(`\n===== 2P CLASSICO (adivinhador) =====`);
  console.log(`  body.class="${dois.bodyClass}"  utilBar=${dois.utilBar}  btnVoz=${dois.btnVoz}  btnPapo=${dois.btnPapo}  btnBloq=${dois.btnBloq}  palpite=${dois.palpite}`);
  const ok2p = dois.utilBar && dois.btnVoz;
  console.log(`  ${ok2p ? "ok   " : "FALHA"} o 2P continua com a fileira e o microfone (fora do em-jogo)`);
  await p2.screenshot({ path: `${SHOTS}/v2-2p-adivinhador.png` });
} catch (e) {
  console.log("erro: " + e.message + "\n" + e.stack);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}
console.log(`\nfotos em ${SHOTS}`);
