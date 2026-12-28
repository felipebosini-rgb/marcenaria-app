// Regressão da cobrança por boleto (Asaas e Sicredi) com bancos simulados em http local: emissão, travas, erros em português,
// webhook, verificação de pagamentos, parcela travada. Sem rede externa, sem dados reais.
// Uso: node tools/teste-regressao-cobranca.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const cob = require(path.join(__dirname, '..', 'servidor', 'cobranca.js'));
const sicr = require(path.join(__dirname, '..', 'servidor', 'sicredi.js'));

const hojeIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

// banco simulado: handler(req, corpoJson) → [status, objeto]
function banco(handler) {
  const chamadas = [];
  const srv = http.createServer((req, res) => {
    let t = ''; req.on('data', (c) => { t += c; });
    req.on('end', () => {
      let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
      chamadas.push({ m: req.method, u: req.url, h: req.headers, corpo: j, texto: t });
      let r; try { r = handler(req, j, t); } catch (e) { r = [500, { x: e.message }]; }
      if (r === 'cai') return req.socket.destroy();
      res.writeHead(r[0], { 'content-type': 'application/json' }); res.end(r[1] === undefined ? '' : JSON.stringify(r[1]));
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, chamadas, fechar: () => srv.close() })));
}

function novoCtx(extra) {
  const cols = {
    clientes: { c1: { id: 'c1', nome: 'Maria da Silva', cpfCnpj: '123.456.789-09', telefone: '(41) 99999-1234' } },
    projetos: { p1: { id: 'p1', nome: 'Cozinha', clienteId: 'c1', parcelas: [{ id: 'pcA', valor: 1500.5, vence: '2026-09-10' }, { id: 'pcB', valor: 800, vence: '2026-10-10' }] } },
  };
  const aplicar = (op, col, id, d) => { if (op === 'update') cols[col][id] = Object.assign({}, cols[col][id], JSON.parse(JSON.stringify(d))); else throw new Error('op ' + op); };
  return Object.assign({ db: { cols }, aplicar, asaas: cob.configAsaas({ asaas: { apiKey: 'chave-teste' } }) }, extra || {});
}
const parc = (ctx, i) => ctx.db.cols.projetos.p1.parcelas[i];
const erro = (cod, st) => (e) => e instanceof cob.ErroCobranca && e.codigo === cod && (st === undefined || e.status === st);

