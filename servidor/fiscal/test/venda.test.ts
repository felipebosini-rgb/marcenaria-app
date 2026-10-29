import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alocarFefo, gerarParcelas, montarVendaFaturada, editarImposto } from '../src/index.ts';
import type { LoteEstoque, EntradaVenda } from '../src/index.ts';

const lotes: LoteEstoque[] = [
  { lote: 'L2', produtoId: 'ipa', saldo: 100, validade: '2027-03-01', status: 'liberado' },
  { lote: 'L1', produtoId: 'ipa', saldo: 40, validade: '2027-01-01', status: 'liberado' },
  { lote: 'Lq', produtoId: 'ipa', saldo: 500, validade: '2026-12-01', status: 'quarentena' },
  { lote: 'Lv', produtoId: 'ipa', saldo: 500, validade: '2026-10-01', status: 'liberado' },
  { lote: 'Lo', produtoId: 'ipa', saldo: 500, validade: '2027-06-01', status: 'reprovado' },
  { lote: 'X1', produtoId: 'lager', saldo: 10, validade: '2027-02-01', status: 'liberado' },
];

test('FEFO: usa o que vence primeiro, ignora quarentena, reprovado e vencido', () => {
  assert.deepEqual(alocarFefo(lotes, 'ipa', 100, '2026-10-27'), [
    { lote: 'L1', quantidade: 40 },
    { lote: 'L2', quantidade: 60 },
  ]);
});

test('FEFO: estoque liberado insuficiente é recusado', () => {
  assert.throws(() => alocarFefo(lotes, 'ipa', 141, '2026-10-27'), /insuficiente/);
  assert.throws(() => alocarFefo(lotes, 'ipa', 0, '2026-10-27'), RangeError);
});

test('parcelas: soma exata em centavos, diferença na última, vencimentos por prazo', () => {
  const p = gerarParcelas(100, '2026-10-27', [30, 60, 90]);
  assert.deepEqual(p.map((x) => x.valor), [33.33, 33.33, 33.34]);
  assert.deepEqual(p.map((x) => x.vencimento), ['2026-11-26', '2026-12-26', '2027-01-25']);
  assert.equal(Math.round(p.reduce((s, x) => s + x.valor, 0) * 100), 10000);
});

const base: EntradaVenda = {
  regime: 'real',
  cliente: { id: 'c1', limiteCredito: 1000, saldoDevedor: 0 },
  emissao: '2026-10-27',
  itens: [
    {
      produtoId: 'ipa',
      quantidade: 50,
      precoUnitario: 10,
      cenario: { pis: 0.0186, cofins: 0.0854, icms: 0.25, ipi: 0.039, comissao: 0, frete: 0, margem: 0.18 },
      st: { base: 'pauta', pauta: 14, mva: 1.4, icmsNominal: 0.25 },
    },
  ],
  prazosEmDias: [30, 60],
  lotes,
};

test('venda faturada: lotes, impostos sugeridos e parcelas', () => {
  const v = montarVendaFaturada(base);
  const it = v.itens[0];
  assert.deepEqual(it.lotes, [{ lote: 'L1', quantidade: 40 }, { lote: 'L2', quantidade: 10 }]);
  assert.equal(it.total, 500);
  assert.equal(it.impostos.icms, 125);
  assert.equal(it.impostos.ipi, 19.5);
  assert.equal(it.impostos.baseSt, 700);
  assert.equal(it.impostos.icmsSt, 50); // 700 × 25% − 500 × 25%
  assert.equal(v.total, 500 + 50 + 19.5);
  assert.equal(v.parcelas.length, 2);
  assert.equal(Math.round(v.parcelas.reduce((s, p) => s + p.valor, 0) * 100), Math.round(v.total * 100));
});

test('Simples: sem PIS/COFINS/ICMS/IPI na venda, só ST', () => {
  const v = montarVendaFaturada({ ...base, regime: 'simples' });
  assert.equal(v.itens[0].impostos.icms, 0);
  assert.equal(v.itens[0].impostos.icmsSt, 50);
});

test('crédito: avisa por padrão e bloqueia quando a política manda', () => {
  const alto = { ...base, cliente: { id: 'c1', limiteCredito: 100, saldoDevedor: 0 } };
  assert.deepEqual(montarVendaFaturada(alto).avisos, ['limite de crédito excedido']);
  assert.throws(() => montarVendaFaturada({ ...alto, politicaCredito: 'bloquear' }), /recusada/);
  assert.deepEqual(montarVendaFaturada({ ...base, cliente: { id: 'c1', bloqueado: true } }).avisos, ['cliente bloqueado']);
});

test('edição de imposto: registra sugerido, final, quem e quando, e recalcula total e parcelas', () => {
  const v = montarVendaFaturada(base);
  const e = editarImposto(v, 0, 'icmsSt', 0, 'maria', '2026-10-27T11:00:00Z');
  assert.equal(e.alteracoes.length, 1);
  assert.deepEqual(e.alteracoes[0], { item: 0, campo: 'icmsSt', valorSugerido: 50, valorFinal: 0, usuario: 'maria', em: '2026-10-27T11:00:00Z' });
  assert.equal(e.total, v.total - 50);
  assert.equal(Math.round(e.parcelas.reduce((s, p) => s + p.valor, 0) * 100), Math.round(e.total * 100));
  assert.equal(v.itens[0].impostos.icmsSt, 50, 'a venda original não muda');
  assert.equal(editarImposto(v, 0, 'icmsSt', 50, 'maria', 'x'), v, 'valor igual ao sugerido não gera registro');
});

test('entradas inválidas', () => {
  assert.throws(() => montarVendaFaturada({ ...base, itens: [] }), RangeError);
  assert.throws(() => editarImposto(montarVendaFaturada(base), 3, 'icms', 1, 'u', 'x'), RangeError);
});
