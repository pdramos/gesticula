// eu.js — QUEM É VOCÊ: avatar, nome e idioma preferido.
//
// Vive num módulo próprio porque há DOIS jeitos de entrar no jogo: pela porta da frente
// (index.html) e por um convite, que aponta direto pro jogonet.html e nunca passa pela landing.
// Se a identidade existisse só num dos dois, quem chega por convite entraria sem nome — e é
// justamente quem mais chega assim.
//
// O MARKUP do cartão está duplicado nas duas páginas de propósito: são ~12 linhas estáticas, e
// construir por JS criaria corrida com quem lê #festaNick logo depois do load. O que NÃO se
// duplica é isto aqui — a lista de avatares, a validação e a gravação.

// Conjunto FECHADO, indexado por INTEIRO. O avatar viaja pela rede (t:"eu" -> roster -> placar),
// então é entrada de fora como qualquer outra: guardar índice e ler com módulo torna injeção
// impossível por construção — qualquer número, forjado ou não, só aponta pra um avatar que existe.
export const AVATARES = [
  { e:"🦊", c:"#e8834f" }, { e:"🐼", c:"#8b9bb2" }, { e:"🐸", c:"#6bbf59" }, { e:"🐙", c:"#c96bb0" },
  { e:"🦉", c:"#a5794a" }, { e:"🐝", c:"#e6b422" }, { e:"🦄", c:"#b98fe0" }, { e:"🐧", c:"#5b7fa8" },
  { e:"🦁", c:"#e0a33e" }, { e:"🐢", c:"#4fae8a" }, { e:"🦈", c:"#5892c4" }, { e:"🐶", c:"#c98a5a" },
];
export const IDIOMAS = ["pt", "en"];

export const avNorm = (n) => { n = n | 0; const L = AVATARES.length; return ((n % L) + L) % L; };
export const avDe   = (n) => AVATARES[avNorm(n)];

const le  = (k) => { try{ return localStorage.getItem(k); }catch(_){ return null; } };
const põe = (k, v) => { try{ localStorage.setItem(k, v); }catch(_){} };

export function meuAv(){ return avNorm(le("gest_av")); }
export function setMeuAv(n){ põe("gest_av", String(avNorm(n))); }

// nome: capado no mesmo tamanho do campo (16) e sem espaço nas pontas. localStorage e não
// sessionStorage — a família não devia redigitar o nome a cada aba nova; o valor antigo em
// sessionStorage ainda é lido como reserva pra não perder quem já tinha digitado.
export const normNomeEu = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, 16);
export function meuNomeSalvo(){
  const l = normNomeEu(le("gest_nome"));
  if(l) return l;
  try{ return normNomeEu(sessionStorage.getItem("gest_nome")); }catch(_){ return ""; }
}
export function setMeuNome(s){
  const n = normNomeEu(s);
  põe("gest_nome", n);
  try{ sessionStorage.setItem("gest_nome", n); }catch(_){}   // o jogo antigo lê daqui
}

// IDIOMA aqui é PREFERÊNCIA, não configuração da partida. O banco de palavras é um por sala e
// quem manda nele é o anfitrião (viaja no cfg do "start") — senão o mímico receberia palavra num
// idioma e a sala tentaria adivinhar noutro. O que isto guarda é o valor que vai PRÉ-PREENCHER a
// opção da partida quando você criar uma sala. Entrando na sala de outra pessoa, vale a dela.
export function meuLang(){ const l = String(le("gest_lang") || "pt"); return IDIOMAS.includes(l) ? l : "pt"; }
export function setMeuLang(l){ põe("gest_lang", IDIOMAS.includes(String(l)) ? String(l) : "pt"); }

// o chip redondo que representa alguém — serve o roster, a tabela de pontos e os botões de apontar
export function avChip(n){
  const a = avDe(n), s = document.createElement("span");
  s.className = "av-chip"; s.style.background = a.c; s.textContent = a.e;
  s.setAttribute("aria-hidden", "true");
  return s;
}

// Liga o cartão que já está no HTML da página. Cada elemento é opcional: a landing tem os três
// campos, o lobby do jogo tem avatar e nome (lá o idioma vive nas opções da partida).
// onMuda() é chamado quando algo muda — o jogo usa pra reanunciar a identidade pra sala.
export function ligaCartaoEu(onMuda){
  const $ = (id) => document.getElementById(id);
  const av = $("euAv"), em = $("euAvEm"), grade = $("euGrade"), nome = $("festaNick"), lang = $("euLang");
  const avisa = () => { try{ onMuda && onMuda(); }catch(_){} };

  const pinta = () => {
    const a = avDe(meuAv());
    if(av) av.style.setProperty("--av-c", a.c);
    if(em) em.textContent = a.e;
    if(grade) for(const op of grade.children) op.setAttribute("aria-selected", String((op.dataset.i | 0) === meuAv()));
  };
  const abre = (v) => {
    if(!grade) return;
    if(!grade.childElementCount) AVATARES.forEach((a, i) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "eu-op"; b.dataset.i = i; b.style.background = a.c;
      b.textContent = a.e; b.setAttribute("role", "option"); b.setAttribute("aria-label", "avatar " + (i + 1));
      b.onclick = () => { setMeuAv(i); abre(false); pinta(); avisa(); };
      grade.appendChild(b);
    });
    grade.classList.toggle("hidden", !v);
    av?.setAttribute("aria-expanded", String(!!v));
    pinta();
  };

  av?.addEventListener("click", () => abre(grade?.classList.contains("hidden")));
  if(nome){
    const n = meuNomeSalvo(); if(n) nome.value = n;
    nome.addEventListener("input", () => { nome.value = normNomeEu(nome.value); setMeuNome(nome.value); avisa(); });
  }
  if(lang){
    lang.value = meuLang();
    lang.addEventListener("change", () => { setMeuLang(lang.value); avisa(); });
  }
  pinta();
  return { pinta };
}
