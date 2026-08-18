// host_vaga_reservada.mjs — REGRESSOR do bug achado no /festa:
// festa NO TETO (16) + o anfitrião cai + alguém ocupa a vaga  =>  antes, o host levava "sala cheia" e
// NUNCA mais voltava. Como só ele orquestra os turnos, a festa morria sem autoridade e sem saída.
// Fix: VAGA RESERVADA — quem prova posse da sala pelo token do host (segredo local, nunca compartilhado)
// entra mesmo com a sala cheia (no máximo 1 acima do teto). Este harness prova os DOIS lados:
//   (a) sem o token, o 17º continua barrado (a vaga não é uma porta dos fundos);
//   (b) com o token, o anfitrião reentra e retoma a autoridade.
// Uso:  PORT=8798 node server.js &   node tests/e2e/host_vaga_reservada.mjs
const PORT = process.env.PORT || 8798;
const WS = `ws://127.0.0.1:${PORT}/ws`;
const SALA = "VAGAHOST";
const TOK = "TOKEN-DO-HOST";
let pass = 0, fail = 0;
const ok = (c, m) => { if(c){ pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function bot(nome, hosttok){
  return new Promise((res, rej) => {
    const ws = new WebSocket(WS);
    const b = { nome, me:null, host:null, erro:null, peers:0,
      send:o => { try{ ws.send(JSON.stringify(o)); }catch{} },
      close(){ clearInterval(b._k); try{ ws.close(); }catch{} } };
    ws.addEventListener("message", e => { let m; try{ m = JSON.parse(e.data); }catch{ return; }
      if(m.type !== "sys") return;
      if(m.you) b.me = m.you; if(m.host !== undefined) b.host = m.host;
      if(m.error) b.erro = m.error; if(typeof m.peers === "number") b.peers = m.peers; });
    ws.addEventListener("open", () => {
      b.send(hosttok ? { type:"join", room:SALA, hosttok } : { type:"join", room:SALA });
      b._k = setInterval(() => b.send({ type:"hello" }), 1000);
      setTimeout(() => res(b), 150); });
    ws.addEventListener("error", rej);
  });
}

const abertos = [];
try{
  const host = await bot("host", TOK);
  abertos.push(host);
  host.send({ type:"claimhost", tok:TOK });
  await sleep(200);
  const cidAntigo = host.me;
  ok(!!cidAntigo, "o anfitrião entrou e recebeu o cid");

  for(let i = 1; i < 16; i++) abertos.push(await bot("g" + i));
  const plateia = abertos[1];
  await sleep(500);
  ok(plateia.peers === 16, `a festa está no teto (peers=${plateia.peers}/16)`);

  host.close(); abertos.splice(abertos.indexOf(host), 1);
  await sleep(400);
  ok(plateia.peers === 15, "o anfitrião caiu (peers cai pra 15)");

  const oportunista = await bot("convidado-que-volta");   // ocupa a vaga que era do host
  abertos.push(oportunista);
  await sleep(400);
  ok(!oportunista.erro && plateia.peers === 16, "outra pessoa ocupa a vaga livre e a sala enche de novo");

  // (a) sem o token: continua barrado — a vaga reservada não é porta dos fundos
  const penetra = await bot("penetra-sem-token");
  abertos.push(penetra);
  await sleep(500);
  ok(penetra.erro === "sala cheia", "sem o token do host, o 17º continua barrado ('sala cheia')");

  // (b) com o token: o anfitrião reentra e retoma a sala
  const host2 = await bot("host-voltando", TOK);
  abertos.push(host2);
  await sleep(500);
  ok(!host2.erro, `o ANFITRIÃO reentra na sala cheia usando o token (erro: ${host2.erro || "nenhum"})`);
  host2.send({ type:"claimhost", tok:TOK });
  await sleep(400);
  ok(!!host2.me && host2.me !== cidAntigo, "o cid dele é novo (reconexão de verdade)");
  ok(plateia.host === host2.me, "a sala volta a reconhecer o anfitrião (autoridade retomada — a festa continua)");
}catch(e){ fail++; console.log("  ❌ EXCEÇÃO:", e && e.stack || e); }
finally{ abertos.forEach(b => { try{ b.close(); }catch{} }); }
console.log(`\n${fail === 0 ? "✅ vaga reservada do anfitrião OK" : "❌ falhou"}: ${pass} pass / ${fail} fail`);
await sleep(80);
process.exit(fail === 0 ? 0 : 1);
