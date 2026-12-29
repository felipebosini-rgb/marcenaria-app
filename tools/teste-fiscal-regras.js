// Impostos da NF-e no Simples Nacional (servidor/fiscal-regras.js) e a montagem da nota pelo emissor, sem servidor:
// vigência e sobreposição das linhas, CSOSN e PIS/COFINS aceitos, crédito do 101, CFOP 5101/6101/6107, CNPJ alfanumérico,
// CPF, rateio de desconto e frete, bloqueios antes do provedor, impostos gravados (DAS) e a regressão da nota de hoje
// (XML próprio byte a byte e corpo da Focus iguais aos de antes da tabela). Os XML novos são conferidos no XSD 4.00.
// Portado e adaptado dos testes do SGPC (fiscal_calc.test.js, fiscal_emissao.test.js). Uso: node tools/teste-fiscal-regras.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const assert = require('assert');

const RAIZ = path.join(__dirname, '..');
const R = require(path.join(RAIZ, 'servidor/fiscal-regras.js'));
const emissor = require(path.join(RAIZ, 'servidor/emissor.js'));
const focus = require(path.join(RAIZ, 'servidor/provedor-focus.js'));
const FIX = path.join(__dirname, 'fixtures');
const XSD = path.join(RAIZ, 'servidor/fiscal/schemas/nfe/nfe_v4.00.xsd');
const temXmllint = !spawnSync('xmllint', ['--version']).error;

let falhas = 0, passou = 0;
function ok(nome, fn) {
  try { const r = fn(); if (r === false) throw new Error('condição falsa'); passou++; console.log('PASSOU ' + nome); } catch (e) { falhas++; console.log('FALHOU ' + nome + ' → ' + String(e && e.message || e).slice(0, 400)); }
}
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const L = (o) => R.normalizarLinha(Object.assign({ id: 'x', nome: 'x', operacaoId: '*', uf: '*', destino: '*', inicio: '2026-01-01', fim: '', csosn: '102', pisCofinsCst: '49' }, o));
const OP = R.operacaoPadrao({});

// ---------- vigência ----------
ok('vigência: a linha certa pela data, inclusive no último e no primeiro dia', () => {
  const linhas = [L({ id: 'a', csosn: '102', fim: '2026-06-30' }), L({ id: 'b', csosn: '103', inicio: '2026-07-01' })];
  const q = (data) => R.linhaVigente(linhas, { operacaoId: 'venda', uf: 'PR', destino: 'consumidor', data });
  assert.strictEqual(q('2026-06-30').id, 'a'); assert.strictEqual(q('2026-07-01').id, 'b'); assert.strictEqual(q('2026-07-01T23:59:00-03:00').id, 'b');
  assert.strictEqual(q('2025-12-31'), null);
  assert.ok(R.linhaForaDaData(linhas, { operacaoId: 'venda', uf: 'PR', destino: 'consumidor', data: '2025-12-31' }));
});
ok('vigência: a mais específica vence (operação > UF > tipo de cliente) e, entre iguais, a de início mais recente', () => {
  const linhas = [L({ id: 'geral' }), L({ id: 'uf', uf: 'SC' }), L({ id: 'dest', destino: 'contribuinte' }), L({ id: 'op', operacaoId: 'montagem' }), L({ id: 'op-nova', operacaoId: 'montagem', inicio: '2026-03-01', uf: '*' })];
  const q = (o) => R.linhaVigente(linhas, Object.assign({ operacaoId: 'venda', uf: 'PR', destino: 'consumidor', data: '2026-05-01' }, o)).id;
  assert.strictEqual(q({}), 'geral'); assert.strictEqual(q({ uf: 'SC' }), 'uf'); assert.strictEqual(q({ destino: 'contribuinte' }), 'dest');
  assert.strictEqual(q({ uf: 'SC', destino: 'contribuinte' }), 'uf');
  assert.strictEqual(q({ operacaoId: 'montagem', uf: 'SC' }), 'op-nova');
});
ok('sobreposição: duas linhas iguais com vigências que se cruzam são erro; encostadas, não', () => {
  const a = L({ id: 'a', fim: '2026-06-30' }), b = L({ id: 'b', inicio: '2026-06-30' }), c = L({ id: 'c', inicio: '2026-07-01' });
  assert.strictEqual(R.conflitos([a, b]).length, 1);
  assert.ok(R.errosTabela([a, b], ['venda']).some((e) => /cruzam/.test(e)));
  assert.strictEqual(R.conflitos([a, c]).length, 0);
  assert.strictEqual(R.conflitos([L({ id: 'd' }), L({ id: 'e', uf: 'SC' })]).length, 0); // chaves diferentes
  assert.ok(R.conflitos([L({ id: 'f' }), L({ id: 'g', inicio: '2027-01-01' })]).length === 1); // sem fim cruza com tudo depois
});
ok('validação da linha: datas, fim antes do início, operação que não existe', () => {
  assert.ok(R.errosLinha(L({ inicio: '2026-02-30' }), ['venda']).some((e) => /início/.test(e)));
  assert.ok(R.errosLinha(L({ fim: '2025-01-01' }), ['venda']).some((e) => /fim/.test(e)));
  assert.ok(R.errosLinha(L({ operacaoId: 'sumiu' }), ['venda']).some((e) => /não existe/.test(e)));
  assert.strictEqual(R.errosLinha(L({}), ['venda']).length, 0);
});

// ---------- CSOSN, PIS/COFINS e crédito do 101 ----------
ok('CSOSN aceitos: 102 e 101 com alíquota; 103, 300 e 400 se o contador pedir; 201, 500 e 900 recusados', () => {
  for (const c of ['102', '103', '300', '400']) assert.strictEqual(R.errosLinha(L({ csosn: c }), ['venda']).length, 0, c);
  assert.strictEqual(R.errosLinha(L({ csosn: '101', creditoAliq: 2.56 }), ['venda']).length, 0);
  for (const c of ['201', '500', '900']) assert.ok(R.errosLinha(L({ csosn: c }), ['venda']).some((e) => /não é aceito/.test(e)), c);
});
ok('CSOSN 101 sem alíquota (ou zero) é erro', () => {
  assert.ok(R.errosLinha(L({ csosn: '101' }), ['venda']).some((e) => /alíquota do crédito/.test(e)));
  assert.ok(R.errosLinha(L({ csosn: '101', creditoAliq: 0 }), ['venda']).some((e) => /alíquota do crédito/.test(e)));
  assert.strictEqual(L({ csosn: '102', creditoAliq: 3 }).creditoAliq, null); // alíquota só fica no 101
});
ok('PIS/COFINS no Simples: 49, 99, 07 e 08; 01 recusado', () => {
  for (const c of ['49', '99', '07', '08']) assert.strictEqual(R.errosLinha(L({ pisCofinsCst: c }), ['venda']).length, 0, c);
  assert.ok(R.errosLinha(L({ pisCofinsCst: '01' }), ['venda']).some((e) => /PIS\/COFINS/.test(e)));
});
ok('crédito 101: 2,56% sobre R$ 1.000,00 = R$ 25,60, com o texto obrigatório; consumidor final é bloqueado', () => {
  const linha = L({ csosn: '101', creditoAliq: 2.56 });
  const c = R.calcularNota({ itens: [{ codigo: 'p', descricao: 'Balcão', ncm: '94036000', quantidade: 1, valorUnitario: 1000 }], linha, indFinal: 0 });
  assert.deepStrictEqual(c.erros, []);
  assert.strictEqual(c.itens[0].icms.creditoC, 2560); assert.strictEqual(c.totais.creditoC, 2560);
  assert.strictEqual(R.textoCredito(2560, 2.56), 'Permite o aproveitamento do credito de ICMS no valor de R$ 25,60; correspondente a aliquota de 2,56%, nos termos do art. 23 da LC 123/2006.');
  const cf = R.calcularNota({ itens: [{ codigo: 'p', descricao: 'Balcão', ncm: '94036000', quantidade: 1, valorUnitario: 1000 }], linha, indFinal: 1 });
  assert.ok(cf.erros.some((e) => /só vale para cliente contribuinte/.test(e)));
});

// ---------- CFOP ----------
ok('CFOP pelo destino: PR → 5101 (idDest 1); outra UF com IE → 6101; sem IE ou isento → 6107 (idDest 2)', () => {
  const e = (ufDestino, indIe) => R.escolherCfop(OP, { ufEmitente: 'PR', ufDestino, indIe });
  assert.deepStrictEqual([e('PR', 9).cfop, e('PR', 9).idDest], ['5101', 1]);
  assert.deepStrictEqual([e('PR', 1).cfop, e('PR', 1).idDest], ['5101', 1]);
  assert.deepStrictEqual([e('SC', 1).cfop, e('SC', 1).idDest], ['6101', 2]);
  assert.deepStrictEqual([e('SC', 9).cfop, e('SC', 9).idDest], ['6107', 2]);
  assert.deepStrictEqual([e('SP', 2).cfop, e('SP', 2).idDest], ['6107', 2]);
  assert.ok(/contribuinte/.test(e('SC', 1).motivo) && /não contribuinte/.test(e('SC', 9).motivo));
});
ok('operação própria ("Venda com montagem") com CFOP e natureza próprios; validação das operações', () => {
  const m = R.normalizarOperacao({ id: 'montagem', nome: 'Venda com montagem', naturezaOperacao: 'Venda de movel com montagem', cfopInterna: '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107' });
  assert.deepStrictEqual(R.errosOperacoes([OP, m]), []);
  assert.strictEqual(R.operacaoEscolhida([OP, m], 'montagem').naturezaOperacao, 'Venda de movel com montagem');
  assert.strictEqual(R.operacaoEscolhida([OP, m]).id, 'venda');
  assert.ok(R.errosOperacoes([OP, Object.assign({}, m, { padrao: true })]).some((e) => /exatamente uma/.test(e)));
  assert.ok(R.errosOperacao(Object.assign({}, m, { cfopInterna: '6101' })).some((e) => /começa com 5/.test(e)));
  assert.ok(R.errosOperacao(Object.assign({}, m, { cfopNaoContribuinte: '5107' })).some((e) => /começa com 6/.test(e)));
});
ok('CFOP digitado precisa combinar com o destino (5 dentro do PR, 6 fora)', () => {
  assert.strictEqual(R.erroCfop('5101', 1), ''); assert.strictEqual(R.erroCfop('6107', 2), '');
  assert.ok(/começa com 5/.test(R.erroCfop('6101', 1))); assert.ok(/começa com 6/.test(R.erroCfop('5101', 2)));
});
ok('alíquota interestadual (só informativa no Simples): PR→SC 12%, PR→BA 7%, PR→ES 7%, importado 4%', () => {
  assert.strictEqual(R.aliquotaInterestadual('PR', 'SC', 0), 12); assert.strictEqual(R.aliquotaInterestadual('PR', 'BA', 0), 7);
  assert.strictEqual(R.aliquotaInterestadual('PR', 'ES', 0), 7); assert.strictEqual(R.aliquotaInterestadual('PR', 'SP', 1), 4);
});

