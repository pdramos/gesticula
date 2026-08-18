<div align="center">

# 🎭 GESTICULA!

**Jogo de mímica pelo navegador — a pessoa aparece recortada do fundo, ao vivo, e a sala adivinha.**

Sem instalar nada. Sem conta. Sala fechada, só entra quem recebe o convite.

</div>

---

## O que é

Alguém atua uma palavra com o corpo. A imagem dessa pessoa chega aos outros **sem o fundo** —
recortada em tempo real, como se estivesse num palco. A sala grita o palpite em voz alta, quem
acerta ganha ponto e passa a ser quem atua.

Feito para jogar com família e amigos, cada um no seu aparelho.

## Por que este projeto é interessante de ler

Três coisas foram feitas do jeito difícil de propósito.

### Servidor Node com zero dependências

O `package.json` não tem `dependencies`. O **WebSocket foi escrito à mão a partir da RFC 6455** —
handshake, enquadramento, máscara, ping/pong, fragmentação — em `server.js`. O mesmo ficheiro
serve os estáticos e retransmite as mensagens por sala.

Não foi teimosia: o servidor cabe num ficheiro que se lê de uma sentada, arranca em milissegundos,
e não tem superfície de ataque vinda de dependências que eu não escrevi.

### Recorte da pessoa em tempo real, no navegador

Segmentação por WebGL sobre um modelo de *matting*, com dois níveis de qualidade e escolha
automática conforme o que o aparelho aguenta (`matting.js`, `recorte.js`, `pipe.js`).

O vídeo do mímico segue para a sala como quadros JPEG pelo relay, com a taxa de quadros a
ajustar-se sozinha ao tamanho da sala — `clamp(55/destinatários, 2, 12)` — para o custo por sala
ficar estável em vez de crescer com o número de pessoas.

### A sala sobrevive a quem a criou

O anfitrião é quem coordena os turnos. Se ele fecha o separador, o convidado mais antigo é
promovido, herda o estado da partida, e o jogo continua. Cada jogador prova a posse da sua
identidade com um segredo local, para ninguém poder reivindicar a vez de outro forjando uma
mensagem.

---

## Os testes são metade do projeto

**41 ficheiros de teste.** Não são testes que confirmam que o código funciona — são testes
escritos para o partir.

| | |
|---|---|
| `festa_test.js` | enxame de 7 jogadores sintéticos joga uma partida inteira: lobby, rodízio, pódio — com fraude, queda e reconexão pelo meio |
| `tests/e2e/caos.mjs` | sorteia eventos a partir de uma **semente reproduzível** e verifica sete invariantes no fim |
| `tests/e2e/desastre.mjs` | o anfitrião morre, recarrega, pisca; o mímico desaparece a meio do turno |
| `tests/e2e/controles.mjs` | abre navegadores a sério e clica no que um jogador clicaria, lendo só o DOM |
| `tests/e2e/sonda-telas.mjs` | mede **contraste calculado** (WCAG) e enquadramento — apanha texto escuro sobre fundo escuro, que nenhuma asserção de lógica apanha |
| `tests/e2e/camera-real.mjs` | usa vídeo de uma pessoa real como câmara e mede se o recorte reage à troca de cenário |

O que estes apanharam e um teste roteirizado não apanharia: quando o anfitrião saía a meio,
o rodízio continuava a chamar a vez de quem já não estava lá — e a sala inteira olhava para um
palco vazio até o tempo acabar. O `caos.mjs` reproduziu isso 17 vezes na mesma semente.

```bash
npm test              # servidor real + 2 clientes WebSocket
npm run test:festa    # 7 jogadores sintéticos, partida completa
npm run test:comp     # motor de pontuação
```

## Correr localmente

```bash
npm start             # http://localhost:8770
```

Não precisa de instalar nada — não há dependências. A câmara exige `https` ou `localhost`.

## Como está montado

```
server.js       WebSocket escrito à mão + estáticos + relay por sala
pipe.js         captura, recorte, transmissão de quadros
matting.js      modelo de segmentação, escolha de qualidade por aparelho
recorte.js      shader WebGL que separa a pessoa do fundo
jogonet.js      o jogo: turnos, pontuação, roster, migração de anfitrião
competitivo.js  motor de pontuação, puro e testável à parte
juiz.js         decide se um palpite conta (acentos, plurais, sinónimos)
voz-sala.js     conversa por voz da sala, μ-law 8 kHz pelo mesmo relay
eu.js           identidade do jogador: avatar e nome
tests/          41 ficheiros — unitários, enxame e navegador real
```

---

<div align="center">

Feito por **[Pedro Ramos](https://github.com/pepevapovapo)** · MIT

</div>
