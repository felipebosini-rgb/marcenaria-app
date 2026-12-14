// Regressão do DANFE (NF-e e NFC-e) sem depender de arquivo fora do repositório: o XML vem do próprio gerarXmlNfe.
// (O teste danfe.test.ts usa um XML em /tmp que não existe em outros computadores e fica pulado.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { danfeHtml, danfeNfceHtml, danfeNfeHtml, gerarXmlNfe, lerDanfe } from '../src/index.ts';
import type { DadosNfe } from '../src/index.ts';
import { base } from './fixtures.ts';

const nfce: DadosNfe = {
  ...base, modelo: 65, serie: 1, numero: 15, consumidorFinal: 1, presenca: 1, naturezaOperacao: 'Venda ao consumidor',
  destinatario: undefined, meioPagamento: '01', valorPago: 100, parcelas: undefined,
  itens: [{ codigo: 'CERV1', descricao: 'Cerveja Pilsen 600ml', ncm: '22030000', cest: '0302100', cfop: '5102', unidade: 'UN', quantidade: 6, valorUnitario: 12.5,
    icms: { cst: '00', origem: 0, base: 75, aliquota: 0.17, valor: 12.75 }, pis: { cst: '01', base: 75, aliquota: 0.0165, valor: 1.24 }, cofins: { cst: '01', base: 75, aliquota: 0.076, valor: 5.7 } }],
};

test('lerDanfe da NF-e: número, chave, itens, totais, emitente e destinatário saem do XML', () => {
  const g = gerarXmlNfe(base);
  const d = lerDanfe(g.xml);
  assert.equal(d.modelo, 55);
  assert.equal(d.chave, g.chave);
  assert.equal(d.chave.length, 44);
  assert.equal(d.numero, '123');
  assert.equal(d.serie, '1');
  assert.equal(d.homologacao, true); // ambiente 2
  assert.equal(d.emitente.nome, 'Cervejaria Teste');
  assert.equal(d.emitente.documento, '12345678000195');
  // em homologação a Receita exige este texto no lugar do nome do destinatário
  assert.equal(d.destinatario?.nome, 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL');
  assert.equal(lerDanfe(gerarXmlNfe({ ...base, ambiente: 1 }).xml).destinatario?.nome, 'Distribuidora X');
  assert.equal(d.itens.length, 2);
  assert.equal(d.itens[0].codigo, 'CERV1');
  assert.equal(d.itens[0].quantidade, 100);
  assert.equal(d.itens[0].valor, 1000);
  assert.equal(d.itens[0].cst, '010'); // origem 0 + CST 10
  assert.equal(d.itens[0].icms, 170);
  assert.equal(d.itens[1].valor, 275);
  assert.equal(d.totais.produtos, 1275);
  assert.equal(d.totais.nota, g.vNF);
});

test('lerDanfe: XML sem infNFe com Id é recusado', () => {
  assert.throws(() => lerDanfe('<nfeProc><NFe></NFe></nfeProc>'), /NF-e inválida/);
  assert.throws(() => lerDanfe(''), /NF-e inválida/);
});

test('DANFE da NF-e: aviso de homologação, valores em reais e texto de HTML escapado', () => {
  const xml = gerarXmlNfe({ ...base, ambiente: 1, itens: [{ ...base.itens[0], descricao: 'Cerveja <b>x</b> & cia' }, base.itens[1]] }).xml;
  const html = danfeHtml(xml);
  assert.match(html, /DANFE/);
  assert.doesNotMatch(html, /HOMOLOGAÇÃO/); // produção
  assert.match(html, /SEM VALOR FISCAL — NF-e SEM AUTORIZAÇÃO DE USO/); // sem o protocolo da Receita
  assert.match(danfeHtml(gerarXmlNfe(base).xml), /SEM VALOR FISCAL — AMBIENTE DE HOMOLOGAÇÃO/);
  assert.ok(!html.includes('<b>x</b>'));
  assert.match(html, /Cerveja &lt;b&gt;x&lt;\/b&gt; &amp; cia/);
  assert.match(html, /Distribuidora X/);
  assert.equal(danfeNfeHtml(lerDanfe(xml)), html);
  assert.throws(() => danfeNfeHtml(lerDanfe(gerarXmlNfe(nfce).xml)), /use danfeNfceHtml/);
});

test('DANFE da NFC-e: cupom com itens, total a pagar, forma de pagamento e troco; produção não mostra o aviso de homologação', () => {
  const xmlHom = gerarXmlNfe(nfce).xml;
  const d = lerDanfe(xmlHom);
  assert.equal(d.modelo, 65);
  assert.equal(d.totais.nota, 75);
  const html = danfeHtml(xmlHom);
  assert.match(html, /DANFE NFC-e/);
  assert.match(html, /EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO/);
  assert.match(danfeHtml(gerarXmlNfe({ ...nfce, ambiente: 1 }).xml), /Cerveja Pilsen 600ml/);
  assert.match(html, /Valor a pagar R\$<\/span><span>75,00</);
  assert.match(html, /Dinheiro/);
  assert.match(html, /Troco R\$<\/span><span>25,00</);
  const prod = lerDanfe(gerarXmlNfe({ ...nfce, ambiente: 1 }).xml);
  assert.equal(prod.homologacao, false);
  assert.doesNotMatch(danfeNfceHtml(prod), /HOMOLOGAÇÃO/);
  assert.match(danfeNfceHtml(prod, { larguraMm: 58 }), /width:52mm/);
  assert.throws(() => danfeNfceHtml(lerDanfe(gerarXmlNfe(base).xml)), /use danfeNfeHtml/);
});

test('DANFE da NFC-e em contingência avisa "Pendente de autorização"', () => {
  const d = lerDanfe(gerarXmlNfe(nfce).xml);
  const html = danfeNfceHtml({ ...d, tipoEmissao: 9 });
  assert.match(html, /EMITIDA EM CONTINGÊNCIA<br>Pendente de autorização/);
  assert.match(html, /via consumidor/);
});
