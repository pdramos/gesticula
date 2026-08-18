// competitivo.js — MODO COMPETITIVO ("tipo Gartic"), núcleo PURO (sem rede/DOM/câmera), testável isolado.
// Decisões do dono (ago/2026): UMA palavra por turno; todos correm pra acertar; 1º a acertar = 5 pts,
//   2º = 4, ... piso 1 (placar.js pontosPorPos). O MÍMICO ganha +1 por cada jogador que acertar a palavra
//   dele (pontosMimico). O acerto NÃO revela a palavra (sem spoiler) — quem exibe decide o que mostrar.
//   Rodízio: cada um vira mímico. Vale no 2P (só 1 adivinha -> sempre 1º) e na festa (3-16).
// Construído SOBRE o placar.js (já testado, 21/21). Irmão do juiz.js/placar.js: lógica pura, provável antes de ligar na rede.
import { pontosMimico, ranking as rankingPuro, resolvePalpite, registraAcerto } from "./placar.js";

// cria o estado do jogo a partir da lista de jogadores (a ordem da lista = ordem de entrada, desempate).
// opts.flat = MODO FESTA (cooperativo com rodízio): cada acerto vale +1 fixo, sem corrida 5/4/3 —
// o motor (turnos, rodízio, bônus do mímico, pódio) é o MESMO; só a régua de pontos muda.
export function criaJogo(jogadores, opts){
  // `av` é o índice do avatar. Entra como INTEIRO e nada mais — quem desenha resolve com módulo,
  // então um valor absurdo vindo da rede vira um avatar válido em vez de virar problema.
  const js = (jogadores || []).map((j, i) => ({ pid: String(j.pid), nome: String(j.nome == null ? "?" : j.nome), av: j.av | 0, pontos: 0, ordem: i }));
  return { jogadores: js, turno: 0, mimicoIdx: 0, palavra: null, acertaram: [], ativo: false, flat: !!(opts && opts.flat) };
}

export function mimicoAtual(estado){ const j = estado.jogadores; return j.length ? j[estado.mimicoIdx % j.length] : null; }
export function nAdivinhadores(estado){ return Math.max(0, estado.jogadores.length - 1); }   // todos menos o mímico

// começa um turno: define quem mimica (mimicoIdx atual), a palavra, e zera quem acertou.
export function iniciaTurno(estado, palavra){
  estado.palavra = String(palavra == null ? "" : palavra);
  estado.acertaram = [];        // pids na ORDEM de acerto neste turno
  estado.ativo = true;
  return mimicoAtual(estado);
}

// registra um palpite de `pid` (usa o Juiz via placar.js/juiz.js). Se acertou e é a 1ª vez dele NESTE
// turno, pontua por ORDEM (5,4,3,...) e soma no jogador. O mímico NÃO adivinha. Devolve também `todos`
// (todos os adivinhadores já acertaram -> dá pra fechar o turno antes do tempo).
export function registraPalpite(estado, pid, palpite, palavra, sinonimos){
  pid = String(pid);
  if(!estado.ativo) return { certo:false, novo:false, pos:-1, pts:0, todos:false };
  const mim = mimicoAtual(estado);
  if(mim && mim.pid === pid) return { certo:false, novo:false, pos:-1, pts:0, todos:false };   // o mímico não pontua adivinhando
  if(!estado.jogadores.some(j => j.pid === pid)) return { certo:false, novo:false, pos:-1, pts:0, todos:false };   // quem entrou DEPOIS do "Começar" não está no elenco: pontuar aqui inflava o bônus do mímico e fechava o turno cedo
  const r = resolvePalpite({ ordem: estado.acertaram }, pid, palpite, palavra, sinonimos);
  if(!r.certo) return { certo:false, novo:false, pos:-1, pts:0, todos:false };
  const pts = r.novo ? (estado.flat ? 1 : r.pts) : 0;   // flat (festa): +1 fixo, sem corrida
  if(r.novo){
    estado.acertaram = r.ordem;
    const jog = estado.jogadores.find(j => j.pid === pid);
    if(jog) jog.pontos += pts;
  }
  const nAdiv = nAdivinhadores(estado);
  const todos = nAdiv > 0 && estado.acertaram.length >= nAdiv;
  return { certo:true, novo:r.novo, pos:r.pos, pts, todos };
}

// versão do host SEM Juiz: o MÍMICO já julgou (ele tem a palavra) e avisa "pid acertou". O host só
// PONTUA por ordem (5,4,3...) e acumula — sem nunca ver a palavra (a palavra fica só com o mímico até
// a revelação). É o que roda no anfitrião pra manter a tabela ao vivo. Devolve {novo,pos,pts,todos}.
export function pontuaAcerto(estado, pid){
  pid = String(pid);
  if(!estado.ativo) return { novo:false, pos:-1, pts:0, todos:false };
  const mim = mimicoAtual(estado);
  if(mim && mim.pid === pid) return { novo:false, pos:-1, pts:0, todos:false };
  // Mesmo motivo do registraPalpite: um pid fora do elenco entrava em `acertaram` sem somar ponto a
  // ninguém. Efeitos medidos: "💥 ? acertou! +5" na sala inteira, bônus do mímico inflado, revelação
  // dizendo "ninguém acertou" quando o fantasma cravou primeiro, e turno fechando antes da hora.
  if(!estado.jogadores.some(j => j.pid === pid)) return { novo:false, pos:-1, pts:0, todos:false };
  const r = registraAcerto(estado.acertaram, pid);
  const pts = r.novo ? (estado.flat ? 1 : r.pts) : 0;   // flat (festa): +1 fixo, sem corrida
  if(r.novo){
    estado.acertaram = r.ordem;
    const jog = estado.jogadores.find(j => j.pid === pid);
    if(jog) jog.pontos += pts;
  }
  const nAdiv = nAdivinhadores(estado);
  const todos = nAdiv > 0 && estado.acertaram.length >= nAdiv;
  return { novo:r.novo, pos:r.pos, pts, todos };
}

