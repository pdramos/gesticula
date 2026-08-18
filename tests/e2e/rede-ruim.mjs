// rede-ruim.mjs — cada jogador na SUA rede, com a rede dele sendo ruim de verdade.
//
// O BURACO
// Todo teste meu roda no loopback: latencia ~0, banda infinita, zero jitter, ninguem congestiona
// ninguem. Os amigos do dono jogaram "cada um na sua rede" — 4G, wifi de casa cheia, sinal ruim.
// A diferenca nao e cosmetica: o mimico empurra MJPEG por WebSocket a ~5,7 quadros/s com 15-50 KB
// por quadro, o que da uns 150-280 KB/s de SUBIDA. Num 4G ruim isso simplesmente nao cabe. O jogo
// adapta fps pelo NUMERO de adivinhadores (pipe.setReceivers), nao pela banda real — entao a fila
// cresce, o MAX_WBUF do servidor (8 MB) estoura e o peer e derrubado. Nada nos meus testes chegava
// perto disso.
//
// COMO FUNCIONA
// Proxy TCP sem dependencia nenhuma (o servidor do projeto tambem e assim). Sobe uma porta por
// PERFIL; o harness aponta cada navegador pra uma porta diferente, e cada jogador passa a viver
// numa rede diferente — que e exatamente a condicao real.
//
// O QUE DA E O QUE NAO DA PRA SIMULAR AQUI
// Da: latencia base, jitter, teto de banda (nos dois sentidos), fatiamento da escrita, e queda
//     da conexao no meio. Isso cobre o que quebra um jogo de video por WebSocket.
// Nao da: perda de pacote de verdade. O proxy fala TCP; TCP retransmite e o socket nunca "perde".
//     Perda real exigiria WinDivert (clumsy) ou netem, que nao existem nesta maquina. Latencia
//     alta + banda apertada + queda cobre o efeito OBSERVAVEL de rede ruim num fluxo TCP; nao
//     finjo que e a mesma coisa.
//
// Uso standalone:
//   node tests/e2e/rede-ruim.mjs                       (sobe todas as portas e fica de pe)
//   RR_ALVO=8770 node tests/e2e/rede-ruim.mjs
// Ou importado:  import { sobeRede, PERFIS } from "./rede-ruim.mjs"

import net from "node:net";

const ALVO = Number(process.env.RR_ALVO || 8770);

// Numeros de rede movel/wifi domestico. `subida` e o que mais importa: e por onde o mimico
// empurra o video. `quedaMs` = de tempos em tempos a conexao morre (o handover de 4G).
export const PERFIS = {
  fibra:      { porta: 8801, lat: 4,   jitter: 2,   subidaKBs: 0,   descidaKBs: 0,   quedaMs: 0 },
  wifiBom:    { porta: 8802, lat: 18,  jitter: 8,   subidaKBs: 900, descidaKBs: 1500, quedaMs: 0 },
  wifiCheio:  { porta: 8803, lat: 55,  jitter: 35,  subidaKBs: 180, descidaKBs: 400,  quedaMs: 0 },
  quatroG:    { porta: 8804, lat: 90,  jitter: 60,  subidaKBs: 120, descidaKBs: 500,  quedaMs: 0 },
  quatroGRuim:{ porta: 8805, lat: 220, jitter: 160, subidaKBs: 45,  descidaKBs: 150,  quedaMs: 45000 },
  borda:      { porta: 8806, lat: 420, jitter: 260, subidaKBs: 16,  descidaKBs: 60,   quedaMs: 0 },
};

// PRNG com semente pro jitter ser reproduzivel (rede ruim que nao se repete nao e teste)
function prng(semente) {
  let s = semente >>> 0;
  return () => { s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Um cano: recebe bytes, entrega com atraso e dentro de um teto de banda.
// O balde de tokens e por SEGUNDO e nao acumula alem de 1s — banda sobrando nao vira credito
// infinito, que e o que uma rede real faz.
function cano(destino, { lat, jitter, kbs }, rnd, vivo) {
  let fila = [], creditos = kbs * 1024, ultimo = Date.now(), drenando = false;
  const drena = async () => {
    if (drenando) return; drenando = true;
    while (fila.length && vivo()) {
      const agora = Date.now();
      if (kbs > 0) {
        creditos = Math.min(kbs * 1024, creditos + (agora - ultimo) * kbs * 1024 / 1000);
        ultimo = agora;
        if (creditos < 1) { await new Promise((r) => setTimeout(r, 12)); continue; }
      }
      const buf = fila[0];
      const podeAgora = kbs > 0 ? Math.min(buf.length, Math.max(1, Math.floor(creditos))) : buf.length;
      const pedaco = buf.subarray(0, podeAgora);
      if (podeAgora >= buf.length) fila.shift(); else fila[0] = buf.subarray(podeAgora);
      if (kbs > 0) creditos -= pedaco.length;
      try { destino.write(pedaco); } catch (_) { break; }
    }
    drenando = false;
  };
  return (chunk) => {
    const atraso = Math.max(0, lat + (rnd() * 2 - 1) * jitter);
    setTimeout(() => { if (!vivo()) return; fila.push(chunk); drena(); }, atraso);
  };
}

export function sobeRede(perfil, alvo = ALVO, semente = 1234) {
  const rnd = prng(semente + perfil.porta);
  const srv = net.createServer((cliente) => {
    let aberto = true;
    const vivo = () => aberto;
    const upstream = net.connect(alvo, "127.0.0.1");
    const paraServidor = cano(upstream, { lat: perfil.lat, jitter: perfil.jitter, kbs: perfil.subidaKBs }, rnd, vivo);
    const paraCliente  = cano(cliente,  { lat: perfil.lat, jitter: perfil.jitter, kbs: perfil.descidaKBs }, rnd, vivo);
    cliente.on("data", paraServidor);
    upstream.on("data", paraCliente);
    const fecha = () => { if (!aberto) return; aberto = false; try { cliente.destroy(); } catch (_) {} try { upstream.destroy(); } catch (_) {} };
    cliente.on("error", fecha); cliente.on("close", fecha);
    upstream.on("error", fecha); upstream.on("close", fecha);
    // handover de 4G: a conexao morre sozinha de tempos em tempos e o cliente tem que reconectar
    if (perfil.quedaMs > 0) setTimeout(fecha, perfil.quedaMs * (0.6 + rnd() * 0.8));
  });
  srv.on("error", (e) => console.log(`  [rede] porta ${perfil.porta} falhou: ${e.message}`));
  srv.listen(perfil.porta, "127.0.0.1");
  return srv;
}

export function sobeTodas(alvo = ALVO, semente = 1234) {
  const srvs = [];
  for (const [nome, p] of Object.entries(PERFIS)) {
    srvs.push(sobeRede(p, alvo, semente));
    const banda = p.subidaKBs ? `${p.subidaKBs} KB/s sobe` : "banda livre";
    console.log(`  ${String(nome).padEnd(12)} :${p.porta}  ${String(p.lat + "ms").padStart(6)} ±${p.jitter}  ${banda}${p.quedaMs ? `  cai a cada ~${p.quedaMs / 1000}s` : ""}`);
  }
  return srvs;
}

// standalone
if (import.meta.url === `file://${process.argv[1].replace(/\\/g, "/")}`) {
  console.log(`\nredes ruins apontando pro servidor em :${ALVO}\n`);
  sobeTodas();
  console.log(`\nabra o jogo em http://localhost:8804/jogonet.html?cp=1 pra jogar num 4G\n`);
}
