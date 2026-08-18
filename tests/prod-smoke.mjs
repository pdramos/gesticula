// prod-smoke.mjs — enxame de clientes REAIS contra o DEPLOY (nao contra localhost).
//
// Por que existe: o festa_test.js sobe o server.js local e conecta em 127.0.0.1. Isso prova a
// logica, nao a producao. Este harness abre N WebSockets de verdade contra
// wss://gesticula.onrender.com/ws e exercita o protocolo da sala no servidor que os seus amigos
// vao usar: cold start, TLS do Render, relay, carimbo de cid, autoridade do host.
//
// O que ele PROVA: o deploy aceita conexao, a sala funciona, o relay entrega, o servidor carimba
// o cid (anti-spoof) e a posse do host e respeitada.
// O que ele NAO prova: video (WebRTC nao passa por aqui), camera, recorte, latencia percebida,
// aparelho real em 4G/CGNAT, e diversao. Isso continua sendo teste do dono.
//
// Rodar:  node tests/prod-smoke.mjs
//         PROD_URL=wss://outro/ws PROD_N=4 node tests/prod-smoke.mjs
//
// Regra dura: so reporta o que FALHOU. Suite verde imprime "nenhum problema encontrado" e sai 0.
// Nao existe achado sem asercao que o produza.

const URL_WS = process.env.PROD_URL || "wss://gesticula.onrender.com/ws";
const URL_HTTP = URL_WS.replace(/^wss:/, "https:").replace(/^ws:/, "http:").replace(/\/ws$/, "");
const N = Math.max(2, Math.min(8, Number(process.env.PROD_N || 4)));
const ESPERA = Number(process.env.PROD_TIMEOUT || 90000);   // cold start do Render chega a ~60s

const falhas = [];
const ok = [];
function checa(nome, condicao, detalhe = "") {
  if (condicao) { ok.push(nome); }
  else { falhas.push(detalhe ? `${nome} — ${detalhe}` : nome); }
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const sala = "SMOKE" + Math.random().toString(36).slice(2, 5).toUpperCase();

// Um cliente = uma conexao. Guarda tudo que chegou para as asercoes olharem depois.
function abre(rotulo, hostTok) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL_WS);
    const c = { rotulo, ws, sys: [], msgs: [], cid: null, erro: null };
    const prazo = setTimeout(() => reject(new Error(`${rotulo}: sem conexao em ${ESPERA}ms`)), ESPERA);
    ws.onopen = () => {
      clearTimeout(prazo);
      ws.send(JSON.stringify(hostTok ? { type: "join", room: sala, hosttok: hostTok } : { type: "join", room: sala }));
      resolve(c);
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === "sys") { c.sys.push(m); if (m.you) c.cid = m.you; }
      else c.msgs.push(m);
    };
    ws.onerror = () => { c.erro = "erro de socket"; };
    ws.onclose = () => { c.fechado = true; };
  });
}

console.log(`\nGESTICULA! — smoke de producao (${N} clientes) em ${URL_WS}`);
console.log(`sala: ${sala}\n`);

// --- 0) o deploy responde? (tolera cold start) -------------------------------
const t0 = Date.now();
let httpOk = false, httpMs = 0;
try {
  const r = await fetch(`${URL_HTTP}/ice`, { signal: AbortSignal.timeout(ESPERA) });
  httpMs = Date.now() - t0;
  httpOk = r.ok;
  const j = await r.json();
  checa("deploy responde em /ice", r.ok, `HTTP ${r.status}`);
  // Nao e falha: e um fato que muda o teste do dono. TURN ausente derruba o 2P em 4G/CGNAT.
  if (!j.iceServers) console.log("  nota: /ice devolve iceServers:null — TURN nao configurado no Render");
} catch (e) {
  checa("deploy responde em /ice", false, e.message);
}
if (!httpOk) {
  console.log("\nO deploy nao respondeu. Sem isso o resto do teste nao significa nada.");
  console.log(`\nFALHAS (${falhas.length}):`);
  for (const f of falhas) console.log(`  - ${f}`);
  process.exit(1);
}
console.log(`  /ice respondeu em ${httpMs}ms`);

// --- 1) host entra e reivindica a sala ---------------------------------------
const tok = "smoke-" + Math.random().toString(36).slice(2, 10);
const host = await abre("host", tok);
await espera(1200);
checa("host recebeu o proprio cid no sys", !!host.cid, "campo 'you' ausente");

host.ws.send(JSON.stringify({ type: "claimhost", tok }));
await espera(1200);
const sysComHost = host.sys.filter((s) => s.host);
checa("servidor carimbou o host na sala", sysComHost.length > 0 && sysComHost.at(-1).host === host.cid);

// --- 2) os convidados entram -------------------------------------------------
const convidados = [];
for (let i = 1; i < N; i++) { convidados.push(await abre(`convidado${i}`, null)); await espera(400); }
await espera(1500);

const ultimoSys = host.sys.at(-1);
checa(`servidor contou ${N} pessoas na sala`, ultimoSys?.peers === N, `peers=${ultimoSys?.peers}`);
checa("convidado enxerga o host correto", convidados.every((c) => c.sys.at(-1)?.host === host.cid));

// --- 3) o relay entrega e carimba o cid --------------------------------------
const marca = "smoke-" + Date.now();
convidados[0].ws.send(JSON.stringify({ type: "comp", ev: "palpite", g: marca, cid: "FORJADO" }));
await espera(1800);

const noHost = host.msgs.find((m) => m.g === marca);
checa("mensagem do convidado chegou no host", !!noHost);
checa("servidor sobrescreveu o cid forjado", noHost && noHost.cid === convidados[0].cid,
      noHost ? `cid recebido: ${noHost.cid}` : "mensagem nao chegou");
checa("remetente NAO recebe a propria mensagem", !convidados[0].msgs.some((m) => m.g === marca));

// --- 4) o servidor nao repassa "sys" forjado por peer ------------------------
const antes = convidados[1] ? convidados[1].sys.length : 0;
host.ws.send(JSON.stringify({ type: "sys", peers: 999 }));
await espera(1500);
if (convidados[1]) {
  const forjado = convidados[1].sys.slice(antes).some((s) => s.peers === 999);
  checa("sys forjado por peer nao e repassado", !forjado);
}

// --- 5) saida limpa ----------------------------------------------------------
for (const c of [host, ...convidados]) { try { c.ws.close(); } catch {} }
await espera(800);

// --- resultado ---------------------------------------------------------------
console.log("");
if (falhas.length === 0) {
  console.log(`nenhum problema encontrado — ${ok.length}/${ok.length} verificacoes passaram`);
  console.log("(nao prova video, camera, 4G nem diversao — isso e teste do dono)");
  process.exit(0);
}
console.log(`FALHAS (${falhas.length} de ${ok.length + falhas.length}):`);
for (const f of falhas) console.log(`  - ${f}`);
process.exit(1);
