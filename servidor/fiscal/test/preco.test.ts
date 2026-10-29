import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formarPreco, aliquotaEfetiva, partilhaDas, faixaSimples, ANEXO_II } from '../src/index.ts';

const perto = (a: number, b: number, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// Valores de referência: planilha Custos_Variaveis_Cervejaria_v7_2, aba "Preço de Venda SC", regime Lucro Real,
// cenário "Cerveja", custo líquido 1,180965728, pauta 3,92, MVA 140%, crédito presumido 13%.
const cervejaSC = {
  regime: 'real' as const,
  custoLiquido: 1.180965728,
  cenario: { pis: 0.0186, cofins: 0.0854, icms: 0.25, ipi: 0.039, comissao: 0, frete: 0, margem: 0.18 },
  st: { base: 'pauta' as const, pauta: 3.92, mva: 1.4, icmsNominal: 0.25 },
  creditoPresumido: 0.13,
};

test('Lucro Real, ST por pauta: bate com a planilha', () => {
  const r = formarPreco(cervejaSC);
  perto(r.valorMinimo, 1.743, 1e-3);
  perto(r.preco, 2.126, 1e-3);
  perto(r.ganho, 0.3827);
  perto(r.icmsProprioSt, 0.3937);
  perto(r.icmsSt, 0.5863);
  perto(r.precoComSt, 2.713, 1e-3);
  perto(r.presumido!.icmsComCredito, 0.1764661432, 1e-9);
  perto(r.presumido!.icmsStComCredito, 0.3331338568, 1e-9);
  perto(r.presumido!.precoComCredito, 1.949752234, 1e-9);
  perto(r.presumido!.precoComStComCredito, 2.202963135, 1e-8);
});

test('Lucro Real, ST por MVA: base = preço × (1 + MVA)', () => {
  const r = formarPreco({ ...cervejaSC, st: { ...cervejaSC.st, base: 'mva' } });
  perto(r.baseSt, 5.103, 1e-3);
  perto(r.icmsSt, r.baseSt * 0.25 - r.icmsProprioSt, 1e-12);
});

test('sem ST, preço com ST é o próprio preço', () => {
  const r = formarPreco({ ...cervejaSC, st: undefined, creditoPresumido: undefined });
  assert.equal(r.precoComSt, r.preco);
  assert.equal(r.icmsSt, 0);
});

test('Presumido usa o mesmo cálculo de preço que o Real', () => {
  assert.deepEqual(formarPreco({ ...cervejaSC, regime: 'presumido' }), formarPreco(cervejaSC));
});

// Simples: valores de referência da aba "Regimes Fiscais" (RBT12 = 3.000.000 → 5ª faixa).
test('Simples: alíquota efetiva e partilha batem com a planilha', () => {
  perto(aliquotaEfetiva(3_000_000), 0.1185, 1e-9);
  const p = partilhaDas(3_000_000);
  perto(p.irpj, 0.0065175, 1e-9);
  perto(p.csll, 0.0041475, 1e-9);
  perto(p.cofins, 0.01363935, 1e-9);
  perto(p.pis, 0.00295065, 1e-9);
  perto(p.cpp, 0.0444375, 1e-9);
  perto(p.ipi, 0.0088875, 1e-9);
  perto(p.icms, 0.03792, 1e-9);
  assert.equal(p.icmsForaDoDas, false);
});

test('Simples: partilha soma 100% em todas as faixas', () => {
  for (const f of ANEXO_II) {
    const s = Object.values(f.partilha).reduce((a, b) => a + b, 0);
    perto(s, 1, 1e-9);
  }
});

test('Simples: limites e faixas', () => {
  assert.equal(faixaSimples(180_000), ANEXO_II[0]);
  assert.equal(faixaSimples(180_001), ANEXO_II[1]);
  assert.throws(() => faixaSimples(4_800_001), RangeError);
  assert.throws(() => faixaSimples(0), RangeError);
});

test('Simples acima do sublimite: ICMS sai do DAS', () => {
  const p = partilhaDas(4_000_000);
  assert.equal(p.icmsForaDoDas, true);
  assert.equal(p.icms, 0);
  perto(p.aliquotaNoPreco, p.efetiva);
});

// Simples: preço derivado diretamente das fórmulas da planilha (não há valor em cache para o regime Simples).
test('Simples: preço e ST fora do DAS', () => {
  const das = partilhaDas(3_000_000);
  const r = formarPreco({
    regime: 'simples',
    custoLiquido: 1,
    simples: {
      aliquotaDas: das.aliquotaNoPreco,
      icmsNoDas: das.icms,
      comissao: 0,
      frete: 0,
      margem: 0.18,
      deducaoIcmsProprio: 'nominal',
      icmsForaDoDas: das.icmsForaDoDas,
    },
    st: { base: 'pauta', pauta: 3.92, mva: 1.4, icmsNominal: 0.25 },
  });
  perto(r.valorMinimo, 1 / (1 - 0.1185), 1e-9);
  perto(r.preco, r.valorMinimo / 0.82, 1e-9);
  perto(r.icmsProprioSt, r.preco * 0.25, 1e-9);
  perto(r.icmsSt, 3.92 * 0.25 - r.preco * 0.25, 1e-9);
});

test('Simples: dedução só pela parcela do DAS', () => {
  const das = partilhaDas(3_000_000);
  const r = formarPreco({
    regime: 'simples',
    custoLiquido: 1,
    simples: { aliquotaDas: das.aliquotaNoPreco, icmsNoDas: das.icms, comissao: 0, frete: 0, margem: 0.18, deducaoIcmsProprio: 'parcela_das', icmsForaDoDas: false },
    st: { base: 'pauta', pauta: 3.92, mva: 1.4, icmsNominal: 0.25 },
  });
  perto(r.icmsProprioSt, r.preco * 0.03792, 1e-9);
});

test('entradas inválidas são recusadas', () => {
  assert.throws(() => formarPreco({ regime: 'real', custoLiquido: 1 }), TypeError);
  assert.throws(() => formarPreco({ regime: 'simples', custoLiquido: 1 }), TypeError);
  assert.throws(() => formarPreco({ ...cervejaSC, custoLiquido: -1 }), RangeError);
});
