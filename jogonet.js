// jogonet.js — TIJOLO 5b: a MESMA rodada do tijolo 3, mas pela INTERNET.
// Diferenças em relação ao jogo.js (que fica intacto, só pro local):
//   - transporte WSTransport falando com o NOSSO server.js (sala por código);
//   - ICE de verdade (STUN grátis + slot de TURN) pra atravessar redes diferentes;
//   - UI de sala + link de convite (o vídeo continua P2P, como no tijolo 2).
// O cérebro (juiz + palavras) é o mesmo de sempre.
import { Pipe } from "./pipe.js";
import * as Juiz from "./juiz.js";
import { carregaPalavras, sorteia } from "./words.js";
import * as Comp from "./competitivo.js";   // MODO COMPETITIVO (tipo Gartic): motor de pontos por jogador (Fase 2b)
import { WSTransport, wsUrlSameOrigin, novaSala } from "./net.js";
// QUEM É VOCÊ: mesma identidade da tela inicial. O jogo não redefine nada disso — a lista de
// avatares e a validação vivem num lugar só, porque as duas telas gravam nas MESMAS chaves.
import { AVATARES, IDIOMAS, avNorm, avDe, avChip, meuAv, meuNomeSalvo, meuLang, ligaCartaoEu } from "./eu.js";
import { tele } from "./tele.js";   // telemetria mínima/ética do playtest (6 eventos anônimos)
import { drawQR } from "./qr.js";   // QR do convite, gerado inline (sem CDN)
import { abreCamLink } from "./camlink.js";   // câmera do celular vira a webcam do PC (sub-sala -CAM)
import { diag } from "./diag.js";   // caixa-preta do playtest (?diag=1) — local, sem rede, sem palavra/palpite
import { VozSala } from "./voz-sala.js";   // bate-papo por voz da sala INTEIRA, pelo relay (não P2P)

// ---- ICE: como os 2 navegadores se acham na internet ----
// STUN (Google) é grátis — resolve a maioria dos casos casa-com-casa. TURN é o "carteiro
// reserva" pra quando o caminho direto não passa (comum em 4G/CGNAT): o servidor gera
// credenciais de vida curta em /ice (Cloudflare). Sem chave configurada, segue só STUN.
const ICE = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};
const icePronto = (async () => {
  try {
    const r = await Promise.race([
      fetch("/ice", { cache: "no-store" }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2500)),
    ]);
    const j = await r.json();
    if (j && Array.isArray(j.iceServers) && j.iceServers.length) {
      ICE.iceServers = [...ICE.iceServers, ...j.iceServers];
      log("ICE: TURN Cloudflare ok ✅");
    } else log("ICE: sem TURN configurado — só STUN");
  } catch (e) { log("ICE: TURN indisponível (" + e.message + ") — só STUN"); }
})();

const $ = (id) => document.getElementById(id);
const logEl = $("log"); let _log = []; function log(m){ _log.push(m); if(_log.length>8)_log.shift(); logEl.textContent=_log.join("\n"); }
function status(t){ const el=$("status"); if(el.textContent!==t) el.textContent=t; }   // revisão-E: idempotente (o #status é live region; re-escrever o MESMO texto a cada 5s spammava o leitor de tela)
function setPlacar(n){ $("placar").textContent = String(n==null?"":n).slice(0,12); }   // BUG-F: coage/capa (o path 'rodada' passava placar do peer cru -> string gigante forjada estourava o layout)

// IDIOMA das palavras DESTA sala. Vem do cfg do anfitrião (o eu.js guarda só a preferência de quem
// cria). Declarado aqui em cima, e não junto do resto do cfg, porque o banco de palavras é
// carregado cedo no arranque e leria a variável antes da linha que a cria (zona morta temporal).
let compLang = "pt", _langCarregado = null;

// o cartão "quem é você" do lobby é o MESMO da tela inicial (eu.js) — aqui ele só ganha o aviso
// pra sala quando muda, pra todo mundo ver o avatar/nome novo sem recarregar
ligaCartaoEu(()=>{ try{ festaAnunciaEu(); }catch(_){} });
// o idioma escolhido na tela inicial pré-preenche a opção da partida. Fica AQUI, no arranque, e não
// dentro do festaCfgRestaura: aquele desiste cedo quando não há configuração salva, então quem
// nunca criou sala antes — justamente quem acabou de escolher o idioma — não via a escolha valer.
{ const s=$("cfgIdioma"); if(s && IDIOMAS.includes(meuLang())) s.value=meuLang(); }

// LAYOUT v2 — o MURAL da partida (a coluna direita do painel).
// Recebe só duas classes de coisa: (1) o que o servidor já entrega a TODO MUNDO — de quem é a vez,
// quem acertou, qual era a palavra; e (2) o que é do próprio jogador — o palpite que ele mandou e a
// resposta do mímico a ele. Palpite ALHEIO fica de fora de propósito: no competitivo ele só é
// entregue ao mímico (jogonet.js, ev "palpite"), e passar a transmitir pra sala inteira daria dica
// de graça — isso é mudança de REGRA, não de layout, e não se faz de carona.
const EV_MAX = 40;
function feed(txt, tipo){
  const el=$("eventos"); if(!el || !txt) return;
  el.classList.remove("hidden");
  const d=document.createElement("div");
  d.className = "ev" + (tipo ? " "+tipo : "");
  d.textContent = String(txt).slice(0,120);   // textContent, não innerHTML: nome de jogador é entrada de fora
  el.appendChild(d);
  while(el.childElementCount > EV_MAX) el.removeChild(el.firstElementChild);
  el.scrollTop = el.scrollHeight;
}
function feedLimpa(){ const el=$("eventos"); if(el){ el.textContent=""; el.classList.add("hidden"); } }
// A partida esconde onboarding (bloco de privacidade + nota técnica ocupavam ~25% da tela justo
// quando ninguém os lê) e o troféu do gamebar, que virou duplicata da coluna de jogadores.
function emJogoVisual(v){
  document.body.classList.toggle("em-jogo", !!v);
  $("btnBloq")?.classList.toggle("hidden", !v);      // 🙈 e ⓘ só fazem sentido com partida rolando
  $("btnComoJogar")?.classList.toggle("hidden", !v);
  if(!v) feedLimpa();
}
// A fileira aparece se e somente se algum botão DELA aparece — e quem decide isso é o observer, não
// uma chamada em cada lugar. Os botões são ligados e desligados em seis fluxos diferentes (2P mímico,
// 2P adivinhador, competitivo, familiar, troca de turno, pódio), e a primeira versão disto já tinha
// deixado o 2P sem 🎤 e 🔊: o código tirava o hidden do BOTÃO dentro de um pai que seguia escondido.
// MICROFONE OBRIGATÓRIO, no sentido de que o JOGO liga sozinho. A permissão já foi pedida no lobby,
// então não há motivo pra depender de a pessoa achar um botão no meio da vez dela. Só quem tentou e
// NÃO conseguiu — navegador sem suporte, permissão negada, aparelho sem microfone — cai no digitado.
// A distinção importa: "não clicou ainda" e "não tem" são coisas diferentes, e tratar as duas como
// a mesma daria caixa de digitar pra sala inteira, que é o oposto do modo.
let _micOk = null;   // null = ainda não tentamos
async function micGarante(){
  try{
    if(!vozSala.suportada()){ _micOk=false; return false; }
    if(vozSala.ligada){ _micOk=true; return true; }
    _micOk = !!(await vozSala.liga());
  }catch(_){ _micOk=false; }
  try{ vozAtualizaBotoes(); }catch(_){}
  return _micOk;
}
function semMicrofone(){ return _micOk===false; }
// A entrada do palpite depende do microfone, e o microfone resolve ASSÍNCRONO: por isso isto é uma
// função e não um trecho solto dentro do turno — quem descobre que não tem microfone depois do
// turno já ter montado precisa ver o campo aparecer mesmo assim.
function familiarAplicaEntrada(){
  if(!compFamiliar || !compAtivo) return;
  const soOuve = compPapel!=="mimico" && semMicrofone();
  const inp=$("palpite");
  if(inp){ inp.disabled=!soOuve;
    inp.placeholder = soOuve ? "sem microfone? digita aqui e Enter…" : "fale seu palpite em voz alta 🗣️"; }
  $("adivCtl")?.classList.toggle("hidden", !soOuve);
}
function utilSync(){
  const bar=$("utilBar"); if(!bar) return;
  bar.classList.toggle("hidden", ![...bar.children].some(el => !el.classList.contains("hidden")));
}
{ const bar=$("utilBar");
  if(bar){ const ob=new MutationObserver(utilSync);
    for(const el of bar.children) ob.observe(el, { attributes:true, attributeFilter:["class"] });   // só os filhos: observar a barra faria ela reagir à própria mudança
    utilSync(); } }

// LAYOUT v2 — ESCONDER E SILENCIAR alguém, localmente. Deliberadamente NÃO é "denunciar": não há
// moderação no servidor, e um ⚠️ que abre um diálogo sem backend é promessa falsa. Isto aqui é real
// e imediato — o vídeo da pessoa deixa de ser desenhado e a voz dela deixa de tocar, só pra quem
// apertou. Guardado por PID no localStorage: vale para os próximos turnos e a próxima partida.
// (Expulsar da sala é outra coisa, é poder do anfitrião, e continua na fila.)
const BLOQ_CHAVE = "gest_bloqueados";
let bloqueados = new Set();
try{ bloqueados = new Set((JSON.parse(localStorage.getItem(BLOQ_CHAVE) || "[]") || []).map(String).slice(0,200)); }catch(_){}
function bloqSalva(){ try{ localStorage.setItem(BLOQ_CHAVE, JSON.stringify([...bloqueados])); }catch(_){} }
function bloqueadoAgora(){ return !!compMimicoPid && bloqueados.has(String(compMimicoPid)); }
function bloqAplica(){
  const on = bloqueadoAgora();
  $("stageTampa")?.classList.toggle("hidden", !on);
  $("btnBloq")?.classList.toggle("on", on);
  try{ vozSala.silencia(compMimicoCid, on); }catch(_){}
}
$("btnBloq")?.addEventListener("click", ()=>{
  if(!compMimicoPid){ status("dá pra esconder alguém quando ela estiver no palco."); return; }
  const pid=String(compMimicoPid);
  if(bloqueados.has(pid)) return;   // já escondido: quem desfaz é o botão da tampa
  if(!confirm("Esconder o vídeo e silenciar esta pessoa? Vale só pra você, e dá pra desfazer no botão da tampa.")) return;
  bloqueados.add(pid); bloqSalva(); bloqAplica();
  feed("🙈 você escondeu esta pessoa — só pra você", "sist");
});
$("btnDesbloq")?.addEventListener("click", ()=>{
  if(compMimicoPid) bloqueados.delete(String(compMimicoPid));
  bloqSalva(); bloqAplica();
});
$("btnComoJogar")?.addEventListener("click", ()=>abreComoFunciona());

let pipe=null, role=null;
// mímico
let palavras=[], palavrasAtivas=[], atual=null, rid=0;
let errosRodada=[];   // G3: palpites errados da rodada ({g,n}) — pra o balão de zoeira e o top-3 na revelação
// adivinhador
let lastRid=-1;
let lastPeers=0;   // D1: pra tocar o som de "entrou" só quando o 2º entra
let _jaConectou=false;   // I2: 1ª conexão x RE-conexão (pra mostrar "✅ de volta!" só ao recuperar)
let _teveMimico=false;   // revisão-J: já houve mímico na sala? (distingue "sala vazia/código errado" de "mímico caiu")
let _aguardandoAmigo=false;   // P1: mímico com câmera pronta mas SOZINHO -> espera o adivinhador entrar antes de começar a rodada
let _wake=null;   // 197: Wake Lock — mantém a tela acesa enquanto joga (senão o celular apaga e a câmera cai no meio da rodada)
async function manterTelaAcesa(){ try{ if("wakeLock" in navigator && document.visibilityState==="visible" && !_wake) _wake=await navigator.wakeLock.request("screen"); }catch(_){ _wake=null; } }
// O guard era só `role` — a variável do motor 2P, que fica NULL a partida inteira no competitivo/festa.
// Como o pedido do lock também só existia em beMimico/beAdivinhador (2P), o modo que virou o padrão do
// "Criar uma sala" jogava SEM proteção nenhuma: o celular do mímico apagava a tela no meio da mímica,
// o requestAnimationFrame morria junto e a sala encarava o quadro congelado até o turno estourar.
// O item 197 do FILA_NOITE4 já tinha corrigido isso — mas só no 2P.
document.addEventListener("visibilitychange", ()=>{ if(document.visibilityState==="visible" && (role || compAtivo)){ _wake=null; manterTelaAcesa(); } });   // re-pede ao voltar do background (o lock some sozinho)
// UX-13: teclado do celular aberto -> encolhe o palco (senão o teclado cobria a mímica NA HORA de digitar o palpite).
// iOS: o layout não muda, mas o visualViewport encolhe -> classe no body faz o palco caber. Android redimensiona o
// layout sozinho; lá o scrollIntoView do foco resolve. Nada disso roda no desktop (delta ~0).
if(window.visualViewport){
  const vv=window.visualViewport;
  vv.addEventListener("resize", ()=>{
    // REVISÃO-UX: pinch-zoom também encolhe o visualViewport — sem o gate de scale, ampliar o vídeo do mímico
    // disparava "kb-aberta" com o teclado FECHADO (palco caía pra 32svh). scale ~1 = viewport real, não zoom.
    const kb=(vv.scale||1) < 1.05 && (window.innerHeight - vv.height) > 140;
    document.body.classList.toggle("kb-aberta", kb);
    if(kb){ try{ const p=$("palpite"); if(p && document.activeElement===p) p.scrollIntoView({block:"center"}); }catch(_){} }
  });
}
document.addEventListener("focusin",(e)=>{ if(e.target && e.target.id==="palpite" && window.innerWidth<=700)
  setTimeout(()=>{ try{ e.target.scrollIntoView({block:"center"}); }catch(_){} }, 250); });   // UX-13: palpite visível ao focar (SÓ tela estreita — no desktop o scroll re-centralizava a página à toa)
// A6 (medição): cronômetro do ciclo palpite→veredicto (mede a latência real do canal de jogo)
let ultimoPalpiteT=0, cicloPalpiteMs=null;

// ---------- PARTIDA (Dia 2/3): 3 rodadas de 75s com rodízio de papéis ----------
// O estado da partida vive em sessionStorage (sobrevive ao reload do rodízio; o hash é SÓ a sala).
const RODADAS_MAX = 3, PULOS_MAX = 2;
const LUZ_MIN = 0.22;   // brilho médio (0..1) abaixo disso = "tá escuro" (heurístico, ajustável no playtest)
const TIMER_S = (()=>{ const m=/[?&]t=(\d+)/.exec(location.search); return m? Math.max(5,+m[1]) : 75; })(); // ?t=8 só p/ teste
const EH_FESTA = /[?&]f=1(?:&|$)/.test(location.search);   // FESTA: modo festa liga com ?f=1 (2P usa ?g=1 — não colidem).
const EH_COMP  = /[?&]cp=1(?:&|$)/.test(location.search);  // COMPETITIVO (tipo Gartic): liga com ?cp=1 — reusa o lobby/vídeo da festa, mas com placar por jogador.
// FAMILIAR: ?fm=1. Precisa de flag PRÓPRIA na URL (e não só do cfg que viaja no "start") porque o
// lobby dele é diferente ANTES de começar: microfone obrigatório, e a configuração é por pontos.
const EH_FAMILIAR = /[?&]fm=1(?:&|$)/.test(location.search);
let festaAtiva = EH_FESTA || EH_COMP;   // vira true quando o host cria festa/competitivo (o link já nasce assim); novoPipe lê isto. 2P: sempre false = "duo".
let match=null;                          // {sala, rodada, total, porRodada[], role, ts}
let rodando=false, tempoS=0, timerId=null, placarRodada=0, pulos=PULOS_MAX;
let fimAck=false, fimVisto=-1, fimEm=0, vivoEm=0, advWatchdog=null;   // ack do fim de rodada / dedup / relógio / watchdog (advWatchdog: id do watchdog do adivinhador — BUG-E: limpar no pódio)

function loadMatch(sala){ try{ const m=JSON.parse(sessionStorage.getItem("gest_match")||"null");
  if(m && m.sala===sala && m.rodada>=1 && m.rodada<=RODADAS_MAX
     && (!m.ts || Date.now()-m.ts < 30*60*1000)) return m; }catch(_){} return null; }   // partida órfã >30min não ressuscita
function saveMatch(m){ try{ m.ts=Date.now(); sessionStorage.setItem("gest_match", JSON.stringify(m)); }catch(_){} }
function clearMatch(){ try{ sessionStorage.removeItem("gest_match"); }catch(_){} }

function espera(ms){ return new Promise(r=>setTimeout(r, ms)); }
let _ovHideT=null;
function ovShow(big, sub, comRevanche, anim){ const b=$("ovBig"), ov=$("ov");
  if(_ovHideT){ clearTimeout(_ovHideT); _ovHideT=null; } ov.style.opacity=""; ov.style.transition="";   // C8: cancela fade-out pendente
  b.textContent=big; $("ovSub").textContent=sub||"";
  $("btnRevanche").classList.toggle("hidden", !comRevanche);
  $("btnEncerra").classList.add("hidden");   // só o impasse de fim de rodada (A4) mostra este
  { const bc=$("btnComecar"); if(bc) bc.classList.add("hidden"); }   // A1: só a tela de pré-rodada mostra este
  { const sh=$("btnShare"); if(sh) sh.classList.add("hidden"); }   // F2: só o pódio mostra o compartilhar
  { const bs=$("btnSair"); if(bs) bs.classList.add("hidden"); }    // UX-22: só o pódio mostra o sair
  b.className="ov-big"; if(anim){ void b.offsetWidth; b.classList.add("anim-"+anim); }   // C1: reinicia a animação a cada troca (pop/slam/stamp)
  const pb=$("podioBars"); if(pb) pb.classList.add("hidden");   // C2: barras do pódio só aparecem no podio()
  ov.classList.remove("hidden"); }
function ovHide(){ const ov=$("ov");   // C8: fade-out curto (150ms) em vez de sumir seco; reduced-motion = instantâneo
  if(document.body.classList.contains("sem-anim")){ ov.classList.add("hidden"); return; }
  ov.style.transition="opacity .15s ease"; ov.style.opacity="0";
  _ovHideT=setTimeout(()=>{ ov.classList.add("hidden"); ov.style.opacity=""; ov.style.transition=""; _ovHideT=null; }, 155); }
let tempoMax=0;   // C4: pico de segundos visto na rodada = "cheio" do anel (funciona no mímico e no adivinhador)
function setTempo(s){ s=Number(s); if(!Number.isFinite(s)) s=0;   // revisão bloco C: s ruim do peer não vira NaN no anel
  const el=$("tempo"); el.classList.remove("hidden");
  tempoMax=Math.max(tempoMax, s);
  const pct = tempoMax>0 ? Math.max(0, Math.min(100, (s/tempoMax)*100)) : 0;
  el.style.setProperty("--p", pct.toFixed(1));                 // C4: anel drena com o tempo
  const v=$("tval"); if(v) v.textContent=Math.max(0,s); else el.textContent=Math.max(0,s);
  const urg = s<=10 && s>0;
  el.classList.toggle("urg", urg);
  // LAYOUT v2: a FAIXA é quem manda agora — mesma conta do anel, 12px de altura em vez de 58 dentro
  // de uma barra de 157. O anel continua ali, pequeno, pra quem quiser o número exato.
  const bar=$("tempoBarra");
  if(bar){ bar.classList.remove("hidden"); bar.classList.toggle("urg", urg);
    const f=$("tempoFill"); if(f) f.style.transform="scaleX("+(pct/100).toFixed(3)+")"; } }
function setRodada(n){ $("rodPill").classList.remove("hidden"); $("rodN").textContent=n; }
// B7: tela de carregamento com marca (mascote 🎭 + frase rotativa) enquanto câmera/detector sobem
const FRASES_LOAD = ["aquecendo as máscaras…","afinando a mímica…","acordando o detector…","montando o palco…","alongando os músculos…","ensaiando pra plateia…"];
// H5: categoria com PESO na contagem — emoji por categoria (mesmos do seletor de baralho)
const CAT_EMOJI = { "Animal":"🐒", "Ação":"🏃", "Profissão":"👷", "Comida":"🍕", "Esporte":"⚽", "Personagem":"🎭", "Objeto":"📦" };
function catLabel(cat){ return (CAT_EMOJI[cat]||"🎲")+" "+String(cat||"").toUpperCase()+"!"; }
// C5: feedback do palpite com personalidade
const pick = (a)=> a[(Math.random()*a.length)|0];
const FB_OK  = ["🎉 ISSO!","🏆 BOA!","✅ ACERTOU!","🙌 É ISSO!","🔥 MANDOU BEM!"];
const FB_NO  = ["? quase!","? por pouco!","? não é isso…","? tenta outra!","? frio…","? hmm, não…"];
// G3: balão de quadrinho do palpite ERRADO na tela do mímico (o adivinhador já vê o próprio palpite no feedback).
let _zoeiraT=null;
function mostraZoeira(txt, quase){
  const z=$("zoeira"), t=$("zoeiraTxt"); if(!z||!t) return;
  t.textContent = (quase?"QUAAASE! ":"") + String(txt||"").slice(0,40).toUpperCase();   // textContent = sem XSS (o texto vem do peer)
  z.classList.toggle("quase", !!quase);
  z.classList.remove("hidden","go"); void z.offsetWidth; z.classList.add("go");
  if(_zoeiraT) clearTimeout(_zoeiraT);
  _zoeiraT=setTimeout(()=>{ z.classList.add("hidden"); z.classList.remove("go"); _zoeiraT=null; }, 1900);
}
// "quase" = semelhança LOCAL (não toca juiz.js): normaliza sem acento/espaço e mede distância de edição.
function _norm(s){ return String(s||"").slice(0,64).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]/g,""); }  // revisão-G: cap de 64 antes do Levenshtein (o guess vem do peer — evita mini-DoS de CPU com palpite gigante)
function _lev(a,b){ const m=a.length,n=b.length; if(!m)return n; if(!n)return m;
  let prev=Array.from({length:n+1},(_,i)=>i), cur=new Array(n+1);
  for(let i=1;i<=m;i++){ cur[0]=i; for(let j=1;j<=n;j++){ const c=a[i-1]===b[j-1]?0:1;
    cur[j]=Math.min(prev[j]+1, cur[j-1]+1, prev[j-1]+c); } const tmp=prev; prev=cur; cur=tmp; }
  return prev[n]; }
function ehQuase(guess, alvo){ const g=_norm(guess), a=_norm(alvo); if(!g||!a||g===a) return false;
  if(a.includes(g)||g.includes(a)) return g.length>=Math.max(3, a.length-2);   // prefixo / quase-inteiro
  return _lev(g,a)<=2 && Math.max(g.length,a.length)>=4;                        // 1-2 letras de diferença
}
// H3: termômetro quente/frio — score de similaridade (0..1) do palpite com o alvo (reusa _lev/_norm; não toca juiz.js).
function simScore(guess, alvo){ const g=_norm(guess), a=_norm(alvo); if(!g||!a) return 0; if(g===a) return 1;
  const maxl=Math.max(g.length,a.length); let s = maxl ? 1 - _lev(g,a)/maxl : 0;
  if(a.includes(g)||g.includes(a)) s=Math.max(s, 0.62);   // prefixo/contido = pelo menos morno-quente
  return Math.max(0, Math.min(1, s)); }
let termoMax=0;   // maior similaridade vista na palavra ATUAL — o termômetro só SOBE; reseta a cada palavra
function mostraTermo(score){
  const t=$("termo"); if(!t) return; score=Math.max(0, Math.min(1, Number(score)||0));
  let emoji, lab, fill, quente=false;   // níveis grosseiros: dá direção sem entregar a palavra
  if(score<0.3){ emoji="🥶"; lab="frio"; fill=20; }
  else if(score<0.55){ emoji="😐"; lab="morno"; fill=50; }
  else if(score<0.8){ emoji="🔥"; lab="quente!"; fill=78; quente=true; }
  else { emoji="🔥🔥"; lab="quentíssimo!"; fill=100; quente=true; }
  $("termoEmoji").textContent=emoji; $("termoLab").textContent=lab;
  $("termoFill").style.width=fill+"%"; t.classList.toggle("quente", quente); t.classList.remove("hidden");
}
function resetTermo(){ termoMax=0; const t=$("termo"); if(t) t.classList.add("hidden"); }
// registra o palpite errado da rodada (dedup por texto, com contagem) — vira o top-3 na revelação
function registraErro(g){ const s=String(g||"").slice(0,24).trim(); if(!s) return;
  const e=errosRodada.find(x=>x.g.toLowerCase()===s.toLowerCase());
  if(e) e.n++; else if(errosRodada.length<40) errosRodada.push({g:s, n:1}); }
function topErros(){ return [...errosRodada].sort((a,b)=>b.n-a.n).slice(0,3).map(x=>x.g); }
// sufixo "🤪 tentaram: a, b, c" pra revelação (usado nos 2 lados; vai pro #ovSub via textContent = seguro)
function subZoeira(erros){ const e=(Array.isArray(erros)?erros:[]).slice(0,3).map(s=>String(s||"").slice(0,16)).filter(Boolean);
  return e.length ? "  ·  🤪 tentaram: "+e.join(", ") : ""; }
window.__zoeira = mostraZoeira; window.__ehQuase = ehQuase; window.__freeze = freezeFrame;
window.__termo = mostraTermo; window.__sim = simScore; window.__celebra = celebraAcerto;
window.__rapida = { reg:registraRapida, ler:lerRapida };   // debug/teste (como __desenhaCard/__guess)
// H1: reações-relâmpago — o adivinhador manda um emoji que ESTOURA flutuando na tela do mímico (e na dele).
const REACOES = ["😂","🔥","👏","😱","🎉"];   // whitelist: NUNCA renderiza string arbitrária do peer
function soltaReacao(emoji){
  if(!REACOES.includes(emoji)) return;                        // só emoji conhecido (anti-XSS/lixo do peer)
  const layer=$("reacFloat"); if(!layer) return;
  if(layer.childElementCount>=14) return;                     // cap anti-flood: no máx 14 bolhas simultâneas
  const b=document.createElement("span"); b.className="reac-bolha"; b.textContent=emoji;
  b.style.left=(8+Math.random()*74)+"%";                      // posição horizontal aleatória
  layer.appendChild(b);
  b.addEventListener("animationend", ()=>b.remove());
  setTimeout(()=>{ if(b.isConnected) b.remove(); }, 2000);    // limpeza de reserva (se animationend não vier)
}
let _lastReac=0, _lastReacIn=0;
function mandaReacao(emoji, btn){
  const now=Date.now();
  if(now-_lastReac < 400) return;                             // throttle anti-spam no ENVIO (~1 a cada 400ms)
  _lastReac=now;
  soltaReacao(emoji);                                          // mostra local (o adivinhador vê a própria reação)
  if(pipe) pipe.sendData({t:"reacao", e:emoji});
  if(btn){ btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); }
}
window.__reacao = soltaReacao;   // debug/teste
let _loadTimer=null;
function loadingShow(){ const el=$("carregando"); if(!el) return; let i=0; const fr=$("crFrase");
  if(fr) fr.textContent=FRASES_LOAD[0]; el.classList.remove("hidden");
  if(_loadTimer) clearInterval(_loadTimer);
  _loadTimer=setInterval(()=>{ i=(i+1)%FRASES_LOAD.length; if(fr){ fr.style.opacity=0;
    setTimeout(()=>{ fr.textContent=FRASES_LOAD[i]; fr.style.opacity=1; }, 200); } }, 1700); }
function loadingHide(){ const el=$("carregando"); if(el) el.classList.add("hidden");
  if(_loadTimer){ clearInterval(_loadTimer); _loadTimer=null; } }
// iOS só deixa criar/retomar áudio DENTRO de um gesto — chama isto nos cliques/teclas (revisão)
function armaSom(){ try{ beep.ac ||= new (window.AudioContext||window.webkitAudioContext)(); beep.ac.resume(); }catch(_){} }
function beep(f,d){ try{ if(localStorage.getItem("gest_mute")==="1") return;   // respeita o mudo do chrome.js
  const ac=(beep.ac ||= new (window.AudioContext||window.webkitAudioContext)());
  if(ac.state==="suspended") ac.resume();
  const o=ac.createOscillator(), g=ac.createGain(); o.frequency.value=f; o.connect(g); g.connect(ac.destination);
  g.gain.setValueAtTime(0.10, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime+d);
  o.start(); o.stop(ac.currentTime+d); }catch(_){} }

