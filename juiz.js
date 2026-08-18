// juiz.js — PORTE FIEL de scripts/juiz.gd (o cérebro é COMPARTILHADO: mesma lógica do jogo Godot).
// Normaliza (minúsculas, sem acento, sem artigo, sem pontuação) e aceita por:
//   1) igualdade normalizada; 2) distância de edição pequena (tol por tamanho);
//   3) sinônimo cadastrado; 4) alvo como TOKEN inteiro no palpite ("é um gato" -> "gato").
// Curtas são estritas (tol=0) pra não confundir sol/sal.
const ACENTOS = "áàâãäéèêëíìîïóòôõöúùûüçñ";
const LIMPOS  = "aaaaaeeeeiiiiooooouuuucn";
const ARTIGOS = new Set(["o","a","os","as","um","uma","uns","umas","the","an"]);

export function normaliza(s){
  s = (s ?? "").toLowerCase().trim();
  let semAcento = "";
  for(const ch of s){ const i = ACENTOS.indexOf(ch); semAcento += (i !== -1) ? LIMPOS[i] : ch; }
  let limpo = "";
  for(const ch of semAcento){
    if(ch === " " || (ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) limpo += ch;
    else limpo += " ";
  }
  const toks = [];
  for(const w of limpo.split(" ")){ if(w !== "" && !ARTIGOS.has(w)) toks.push(w); }
  return toks.join(" ");
}

export function levenshtein(a, b){
  const la = a.length, lb = b.length;
  if(la === 0) return lb;
  if(lb === 0) return la;
  let prev = new Array(lb + 1);
  for(let j = 0; j <= lb; j++) prev[j] = j;
  for(let i = 1; i <= la; i++){
    const cur = new Array(lb + 1); cur[0] = i;
    for(let j = 1; j <= lb; j++){
      const custo = a[i-1] === b[j-1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j-1] + 1, prev[j-1] + custo);
    }
    prev = cur;
  }
  return prev[lb];
}

// Aceita o palpite contra a palavra-alvo (+ sinônimos). true se bate.
export function aceita(palpite, alvo, sinonimos = []){
  const g = normaliza(palpite);
  if(g === "") return false;
  const alvos = [normaliza(alvo)];
  for(const s of sinonimos){ const ns = normaliza(s); if(ns !== "" && !alvos.includes(ns)) alvos.push(ns); }
  for(const al of alvos){
    if(al === "") continue;
    if(g === al) return true;
    let tol = 0;
    if(al.length >= 5) tol = 1;
    if(al.length >= 8) tol = 2;
    if(tol > 0 && levenshtein(g, al) <= tol) return true;
    if((" " + g + " ").indexOf(" " + al + " ") !== -1) return true;   // alvo como token inteiro
  }
  return false;
}
