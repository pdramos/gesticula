// tele.js — telemetria mínima e ÉTICA do playtest.
// Existe pra responder UMA pergunta: o arco da partida funciona com gente de verdade?
// O QUE SAI DAQUI: nome do evento + números do jogo (segundos, rodada) + um token efêmero da aba.
// O QUE NUNCA SAI: nome, e-mail, vídeo, imagem, a palavra sorteada, o palpite digitado.
// O IP não é logado no servidor (só faz console.log dos campos abaixo — ver server.js handleTele).
// Transporte: navigator.sendBeacon — não trava a UI e sobrevive ao reload do rodízio.
const LIGADO = true;   // desligue trocando pra false: some TODA a telemetria, sem outros efeitos.

// token efêmero SÓ desta aba/carregamento — reseta a cada load, não persiste, não cruza sessões.
// serve pra contar "quantas duplas diferentes jogaram", não pra rastrear ninguém.
const SID = Math.random().toString(36).slice(2, 8);

// deixa passar SÓ números seguros (s=segundos, r=rodada). Qualquer texto livre é descartado aqui
// e de novo no servidor (defesa em profundidade — nunca confiar que o cliente mandou só o combinado).
function limpa(x) {
  const o = {};
  if (x && typeof x === "object") {
    if (Number.isFinite(x.s)) o.s = Math.max(0, Math.round(x.s));
    if (Number.isFinite(x.r)) o.r = Math.max(0, Math.round(x.r));
    // n = quantas pessoas na sala. Contador puro, mesma classe de s e r — e é o que separa
    // "partida de verdade" de "duas pessoas testando", que é a primeira métrica de retenção.
    // Continua sem identificação nenhuma: é um número, não quem são.
    if (Number.isFinite(x.n)) o.n = Math.max(0, Math.min(64, Math.round(x.n)));
  }
  return o;
}

export function tele(evento, extra) {
  if (!LIGADO) return;
  try {
    const corpo = JSON.stringify({ e: String(evento).slice(0, 24), sid: SID, ...limpa(extra) });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/tele", new Blob([corpo], { type: "application/json" }));
    } else {
      // navegador sem sendBeacon: keepalive garante o envio mesmo saindo da página
      fetch("/tele", { method: "POST", body: corpo, headers: { "Content-Type": "application/json" }, keepalive: true }).catch(() => {});
    }
  } catch (_) {}
}
