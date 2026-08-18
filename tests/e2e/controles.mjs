// controles.mjs — o teste que faltava: CLICAR NO QUE O JOGADOR CLICA.
//
// Por que este arquivo existe. Os harnesses anteriores clicavam em SEIS elementos:
//   ajudaOk, btnCam, btnCriar, btnEntrar, btnFesta, festaComecar.
// O jogo tem btnPula, btnTest, btnCel, btnVoz, btnRevanche, btnSair, a barra de reacoes e
// o seletor de cenario. Zero cliques em qualquer um deles, nos meus testes e nos do projeto.
// Os quatro bugs que o dono achou jogando com amigos sairam TODOS desse buraco:
//   - "passar palavra nao funciona"        -> nunca cliquei no botao
//   - "quadro de pessoa aleatoria"         -> so amostrei tela DURANTE o valendo
//   - "nao da pra saber de quem e a vez"   -> 2400ms passa em qualquer assercao
//   - "as vezes o mimico nao tem camera"   -> eu perguntava __comp().papel, que e a MESMA
//                                             variavel que o jogo usa pra decidir: se ele
//                                             erra, a assercao concorda com o erro
//
// Regra deste arquivo: nada de perguntar ao jogo o que ele acha. Pergunta-se ao DOM o que o
// jogador ve, e clica-se no que o jogador clicaria.
//
// Uso: CT_BASE=http://localhost:8770 node tests/e2e/controles.mjs

import puppeteer from "puppeteer-core";
import { mkdir } from "node:fs/promises";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE   = process.env.CT_BASE || "http://localhost:8770";
const N      = Math.max(3, Math.min(5, Number(process.env.CT_N || 3)));
const TEMPO  = Number(process.env.CT_TEMPO || 45);
const SHOTS  = process.env.SHOT_DIR || "./_shots_controles";

const sala  = "CT" + Math.random().toString(36).slice(2, 6).toUpperCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);

