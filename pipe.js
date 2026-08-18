// pipe.js — o CANO reutilizável do tijolo 2 (recorte via WebRTC entre 2 janelas), extraído do
// duo.js PROVADO (correções incluídas: SDP como {type,sdp}, fila de ICE, chroma-key+despill,
// oferta re-enviada). Aqui é UI-agnóstico: a página (jogo.js) passa canvas/callbacks.
// Além do vídeo, carrega DADOS do jogo pelo MESMO canal (sendData/onData).
import { initPose, grabMask, RecorteGL, makeSyntheticFrame } from "./recorte.js";
import { initMatting, warmupMatting, grabMatte, disposeMatting } from "./matting.js";
import { cenaBg } from "./cenas.js";
import { BroadcastTransport } from "./net.js";
const KEY = [1.0, 0.0, 1.0];
const ICE = { iceServers:[] };   // default local: candidatos HOST bastam (internet passa ice via opts)

class UnpackGL{  // desempacota o quadro (metade esq = cor pré-mult, metade dir = alpha) -> RGBA pré-multiplicado
  constructor(cv){ const gl=this.gl=cv.getContext("webgl2",{alpha:true,premultipliedAlpha:true}); this.cv=cv;
    const V=`#version 300 es\nin vec2 p;out vec2 uv;void main(){uv=vec2((p.x+1.)*.5,1.-(p.y+1.)*.5);gl_Position=vec4(p,0,1);}`;
    const F=`#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D t;
      void main(){ vec3 pc=texture(t,vec2(uv.x*0.5,uv.y)).rgb;      // metade esq: cor pré-multiplicada
        float a=texture(t,vec2(uv.x*0.5+0.5,uv.y)).r;               // metade dir: alpha (cinza)
        o=vec4(pc,a); }`;                                            // já pré-multiplicado (canvas premultiplied)
    const sh=(t,s)=>{const o=gl.createShader(t);gl.shaderSource(o,s);gl.compileShader(o);if(!gl.getShaderParameter(o,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(o));return o;};
    const pr=gl.createProgram(); gl.attachShader(pr,sh(gl.VERTEX_SHADER,V)); gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,F)); gl.bindAttribLocation(pr,0,"p"); gl.linkProgram(pr); gl.useProgram(pr);
    const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    gl.uniform1i(gl.getUniformLocation(pr,"t"),0);
    this.tex=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,this.tex);
    for(const [a,v] of [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D,a,v);
  }
  draw(vid){ const gl=this.gl, vw=vid.videoWidth||vid.width, vh=vid.videoHeight||vid.height, w=Math.max(1,Math.round(vw/2)), h=vh;
    if(this.cv.width!==w||this.cv.height!==h){this.cv.width=w;this.cv.height=h;} gl.viewport(0,0,w,h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.tex); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,vid);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES,0,3); }
}

export class Pipe{
  // opts: { canvas, video, rvid, channel, signal?, ice?, onData(payload), onStatus(t), onConnected(role), log(m) }
  //   signal = transporte (default BroadcastTransport p/ tijolos 1-3; WSTransport p/ internet)
  //   ice    = config RTCPeerConnection (default {iceServers:[]} local; STUN/TURN na internet)
  constructor(o){
    Object.assign(this, { onData:()=>{}, onStatus:()=>{}, onConnected:()=>{}, onPapo:()=>{}, log:()=>{}, channel:"gesticula-jogo" }, o);
    this.MYID = crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
    this.ice = o.ice || ICE;
    this.sig = o.signal || new BroadcastTransport(this.channel);
    this.role=null; this.pose=null; this.filter=0; this.mirror=true; this.pendingIce=[];
    this.mimicoCid=null;   // C: cid esperado do mímico (festa). Setado por quem chama; null (2P) = sem checagem de remetente.
    this.streaming=false; this.mAnswered=false; this.running=false;
    this.modo = o.modo || "duo"; this.receivers = 1;   // FESTA: "duo"=2P byte-idêntico (WebRTC 1x1); "festa"=1->N por MJPEG no relay
    setInterval(()=>{ if(this.role) this._send({type:"hello"}); }, 1000);
  }
  _send(m){ m.from=this.MYID; m.role=this.role; this.sig.post(m); }
  papoSend(o){ this._send({ ...o, papo:true }); }   // VOZ-NO-JOGO: sinalização da voz pelo MESMO relay, roteada por m.papo (à parte do vídeo)
  // Dados do jogo vão pelos DOIS caminhos: P2P (RTCDataChannel, ~20ms) E WS (relay, sempre chega).
  // O receptor de-duplica por número de série — latência do rápido, confiabilidade do garantido.
  // (Aprendido no teste: um canal P2P pode ficar "open"-zumbi com o transporte morto e engolir
  // mensagens sem erro; confiar só nele silencia o jogo. Mandar duplicado + de-dup é à prova disso.)
  sendData(payload){
    const seq = (this._seqSid ||= Math.random().toString(36).slice(2,8)) + ":" + (this._seqN = (this._seqN||0)+1);
    if(this.dc && this.dc.readyState==="open"){ try{ this.dc.send(JSON.stringify({seq, payload})); }catch(_){} }
    this._send({type:"data", seq, payload});
  }
  _dedup(seq){
    if(typeof seq!=="string") return true;                     // mensagem sem série (versão velha): processa
    this._vistos ||= new Set();
    if(this._vistos.has(seq)) return false;
    this._vistos.add(seq);
    if(this._vistos.size>600){ this._vistos = new Set([...this._vistos].slice(-300)); }
    return true;
  }
  _wireDC(){ const dc=this.dc; if(!dc) return;
    dc.onopen=()=> this.log("canal de jogo P2P aberto ⚡ (palpites sem relay)");
    dc.onmessage=(e)=>{ try{ const m=JSON.parse(e.data);
      if(m && m.payload!==undefined){ if(this._dedup(m.seq)) this.onData(m.payload); }
      else this.onData(m); }catch(_){} }; }
  // etiqueta PERMANENTE do motor de recorte no pill "ao vivo" (nos DOIS lados) — pra diagnosticar sem adivinhar.
  _setEngine(tag){ this.engineTag=tag;
    try{ const el=document.getElementById("aoVivo"); if(el){ el.textContent="";               // sem innerHTML com
        const s=document.createElement("span"); s.className="rd"; el.appendChild(s);          // dado do peer (XSS)
        el.appendChild(document.createTextNode("ao vivo · "+String(tag).slice(0,40))); } }catch(_){}
    try{ this.sendData({t:"engine", v:tag}); }catch(_){}
    // re-manda de tempos em tempos (o adivinhador pode entrar depois)
    if(!this._engTimer) this._engTimer=setInterval(()=>{ try{ this.sendData({t:"engine", v:this.engineTag}); }catch(_){} }, 3000);
  }
  setFilter(f){ this.filter=f; }
  otherRole(){ return this.role==="mimico" ? "adivinhador" : "mimico"; }

