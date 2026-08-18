// words.js — carrega o banco COMPARTILHADO (data/words_*.txt do Godot, via symlink data/).
// UMA fonte de verdade: SEM lista JS separada. Formato: palavra|categoria|sinônimos|dificuldade.
export async function carregaPalavras(lang="pt"){
  const res = await fetch(`data/words_${lang}.txt`, { cache:"no-store" });
  if(!res.ok) throw new Error(`não achei data/words_${lang}.txt (${res.status})`);
  const txt = await res.text();
  const lista = [];
  for(let line of txt.split("\n")){
    line = line.trim();
    if(line === "" || line.startsWith("#")) continue;
    const p = line.split("|");
    if(p.length < 2 || p[0].trim() === "") continue;
    lista.push({
      palavra:   p[0].trim(),
      categoria: (p[1]||"").trim(),
      sinonimos: (p[2]||"").split(",").map(s=>s.trim()).filter(Boolean),
      dif:       (p[3]||"").trim(),
    });
  }
  return lista;
}

export function sorteia(lista, evitar){
  if(!lista.length) return null;
  let w, n=0;
  do { w = lista[Math.floor(Math.random()*lista.length)]; n++; } while(evitar && w.palavra===evitar && n<12);
  return w;
}
