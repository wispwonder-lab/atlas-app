// QR code generator for Atlas. Self-contained: nothing is sent anywhere to draw a code.
// Minimal QR code generator: byte mode, error correction level M, versions 1-10.
function atlasQrMatrix(text){
  const data = Array.from(new TextEncoder().encode(String(text)));
  // [total data codewords, EC codewords per block, [[blockCount, dataPerBlock], ...]]
  const VERSIONS = [
    null,
    [16,10,[[1,16]]], [28,16,[[1,28]]], [44,26,[[1,44]]], [64,18,[[2,32]]], [86,24,[[2,43]]],
    [108,16,[[4,27]]], [124,18,[[4,31]]], [154,22,[[2,38],[2,39]]], [182,22,[[3,36],[2,37]]], [216,26,[[4,43],[1,44]]]
  ];
  const ALIGN = [null,[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50]];
  let ver = 0;
  for(let v = 1; v <= 10; v++){
    const countBits = v < 10 ? 8 : 16;
    if(4 + countBits + data.length * 8 <= VERSIONS[v][0] * 8){ ver = v; break; }
  }
  if(!ver) return null;
  const [totalData, ecLen, blockSpec] = VERSIONS[ver];

  // Bit stream
  const bits = [];
  const put = (val, len) => { for(let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(0b0100, 4); put(data.length, ver < 10 ? 8 : 16);
  data.forEach(b => put(b, 8));
  const cap = totalData * 8;
  put(0, Math.min(4, cap - bits.length));
  while(bits.length % 8) bits.push(0);
  for(let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
  const codewords = [];
  for(let i = 0; i < bits.length; i += 8){ let b = 0; for(let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; codewords.push(b); }

  // Reed-Solomon over GF(256)
  const EXP = new Array(512), LOG = new Array(256);
  for(let i = 0, x = 1; i < 255; i++){ EXP[i] = x; LOG[x] = i; x <<= 1; if(x & 256) x ^= 0x11d; }
  for(let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const mul = (a, b) => (a && b) ? EXP[LOG[a] + LOG[b]] : 0;
  let gen = [1];
  for(let i = 0; i < ecLen; i++){
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
    gen = next;
  }
  const rsEncode = (block) => {
    const res = new Array(ecLen).fill(0);
    block.forEach(b => {
      const factor = b ^ res[0];
      res.shift(); res.push(0);
      for(let i = 0; i < ecLen; i++) res[i] ^= mul(gen[i + 1], factor);
    });
    return res;
  };
  const blocks = []; let pos = 0;
  blockSpec.forEach(([count, size]) => { for(let i = 0; i < count; i++){ blocks.push(codewords.slice(pos, pos + size)); pos += size; } });
  const ecBlocks = blocks.map(rsEncode);
  const finalWords = [];
  const maxLen = Math.max(...blocks.map(b => b.length));
  for(let i = 0; i < maxLen; i++) blocks.forEach(b => { if(i < b.length) finalWords.push(b[i]); });
  for(let i = 0; i < ecLen; i++) ecBlocks.forEach(b => finalWords.push(b[i]));
  const finalBits = [];
  finalWords.forEach(w => { for(let i = 7; i >= 0; i--) finalBits.push((w >>> i) & 1); });

  // Matrix
  const n = 17 + 4 * ver;
  const mod = Array.from({length: n}, () => new Array(n).fill(false));
  const fn = Array.from({length: n}, () => new Array(n).fill(false));
  const setF = (r, c, v) => { mod[r][c] = v; fn[r][c] = true; };
  const finder = (r0, c0) => {
    for(let dr = -1; dr <= 7; dr++) for(let dc = -1; dc <= 7; dc++){
      const r = r0 + dr, c = c0 + dc;
      if(r < 0 || c < 0 || r >= n || c >= n) continue;
      const inSq = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark = inSq && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      setF(r, c, dark);
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for(let i = 8; i < n - 8; i++){ setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
  const al = ALIGN[ver];
  al.forEach(r => al.forEach(c => {
    if((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1]) || (r === al[al.length - 1] && c === 6)) return;
    for(let dr = -2; dr <= 2; dr++) for(let dc = -2; dc <= 2; dc++)
      setF(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }));
  setF(n - 8, 8, true); // dark module
  // reserve format and version areas
  for(let i = 0; i < 9; i++){ if(!fn[8][i]) setF(8, i, false); if(!fn[i][8]) setF(i, 8, false); }
  for(let i = 0; i < 8; i++){ if(!fn[8][n - 1 - i]) setF(8, n - 1 - i, false); if(!fn[n - 1 - i][8]) setF(n - 1 - i, 8, false); }
  if(ver >= 7) for(let i = 0; i < 6; i++) for(let j = 0; j < 3; j++){ setF(i, n - 11 + j, false); setF(n - 11 + j, i, false); }

  // Place data (zigzag)
  let bi = 0, up = true;
  for(let c = n - 1; c > 0; c -= 2){
    if(c === 6) c--;
    for(let i = 0; i < n; i++){
      const r = up ? n - 1 - i : i;
      for(let k = 0; k < 2; k++){
        const cc = c - k;
        if(fn[r][cc]) continue;
        mod[r][cc] = bi < finalBits.length ? finalBits[bi++] === 1 : false;
      }
    }
    up = !up;
  }

  const maskFn = [
    (r, c) => (r + c) % 2 === 0, (r, c) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0
  ];
  const formatBits = (mask) => { // EC level M = 00
    const d = (0b00 << 3) | mask; let r = d << 10;
    for(let i = 14; i >= 10; i--) if((r >>> i) & 1) r ^= 0x537 << (i - 10);
    return ((d << 10) | r) ^ 0x5412;
  };
  const versionBits = () => { let r = ver << 12; for(let i = 17; i >= 12; i--) if((r >>> i) & 1) r ^= 0x1F25 << (i - 12); return (ver << 12) | r; };

  const build = (mask) => {
    const m = mod.map(row => row.slice());
    for(let r = 0; r < n; r++) for(let c = 0; c < n; c++) if(!fn[r][c] && maskFn[mask](r, c)) m[r][c] = !m[r][c];
    const f = formatBits(mask);
    for(let i = 0; i < 15; i++){
      const bit = ((f >>> i) & 1) === 1;
      if(i < 6) m[i][8] = bit; else if(i < 8) m[i + 1][8] = bit; else m[n - 15 + i][8] = bit;
      if(i < 8) m[8][n - 1 - i] = bit; else if(i < 9) m[8][15 - i] = bit; else m[8][14 - i] = bit;
    }
    m[n - 8][8] = true;
    if(ver >= 7){
      const v = versionBits();
      for(let i = 0; i < 18; i++){ const bit = ((v >>> i) & 1) === 1; const a = Math.floor(i / 3), b = i % 3; m[a][n - 11 + b] = bit; m[n - 11 + b][a] = bit; }
    }
    return m;
  };
  const penalty = (m) => {
    let p = 0;
    for(let pass = 0; pass < 2; pass++){
      for(let a = 0; a < n; a++){
        let run = 1;
        for(let b = 1; b < n; b++){
          const cur = pass ? m[b][a] : m[a][b], prev = pass ? m[b - 1][a] : m[a][b - 1];
          if(cur === prev){ run++; if(run === 5) p += 3; else if(run > 5) p++; } else run = 1;
        }
      }
    }
    for(let r = 0; r < n - 1; r++) for(let c = 0; c < n - 1; c++){
      const v = m[r][c]; if(v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) p += 3;
    }
    const pat = [true,false,true,true,true,false,true,false,false,false,false], rev = pat.slice().reverse();
    const match = (get, i, pt) => pt.every((v, k) => get(i + k) === v);
    for(let a = 0; a < n; a++) for(let b = 0; b <= n - 11; b++){
      if(match(k => m[a][k], b, pat) || match(k => m[a][k], b, rev)) p += 40;
      if(match(k => m[k][a], b, pat) || match(k => m[k][a], b, rev)) p += 40;
    }
    let dark = 0; m.forEach(row => row.forEach(v => { if(v) dark++; }));
    p += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
    return p;
  };
  let best = null, bestP = Infinity;
  for(let mk = 0; mk < 8; mk++){ const m = build(mk); const p = penalty(m); if(p < bestP){ bestP = p; best = m; } }
  return best;
}