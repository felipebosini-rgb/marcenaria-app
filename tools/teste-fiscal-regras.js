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
ok('rateio: R$ 1.000,00 de desconto em 3 itens iguais = 333,33 + 333,33 + 333,34 (o último fica com a diferença)', () => {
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
  assert.deepStrictEqual(c.itens.map((x) => x.freteC), [3333, 3333, 3335]);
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
      assert.ok(r.problemas.some((e) => /CSOSN 101/.test(e) && /Configurações → Nota fiscal eletrônica → Impostos/.test(e)));
    });
    ok('bloqueio: sem linha vigente (vencida) e CSOSN fora da lista gravado à mão', () => {
      let r = xmlDe(comCliente({}, (f) => { f.linhas = [Object.assign({}, f.linhas[0], { fim: '2020-12-31' })]; }), base).r;
      assert.ok(r.problemas.some((e) => /nenhuma vale em/.test(e) && /Impostos/.test(e)));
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
      assert.ok(g.xml.includes('<vDesc>333.34</vDesc>') && g.xml.includes('<vFrete>33.35</vFrete>') && g.xml.includes('<modFrete>0</modFrete>'));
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
    ok('webhook da Focus: sem segredo 404, segredo errado 401, ref de nota desconhecida ou corpo estranho 200 sem fazer nada', () => {
      const SEG = 'a'.repeat(40);
      const ctx = comCliente({});
      ctx.aberto = { fiscal: { api: { focus: {} } } };
      assert.strictEqual(emissor.webhookFocus(ctx, {}, '{}').status, 404);
      ctx.aberto.fiscal.api.focus.webhookSegredo = SEG;
      assert.strictEqual(emissor.webhookFocus(ctx, { 'x-focus-webhook': 'b'.repeat(40) }, '{}').status, 401);
      assert.strictEqual(emissor.webhookFocus(ctx, {}, '{}').status, 401);
      assert.strictEqual(emissor.webhookFocus(ctx, { 'x-focus-webhook': SEG }, '{"ref":"nf0000000000000000","cnpj_emitente":"11222333000181"}').json.ignorado, 'nota');
      assert.strictEqual(emissor.webhookFocus(ctx, { authorization: 'Bearer ' + SEG }, 'não é json').status, 200);
    });
  }
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Regras fiscais: tudo certo (' + passou + ' testes).');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); process.exit(1); });