// fecha o turno: o mímico ganha +1 por cada um que acertou; rotaciona o mímico; conta o turno.
export function fechaTurno(estado){
  const mim = mimicoAtual(estado);
  const bonus = pontosMimico(estado.acertaram.length);
  if(mim) mim.pontos += bonus;
  const acertaram = estado.acertaram.slice();
  estado.ativo = false;
  estado.mimicoIdx = estado.jogadores.length ? (estado.mimicoIdx + 1) % estado.jogadores.length : 0;
  estado.turno += 1;
  return { mimicoPid: mim ? mim.pid : null, bonus, acertaram };
}

// placar ordenado (mais pontos primeiro; empate pela ordem de entrada). Fonte única pra tabela ao vivo.
export function placar(estado){
  return rankingPuro(estado.jogadores.map(j => ({ pid:j.pid, nome:j.nome, pontos:j.pontos, ordem:j.ordem })));
}

// acabou? quando cada jogador já mimicou `voltas` vezes (padrão 1 = todo mundo mimica 1x e vê o pódio).
export function acabou(estado, voltas = 1){
  return estado.jogadores.length > 0 && estado.turno >= estado.jogadores.length * voltas;
}

// ==================== MODO FAMILIAR ====================
// Regra de sala de estar, e propositalmente diferente do competitivo:
//   - ninguém digita: o palpite é FALADO pelo bate-papo por voz
//   - o MÍMICO decide quem acertou (é ele que ouviu), clicando no nome
//   - quem acertou ganha +1, o mímico também ganha +1, e QUEM ACERTOU MIMICA A SEGUIR
//   - a partida acaba por PONTOS, não por número de turnos
//
// Por que o mímico pontua: sem isso, ser escolhido para mimicar vira castigo — você acertou e a
// recompensa é passar a próxima rodada sem poder pontuar. Com o ponto, mimicar bem vale tanto
// quanto adivinhar rápido, e mímica ruim passa a custar a quem a fez.
//
// Por que isso se equilibra sozinho: quem acerta vira mímico, e mímico NÃO adivinha. Quem está
// ganhando é obrigado a sentar um turno. Não precisou de regra de compensação.
//
// Estas funções são NOVAS de propósito. O competitivo clássico (pontuaAcerto/fechaTurno/acabou)
// fica intacto: são 39 asserções em cima dele que continuam valendo sem eu tocar em nada.

// +1 pra quem acertou e +1 pro mímico. Devolve {ok, pidMimico, pontos} — `ok:false` quando o pid
// não está no elenco ou é o próprio mímico (ele não adivinha a própria palavra).
export function pontuaFamiliar(estado, pidAcertador){
  const pid = String(pidAcertador);
  if(!estado.ativo) return { ok:false, motivo:"turno fechado" };
  const mim = mimicoAtual(estado);
  if(mim && mim.pid === pid) return { ok:false, motivo:"o mímico não adivinha" };
  const jog = estado.jogadores.find(j => j.pid === pid);
  if(!jog) return { ok:false, motivo:"não está no elenco" };
  jog.pontos += 1;
  if(mim) mim.pontos += 1;
  estado.acertaram = [pid];                       // no familiar é UM por turno: quem o mímico apontou
  return { ok:true, pidMimico: mim ? mim.pid : null, pontos:{ [pid]: jog.pontos, ...(mim ? { [mim.pid]: mim.pontos } : {}) } };
}

// fecha o turno e define QUEM mimica a seguir. `pidProximo` = quem acertou; sem ele (ninguém
// acertou até o tempo acabar) a vez vai para quem está há mais tempo sem mimicar — senão uma
// rodada morta travava o rodízio no mesmo mímico para sempre.
export function fechaTurnoFamiliar(estado, pidProximo){
  const mim = mimicoAtual(estado);
  if(mim) mim.mimou = (mim.mimou | 0) + 1;
  const acertaram = estado.acertaram.slice();
  estado.ativo = false;
  estado.turno += 1;

  let idx = -1;
  if(pidProximo != null){
    idx = estado.jogadores.findIndex(j => j.pid === String(pidProximo));
  }
  if(idx < 0){
    // ninguém acertou: escolhe quem mimicou MENOS; empate desempata pela ordem de entrada,
    // e o mímico atual fica de fora pra não repetir a vez de quem acabou de atuar
    let melhor = -1, menos = Infinity;
    estado.jogadores.forEach((j, i) => {
      if(mim && j.pid === mim.pid && estado.jogadores.length > 1) return;
      const m = j.mimou | 0;
      if(m < menos){ menos = m; melhor = i; }
    });
    idx = melhor >= 0 ? melhor : ((estado.mimicoIdx + 1) % Math.max(1, estado.jogadores.length));
  }
  estado.mimicoIdx = idx;
  return { mimicoPid: mim ? mim.pid : null, proximoPid: estado.jogadores[idx] ? estado.jogadores[idx].pid : null, acertaram };
}

// acabou? no familiar é por PONTOS: o primeiro a alcançar o alvo vence.
export function acabouPorPontos(estado, alvo = 5){
  const meta = Math.max(1, alvo | 0);
  return estado.jogadores.some(j => (j.pontos | 0) >= meta);
}
