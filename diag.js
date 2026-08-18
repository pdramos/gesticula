// diag.js — CAIXA-PRETA do playtest. Grava o que aconteceu na partida, NA PRÓPRIA MÁQUINA,
// pra que "teve MUITOS erros" vire uma linha do tempo em vez de memória.
//
// POR QUE EXISTE. O dono jogou com amigos, teve vários problemas, e o único registro era a
// lembrança dele. Eu passei horas simulando partidas e não achei quase nada — porque teste
// automatizado só encontra o bug que alguém já imaginou. Gente de verdade cria condições que
// ninguém escreve numa asserção. O que faltava não era alcançar o jogo (ele já está no ar):
// era OBSERVAR a partida de verdade quando ela acontece.
//
// LIMITE DE PRIVACIDADE — o mesmo que o tele.js desenha, e por escolha:
//   NUNCA entra aqui: a palavra sorteada, o palpite digitado, imagem, vídeo, áudio.
//   Entra: nome do evento, números do jogo, papel, e o APELIDO que a pessoa mesma digitou
//   e que já circula na sala.
// E nada disto SAI da máquina sozinho: não há envio, não há beacon, não há rede. O relatório
// só existe quando alguém aperta o botão de exportar.
//
// SOBREVIVE À ABA MORRER. Um buffer em variável morre junto com a página — e a página morrendo
// é exatamente o caso que mais interessa diagnosticar (aba descartada por memória no celular,
// anfitrião sumindo, mímico trocando de app). Por isso cada evento é persistido em
// sessionStorage, e o relatório junta o que está vivo com o que ficou do carregamento anterior.
//
// Liga com ?diag=1 na URL. Sem isso o módulo não custa nada: as chamadas viram no-op.

const LIGADO = (() => { try { return /[?&]diag=1/.test(location.search); } catch (_) { return false; } })();
const CHAVE = "gest_diag";
const TETO = 500;             // eventos guardados (ring buffer); partida de 5 pessoas gera ~120
const T0 = Date.now();

let buf = [];
let anteriores = [];          // o que sobrou de um carregamento anterior (reload/aba restaurada)
let gravaPendente = false;

if (LIGADO) {
  try {
    const cru = sessionStorage.getItem(CHAVE);
    if (cru) { const j = JSON.parse(cru); if (Array.isArray(j)) anteriores = j.slice(-TETO); }
  } catch (_) {}
  // marca a fronteira entre a vida anterior e esta, senão o relatório vira uma sopa sem costura
  if (anteriores.length) anteriores.push({ t: null, e: "—— a página recarregou / a aba voltou ——" });
}

function persiste() {
  if (gravaPendente) return;
  gravaPendente = true;
  // agrupa gravações num tick: um turno dispara vários eventos seguidos e não vale um write cada
  Promise.resolve().then(() => {
    gravaPendente = false;
    try { sessionStorage.setItem(CHAVE, JSON.stringify(anteriores.concat(buf).slice(-TETO))); } catch (_) {}
  });
}

// diag("turno", {n:2, mimico:"Ana"}) — `d` deve ser pequeno e sem texto livre do jogador
export function diag(evento, d) {
  if (!LIGADO) return;
  buf.push({ t: Date.now() - T0, e: String(evento).slice(0, 32), ...(d && typeof d === "object" ? { d } : {}) });
  if (buf.length > TETO) buf = buf.slice(-TETO);
  persiste();
}

export function diagLigado() { return LIGADO; }

// o relatório inteiro, pronto pra colar
export function diagRelatorio() {
  const linhas = anteriores.concat(buf);
  const seg = (t) => (t == null ? "  ——  " : (t / 1000).toFixed(1).padStart(6) + "s");
  const corpo = linhas.map((l) => `${seg(l.t)}  ${l.e}${l.d ? "  " + JSON.stringify(l.d) : ""}`).join("\n");
  return [
    "GESTICULA! — caixa-preta do playtest",
    `navegador: ${navigator.userAgent}`,
    `tela: ${screen.width}x${screen.height}  janela: ${innerWidth}x${innerHeight}  dpr: ${devicePixelRatio}`,
    `url: ${location.pathname}${location.search}`,
    `eventos: ${linhas.length}`,
    "",
    corpo,
  ].join("\n");
}

// Botão flutuante. Só aparece com ?diag=1; em celular o clipboard falha em vários navegadores,
// então o relatório TAMBÉM aparece num textarea selecionável — é o caminho que sempre funciona.
export function diagMontaBotao() {
  if (!LIGADO || document.getElementById("diagBtn")) return;
  const b = document.createElement("button");
  b.id = "diagBtn"; b.type = "button"; b.textContent = "🩺 relatório";
  b.setAttribute("aria-label", "exportar o relatório do playtest");
  b.style.cssText = "position:fixed;right:10px;bottom:10px;z-index:200;font:700 13px/1.2 system-ui,sans-serif;" +
    "padding:9px 12px;border-radius:999px;border:2px solid #0008;background:#ffce70;color:#1a1a1a;cursor:pointer";
  b.onclick = () => {
    const txt = diagRelatorio();
    try { navigator.clipboard && navigator.clipboard.writeText(txt); } catch (_) {}
    let cx = document.getElementById("diagBox");
    if (!cx) {
      cx = document.createElement("div"); cx.id = "diagBox";
      cx.style.cssText = "position:fixed;inset:6% 4%;z-index:201;background:#111;color:#eee;border:2px solid #ffce70;" +
        "border-radius:12px;display:flex;flex-direction:column;gap:8px;padding:10px";
      const ta = document.createElement("textarea");
      ta.id = "diagTxt"; ta.readOnly = true;
      ta.style.cssText = "flex:1;width:100%;background:#000;color:#9f9;font:12px/1.35 ui-monospace,monospace;border:0;padding:8px";
      const fechar = document.createElement("button");
      fechar.textContent = "fechar"; fechar.type = "button";
      fechar.style.cssText = "align-self:flex-end;font:700 13px system-ui;padding:7px 14px;border-radius:8px;border:0;cursor:pointer";
      fechar.onclick = () => cx.remove();
      cx.appendChild(ta); cx.appendChild(fechar);
      document.body.appendChild(cx);
    }
    const ta = document.getElementById("diagTxt");
    ta.value = txt; ta.focus(); try { ta.setSelectionRange(0, txt.length); } catch (_) {}
  };
  document.body.appendChild(b);
}

// A aba indo pro fundo é o gatilho de metade dos problemas do celular (o rAF morre e o mímico
// para de transmitir). Registrar isso SEMPRE, sem depender de o jogo lembrar de chamar.
if (LIGADO) {
  window.__diag = diagRelatorio;   // debug/teste: o mesmo texto do botão, sem precisar clicar
  document.addEventListener("visibilitychange", () => diag("aba:" + document.visibilityState));
  addEventListener("pagehide", () => { diag("aba:pagehide"); try { sessionStorage.setItem(CHAVE, JSON.stringify(anteriores.concat(buf).slice(-TETO))); } catch (_) {} });
  addEventListener("online", () => diag("rede:online"));
  addEventListener("offline", () => diag("rede:offline"));
  addEventListener("error", (e) => diag("erro-js", { m: String(e.message || "").slice(0, 80) }));
  addEventListener("unhandledrejection", (e) => diag("promise-rejeitada", { m: String((e.reason && e.reason.message) || e.reason || "").slice(0, 80) }));
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", diagMontaBotao);
  else diagMontaBotao();
}
