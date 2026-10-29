/**
 * Gerador de QR Code (ISO/IEC 18004, modo byte, versões 1 a 40) sem dependências, para o DANFE NFC-e.
 * O texto vai em UTF-8; o nível de correção padrão é M, o usual no QR Code da NFC-e.
 */

export type NivelQr = 'L' | 'M' | 'Q' | 'H';
const NIVEL: Record<NivelQr, { idx: number; bits: number }> = { L: { idx: 0, bits: 1 }, M: { idx: 1, bits: 0 }, Q: { idx: 2, bits: 3 }, H: { idx: 3, bits: 2 } };

// Blocos de correção de erro e palavras de correção por versão (1 a 40) e nível, na ordem L, M, Q, H (tabelas da norma).
const BLOCOS = [
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1, 2, 2, 4, 1, 2, 4, 4, 2, 4, 4, 4, 2, 4, 6, 5, 2, 4, 6, 6, 2, 5, 8, 8, 4, 5, 8, 8, 4, 5, 8, 11, 4, 8, 10, 11, 4, 9, 12, 16, 4, 9, 16, 16,
  6, 10, 12, 18, 6, 10, 17, 16, 6, 11, 16, 19, 6, 13, 18, 21, 7, 14, 21, 25, 8, 16, 20, 25, 8, 17, 23, 25, 9, 17, 23, 34, 9, 18, 25, 30, 10, 20, 27, 32, 12, 21, 29, 35, 12, 23, 34, 37,
  12, 25, 34, 40, 13, 26, 35, 42, 14, 28, 38, 45, 15, 29, 40, 48, 16, 31, 43, 51, 17, 33, 45, 54, 18, 35, 48, 57, 19, 37, 51, 60, 19, 38, 53, 63, 20, 40, 56, 66, 21, 43, 59, 70,
  22, 45, 62, 74, 24, 47, 65, 77, 25, 49, 68, 81,
];
const CODEWORDS_EC = [
  7, 10, 13, 17, 10, 16, 22, 28, 15, 26, 36, 44, 20, 36, 52, 64, 26, 48, 72, 88, 36, 64, 96, 112, 40, 72, 108, 130, 48, 88, 132, 156, 60, 110, 160, 192, 72, 130, 192, 224, 80, 150, 224, 264,
  96, 176, 260, 308, 104, 198, 288, 352, 120, 216, 320, 384, 132, 240, 360, 432, 144, 280, 408, 480, 168, 308, 448, 532, 180, 338, 504, 588, 196, 364, 546, 650, 224, 416, 600, 700,
  224, 442, 644, 750, 252, 476, 690, 816, 270, 504, 750, 900, 300, 560, 810, 960, 312, 588, 870, 1050, 336, 644, 952, 1110, 360, 700, 1020, 1200, 390, 728, 1050, 1260, 420, 784, 1140, 1350,
  450, 812, 1200, 1440, 480, 868, 1290, 1530, 510, 924, 1350, 1620, 540, 980, 1440, 1710, 570, 1036, 1530, 1800, 570, 1064, 1590, 1890, 600, 1120, 1680, 1980, 630, 1204, 1770, 2100,
  660, 1260, 1860, 2220, 720, 1316, 1950, 2310, 750, 1372, 2040, 2430,
];

/** Total de palavras de código (dados + correção) da versão. */
function totalPalavras(v: number): number {
  let modulos = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    modulos -= (25 * n - 10) * n - 55;
    if (v >= 7) modulos -= 36;
  }
  return modulos >> 3;
}

// ---- GF(256) e Reed-Solomon ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function geradorRs(grau: number): number[] {
  let g = [1];
  for (let i = 0; i < grau; i++) {
    const prox = new Array<number>(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      prox[j] ^= g[j];
      prox[j + 1] ^= mul(g[j], EXP[i]);
    }
    g = prox;
  }
  return g;
}

function resto(dados: number[], grau: number): number[] {
  const g = geradorRs(grau);
  const r = new Array<number>(grau).fill(0);
  for (const d of dados) {
    const f = d ^ r[0];
    r.shift();
    r.push(0);
    for (let i = 0; i < grau; i++) r[i] ^= mul(g[i + 1], f);
  }
  return r;
}

// ---- matriz ----
function posicoesAlinhamento(v: number): number[] {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const tam = v * 4 + 17;
  const passo = v === 32 ? 26 : Math.ceil((tam - 13) / (2 * n - 2)) * 2;
  const pos = [6];
  for (let p = tam - 7; pos.length < n; p -= passo) pos.splice(1, 0, p);
  return pos;
}

