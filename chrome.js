// chrome.js — SÓ APARÊNCIA (não é lógica de jogo). Carregado como script normal.
// Faz: (1) esconde o log/diagnóstico atrás de um painel "dev"; (2) anima o placar
// quando muda; (3) mostra/esconde o "estado vazio" do palco na hora certa.
// Tudo defensivo: cada pedaço só age se os elementos existirem na página.
(function () {
  const $ = (id) => document.getElementById(id);
  const ready = (fn) => (document.readyState !== "loading") ? fn() : document.addEventListener("DOMContentLoaded", fn);

  // ---------- som (Web Audio sintetizado — sem arquivos) ----------
  const Som = (function () {
    let ctx = null, muted = localStorage.getItem("gest_mute") === "1";
    const ensure = () => { if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (_) {} } return ctx; };
    function tone(freq, start, dur, type, gain) {
      const c = ensure(); if (!c || muted) return;
      const o = c.createOscillator(), g = c.createGain();
      o.type = type || "sine"; o.frequency.value = freq; o.connect(g); g.connect(c.destination);
      const t0 = c.currentTime + start;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain || 0.14, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.03);
    }
    return {
      acerto() { [523.25, 659.25, 783.99].forEach((f, i) => tone(f, i * 0.085, 0.19, "triangle", 0.16)); }, // dó-mi-sol
      erro() { tone(207, 0, 0.24, "sine", 0.12); tone(174, 0.07, 0.22, "sine", 0.1); },
      nova() { tone(587, 0, 0.08, "square", 0.05); tone(880, 0.05, 0.08, "square", 0.04); },
      resume() { const c = ensure(); if (c && c.state === "suspended") c.resume(); },
      toggle() { muted = !muted; localStorage.setItem("gest_mute", muted ? "1" : "0"); return muted; },
      muted() { return muted; },
    };
  })();
  // destrava o áudio no 1º gesto do usuário
  document.addEventListener("pointerdown", () => Som.resume(), { once: true });

  // PWA: guarda o evento de instalação; mostra o botão quando o navegador permite
  let deferredPrompt = null;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); deferredPrompt = e;
    const b = document.getElementById("instalarBtn"); if (b) b.classList.remove("hidden");
  });
  // Service Worker (offline + instalável) — só em contexto seguro (https/localhost)
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }

  ready(() => {
    // ---------- painel dev (log escondido do jogador) ----------
    const devBtn = $("devBtn"), dev = $("dev"), devClose = $("devClose");
    if (devBtn && dev) {
      const toggle = (on) => dev.classList.toggle("hidden", on === undefined ? undefined : !on);
      devBtn.addEventListener("click", () => dev.classList.toggle("hidden"));
      if (devClose) devClose.addEventListener("click", () => dev.classList.add("hidden"));
      // abre automático com ?dev=1 (pro dono depurar o teste ao vivo)
      if (/[?&]dev=1\b/.test(location.search)) dev.classList.remove("hidden");
      // atalho: tecla "d" (fora de campos de texto); Esc fecha (K1)
      document.addEventListener("keydown", (e) => {
        if (e.key === "d" && !/^(input|textarea)$/i.test(e.target.tagName)) dev.classList.toggle("hidden");
        else if (e.key === "Escape" && !dev.classList.contains("hidden")) dev.classList.add("hidden");
      });
    }

    const hasMO = "MutationObserver" in window;
    const replay = (el, cls) => { if (!el) return; el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); };
    const onChange = (el, fn) => { if (!el || !hasMO) return; let last = el.textContent;
      new MutationObserver(() => { if (el.textContent === last) return; const prev = last; last = el.textContent; fn(last, prev); })
        .observe(el, { childList: true, characterData: true, subtree: true }); };

    // ---------- preferência: reduzir animações (salva) ----------
    if (localStorage.getItem("gest_semanim") === "1") document.body.classList.add("sem-anim");

    // ---------- atalhos de teclado (fora de campos de texto) ----------
    document.addEventListener("keydown", (e) => {
      if (/^(input|textarea)$/i.test(e.target.tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase(), click = (id) => { const b = $(id); if (b) b.click(); };
      if (k === "f") click("btnFull");
      else if (k === "m") click("muteBtn");
      else if (k === "c") click("cenaRandom");
      else if (k === "?") click("helpBtn");   // K1: reusa o abrir da ajuda (que já foca o diálogo)
      else if (k === "a") { const on = document.body.classList.toggle("sem-anim");
        try { localStorage.setItem("gest_semanim", on ? "1" : "0"); } catch (_) {}
        toast(on ? "🚫 animações reduzidas" : "✨ animações ligadas"); }
    });

    // ---------- placar pula (e comemora) quando SOBE ----------
    const placar = $("placar");
    // O #placar é compartilhado pelos DOIS motores, com escalas diferentes: no 2P ele conta ACERTOS
    // (recorde de 3 é bom); no competitivo, jogonet.js:1756 escreve PONTOS (5 por acerto, 9, 14…).
    // Com uma chave só, a primeira partida competitiva plantava um recorde inalcançável no 2P e o
    // "🏅 novo recorde" pipocava a cada acerto do competitivo. Chave por motor resolve os dois lados.
    const ehComp = () => { try { return !!(window.__comp && window.__comp().ativo); } catch (_) { return false; } };
    const chaveRec = () => (ehComp() ? "gest_recorde_comp" : "gest_recorde");
    onChange(placar, (now, prev) => {
      replay(placar, "bump");
      const p = parseInt(now, 10) || 0;
      const recorde = parseInt(localStorage.getItem(chaveRec()) || "0", 10) || 0;
      if (p > (parseInt(prev, 10) || 0)) {
        celebra(placar);
        // D3: a vibração do acerto agora vem do vibra() de jogonet.js (padrão + respeita mudo E reduced-motion).
        // Este buzz cru de 35ms ignorava o reduced-motion e ainda sobrescrevia o padrão — removido pra não conflitar.
        try { localStorage.setItem("gest_acertos", String((parseInt(localStorage.getItem("gest_acertos") || "0", 10) || 0) + 1)); } catch (_) {}
        if (p > recorde && p >= 3) toast("🏅 novo recorde: " + p + "!");          // só festeja recorde de verdade
        if (p > recorde) { try { localStorage.setItem(chaveRec(), String(p)); } catch (_) {} }
      }
    });
    function celebra(el) {
      const r = el.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const cols = ["#e2725b", "#2a7f7f", "#f2c230", "#2f9e6b", "#f2c230"];
      const box = document.createElement("div"); box.className = "confetti";
      for (let i = 0; i < 11; i++) {
        const s = document.createElement("i"); const a = (Math.PI * 2 * i) / 11 + i * 0.6; const d = 42 + (i % 3) * 24;
        s.style.left = cx + "px"; s.style.top = cy + "px"; s.style.background = cols[i % cols.length];
        s.style.setProperty("--dx", Math.round(Math.cos(a) * d) + "px");
        s.style.setProperty("--dy", Math.round(Math.sin(a) * d - 34) + "px");
        box.appendChild(s);
      }
      document.body.appendChild(box); setTimeout(() => box.remove(), 900);
    }

    // ---------- palavra nova dá um "pop" (o mímico percebe) + som ----------
    onChange($("palavra"), () => { replay($("palavra"), "pop2"); Som.nova(); });
    // ---------- status troca com um fade suave ----------
    onChange($("status"), () => replay($("status"), "fade"));

    // ---------- estado vazio do palco ----------
    const vazio = $("vazio");
    if (vazio) {
      const esconde = () => { vazio.classList.add("hidden"); const av = $("aoVivo"); if (av) av.classList.remove("hidden"); };
      const espera = (t, s) => { const vt = vazio.querySelector(".vt"), vs = vazio.querySelector(".vs");
        if (vt && t) vt.textContent = t; if (vs && s) vs.textContent = s; };
      // escolheu papel -> troca a mensagem pra "esperando"
      const bm = $("btnMimico"), ba = $("btnAdiv");
      if (bm) bm.addEventListener("click", () => espera("prepare sua mímica!", "clique 📷 Câmera pra entrar em cena"));
      if (ba) ba.addEventListener("click", () => espera("esperando o mímico…", "assim que ele ligar a câmera, aparece aqui"));
      // conteúdo de verdade no palco -> some o overlay
      const bc = $("btnCam"), bt = $("btnTest");
      if (bc) bc.addEventListener("click", esconde);
      if (bt) bt.addEventListener("click", esconde);
      const rvid = $("rvid");
      if (rvid) ["playing", "loadeddata"].forEach((ev) => rvid.addEventListener(ev, esconde));
    }

    // ---------- toast (aviso leve que some sozinho) ----------
    let toastWrap = null;
    function toast(msg, ms = 2200) {
      if (!toastWrap) { toastWrap = document.createElement("div"); toastWrap.className = "toast-wrap"; document.body.appendChild(toastWrap); }
      const t = document.createElement("div"); t.className = "toast"; t.textContent = msg; toastWrap.appendChild(t);
      // TETO DE 3 (bug do /festa): numa festa de 16 os avisos se empilhavam e COBRIAM a tela inteira no
      // celular. O mais antigo sai pra o novo entrar — aviso leve nunca pode tapar o jogo.
      while (toastWrap.childElementCount > 3) toastWrap.firstElementChild.remove();
      setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 320); }, ms);
    }

    // aviso do nome do cenário ao trocar
    const segCena = $("segCena");
    if (segCena) {
      const nomes = { praia: "🏖️ Praia", studio: "🎬 Estúdio", espaco: "🚀 Espaço", neon: "🌆 Neon", floresta: "🌲 Floresta", cidade: "🌃 Cidade", deserto: "🏜️ Deserto", mar: "🌊 Fundo do mar", festa: "🎉 Festa", nenhum: "🚫 Sem fundo" };
      segCena.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b && b.dataset.c) toast("Cenário: " + (nomes[b.dataset.c] || b.dataset.c)); });
      // botão 🎲 de cenário aleatório (injetado no cenaCtl, sem mexer no HTML)
      const cc = $("cenaCtl");
      if (cc) {
        const btns = [].slice.call(segCena.querySelectorAll("button")).filter((b) => b.dataset.c !== "nenhum");   // 🎲 não sorteia "sem fundo"
        const rnd = document.createElement("button");
        rnd.id = "cenaRandom"; rnd.className = "btn small"; rnd.textContent = "🎲"; rnd.title = "cenário aleatório (C)"; rnd.setAttribute("aria-label", "cenário aleatório");
        rnd.addEventListener("click", () => {
          const b = btns[Math.floor(Math.random() * btns.length)]; if (!b) return;
          // Antes daqui só saía pintura: trocava a classe do #scene e o botão aceso, mas nunca chamava
          // pipe.setCena — o fundo da PÁGINA mudava e o cenário colado no vídeo continuava o anterior.
          // Clicar no botão de verdade sobe pro onclick do #segCena (jogonet.js:1836), que é quem
          // chama pipe.setCena. Assim o 🎲 passa a fazer o mesmo que escolher na mão.
          b.click();
          toast("🎲 " + (nomes[b.dataset.c] || b.dataset.c));
        });
        cc.appendChild(rnd);
      }
    }

    // aviso "amigo entrou / saiu" quando o número na sala muda.
    // AGREGADO (bug do /festa): numa festa a galera entra em rajada; um toast por pessoa virava uma parede
    // de avisos. Junta as mudanças numa janela curta e conta a história em UMA frase.
    const peers = $("peers");
    if (peers && hasMO) {
      let lastP = parseInt(peers.textContent, 10) || 1;
      let saldo = 0, janela = null;
      const conta = () => {
        janela = null;
        const n = parseInt(peers.textContent, 10) || 0, d = saldo; saldo = 0;
        if (d > 0) toast(n <= 2 ? "👋 seu amigo entrou na sala!"
                       : (d === 1 ? "👋 mais alguém entrou — " + n + " na sala" : "👋 +" + d + " entraram — " + n + " na sala"));
        else if (d < 0) toast(n <= 1 ? "👋 seu amigo saiu da sala"
                       : (d === -1 ? "👋 alguém saiu — " + n + " na sala" : "👋 " + (-d) + " saíram — " + n + " na sala"));
      };
      onChange(peers, (now) => { const n = parseInt(now, 10) || 0;
        if (n !== lastP) { saldo += (n - lastP); lastP = n;
          if (!janela) janela = setTimeout(conta, 1200); }   // rajada de entradas = 1 aviso só
      });
    }

    // spinner no status quando está "trabalhando"
    const status = $("status");
    if (status) {
      const upd = () => status.classList.toggle("working", /carregand|conectand|acordand|esperand|reconectand/i.test(status.textContent));
      upd(); onChange(status, upd);
      // erro de câmera -> mensagem clara no palco (em vez de só um status técnico)
      onChange(status, (t) => {
        if (/c[âa]mera.*(n[ãa]o) abriu|not ?allowed|denied|permiss/i.test(t)) {
          const av = $("aoVivo"); if (av) av.classList.add("hidden");
          const v = $("vazio"); if (v) { v.classList.remove("hidden");
            const em = v.querySelector(".em"), vt = v.querySelector(".vt"), vs = v.querySelector(".vs");
            if (em) em.textContent = "📷"; if (vt) vt.textContent = "não consegui abrir a câmera";
            if (vs) vs.textContent = "permita a câmera no navegador — no celular ela só abre em https."; }
        }
      });
    }

    // toast ao copiar o convite
    const btnCopiar = $("btnCopiar");
    if (btnCopiar) btnCopiar.addEventListener("click", () => toast("📋 convite copiado — mande pro seu amigo!"));

    // ícone da categoria + estrelas de dificuldade (decora o texto que o jogo escreve)
    const CATICO = { "Ação": "🏃", "Objeto": "📦", "Animal": "🐾", "Profissão": "🧑‍🔧", "Personagem": "🎭", "Comida": "🍔", "Esporte": "⚽",
                     "Action": "🏃", "Object": "📦", "Animal ": "🐾", "Job": "🧑‍🔧", "Character": "🎭", "Food": "🍔", "Sport": "⚽" };
    const DIF = { F: "★", M: "★★", D: "★★★", E: "★" };
    const MARKERS = [...Object.values(CATICO), "🎯"];
    function decora(el) {
      if (!el) return;
      let t = el.textContent.trim();
      if (!t || t === "—") return;
      const core = t.startsWith("(") ? t.slice(1).trim() : t;
      if (MARKERS.some((e) => core.startsWith(e))) return;   // já decorado (ignora o "(") -> não repete (evita loop)
      const paren = t.startsWith("(") && t.endsWith(")");
      const parts = (paren ? t.slice(1, -1) : t).split("·").map((s) => s.trim());
      const ico = CATICO[parts[0]] || "🎯";
      const stars = parts[1] ? (DIF[parts[1]] || parts[1]) : "";
      let out = ico + " " + parts[0] + (stars ? " · " + stars : "");
      el.textContent = paren ? "(" + out + ")" : out;
    }
    const catA = $("catA"), catM = $("catM");
    onChange(catA, () => decora(catA)); onChange(catM, () => decora(catM));
    decora(catA); decora(catM);

    // ---------- painel "como jogar" ----------
    const helpBtn = $("helpBtn"), ajuda = $("ajuda");
    if (helpBtn && ajuda) {
      // K1: foco entra no diálogo ao abrir e VOLTA pro botão de ajuda ao fechar (acessibilidade de teclado/leitor)
      const fecha = () => { ajuda.classList.add("hidden"); try { helpBtn.focus(); } catch (_) {} };
      const abre = () => { ajuda.classList.remove("hidden"); const f = $("ajudaOk") || $("ajudaX"); if (f) try { f.focus(); } catch (_) {} };
      helpBtn.addEventListener("click", abre);
      ["ajudaX", "ajudaOk"].forEach((id) => { const b = $(id); if (b) b.addEventListener("click", fecha); });
      ajuda.addEventListener("click", (e) => { if (e.target === ajuda) fecha(); });     // clicar fora fecha
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !ajuda.classList.contains("hidden")) fecha(); });
    }

    // ---------- sequência de acertos (streak) ----------
    const feedback = $("feedback");
    if (feedback && hasMO) {
      let streak = 0, lastCls = "";
      new MutationObserver(() => {
        const c = feedback.className; if (c === lastCls) return; lastCls = c;
        // D1/revisão-D: o som de acerto/erro agora sai UMA vez pela paleta do jogonet.js (Som.acerto/erro no veredicto).
        // Este observer só CONTA a sequência e festeja o streak — sem re-tocar (senão dobrava o arpejo no adivinhador).
        if (/\bok\b/.test(c)) { streak++; if (streak >= 3) toast("🔥 " + streak + " seguidas!"); }
        else if (/\bno\b/.test(c)) { streak = 0; }
      }).observe(feedback, { attributes: true, attributeFilter: ["class"] });
    }

    // ---------- botão de mudo ----------
    const muteBtn = $("muteBtn");
    if (muteBtn) {
      const paint = () => { muteBtn.textContent = Som.muted() ? "🔇" : "🔊"; muteBtn.setAttribute("aria-label", Som.muted() ? "ativar som" : "silenciar som"); };
      paint();
      muteBtn.addEventListener("click", () => { Som.resume(); Som.toggle(); paint(); });
    }

    // ---------- tela cheia do palco ----------
    const btnFull = $("btnFull");
    if (btnFull) btnFull.addEventListener("click", () => {
      const st = btnFull.closest(".stage"); if (!st) return;
      try {
        if (!document.fullscreenElement) (st.requestFullscreen || st.webkitRequestFullscreen || function () {}).call(st);
        else (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
      } catch (_) {}
    });

    // ---------- landing: instalar app + recorde ----------
    const instalarBtn = $("instalarBtn");
    if (instalarBtn) instalarBtn.addEventListener("click", async () => {
      if (!deferredPrompt) return;
      deferredPrompt.prompt(); try { await deferredPrompt.userChoice; } catch (_) {}
      deferredPrompt = null; instalarBtn.classList.add("hidden");
    });
    const recEl = $("recordeLanding");
    if (recEl) { const r = parseInt(localStorage.getItem("gest_recorde") || "0", 10) || 0;
      if (r > 0) { recEl.textContent = "🏅 seu recorde: " + r + " seguidas"; recEl.classList.remove("hidden"); } }
    const acEl = $("acertosLanding");
    if (acEl) { const a = parseInt(localStorage.getItem("gest_acertos") || "0", 10) || 0;
      if (a > 0) { acEl.textContent = "🎯 " + a + " acertos no total"; acEl.classList.remove("hidden"); } }

    // ---------- histórico de palavras (painel dev) ----------
    const hist = $("histWords");
    if (hist && hasMO) {
      const pals = [];
      onChange($("palavra"), (w) => { w = (w || "").trim();
        if (w && w !== "—" && pals[pals.length - 1] !== w) {
          pals.push(w); if (pals.length > 8) pals.shift();
          hist.textContent = "palavras da partida: " + pals.join(" · ");
        } });
    }

    // ---------- aviso de conexão ----------
    window.addEventListener("offline", () => toast("📴 você ficou sem internet"));
    window.addEventListener("online", () => toast("✅ internet de volta!"));
  });
})();