  // (re)cria o RTCPeerConnection do mímico com os handlers. Usado no início E quando um
  // adivinhador NOVO aparece (recarregou/trocou): a conexão velha morre e a gente refaz.
  _makeMimicoPeer(){
    const pc=this.pc=new RTCPeerConnection(this.ice);
    try{ this.dc=pc.createDataChannel("jogo"); this._wireDC(); }catch(_){ this.dc=null; }  // ANTES da oferta (entra no SDP)
    pc.onicecandidate=e=> e.candidate && this._send({type:"ice", candidate:e.candidate.toJSON()});
    pc.onconnectionstatechange=()=>{ this.log("mímico conexão: "+pc.connectionState);
      if(pc.connectionState==="connected") this.onConnected("mimico");
      else if(pc.connectionState==="failed"||pc.connectionState==="disconnected") this.onStatus("📡 o vídeo tropeçou — tentando reconectar…"); };
    pc.oniceconnectionstatechange=()=> this.log("mímico ICE: "+pc.iceConnectionState);
    return pc;
  }
  _novoGuesser(){   // adivinhador novo/recarregado: reconstrói o peer e re-oferta -> o vídeo volta
    try{ this.pc && this.pc.close(); }catch(_){}
    this.mAnswered=false; this.pendingIce=[]; this._offering=false;
    this._makeMimicoPeer();
    if(this.stream) this.stream.getTracks().forEach(t=> this.pc.addTrack(t, this.stream));
    this.log("mímico: adivinhador novo — refazendo a conexão do vídeo");
    this._offerTick();
  }
  async beMimico(){
    this.role="mimico";
    this.recPreview=new RecorteGL(this.canvas);
    // Opção A no shader: #out já sai OPACO (pessoa composta na cena) e é o próprio vídeo enviado.
    // contorno TINTA fina (o creme grosso virava "fantasma branco" na mão em movimento — visto no vídeo do dono)
    this.cenaNome="praia"; this.outline=0.5; this.outlineCol=[0.18,0.23,0.31];
    this.onStatus("🎭 carregando…"); try{ this.pose=await initPose(); }catch(e){ this.log("pose falhou:"+e.message); }
    // Recorte PRO (RVM): prepara em SEGUNDO PLANO quando a câmera liga (o jogo roda no padrão enquanto
    // compila); se o aparelho aguentar (fps ok) troca ao vivo, senão fica no padrão. Nunca trava o jogo.
    this.matte=null; this.matteReady=false; this._matteTried=false;
    if(this.modo!=="festa") this._makeMimicoPeer();   // FESTA: sem WebRTC — o vídeo vai por MJPEG (_pumpFrame)
    this.sig.onmessage=async m=>{ if(m && m.papo){ if(m.from!==this.MYID && this.onPapo) this.onPapo(m); return; }   // VOZ-NO-JOGO: sinalização de voz (2P-only). Gate por cid revertido: no 2P sem identidade AUTENTICADA de parceiro, travar (quebra reconexão) ou re-ancorar (intruso rouba) — residual baixo documentado no RELATORIO.
      if(m.from===this.MYID || m.role!=="adivinhador") return;
      if(m.type==="data"){ if(this._dedup(m.seq)) this.onData(m.payload); return; }
      if(this.modo==="festa") return;   // FESTA: mímico só recebe palpites (data); nada de ready/answer/ice
      if(m.type==="ready"){
        // trava 1x1: com um adivinhador CONECTADO, "ready" de OUTRO peer (aba fantasma/3ª pessoa) é
        // ignorado — senão cada ready dele derruba e recria a conexão em loop (revisão). Se o atual
        // caiu (estado != connected), libera a vaga e aceita o novo/recarregado.
        if(this.guesserId && m.from!==this.guesserId){
          if(this.pc && this.pc.connectionState==="connected"){ this.log("ready de outro peer ignorado (1x1 ocupado)"); return; }
          this.guesserId=null;
        }
        if(this.mAnswered) this._novoGuesser(); else this._offerTick(); return; }
      if(m.type==="answer"){
        if(this.guesserId && m.from!==this.guesserId && this.pc && this.pc.connectionState==="connected"){ return; }
        if(!this.mAnswered && this.pc.signalingState==="have-local-offer"){
          try{ await this.pc.setRemoteDescription(m.sdp); this.mAnswered=true; this.guesserId=m.from; this.log("mímico: RESPOSTA ✅");
            for(const c of this.pendingIce){ try{ await this.pc.addIceCandidate(c); }catch(e){} } this.pendingIce=[]; }catch(e){ this.log("erro answer:"+e.message); } } return; }
      if(m.type==="ice"){ if(this.pc.remoteDescription){ try{ await this.pc.addIceCandidate(m.candidate); }catch(e){} } else this.pendingIce.push(m.candidate); }
    };
    this.log("mímico pronto.");
  }
  _startTransmit(){
    if(this.streaming) return;
    if(this.modo==="festa"){ this.streaming=true; return; }   // FESTA: não captura WebRTC — os quadros saem por _pumpFrame no _loop
    this.stream=this.canvas.captureStream(30);   // #out já é a composição opaca (pessoa na cena)
    this.stream.getTracks().forEach(t=>{
      if(t.kind==="video"){ try{ t.contentHint="detail"; }catch(_){}}
      const sender=this.pc.addTrack(t, this.stream);
      // qualidade da subida: pedir ao codificador pra manter NITIDEZ (derruba fps, não resolução)
      // e dar um teto de bitrate mais alto. É só ceiling: a rede ainda regula sozinha se apertar.
      if(t.kind==="video" && sender && sender.getParameters){
        try{
          const p=sender.getParameters();
          if(!p.encodings || !p.encodings.length) p.encodings=[{}];
          p.encodings[0].maxBitrate=2500000;
          p.degradationPreference="maintain-resolution";
          Promise.resolve(sender.setParameters(p)).catch(()=>{});
        }catch(_){}
      }
    });
    this.streaming=true; this.log("transmitindo…"); this._setEngine(this.matteReady?"PRO":"padrão");
    this._offerTick(); if(!this._offerTimer) this._offerTimer=setInterval(()=>this._offerTick(), 1000);
  }
  async _offerTick(){
    if(!this.streaming || this.mAnswered || !this.pc) return;
    // guarda de reentrância: readys + timer + immediate podem chamar junto; só UM createOffer por vez
    // (senão dois setLocalDescription colidem -> "m-lines order doesn't match")
    try{ if(this.pc.signalingState==="stable" && !this._offering){
        this._offering=true;
        try{ const o=await this.pc.createOffer(); await this.pc.setLocalDescription(o); } finally{ this._offering=false; } }
      if(this.pc.localDescription && this.pc.localDescription.type==="offer") this._send({type:"offer", sdp:{type:this.pc.localDescription.type, sdp:this.pc.localDescription.sdp}}); }
    catch(e){ this.log("erro offer:"+e.message); }
  }
  async _loop(){
    if(!this.running || this.role!=="mimico") return;
    let mask,mw,mh,src;
    try{
      // SEM FUNDO: câmera crua, sem recorte nem cena. Máscara TODA opaca (8x8=255) -> o quadro INTEIRO aparece
      // (a pessoa no fundo real). Pula a segmentação (grabMask/grabMatte) = mais leve. Vale p/ cam e p/ teste.
      if(this.cenaNome==="nenhum"){
        let raw;
        if(this.source==="cam"){ if(this.video.readyState<2){ requestAnimationFrame(()=>this._loop()); return; } raw=this.video; }
        else raw=this.testFrame.canvas;
        this._fitStage(raw.videoWidth||raw.width, raw.videoHeight||raw.height);
        if(!this._sfMask) this._sfMask=new Uint8Array(64).fill(255);
        this.recPreview.render(raw, this._sfMask, 8, 8, {filter:this.filter, mirror:this.mirror, scene:null, outline:0});
        if(this.modo==="festa") this._pumpFrame();   // FESTA: manda o quadro do #out (mesma task -> buffer WebGL ainda válido)
        if(this.source==="cam" && (this._fc=(this._fc||0)+1)%30===0) this._checkLuz(raw);
        requestAnimationFrame(()=>this._loop()); return;
      }
      if(this.source==="cam"){ if(this.video.readyState<2){ requestAnimationFrame(()=>this._loop()); return; }
        let g=null; this._proFrame=false;
        if(this.matteReady){                                   // recorte PRO (RVM) ao vivo, com vigia de fps
          try{
            const t0=performance.now();
            g=await grabMatte(this.matte, this.video);
            if(!this.running) return;                          // pode ter parado durante o await
            const dt=performance.now()-t0;
            (this._mt=this._mt||[]).push(dt); if(this._mt.length>20) this._mt.shift();
            if(this._mt.length===20){ const med=[...this._mt].sort((a,b)=>a-b)[10];
              if(med>90){ this.matteReady=false; this.log("PRO lento ("+med.toFixed(0)+"ms/quadro) — voltando pro padrão"); this.onStatus("recorte padrão (mais fluido no seu aparelho) ✅"); this._setEngine("padrão"); this._veredito("padrao"); } }
            this._proFrame=!!g;
          }catch(e){ this.matteReady=false; this.log("PRO caiu ("+e.message+") — recorte padrão"); g=null; }
        }
        if(!g) g=grabMask(this.pose, this.video, performance.now());   // padrão (SelfieSegmenter, instantâneo)
        if(!g){ requestAnimationFrame(()=>this._loop()); return; }
        mask=g.mask; mw=g.mw; mh=g.mh; src=this.video;
      } else { mask=this.testFrame.mask; mw=this.testFrame.mw; mh=this.testFrame.mh; src=this.testFrame.canvas; }
      // fundo da cena (imagem ESTÁTICA, cacheada) na resolução do vídeo
      const cw=src.videoWidth||src.width, ch=src.videoHeight||src.height;
      this._fitStage(cw, ch);   // palco acompanha o vídeo (mímico vê sem zoom)
      if(!this._bg || this._bgW!==cw || this._bgH!==ch || this._bgNome!==this.cenaNome){
        this._bg=cenaBg(this.cenaNome||"praia", cw, ch); this._bgNome=this.cenaNome; this._bgW=cw; this._bgH=ch; }
      // suavização temporal só no recorte padrão (o RVM já tem memória temporal própria — melhor não misturar)
      const sm=this._proFrame ? mask : this._temporal(mask, mw, mh);
      // compõe a pessoa sobre a cena NO SHADER (opaco) + light wrapping + contorno -> #out É o vídeo que sai
      this.recPreview.render(src, sm, mw, mh, {filter:this.filter, mirror:this.mirror, scene:this._bg, outline:this.outline, outlineCol:this.outlineCol});
      if(this.modo==="festa") this._pumpFrame();   // FESTA: quadro do #out pra galera (mesma task do render)
      if(this.source==="cam" && (this._fc=(this._fc||0)+1)%30===0) this._checkLuz(src);   // detector de contra-luz
    }catch(e){ this.log("erro loop:"+e.message); this.running=false; return; }
    requestAnimationFrame(()=>this._loop());
  }
  async startCam(){
    if(this.running && this.source==="cam") return true;                 // idempotente (revisão: 2 cliques = 2 loops RAF)
    if(!this.pose){                                                      // detector falhou no boot? re-tenta no clique
      this.onStatus("🎭 preparando o palco…");
      try{ this.pose=await initPose(); }catch(e){ this.onStatus("🌐 não consegui carregar — dá uma olhada na internet e tenta de novo"); this.log("pose retry falhou:"+e.message); return false; }
    }
    try{ // 60fps: obturador cai de ~33ms p/ ~16ms = menos borrão na FONTE. VALIDADO no provador.html
      // (cego do dono: 60fps venceu; nitidez +14%; controle ok). "ideal" = aparelho sem 60 segue normal.
      const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:960,height:540,frameRate:{ideal:60}},audio:false});
      const vs=s.getVideoTracks()[0].getSettings();
      this.log("câmera: "+vs.width+"x"+vs.height+"@"+Math.round(vs.frameRate||0)+"fps");
      const jaRodava=this.running;
      this.video.srcObject=s; await this.video.play(); this.source="cam"; this.mirror=true; this._srcRemota=false; this.running=true; this._startTransmit(); if(!jaRodava) this._loop(); await this._prepMatteAntesDeValer(); return true;
    }catch(e){ this.onStatus("📷 a câmera não abriu — veja a dica logo abaixo pra liberar"); this.log("câmera falhou:"+e.message); return false; } }
  // câmera REMOTA (celular via camlink): mesmo fluxo do startCam, só troca a FONTE — o resto do
  // pipeline (recorte, cenário, transmissão) não sabe a diferença. Chamável de novo se o celular
  // reconectar (troca o srcObject e segue).
  async startRemoteCam(stream){
    if(!this.pose){
      this.onStatus("🎭 preparando o palco…");
      try{ this.pose=await initPose(); }catch(e){ this.onStatus("🌐 não consegui carregar — dá uma olhada na internet e tenta de novo"); this.log("pose retry falhou:"+e.message); return false; }
    }
    try{
      // A webcam LOCAL não era parada quando o celular assumia a fonte: o srcObject era trocado e a
      // trilha antiga ficava viva — LED aceso e câmera ocupada até fechar a aba. Só paro fonte LOCAL:
      // trilha remota parada é permanente (nem o camlink nem a cam.html renegociam).
      { const ant=this.video && this.video.srcObject;
        if(ant && ant!==stream && ant.getTracks && !this._srcRemota) ant.getTracks().forEach(t=>{ try{ t.stop(); }catch(_){} }); }
      this.video.srcObject=stream; try{ await this.video.play(); }catch(_){}
      // o ontrack chega ANTES da mídia (o ICE fecha logo depois): espera os frames REAIS antes de
      // dizer "ok" — senão a rodada começava com a tela preta. Timeout -> false (o celular re-oferta sozinho).
      this.onStatus("📱 celular conectado — esperando o vídeo…");
      // frame REAL = largura decente; o Chrome emite um placeholder 2x2 quando a trilha negociou mas a mídia não flui
      const t0=performance.now();
      while((this.video.videoWidth||0)<64 && performance.now()-t0<12000){
        if(this.video.srcObject!==stream) return false;   // outra fonte assumiu no meio (ex.: reconexão)
        await new Promise(r=>setTimeout(r,150)); }
      if((this.video.videoWidth||0)<64){ this.onStatus("📱 conectei no celular, mas o vídeo não chegou — confere a rede e tenta de novo"); this.log("remota: sem frames reais (só placeholder "+this.video.videoWidth+"x"+this.video.videoHeight+")"); return false; }
      const jaRodava=this.running;
      this.log("câmera remota (celular) ligada: "+this.video.videoWidth+"x"+this.video.videoHeight);
      this.source="cam"; this.mirror=true; this._srcRemota=true; this.running=true; this._startTransmit(); if(!jaRodava) this._loop(); await this._prepMatteAntesDeValer(); return true;
    }catch(e){ this.onStatus("📱 o vídeo do celular não abriu aqui — tenta de novo"); this.log("remota falhou:"+e.message); return false; } }
  startTest(){ if(this.running && this.source==="test") return;          // idempotente (revisão)
    this.testFrame=makeSyntheticFrame(); const jaRodava=this.running; this.source="test"; this.mirror=false; this._srcRemota=false; this.running=true; this._startTransmit(); if(!jaRodava) this._loop(); }
  setCena(nome){ this.cenaNome=nome; this._bg=null; }   // Opção A: troca o cenário colado no vídeo (só o mímico manda)

  // Prepara o recorte PRO (RVM) em SEGUNDO PLANO: o jogo já roda no padrão enquanto o motor compila
  // (5-40s, uma vez). Se o aparelho aguentar (mediana <90ms/quadro) troca ao vivo; senão descarta.
  // VEREDITO POR APARELHO. initMatting + warmupMatting ("compila os shaders, lento 1x") + as 5
  // medições disputam GPU com o _loop, e o loop simplesmente não roda: medido no arranque, 4
  // segundos com ZERO quadros saindo pra sala, e a última imagem congelada na tela de todo mundo.
  // Se o PRO já foi reprovado NESTE aparelho, não há por que pagar esse pedágio de novo a cada
  // vez que alguém liga a câmera. O veredito é do hardware, não da partida.
  _veredito(v){ try{ localStorage.setItem("gest_pro_veredito", v); }catch(_){} }
  _vereditoSalvo(){ try{ return localStorage.getItem("gest_pro_veredito"); }catch(_){ return null; } }

  // O ENGASGO ACONTECIA COM O RELÓGIO JÁ CORRENDO. startCam disparava _prepMatte sem esperar e
  // devolvia na hora; quem chamou (btnCam) mandava logo o "pronto" pro host, o host destravava o
  // cronômetro — e SÓ ENTÃO vinham os 4s de tela congelada, comidos do turno de todo mundo.
  // Esperando aqui, o pedágio é pago ANTES do "pronto": o relógio está parado, o overlay de
  // carregando está na frente, e a sala só espera alguns segundos a mais pra começar. O host
  // tem 20s de tolerância (compProntoSafety) — cabe folgado.
  // Teto de 8s pra não prender o mímico numa tela de carregando se a rede estiver ruim: se
  // estourar, a preparação segue em segundo plano (volta ao comportamento antigo, agora raro).
  async _prepMatteAntesDeValer(){
    const p = this._prepMatte();
    let alarme;
    const teto = new Promise((r) => { alarme = setTimeout(() => { this.log("PRO demorou demais — seguindo sem esperar"); r(); }, 8000); });
    try{ await Promise.race([p, teto]); } finally { clearTimeout(alarme); }
  }

  async _prepMatte(){
    if(this._matteTried) return; this._matteTried=true;
    if(this._vereditoSalvo()==="padrao"){   // já reprovado aqui antes: nem tenta, nem congela
      this.log("PRO já reprovado neste aparelho — indo direto pro recorte padrão");
      this._setEngine("padrão"); return;
    }
    try{
      this.onStatus("🧠 preparando o recorte PRO… um instante");
      let st=await initMatting(m=>this.log(m));
      try{ await warmupMatting(st, this.video); }           // compila os shaders do motor (lento 1x)
      catch(e){                                             // WebGPU pode falhar por operador -> re-tenta WebGL
        if(st.engine!=="webgl"){ this.log("PRO no WebGPU falhou ("+e.message+") — tentando WebGL");
          disposeMatting(st); st=await initMatting(m=>this.log(m), "webgl"); await warmupMatting(st, this.video); }
        else throw e; }
      if(!this.running){ disposeMatting(st); return; }
      const times=[]; for(let i=0;i<5;i++){ const t0=performance.now(); await grabMatte(st, this.video); times.push(performance.now()-t0); }
      const med=times.sort((a,b)=>a-b)[2];
      if(med>90){ this.log("PRO medido: "+med.toFixed(0)+"ms/quadro — pesado neste aparelho, ficando no padrão"); disposeMatting(st); this.onStatus("recorte padrão ✅ (o PRO pesou no seu aparelho)"); this._setEngine("padrão"); this._veredito("padrao"); return; }
      this._veredito("pro");
      this.matte=st; this.matteReady=true; this._mt=[];
      this.onStatus("✨ recorte PRO ligado ("+(st.engine==="webgpu"?"WebGPU":"WebGL")+", "+med.toFixed(0)+"ms/quadro)");
      this.log("recorte PRO ativo: motor "+st.engine+", "+st.pw+"x"+st.ph);
      this._setEngine("PRO "+(st.engine==="webgpu"?"WebGPU":"WebGL"));
    }catch(e){ this.log("recorte PRO indisponível ("+e.message+") — seguindo no padrão"); this._setEngine("padrão"); }
  }
  // palco ACOMPANHA o formato do vídeo (retrato/paisagem) -> #out (cover) preenche exato, sem zoom nem corte.
  _fitStage(w,h){ if(!w||!h||this._sar===w/h) return; this._sar=w/h;
    const st=this.canvas.closest&&this.canvas.closest(".stage");
    if(st){ st.style.aspectRatio=w+" / "+h;
      st.style.setProperty("--stage-ratio", (w/h).toFixed(4)); } }   // no desktop o CSS limita a ALTURA por essa razão (vídeo retrato de celular não estica a coluna inteira do PC)

  // suavização TEMPORAL adaptativa da máscara: mistura com o quadro anterior; onde há MUITO movimento
  // confia mais no atual (pra não fantasmar a mão rápida da mímica). Mata a "fervura"/tremor da borda.
  _temporal(mask, mw, mh){
    const n=mw*mh;
    if(!this._prev || this._prev.length!==n){ this._prev=new Uint8Array(mask); this._sm=new Uint8Array(mask); return this._sm; }
    const prev=this._prev, out=this._sm;
    for(let i=0;i<n;i++){ const c=mask[i], p=prev[i], d=c>p?c-p:p-c;
      // MOVIMENTO (d alto) -> usa o quadro ATUAL inteiro (sem fantasma/rastro na mão);
      // PARADO -> suaviza levinho só pra tirar o chiado da borda.
      const s = d>28 ? c : ((0.7*c + 0.3*p)|0);
      out[i]=s; prev[i]=s; }
    return out;
  }
  // detector de CONTRA-LUZ (barato): fundo (cantos de cima) muito mais claro que o sujeito (centro) + estourado.
  // Contra-luz estoura a pele e nenhum modelo reconstrói -> avisa o usuário (o que mais ajuda nesse caso).
  _checkLuz(src){
    try{
      if(!this._lz){ this._lz=document.createElement("canvas"); this._lz.width=24; this._lz.height=16; this._lzx=this._lz.getContext("2d",{willReadFrequently:true}); }
      this._lzx.drawImage(src,0,0,24,16);
      const d=this._lzx.getImageData(0,0,24,16).data;
      let bg=0,bn=0,ce=0,cn=0,clip=0;
      for(let y=0;y<16;y++) for(let x=0;x<24;x++){ const i=(y*24+x)*4, L=(d[i]*0.299+d[i+1]*0.587+d[i+2]*0.114)/255;
        if(y<6 && (x<7||x>16)){ bg+=L; bn++; if(L>0.92) clip++; }
        if(y>4&&y<12&&x>7&&x<16){ ce+=L; cn++; } }
      const backlit=((bg/(bn||1))-(ce/(cn||1)))>0.28 && (clip/(bn||1))>0.35;
      if(backlit && !this._warnedLuz){ this._warnedLuz=true; this.onStatus("💡 a luz está ATRÁS de você — vire-se de frente pra luz (janela/lâmpada). Melhora MUITO o recorte."); }
      else if(!backlit){ this._warnedLuz=false; }
    }catch(_){}
  }

  // (re)cria o RTCPeerConnection do ADIVINHADOR. Chamado no início E na auto-reconexão (A2):
  // um pc que foi a "failed" não volta — a recuperação certa é FECHAR e refazer, e re-anunciar "ready"
  // (o mímico ouve o ready e re-oferta sozinho via _novoGuesser). O estado da resposta mora em `this`
  // pra sobreviver à troca de pc; a sinalização e o ticker de "ready" leem this.pc a cada uso.
  _makeAdivPeer(){
    try{ this.pc && this.pc.close(); }catch(_){}
    this.pendingIce=[]; this._aAnswered=false; this._aLastAnswer=null; this._aLastOfferSdp=null;
    const pc=this.pc=new RTCPeerConnection(this.ice);
    pc.ondatachannel=(e)=>{ this.dc=e.channel; this._wireDC(); };   // canal de jogo P2P (palpite sem relay)
    pc.ontrack=e=>{
      // G4: menor buffer de jitter no receptor = menos atraso do vídeo. Sem áudio, não há lip-sync a proteger.
      // Feature-detect: jitterBufferTarget (Chrome 124+/Firefox) com fallback pro playoutDelayHint antigo; Safari ignora.
      try{ const r=e.receiver; if(r){ if("jitterBufferTarget" in r) r.jitterBufferTarget=0; else if("playoutDelayHint" in r) r.playoutDelayHint=0; } }catch(_){}
      this.rvid.srcObject=e.streams[0]; this.rvid.play().catch(()=>{}); this._chromaLoop(); this.log("adiv: TRACK ✅"); };
    pc.onicecandidate=e=> e.candidate && this._send({type:"ice", candidate:e.candidate.toJSON()});
    pc.onconnectionstatechange=()=>{ if(pc!==this.pc) return;   // ignora eventos do pc velho já descartado
      this.log("adiv conexão: "+pc.connectionState);
      if(pc.connectionState==="connected"){ this._aReconAt=0;   // conectou: zera o anti-thrash, cancela timers pendentes
        if(this._aDiscTimer){ clearTimeout(this._aDiscTimer); this._aDiscTimer=null; }
        if(this._aReconPend){ clearTimeout(this._aReconPend); this._aReconPend=null; } this.onConnected("adivinhador"); }
      else if(pc.connectionState==="failed"){ this._reconectaAdiv("caiu"); }
      else if(pc.connectionState==="disconnected"){        // "disconnected" costuma se curar sozinho: espera 4s antes de refazer
        if(!this._aDiscTimer) this._aDiscTimer=setTimeout(()=>{ this._aDiscTimer=null;
          if(this.pc===pc && (pc.connectionState==="disconnected"||pc.connectionState==="failed")) this._reconectaAdiv("instável"); }, 4000); } };
    pc.oniceconnectionstatechange=()=> this.log("adiv ICE: "+pc.iceConnectionState);
    return pc;
  }
  _reconectaAdiv(motivo){
    const agora=performance.now();
    if(this._aReconAt && agora-this._aReconAt<3000){
      // DENTRO da janela anti-thrash: em vez de PERDER a recuperação, agenda UMA tentativa pro fim da janela.
      // (revisão bloco A: um pc que falha rápido, <3s, tinha o "failed" descartado aqui; como já respondeu,
      //  _aAnswered=true silenciava o ticker de ready e o mímico não re-ofertava -> dupla travada pra sempre.)
      if(!this._aReconPend) this._aReconPend=setTimeout(()=>{ this._aReconPend=null;
        if(this.pc && this.pc.connectionState!=="connected") this._reconectaAdiv("retry"); }, 3000-(agora-this._aReconAt)+50);
      return;
    }
    this._aReconAt=agora;
    if(this._aReconPend){ clearTimeout(this._aReconPend); this._aReconPend=null; }
    if(this._aDiscTimer){ clearTimeout(this._aDiscTimer); this._aDiscTimer=null; }
    this.onStatus("🔄 reconectando…");
    this.log("adiv: reconstruindo o peer e re-anunciando ready ("+motivo+")");
    this._makeAdivPeer();                 // pc NOVO (o velho não volta)
    this._send({type:"ready"});           // acorda o mímico já; o ticker segue re-anunciando até conectar
  }
  // brilho MÉDIO do frame (0..1) — pra avisar "tá escuro" antes da rodada (o maior ganho do recorte é LUZ,
  // e é de graça). Mesma fórmula de luma do _checkLuz. Aceita uma fonte opcional (pra teste); por padrão
  // mede a câmera CRUA (this.video). Retorna null se ainda não há frame.
  mediaBrilho(src){
    try{
      const v = src || this.video;
      if(!v) return null;
      if(!src && v.readyState < 2) return null;   // câmera ainda sem frame
      if(!this._bz){ this._bz=document.createElement("canvas"); this._bz.width=32; this._bz.height=18; this._bzx=this._bz.getContext("2d",{willReadFrequently:true}); }
      this._bzx.drawImage(v,0,0,32,18);
      const d=this._bzx.getImageData(0,0,32,18).data; let s=0; const n=32*18;
      for(let i=0;i<d.length;i+=4) s += d[i]*0.299 + d[i+1]*0.587 + d[i+2]*0.114;
      return (s/n)/255;
    }catch(_){ return null; }
  }

  beAdivinhador(){
    this.role="adivinhador";
    this._rctx=this.canvas.getContext("2d");   // Opção A: recebe vídeo OPACO (cena já colada) -> só desenha
    if(this.modo!=="festa") this._makeAdivPeer();   // FESTA: sem WebRTC — recebe quadros MJPEG pelo relay
    this.sig.onmessage=async m=>{ if(m && m.papo){ if(m.from!==this.MYID && this.onPapo) this.onPapo(m); return; }   // VOZ-NO-JOGO: sinalização de voz (2P-only). Gate por cid revertido: no 2P sem identidade AUTENTICADA de parceiro, travar (quebra reconexão) ou re-ancorar (intruso rouba) — residual baixo documentado no RELATORIO.
      if(m.from===this.MYID || m.role!=="mimico") return;
      if(this.mimicoCid && m.cid && m.cid!==this.mimicoCid) return;    // C: na festa, só aceita frame/data do cid do mímico (o relay carimba cid; role é do cliente). 2P: mimicoCid null -> sem efeito.
      if(m.type==="frame"){ this._drawFrame(m); return; }              // FESTA: quadro MJPEG do mímico -> desenha (fora do dedup)
      const pc=this.pc;                                                 // sempre o pc ATUAL (pode ter sido refeito)
      if(m.type==="data"){ if(this._dedup(m.seq)) this.onData(m.payload); return; }
      if(this.modo==="festa") return;                                   // FESTA: nada de offer/ice
      if(m.type==="offer"){ const sdp=m.sdp&&m.sdp.sdp;
        if(this._aAnswered && sdp && sdp===this._aLastOfferSdp){ this._send({type:"answer", sdp:this._aLastAnswer}); return; }   // MESMA oferta repetida: reenvia a mesma resposta (idempotente)
        this._aLastOfferSdp=sdp; this.log("adiv: OFERTA — respondendo…");
        try{ await pc.setRemoteDescription(m.sdp); const a=await pc.createAnswer(); await pc.setLocalDescription(a); this._aAnswered=true; this._aLastAnswer={type:pc.localDescription.type, sdp:pc.localDescription.sdp}; this._send({type:"answer", sdp:this._aLastAnswer}); this.log("adiv: resposta enviada");
          for(const c of this.pendingIce){ try{ await pc.addIceCandidate(c); }catch(e){} } this.pendingIce=[]; }
        catch(e){ this._aAnswered=false; this.log("erro offer:"+e.message); } return; }
      if(m.type==="ice"){ if(pc.remoteDescription){ try{ await pc.addIceCandidate(m.candidate); }catch(e){} } else this.pendingIce.push(m.candidate); }
    };
    if(this.modo!=="festa") setInterval(()=>{ const pc=this.pc; if(!pc || pc.connectionState==="connected" || this._aAnswered) return; this._send({type:"ready"}); }, 900);
    this.log("adiv pronto.");
  }
  _chromaLoop(){ if(this.role!=="adivinhador") return;
    if(this.rvid.videoWidth>0){ const w=this.rvid.videoWidth, h=this.rvid.videoHeight;
      if(this.canvas.width!==w||this.canvas.height!==h){ this.canvas.width=w; this.canvas.height=h; }
      this._fitStage(w, h);   // palco do PC acompanha o vídeo recebido -> mostra o quadro INTEIRO, sem zoom
      this._rctx.drawImage(this.rvid, 0, 0); }
    ("requestVideoFrameCallback" in this.rvid) ? this.rvid.requestVideoFrameCallback(()=>this._chromaLoop()) : requestAnimationFrame(()=>this._chromaLoop()); }

  // ---- FESTA: vídeo 1->N por MJPEG (quadros JPEG do #out pelo relay, sem SFU/WebRTC) ----
  setReceivers(n){ this.receivers = Math.max(1, (n|0) || 1); }
  _frameGapMs(){ const n=Math.max(1, this.receivers||1); const fps=Math.max(2, Math.min(12, Math.floor(55/n))); return 1000/fps; }   // N*fps <= ~55
  _pumpFrame(){
    const now = performance.now();
    if(now - (this._lastFrameAt||0) < this._frameGapMs()) return;      // fps adaptativo ao tamanho da sala
    this._lastFrameAt = now;
    const cv=this.canvas; if(!cv || !cv.width) return;
    const W=384, H=Math.max(1, Math.round(384 * cv.height / cv.width)) || 216;   // 384 de largura, mantém a razão real do #out
    this._fc2 ||= document.createElement("canvas");
    if(this._fc2.width!==W || this._fc2.height!==H){ this._fc2.width=W; this._fc2.height=H; }
    this._fx2 ||= this._fc2.getContext("2d");
    try{ this._fx2.drawImage(cv, 0, 0, W, H); }catch(_){ return; }      // copia o #out (chamado dentro do _loop, buffer WebGL válido)
    let d; try{ d=this._fc2.toDataURL("image/jpeg", 0.5); }catch(_){ return; }
    if(!d || d.length > 200000) return;                                // teto de segurança sob MAX_MSG=256KB
    this._send({ type:"frame", d, w:W, h:H });                         // relay espalha pra sala (role="mimico")
  }
  // COMPETITIVO: onde os quadros RECEBIDOS são desenhados. No 1x1/festa é o próprio #out; no competitivo
  // (mímico rotativo) o #out é WebGL (render do próprio mímico), então recebo num canvas 2D à parte (#outr)
  // — um canvas não pode ter contexto WebGL e 2D ao mesmo tempo.
  setReceiveCanvas(cv){ if(!cv) return; this._rcanvas=cv; try{ this._rctx=cv.getContext("2d"); }catch(_){} }
  // Apaga o canvas de RECEPÇÃO. Sem isto o último quadro do mímico anterior ficava pintado e voltava
  // ao palco na troca de turno (compTurnoNovo reexibe o #outr): a sala via o rosto congelado de outra
  // pessoa enquanto o mímico da vez ainda ligava a câmera. paraCam() não resolvia — ela desliga a
  // câmera de QUEM TRANSMITE; o pixel velho estava no canvas de quem RECEBE.
  limpaRecebido(){
    const rc=this._rcanvas;
    if(!rc || !this._rctx) return;
    try{ this._rctx.clearRect(0, 0, rc.width, rc.height); }catch(_){}
  }
  // COMPETITIVO: para a câmera do mímico quando o turno dele acaba (senão o vídeo congela no último quadro
  // e a luz da câmera fica acesa à toa). O _loop para (running=false); na próxima vez que mimar, toca 📷 de novo.
  paraCam(){
    // REVISÃO-UX: só STOPA trilha de fonte LOCAL (apaga a luz da webcam). Trilha REMOTA (celular via camlink)
    // parada é PERMANENTE — e nem o camlink (conectado=true) nem a cam.html ("connected") renegociam — o que
    // matava o celular-webcam depois do 1º turno do rodízio. Fonte remota: só solta o srcObject; a trilha
    // segue viva no PeerConnection e o próximo turno religa com startRemoteCam (que é re-chamável por design).
    try{ const s=this.video && this.video.srcObject;
      if(s && s.getTracks && !this._srcRemota) s.getTracks().forEach(t=>{ try{ t.stop(); }catch(_){} });
      if(this.video) this.video.srcObject=null; }catch(_){}
    this.running=false; this.streaming=false; this.source=null;
  }
  _drawFrame(m){
    const rc=this._rcanvas||this.canvas;
    if(!m || typeof m.d!=="string" || m.d.length>220000 || !this._rctx) return;   // efêmero: NÃO passa pelo _dedup. Cap do data-URL (o relay já limita a msg; defesa extra).
    if(!/^data:image\/(jpeg|jpg|png|webp);base64,/.test(m.d)) return;   // 3c-1: só raster base64 — rejeita data:image/svg (bomba/refs remotas) e qualquer esquema não-imagem. Frame legítimo é jpeg (_pumpFrame).
    const cap=(v)=>{ v=Math.round(Number(v)); return (Number.isFinite(v)&&v>=1) ? Math.min(1280,v) : 0; };   // w/h vêm do PEER (rede) e o server NÃO carimba role: um "frame" forjado com dimensão gigante estourava o canvas (OOM/crash) de quem recebe. Frame legítimo é 384 de largura -> 1280 é folga de sobra.
    const img=new Image();
    img.onload=()=>{
      if((img.naturalWidth||0)*(img.naturalHeight||0) > 4194304) return;   // 3c-1: fonte além de ~2048² = bomba de descompressão (base64 pequeno -> imagem enorme) -> descarta, não desenha (legítimo é ~384 de largura)
      const w=cap(m.w)||Math.min(1280,img.width||1), h=cap(m.h)||Math.min(1280,img.height||1);
      if(rc.width!==w || rc.height!==h){ rc.width=w; rc.height=h; }
      try{ this._fitStage(w, h); }catch(_){}
      try{ this._rctx.drawImage(img, 0, 0, w, h); }catch(_){} };
    img.src=m.d;
  }
}
