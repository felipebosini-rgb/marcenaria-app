import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { code128c, code128cSvg, larguras, qrMatriz, qrSvg } from '../src/index.ts';

const h = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
const bits = (m: boolean[][]): string => m.map((l) => l.map((v) => (v ? '1' : '0')).join('')).join('');

// Hashes das matrizes geradas por uma biblioteca independente (qrcode 1.5.4, modo byte) e conferidas também com o
// decodificador jsQR; o desempate de máscara pode divergir da biblioteca em casos raros, que o decodificador aceita.
test('QR Code: bate com a implementação de referência em várias versões e níveis', () => {
  const casos: Array<[string, 'L' | 'M' | 'Q' | 'H', number, string]> = [
    ['hello world', 'M', 1, 'bbd25299f2a71918'],
    ['https://hom.sat.sef.sc.gov.br/nfce/consulta?p=42261012345678000195650010000000011000000019|3|2', 'M', 6, '281a9bd55bec967c'],
    ['x'.repeat(200), 'M', 10, 'c8294f9a437b1546'],
    ['y'.repeat(500), 'Q', 21, 'de23285710dc2e7c'],
    ['z'.repeat(1200), 'L', 25, 'c83593d57ae2748b'],
  ];
  for (const [texto, nivel, versao, hash] of casos) {
    const m = qrMatriz(texto, nivel);
    assert.equal(m.length, versao * 4 + 17, `versão de "${texto.slice(0, 12)}…"`);
    assert.equal(h(bits(m)), hash, `matriz de "${texto.slice(0, 12)}…" nível ${nivel}`);
  }
});

test('QR Code: estrutura (localizadores, temporização, módulo escuro) e limites', () => {
  const m = qrMatriz('SGPC');
  const n = m.length;
  for (const [l, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    assert.ok(m[l][c] && m[l + 6][c + 6] && m[l][c + 6] && m[l + 6][c], 'cantos do localizador');
    assert.ok(!m[l + 1][c + 1] && m[l + 3][c + 3], 'anel claro e centro escuro');
  }
  for (let i = 8; i < n - 8; i++) assert.equal(m[6][i], i % 2 === 0, 'temporização');
  assert.ok(m[n - 8][8], 'módulo escuro');
  assert.throws(() => qrMatriz('a'.repeat(3000), 'H'), /grande demais/);
  assert.ok(qrMatriz('a'.repeat(2953), 'L').length === 177);
  assert.match(qrSvg('SGPC'), /^<svg [^>]*viewBox="0 0 116 116"/);
});

test('Code 128 C: bate com a referência e valida a entrada', () => {
  assert.equal(h(larguras('42261012345678000195550010000001231000000019').join('')), '30101d633fa90432');
  assert.equal(h(larguras('00').join('')), 'e755b0b64267a456');
  assert.equal(h(larguras('9999').join('')), '7754bf081c001157');
  assert.deepEqual(code128c('00'), [105, 0, 2, 106], 'início C, par, verificador ((105 + 1×0) mod 103 = 2) e final');
  assert.throws(() => code128c('123'), /par/);
  assert.throws(() => code128c('12a4'), /par/);
  const svg = code128cSvg('4226', { altura: 50 });
  assert.match(svg, /height="50"/);
  assert.equal(larguras('4226').reduce((a, b) => a + b, 0), 11 * 4 + 13, 'início, 2 pares, verificador (11 cada) e final (13)');
});