test('statusInterno: mapeia os status do Asaas', () => {
  for (const s of ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']) assert.strictEqual(cob.statusInterno(s), 'paga');
  for (const s of ['REFUNDED', 'DELETED', 'CANCELLED']) assert.strictEqual(cob.statusInterno(s), 'cancelada');
  assert.strictEqual(cob.statusInterno('OVERDUE'), 'vencida');
  assert.strictEqual(cob.statusInterno('PENDING'), 'aberta');
  assert.strictEqual(cob.statusInterno(undefined), 'aberta');
});

test('configAsaas: padrão sandbox e banco asaas; variável de ambiente vence o config', () => {
  delete process.env.ASAAS_API_KEY; delete process.env.ASAAS_AMBIENTE;
  const c = cob.configAsaas({ asaas: { apiKey: 'k1', webhookToken: 't1' } });
  assert.strictEqual(c.banco, 'asaas'); assert.strictEqual(c.ambiente, 'sandbox'); assert.strictEqual(c.apiKey, 'k1'); assert.strictEqual(c.webhookToken, 't1');
  assert.strictEqual(cob.configAsaas({ banco: 'sicredi' }).banco, 'sicredi');
  assert.strictEqual(cob.configAsaas(null).apiKey, '');
  process.env.ASAAS_API_KEY = 'da-env';
  try { assert.strictEqual(cob.configAsaas({ asaas: { apiKey: 'k1' } }).apiKey, 'da-env'); } finally { delete process.env.ASAAS_API_KEY; }
});

test('pagadorDe: pessoa física/jurídica pelo número de dígitos, campos cortados em 40, UF maiúscula, CEP só com 8 dígitos', () => {
  const pf = cob.pagadorDe({ cpfCnpj: '123.456.789-09', nome: 'Ana', cep: '80.010-000', uf: 'pr', telefone: '(41) 99999-1234', email: 'a@b.com' });
  assert.deepStrictEqual(pf, { tipoPessoa: 'PESSOA_FISICA', documento: '12345678909', nome: 'Ana', uf: 'PR', cep: '80010000', telefone: '41999991234', email: 'a@b.com' });
  const pj = cob.pagadorDe({ cpfCnpj: '11.222.333/0001-81', nome: 'N'.repeat(60), endereco: 'R'.repeat(50), cep: '123' });
  assert.strictEqual(pj.tipoPessoa, 'PESSOA_JURIDICA'); assert.strictEqual(pj.nome.length, 40); assert.strictEqual(pj.endereco.length, 40); assert.strictEqual('cep' in pj, false);
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: cpfCnpj '1' (1 dígito) é aceito como pessoa física; só a ausência de dígitos é recusada
  assert.strictEqual(cob.pagadorDe({ cpfCnpj: '1' }).tipoPessoa, 'PESSOA_FISICA');
  assert.strictEqual(cob.pagadorDe({ cpfCnpj: '1' }).nome, 'Cliente');
  assert.throws(() => cob.pagadorDe({ nome: 'x' }), erro('sem_cpf', 422));
});

test('tokenOk: compara em tempo constante; vazio nunca vale', () => {
  assert.strictEqual(cob.tokenOk('segredo', 'segredo'), true);
  assert.strictEqual(cob.tokenOk('segredo', 'segredO'), false);
  assert.strictEqual(cob.tokenOk('segred', 'segredo'), false);
  assert.strictEqual(cob.tokenOk('', ''), false);
  assert.strictEqual(cob.tokenOk(undefined, 'x'), false);
  assert.strictEqual(cob.tokenOk('x', ''), false);
});

test('webhook: pagamento marca a parcela paga com a data do banco e o líquido; ignora cobrança desconhecida e corpo vazio', () => {
  const ctx = novoCtx();
  ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLabc', id: 'pay_1', status: 'aberta' };
  assert.deepStrictEqual(cob.tratarWebhook(ctx, null), { ok: true, ignorado: 'sem pagamento' });
  assert.deepStrictEqual(cob.tratarWebhook(ctx, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_zzz' } }), { ok: true, ignorado: 'cobrança desconhecida' });
  const r = cob.tratarWebhook(ctx, { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1', status: 'RECEIVED', paymentDate: '2026-09-09', netValue: 1496.55 } });
  assert.deepStrictEqual(r, { ok: true, evento: 'PAYMENT_RECEIVED' });
  assert.strictEqual(parc(ctx, 0).pagoEm, '2026-09-09'); assert.strictEqual(parc(ctx, 0).cobranca.status, 'paga'); assert.strictEqual(parc(ctx, 0).cobranca.liquido, 1496.55);
  assert.strictEqual(parc(ctx, 1).pagoEm, undefined);
});

test('webhook: acha a parcela pela referência externa; parcela paga NÃO volta a aberta sem evento de estorno, e com estorno volta', () => {
  const ctx = novoCtx();
  ctx.db.cols.projetos.p1.parcelas[1].cobranca = { ref: 'KLref1', status: 'paga' }; ctx.db.cols.projetos.p1.parcelas[1].pagoEm = '2026-10-01';
  cob.tratarWebhook(ctx, { event: 'PAYMENT_UPDATED', payment: { id: 'qualquer', externalReference: 'KLref1', status: 'PENDING' } });
  assert.strictEqual(parc(ctx, 1).cobranca.status, 'paga'); assert.strictEqual(parc(ctx, 1).pagoEm, '2026-10-01');
  cob.tratarWebhook(ctx, { event: 'PAYMENT_REFUNDED', payment: { id: 'qualquer', externalReference: 'KLref1', status: 'REFUNDED' } });
  assert.strictEqual(parc(ctx, 1).cobranca.status, 'cancelada'); assert.strictEqual(parc(ctx, 1).pagoEm, null);
});

test('emitirBoleto: recusa parcela paga, valor zero, sem vencimento, sem cliente, parcela inexistente e projeto inexistente', async () => {
  const ctx = novoCtx();
  await assert.rejects(cob.emitirBoleto(ctx, 'nada', 0, null), erro('nao_encontrado', 404));
  await assert.rejects(cob.emitirBoleto(ctx, 'p1', 9, 'idInexistente'), erro('nao_encontrado', 404));
  ctx.db.cols.projetos.p1.parcelas[0].pagoEm = '2026-09-01';
  await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcA'), erro('ja_paga', 409));
  ctx.db.cols.projetos.p1.parcelas[1].valor = 0;
  await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcB'), erro('valor_invalido', 422));
  ctx.db.cols.projetos.p1.parcelas[1].valor = 10; delete ctx.db.cols.projetos.p1.parcelas[1].vence;
  await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcB'), erro('sem_vencimento', 422));
  ctx.db.cols.projetos.p1.parcelas[1].vence = '2026-10-10'; ctx.db.cols.projetos.p1.clienteId = 'fantasma';
  await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcB'), erro('nao_encontrado', 404));
});

test('emitirBoleto (Asaas): cria cliente e cobrança com valor/vencimento/referência certos, grava na parcela certa e não repete o boleto', async () => {
  const b = await banco((req, j) => {
    if (req.url.startsWith('/payments?externalReference=')) return [200, { data: [] }];
    if (req.url.startsWith('/customers?cpfCnpj=')) return [200, { data: [] }];
    if (req.method === 'POST' && req.url === '/customers') return [200, { id: 'cus_1' }];
    if (req.method === 'POST' && req.url === '/payments') return [200, { id: 'pay_9', status: 'PENDING', bankSlipUrl: 'https://b/9', invoiceUrl: 'https://f/9' }];
    return [404, {}];
  });
  process.env.ASAAS_URL = b.url;
  try {
    const ctx = novoCtx();
    const c = await cob.emitirBoleto(ctx, 'p1', null, 'pcA');
    assert.strictEqual(c.id, 'pay_9'); assert.strictEqual(c.status, 'aberta'); assert.strictEqual(c.url, 'https://b/9'); assert.strictEqual(c.emitidaEm, hojeIso());
    assert.match(c.ref, /^KL[0-9a-f]{12}$/);
    const post = b.chamadas.find((x) => x.m === 'POST' && x.u === '/payments');
    // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: o valor do boleto vai em reais com ponto flutuante (Number(par.valor)), não em centavos inteiros
    assert.deepStrictEqual(post.corpo, { customer: 'cus_1', billingType: 'BOLETO', value: 1500.5, dueDate: '2026-09-10', description: 'Cozinha · Maria da Silva', externalReference: c.ref });
    assert.strictEqual(post.h.access_token, 'chave-teste');
    const cli = b.chamadas.find((x) => x.m === 'POST' && x.u === '/customers').corpo;
    assert.strictEqual(cli.cpfCnpj, '12345678909'); assert.strictEqual(cli.mobilePhone, '41999991234');
    assert.strictEqual(ctx.db.cols.clientes.c1.asaasId, 'cus_1');
    assert.strictEqual(parc(ctx, 0).cobranca.id, 'pay_9'); assert.strictEqual(parc(ctx, 1).cobranca, undefined);
    const n = b.chamadas.length;
    assert.deepStrictEqual(await cob.emitirBoleto(ctx, 'p1', null, 'pcA'), parc(ctx, 0).cobranca); // segunda vez devolve o mesmo
    assert.strictEqual(b.chamadas.length, n);
  } finally { delete process.env.ASAAS_URL; b.fechar(); }
});

test('emitirBoleto (Asaas): dois cliques ao mesmo tempo geram uma emissão só (trava em_andamento)', async () => {
  let posts = 0;
  const b = await banco((req) => {
    if (req.method === 'GET') return [200, { data: [] }];
    if (req.url === '/payments') { posts++; return [200, { id: 'pay_dup', status: 'PENDING' }]; }
    return [404, {}];
  });
  process.env.ASAAS_URL = b.url;
  try {
    const ctx = novoCtx(); ctx.db.cols.clientes.c1.asaasId = 'cus_pronto';
    const [a, c] = await Promise.allSettled([cob.emitirBoleto(ctx, 'p1', null, 'pcA'), cob.emitirBoleto(ctx, 'p1', null, 'pcA')]);
    assert.strictEqual(a.status, 'fulfilled'); assert.strictEqual(c.status, 'rejected'); assert.strictEqual(c.reason.codigo, 'em_andamento'); assert.strictEqual(posts, 1);
  } finally { delete process.env.ASAAS_URL; b.fechar(); }
});

test('Asaas: 401 vira chave_invalida, 422 vira recusado com a mensagem do banco, sem chave vira sem_chave, queda vira sem_conexao', async () => {
  let modo = 'ok';
  const b = await banco(() => {
    if (modo === '401') return [401, {}];
    if (modo === '400') return [400, { errors: [{ description: 'CPF inválido para boleto' }] }];
    return [200, { data: [] }];
  });
  process.env.ASAAS_URL = b.url;
  try {
    const ctx = novoCtx();
    modo = '401'; await assert.rejects(cob.testarConexao(ctx), erro('chave_invalida', 503));
    modo = '400'; await assert.rejects(cob.testarConexao(ctx), (e) => e.codigo === 'recusado' && e.status === 422 && e.message === 'CPF inválido para boleto');
    modo = 'ok'; assert.strictEqual(await cob.testarConexao(ctx), true);
    await assert.rejects(cob.testarConexao(Object.assign(novoCtx(), { asaas: cob.configAsaas({}) })), erro('sem_chave', 503));
  } finally { delete process.env.ASAAS_URL; b.fechar(); }
  process.env.ASAAS_URL = 'http://127.0.0.1:1';
  try { await assert.rejects(cob.testarConexao(novoCtx()), erro('sem_conexao', 503)); } finally { delete process.env.ASAAS_URL; }
});

test('Asaas: leitura (GET) é repetida uma vez após erro 503 e depois dá certo', async () => {
  let gets = 0;
  const b = await banco((req) => { gets++; return gets === 1 ? [503, {}] : [200, { id: 'pay_r', status: 'PENDING' }]; });
  process.env.ASAAS_URL = b.url;
  try {
    const ctx = novoCtx(); ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLx', id: 'pay_r', status: 'aberta' };
    const r = await cob.verificarPagamentos(ctx);
    assert.strictEqual(b.chamadas.filter((x) => x.u === '/payments/pay_r').length, 2);
    assert.deepStrictEqual(r, { conferidas: 1, pagas: 0, erros: 0 });
  } finally { delete process.env.ASAAS_URL; b.fechar(); }
});

test('verificarPagamentos (Asaas): marca paga a que o banco diz paga, conta erros e para quando a chave é inválida', async () => {
  const b = await banco((req) => {
    if (req.url === '/payments/pay_a') return [200, { id: 'pay_a', status: 'RECEIVED', paymentDate: '2026-09-08', netValue: 1490 }];
    if (req.url === '/payments/pay_b') return [200, { id: 'pay_b', status: 'OVERDUE' }];
    return [404, {}];
  });
  process.env.ASAAS_URL = b.url;
  try {
    const ctx = novoCtx();
    ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLa', id: 'pay_a', status: 'aberta' };
    ctx.db.cols.projetos.p1.parcelas[1].cobranca = { ref: 'KLb', id: 'pay_b', status: 'aberta' };
    assert.deepStrictEqual(await cob.verificarPagamentos(ctx), { conferidas: 2, pagas: 1, erros: 0 });
    assert.strictEqual(parc(ctx, 0).pagoEm, '2026-09-08'); assert.strictEqual(parc(ctx, 1).cobranca.status, 'vencida'); assert.strictEqual(parc(ctx, 1).pagoEm, undefined);
    ctx.db.cols.projetos.p1.parcelas[1].cobranca = { ref: 'KLc', id: 'pay_zz', status: 'aberta' };
    // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: cobrança desconhecida (404 do banco) só conta erro; a parcela segue aberta, sem aviso à pessoa
    const r2 = await cob.verificarPagamentos(ctx); // 404 → recusado, conta como erro e segue
    assert.strictEqual(r2.erros, 1); assert.strictEqual(r2.conferidas, 0);
  } finally { delete process.env.ASAAS_URL; b.fechar(); }
  const b2 = await banco(() => [401, {}]);
  process.env.ASAAS_URL = b2.url;
  try {
    const ctx = novoCtx(); ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLa', id: 'pay_a', status: 'aberta' }; ctx.db.cols.projetos.p1.parcelas[1].cobranca = { ref: 'KLb', id: 'pay_b', status: 'aberta' };
    const r = await cob.verificarPagamentos(ctx);
    // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: com chave inválida erros fica em 1 e a rotina para; as demais parcelas nem são conferidas
    assert.strictEqual(r.parou, 'chave_invalida'); assert.strictEqual(r.erros, 1); assert.match(r.mensagem, /recusou a chave/);
  } finally { delete process.env.ASAAS_URL; b2.fechar(); }
});

test('liberarParcela: só destrava parcela em "emitindo"; erros 404 e 409', () => {
  const ctx = novoCtx();
  assert.throws(() => cob.liberarParcela(ctx, 'nada', 0, null), erro('nao_encontrado', 404));
  assert.throws(() => cob.liberarParcela(ctx, 'p1', 9, 'x'), erro('nao_encontrado', 404));
  assert.throws(() => cob.liberarParcela(ctx, 'p1', null, 'pcA'), erro('nao_travada', 409));
  ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLx', status: 'emitindo' };
  assert.deepStrictEqual(cob.liberarParcela(ctx, 'p1', null, 'pcA'), { ok: true });
  assert.strictEqual('cobranca' in parc(ctx, 0), false);
});

// ---------- Sicredi ----------
test('situacaoParaPagamento (Sicredi → formato do Asaas)', () => {
  assert.deepStrictEqual(sicr.situacaoParaPagamento('LIQUIDADO', { data: '2026-09-09T10:00:00', valor: 1490.25 }), { status: 'RECEIVED', paymentDate: '2026-09-09', netValue: 1490.25 });
  assert.deepStrictEqual(sicr.situacaoParaPagamento('liquidado_cartorio', null), { status: 'RECEIVED', paymentDate: null, netValue: undefined });
  assert.deepStrictEqual(sicr.situacaoParaPagamento('BAIXADO_POR_SOLICITACAO'), { status: 'CANCELLED' });
  assert.deepStrictEqual(sicr.situacaoParaPagamento('REJEITADO'), { status: 'CANCELLED' });
  assert.deepStrictEqual(sicr.situacaoParaPagamento('VENCIDO'), { status: 'OVERDUE' });
  assert.deepStrictEqual(sicr.situacaoParaPagamento('EM_CARTEIRA'), { status: 'PENDING' });
  assert.deepStrictEqual(sicr.situacaoParaPagamento(undefined), { status: 'PENDING' });
});

test('Sicredi: registra o boleto com os dados certos e grava na parcela', async () => {
  let tokens = 0;
  const b = await banco((req, j, t) => {
    if (req.url === '/auth/openapi/token') { tokens++; return [200, { access_token: 'A' + tokens, refresh_token: 'R', expires_in: 300 }]; }
    if (req.url === '/cobranca/boleto/v1/boletos') return [200, { nossoNumero: '261000017', linhaDigitavel: '7489.1 2345', codigoBarras: '7489123' }];
    return [404, {}];
  });
  process.env.SICREDI_URL = b.url;
  try {
    const ctx = novoCtx({ asaas: undefined }); ctx.asaas = Object.assign(cob.configAsaas({}), { banco: 'sicredi', sicredi: sicr.configSicredi({ apiKey: 'k', beneficiario: '12345', cooperativa: '0101', posto: '02', codigoAcesso: 'senha' }) });
    const c = await cob.emitirBoleto(ctx, 'p1', null, 'pcA');
    assert.match(c.ref, /^KL[0-9a-f]{8}$/); assert.strictEqual(c.id, '261000017'); assert.strictEqual(c.linha, '7489.1 2345'); assert.strictEqual(c.status, 'aberta');
    const tk = b.chamadas.find((x) => x.u === '/auth/openapi/token');
    assert.match(tk.texto, /grant_type=password/); assert.match(tk.texto, /username=123450101/); assert.match(tk.texto, /password=senha/);
    const reg = b.chamadas.find((x) => x.u === '/cobranca/boleto/v1/boletos');
    assert.strictEqual(reg.h.authorization, 'Bearer A1'); assert.strictEqual(reg.h.cooperativa, '0101'); assert.strictEqual(reg.h.posto, '02');
    assert.deepStrictEqual(Object.assign({}, reg.corpo, { pagador: undefined }), { codigoBeneficiario: '12345', dataVencimento: '2026-09-10', especieDocumento: 'DUPLICATA_MERCANTIL_INDICACAO', tipoCobranca: 'NORMAL', seuNumero: c.ref, valor: 1500.5, pagador: undefined });
    assert.strictEqual(reg.corpo.pagador.documento, '12345678909');
  } finally { delete process.env.SICREDI_URL; b.fechar(); }
});

test('Sicredi: se o banco recusa o registro a parcela é liberada para nova tentativa; se a conexão cai fica em "emitindo" e bloqueia nova emissão', async () => {
  let modo = 'recusa';
  const b = await banco((req) => {
    if (req.url === '/auth/openapi/token') return [200, { access_token: 'A', expires_in: 300 }];
    if (modo === 'recusa') return [422, { message: 'Valor abaixo do mínimo' }];
    return 'cai';
  });
  process.env.SICREDI_URL = b.url;
  try {
    const ctx = novoCtx(); ctx.asaas = Object.assign(cob.configAsaas({}), { banco: 'sicredi', sicredi: sicr.configSicredi({ apiKey: 'k', beneficiario: '12345', cooperativa: '0101', posto: '02', codigoAcesso: 's' }) });
    await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcA'), (e) => e.codigo === 'recusado' && e.message === 'Valor abaixo do mínimo');
    assert.strictEqual(parc(ctx, 0).cobranca, undefined);
    modo = 'cai';
    await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcA'), erro('sem_conexao', 503));
    assert.strictEqual(parc(ctx, 0).cobranca.status, 'emitindo');
    await assert.rejects(cob.emitirBoleto(ctx, 'p1', null, 'pcA'), erro('verificar', 409));
    assert.deepStrictEqual(cob.liberarParcela(ctx, 'p1', null, 'pcA'), { ok: true });
    assert.strictEqual(parc(ctx, 0).cobranca, undefined);
  } finally { delete process.env.SICREDI_URL; b.fechar(); }
});

test('Sicredi: token recusado (401) é renovado uma vez; credenciais incompletas viram sem_chave; senha errada vira chave_invalida', async () => {
  let tokens = 0, boletos = 0;
  const b = await banco((req) => {
    if (req.url === '/auth/openapi/token') { tokens++; return [200, { access_token: 'T' + tokens, expires_in: 300 }]; }
    boletos++; return boletos === 1 ? [401, {}] : [200, { nossoNumero: '1' }];
  });
  process.env.SICREDI_URL = b.url;
  try {
    const s = sicr.criaSicredi(sicr.configSicredi({ apiKey: 'k', beneficiario: '12345', cooperativa: '0101', codigoAcesso: 's' }));
    assert.deepStrictEqual(await s.registrar({ seuNumero: 'KL1', vence: '2026-09-10', valor: 10, pagador: {} }), { nossoNumero: '1' });
    assert.strictEqual(tokens, 2);
    await assert.rejects(sicr.criaSicredi(sicr.configSicredi({ apiKey: 'k' })).testar(), erro('sem_chave', 503));
  } finally { delete process.env.SICREDI_URL; b.fechar(); }
  const b2 = await banco(() => [401, {}]);
  process.env.SICREDI_URL = b2.url;
  try { await assert.rejects(sicr.criaSicredi(sicr.configSicredi({ apiKey: 'k', beneficiario: '1', cooperativa: '2', codigoAcesso: 'x' })).testar(), erro('chave_invalida', 503)); }
  finally { delete process.env.SICREDI_URL; b2.fechar(); }
});

test('verificarPagamentos (Sicredi): liquidado vira paga com data e valor líquido', async () => {
  let tokens = 0;
  const b = await banco((req) => {
    if (req.url === '/auth/openapi/token') { tokens++; return [200, { access_token: 'A', expires_in: 300 }]; }
    if (req.url.includes('nossoNumero=N1')) return [200, { situacao: 'LIQUIDADO', dadosLiquidacao: { data: '2026-09-11', valor: 1500.5 } }];
    return [200, { situacao: 'EM_CARTEIRA' }];
  });
  process.env.SICREDI_URL = b.url;
  try {
    const ctx = novoCtx(); ctx.asaas = Object.assign(cob.configAsaas({}), { banco: 'sicredi', sicredi: sicr.configSicredi({ apiKey: 'k', beneficiario: '12345', cooperativa: '0101', posto: '02', codigoAcesso: 's' }) });
    ctx.db.cols.projetos.p1.parcelas[0].cobranca = { ref: 'KLa', id: 'N1', status: 'aberta' }; ctx.db.cols.projetos.p1.parcelas[1].cobranca = { ref: 'KLb', id: 'N2', status: 'aberta' };
    assert.deepStrictEqual(await cob.verificarPagamentos(ctx), { conferidas: 2, pagas: 1, erros: 0 });
    assert.strictEqual(tokens, 1); // duas consultas na mesma instância: o token foi reaproveitado
    assert.strictEqual(parc(ctx, 0).pagoEm, '2026-09-11'); assert.strictEqual(parc(ctx, 0).cobranca.liquido, 1500.5); assert.strictEqual(parc(ctx, 1).cobranca.status, 'aberta');
  } finally { delete process.env.SICREDI_URL; b.fechar(); }
});

// ---------- aviso repetido do Asaas e chaves de operação: o servidor de verdade (modo nuvem, sem porteiro), numa pasta temporária ----------
const DOM_AVISO = 'alfa.exemplo.com';
const TOKEN_AVISO = 'token-inventado-do-aviso';
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'server.js');
let portaAviso = 19300 + Math.floor(Math.random() * 300);
// a mesma chave mestra em todas as partidas de uma empresa (o config.json guarda o token cifrado com ela)
const MESTRA_AVISO = crypto.randomBytes(32).toString('base64');
const espAviso = (ms) => new Promise((ok) => setTimeout(ok, ms));
// a chave que o servidor grava para um aviso: 'av' + 32 letras do sha256 de 'asaas|' + id do evento
const chaveDoAviso = (id) => 'av' + crypto.createHash('sha256').update('asaas|' + id).digest('hex').slice(0, 32);
const pastaAviso = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-aviso-')));
const lerDb = (dados) => JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8'));

// dados que o servidor lê ao ligar: um projeto com uma parcela de boleto aberto, o token do aviso e as chaves dadas
function semearAviso(dados, chavesOp) {
  const parcelas = [{ id: 'pcA', valor: 1500, vence: '2026-12-10', cobranca: { id: 'pay_A', status: 'aberta' } }];
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify({ seq: 10, cols: { projetos: { p1: { id: 'p1', nome: 'Cozinha inventada', clienteId: 'c1', parcelas, v: 10 } }, chavesOp } }));
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ banco: 'asaas', asaas: { webhookToken: TOKEN_AVISO, ambiente: 'sandbox' } }));
}

