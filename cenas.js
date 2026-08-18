// cenas.js — desenha o FUNDO de cada cenário num canvas 2D (Opção A: "colar" a pessoa no emissor,
// antes de enviar, pra o vídeo viajar SEM borda dura). Portado dos gradientes-base do ui.css.
// O bg é gerado 1x por troca de cena (cacheado), não por quadro.
const CENAS = {
  praia:    { type:"v", stops:[[0,"#8fd3f4"],[.42,"#bfe6f2"],[.45,"#e9f4f7"],[.47,"#f6e7b6"],[1,"#efd98d"]], sun:1 },
  studio:   { type:"r", cx:.5,  cy:.12, stops:[[0,"#4a5a7e"],[.52,"#2b3852"],[1,"#1b2740"]] },
  espaco:   { type:"r", cx:.28, cy:.10, stops:[[0,"#313d72"],[.58,"#141a3a"],[1,"#0a0e24"]], stars:1 },
  neon:     { type:"v", stops:[[0,"#2a0f4a"],[.44,"#5a1a6a"],[1,"#12203f"]] },
  floresta: { type:"v", stops:[[0,"#9cc96f"],[.30,"#5a9e4f"],[.70,"#2f6b3a"],[1,"#1f4a2a"]] },
  cidade:   { type:"v", stops:[[0,"#101838"],[.55,"#22315e"],[1,"#3a4a72"]], stars:1 },
  deserto:  { type:"v", stops:[[0,"#f4d38a"],[.46,"#eec06a"],[1,"#e0a95a"]], sun:1 },
  mar:      { type:"v", stops:[[0,"#6fd0e6"],[.45,"#2f8fc0"],[1,"#0f3d66"]] },
  festa:    { type:"v", stops:[[0,"#7a3f9e"],[.45,"#c0498a"],[1,"#e2725b"]] },
};

export const CENA_NOMES = Object.keys(CENAS);

// devolve um <canvas> w×h com o fundo do cenário desenhado.
export function cenaBg(nome, w, h){
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d");
  const d = CENAS[nome] || CENAS.praia;
  let g;
  if(d.type === "r"){ const r = Math.max(w,h)*1.2; g = x.createRadialGradient(w*d.cx, h*d.cy, 0, w*d.cx, h*d.cy, r); }
  else { g = x.createLinearGradient(0, 0, 0, h); }
  for(const [o, col] of d.stops) g.addColorStop(o, col);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  if(d.stars){ x.fillStyle = "#fff"; for(let i=0;i<70;i++){ const px=((i*73)%100)/100*w, py=((i*151)%60)/100*h, s=(i%4)?1:1.8; x.globalAlpha=.4+(i%5)*.12; x.fillRect(px,py,s,s); } x.globalAlpha=1; }
  if(d.sun){ const sx=w*0.16, sy=h*0.20, sr=Math.min(w,h)*0.14;
    const sg = x.createRadialGradient(sx,sy,0, sx,sy,sr); sg.addColorStop(0,"#fff6cf"); sg.addColorStop(.55,"#ffe58a"); sg.addColorStop(1,"rgba(255,212,95,0)");
    x.fillStyle=sg; x.beginPath(); x.arc(sx,sy,sr,0,7); x.fill(); }
  return c;
}