function bch(valor: number, bitsGerador: number, grauGerador: number): number {
  let v = valor << grauGerador;
  for (let i = 31 - Math.clz32(v); i >= grauGerador; i = 31 - Math.clz32(v)) v ^= bitsGerador << (i - grauGerador);
  return v;
}

const MASCARAS: Array<(l: number, c: number) => boolean> = [
  (l, c) => (l + c) % 2 === 0,
  (l) => l % 2 === 0,
  (_l, c) => c % 3 === 0,
  (l, c) => (l + c) % 3 === 0,
  (l, c) => (Math.floor(l / 2) + Math.floor(c / 3)) % 2 === 0,
  (l, c) => ((l * c) % 2) + ((l * c) % 3) === 0,
  (l, c) => (((l * c) % 2) + ((l * c) % 3)) % 2 === 0,
  (l, c) => (((l + c) % 2) + ((l * c) % 3)) % 2 === 0,
];

function penalidade(m: boolean[][]): number {
  const n = m.length;
  let p = 0;
  const sequencias = (get: (i: number, j: number) => boolean): void => {
    for (let i = 0; i < n; i++) {
      let corrida = 1;
      for (let j = 1; j < n; j++) {
        if (get(i, j) === get(i, j - 1)) corrida++;
        else {
          if (corrida >= 5) p += corrida - 2;
          corrida = 1;
        }
      }
      if (corrida >= 5) p += corrida - 2;
    }
  };
  sequencias((i, j) => m[i][j]);
  sequencias((i, j) => m[j][i]);
  for (let l = 0; l < n - 1; l++) for (let c = 0; c < n - 1; c++) if (m[l][c] === m[l][c + 1] && m[l][c] === m[l + 1][c] && m[l][c] === m[l + 1][c + 1]) p += 3;
  const padrao = [true, false, true, true, true, false, true, false, false, false, false];
  const inverso = [...padrao].reverse();
  const casa = (get: (k: number) => boolean, ini: number, pat: boolean[]): boolean => pat.every((v, k) => get(ini + k) === v);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= n - 11; j++) {
      if (casa((k) => m[i][k], j, padrao) || casa((k) => m[i][k], j, inverso)) p += 40;
      if (casa((k) => m[k][i], j, padrao) || casa((k) => m[k][i], j, inverso)) p += 40;
    }
  }
  let escuros = 0;
  for (const linha of m) for (const v of linha) if (v) escuros++;
  p += Math.floor(Math.abs((escuros * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

/** Codifica o texto e devolve a matriz de módulos (true = escuro), sem a zona de silêncio. */
export function qrMatriz(texto: string, nivel: NivelQr = 'M'): boolean[][] {
  const bytes = Buffer.from(texto, 'utf8');
  const { idx, bits: bitsNivel } = NIVEL[nivel];
  let versao = 0;
  for (let v = 1; v <= 40; v++) {
    const dadosCw = totalPalavras(v) - CODEWORDS_EC[(v - 1) * 4 + idx];
    const cabecalho = 4 + (v < 10 ? 8 : 16);
    if (cabecalho + bytes.length * 8 <= dadosCw * 8) { versao = v; break; }
  }
  if (!versao) throw new RangeError('texto grande demais para um QR Code');
  const total = totalPalavras(versao);
  const ecTotal = CODEWORDS_EC[(versao - 1) * 4 + idx];
  const dadosCw = total - ecTotal;

  // bits de dados
  const bits: number[] = [];
  const push = (valor: number, n: number): void => { for (let i = n - 1; i >= 0; i--) bits.push((valor >>> i) & 1); };
  push(0b0100, 4);
  push(bytes.length, versao < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, dadosCw * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const cw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; cw.length < dadosCw; pad ^= 0xec ^ 0x11) cw.push(pad);

  // blocos e intercalação
  const nBlocos = BLOCOS[(versao - 1) * 4 + idx];
  const ecPorBloco = ecTotal / nBlocos;
  const curtos = nBlocos - (dadosCw % nBlocos);
  const tamCurto = Math.floor(dadosCw / nBlocos);
  const blocosDados: number[][] = [];
  for (let b = 0, p = 0; b < nBlocos; b++) {
    const tam = tamCurto + (b < curtos ? 0 : 1);
    blocosDados.push(cw.slice(p, p + tam));
    p += tam;
  }
  const blocosEc = blocosDados.map((d) => resto(d, ecPorBloco));
  const final: number[] = [];
  for (let i = 0; i < tamCurto + 1; i++) for (const b of blocosDados) if (i < b.length) final.push(b[i]);
  for (let i = 0; i < ecPorBloco; i++) for (const b of blocosEc) final.push(b[i]);

  // matriz
  const n = versao * 4 + 17;
  const m: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const reservado: boolean[][] = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (l: number, c: number, v: boolean): void => { m[l][c] = v; reservado[l][c] = true; };
  const localizador = (l0: number, c0: number): void => {
    for (let dl = -1; dl <= 7; dl++) {
      for (let dc = -1; dc <= 7; dc++) {
        const l = l0 + dl, c = c0 + dc;
        if (l < 0 || c < 0 || l >= n || c >= n) continue;
        const d = Math.max(Math.abs(dl - 3), Math.abs(dc - 3));
        set(l, c, d !== 2 && d !== 4);
      }
    }
  };
  localizador(0, 0); localizador(0, n - 7); localizador(n - 7, 0);
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const alin = posicoesAlinhamento(versao);
  for (const l of alin) {
    for (const c of alin) {
      if ((l === 6 && c === 6) || (l === 6 && c === n - 7) || (l === n - 7 && c === 6)) continue;
      for (let dl = -2; dl <= 2; dl++) for (let dc = -2; dc <= 2; dc++) set(l + dl, c + dc, Math.max(Math.abs(dl), Math.abs(dc)) !== 1);
    }
  }
  set(n - 8, 8, true);
  for (let i = 0; i < 9; i++) { if (!reservado[8][i]) set(8, i, false); if (!reservado[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { if (!reservado[8][n - 1 - i]) set(8, n - 1 - i, false); if (!reservado[n - 1 - i][8]) set(n - 1 - i, 8, false); }
  if (versao >= 7) {
    const info = (versao << 12) | bch(versao, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const v = ((info >> i) & 1) === 1;
      const a = Math.floor(i / 3), b = (i % 3) + n - 11;
      set(a, b, v);
      set(b, a, v);
    }
  }

  // dados em zigue-zague
  const bitsFinais: boolean[] = [];
  for (const c of final) for (let i = 7; i >= 0; i--) bitsFinais.push(((c >> i) & 1) === 1);
  const colocar = (mascara: number): boolean[][] => {
    const r = m.map((l) => [...l]);
    let k = 0;
    let sobe = true;
    for (let c = n - 1; c > 0; c -= 2) {
      if (c === 6) c--;
      for (let i = 0; i < n; i++) {
        const l = sobe ? n - 1 - i : i;
        for (let dc = 0; dc < 2; dc++) {
          const col = c - dc;
          if (reservado[l][col]) continue;
          const v = k < bitsFinais.length ? bitsFinais[k] : false;
          k++;
          r[l][col] = v !== MASCARAS[mascara](l, col);
        }
      }
      sobe = !sobe;
    }
    // informação de formato
    const formato = (((bitsNivel << 3) | mascara) << 10 | bch((bitsNivel << 3) | mascara, 0x537, 10)) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const v = ((formato >> i) & 1) === 1;
      r[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = v;
      r[8][i < 8 ? n - i - 1 : i < 9 ? 15 - i : 15 - i - 1] = v;
    }
    return r;
  };
  let melhor: boolean[][] | undefined;
  let melhorP = Infinity;
  for (let mk = 0; mk < 8; mk++) {
    const cand = colocar(mk);
    const p = penalidade(cand);
    if (p < melhorP) { melhorP = p; melhor = cand; }
  }
  return melhor!;
}

/** SVG do QR Code (módulos quadrados, zona de silêncio de 4 módulos). */
export function qrSvg(texto: string, opcoes: { nivel?: NivelQr; modulo?: number } = {}): string {
  const m = qrMatriz(texto, opcoes.nivel ?? 'M');
  const t = opcoes.modulo ?? 4;
  const tam = (m.length + 8) * t;
  const retangulos: string[] = [];
  for (let l = 0; l < m.length; l++) {
    let c = 0;
    while (c < m.length) {
      if (!m[l][c]) { c++; continue; }
      let fim = c;
      while (fim < m.length && m[l][fim]) fim++;
      retangulos.push(`M${(c + 4) * t},${(l + 4) * t}h${(fim - c) * t}v${t}h${-(fim - c) * t}z`);
      c = fim;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${tam}" height="${tam}" viewBox="0 0 ${tam} ${tam}" shape-rendering="crispEdges"><rect width="${tam}" height="${tam}" fill="#fff"/><path d="${retangulos.join('')}" fill="#000"/></svg>`;
}