async function paraAviso(s) {
  if (!s.saiu) s.proc.kill('SIGTERM');
  for (let i = 0; i < 300 && !s.saiu; i++) await espAviso(100);
  if (!s.saiu) { s.proc.kill('SIGKILL'); throw new Error('o servidor não saiu em 30 s'); }
}

// liga o servidor e espera a linha "ligado"; o processo é morto no fim do teste mesmo quando falha
async function ligaAviso(dados) {
  const porta = portaAviso++;
  const proc = spawn(process.execPath, [SERVIDOR], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'production', TZ: 'America/Sao_Paulo', KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM_AVISO,
      KLISTOCCH_CHAVE_MESTRA: MESTRA_AVISO, KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
      KLISTOCCH_PORTA: String(porta), KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const s = { proc, porta, saida: '', saiu: false };
  proc.stdout.on('data', (d) => { s.saida += d.toString('utf8'); });
  proc.stderr.on('data', (d) => { s.saida += d.toString('utf8'); });
  proc.on('exit', () => { s.saiu = true; });
  for (let i = 0; i < 150 && !/ligado/.test(s.saida) && !s.saiu; i++) await espAviso(100);
  if (!/ligado/.test(s.saida)) { if (!s.saiu) await paraAviso(s); throw new Error('o servidor não ligou: ' + s.saida.slice(0, 300)); }
  return s;
}

// POST /webhooks/asaas com o token do aviso; devolve { s: status, j: corpo da resposta }
function avisoAsaas(s, corpo) {
  const txt = JSON.stringify(corpo);
  return new Promise((ok, falha) => {
    const q = http.request({ host: '127.0.0.1', port: s.porta, method: 'POST', path: '/webhooks/asaas', agent: false, headers: {
      host: DOM_AVISO, 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.9', 'content-type': 'application/json',
      'content-length': Buffer.byteLength(txt), 'asaas-access-token': TOKEN_AVISO,
    } }, (res) => {
      let t = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { t += d; });
      res.on('end', () => { try { ok({ s: res.statusCode, j: JSON.parse(t) }); } catch (e) { falha(new Error('resposta do aviso sem JSON (status ' + res.statusCode + ')')); } });
    });
    q.on('error', falha);
    q.end(txt);
  });
}

