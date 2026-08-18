// placar.js — núcleo PURO do placar do modo FESTA (sem rede/DOM/câmera), testável isolado.
// Decisões do dono (01/ago/2026):
//   - pontos por ORDEM de acerto = 5,4,3,2,1,1,... (cai de 1 em 1, piso 1 — todo mundo que acerta ganha algo);
//   - o MÍMICO ganha +1 por adivinhador que acertar a palavra dele (pódio justo, já que todos rodiziam).
// Importado pelo jogonet.js (só no modo festa) e testado por placar_test.js (npm run test:placar).
// É irmão do juiz.js: lógica pura, sem estado global, pra dar pra provar antes de ligar na rede.
import { aceita } from "./juiz.js";   // o MESMO juiz do 2P (protegido): resolvePalpite só o chama mais vezes.

// pontos do acerto conforme a POSIÇÃO (0 = 1º a acertar a palavra). Nunca abaixo de 1.
export function pontosPorPos(pos){
  return Math.max(1, 5 - (pos | 0));
}

// registra um acerto na ORDEM de chegada da palavra atual.
// `ordem` = lista de pids que já acertaram ESTA palavra (na ordem de chegada). Repetido NÃO pontua de novo.
// devolve { novo, pos, pts, ordem } — `ordem` é a lista atualizada (imutável: devolve nova cópia).
export function registraAcerto(ordem, pid){
  const i = ordem.indexOf(pid);
  if(i !== -1) return { novo:false, pos:i, pts:0, ordem };
  const pos = ordem.length;
  return { novo:true, pos, pts:pontosPorPos(pos), ordem:[...ordem, pid] };
}

// pontos do MÍMICO na rodada dele = 1 por adivinhador que acertou a palavra dele.
export function pontosMimico(qtdAcertos){
  return Math.max(0, qtdAcertos | 0);
}

// ordena o roster pro placar/pódio: mais pontos primeiro; empate desempata por ordem de ENTRADA na festa.
export function ranking(roster){
  return [...roster].sort((a, b) => (b.pontos - a.pontos) || (a.ordem - b.ordem));
}

// resolve UM palpite na palavra ATUAL da rodada (juntando o Juiz com o ranking).
//   estado = { ordem:[pids] } de quem já acertou esta palavra (na ordem de chegada);
//   devolve { certo, novo, pos, pts, ordem } — só pontua se ACERTOU e o pid ainda não tinha acertado.
// O Juiz (juiz.js, protegido) fica INTACTO — só é chamado mais vezes (1 por palpite de cada um).
export function resolvePalpite(estado, pid, palpite, palavra, sinonimos){
  const ordem = (estado && estado.ordem) || [];
  const certo = aceita(palpite, palavra, sinonimos || []);
  if(!certo) return { certo:false, novo:false, pos:-1, pts:0, ordem };
  const r = registraAcerto(ordem, pid);
  return { certo:true, novo:r.novo, pos:r.pos, pts:r.pts, ordem:r.ordem };
}
