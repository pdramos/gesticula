// voz-sala.js — bate-papo por voz da SALA INTEIRA, pelo relay que já existe.
//
// POR QUE NÃO É PONTO-A-PONTO
// O "papo" antigo (jogonet.js) é WebRTC P2P e só serve a 2 pessoas. Dois motivos medidos para
// não estendê-lo:
//   1. GET /ice devolve {"iceServers":null} — sem TURN configurado, P2P entre redes DIFERENTES
//      falha com frequência. E "cada um na sua rede" é exatamente a situação da galera.
//   2. Malha completa com 6 pessoas são 15 conexões de áudio; celular não aguenta.
// O jogo JÁ resolve isso para vídeo: no competitivo o vídeo do mímico vai pelo relay, não P2P.
// Áudio é ~100x mais barato que vídeo (≈10 KB/s por pessoa falando, contra 150-280 KB/s do
// vídeo). Então a voz vai pelo mesmo caminho: sem TURN, sem NAT, sem P2P.
//
// FORMATO: 8 kHz mono, μ-law (1 byte por amostra), pedaços de ~200 ms em base64.
// Telefone. É de propósito: numa festa alguém grita "É UM CACHORRO!" — não é sala de concerto.
// Cada pedaço é INDEPENDENTE (sem cabeçalho de codec, sem estado): quem chega no meio ouve o
// próximo pedaço e pronto. Isso elimina toda a classe de bug de "entrei depois e não ouço".
//
// PRIVACIDADE: o áudio passa pelo relay porque ele precisa ser distribuído, mas o servidor não
// grava nada — ele repassa e esquece, igual aos quadros de vídeo. E o microfone só liga quando
// a pessoa aperta o botão.

const TAXA = 8000;              // Hz — telefone
const MS_PEDACO = 200;          // tamanho do pedaço enviado
const AMOSTRAS_PEDACO = TAXA * MS_PEDACO / 1000;
const SILENCIO = 0.012;         // RMS abaixo disto = não manda (economiza rede e corta ruído de fundo)
const CAUDA_MS = 700;           // continua mandando um tempinho depois de calar (não corta o fim da frase)
const JITTER_S = 0.12;          // colchão de reprodução: atraso curto que absorve rede irregular

// ---- μ-law: 16 bits -> 8 bits. Padrão de telefonia, uma linha de tabela, sem biblioteca ----
function paraMu(v){
  const SINAL = 0x84, MAX = 32635;
  let s = (v >> 8) & 0x80; if(s) v = -v; if(v > MAX) v = MAX;
  v += SINAL;
  let exp = 7;
  for(let m = 0x4000; (v & m) === 0 && exp > 0; exp--, m >>= 1){}
  const mant = (v >> (exp + 3)) & 0x0F;
  return (~(s | (exp << 4) | mant)) & 0xFF;
}
const DE_MU = (() => {
  const t = new Float32Array(256);
  for(let i = 0; i < 256; i++){
    let u = ~i & 0xFF;
    const s = u & 0x80, exp = (u >> 4) & 0x07, mant = u & 0x0F;
    let v = ((mant << 3) + 0x84) << exp;
    v -= 0x84;
    t[i] = (s ? -v : v) / 32768;
  }
  return t;
})();

export class VozSala {
  // enviar(objeto) — o chamador decide por onde sai (o relay da festa/competitivo)
  // onStatus(texto) — mensagens pro jogador
  constructor({ enviar, onStatus, log } = {}){
    this.enviar = enviar || (() => {});
    this.onStatus = onStatus || (() => {});
    this.log = log || (() => {});
    this.ligada = false;        // microfone capturando
    this.podeFalar = true;      // o mímico do turno ouve mas NÃO fala
    this.nivel = 0;             // 0..1 — pro medidor da tela
    this.falando = new Map();   // cid -> ultimoMs (quem está falando agora, pro roster)
    this._ctx = null; this._stream = null; this._no = null; this._fonte = null;
    this._fila = []; this._ultimoSom = 0;
    this._cursor = new Map();   // cid -> instante do próximo pedaço (agenda de reprodução)
    this._ganho = new Map();    // cid -> GainNode
    this._mudos = new Set();    // cid que ESTE jogador silenciou (botão 🙈) — decisão local, não vai pra rede
  }

  // silencia(cid, true) = a voz desta pessoa para de tocar AQUI. Ninguém mais fica sabendo:
  // é escolha de quem ouve, não moderação de sala.
  silencia(cid, v){
    if(!cid) return;
    const c = String(cid);
    if(v){ this._mudos.add(c); this.esqueceCid(c); } else this._mudos.delete(c);
  }

