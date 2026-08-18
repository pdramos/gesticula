// server.js — TIJOLO 5b: NOSSO servidor de sinalização (zero dependências).
// Faz DUAS coisas numa porta só:
//   1) serve os arquivos estáticos (igual ao servir.py: no-store, MIME, sem COOP/COEP,
//      seguindo o symlink data/ pro banco de palavras);
//   2) WebSocket na mão (RFC 6455) = o "aperto de mão" que liga 2 navegadores em redes
//      diferentes. Sala por código: cada mensagem é repassada pros OUTROS da mesma sala.
// O VÍDEO do recorte NÃO passa por aqui — ele vai peer-to-peer pelo WebRTC (tijolo 2).
// Aqui só trafegam textinhos: sinalização (SDP/ICE) + dados do jogo.
//
// Rodar local:   node server.js         (usa PORT ou 8770)
// Deploy:        o host seta PORT; o start é `node server.js`. Bind em 0.0.0.0.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));   // = web_spike/
const PORT = process.env.PORT || 8770;

// ---- limites (é um spike, não produção endurecida) ----
const MAX_MSG      = 256 * 1024;   // maior mensagem WS aceita (SDP cabe folgado); também teto do TOTAL remontado
const MAX_PER_ROOM = 16;           // sockets por sala
const MAX_ROOMS    = 500;          // salas simultâneas
const MAX_CONNS    = 400;          // conexões WS simultâneas no processo todo (cap global anti-DoS)
const IDLE_MS      = 45000;        // derruba socket ocioso 45s (cliente ativo manda "hello" a cada 1s)
const MAX_WBUF     = 8 * 1024 * 1024; // buffer de saída acima disso = peer lento demais -> derruba
// 3c-2/R3/R4: rate-limit por socket com custo PROPORCIONAL AO TAMANHO (token = ~8KB) — msg de 256KB não custa
// igual a um hello (fecha o flood de mensagens grandes). Mímico legítimo (~12fps*15-50KB) fica bem abaixo.
// NÃO há balde agregado por sala: um balde compartilhado FIFO deixava um griefer com 2+ conexões ESTRANGULAR
// (starvation) os frames legítimos dos vizinhos — pior que a amplificação que ele fechava. A amplificação por
// múltiplas conexões (bounded por MAX_PER_ROOM/MAX_CONNS, comparável ao egresso de uma festa legítima) fica como
// residual conhecido; o fix robusto (limite por IP) tem falso-positivo em NAT compartilhado (amigos no mesmo wifi).
const RL_UNIT      = 8192;         // bytes por token
const RL_RATE      = 120;          // por socket: ~960KB/s sustentado
const RL_BURST     = 240;          // pico por socket (~1.9MB)

const MIME = {
  ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8",
  ".mjs":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8",
  ".json":"application/json; charset=utf-8", ".txt":"text/plain; charset=utf-8",
  ".svg":"image/svg+xml", ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg",
  ".gif":"image/gif", ".ico":"image/x-icon", ".wasm":"application/wasm",
  ".task":"application/octet-stream", ".map":"application/json; charset=utf-8",
  ".woff":"font/woff", ".woff2":"font/woff2", ".ttf":"font/ttf",   // E3: MIME certo pras fontes (woff subset)
};

// ===================== 0) TURN (Cloudflare Realtime) =====================
// GET /ice -> credenciais TURN de vida curta pro cliente. As CHAVES ficam só no ambiente do
// host (Render -> Environment): TURN_KEY_ID e TURN_KEY_API_TOKEN — o navegador nunca as vê.
// Sem chaves (ou falha na Cloudflare): responde {iceServers:null} e o jogo segue só com STUN.
// TURN_API_BASE existe só pra teste local (aponta pra um Cloudflare de mentirinha).
const TURN_ID    = process.env.TURN_KEY_ID || "";
const TURN_TOKEN = process.env.TURN_KEY_API_TOKEN || "";
const TURN_BASE  = process.env.TURN_API_BASE || "https://rtc.live.cloudflare.com";
const TURN_TTL_S = 7200;                       // credencial vale 2h
// renova em ~75% do TTL; em FALHA de renovação ainda serve a credencial antiga até ~90% (revisão:
// jogar fora credencial válida por falha da CF derrubava o TURN no meio da partida)
let iceCache = null, iceCacheAte = 0, iceValidoAte = 0, iceInflight = null;

