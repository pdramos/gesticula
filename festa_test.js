// festa_test.js — ENXAME DE JOGADORES SINTÉTICOS (modo FESTA / multijogador).
//
// Por que existe: a festa (1 mímico + até 15 adivinhadores) nunca teve teste com gente de verdade —
// juntar 7 celulares é caro e não repete. Mas a festa roda por WEBSOCKET (o 2P é que usa WebRTC), então
// dá pra simular jogadores COMPLETOS em Node: entram no lobby, viram mímico no rodízio, palpitam,
// pontuam e chegam ao pódio. Aqui roda o server.js REAL + o competitivo.js/placar.js/juiz.js REAIS.
//
// O que este harness PROVA: o protocolo da sala (join/claimhost/festa/comp), o rodízio, a pontuação
// flat +1 da festa, o bônus do mímico, o anti-spoof de cid, os caps do servidor e o comportamento com
// gente caindo/reconectando. O que ele NÃO prova: nada visual (layout com 16 nomes, pódio, tabela),
// câmera/recorte, e a diversão — isso é navegador (ver /festa) e aparelho real (teste do dono).
//
// Rodar:  npm run test:festa        (ou FESTA_N=12 node festa_test.js  p/ mudar o tamanho da festa)
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { criaJogo, iniciaTurno, pontuaAcerto, fechaTurno, placar, mimicoAtual, acabou } from "./competitivo.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.FESTA_PORT || 8797;        // 8770=dev/E2E, 8799=regressao, 8795/8791=outros
const BASE = `http://127.0.0.1:${PORT}`;
const WSURL = `ws://127.0.0.1:${PORT}/ws`;
const N = Math.max(3, Math.min(16, Number(process.env.FESTA_N || 7)));   // festa de 7 por padrão
const SALA = "FESTATESTE";

