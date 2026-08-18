// sw.js — Service Worker do GESTICULA. Estratégia NETWORK-FIRST (a mais segura):
// online -> sempre busca fresco na rede e atualiza o cache; offline -> serve do cache.
// Assim nunca fica preso em versão velha. Só mexe em GET do MESMO domínio — deixa
// a CDN do MediaPipe, o WebSocket e o WebRTC passarem intactos.
const CACHE = "gesticula-v27";   // bump = apaga o cache velho no activate. v27: SEGURANÇA E MEDIÇÃO. O código da sala passou de 5 para 8 caracteres — com 5 dava pra varrer as 28,6 milhões de combinações em ~7h e o servidor ainda dizia quais salas tinham gente; agora são ~22 mil anos. A telemetria de câmera voltou a disparar (estava depois de um `return` e nunca rodava no modo publicado), e o jogo passou a emitir turno, acerto e pódio — sem eles não havia como saber se uma partida chega ao fim. Convidar deixou de ser exclusividade do anfitrião, e o botão voltou a usar a partilha nativa com mensagem pronta. Preview do convite parou de prometer o modo de 2 pessoas e passou a avisar que precisa de câmera e microfone. Janela do keep-warm corrigida de fuso do Brasil para Portugal. v26: TELA INICIAL num painel só (a .plate que o resto do app já usa), avatar de 150px como herói, rótulos com ícone, e o par "Entrar"/"Criar sala" levando o recado no link (?entrar=1 / ?criar=1). Fundo com PADRÃO em ladrilho de rabiscos, denso e à deriva lenta por transform — e parado durante a partida, porque ali cada milissegundo é do recorte. Corrigido de verdade: texto branco no salmão dava 2,8:1 (falha que já existia no card da landing e nunca tinha sido medida) — gradiente mais escuro + 19px bold, que pela WCAG baixa a exigência de 4,5 pra 3. v25: QUEM É VOCÊ — avatar e nome na primeira tela, antes de criar ou entrar. 12 avatares, guardados como ÍNDICE inteiro (o valor viaja pela rede, e índice+módulo torna injeção impossível por construção). O avatar aparece no roster do lobby, na tabela de pontos (na vaga do rank, sem roubar largura do nome) e nos botões de apontar quem acertou. IDIOMA das palavras (pt/en) entrou nas opções da PARTIDA, não no perfil: o banco é um só por sala e viaja no cfg do anfitrião — escolha de convidado dessincronizaria. O bump importa: "eu" e o roster ganharam o campo av, e cliente velho em cache mostraria todo mundo com o mesmo avatar. v24: UM MODO SÓ — o jogo é pra amigos e família, e a escolha de modo saiu do menu. "Criar uma sala" já nasce com a regra falada. Microfone entra sozinho no começo da partida (a permissão já foi dada no lobby); quem tentou e não conseguiu ouve a sala e ganha o campo de digitar, que aparece só pra ele. Links antigos (?cp=1, ?f=1, ?fm=1) caem todos no mesmo jogo. E a frase de privacidade foi corrigida: dizia "ponto-a-ponto, nada é gravado nem salvo em nenhum servidor" — a imagem PASSA pelo nosso servidor (ele repassa e não guarda), e prometer o contrário era falso. v23: saíram da tela do mímico o par Cru/Quadrinho (o recorte cru passa a ser sempre — já era o padrão) e o 🧪 Teste (ferramenta de desenvolvimento). O 📱 Celular foi pro lobby, com explicação de uma linha, e na partida virou só o ícone na fileira de cima. Efeito medido: controles do mímico de 199px pra 92px, e o #status dele voltou pra dentro da tela (y=882 -> y=780). v22: LAYOUT v2, inspirado no Gartic — o palco vem PRIMEIRO (a marca, a gamebar e a tabela de pontos o empurravam pra baixo), o relógio virou faixa fina, os jogadores viraram coluna fixa à esquerda e o que acontece na partida virou mural à direita, com o campo de palpite no pé dele. Medido no celular 390x844: a tabela do adivinhador saiu de y=-89 (fora da tela) pra y=365, o botão 📷 do mímico saiu de y=710 pra y=408, e a página parou de rolar o palco pra fora quando o teclado abre (era scrollY=231, palco em y=-125). Novo botão 🙈 esconde e silencia alguém localmente. O bump IMPORTA: o CSS e o HTML mudaram de estrutura juntos — página velha em cache com JS novo mostraria painel sem coluna. v21: o jogo passa a ter DOIS modos — Competitivo (digita, corrida de pontos, sem voz) e Familiar (palpite falado, o mímico aponta quem acertou, quem acertou mimica a seguir, acaba por pontos). A festa saiu do menu. Câmera preparada no lobby e abrindo sozinha na vez. v20: bate-papo por VOZ da sala inteira pelo relay (voz-sala.js) — no lobby pra testar o microfone, e na partida com o mímico só ouvindo; mais o conserto do arranque da câmera (4s de tela congelada). v19: rodada de bugs do 1º playtest com amigos — Wake Lock no competitivo (a tela apagava no meio da mímica), "Passar palavra" que não funcionava fora do 2P, quadro do mímico anterior preso no palco, vez de quem saiu travando o turno, retardatário pontuando no vácuo, e o batimento de presença que sustenta tudo isso. O bump IMPORTA: o batimento é um contrato novo entre host e convidado — cliente velho em cache seria dado como ausente e perderia a vez. v18: ⚙️ configurações da partida (rodadas/tempo/palavras/pontuação) no lobby do anfitrião. v17: lista UX completa — relógio só com câmera no ar, juice do competitivo, festa com rodízio (motor comp flat), pareamento do celular por código completo, teclado móvel, onboarding/copy. v16: respiro entre turnos.
const CORE = [
  "./", "index.html", "jogonet.html", "jogo.html", "recorte.html", "duo.html",
  "ui.css", "chrome.js", "net.js", "pipe.js", "juiz.js", "words.js", "recorte.js",
  "jogonet.js", "diag.js", "voz-sala.js", "eu.js", "jogo.js", "app.js", "duo.js", "placar.js", "competitivo.js",
  "fontes/Baloo2.woff", "fontes/Nunito.woff", "icone.svg", "manifest.json",   // E3: woff subset (~84% menor)
  "icones/icon-192.png", "icones/icon-512.png", "icones/apple-touch-180.png",   // E4: ícones PNG p/ instalar (iOS+Android)
  "data/words_pt.txt", "data/words_en.txt",
];

self.addEventListener("install", (e) => {
  // revisão-E: precache POR ARQUIVO (não addAll). addAll é tudo-ou-nada: 1 arquivo 404 zerava TODO o
  // cache offline em silêncio. Assim, um arquivo ruim não derruba o resto — e ao menos loga.
  e.waitUntil(caches.open(CACHE)
    .then((c) => Promise.all(CORE.map((u) => c.add(u).catch((err) => console.warn("[sw] precache falhou:", u, err && err.message)))))
    .then(() => self.skipWaiting()).catch(() => {}));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // CDN/WS/WebRTC passam
  // Código (html/js/css): cache:"reload" = SEMPRE fresco da rede (evita servir JS velho — lição antiga).
  // Pesados imutáveis (fontes/modelo/ícones): deixa o cache HTTP normal trabalhar — o rodízio recarrega
  // a página a cada rodada e re-baixar ~5MB no 4G a cada troca de papel mataria o playtest (revisão).
  const pesado = /\/(fontes|matting|icones)\//.test(url.pathname);
  e.respondWith(
    fetch(e.request, pesado ? undefined : { cache: "reload" })
      .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {}); return res; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
