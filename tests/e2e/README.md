# Testes E2E de segurança (vistoria)

Harnesses que provam, ponta-a-ponta contra o **relay real**, que os buracos de segurança da vistoria
estão fechados (e não voltaram). Diferente das suítes puras da raiz (`npm test`, `test:comp`…), estes
sobem um **navegador de verdade** (Chrome via `puppeteer-core`) com câmera falsa e falam pelo relay local.

## Requisitos
- `puppeteer-core` instalado (`npm i -D puppeteer-core`) e o **Google Chrome** em
  `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` (ajuste `CHROME` no topo dos `.mjs` se for outro caminho).
- Um servidor local na porta **8770** (a maioria) — e **8795** para o `game_e2e2` (que fica no scratchpad, usa prints).

## Rodar
```bash
PORT=8770 node server.js &      # sobe o relay
node tests/e2e/forge_verify.mjs
# …ou todos de uma vez:
bash tests/e2e/run-all.sh
```

## O que cada um prova
| Arquivo | Prova |
|---|---|
| `forge_verify.mjs` | competitivo: acerto/placar/fim_jogo forjados por um convidado são IGNORADOS (auth por cid do host) |
| `start_race.mjs` | um `start` forjado antes do host NÃO sequestra a autoridade (host autenticado pelo servidor) |
| `pid_forge_test.mjs` | o `seg` (posse do pid) NÃO vaza no `t:eu` (host-only) e a forja do pid alheio é rejeitada |
| `festa_c_g.mjs` | festa: `{role:mimico}` forjado não força o pódio; e o convidado adota o modo do host |
| `host_reconnect.mjs` | o host reconecta (cid novo) e o vídeo/dados dele voltam a ser aceitos |
| `guest_recon_score.mjs` | um convidado reconecta no meio do competitivo e VOLTA a pontuar |
| `revanche_test.mjs` | a revanche do competitivo tira todos do pódio (não trava os convidados) |
| `judge_test.mjs` | o host só credita quem realmente mandou palpite no turno (mímico não inventa acertador) |
| `flood_test.mjs` | rate-limit por bytes: flood de mensagens grandes é descartado; ritmo legítimo passa |
| `classico_2p.mjs` | 2P clássico ponta-a-ponta na bancada: o adivinhador RECEBE a rodada pelo relay, o juiz aceita e o placar sincroniza (vídeo P2P fica fora — limite do localhost) |
| `host_vaga_reservada.mjs` | festa NO TETO (16): o anfitrião que cai reentra pelo token (vaga reservada) e retoma a autoridade — e sem o token o 17º continua barrado |
| `host_forge_kill.mjs` | o HOST (autoridade da sala) ignora turno/placar/revela/fim_jogo forjados por convidado — antes, UMA mensagem congelava a festa inteira |
| `festa_browser.mjs` | o cliente REAL (jogonet.js) numa festa cheia de bots: roster com 16 nomes (inclusive HTML vira texto), relógio que só destrava com o mímico pronto (e o safety quando ele some), frame de impostor descartado, tabela ao vivo e pódio — com screenshots |

> `scratchpad/game_e2e2.mjs` (não commitado) roda uma partida competitiva inteira de 3 jogadores com vídeo
> e tira prints — é o smoke visual; precisa do server na 8795.