const RECEBIDO = { id: 'evt_rec_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_A', status: 'RECEIVED', netValue: 1450, paymentDate: '2026-12-20' } };
// mesmo id do RECEBIDO, dados diferentes: se fosse aplicado de novo, o líquido viraria 9999
const RECEBIDO_DE_NOVO = { id: 'evt_rec_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_A', status: 'RECEIVED', netValue: 9999, paymentDate: '2026-12-21' } };
const ESTORNO = { id: 'evt_ref_1', event: 'PAYMENT_REFUNDED', payment: { id: 'pay_A', status: 'REFUNDED' } };
const DESCONHECIDO = { id: 'evt_zz_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_zz', status: 'RECEIVED', netValue: 5 } };

test('aviso do Asaas repetido: o mesmo id não paga nem estorna de novo, nem depois de religar; cobrança desconhecida não fica marcada', async () => {
  const dados = pastaAviso();
  let s = null;
  try {
    semearAviso(dados, {});
    s = await ligaAviso(dados);
    let r = await avisoAsaas(s, RECEBIDO);
    assert.strictEqual(r.s, 200);
    assert.strictEqual(r.j.evento, 'PAYMENT_RECEIVED', 'o pagamento não foi reconhecido: ' + JSON.stringify(r.j));
    r = await avisoAsaas(s, RECEBIDO_DE_NOVO);
    assert.deepStrictEqual(r.j, { ok: true, repetido: true }, 'o aviso repetido não foi reconhecido');
    await paraAviso(s);

    s = await ligaAviso(dados);
    r = await avisoAsaas(s, RECEBIDO_DE_NOVO);
    assert.deepStrictEqual(r.j, { ok: true, repetido: true }, 'depois de religar, o aviso repetido voltou a valer');
    r = await avisoAsaas(s, ESTORNO);
    assert.strictEqual(r.j.evento, 'PAYMENT_REFUNDED', 'o estorno com outro id não foi aplicado: ' + JSON.stringify(r.j));
    r = await avisoAsaas(s, DESCONHECIDO);
    assert.strictEqual(r.j.ignorado, 'cobrança desconhecida');
    await paraAviso(s);
    s = null;

    const db = lerDb(dados);
    const par = db.cols.projetos.p1.parcelas[0];
    assert.strictEqual(par.cobranca.status, 'cancelada', 'o estorno não chegou à parcela');
    assert.strictEqual(par.cobranca.liquido, 1450, 'o aviso repetido foi aplicado de novo (o líquido mudou)');
    assert.ok(db.cols.chavesOp[chaveDoAviso('evt_rec_1')], 'faltou a marca do pagamento');
    assert.ok(db.cols.chavesOp[chaveDoAviso('evt_ref_1')], 'faltou a marca do estorno');
    assert.ok(!db.cols.chavesOp[chaveDoAviso('evt_zz_1')], 'a cobrança desconhecida ficou marcada');
  } finally {
    if (s && !s.saiu) s.proc.kill('SIGKILL');
    fs.rmSync(dados, { recursive: true, force: true });
  }
});

