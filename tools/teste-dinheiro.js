// Dinheiro exato (servidor/dinheiro.js, DIN, portado do SGPC): os testes do DIN de prod/local/testes/fin_dinheiro.test.js.
// Uso: node tools/teste-dinheiro.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const DIN = require(path.join(__dirname, '..', 'servidor', 'dinheiro.js'));

test('cent e reais: conta em texto, nada de erro de ponto flutuante', () => {
  assert.strictEqual(DIN.cent(0.1) + DIN.cent(0.2), 30);
  assert.strictEqual(DIN.cent(1.005), null);
  assert.strictEqual(DIN.cent('1500.5'), 150050);
  assert.strictEqual(DIN.cent('12.3'), 1230);
  assert.strictEqual(DIN.cent(0.1), 10);
  assert.strictEqual(DIN.cent('abc'), null);
  assert.strictEqual(DIN.cent(NaN), null); assert.strictEqual(DIN.cent(Infinity), null); assert.strictEqual(DIN.cent(null), null); assert.strictEqual(DIN.cent(''), null);
  assert.strictEqual(DIN.cent(-30.55), -3055); assert.strictEqual(DIN.cent('10.50'), 1050); assert.strictEqual(DIN.cent(10.005), null);
  assert.strictEqual(DIN.reais(150050), 1500.5); assert.strictEqual(DIN.reais(1234), 12.34);
  assert.strictEqual(DIN.ok2(3.99), true); assert.strictEqual(DIN.ok2('3.999'), false);
});

test('soma, rateio e porcentagem', () => {
  assert.strictEqual(DIN.soma([100, null, 'x', 250, 1.5]), 350);
  assert.deepStrictEqual(DIN.rateio(10000, 3), [3333, 3333, 3334]);
  assert.deepStrictEqual(DIN.rateio(100, 3), [33, 33, 34]);
  assert.deepStrictEqual(DIN.rateio(1, 2), [0, 1]);
  assert.deepStrictEqual(DIN.rateio(100, 0), []);
  for (let i = 0; i < 50; i++) {
    const t = Math.floor(Math.random() * 1e8), n = 1 + Math.floor(Math.random() * 24), r = DIN.rateio(t, n);
    assert.strictEqual(r.length, n); assert.strictEqual(DIN.soma(r), t, t + ' em ' + n);
  }
  assert.strictEqual(DIN.pct(300, 100.5), 302);
  assert.strictEqual(DIN.pct(10000, 3.5), 350);
  assert.strictEqual(DIN.pct(1, 50), 1);
  assert.strictEqual(DIN.pct(0, 10), 0);
});

test('fmt', () => {
  assert.strictEqual(DIN.fmt(123456), 'R$ 1.234,56');
  assert.strictEqual(DIN.fmt(5), 'R$ 0,05');
  assert.strictEqual(DIN.fmt(-1200), '−R$ 12,00');
  assert.strictEqual(DIN.fmt(123456789012), 'R$ 1.234.567.890,12');
});
