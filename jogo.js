// jogo.js — TIJOLO 3: uma rodada completa em cima do cano do tijolo 2 (pipe.js),
// com o CÉREBRO compartilhado (juiz.js portado do Godot + banco data/words_*.txt).
// MÍMICO é a autoridade: tem a palavra, roda o JUIZ nos palpites, mantém o placar.
// ADIVINHADOR é cliente fino: manda palpite, mostra veredicto/placar (NUNCA recebe a palavra).
import { Pipe } from "./pipe.js";
import * as Juiz from "./juiz.js";
import { carregaPalavras, sorteia } from "./words.js";

const $ = (id)=>document.getElementById(id);
const logEl=$("log"); let _log=[]; function log(m){ _log.push(m); if(_log.length>7)_log.shift(); logEl.textContent=_log.join("\n"); }
function status(t){ $("status").textContent=t; }
function setPlacar(n){ $("placar").textContent=n; }

let pipe=null, role=null;
// mímico
let palavras=[], atual=null, placar=0, rid=0;
// adivinhador
let lastRid=-1;

function novoPipe(handlers){
  pipe = new Pipe({ canvas:$("out"), video:$("vid"), rvid:$("rvid"), channel:"gesticula-jogo",
    onStatus:status, log, onConnected:(r)=>log(r+" CONECTADO ✅"), onData:handlers });
}

// ===================== MÍMICO =====================
async function beMimico(){
  role="mimico"; $("rolePick").classList.add("hidden"); $("mimicoCtl").classList.remove("hidden");
  $("gamebar").classList.remove("hidden"); $("mimicoWord").classList.remove("hidden");
  novoPipe(onDataMimico);
  try{ palavras = await carregaPalavras("pt"); log("banco: "+palavras.length+" palavras (fonte do Godot)"); }
  catch(e){ status("erro carregando palavras: "+e.message); log(e.message); return; }
  proximaPalavra();                                   // 1a palavra já aparece
  setInterval(()=> { if(atual) pipe.sendData(rodadaMsg()); }, 2000);   // re-anuncia (pro adivinhador que entra depois)
  status("🎭 sua palavra está aí em cima. Clique 📷 Câmera ou 🧪 Teste e ATUE. (abra a outra janela como 🔍)");
  await pipe.beMimico();
}
function rodadaMsg(){ return { t:"rodada", rid, categoria:atual.categoria, dif:atual.dif, placar }; }
function proximaPalavra(){
  atual = sorteia(palavras, atual && atual.palavra); rid++;
  $("palavra").textContent = atual.palavra;
  $("catM").textContent = "("+atual.categoria + (atual.dif?(" · "+atual.dif):"")+")";
  setPlacar(placar);
  pipe.sendData(rodadaMsg());
}
function onDataMimico(p){
  if(!p || typeof p !== "object") return;                    // payload do peer pode vir null/não-objeto — ignora sem crashar (p.t estouraria)
  if(p.t==="palpite"){
    if(!atual) return;                                         // sem palavra ainda -> ignora (palpite fora de rodada)
    const g = String(p.g ?? "");                               // palpite vem do peer (rede) = SEMPRE texto — número/objeto crasharia o juiz (mesmo fix do jogonet A7)
    const ok = Juiz.aceita(g, atual.palavra, atual.sinonimos);
    log(`palpite "${g}" -> ${ok?"ACERTOU":"errou"} (alvo: ${atual.palavra})`);
    if(ok){ placar++; setPlacar(placar); pipe.sendData({t:"veredicto", g, ok:true, placar, rid});
            proximaPalavra(); }
    else  { pipe.sendData({t:"veredicto", g, ok:false, placar}); }
  }
}

// ===================== ADIVINHADOR =====================
function beAdivinhador(){
  role="adivinhador"; $("rolePick").classList.add("hidden");
  $("adivCtl").classList.remove("hidden"); $("cenaCtl").classList.remove("hidden");
  $("gamebar").classList.remove("hidden"); $("adivHint").classList.remove("hidden");
  novoPipe(onDataAdiv);
  pipe.beAdivinhador();
  status("🔍 esperando a palavra do mímico… digite seus palpites e aperte Enter.");
  $("palpite").addEventListener("keydown",(e)=>{ if(e.key!=="Enter") return;
    const g=$("palpite").value.trim(); if(!g) return; pipe.sendData({t:"palpite", g}); $("palpite").value="";
    $("feedback").textContent="… "+g; $("feedback").className="feedback"; });
}
function onDataAdiv(p){
  if(!p || typeof p !== "object") return;                    // payload do peer pode vir null/não-objeto — ignora sem crashar (p.t estouraria)
  if(p.t==="rodada"){
    $("catA").textContent = p.categoria + (p.dif?(" · "+p.dif):"");
    setPlacar(p.placar);
    if(p.rid!==lastRid){ lastRid=p.rid; $("palpite").value=""; status("🔍 nova palavra! adivinha o que ele está fazendo."); }
  } else if(p.t==="veredicto"){
    if(typeof p.placar==="number") setPlacar(p.placar);
    if(p.ok){ $("feedback").textContent="✅ ACERTOU: "+p.g+" !"; $("feedback").className="feedback ok"; }
    else    { $("feedback").textContent="❌ "+p.g+" não é…"; $("feedback").className="feedback no"; }
  }
}

// debug (teste sem câmera/2ª pessoa): ler estado do jogo
window.__gs = ()=>JSON.stringify({ role, placar, rid, lastRid,
  palavra: role==="mimico"&&atual ? atual.palavra : "(oculta)", categoria: atual?atual.categoria:$("catA").textContent });
window.__guess = (g)=>{ if(role==="adivinhador"){ pipe.sendData({t:"palpite", g}); return "enviei: "+g; } return "não sou adivinhador"; };

// ---------- UI ----------
$("btnMimico").onclick = beMimico;
$("btnAdiv").onclick = beAdivinhador;
$("btnCam").onclick = ()=> pipe && pipe.startCam();
$("btnTest").onclick = ()=> pipe && pipe.startTest();
$("btnPula").onclick = ()=> { if(role==="mimico") proximaPalavra(); };
$("segFiltro").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; pipe && pipe.setFilter(+b.dataset.f); [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };
$("segCena").onclick = (e)=>{ const b=e.target.closest("button"); if(!b) return; $("scene").className="scene "+b.dataset.c; [...e.currentTarget.children].forEach(x=>x.classList.toggle("on",x===b)); };
