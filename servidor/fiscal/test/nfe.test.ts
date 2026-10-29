import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerNfe, custoLiquidoCompra } from '../src/index.ts';

// NF-e fictícia (dados inventados) no leiaute 4.00, com prefixo de namespace para exercitar a limpeza.
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42261012345678000190550010000001231000000019" versao="4.00">
<ide><nNF>123</nNF><dhEmi>2026-10-20T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000190</CNPJ><xNome>Maltaria &amp; Cia</xNome></emit>
<dest><CNPJ>98765432000110</CNPJ></dest>
<det nItem="1"><prod><xProd>Malte Pilsen</xProd><NCM>11072000</NCM><CFOP>6101</CFOP><uCom>KG</uCom><qCom>2000.0000</qCom><vUnCom>5.0000</vUnCom><vProd>10000.00</vProd><vFrete>100.00</vFrete><vDesc>0.00</vDesc></prod>
<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>10100.00</vBC><pICMS>4.00</pICMS><vICMS>404.00</vICMS></ICMS00></ICMS>
<IPI><IPITrib><CST>50</CST><vBC>10100.00</vBC><pIPI>3.00</pIPI><vIPI>303.00</vIPI></IPITrib></IPI>
<PIS><PISAliq><CST>01</CST><vBC>10100.00</vBC><pPIS>1.65</pPIS><vPIS>166.65</vPIS></PISAliq></PIS>
<COFINS><COFINSAliq><CST>01</CST><vBC>10100.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>767.60</vCOFINS></COFINSAliq></COFINS></imposto></det>
</infNFe></NFe></nfeProc>`;

test('lê cabeçalho e item da NF-e', () => {
  const n = lerNfe(xml);
  assert.equal(n.chave, '42261012345678000190550010000001231000000019');
  assert.equal(n.numero, '123');
  assert.equal(n.emitenteNome, 'Maltaria & Cia');
  assert.equal(n.itens.length, 1);
  const i = n.itens[0];
  assert.equal(i.descricao, 'Malte Pilsen');
  assert.equal(i.quantidade, 2000);
  assert.equal(i.icms.valor, 404);
  assert.equal(i.ipi.valor, 303);
  assert.equal(i.totalItem, 10000 + 100 + 303);
});

test('NF-e alimenta o custo líquido de crédito (Lucro Real, valores da nota)', () => {
  const i = lerNfe(xml).itens[0];
  const r = custoLiquidoCompra({
    regime: 'real',
    quantidade: i.quantidade,
    totalNota: i.totalItem,
    baseCalculo: i.icms.base,
    credito: { tipo: 'nota', valores: { pis: i.pis.valor, cofins: i.cofins.valor, ipi: i.ipi.valor, icms: i.icms.valor } },
  });
  assert.ok(Math.abs(r.totalCreditos - (166.65 + 767.6 + 303 + 404)) < 1e-9);
  assert.ok(r.custoLiquidoUnitario < i.totalItem / i.quantidade);
});

test('recusa XML com DOCTYPE ou ENTITY', () => {
  assert.throws(() => lerNfe('<!DOCTYPE x [<!ENTITY a "b">]><NFe/>'), /DOCTYPE/);
});

test('recusa XML sem infNFe, sem itens ou com número inválido', () => {
  assert.throws(() => lerNfe('<NFe/>'), /infNFe/);
  assert.throws(() => lerNfe('<infNFe Id="NFe1"></infNFe>'), /sem itens/);
  assert.throws(() => lerNfe(xml.replace('<qCom>2000.0000</qCom>', '<qCom>abc</qCom>')), /qCom/);
});