test("chaves do servidor: av… (aviso do Asaas) ficam 30 dias; op… (operação) saem depois de 72 h", async () => {
  const dados = pastaAviso();
  let s = null;
  try {
    const H = 3600 * 1000, D = 24 * H, agora = Date.now();
    const marca = (em) => ({ em, status: 200, corpo: { ok: true }, alvo: '' });
    const av29 = 'av' + 'ab'.repeat(16), av31 = 'av' + 'cd'.repeat(16), op10 = 'op' + '1'.repeat(24), op73 = 'op' + 'e'.repeat(24);
    semearAviso(dados, { [av29]: marca(agora - 29 * D), [av31]: marca(agora - 31 * D), [op10]: marca(agora - 10 * H), [op73]: marca(agora - 73 * H) });
    s = await ligaAviso(dados);
    await paraAviso(s);
    s = null;
    const ch = lerDb(dados).cols.chavesOp;
    assert.ok(ch[av29], "a chave 'av' de 29 dias saiu antes dos 30 dias");
    assert.ok(!ch[av31], "a chave 'av' de 31 dias ficou depois dos 30 dias");
    assert.ok(ch[op10], "a chave 'op' de 10 h saiu antes das 72 h");
    assert.ok(!ch[op73], "a chave 'op' de 73 h ficou depois das 72 h");
  } finally {
    if (s && !s.saiu) s.proc.kill('SIGKILL');
    fs.rmSync(dados, { recursive: true, force: true });
  }
});