let falhas = 0, testes = 0;
function ok(cond, nome){ testes++; if(cond) console.log("  ✅ " + nome); else { falhas++; console.log("  ❌ " + nome); } }
function eq(got, exp, nome){ ok(JSON.stringify(got) === JSON.stringify(exp), `${nome} (esperava ${JSON.stringify(exp)}, veio ${JSON.stringify(got)})`); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function ate(cond, ms = 3000){ const t0 = Date.now(); while(Date.now() - t0 < ms){ if(await cond()) return true; await sleep(15); } return false; }

// fetch relativo (words.js pede "data/..") -> resolve contra o servidor de teste
const realFetch = globalThis.fetch;
globalThis.fetch = (u, opt) => realFetch(/^https?:/i.test(String(u)) ? u : (BASE + "/" + String(u).replace(/^\//, "")), opt);

// ---------------------------------------------------------------------------
// BOT: um jogador de festa completo por WebSocket puro.
// Armadilhas embutidas (todas medidas no protocolo real):
//  - keepalive obrigatório: socket ocioso morre em 45s (server.js IDLE_MS)
//  - t:"eu" mandado ANTES do claimhost do host é descartado EM SILÊNCIO -> re-anuncia a cada sys
//  - o relay NÃO ecoa pro remetente -> quem manda tem que aplicar em si mesmo
// ---------------------------------------------------------------------------
function bot(nome, opts = {}){   // opts.hosttok: o anfitrião leva o token no join (vaga reservada em sala cheia)
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(WSURL);
    const rx = [];
    const b = {
      nome, rx,
      pid: opts.pid || ("p-" + nome),
      seg: opts.seg || ("seg-" + nome),
      me: null, hostCid: null, peers: 0, erro: null, nSys: 0, frames: 0,
      send(o){ try { ws.send(JSON.stringify(o)); } catch {} },
      espera: (pred, ms = 3000) => ate(() => rx.some(pred), ms),
      ultima: (pred) => [...rx].reverse().find(pred),
      todas: (pred) => rx.filter(pred),
      close(){ clearInterval(b._ka); try { ws.close(); } catch {} },
      fechado: false,
    };
    ws.addEventListener("close", () => { b.fechado = true; clearInterval(b._ka); });
    ws.addEventListener("message", (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if(m.type === "sys"){
        b.nSys++;
        if(typeof m.peers === "number") b.peers = m.peers;
        if(m.you) b.me = m.you;
        if(m.host) b.hostCid = m.host;
        if(m.error) b.erro = m.error;
        if(b.onSys) b.onSys(m);
        return;                              // sys é do servidor: não entra no rx de jogo
      }
      if(m.type === "frame"){ b.frames++; return; }
      rx.push(m);
      if(b.onMsg) b.onMsg(m);
    });
    ws.addEventListener("open", () => {
      b.send(opts.hosttok ? { type: "join", room: opts.sala || SALA, hosttok: opts.hosttok } : { type: "join", room: opts.sala || SALA });
      b._ka = setInterval(() => b.send({ type: "hello" }), 1000);
      resolve(b);
    });
    ws.addEventListener("error", (e) => reject(new Error("WS erro (" + nome + "): " + (e.message || "?"))));
  });
}

// mesa = o que os bots "veem" (a mímica que um humano interpretaria). O mímico anota a palavra aqui e
// os adivinhadores leem: estamos testando PROTOCOLO e PLACAR, não a capacidade de adivinhar.
const mesa = { palavra: null, sinonimos: [] };

async function main(){
  console.log(`\n🎉 GESTICULA! — enxame de ${N} jogadores de FESTA (porta ${PORT})\n`);

  const srv = spawn("node", ["server.js"], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), TURN_KEY_ID: "", TURN_KEY_API_TOKEN: "" }, stdio: ["ignore", "pipe", "pipe"] });
  let srvErr = "", srvOut = "", encerrando = false;
  srv.stderr.on("data", d => { srvErr += d; });
  srv.stdout.on("data", d => { srvOut += d; });
  srv.on("exit", (code, sig) => { if(!encerrando){ falhas++; console.error(`💥 o server.js CAIU no meio (code=${code} sig=${sig})\nstderr:\n${srvErr}`); } });

  const guarda = setTimeout(() => { console.error("\n⏱️  timeout global (90s) — algo pendurou."); try { srv.kill("SIGKILL"); } catch {} process.exit(1); }, 90000);
  const vivos = [];

  try {
    const subiu = await ate(async () => { try { return (await realFetch(BASE + "/ice")).ok; } catch { return false; } }, 8000);
    ok(subiu, "servidor sobe e responde");
    if(!subiu){ console.error("stderr do server:\n" + srvErr); throw new Error("servidor não subiu"); }

    const { carregaPalavras, sorteia } = await import("./words.js");
    const Juiz = await import("./juiz.js");
    const banco = await carregaPalavras("pt");
    ok(banco.length > 0, `banco de palavras carregado (${banco.length})`);

    // ================= LOBBY =================
    console.log(`\n[LOBBY — ${N} pessoas entrando na sala]`);
    const host = await bot("Anfitriao", { pid: "p-host" });
    vivos.push(host);
    await ate(() => !!host.me, 2000);
    host.send({ type: "claimhost", tok: "tok-do-anfitriao" });
    await sleep(80);
    ok(!!host.me, "host recebe o próprio cid no sys");

    // cérebro do host: roster por cid (anti-spoof) + prova de posse por `seg` (anti-roubo de pid)
    const roster = new Map();                       // cid -> {pid,nome,seg,ordem}
    roster.set(host.me, { pid: host.pid, nome: host.nome, seg: host.seg, ordem: 0 });   // hostAddSelf
    let ordemSeq = 1;
    host.onMsg = (m) => {
      if(m.type === "festa" && m.t === "eu"){
        const jaCid = [...roster.entries()].find(([, v]) => v.pid === m.pid);
        if(jaCid && jaCid[0] !== m.cid && jaCid[1].seg !== m.seg) return;      // pid alheio sem o segredo: ignora
        const ordem = jaCid ? jaCid[1].ordem : ordemSeq++;
        if(jaCid && jaCid[0] !== m.cid) roster.delete(jaCid[0]);               // reconexão: cid novo assume o pid
        roster.set(m.cid, { pid: String(m.pid), nome: String(m.nome || "sem nome"), seg: m.seg, ordem });
      }
    };
    const emiteRoster = () => host.send({ type: "festa", t: "roster", modo: "festa",
      lista: [...roster.values()].sort((a, b) => a.ordem - b.ordem).map(v => ({ pid: v.pid, nome: v.nome, ordem: v.ordem, host: v.pid === host.pid })) });

    const convidados = [];
    for(let i = 1; i < N; i++){
      const g = await bot("Jogador" + i, { pid: "p" + i });
      g.onSys = () => g.send({ type: "festa", t: "eu", pid: g.pid, nome: g.nome, seg: g.seg });   // re-anuncia sempre
      g.send({ type: "festa", t: "eu", pid: g.pid, nome: g.nome, seg: g.seg });
      convidados.push(g); vivos.push(g);
    }
    const bots = [host, ...convidados];

    ok(await ate(() => host.peers === N, 4000), `os ${N} sockets estão na sala (peers=${N})`);
    ok(await ate(() => roster.size === N, 4000), `o host montou o roster com os ${N} (t:"eu" chegou de todos)`);
    ok(convidados.every(g => g.hostCid === host.me), "todos aprendem o cid do host pelo sys (gate de autoridade)");

    // t:"eu" é roteado SÓ pro host — o segredo `seg` não pode vazar pra sala
    ok(convidados[0].todas(m => m.type === "festa" && m.t === "eu").length === 0, 't:"eu" NÃO vaza pros outros convidados (só o host recebe)');

    emiteRoster();
    ok(await ate(() => !!convidados[N - 2].ultima(m => m.type === "festa" && m.t === "roster"), 3000), "roster chega nos convidados");
    const rosterVisto = convidados[0].ultima(m => m.type === "festa" && m.t === "roster");
    eq(rosterVisto.lista.length, N, "roster tem todo mundo");
    ok(rosterVisto.lista.filter(x => x.host).length === 1, "exatamente 1 host marcado no roster");
    ok(rosterVisto.cid === host.me, "o relay carimbou o roster com o cid do host");

    // ================= ANTI-SPOOF / CAPS =================
    console.log("\n[SEGURANÇA — spoof, caps e lixo de peer]");
    convidados[0].send({ type: "comp", ev: "palpite", g: "teste", cid: "CID-FALSO-DO-HOST" });
    ok(await ate(() => { const m = host.ultima(x => x.type === "comp" && x.ev === "palpite"); return m && m.cid === convidados[0].me; }, 2000),
       "cid FORJADO é sobrescrito pelo relay com o cid real do remetente");

    convidados[1].send({ type: "sys", peers: 999, host: convidados[1].me });
    await sleep(120);
    ok(host.peers === N, 'sys FORJADO por peer é descartado (host continua com peers correto)');

    // payload gigante: socket DESCARTÁVEL (o servidor derruba quem estoura o cap — por isso não pode
    // ser um jogador de verdade, senão o resto do teste joga com um fantasma)
    if(N >= 16){
      console.log("  ⏭️  payload gigante PULADO: a sala já está no teto de 16 e o vândalo precisa de uma vaga (rode com FESTA_N<16 pra cobrir)");
    } else {
      const vandalo = await bot("Vandalo", { pid: "p-vandalo" });
      vivos.push(vandalo);
      await ate(() => vandalo.peers > 0 || vandalo.erro, 2000);
      ok(!vandalo.erro && !vandalo.fechado, `o vândalo entrou na sala (${N} jogadores + ele) — pré-condição do teste de payload`);
      const antesLixo = host.rx.length;
      vandalo.send({ type: "comp", ev: "palpite", g: "x".repeat(300000) });
      ok(await ate(() => vandalo.fechado, 3000), "quem manda payload gigante é DESCONECTADO pelo servidor");
      ok(!host.ultima(m => m.ev === "palpite" && String(m.g || "").length > 100000) && host.rx.length >= antesLixo,
         "o palpite gigante NÃO é repassado pra sala (cap de payload)");
      vivos.splice(vivos.indexOf(vandalo), 1);
      ok(await ate(() => host.peers === N, 3000), "a sala volta ao normal depois que o vândalo cai");
    }

    // lotação: enche até o teto e prova que o próximo é recusado (vale pra qualquer N)
    const enchentes = [];
    for(let i = host.peers; i < 16; i++){ const f = await bot("Fila" + i, { pid: "p-fila" + i }); enchentes.push(f); vivos.push(f); }
    ok(await ate(() => host.peers === 16, 4000), "a sala enche até o teto de 16");
    const sobra = await bot("Sobra", { pid: "p-sobra" });
    vivos.push(sobra);
    ok(await ate(() => sobra.erro === "sala cheia", 3000), "o 17º é recusado com 'sala cheia' (ninguém entra de penetra)");
    sobra.close(); vivos.splice(vivos.indexOf(sobra), 1);
    for(const f of enchentes){ f.close(); vivos.splice(vivos.indexOf(f), 1); }
    ok(await ate(() => host.peers === N, 5000), `a sala volta aos ${N} jogadores da festa`);

    // ================= CAMPEONATO =================
    console.log(`\n[CAMPEONATO — ${N} turnos, todo mundo mimica uma vez]`);
    const jogadores = [...roster.values()].sort((a, b) => a.ordem - b.ordem).map(v => ({ pid: v.pid, nome: v.nome }));
    const jogo = criaJogo(jogadores, { flat: true });         // flat: festa = +1 por acerto
    const cidDoPid = (pid) => [...roster.entries()].find(([, v]) => v.pid === pid)?.[0];
    const botDoPid = (pid) => bots.find(b => b.pid === pid);
    host.send({ type: "festa", t: "start", modo: "festa" });
    ok(await ate(() => convidados.every(g => g.ultima(m => m.type === "festa" && m.t === "start")), 3000), "o start chega em todos os convidados");

    let acertosTotais = 0, bonusTotais = 0, prontosOk = 0, framesOk = 0;
    for(let n = 1; n <= N; n++){
      const mim = mimicoAtual(jogo);
      const mimBot = botDoPid(mim.pid);
      const alvo = sorteia(banco, null);
      mesa.palavra = alvo.palavra; mesa.sinonimos = alvo.sinonimos || [];
      iniciaTurno(jogo, alvo.palavra);
      host.send({ type: "comp", ev: "turno", mimico: mim.pid, mimicoCid: cidDoPid(mim.pid), turnoN: n, tempo: 60, placar: placar(jogo) });

      if(n === 1){
        ok(await ate(() => convidados.every(g => g.ultima(m => m.ev === "turno" && m.turnoN === 1)), 3000), "turno 1 chega em todo mundo");
        const t = convidados[0].ultima(m => m.ev === "turno");
        ok(t.cid === host.me, "o turno vem carimbado com o cid do host (autoridade)");
        ok(t.mimicoCid === cidDoPid(mim.pid), "o turno aponta o cid do mímico da vez");
        // relógio parado até o "pronto": ninguém recebeu "valendo" ainda
        ok(!convidados[0].ultima(m => m.ev === "valendo"), "o relógio NÃO corre antes do mímico avisar que está pronto");
      }

      // o mímico avisa que está pronto (câmera no ar) -> host libera o relógio pra todos
      mimBot.send({ type: "comp", ev: "pronto" });
      if(mimBot !== host){
        if(await ate(() => host.ultima(m => m.ev === "pronto" && m.cid === mimBot.me), 2500)) prontosOk++;
      } else prontosOk++;
      host.send({ type: "comp", ev: "valendo", tempo: 60 });

      // o mímico transmite vídeo (MJPEG 1->N pelo mesmo relay)
      mimBot.send({ type: "frame", d: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", w: 384, h: 216, role: "mimico" });
      const plateia = bots.filter(b => b !== mimBot);
      if(await ate(() => plateia.every(b => b.frames > 0), 2500)) framesOk++;
      plateia.forEach(b => { b.frames = 0; });

      // a galera palpita: um erra, os outros acertam (o mímico tenta e NÃO pode pontuar)
      const adivinhadores = bots.filter(b => b.pid !== mim.pid);
      adivinhadores[0].send({ type: "comp", ev: "palpite", g: "zzqq-chute-errado" });
      mimBot.send({ type: "comp", ev: "palpite", g: mesa.palavra });          // mímico "colando"
      for(const a of adivinhadores) a.send({ type: "comp", ev: "palpite", g: mesa.palavra });
      for(const a of adivinhadores) a.send({ type: "comp", ev: "palpite", g: mesa.palavra });   // repetido: não pode dobrar ponto

      // o MÍMICO julga com o juiz real e avisa o host quem acertou (a palavra nunca vai pra rede)
      const vistos = new Set();
      const julga = (cid, g) => {
        if(!Juiz.aceita(g, mesa.palavra, mesa.sinonimos)) return;
        if(vistos.has(cid)) return; vistos.add(cid);
        host.send({ type: "comp", ev: "acerto", quemCid: cid });
        const jog = roster.get(cid);
        if(jog) { const r = pontuaAcerto(jogo, jog.pid); if(r.novo) acertosTotais++; }
      };
      // esperar pelo CID de cada adivinhador (contar mensagens dá corrida: o chute errado conta junto)
      const caixa = () => mimBot.rx.filter(m => m.ev === "palpite" && Juiz.aceita(m.g, mesa.palavra, mesa.sinonimos));
      const cidsEsperados = adivinhadores.map(a => a.me);
      const chegaramTodos = await ate(() => cidsEsperados.every(cid => caixa().some(m => m.cid === cid)), 5000);
      if(n === 1) ok(chegaramTodos, `os palpites dos ${N - 1} adivinhadores chegam no mímico da vez`);
      for(const m of caixa()) julga(m.cid, m.g);
      // o mímico "colou": mesmo tendo mandado o palpite certo, não pode pontuar adivinhando
      pontuaAcerto(jogo, mim.pid);

      const fechou = fechaTurno(jogo);
      bonusTotais += fechou.bonus;
      host.send({ type: "comp", ev: "placar", placar: placar(jogo) });
      host.send({ type: "comp", ev: "revela", palavra: alvo.palavra });

      if(n === 1){
        const eu = placar(jogo).find(j => j.pid === adivinhadores[1].pid);
        eq(eu.pontos, 1, "acerto na festa vale +1 (flat), e palpite repetido NÃO dobra");
        const mimJ = placar(jogo).find(j => j.pid === mim.pid);
        ok(mimJ.pontos === fechou.bonus && fechou.bonus > 0, `mímico ganha bônus por quem acertou (+${fechou.bonus}), e NÃO pontua adivinhando`);
        ok(fechou.acertaram.length === N - 1, `todos os ${N - 1} adivinhadores acertaram no turno 1`);
      }
      if(n === 2) ok(mimicoAtual(jogo).pid !== mim.pid, "rodízio: o mímico do turno 2 é outra pessoa");
    }

    ok(prontosOk === N, `o "pronto" do mímico chegou no host nos ${N} turnos`);
    ok(framesOk === N, `o vídeo (frame) do mímico chegou na plateia nos ${N} turnos`);
    ok(acabou(jogo), `campeonato fecha depois de ${N} turnos (todo mundo mimicou 1x)`);
    const fim = placar(jogo);
    eq(fim.length, N, "o placar final tem todo mundo");
    const soma = fim.reduce((s, j) => s + j.pontos, 0);
    eq(soma, acertosTotais + bonusTotais, "a soma do placar bate com acertos + bônus de mímico");
    ok(fim.every((j, i) => i === 0 || fim[i - 1].pontos >= j.pontos), "pódio ordenado (mais pontos primeiro)");
    ok(fim.every(j => j.pontos > 0), "ninguém termina zerado numa festa em que todos acertam");
    host.send({ type: "comp", ev: "fim_jogo", placar: fim });
    ok(await ate(() => convidados.every(g => g.ultima(m => m.ev === "fim_jogo")), 3000), "o fim de jogo (pódio) chega em todos");

    // ================= QUEDA E RECONEXÃO =================
    console.log("\n[RESILIÊNCIA — gente caindo, voltando e tentando roubar lugar]");
    const caido = convidados[0];
    const pidCaido = caido.pid, segCaido = caido.seg, cidAntigo = caido.me;
    const pontosAntes = fim.find(j => j.pid === pidCaido).pontos;
    caido.close(); vivos.splice(vivos.indexOf(caido), 1);
    ok(await ate(() => host.peers === N - 1, 3000), "o host percebe quando alguém cai (peers cai)");

    const voltou = await bot("Jogador1-volta", { pid: pidCaido, seg: segCaido });
    voltou.onSys = () => voltou.send({ type: "festa", t: "eu", pid: pidCaido, nome: "Jogador1", seg: segCaido });
    voltou.send({ type: "festa", t: "eu", pid: pidCaido, nome: "Jogador1", seg: segCaido });
    vivos.push(voltou);
    ok(await ate(() => { const v = roster.get(voltou.me); return v && v.pid === pidCaido; }, 3000), "quem cai volta com o MESMO pid provando posse pelo segredo");
    ok(!roster.has(cidAntigo), "o cid velho sai do roster (sem jogador fantasma)");
    ok(placar(jogo).find(j => j.pid === pidCaido).pontos === pontosAntes, "os pontos de quem caiu são preservados na volta");

    const ladrao = await bot("Ladrao", { pid: pidCaido, seg: "segredo-errado" });
    ladrao.onSys = () => ladrao.send({ type: "festa", t: "eu", pid: pidCaido, nome: "Ladrao", seg: "segredo-errado" });
    ladrao.send({ type: "festa", t: "eu", pid: pidCaido, nome: "Ladrao", seg: "segredo-errado" });
    vivos.push(ladrao);
    await sleep(600);
    ok(!roster.has(ladrao.me), "quem tenta ROUBAR o pid de outro sem o segredo é ignorado pelo host");
    ok(roster.get(voltou.me)?.pid === pidCaido, "o dono legítimo do pid continua no roster depois da tentativa de roubo");
    ladrao.close(); vivos.splice(vivos.indexOf(ladrao), 1);

    // ================= CAOS DE ENTRADA E SAÍDA =================
    // (o que uma festa de verdade faz: gente chegando atrasada, o anfitrião caindo, quedas em rajada)
    console.log("\n[CAOS — chegando atrasado, host caindo, quedas em rajada]");

    // 1) HOST CAI NO MEIO e volta: a sala tem que continuar dele (o cid muda; o token re-reivindica)
    const tokHost = "tok-do-anfitriao", cidHostAntigo = host.me;
    const testemunha = convidados[1];
    host.close(); vivos.splice(vivos.indexOf(host), 1);
    ok(await ate(() => testemunha.peers < N, 3000), "a sala percebe a queda do ANFITRIÃO");
    // enquanto o host está fora, um oportunista tenta tomar a sala com OUTRO token
    const golpista = await bot("Golpista", { pid: "p-golpe" });
    vivos.push(golpista);
    await ate(() => !!golpista.me, 2000);
    golpista.send({ type: "claimhost", tok: "token-do-golpista" });
    await sleep(250);
    ok(testemunha.hostCid !== golpista.me, "com o host fora, um oportunista NÃO toma a sala com outro token (claimhost recusado)");
    ok(testemunha.hostCid === cidHostAntigo, "a sala continua apontando o host original enquanto ele não volta");
    const host2 = await bot("Anfitriao-volta", { pid: "p-host", seg: "seg-Anfitriao", hosttok: tokHost });   // token TAMBÉM no join: vaga reservada
    vivos.push(host2);
    await ate(() => !!host2.me || !!host2.erro, 2500);
    ok(!host2.erro, `o anfitrião consegue REENTRAR mesmo com a sala no teto (vaga reservada; erro: ${host2.erro || "nenhum"})`);
    host2.send({ type: "claimhost", tok: tokHost });                                  // MESMO token
    ok(await ate(() => testemunha.hostCid === host2.me, 3000), "o host volta com o MESMO token e retoma a autoridade da sala (cid novo)");
    ok(host2.me !== cidHostAntigo, "…e o cid dele é realmente outro (foi reconexão de verdade, não cache)");
    // e a vaga reservada NÃO é uma porta pra qualquer um: sem o token, o 17º segue barrado
    const penetra = await bot("Penetra", { pid: "p-penetra" });
    vivos.push(penetra);
    const salaLotada = testemunha.peers >= 16;
    if(salaLotada) ok(await ate(() => penetra.erro === "sala cheia", 2500), "…mas a vaga reservada é SÓ do host: sem o token, o próximo continua barrado");
    else console.log(`  ⏭️  "penetra barrado" PULADO: a sala tem ${testemunha.peers}/16 (só dá pra provar com a festa no teto — rode com FESTA_N=16)`);
    penetra.close(); vivos.splice(vivos.indexOf(penetra), 1);
    golpista.close(); vivos.splice(vivos.indexOf(golpista), 1);

    // 2) TRÊS QUEDAS SIMULTÂNEAS: o contador tem que fechar certo (sem peer fantasma)
    await sleep(400);                       // deixa o peers ASSENTAR (o golpista acabou de sair — medir durante a transição dá falso-negativo)
    const antesQuedas = testemunha.peers;
    const trio = convidados.slice(2, 5).filter(g => !g.fechado);
    const quantos = trio.length;
    if(quantos === 3){
      trio.forEach(g => { g.close(); const i = vivos.indexOf(g); if(i >= 0) vivos.splice(i, 1); });
      ok(await ate(() => testemunha.peers === antesQuedas - 3, 4000), "3 quedas ao MESMO tempo: o contador da sala fecha certo (sem fantasma)");
    } else {
      console.log(`  ⏭️  3 quedas simultâneas PULADO: só ${quantos} convidado(s) sobrando nesta festa de ${N} (rode com FESTA_N>=7)`);
    }

    // 3) LATE JOINER: chega depois do start e se apresenta — o host consegue incluí-lo (entra na revanche)
    const atrasado = await bot("Atrasado", { pid: "p-atrasado" });
    atrasado.onSys = () => atrasado.send({ type: "festa", t: "eu", pid: atrasado.pid, nome: "Atrasado", seg: "seg-atrasado" });
    atrasado.send({ type: "festa", t: "eu", pid: atrasado.pid, nome: "Atrasado", seg: "seg-atrasado" });
    vivos.push(atrasado);
    // o host que voltou reassume o cérebro do roster (mesmo Map, dono novo do socket)
    host2.onMsg = host.onMsg;
    ok(await ate(() => [...roster.values()].some(v => v.pid === "p-atrasado"), 4000), "quem chega DEPOIS do start entra no roster do host (joga a partir da revanche)");
    const jogoRevanche = criaJogo([...roster.values()].sort((a, b) => a.ordem - b.ordem).map(v => ({ pid: v.pid, nome: v.nome })), { flat: true });
    ok(jogoRevanche.jogadores.some(j => j.pid === "p-atrasado"), "…e o campeonato NOVO (revanche) já nasce com ele dentro");
    ok(jogoRevanche.jogadores.every(j => j.pontos === 0), "a revanche começa com todo mundo zerado");

    // 4) O MÍMICO DA VEZ SUMIU: o rodízio não pode travar — o turno abre e o host consegue fechá-lo
    const jogoSumico = criaJogo([{ pid: "a", nome: "A" }, { pid: "b", nome: "B" }, { pid: "c", nome: "C" }], { flat: true });
    iniciaTurno(jogoSumico, "gato");
    const mimSumido = mimicoAtual(jogoSumico);
    // ninguém acerta (o mímico não está lá pra atuar) e o host força o fim do turno
    const fSum = fechaTurno(jogoSumico);
    eq(fSum.bonus, 0, "mímico que sumiu não ganha bônus (ninguém acertou a mímica que não houve)");
    ok(mimicoAtual(jogoSumico).pid !== mimSumido.pid, "o rodízio PASSA pro próximo mesmo com o mímico sumido (não trava)");
    iniciaTurno(jogoSumico, "sol");
    ok(pontuaAcerto(jogoSumico, "a").novo === true || pontuaAcerto(jogoSumico, "c").novo === true, "o turno seguinte pontua normalmente depois do turno perdido");

    // ================= NOMES E APELIDOS =================
    // Sala PRÓPRIA: a festa principal pode estar no teto de 16 (FESTA_N alto) e estes bots levariam
    // "sala cheia". Assim a cobertura de apelidos é a MESMA em qualquer tamanho de festa.
    console.log("\n[NOMES — repetidos, vazios, emoji, HTML] (sala própria, pra não brigar com o teto de 16)");
    const SALA_N = SALA + "-NOMES";
    const hostN = await bot("HostNomes", { pid: "p-hostn", sala: SALA_N });
    vivos.push(hostN); await ate(() => !!hostN.me, 2000);
    hostN.send({ type: "claimhost", tok: "tok-nomes" });                   // sem host, t:"eu" não é roteado pra ninguém
    await sleep(120);
    const rosterN = new Map([[hostN.me, { pid: hostN.pid, nome: hostN.nome, seg: hostN.seg, ordem: 0 }]]);
    let ordemN = 1;
    hostN.onMsg = (m) => { if(m.type === "festa" && m.t === "eu"){
      const ja = [...rosterN.entries()].find(([, v]) => v.pid === m.pid);
      if(ja && ja[0] !== m.cid && ja[1].seg !== m.seg) return;
      const ordem = ja ? ja[1].ordem : ordemN++;
      if(ja && ja[0] !== m.cid) rosterN.delete(ja[0]);
      rosterN.set(m.cid, { pid: String(m.pid), nome: String(m.nome ?? ""), seg: m.seg, ordem });
    } };
    const nomesMalucos = [
      { nome: "João", tag: "repetido" }, { nome: "João", tag: "repetido2" },
      { nome: "", tag: "vazio" }, { nome: "   ", tag: "só espaços" },
      { nome: "🎭🎉🔥", tag: "emoji" }, { nome: "A".repeat(16), tag: "16 chars (limite)" },
      { nome: '<img src=x onerror=alert(1)>', tag: "HTML/script" },
    ];
    const nomeBots = [];
    for(const [i, nm] of nomesMalucos.entries()){
      const nb = await bot("nome" + i, { pid: "p-nome" + i, sala: SALA_N });
      nb.onSys = () => nb.send({ type: "festa", t: "eu", pid: nb.pid, nome: nm.nome, seg: "seg-nome" + i });
      nb.send({ type: "festa", t: "eu", pid: nb.pid, nome: nm.nome, seg: "seg-nome" + i });
      nomeBots.push({ b: nb, nm }); vivos.push(nb);
    }
    ok(await ate(() => nomeBots.every(({ b }) => [...rosterN.values()].some(v => v.pid === b.pid)), 4000),
       `todos os ${nomeBots.length} apelidos esquisitos entram no roster sem derrubar o host`);
    const noRoster = (pid) => [...rosterN.values()].find(v => v.pid === pid);
    const doisJoao = [...rosterN.values()].filter(v => v.nome === "João");
    ok(doisJoao.length === 2 && doisJoao[0].pid !== doisJoao[1].pid, 'dois "João" coexistem como jogadores DIFERENTES (o pid é a identidade, não o nome)');
    ok(noRoster("p-nome2") && noRoster("p-nome2").nome === "", "apelido VAZIO não quebra o roster (o cliente mostra 'sem nome')");
    ok(noRoster("p-nome3") && noRoster("p-nome3").nome.trim() === "", "apelido só de ESPAÇOS chega vazio na prática");
    ok(noRoster("p-nome6").nome.includes("<img"), "o relay entrega o apelido CRU (a sanitização é do cliente — normNome/textContent, provado no navegador)");
    ok(noRoster("p-nome4").nome === "🎭🎉🔥", "apelido com emoji atravessa o relay intacto (UTF-8 ok no frame do WebSocket)");
    ok(noRoster("p-nome5").nome.length === 16, "apelido de 16 chars (o limite do campo) passa inteiro");
    // nome ABSURDO (300k): o cap de payload do servidor derruba QUEM MANDOU antes de chegar na sala
    const nomao = await bot("Nomao", { pid: "p-nomao", sala: SALA_N });
    vivos.push(nomao); await ate(() => !!nomao.me, 2000);
    nomao.send({ type: "festa", t: "eu", pid: "p-nomao", nome: "N".repeat(300000), seg: "s" });
    ok(await ate(() => nomao.fechado, 3000), "apelido gigante (300k) derruba QUEM MANDOU, não a festa (cap do servidor)");
    ok(!noRoster("p-nomao"), "…e esse nome nunca chega no roster dos outros");
    { const i = vivos.indexOf(nomao); if(i >= 0) vivos.splice(i, 1); }
    nomeBots.forEach(({ b }) => { b.close(); const i = vivos.indexOf(b); if(i >= 0) vivos.splice(i, 1); });
    hostN.close(); { const i = vivos.indexOf(hostN); if(i >= 0) vivos.splice(i, 1); }

    // ================= PALPITES (o JUIZ real decidindo) =================
    console.log("\n[PALPITES — o juiz real julgando o que a galera digita]");
    const alvoJ = banco.find(p => (p.sinonimos || []).length > 0) || banco[0];
    ok(Juiz.aceita(alvoJ.palavra, alvoJ.palavra, alvoJ.sinonimos || []) === true, `palpite exato acerta ("${alvoJ.palavra}")`);
    if((alvoJ.sinonimos || []).length){
      ok(Juiz.aceita(alvoJ.sinonimos[0], alvoJ.palavra, alvoJ.sinonimos) === true, `sinônimo REAL do banco acerta ("${alvoJ.sinonimos[0]}" = "${alvoJ.palavra}")`);
    } else console.log("  ⏭️  sinônimo real PULADO: o banco não trouxe nenhuma palavra com sinônimo");
    ok(Juiz.aceita("", alvoJ.palavra, []) === false, "palpite VAZIO não acerta (e não estoura o juiz)");
    ok(Juiz.aceita("   ", alvoJ.palavra, []) === false, "palpite só de ESPAÇOS não acerta");
    ok(Juiz.aceita("🎭🎉", alvoJ.palavra, []) === false, "palpite só de EMOJI não acerta");
    ok(Juiz.aceita("z".repeat(500), alvoJ.palavra, []) === false, "palpite de 500 chars não acerta (e o juiz não trava)");
    const semAcento = String(alvoJ.palavra).normalize("NFD").replace(/[̀-ͯ]/g, "");
    ok(Juiz.aceita(semAcento, alvoJ.palavra, []) === true, `acento faltando ainda acerta ("${semAcento}" = "${alvoJ.palavra}")`);
    ok(Juiz.aceita(" " + String(alvoJ.palavra).toUpperCase() + " ", alvoJ.palavra, []) === true, "MAIÚSCULAS com espaço sobrando ainda acerta");
    // empate: dois acertam "ao mesmo tempo" -> na festa (flat) valem +1 cada; ninguém rouba ponto do outro
    const jogoEmpate = criaJogo([{ pid: "m" }, { pid: "x" }, { pid: "y" }], { flat: true });
    iniciaTurno(jogoEmpate, "gato");
    const rx1 = pontuaAcerto(jogoEmpate, "x"), ry1 = pontuaAcerto(jogoEmpate, "y");
    eq([rx1.pts, ry1.pts], [1, 1], "empate na festa: os dois ganham +1 (a ordem não desempata no flat)");
    const jogoOrdem = criaJogo([{ pid: "m" }, { pid: "x" }, { pid: "y" }]);   // competitivo (sem flat)
    iniciaTurno(jogoOrdem, "gato");
    eq([pontuaAcerto(jogoOrdem, "x").pts, pontuaAcerto(jogoOrdem, "y").pts], [5, 4], "…mas no COMPETITIVO a ordem vale (5 e 4) — a festa não contaminou o outro modo");

    // ================= RAJADA =================
    // Sala própria de novo (o teto de 16 não pode tirar cobertura do rate-limit, que é POR SOCKET).
    console.log("\n[RAJADA — um jogador metralhando o relay] (sala própria)");
    const SALA_R = SALA + "-RAJADA";
    const vitima = await bot("Vitima", { pid: "p-vitima", sala: SALA_R });
    const honesto = await bot("Honesto", { pid: "p-honesto", sala: SALA_R });
    const metralha = await bot("Metralha", { pid: "p-metralha", sala: SALA_R });
    vivos.push(vitima, honesto, metralha);
    await ate(() => vitima.peers === 3, 3000);
    // conta SÓ o spam: o keepalive (hello) de cada bot também é repassado pra sala, então rx.length cresce sozinho
    const spamRecebido = () => vitima.todas(m => m.ev === "palpite" && String(m.g || "").startsWith("spam")).length;
    for(let i = 0; i < 400; i++) metralha.send({ type: "comp", ev: "palpite", g: "spam" + i });
    await sleep(1200);
    const passaram = spamRecebido();
    ok(passaram < 400, `rajada de 400 palpites é CORTADA pelo rate-limit (passaram ${passaram} de 400)`);
    ok(!vitima.fechado && !honesto.fechado, "…e a rajada não derruba os OUTROS jogadores da sala");
    // ritmo legítimo continua passando durante/depois da rajada — o remetente NÃO pode ser a própria vítima
    // (o relay não ecoa pro remetente: ela nunca receberia a própria mensagem e o teste passaria por acidente)
    const marca = "palpite-honesto-" + Date.now();
    honesto.send({ type: "comp", ev: "palpite", g: marca });
    ok(await ate(() => !!vitima.ultima(m => m.ev === "palpite" && m.g === marca), 3000),
       "quem joga no ritmo normal NÃO é afamado pela rajada do vizinho de sala (o balde é por socket, não por sala)");
    [vitima, honesto, metralha].forEach(b => { b.close(); const i = vivos.indexOf(b); if(i >= 0) vivos.splice(i, 1); });

    // ================= SALAS VIZINHAS =================
    console.log("\n[ISOLAMENTO — a festa do vizinho não invade a sua]");
    const vizinho = await bot("Vizinho", { pid: "p-viz", sala: SALA + "-OUTRA" });
    vivos.push(vizinho);
    await ate(() => !!vizinho.me, 2000);
    vizinho.send({ type: "comp", ev: "fim_jogo", placar: [{ pid: "x", nome: "INVASOR", pontos: 999 }] });
    vizinho.send({ type: "festa", t: "start", modo: "comp" });
    vizinho.send({ type: "comp", ev: "palpite", g: "sou-de-outra-sala" });
    await sleep(500);
    // procura a MARCA do vizinho (contar rx.length não serve: o keepalive dos bots desta sala já enche o rx sozinho)
    const invadiu = testemunha.todas(m => m.cid === vizinho.me
      || (m.ev === "fim_jogo" && JSON.stringify(m.placar || "").includes("INVASOR"))
      || m.g === "sou-de-outra-sala").length;
    eq(invadiu, 0, "nada da sala vizinha atravessa pra esta festa (nem fim_jogo, nem start, nem palpite)");
    ok(vizinho.peers === 1, "o vizinho está sozinho na sala dele (o contador não mistura as salas)");

    // o que este harness NÃO consegue provar (fica explícito, nunca em silêncio)
    console.log("\n  ⏭️  COBERTO NO NAVEGADOR (é lógica do cliente jogonet.js, não do relay):");
    console.log("      · host destravando o relógio sozinho ~20s sem o \"pronto\" do mímico");
    console.log("      · frame de quem NÃO é o mímico da vez sendo descartado (gate compMimicoCid)");
    console.log("      · apelido com HTML aparecendo como TEXTO no roster (normNome + textContent)");
    console.log("      · layout: 16 linhas no placar, pódio cheio, sua linha destacada");

  } catch (e) {
    falhas++;
    console.error("\n💥 exceção:", e && e.stack || e);
    if(e && e.cause) console.error("causa:", e.cause);
  } finally {
    clearTimeout(guarda);
    vivos.forEach(b => { try { b.close(); } catch {} });
    encerrando = true;
    try { srv.kill("SIGTERM"); } catch {}
    console.log(`\n${falhas ? "❌" : "✅"}  ${testes - falhas}/${testes} asserções — festa de ${N} jogadores${falhas ? ` — ${falhas} FALHA(S)` : ""}.`);
    await sleep(80);
    process.exit(falhas ? 1 : 0);
  }
}

main();