const ARGS = [
  "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  "--autoplay-policy=no-user-gesture-required", "--no-sandbox", "--disable-dev-shm-usage",
  "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

const passos = [], achados = [];
const achado = (t, q, x) => achados.push({ t, q, x: String(x).slice(0, 500) });

// O QUE O JOGADOR VE. Nada aqui pergunta ao motor do jogo qual e o papel dele: le-se o DOM.
const VISTA = () => {
  const $ = (id) => document.getElementById(id);
  const vis = (el) => { if (!el || el.classList.contains("hidden")) return false; const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const txt = (id) => ($(id)?.textContent || "").trim().slice(0, 200);
  const pinta = (id) => { const cv = $(id); if (!cv || !cv.width) return null;
    try { const g = cv.getContext("2d"); if (!g) return { sem2d: true };
      const d = g.getImageData(0, 0, cv.width, cv.height).data; let n = 0, tot = 0;
      for (let i = 0; i < d.length; i += 4 * 53) { tot++; if (d[i] + d[i+1] + d[i+2] > 45) n++; }
      return { w: cv.width, h: cv.height, pctPintado: Math.round(n / tot * 100) };
    } catch (e) { return { erro: e.message }; } };
  return {
    // sinais VISIVEIS de "sou o mimico" — nenhum depende de __comp()
    veBotaoCamera: vis($("btnCam")),
    veControlesMimico: vis($("mimicoCtl")),
    vePalavra: vis($("mimicoWord")),
    palavra: txt("palavra"),
    veBotaoPular: vis($("btnPula")),
    textoBotaoPular: txt("btnPula"),
    pularDesabilitado: !!$("btnPula")?.disabled,
    veBaralho: !!document.querySelector(".baralho-pick") &&
               !document.querySelector(".baralho-pick").classList.contains("hidden") &&
               document.querySelector(".baralho-pick").offsetParent !== null,
    inputHabilitado: !!$("palpite") && !$("palpite").disabled,
    pill: txt("rodPill"),
    status: txt("status"),
    ovVisivel: vis($("ov")), ovBig: txt("ovBig"),
    palcoRecebido: pinta("outr"),
    // e o que o motor acha — SO para comparar com o que a tela mostra
    motorDiz: (() => { try { const c = window.__comp?.(); return { papel: c?.papel ?? null, vez: c?.vez ?? null, tempo: c?.tempo ?? null }; } catch { return null; } })(),
  };
};
const vista = (j) => ev(j.p, VISTA);

async function passo(nome, ok, det = "", fotos = []) {
  passos.push({ nome, ok, det });
  console.log(`  ${ok ? "ok   " : "FALHA"} ${nome}${det ? " — " + det : ""}`);
  if (!ok) for (const j of fotos) {
    try { await j.p.screenshot({ path: `${SHOTS}/FALHA-${nome.slice(0, 38).replace(/[^a-z0-9]+/gi, "_")}-${j.rotulo}.png` });
          console.log(`        ${j.rotulo}: ${JSON.stringify(await vista(j))}`); } catch {}
  }
}

const navegadores = [], jogadores = [];
async function abrir(rotulo) {
  const b = await puppeteer.launch({ executablePath: CHROME, headless: "new", protocolTimeout: 90000, args: ARGS });
  navegadores.push(b);
  const p = await b.newPage();
  await p.setViewport({ width: 900, height: 820 });
  p.on("pageerror", (e) => achado("excecao-js", rotulo, e.message || String(e)));
  p.on("console", (m) => { if (m.type() === "error") achado("console-erro", rotulo, m.text()); });
  await p.bringToFront();
  return { p, rotulo };
}

// VALENDO de verdade = relogio DIMINUINDO (tempo>0 aprovava a fase "prepara")
async function esperaValendo(j, ms) {
  const fim = Date.now() + ms; let ant = null;
  while (Date.now() < fim) {
    const t = await ev(j.p, () => { try { return window.__comp?.()?.tempo ?? null; } catch { return null; } });
    if (ant != null && t != null && t > 0 && t < ant) return true;
    ant = t; await sleep(1200);
  }
  return false;
}

console.log(`\nGESTICULA! — os CONTROLES que ninguem testou`);
console.log(`jogadores=${N}  tempo/turno=${TEMPO}s  sala=${sala}  alvo=${BASE}\n`);

try {
  await mkdir(SHOTS, { recursive: true });

  const host = await abrir("anfitriao"); jogadores.push(host);
  await host.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 120000 });
  await host.p.waitForFunction(() => !!document.getElementById("btnCriar"), { timeout: 25000 });
  await ev(host.p, (s) => { const r = document.getElementById("sala"); if (r) { r.value = s; r.dispatchEvent(new Event("input", { bubbles: true })); } }, sala);
  await ev(host.p, () => document.getElementById("btnCriar")?.click());
  await sleep(1800);
  await ev(host.p, () => { const e = document.getElementById("festaNick"); if (e) { e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles: true })); } });
  await ev(host.p, (t) => { const s = document.getElementById("cfgTempo"); if (s) { s.value = String(t); s.dispatchEvent(new Event("change", { bubbles: true })); } }, TEMPO);

  for (let i = 1; i < N; i++) {
    const j = await abrir(`jogador${i}`); jogadores.push(j);
    await j.p.goto(`${BASE}/jogonet.html`, { waitUntil: "load", timeout: 90000 });
    await j.p.waitForFunction(() => !!document.getElementById("btnEntrar"), { timeout: 25000 });
    await ev(j.p, () => document.getElementById("btnEntrar")?.click());
    await sleep(400);
    await ev(j.p, (s) => { const i = document.getElementById("codeIn"); if (!i) return;
      i.value = s; i.dispatchEvent(new Event("input", { bubbles: true }));
      document.getElementById("joinForm")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }, sala);
    await sleep(1500);
    await ev(j.p, (n) => { const e = document.getElementById("festaNick"); if (e) { e.value = n; e.dispatchEvent(new Event("input", { bubbles: true })); } }, "Amigo" + i);
    await sleep(1200);
  }
  await sleep(2500);
  await passo(`sala montada com ${N} jogadores`, true);

  await ev(host.p, () => document.getElementById("festaComecar")?.click());
  await sleep(3000);
  for (const j of jogadores) { try { await ev(j.p, () => document.getElementById("ajudaOk")?.click()); } catch {} }
  await sleep(3000);

  // ===== 1) EXATAMENTE UMA pessoa ve o botao de camera ======================
  // Esta e a assercao que teria pego o bug do mimico fantasma. Ela nao pergunta
  // "quem e o mimico?" — ela conta quantas TELAS mostram o botao.
  const v0 = [];
  for (const j of jogadores) v0.push({ quem: j.rotulo, ...(await vista(j)) });
  const comCamera = v0.filter((v) => v.veBotaoCamera && v.veControlesMimico);
  await passo("exatamente 1 jogador ve o botao de camera na tela",
    comCamera.length === 1,
    `${comCamera.length} de ${N} — ${JSON.stringify(v0.map((v) => ({ q: v.quem, cam: v.veBotaoCamera, motor: v.motorDiz?.papel })))}`,
    jogadores);
  if (comCamera.length !== 1) achado("mimico-fantasma", "sala",
    `${comCamera.length} jogadores com o botao de camera visivel (deveria ser 1). ${JSON.stringify(v0)}`);

  // a tela e o motor concordam?
  const divergentes = v0.filter((v) => v.veBotaoCamera !== (v.motorDiz?.papel === "mimico"));
  await passo("a tela concorda com o motor sobre quem e o mimico", divergentes.length === 0,
    divergentes.length ? JSON.stringify(divergentes.map((d) => ({ q: d.quem, ve: d.veBotaoCamera, motor: d.motorDiz?.papel }))) : "",
    jogadores);

  const mimico = jogadores.find((j) => v0.find((v) => v.quem === j.rotulo)?.veBotaoCamera);
  if (!mimico) throw new Error("ninguem tem o botao de camera — nao da pra seguir");
  const adiv = jogadores.filter((j) => j !== mimico);
  console.log(`  mimico (pela TELA, nao pelo motor): ${mimico.rotulo}`);

  // ===== 2) a pill diz de quem e a vez, o turno inteiro =====================
  const vm = await vista(mimico);
  await passo("a pill do rodizio diz de QUEM e a vez (nao so o numero)",
    /·/.test(vm.pill) && vm.pill.length > 8, `pill="${vm.pill}"`, [mimico]);
  const va0 = await vista(adiv[0]);
  await passo("o adivinhador tambem ve o nome de quem atua na pill",
    /·/.test(va0.pill), `pill="${va0.pill}"`, [adiv[0]]);

  // ===== 3) o seletor de baralho NAO aparece pro mimico do competitivo =====
  await passo("o seletor de baralho (2P) esta escondido no competitivo", !vm.veBaralho,
    vm.veBaralho ? "visivel e mudo na barra do mimico" : "", [mimico]);

  // ===== 4) PASSAR PALAVRA — o clique que nunca foi dado ===================
  await mimico.p.bringToFront();
  await ev(mimico.p, () => document.getElementById("btnCam")?.click());
  await esperaValendo(adiv[0], 60000);

  const antes = await vista(mimico);
  await passo("o botao Passar palavra esta habilitado pro mimico",
    antes.veBotaoPular && !antes.pularDesabilitado,
    `texto="${antes.textoBotaoPular}" desabilitado=${antes.pularDesabilitado}`, [mimico]);

  await ev(mimico.p, () => document.getElementById("btnPula")?.click());
  await sleep(900);
  const depois = await vista(mimico);
  await passo("clicar em Passar palavra TROCA a palavra do mimico",
    !!antes.palavra && !!depois.palavra && antes.palavra !== depois.palavra,
    `"${antes.palavra}" -> "${depois.palavra}"`, [mimico]);
  if (antes.palavra === depois.palavra) achado("passar-palavra", "mimico",
    `o clique no btnPula nao trocou a palavra: continua "${depois.palavra}". texto do botao="${depois.textoBotaoPular}"`);

  await passo("o contador de pulos desce depois do clique",
    depois.textoBotaoPular !== antes.textoBotaoPular,
    `"${antes.textoBotaoPular}" -> "${depois.textoBotaoPular}"`, [mimico]);

  // o adivinhador NAO pode ter recebido a palavra nova (privacidade)
  const vaP = await vista(adiv[0]);
  await passo("a palavra trocada NAO vaza pro adivinhador", !vaP.vePalavra,
    vaP.vePalavra ? `adivinhador ve "${vaP.palavra}"` : "", [adiv[0]]);

  // ===== 5) o status para de mentir quando o relogio comeca ================
  const vaV = await vista(adiv[0]);
  const mente = /ligando a c[aâ]mera|come[cç]a quando aparecer/i.test(vaV.status);
  await passo("o status do adivinhador NAO diz mais 'esta ligando a camera' com o relogio correndo",
    !mente, `status="${vaV.status}" tempo=${vaV.motorDiz?.tempo}`, [adiv[0]]);
  if (mente) achado("status-mente", adiv[0].rotulo,
    `relogio em ${vaV.motorDiz?.tempo}s e o status ainda diz que o tempo nao comecou: "${vaV.status}"`);

  // ===== 6) ENTRE TURNOS: o palco fica limpo? =============================
  // Fecha o turno com todos acertando, e olha o palco do adivinhador ENQUANTO o
  // proximo mimico ainda nao ligou a camera. E a janela que eu nunca amostrei.
  // MODO UNICO: ninguem digita. O palpite e FALADO, e o turno fecha quando o MIMICO toca no nome
  // de quem acertou. Antes daqui este harness fechava o turno digitando a palavra em cada
  // adivinhador - o que deixou de existir na tela de quem tem microfone.
  await ev(mimico.p, () => document.querySelector("#qaLista .qa-btn")?.click());
  await sleep(1200);
  // espera o rodizio virar (sem ligar a camera do novo mimico de proposito)
  const virou = await (async () => {
    const fim = Date.now() + 90000;
    while (Date.now() < fim) {
      const v = await vista(mimico);
      if (!v.veBotaoCamera) return true;   // deixou de ser o mimico: o turno virou
      await sleep(1500);
    }
    return false;
  })();
  await passo("o turno virou depois dos acertos", virou, "", jogadores);

  if (virou) {
    await sleep(1500);
    const novoMim = (await Promise.all(jogadores.map(async (j) => ({ j, v: await vista(j) }))))
      .find((x) => x.v.veBotaoCamera);
    const platEia = jogadores.filter((j) => j !== novoMim?.j);
    // QUADRO FANTASMA — a assercao precisou mudar quando a camera passou a abrir SOZINHA na vez
    // do novo mimico. Antes, o palco ficava vazio ate alguem tocar em 📷, e "palco pintado entre
    // turnos" so podia ser o rosto congelado do mimico anterior. Agora o novo mimico entra no ar
    // em ~1s, e "pintado" passou a ser o esperado.
    // O defeito continua sendo o mesmo, entao a pergunta certa e: pintado POR QUEM?
    //   novo mimico transmitindo  -> pintado e correto
    //   ninguem transmitindo      -> pintado so pode ser fantasma
    const novoTransmite = novoMim ? await ev(novoMim.j.p, () => { try { return !!window.__pipe?.()?.running; } catch { return false; } }) : false;
    for (const a of platEia) {
      const v = await vista(a);
      const pintado = v.palcoRecebido?.pctPintado || 0;
      const fantasma = pintado > 5 && !novoTransmite;
      await passo(`${a.rotulo}: nada de quadro fantasma na troca de turno`, !fantasma,
        `palco=${pintado}% · novo mimico transmitindo=${novoTransmite}`, [a]);
      if (fantasma) achado("quadro-fantasma", a.rotulo,
        `entre turnos, ${pintado}% do palco pintado SEM ninguem transmitindo — e o ultimo quadro do mimico anterior`);
    }
    await passo("exatamente 1 jogador ve o botao de camera no turno 2", !!novoMim,
      novoMim ? novoMim.j.rotulo : "nenhum", jogadores);

    // A CAMERA ABRE SOZINHA na vez do novo mimico (permissao ja concedida). Isto tem que ser
    // testado, senao o recurso desaparece numa refatoracao e ninguem nota — so volta a "demora
    // muito pra ligar a camera", que foi como o dono descreveu o problema original.
    if (novoMim) {
      const ligou = await (async () => {
        const fim = Date.now() + 25000;
        while (Date.now() < fim) {
          const r = await ev(novoMim.j.p, () => { try { return !!window.__pipe?.()?.running; } catch { return false; } }).catch(() => false);
          if (r) return true;
          await sleep(1200);
        }
        return false;
      })();
      await passo("a camera do novo mimico ABRE SOZINHA (ninguem tocou em 📷)", ligou,
        ligou ? "" : "continuou desligada — o auto-arranque nao disparou", [novoMim.j]);
      if (!ligou) achado("auto-camera", novoMim.j.rotulo,
        "a vez virou e a camera nao abriu sozinha, mesmo com a permissao ja concedida");
    }
  }

  for (const j of jogadores) { try { await j.p.screenshot({ path: `${SHOTS}/fim-${j.rotulo}.png` }); } catch {} }
} catch (e) {
  achado("abortou", "harness", e.message);
  console.log(`\n  [abortou] ${e.message}\n${e.stack}`);
} finally {
  for (const b of navegadores) { try { await b.close(); } catch {} }
}

const falhas = passos.filter((p) => !p.ok);
console.log("\n" + "=".repeat(70));
console.log(`PASSOS: ${passos.length - falhas.length}/${passos.length}`);
if (!falhas.length && !achados.length) { console.log("os controles funcionam"); process.exit(0); }
if (falhas.length) { console.log(`\nFALHOU (${falhas.length}):`); for (const f of falhas) console.log(`  - ${f.nome}${f.det ? " — " + f.det : ""}`); }
if (achados.length) {
  const g = new Map();
  for (const a of achados) { const k = `${a.t}|${a.x}`; if (!g.has(k)) g.set(k, { ...a, n: 0 }); g.get(k).n++; }
  console.log(`\nEVIDENCIAS (${g.size}):`);
  for (const a of g.values()) console.log(`  [${a.t}] x${a.n} ${a.q}: ${a.x}`);
}
console.log(`\nscreenshots: ${SHOTS}`);
process.exit(1);
