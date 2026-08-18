// competitivo_test.js — testa o núcleo do MODO COMPETITIVO ("tipo Gartic", competitivo.js), isolado.
// Roda com: npm run test:comp   (mesmo padrão do placar_test.js / juiz_test.js)
import { criaJogo, iniciaTurno, registraPalpite, pontuaAcerto, fechaTurno, placar, mimicoAtual, nAdivinhadores, acabou } from "./competitivo.js";

let ok = 0, tot = 0;
function eq(got, exp, msg){ tot++;
  if(JSON.stringify(got) === JSON.stringify(exp)){ ok++; console.log("  ✅ " + msg); }
  else console.log("  ❌ " + msg + "  (esperava " + JSON.stringify(exp) + ", veio " + JSON.stringify(got) + ")"); }
function assert(cond, msg){ eq(!!cond, true, msg); }
const pts = (e, pid) => e.jogadores.find(j => j.pid === pid).pontos;

console.log("— FESTA 4p: ordem 5/4/3/2/1 + bônus do mímico + rodízio —");
let e = criaJogo([{pid:"A",nome:"Ana"},{pid:"B",nome:"Bia"},{pid:"C",nome:"Cid"},{pid:"D",nome:"Dan"}]);
eq(nAdivinhadores(e), 3, "4 jogadores -> 3 adivinhadores por turno");
eq(iniciaTurno(e, "gato").pid, "A", "turno 1: mímico é A (idx 0)");
let rB = registraPalpite(e,"B","é um gato","gato",[]);
eq([rB.pos, rB.pts], [0, 5], "B acerta 1º -> pos 0, 5 pts");
assert(!rB.todos, "ainda faltam adivinhadores");
eq(registraPalpite(e,"C","gato","gato",[]).pts, 4, "C acerta 2º -> 4 pts");
let rBdup = registraPalpite(e,"B","gato","gato",[]);
assert(rBdup.certo && !rBdup.novo && rBdup.pts === 0, "B repetindo NÃO repontua");
assert(!registraPalpite(e,"A","gato","gato",[]).certo, "o MÍMICO (A) não pontua adivinhando a própria palavra");
let rD = registraPalpite(e,"D","gato","gato",[]);
eq([rD.pts, rD.todos], [3, true], "D acerta 3º -> 3 pts e TODOS acertaram");
eq(fechaTurno(e).bonus, 3, "mímico A ganha +1 por acerto = +3");
eq([pts(e,"A"),pts(e,"B"),pts(e,"C"),pts(e,"D")], [3,5,4,3], "placar após turno1: A3 B5 C4 D3");
eq(mimicoAtual(e).pid, "B", "rodízio: agora o mímico é B");

console.log("— turno 2: só 1 acerta (timeout) —");
iniciaTurno(e, "cachorro");
eq(registraPalpite(e,"A","um cachorro","cachorro",[]).pts, 5, "A acerta 1º -> 5");
assert(!registraPalpite(e,"C","banana","cachorro",[]).certo, "palpite errado não pontua");
eq(fechaTurno(e).bonus, 1, "só 1 acertou -> mímico B ganha +1");
eq([pts(e,"A"),pts(e,"B")], [8,6], "A=8 (3+5), B=6 (5+1)");
eq(placar(e)[0].pid, "A", "ranking: A lidera com 8");

console.log("— 2P: 1 palavra por turno, alterna, empate por ordem de entrada —");
let e2 = criaJogo([{pid:"X",nome:"Xu"},{pid:"Y",nome:"Yl"}]);
eq(nAdivinhadores(e2), 1, "2P -> 1 adivinhador");
eq(iniciaTurno(e2, "elefante").pid, "X", "2P turno1: X mímico");
let g = registraPalpite(e2,"Y","elefante","elefante",[]);
eq([g.pts, g.todos], [5, true], "Y (único adiv) acerta -> 5 e todos=true (pode fechar)");
fechaTurno(e2);
eq([pts(e2,"X"),pts(e2,"Y")], [1,5], "2P após turno1: X1 (bônus) Y5");
eq(mimicoAtual(e2).pid, "Y", "2P alterna: agora Y mimica");
iniciaTurno(e2, "girafa"); registraPalpite(e2,"X","girafa","girafa",[]); fechaTurno(e2);
eq([pts(e2,"X"),pts(e2,"Y")], [6,6], "2P após turno2: X6 Y6 (empate)");
assert(acabou(e2, 1), "2P: acabou após todos mimicarem 1x (2 turnos)");
eq(placar(e2)[0].pid, "X", "empate 6x6 desempata por ordem de entrada (X entrou antes)");

console.log("— pontuaAcerto (host pontua por ordem, SEM Juiz — o mímico já julgou) —");
let e3 = criaJogo([{pid:"A"},{pid:"B"},{pid:"C"}]);   // A mímico
iniciaTurno(e3, "qualquer");
eq(pontuaAcerto(e3,"B").pts, 5, "1º avisado pelo mímico -> 5 (host não vê a palavra)");
eq(pontuaAcerto(e3,"C").pts, 4, "2º -> 4");
assert(pontuaAcerto(e3,"B").novo === false, "mesmo pid não repontua");
assert(pontuaAcerto(e3,"A").pos === -1, "host ignora 'acerto' do próprio mímico");
eq([pts(e3,"A"),pts(e3,"B"),pts(e3,"C")], [0,5,4], "placar via host: B5 C4");
assert(pontuaAcerto(e3,"C").todos !== undefined, "reporta 'todos' pra fechar cedo");

console.log("— MODO FESTA (flat): +1 fixo por acerto, sem corrida — o resto do motor é o mesmo —");
let e4 = criaJogo([{pid:"A",nome:"Ana"},{pid:"B",nome:"Bia"},{pid:"C",nome:"Cid"}], {flat:true});
assert(e4.flat === true, "criaJogo({flat:true}) marca o estado");
iniciaTurno(e4, "gato");
eq(registraPalpite(e4,"B","gato","gato",[]).pts, 1, "flat: 1º a acertar ganha +1 (não 5)");
eq(registraPalpite(e4,"C","gato","gato",[]).pts, 1, "flat: 2º também ganha +1 (sem corrida)");
assert(registraPalpite(e4,"B","gato","gato",[]).pts === 0, "flat: repetição não repontua");
eq(fechaTurno(e4).bonus, 2, "flat: bônus do mímico segue +1 por acertador (=2)");
eq([pts(e4,"A"),pts(e4,"B"),pts(e4,"C")], [2,1,1], "flat após turno1: A2 (bônus) B1 C1");
iniciaTurno(e4, "sol");
eq(pontuaAcerto(e4,"A").pts, 1, "flat via host (pontuaAcerto): +1 fixo");
eq(pontuaAcerto(e4,"C").pts, 1, "flat via host: 2º também +1");
let e5 = criaJogo([{pid:"X"},{pid:"Y"}]);
assert(e5.flat === false, "sem opts -> flat false (competitivo clássico intacto)");

console.log(`\n${ok === tot ? "✅" : "❌"}  ${ok}/${tot} — núcleo do modo competitivo (tipo Gartic)`);
process.exit(ok === tot ? 0 : 1);