async function buscaIce() {
  const r = await fetch(`${TURN_BASE}/v1/turn/keys/${TURN_ID}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: { "Authorization": "Bearer " + TURN_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify({ ttl: TURN_TTL_S }),
    signal: AbortSignal.timeout(4000),         // CF engasgada não pode pendurar o /ice (revisão)
  });
  if (!r.ok) throw new Error("cloudflare HTTP " + r.status);
  const j = await r.json();
  // a API devolve iceServers como objeto OU lista — normaliza pra lista
  const arr = Array.isArray(j.iceServers) ? j.iceServers : (j.iceServers ? [j.iceServers] : []);
  if (!arr.length) throw new Error("resposta sem iceServers");
  return arr;
}

// ===================== 0b) TELEMETRIA (playtest) =====================
// POST /tele -> só faz console.log (aparece nos Logs do Render). É a régua do playtest:
// conta câmera aceita/negada, rodadas iniciadas, acertos (com segundos), pulos e revanches.
// ÉTICA: re-sanitiza o corpo aqui — loga SÓ {e, sid, r, s}. Nunca loga IP, palavra ou palpite.
// cap GLOBAL de log (anti-flood): no máx 20 linhas TELE por segundo. Além disso responde 204 mas NÃO loga
// (revisão bloco A: /tele é aberto e sem rate-limit; um loop de curl inflaria o log do Render sem isto).
// Contador global (não guarda IP -> sem mapa que cresça sem fim).
let teleSeg = 0, teleN = 0;
function telePodeLogar() { const s = Math.floor(Date.now() / 1000); if (s !== teleSeg) { teleSeg = s; teleN = 0; } return ++teleN <= 20; }

function handleTele(req, res) {
  let tam = 0, body = "", cortou = false;
  req.on("data", (c) => { tam += c.length; if (tam > 2048) { cortou = true; try { req.destroy(); } catch (_) {} } else if (!cortou) body += c; });
  req.on("end", () => {
    if (!cortou) try {
      const j = JSON.parse(body);
      const e   = String(j.e || "").replace(/[^a-z_]/g, "").slice(0, 24);      // só nomes de evento conhecidos
      const sid = String(j.sid || "").replace(/[^a-z0-9]/g, "").slice(0, 8);   // token efêmero da aba
      const r = Number.isFinite(j.r) ? Math.round(j.r) : "";
      const s = Number.isFinite(j.s) ? Math.round(j.s) : "";
      const n = Number.isFinite(j.n) ? Math.max(0, Math.min(64, Math.round(j.n))) : "";   // pessoas na sala: contador, nunca quem
      if (e && telePodeLogar()) console.log(`TELE ${e} sid=${sid}${r !== "" ? " r=" + r : ""}${s !== "" ? " s=" + s : ""}${n !== "" ? " n=" + n : ""}`);
    } catch (_) {}
    try { res.writeHead(204); res.end(); } catch (_) {}
  });
  req.on("error", () => { try { res.writeHead(204); res.end(); } catch (_) {} });
}

function handleIce(res) {
  if (!TURN_ID || !TURN_TOKEN) { res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end('{"iceServers":null}'); return; }
  const agora = Date.now();
  if (iceCache && agora < iceCacheAte) { res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(iceCache); return; }
  if (!iceInflight) {
    iceInflight = buscaIce()
      .then((arr) => { iceCache = JSON.stringify({ iceServers: arr }); const t = Date.now();
        iceCacheAte = t + TURN_TTL_S * 750; iceValidoAte = t + TURN_TTL_S * 900; })   // renova ~75%; stale ok até ~90%
      .catch((e) => { console.log("TURN: falha ao gerar credenciais:", e.message); })
      .finally(() => { iceInflight = null; });
  }
  iceInflight.then(() => {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(iceCache && Date.now() < iceValidoAte ? iceCache : '{"iceServers":null}');
  });
}

// ===================== 1) ARQUIVOS ESTÁTICOS =====================
const server = http.createServer((req, res) => {
  try {
    if (req.method === "POST" && new URL(req.url, "http://x").pathname === "/tele") { handleTele(req, res); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); res.end("method"); return; }
    let pathname = new URL(req.url, "http://x").pathname;
    pathname = decodeURIComponent(pathname);
    if (pathname.includes("\0")) { res.writeHead(400); res.end("bad"); return; }
    if (pathname === "/ice") { handleIce(res); return; }
    if (pathname.endsWith("/")) pathname += "index.html";

    // guarda de path traversal: o caminho resolvido (só léxico, NÃO segue symlink)
    // tem que ficar dentro de ROOT. O symlink data/ é resolvido pelo SO na hora de ler,
    // e como data/ mora DENTRO de web_spike ele passa nessa checagem léxica.
    const filePath = path.join(ROOT, pathname);
    const resolved = path.resolve(filePath);
    if (resolved !== ROOT && !resolved.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end("nope"); return; }

    fs.stat(resolved, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end("404"); return; }
      const type = MIME[path.extname(resolved).toLowerCase()] || "application/octet-stream";
      // pesados e imutáveis (fontes/modelo/ícones) podem cachear: o rodízio recarrega a página a cada
      // rodada e re-baixar ~5MB no 4G a cada troca de papel mataria o playtest (revisão). Código = no-store.
      const cacheavel = /^\/(fontes|matting|icones)\//.test(pathname);
      res.writeHead(200, { "Content-Type": type, "Content-Length": st.size,
        "Cache-Control": cacheavel ? "public, max-age=86400" : "no-store" });
      if (req.method === "HEAD") { res.end(); return; }
      const s = fs.createReadStream(resolved);
      s.on("error", () => { if (!res.headersSent) res.writeHead(500); res.end(); });
      s.pipe(res);
    });
  } catch (e) { if (!res.headersSent) res.writeHead(500); res.end("err"); }
});

// ===================== 2) WEBSOCKET NA MÃO (relay por sala) =====================
const rooms = new Map();   // code -> Set<socket>
const roomHost = new Map();   // code -> {cid, tok}: identidade AUTENTICADA do host (o criador prova posse por token; sobrevive à reconexão). Só o servidor carimba isto -> convidado não tem como forjar "sou o host".
let CONNS = 0;             // conexões WS vivas (cap global anti-DoS)
const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

server.on("upgrade", (req, socket) => {
  if ((req.headers["upgrade"] || "").toLowerCase() !== "websocket") { socket.destroy(); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key) { socket.destroy(); return; }
  if (CONNS >= MAX_CONNS) { socket.destroy(); return; }   // processo lotado: recusa a conexão
  const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
  );
  CONNS++;
  attach(socket);
});

// envia uma string como frame de TEXTO não-mascarado (servidor->cliente)
function sendText(socket, str) {
  if (socket.writableLength > MAX_WBUF) { try { socket.destroy(); } catch (_) {} return; }  // peer lento demais: derruba em vez de bufferizar sem fim
  const payload = Buffer.from(str);
  const len = payload.length;
  let header;
  if (len < 126) { header = Buffer.from([0x81, len]); }
  else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 126; header.writeUInt16BE(len, 2); }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6); }
  try { socket.write(Buffer.concat([header, payload])); } catch (_) {}
}
function sendClose(socket) {
  try { socket.write(Buffer.from([0x88, 0x00])); } catch (_) {}
}

// MIGRAÇÃO DE ANFITRIÃO. Só o host orquestra os turnos, e o `compJogo` mora na página dele:
// se a aba morre, a partida congela pra sempre (medido: 201s na bancada, 151s e 150s na produção,
// com o vídeo ainda chegando e nada avançando). A ligação por token já cobria a RECONEXÃO — quem
// volta com o mesmo segredo retoma a sala. O que faltava era o caso em que ele NÃO volta.
//
// Quem decide é o SERVIDOR, não os convidados: ele é o único que sabe quem está conectado e em que
// ordem (o Set preserva ordem de entrada), então não há eleição, não há empate e não há dois hosts.
const HOST_GRACA_MS = 15000;   // fôlego pro dono original voltar antes de a sala passar adiante
const hostTimers = new Map();  // code -> timer da promoção pendente

function promoveHost(code) {
  hostTimers.delete(code);
  const set = rooms.get(code);
  if (!set || set.size === 0) return;
  const atual = roomHost.get(code);
  // o dono voltou (re-reivindicou com o token) durante a graça: nada a fazer
  if (atual && [...set].some((p) => p._cid === atual.cid)) return;
  const novo = [...set][0];   // o mais ANTIGO da sala que ainda está conectado
  if (!novo) return;
  roomHost.set(code, { cid: novo._cid, tok: null, promovido: true });   // tok:null -> ele amarra o próprio no claimhost
  for (const p of set) sendText(p, JSON.stringify({ type: "sys", peers: set.size, host: novo._cid, promovido: true }));
}

function leave(socket) {
  const code = socket._room;
  if (code && rooms.has(code)) {
    const set = rooms.get(code);
    set.delete(socket);
    if (set.size === 0) {
      rooms.delete(code); roomHost.delete(code);   // sala vazia: esquece o host
      const t = hostTimers.get(code); if (t) { clearTimeout(t); hostTimers.delete(code); }
    } else {
      const rh = roomHost.get(code) || {};
      for (const p of set) sendText(p, JSON.stringify({ type: "sys", peers: set.size, host: rh.cid }));
      // quem saiu era o host? dá HOST_GRACA_MS pra ele voltar; se não voltar, promove o mais antigo.
      if (rh.cid && rh.cid === socket._cid && !hostTimers.has(code)) {
        hostTimers.set(code, setTimeout(() => promoveHost(code), HOST_GRACA_MS));
      }
    }
  }
  socket._room = null;
}

function attach(socket) {
  socket.setNoDelay(true);
  socket._cid = crypto.randomBytes(6).toString("base64url");   // crachá anti-spoof: id por conexão, carimbado no relay (modo festa fecha a brecha do griefing)
  socket.setTimeout(IDLE_MS, () => { try { socket.destroy(); } catch (_) {} });  // reapa ocioso/half-open (também mata o zumbi da contagem)
  let buf = Buffer.alloc(0);
  let fragOp = 0, fragBufs = [], fragLen = 0;   // p/ mensagens fragmentadas (com teto do TOTAL remontado)

  const onMessage = (opcode, data) => {
    if (opcode === 0x8) { sendClose(socket); socket.end(); return; }        // close
    if (opcode === 0x9) { // ping -> pong (mesmo payload)
      const p = data.length < 126 ? Buffer.concat([Buffer.from([0x8a, data.length]), data]) : Buffer.from([0x8a, 0]);
      try { socket.write(p); } catch (_) {} return;
    }
    if (opcode === 0xA) return;                                             // pong: ignora
    if (opcode !== 0x1) return;                                             // só TEXTO interessa
    let msg; const str = data.toString("utf8");
    try { msg = JSON.parse(str); } catch (_) { return; }

    // 3c-2/R3: token-bucket POR SOCKET, custo PROPORCIONAL AO TAMANHO (msg de 256KB não custa igual a um
    // hello). Sem saldo: descarta. O balde agregado POR SALA foi removido no R4 — ele deixava um flood
    // afamar os jogadores honestos da mesma festa (griefing); o limite por IP fica como residual conhecido
    // (NAT/4G daria falso-positivo em casa cheia).
    //
    // COBRA ANTES DO DESPACHO. Antes ele ficava depois de "join" e "claimhost", que eram os DOIS tipos
    // que mais custam: cada um faz um broadcast pra sala inteira. Um convidado em laço de join saía de
    // graça e o custo caía todo nos vizinhos — dava pra travar a sala (e, com salas grandes, o processo)
    // sem gastar nenhum token. Cobrar aqui não aperta o fluxo legítimo: com RL_BURST=240 e custo 1 por
    // mensagem pequena, entrar na sala custa 1 de um saldo que repõe 120/s.
    const _now = Date.now();
    const cost = Math.max(1, Math.ceil(data.length / RL_UNIT));   // custo por BYTES
    socket._tok = Math.min(RL_BURST, (socket._tok == null ? RL_BURST : socket._tok) + (_now - (socket._tokAt || _now)) * RL_RATE / 1000);
    socket._tokAt = _now;
    if (socket._tok < cost) return;   // sem saldo -> descarta a mensagem (não repassa, não despacha)
    socket._tok -= cost;

    if (msg && msg.type === "join") {
      const code = String(msg.room || "").trim().toUpperCase().slice(0, 24);
      if (!/^[A-Z0-9-]{1,24}$/.test(code)) { sendText(socket, JSON.stringify({ type: "sys", error: "sala inválida" })); return; }
      leave(socket);
      if (!rooms.has(code)) { if (rooms.size >= MAX_ROOMS) { sendText(socket, JSON.stringify({ type: "sys", error: "servidor cheio" })); return; } rooms.set(code, new Set()); }
      const set = rooms.get(code);
      // VAGA RESERVADA DO ANFITRIÃO (bug provado no /festa): numa festa no teto, o host que cai perde a vaga
      // pra qualquer um que entre no lugar — e como só ele orquestra os turnos, a festa morre sem autoridade e
      // sem volta. Quem prova posse da sala pelo token (segredo local do host, nunca compartilhado) entra mesmo
      // com a sala cheia — no máximo UM acima do teto, e só enquanto o token bate.
      if (set.size >= MAX_PER_ROOM) {
        const rh = roomHost.get(code), tk = String(msg.hosttok || "").slice(0, 64);
        const ehHostVoltando = !!(rh && tk && rh.tok === tk && set.size < MAX_PER_ROOM + 1);
        if (!ehHostVoltando) { sendText(socket, JSON.stringify({ type: "sys", error: "sala cheia" })); return; }
      }
      set.add(socket); socket._room = code;
      // sys pra todos com o contador + o cid AUTENTICADO do host da sala; o socket que ENTROU também recebe o próprio cid ("you").
      const hc = (roomHost.get(code) || {}).cid;
      for (const p of set) sendText(p, JSON.stringify(p === socket ? { type: "sys", peers: set.size, you: socket._cid, host: hc } : { type: "sys", peers: set.size, host: hc }));
      return;
    }
    // claimhost: o host prova posse da sala por um token (segredo local dele, NUNCA compartilhado com convidados).
    // 1º a reivindicar trava a sala; o MESMO token re-reivindica na reconexão (cid novo). Assim o convidado não tem
    // como "virar host" forjando start/roster — o cid do host vem SÓ daqui, carimbado pelo servidor.
    if (msg && msg.type === "claimhost") {
      const code = socket._room;
      if (code && rooms.has(code)) {
        const tok = String(msg.tok || "").slice(0, 64);
        const cur = roomHost.get(code);
        // 3ª condição: quem o SERVIDOR acabou de promover amarra o próprio token. Sem isto o promovido
        // ficaria com tok:null pra sempre — não sobreviveria à própria reconexão, e a sala voltaria a
        // ficar órfã na primeira piscada de rede dele.
        const souOPromovido = !!(cur && cur.promovido && cur.cid === socket._cid);
        const set = rooms.get(code);
        if (tok && (!cur || cur.tok === tok || souOPromovido)) {
          roomHost.set(code, { cid: socket._cid, tok });
          const t = hostTimers.get(code); if (t) { clearTimeout(t); hostTimers.delete(code); }   // dono voltou: cancela a promoção pendente
          for (const p of set) sendText(p, JSON.stringify({ type: "sys", peers: set.size, host: socket._cid }));
        } else if (cur) {
          // NEGADO, e o silêncio aqui criava DOIS ANFITRIÕES: o dono original que volta depois de a sala
          // ter sido passada adiante segue com souHost=true na própria página. Os convidados o ignoram
          // (só aceitam evento do cid autenticado), mas ele fica orquestrando uma partida que ninguém vê.
          // Responder o "não" resolve na origem — só pra ele, e sem ambiguidade de corrida: quem recebe
          // negado sabe que perdeu, quem não recebe nada segue como estava.
          sendText(socket, JSON.stringify({ type: "sys", peers: set.size, host: cur.cid, negado: true }));
        }
      }
      return;   // NUNCA repassa como mensagem de jogo
    }
    // o servidor é o ÚNICO que emite "sys": nunca repassa "sys" vindo de um peer (anti-spoof do contador/erro)
    if (msg && msg.type === "sys") return;
    // qualquer outra mensagem: repassa pros outros da mesma sala, CARIMBADA com o cid do remetente (anti-spoof).
    // Sobrescreve QUALQUER cid que o cliente tenha posto -> ninguém finge ser outro. Não-objeto repassa cru (compat).
    const set = socket._room && rooms.get(socket._room);
    if (!set) return;
    let out = str;
    if (msg && typeof msg === "object" && !Array.isArray(msg)) { msg.cid = socket._cid; out = JSON.stringify(msg); }
    // R5: {type:"festa",t:"eu"} (quem sou eu) vai SÓ pro host (a autoridade do roster) — NUNCA broadcast. Senão o segredo
    // de posse do pid (seg) vazaria pra sala inteira e um convidado roubaria o seg da vítima pra forjar o pid dela.
    // (Só o host age em t:"eu"; os convidados já ignoravam — então rotear só pro host não muda o jogo, só fecha o vazamento.)
    if (msg && msg.type === "festa" && msg.t === "eu") {
      const hc = (roomHost.get(socket._room) || {}).cid;
      if (hc) for (const p of set) if (p !== socket && p._cid === hc) { sendText(p, out); break; }
      return;
    }
    for (const p of set) if (p !== socket) sendText(p, out);
  };

  socket.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    // parse de quantos frames completos houver no buffer
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0, opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
      else if (len === 127) {
        if (buf.length < 10) break;
        const hi = buf.readUInt32BE(2), lo = buf.readUInt32BE(6);
        if (hi !== 0 || lo > MAX_MSG) { sendClose(socket); socket.end(); return; }
        len = lo; off = 10;
      }
      if (len > MAX_MSG) { sendClose(socket); socket.end(); return; }
      if (!masked) { sendClose(socket); socket.end(); return; }             // cliente TEM que mascarar
      if (buf.length < off + 4 + len) break;                                // frame ainda incompleto
      const mask = buf.subarray(off, off + 4);
      const payload = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) payload[i] = buf[off + 4 + i] ^ mask[i & 3];
      buf = buf.subarray(off + 4 + len);

      if (opcode === 0x0 || opcode === 0x1) {   // continuação ou texto
        if (opcode === 0x1) { fragOp = 0x1; fragBufs = []; fragLen = 0; }
        fragLen += payload.length;
        if (fragLen > MAX_MSG) { sendClose(socket); socket.end(); return; }   // bomba de fragmentos: teto do total remontado
        fragBufs.push(payload);
        if (fin) { const full = Buffer.concat(fragBufs); fragBufs = []; fragLen = 0; onMessage(fragOp || 0x1, full); }
      } else {
        onMessage(opcode, payload);   // controle (close/ping/pong) não fragmenta
      }
    }
  });

  let gone = false;
  const bye = () => { if (gone) return; gone = true; CONNS--; leave(socket); };
  socket.on("close", bye);
  socket.on("end", bye);
  socket.on("error", () => { bye(); try { socket.destroy(); } catch (_) {} });
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`GESTICULA! servidor (estáticos + sinalização WS) em http://localhost:${PORT}/`);
  console.log(`WebSocket de sinalização: ws(s)://<host>/ws  — salas em memória, relay por código.`);
  handleIce({ writeHead(){}, end(){} });   // pré-aquece o cache TURN no boot (no-op sem chaves) — revisão
});