// ---------- documentos ----------
ok('CNPJ alfanumérico (07/2026): 12.ABC.345/01DE-35 vale; DV trocado não; numérico continua valendo', () => {
  assert.ok(R.cnpjValido('12.ABC.345/01DE-35')); assert.ok(R.cnpjValido('12abc34501de35'));
  assert.ok(!R.cnpjValido('12ABC34501DE34')); assert.ok(!R.cnpjValido('12ABC34501DE3'));
  assert.ok(R.cnpjValido('11.222.333/0001-81')); assert.ok(!R.cnpjValido('11222333000180')); assert.ok(!R.cnpjValido('11111111111111'));
  assert.strictEqual(R.erroDocumento('PJ', '12ABC34501DE35'), '');
  assert.ok(/inválido/.test(R.erroDocumento('PJ', '12ABC34501DE34')));
});
ok('CPF: dígitos verificadores, repetidos e tamanho', () => {
  assert.ok(R.cpfValido('529.982.247-25')); assert.ok(!R.cpfValido('12345678900')); assert.ok(!R.cpfValido('11111111111')); assert.ok(!R.cpfValido('5299822472'));
  assert.ok(/CPF/.test(R.erroDocumento('PF', '12345678900'))); assert.ok(/Cadastre o CPF/.test(R.erroDocumento('PF', '')));
});
ok('cadastro do cliente: indicador de IE deduzido ou escolhido, contribuinte sem IE e código IBGE', () => {
  assert.strictEqual(R.indIeDe({ tipoPessoa: 'PF' }), 9);
  assert.strictEqual(R.indIeDe({ tipoPessoa: 'PJ', rgIe: '9044016688' }), 1);
  assert.strictEqual(R.indIeDe({ tipoPessoa: 'PJ', rgIe: 'Isento' }), 2);
  assert.strictEqual(R.indIeDe({ tipoPessoa: 'PJ', ie: '123', indIe: 9 }), 9);
  assert.strictEqual(R.indFinalDe({ revenda: true }, 1), 0); assert.strictEqual(R.indFinalDe({ revenda: true }, 9), 1); assert.strictEqual(R.indFinalDe({}, 1), 1);
  assert.ok(R.errosCliente({ tipoPessoa: 'PJ', cpfCnpj: '11222333000181', indIe: 1 }).some((e) => /sem a inscrição estadual/.test(e)));
  assert.ok(R.errosCliente({ tipoPessoa: 'PF', cpfCnpj: '52998224725', codIbge: '410690' }).some((e) => /IBGE/.test(e)));
  assert.deepStrictEqual(R.errosCliente({ tipoPessoa: 'PJ', cpfCnpj: '12ABC34501DE35', indIe: 1, ie: '9044016688' }), []);
});

// ---------- rateio e cálculo ----------
ok('rateio: R$ 1.000,00 de desconto em 3 itens iguais = 333,33 + 333,33 + 333,34 (maiores restos; empate vai para o fim)', () => {
  assert.deepStrictEqual(R.rateia(100000, [300000, 300000, 300000]), [33333, 33333, 33334]);
  assert.deepStrictEqual(R.rateia(100000, [100000, 200000, 700000]), [10000, 20000, 70000]);
  assert.deepStrictEqual(R.rateia(10, [1, 1, 1]), [3, 3, 4]);
  assert.deepStrictEqual(R.rateia(500, [0, 0]), [0, 500]);
});
ok('nota com 3 itens, desconto R$ 1.000,00 e frete R$ 100,01: soma das partes = totais e valor da nota fecha', () => {
  const linha = L({});
  const itens = ['Cozinha', 'Dormitório', 'Painel'].map((d, i) => ({ codigo: 'p' + i, descricao: d, ncm: '94034000', quantidade: 1, valorUnitario: 3000 }));
  const c = R.calcularNota({ itens, descontoC: 100000, freteC: 10001, linha, indFinal: 1 });
  assert.deepStrictEqual(c.erros, []);
  assert.deepStrictEqual(c.itens.map((x) => x.descontoC), [33333, 33333, 33334]);
  // frete 100,01 ÷ 3 = 33,3367 cada: sobram 2 centavos, um para cada um dos dois últimos (maiores restos, empate para o fim)
  assert.deepStrictEqual(c.itens.map((x) => x.freteC), [3333, 3334, 3334]);
  assert.strictEqual(c.totais.vNFC, 900000 - 100000 + 10001);
  assert.strictEqual(c.itens.reduce((a, x) => a + x.vOperC, 0), c.totais.vNFC);
});
ok('quantidade × unitário exato (3 × 333,3333333333 = 1.000,00; 1,005 → 1,01)', () => {
  assert.strictEqual(R.produtoC(3, 333.3333333333), 100000); assert.strictEqual(R.centavos(1.005), 101); assert.strictEqual(R.porcentagem(33334, 2.56), 853);
});
ok('bloqueios do cálculo: NCM sem 8 números, quantidade zero, valor negativo, desconto maior que os produtos, sem itens', () => {
  const linha = L({});
  const it = { codigo: 'p', descricao: 'Mesa', ncm: '94036000', quantidade: 1, valorUnitario: 500 };
  assert.ok(R.calcularNota({ itens: [Object.assign({}, it, { ncm: '9403600' })], linha, indFinal: 1 }).erros.some((e) => /NCM/.test(e)));
  assert.ok(R.calcularNota({ itens: [Object.assign({}, it, { quantidade: 0 })], linha, indFinal: 1 }).erros.some((e) => /quantidade/.test(e)));
  assert.ok(R.calcularNota({ itens: [Object.assign({}, it, { valorUnitario: -1 })], linha, indFinal: 1 }).erros.some((e) => /valor/.test(e)));
  assert.ok(R.calcularNota({ itens: [it], descontoC: 50000, linha, indFinal: 1 }).erros.some((e) => /desconto/.test(e)));
  assert.ok(R.calcularNota({ itens: [], linha, indFinal: 1 }).erros.some((e) => /ao menos um item/.test(e)));
});
ok('impostos gravados: ICMS 0 no 102, crédito no 101, PIS/COFINS 0 e DAS estimado = valor × alíquota do mês', () => {
  const c = R.calcularNota({ itens: [{ codigo: 'a', descricao: 'A', ncm: '94034000', quantidade: 1, valorUnitario: 1000 }, { codigo: 'b', descricao: 'B', ncm: '94035000', quantidade: 1, valorUnitario: 3000 }], linha: L({ csosn: '101', creditoAliq: 2 }), indFinal: 0 });
  const g = R.impostosGravados(c, { mes: '2026-11', aliquota: 0.045 });
  assert.deepStrictEqual(g.itens.map((x) => [x.valor, x.icms, x.creditoIcms, x.pis, x.cofins, x.dasEstimado]), [[1000, 0, 20, 0, 0, 45], [3000, 0, 60, 0, 0, 135]]);
  assert.strictEqual(g.totais.dasEstimado, 180); assert.strictEqual(g.aliquotaDas, 0.045); assert.strictEqual(g.mesDas, '2026-11');
  const sem = R.impostosGravados(c, { mes: '2026-11', aliquota: null, aviso: 'Anexo III sem tabela' });
  assert.strictEqual(sem.totais.dasEstimado, null); assert.ok(/Anexo III/.test(sem.avisoDas));
});
ok('migração: instalação sem tabela ganha "Venda de móveis" CSOSN 102, PIS/COFINS 49, sem fim, e a operação 5101/6101/6107', () => {
  const m = R.migrar({ padroes: { cfop: '5101', csosn: '102', pisCofinsCst: '49', naturezaOperacao: 'Venda de moveis de fabricacao propria' } });
  assert.ok(m.mudou);
  assert.deepStrictEqual([m.linhas.length, m.linhas[0].csosn, m.linhas[0].pisCofinsCst, m.linhas[0].fim, m.linhas[0].operacaoId], [1, '102', '49', '', '*']);
  assert.deepStrictEqual([m.operacoes.venda.cfopInterna, m.operacoes.venda.cfopContribuinte, m.operacoes.venda.cfopNaoContribuinte, m.operacoes.venda.padrao], ['5101', '6101', '6107', true]);
  assert.strictEqual(R.migrar({ padroes: { cfop: '5102', pisCofinsCst: '99' } }).operacoes.venda.cfopInterna, '5102');
  assert.strictEqual(R.migrar({ padroes: { pisCofinsCst: '99' } }).linhas[0].pisCofinsCst, '99');
  const ja = { linhas: [L({ id: 'q' })], operacoes: { venda: OP } };
  assert.ok(!R.migrar(ja).mudou);
  const cfg = { fiscal: { padroes: { cfop: '5101' } } };
  assert.ok(emissor.migrarFiscal(cfg) && Array.isArray(cfg.fiscal.linhas) && cfg.fiscal.operacoes.venda && !emissor.migrarFiscal(cfg));
});

