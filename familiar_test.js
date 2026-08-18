// familiar_test.js — o núcleo do MODO FAMILIAR, testado isolado (sem rede, sem DOM, sem câmera).
// Mesmo padrão do competitivo_test.js: lógica pura se prova antes de ligar na rede.
//
// As regras que este arquivo tranca:
//   - quem acerta ganha +1 E o mímico ganha +1
//   - quem acerta MIMICA A SEGUIR
//   - ninguém acertou -> ninguém pontua, e a vez vai pra quem mimicou MENOS
//   - a partida acaba por PONTOS (primeiro a N), não por número de turnos
//   - o mímico não adivinha a própria palavra, e quem não está no elenco não pontua

import * as C from "./competitivo.js";

let ok = 0, tot = 0;
function t(nome, cond, extra) {
  tot++;
  if (cond) { ok++; console.log("  ✅ " + nome); }
  else { console.log("  ❌ " + nome + (extra ? "  → " + extra : "")); }
}
const jogo = (nomes) => C.criaJogo(nomes.map((n, i) => ({ pid: "p" + i, nome: n })));
const pts = (e, pid) => (e.jogadores.find(j => j.pid === pid) || {}).pontos | 0;

console.log("\n— MODO FAMILIAR: quem acerta mimica a seguir; acaba por pontos —\n");

// ---- pontuação -------------------------------------------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);       // p0 é o mímico (mimicoIdx 0)
  C.iniciaTurno(e);
  const r = C.pontuaFamiliar(e, "p1");
  t("quem acerta ganha +1", pts(e, "p1") === 1, "p1=" + pts(e, "p1"));
  t("o mímico também ganha +1", pts(e, "p0") === 1, "p0=" + pts(e, "p0"));
  t("quem não participou não pontua", pts(e, "p2") === 0);
  t("devolve ok e diz quem era o mímico", r.ok === true && r.pidMimico === "p0", JSON.stringify(r));
}

// ---- quem acerta mimica a seguir -------------------------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);
  C.iniciaTurno(e);
  C.pontuaFamiliar(e, "p2");
  const f = C.fechaTurnoFamiliar(e, "p2");
  t("quem acertou vira o próximo mímico", C.mimicoAtual(e).pid === "p2", "virou " + C.mimicoAtual(e).pid);
  t("fechaTurno diz quem mimicou e quem vem", f.mimicoPid === "p0" && f.proximoPid === "p2", JSON.stringify(f));
  t("o turno avançou", e.turno === 1, "turno=" + e.turno);
  t("o turno fica inativo até o próximo iniciar", e.ativo === false);
}

// ---- ninguém acertou: vez de quem mimicou MENOS ----------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);
  C.iniciaTurno(e); C.pontuaFamiliar(e, "p1"); C.fechaTurnoFamiliar(e, "p1");   // p0 mimou, p1 vem
  C.iniciaTurno(e); C.pontuaFamiliar(e, "p0"); C.fechaTurnoFamiliar(e, "p0");   // p1 mimou, p0 vem
  C.iniciaTurno(e);
  const antes = { p0: pts(e, "p0"), p1: pts(e, "p1"), p2: pts(e, "p2") };
  const f = C.fechaTurnoFamiliar(e, null);                                       // tempo acabou, ninguém acertou
  t("ninguém acertou -> ninguém pontua", pts(e, "p0") === antes.p0 && pts(e, "p1") === antes.p1 && pts(e, "p2") === antes.p2,
    JSON.stringify({ antes, depois: { p0: pts(e, "p0"), p1: pts(e, "p1"), p2: pts(e, "p2") } }));
  t("ninguém acertou -> a vez vai pra quem mimicou MENOS (p2, que nunca mimou)",
    C.mimicoAtual(e).pid === "p2", "foi pra " + C.mimicoAtual(e).pid + " (" + JSON.stringify(f) + ")");
}

// ---- o rodízio não repete quem acabou de atuar -----------------------------
{
  const e = jogo(["Ana", "Rui"]);
  C.iniciaTurno(e);
  C.fechaTurnoFamiliar(e, null);
  t("com 2 jogadores e ninguém acertando, a vez troca de pessoa", C.mimicoAtual(e).pid === "p1",
    "ficou com " + C.mimicoAtual(e).pid);
}

// ---- fim por pontos ---------------------------------------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);
  t("partida nova não acabou", C.acabouPorPontos(e, 5) === false);
  e.jogadores[1].pontos = 4;
  t("com 4 de 5 ainda não acabou", C.acabouPorPontos(e, 5) === false);
  e.jogadores[1].pontos = 5;
  t("chegou a 5 -> acabou", C.acabouPorPontos(e, 5) === true);
  t("o alvo é configurável (3 pontos)", C.acabouPorPontos(jogoCom(3), 3) === true);
  function jogoCom(n){ const x = jogo(["A", "B"]); x.jogadores[0].pontos = n; return x; }
}

// ---- recusas ----------------------------------------------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);
  C.iniciaTurno(e);
  const proprio = C.pontuaFamiliar(e, "p0");
  t("o mímico não pode adivinhar a própria palavra", proprio.ok === false, JSON.stringify(proprio));
  const fora = C.pontuaFamiliar(e, "pXX");
  t("quem não está no elenco não pontua", fora.ok === false, JSON.stringify(fora));
  t("nenhuma recusa mexeu no placar", pts(e, "p0") === 0 && pts(e, "p1") === 0 && pts(e, "p2") === 0);
  const e2 = jogo(["Ana", "Rui"]);   // turno NÃO iniciado
  t("não pontua com o turno fechado", C.pontuaFamiliar(e2, "p1").ok === false);
}

// ---- o competitivo clássico continua intacto -------------------------------
{
  const e = jogo(["Ana", "Rui", "Zé"]);
  C.iniciaTurno(e);
  const r = C.pontuaAcerto(e, "p1");
  t("o competitivo clássico segue pontuando por ORDEM (5 ao 1º)", r.pts === 5, "veio " + r.pts);
  t("e o acabou() por turnos segue existindo", C.acabou(e, 1) === false);
}

console.log("\n" + (ok === tot ? "✅" : "❌") + "  " + ok + "/" + tot + " asserções do modo familiar.\n");
process.exit(ok === tot ? 0 : 1);