  suportada(){
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
              (window.AudioContext || window.webkitAudioContext));
  }

  async liga(){
    if(this.ligada) return true;
    if(!this.suportada()){ this.onStatus("🎙️ este navegador não deixa usar o microfone aqui"); return false; }
    try{
      this._stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation:true, noiseSuppression:true, autoGainControl:true }, video:false });
    }catch(e){
      this.log("microfone negado: " + (e && e.message));
      this.onStatus("🎙️ o microfone não abriu — libera nas permissões do navegador e tenta de novo");
      return false;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this._ctx = this._ctx || new AC();
    try{ await this._ctx.resume(); }catch(_){}
    this._fonte = this._ctx.createMediaStreamSource(this._stream);
    // ScriptProcessor é depreciado, mas é o único caminho que funciona em TODO navegador que o
    // jogo suporta (AudioWorklet exige arquivo separado e falha em Safari antigo). Trocar por
    // AudioWorklet é melhoria futura, não requisito.
    const N = 4096;
    this._no = this._ctx.createScriptProcessor(N, 1, 1);
    this._no.onaudioprocess = (e) => this._captura(e.inputBuffer.getChannelData(0));
    this._fonte.connect(this._no);
    // ScriptProcessor só roda se estiver conectado à saída; ganho zero pra não voltar pro alto-falante
    const mudo = this._ctx.createGain(); mudo.gain.value = 0;
    this._no.connect(mudo); mudo.connect(this._ctx.destination);
    this.ligada = true;
    return true;
  }

  desliga(){
    this.ligada = false; this.nivel = 0;
    try{ this._no && (this._no.onaudioprocess = null); }catch(_){}
    try{ this._no && this._no.disconnect(); }catch(_){}
    try{ this._fonte && this._fonte.disconnect(); }catch(_){}
    try{ this._stream && this._stream.getTracks().forEach(t => t.stop()); }catch(_){}   // apaga o indicador de microfone do sistema
    this._no = this._fonte = this._stream = null;
    this._fila = [];
  }

  // o mímico do turno OUVE mas não fala — mímica é sem falar, senão entrega a palavra
  defineMudo(mudo){ this.podeFalar = !mudo; if(mudo) this._fila = []; }

  _captura(entrada){
    // nível pro medidor SEMPRE (mesmo mudo): é assim que a pessoa testa o microfone no lobby
    let soma = 0;
    for(let i = 0; i < entrada.length; i++) soma += entrada[i] * entrada[i];
    const rms = Math.sqrt(soma / entrada.length);
    this.nivel = Math.min(1, rms * 6);

    if(!this.ligada || !this.podeFalar) return;

    const agora = Date.now();
    if(rms >= SILENCIO) this._ultimoSom = agora;
    if(agora - this._ultimoSom > CAUDA_MS) return;   // calado há um tempo: não ocupa a rede

    // reamostra pra 8 kHz por média de bloco (o contexto costuma ser 44.1k/48k)
    const passo = this._ctx.sampleRate / TAXA;
    for(let i = 0; i + passo <= entrada.length; i += passo){
      let acc = 0, n = 0;
      for(let j = Math.floor(i); j < Math.floor(i + passo) && j < entrada.length; j++, n++) acc += entrada[j];
      const v = n ? acc / n : 0;
      this._fila.push(paraMu(Math.max(-1, Math.min(1, v)) * 32767));
    }
    while(this._fila.length >= AMOSTRAS_PEDACO){
      const pedaco = this._fila.splice(0, AMOSTRAS_PEDACO);
      let s = ""; for(let i = 0; i < pedaco.length; i++) s += String.fromCharCode(pedaco[i]);
      try{ this.enviar({ type:"voz", d: btoa(s) }); }catch(e){ this.log("voz envio falhou: " + (e && e.message)); }
    }
  }

  // pedaço de OUTRA pessoa (o relay carimba o cid — ninguém finge ser outro)
  recebe(m){
    if(!m || m.type !== "voz" || typeof m.d !== "string" || m.d.length > 8000) return;
    const cid = String(m.cid || "?");
    if(this._mudos.has(cid)) return;   // silenciado por quem ouve: descarta antes de decodificar
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!this._ctx){ try{ this._ctx = new AC(); }catch(_){ return; } }
    if(this._ctx.state === "suspended") this._ctx.resume().catch(()=>{});
    let bin; try{ bin = atob(m.d); }catch(_){ return; }
    const buf = this._ctx.createBuffer(1, bin.length, TAXA);
    const ch = buf.getChannelData(0);
    for(let i = 0; i < bin.length; i++) ch[i] = DE_MU[bin.charCodeAt(i) & 0xFF];

    let g = this._ganho.get(cid);
    if(!g){ g = this._ctx.createGain(); g.gain.value = 1; g.connect(this._ctx.destination); this._ganho.set(cid, g); }

    const src = this._ctx.createBufferSource(); src.buffer = buf; src.connect(g);
    // agenda em fila: o pedaço seguinte começa quando o anterior termina. Se a rede atrasou e a
    // fila secou, recomeça com um colchão curto — sem isso a voz picota a cada engasgo.
    const piso = this._ctx.currentTime + JITTER_S;
    const quando = Math.max(piso, this._cursor.get(cid) || 0);
    src.start(quando);
    this._cursor.set(cid, quando + buf.duration);
    this.falando.set(cid, Date.now());
  }

  // quem está com a voz ativa agora (pro roster mostrar quem fala)
  quemFala(){
    const agora = Date.now(), vivos = [];
    for(const [cid, t] of this.falando){ if(agora - t < 900) vivos.push(cid); }
    return vivos;
  }

  esqueceCid(cid){ this._cursor.delete(cid); this.falando.delete(cid);
    const g = this._ganho.get(cid); if(g){ try{ g.disconnect(); }catch(_){} this._ganho.delete(cid); } }
}