// ---------- correções da revisão da PR #5 (D26) ----------
ok('rateio (D26): 990 itens de R$ 0,01 com desconto R$ 0,05 e frete R$ 0,07 fecha, sem item negativo', () => {
  const itens = Array.from({ length: 990 }, (_, i) => ({ codigo: 'i' + i, descricao: 'I' + i, ncm: '94034000', quantidade: 1, valorUnitario: 0.01 }));
  const c = R.calcularNota({ itens, descontoC: 5, freteC: 7, linha: L({}), indFinal: 1 });
  assert.deepStrictEqual(c.erros, []);
  assert.strictEqual(c.itens.reduce((a, x) => a + x.descontoC, 0), 5); assert.strictEqual(c.itens.reduce((a, x) => a + x.freteC, 0), 7);
  assert.ok(c.itens.every((x) => x.descontoC <= 1 && x.vOperC >= 0));
  assert.strictEqual(c.totais.vNFC, 990 - 5 + 7);
});
ok('rateio (D26): R$ 1.000,00 em 333,33/333,33/333,34, desconto R$ 10,00 e frete R$ 0,01 → 3,33/3,33/3,34, frete no último, vNF 990,01', () => {
  const itens = [333.33, 333.33, 333.34].map((v, i) => ({ codigo: 'i' + i, descricao: 'Item ' + i, ncm: '94034000', quantidade: 1, valorUnitario: v }));
  const c = R.calcularNota({ itens, descontoC: 1000, freteC: 1, linha: L({}), indFinal: 1 });
  assert.deepStrictEqual(c.erros, []);
  assert.deepStrictEqual(c.itens.map((x) => x.descontoC), [333, 333, 334]);
  assert.deepStrictEqual(c.itens.map((x) => x.freteC), [0, 0, 1]);
  assert.strictEqual(c.totais.vNFC, 99001);
  assert.deepStrictEqual(R.rateia(5, [1, 1, 1, 1, 1, 1, 1]), [0, 0, 1, 1, 1, 1, 1]); // empate: os do fim
  assert.deepStrictEqual(R.rateia(7, [100, 200, 300]), [1, 2, 4]); // 1,17 / 2,33 / 3,5 → o de maior fração (3,5) ganha o centavo
});
ok('alíquota do crédito (D26): 100% e acima recusados; 99,99% aceito; acima de 10% só avisa "confira com o contador"', () => {
  assert.ok(R.errosLinha(L({ csosn: '101', creditoAliq: 100 }), ['venda']).some((e) => /menor que 100/.test(e)));
  assert.ok(R.errosLinha(L({ csosn: '101', creditoAliq: 150 }), ['venda']).some((e) => /alíquota do crédito/.test(e)));
  assert.strictEqual(R.errosLinha(L({ csosn: '101', creditoAliq: 99.99 }), ['venda']).length, 0);
  assert.ok(R.avisosLinha(L({ csosn: '101', creditoAliq: 12 })).some((a) => /confira com o contador/i.test(a)));
  assert.deepStrictEqual(R.avisosLinha(L({ csosn: '101', creditoAliq: 3.95 })), []);
  assert.deepStrictEqual(R.avisosLinha(L({ csosn: '102' })), []);
});
ok('CFOP (D26): só os de venda da lista; 6107/6108 recusados para contribuinte e 6101/6102 para quem não é, com o CFOP certo', () => {
  assert.deepStrictEqual(R.CFOP_VENDA, ['5101', '5102', '5103', '5104', '5116', '5117', '6101', '6102', '6103', '6104', '6107', '6108', '6116', '6117']);
  for (const c of ['6999', '5405', '5949', '6949', '5401']) assert.ok(/não é de venda aceito/.test(R.erroCfop(c, c[0] === '5' ? 1 : 2, 9)), c);
  assert.ok(/Use o 6101/.test(R.erroCfop('6107', 2, 1))); assert.ok(/Use o 6102/.test(R.erroCfop('6108', 2, 1)));
  assert.ok(/Use o 6107/.test(R.erroCfop('6101', 2, 9))); assert.ok(/Use o 6108/.test(R.erroCfop('6102', 2, 2)));
  assert.ok(/isento/.test(R.erroCfop('6101', 2, 2)));
  for (const [c, d, i] of [['6101', 2, 1], ['6102', 2, 1], ['6107', 2, 9], ['6107', 2, 2], ['6108', 2, 9], ['5101', 1, 1], ['5102', 1, 9], ['6116', 2, 1], ['6103', 2, 1]]) assert.strictEqual(R.erroCfop(c, d, i), '', c + '/' + i);
  // a operação também não grava CFOP fora da lista nem o par trocado
  const m = R.normalizarOperacao({ id: 'm', nome: 'M', naturezaOperacao: 'M', cfopInterna: '5949', cfopContribuinte: '6107', cfopNaoContribuinte: '6101' });
  const e = R.errosOperacao(m);
  assert.ok(e.some((x) => /5949 não é de venda/.test(x)) && e.some((x) => /contribuinte de outra UF não pode ser o 6107/.test(x)) && e.some((x) => /não contribuinte de outra UF não pode ser o 6101/.test(x)));
});
ok('informações complementares (D26): obrigatórios primeiro, texto do Simples sem repetir, limite de 5000 sem cortar nada', () => {
  const cred = R.textoCredito(20481, 2.56);
  let m = R.montarInfCpl({ livre: R.TEXTO_SIMPLES, textoCredito: '', simples: true });
  assert.deepStrictEqual([m.texto, m.falta], [R.TEXTO_SIMPLES, 0]); // a nota de hoje: igual
  m = R.montarInfCpl({ livre: 'x'.repeat(2000), textoCredito: cred, simples: true });
  assert.strictEqual(m.texto, cred + ' ' + R.TEXTO_SIMPLES + ' ' + 'x'.repeat(2000)); assert.strictEqual(m.falta, 0);
  m = R.montarInfCpl({ livre: R.TEXTO_SIMPLES + ' Montagem inclusa.', textoCredito: cred, simples: true });
  assert.strictEqual(m.texto, cred + ' ' + R.TEXTO_SIMPLES + ' Montagem inclusa.');
  m = R.montarInfCpl({ livre: 'y'.repeat(4900), textoCredito: cred, simples: true });
  assert.strictEqual(m.falta, cred.length + 1 + R.TEXTO_SIMPLES.length + 1 + 4900 - 5000);
  assert.strictEqual(m.sobra, 5000 - cred.length - 1 - R.TEXTO_SIMPLES.length - 1);
});

