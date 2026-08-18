// placar_test.js — testa o núcleo do placar da FESTA (placar.js), isolado, sem rede/câmera.
// Roda com: npm run test:placar   (mesmo padrão do juiz_test.js)
import { pontosPorPos, registraAcerto, pontosMimico, ranking, resolvePalpite } from "./placar.js";

let ok = 0, tot = 0;
function eq(got, exp, msg){ tot++;
  if(JSON.stringify(got) === JSON.stringify(exp)){ ok++; console.log("  ✅ " + msg); }
  else console.log("  ❌ " + msg + "  (esperava " + JSON.stringify(exp) + ", veio " + JSON.stringify(got) + ")"); }
function assert(cond, msg){ eq(!!cond, true, msg); }

console.log("— pontosPorPos (5,4,3,2,1... piso 1) —");
eq(pontosPorPos(0), 5, "1º a acertar = 5");
eq(pontosPorPos(1), 4, "2º = 4");
eq(pontosPorPos(2), 3, "3º = 3");
eq(pontosPorPos(3), 2, "4º = 2");
eq(pontosPorPos(4), 1, "5º = 1");
eq(pontosPorPos(5), 1, "6º = 1 (piso)");
eq(pontosPorPos(20), 1, "20º = 1 (nunca zera)");
assert(pontosPorPos(0) > pontosPorPos(1) && pontosPorPos(1) > pontosPorPos(2), "é decrescente no começo");

console.log("— registraAcerto (ordem + dedup por pid) —");
let ordem = [];
let r1 = registraAcerto(ordem, "ana");   eq({novo:r1.novo,pos:r1.pos,pts:r1.pts}, {novo:true,pos:0,pts:5}, "ana 1ª: novo, pos0, +5"); ordem = r1.ordem;
let r2 = registraAcerto(ordem, "bia");   eq({novo:r2.novo,pos:r2.pos,pts:r2.pts}, {novo:true,pos:1,pts:4}, "bia 2ª: novo, pos1, +4"); ordem = r2.ordem;
let r3 = registraAcerto(ordem, "ana");   eq({novo:r3.novo,pts:r3.pts}, {novo:false,pts:0}, "ana de novo: NÃO pontua (dedup por pid)"); ordem = r3.ordem;
eq(ordem, ["ana","bia"], "ordem final = [ana, bia] (repetido não entra 2x)");
let r4 = registraAcerto(ordem, "caio");  eq({pos:r4.pos,pts:r4.pts}, {pos:2,pts:3}, "caio 3ª: pos2, +3");

console.log("— pontosMimico (+1 por acerto da palavra dele) —");
eq(pontosMimico(3), 3, "3 adivinharam = +3 pro mímico");
eq(pontosMimico(0), 0, "ninguém acertou = 0 (sem negativo)");

console.log("— ranking (desc por pontos; empate pela ordem de entrada) —");
const rk = ranking([{pid:"a",nome:"Ana",pontos:5,ordem:0},{pid:"b",nome:"Bia",pontos:9,ordem:1},{pid:"c",nome:"Caio",pontos:9,ordem:2}]);
eq(rk.map(x=>x.pid), ["b","c","a"], "9(entrou antes) antes de 9, ambos antes do 5");

console.log("— resolvePalpite (Juiz + ranking, dedup por pid) —");
let est = { ordem:[] };
let a = resolvePalpite(est, "ana", "girafa", "girafa", []);   eq({certo:a.certo,novo:a.novo,pos:a.pos,pts:a.pts}, {certo:true,novo:true,pos:0,pts:5}, "ana acerta 1ª: +5"); est.ordem=a.ordem;
let x = resolvePalpite(est, "bia", "elefante", "girafa", []); eq({certo:x.certo,pts:x.pts}, {certo:false,pts:0}, "bia erra: 0"); est.ordem=x.ordem;
let b = resolvePalpite(est, "bia", "uma girafa", "girafa", []); eq({certo:b.certo,pos:b.pos,pts:b.pts}, {certo:true,pos:1,pts:4}, "bia acerta 2ª (token 'girafa'): +4"); est.ordem=b.ordem;
let a2 = resolvePalpite(est, "ana", "girafa", "girafa", []); eq({certo:a2.certo,novo:a2.novo,pts:a2.pts}, {certo:true,novo:false,pts:0}, "ana acerta de novo: NÃO repontua"); est.ordem=a2.ordem;
eq(est.ordem, ["ana","bia"], "ordem da palavra = [ana, bia]");

console.log("\n" + (ok===tot ? "✅" : "❌") + "  " + ok + "/" + tot + " — núcleo do placar da festa");
process.exit(ok===tot ? 0 : 1);
