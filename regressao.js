// regressao.js — SUÍTE DE REGRESSÃO DA PARTIDA (E1). ZERO dependência (só Node >=22: WebSocket/fetch globais).
// Sobe o server.js DE VERDADE numa porta de teste, conecta 2 clientes WebSocket reais no relay por sala,
// e joga uma partida inteira pela rede real: 3 rodadas com rodízio de papéis, um acerto por rodada
// (julgado pelo juiz.js real, com palavra sorteada do words.js real), fimRodada+fimOk, pódio e revanche.
// Também confere os endpoints HTTP (estáticos, 404, /ice, /tele) e o isolamento entre salas.
//
// Sai com código != 0 se QUALQUER asserção falhar — é a rede de segurança pra todo ciclo futuro.
//
// O QUE ELE NÃO TESTA (honesto): o DOM/render do jogonet.js E também a LÓGICA de partida do
// jogonet.js (acúmulo de placar, rodízio de papéis, condição de fim, pódio) — essa lógica é
// acoplada ao DOM, então aqui o harness DIRIGE o protocolo na mão em vez de rodar os handlers do
// cliente. O alvo real é o que quebra em silêncio e NÃO tem cobertura de DOM: o relay do server.js,
// o cérebro compartilhado (juiz/words, exercitado de verdade: aceita/rejeita/normaliza/sinônimo) e o
// CONTRATO de mensagens (as duas pontas entregam contagem/rodada/palpite/veredicto/fimRodada/revanche).
//
// Rodar:  node regressao.js   (ou: npm test)

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.REG_PORT || 8799;          // porta dedicada (não colide com o 8770/8791 do dev)
const BASE = `http://127.0.0.1:${PORT}`;
const WSURL = `ws://127.0.0.1:${PORT}/`;
const RODADAS_MAX = 3;                                // = jogonet.js

