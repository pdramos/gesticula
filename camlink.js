// camlink.js — recebe a CÂMERA DO CELULAR no PC (cam.html transmite; aqui a gente recebe).
// Sub-sala ÚNICA POR PC (SALA-CAM-<token>) no MESMO relay do jogo — zero mudança no server.js. O
// token (montado pelo chamador) garante que só o MEU celular pareia com o MEU PC, mesmo com os dois
// jogadores na mesma sala do jogo; sem ele, os dois celulares caíam na mesma sub-sala e o PC pegava
// o do amigo (câmeras trocadas). O celular NÃO conta como "peer" da sala do jogo (não mexe no placar).
// Espelho do lado-adivinhador do pipe.js: anuncia "ready" até vir a oferta, responde, ontrack.
import { WSTransport, wsUrlSameOrigin } from "./net.js";

export function abreCamLink(salaCam, { ice, log = () => {}, onStream = () => {}, onStatus = () => {} } = {}) {
  const room = String(salaCam || "").toUpperCase();   // já vem a sala-CAM completa (única) do chamador
  const sig = new WSTransport(wsUrlSameOrigin(), room, { log });
  let pc = null, fechado = false, conectado = false;
  let lastOfferSdp = null, lastAnswer = null;
  const pendIce = [];

  function derrubaPC() { try { pc && pc.close(); } catch (_) {} pc = null; conectado = false; }

  sig.onsys = (m) => { if (m && m.peers >= 2 && !conectado) { onStatus("📱 celular entrou — conectando…");
    sig.post({ type: "ready" }); } };   // convite IMEDIATO no evento de entrada — não espera o tick (aba oculta tem timer estrangulado pelo Chrome)
  sig.onmessage = async (m) => {
    if (fechado) return;
    try {
      if (m.type === "offer" && m.from === "cam") {
        if (m.sdp && m.sdp.sdp === lastOfferSdp && lastAnswer) { sig.post({ type: "answer", sdp: lastAnswer }); return; }   // mesma oferta repetida -> mesma resposta (idempotente)
        derrubaPC();
        pc = new RTCPeerConnection(ice || { iceServers: [] });
        pc.ontrack = (e) => { const s = (e.streams && e.streams[0]) || new MediaStream([e.track]);
          conectado = true; onStatus("📱 câmera do celular conectada ✅"); onStream(s); };
        pc.onicecandidate = (e) => { if (e.candidate) sig.post({ type: "ice", from: "pc", candidate: e.candidate.toJSON() }); };
        pc.onconnectionstatechange = () => { const s = pc.connectionState;
          if (s === "failed" || s === "disconnected") { conectado = false; onStatus("📱 celular caiu — esperando voltar…"); } };
        await pc.setRemoteDescription(m.sdp);
        for (const c of pendIce.splice(0)) { try { await pc.addIceCandidate(c); } catch (_) {} }
        const a = await pc.createAnswer(); await pc.setLocalDescription(a);
        lastOfferSdp = m.sdp.sdp; lastAnswer = { type: pc.localDescription.type, sdp: pc.localDescription.sdp };
        sig.post({ type: "answer", sdp: lastAnswer });
        log("camlink: resposta enviada");
        return;
      }
      if (m.type === "ice" && m.from === "cam") {
        if (pc && pc.remoteDescription) { try { await pc.addIceCandidate(m.candidate); } catch (_) {} }
        else pendIce.push(m.candidate);
      }
    } catch (e) { log("camlink erro: " + e.message); }
  };

  // convite insistente (o celular pode abrir a página antes ou depois do PC)
  const tick = setInterval(() => { if (!fechado && !conectado) sig.post({ type: "ready" }); }, 900);

  return {
    room,
    close() { fechado = true; clearInterval(tick); derrubaPC(); try { sig.close(); } catch (_) {} },
  };
}