// D1: PALETA SONORA — sons sintetizados com identidade (Web Audio, sem arquivo), reusa o AudioContext do beep
// e respeita o mudo do chrome.js. Cada som é um envelope curto; nada trava o jogo (tudo em try).
function _ac(){ try{ beep.ac ||= new (window.AudioContext||window.webkitAudioContext)(); if(beep.ac.state==="suspended") beep.ac.resume(); return beep.ac; }catch(_){ return null; } }
function _nota(ac, freq, t0, dur, o){ o=o||{}; try{
  const osc=ac.createOscillator(), g=ac.createGain(); osc.type=o.type||"triangle";
  osc.frequency.setValueAtTime(freq, t0); if(o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t0+dur);
  g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(o.vol||0.12, t0+0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0+dur);
  osc.connect(g); g.connect(ac.destination); osc.start(t0); osc.stop(t0+dur+0.03);
}catch(_){} }
// D3: vibração nos momentos-chave. Só onde existe; respeita o MUDO 🔊 (haptic é parte do "quieto")
// E o reduced-motion (vibração é movimento físico — quem pediu menos movimento não quer buzz).
function vibra(pat){ try{
  if(typeof navigator.vibrate!=="function") return;
  if(localStorage.getItem("gest_mute")==="1") return;
  if(document.body.classList.contains("sem-anim") || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  navigator.vibrate(pat);
}catch(_){} }
const Som = {
  contagem(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; _nota(ac,620,ac.currentTime,0.09,{type:"triangle",vol:0.10}); },
  valendo(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; _nota(ac,660,t,0.11,{vol:0.13}); _nota(ac,990,t+0.10,0.18,{vol:0.14}); },
  tique(s){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const f=520+(10-Math.max(0,Math.min(10,s)))*45; _nota(ac,f,ac.currentTime,0.05,{type:"square",vol:0.07}); },   // acelera: sobe de tom perto do fim
  acerto(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; [523,659,784,1046].forEach((f,i)=>_nota(ac,f,t+i*0.075,0.15,{vol:0.12})); },   // arpejo triunfante
  erro(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; _nota(ac,300,t,0.17,{type:"sawtooth",vol:0.09,slideTo:180}); _nota(ac,205,t+0.13,0.20,{type:"sawtooth",vol:0.08,slideTo:130}); },   // "wah-wah" cômico
  entrou(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; _nota(ac,440,t,0.11,{type:"sine",vol:0.11}); _nota(ac,660,t+0.10,0.16,{type:"sine",vol:0.12}); },   // bloop amigável
  revela(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; _nota(ac,392,ac.currentTime,0.28,{type:"triangle",vol:0.11,slideTo:294}); },   // "tempo!" suave
  podio(){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; [523,659,784,1046,1319].forEach((f,i)=>_nota(ac,f,t+i*0.10,0.22,{vol:0.12})); },   // fanfarra
  combo(n){ const ac=_ac(); if(!ac||localStorage.getItem("gest_mute")==="1")return; const t=ac.currentTime; const base=440+Math.min(n,7)*70; [0,1,2].forEach(i=>_nota(ac, base*Math.pow(1.26,i), t+i*0.06, 0.13, {vol:0.11})); },   // H4: arpejo que SOBE de tom com o combo
};

// ---------- SALA ----------
const roomInput = $("sala");
function normSala(v){ return (v||"").trim().toUpperCase().replace(/[^A-Z0-9-]/g,"").slice(0,24); }
function initRoom(){
  let code = normSala((location.hash||"").replace(/^#/,""));
  if(!code) code = novaSala();
  roomInput.value = code; location.hash = code;
}
initRoom();
roomInput.addEventListener("input", ()=>{ const v=normSala(roomInput.value); roomInput.value=v; if(v) location.hash=v;
  if($("invite") && !$("invite").classList.contains("hidden")) mostraConvite(); });   // QR acompanha a sala editada (revisão bloco A)
// link do CONVITE = quem abrir entra DIRETO como adivinhador (?g=1). O criador (sem ?g=1) é o mímico.
function inviteUrl(){ return location.origin + location.pathname + "?g=1#" + normSala(roomInput.value); }
// J2: no celular (Web Share), o botão vira "Enviar convite" e abre o share nativo (WhatsApp etc.);
// sem navigator.share (desktop), continua sendo "Copiar convite". Um botão que faz o certo em cada lugar.
const TEM_SHARE = typeof navigator!=="undefined" && typeof navigator.share==="function";
const ROT_CONVITE = TEM_SHARE ? "📲 Enviar convite" : "📋 Copiar convite";
if(TEM_SHARE) $("btnCopiar").textContent = ROT_CONVITE;
$("btnCopiar").onclick = async ()=>{
  const url = inviteUrl();
  if(TEM_SHARE){
    try{ await navigator.share({ title:"GESTICULA!", text:"Bora jogar mímica comigo? 🎭 Entra na minha sala:", url }); return; }
    catch(e){ if(e && e.name==="AbortError") return;   // revisão-J: cancelou o share -> NÃO copia silenciosamente
             /* outro erro (share indisponível) -> cai pro copiar abaixo */ }
  }
  try{ await navigator.clipboard.writeText(url); $("btnCopiar").textContent="✅ link copiado!"; setTimeout(()=>$("btnCopiar").textContent=ROT_CONVITE,1600); }
  catch(_){ window.prompt("Copie o link do convite e mande pro amigo:", url); }
};
// J1: copiar SÓ o código (pra ditar por voz / mandar só o código, sem o link inteiro)
$("btnCopiaCod").onclick = async ()=>{
  const cod = normSala(roomInput.value);
  try{ await navigator.clipboard.writeText(cod); $("btnCopiaCod").textContent="✅ código copiado!"; setTimeout(()=>$("btnCopiaCod").textContent="🔢 Copiar só o código",1600); }
  catch(_){ window.prompt("Copie o código da sala e mande pro amigo:", cod); }
};
// desenha o QR do convite no #qr (some sozinho se algo falhar — o link copiado é o plano B)
function mostraConvite(){ try{ drawQR($("qr"), inviteUrl(), {moduleSize:6, dark:"#2e3a4e", light:"#fff6e9"});
  $("invite").classList.remove("hidden"); }catch(e){ log("QR falhou: "+e.message); } }

function novoPipe(handlers, sig){
  const room = normSala(roomInput.value);
  pipe = new Pipe({ canvas:$("out"), video:$("vid"), rvid:$("rvid"),
    signal: sig || new WSTransport(wsUrlSameOrigin(), room, { log, hostTok: souHost ? meuHostTok() : null }), ice: ICE, modo: festaAtiva ? "festa" : "duo",   // FESTA: reusa o festaSig (1 conexão/aba)
    onStatus:status, log, onData:handlers,
    onConnected:(r)=>{ log(r+" CONECTADO ✅");   // I2: 1ª vez = fluxo normal; RE-conexão = confirma "de volta"
      if(_jaConectou){ status("✅ de volta! conexão recuperada — o placar continua");
        setTimeout(()=>{ if(rodando===true) status(role==="mimico" ? "ATUE! ⏱️" : "🔍 adivinha o que ele está fazendo"); }, 2500); }
      _jaConectou=true; } });
  pipe.onPapo = papoRecebe;   // VOZ NO JOGO: recebe a sinalização da voz pelo mesmo relay
  // I3: se o WS demora a abrir (servidor do Render "dormindo"), avisa em vez de tela morta.
  // O 1º "sys" do servidor = WS conectado -> tira o aviso e restaura o status que estava.
  let _wsOk=false, _statusPre=null;
  const acordaTimer=setTimeout(()=>{ if(!_wsOk){ _statusPre=$("status").textContent;
    status("🔌 acordando o servidor… na 1ª vez pode levar ~30s — segura aí que já vai"); } }, 3000);
  // revisão-I: se em 60s ainda não conectou, o "acordando ~30s" vira mentira -> troca por um aviso de falha.
  const acordaFail=setTimeout(()=>{ if(!_wsOk) status("😕 não consegui falar com o servidor — confere a internet e recarregue a página"); }, 60000);
  pipe.sig.onsys = (m)=>{
    onSysHostAuth(m, pipe.sig);   // BUG-seq: host-auth também no jogo (festa/2P) — re-reivindica/re-ancora na reconexão DURANTE a partida
    if(!_wsOk){ _wsOk=true; clearTimeout(acordaTimer); clearTimeout(acordaFail);
      if(_statusPre!=null){ status(_statusPre); _statusPre=null; } }
    if(m.error){ log("sala: "+m.error);
      if(/cheia|cheio|lotad/i.test(m.error)) mostraSalaCheia(m.error);   // G7: sala/servidor cheio -> card com saída
      else status("⚠️ "+m.error); }
    else if(typeof m.peers==="number"){
      if(m.peers>=2) _teveMimico=true;   // revisão-J: houve mímico na sala
      if(m.peers>=2 && lastPeers<2){ Som.entrou();   // D1: som quando o amigo chega
        $("salaCheiaCard")?.classList.add("hidden");   // J5: o mímico chegou -> tira o card "cadê o mímico"
        $("invite")?.classList.add("hidden");   // B2: o amigo ENTROU -> o convite não é mais necessário, libera a tela
        if(role==="mimico" && match && match.rodada===1 && !_aguardandoAmigo && !camLigada && rodando!==true)
          status("🙌 seu amigo entrou! toque 📷 Câmera pra começar.");   // B4: próximo passo claro (só na largada; no rodízio quem fala é a tela Começar)
        // I5: amigo entrou no meio -> manda o estado NA HORA (categoria+placar+tempo+rodada) em vez de esperar
        // o re-anúncio de 2s. rodadaMsg já leva `s:tempoS`; vai pelo WS (instantâneo) além do canal P2P.
        if(role==="mimico" && atual && rodando===true) try{ pipe.sendData(rodadaMsg()); }catch(_){}
      }
      lastPeers=m.peers; $("peers").textContent=m.peers; log("na sala agora: "+m.peers);
      if(pipe && pipe.modo==="festa" && role==="mimico") pipe.setReceivers(m.peers-1);   // FESTA: fps do vídeo adapta ao nº de adivinhadores
      if(m.peers>=2 && _aguardandoAmigo && role==="mimico"){ _aguardandoAmigo=false; iniciaRodada(); } }   // P1: o amigo entrou -> começa agora
  };
  // trava a edição da sala depois que escolheu o papel
  roomInput.disabled = true; $("salaSet").classList.add("locked");
}

// COMO FUNCIONA: reabre o painel "Como jogar" (o MESMO do botão "?", montado no chrome.js) automaticamente
// ao ENTRAR no jogo. O jogador fecha no "Bora jogar!"/✕. Reusa a UI pronta -> nada de estilo novo.
function abreComoFunciona(){ const a=$("ajuda"); if(!a) return; a.classList.remove("hidden"); const f=$("ajudaOk")||$("ajudaX"); if(f) try{ f.focus(); }catch(_){} }

// ===================== MÍMICO =====================
async function beMimico(auto){
  if(role) return; role="mimico";                    // re-entrância: 2 cliques na janela do await = 2 pipes (revisão)
  manterTelaAcesa();                                  // 197: tela acesa (mímico no celular não pode apagar no meio da mímica)
  $("lobby").classList.add("hidden");                // G1: sai do menu (se veio por rodízio/atalho o menu já estava oculto)
  $("rolePick").classList.add("hidden");             // esconde a escolha JÁ (antes do await): sem flash de "escolha o papel"
  if(!festaAtiva) $("salaSet").classList.remove("hidden");           // G1: o host precisa ver o código + convite (na festa o lobby já cuidou)
  document.querySelector(".stage")?.classList.remove("hidden");   // G1: devolve o palco (o menu o havia escondido)
  if(!festaAtiva) mostraConvite();                                   // o criador é o mímico -> mostra o QR/convite (festa: o convite é do lobby, ?f=1)
  await icePronto;                                   // TURN pronto (ou timeout) antes de criar a conexão
  $("mimicoCtl").classList.remove("hidden");
  $("btnCel")?.classList.remove("hidden");   // 2P: quem mimica é quem pode precisar do celular como webcam
  $("gamebar").classList.remove("hidden");   // ORG: o slot "sua palavra —" NÃO aparece mais vazio antes da partida — é revelado no mostraPalavra (quando há palavra de verdade)
  $("cenaCtl").classList.remove("hidden");   // Opção A: o MÍMICO escolhe o cenário (ele que cola no vídeo)
  $("privCam").classList.remove("hidden");   // priming: dobra o aceite do prompt de câmera
  if(!match){ match={sala:normSala(roomInput.value), rodada:1, total:0, porRodada:[], role:"mimico"}; saveMatch(match); }
  setRodada(match.rodada); setPlacar(match.total);
  if(match.rodada===1) abreComoFunciona();   // COMO FUNCIONA: explicação leve ao ENTRAR no jogo (só na rodada 1 -> não repete a cada rodada do rodízio)
  novoPipe(onDataMimico, festaAtiva ? festaSig : undefined);
  papoMostraBotao();   // VOZ NO JOGO: 🔊 falar (Parte 1: testando; no jogo o mímico normalmente não fala)
  // K5: se o banco não carregar (internet oscilando), NÃO trava com erro cru — mostra card gentil e
  // espera o "tentar de novo"; o setup só segue quando as palavras chegam (fetch é no-store, sempre novo).
  palavras = null;
  while(!palavras){
    try{ palavras = await carregaPalavras(compLang); _langCarregado=compLang; log("banco: "+palavras.length+" palavras ("+compLang+")"); }
    catch(e){ await mostraPalavraErro(e); }
  }
  aplicaBaralho(localStorage.getItem("gest_baralho")||"tudo");   // F3: restaura o baralho escolhido
  { const sel=$("baralho"); if(sel) sel.onchange=()=>{ const k=aplicaBaralho(sel.value); tele("baralho"); status("🎴 baralho: "+BARALHOS[k]+" — vale a partir da próxima palavra"); }; }
  setInterval(()=> { if(atual && rodando===true) pipe.sendData(rodadaMsg()); }, 2000);   // re-anuncia p/ quem entrar depois
  status("🎭 Rodada "+match.rodada+" de "+RODADAS_MAX+" — você é o MÍMICO. Clique 📷 Câmera: 3, 2, 1 e valendo! "+(match.rodada===1?"Mande o convite pro amigo.":""));
  await pipe.beMimico();
  if(auto){
    const usaCel=(()=>{ try{ return sessionStorage.getItem("gest_camcel")==="1"; }catch(_){ return false; } })();
    if(usaCel){   // esse PC usava o celular como webcam -> reconecta o celular (senão caía na câmera local e no card "só abre em https")
      status("📱 reconectando seu celular…"); abreCelular(true);
      _celTimer=setTimeout(async ()=>{   // rede de segurança: se o celular não voltar, oferece a câmera local
        if(camLigada) return; loadingShow(); const ok=await pipe.startCam(); loadingHide();
        if(ok){ tele("camera_ok"); telaComecar(); } else { status("📷 aperta 📱 Celular pra reconectar (ou 📷 Câmera) — rodada "+match.rodada); } }, 8000);
    } else {
      loadingShow(); const ok=await pipe.startCam(); loadingHide();   // rodízio: retoma sozinho (permissão já dada); esconde SEMPRE ao resolver
      if(ok){ tele("camera_ok"); telaComecar(); } else { tele("camera_negada"); status("📷 aperta Câmera pra começar a rodada "+match.rodada); }
    }
  }
}
function rodadaMsg(){ return { t:"rodada", rid, categoria:atual.categoria, dif:atual.dif,
  placar: match.total+placarRodada, rodada: match.rodada, s: tempoS }; }
function mostraPalavra(){
  $("mimicoWord").classList.remove("hidden");   // ORG: revela o slot da palavra só agora (quando existe palavra), não antes da partida
  $("palavra").textContent = atual.palavra;
  $("catM").textContent = "("+atual.categoria + (atual.dif?(" · "+atual.dif):"")+")";
  setPlacar(match.total+placarRodada);
  pipe.sendData(rodadaMsg());
}
// F3: baralhos temáticos — camada de FILTRO sobre o banco (NÃO toca words.js/data). O mímico escolhe
// categoria/dificuldade; sorteia() passa a puxar do subset ativo. Cai pra "tudo" se o subset é pequeno demais.
const BARALHOS = { tudo:"tudo", "dif:F":"fácil", "dif:M":"médio", "dif:D":"difícil",
  "cat:Animal":"animais", "cat:Ação":"ações", "cat:Profissão":"profissões", "cat:Comida":"comidas",
  "cat:Esporte":"esportes", "cat:Personagem":"personagens", "cat:Objeto":"objetos" };
function aplicaBaralho(key){
  key = BARALHOS[key] ? key : "tudo";
  let sub = palavras;
  if(key.startsWith("dif:")){ const d=key.slice(4); sub = palavras.filter(p=>p.dif===d); }
  else if(key.startsWith("cat:")){ const c=key.slice(4); sub = palavras.filter(p=>p.categoria===c); }
  palavrasAtivas = (sub && sub.length>=3) ? sub : palavras;   // subset pequeno demais -> tudo (nunca trava a partida)
  try{ localStorage.setItem("gest_baralho", key); }catch(_){}
  const sel=$("baralho"); if(sel && sel.value!==key) sel.value=key;
  return key;
}
function proximaPalavra(){ resetTermo(); atual = sorteia(palavrasAtivas, atual && atual.palavra); rid++; mostraPalavra(); }   // H3: palavra nova = termômetro zera

// A1/A2 RITMO: no rodízio (rodadas 2+) NÃO começa sozinho. Mostra placar + de quem é a vez e
// espera o mímico tocar "Começar" (dá controle + deixa claro que os papéis trocaram).
function telaComecar(){
  loadingHide();
  ovShow("Rodada "+match.rodada+" de "+RODADAS_MAX,
    (match.total>0 ? ("já são "+match.total+" acerto"+(match.total===1?"":"s")+" · ") : "")+"agora VOCÊ é o mímico 🎭",
    false, null);   // sem anim: é tela de espera, não um "momento"
  const bc=$("btnComecar"); if(!bc){ iniciaRodada(); return; }   // sem o botão (HTML antigo) não trava: começa direto
  bc.classList.remove("hidden");
  bc.onclick=()=>{ armaSom(); bc.classList.add("hidden"); $("ov").classList.add("hidden"); iniciaRodada(); };
}
// começa a rodada: contagem 3-2-1 (dos dois lados) -> palavra + timer de 75s
async function iniciaRodada(){
  if(rodando || role!=="mimico" || !match) return;
  // P1: NÃO começa a rodada sozinho — espera o adivinhador entrar (2 na sala). O modo teste (solo) é exceção.
  if(lastPeers < 2 && !(pipe && pipe.source==="test")){
    _aguardandoAmigo = true; status("👋 tudo pronto! esperando o amigo entrar na sala pra começar…"); return; }
  _aguardandoAmigo = false;
  if(!palavrasAtivas.length){ status("carregando palavras…"); return; }
  rodando="prep";
  placarRodada=0; pulos=PULOS_MAX; errosRodada=[]; resetTermo();   // G3/H3: zera zoeira + termômetro
  // H6: a PRIMEIRA palavra da partida (rodada 1) sai do subconjunto FÁCIL, pra não frustrar na largada.
  // Respeita o baralho: se o deck ativo não tem palavra fácil (ex.: "difícil"), cai no deck normal.
  let deck0 = palavrasAtivas;
  if(match.rodada===1){ const faceis = palavrasAtivas.filter(p=>p && p.dif==="F"); if(faceis.length) deck0 = faceis; }
  atual = sorteia(deck0, null); rid++;
  $("btnPula").textContent="⤼ Pular ("+pulos+")"; $("btnPula").disabled=false;
  // A5: checagem de palco — se a câmera do mímico está escura, avisa NA CONTAGEM (é quando ele se prepara).
  let dicaLuz=""; try{ const b = pipe.mediaBrilho && pipe.mediaBrilho();
    if(typeof b==="number" && b<LUZ_MIN) dicaLuz="  ·  💡 tá escuro — acende a luz e fica de frente pra ela"; }catch(_){}
  loadingHide();   // B7: a contagem 3-2-1 assume o palco a partir daqui
  pipe.sendData({t:"contagem", rodada:match.rodada, categoria:atual.categoria});
  for(const n of ["3","2","1"]){ ovShow(n, "Rodada "+match.rodada+" de "+RODADAS_MAX+" — categoria: "+atual.categoria+dicaLuz, false, "pop"); Som.contagem(); vibra(25); await espera(800); }
  ovShow(catLabel(atual.categoria), "prepara!", false, "stamp"); Som.valendo(); vibra(45); await espera(700);   // H5: categoria com peso
  ovShow("VALENDO!","", false, "slam"); Som.valendo(); vibra(70); await espera(600); ovHide();
  tempoS=TIMER_S; fimEm=Date.now()+TIMER_S*1000; setTempo(tempoS); rodando=true; mostraPalavra();
  tele("rodada_inicio", {r:match.rodada});
  status("ATUE! ⏱️ "+TIMER_S+"s");
  timerId=setInterval(tickTimer, 1000);
}
window.__iniciaRodada = iniciaRodada;   // debug/teste: dispara o gate do P1 sem precisar de câmera real
window.__telaComecar = telaComecar;     // debug/teste: tela de pré-rodada "Começar" (A1)
function tickTimer(){
  if(rodando!==true) return;
  // ancorado no RELÓGIO, não em contagem de ticks: aba em background estrangula o setInterval e a
  // rodada virava eterna (revisão). Ao voltar, pula direto pro segundo certo (ou encerra).
  const s=Math.ceil((fimEm-Date.now())/1000);
  if(s===tempoS) return;
  tempoS=s; setTempo(Math.max(0,tempoS));
  pipe.sendData({t:"tempo", s:tempoS, rodada:match.rodada});
  if(tempoS<=10 && tempoS>0) Som.tique(tempoS);
  if(tempoS<=3 && tempoS>0) vibra(45);   // D3: buzz nos últimos 3s (mímico)
  if(tempoS<=0) fimRodada();
}
document.addEventListener("visibilitychange", ()=>{ if(!document.hidden && rodando===true) tickTimer(); });
async function fimRodada(){
  if(rodando!==true) return;                        // one-shot (tick + visibilitychange podem coincidir)
  rodando=false; clearInterval(timerId); timerId=null;
  const total = match.total + placarRodada;
  const porRodada = [...match.porRodada, placarRodada];
  if(festaAtiva){   // FESTA (4b MVP): rodada única, sem rodízio/reload -> revela + pódio da galera (placar compartilhado)
    const fm={t:"fimRodada", rodada:match.rodada, acertos:placarRodada, total, porRodada, palavra:atual.palavra, ultima:true, erros:topErros()};
    fimAck=false; pipe.sendData(fm); const rxf=setInterval(()=>pipe.sendData(fm), 700); setTimeout(()=>clearInterval(rxf), 5000);
    Som.revela();
    ovShow("⏰ Era… "+atual.palavra.toUpperCase()+"!", placarRodada+" acerto"+(placarRodada===1?"":"s")+" da galera!", false, "stamp");
    await espera(3500); podio(total, porRodada); return;
  }
  const ultima = match.rodada >= RODADAS_MAX;
  // fimRodada é a mensagem MAIS importante da partida: se ela se perde, os dois viram adivinhador
  // pra sempre (revisão). Então: RE-EMITE a cada 700ms até o outro lado confirmar com "fimOk".
  const zoeiras = topErros();   // G3: palpites errados mais frequentes da rodada (pros 2 lados verem na revelação)
  const msg={t:"fimRodada", rodada:match.rodada, acertos:placarRodada, total, porRodada, palavra:atual.palavra, ultima, erros:zoeiras};
  fimAck=false; pipe.sendData(msg);
  const rx=setInterval(()=>{ if(!fimAck) pipe.sendData(msg); }, 700);
  Som.revela();
  ovShow("⏰ Era… "+atual.palavra.toUpperCase()+"!", "Rodada "+match.rodada+": "+placarRodada+" acerto"+(placarRodada===1?"":"s")+subZoeira(zoeiras), false, "stamp");
  status("Era: "+atual.palavra.toUpperCase()+". "+placarRodada+" acerto"+(placarRodada===1?"":"s")+" nesta rodada.");   // K2: anúncio p/ leitor de tela (o #ov é aria-live off)
  await espera(3500);
  // espera o "fimOk" do adivinhador — mas com PRAZO. Se ele fechou a aba, o ack nunca vem e o mímico
  // ficava preso PRA SEMPRE em "esperando o amigo confirmar…" (A4). Após 20s, oferece sair do impasse.
  const t0=Date.now(); let avisei=false;
  while(!fimAck){
    if(!avisei){ status("⏳ esperando o amigo confirmar…"); avisei=true; }
    if(Date.now()-t0 > 20000){ clearInterval(rx); ofereceSaida(total, porRodada); return; }
    await espera(500);
  }
  clearInterval(rx);
  if(ultima) podio(total, porRodada);
  else{ saveMatch({sala:match.sala, rodada:match.rodada+1, total, porRodada, role:"adivinhador"});   // rodízio!
    location.reload(); }
}
// impasse: o adivinhador não confirmou em 20s (provavelmente fechou a aba). Não dá pra rodiziar sozinho,
// então tira o mímico do limbo: mostra o que rolou e um botão pra encerrar e ver o placar.
function ofereceSaida(total, porRodada){
  status("😕 seu amigo saiu");
  ovShow("😕 Seu amigo saiu…", "Não dá pra rodiziar sozinho — mas dá pra ver como você foi.", false);
  const b=$("btnEncerra"); b.classList.remove("hidden");
  b.onclick=()=>{ armaSom(); podio(total, porRodada); };   // podio mostra o placar + REVANCHE (novo convite)
}
// F4: histórico persistente da dupla — SÓ local, só números (sem dado pessoal). "Melhor sequência" =
// mais acertos numa única rodada (uma enfiada de acertos sem o timer zerar). Motivo pra voltar amanhã.
// H7: "palavra mais rápida" — a que foi acertada com MAIS segundos sobrando no relógio. Só local, só a palavra
// (do banco público) + o número de segundos. Sem dado pessoal. Motivo de zoeira e de voltar.
function registraRapida(palavra, restante){
  try{ restante=Math.max(0, Math.round(Number(restante)||0)); if(!palavra) return;
    let best=null; try{ best=JSON.parse(localStorage.getItem("gest_palavra_rapida")||"null"); }catch(_){}
    if(!best || typeof best.s!=="number" || restante > best.s)
      localStorage.setItem("gest_palavra_rapida", JSON.stringify({p:String(palavra).slice(0,40), s:restante}));
  }catch(_){}
}
function lerRapida(){ try{ const r=JSON.parse(localStorage.getItem("gest_palavra_rapida")||"null"); if(r && r.p && typeof r.s==="number") return r; }catch(_){} return null; }
function statsDupla(total, rounds){
  const seq = Math.max(0, ...(rounds.length ? rounds : [0]));
  let melhor = parseInt(localStorage.getItem("gest_melhor_seq")||"0",10)||0;
  const novoSeq = seq>melhor; if(novoSeq) melhor=seq;
  let hist=[]; try{ const h=JSON.parse(localStorage.getItem("gest_hist")||"[]"); if(Array.isArray(h)) hist=h.filter(n=>Number.isFinite(n)); }catch(_){}
  hist.unshift(total); hist=hist.slice(0,8);
  const partidas = (parseInt(localStorage.getItem("gest_partidas")||"0",10)||0) + 1;
  try{ localStorage.setItem("gest_melhor_seq", String(melhor)); localStorage.setItem("gest_hist", JSON.stringify(hist)); localStorage.setItem("gest_partidas", String(partidas)); }catch(_){}
  return { melhor, novoSeq, hist, partidas };
}
function podio(total, porRodada){
  // C2: pódio de fim de festa. total/porRodada podem vir do PEER -> coage a número (sem HTML injetável).
  total = Math.min(9999, Math.max(0, Number(total)||0));   // revisão-F: cap de MAGNITUDE (peer não polui recorde/histórico nem estoura o layout)
  const rounds = (Array.isArray(porRodada)?porRodada:[]).slice(0,12).map(v=>Math.min(9999, Math.max(0, Number(v)||0)));   // revisão bloco C: cap do array + revisão-F: cap de magnitude
  const rec = parseInt(localStorage.getItem("gest_recorde_dupla")||"0",10)||0;
  const novo = total>rec; if(novo) try{ localStorage.setItem("gest_recorde_dupla", String(total)); }catch(_){}
  ovShow("🏆 "+total+" acerto"+(total===1?"":"s")+"!", "", true, "stamp");   // stamp no total (C1)
  status("Fim da partida: "+total+" acerto"+(total===1?"":"s")+"!"+(novo?" Novo recorde da dupla!":""));   // K2: anúncio p/ leitor de tela
  // barras por rodada — DOM puro (nada de innerHTML com dado de peer)
  const bars=$("podioBars"); bars.textContent=""; bars.classList.remove("hidden");
  const max=Math.max(1, ...rounds);
  rounds.forEach((v,i)=>{ const row=document.createElement("div"); row.className="pbar";
    const l=document.createElement("span"); l.className="pl"; l.textContent="R"+(i+1);
    const t=document.createElement("span"); t.className="pt"; const fill=document.createElement("i");
    fill.style.width=Math.round(v/max*100)+"%"; t.appendChild(fill);
    const val=document.createElement("span"); val.className="pv"; val.textContent=String(v);
    row.append(l,t,val); bars.appendChild(row); });
  const selo=document.createElement("div"); selo.className="podio-selo"+(novo?" novo":"");
  selo.textContent = novo ? "🎉 NOVO RECORDE DA DUPLA!" : (rec? "🏅 recorde da dupla: "+rec : "🎭 primeira partida da dupla!");
  bars.appendChild(selo);
  // F4: histórico da dupla (persistente, só local) — DOM puro
  const st = statsDupla(total, rounds);
  const hb=document.createElement("div"); hb.className="podio-hist";
  const top=document.createElement("div"); top.className="ph-top";
  top.textContent = "🔥 melhor sequência: "+st.melhor+(st.novoSeq?" ✨":"")+"   ·   🎮 "+st.partidas+" partida"+(st.partidas===1?"":"s");
  hb.appendChild(top);
  const rap = lerRapida();   // H7: palavra mais rápida (com mais segundos sobrando) — DOM puro, texto do banco público
  if(rap){ const rp=document.createElement("div"); rp.className="ph-top"; rp.style.marginTop="6px";
    rp.textContent = "⚡ mais rápida: "+String(rap.p).toUpperCase()+" ("+rap.s+"s sobrando!)"; hb.appendChild(rp); }
  if(st.hist.length>1){
    const lab=document.createElement("div"); lab.className="ph-lab"; lab.textContent="últimas partidas"; hb.appendChild(lab);
    const chips=document.createElement("div"); chips.className="ph-chips";
    st.hist.forEach((v,i)=>{ const c=document.createElement("span"); c.className="ph-chip"+(i===0?" atual":""); c.textContent=String(v); chips.appendChild(c); });
    hb.appendChild(chips);
  }
  bars.appendChild(hb);
  const sh=$("btnShare"); if(sh){ sh.classList.remove("hidden"); sh.onclick=()=>{ armaSom(); cardCompartilhavel(total, rounds, rec, novo); }; }   // F2: card compartilhável (opt-in)
  { const bs=$("btnSair"); if(bs) bs.classList.remove("hidden"); }   // UX-22: o pódio 2P também tem saída além da revanche
  Som.podio(); confete(novo?90:55);   // D1: fanfarra + confete contido; mais no recorde
  try{ clearInterval(advWatchdog); }catch(_){}   // BUG-E: para o watchdog do adivinhador (senão após ~15s ele escreve "cadê o mímico?" POR CIMA do status do pódio)
  clearMatch();
}
// confete leve em canvas (sem lib), some sozinho; respeita reduced-motion
function confete(n){
  const cv=$("confete");
  if(!cv || document.body.classList.contains("sem-anim") || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;   // revisão bloco C: respeita reduced-motion do SO
  const ov=$("ov"); const W=cv.width=ov.clientWidth||innerWidth, H=cv.height=ov.clientHeight||innerHeight;
  const cx=cv.getContext("2d"); cv.classList.remove("hidden");
  const cols=["#e2725b","#2a7f7f","#f2c230","#fff6e9"];
  const P=Array.from({length:n},()=>({ x:Math.random()*W, y:-20-Math.random()*H*0.4, vx:(Math.random()-.5)*3.2,
    vy:2+Math.random()*3, r:4+Math.random()*5, rot:Math.random()*6.28, vr:(Math.random()-.5)*.32, c:cols[(Math.random()*cols.length)|0] }));
  let t0=null;
  function frame(ts){ if(t0===null) t0=ts; const el=ts-t0; cx.clearRect(0,0,W,H);
    for(const p of P){ p.x+=p.vx; p.y+=p.vy; p.vy+=0.045; p.rot+=p.vr;
      cx.save(); cx.translate(p.x,p.y); cx.rotate(p.rot); cx.globalAlpha=Math.max(0,1-el/1900); cx.fillStyle=p.c; cx.fillRect(-p.r/2,-p.r/2,p.r,p.r*1.4); cx.restore(); }
    if(el<2000) requestAnimationFrame(frame); else { cx.clearRect(0,0,W,H); cv.classList.add("hidden"); } }
  requestAnimationFrame(frame);
}
// D2: burst de confete a partir do CENTRO (celebração rápida do acerto), em canvas próprio.
// Separado do confete() do pódio (C2, intocado) porque a física é outra: estoura pra fora, não cai de cima.
let _acRaf=null;
function confeteBurst(cv, n){
  if(!cv || document.body.classList.contains("sem-anim") || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
  const W=cv.width=cv.clientWidth||innerWidth, H=cv.height=cv.clientHeight||innerHeight;
  const cx=cv.getContext("2d"); const cols=["#e2725b","#2a7f7f","#f2c230","#fff6e9"];
  const ox=W/2, oy=H*0.42;
  const P=Array.from({length:n},()=>{ const a=Math.random()*6.283, sp=3+Math.random()*5;
    return { x:ox, y:oy, vx:Math.cos(a)*sp, vy:Math.sin(a)*sp-2, r:4+Math.random()*5, rot:Math.random()*6.28, vr:(Math.random()-.5)*.4, c:cols[(Math.random()*cols.length)|0] }; });
  let t0=null; if(_acRaf) cancelAnimationFrame(_acRaf);
  function frame(ts){ if(t0===null) t0=ts; const el=ts-t0; cx.clearRect(0,0,W,H);
    for(const p of P){ p.x+=p.vx; p.y+=p.vy; p.vy+=0.14; p.vx*=0.99; p.rot+=p.vr;
      cx.save(); cx.translate(p.x,p.y); cx.rotate(p.rot); cx.globalAlpha=Math.max(0,1-el/850); cx.fillStyle=p.c; cx.fillRect(-p.r/2,-p.r/2,p.r,p.r*1.4); cx.restore(); }
    if(el<900){ _acRaf=requestAnimationFrame(frame); } else { cx.clearRect(0,0,W,H); _acRaf=null; } }
  _acRaf=requestAnimationFrame(frame);
}
// D2: o MESMO instante nos 2 aparelhos — flash de impacto + carimbo da palavra + confete. Não bloqueia o relógio.
// G6: freeze-frame da pose no acerto. Copia o quadro ATUAL do #out pra um canvas de EXIBIÇÃO, mostra ~1s e
// limpa. NUNCA vira arquivo (sem toBlob/toDataURL/download) nem vai pra rede — é só um "congela" na tela.
let _fzT=null;
function freezeFrame(){
  try{
    const outr=$("outr");   // UX-4: no competitivo o adivinhador vê o vídeo recebido (#outr) — congela o canvas VISÍVEL
    const src=(outr && !outr.classList.contains("hidden")) ? outr : $("out"), fz=$("acFreeze"); if(!src||!fz) return;
    const w=src.width, h=src.height; if(!w||!h) return;                 // ainda sem quadro: não congela nada
    if(fz.width!==w) fz.width=w; if(fz.height!==h) fz.height=h;
    fz.getContext("2d").drawImage(src, 0, 0);                           // cópia AO VIVO do pixel (fica só neste canvas de tela)
    fz.classList.remove("hidden","go"); void fz.offsetWidth; fz.classList.add("go");
    if(_fzT) clearTimeout(_fzT);
    _fzT=setTimeout(()=>{ fz.classList.add("hidden"); fz.classList.remove("go");
      try{ fz.getContext("2d").clearRect(0,0,fz.width,fz.height); }catch(_){}   // apaga o pixel da memória depois de exibir
      _fzT=null; }, 1100);
  }catch(_){}
}
let _acT=null;
function celebraAcerto(palavra, combo){
  const st=$("acStamp"), ov=$("acerto"); if(!st||!ov) return;
  freezeFrame();       // G6: congela a "foto" da pose vencedora atrás do carimbo (nos 2 lados)
  vibra([35,45,95]);   // D3: buzz de "ta-dá" no acerto (os 2 lados, já que celebraAcerto roda nos 2)
  const red = document.body.classList.contains("sem-anim") || (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  st.textContent = "✅ " + String(palavra||"").toUpperCase();
  const cb=$("acCombo"), nC=Number(combo)||0;   // H4: combo = acertos seguidos na rodada (só feedback, não muda placar)
  if(cb){ if(nC>=2){ cb.textContent="🔥 COMBO x"+nC+"!"; cb.classList.remove("hidden","go"); void cb.offsetWidth; cb.classList.add("go"); Som.combo(nC); }
    else { cb.classList.add("hidden"); cb.classList.remove("go"); } }
  ov.classList.remove("hidden"); st.classList.remove("go"); ov.classList.remove("flash");
  void st.offsetWidth; st.classList.add("go");   // revisão-D: o carimbo aparece SEMPRE (no reduced-motion a anim é desligada via CSS, mas o texto fica visível)
  // celebra: "discreto" (escolha da vitrine) — só o carimbo no acerto; sem flash nem confete. (o pódio do fim da partida mantém o confete.)
  if(_acT) clearTimeout(_acT);
  _acT=setTimeout(()=>{ ov.classList.add("hidden"); st.classList.remove("go"); ov.classList.remove("flash");
    if(cb){ cb.classList.add("hidden"); cb.classList.remove("go"); } _acT=null; }, red?750:(nC>=2?1050:880));
}
// F2: card compartilhável do fim da partida — o "quadradinho do Wordle" do GESTICULA (distribuição embutida).
// PRIVACIDADE: sem vídeo/imagem pessoal — só resultado + marca + link (o frame real é decisão do dono).
async function desenhaCard(total, rounds, rec, novo){
  try{ await document.fonts.ready; }catch(_){}
  const S=1080, c=document.createElement("canvas"); c.width=c.height=S; const x=c.getContext("2d");
  const g=x.createLinearGradient(0,0,0,S); g.addColorStop(0,"#ef8b73"); g.addColorStop(1,"#d3624c"); x.fillStyle=g; x.fillRect(0,0,S,S);
  x.textAlign="center";
  await new Promise((res)=>{ const img=new Image(); img.onload=()=>{ try{ x.drawImage(img, S/2-66, 56, 132, 132); }catch(_){} res(); }; img.onerror=res; img.src="/icone.svg?card"; });
  x.fillStyle="#fff8ee"; x.font="900 78px 'Baloo 2',sans-serif"; x.fillText("GESTICULA!", S/2, 262);
  x.font="700 34px 'Nunito',sans-serif"; x.fillStyle="rgba(255,248,238,.92)"; x.fillText("mímica com a sua câmera", S/2, 312);
  const px=90, py=366, pw=S-180, ph=468;
  x.beginPath(); if(x.roundRect) x.roundRect(px,py,pw,ph,54); else x.rect(px,py,pw,ph); x.fillStyle="#fff8ee"; x.fill();   // revisão-F: fallback p/ navegador sem roundRect
  x.fillStyle="#2e3a4e"; x.font="900 150px 'Baloo 2',sans-serif"; x.fillText("🏆 "+total, S/2, py+186);
  x.font="800 56px 'Baloo 2',sans-serif"; x.fillStyle="#d3624c"; x.fillText("acerto"+(total===1?"":"s")+"!", S/2, py+258);
  x.font="800 40px 'Baloo 2',sans-serif"; x.fillStyle=novo?"#2a7f7f":"#8b93a3";
  x.fillText(novo?"🎉 NOVO RECORDE DA DUPLA!":(rec?"🏅 recorde da dupla: "+rec:"🎭 primeira partida!"), S/2, py+346);
  x.font="700 34px 'Nunito',sans-serif"; x.fillStyle="#5b6472";
  x.fillText((rounds||[]).map((v,i)=>"R"+(i+1)+": "+v).join("    ")||" ", S/2, py+418);
  x.fillStyle="#fff8ee"; x.font="800 44px 'Baloo 2',sans-serif"; x.fillText("jogue você também →", S/2, 906);
  x.font="700 38px 'Nunito',sans-serif"; x.fillStyle="rgba(255,248,238,.95)";
  x.fillText((location.host||"gesticula.onrender.com").replace(/^www\./,""), S/2, 962);
  return c;
}
async function cardCompartilhavel(total, rounds, rec, novo){
  const btn=$("btnShare"); if(btn) btn.disabled=true;
  try{
    const c=await desenhaCard(total, rounds, rec, novo);
    const blob=await new Promise((res)=>c.toBlob(res, "image/png"));
    if(!blob) throw new Error("toBlob devolveu null");   // revisão-F: não manda um "PNG" de 4 bytes
    const file=new File([blob], "gesticula.png", {type:"image/png"});
    const texto="Fizemos "+total+" acerto"+(total===1?"":"s")+" no GESTICULA! 🎭";
    let can=false; try{ can = !!(navigator.canShare && navigator.canShare({files:[file]})); }catch(_){}   // revisão-F: canShare que ESTOURA não deve pular o fallback
    if(can){
      try{ await navigator.share({ files:[file], title:"GESTICULA!", text:texto }); tele("share"); }
      catch(_){ /* usuário cancelou o share — tudo bem */ }
    } else {   // sem Web Share de arquivo (ex.: desktop) -> baixa a imagem pra postar onde quiser
      const u=URL.createObjectURL(blob); const a=document.createElement("a"); a.href=u; a.download="gesticula.png"; a.click();
      setTimeout(()=>URL.revokeObjectURL(u), 5000); tele("share"); status("💾 card salvo — dá pra postar onde quiser!");
    }
  }catch(e){ log("card falhou: "+e.message); status("😕 não consegui gerar o card, foi mal"); }
  finally{ if(btn) btn.disabled=false; }
}
window.__desenhaCard = desenhaCard;   // debug/teste: gera o canvas do card sem compartilhar (puro, sem efeito colateral)
function revanche(){  // papéis do novo jogo = trocados em relação à última rodada (a alternância continua)
  const meu = role==="mimico" ? "adivinhador" : "mimico";
  saveMatch({sala:normSala(roomInput.value), rodada:1, total:0, porRodada:[], role:meu});
  location.reload();
}
function onDataMimico(p){
  if(!p || typeof p !== "object") return;                    // payload vem do peer (rede): null/não-objeto é ignorado sem crashar (p.t estouraria)
  if(p.t==="palpite"){
    if(rodando!==true || !atual) return;                       // palpite fora da rodada não vale
    const g = String(p.g ?? "").slice(0, 80);                  // o palpite vem do PEER (rede, não-confiável): trata SEMPRE como texto — número/objeto crasharia o juiz. E CORTA em 80: o Juiz (aceita/levenshtein) não tem cap e um palpite de 256KB custa ~14ms/chamada -> um peer malicioso floodando trava a CPU do mímico. Nenhum palpite real passa de ~30 (o _norm já corta em 64 pro ehQuase/simScore; aqui fecha a mesma brecha no Juiz).
    const ok = Juiz.aceita(g, atual.palavra, atual.sinonimos);
    log(`palpite "${g}" -> ${ok?"ACERTOU":"errou"} (alvo: ${atual.palavra})`);
    if(ok){ placarRodada++; setPlacar(match.total+placarRodada); Som.acerto(); celebraAcerto(atual.palavra, placarRodada);   // D1 som + D2 celebração + H4 combo (a palavra ANTES de proximaPalavra)
      tele("acerto", {s: TIMER_S-tempoS, r: match.rodada});   // segundos até acertar = quão rápido a dupla se entende
      registraRapida(atual.palavra, tempoS);   // H7: guarda a palavra acertada com mais segundos sobrando
      pipe.sendData({t:"veredicto", g, ok:true, combo:placarRodada, placar:match.total+placarRodada, rid}); proximaPalavra(); }
    else if(!p.voz){ const quase = ehQuase(g, atual.palavra);      // G3: errado DIGITADO vira balão de quadrinho na tela do mímico
      // VOZ: palpite falado que NÃO acertou = silêncio (o Juiz é o filtro; não spamma o mímico com cada frase da conversa)
      mostraZoeira(g, quase); registraErro(g);
      termoMax = Math.max(termoMax, simScore(g, atual.palavra)); mostraTermo(termoMax);   // H3: termômetro só sobe
      pipe.sendData({t:"veredicto", g, ok:false, near:quase, temp:termoMax, placar:match.total+placarRodada}); }
  }
  else if(p.t==="fimOk"){ if(match && p.rodada===match.rodada) fimAck=true; }
  else if(p.t==="reacao"){ const now=Date.now(); if(now-_lastReacIn<250) return; _lastReacIn=now; soltaReacao(p.e); vibra(20); }   // H1: sente a reação do amigo (throttle de entrada + haptic sutil)
  else if(p.t==="revanche"){ revanche(); }
}

// ===================== ADIVINHADOR =====================
async function beAdivinhador(auto){
  if(role) return; role="adivinhador";               // re-entrância (revisão)
  manterTelaAcesa();                                  // 197: tela acesa também pro adivinhador (assistir+digitar sem apagar)
  $("lobby").classList.add("hidden");                // G1: sai do menu
  $("rolePick").classList.add("hidden");             // sem flash da escolha
  $("invite").classList.add("hidden");               // o adivinhador já ENTROU — não precisa do QR/convite
  document.querySelector(".stage")?.classList.remove("hidden");   // G1: devolve o palco (o menu o havia escondido)
  await icePronto;
  $("adivCtl").classList.remove("hidden");   // (Opção A: o cenário vem colado no vídeo do mímico)
  if(vozSuportada()){ const bv=$("btnVoz"); if(bv){ bv.classList.remove("hidden"); bv.onclick=()=>{ armaSom(); vozToggle(); }; } }   // VOZ: adivinhar falando (só se o navegador suportar)
  $("reacoes").classList.remove("hidden");   // H1: barra de reações-relâmpago do adivinhador
  $("reacoes").onclick = (ev)=>{ const b=ev.target.closest(".reac"); if(!b) return; armaSom(); mandaReacao(b.dataset.e, b); };
  $("gamebar").classList.remove("hidden"); $("adivHint").classList.remove("hidden");
  if(!match){ match={sala:normSala(roomInput.value), rodada:1, total:0, porRodada:[], role:"adivinhador"}; saveMatch(match); }
  setRodada(match.rodada); setPlacar(match.total);
  if(match.rodada===1) abreComoFunciona();   // COMO FUNCIONA: explicação leve ao ENTRAR no jogo (só na rodada 1 -> não repete a cada rodada do rodízio)
  novoPipe(onDataAdiv, festaAtiva ? festaSig : undefined);
  papoMostraBotao();   // VOZ NO JOGO: 🔊 falar
  pipe.beAdivinhador();
  if(pipe) pipe.mimicoCid = compHostCid;   // C: na festa o mímico é o host — só aceita frame/data do cid dele (2P: compHostCid null -> sem efeito)
  status("🔍 Rodada "+match.rodada+" de "+RODADAS_MAX+" — você ADIVINHA. Espera a contagem e manda palpites (Enter)."+(auto?"":""));
  // watchdog do adivinhador. Dois casos:
  //  - J5: entrou e está SOZINHO na sala há >20s (código errado / sala vazia) -> card com saída (conferir código / criar sala).
  //  - existente: o mímico ESTAVA lá (peers>=2) mas o sinal sumiu >15s (aba dele morta/suspensa) -> "esperando ele voltar".
  vivoEm=Date.now(); const entrouEm=Date.now();
  try{ clearInterval(advWatchdog); }catch(_){}   // BUG-E: não empilha watchdog entre rodadas
  advWatchdog=setInterval(()=>{ if(!match) return;
    // revisão-J: só o caso "NUNCA teve mímico" (sala vazia/código errado) mostra o card. Se o mímico ESTEVE lá
    // e caiu (peers 2->1), é "esperando ele voltar", não "confere o código".
    if(!_teveMimico && Date.now()-entrouEm>20000 && $("salaCheiaCard") && $("salaCheiaCard").classList.contains("hidden")){
      $("salaCheiaHead").textContent = "🤔 ninguém está atuando aqui";
      $("salaCheiaTxt").textContent  = "confere o código com o amigo — ou crie a sua própria sala e chame ele.";
      $("salaCheiaCard").classList.remove("hidden"); status("🤔 cadê o mímico? confere o código."); return;
    }
    if(_teveMimico && Date.now()-vivoEm>15000) status("📶 cadê o mímico? esperando ele voltar… (se sumir de vez, é só recarregar)");
  }, 5000);
  $("palpite").addEventListener("keydown",(e)=>{ armaSom(); if(e.key!=="Enter") return;
    const g=$("palpite").value.trim(); if(!g) return; ultimoPalpiteT=performance.now();   // A6: marca o envio
    pipe.sendData({t:"palpite", g}); $("palpite").value="";
    $("feedback").textContent="… "+g; $("feedback").className="feedback"; });
}
function onDataAdiv(p){
  if(!p || typeof p !== "object") return;                    // payload vem do peer (rede): null/não-objeto é ignorado sem crashar (p.t estouraria)
  // strings do PEER renderizadas (textContent): corta antes -> um valor gigante sem espaço não estoura o layout de quem recebe
  // (griefing provado: overflow horizontal 37000px). Cap por contexto: categoria/dif vão pra PILL (não quebra linha) -> tight;
  // palavra vai pro overlay (quebra) e g pro feedback. Valores reais: categoria<=10, dif~1, palavra<=20, g<=30. (reação já é whitelist; erros já cortados no subZoeira)
  if(typeof p.categoria==="string" && p.categoria.length>18) p.categoria=p.categoria.slice(0,18);
  if(typeof p.dif==="string" && p.dif.length>4) p.dif=p.dif.slice(0,4);
  if(typeof p.palavra==="string" && p.palavra.length>48) p.palavra=p.palavra.slice(0,48);
  if(typeof p.g==="string" && p.g.length>30) p.g=p.g.slice(0,30);
  vivoEm=Date.now(); _teveMimico=true;                   // qualquer sinal do mímico alimenta o watchdog (revisão-J: e marca que teve mímico)
  // mensagem de rodada VELHA (fila do WS re-entregue após reconexão) não pode mexer no estado (revisão)
  if((p.t==="tempo"||p.t==="contagem"||p.t==="rodada") && match && typeof p.rodada==="number" && p.rodada!==match.rodada) return;
  if(p.t==="rodada"){
    $("catA").textContent = p.categoria + (p.dif?(" · "+p.dif):"");
    setPlacar(p.placar);
    if(typeof p.rodada==="number") setRodada(p.rodada);
    if(typeof p.s==="number") setTempo(p.s);
    if(p.rid!==lastRid){ lastRid=p.rid; $("palpite").value=""; resetTermo(); status("🔍 nova palavra! adivinha o que ele está fazendo."); }   // H3: termômetro zera na palavra nova
  } else if(p.t==="tempo"){
    setTempo(p.s); if(p.s<=10 && p.s>0) Som.tique(p.s); if(p.s<=3 && p.s>0) vibra(45);   // D3: buzz nos últimos 3s (adivinhador)
  } else if(p.t==="contagem"){
    (async()=>{ for(const n of ["3","2","1"]){ ovShow(n, "Rodada "+p.rodada+" de "+RODADAS_MAX+" — categoria: "+p.categoria, false, "pop"); Som.contagem(); vibra(25); await espera(800); }
      ovShow(catLabel(p.categoria), "prepara!", false, "stamp"); Som.valendo(); vibra(45); await espera(700);   // H5: categoria com peso
      ovShow("VALENDO!","", false, "slam"); Som.valendo(); vibra(70); await espera(600); ovHide();
      $("palpite").focus(); })();
  } else if(p.t==="veredicto"){
    if(ultimoPalpiteT){ cicloPalpiteMs=performance.now()-ultimoPalpiteT; ultimoPalpiteT=0; }   // A6: fecha o ciclo palpite→veredicto
    if(typeof p.placar==="number") setPlacar(p.placar);
    { const fb=$("feedback"); fb.className="feedback"; void fb.offsetWidth;   // re-dispara a animação (pop/shake) a cada palpite
      if(p.ok){ Som.acerto(); celebraAcerto(p.g, p.combo); fb.textContent = pick(FB_OK)+" "+p.g; fb.classList.add("ok"); }   // D2 celebração + H4 combo, sincronizados
      else    { Som.erro(); fb.textContent = p.near ? ("QUAAASE! "+p.g) : (p.g + pick(FB_NO)); fb.classList.add("no"); } }   // G3: near-miss vira "QUAAASE!"
    if(!p.ok && typeof p.temp==="number") mostraTermo(p.temp);   // H3: termômetro sobe no lado do adivinhador
  } else if(p.t==="fimRodada"){
    pipe.sendData({t:"fimOk", rodada:p.rodada});         // confirma SEMPRE (o mímico re-emite até ouvir isto)
    if(fimVisto===p.rodada) return; fimVisto=p.rodada;   // re-emissões ganham seq novo — dedup manual aqui
    (async()=>{
      Som.revela();
      ovShow("⏰ Era… "+String(p.palavra||"?").toUpperCase()+"!", "Rodada "+p.rodada+": "+p.acertos+" acerto"+(p.acertos===1?"":"s")+subZoeira(p.erros), false, "stamp");
      status("Era: "+String(p.palavra||"?").toUpperCase()+". "+p.acertos+" acerto"+(p.acertos===1?"":"s")+" nesta rodada.");   // K2: anúncio p/ leitor de tela
      await espera(3500);
      if(p.ultima){ podio(p.total, p.porRodada||[]); }
      else{ saveMatch({sala:normSala(roomInput.value), rodada:p.rodada+1, total:p.total, porRodada:p.porRodada||[], role:"mimico"});  // rodízio!
        location.reload(); }
    })();
  } else if(p.t==="revanche"){ revanche(); }
  else if(p.t==="engine"){   // etiqueta do motor de recorte do mímico (diagnóstico visível nos 2 lados)
    const av=$("aoVivo"); if(av){ av.textContent="";     // sem innerHTML com dado do peer (XSS — revisão)
      const s=document.createElement("span"); s.className="rd"; av.appendChild(s);
      av.appendChild(document.createTextNode("ao vivo · "+String(p.v).slice(0,40))); }
  }
}

// debug (mesmo do tijolo 3): ler estado / mandar palpite sem 2ª pessoa
window.__gs = ()=>JSON.stringify({ role, rid, lastRid, sala:normSala(roomInput.value),
  rodada: match?match.rodada:0, total: match?match.total:0, placarRodada, rodando, tempoS,
  palavra: role==="mimico"&&atual ? atual.palavra : "(oculta)", categoria: atual?atual.categoria:$("catA").textContent,
  dif: role==="mimico"&&atual ? (atual.dif||"?") : "" });   // H6: debug da dificuldade (pra verificar a 1ª palavra fácil)
window.__guess = (g)=>{ if(role==="adivinhador"){ pipe.sendData({t:"palpite", g}); return "enviei: "+g; } return "não sou adivinhador"; };
window.__pipe = ()=>pipe;   // debug/teste: acessa o cano (usado pela suíte de regressão e p/ testar a auto-reconexão)
window.__festaSig = ()=>festaSig;   // debug/teste: acessa o transporte da festa/competitivo (p/ testar reconexão do host)

// ---------- A6: PAINEL DE MEDIÇÃO (tecla D) ----------
// lê o getStats() do WebRTC 1×/s e mostra RTT, fps, tipo do par ICE, limite de qualidade e o ciclo
// palpite→veredicto. Só roda quando o painel dev está ABERTO (custo zero fechado). Nunca quebra o jogo.
async function atualizaStats(){
  const el = $("stats"); if(!el || $("dev").classList.contains("hidden")) return;
  if(!pipe || !pipe.pc){ el.textContent = "sem conexão de vídeo ainda…"; return; }
  try{
    const stats = await pipe.pc.getStats();
    let rtt=null, fpsOut=null, fpsIn=null, qlr=null, selId=null, kbps=null;
    const pairs={}, loc={}, rem={};
    stats.forEach(r=>{
      if(r.type==="transport" && r.selectedCandidatePairId) selId=r.selectedCandidatePairId;
      if(r.type==="candidate-pair") pairs[r.id]=r;
      if(r.type==="local-candidate") loc[r.id]=r;
      if(r.type==="remote-candidate") rem[r.id]=r;
      if(r.type==="outbound-rtp" && r.kind==="video"){ if(typeof r.framesPerSecond==="number") fpsOut=r.framesPerSecond; qlr=r.qualityLimitationReason; }
      if(r.type==="inbound-rtp"  && r.kind==="video"){ if(typeof r.framesPerSecond==="number") fpsIn=r.framesPerSecond; }
    });
    let pair = (selId && pairs[selId]) || Object.values(pairs).find(p=>p.nominated && p.state==="succeeded") || Object.values(pairs).find(p=>p.state==="succeeded");
    let parTxt="—";
    if(pair){ if(typeof pair.currentRoundTripTime==="number") rtt=pair.currentRoundTripTime;
      const lc=loc[pair.localCandidateId], rc=rem[pair.remoteCandidateId];
      const tipo=(c)=> c && c.candidateType ? c.candidateType : "?";
      const via = (lc&&lc.candidateType==="relay")||(rc&&rc.candidateType==="relay") ? " (via TURN)" : "";
      parTxt = tipo(lc)+" ⇄ "+tipo(rc)+via; }
    el.textContent = [
      "papel: "+(role||"—"),
      "RTT: "+(rtt!=null? Math.round(rtt*1000)+" ms" : "—"),
      "fps saída: "+(fpsOut!=null? fpsOut : "—")+"   fps entrada: "+(fpsIn!=null? fpsIn : "—"),
      "par ICE: "+parTxt,
      "limite qualidade: "+(qlr||"—"),
      "ciclo palpite→veredicto: "+(cicloPalpiteMs!=null? Math.round(cicloPalpiteMs)+" ms" : "— (mande um palpite)"),
    ].join("\n");
  }catch(e){ el.textContent = "stats indisponível: "+e.message; }
}
setInterval(atualizaStats, 1000);

// I1: bolinha de qualidade da conexão no gamebar — verde/amarelo/vermelho por RTT (e fps do vídeo recebido).
// Silenciosa; roda a cada 2s e só quando há conexão de vídeo (some quando não há pc). getStats é barato.
function setSinal(nivel, txt){ const el=$("sinal"); if(!el) return;
  el.classList.remove("hidden","bom","medio","ruim"); el.classList.add(nivel);
  el.title="conexão "+txt; el.setAttribute("aria-label", "conexão "+txt); }
async function qualidadeConexao(){
  const el=$("sinal"); if(!el) return;
  // sozinho na sala (sem amigo) = nada pra medir -> esconde (não assusta com "vermelho")
  if(!pipe || !pipe.pc || $("gamebar").classList.contains("hidden") || lastPeers<2){ el.classList.add("hidden"); return; }
  const cs=pipe.pc.connectionState;
  if(cs!=="connected"){ setSinal("medio", "conectando…"); return; }   // amarelo enquanto estabelece (não "ruim")
  try{
    const stats=await pipe.pc.getStats(); let rtt=null, fps=null;
    stats.forEach(r=>{
      if(r.type==="candidate-pair" && typeof r.currentRoundTripTime==="number" && (r.nominated||r.state==="succeeded")) rtt=r.currentRoundTripTime;
      if(r.type==="inbound-rtp" && r.kind==="video" && typeof r.framesPerSecond==="number") fps=r.framesPerSecond;
    });
    const ms = rtt!=null ? Math.round(rtt*1000) : null;
    let nivel="bom", txt="boa";
    if((ms!=null && ms>300) || (fps!=null && fps<10)){ nivel="ruim"; txt="ruim"; }
    else if((ms!=null && ms>150) || (fps!=null && fps<18)){ nivel="medio"; txt="instável"; }
    setSinal(nivel, txt+(ms!=null?" ("+ms+"ms)":""));
  }catch(_){ /* getStats pode falhar numa transição — mantém o estado anterior */ }
}
setInterval(qualidadeConexao, 2000);
window.__sinal = setSinal;   // debug/teste

// ---------- UI ----------
$("btnMimico").onclick = ()=>{ armaSom(); beMimico(false); };   // gesto do usuário: destrava o áudio no iOS
$("btnAdiv").onclick = ()=>{ armaSom(); beAdivinhador(false); };
let camBusy=false;   // reentrância: 2 toques rápidos no 📷 disparavam 2 startCam concorrentes → 2 loops RAF + 1ª câmera vazada. btnCam fica FORA do .stage, então o overlay .carregando NÃO o cobre e ele segue clicável durante o await. (A13/R4)
$("btnCam").onclick = async ()=>{ if(!pipe || camBusy) return;
  // No competitivo/festa só o mímico DA VEZ liga a câmera. O card "opa! a câmera tá fechada" atravessava
  // a troca de turno e o "Tentar de novo" dele acendia a webcam de quem já não era mais o mímico —
  // câmera ligada à toa, LED aceso, e quadros saindo de quem o gate ia descartar.
  if(compAtivo && compPapel!=="mimico"){ $("camAjuda")?.classList.add("hidden"); return; }
  camBusy=true; armaSom();   // 1º gesto do mímico: destrava áudio no iOS (o papel agora é automático)
  loadingShow();
  try{
    const ok = await pipe.startCam();
    loadingHide();   // SEMPRE esconde ao resolver: se a rodada já rodava, iniciaRodada sai cedo e o overlay não ficava preso (revisão bloco B)
    // A TELEMETRIA VEM ANTES DO RAMO. Ela estava DEPOIS, e o `return` do modo publicado saía
    // primeiro: camera_ok / camera_negada nunca disparavam no jogo que está no ar. O atrito mais
    // caro do produto — abrir a câmera — era exatamente o único que não era contado.
    if(ok) tele("camera_ok"); else if(pipe.pose) tele("camera_negada");
    if(compAtivo){ diag("camera", { ok:!!ok }); if(ok){ if(pipe) pipe.role="mimico"; $("camAjuda").classList.add("hidden"); compAvisaPronto(); } else if(pipe.pose){ $("camAjuda").classList.remove("hidden"); } return; }   // COMPETITIVO: liga a câmera E avisa o host (UX-1: o relógio só vale com o mímico no ar)
    if(ok){ $("camAjuda").classList.add("hidden"); iniciaRodada(); }
    else if(pipe.pose){ $("camAjuda").classList.remove("hidden"); }   // negada -> card gentil (não erro cru)
  } finally { camBusy=false; }   // libera o guard mesmo se algo estourar (startCam já é à prova de throw, mas o finally garante que o 📷 nunca trava)
};
$("btnCamRetry").onclick = ()=> $("btnCam").onclick();
// K5: banco de palavras não carregou -> card gentil (mascote) + espera o clique em "tentar de novo".
// Retorna uma Promise que resolve quando o dono clica; o loop de setup re-tenta o fetch aí.
function mostraPalavraErro(e){
  log("palavras falhou: "+((e&&e.message)||e)); tele("palavras_falhou");
  status("😕 não consegui carregar as palavras — toque em “tentar de novo”.");   // revisão-K: o card é visual; leitor de tela também precisa ouvir (via #status aria-live)
  const card=$("palavraErro"); if(!card) return Promise.resolve();   // sem UI: não trava o fluxo
  card.classList.remove("hidden");
  return new Promise(res=>{
    const btn=$("btnPalavraRetry");
    const done=()=>{ card.classList.add("hidden"); if(btn) btn.onclick=null; res(); };
    if(btn) btn.onclick=done; else done();
  });
}
window.__palavraErro = mostraPalavraErro;   // hook de teste (força o card sem quebrar o fetch real)
// 📱 câmera do celular: mostra QR -> celular abre cam.html -> o stream vira a FONTE do pipeline.
// O resto (recorte, cenário, transmissão pro adivinhador) roda aqui no PC, inalterado.
let camLink=null, camLigada=false, _celTimer=null, celStream=null;   // celStream: o stream vivo do celular (o rodízio do comp religa com ele — REVISÃO-UX)
// sala secreta ÚNICA POR PC: SALA + "-CAM-" + token estável (sobrevive ao reload do rodízio).
// Sem o token, os DOIS celulares caíam na mesma sala e o PC pegava o do amigo (câmeras trocadas).
function camTok(){ let t; try{ t=sessionStorage.getItem("gest_camtok"); }catch(_){}
  if(!t){ t=Math.random().toString(36).slice(2,8).toUpperCase(); try{ sessionStorage.setItem("gest_camtok",t); }catch(_){} }
  return t; }
function camRoom(sala){ return String(sala||"").toUpperCase()+"-CAM-"+camTok(); }
function camUrl(room){ return location.origin + location.pathname.replace(/[^/]*$/,"") + "cam.html#" + room; }
// abre (ou reabre) o receptor do celular. auto=true -> reconexão do rodízio: o celular já está aberto
// na MESMA sala secreta, então re-oferta sozinho; não re-mostra o QR nem incomoda o mímico.
async function abreCelular(auto){
  if(!pipe) return;
  const sala = normSala(roomInput.value);
  if(!sala){ if(!auto) status("crie a sala primeiro — o celular entra pelo código dela"); return; }
  const room = camRoom(sala);
  if(!auto){
    const url = camUrl(room);
    try{ drawQR($("celQr"), url, {moduleSize:6, dark:"#2e3a4e", light:"#fff6e9"}); }catch(e){ log("QR cel falhou: "+e.message); }
    $("celUrl").textContent = url.replace(/^https?:\/\//,"");
    { const cc=$("celCode"); if(cc) cc.textContent = room; }   // UX-11: mostra o código de pareamento COMPLETO (o que a cam.html aceita digitado)
    $("celCard").classList.remove("hidden"); $("celSt").textContent="esperando o celular…";
  }
  if(camLink) return;   // link já armado — só re-mostra o QR (acima)
  await icePronto;
  camLink = abreCamLink(room, { ice: ICE, log,
    onStatus:(t)=>{ const el=$("celSt"); if(el) el.textContent=t; },
    onStream: async (stream)=>{
      celStream=stream;   // REVISÃO-UX: guarda o stream vivo — o próximo turno do mímico religa sem re-parear
      const ok = await pipe.startRemoteCam(stream);
      if(ok){ try{ sessionStorage.setItem("gest_camcel","1"); }catch(_){}   // esse PC usa o celular como webcam (lembra pro rodízio)
        if(_celTimer){ clearTimeout(_celTimer); _celTimer=null; }
        // AVISAR O HOST ficava DENTRO do `if(!camLigada)` — ou seja, só na PRIMEIRA vez. Quando o celular
        // caía e re-ofertava no meio de um turno (o caminho mais comum: 4G oscilando), o vídeo voltava mas
        // o "pronto" não saía: o relógio ficava travado até o safety de 20s e o host ainda cortava o turno
        // para 35s por achar que o mímico nunca apareceu. O aviso não é de primeira vez, é de "estou no ar".
        $("camAjuda")?.classList.add("hidden"); $("celCard")?.classList.add("hidden");
        if(compAtivo){ if(pipe) pipe.role="mimico"; compAvisaPronto(); }   // COMPETITIVO: celular vira a câmera E avisa o host (UX-1)
        if(!camLigada){ camLigada=true; tele("camera_celular");
          if(!compAtivo) (match && match.rodada>1 ? telaComecar() : iniciaRodada()); } }   // A1: rodízio (rodada 2+) espera o "Começar"; rodada 1 (clicou 📱) começa
    } });
}
// 📱 celular como câmera: dois botões, um comportamento. O do LOBBY é onde a pessoa descobre a
// opção com tempo; o da fileira de utilitários é a mesma coisa durante a partida, como ícone.
const abreCel = ()=>{ armaSom(); abreCelular(false); };
$("btnCel")?.addEventListener("click", abreCel);
$("btnCelLobby")?.addEventListener("click", abreCel);
$("btnCelFecha").onclick = ()=>{ $("celCard").classList.add("hidden");
  if(camLink && !camLigada){ camLink.close(); camLink=null; } };   // cancelou antes de conectar
window.__camlink = ()=>({ tem:!!camLink, ligada:camLigada, room:camLink?camLink.room:null });   // debug/teste
// 🧪 Teste saiu da tela por decisão do dono: era ferramenta de desenvolvimento no meio dos controles
// de quem está jogando. O pipe.startTest() continua existindo pra quem depurar pelo console.
// COMPETITIVO/FESTA: o guard antigo testava `role` e `rodando`, que são do motor 2P e nunca são
// preenchidos aqui (festaInicia -> comecaCompetitivo não passa por viraMimico/iniciaRodada). O botão
// aparecia na barra do mímico e TODO clique caía no early-return. Os vizinhos já ramificavam certo
// (btnRevanche); este tinha ficado para trás.
$("btnPula").onclick = ()=> {
  if(compAtivo){
    if(compPapel!=="mimico" || !compPalavra || compFimEnviado) return;   // só o mímico da vez, e só com turno aberto
    if(compPulos<=0) return;
    compPulos--; compPintaPulos();
    tele("pulo", {r: compTurnoN});
    compPalavra = sorteia(palavrasAtivas, compPalavra && compPalavra.palavra);   // palavra nova, diferente da atual
    compMimAcertaram=new Set();   // palavra nova: quem "acertou" a anterior não vale mais
    const w=$("palavra"); if(w) w.textContent=(compPalavra&&compPalavra.palavra)?compPalavra.palavra:"?";
    const cm=$("catM"); if(cm) cm.textContent=(compPalavra&&compPalavra.categoria)?("· "+compPalavra.categoria):"";
    status("⤼ palavra trocada — "+compPulos+(compPulos===1?" pulo restante":" pulos restantes"));
    return;
  }
  if(role!=="mimico" || rodando!==true) return;
  if(pulos<=0) return;
  pulos--; $("btnPula").textContent="⤼ Pular ("+pulos+")"; if(pulos<=0) $("btnPula").disabled=true;
  tele("pulo", {r: match?match.rodada:0});
  proximaPalavra(); };
$("btnRevanche").onclick = ()=>{ armaSom(); tele("de_novo");
  if(compAtivo){ compRevanche(); return; }   // BUG-I: competitivo tem revanche própria (o fluxo 2P travava os convidados no pódio)
  if(pipe) pipe.sendData({t:"revanche"});
  setTimeout(revanche, 800); };   // espera a mensagem SAIR antes de recarregar (revisão: reload matava o envio)
// G7: sala/servidor cheio -> card gentil com saída (em vez de só "⚠️ sala cheia" no status)
function mostraSalaCheia(err){
  const card=$("salaCheiaCard"); if(!card){ status("⚠️ "+err); return; }
  $("btnEntrarClassico")?.classList.add("hidden");   // UX-16: o botão da armadilha do clássico não pertence ao caso "sala cheia"
  const servidor = /servidor|lotad/i.test(err);
  $("salaCheiaHead").textContent = servidor ? "o servidor está lotado agora" : "essa sala já está cheia";
  $("salaCheiaTxt").textContent  = servidor ? "espera uns instantes e tenta de novo — ou crie uma sala nova."
                                            : "crie a sua própria sala e mande o convite pro amigo.";
  card.classList.remove("hidden");
  status(servidor ? "😴 servidor lotado" : "🚪 sala cheia");
  try{ card.scrollIntoView({block:"center"}); }catch(_){}
}
{ const bs=$("btnSair"); if(bs) bs.onclick = ()=>{ armaSom(); clearMatch();   // UX-22: sair do pódio -> menu (sala nova); esquece o celular pareado
  try{ sessionStorage.removeItem("gest_camcel"); sessionStorage.removeItem("gest_camtok"); sessionStorage.removeItem("gest_festa_host"); }catch(_){}
  location.href = location.origin+location.pathname; }; }
$("btnSalaNova").onclick = ()=>{ armaSom(); clearMatch();
  try{ sessionStorage.removeItem("gest_camcel"); sessionStorage.removeItem("gest_camtok"); sessionStorage.removeItem("gest_festa_host"); }catch(_){}   // sala nova: esquece o celular pareado e o papel de anfitrião da sala antiga
  location.href = location.origin+location.pathname; };   // recomeça numa sala nova (menu)

// ---------- G1: MENU criar/entrar sala ----------
function mostraLobby(){
  $("lobby").classList.remove("hidden");
  $("salaSet").classList.add("hidden");   // o input/convite só aparece pro host depois de "Criar"
  $("rolePick").classList.add("hidden");  // a escolha de papel virou automática
  document.querySelector(".stage")?.classList.add("hidden");   // G1: palco só aparece depois de entrar num papel
  status("crie uma sala e chame um amigo — ou entre com o código que te passaram.");
}
$("btnCriar").onclick = ()=>{ armaSom();               // destrava áudio no iOS (gesto do usuário)
  if(!normSala(roomInput.value)) roomInput.value = novaSala();   // initRoom já pôs um código; garante um
  location.hash = normSala(roomInput.value);
  compFamiliar = true;   // MODO ÚNICO: palpite falado, o mímico aponta quem acertou, quem acertou mimica a seguir
  entraFesta(true, true); };
$("btnEntrar").onclick = ()=>{ armaSom(); const f=$("joinForm"); f.classList.toggle("hidden");
  if(!f.classList.contains("hidden")) $("codeIn").focus(); };
$("codeIn").addEventListener("input", ()=>{ $("codeIn").value = normSala($("codeIn").value);
  $("joinErr").classList.add("hidden"); });
$("joinForm").addEventListener("submit",(e)=>{ e.preventDefault(); armaSom();
  const code = normSala($("codeIn").value);
  if(code.length < 3){ const er=$("joinErr"); er.textContent="digita o código que o amigo te passou 🙂";
    er.classList.remove("hidden"); $("codeIn").focus(); return; }
  roomInput.value = code; location.hash = code;
  entraFesta(false, true); });   // entrar por código = entrar num COMPETITIVO (o padrão). Sala clássica se entra pelo link ?g=1.

// ENTRADA (A3 + G1):
//  1) partida em andamento nesta sala (reload do rodízio) -> retoma o papel salvo, DIRETO;
//  2) senão, quem abriu o link do CONVITE (?g=1) entra DIRETO como ADIVINHADOR (sem atrito);
//  3) senão, load limpo -> MENU: Criar sala (vira mímico) ou Entrar numa sala (vira adivinhador).
// ==================== VOZ NO JOGO (bate-papo P2P, sem conta/serviço) — Parte 1: 2 pessoas ====================
// Camada de ÁUDIO PRÓPRIA: um RTCPeerConnection só de áudio entre os 2 jogadores, sinalizado pelo MESMO
// relay (pipe.papoSend/onPapo, roteado por m.papo). NÃO encosta no vídeo do jogo -> 2P intacto.
// Tipo Fortnite: aperta 🔊, libera o mic, e fala. Sem serviço, sem conta, sem aba nova. STUN só (como o vídeo).
let papoOn=false, papoPc=null, papoStream=null, papoPeer=null, papoAudio=null, papoAnuncio=null;
function papoSuportada(){ return !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia); }
function papoBtn(){ const b=$("btnPapo"); if(b){ b.classList.toggle("on", papoOn); b.setAttribute("aria-pressed", papoOn?"true":"false"); } }
function papoSouOfertante(){ return pipe && papoPeer && String(pipe.MYID) > String(papoPeer); }   // regra determinística: 1 só oferta (sem glare)

async function papoLiga(){
  if(!pipe || papoStream) return;
  try{ papoStream = await navigator.mediaDevices.getUserMedia({ audio:true, video:false }); }
  catch(e){ status("🔊 microfone bloqueado — libera nas permissões pra falar."); return; }
  papoOn=true; papoBtn(); status("🔊 microfone ligado — pode falar!");
  try{ pipe.papoSend({ t:"pronto" }); }catch(_){}
  papoTalvez();
  if(!papoAnuncio) papoAnuncio=setInterval(()=>{ if(papoOn && (!papoPc || papoPc.connectionState!=="connected")){ try{ pipe.papoSend({ t:"pronto" }); }catch(_){}; papoTalvez(); } }, 2500);
}
function papoDesliga(){
  papoOn=false; papoBtn();
  try{ pipe && pipe.papoSend({ t:"tchau" }); }catch(_){}
  if(papoAnuncio){ clearInterval(papoAnuncio); papoAnuncio=null; }
  papoFecha();
}
function papoFecha(){
  try{ papoPc && papoPc.close(); }catch(_){}
  try{ papoStream && papoStream.getTracks().forEach(t=>t.stop()); }catch(_){}
  if(papoAudio){ try{ papoAudio.srcObject=null; papoAudio.remove(); }catch(_){} papoAudio=null; }
  papoPc=null; papoStream=null;
}
function papoToggle(){ armaSom(); papoOn ? papoDesliga() : papoLiga(); }
function papoTalvez(){ if(!papoOn || !papoPeer || papoPc) return; if(papoSouOfertante()) papoCriaPc(true); }
function papoCriaPc(ofertante){
  if(papoPc || !papoStream) return;
  papoPc = new RTCPeerConnection(ICE);
  papoStream.getTracks().forEach(t=> papoPc.addTrack(t, papoStream));
  papoPc.onicecandidate = e=>{ if(e.candidate) try{ pipe.papoSend({ t:"ice", c:e.candidate.toJSON() }); }catch(_){} };
  papoPc.ontrack = e=>{ if(!papoAudio){ papoAudio=document.createElement("audio"); papoAudio.autoplay=true; papoAudio.setAttribute("playsinline",""); document.body.appendChild(papoAudio); }
    papoAudio.srcObject=e.streams[0]; papoAudio.play().catch(()=>{}); };
  papoPc.onconnectionstatechange = ()=>{ if(papoPc && papoPc.connectionState==="connected") status("🔊 voz conectada — se ouvindo!"); };
  if(ofertante){ papoPc.createOffer().then(o=>papoPc.setLocalDescription(o))
    .then(()=> pipe.papoSend({ t:"offer", sdp:{ type:papoPc.localDescription.type, sdp:papoPc.localDescription.sdp } }))
    .catch(e=> log("papo offer err "+(e&&e.message))); }
}
function papoRecebe(m){
  if(!m) return;
  if(m.t==="pronto"){ papoPeer=m.from;
    if(papoOn){ if(papoPc && papoPc.localDescription && papoSouOfertante()){ try{ pipe.papoSend({ t:"offer", sdp:{ type:papoPc.localDescription.type, sdp:papoPc.localDescription.sdp } }); }catch(_){} } else papoTalvez(); }
    return; }
  if(m.t==="tchau"){ papoFecha(); return; }
  if(!papoOn) return;   // não estou na voz -> ignoro a negociação
  if(m.t==="offer"){ papoPeer=m.from; if(!papoPc) papoCriaPc(false);
    papoPc.setRemoteDescription(m.sdp).then(()=>papoPc.createAnswer()).then(a=>papoPc.setLocalDescription(a))
      .then(()=> pipe.papoSend({ t:"answer", sdp:{ type:papoPc.localDescription.type, sdp:papoPc.localDescription.sdp } }))
      .catch(e=> log("papo answer err "+(e&&e.message))); return; }
  if(m.t==="answer"){ if(papoPc) papoPc.setRemoteDescription(m.sdp).catch(e=>log("papo setRemote err "+(e&&e.message))); return; }
  if(m.t==="ice"){ if(papoPc && papoPc.remoteDescription){ papoPc.addIceCandidate(m.c).catch(()=>{}); } return; }
}
// ==================== BATE-PAPO POR VOZ DA SALA (festa/competitivo, 3-16) ====================
// O "papo" acima é P2P e só serve a 2. Aqui a voz vai pelo MESMO relay do vídeo — decisão tomada
// com número na mão: /ice devolve {"iceServers":null} (sem TURN, P2P entre redes diferentes falha
// muito, e é justamente o caso da galera), e malha completa com 6 pessoas são 15 conexões de áudio
// no celular. Áudio pelo relay custa ~10 KB/s por pessoa falando, contra 150-280 KB/s que o vídeo
// do mímico já empurra. Detalhes do formato em voz-sala.js.
const vozSala = new VozSala({
  enviar: (m)=>{ try{ festaSig && festaSig.post(m); }catch(_){} },
  onStatus: (t)=>status(t),
  log,
});
let _vozPinta=null;
function vozAtualizaBotoes(){
  const bL=$("vozBtn"), bJ=$("vozJogo"), med=$("vozMedidor"), dica=$("vozDica");
  const on=vozSala.ligada;
  if(bL){ bL.setAttribute("aria-pressed", on?"true":"false");
    bL.textContent = on ? "🎙️ bate-papo ligado — toque pra desligar" : "🎙️ Ativar bate-papo por voz"; }
  if(med) med.classList.toggle("hidden", !on);
  if(bJ){ bJ.classList.toggle("on", on); bJ.setAttribute("aria-pressed", on?"true":"false"); }
  if(dica){
    dica.textContent = !on
      ? "todo mundo da sala se ouve — dá pra combinar e testar o microfone antes de começar"
      : (vozSala.podeFalar ? "fale e veja a barra encher: é assim que você confere o microfone certo"
                           : "na sua vez de mimicar o microfone fecha sozinho — você continua ouvindo");
  }
}
async function vozToggleSala(){
  armaSom();
  if(vozSala.ligada){ vozSala.desliga(); vozAtualizaBotoes(); status("🎙️ bate-papo desligado"); return; }
  const ok=await vozSala.liga();
  vozAtualizaBotoes();
  if(!ok) return;
  status(vozSala.podeFalar ? "🎙️ bate-papo ligado — a sala te ouve" : "🎙️ bate-papo ligado — você ouve (mimicando não fala)");
  if(!_vozPinta) _vozPinta=setInterval(()=>{
    const n=$("vozNivel"); if(n) n.style.width=Math.round(vozSala.nivel*100)+"%";
  }, 90);
}
// O MÍMICO OUVE MAS NÃO FALA. Mímica é sem falar — microfone aberto entregaria a palavra na
// primeira reação sem querer. O fechamento é automático: ninguém precisa lembrar de silenciar.
function vozAplicaPapel(){
  vozSala.defineMudo(compAtivo && compPapel==="mimico");
  vozAtualizaBotoes();
}
// O bate-papo por voz é do FAMILIAR — lá ele não é enfeite, é COMO se joga (o palpite é falado).
// No competitivo normal ele sai, por decisão do dono; e faz sentido: lá se digita, e microfone
// aberto numa corrida por ordem de acerto só atrapalha (quem fala a resposta estraga a disputa).
function vozMostraNoJogo(){
  const b=$("vozJogo"); if(!b) return;
  if(!festaAtiva || !compFamiliar || !vozSala.suportada()){ b.classList.add("hidden"); if(!compFamiliar) vozSala.desliga(); return; }
  b.classList.remove("hidden"); b.onclick=vozToggleSala;
  vozAtualizaBotoes();
}
// ==================== PERMISSÃO DA CÂMERA, UMA VEZ SÓ, NO LOBBY ====================
// O navegador só pergunta "permitir câmera?" na PRIMEIRA vez por site. Pedir aqui, com a pessoa
// parada esperando a partida começar, tira o pedido do pior momento possível — que é a vez dela
// de mimicar, com a sala inteira olhando e o botão 📷 lá embaixo (medido: y=768 numa tela de 844).
// A prévia é pequena de propósito: serve pra confirmar que o navegador pegou a câmera CERTA.
// A trilha é PARADA logo em seguida — a permissão fica, a câmera não. Ninguém é filmado no lobby.
let _camPreparada=false, _camPrevStream=null;
function camPreparadaOk(){ return _camPreparada; }
function camPrepPinta(estado, texto){
  const b=$("camPrepBtn"), d=$("camPrepDica");
  if(b) b.textContent = estado==="ok" ? "📷 câmera pronta ✅" : (estado==="erro" ? "📷 tentar a câmera de novo" : "📷 Preparar a câmera");
  if(d && texto) d.textContent = texto;
}
async function camPrepara(){
  armaSom();
  if(_camPreparada){ camPrepSolta(); camPrepPinta("ok", "tudo certo — na sua vez ela abre sozinha"); return; }
  camPrepPinta("", "pedindo autorização ao navegador…");
  let s=null;
  try{ s = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:"user" }, audio:false }); }
  catch(e){
    log("câmera no lobby negada: "+(e&&e.message));
    camPrepPinta("erro", "o navegador bloqueou. Toque no cadeado 🔒 da barra de endereço e permita a câmera.");
    return;
  }
  _camPreparada=true; _camPrevStream=s;
  const v=$("camPrepPrev");
  if(v){ v.srcObject=s; v.classList.remove("hidden"); try{ await v.play(); }catch(_){} }
  camPrepPinta("ok", "é você? então está tudo certo — na sua vez a câmera abre sozinha");
  // segura a prévia por poucos segundos e SOLTA: o objetivo era a permissão, não filmar ninguém
  clearTimeout(_camPrevT); _camPrevT=setTimeout(camPrepSolta, 6000);
}
let _camPrevT=null;
function camPrepSolta(){
  clearTimeout(_camPrevT); _camPrevT=null;
  const v=$("camPrepPrev");
  if(v){ try{ v.srcObject=null; }catch(_){} v.classList.add("hidden"); }
  try{ _camPrevStream && _camPrevStream.getTracks().forEach(t=>t.stop()); }catch(_){}
  _camPrevStream=null;
}
function camPrepMonta(){
  const b=$("camPrepBtn"); if(!b) return;
  if(!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)){ b.classList.add("hidden"); return; }
  b.onclick=camPrepara;
  // já autorizado antes neste aparelho? o navegador conta, sem abrir a câmera pra descobrir
  try{ navigator.permissions && navigator.permissions.query({name:"camera"}).then(p=>{
    if(p && p.state==="granted"){ _camPreparada=true; camPrepPinta("ok", "já autorizada neste aparelho — na sua vez ela abre sozinha"); }
  }).catch(()=>{}); }catch(_){}
}
function vozMontaLobby(){
  const card=$("vozCard"), b=$("vozBtn"), med=$("vozMedidor"), dica=$("vozDica"); if(!card || !b) return;
  // A CÂMERA todo mundo prepara, nos dois modos. O MICROFONE só aparece no familiar — e lá ele é
  // OBRIGATÓRIO, porque o palpite é falado. Melhor a pessoa descobrir isso no lobby, parada, do
  // que descobrir no meio da partida que não consegue jogar.
  card.classList.remove("hidden");
  const mostraVoz = compFamiliar && vozSala.suportada();
  for(const el of [b, med, dica]) if(el) el.classList.toggle("hidden", !mostraVoz);
  if(!mostraVoz) return;
  b.onclick=vozToggleSala;
  if(dica && !vozSala.ligada) dica.textContent="no Familiar o palpite é FALADO — ligue o microfone e teste antes de começar";
  vozAtualizaBotoes();
}
function papoMostraBotao(){ if(festaAtiva) return;   // papo P2P é a Parte 1 (2 pessoas): na FESTA (3-16) papoRecebe faz papoPeer=último-que-falou e só 1 papoPc -> pareamento aleatório/quebrado. Não oferece o botão até a Parte 2 (malha de voz da festa). 2P (duo) segue igual.
  if(papoSuportada()){ const b=$("btnPapo"); if(b){ b.classList.remove("hidden"); b.onclick=papoToggle; } } }

// ==================== VOZ: adivinhar FALANDO (Web Speech API) ====================
// Camada 1 (voz -> texto -> Juiz): cada frase falada vira um palpite {voz:true}; SÓ o Juiz decide.
// Acerto conta e comemora; o resto é IGNORADO em silêncio (não spamma o mímico com cada frase falada).
// Digitação continua funcionando. PRIVACIDADE: pra virar texto, o áudio vai pro serviço de voz do
// NAVEGADOR (Google no Chrome / Apple no Safari) — não é P2P; por isso é opcional e com aviso.
const _SR = (typeof window!=="undefined") && (window.SpeechRecognition || window.webkitSpeechRecognition);
let _rec=null, _vozOn=false, _vozAviso=false, _vozEnv=new Set();   // _vozEnv: dedup das palavras já mandadas na fala atual
function vozSuportada(){ return !!_SR; }
function vozSetup(){
  if(_rec || !_SR) return;
  _rec = new _SR();
  _rec.lang="pt-BR"; _rec.continuous=true; _rec.interimResults=true; _rec.maxAlternatives=1;
  _rec.onresult=(e)=>{ let interim="";
    for(let i=e.resultIndex; i<e.results.length; i++){ const r=e.results[i]; const txt=(r[0]&&r[0].transcript||"").trim(); if(!txt) continue;
      if(r.isFinal) enviaFala(txt, true); else { interim=txt; enviaFala(txt, false); } }   // manda JÁ no parcial (não espera a pausa) -> pega a palavra no meio da conversa
    // mostra o que ouviu, mas NÃO pisa no "É ISSO!" do acerto (feedback.ok)
    if(interim){ const fb=$("feedback"); if(fb && !fb.classList.contains("ok")){ fb.className="feedback"; fb.textContent="🎤 "+interim; } } };
  _rec.onerror=(e)=>{ log("voz erro: "+e.error);
    if(e.error==="not-allowed"||e.error==="service-not-allowed"){ vozDesliga(); status("🎤 microfone bloqueado — libera nas permissões, ou usa a digitação."); } };
  _rec.onend=()=>{ if(_vozOn){ try{ _rec.start(); }catch(_){} } };   // continuous corta sozinho -> reinicia enquanto ligado
}
function enviaFala(txt, final){
  txt=String(txt||"").trim(); if(!txt) return;
  if(compAtivo){   // UX: adivinhar FALANDO também no competitivo/festa — a fala vira palpite do protocolo comp
    if(compPapel!=="adivinhador" || compMeuAcertei) return;
    const envC=(t)=>{ t=t.trim(); const k=t.toLowerCase(); if(!k || _vozEnv.has(k)) return; _vozEnv.add(k);
      compEnvia({ ev:"palpite", g:t.slice(0,80), voz:true });   // voz:true = o mímico julga em silêncio (sem "nope" a cada frase)
      if(souHost && meuCid) compPalpiteCids.add(meuCid); };     // 3c-3: o host não recebe o próprio palpite -> registra local
    if(final) envC(txt);
    for(const w of txt.split(/\s+/)) if(w.length>=3) envC(w);
    if(_vozEnv.size>200) _vozEnv.clear();
    if(final) _vozEnv.clear();
    return;
  }
  if(!pipe || role!=="adivinhador") return;
  ultimoPalpiteT=performance.now();
  // manda a FRASE inteira (só no FINAL — pega alvo composto) E cada PALAVRA (já no parcial -> responsivo).
  // Isolada, o Juiz aplica a tolerância a erro de fala (~1-2 letras). Dedup por fala pra não reenviar a mesma.
  // Silencioso: só o ACERTO comemora; o resto o mímico ignora (o Juiz é o filtro).
  const env=(t)=>{ t=t.trim(); const k=t.toLowerCase(); if(!k || _vozEnv.has(k)) return; _vozEnv.add(k); pipe.sendData({ t:"palpite", g:t, voz:true }); };
  if(final) env(txt);
  for(const w of txt.split(/\s+/)) if(w.length>=3) env(w);
  if(_vozEnv.size>200) _vozEnv.clear();
  if(final) _vozEnv.clear();   // nova fala -> zera o dedup (a próxima frase começa limpa)
}
function vozLiga(){
  if(!_SR){ status("🎤 seu navegador não reconhece voz — usa a digitação (Chrome/Android funciona melhor)."); return; }
  vozSetup();
  if(!_vozAviso){ _vozAviso=true; status("🎤 pra ouvir seu palpite, o navegador usa o serviço de voz dele (o áudio sai do aparelho pra virar texto). O vídeo continua P2P."); }
  _vozOn=true; _vozEnv.clear(); try{ _rec.start(); }catch(_){}
  const b=$("btnVoz"); if(b){ b.classList.add("on"); b.setAttribute("aria-pressed","true"); }
  const p=$("palpite"); if(p) p.placeholder="🎤 fala o palpite… (ou digite)";
}
function vozDesliga(){
  _vozOn=false; try{ _rec && _rec.stop(); }catch(_){}
  const b=$("btnVoz"); if(b){ b.classList.remove("on"); b.setAttribute("aria-pressed","false"); }
  const p=$("palpite"); if(p) p.placeholder="digite seu palpite e Enter…";
}
function vozToggle(){ _vozOn ? vozDesliga() : vozLiga(); }
window.__vozSim = (t)=>enviaFala(t, true);   // teste sem microfone: __vozSim("gato") simula uma fala reconhecida

// ==================== FESTA (1 mímico + até 15 adivinhadores) — Fase 2: LOBBY ====================
// Só o lobby: entrada, apelidos, roster (host-gated). O jogo (vídeo 1->N, papéis, placar) vem nas
// próximas fases. TUDO aqui é alcançável só pela festa (#btnFesta ou link ?f=1) — o 2P não passa por nada.
// Protocolo pelo relay WS que já existe (envelope type:"festa"; o server carimba m.cid anti-spoof):
//   {type:"festa", t:"eu", pid, nome}       cliente -> quem sou eu (re-anuncia ao (re)conectar e ao trocar apelido)
//   {type:"festa", t:"roster", lista:[...]}  host    -> fonte única do roster (re-emite a cada mudança + a cada 2s)
//   {type:"festa", t:"start"}                host    -> começar (placeholder na Fase 2)
let festaSig=null, souHost=false, meuCid=null, hostRoster=null, festaRosterTimer=null, festaComecou=false, compHostCid=null;
let _festaRosterVisto=false, _festaPeers=1;   // UX-16: o convidado só relaxa quando o roster AUTENTICADO do host chega
let compAtivo=false, compJogo=null, compCoop=false;   // COMPETITIVO: compAtivo = motor de turnos ligado; compCoop = FESTA (mesmo motor, pontuação flat +1); compJogo = estado do competitivo.js (só o HOST é a autoridade do placar)

function meuPid(){   // id persistente do jogador (sobrevive ao reload do rodízio) — mesmo padrão do camTok
  try{ let p=sessionStorage.getItem("gest_pid");
    if(!p){ p=(crypto.randomUUID?crypto.randomUUID():("p"+Math.random())).replace(/-/g,"").slice(0,12); sessionStorage.setItem("gest_pid",p); }
    return p; }catch(_){ return "p"+Math.floor(Math.random()*1e9); }
}
function meuHostTok(){   // BUG-seq: segredo LOCAL do host pra provar posse da sala ao servidor (nunca vai pro convidado nem pro link). Sobrevive ao reload/reconexão.
  try{ let t=sessionStorage.getItem("gest_hosttok");
    if(!t){ t=(crypto.randomUUID?crypto.randomUUID():("h"+Math.random()+Math.random())).replace(/-/g,""); sessionStorage.setItem("gest_hosttok",t); }
    return t; }catch(_){ return "h"+Math.floor(Math.random()*1e9); }
}
function normNome(s){ return String(s==null?"":s).replace(/[<>]/g,"").replace(/\s+/g," ").trim().slice(0,16); }
function meuNome(){ return normNome($("festaNick") && $("festaNick").value) || normNome(meuNomeSalvo()) || normNome(sessionStorage.getItem("gest_nome")); }
// O ?diag=1 VIAJA NO CONVITE. Sem isto só o anfitrião gravaria a caixa-preta — e ele quase
// nunca é quem tem o problema: quem some é o mímico, quem perde a vez é o convidado, quem
// recarrega é o celular que estourou a memória. Playtest com metade da sala sem registro não
// responde nada. Fora do modo diagnóstico o link continua exatamente como era.
function inviteUrlFesta(){
  const modo = compFamiliar ? "?fm=1" : "?cp=1";
  const dg = /[?&]diag=1/.test(location.search) ? "&diag=1" : "";
  return location.origin + location.pathname + modo + dg + "#" + normSala(roomInput.value);
}

function entraFesta(host, comp){
  if(festaSig) return;                 // uma conexão por aba
  festaAtiva = true; souHost = !!host; compAtivo = !!comp;   // COMPETITIVO reusa TODO o lobby da festa; só troca rótulos + o que festaInicia dispara
  // REVISÃO /festa: o anfitrião que RECARREGA (F5, ou a aba descartada por memória no celular — o caminho
  // mais provável de "o host caiu") voltava como visitante comum: a sala ficava sem autoridade e ninguém
  // mais orquestrava os turnos. Lembrar quem é o dono da sala nesta aba resolve — o token já sobrevive ao
  // reload (sessionStorage), então ele reivindica a sala de volta assim que reconecta.
  if(souHost) try{ sessionStorage.setItem("gest_festa_host", JSON.stringify({ sala: normSala(roomInput.value), comp: !!comp })); }catch(_){}
  // (o campo emJogo entra depois, quando a partida realmente começa — ver marcaEmJogo)
  ["lobby","salaSet","rolePick"].forEach(id=>$(id)?.classList.add("hidden"));
  document.querySelector(".stage")?.classList.add("hidden");
  const painel=$("festaLobby"); if(!painel){ status("modo indisponível aqui"); return; }
  painel.classList.remove("hidden");
  camPrepMonta();    // pede a câmera AQUI: o navegador só pergunta uma vez por site
  vozMontaLobby();   // o bate-papo aparece JÁ no lobby: é ali que dá tempo de testar o microfone
  if(compAtivo){ const hd=$("festaLobby").querySelector(".festa-head");   // UX-18: o lobby do competitivo não fala mais "festa"
    if(hd && hd.childNodes[0] && hd.childNodes[0].nodeType===3) hd.childNodes[0].nodeValue = compFamiliar ? "🗣️ " : "🏆 ";
    const b=hd?hd.querySelector("b"):null; if(b) b.textContent = compFamiliar ? "Familiar" : "Competitivo";
    const bc=$("festaComecar"); if(bc) bc.textContent = compFamiliar ? "▶️ Começar o familiar" : "▶️ Começar o competitivo";
    const cp=$("festaCopiar"); if(cp) cp.textContent="📨 Chamar mais gente"; }
  const sala = normSala(roomInput.value);
  if($("festaSalaIn")) $("festaSalaIn").value = sala;
  const nsv=normNome(sessionStorage.getItem("gest_nome")); if(nsv && $("festaNick")) $("festaNick").value=nsv;
  // CONVIDAR É DE TODOS, não só de quem abriu a sala. Isto estava inteiro dentro do if(souHost), e
  // numa família quem lembra do primo é quase sempre o convidado, não o anfitrião — o convite morria
  // na primeira pessoa. O QR continua só do anfitrião (ele é quem tem a tela parada na mesa); o
  // botão de mandar o link passa a existir para todo mundo.
  { const cp=$("festaCopiar");
    if(cp){ const rotC=cp.textContent;
      cp.onclick=async()=>{ const url=inviteUrlFesta();
        // O share nativo estava só no caminho 2P, que saiu do menu — aqui tinha regredido pra
        // "copiei um link, e agora?". No celular, que é onde a família está, a diferença é abrir o
        // WhatsApp com a mensagem pronta em vez de a pessoa ter que escrevê-la.
        const texto = "Bora jogar mímica? 🎭 Entra na minha sala:";
        try{
          if(navigator.share){ await navigator.share({ title:"GESTICULA!", text:texto, url }); return; }
          await navigator.clipboard.writeText(texto+" "+url);
          cp.textContent="✅ convite copiado!"; setTimeout(()=>cp.textContent=rotC,1600);
        }catch(err){
          if(err && err.name==="AbortError") return;   // a pessoa fechou a folha de partilha; não é erro
          try{ window.prompt("Copie e mande pra galera:", url); }catch(_){}
        } }; } }
  if(souHost){
    hostRoster = new Map();             // chave "self" (eu) + o cid de cada convidado -> {pid,nome,ordem}
    festaRosterTimer = setInterval(emiteRoster, 2000);   // pega quem entrou no meio (padrão do re-anúncio de rodada)
    $("festaInvite")?.classList.remove("hidden");
    try{ drawQR($("festaQr"), inviteUrlFesta(), {moduleSize:6, dark:"#2e3a4e", light:"#fff6e9"}); }catch(_){}
    { const cf=$("festaCfg"); if(cf){ cf.classList.remove("hidden");   // ⚙️ só o anfitrião configura a partida
        const pt=$("cfgPontos"); if(pt) pt.value = "corrida";
        // FAMILIAR: "Rodadas" e "Pontuação" não existem — o rodízio não é fixo (quem acerta mimica
        // a seguir) e a pontuação é fechada em +1/+1. O que sobra escolher é ATÉ QUANTOS PONTOS.
        { const ehFam = !!compFamiliar;
          const pai=(id)=>{ const el=$(id); return el ? el.closest("label") : null; };
          pai("cfgVoltas")?.classList.toggle("hidden", ehFam);
          pai("cfgPontos")?.classList.toggle("hidden", ehFam);
          $("cfgAlvoL")?.classList.toggle("hidden", !ehFam); }
        const dica=$("cfgDica");
        const pinta=()=>{ if(!dica) return; const v=parseInt(($("cfgVoltas")||{}).value||"1",10)||1;
          const n=Math.max(2, _festaPeers||2), turnos=n*v;
          dica.textContent = "com "+n+" pessoa"+(n===1?"":"s")+" e "+v+" rodada"+(v===1?"":"s")+" são "+turnos+" turnos"
            + (v===1 ? " — aumente as rodadas pra cada um atuar mais de uma vez." : " (cada um atua "+v+"×).");
          festaCfgSalva(); };
        ["cfgVoltas","cfgTempo","cfgBaralho","cfgPontos"].forEach(id=>{ const el=$(id); if(el) el.onchange=pinta; });
        festaCfgRestaura(); pinta(); } }
    const bc=$("festaComecar"); if(bc){ bc.classList.remove("hidden"); bc.disabled=true;
      bc.onclick=()=>{ if(!souHost||festaComecou) return; armaSom();
        const cfg=compLeCfg();   // ⚙️ o que o host escolheu vale pra sala inteira
        const sm={type:"festa",t:"start",modo: compAtivo?"comp":"festa", cfg};   // HARDEN: o start era fire-once (1 post). Um convidado com hiccup de WS no instante do clique perdia o pacote e ficava preso no lobby. Re-emite ~4s (mesmo padrão do fimRodada); festaInicia é idempotente (festaComecou) e o pipe do jogo ignora start solto (sem role). BUG-G: carrega o modo (fecha a corrida roster-vs-start).
        try{ festaSig.post(sm); }catch(_){}
        const rs=setInterval(()=>{ try{ festaSig.post(sm); }catch(_){} }, 700); setTimeout(()=>clearInterval(rs), 4000);
        festaInicia(); }; }
    status(compAtivo ? "🏆 sua sala competitiva está pronta — chame os jogadores pelo QR/link!"
                     : "🎉 sua festa está criada — chame a galera pelo QR/link!");   // UX-18
  } else {
    $("festaWait")?.classList.remove("hidden");
    status(compAtivo ? "🏆 você entrou no jogo — espera o anfitrião começar."
                     : "🎉 você entrou na festa — espera o anfitrião começar.");     // UX-18
  }
  festaSig = new WSTransport(wsUrlSameOrigin(), sala, { log, hostTok: souHost ? meuHostTok() : null });   // host leva o token no join -> reave a vaga reservada se cair com a sala no teto
  // UX-21: o plano grátis do Render dorme — sem aviso, a 1ª conexão parecia TRAVADA por 30-50s. Frases que rodam
  // até o 1º "sys" chegar (o mesmo padrão do jogo em novoPipe, com um pouco mais de companhia).
  const stEntrada=$("status").textContent;
  let _fsOk=false, _fsN=0, _fsTimer=null;
  const FRASES_ACORDA=["🔌 acordando o servidor… na 1ª vez leva ~30s, segura aí","☕ já tá quase — o servidor estava cochilando","🎭 montando o palco… já vai"];
  const _fsTick=()=>{ if(_fsOk) return; status(FRASES_ACORDA[_fsN++ % FRASES_ACORDA.length]); _fsTimer=setTimeout(_fsTick, 5000); };
  _fsTimer=setTimeout(_fsTick, 3000);
  festaSig.onsys = (m)=>{
    if(!_fsOk){ _fsOk=true; clearTimeout(_fsTimer); status(stEntrada); }   // UX-21: conectou -> devolve o status de entrada
    onSysHostAuth(m, festaSig);   // BUG-seq: host reivindica a sala + todos ancoram o cid autenticado do host (lobby + competitivo, que reusa este onsys)
    if(m.error){ if(/cheia|cheio|lotad/i.test(m.error)) mostraSalaCheia(m.error); else status("⚠️ "+m.error); return; }
    if(typeof m.peers==="number"){
      _festaPeers=m.peers;
      if($("festaCount")) $("festaCount").textContent = m.peers;
      // BUG /festa: no motor de turnos quem atualiza o "N na sala" do gamebar é o onsys do novoPipe — e o
      // comp/festa NÃO passa por ele (o Pipe é criado direto com o festaSig). O contador ficava travado em "1"
      // a partida inteira, ao lado de uma tabela com 4, 7, 16 pessoas.
      { const pe=$("peers"); if(pe) pe.textContent = m.peers; }
      lastPeers = m.peers; diag("peers", { n:m.peers });
      if(souHost){ const b=$("festaComecar"); if(b){ b.disabled = m.peers < 2;   // UX-17: o botão cinza agora EXPLICA por quê
        b.textContent = m.peers<2 ? "⏳ esperando alguém entrar…" : (compAtivo ? "▶️ Começar o competitivo" : "▶️ Começar a festa"); } }
      festaAnunciaEu();                 // (re)apresenta quem sou eu a cada mudança de sala
    }
  };
  festaSig.onmessage = (m)=>{
    if(m && m.type==="voz"){ vozSala.recebe(m); return; }   // bate-papo da sala JÁ no lobby: é lá que se testa o microfone
    if(!m || m.type!=="festa") return;
    if(m.t==="eu"){ if(souHost) hostRecebeEu(m); }
    else if(m.t==="roster"){ if(!souHost && m.cid===compHostCid){ _festaRosterVisto=true; adotaModo(m.modo); renderRoster(m.lista||[]); } }   // BUG-seq: só o roster do host AUTENTICADO (senão um convidado forja jogadores/modo). UX-16: roster autenticado = tem festa/comp de verdade aqui.
    else if(m.t==="start"){ if(souHost || m.cid!==compHostCid) return;   // BUG-seq: só o host AUTENTICADO começa (start forjado/2º start ignorado — fecha o sequestro por corrida)
      _festaRosterVisto=true; adotaModo(m.modo); if(!festaComecou) compAplicaCfg(m.cfg); festaInicia(); }   // ⚙️ adota a configuração do host ANTES de entrar no jogo (o start é re-emitido: não deixa mudar no meio)
  };
  // UX-16: armadilha do CLÁSSICO — o amigo criou uma sala clássica (2P), ditou o código, e eu entrei por
  // "Entrar numa sala" (que cai aqui no lobby festa/comp). O host clássico não fala este protocolo -> eu
  // ficava preso no "espera o anfitrião" PRA SEMPRE. Se em ~9s ninguém autenticado apareceu, dou saída.
  if(!souHost){
    let trapDesde=null, _trapMostrei=false;
    const trapT=setInterval(()=>{
      if(festaComecou || _festaRosterVisto){ clearInterval(trapT);
        if(_trapMostrei){ $("salaCheiaCard")?.classList.add("hidden"); $("btnEntrarClassico")?.classList.add("hidden"); } return; }
      if(!_fsOk){ trapDesde=null; return; }              // REVISÃO-UX: cold start do Render NÃO conta — o relógio da armadilha só anda com o WS conectado
      if(trapDesde==null){ trapDesde=Date.now(); return; }
      if(Date.now()-trapDesde < 9000) return;
      const card=$("salaCheiaCard"); if(!card) return;
      if(!card.classList.contains("hidden") && !_trapMostrei) return;   // outro card (sala cheia) está na tela — não atropela
      _trapMostrei=true;
      if(_festaPeers>=2){
        $("salaCheiaHead").textContent="🤔 ninguém está comandando um jogo aqui";
        $("salaCheiaTxt").textContent="tem gente na sala, mas nenhuma festa/competitivo aberto. Se o amigo criou uma sala CLÁSSICA (2 pessoas), entra como adivinhador dele:";
        const bc=$("btnEntrarClassico"); if(bc){ bc.classList.remove("hidden");
          bc.onclick=()=>{ armaSom(); location.href=location.origin+location.pathname+"?g=1#"+normSala(roomInput.value); }; }
      } else {
        $("salaCheiaHead").textContent="🤔 essa sala está vazia por enquanto";
        $("salaCheiaTxt").textContent="confere o código com o amigo — ou crie a sua própria sala e chame ele.";
        $("btnEntrarClassico")?.classList.add("hidden");
      }
      card.classList.remove("hidden");
    }, 3000);
  }
  $("festaNick")?.addEventListener("input", ()=>{ const el=$("festaNick"); if(el) el.value=normNome(el.value);
    try{ sessionStorage.setItem("gest_nome", meuNome()); }catch(_){}; festaAnunciaEu(); });
  festaAnunciaEu();
}
function meuSegredo(){   // R4: segredo LOCAL do jogador pra provar posse do PRÓPRIO pid. O pid é PÚBLICO (vai no roster); só o segredo (que NÃO viaja no roster) distingue reconexão legítima de forja do pid alheio.
  try{ let s=sessionStorage.getItem("gest_seg");
    if(!s){ s=(crypto.randomUUID?crypto.randomUUID():("s"+Math.random()+Math.random())).replace(/-/g,""); sessionStorage.setItem("gest_seg",s); }
    return s; }catch(_){ return "s"+Math.floor(Math.random()*1e9); }
}
function festaAnunciaEu(){
  if(!festaSig) return;
  try{ festaSig.post({ type:"festa", t:"eu", pid:meuPid(), nome:meuNome(), av:meuAv(), seg:meuSegredo() }); }catch(_){}
  if(souHost) hostAddSelf();            // o host não recebe a própria msg (relay só manda pros outros)
}
// BATIMENTO DE PRESENÇA. O t:"eu" só era enviado quando o contador de peers mudava — então uma entrada
// do hostRoster NUNCA saía, nem quando a pessoa fechava o app. O rodízio continuava chamando o pid dela:
// ninguém virava mímico, ninguém ganhava o botão 📷, e a sala queimava o turno inteiro olhando pro vazio.
// (Era o "às vezes é a vez de alguém e não tem a opção de ligar a câmera" relatado pelo dono.)
// Espelha o re-emit de "start" do host: 3s, barato (uma mensagem minúscula por jogador).
const PRESENCA_MS = 3000, PRESENCA_VALIDADE = 11000;   // 11s = perde 3 batimentos seguidos antes de ser dado como fora
let festaPresencaTimer=null;
function festaPresencaLiga(){
  if(festaPresencaTimer) return;
  festaPresencaTimer=setInterval(()=>{ if(festaSig) festaAnunciaEu(); }, PRESENCA_MS);
}
function hostAddSelf(){
  if(!souHost || !hostRoster) return;
  const agora=Date.now(), pid=meuPid(), nome=meuNome()||"Anfitrião", av=meuAv();
  let mudou=false;
  if(!hostRoster.has("self")){ hostRoster.set("self", { pid, nome, av, ordem:0, visto:agora }); mudou=true; }
  else { const e=hostRoster.get("self");
    if(e.pid!==pid || e.nome!==nome || e.av!==av) mudou=true;
    e.pid=pid; e.nome=nome; e.av=av; e.visto=agora; }
  if(mudou) emiteRoster();
}
// O pid tem alguém VIVO por trás?
//
// AUSÊNCIA DE PROVA NÃO É PROVA DE AUSÊNCIA. O carimbo `visto` só existe porque o cliente novo bate
// ponto a cada 3s. Um convidado servido do cache com a versão ANTERIOR anuncia t:"eu" na entrada e
// mais nada — e seria dado como fora, perdendo a vez em silêncio. Por isso só declaro alguém ausente
// depois de PROVAR que ele batia ponto: duas batidas com intervalo curto entre elas. Quem nunca
// mostrou esse ritmo é sempre tratado como presente (o comportamento de antes desta mudança).
function pidVivo(pid){
  if(!hostRoster) return true;                          // sem roster não dá pra afirmar ausência
  const alvo=String(pid), agora=Date.now();
  let achou=false;
  for(const [cid,e] of hostRoster){
    if(!e || String(e.pid)!==alvo) continue;
    achou=true;
    if(cid==="self") return true;                       // eu mesmo: sempre vivo
    if(!e.batendo) return true;                         // cliente que não bate ponto: nunca declaro ausente
    if(agora-(e.visto||0) < PRESENCA_VALIDADE) return true;
  }
  return achou ? false : true;                          // pid que nem está no roster: deixa o fluxo antigo decidir
}
function hostRecebeEu(m){
  if(!souHost || !hostRoster || !m.cid) return;
  const pid=String(m.pid||""), seg=String(m.seg||""), av=avNorm(m.av);   // avNorm: o índice vem de fora, então entra normalizado
  if(!pid || pid===meuPid()) return;   // R4: convidado NÃO reivindica o pid do host (o host se registra por hostAddSelf)
  // BUG-D + R4: mesmo jogador (pid) reconectando ganha um cid NOVO -> troca a entrada antiga pela nova. MAS autentica o
  // vínculo: um cid só assume um pid que já é de OUTRO cid se provar posse com o MESMO segredo (reconexão do mesmo aparelho).
  // Sem isto, um convidado forja t:eu com o pid alheio (público via roster) e apaga a vítima -> nega pontos / sequestra o mímico.
  for(const [cid,e] of hostRoster){
    if(cid==="self" || cid===m.cid || !e || String(e.pid)!==pid) continue;
    if(!e.seg || (seg && e.seg===seg)) hostRoster.delete(cid);   // mesmo segredo (ou entrada antiga sem seg, no rollout) -> reconexão legítima: troca o cid
    else return;                                                  // já tem seg e não bate -> roubo de pid: ignora a reivindicação
  }
  // Nome vazio virava "?" na revelação ("🥇 ? cravou primeiro") e na tabela. Fecha na FRONTEIRA:
  // com um nome garantido aqui, os quatro pontos que liam o nome deixam de precisar de remendo.
  const nome = normNome(m.nome) || ("Jogador "+(hostRoster.size+1));
  const agora = Date.now();
  // O batimento de 3s passa por aqui: re-emitir o roster a cada batida de cada jogador multiplicaria o
  // tráfego por N sem nada mudar. Só reemite quando o CONTEÚDO muda; `visto` é carimbo local.
  let mudou=false;
  if(!hostRoster.has(m.cid)){ hostRoster.set(m.cid, { pid, nome, av, ordem:hostRoster.size, seg, visto:agora, batendo:false }); mudou=true; }
  else { const e=hostRoster.get(m.cid);
    if(e.pid!==pid || e.nome!==nome || e.av!==av) mudou=true;
    // "batendo" = já vi DUAS mensagens deste cid com intervalo curto. É a prova de que ele roda o
    // cliente com batimento; só a partir daí o silêncio dele significa alguma coisa.
    if(agora-(e.visto||0) <= PRESENCA_MS*2) e.batendo=true;
    e.pid=pid; e.nome=nome; e.av=av; if(seg) e.seg=seg; e.visto=agora; }
  if(mudou) emiteRoster();
}
function listaRoster(){
  const arr=[];
  if(hostRoster) for(const [cid,e] of hostRoster) arr.push({ pid:e.pid, nome:e.nome, av:avNorm(e.av), ordem:e.ordem, host: cid==="self" });
  arr.sort((a,b)=> a.ordem-b.ordem);
  return arr;
}
function emiteRoster(){
  if(!souHost || !festaSig) return;
  const lista=listaRoster();
  try{ festaSig.post({ type:"festa", t:"roster", lista, modo: (compAtivo && !compCoop)?"comp":"festa" }); }catch(_){}   // BUG-G: anuncia o modo REAL do host (o convidado do "Entrar por código" chutava competitivo). UX-8: festa no motor comp segue se anunciando "festa".
  renderRoster(lista);
}
function adotaModo(modo){   // BUG-G: o convidado adota o modo do host antes do "start" (senão festa+entrada-por-código trava esperando um turno competitivo que nunca vem)
  if(souHost || festaComecou || (modo!=="comp" && modo!=="festa")) return;
  const querComp=(modo==="comp"); if(compAtivo===querComp) return;
  compAtivo=querComp;
  const b=$("festaLobby")?.querySelector(".festa-head b"); if(b) b.textContent=querComp?"Competitivo 🏆":"Festa";
}
function aplicaHostCid(hc){   // BUG-seq: convidado ancora o cid do host (autenticado pelo servidor). Atualiza no reconnect do host -> vídeo/eventos com cid novo voltam a ser aceitos (fecha a regressão de reconexão).
  if(!hc || souHost) return;
  compHostCid = hc;
  if(pipe && !compAtivo && pipe.role==="adivinhador") pipe.mimicoCid = hc;   // festa: refresca o gate do vídeo do host
}
// BUG-seq: host-auth compartilhado — precisa valer no onsys do LOBBY (entraFesta) E no do JOGO (novoPipe), senão a
// reconexão DURANTE a partida não re-reivindica/re-ancora. host re-reivindica a sala (token) a cada (re)conexão;
// todos ancoram o cid do host que o SERVIDOR carimba.
function onSysHostAuth(m, sig){
  if(m.you){
    meuCid=m.you;
    if(souHost && sig){ try{ sig.post({ type:"claimhost", tok: meuHostTok() }); }catch(_){} }
    // RE-ANCORAGEM DO MÍMICO. O cid é sorteado por CONEXÃO (server.js): quando o mímico do turno cai e
    // volta, ele ganha um cid novo, mas os convidados só atualizam compMimicoCid no ev:"turno" — que
    // sai uma vez por turno. Até o turno seguinte, o gate de frame (compRecebe, type:"frame") descartava
    // 100% dos quadros: medido em produção, 119 quadros chegando e 0 desenhados. O host já tinha esse
    // conserto (aplicaHostCid); o mímico não. Quem sou EU e sou o mímico da vez: re-anuncio meu cid novo.
    diag("meu-cid", { cid:meuCid, souHost });
    if(compAtivo && compPapel==="mimico" && compMimicoPid===String(meuPid())){
      diag("mimico-reancora", { novo:meuCid });
      compMimicoCid=meuCid;
      // ORDEM IMPORTA: o host só aceita o cid novo se conseguir mapeá-lo pro pid que está mimicando,
      // e esse mapeamento vem do t:"eu". Anuncio a identidade ANTES — mesmo socket, ordem preservada.
      try{ festaAnunciaEu(); }catch(_){}
      try{ compEnvia({ ev:"mimcid", cid:meuCid }); }catch(_){}
      if(souHost) compHostReancora(meuCid);
    }
  }
  // NEGADO: eu me achava anfitrião e o servidor diz que a sala é de outro. Acontece quando eu saí,
  // a sala foi passada adiante, e eu voltei. Desço de cargo ANTES de qualquer outra coisa — senão
  // ficam dois hosts orquestrando turnos, e o meu não é o que a sala escuta.
  if(m.negado && souHost){ diag("host:claim-negado", { host:m.host }); demiteHost(m.host); return; }
  if(m.host) aplicaHostCid(m.host);
  // MIGRAÇÃO: o servidor me apontou como anfitrião da sala e eu não era. Só acontece quando o dono
  // original ficou HOST_GRACA_MS fora — o servidor escolhe o mais antigo que ainda está conectado,
  // então não há eleição entre convidados nem risco de dois hosts.
  if(m.host && meuCid && m.host===meuCid && !souHost) assumeHostDaSala(!!m.promovido);
}
// Volto a ser convidado comum: solto a autoridade e paro de falar como host.
function demiteHost(hostCid){
  diag("host:desci", { agora:hostCid });
  souHost=false;
  if(festaRosterTimer){ clearInterval(festaRosterTimer); festaRosterTimer=null; }
  hostRoster=null; compJogo=null;                  // não sou mais a fonte da verdade do rodízio
  clearTimeout(compTimer); clearTimeout(compProntoSafety);
  if(hostCid){ compHostCid=hostCid; }              // aplicaHostCid saía cedo enquanto souHost era true
  festaAnunciaEu();                                // me reapresento pro host de verdade me pôr no roster
  status("👋 alguém assumiu a sala enquanto você estava fora — você voltou como jogador.");
}
// Assume a sala e RECONSTRÓI a partida. O que eu tenho como convidado:
//   ultimoRoster  -> quem está na sala e em que ORDEM entrou (= a ordem do rodízio)
//   compPlacar    -> pontos de cada um (o host transmitia a cada acerto, então está em dia)
//   compTurnoN    -> em que turno a partida estava
// O que eu NÃO tenho: quem já tinha acertado NESTE turno. Por isso o turno em curso é descartado e
// eu começo o SEGUINTE — perder um turno é muito melhor que herdar um placar torto, e evita ter que
// reconstruir `acertaram` a partir de nada.
function assumeHostDaSala(promovido){
  diag("host:assumi", { promovido:!!promovido, emPartida:!!(compAtivo&&festaComecou), turnoN:compTurnoN, jogadores:(compPlacar||[]).length });
  souHost=true;
  try{ festaSig && festaSig.post({ type:"claimhost", tok: meuHostTok() }); }catch(_){}   // amarra o MEU token: sobrevivo à minha própria reconexão
  if(!compAtivo || !festaComecou){ hostRoster=hostRoster||new Map(); hostAddSelf(); return; }   // ainda no lobby: basta virar autoridade

  const base = (ultimoRoster && ultimoRoster.length) ? ultimoRoster
             : (compPlacar||[]).map((p,i)=>({ pid:p.pid, nome:p.nome, ordem:i }));
  const meu = meuPid();
  hostRoster = new Map();
  base.slice().sort((a,b)=>(a.ordem|0)-(b.ordem|0)).forEach((p,i)=>{
    const chave = String(p.pid)===String(meu) ? "self" : ("herdado"+i);   // sem os cids reais: batizo até o próximo t:"eu" recarimbar
    // `batendo:true` de propósito, mesmo sem nunca ter visto uma batida deste cid.
    // Estas entradas são HERDADAS, não observadas: eu não sei quem ainda está aí. Quem está manda
    // t:"eu" em até 3s e o hostRecebeEu apaga a entrada herdada (ela não tem `seg`, então cai no
    // ramo de reconexão legítima) e cria a real. Quem NÃO está fica com a herdada envelhecendo até
    // PRESENCA_VALIDADE e passa a ser pulado no rodízio.
    // Com `batendo:false` — como estava — o pidVivo nunca declarava ausência (a proteção pra cliente
    // velho em cache), e o rodízio do anfitrião promovido caía na vez de quem já tinha saído:
    // NINGUÉM virava mímico, ninguém recebia o botão 📷. O caos.mjs pegou isso 17 vezes na semente
    // 797221, com "jogador1 fechou o navegador" + "anfitriao recarregou a pagina" na mesma partida.
    hostRoster.set(chave, { pid:String(p.pid), nome:p.nome, av:avNorm(p.av), ordem:i, visto:Date.now(), batendo:true });
  });

  compJogo = Comp.criaJogo(listaRoster().map(p=>({ pid:p.pid, nome:p.nome, av:p.av })), { flat: compFlat });
  const porPid = new Map((compPlacar||[]).map(p=>[String(p.pid), p.pontos|0]));
  compJogo.jogadores.forEach(j=>{ j.pontos = porPid.get(String(j.pid)) || 0; });   // placar preservado
  compJogo.turno = Math.max(0, (compTurnoN|0));   // o turno em curso conta como consumido
  // criaJogo zera o mimicoIdx. Sem restaurar, o rodízio recomeçaria do primeiro jogador e alguém
  // mimicaria duas vezes enquanto outro nunca chegaria a mimicar. mimicoIdx e turno andam SEMPRE
  // juntos (fechaTurno incrementa os dois; o pulo de ausente também), e ambos nascem em 0 — então
  // um é função do outro.
  compJogo.mimicoIdx = compJogo.jogadores.length ? (compJogo.turno % compJogo.jogadores.length) : 0;
  compJogo.ativo = false;

  festaRosterTimer = festaRosterTimer || setInterval(emiteRoster, 2000);
  ligaReemissaoStart();   // sem isto, quem recarregar DEPOIS da promoção fica preso no lobby pra sempre
  festaPresencaLiga();
  marcaEmJogo(true);      // agora a partida é minha: se EU cair, a sala passa adiante igual
  emiteRoster();
  compEnvia({ ev:"assumiu", nome:String(meuNome()||"alguém").slice(0,24) });
  status((promovido?"👑 o anfitrião saiu — você assumiu a sala. ":"👑 você é o anfitrião agora. ")+"Retomando a partida…");
  clearTimeout(compTimer);
  compTimer=setTimeout(compHostProximoTurno, 2500);   // respiro pra o claimhost e o roster circularem antes do turno
}
// O host reemite o cid novo do mímico como autoridade — o convidado não confia num "mimcid" de qualquer um.
function compHostReancora(cid){
  if(!souHost || !compJogo || !cid) return;
  compMimicoCid=cid;
  try{ compEnvia({ ev:"turnocid", mimicoCid:cid }); }catch(_){}
}
// O convidado precisa GUARDAR o roster, não só desenhá-lo: se ele for promovido a anfitrião, é a
// única fonte da ORDEM de entrada — e a ordem é o rodízio. Sem isto, o promovido reconstruiria a
// partida com os jogadores em ordem de PONTOS (que é como o placar chega) e a vez de todo mundo
// mudaria no meio da partida.
let ultimoRoster=null;
function renderRoster(lista){
  if(Array.isArray(lista) && lista.length) ultimoRoster=lista.slice();
  const ul=$("festaRoster"); if(!ul) return; ul.textContent="";
  const meupid=meuPid(); const cont=new Map();
  (lista||[]).forEach((p)=>{
    const li=document.createElement("li"); li.className="festa-peer";
    let nm=normNome(p.nome)||"sem nome"; const k=(cont.get(nm)||0)+1; cont.set(nm,k); if(k>1) nm=nm+" #"+k;
    li.appendChild(avChip(p.av));   // o avatar é o que faz a sala reconhecer quem é quem antes de a partida começar
    const b=document.createElement("b"); b.textContent=nm; li.appendChild(b);
    if(p.host){ const c=document.createElement("span"); c.textContent=" 👑"; li.appendChild(c); }
    if(p.pid===meupid){ const y=document.createElement("span"); y.className="vc"; y.textContent=" · você"; li.appendChild(y); }
    ul.appendChild(li);
  });
}
function festaInicia(){
  if(festaComecou) return; festaComecou=true;
  if(festaRosterTimer){ clearInterval(festaRosterTimer); festaRosterTimer=null; }
  ["festaLobby","festaInvite","festaComecar","festaWait"].forEach(id=>$(id)?.classList.add("hidden"));
  if(compAtivo){ comecaCompetitivo(); return; }   // COMPETITIVO (tipo Gartic): loop próprio (turno/rodízio/placar por jogador)
  // UX-8: FESTA COM RODÍZIO — a festa roda no MESMO motor do competitivo (turnos, vídeo revezado, host-auth,
  // tudo já endurecido), só que com pontuação FLAT (+1 por acerto, sem corrida 5/4/3): todo mundo atua uma vez
  // e o pódio soma a galera + mostra quem brilhou. (O MVP antigo — só o host mimava UMA rodada e acabava — saiu.)
  compCoop=true; compAtivo=true; comecaCompetitivo();
}

// ==================== MODO COMPETITIVO (tipo Gartic) — Fase 2b·2: loop do turno + relay ====================
// Protocolo pelo MESMO relay da festa (envelope {type:"comp"}; o server carimba cid). Autoridade = HOST.
// PRIVACIDADE: a palavra fica SÓ com o mímico do turno; o host pontua cego (competitivo.js/pontuaAcerto).
// Fluxo: host -> "turno" (quem mimica, tempo, placar) | mímico pega palavra (local) e julga os palpites |
//   adivinhador -> "palpite" | mímico -> host "acerto" | host -> "placar" ("Fulano +N", sem a palavra) |
//   fecha (todos ou tempo): mímico -> "fim"+palavra | host: fechaTurno (bônus) -> "revela" -> próximo turno | fim -> "fim_jogo".
// UI mínima (reusa status/palpite/cronômetro/overlay); a TABELA ao vivo bonita vem na 2b·3.
// ⚙️ CONFIGURAÇÕES DA PARTIDA (o anfitrião escolhe no lobby; valem pra sala inteira e viajam no "start").
// Motivo (achado do dono testando em 2 aparelhos): com 1 volta o campeonato acaba em 2 turnos e nunca
// existe uma "2ª vez" de mimicar — impossível testar o religar do celular, e curto demais pra jogar.
let _diagQuadros = { chegaram:0, descartados:0, desenhados:0 };   // por TURNO; a caixa-preta anota no fim de cada um
let COMP_TEMPO = 60;     // segundos por turno (45/60/90)
let compVoltas = 1;      // quantas vezes CADA jogador mimica (competitivo.js acabou(estado, voltas))
// "Passar palavra" no competitivo/festa: PULOS_MAX por TURNO (no 2P é por rodada). A troca é local —
// só o mímico tem a palavra, então ninguém precisa ser avisado; o placar não muda e o relógio não para.
let compPulos = PULOS_MAX;
function compPintaPulos(){
  const b=$("btnPula"); if(!b) return;
  b.textContent = "⤼ Passar palavra ("+compPulos+")";
  b.disabled = compPulos<=0;
}
let compFlat = false;    // pontuação: false = corrida 5/4/3 · true = +1 por acerto
let compDeck = "tudo";   // baralho de palavras da sala (mesmas chaves do BARALHOS)
// MODO FAMILIAR: ninguém digita (o palpite é falado no bate-papo), o MÍMICO aponta quem acertou,
// quem acertou mimica a seguir, e a partida acaba por PONTOS — não por número de turnos.
let compFamiliar = false, compAlvo = 5;
function compLeCfg(){    // host: lê os selects do lobby (com defaults sãos se o HTML for antigo)
  const v = (id, def) => { const el = $(id); const n = el ? el.value : def; return n == null ? def : n; };
  compVoltas = Math.max(1, Math.min(3, parseInt(v("cfgVoltas", "1"), 10) || 1));
  COMP_TEMPO = Math.max(15, Math.min(180, parseInt(v("cfgTempo", "60"), 10) || 60));
  compDeck   = BARALHOS[v("cfgBaralho", "tudo")] ? v("cfgBaralho", "tudo") : "tudo";
  compFlat   = $("cfgPontos") ? ($("cfgPontos").value === "flat") : false;
  compAlvo   = Math.max(1, Math.min(20, parseInt(v("cfgAlvo", "5"), 10) || 5));
  // o padrão é a preferência escolhida na tela inicial; o select da partida manda quando existe
  compLang   = IDIOMAS.includes(v("cfgIdioma", meuLang())) ? v("cfgIdioma", meuLang()) : "pt";
  return { voltas: compVoltas, tempo: COMP_TEMPO, deck: compDeck, flat: compFlat, familiar: compFamiliar, alvo: compAlvo, lang: compLang };
}
// as escolhas do anfitrião ficam guardadas no aparelho dele (não é dado pessoal — só preferência de jogo)
function festaCfgSalva(){ try{ localStorage.setItem("gest_cfg", JSON.stringify({
  v:($("cfgVoltas")||{}).value, t:($("cfgTempo")||{}).value, d:($("cfgBaralho")||{}).value, p:($("cfgPontos")||{}).value, i:($("cfgIdioma")||{}).value })); }catch(_){}
}
function festaCfgRestaura(){ try{ const c=JSON.parse(localStorage.getItem("gest_cfg")||"null"); if(!c) return;
  const põe=(id,val)=>{ const el=$(id); if(el && val!=null && [...el.querySelectorAll("option")].some(o=>o.value===val)) el.value=val; };
  põe("cfgVoltas",c.v); põe("cfgTempo",c.t); põe("cfgBaralho",c.d); põe("cfgPontos",c.p);
  põe("cfgIdioma", c.i || meuLang()); }catch(_){}   // sem cfg salva, vale o idioma escolhido na tela inicial
}
function compAplicaCfg(c){   // todos: adota a configuração que o host anunciou (valores vêm da rede -> coage)
  if(!c || typeof c !== "object") return;
  compVoltas = Math.max(1, Math.min(3, (c.voltas | 0) || 1));
  COMP_TEMPO = Math.max(15, Math.min(180, (c.tempo | 0) || 60));
  compDeck   = BARALHOS[String(c.deck)] ? String(c.deck) : "tudo";
  compFlat   = !!c.flat;
  compFamiliar = !!c.familiar;                                  // o modo viaja no "start": toda a sala joga o MESMO
  compAlvo   = Math.max(1, Math.min(20, (c.alvo | 0) || 5));
  compLang   = IDIOMAS.includes(String(c.lang)) ? String(c.lang) : "pt";   // vira nome de arquivo: só passa da lista fechada
}
let compPapel=null, compPalavra=null, compTempoS=0, compTimer=null, compTickTimer=null,
    compPlacar=[], compFimEnviado=false, compPalpiteWired=false, compMeuAcertei=false, compMimAcertaram=null,
    compMimicoPid=null, compMimicoCid=null, compAcertaramTurno=new Set(), compUltimoAcerto=null, compFimJogo=false, compPalpiteCids=new Set(), compTurnoN=0;   // compMimicoCid (C): cid do mímico do turno; compFimJogo (I): campeonato acabou; compPalpiteCids (3c-3): cids que mandaram palpite no turno; compTurnoN: nº do turno (todos os clientes)

function compEnvia(o){ if(festaSig){ try{ festaSig.post({ type:"comp", ...o }); }catch(_){} } }

// BUG-A: sanitiza QUALQUER placar/ranking vindo da rede — cap de tamanho (legítimo ≤16) + coerção de nome/pontos.
// Sem isto, um array gigante ou um nome de 300k chars forjado explode o DOM em TODOS os clientes (crash-all).
function compSanPlacar(a){
  return Array.isArray(a) ? a.slice(0,32).map(p=>({
    pid: String((p&&p.pid)!=null?p.pid:""),
    nome: String((p&&p.nome)!=null?p.nome:"?").slice(0,24),
    av: avNorm(p&&p.av),   // segunda validação: a msg "placar" vem do host, e este sanitizador existe justamente por não confiar na forma dela
    pontos: (p&&p.pontos)|0
  })) : [];
}
// BUG-B/C: cid da conexão de um pid no roster do host (autentica 'acerto'/'fim' e o frame do mímico do turno). "self" = o próprio host.
function cidDoPid(pid){
  if(!hostRoster) return null;
  const alvo=String(pid);
  for(const [cid,e] of hostRoster){ if(e && String(e.pid)===alvo) return cid==="self" ? meuCid : cid; }
  return null;
}
// 3c-3: cid -> pid pelo roster do host. Autentica QUEM acertou (o cid é carimbado pelo relay; o pid do palpite é forjável).
function cidToPid(cid){
  if(!hostRoster || !cid) return null;
  if(cid===meuCid){ const s=hostRoster.get("self"); return s?s.pid:null; }
  const e=hostRoster.get(cid); return e?e.pid:null;
}

// ANFITRIÃO SEM ESTADO NÃO FICA COM A SALA.
// O `compJogo` só existe na página do anfitrião. Quando a aba dele é descartada por memória —
// no celular isso é mais comum do que fechar o app — ele volta, re-reivindica a sala com o token
// (legitimamente: o token é dele), e com isso BLOQUEIA a promoção. Resultado medido: a sala
// congela com um dono presente e vazio. 120s parados, souHost=true, placar=[]. O caos redescobriu
// isso sozinho na 3ª partida, depois de 9 eventos encadeados.
// A saída é ele NÃO reivindicar quando sabe que havia partida rolando e não tem mais o estado
// dela. Aí a promoção de 15s acontece, alguém que TEM estado assume, e o ex-anfitrião volta pela
// re-emissão do "start" (a cada 3s) como jogador, com os pontos dele intactos no elenco.
// Uma flag, dois pontos de escrita. Reverter é apagar a condição da linha do restore.
// REVISÃO-UX: quem RECARREGA no meio do jogo volta pro LOBBY e ficava preso pra sempre (o start
// só era re-emitido ~4s no começo). Re-emitir durante a partida resolve: festaInicia é idempotente,
// o reentrante (mesmo pid) volta a jogar e pontuar; late-joiner novo assiste e entra na revanche.
//
// VIROU FUNÇÃO porque o anfitrião PROMOVIDO não passa por comecaCompetitivo — ele entra por
// assumeHostDaSala. Sem isto, quem recarregasse depois de uma promoção ficava no lobby pra sempre:
// medido, o ex-anfitrião parado em "espera o anfitrião começar" com 163 quadros chegando e 0
// desenhados, enquanto a sala jogava sem ele.
let _reemiteStart=null;
function ligaReemissaoStart(){
  if(_reemiteStart) return;
  _reemiteStart=setInterval(()=>{
    if(souHost && compAtivo && festaSig && compJogo){
      try{ festaSig.post({ type:"festa", t:"start", modo:(compAtivo&&!compCoop)?"comp":"festa",
        cfg:{ voltas:compVoltas, tempo:COMP_TEMPO, deck:compDeck, flat:compFlat, familiar:compFamiliar, alvo:compAlvo, lang:compLang } }); }catch(_){}
    }
  }, 3000);   // ⚙️ quem recarrega/chega depois recebe a configuração da partida em andamento
}
function marcaEmJogo(v){
  if(!souHost) return;
  try{
    const h = JSON.parse(sessionStorage.getItem("gest_festa_host") || "null");
    if(h){ h.emJogo = !!v; sessionStorage.setItem("gest_festa_host", JSON.stringify(h)); }
  }catch(_){}
}
async function comecaCompetitivo(){
  camPrepSolta();      // a partida começou: solta a prévia do lobby (a permissão fica, a câmera não)
  manterTelaAcesa();   // 197: o competitivo/festa nunca passa por beMimico/beAdivinhador, que eram os ÚNICOS pontos que pediam o Wake Lock
  festaPresencaLiga();   // batimento de presença: é o que permite ao host pular a vez de quem saiu
  emJogoVisual(true);    // LAYOUT v2: some o onboarding, aparece a fileira de utilitários
  // MODO ÚNICO: o palpite é falado, então o microfone entra sozinho. Quem não conseguir ganha o
  // campo de digitar assim que a tentativa terminar — daí o .then, e não um await que atrasaria
  // o começo da partida por causa de um getUserMedia lento.
  if(compFamiliar) micGarante().then(familiarAplicaEntrada).catch(()=>{});
  marcaEmJogo(true);
  document.querySelector(".stage")?.classList.remove("hidden");
  $("gamebar")?.classList.remove("hidden"); $("adivCtl")?.classList.remove("hidden");
  $("vazio")?.classList.add("hidden");             // sem o placeholder "toque em Câmera" (o mímico tem o botão; o convidado vê o vídeo do mímico)
  compTutorial();                                   // guia (abre já; o vídeo prepara em seguida enquanto o dono lê)
  compWirePalpite();
  vozMostraNoJogo();   // o botão da voz continua acessível durante a partida
  // palavras nasce [] (truthy!) -> checar .length senão o mímico fica sem palavra. E o idioma vem do
  // cfg do host: sem comparar com o que já está carregado, a sala seguia em português depois que o
  // anfitrião escolheu English — o banco só era buscado quando estava vazio.
  if(!palavras.length || _langCarregado!==compLang){
    try{ palavras = await carregaPalavras(compLang); _langCarregado=compLang; }
    catch(_){ palavras=[{palavra:"gato",categoria:"Animal",sinonimos:[]}]; }
  }
  aplicaBaralho(compDeck);   // ⚙️ baralho ESCOLHIDO PELO HOST vale pra sala inteira (antes o comp/festa ignorava o filtro e usava o banco todo)
  // VÍDEO: reusa o render do mímico da festa (beMimico: WebGL no #out + segmentação — SEM isso o _loop não
  // desenha a câmera). Depois SOBRESCREVO o onmessage (beMimico põe o dele) pelo meu roteador, e recebo os
  // quadros num canvas 2D à parte (#outr) — o #out fica com o WebGL de quem estiver mimicando.
  try{
    pipe = new Pipe({ canvas:$("out"), video:$("vid"), rvid:$("rvid"), signal: festaSig, ice: ICE, modo:"festa", log, onStatus:status });
    await pipe.beMimico();
    pipe.setReceiveCanvas($("outr"));
    pipe.role = "adivinhador";                      // começo adivinhador; compTurnoNovo põe "mimico" na vez
  }catch(e){ log("comp vídeo setup falhou: "+(e&&e.message)); }
  festaSig.onmessage = (m)=>{                        // sobrescreve o onmessage do beMimico com o meu roteador
    if(m && m.type==="voz"){ vozSala.recebe(m); return; }   // a voz atravessa a partida inteira
    if(m && m.type==="frame"){
      _diagQuadros.chegaram++;
      // "chegou e foi DESCARTADO" e "não chegou" são bugs diferentes, em lugares diferentes — e foi
      // exatamente essa distinção (119 chegando, 0 desenhados) que provou o bug do cid do mímico.
      if(compMimicoCid && m.cid && m.cid!==compMimicoCid){ _diagQuadros.descartados++; return; }   // C: só o mímico do turno transmite frame (senão qualquer convidado forja vídeo)
      if(bloqueadoAgora()){ _diagQuadros.descartados++; return; }   // LAYOUT v2: escondido a pedido de quem assiste — não desenha, nem decodifica
      if(compPapel!=="mimico" && pipe && pipe._drawFrame){ _diagQuadros.desenhados++; pipe._drawFrame(m); } return; }
    if(m && m.type==="festa"){   // R3-#3: mantém o roster do host FRESCO durante a partida — senão o cid novo de um convidado que RECONECTA não mapeia (cidToPid falha) e ele para de pontuar
      if(m.t==="eu"){ if(souHost) hostRecebeEu(m); }
      else if(m.t==="roster"){ if(!souHost && m.cid===compHostCid) renderRoster(m.lista||[]); }
      return; }
    compRecebe(m); };
  if(souHost){
    compJogo = Comp.criaJogo(listaRoster().map(p=>({ pid:p.pid, nome:p.nome, av:p.av })), { flat: compFlat });   // UX-8: festa = flat (+1 por acerto)
    log((compCoop?"festa (rodízio)":"competitivo")+": "+compJogo.jogadores.length+" jogadores");
    compEsperaGuia(compHostProximoTurno);           // só começa o 1º turno quando o host FECHAR o guia (não roda por cima da leitura)
    // REVISÃO-UX: quem RECARREGA no meio do jogo (?f=1/?cp=1) volta pro LOBBY e ficava preso pra sempre
    // (o start só era re-emitido ~4s no começo). Re-emite durante o jogo: festaInicia é idempotente, o
    // reentrante (mesmo pid) volta a jogar e pontuar; late-joiner novo assiste e entra de vez na revanche.
    ligaReemissaoStart();
  } else status(compCoop ? "🎉 Festa — leia o guia; o anfitrião já vai começar…" : "🏆 Competitivo — leia o guia; o anfitrião já vai começar…");
  compMostraPlacar();
}
// dispara cb quando o host fechar o painel "Como jogar" (Bora jogar!/✕), ou após 20s (rede de segurança).
function compEsperaGuia(cb){
  let feito=false; const go=()=>{ if(feito) return; feito=true; cb(); };
  const ok=$("ajudaOk"), x=$("ajudaX");
  if(ok) ok.addEventListener("click", go, { once:true });
  if(x) x.addEventListener("click", go, { once:true });
  setTimeout(go, 20000);
}
// COMPETITIVO: troca o conteúdo do painel "Como jogar" pelas regras do Gartic e abre. Como o painel é o
// MESMO do "?", depois disso o "?" também mostra as regras certas. (No 2P/festa o painel segue o cooperativo.)
function compTutorial(){
  const a=$("ajuda"); if(!a) return;
  const h=a.querySelector("h2"); if(h) h.textContent = compFamiliar ? "🎭 Como jogar" : (compCoop ? "🎉 Como jogar — Festa" : "🏆 Como jogar — Competitivo");
  const svg=a.querySelector(".cj-svg"); if(svg) svg.style.display="none";   // o desenho é do fluxo cooperativo 2P; esconde aqui
  const ol=a.querySelector(".passos");
  // ⚙️ a regra de PONTOS explicada segue a configuração da partida, não o nome do modo — senão o
  // guia mente quando o anfitrião troca a pontuação no painel.
  const vezes = compVoltas>1 ? ("<b>cada um atua "+compVoltas+"×</b>") : "<b>todo mundo atua uma vez</b>";
  if(ol) ol.innerHTML = compFamiliar ?
      '<li><span class="pn">1</span><span>Na <b>sua vez</b> você é o <b>mímico</b>: atua <b>uma palavra</b> com o corpo, sem falar.</span></li>'
    + '<li><span class="pn">2</span><span>Os outros <b>gritam o palpite em voz alta</b> — todo mundo se ouve. Quem estiver sem microfone digita, e ouve igual.</span></li>'
    + '<li><span class="pn">3</span><span>Quando alguém acertar, o <b>mímico toca no nome dela</b>. Ela ganha +1, e o mímico também.</span></li>'
    + '<li><span class="pn">4</span><span><b>Quem acertou vira o próximo mímico.</b> Vence quem chegar primeiro a <b>'+(compAlvo|0)+' pontos</b> 🏆</span></li>'
  :
      '<li><span class="pn">1</span><span>Na <b>sua vez</b> você é o <b>mímico</b>: atua <b>uma palavra</b> com o corpo (sem falar). Os outros adivinham.</span></li>'
    + (compFlat
      ? '<li><span class="pn">2</span><span><b>Cada acerto vale +1</b> — sem corrida: deu tempo, valeu. 🎉</span></li>'
      : '<li><span class="pn">2</span><span>Quem <b>acerta primeiro ganha mais pontos</b> (5, depois 4, 3…). Então corra pra ser o 1º!</span></li>')
    + '<li><span class="pn">3</span><span>O <b>mímico também ganha +1</b> por cada pessoa que acertar a palavra dele.</span></li>'
    + '<li><span class="pn">4</span><span>'+vezes+' — a <b>tabela de pontos fica na tela</b> o tempo todo. '
      + (compCoop ? 'No fim, o pódio mostra a <b>soma da galera</b> — e quem brilhou ✨.' : 'No fim, <b>quem tiver mais pontos vence</b> 🏆.')+'</span></li>';
  abreComoFunciona();
}
function compWirePalpite(){
  if(compPalpiteWired) return; compPalpiteWired=true;
  const inp=$("palpite"); if(!inp) return;
  inp.addEventListener("keydown",(e)=>{ if(!compAtivo || e.key!=="Enter") return;
    const g=inp.value.trim(); if(!g) return; inp.value="";
    if(compPapel!=="adivinhador" || compMeuAcertei) return;   // mímico não adivinha; quem já acertou, para
    armaSom(); compEnvia({ ev:"palpite", g:g.slice(0,80) });
    if(souHost && meuCid) compPalpiteCids.add(meuCid);   // 3c-3: o host não recebe o próprio palpite pelo relay -> registra localmente pra poder ser creditado
    const fb=$("feedback"); if(fb){ fb.textContent="… "+g; fb.className="feedback"; }
    feed("você: "+g); });
}

// ---- HOST orquestra os turnos ----
// FAMILIAR: o painel onde o MÍMICO aponta quem acertou. Um botão por jogador (menos ele mesmo).
// Some assim que ele aponta — evitar o duplo-toque acidental que daria ponto a duas pessoas.
function qaMonta(){
  const cx=$("quemAcertou"), lista=$("qaLista");
  if(!cx || !lista) return;
  if(!(compFamiliar && compAtivo && compPapel==="mimico")){ cx.classList.add("hidden"); return; }
  const meu=String(meuPid());
  lista.textContent="";
  (compPlacar||[]).forEach(p=>{
    if(String(p.pid)===meu) return;                       // o mímico não adivinha a própria palavra
    const b=document.createElement("button");
    b.type="button"; b.className="qa-btn";
    b.appendChild(avChip(p.av));   // o mímico está atuando e olha de relance: a cor e o bicho acham a pessoa antes do nome
    // o nome em elemento próprio: o avatar é decoração, e quem lê o botão (leitor de tela, teste)
    // precisa do nome limpo — com tudo solto no textContent virava "🦊Amigo1"
    const n=document.createElement("span"); n.className="qa-nome"; n.textContent=(p.nome||"?");
    b.appendChild(n);
    b.onclick=()=>{
      armaSom();
      cx.classList.add("hidden");                          // trava na hora: um acerto por turno
      // MANDA O PID, NÃO O CID. cidDoPid() lê o hostRoster, que SÓ O ANFITRIÃO tem: quando o
      // mímico do turno não era o anfitrião, resolvia null e o acerto chegava sem destinatário —
      // o painel sumia e ninguém pontuava. O pid é público (vai no placar), e não há perda de
      // segurança: compRecebe já garante que só o cid do MÍMICO DO TURNO manda ev:"acerto".
      compEnvia({ ev:"acerto", quemPid: String(p.pid) });
      if(souHost) compHostRecebeAcerto("", String(p.pid));   // o relay não ecoa pro remetente
      status("✅ "+(p.nome||"alguém")+" acertou! agora é a vez dele mimicar");
    };
    lista.appendChild(b);
  });
  cx.classList.toggle("hidden", lista.children.length===0);
}
// FAMILIAR acaba por PONTOS (primeiro a compAlvo); COMPETITIVO acaba por TURNOS (todos mimicam
// compVoltas vezes). Uma função só pra não espalhar o `if` por cinco lugares e alguém esquecer um.
function compAcabou(){ return compFamiliar ? Comp.acabouPorPontos(compJogo, compAlvo) : Comp.acabou(compJogo, compVoltas); }
function compHostProximoTurno(){
  if(compAcabou()) return compHostFimJogo();   // ⚙️ competitivo: voltas (1-3) · familiar: pontos (3/5/8)
  // PULA QUEM NÃO ESTÁ MAIS NA SALA. O elenco é fixo desde o "Começar", mas gente sai no meio — e o
  // rodízio seguia chamando o ausente: ninguém virava mímico, ninguém recebia o botão 📷, e a sala
  // encarava um turno inteiro de palco vazio. Agora o turno do ausente é consumido na hora.
  // Limite = tamanho do elenco: se NINGUÉM está vivo, sai do laço e deixa o turno seguir como antes
  // (o pódio ainda fecha pelo acabou()), em vez de girar para sempre.
  { let tentativas=compJogo.jogadores.length;
    while(tentativas-- > 0 && !compAcabou()){
      const cand=Comp.mimicoAtual(compJogo);
      if(!cand || pidVivo(cand.pid)) break;
      // A sala precisa SABER que uma vez foi pulada — senão o rodízio parece ter comido um turno.
      // (É a mesma classe do defeito que acabei de corrigir: a tela não refletia o que o jogo fez.)
      log("rodízio: "+(cand.nome||cand.pid)+" saiu da sala — pulando a vez dele");
      diag("rodizio:pulou", { quem:String(cand.nome||"?").slice(0,24), turno:compJogo.turno });
      compEnvia({ ev:"pulou", nome:String(cand.nome||"alguém").slice(0,24) });
      status("↩️ "+(cand.nome||"alguém")+" saiu da sala — pulando a vez dele");
      compJogo.mimicoIdx = compJogo.jogadores.length ? (compJogo.mimicoIdx+1) % compJogo.jogadores.length : 0;
      compJogo.turno += 1;                          // consome o turno: senão acabou() nunca chega ao fim
    }
    if(compAcabou()) return compHostFimJogo();
  }
  compFimJogo=false;                                // novo turno -> jogo ativo de novo
  compValendoFeito=false;                           // UX-1: novo turno -> novo destravamento do relógio
  Comp.iniciaTurno(compJogo);                       // host começa o turno SEM a palavra (privacidade)
  const mim=Comp.mimicoAtual(compJogo);
  const placar=Comp.placar(compJogo);
  const mimCid=cidDoPid(mim.pid);   // C: quem pode transmitir frame neste turno
  compEnvia({ ev:"turno", mimico:mim.pid, mimicoCid:mimCid, turnoN:compJogo.turno, tempo:COMP_TEMPO, placar });
  compTurnoNovo({ mimico:mim.pid, mimicoCid:mimCid, turnoN:compJogo.turno, tempo:COMP_TEMPO, placar });   // o host também joga o turno (relay não ecoa)
  compProntoChegou=false;
  clearTimeout(compProntoSafety); compProntoSafety=setTimeout(()=>compHostValendo(true), mimCid?20000:6000);   // UX-1: sem câmera -> vale mesmo assim em 20s; mímico NEM CONECTADO (sem cid) -> só 6s de graça
  clearTimeout(compTimer); compTimer=setTimeout(compHostForcaFim, (COMP_TEMPO+40)*1000);    // rede de segurança GERAL do turno (o valendo re-arma mais curto)
}
function compHostRecebeAcerto(quemCid, quemPid){
  if(!compJogo || !compJogo.ativo) return;
  // no familiar o pid vem direto do mímico (ver qaMonta); no competitivo ele sai do cid carimbado
  const pidF = quemPid ? String(quemPid) : cidToPid(String(quemCid||""));
  // FAMILIAR: quem aponta é o MÍMICO, tocando no nome — não há palpite digitado, então o gate do
  // compPalpiteCids (que exige ter mandado texto neste turno) não vale aqui. A autenticação
  // continua existindo: compRecebe já checou que o ev:"acerto" veio do cid do mímico do turno.
  // +1 pra quem acertou, +1 pro mímico, e o turno FECHA na hora com o acertador como próximo.
  if(compFamiliar){
    if(!pidF) return;
    const rf=Comp.pontuaFamiliar(compJogo, pidF);
    if(!rf.ok) return;
    const jogF=compJogo.jogadores.find(j=>j.pid===pidF);
    const infoF={ ev:"placar", placar:Comp.placar(compJogo), ultimo:{ pid:pidF, nome:jogF?jogF.nome:"?", pts:1 } };
    compEnvia(infoF); compAtualizaPlacar(infoF);
    compHostRecebeFim(null, null, pidF);   // no familiar o acerto ENCERRA o turno: só um acerta por vez
    return;
  }
  if(!quemCid || !compPalpiteCids.has(quemCid)) return;   // 3c-3: só credita quem REALMENTE mandou palpite neste turno (o mímico não inventa acertador do nada)
  const pid=cidToPid(quemCid); if(!pid) return;           // cid (carimbado pelo relay) -> pid; sem mapeamento no roster -> ignora
  const r=Comp.pontuaAcerto(compJogo, pid); if(!r.novo) return;
  const jog=compJogo.jogadores.find(j=>j.pid===pid);
  const info={ ev:"placar", placar:Comp.placar(compJogo), ultimo:{ pid, nome:jog?jog.nome:"?", pts:r.pts } };
  compEnvia(info); compAtualizaPlacar(info);        // host aplica em si
}
function compHostRecebeFim(palavra, erros, pidVencedorFamiliar){
  if(!compJogo || !compJogo.ativo) return;          // já fechou (evita fechar 2x: mímico + safety)
  clearTimeout(compTimer); clearTimeout(compProntoSafety);
  // FAMILIAR: quem acertou é quem mimica a seguir; sem acerto, a vez vai pra quem mimicou MENOS
  // (senão uma rodada morta travava o rodízio no mesmo mímico pra sempre).
  const f = compFamiliar ? Comp.fechaTurnoFamiliar(compJogo, pidVencedorFamiliar ?? null)
                         : Comp.fechaTurno(compJogo);
  const pl=Comp.placar(compJogo);
  const priPid=(f.acertaram && f.acertaram.length) ? String(f.acertaram[0]) : null;   // UX-6: quem cravou PRIMEIRO
  const priNome=priPid ? ((pl.find(p=>String(p.pid)===priPid)||{}).nome||null) : null;
  const zo=(Array.isArray(erros)?erros:[]).slice(0,3).map(s=>String(s||"").slice(0,16)).filter(Boolean);   // vem do mímico (rede): cap
  const msg={ ev:"revela", palavra:String(palavra==null?"?":palavra).slice(0,48), placar:pl,
    bonus:f.bonus|0, mimico:f.mimicoPid, primeiro:priNome, primeiroPid:priPid, erros:zo };
  compEnvia(msg); compRevela(msg);
  clearTimeout(compTimer); compTimer=setTimeout(compHostProximoTurno, 4200);   // UX-6: a revelação agora tem mais pra ler
}
function compHostForcaFim(){ compHostRecebeFim("(tempo esgotou)", null, null); }   // familiar: sem vencedor -> rodízio por quem mimicou menos
function compHostFimJogo(){ compFimJogo=true; const rk=Comp.placar(compJogo); compEnvia({ ev:"fim_jogo", ranking:rk }); compMostraPodio(rk); }
// BUG-I: revanche do COMPETITIVO (o botão do pódio reusava o fluxo 2P e travava os convidados). Host = autoridade.
function compRevanche(){
  if(!souHost){ compEnvia({ ev:"revanche" }); status("✋ pedindo revanche ao anfitrião…"); return; }   // convidado só PEDE
  if(!compJogo) return;
  compFimJogo=false; compFimEnviado=false; ovHide();
  compJogo = Comp.criaJogo(listaRoster().map(p=>({ pid:p.pid, nome:p.nome, av:p.av })), { flat: compFlat });   // novo campeonato com quem está na sala (festa segue flat)
  compHostProximoTurno();   // turno 1 -> o broadcast tira TODOS do pódio (convidados inclusos)
}

// ---- roteador (todos os clientes) ----
function compRecebe(m){
  if(!m || m.type!=="comp") return;
  // BUG-B: autenticação de remetente (o relay carimba cid; ninguém finge ser outro).
  //  - eventos do HOST (turno/placar/revela/fim_jogo): o convidado só aceita do cid do host (travado no "start");
  //  - eventos pro HOST (acerto/fim): só valem do cid do mímico do turno.
  // Sem isto, qualquer convidado forja o protocolo: rouba pontos, força fim, revela palavra falsa.
  const eventoDoHost = (m.ev==="turno"||m.ev==="placar"||m.ev==="revela"||m.ev==="fim_jogo"||m.ev==="valendo"||m.ev==="turnocid"||m.ev==="pulou"||m.ev==="assumiu");
  if(!souHost && eventoDoHost && m.cid!==compHostCid) return;   // BUG-seq: só o host AUTENTICADO (compHostCid vem do servidor) — sem fallback forjável
  // REVISÃO /festa: o CONVIDADO estava blindado, o HOST não — e ele é a autoridade da sala. Um único
  // {ev:"fim_jogo"} de qualquer convidado punha o host num pódio falso, matava o compTimer e CONGELAVA a
  // festa pra todo mundo (nenhum turno novo saía). O host aplica os próprios eventos por chamada LOCAL
  // direta (compTurnoNovo/compAtualizaPlacar/compRevela/compMostraPodio) e o relay não ecoa pro remetente:
  // logo, evento-de-host chegando pela rede é SEMPRE forjado. ("revanche" não está na lista: é pedido de convidado.)
  if(souHost && eventoDoHost) return;
  if(souHost && (m.ev==="acerto"||m.ev==="fim"||m.ev==="pronto")){
    const mc=cidDoPid(compMimicoPid); if(mc && m.cid && m.cid!==mc) return;   // não é o mímico do turno -> forjado, ignora
  }
  if(m.ev==="turno") return compTurnoNovo(m);
  // RE-ANCORAGEM DO CID DO MÍMICO no meio do turno (ele caiu e voltou com cid novo).
  //  - "mimcid" vem do próprio mímico e vale SÓ pro host, que confere pelo roster se o cid novo
  //    pertence mesmo ao pid que está mimicando — senão qualquer convidado sequestrava o palco.
  //  - "turnocid" é a re-emissão do host, já autenticada pelo gate de eventoDoHost acima.
  if(m.ev==="mimcid"){
    if(!souHost) return;
    const novo=String(m.cid||"");
    if(novo && String(cidToPid(novo)||"")===String(compMimicoPid)) compHostReancora(novo);
    return;
  }
  if(m.ev==="turnocid"){ if(m.mimicoCid) compMimicoCid=String(m.mimicoCid); return; }
  if(m.ev==="pulou"){ status("↩️ "+String(m.nome||"alguém").slice(0,24)+" saiu da sala — pulando a vez dele"); return; }
  if(m.ev==="assumiu"){ status("👑 o anfitrião saiu — "+String(m.nome||"alguém").slice(0,24)+" assumiu a sala. A partida continua!"); return; }
  if(m.ev==="pronto"){ if(souHost) compHostPronto(); return; }                // UX-1: câmera do mímico no ar -> host destrava o relógio
  if(m.ev==="valendo") return compValendo(m.tempo);                            // UX-1: relógio começa AGORA (o host já saiu no gate acima — a fonte é ele)
  if(m.ev==="palpite"){ if(souHost && m.cid) compPalpiteCids.add(String(m.cid)); if(compPapel==="mimico") compMimicoJulga(m); return; }   // 3c-3: host registra QUEM (cid) mandou palpite no turno
  if(m.ev==="acerto"){ if(souHost) compHostRecebeAcerto(String(m.quemCid||""), m.quemPid ? String(m.quemPid) : null); return; }
  if(m.ev==="nope"){   // UX-3: resposta do mímico ao palpite errado (feedback + termômetro pro autor). Só vale vinda do mímico do turno.
    if(!compMimicoCid || m.cid!==compMimicoCid) return;
    if(String(m.quemCid||"")===String(meuCid||"")){
      const fb=$("feedback"), g=String(m.g||"").slice(0,30);
      if(fb){ fb.className="feedback"; void fb.offsetWidth; fb.textContent = m.near?("QUAAASE! "+g):(g+pick(FB_NO)); fb.classList.add("no"); }
      feed(m.near ? ("quase! "+g) : ("não é "+g), "no");
      try{ Som.erro(); }catch(_){}
      mostraTermo(Math.max(0, Math.min(1, Number(m.temp)||0)));
    }
    return; }
  if(m.ev==="reacao"){ const now=Date.now(); if(now-_lastReacIn<250) return; _lastReacIn=now;   // UX: reações também no competitivo (whitelist no soltaReacao)
    soltaReacao(m.e); if(compPapel==="mimico") vibra(20); return; }
  if(m.ev==="placar") return compAtualizaPlacar(m);
  if(m.ev==="fim"){ if(souHost) compHostRecebeFim(m.palavra, m.erros); return; }
  if(m.ev==="revela") return compRevela(m);
  if(m.ev==="fim_jogo") return compMostraPodio(m.ranking||[]);
  if(m.ev==="revanche"){ if(souHost && compFimJogo) compRevanche(); return; }   // BUG-I: convidado pede revanche; host só honra com o campeonato JÁ acabado (não reinicia no meio)
}

// ---- turno novo (todos): quem é o mímico? ----
function compTurnoNovo(m){
  compFimEnviado=false; compMeuAcertei=false; compPalavra=null; compMimAcertaram=new Set(); compPalpiteCids=new Set();   // 3c-3: zera quem mandou palpite a cada turno
  compMimicoPid=String(m.mimico); compMimicoCid=m.mimicoCid||null; compAcertaramTurno=new Set(); compUltimoAcerto=null;   // C: cid do mímico do turno (gate do frame)
  bloqAplica();   // LAYOUT v2: mímico novo -> a tampa e o silêncio valem ou não pra ESTA pessoa
  errosRodada=[]; resetTermo();   // UX-3: zoeira e termômetro zeram a cada turno
  { const fb=$("feedback"); if(fb){ fb.textContent=""; fb.className="feedback"; } }   // observação do jogador-sintético: o feedback do turno anterior vazava na troca
  { const z=$("zoeira"); if(z){ z.classList.add("hidden"); z.classList.remove("go"); } }
  if(Array.isArray(m.placar)) compPlacar=compSanPlacar(m.placar);   // BUG-A: cap de tamanho/nome
  $("ajuda")?.classList.add("hidden");   // fecha o guia quando o jogo começa (pra não rodar por cima da leitura)
  // O último quadro do mímico ANTERIOR ficava pintado no canvas de recepção e voltava ao palco agora,
  // enquanto o mímico da vez ainda liga a câmera: a sala via o rosto congelado de outra pessoa.
  try{ pipe && pipe.limpaRecebido && pipe.limpaRecebido(); }catch(_){}
  // Cards de câmera são do turno de QUEM ESTAVA mimicando. Sem isto o "opa! a câmera tá fechada"
  // atravessava a troca e o botão "Tentar de novo" ligava a câmera de quem não era mais o mímico.
  $("camAjuda")?.classList.add("hidden"); $("celCard")?.classList.add("hidden");
  const euMimico=compMimicoPid===String(meuPid());
  compPapel=euMimico?"mimico":"adivinhador";
  const nomeMim=(compPlacar.find(p=>String(p.pid)===compMimicoPid)||{}).nome||"alguém";
  $("tempo")?.classList.remove("hidden");   // R6/UX-1: o cronômetro fica CONGELADO no cheio até o "valendo" (câmera do mímico no ar)
  compTurnoN=(m.turnoN|0)+1;   // nº do turno atual (1-based) — pill + hook de teste
  // A pill agora carrega o NOME de quem atua, não só o número. O aviso "vez de Fulano" dura 2,4s e
  // some; sem isto o único texto permanente na tela não dizia de quem era a vez, e a sala se perdia.
  // O denominador é o total REAL de turnos: com 2 ou 3 voltas, jogadores.length dava "vez 5/4".
  { const rp=$("rodPill"); if(rp && compPlacar.length){ rp.classList.remove("hidden");
      const totalTurnos=compPlacar.length*Math.max(1, compVoltas);
      rp.textContent="🎭 vez "+compTurnoN+"/"+totalTurnos+" · "+(euMimico?"VOCÊ":nomeMim); } }
  feed("🎭 vez de "+(euMimico ? "VOCÊ" : nomeMim), "sist");
  // Os três eventos abaixo viviam SÓ no motor 2P, que saiu do menu — então o jogo publicado não
  // emitia turno, acerto nem pódio. Sem eles não há como saber se uma partida chega ao fim, que é
  // o primeiro número de retenção. Nomes de jogador nunca entram: o tele.js só aceita contadores.
  tele("turno_inicio", { r: compTurnoN, n: (compPlacar||[]).length });
  const inp=$("palpite"), wslot=$("mimicoWord");
  let noElenco=true;   // só o ramo do adivinhador calcula de verdade; o mímico está no elenco por definição
  if(euMimico){
    compPalavra=sorteia(palavrasAtivas, null);
    if(wslot){ wslot.classList.remove("hidden"); const w=$("palavra"); if(w) w.textContent=(compPalavra&&compPalavra.palavra)?compPalavra.palavra:"?";
      const cm=$("catM"); if(cm) cm.textContent=(compPalavra&&compPalavra.categoria)?("· "+compPalavra.categoria):""; }
    $("mimicoCtl")?.classList.remove("hidden"); $("cenaCtl")?.classList.remove("hidden");   // MOSTRA os controles de câmera + cenário pro mímico da vez
  $("btnCel")?.classList.remove("hidden");   // 📱 só serve a quem vai pôr a câmera no ar — e agora ele mora na fileira de cima
    compPulos=PULOS_MAX; compPintaPulos();   // "Passar palavra" recarrega a cada turno
    // O seletor 🎴 de baralho é do 2P: aqui o deck é decisão do host e viaja no cfg do "start".
    // Ficava visível e mudo na barra do mímico — mesma família do btnPula.
    document.querySelector(".baralho-pick")?.classList.add("hidden");
    { const o=$("out"); if(o) o.style.display=""; $("outr")?.classList.add("hidden"); }     // mímico vê o próprio render (#out WebGL)
    if(inp){ inp.disabled=true; inp.value=""; inp.placeholder="você está atuando 🎭"; }
    $("reacoes")?.classList.add("hidden");                       // mímico não manda reação (ele recebe)
    if(_vozOn) vozDesliga(); $("btnVoz")?.classList.add("hidden");   // mímico não adivinha falando
    if(pipe){ pipe.role="mimico"; try{ pipe.setReceivers(Math.max(1,(compPlacar.length||1)-1)); }catch(_){}
      if(pipe.running){ try{ pipe._loop(); }catch(_){} }
      // REVISÃO-UX: quem usa o CELULAR como câmera — religa sozinho com o stream vivo (o paraCam do fim do
      // turno só soltou o srcObject; a trilha remota segue viva) e destrava o relógio. Sem isto, a vez dele
      // na revanche/rodízio virava turno-zumbi: 📱 caía no early-return do camLink e o "pronto" nunca saía.
      else if(celStream && celStream.getVideoTracks && celStream.getVideoTracks().some(t=>t.readyState==="live")){
        pipe.startRemoteCam(celStream).then(ok=>{ if(ok && compAtivo && compPapel==="mimico"){ pipe.role="mimico"; compAvisaPronto(); } }).catch(()=>{});
      }
      // A CÂMERA ABRE SOZINHA na sua vez — mas SÓ se a pessoa já autorizou no lobby.
      // Sem a autorização prévia isto abriria o pedido do navegador no pior instante possível.
      // Com ela, o navegador não pergunta nada e o passo "perceber que é a minha vez e achar o
      // botão 📷" desaparece — que era a maior fatia do "demora muito pra ligar a câmera"
      // (o botão fica em y=768 numa tela de 844). O botão continua ali como reserva.
      else if(camPreparadaOk()){
        setTimeout(()=>{ if(compAtivo && compPapel==="mimico" && pipe && !pipe.running){
          try{ $("btnCam")?.click(); }catch(_){} } }, 400);   // respira 400ms: o overlay "SUA VEZ" aparece primeiro
      } }   // sem nada disso: a câmera LIGA quando ele tocar 📷 Câmera (fluxo igual ao clássico)
    // A regra descrita segue o MODO, não a chave de pontuação do competitivo: com um modo só,
    // compFlat continua existindo no motor mas não manda mais na história que a tela conta.
    status(compFamiliar ? "🎭 SUA VEZ! Toque 📷 Câmera e atue (sem falar) — quando alguém acertar, toque no nome dela."
         : compFlat     ? "🎭 SUA VEZ! Toque 📷 Câmera e atue (sem falar) — cada pessoa que acertar vale +1 pra você e pra ela."
                        : "🎭 SUA VEZ! Toque 📷 Câmera e atue (sem falar) — quem adivinhar mais rápido leva mais pontos.");
  } else {
    if(wslot) wslot.classList.add("hidden");
    $("mimicoCtl")?.classList.add("hidden"); $("cenaCtl")?.classList.add("hidden");   // convidado não vê os controles de câmera
  $("btnCel")?.classList.add("hidden");
    { const o=$("out"); if(o) o.style.display="none"; $("outr")?.classList.remove("hidden"); }   // convidado vê o vídeo RECEBIDO do mímico (#outr 2D)
    if(pipe) pipe.role="adivinhador";   // VÍDEO: paro de transmitir; passo a receber os quadros do mímico
    // RETARDATÁRIO: quem entra depois do "Começar" não está no elenco (compJogo foi montado no start),
    // mas recebia o input habilitado e chutava. O host aceitava o acerto de um pid fora do elenco: a sala
    // lia "💥 ? acertou! +5", o bônus do mímico inflava, a revelação dizia "ninguém acertou" quando ele
    // cravava primeiro, e o turno fechava antes da hora. O competitivo.js agora recusa o pid fantasma;
    // aqui a pessoa é avisada em vez de digitar no vácuo.
    noElenco = !compPlacar.length || compPlacar.some(p=>String(p.pid)===String(meuPid()));
    if(inp){
      inp.value="";
      // preventScroll: o campo agora vive no pé da coluna, e um focus() comum rolava a página até
      // ele — medido: scrollY=231, palco em y=-125, 9% do vídeo na tela. O foco é útil; o tranco não.
      if(noElenco){ inp.disabled=false; inp.placeholder="adivinha e Enter…"; try{ inp.focus({ preventScroll:true }); }catch(_){ try{ inp.focus(); }catch(__){} } }
      else { inp.disabled=true; inp.placeholder="você entra na próxima partida 👋"; }
    }
    compWireReacoes(); $("reacoes")?.classList.remove("hidden");   // UX: adivinhador reage com emoji (estoura na tela de todos)
    if(vozSuportada()){ const bv=$("btnVoz"); if(bv){ bv.classList.remove("hidden"); bv.onclick=()=>{ armaSom(); vozToggle(); }; } }   // UX: adivinhar FALANDO também no competitivo/festa
    status(!noElenco   ? ("👋 você entrou com a partida em andamento — assiste e joga na próxima. Agora é a vez de "+nomeMim+".")
         : compFamiliar ? "🔍 "+nomeMim+" está atuando — fala o palpite em voz alta!"
         : compFlat     ? "🔍 "+nomeMim+" está atuando — manda o palpite: cada acerto vale +1 pra festa!"
                        : "🔍 "+nomeMim+" está atuando — seja o 1º a adivinhar!");
  }
  compMostraPlacar();
  // O mímico não adivinha em NENHUM dos dois modos. No competitivo o campo dele ficava ali,
  // desabilitado, ocupando 87px de coluna sem servir pra nada — caixa morta é "lixo na tela".
  $("adivCtl")?.classList.toggle("hidden", compPapel==="mimico");
  // FAMILIAR: ninguém digita. Campo de palpite e termômetro somem — e some junto boa parte do
  // "lixo na tela" que o dono reclamou, porque no familiar essas duas coisas não têm função.
  // O painel de apontar aparece só pro mímico, e só depois que o relógio valer (compValendo),
  // pra ele não apontar antes de a rodada começar.
  if(compFamiliar){
    // O microfone é a REGRA: o palpite é falado, e é isso que faz o modo ser o que é. Mas quem não
    // conseguiu microfone não fica de fora da festa — ele ouve a sala inteira e digita. O campo
    // aparece SÓ pra essa pessoa: quem tem microfone não vê caixa nenhuma, que era o ponto.
    // O julgamento do palpite digitado já existe e é o mesmo do competitivo (compMimicoJulga), e o
    // acerto cai no ramo familiar do host — nada de motor novo pra isto.
    const inp2=$("palpite"); if(inp2) inp2.value="";
    familiarAplicaEntrada();
    if(compPapel!=="mimico") feed(semMicrofone() ? "⌨️ você está sem microfone — ouve todo mundo e digita o palpite aqui"
                                                : "🗣️ fale seu palpite em voz alta", "sist");
    $("btnVoz")?.classList.add("hidden");   // "adivinhar falando" (transcrição) não faz sentido aqui: já se fala de verdade
    resetTermo();
  }
  { const cx=$("quemAcertou"); if(cx) cx.classList.add("hidden"); }   // turno novo: o painel só volta no valendo
  vozAplicaPapel();   // vez nova -> quem mimica passa a só ouvir, sem ninguém precisar lembrar
  diag("turno", { n:compTurnoN, mimico:nomeMim, eu:compPapel, mimCid:compMimicoCid||null, noElenco });
  _diagQuadros = { chegaram:0, descartados:0, desenhados:0 };
  compPreparaEComeca(euMimico, nomeMim, m.tempo||COMP_TEMPO);   // R6: pausa "prepara, vez de X" -> só então o cronômetro vale
}
// UX: reações-relâmpago no competitivo/festa (mesma barra do 2P, mas pelo envelope comp — o pipe.onData não roda aqui)
let compReacWired=false;
function compWireReacoes(){
  if(compReacWired) return; compReacWired=true;
  const r=$("reacoes"); if(!r) return;
  r.onclick=(ev)=>{ const b=ev.target.closest(".reac"); if(!b) return; armaSom();
    const now=Date.now(); if(now-_lastReac<400) return; _lastReac=now;   // mesmo throttle anti-spam do 2P
    soltaReacao(b.dataset.e);
    compEnvia({ ev:"reacao", e:b.dataset.e });
    b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); };
}
// R6 (pedido do dono): respiro entre turnos — "prepara, agora é o Fulano" antes de VALER, pra a troca de mímico não ser atropelada.
// UX-1: e o relógio SÓ COMEÇA quando a câmera do mímico está NO AR (mímico -> ev "pronto" -> host -> ev "valendo").
// Sem isso, todo turno do rodízio a galera encarava o palco vazio com o cronômetro já correndo, enquanto o mímico
// novo ainda ligava a câmera (a de quem mimou antes é desligada na revelação).
let compPrepToken=0, compPrepT1=null, compPrepT2=null;
function compPreparaEComeca(euMimico, nomeMim, tempo){
  const tok=++compPrepToken;
  try{ setTempo(tempo); }catch(_){}   // mostra o tempo cheio, congelado, durante o "prepara"
  const pal = compPalavra ? (compPalavra.palavra + (compPalavra.categoria?(" · "+compPalavra.categoria):"")) : "";
  if(euMimico) ovShow("🎭 SUA VEZ!", pal?("sua palavra: "+String(pal).toUpperCase()):"prepara a mímica…", false, "pop");
  else ovShow("🎭 Vez de "+nomeMim, "prepara pra adivinhar! 👀", false, "pop");
  try{ Som.contagem(); }catch(_){} try{ vibra(25); }catch(_){}
  clearTimeout(compPrepT1); clearTimeout(compPrepT2);
  // Era 2400ms. O dono testou com amigos e o veredito foi "não dá pra saber de quem é a vez": no celular
  // 2,4s é olhar pro lado e perder o único aviso. Agora o anúncio fica 4,5s, e a pill (#rodPill) passou a
  // carregar o nome de quem atua o turno inteiro — o aviso deixou de ser a única fonte da informação.
  compPrepT1=setTimeout(()=>{ if(tok!==compPrepToken) return;
    ovHide();
    if(euMimico){ status("🎭 SUA VEZ! toca 📷 Câmera — o tempo só começa quando você aparecer.");
      compAvisaPronto(); }   // câmera JÁ ligada (🧪 teste / celular reconectado)? destrava já
    else status("🎥 "+nomeMim+" tá ligando a câmera… o tempo começa quando aparecer 👀");
  }, 4500);
}
// UX-1: mímico avisa "minha câmera está no ar" (o host destrava o VALENDO pra todos)
function compAvisaPronto(){
  if(!compAtivo || compPapel!=="mimico" || !pipe || !pipe.running) return;
  diag("mimico-pronto");
  compEnvia({ ev:"pronto" });
  if(souHost) compHostPronto();   // o relay não ecoa pro remetente
}
let compValendoFeito=false, compProntoSafety=null, compProntoChegou=false, _nopeT=0;
function compHostPronto(){   // HOST: o mímico avisou que a câmera está no ar (na hora ou ATRASADO)
  if(!souHost || !compJogo || !compJogo.ativo) return;
  compProntoChegou=true;
  if(compValendoFeito){   // pronto TARDIO (o safety já destravou): devolve o fôlego cheio do turno
    clearTimeout(compTimer); compTimer=setTimeout(compHostForcaFim, (COMP_TEMPO+8)*1000);
  } else compHostValendo();
}
function compHostValendo(porSafety){   // HOST: destrava o relógio de TODOS (one-shot por turno)
  if(!souHost || !compJogo || !compJogo.ativo || compValendoFeito) return;
  compValendoFeito=true; clearTimeout(compProntoSafety);
  // REVISÃO-UX: mímico SUMIDO (safety destravou sem pronto) = turno CURTO — a sala não encara 68s de
  // palco vazio. Mas o "valendo" anunciava COMP_TEMPO mesmo nesse caso: o cronômetro largava em 60,
  // o host fechava aos 35s e o relógio morria com ~26 na tela, parecendo bug de contagem. Agora a
  // duração é calculada UMA vez e é a mesma no anúncio, no relógio e no fecho.
  const secs = (porSafety && !compProntoChegou) ? 35 : COMP_TEMPO;
  compEnvia({ ev:"valendo", tempo:secs });
  compValendo(secs);
  clearTimeout(compTimer);
  compTimer=setTimeout(compHostForcaFim, (secs+8)*1000);
}
function compValendo(tempo){   // TODOS: "VALENDO!" + o relógio começa agora
  const tok=++compPrepToken;   // cancela o "prepara" pendente (mímico rápido) sem correr por baixo dele
  tempo = Math.max(5, Math.min(600, (tempo|0) || COMP_TEMPO));   // o valor vem da rede: coage
  ovShow("VALENDO! ⏱️", "", false, "slam"); try{ Som.valendo(); }catch(_){} try{ vibra(60); }catch(_){}
  // O overlay dura 700ms e some. Depois disso o único texto permanente era o status do "prepara" —
  // "🎥 Fulano tá ligando a câmera… o tempo começa quando aparecer" — que seguia na tela o turno
  // INTEIRO, dizendo que o relógio não começou enquanto ele zerava. Medido nas 6 execuções do harness.
  const nomeMim=(compPlacar.find(p=>String(p.pid)===String(compMimicoPid))||{}).nome||"alguém";
  if(compPapel==="mimico") status("🎭 VALENDO! atue — sem falar. ⤼ Passar palavra se a sua for impossível.");
  else status(compFamiliar ? ("⏱️ VALENDO! "+nomeMim+" está atuando — fala o palpite em voz alta!")
            : compFlat     ? ("⏱️ VALENDO! "+nomeMim+" está atuando — manda o palpite: cada acerto vale +1 pra festa!")
                           : ("⏱️ VALENDO! "+nomeMim+" está atuando — seja o 1º a adivinhar!"));
  if(compFamiliar) qaMonta();   // agora sim: o mímico pode apontar quem acertou
  diag("valendo", { seg:tempo, eu:compPapel });
  compPrepT2=setTimeout(()=>{ if(tok!==compPrepToken) return; ovHide(); compTempoInicia(tempo); }, 700);
}
// ---- mímico julga (só ele tem a palavra) ----
function compMimicoJulga(m){
  if(compPapel!=="mimico" || !compPalavra || compFimEnviado) return;
  const quemCid=String(m.cid||"");   // 3c-3: identidade AUTENTICADA do palpite (relay carimba cid; o pid do cliente era forjável -> creditava outro)
  if(!quemCid || quemCid===meuCid || compMimAcertaram.has(quemCid)) return;
  const g=String(m.g||"").slice(0,80);
  if(Juiz.aceita(g, compPalavra.palavra, compPalavra.sinonimos||[])){
    compMimAcertaram.add(quemCid);
    compEnvia({ ev:"acerto", quemCid }); if(souHost) compHostRecebeAcerto(quemCid);
    const nAdiv=Math.max(0,(compPlacar.length||1)-1);
    if(compMimAcertaram.size>=nAdiv) compMimicoFecha();     // todos acertaram -> fecha cedo
  } else if(!m.voz){   // UX-3: palpite errado DIGITADO responde (zoeira aqui + feedback/termômetro no autor). Voz errada segue muda (o Juiz é o filtro).
    const quase=ehQuase(g, compPalavra.palavra);
    mostraZoeira(g, quase); registraErro(g);   // balão na tela do mímico + registro pro "tentaram:" da revelação
    // O balão da zoeira é passageiro; o mural guarda. Sem nome: o palpite chega carimbado com cid, e
    // resolver cid->nome exige o hostRoster, que só o anfitrião tem — e o mímico nem sempre é ele.
    feed("tentaram: "+g);
    const meuSim=simScore(g, compPalavra.palavra);
    termoMax=Math.max(termoMax, meuSim); mostraTermo(termoMax);   // no MÍMICO o termômetro é o agregado do turno
    const now=Date.now();
    if(now-_nopeT>=250){ _nopeT=now;   // REVISÃO-UX: throttle anti-flood (palpite errado gerava 1 broadcast cada — amplificação)
      compEnvia({ ev:"nope", quemCid, g:g.slice(0,30), near:!!quase, temp:meuSim }); }   // REVISÃO-UX: temp do PRÓPRIO palpite (o agregado global dizia "quentíssimo" pra chute frio de outro)
  }
}
function compMimicoFecha(){
  if(compFimEnviado) return; compFimEnviado=true; clearInterval(compTickTimer);
  const pal=compPalavra?compPalavra.palavra:"?";
  const zo=topErros();   // UX-6: os palpites errados mais frequentes viram zoeira na revelação (só o mímico os tem)
  compEnvia({ ev:"fim", palavra:pal, erros:zo }); if(souHost) compHostRecebeFim(pal, zo);
}
// ---- placar ao vivo (todos) ----
function compAtualizaPlacar(m){
  // O host manda DOIS retratos completos por turno: este (no acerto, ANTES do bônus do mímico) e o
  // do ev:"revela" (no fim, DEPOIS). Chegando fora de ordem — o que a aba em segundo plano e a
  // piscada de rede provocam —, este aqui sobrescrevia o outro e o placar REGREDIA na tela, na
  // conta exata do bônus. Medido pelo caos: 22 -> 20 com bônus de 2.
  // A guarda é local e só vale para ESTE caminho: o placar do "revela" é a autoridade do fim de
  // turno e passa direto, e a revanche (que zera de propósito) entra pelo ev:"turno", não por aqui.
  if(Array.isArray(m.placar)){
    const novo=compSanPlacar(m.placar);
    const antes=new Map((compPlacar||[]).map(p=>[String(p.pid), p.pontos|0]));
    const regride=novo.some(p=>antes.has(String(p.pid)) && (p.pontos|0) < antes.get(String(p.pid)));
    if(!regride) compPlacar=novo;   // BUG-A: cap de tamanho/nome (dentro do compSanPlacar)
  }
  const u=m.ultimo;
  if(u){
    compAcertaramTurno.add(String(u.pid)); compUltimoAcerto=String(u.pid);
    if(String(u.pid)===String(meuPid())){ compMeuAcertei=true; try{ Som.acerto(); }catch(_){}
      try{ celebraAcerto("VOCÊ ACERTOU! +"+(u.pts|0), 0); }catch(_){}   // UX-4: carimbo + freeze-frame da pose (sem revelar a palavra pra quem ainda tenta)
      const fb=$("feedback"); if(fb){ fb.textContent="✅ ISSO! +"+u.pts; fb.className="feedback ok"; }
      const inp=$("palpite"); if(inp) inp.disabled=true;
      feed("✔ VOCÊ acertou! +"+(u.pts|0), "ok");
      tele("acerto", { r: compTurnoN });   // só quem acertou emite: uma linha por acerto, não uma por espectador
      status("✅ você acertou! +"+u.pts+" pontos — segura, tem gente adivinhando ainda…");
    } else { status("💥 "+(u.nome||"alguém")+" acertou! +"+u.pts);
      feed("✔ "+(u.nome||"alguém")+" acertou! +"+(u.pts|0), "ok");
      if(compPapel==="mimico"){ try{ Som.acerto(); }catch(_){} vibra([30,40,80]); } }   // UX-4: o mímico OUVE cada acerto do show dele
  }
  compMostraPlacar();
}
// ---- revelação + próximo (todos) ----
function compRevela(m){
  compPrepToken++;   // UX-1: mata "prepara/valendo" pendente (turno fechou antes do relógio destravar)
  clearInterval(compTickTimer);
  compTempoS=0;   // o valor sobrava para o turno seguinte: durante o "prepara" __comp().tempo devolvia o resto do turno anterior
  // A revelação FECHA o turno para todo mundo, inclusive para o mímico que não fechou sozinho — é o
  // caso do corte de 35s do host, em que o relógio dele ainda corria. Sem isto, o guard do ⤼ Passar
  // palavra (compFimEnviado) seguia aberto durante os 4,2s da revelação: dava pra queimar um pulo e
  // trocar a palavra de um turno que já acabou.
  compFimEnviado=true;
  // O par (chegaram, desenhados) é o número que não mente sobre vídeo: "não chegou" e "chegou e
  // foi descartado" são bugs diferentes. Anotado no fim de cada turno, é o que transforma
  // "o vídeo travou" num diagnóstico.
  diag("turno-fechou", { n:compTurnoN, quadros:_diagQuadros, bonus:m&&(m.bonus|0), acertou:!!(m&&m.primeiro) });
  if(pipe){ pipe.role="adivinhador"; try{ pipe.paraCam(); }catch(_){} }   // fim do turno: para de transmitir E DESLIGA a câmera do mímico (senão o vídeo congela no último quadro / luz fica acesa)
  if(Array.isArray(m.placar)) compPlacar=compSanPlacar(m.placar);   // BUG-A: cap de tamanho/nome
  // UX-5/UX-6: revelação com HISTÓRIA — quem cravou 1º, o bônus do mímico (que era invisível) e a zoeira dos erros
  const partes=[];
  const priNome=m.primeiro?String(m.primeiro).slice(0,24):null;
  if(priNome) partes.push(String(m.primeiroPid||"")===String(meuPid()) ? "🥇 VOCÊ cravou primeiro!" : "🥇 "+priNome+" cravou primeiro!");
  else partes.push("ninguém acertou 😅");
  const souMim=String(m.mimico||"")===String(meuPid());
  const mimNome=(compPlacar.find(p=>String(p.pid)===String(m.mimico||""))||{}).nome;
  if((m.bonus|0)>0 && (mimNome||souMim)) partes.push("🎭 "+(souMim?"você":mimNome)+" +"+(m.bonus|0)+" pelo show");
  ovShow("⏰ Era… "+String(m.palavra||"?").toUpperCase()+"!", partes.join("  ·  ")+subZoeira(m.erros), false, "stamp");
  try{ Som.revela(); }catch(_){}
  if(souMim && (m.bonus|0)>0) vibra([25,35,70]);   // o mímico SENTE o bônus dele
  feed("A resposta era: "+String(m.palavra||"?").toUpperCase(), "sist");
  status("Era: "+String(m.palavra||"?").toUpperCase()+(souMim&&(m.bonus|0)>0 ? " — você ganhou +"+(m.bonus|0)+" pelo show 🎭" : ""));
  compMostraPlacar();
}
function compMostraPlacar(){   // 2b·3: TABELA ao vivo — ranking, 🎭 mímico do turno, ✓ quem já acertou, destaque em "você".
  const el=$("compScore"); if(!el) return;
  el.classList.remove("hidden");
  const meu=String(meuPid()), medal=["🥇","🥈","🥉"];
  // BUG /festa: o troféu do gamebar é do fluxo cooperativo (setPlacar) e ninguém o alimentava aqui — ele
  // mostrava "🏆 0" a partida inteira ao lado da tabela dizendo que você tinha 3. Agora ele é OS SEUS pontos.
  { const eu=(compPlacar||[]).find(p=>String(p.pid)===meu); setPlacar(eu ? (eu.pontos|0) : 0); }
  el.textContent="";
  (compPlacar||[]).forEach((p,i)=>{
    const eu=String(p.pid)===meu;
    const row=document.createElement("div");
    row.className="cs-row"+(eu?" eu":"")+(String(p.pid)===compUltimoAcerto?" acertou":"");
    // O avatar ocupa a MESMA vaga do rank (~20px): a coluna tem 139px e o nome já ficava com ~90.
    // A posição continua legível pela ordem da lista, e o pódio pinta a medalha por cima nos 3
    // primeiros — dois sinais no mesmo espaço, sem roubar largura do nome.
    const rk=document.createElement("span"); rk.className="cs-rank";
    rk.appendChild(avChip(p.av));
    if(medal[i]){ const m=document.createElement("i"); m.className="cs-medal"; m.textContent=medal[i]; rk.appendChild(m); }
    const nm=document.createElement("span"); nm.className="cs-nome";
    let pre=""; if(String(p.pid)===String(compMimicoPid)) pre="🎭 "; else if(compAcertaramTurno.has(String(p.pid))) pre="✓ ";
    nm.textContent=pre+(p.nome||"?")+(eu?" (você)":"");
    const pt=document.createElement("span"); pt.className="cs-pts"; pt.textContent=(p.pontos|0)+" pts";
    // LAYOUT v2: nome SOBRE pontos. Na coluna de 148px do celular, rank + pontos na mesma linha
    // deixavam ~90px pro nome e cortavam quase todos — o Gartic empilha pelo mesmo motivo.
    const corpo=document.createElement("span"); corpo.className="cs-corpo";
    corpo.appendChild(nm); corpo.appendChild(pt);
    row.appendChild(rk); row.appendChild(corpo);
    el.appendChild(row);
  });
}
function compMostraPodio(rk){
  diag("podio", { jogadores:(Array.isArray(rk)?rk.length:0) });
  emJogoVisual(false);  // LAYOUT v2: acabou -> o onboarding volta, o mural zera pra próxima
  // PÓDIO = partida que chegou ao fim. É a métrica nº1 de retenção, e só o anfitrião emite:
  // se cada cliente emitisse, uma partida de 7 viraria 7 linhas e o número perderia o sentido.
  if(souHost) tele("podio", { r: compTurnoN, n: (Array.isArray(rk) ? rk.length : (compPlacar||[]).length) });
  marcaEmJogo(false);   // acabou: recarregar agora pode voltar como anfitrião (é ele quem chama a revanche)
  compPrepToken++;   // UX-1: mata "prepara/valendo" pendente
  clearInterval(compTickTimer); clearTimeout(compTimer);
  if(pipe){ pipe.role="adivinhador"; try{ pipe.paraCam(); }catch(_){} }   // acabou -> ninguém transmite e a câmera desliga
  if(Array.isArray(rk)) compPlacar=compSanPlacar(rk);   // BUG-A: cap de tamanho/nome
  $("reacoes")?.classList.add("hidden"); if(_vozOn) vozDesliga();
  const medal=["🥇","🥈","🥉"];
  const linha=compPlacar.slice(0,3).map((p,i)=>(medal[i]||"")+" "+(p.nome||"?")+" "+p.pontos).join("   ");
  const meuIdx=compPlacar.findIndex(p=>String(p.pid)===String(meuPid()));   // UX-22: TODO MUNDO vê a própria colocação (não só o top-3)
  const meusPts=meuIdx>=0 ? (compPlacar[meuIdx].pontos|0) : 0;
  const minha=meuIdx>=0 ? ("você ficou em "+(meuIdx+1)+"º com "+meusPts+" ponto"+(meusPts===1?"":"s")) : "";
  if(compCoop){   // UX-9: pódio da FESTA — a soma da galera é a manchete; o ranking mostra quem brilhou
    const total=compPlacar.reduce((s,p)=>s+(p.pontos|0),0);
    ovShow("🎉 Festa: "+total+" ponto"+(total===1?"":"s")+" da galera!", (linha||"—")+(minha?("  ·  "+minha):""), true, "stamp");
    status("Fim da festa! "+total+" pontos somados."+(minha?(" "+minha+"."):""));
  } else {
    const campeao=compPlacar[0];
    ovShow("🏆 "+(campeao?(campeao.nome+" venceu!"):"Fim!"), (linha||"—")+(minha?("  ·  "+minha):""), true, "stamp");
    status("Fim do competitivo! "+linha+(minha?(" — "+minha):""));
  }
  try{ Som.podio(); }catch(_){} try{ confete(80); }catch(_){}   // fanfarra + confete (reusa o do pódio cooperativo)
  { const bs=$("btnSair"); if(bs) bs.classList.remove("hidden"); }   // UX-22: além da REVANCHE, dá pra sair da sala
  compMostraPlacar();   // a tabela final fica visível embaixo
}
function compTempoInicia(s){
  compTempoS=s|0; clearInterval(compTickTimer);
  compTickTimer=setInterval(()=>{ compTempoS--; try{ setTempo(Math.max(0,compTempoS)); }catch(_){}
    if(compTempoS<=10 && compTempoS>0) try{ Som.tique(compTempoS); }catch(_){}   // UX-2: o fim do tempo se OUVE (tique que sobe de tom, igual ao cooperativo)
    if(compTempoS<=3 && compTempoS>0) vibra(45);                                  // UX-2: e se SENTE nos últimos 3s
    if(compTempoS<=0){ clearInterval(compTickTimer); if(compPapel==="mimico") compMimicoFecha(); } }, 1000);
  try{ setTempo(compTempoS); }catch(_){}
}
window.__comp = ()=>({ ativo:compAtivo, coop:compCoop, souHost, papel:compPapel, palavra:compPalavra&&compPalavra.palavra,
  tempo:compTempoS, placar:compPlacar, turno:compJogo?compJogo.turno:null, vez:compTurnoN, jogo:compJogo, hostCid:compHostCid, mimCid:compMimicoCid, meu:meuCid, valendo:compValendoFeito,
  cfg:{ voltas:compVoltas, tempo:COMP_TEMPO, deck:compDeck, flat:compFlat, familiar:compFamiliar, alvo:compAlvo, lang:compLang } });   // debug/teste (Fase 2b + host-auth + UX-1/UX-8 + ⚙️ config da partida)
window.__compMsg = (m)=>compRecebe(m);   // debug/teste: injeta uma mensagem do protocolo (simula outro jogador)
window.__compTest = (nomes)=>{           // debug/teste: monta um jogo (eu + fakes) e começa o turno 1 (eu = mímico)
  const meu=meuPid(); compAtivo=true; souHost=true;
  const players=[{pid:meu,nome:"Eu"}].concat((nomes||[]).map((n,i)=>({pid:"FAKE"+i,nome:String(n)})));
  compJogo=Comp.criaJogo(players); compFimEnviado=false; palavrasAtivas=palavrasAtivas||palavras;
  compHostProximoTurno(); return window.__comp(); };

// MODO ÚNICO. Reusa TODO o motor do competitivo (sala, rodízio, vídeo, host-auth) — só troca a
// regra: o palpite é falado, o mímico aponta quem acertou, e quem acertou mimica a seguir.
// O segundo botão de criar sala saiu do menu junto com a escolha de modo: agora "Criar uma sala"
// já nasce assim. O motor do clássico 2P continua no código (beMimico/beAdivinhador), e o do
// competitivo também (competitivo.js, 39 asserções) — nada disso é oferecido na primeira tela.

match = loadMatch(normSala(roomInput.value));
// REVISÃO /festa: o anfitrião que recarregou volta como ANFITRIÃO (mesma sala) em vez de cair no menu —
// senão a festa em andamento fica sem quem orquestre os turnos. Só vale nesta aba (sessionStorage) e só
// se o código da sala bater; quem abriu um link de convite (?f=1/?cp=1/?g=1) segue como convidado.
const _festaHost = (()=>{ try{ const h=JSON.parse(sessionStorage.getItem("gest_festa_host")||"null");
  return (h && h.sala && h.sala===normSala(roomInput.value)) ? h : null; }catch(_){ return null; } })();
// O DONO DA SALA ABRINDO O PRÓPRIO CONVITE.
// O ?cp=1/?f=1 era testado ANTES de qualquer coisa, então quem criou a sala e abria o próprio
// link de convite virava CONVIDADO — em silêncio, com a tela dizendo "espera o anfitrião
// começar". Ele É o anfitrião. Aconteceu com o dono no primeiro teste depois do deploy.
// Com amigos já na sala é pior: 15s depois a promoção entrega o comando ao convidado MAIS
// ANTIGO, e quem montou a sala vira jogador comum sem nunca ter sido avisado.
// `_festaHost` só bate com o MESMO código de sala e vive em sessionStorage (por aba), então
// nenhum convidado consegue cair aqui. E se havia partida rolando (emJogo), o ramo de baixo
// continua valendo: aí voltar como jogador é o certo, porque o estado da partida se perdeu.
if(EH_FAMILIAR && !(_festaHost && !_festaHost.emJogo)){ compFamiliar=true; entraFesta(false, true); }   // convidado abriu o link ?fm=1 -> lobby do FAMILIAR
else if(_festaHost && !_festaHost.emJogo && (EH_COMP || EH_FESTA || EH_FAMILIAR)){
  compFamiliar=true;   // MODO ÚNICO: qualquer link (?fm=1, ?cp=1, ?f=1) reentra no mesmo jogo
  entraFesta(true, !!_festaHost.comp);
  status("👑 esse link é o convite pros seus amigos — você continua como anfitrião desta sala."); }
// MODO ÚNICO: os links antigos (?cp=1 do competitivo, ?f=1 da festa) já foram mandados pra gente e
// continuam no WhatsApp de alguém. Todos caem no MESMO jogo agora — nunca num estado meio
// configurado, que é o que aconteceria se ?cp=1 entrasse com compFamiliar=false.
else if(EH_COMP || EH_FESTA){ compFamiliar=true; entraFesta(false, true); }
else if(match){ (match.role==="mimico" ? beMimico(true) : beAdivinhador(true)); }
else if(/[?&]g=1(?:&|$)/.test(location.search)){ beAdivinhador(false); }
else if(_festaHost && _festaHost.emJogo){
  // Havia PARTIDA rolando quando esta aba morreu, e o estado dela morreu junto. Volto como
  // JOGADOR: não reivindico a sala, a promoção de 15s acontece, e quem ainda tem o placar e o
  // roster assume. O "start" que o novo anfitrião re-emite a cada 3s me traz de volta pro jogo.
  // (`emJogo` ausente — sessionStorage de uma versão anterior — cai no ramo antigo de propósito.)
  entraFesta(false, !!_festaHost.comp);
  status("↩️ sua aba recarregou no meio da partida — voltando como jogador; a sala segue com outra pessoa."); }
else if(_festaHost){ entraFesta(true, !!_festaHost.comp);
  status("👑 você é o anfitrião desta sala — a galera continua aí. Toque em ▶️ pra recomeçar a partida."); }
else {
  mostraLobby();
  // RECADO DA TELA INICIAL. Lá os dois botões viram link com parâmetro: ?criar=1 abre a sala na
  // hora, ?entrar=1 já abre o campo do código com o foco dentro. É exatamente o clique que a
  // pessoa daria aqui — só chega feito, um toque menos de cada lado.
  // Fica DENTRO deste else de propósito: só vale quando o lobby realmente apareceu. Quem cai aqui
  // com sala no hash, ou como anfitrião voltando de um reload, não é interrompido por um parâmetro
  // que ficou pendurado na URL.
  if(/[?&]criar=1(?:&|$)/.test(location.search)) $("btnCriar")?.click();
  else if(/[?&]entrar=1(?:&|$)/.test(location.search)) $("btnEntrar")?.click();
}
// Cru/Quadrinho saiu da tela por decisão do dono: o recorte CRU é sempre. Nada a fazer aqui além
// de remover o seletor — data-f="0" já era o padrão do pipe, então o comportamento não muda.
$("segCena").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; $("scene").className="scene "+b.dataset.c;
  if(pipe && pipe.setCena) pipe.setCena(b.dataset.c);   // Opção A: troca o cenário colado no vídeo
  [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };
