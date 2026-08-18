// net.js — o "cano de mensagens" (aperto de mão + dados do jogo). MESMA interface pros dois
// mundos, pra o pipe.js não saber a diferença:
//   .post(obj)   manda um objeto (vira JSON)
//   .onmessage   handler(obj) chamado a cada mensagem recebida
//   .onsys       (opcional) handler({peers?, error?}) com status da sala (só no WS)
// BroadcastTransport = tijolos 1-3 (mesmo navegador/máquina, sem servidor).
// WSTransport        = internet de verdade, falando com o NOSSO server.js (relay por sala).

export class BroadcastTransport {
  constructor(channel = "gesticula-jogo") {
    this.bc = new BroadcastChannel(channel);
    this.onmessage = null; this.onsys = null;
    this.bc.onmessage = (ev) => { if (this.onmessage) this.onmessage(ev.data); };
  }
  post(obj) { this.bc.postMessage(obj); }
  close() { try { this.bc.close(); } catch (_) {} }
}

export class WSTransport {
  // url ex.: "wss://app.onrender.com/ws"  |  room ex.: "ABC123"
  // hostTok (opcional): segredo LOCAL do anfitrião. Vai no join pra ele reaver a VAGA RESERVADA quando
  // reconecta numa sala já no teto (sem isso a festa de 16 perdia o host pra sempre — bug do /festa).
  constructor(url, room, { log = () => {}, hostTok = null } = {}) {
    this.url = url; this.room = room; this.log = log; this.hostTok = hostTok;
    this.onmessage = null; this.onsys = null;
    this.queue = []; this.ws = null; this.closed = false; this.tries = 0;
    this._connect();
  }
  _connect() {
    if (this.closed) return;
    let ws;
    try { ws = new WebSocket(this.url); }
    catch (e) { this.log("WS falhou: " + e.message); this._retry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0; this.log("WS conectado — entrando na sala " + this.room);
      this._raw(this.hostTok ? { type: "join", room: this.room, hosttok: this.hostTok } : { type: "join", room: this.room });
      for (const m of this.queue) this._raw(m); this.queue = [];
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m && m.type === "sys") { if (this.onsys) this.onsys(m); return; }
      if (this.onmessage) this.onmessage(m);
    };
    ws.onclose = () => { this.ws = null; if (!this.closed) this._retry(); };
    ws.onerror = () => { this.log("WS erro de conexão"); };
  }
  _retry() {
    if (this.closed) return;
    this.tries++;
    const wait = Math.min(800 * this.tries, 5000);
    setTimeout(() => this._connect(), wait);
  }
  _raw(obj) { try { this.ws.send(JSON.stringify(obj)); } catch (_) {} }
  post(obj) {
    if (this.ws && this.ws.readyState === 1) this._raw(obj);
    else { this.queue.push(obj); if (this.queue.length > 64) this.queue.shift(); }   // não deixa a fila crescer sem fim
  }
  close() { this.closed = true; try { this.ws && this.ws.close(); } catch (_) {} }
}

// helpers da PÁGINA de internet (jogonet): monta a URL do WS same-origin e o código de sala.
export function wsUrlSameOrigin() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws`;
}
// 8 CARACTERES, e não 5. Com 5 o espaço era 31^5 ≈ 28,6 milhões: um script com ~10 conexões testa
// ~1.200 códigos/s e varre TUDO em ~7 horas. E acertar não é um palpite às cegas — o servidor
// responde `{type:"sys", peers:N}` a quem entra (server.js), então ele diz quais salas têm gente.
// Quem acertava entrava calado (não aparece no roster, que só lista quem se anuncia) e passava a
// receber os quadros JPEG e o áudio de toda a sala. Num jogo de família, com crianças na câmera.
// Com 8: 31^8 ≈ 8,5×10^11, e a mesma varredura leva ~22 mil anos.
// Custo de UX: 8 são piores de ditar por telefone. Aceitável — o convite por link é o caminho
// principal (inviteUrlFesta), e "copiar só o código" continua servindo quem dita.
export function novaSala() {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";   // J3: sem 0/O/1/I/L (traços verticais confundem ao ler/ditar)
  const N = 8;
  let s = ""; const r = crypto.getRandomValues(new Uint32Array(N));
  for (let i = 0; i < N; i++) s += A[r[i] % A.length];
  return s;
}