// ---------- ficha por operação (F5): checklistOperacao e validarTabela, portados do SGPC (fiscal_calc.test.js, F1) ----------
{
  const D = '2026-11-09';
  const opV = R.operacaoPadrao({}), opM = Object.assign({}, opV, { id: 'montagem', nome: 'Venda com montagem', padrao: false });
  const ops = { venda: opV, montagem: opM };
  const herd = L({ id: 'padrao', nome: 'Venda de móveis', inicio: '2000-01-01' });
  const ck = (linhas, op, o) => R.checklistOperacao(Object.assign({ operacoes: ops, linhas }, o || {}), op || 'venda', D);
  ok('F5 checklist: instalação de hoje (só a linha herdada 102/49) → verde, com a herdada e o IBS/CBS só como informação', () => {
    const c = ck([herd]);
    assert.deepStrictEqual([c.sinal, c.faltas, c.avisos, c.proprias, c.herdadas], ['verde', [], [], 0, 1]);
    assert.ok(c.info.some((x) => /herdada/.test(x) && /Copiar para esta operação/.test(x)) && c.info.some((x) => /IBS\/CBS/.test(x) && /2027/.test(x)));
  });
  ok('F5 checklist: operação sem regra de ICMS (as regras são de outra operação) → vermelho com o que fazer', () => {
    const c = ck([L({ id: 'm1', operacaoId: 'montagem' })]);
    assert.strictEqual(c.sinal, 'vermelho');
    assert.ok(c.faltas.some((x) => /Falta a regra de ICMS \(CSOSN\)/.test(x) && /Nova regra/.test(x)), c.faltas.join(' | '));
    assert.strictEqual(ck([L({ id: 'm1', operacaoId: 'montagem' })], 'montagem').sinal, 'verde');
  });
  ok('F5 checklist: regras só vencidas → vermelho ("vencidas ou ainda não começaram")', () => {
    const c = ck([L({ id: 'v1', operacaoId: 'venda', inicio: '2025-01-01', fim: '2025-12-31' })]);
    assert.strictEqual(c.sinal, 'vermelho');
    assert.ok(c.faltas.some((x) => /vencidas ou ainda não começaram/.test(x)));
  });
  ok('F5 checklist: CSOSN 101 sem alíquota do crédito → vermelho', () => {
    const c = ck([herd, L({ id: 'c1', operacaoId: 'venda', uf: 'PR', destino: 'contribuinte', csosn: '101', creditoAliq: '' })]);
    assert.strictEqual(c.sinal, 'vermelho');
    assert.ok(c.faltas.some((x) => /101 precisa da alíquota do crédito/.test(x)), c.faltas.join(' | '));
    assert.strictEqual(ck([herd, L({ id: 'c1', operacaoId: 'venda', uf: 'PR', destino: 'contribuinte', csosn: '101', creditoAliq: 2.56 })]).sinal, 'verde');
  });
  ok('F5 checklist: regra vencendo em até 30 dias sem a seguinte → amarelo; com a seguinte cadastrada → verde', () => {
    const vence = L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-30' });
    let c = ck([vence]);
    assert.strictEqual(c.sinal, 'amarelo');
    assert.ok(c.avisos.some((x) => /vence em 30\/11\/2026/.test(x) && /01\/12\/2026/.test(x)), c.avisos.join(' | '));
    c = ck([vence, L({ id: 'b', operacaoId: 'venda', inicio: '2026-12-01' })]);
    assert.strictEqual(c.sinal, 'verde', c.avisos.join(' | '));
    assert.strictEqual(ck([L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-12-20' })]).sinal, 'verde'); // 41 dias: ainda não avisa
  });
  ok('F5 checklist: PIS/COFINS em branco → aviso (não falta) e a nota usa 49', () => {
    const l = L({ id: 'p', operacaoId: 'venda', pisCofinsCst: '' });
    assert.strictEqual(l.pisCofinsCst, '');
    assert.deepStrictEqual(R.errosLinha(l, ['venda']), []);
    const c = ck([l]);
    assert.deepStrictEqual([c.sinal, c.faltas.length], ['amarelo', 0]);
    assert.ok(c.avisos.some((x) => /sem CST de PIS\/COFINS/.test(x) && /49/.test(x)));
    const n = R.calcularNota({ itens: [{ descricao: 'Mesa', ncm: '94036000', quantidade: 1, valorUnitario: 100 }], linha: l, indFinal: 1 });
    assert.deepStrictEqual([n.itens[0].pis.cst, n.itens[0].cofins.cst], ['49', '49']);
  });
  ok('F5 checklist: CFOP fora da lista de venda → vermelho; nenhuma operação padrão → aviso; só regra de uma UF → aviso', () => {
    let c = R.checklistOperacao({ operacoes: { venda: Object.assign({}, opV, { cfopInterna: '5949' }) }, linhas: [herd] }, 'venda', D);
    assert.strictEqual(c.sinal, 'vermelho');
    assert.ok(c.faltas.some((x) => /5949 não é de venda/.test(x)));
    c = R.checklistOperacao({ operacoes: { venda: Object.assign({}, opV, { padrao: false }) }, linhas: [herd] }, 'venda', D);
    assert.ok(c.sinal === 'amarelo' && c.avisos.some((x) => /Nenhuma operação está marcada como padrão/.test(x)));
    c = ck([L({ id: 'pr', operacaoId: 'venda', uf: 'PR' })]);
    assert.ok(c.sinal === 'amarelo' && c.avisos.some((x) => /Qualquer UF/.test(x)));
    assert.strictEqual(R.checklistOperacao({ operacoes: ops, linhas: [herd] }, 'sumiu', D).sinal, 'vermelho');
  });
  const antes = { linhas: [herd], operacoes: { venda: opV } };
  const tab = (linhas, operacoes) => ({ operacoes: operacoes || [opV], linhas });
  ok('F5 validarTabela: regra nova sem operação recusada; a herdada que já existia continua aceita; dentro da operação aceita', () => {
    assert.deepStrictEqual(R.validarTabela(tab([herd]), antes), []);
    assert.deepStrictEqual(R.validarTabela(tab([herd, Object.assign({}, herd, { fim: '2026-12-31' })].slice(1)), antes), []); // mexer na herdada antiga: ok
    const e = R.validarTabela(tab([herd, L({ id: 'nova', nome: 'Nova', uf: 'SC' })]), antes);
    assert.ok(e.some((x) => /"Nova": regra nova precisa estar dentro de uma operação/.test(x)), e.join(' | '));
    assert.deepStrictEqual(R.validarTabela(tab([herd, L({ id: 'nova', nome: 'Nova', operacaoId: 'venda', uf: 'SC' })]), antes), []);
  });
  ok('F5 validarTabela: primeira gravação (nada gravado) entra inteira, inclusive regra sem operação', () => {
    const t = tab([L({ id: 'g1', nome: 'Geral' }), L({ id: 'g2', nome: 'SC', uf: 'SC' })]);
    assert.deepStrictEqual(R.validarTabela(t, null), []);
    assert.deepStrictEqual(R.validarTabela(t, { emitente: {} }), []); // config.fiscal sem linhas gravadas
    assert.ok(R.validarTabela(t, antes).length === 2);
  });
  ok('F5 validarTabela: observação da operação até 500 letras (501 recusada; não-texto recusado)', () => {
    assert.deepStrictEqual(R.validarTabela(tab([herd], [Object.assign({}, opV, { observacao: 'x'.repeat(500) })]), antes), []);
    let e = R.validarTabela(tab([herd], [Object.assign({}, opV, { observacao: 'x'.repeat(501) })]), antes);
    assert.ok(e.some((x) => /até 500 letras \(hoje tem 501\)/.test(x)), e.join(' | '));
    e = R.validarTabela(tab([herd], { venda: Object.assign({}, opV, { observacao: 12 }) }), antes);
    assert.ok(e.some((x) => /precisa ser um texto/.test(x)));
    assert.strictEqual(R.normalizarOperacao(Object.assign({}, opV, { observacao: '  ver com o contador \r\n' })).observacao, 'ver com o contador');
  });
  ok('F5 validarTabela: remover operação que tem regra recusado; sem regra, aceito; vigências que se cruzam e erros antigos continuam', () => {
    const m1 = L({ id: 'm1', operacaoId: 'montagem' });
    const ant2 = { linhas: [herd, m1], operacoes: ops };
    let e = R.validarTabela(tab([herd, m1], [opV]), ant2);
    assert.ok(e.some((x) => /a operação "montagem" não existe mais/.test(x)), e.join(' | '));
    assert.deepStrictEqual(R.validarTabela(tab([herd], [opV]), ant2), []);
    e = R.validarTabela(tab([herd, L({ id: 'm2', operacaoId: 'venda' }), L({ id: 'm3', operacaoId: 'venda', inicio: '2026-06-01' })]), antes);
    assert.ok(e.some((x) => /cruzam/.test(x)));
    assert.ok(R.validarTabela(tab([herd], [opV, Object.assign({}, opM, { padrao: true })]), antes).some((x) => /exatamente uma operação como padrão/.test(x)));
  });
  ok('F5 duplicar operação mantém as regras (ids novos) e a herdada copiada vira própria da pasta', () => {
    const v1 = L({ id: 'v1', operacaoId: 'venda', nome: 'Venda PR' }), v2 = L({ id: 'v2', operacaoId: 'venda', nome: 'Revenda 101', uf: 'PR', destino: 'contribuinte', csosn: '101', creditoAliq: 2.56 });
    const ant = { linhas: [herd, v1, v2], operacoes: { venda: opV } };
    // o que a tela faz em "Duplicar operação" (fcAcao em web/partes/fiscal-config.js): operação nova, não padrão, com cópia das regras próprias
    const dup = Object.assign({}, opV, { id: 'opdup', nome: 'Venda de móveis (cópia)', padrao: false });
    const copias = [v1, v2].map((l, i) => Object.assign({}, l, { id: 'lc' + i, operacaoId: 'opdup' }));
    const t = tab([herd, v1, v2].concat(copias), [opV, dup]);
    assert.deepStrictEqual(R.validarTabela(t, ant), []);
    const a = R.checklistOperacao(t, 'venda', D), b = R.checklistOperacao(t, 'opdup', D);
    assert.deepStrictEqual([b.sinal, b.proprias, b.faltas], [a.sinal, 2, a.faltas]);
    assert.strictEqual(R.linhaVigente(t.linhas.map(R.normalizarLinha), { operacaoId: 'opdup', uf: 'PR', destino: 'contribuinte', data: D }).id, 'lc1');
    // "Copiar para esta operação": a herdada vira regra própria (id novo, operacaoId da pasta) e passa a valer no lugar dela
    const copia = Object.assign({}, herd, { id: 'lh', operacaoId: 'montagem' });
    const t2 = tab([herd, copia], [opV, opM]);
    assert.deepStrictEqual(R.validarTabela(t2, { linhas: [herd], operacoes: ops }), []);
    const c = R.checklistOperacao(t2, 'montagem', D);
    assert.deepStrictEqual([c.sinal, c.proprias], ['verde', 1]);
    assert.ok(!c.info.some((x) => /herdada/.test(x)));
    assert.strictEqual(R.linhaVigente(t2.linhas.map(R.normalizarLinha), { operacaoId: 'montagem', uf: 'PR', destino: 'consumidor', data: D }).id, 'lh');
  });
  // ---------- F6: ajustes da revisão independente da PR #9 (casos de rev9/meus/borda.js) ----------
  ok('F6 · 1 (caso 8): herdada vencendo em 10 dias, mas a pasta tem regra própria completa valendo hoje → sem aviso de vencimento', () => {
    const c = ck([L({ id: 'h', nome: 'Herdada', inicio: '2000-01-01', fim: '2026-11-19' }), L({ id: 'a', operacaoId: 'venda' })]);
    assert.deepStrictEqual([c.sinal, c.avisos], ['verde', []]);
  });
  ok('F6 · 1 (caso 8b): própria vencendo em 10 dias com herdada sem fim cobrindo o dia seguinte → sem aviso de vencimento', () => {
    const c = ck([herd, L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-19' })]);
    assert.deepStrictEqual([c.sinal, c.avisos], ['verde', []]);
  });
  ok('F6 · 1 (revisão f9bf0e8): própria vence antes e a herdada vence depois, sem nada em seguida → avisa pela herdada (a emissão para no fim dela)', () => {
    const c = ck([L({ id: 'h', nome: 'Herdada', inicio: '2000-01-01', fim: '2026-11-25' }), L({ id: 'a', nome: 'x', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-15' })]);
    assert.strictEqual(c.sinal, 'amarelo');
    assert.ok(c.avisos.some((x) => /"Herdada" vence em 25\/11\/2026/.test(x)), c.avisos.join(' | '));
    // própria com fim depois da herdada: quem avisa é a própria, a herdada não
    const c2 = ck([L({ id: 'h', nome: 'Herdada', inicio: '2000-01-01', fim: '2026-11-15' }), L({ id: 'a', nome: 'x', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-25' })]);
    assert.ok(c2.avisos.some((x) => /"x" vence em 25\/11\/2026/.test(x)) && !c2.avisos.some((x) => /"Herdada"/.test(x)), c2.avisos.join(' | '));
  });
  ok('F6 · 1: a seguinte só conta se cobrir a mesma venda e começar logo depois do fim; herdada que a pasta não cobre continua avisando', () => {
    // própria vence e a seguinte é de outra UF: avisa
    let c = ck([L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-19' }), L({ id: 'b', operacaoId: 'venda', uf: 'SC', inicio: '2026-11-20' })]);
    assert.ok(c.avisos.some((x) => /"x" vence em 19\/11\/2026/.test(x)), c.avisos.join(' | '));
    // a seguinte começa um mês depois (buraco): avisa
    c = ck([L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-19' }), L({ id: 'b', operacaoId: 'venda', inicio: '2026-12-20' })]);
    assert.ok(c.avisos.some((x) => /"x" vence em 19\/11\/2026/.test(x)), c.avisos.join(' | '));
    // herdada vencendo e a única própria é só de SC: a venda fora de SC depende da herdada → avisa
    c = ck([L({ id: 'h', nome: 'Herdada', inicio: '2000-01-01', fim: '2026-11-19' }), L({ id: 'a', operacaoId: 'venda', uf: 'SC' })]);
    assert.ok(c.avisos.some((x) => /"Herdada" vence em 19\/11\/2026/.test(x)), c.avisos.join(' | '));
    // herdada da outra pasta (própria de montagem) não serve de seguinte para a venda
    c = ck([L({ id: 'a', operacaoId: 'venda', inicio: '2026-01-01', fim: '2026-11-19' }), L({ id: 'm', operacaoId: 'montagem', inicio: '2026-11-20' })]);
    assert.ok(c.avisos.some((x) => /"x" vence em 19\/11\/2026/.test(x)), c.avisos.join(' | '));
  });
  ok('F6 · 3 (D32): pasta não padrão só com herdada → amarelo "usa as regras gerais"; a padrão continua verde só com a informação', () => {
    let c = ck([herd], 'montagem');
    assert.strictEqual(c.sinal, 'amarelo');
    assert.ok(c.avisos.includes('Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta.'), c.avisos.join(' | '));
    c = ck([herd], 'venda');
    assert.deepStrictEqual([c.sinal, c.avisos], ['verde', []]);
    assert.ok(c.info.some((x) => /herdada/.test(x)));
    // regra própria que ainda não começou: a pasta não padrão continua apoiada só na herdada → amarelo
    c = ck([herd, L({ id: 'm', operacaoId: 'montagem', inicio: '2027-01-01' })], 'montagem');
    assert.ok(c.sinal === 'amarelo' && c.avisos.some((x) => /usa as regras gerais/.test(x)), c.avisos.join(' | '));
    // com regra própria valendo: verde
    assert.strictEqual(ck([herd, L({ id: 'm', operacaoId: 'montagem' })], 'montagem').sinal, 'verde');
  });
  ok('F6 · 6: checklistOperacao com hoje inválido ou ausente não lança (usa a data de Brasília de agora)', () => {
    for (const h of [undefined, null, '', 'ontem', '2026-02-30', 12]) {
      const c = R.checklistOperacao({ operacoes: ops, linhas: [herd] }, 'venda', h);
      assert.strictEqual(c.sinal, 'verde', String(h));
    }
    // a data de agora em Brasília: regra que vale só hoje (UTC−3) é encontrada sem passar a data
    const agora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
    const c = R.checklistOperacao({ operacoes: ops, linhas: [L({ id: 'h1', inicio: agora, fim: '' })] }, 'venda');
    assert.strictEqual(c.faltas.length, 0, c.faltas.join(' | '));
  });
  ok('F6 · 5: linha ou operação nula/não-objeto não derruba checklistOperacao nem validarTabela (validarTabela recusa com mensagem)', () => {
    const c = ck([herd, null, 'x', 7]);
    assert.strictEqual(c.sinal, 'verde');
    for (const lixo of [null, 'x', 7, []]) {
      let e = R.validarTabela(tab([herd, lixo]), antes);
      assert.ok(e.some((x) => /Tabela de impostos inválida/.test(x)), JSON.stringify(lixo) + ': ' + e.join(' | '));
      e = R.validarTabela(tab([herd], [opV, lixo]), antes);
      assert.ok(e.some((x) => /Lista de operações inválida/.test(x)), JSON.stringify(lixo) + ': ' + e.join(' | '));
    }
  });
  ok('F6 · 7: regra própria que vira herdada pela API → recusada; id de herdada reciclado com outra UF/cliente → recusado', () => {
    const v1 = L({ id: 'v1', operacaoId: 'venda', nome: 'Própria', uf: 'SC' });
    const ant = { linhas: [herd, v1], operacoes: ops };
    let e = R.validarTabela(tab([herd, Object.assign({}, v1, { operacaoId: '*' })], [opV, opM]), ant);
    assert.ok(e.some((x) => /"Própria": era da operação "venda"/.test(x)), e.join(' | '));
    e = R.validarTabela(tab([herd, Object.assign({}, v1, { operacaoId: '' })], [opV, opM]), ant);
    assert.ok(e.some((x) => /"Própria": era da operação "venda"/.test(x)), e.join(' | '));
    // caso B: tira a herdada "padrao" e manda outra com o mesmo id para SC
    e = R.validarTabela(tab([L({ id: 'padrao', nome: 'Nova SC', uf: 'SC' }), v1], [opV, opM]), ant);
    assert.ok(e.some((x) => /"Nova SC"/.test(x) && /regra geral/.test(x)), e.join(' | '));
    e = R.validarTabela(tab([L({ id: 'padrao', nome: 'Nova', destino: 'contribuinte' }), v1], [opV, opM]), ant);
    assert.ok(e.some((x) => /regra geral/.test(x)), e.join(' | '));
    // na herdada antiga continua dando para mudar vigência, CSOSN e PIS/COFINS; e a própria pode mudar de pasta
    assert.deepStrictEqual(R.validarTabela(tab([Object.assign({}, herd, { fim: '2026-12-31', csosn: '103', pisCofinsCst: '99' }), v1], [opV, opM]), ant), []);
    assert.deepStrictEqual(R.validarTabela(tab([herd, Object.assign({}, v1, { operacaoId: 'montagem' })], [opV, opM]), ant), []);
  });
  ok('F6 · 8: observação com quebras CRLF conta cada quebra como uma letra (500 com CRLF aceita; 501 recusada)', () => {
    const s500 = ('x'.repeat(49) + '\r\n').repeat(9) + 'x'.repeat(50);
    assert.strictEqual(s500.replace(/\r\n/g, '\n').length, 500);
    assert.deepStrictEqual(R.validarTabela(tab([herd], [Object.assign({}, opV, { observacao: s500 })]), antes), []);
    const e = R.validarTabela(tab([herd], [Object.assign({}, opV, { observacao: s500 + 'y' })]), antes);
    assert.ok(e.some((x) => /até 500 letras \(hoje tem 501\)/.test(x)), e.join(' | '));
  });
  ok('F6 · 9 (caso 9): regras parciais que juntas cobrem consumidor e contribuinte → sem o aviso "valem só para algumas vendas"', () => {
    let c = ck([L({ id: 'a', operacaoId: 'venda', destino: 'consumidor' }), L({ id: 'b', operacaoId: 'venda', destino: 'contribuinte' })]);
    assert.deepStrictEqual([c.sinal, c.avisos], ['verde', []]);
    // só consumidor, ou consumidor de qualquer UF + contribuinte só de SC: continua avisando
    c = ck([L({ id: 'a', operacaoId: 'venda', destino: 'consumidor' })]);
    assert.ok(c.avisos.some((x) => /valem só para algumas vendas/.test(x)));
    c = ck([L({ id: 'a', operacaoId: 'venda', destino: 'consumidor' }), L({ id: 'b', operacaoId: 'venda', destino: 'contribuinte', uf: 'SC' })]);
    assert.ok(c.avisos.some((x) => /valem só para algumas vendas/.test(x)));
  });
}

// ---------- Simples Nacional em 2027 (portado do SGPC: C2, D1 e E2) ----------
ok('2027 · reforma começa em 01/01/2027 (31/12/2026 ainda não)', () => {
  assert.deepStrictEqual([R.cobraReforma('2026-12-31'), R.cobraReforma('2027-01-01'), R.cobraReforma('2027-01-01T10:00:00-03:00'), R.cobraReforma(''), R.cobraReforma('lixo')], [false, true, true, false, false]);
});
ok('2027 · CST do PIS/COFINS: o da operação vence o geral; antes do início dela vale o geral; código fora da lista não vale', () => {
  const cfg = { pisCofinsCst2027: '49', operacoes: { venda: { id: 'venda', pisCofinsCst2027: '99', pisCofinsCst2027Inicio: '2027-03-01' }, outra: { id: 'outra', pisCofinsCst2027: '01' } } };
  assert.deepStrictEqual(R.pisCofinsCst2027Item(cfg, 'venda', '2027-03-01'), { cst: '99', origem: 'operacao' });
  assert.deepStrictEqual(R.pisCofinsCst2027Item(cfg, 'venda', '2027-02-28'), { cst: '49', origem: 'geral' });
  assert.deepStrictEqual(R.pisCofinsCst2027Item(cfg, 'outra', '2027-05-01'), { cst: '49', origem: 'geral' });
  assert.deepStrictEqual(R.pisCofinsCst2027Item({ operacoes: cfg.operacoes }, 'outra', '2027-05-01'), { cst: '', origem: null });
  // lista de operações (formato da tela) também serve; operação que não existe cai no geral
  assert.deepStrictEqual(R.pisCofinsCst2027Item({ pisCofinsCst2027: '08', operacoes: [{ id: 'venda', pisCofinsCst2027: '07' }] }, 'venda', '2027-01-02'), { cst: '07', origem: 'operacao' });
  assert.deepStrictEqual(R.pisCofinsCst2027Item({ pisCofinsCst2027: '08' }, 'nenhuma', '2027-01-02'), { cst: '08', origem: 'geral' });
});
ok('2027 · nota até 31/12/2026 não muda nada; de 2027 sem CST trava com a mensagem do caminho na tela', () => {
  assert.deepStrictEqual(R.simples2027Nota({}, 'venda', '2026-12-31', 1), { aplica: false, cst: '', origem: null, problemas: [], avisos: [], liberacao: null });
  const r = R.simples2027Nota({}, 'venda', '2027-01-04', 2);
  assert.ok(r.aplica && !r.cst && r.problemas[0] === R.ERRO_SIMPLES_PISCOFINS_2027 && /CST do PIS\/COFINS em 2027/.test(r.problemas[0]));
});
ok('2027 · produção bloqueada sem liberação; homologação só avisa; liberação válida libera com aviso de quem e quando', () => {
  const cfg = { pisCofinsCst2027: '49' };
  let r = R.simples2027Nota(cfg, 'venda', '2027-01-04', 1);
  assert.deepStrictEqual([r.cst, r.problemas, r.avisos], ['49', [R.ERRO_SIMPLES_2027_PRODUCAO], []]);
  r = R.simples2027Nota(cfg, 'venda', '2027-01-04', 2);
  assert.ok(!r.problemas.length && /^Homologação:/.test(r.avisos[0]));
  const lib = { liberar: true, justificativa: 'Contador confirmou o teste na SEFAZ', por: 'Ana', em: '2027-01-02T10:00:00.000Z' };
  r = R.simples2027Nota(Object.assign({ simples2027Liberacao: lib }, cfg), 'venda', '2027-01-04', 1);
  assert.ok(!r.problemas.length && /Ana em 02\/01\/2027/.test(r.avisos[0]) && r.liberacao.justificativa === lib.justificativa);
  // a Focus com os campos novos: nada a travar (ponto único FOCUS_TEM_CAMPOS_SIMPLES_2027)
  assert.strictEqual(R.emissaoSimples2027({ data: '2027-01-04', ambiente: 1 }, true), null);
  assert.strictEqual(R.FOCUS_TEM_CAMPOS_SIMPLES_2027, false);
});
ok('2027 · liberação: justificativa de 10 a 500 letras, "liberar" marcado, campos conhecidos; a mesma justificativa guarda quem e quando de antes', () => {
  assert.deepStrictEqual(R.errosSimples2027Liberacao(null), []);
  assert.ok(R.errosSimples2027Liberacao({ liberar: true, justificativa: 'curta' }).some((e) => /10 a 500/.test(e)));
  assert.ok(R.errosSimples2027Liberacao({ liberar: false, justificativa: 'x'.repeat(20) }).some((e) => /marque "liberar"/.test(e)));
  assert.ok(R.errosSimples2027Liberacao({ liberar: true, justificativa: 'x'.repeat(20), extra: 1 }).some((e) => /campo desconhecido/.test(e)));
  assert.ok(R.errosSimples2027Liberacao('sim').some((e) => /formato inválido/.test(e)));
  const ant = { liberar: true, justificativa: 'Contador confirmou o teste', por: 'Ana', em: '2027-01-02T10:00:00.000Z' };
  assert.deepStrictEqual(R.prepararSimples2027Liberacao(ant, { liberar: true, justificativa: ' Contador confirmou o teste ' }, { por: 'Bia', em: '2027-02-01T00:00:00.000Z' }), ant);
  assert.deepStrictEqual(R.prepararSimples2027Liberacao(ant, { liberar: true, justificativa: 'Outro motivo, novo' }, { por: 'Bia', em: '2027-02-01T00:00:00.000Z' }), { liberar: true, justificativa: 'Outro motivo, novo', por: 'Bia', em: '2027-02-01T00:00:00.000Z' });
  // sem quem/quando gravados, a liberação não vale (a nota trava)
  assert.strictEqual(R.simples2027Liberada({ liberar: true, justificativa: 'x'.repeat(20) }), null);
});
ok('2027 · código próprio da operação: só da lista, com a fonte (5 a 300 letras) e início válido; operação sem código fica como antes', () => {
  const op = (x) => R.normalizarOperacao(Object.assign({}, OP, x));
  assert.deepStrictEqual(Object.keys(op({})).filter((k) => /2027/.test(k)), []);
  assert.deepStrictEqual(R.errosOperacao(op({ pisCofinsCst2027: '49', pisCofinsCst2027Fonte: 'Contador, e-mail de 10/12/2026' })), []);
  assert.ok(R.errosOperacao(op({ pisCofinsCst2027: '49' })).some((e) => /de onde veio o CST/.test(e)));
  assert.ok(R.errosOperacao(op({ pisCofinsCst2027: '01', pisCofinsCst2027Fonte: 'Contador' })).some((e) => /não é aceito/.test(e)));
  assert.ok(R.errosOperacao(op({ pisCofinsCst2027: '49', pisCofinsCst2027Fonte: 'Contador', pisCofinsCst2027Inicio: '2027-02-30' })).some((e) => /AAAA-MM-DD/.test(e)));
  assert.strictEqual(op({ pisCofinsCst2027: '9', pisCofinsCst2027Fonte: 'x' }).pisCofinsCst2027, '09');
});

// ---------- emissor (rascunho e XML), sem servidor ----------
(async () => {
  let fiscal = null;
  try { fiscal = await import(path.join(RAIZ, 'servidor/fiscal/src/index.ts')); } catch (e) { console.log('FALHOU pacote fiscal não carregou: ' + e.message); falhas++; }
  const cen = JSON.parse(fs.readFileSync(path.join(FIX, 'nota-hoje.json'), 'utf8'));
  const ctxDe = (c, mexe) => { const x = { fiscal, cfg: JSON.parse(JSON.stringify(c.cfg)), db: { cols: JSON.parse(JSON.stringify(c.cols)) }, segredoAberto: (v) => v, gravarConfig() {}, aplicar() {} }; if (mexe) mexe(x); return x; };
  const xmlDe = (ctx, c, pid, aj) => { const r = emissor.rascunho(ctx, pid || c.projetoId, aj || {}); return { r, d: r.problemas.length ? null : emissor.dadosNfe(ctx, r, c.numero, c.codigo, c.emissao) }; };
  // o XSD exige a assinatura: certificado autoassinado só para o teste (openssl), apagado logo depois
  let cred = null;
  if (temXmllint && fiscal) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-cert-'));
    try {
      const g = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(d, 'k.pem'), '-out', path.join(d, 'c.pem'), '-subj', '/CN=TESTE KLISTOCCH', '-days', '2'], { stdio: 'ignore' });
      if (g.status === 0) cred = { chavePrivadaPem: fs.readFileSync(path.join(d, 'k.pem'), 'utf8'), certificadoPem: fs.readFileSync(path.join(d, 'c.pem'), 'utf8') };
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
  if (!temXmllint || !cred) console.log('(xmllint ou openssl ausente: conferência no XSD pulada)');
  const validaXsd = (xml) => {
    if (!temXmllint || !cred) return true;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-xsd-')), a = path.join(d, 'n.xml');
    fs.writeFileSync(a, fiscal.assinarNfe(xml, cred));
    const r = spawnSync('xmllint', ['--noout', '--schema', XSD, a], { encoding: 'utf8' });
    fs.rmSync(d, { recursive: true, force: true });
    if (r.status !== 0) throw new Error('XSD: ' + (r.stderr || '').slice(0, 300));
    return true;
  };
  if (fiscal) {
    // regressão: a nota de hoje (5101/102/49, PR, consumidor final) sai igual byte a byte
    for (const nome of Object.keys(cen)) {
      ok('regressão "' + nome + '": XML próprio byte a byte igual ao de antes da tabela (e corpo da Focus igual)', () => {
        for (const comMigracao of [false, true]) {
          const ctx = ctxDe(cen[nome], comMigracao ? (x) => emissor.migrarFiscal(x.cfg) : null);
          const { r, d } = xmlDe(ctx, cen[nome]);
          assert.deepStrictEqual(r.problemas, []);
          const xml = fiscal.gerarXmlNfe(d).xml;
          const antes = fs.readFileSync(path.join(FIX, 'nota-hoje-' + nome + '.xml'), 'utf8');
          // data e chave vêm fixas do cenário; se mudassem, só elas poderiam diferir
          const sem = (x) => x.replace(/Id="NFe\w{44}"/, '').replace(/<dhEmi>[^<]*<\/dhEmi>/, '').replace(/<cDV>\d<\/cDV>/, '');
          assert.strictEqual(sem(xml), sem(antes));
          assert.strictEqual(xml, antes);
          assert.deepStrictEqual(JSON.parse(JSON.stringify(focus.corpoNfe(d))), JSON.parse(fs.readFileSync(path.join(FIX, 'nota-hoje-' + nome + '-focus.json'), 'utf8')));
        }
        return validaXsd(fiscal.gerarXmlNfe(xmlDe(ctxDe(cen[nome]), cen[nome]).d).xml);
      });
    }
    const base = cen['producao-avista'];
    const comCliente = (cli, mexeCfg) => ctxDe(base, (x) => { Object.assign(x.db.cols.clientes.c2, cli); emissor.migrarFiscal(x.cfg); if (mexeCfg) mexeCfg(x.cfg.fiscal); });
    ok('rascunho: cliente de SC sem IE → 6107, idDest 2, consumidor final, explicação do CFOP e sem DIFAL (ADI 5464); XML válido', () => {
      const ctx = comCliente({ cidade: 'Joinville', uf: 'SC', cep: '89201000', codIbge: '4209102' });
      const { r, d } = xmlDe(ctx, base);
      assert.deepStrictEqual(r.problemas, []);
      assert.deepStrictEqual([r.cfop.cfop, r.idDest, r.indFinal, r.destinatario.indIe, r.aliquotaInterestadual], ['6107', 2, 1, 9, 12]);
      assert.ok(r.explicacao.some((x) => /6107/.test(x) && /não contribuinte/.test(x)) && r.explicacao.some((x) => /ADI 5464/.test(x)));
      const xml = fiscal.gerarXmlNfe(d).xml;
      assert.ok(xml.includes('<idDest>2</idDest>') && xml.includes('<CFOP>6107</CFOP>') && xml.includes('<indIEDest>9</indIEDest>') && !/ICMSUFDest/.test(xml));
      return validaXsd(xml);
    });
    ok('rascunho: empresa de SC com IE que revende → 6101, indIEDest 1 com a IE, indFinal 0; XML válido', () => {
      const ctx = comCliente({ tipoPessoa: 'PJ', cpfCnpj: '12ABC34501DE35', indIe: 1, ie: '254.123.456', revenda: true, cidade: 'Joinville', uf: 'SC', cep: '89201000', codIbge: '4209102' });
      const { r, d } = xmlDe(ctx, base);
      assert.deepStrictEqual(r.problemas, []);
      assert.deepStrictEqual([r.cfop.cfop, r.idDest, r.indFinal, r.destinatario.ie], ['6101', 2, 0, '254123456']);
      const xml = fiscal.gerarXmlNfe(d).xml;
      assert.ok(xml.includes('<CNPJ>12ABC34501DE35</CNPJ>') && xml.includes('<indIEDest>1</indIEDest><IE>254123456</IE>') && xml.includes('<indFinal>0</indFinal>'));
      const fc = focus.corpoNfe(d);
      assert.deepStrictEqual([fc.local_destino, fc.consumidor_final, fc.indicador_inscricao_estadual_destinatario, fc.inscricao_estadual_destinatario, fc.items[0].cfop, fc.cnpj_destinatario], [2, 0, 1, '254123456', '6101', '12ABC34501DE35']);
      return validaXsd(xml);
    });
    ok('rascunho: CSOSN 101 para quem revende → pCredSN/vCredICMSSN, texto do crédito no infCpl e campos da Focus; XML válido', () => {
      const ctx = comCliente({ tipoPessoa: 'PJ', cpfCnpj: '11222333000181', indIe: 1, ie: '9044016688', revenda: true }, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { csosn: '101', creditoAliq: 2.56 })]; });
      const { r, d } = xmlDe(ctx, base);
      assert.deepStrictEqual(r.problemas, []);
      assert.strictEqual(r.totais.creditoIcms, 204.81); // 2,56% de 8.000,50
      const xml = fiscal.gerarXmlNfe(d).xml;
      assert.ok(xml.includes('<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>2.5600</pCredSN><vCredICMSSN>204.81</vCredICMSSN></ICMSSN101>'));
      assert.ok(xml.includes('Permite o aproveitamento do credito de ICMS no valor de R$ 204,81; correspondente a aliquota de 2,56%'));
      const it = focus.corpoNfe(d).items[0];
      assert.deepStrictEqual([it.icms_situacao_tributaria, it.icms_aliquota_credito_simples, it.icms_valor_credito_simples], ['101', 2.56, 204.81]);
      return validaXsd(xml);
    });
    ok('bloqueio: CSOSN 101 para consumidor final não deixa emitir (mensagem com a tela)', () => {
      const ctx = comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { csosn: '101', creditoAliq: 2.56 })]; });
      const { r } = xmlDe(ctx, base);
      assert.ok(r.problemas.some((e) => /CSOSN 101/.test(e) && /Configurações → Nota fiscal eletrônica → Operações fiscais e impostos/.test(e)));
    });
    ok('bloqueio: sem linha vigente (vencida) e CSOSN fora da lista gravado à mão', () => {
      let r = xmlDe(comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { fim: '2020-12-31' })]; }), base).r;
      assert.ok(r.problemas.some((e) => /nenhuma vale em/.test(e) && /Operações fiscais e impostos/.test(e)));
      r = xmlDe(comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { csosn: '500' })]; }), base).r;
      assert.ok(r.problemas.some((e) => /CSOSN 500 não é aceito/.test(e)));
      r = xmlDe(comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { uf: 'SC' })]; }), base).r;
      assert.ok(r.problemas.some((e) => /Nenhuma regra de impostos vale/.test(e)));
    });
    ok('bloqueio: NCM com 7 números, desconto negativo, quantidade zero, CPF inválido e IBGE de outra UF', () => {
      const ctx = comCliente({});
      assert.ok(emissor.rascunho(ctx, 'p2', { item: { ncm: '9403600' } }).problemas.some((e) => /NCM/.test(e)));
      assert.ok(emissor.rascunho(ctx, 'p2', { desconto: -5 }).problemas.some((e) => /Desconto inválido/.test(e)));
      assert.ok(emissor.rascunho(ctx, 'p2', { itens: [{ descricao: 'Mesa', quantidade: 0, valorUnitario: 10 }] }).problemas.some((e) => /quantidade/.test(e)));
      assert.ok(emissor.rascunho(comCliente({ cpfCnpj: '12345678900' }), 'p2').problemas.some((e) => /CPF do cliente inválido/.test(e)));
      assert.ok(emissor.rascunho(comCliente({ codIbge: '4209102' }), 'p2').problemas.some((e) => /não é de uma cidade de PR/.test(e)));
    });
    ok('vários itens com desconto e frete: XML com vDesc/vFrete por item, modFrete 0, total certo e válido no XSD', () => {
      const ctx = comCliente({});
      const aj = { itens: [{ descricao: 'Cozinha planejada', valorUnitario: 3000 }, { descricao: 'Dormitório casal', valorUnitario: 3000 }, { descricao: 'Painel de TV', quantidade: 2, valorUnitario: 1500 }], desconto: 1000, frete: 100.01 };
      const { r, d } = xmlDe(ctx, base, 'p2', aj);
      assert.deepStrictEqual(r.problemas, []);
      assert.deepStrictEqual([r.itens[0].ncm, r.itens[1].ncm, r.itens[2].ncm], ['94034000', '94035000', '94035000']);
      assert.strictEqual(r.totais.valorNota, 8100.01);
      const g = fiscal.gerarXmlNfe(d);
      assert.strictEqual(g.vNF, 8100.01);
      assert.ok(g.xml.includes('<vDesc>333.34</vDesc>') && g.xml.includes('<vFrete>33.34</vFrete>') && !g.xml.includes('<vFrete>33.35</vFrete>') && g.xml.includes('<modFrete>0</modFrete>'));
      const fc = focus.corpoNfe(d);
      assert.strictEqual(fc.formas_pagamento[0].valor_pagamento, 8100.01);
      assert.deepStrictEqual(fc.items.map((x) => x.valor_desconto), [333.33, 333.33, 333.34]);
      const reg = emissor.registroNota(ctx, r);
      assert.strictEqual(reg.valor, 8100.01);
      assert.strictEqual(reg.impostos.itens.reduce((a, x) => a + R.centavos(x.valor), 0), 810001);
      return validaXsd(g.xml);
    });
    ok('impostos gravados pelo emissor: DAS do mês pela alíquota do financeiro (Anexo II, 1ª faixa 4,5%)', () => {
      const ctx = comCliente({});
      const r = emissor.rascunho(ctx, 'p2');
      const reg = emissor.registroNota(ctx, r);
      assert.deepStrictEqual([reg.impostos.aliquotaDas, reg.impostos.totais.dasEstimado, reg.impostos.itens[0].icms, reg.impostos.itens[0].creditoIcms], [0.045, 360.02, 0, 0]);
    });
    // ---------- D26 no emissor (os casos do revisor: xml-3itens.js) ----------
    const com101 = (aliq, cli) => comCliente(Object.assign({ tipoPessoa: 'PJ', cpfCnpj: '11222333000181', indIe: 1, ie: '9044016688', revenda: true }, cli || {}), (f) => { f.linhas = [Object.assign({}, f.linhas[0], { csosn: '101', creditoAliq: aliq })]; });
    ok('D26 · CSOSN 101 com 2000 caracteres de texto livre: o texto do crédito e o do Simples vêm primeiro e nada se perde; XML válido', () => {
      const ctx = com101(2.56);
      const { r, d } = xmlDe(ctx, base, 'p2', { informacoesComplementares: 'x'.repeat(2000) });
      assert.deepStrictEqual(r.problemas, []);
      assert.ok(d.informacoesComplementares.startsWith('Permite o aproveitamento do credito de ICMS no valor de R$ 204,81'));
      assert.ok(d.informacoesComplementares.includes(R.TEXTO_SIMPLES) && d.informacoesComplementares.endsWith('x'.repeat(2000)));
      assert.strictEqual(d.informacoesComplementares, r.textoCredito + ' ' + R.TEXTO_SIMPLES + ' ' + 'x'.repeat(2000));
      const xml = fiscal.gerarXmlNfe(d).xml;
      assert.ok(/<infCpl>Permite o aproveitamento/.test(xml));
      assert.strictEqual(focus.corpoNfe(d).informacoes_adicionais_contribuinte, d.informacoesComplementares);
      return validaXsd(xml);
    });
    ok('D26 · texto livre que não cabe com o obrigatório: o rascunho bloqueia com "encurte … em N caracteres" e o dadosNfe não monta', () => {
      const ctx = com101(2.56);
      const r = emissor.rascunho(ctx, 'p2', { informacoesComplementares: 'y'.repeat(4900) });
      const N = r.textoCredito.length + 1 + R.TEXTO_SIMPLES.length + 1 + 4900 - 5000;
      assert.ok(r.problemas.some((e) => new RegExp('Encurte as informações complementares em ' + N + ' caracteres').test(e)), r.problemas.join(' | '));
      assert.throws(() => emissor.dadosNfe(ctx, r, 8, '87654321', base.emissao), /Encurte/);
      // cabendo exatamente no limite, sai
      const ok5000 = emissor.rascunho(ctx, 'p2', { informacoesComplementares: 'y'.repeat(4900 - N) });
      assert.deepStrictEqual(ok5000.problemas, []);
      assert.strictEqual(emissor.dadosNfe(ctx, ok5000, 8, '87654321', base.emissao).informacoesComplementares.length, 5000);
    });
    ok('D26 · CSOSN 102 com texto próprio do escritório (sem o do Simples): o texto do Simples entra na frente', () => {
      const { r, d } = xmlDe(comCliente({}), base, 'p2', { informacoesComplementares: 'Montagem inclusa.' });
      assert.deepStrictEqual(r.problemas, []);
      assert.strictEqual(d.informacoesComplementares, R.TEXTO_SIMPLES + ' Montagem inclusa.');
    });
    ok('D26 · CFOP digitado: 6107 para empresa de SC contribuinte e 6999 são bloqueados no rascunho, com o CFOP certo', () => {
      const ctx = comCliente({ tipoPessoa: 'PJ', cpfCnpj: '11222333000181', indIe: 1, ie: '254123456', revenda: true, cidade: 'Joinville', uf: 'SC', cep: '89201000', codIbge: '4209102' });
      let r = emissor.rascunho(ctx, 'p2', { item: { cfop: '6107' } });
      assert.ok(r.problemas.some((e) => /6107/.test(e) && /Use o 6101/.test(e)), r.problemas.join(' | '));
      r = emissor.rascunho(ctx, 'p2', { item: { cfop: '6999' } });
      assert.ok(r.problemas.some((e) => /6999 não é de venda aceito/.test(e)), r.problemas.join(' | '));
      r = emissor.rascunho(ctx, 'p2', { item: { cfop: '6102' } });
      assert.deepStrictEqual(r.problemas, []);
      const pf = comCliente({ cidade: 'Joinville', uf: 'SC', cep: '89201000', codIbge: '4209102' });
      r = emissor.rascunho(pf, 'p2', { item: { cfop: '6101' } });
      assert.ok(r.problemas.some((e) => /Use o 6107/.test(e)), r.problemas.join(' | '));
    });
    ok('D26 · alíquota do crédito 100%: bloqueada no rascunho (antes de reservar número); 12% só avisa', () => {
      let r = emissor.rascunho(com101(100), 'p2', {});
      assert.ok(r.problemas.some((e) => /menor que 100/.test(e)), r.problemas.join(' | '));
      r = emissor.rascunho(com101(12), 'p2', {});
      assert.deepStrictEqual(r.problemas, []);
      assert.ok(r.avisos.some((a) => /Confira com o contador/.test(a)));
    });
    ok('D26 · Nuvem Fiscal (corpo é o XML): recusa do gerador do XML aparece no rascunho (ensaio), nunca depois de reservar o número', () => {
      const sefazCfg = (f) => { f.provedor = 'nuvemfiscal'; f.api = { nuvemfiscal: { clientId: 'id-de-teste', clientSecret: 'segredo-de-teste' } }; };
      const ctx = ctxDe(base, (x) => { emissor.migrarFiscal(x.cfg); sefazCfg(x.cfg.fiscal, x); });
      assert.deepStrictEqual(emissor.rascunho(ctx, 'p2', {}).problemas, []);
      // cartão sem os dados do cartão: só o gerador do XML recusa
      const r = emissor.rascunho(ctx, 'p2', { meioPagamento: '03' });
      assert.ok(r.problemas.some((e) => /conferência do leiaute/.test(e) && /cartão/.test(e) && /nenhum número foi usado/.test(e)), r.problemas.join(' | '));
      // linha de 101 com 100% gravada à mão (sem passar pela tela): bloqueada na tabela e o ensaio não roda com problema
      const ctx2 = ctxDe(base, (x) => { Object.assign(x.db.cols.clientes.c2, { tipoPessoa: 'PJ', cpfCnpj: '11222333000181', indIe: 1, ie: '9044016688', revenda: true }); emissor.migrarFiscal(x.cfg); sefazCfg(x.cfg.fiscal, x); x.cfg.fiscal.linhas = [Object.assign({}, x.cfg.fiscal.linhas[0], { csosn: '101', creditoAliq: 100 })]; });
      const antes = ctx2.cfg.fiscal.proximoNumero;
      assert.ok(emissor.rascunho(ctx2, 'p2', {}).problemas.length > 0);
      assert.strictEqual(ctx2.cfg.fiscal.proximoNumero, antes);
    });
    ok('F5 rascunho: operação com ficha vermelha (sem regra de ICMS) bloqueia a emissão com a lista de faltas; a padrão segue verde', () => {
      const ctx = comCliente({}, (f) => {
        f.operacoes.montagem = Object.assign({}, f.operacoes.venda, { id: 'montagem', nome: 'Venda com montagem', padrao: false });
        f.linhas = [Object.assign({}, f.linhas[0], { operacaoId: 'venda' })];
      });
      let r = emissor.rascunho(ctx, 'p2', { operacaoId: 'montagem' });
      assert.deepStrictEqual([r.operacao.id, r.operacao.sinal], ['montagem', 'vermelho']);
      assert.ok(r.problemas.some((e) => /Nenhuma regra de impostos vale para esta venda/.test(e)), r.problemas.join(' | '));
      r = emissor.rascunho(ctx, 'p2', {});
      assert.deepStrictEqual([r.operacao.id, r.operacao.sinal, r.problemas], ['venda', 'verde', []]);
      // 101 sem alíquota gravado à mão (fora da tela): a falta da ficha aparece no rascunho
      const ctx2 = comCliente({}, (f) => { f.linhas.push({ id: 'c', nome: 'Revenda', operacaoId: 'venda', uf: 'SC', destino: '*', inicio: '2026-01-01', fim: '', csosn: '101', creditoAliq: null, pisCofinsCst: '49' }); });
      r = emissor.rascunho(ctx2, 'p2', {});
      assert.strictEqual(r.operacao.sinal, 'vermelho');
      assert.ok(r.problemas.some((e) => /101 precisa da alíquota do crédito/.test(e)));
    });
    ok('F6 · 2: a falta da ficha que repete um erro da tabela aparece uma vez só, com o caminho e a aba (a mais específica)', () => {
      const ctx = comCliente({}, (f) => { f.linhas.push({ id: 'c', nome: 'Revenda', operacaoId: 'venda', uf: 'SC', destino: '*', inicio: '2026-01-01', fim: '', csosn: '101', creditoAliq: null, pisCofinsCst: '49' }); });
      const r = emissor.rascunho(ctx, 'p2', {});
      const iguais = r.problemas.filter((e) => /101 precisa da alíquota do crédito/.test(e));
      assert.strictEqual(iguais.length, 1, r.problemas.join(' | '));
      assert.ok(/Operações fiscais e impostos/.test(iguais[0]) && /aba ICMS/.test(iguais[0]), iguais[0]);
      // operação com CFOP fora da lista: erro da operação (errOps) e falta da ficha com o mesmo texto → uma vez só
      const ctx2 = comCliente({}, (f) => { f.operacoes.venda = Object.assign({}, f.operacoes.venda, { cfopInterna: '5949' }); });
      const r2 = emissor.rascunho(ctx2, 'p2', {});
      assert.strictEqual(r2.problemas.filter((e) => /^Operação "Venda de móveis": o CFOP 5949 não é de venda/.test(e)).length, 1, r2.problemas.join(' | '));
    });
    ok('F6 · 10: as mensagens do servidor apontam para a seção nova da ficha ("Operações fiscais e impostos"), nada de "→ Impostos"/"→ Operações"', () => {
      const textoTela = require('../servidor/tela').ler(path.join(RAIZ, 'web/index.html'));
      const fontes = ['servidor/emissor.js', 'servidor/fiscal-regras.js'].map((f) => fs.readFileSync(path.join(RAIZ, f), 'utf8')).concat(textoTela).join('\n');
      assert.ok(!/Nota fiscal eletrônica → (Impostos|Operações)(?! fiscais)/.test(fontes), (fontes.match(/.{60}Nota fiscal eletrônica → (Impostos|Operações)(?! fiscais).{20}/) || [''])[0]);
      const r = emissor.rascunho(comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { fim: '2020-12-31' })]; }), 'p2', {});
      assert.ok(r.problemas.some((e) => /Confira as datas em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos/.test(e)), r.problemas.join(' | '));
    });
    {
      const ctx = comCliente({}, (f) => {
        f.operacoes.montagem = Object.assign({}, f.operacoes.venda, { id: 'montagem', nome: 'Venda com montagem', padrao: false });
        f.linhas = [Object.assign({}, f.linhas[0], { operacaoId: 'venda' })];
      });
      const antesN = ctx.cfg.fiscal.proximoNumero;
      let err = null;
      try { await emissor.emitir(ctx, 'p2', { operacaoId: 'montagem' }); } catch (e) { err = e; }
      ok('F5 emitir com a operação vermelha: recusado (422, dados) antes de reservar número', () => {
        assert.ok(err, 'emitiu');
        assert.deepStrictEqual([err.status, err.codigo || err.code, ctx.cfg.fiscal.proximoNumero], [422, 'dados', antesN]);
      });
    }
    ok('webhook da Focus: sem segredo 404, segredo errado 401, ref de nota desconhecida ou corpo estranho 200 sem fazer nada', () => {
      const SEG = 'a'.repeat(40);
      const ctx = comCliente({});
      ctx.aberto = { fiscal: { api: { focus: {} } } };
      assert.strictEqual(emissor.webhookFocus(ctx, {}, '{}').status, 404);
      ctx.aberto.fiscal.api.focus.webhookSegredo = SEG;
      assert.strictEqual(emissor.webhookFocus(ctx, { 'x-focus-webhook': 'b'.repeat(40) }, '{}').status, 401);
      assert.strictEqual(emissor.webhookFocus(ctx, {}, '{}').status, 401);
      // autenticado: sempre 200 { ok: true }, exista a nota ou não (não revela nada)
      for (const corpo of ['{"ref":"nf0000000000000000","cnpj_emitente":"11222333000181"}', '{"ref":"xx"}', '{"ref":"nf0000000000000000","cnpj_emitente":"99888777000161"}', 'não é json']) {
        const w = emissor.webhookFocus(ctx, { authorization: 'Bearer ' + SEG }, corpo);
        assert.deepStrictEqual([w.status, w.json], [200, { ok: true }], corpo);
      }
    });
  }
  if (fiscal) {
    // ---------- Simples de 2027 no rascunho e na nota (relógio de 2027 só neste trecho) ----------
    const base27 = cen['producao-avista'], hom27 = cen['homologacao-parcelas'];
    const em2027 = (fn) => { const real = Date.now; Date.now = () => Date.parse('2027-01-15T15:00:00Z'); try { return fn(); } finally { Date.now = real; } };
    const ctx27 = (c, mexe) => ctxDe(c, (x) => { emissor.migrarFiscal(x.cfg); if (mexe) mexe(x.cfg.fiscal); });
    ok('2027 · rascunho: sem CST de 2027 a nota não sai (o 49 não vai sozinho)', () => em2027(() => {
      const r = emissor.rascunho(ctx27(hom27), hom27.projetoId);
      assert.ok(r.problemas.includes(R.ERRO_SIMPLES_PISCOFINS_2027), r.problemas.join(' | '));
    }));
    ok('2027 · rascunho em homologação: CST geral 99 vai em todos os itens (XML e Focus), com aviso; XML válido', () => em2027(() => {
      const ctx = ctx27(hom27, (f) => { f.pisCofinsCst2027 = '99'; });
      const { r, d } = xmlDe(ctx, hom27);
      assert.deepStrictEqual(r.problemas, []);
      assert.ok(r.avisos.some((a) => /^Homologação: em produção esta nota do Simples de 2027/.test(a)));
      assert.deepStrictEqual([r.pisCofinsCst, r.simples2027.cst, r.simples2027.origem, r.linha.pisCofinsCst], ['99', '99', 'geral', '99']);
      assert.ok(d.itens.every((it) => it.pis.cst === '99' && it.cofins.cst === '99'));
      assert.ok(focus.corpoNfe(d).items.every((it) => it.pis_situacao_tributaria === '99' && it.cofins_situacao_tributaria === '99'));
      return validaXsd(fiscal.gerarXmlNfe(d).xml);
    }));
    ok('2027 · rascunho: o código próprio da operação vence o geral', () => em2027(() => {
      const ctx = ctx27(hom27, (f) => { f.pisCofinsCst2027 = '99'; const op = Object.keys(f.operacoes)[0]; f.operacoes[op] = Object.assign({}, f.operacoes[op], { pisCofinsCst2027: '49', pisCofinsCst2027Fonte: 'Contador, 10/12/2026' }); });
      const r = emissor.rascunho(ctx, hom27.projetoId);
      assert.deepStrictEqual([r.problemas, r.simples2027.cst, r.simples2027.origem], [[], '49', 'operacao']);
    }));
    ok('2027 · rascunho em produção: bloqueado sem liberação; com liberação sai, com aviso, e a nota guarda a liberação', () => em2027(() => {
      let r = emissor.rascunho(ctx27(base27, (f) => { f.pisCofinsCst2027 = '49'; }), base27.projetoId);
      assert.ok(r.problemas.includes(R.ERRO_SIMPLES_2027_PRODUCAO), r.problemas.join(' | '));
      const lib = { liberar: true, justificativa: 'Contador confirmou o teste na SEFAZ', por: 'Ana', em: '2027-01-10T12:00:00.000Z' };
      const ctx = ctx27(base27, (f) => { f.pisCofinsCst2027 = '49'; f.simples2027Liberacao = lib; });
      r = emissor.rascunho(ctx, base27.projetoId);
      assert.deepStrictEqual(r.problemas, []);
      assert.ok(r.avisos.some((a) => /liberação do administrador \(Ana em 10\/01\/2027\)/.test(a)));
      assert.deepStrictEqual(emissor.registroNota(ctx, r).simples2027Liberacao, { justificativa: lib.justificativa, por: 'Ana', em: lib.em });
    }));
    {
      // a liberação usada vai para a nota emitida (não só para o registro): o envio pode falhar aqui, o que importa é a nota gravada
      const lib = { liberar: true, justificativa: 'Contador confirmou o teste na SEFAZ', por: 'Ana', em: '2027-01-10T12:00:00.000Z' };
      const ctx = ctx27(base27, (f) => { f.pisCofinsCst2027 = '49'; f.simples2027Liberacao = lib; });
      const gravadas = [];
      ctx.aplicar = (op, col, id, v) => { if (op === 'set' && col === 'notasFiscais') { gravadas.push(v); ctx.db.cols.notasFiscais[id] = v; } else if (op === 'update' && col === 'notasFiscais' && ctx.db.cols.notasFiscais[id]) Object.assign(ctx.db.cols.notasFiscais[id], v); };
      ctx.aberto = { fiscal: {} };
      ctx.dados = fs.mkdtempSync(path.join(require('os').tmpdir(), 'nfe27-'));
      const real = Date.now; Date.now = () => Date.parse('2027-01-15T15:00:00Z');
      try { await emissor.emitir(ctx, base27.projetoId, {}); } catch (e) { /* sem provedor de verdade */ } finally { Date.now = real; fs.rmSync(ctx.dados, { recursive: true, force: true }); }
      ok('2027 · emitir em produção com liberação: a nota gravada guarda quem liberou, quando e por quê', () => {
        assert.strictEqual(gravadas.length, 1, 'não gravou a nota');
        assert.deepStrictEqual(gravadas[0].simples2027Liberacao, { justificativa: lib.justificativa, por: 'Ana', em: lib.em });
      });
    }
    ok('2027 · conferência na hora do envio: virada do ano depois do rascunho e reenvio sem a liberação são recusados', () => {
      const ctx = ctx27(base27, (f) => { f.pisCofinsCst2027 = '49'; f.ambiente = 2; });
      // rascunho montado em 31/12/2026 (sem 2027), envio já em 01/01/2027: recusa antes de gastar o número
      assert.ok(/outro ano/.test(emissor.conferirSimples2027(ctx, 'venda', 2, '2027-01-01', null)));
      assert.strictEqual(emissor.conferirSimples2027(ctx, 'venda', 2, '2026-12-31', null), '');
      assert.strictEqual(emissor.conferirSimples2027(ctx, 'venda', 2, '2027-01-01', { cst: '49' }), '');
      // reenvio (sem rascunho) de nota de produção de 2027 depois de o administrador tirar a liberação
      const sem = ctx27(base27, (f) => { f.pisCofinsCst2027 = '49'; });
      assert.strictEqual(emissor.conferirSimples2027(sem, 'venda', 1, '2027-01-15'), R.ERRO_SIMPLES_2027_PRODUCAO);
      assert.strictEqual(emissor.conferirSimples2027(sem, 'venda', 1, '2026-12-20'), '');
    });
    ok('2027 · CST com mais de 2 dígitos é recusado (não vira outro código)', () => {
      const ctx = ctx27(base27), seg = { proteger: (v) => v };
      assert.ok(/não aceito/.test(emissor.salvar(ctx, { pisCofinsCst2027: '149' }, seg)));
      assert.strictEqual(emissor.salvar(ctx, { pisCofinsCst2027: '4' }, seg), '');
      assert.strictEqual(ctx.cfg.fiscal.pisCofinsCst2027, '04');
    });
    ok('2026 · a nota de hoje não ganha nada de 2027 (sem simples2027 no rascunho nem no registro)', () => {
      const ctx = ctx27(base27, (f) => { f.pisCofinsCst2027 = '99'; });
      const real = Date.now; Date.now = () => Date.parse('2026-12-31T15:00:00Z');
      try {
        const r = emissor.rascunho(ctx, base27.projetoId);
        assert.deepStrictEqual([r.problemas, r.simples2027, r.pisCofinsCst], [[], null, '49']);
        assert.ok(!('simples2027Liberacao' in emissor.registroNota(ctx, r)));
      } finally { Date.now = real; }
    });
    ok('só Simples e UF: CRT 3 recusado; empresa sem UF não grava; sem UF gravada a nota não sai', () => {
      const ctx = ctx27(base27);
      const em = ctx.cfg.fiscal.emitente;
      assert.ok(/só empresas do Simples Nacional/.test(emissor.salvar(ctx, { emitente: Object.assign({}, em, { crt: 3 }) }, { proteger: (v) => v })));
      assert.ok(/só empresas do Simples Nacional/.test(emissor.salvar(ctx, { emitente: Object.assign({}, em, { crt: 2 }) }, { proteger: (v) => v })));
      const sem = ctx27(base27, (f) => { f.emitente = Object.assign({}, f.emitente, { endereco: Object.assign({}, f.emitente.endereco, { uf: '' }) }); });
      assert.strictEqual(emissor.salvar(sem, { emitente: Object.assign({}, sem.cfg.fiscal.emitente, { endereco: Object.assign({}, sem.cfg.fiscal.emitente.endereco, { uf: '' }) }) }, { proteger: (v) => v }), 'Escolha a UF da empresa.');
      assert.ok(emissor.rascunho(sem, base27.projetoId).problemas.includes('Informe a UF da empresa em Configurações → Empresa.'));
    });
    ok('2027 · gravação: CST geral fora da lista recusado; liberação curta recusada; liberação anota quem e quando; null apaga', () => {
      const ctx = ctx27(base27), seg = { proteger: (v) => v };
      assert.ok(/não aceito/.test(emissor.salvar(ctx, { pisCofinsCst2027: '01' }, seg)));
      assert.ok(/10 a 500/.test(emissor.salvar(ctx, { simples2027Liberacao: { liberar: true, justificativa: 'curta' } }, seg)));
      assert.strictEqual(emissor.salvar(ctx, { pisCofinsCst2027: '49', simples2027Liberacao: { liberar: true, justificativa: 'Contador confirmou o teste' } }, seg, { por: 'Ana', em: '2027-01-10T12:00:00.000Z' }), '');
      assert.deepStrictEqual([ctx.cfg.fiscal.pisCofinsCst2027, ctx.cfg.fiscal.simples2027Liberacao], ['49', { liberar: true, justificativa: 'Contador confirmou o teste', por: 'Ana', em: '2027-01-10T12:00:00.000Z' }]);
      const res = emissor.resumo(ctx);
      assert.deepStrictEqual([res.pisCofinsCst2027, res.simples2027Liberacao.por, res.simples2027.focusTemCampos], ['49', 'Ana', false]);
      assert.strictEqual(emissor.salvar(ctx, { simples2027Liberacao: null }, seg), '');
      assert.ok(!('simples2027Liberacao' in ctx.cfg.fiscal));
    });
  }
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Regras fiscais: tudo certo (' + passou + ' testes).');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); process.exit(1); });
