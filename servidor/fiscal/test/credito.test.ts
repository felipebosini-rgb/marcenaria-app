import { test } from 'node:test';
import assert from 'node:assert/strict';
import { custoLiquidoCompra } from '../src/index.ts';

const perto = (a: number, b: number, tol = 1e-8) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// Planilha, aba "Custo matérias primas", linha 2 ("Malte Pilsen Viking", Manual (NF)), Lucro Real.
const malte = {
  quantidade: 2000,
  totalNota: 10469.55,
  baseCalculo: 10140,
  credito: { tipo: 'nota' as const, valores: { pis: 167.31, cofins: 770.55888, ipi: 329.58, icms: 405.6 } },
};

test('Lucro Real, valores da nota: bate com a planilha (4,39825056)', () => {
  const r = custoLiquidoCompra({ regime: 'real', ...malte });
  perto(r.totalCreditos, 1673.04888);
  perto(r.custoLiquidoUnitario, 4.39825056);
});

test('Presumido: só ICMS e IPI geram crédito', () => {
  const r = custoLiquidoCompra({ regime: 'presumido', ...malte });
  assert.equal(r.pis, 0);
  assert.equal(r.cofins, 0);
  perto(r.totalCreditos, 329.58 + 405.6);
});

test('Simples: sem nenhum crédito', () => {
  const r = custoLiquidoCompra({ regime: 'simples', ...malte });
  assert.equal(r.totalCreditos, 0);
  perto(r.custoLiquidoUnitario, 10469.55 / 2000);
});

test('Perfil "Insumo nacional – ICMS 12%": crédito = base × alíquota', () => {
  const r = custoLiquidoCompra({
    regime: 'real',
    quantidade: 10,
    totalNota: 100,
    baseCalculo: 100,
    credito: { tipo: 'perfil', perfil: { pis: 0.0165, cofins: 0.076, ipi: 0, icms: 0.12 } },
  });
  perto(r.totalCreditos, 21.25);
  perto(r.custoLiquidoUnitario, 7.875);
});

test('quantidade e total inválidos são recusados', () => {
  assert.throws(() => custoLiquidoCompra({ regime: 'real', ...malte, quantidade: 0 }), RangeError);
  assert.throws(() => custoLiquidoCompra({ regime: 'real', ...malte, totalNota: -1 }), RangeError);
});
