// qr.js — gerador de QR Code AUTO-CONTIDO (sem CDN, sem dependência).
// Modo byte (UTF-8), nível de correção de erro M, versões 1..6 (cabe qualquer URL de convite, até ~106 bytes).
// Escolhe a menor versão que couber. A correção do encoder é VERIFICÁVEL: a saída é decodificada de volta
// pelo BarcodeDetector nativo do navegador (um decodificador INDEPENDENTE) — se der a volta, está certo.
// Álgebra de Reed-Solomon portada do gerador de domínio público do Nayuki (algoritmo consagrado).

// ---------- GF(256), primitivo 0x11d ----------
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
(function(){ let x=1; for(let i=0;i<255;i++){ EXP[i]=x; LOG[x]=i; x<<=1; if(x&0x100) x^=0x11d; }
  for(let i=255;i<512;i++) EXP[i]=EXP[i-255]; })();
function gmul(a,b){ return (a===0||b===0) ? 0 : EXP[LOG[a]+LOG[b]]; }

// ---------- Reed-Solomon (Nayuki) ----------
function rsDivisor(degree){
  const result = new Array(degree).fill(0); result[degree-1]=1;   // monômio x^0
  let root=1;
  for(let i=0;i<degree;i++){
    for(let j=0;j<result.length;j++){ result[j]=gmul(result[j],root); if(j+1<result.length) result[j]^=result[j+1]; }
    root=gmul(root,0x02);
  }
  return result;
}
function rsRemainder(data, divisor){
  const result = new Array(divisor.length).fill(0);
  for(const b of data){ const factor = b ^ result[0]; result.shift(); result.push(0);
    for(let i=0;i<result.length;i++) result[i]^=gmul(divisor[i], factor); }
  return result;
}

// ---------- tabelas (nível M) ----------
// versão -> [ecPorBloco, numBlocos, dadosPorBloco]. Blocos uniformes (v1..6 no nível M).
const VER = { 1:[10,1,16], 2:[16,1,28], 3:[26,1,44], 4:[18,2,32], 5:[24,2,43], 6:[16,4,27] };
const ALIGN = { 1:[], 2:[6,18], 3:[6,22], 4:[6,26], 5:[6,30], 6:[6,34] };

function bit(x, i){ return (x>>>i) & 1; }

