// festa_browser.mjs — O CLIENTE REAL (jogonet.js) numa FESTA CHEIA DE BOTS.
//
// Por que existe: o festa_test.js prova o PROTOCOLO (relay, placar, rodízio) com bots puros, mas não
// enxerga nada do cliente: layout com 16 nomes, sanitização de apelido, o relógio que só destrava quando
// o mímico está pronto, o frame do impostor sendo descartado. Aqui uma aba REAL joga contra um enxame —
// é o mais perto de "16 celulares" que a bancada chega, e sem celular nenhum.
//
// Uso:  PORT=8794 node server.js &   node tests/e2e/festa_browser.mjs
// (screenshots vão pro diretório do SHOT_DIR, ou /tmp — nunca pro git: podem conter a tela do dono.)
import puppeteer from "puppeteer-core";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PORT = process.env.FESTA_BROWSER_PORT || 8794;
const BASE = `http://localhost:${PORT}/jogonet.html`;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SHOTS = process.env.SHOT_DIR || "/tmp/gest_festa_shots";
let pass = 0, fail = 0;
const ok = (c, m) => { if(c){ pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = (p, fn, ...a) => p.evaluate(fn, ...a);
const waitOk = async (p, fn, ms, ...a) => { try{ await p.waitForFunction(fn, { timeout:ms, polling:150 }, ...a); return true; }catch(_){ return false; } };

// bot de WS puro: entra na sala, se apresenta e responde o protocolo da festa
function bot(nome, sala, pid){
  return new Promise((res, rej) => {
    const ws = new WebSocket(WS);
    const b = { nome, pid, me:null, host:null, rx:[], erro:null,
      send:o => { try{ ws.send(JSON.stringify(o)); }catch{} },
      ultima:(f) => [...b.rx].reverse().find(f),
      close(){ clearInterval(b._k); try{ ws.close(); }catch{} } };
    ws.addEventListener("message", e => { let m; try{ m = JSON.parse(e.data); }catch{ return; }
      if(m.type === "sys"){ if(m.you) b.me = m.you; if(m.host !== undefined) b.host = m.host; if(m.error) b.erro = m.error;
        b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); return; }   // re-anuncia a cada sys
      b.rx.push(m); if(b.onMsg) b.onMsg(m); });
    ws.addEventListener("open", () => { b.send({ type:"join", room:sala });
      b._k = setInterval(() => b.send({ type:"hello" }), 1000);
      setTimeout(() => { b.send({ type:"festa", t:"eu", pid:b.pid, nome:b.nome, seg:"seg-" + b.pid }); res(b); }, 150); });
    ws.addEventListener("error", rej);
  });
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: "new",
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--no-sandbox"] });
const bots = [];
async function pag(url, w = 1280, h = 900){
  const p = await browser.newPage(); await p.setViewport({ width:w, height:h });
  p.on("pageerror", e => console.log("  [ERRO JS]", String(e).slice(0, 130)));
  await p.goto(url, { waitUntil:"load", timeout:20000 }); await sleep(300); return p;
}
const shot = async (p, nome) => { try{ await p.screenshot({ path:`${SHOTS}/${nome}.png` }); console.log("     📸 " + SHOTS + "/" + nome + ".png"); }catch(e){ console.log("     (screenshot falhou: " + e.message + ")"); } };

try{
  await (await import("node:fs/promises")).mkdir(SHOTS, { recursive:true });

  // ============ PARTE A — LOBBY CHEIO (16 pessoas, nomes hostis) ============
  console.log("\n[A — LOBBY com 16 pessoas e apelidos hostis]");
  const SALA_A = "BROWFESTA";
  const H = await pag(BASE + "#" + SALA_A);
  await ev(H, () => document.getElementById("btnFesta").click());
  await ev(H, () => { const e = document.getElementById("festaNick"); e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles:true })); });
  await sleep(400);
  const NOMES = ["João", "João", "🎭🎉🔥", '<img src=x onerror="window.__XSS=1">', "A".repeat(16), "", "Zé", "Maria", "Pedro", "Ana", "Rita", "Tom", "Vitó", "Lu", "Bia"];
  for(const [i, nm] of NOMES.entries()) bots.push(await bot(nm, SALA_A, "pb" + i));
  ok(await waitOk(H, () => document.getElementById("festaCount").textContent === "16", 9000),
     "o contador do lobby chega a 16/16 com a sala cheia");
  ok(await waitOk(H, () => document.querySelectorAll("#festaRoster li").length === 16, 6000),
     `o roster desenha as 16 linhas (veio ${await ev(H, () => document.querySelectorAll("#festaRoster li").length)})`);
  await shot(H, "A1-lobby-16-desktop");

  // XSS: o apelido com HTML tem que virar TEXTO, nunca elemento
  const xss = await ev(H, () => ({ marcado: !!window.__XSS, imgs: document.querySelectorAll("#festaRoster img").length,
    comSinais: [...document.querySelectorAll("#festaRoster li")].some(li => /[<>]/.test(li.textContent)),
    linha: ([...document.querySelectorAll("#festaRoster li b")].find(b => /img|onerror/i.test(b.textContent)) || {}).textContent || "" }));
  ok(!xss.marcado && xss.imgs === 0, "apelido com HTML NÃO vira elemento nem executa script (sem <img>, sem window.__XSS)");
  ok(!xss.comSinais && !!xss.linha, `…e chega na lista já sem os sinais < > (normNome), como texto inofensivo ("${xss.linha}")`);
  const nomesUI = await ev(H, () => [...document.querySelectorAll("#festaRoster li b")].map(b => b.textContent));
  ok(nomesUI.filter(n => n.startsWith("João")).length === 2 && new Set(nomesUI.filter(n => n.startsWith("João"))).size === 2,
     `dois "João" ficam distinguíveis na lista (${nomesUI.filter(n => n.startsWith("João")).join(" / ")})`);
  ok(nomesUI.includes("sem nome"), "quem não digitou apelido aparece como 'sem nome' (não some da lista)");
  ok(await ev(H, () => !document.getElementById("festaComecar").disabled), "com gente na sala, o botão Começar está liberado");
  // BUG achado no screenshot mobile: 15 entradas = 15 avisos empilhados COBRINDO a tela inteira
  const toasts = await ev(H, () => document.querySelectorAll(".toast-wrap .toast").length);
  ok(toasts <= 3, `a rajada de 15 entradas não vira uma parede de avisos (${toasts} toasts na tela, teto 3)`);
  // mobile: o lobby cheio ainda cabe sem rolagem lateral
  await H.setViewport({ width:375, height:812 });
  await sleep(400);
  ok(await ev(H, () => document.documentElement.scrollWidth <= window.innerWidth + 1),
     "no celular (375px) o lobby cheio não estoura a largura (sem rolagem lateral)");
  await shot(H, "A2-lobby-16-mobile");
  await H.setViewport({ width:1280, height:900 }); await sleep(300);

  // ============ PARTE B — JOGO com 4 (turnos, relógio, impostor, pódio) ============
  console.log("\n[B — FESTA de 4 jogando: relógio, impostor e pódio]");
  bots.forEach(b => b.close()); bots.length = 0;
  await H.close();
  const SALA_B = "BROWJOGO";
  const H2 = await pag(BASE + "#" + SALA_B);
  await ev(H2, () => document.getElementById("btnFesta").click());
  await ev(H2, () => { const e = document.getElementById("festaNick"); e.value = "Anfitriao"; e.dispatchEvent(new Event("input", { bubbles:true })); });
  const B = [];
  for(let i = 0; i < 3; i++) B.push(await bot("Bot" + (i + 1), SALA_B, "pj" + i));
  bots.push(...B);
  ok(await waitOk(H2, () => document.getElementById("festaCount").textContent === "4", 9000), "festa de 4 montada (host real + 3 bots)");

  // cada bot joga sozinho: avisa "pronto" quando for a vez dele e fecha o turno quando o host revela
  for(const b of B){
    b.onMsg = (m) => {
      if(m.type !== "comp") return;
      if(m.ev === "turno" && String(m.mimico) === b.pid && !b.mudo){ setTimeout(() => b.send({ type:"comp", ev:"pronto" }), 300);
        setTimeout(() => b.send({ type:"comp", ev:"fim", palavra:"(o bot encerrou)" }), 2500); }
    };
  }
  await ev(H2, () => document.getElementById("festaComecar").click());
  await waitOk(H2, () => !document.getElementById("ajuda").classList.contains("hidden"), 9000);
  await sleep(600);
  await ev(H2, () => document.getElementById("ajudaOk")?.click());
  ok(await waitOk(H2, () => window.__comp && window.__comp().papel !== null, 12000), "o jogo começou (turno 1 no cliente real)");
  ok(await ev(H2, () => window.__comp().coop === true), "…rodando como FESTA (flat +1), não como competitivo");

  // ---- o relógio NÃO corre antes da câmera do mímico entrar no ar ----
  const t1 = await ev(H2, () => document.getElementById("tval").textContent);
  await sleep(3500);
  const t2 = await ev(H2, () => document.getElementById("tval").textContent);
  ok(t1 === t2, `o relógio fica PARADO enquanto o mímico não aparece (${t1} -> ${t2}, 3,5s depois)`);
  await shot(H2, "B1-turno-esperando-camera");
  await ev(H2, () => document.getElementById("btnTest").click());      // câmera sintética: o host vira "pronto"
  ok(await waitOk(H2, () => window.__comp().valendo === true, 8000), "quando a câmera entra no ar, o host libera o VALENDO");
  ok(await waitOk(H2, () => Number(document.getElementById("tval").textContent) < 60, 8000),
     `…e aí sim o relógio começa a correr (${await ev(H2, () => document.getElementById("tval").textContent)}s)`);

  // ---- impostor: um bot que NÃO é o mímico manda vídeo; o cliente tem que descartar ----
  const pintaVermelho = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z2DwHwAFhAJ/wlseKgAAAABJRU5ErkJggg==";
  B[1].send({ type:"frame", d:pintaVermelho, w:8, h:8, role:"mimico" });
  await sleep(900);
  ok(await ev(H2, () => { const c = document.getElementById("outr"); return c.classList.contains("hidden") || (c.width|0) === 0 || !c.getContext("2d").getImageData(0, 0, 1, 1).data[3]; }),
     "frame de quem NÃO é o mímico da vez é DESCARTADO (o palco do impostor não pinta a tela)");

  // ---- os bots acertam a palavra do host (que é o mímico do turno 1) ----
  const palavra = await ev(H2, () => window.__comp().palavra);
  ok(!!palavra, "o mímico real tem a palavra do turno (" + palavra + ")");
  B.forEach(b => b.send({ type:"comp", ev:"palpite", g:"chute-errado-zzz" }));
  await sleep(500);
  ok(await ev(H2, () => !document.getElementById("zoeira").classList.contains("hidden")),
     "palpite errado da galera aparece como zoeira na tela do mímico");
  await shot(H2, "B2-zoeira-palpite-errado");
  B.forEach(b => b.send({ type:"comp", ev:"palpite", g:palavra }));
  ok(await waitOk(H2, () => (window.__comp().placar || []).some(p => (p.pontos | 0) > 0), 8000), "os acertos dos bots entram no placar ao vivo");
  const linhas = await ev(H2, () => document.querySelectorAll("#compScore .cs-row").length);
  ok(linhas === 4, `a tabela ao vivo mostra as 4 pessoas (veio ${linhas})`);
  ok(await ev(H2, () => !!document.querySelector("#compScore .cs-row.eu")), "e a MINHA linha está destacada na tabela (dá pra achar você mesmo)");
  // BUG achado NO SCREENSHOT: a barra do topo mentia — "🏆 0" com 3 pontos na tabela, e "1 na sala" com 4 pessoas
  const barra = await ev(H2, () => ({ trofeu: document.getElementById("placar").textContent.trim(),
    naSala: document.getElementById("peers").textContent.trim(),
    tabelaEu: ((document.querySelector("#compScore .cs-row.eu .cs-pts") || {}).textContent || "").trim() }));
  ok(barra.trofeu === barra.tabelaEu, `o troféu da barra bate com os MEUS pontos da tabela (🏆 ${barra.trofeu} = ${barra.tabelaEu})`);
  ok(barra.naSala === "4", `o "N na sala" da barra mostra as 4 pessoas de verdade (veio ${barra.naSala})`);
  await shot(H2, "B3-tabela-ao-vivo");

  // ---- turno de um bot que NUNCA avisa "pronto": o host tem que destravar sozinho ----
  B[0].mudo = true;   // esse não manda pronto nem fim
  const antesVez = await ev(H2, () => window.__comp().vez);
  ok(await waitOk(H2, (v) => window.__comp().vez > v, 25000, antesVez), `o rodízio avança pro próximo turno depois da revelação (vez ${antesVez} -> ${await ev(H2, () => window.__comp().vez)})`);
  console.log("     (turno " + await ev(H2, () => window.__comp().vez) + " — esperando o safety do host, até ~20s)");
  ok(await waitOk(H2, () => window.__comp().valendo === true, 26000),
     "mímico que NUNCA avisa que está pronto: o host destrava o relógio sozinho (safety ~20s) e a festa continua");

  // ---- deixa terminar: pódio com todo mundo ----
  ok(await waitOk(H2, () => /Fim da festa|pontos da galera/i.test(document.getElementById("status").textContent)
      || /Festa:/.test(document.getElementById("ovBig").textContent), 120000), "a festa chega ao PÓDIO com os 4 turnos");
  const podio = await ev(H2, () => ({ big:document.getElementById("ovBig").textContent, sub:document.getElementById("ovSub").textContent,
    revanche:!document.getElementById("btnRevanche").classList.contains("hidden"), sair:!document.getElementById("btnSair").classList.contains("hidden") }));
  ok(/Festa:.*ponto/i.test(podio.big), `o pódio da festa mostra a soma da galera ("${podio.big.slice(0, 40)}")`);
  ok(/você ficou em \d+º/.test(podio.sub), `…e a colocação de quem está olhando ("${podio.sub.slice(0, 60)}")`);
  ok(podio.revanche && podio.sair, "o pódio oferece REVANCHE e SAIR (não é beco sem saída)");
  await shot(H2, "B4-podio-festa");
  await H2.setViewport({ width:375, height:812 }); await sleep(500);
  ok(await ev(H2, () => document.documentElement.scrollWidth <= window.innerWidth + 1), "o pódio também cabe no celular sem rolagem lateral");
  await shot(H2, "B5-podio-mobile");

}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e && e.stack || e); }
finally{ bots.forEach(b => { try{ b.close(); }catch{} }); await browser.close(); }
console.log(`\n${fail === 0 ? "✅ festa no navegador OK" : "❌ falhou"}: ${pass} pass / ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