let falhas = 0, testes = 0;
function ok(cond, nome){ testes++; if(cond) console.log("  ✅ " + nome); else { falhas++; console.log("  ❌ " + nome); } }
function eq(got, exp, nome){ ok(JSON.stringify(got) === JSON.stringify(exp), `${nome} (esperava ${JSON.stringify(exp)}, veio ${JSON.stringify(got)})`); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function ate(cond, ms = 2500){ const t0 = Date.now(); while(Date.now() - t0 < ms){ if(await cond()) return true; await sleep(15); } return false; }   // await: aceita predicado sync OU async (o boot é async)

// fetch relativo (o words.js pede "data/..") -> resolve contra o servidor de teste; absolutos passam direto.
const realFetch = globalThis.fetch;
globalThis.fetch = (u, opt) => realFetch(/^https?:/i.test(String(u)) ? u : (BASE + "/" + String(u).replace(/^\//, "")), opt);

// cliente WS de verdade: junta na sala e coleta as mensagens de JOGO (as com .t); guarda o contador de peers.
function cliente(sala, nome){
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WSURL);
    const rx = []; let peers = 0;
    ws.addEventListener("message", (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if(m.type === "sys"){ if(typeof m.peers === "number") peers = m.peers; return; }
      rx.push(m);
    });
    ws.addEventListener("open", () => { ws.send(JSON.stringify({ type: "join", room: sala })); resolve({
      nome, rx, peers: () => peers,
      send: (o) => ws.send(JSON.stringify(o)),
      espera: (pred, ms) => ate(() => rx.some(pred), ms),
      ultima: (pred) => [...rx].reverse().find(pred),
      close: () => { try { ws.close(); } catch {} },
    }); });
    ws.addEventListener("error", (e) => reject(new Error("WS erro (" + nome + "): " + (e.message || "?"))));
  });
}

async function main(){
  console.log(`\n🎭 GESTICULA! — suíte de regressão da partida (porta ${PORT})\n`);

  // sobe o server.js real, sem chaves TURN (só STUN), porta de teste
  const srv = spawn("node", ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), TURN_KEY_ID: "", TURN_KEY_API_TOKEN: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let srvErr = "", srvOut = "", encerrando = false;
  srv.stderr.on("data", (d) => { srvErr += d; });
  srv.stdout.on("data", (d) => { srvOut += d; });
  srv.on("exit", (code, sig) => { if(!encerrando){ falhas++; console.error(`💥 o server.js CAIU no meio (code=${code} sig=${sig})\nstdout:\n${srvOut}\nstderr:\n${srvErr}`); } });

  // guarda de segurança: se algo pendurar, mata tudo e falha (não deixa a CI travar)
  const guarda = setTimeout(() => { console.error("\n⏱️  timeout global (30s) — algo pendurou."); try { srv.kill("SIGKILL"); } catch {} process.exit(1); }, 30000);

  try {
    // espera o servidor aceitar conexão
    const subiu = await ate(async () => { try { const r = await realFetch(BASE + "/ice"); return r.ok; } catch { return false; } }, 6000);
    ok(subiu, "servidor sobe e responde");
    if(!subiu){ console.error("stderr do server:\n" + srvErr); throw new Error("servidor não subiu"); }

    // ---------- HTTP ----------
    console.log("\n[HTTP]");
    { const r = await realFetch(BASE + "/jogonet.html"); ok(r.status === 200 && (r.headers.get("content-type") || "").includes("text/html"), "GET /jogonet.html = 200 html"); }
    { const r = await realFetch(BASE + "/nao-existe-" + Date.now() + ".zzz"); eq(r.status, 404, "GET arquivo inexistente = 404"); }
    { const r = await realFetch(BASE + "/ice"); const j = await r.json(); ok(r.status === 200 && ("iceServers" in j), "GET /ice = 200 com chave iceServers"); }
    { const r = await realFetch(BASE + "/tele", { method: "POST", body: JSON.stringify({ e: "regressao_teste", sid: "abc" }) }); eq(r.status, 204, "POST /tele = 204"); }
    { const r = await realFetch(BASE + "/data/words_pt.txt"); ok(r.status === 200, "GET /data/words_pt.txt = 200 (symlink data/ servido)"); }

    // ---------- CÉREBRO (juiz + words reais) ----------
    console.log("\n[CÉREBRO — juiz.js + words.js reais]");
    const { carregaPalavras, sorteia } = await import("./words.js");
    const Juiz = await import("./juiz.js");
    const lista = await carregaPalavras("pt");
    ok(Array.isArray(lista) && lista.length > 0, `carregaPalavras: ${lista.length} palavras`);
    const w = sorteia(lista, null);
    ok(w && typeof w.palavra === "string" && w.palavra.length > 0, "sorteia devolve uma palavra válida");
    ok(Juiz.aceita(w.palavra, w.palavra, w.sinonimos) === true, "juiz aceita o palpite EXATO");
    ok(Juiz.aceita("zzqqxx_nao_existe", w.palavra, []) === false, "juiz REJEITA palpite errado");
    const comSin = lista.find((x) => x.sinonimos && x.sinonimos.length);
    if(comSin) ok(Juiz.aceita(comSin.sinonimos[0], comSin.palavra, comSin.sinonimos) === true, `juiz aceita SINÔNIMO ("${comSin.sinonimos[0]}" ~ "${comSin.palavra}")`);
    else console.log("  · (nenhuma palavra com sinônimo no banco — pulei o teste de sinônimo)");

    // ---------- RELAY: entrada + isolamento entre salas ----------
    console.log("\n[RELAY]");
    const A = await cliente("REGTEST", "A");
    const B = await cliente("REGTEST", "B");
    const C = await cliente("OUTRA-SALA", "C");   // sala diferente: NÃO pode receber nada da REGTEST
    ok(await ate(() => A.peers() === 2 && B.peers() === 2), "2 clientes na mesma sala => peers=2");
    A.send({ t: "ola-do-A" });
    ok(await B.espera((m) => m.t === "ola-do-A"), "mensagem de A chega em B (mesma sala)");
    await sleep(120);
    ok(!C.rx.some((m) => m.t === "ola-do-A"), "mensagem de A NÃO vaza pra outra sala (isolamento)");
    ok(!A.rx.some((m) => m.t === "ola-do-A"), "relay NÃO ecoa a mensagem de volta pro remetente");
    C.close();

    // ---------- PARTIDA INTEIRA (protocolo, pela rede real) ----------
    console.log("\n[PARTIDA — protocolo+relay+juiz real: 3 rodadas, erro→certo, veredicto, fimRodada, revanche]");
    let total = 0, prev = null, rid = 0;
    for(let rodada = 1; rodada <= RODADAS_MAX; rodada++){
      const ultima = rodada === RODADAS_MAX;
      // rodízio: rodada ímpar A mímico / par B mímico (como o saveMatch alterna papéis)
      const mim = (rodada % 2 === 1) ? A : B;
      const adv = (rodada % 2 === 1) ? B : A;
      mim.rx.length = 0; adv.rx.length = 0;   // janela limpa por rodada

      const alvo = sorteia(lista, prev); prev = alvo.palavra; rid++;
      mim.send({ t: "contagem", rodada, categoria: alvo.categoria });
      ok(await adv.espera((m) => m.t === "contagem" && m.rodada === rodada), `r${rodada}: contagem chega no adivinhador`);
      mim.send({ t: "rodada", rid, categoria: alvo.categoria, dif: alvo.dif, placar: total, rodada, s: 75 });
      ok(await adv.espera((m) => m.t === "rodada" && m.rid === rid), `r${rodada}: mensagem de rodada chega`);

      // (a) palpite ERRADO: exercita o ramo de REJEIÇÃO do juiz real + o veredicto ok:false pela rede
      const errado = "zzxy_nao_existe_" + rodada;
      ok(Juiz.aceita(errado, alvo.palavra, alvo.sinonimos) === false, `r${rodada}: juiz REJEITA palpite errado`);
      adv.send({ t: "palpite", g: errado });
      ok(await mim.espera((m) => m.t === "palpite" && m.g === errado), `r${rodada}: palpite errado chega no mímico`);
      mim.send({ t: "veredicto", g: errado, ok: false, placar: total });
      ok(await adv.espera((m) => m.t === "veredicto" && m.ok === false), `r${rodada}: veredicto NÃO (erro) chega no adivinhador`);
      // (b) palpite CERTO em MAIÚSCULA: exercita a NORMALIZAÇÃO do juiz (não é só identidade de string)
      const certo = alvo.palavra.toUpperCase();
      const acertou = Juiz.aceita(certo, alvo.palavra, alvo.sinonimos);
      ok(acertou, `r${rodada}: juiz aceita "${certo}" ~ "${alvo.palavra}" (normalização)`);
      adv.send({ t: "palpite", g: certo });
      ok(await mim.espera((m) => m.t === "palpite" && m.g === certo), `r${rodada}: palpite certo chega no mímico`);
      total += 1;
      mim.send({ t: "veredicto", g: certo, ok: true, placar: total, rid });
      ok(await adv.espera((m) => m.t === "veredicto" && m.ok === true && m.placar === total), `r${rodada}: veredicto OK chega com placar ${total}`);

      // fim da rodada -> ack
      mim.send({ t: "fimRodada", rodada, acertos: 1, total, porRodada: [], palavra: alvo.palavra, ultima });
      ok(await adv.espera((m) => m.t === "fimRodada" && m.rodada === rodada && m.ultima === ultima), `r${rodada}: fimRodada chega (ultima=${ultima})`);
      adv.send({ t: "fimOk", rodada });
      ok(await mim.espera((m) => m.t === "fimOk" && m.rodada === rodada), `r${rodada}: fimOk volta pro mímico`);
    }
    eq(total, RODADAS_MAX, "as 3 rodadas completaram o fluxo (contador do harness, não a lógica do jogonet)");

    // revanche
    A.rx.length = 0; B.rx.length = 0;
    A.send({ t: "revanche" });
    ok(await B.espera((m) => m.t === "revanche"), "revanche chega no outro jogador");

    A.close(); B.close();
  } catch (e) {
    falhas++;
    console.error("\n💥 exceção não tratada: " + (e && e.stack || e));
    if(e && e.cause) console.error("   cause: " + (e.cause.stack || e.cause));
  } finally {
    clearTimeout(guarda);
    encerrando = true;
    try { srv.kill("SIGTERM"); } catch {}
  }

  console.log(`\n${falhas ? "❌" : "✅"}  ${testes - falhas}/${testes} asserções passaram${falhas ? ` — ${falhas} FALHA(S)` : ""}.\n`);
  await sleep(60);                 // deixa o server morrer limpo
  process.exit(falhas ? 1 : 0);
}

main();