// ---------- encode: texto -> matriz de módulos (0/1) ----------
export function qrMatrix(text){
  const bytes = new TextEncoder().encode(text);
  // escolhe a menor versão cujo orçamento de bits comporta cabeçalho (4+8) + dados
  let v=0, ecLen, nb, dpb, totalData;
  for(let ver=1; ver<=6; ver++){ [ecLen, nb, dpb]=VER[ver]; totalData=nb*dpb;
    if(4 + 8 + bytes.length*8 <= totalData*8){ v=ver; break; } }
  if(!v) throw new Error("URL longa demais pro QR (max ~106 bytes)");
  [ecLen, nb, dpb]=VER[v]; totalData=nb*dpb;

  // ---- fluxo de bits: modo byte (0100) + contagem (8 bits, v<10) + dados ----
  const bitsArr=[];
  const push=(val,len)=>{ for(let i=len-1;i>=0;i--) bitsArr.push((val>>>i)&1); };
  push(0b0100, 4); push(bytes.length, 8); for(const b of bytes) push(b, 8);
  // terminador (até 4 zeros) + preenche até múltiplo de 8
  const cap=totalData*8; for(let i=0;i<4 && bitsArr.length<cap;i++) bitsArr.push(0);
  while(bitsArr.length%8!==0) bitsArr.push(0);
  // codewords de dados + padding 0xEC/0x11
  const data=[]; for(let i=0;i<bitsArr.length;i+=8){ let b=0; for(let j=0;j<8;j++) b=(b<<1)|bitsArr[i+j]; data.push(b); }
  for(let pad=0xEC; data.length<totalData; pad^=(0xEC^0x11)) data.push(pad);

  // ---- blocos + EC ----
  const divisor=rsDivisor(ecLen);
  const dBlocks=[], eBlocks=[];
  for(let b=0;b<nb;b++){ const blk=data.slice(b*dpb,(b+1)*dpb); dBlocks.push(blk); eBlocks.push(rsRemainder(blk, divisor)); }
  // intercala dados e depois EC (blocos uniformes -> intercalação simples)
  const all=[];
  for(let i=0;i<dpb;i++) for(let b=0;b<nb;b++) all.push(dBlocks[b][i]);
  for(let i=0;i<ecLen;i++) for(let b=0;b<nb;b++) all.push(eBlocks[b][i]);

  // ---- matriz ----
  const size=4*v+17;
  const mod=Array.from({length:size},()=>new Int8Array(size).fill(-1));   // -1 = vazio
  const fn=Array.from({length:size},()=>new Uint8Array(size));            // 1 = módulo de função (não recebe dado)
  const setF=(r,c,val)=>{ if(r<0||c<0||r>=size||c>=size) return; mod[r][c]=val?1:0; fn[r][c]=1; };

  // finder (7x7) + separador em 3 cantos
  const finder=(r0,c0)=>{ for(let dr=-1;dr<=7;dr++) for(let dc=-1;dc<=7;dc++){
    const r=r0+dr, c=c0+dc; if(r<0||c<0||r>=size||c>=size) continue;
    const inner = dr>=0&&dr<=6&&dc>=0&&dc<=6;
    let dark=false; if(inner){ const d=Math.max(Math.abs(dr-3),Math.abs(dc-3)); dark = d!==2 && d!==4 ? (d===0||d===1||d===3) : false; }
    setF(r,c,dark); } };
  finder(0,0); finder(0,size-7); finder(size-7,0);
  // timing
  for(let i=8;i<size-8;i++){ setF(6,i, i%2===0); setF(i,6, i%2===0); }
  // alinhamento (pula os que colidem com finders)
  const ap=ALIGN[v];
  for(const r of ap) for(const c of ap){
    if((r<=7&&c<=7)||(r<=7&&c>=size-8)||(r>=size-8&&c<=7)) continue;
    for(let dr=-2;dr<=2;dr++) for(let dc=-2;dc<=2;dc++){ const d=Math.max(Math.abs(dr),Math.abs(dc)); setF(r+dr,c+dc, d!==1); }
  }
  // módulo sempre escuro
  setF(size-8,8,true);
  // reserva a área do formato (preenche depois; marca como função pra o dado desviar)
  for(let i=0;i<=8;i++){ if(i!==6) setF(i,8,false), setF(8,i,false); }
  for(let i=0;i<8;i++){ setF(size-1-i,8,false); setF(8,size-1-i,false); }

  // ---- dados em zigue-zague ----
  let bi=0;
  for(let right=size-1; right>=1; right-=2){ const rc = right===6 ? 5 : right;
    for(let vert=0; vert<size; vert++){ for(let j=0;j<2;j++){
      const c=rc-j; const upward=((rc+1)&2)===0; const r=upward? size-1-vert : vert;
      if(fn[r][c]) continue;
      mod[r][c] = (bi < all.length*8) ? bit(all[bi>>>3], 7-(bi&7)) : 0; bi++;
    } } }

  // ---- máscara: escolhe a de menor penalidade ----
  const maskCond=(m,r,c)=>{ switch(m){
    case 0: return (r+c)%2===0; case 1: return r%2===0; case 2: return c%3===0; case 3: return (r+c)%3===0;
    case 4: return (Math.floor(r/2)+Math.floor(c/3))%2===0; case 5: return (r*c)%2 + (r*c)%3 ===0;
    case 6: return ((r*c)%2 + (r*c)%3)%2===0; default: return ((r+c)%2 + (r*c)%3)%2===0; } };
  const applyMask=(m,undo)=>{ for(let r=0;r<size;r++) for(let c=0;c<size;c++) if(!fn[r][c] && maskCond(m,r,c)) mod[r][c]^=1; };
  const drawFormat=(m)=>{ const d=m; let rem=d; for(let i=0;i<10;i++) rem=(rem<<1)^(((rem>>>9)&1)*0x537);
    const bits=((d<<10)|rem)^0x5412;   // nível M (00) já embutido em d=mask
    for(let i=0;i<=5;i++) setF(i,8, bit(bits,i));
    setF(7,8,bit(bits,6)); setF(8,8,bit(bits,7)); setF(8,7,bit(bits,8));
    for(let i=9;i<15;i++) setF(8,14-i, bit(bits,i));
    for(let i=0;i<8;i++) setF(8,size-1-i, bit(bits,i));
    for(let i=8;i<15;i++) setF(size-15+i,8, bit(bits,i));
    setF(size-8,8,true); };

  let best=-1, bestPen=Infinity;
  for(let m=0;m<8;m++){ applyMask(m,false); drawFormat(m); const p=penalty(mod,size); if(p<bestPen){ bestPen=p; best=m; } applyMask(m,true); }
  applyMask(best,false); drawFormat(best);
  return mod;   // matriz size×size de 0/1
}

// penalidade (4 regras da norma) — só pra ESCOLHER a máscara; qualquer máscara consistente decodifica.
function penalty(mod,size){
  let p=0;
  for(let r=0;r<size;r++){ let run=1; for(let c=1;c<size;c++){ if(mod[r][c]===mod[r][c-1]){ run++; if(run===5)p+=3; else if(run>5)p++; } else run=1; } }
  for(let c=0;c<size;c++){ let run=1; for(let r=1;r<size;r++){ if(mod[r][c]===mod[r-1][c]){ run++; if(run===5)p+=3; else if(run>5)p++; } else run=1; } }
  for(let r=0;r<size-1;r++) for(let c=0;c<size-1;c++){ const v=mod[r][c]; if(v===mod[r][c+1]&&v===mod[r+1][c]&&v===mod[r+1][c+1]) p+=3; }
  let dark=0; for(let r=0;r<size;r++) for(let c=0;c<size;c++) dark+=mod[r][c];
  const pct=dark*100/(size*size); p += Math.floor(Math.abs(pct-50)/5)*10;
  return p;
}

// desenha a matriz num canvas (módulos pretos sobre fundo claro), com margem "quiet zone" de 4 módulos.
export function drawQR(canvas, text, opts){
  const o=opts||{}; const mod=qrMatrix(text); const n=mod.length; const quiet=4;
  const px=Math.max(1, o.moduleSize||6); const total=(n+quiet*2)*px;
  canvas.width=total; canvas.height=total;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle=o.light||"#ffffff"; ctx.fillRect(0,0,total,total);
  ctx.fillStyle=o.dark||"#2e3a4e";
  for(let r=0;r<n;r++) for(let c=0;c<n;c++) if(mod[r][c]) ctx.fillRect((c+quiet)*px,(r+quiet)*px,px,px);
  return {size:n, canvasPx:total};
}
