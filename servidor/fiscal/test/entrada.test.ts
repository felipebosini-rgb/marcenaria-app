import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerNfe, entradasDaNfe, perfilVigente } from '../src/index.ts';
import type { PerfilCompra } from '../src/index.ts';

const xml = `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42261012345678000190550010000001231000000019" versao="4.00">
<ide><nNF>123</nNF><dhEmi>2026-10-20T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000190</CNPJ><xNome>Maltaria</xNome></emit><dest><CNPJ>98765432000110</CNPJ></dest>
<det nItem="1"><prod><xProd>Malte Pilsen</xProd><NCM>11072000</NCM><CFOP>6101</CFOP><uCom>KG</uCom><qCom>1000</qCom><vUnCom>10.00</vUnCom><vProd>10000.00</vProd></prod>
<imposto><ICMS><ICMS00><CST>00</CST><vBC>10000.00</vBC><vICMS>1200.00</vICMS></ICMS00></ICMS><IPI><IPITrib><vBC>10000.00</vBC><vIPI>0.00</vIPI></IPITrib></IPI>
<PIS><PISAliq><vBC>10000.00</vBC><vPIS>165.00</vPIS></PISAliq></PIS><COFINS><COFINSAliq><vBC>10000.00</vBC><vCOFINS>760.00</vCOFINS></COFINSAliq></COFINS></imposto></det>
</infNFe></NFe></nfeProc>`;

const perfis: PerfilCompra[] = [
  { id: 'insumo12', nome: 'Insumo nacional – ICMS 12%', modo: 'perfil', aliquotas: { pis: 0.0165, cofins: 0.076, ipi: 0, icms: 0.12 }, vigenciaInicio: '2026-01-01', vigenciaFim: '2026-10-01' },
  { id: 'insumo12', nome: 'Insumo nacional – ICMS 12%', modo: 'perfil', aliquotas: { pis: 0.0165, cofins: 0.076, ipi: 0, icms: 0.12 }, vigenciaInicio: '2026-10-01' },
  { id: 'nota', nome: 'Valores da NF', modo: 'nota', aliquotas: { pis: 0, cofins: 0, ipi: 0, icms: 0 }, vigenciaInicio: '2026-01-01' },
];

test('perfil vigente por data, com versões', () => {
  assert.equal(perfilVigente(perfis, 'insumo12', '2026-09-30').vigenciaInicio, '2026-01-01');
  assert.equal(perfilVigente(perfis, 'insumo12', '2026-10-01').vigenciaInicio, '2026-10-01');
  assert.throws(() => perfilVigente(perfis, 'insumo12', '2025-12-31'), /sem vigência/);
  assert.throws(() => perfilVigente([perfis[0], { ...perfis[0] }], 'insumo12', '2026-02-01'), /sobrepostas/);
});

test('entrada por lote com custo líquido (perfil, Lucro Real)', () => {
  const [e] = entradasDaNfe(lerNfe(xml), { 1: { produtoId: 'malte-pilsen', perfilId: 'insumo12', lote: 'L-2610-01' } }, 'real', perfis);
  assert.equal(e.chaveUnica, '42261012345678000190550010000001231000000019:1');
  assert.equal(e.lote, 'L-2610-01');
  assert.equal(e.perfil.versaoInicio, '2026-10-01');
  assert.ok(Math.abs(e.creditos.total - (165 + 760 + 1200)) < 1e-9);
  assert.ok(Math.abs(e.custoLiquidoUnitario - (10000 - 2125) / 1000) < 1e-9);
});

test('modo nota usa os valores destacados', () => {
  const [e] = entradasDaNfe(lerNfe(xml), { 1: { produtoId: 'p', perfilId: 'nota', lote: 'L1' } }, 'presumido', perfis);
  assert.equal(e.creditos.pis, 0);
  assert.equal(e.creditos.icms, 1200);
});

test('recusa item sem vínculo, sem lote e entrada duplicada', () => {
  const nfe = lerNfe(xml);
  assert.throws(() => entradasDaNfe(nfe, {}, 'real', perfis), /sem vínculo/);
  assert.throws(() => entradasDaNfe(nfe, { 1: { produtoId: 'p', perfilId: 'nota', lote: ' ' } }, 'real', perfis), /sem lote/);
  assert.throws(
    () => entradasDaNfe(nfe, { 1: { produtoId: 'p', perfilId: 'nota', lote: 'L1' } }, 'real', perfis, new Set([`${nfe.chave}:1`])),
    /já registrada/,
  );
});
