// juiz_test.js — testa o JUIZ (juiz.js) de forma isolada e sem rede/câmera.
// O package.json já apontava "test:juiz" pra cá; o arquivo faltava (npm run test:juiz quebrava).
// Só IMPORTA o juiz.js (não modifica — ele é o cérebro compartilhado com o Godot).
import { normaliza, levenshtein, aceita } from "./juiz.js";

let ok = 0, tot = 0;
function eq(got, exp, msg){ tot++; if(got === exp){ ok++; console.log("  ✅ " + msg); }
  else { console.log("  ❌ " + msg + "  (esperava " + JSON.stringify(exp) + ", veio " + JSON.stringify(got) + ")"); } }
function assert(cond, msg){ eq(!!cond, true, msg); }

console.log("— normaliza —");
eq(normaliza("ELEFANTE"), "elefante", "caixa alta vira minúscula");
eq(normaliza("Cão"), "cao", "acento fora (ã→a)");
eq(normaliza("coração maçã"), "coracao maca", "acentos variados (ç→c, ã→a)");
eq(normaliza("  O   Gato  "), "gato", "artigo 'o' some + espaços colapsam");
eq(normaliza("Óculos de Sol!"), "oculos de sol", "pontuação vira espaço, 'de' fica");
eq(normaliza("the an cat"), "cat", "artigos EN (the/an) somem");
eq(normaliza(null), "", "null → string vazia (sem crash)");
eq(normaliza(undefined), "", "undefined → string vazia");
eq(normaliza(""), "", "vazio → vazio");
eq(normaliza("   "), "", "só espaço → vazio");
eq(normaliza("R2-D2"), "r2 d2", "número mantém, hífen vira espaço");

console.log("— levenshtein —");
eq(levenshtein("", "abc"), 3, "vazio→abc = 3");
eq(levenshtein("abc", "abc"), 0, "iguais = 0");
eq(levenshtein("gato", "pato"), 1, "1 troca");
eq(levenshtein("kitten", "sitting"), 3, "clássico = 3");

console.log("— aceita (acerto/erro) —");
assert(aceita("elefante", "ELEFANTE"), "igualdade normalizada");
assert(aceita("Cão", "cao"), "acento/caixa batem");
assert(aceita("o gato", "gato"), "artigo no palpite não atrapalha");
assert(aceita("é um gato", "gato"), "alvo como token inteiro na frase");
assert(aceita("elefant", "elefante"), "typo dentro da tolerância (len≥8, tol2)");
assert(aceita("televisao", "tv", ["televisão", "televisor"]), "sinônimo cadastrado");
assert(!aceita("sal", "sol"), "curtas são estritas (sal ≠ sol, tol0)");
assert(!aceita("cachorro", "gato"), "palavra errada = não");
assert(!aceita("", "gato"), "palpite vazio = não");
assert(!aceita("   ", "gato"), "palpite só espaço = não");
assert(!aceita("the an", "gato"), "palpite só de artigos (normaliza vazio) = não");
// 'gatos' vs 'gato': alvo tem 4 letras => tol 0, e "gatos" não contém " gato " como token inteiro => REJEITA (curtas são estritas).
eq(aceita("gatos", "gato"), false, "plural curto NÃO passa (tol0 em alvo de 4 letras) — esperado");

console.log("\n" + (ok === tot ? "✅" : "❌") + "  " + ok + "/" + tot + " asserções do juiz passaram.");
if(ok !== tot) process.exit(1);
