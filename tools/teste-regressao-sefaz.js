// Regressão da busca de notas na Receita (sefaz.js) com o pacote fiscal simulado: erros em português, espera de uma hora,
// notas de outro CNPJ ignoradas, cancelamento pelo fornecedor, ciência da operação. Sem rede.
// Uso: node tools/teste-regressao-sefaz.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const sefaz = require(path.join(__dirname, '..', 'servidor', 'sefaz.js'));

const CNPJ_EMP = '11222333000181', CNPJ_FORN = '76543210000155';
const CH = (n) => String(n).padStart(44, '3');
const nfeXml = (chave, dest) => `<nfeProc><NFe><infNFe Id="NFe${chave}"><ide><nNF>5</nNF><serie>1</serie><dhEmi>2026-03-10T10:00:00-03:00</dhEmi></ide><emit><CNPJ>${CNPJ_FORN}</CNPJ><xNome>Forn</xNome></emit>` +
  `<dest><CNPJ>${dest}</CNPJ></dest><det nItem="1"><prod><cProd>A</cProd><xProd>x</xProd><qCom>2</qCom><vUnCom>50</vUnCom><vProd>100.00</vProd></prod><imposto></imposto></det><total><ICMSTot><vNF>100.00</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;

function fiscalFalso(o) {
  const f = {
    chamadas: [], eventos: [],
    chamar: async (x) => { f.chamadas.push(x); if (o.chamar) return o.chamar(x, f.chamadas.length); return 'RESPOSTA'; },
    enderecoServico: (uf, amb, serv) => ({ url: 'https://rec/' + uf + '/' + amb + '/' + serv, wsdl: 'w', operacao: serv }),
    distPorUltNsu: (p) => 'DIST:' + JSON.stringify(p),
    lerRetornoDistDfe: (t) => o.dist(f.chamadas.filter((c) => /distribuicao/.test(c.url)).length),
    temDocumentos: (c) => c === '138',
    proximaConsulta: () => new Date(0),
    lerResumoNfe: (xml) => JSON.parse(xml),
    lerResumoEvento: (xml) => JSON.parse(xml),
    gerarEventoManifestacao: (p) => { f.eventos.push(p); return { xml: '<ev ' + p.chave + '/>' }; },
    assinarEvento: (xml) => xml,
    envEvento: (id, evs) => 'LOTE:' + evs.join(','),
    lerRetornoEvento: () => o.retEvento || { cStat: '128', xMotivo: 'ok', eventos: [] },
    eventoRegistrado: (c) => c === '135',
  };
  return f;
}
const cert = { key: 'K', cert: 'C' };
const novoCtx = (fiscal, extra) => {
  const cols = { notas: {}, materiais: {} };
  const aplicar = (op, col, id, d) => { if (op === 'set') cols[col][id] = JSON.parse(JSON.stringify(d)); else if (op === 'update') cols[col][id] = Object.assign({}, cols[col][id], JSON.parse(JSON.stringify(d))); else if (op === 'delete') delete cols[col][id]; };
  return Object.assign({ fiscal, db: { cols }, aplicar, cfg: { nfe: { cnpj: CNPJ_EMP, uf: 'PR', ambiente: 'producao' } }, certificado: cert }, extra || {});
};

test('agoraBrasilia: UTC−3 com sufixo -03:00', () => {
  const orig = Date.now;
  Date.now = () => Date.UTC(2026, 11, 31, 2, 30, 15); // 31/12 02:30:15 UTC = 30/12 23:30:15 em Brasília
  try { assert.strictEqual(sefaz.agoraBrasilia(), '2026-12-30T23:30:15-03:00'); } finally { Date.now = orig; }
});

test('tabela de UFs: códigos IBGE conferidos (PR 41, SP 35, DF 53, 27 UFs)', () => {
  assert.strictEqual(Object.keys(sefaz.UF).length, 27);
  assert.deepStrictEqual([sefaz.UF.PR, sefaz.UF.SP, sefaz.UF.DF, sefaz.UF.RO, sefaz.UF.BA], [41, 35, 53, 11, 29]);
});

test('mtlsDe e credenciais: sem chave ou certificado dá sem_certificado 422; com certificado monta as opções', () => {
  assert.throws(() => sefaz.mtlsDe(null), (e) => e.codigo === 'sem_certificado' && e.status === 422);
  assert.throws(() => sefaz.mtlsDe({ key: 'K' }), (e) => e.codigo === 'sem_certificado');
  assert.deepStrictEqual(sefaz.mtlsDe({ key: 'K', cert: 'C', ca: ['A'] }, { ca: 'X' }), { chavePem: 'K', certificadoPem: 'C', cadeiaPem: ['A'], ca: 'X' });
  assert.deepStrictEqual(sefaz.mtlsDe(cert).cadeiaPem, []);
  assert.deepStrictEqual(sefaz.credenciais(cert), { chavePrivadaPem: 'K', certificadoPem: 'C' });
});

test('chamarSefaz: cada falha vira uma mensagem em português com o código certo', async () => {
  const caso = async (msg, code) => {
    const f = fiscalFalso({ chamar: () => { throw Object.assign(new Error(msg), code ? { code } : {}); } });
    try { await sefaz.chamarSefaz(f, { url: 'u', wsdl: 'w' }, '<x/>', cert); } catch (e) { return e; }
    return null;
  };
  let e = await caso('HTTP 503 Service Unavailable'); assert.strictEqual(e.codigo, 'indisponivel'); assert.strictEqual(e.status, 503); assert.match(e.message, /\(503\)/);
  e = await caso('HTTP 403 Forbidden'); assert.strictEqual(e.codigo, 'certificado_recusado'); assert.match(e.message, /403/);
  e = await caso('HTTP 404 Not Found'); assert.strictEqual(e.codigo, 'resposta'); assert.strictEqual(e.status, 502);
  e = await caso('x', 'CERT_HAS_EXPIRED'); assert.strictEqual(e.codigo, 'tls');
  e = await caso('unable to verify the first certificate: self signed'); assert.strictEqual(e.codigo, 'tls');
  e = await caso('sem nfeResultMsg no corpo'); assert.strictEqual(e.codigo, 'resposta'); assert.match(e.message, /Resposta inesperada/);
  e = await caso('ECONNRESET'); assert.strictEqual(e.codigo, 'sem_conexao'); assert.strictEqual(e.talvezEnviado, true);
  await assert.rejects(sefaz.chamarSefaz(fiscalFalso({}), { url: 'u' }, '<x/>', null), (x) => x.codigo === 'sem_certificado');
});

test('chamarSefaz: repassa url, wsdl, operação, mensagem e timeout de 40 s; agente inseguro só com a marca de teste', async () => {
  const f = fiscalFalso({});
  assert.strictEqual(await sefaz.chamarSefaz(f, { url: 'U', wsdl: 'W', operacao: 'O' }, '<m/>', cert), 'RESPOSTA');
  const c = f.chamadas[0];
  assert.strictEqual(c.url, 'U'); assert.strictEqual(c.wsdl, 'W'); assert.strictEqual(c.operacao, 'O'); assert.strictEqual(c.xmlMsg, '<m/>'); assert.strictEqual(c.timeoutMs, 40000); assert.strictEqual(c.agent, undefined);
  await sefaz.chamarSefaz(f, { url: 'U' }, '<m/>', cert, { inseguroSoParaTeste: true });
  assert.strictEqual(f.chamadas[1].agent.options.rejectUnauthorized, false);
});

test('pedidoDist e eventoCiencia: ambiente 1/2, código da UF, NSU sem zeros à esquerda e data de Brasília', () => {
  const f = fiscalFalso({});
  const c = { ambiente: 'producao', cnpj: CNPJ_EMP, uf: 'PR' };
  assert.deepStrictEqual(JSON.parse(sefaz.pedidoDist(f, c, '000000000000123').slice(5)), { ambiente: 1, cnpj: CNPJ_EMP, cUFAutor: '41', ultNSU: '123' });
  assert.strictEqual(JSON.parse(sefaz.pedidoDist(f, { ambiente: 'homologacao', cnpj: 'x', uf: 'SP' }, undefined).slice(5)).ultNSU, '0');
  assert.strictEqual(JSON.parse(sefaz.pedidoDist(f, { ambiente: 'homologacao', cnpj: 'x', uf: 'SP' }, '000').slice(5)).ultNSU, '0');
  assert.strictEqual(JSON.parse(sefaz.pedidoDist(f, { ambiente: 'homologacao', cnpj: 'x', uf: 'SP' }, '5').slice(5)).ambiente, 2);
  sefaz.eventoCiencia(f, c, CH(1), cert);
  assert.strictEqual(f.eventos[0].manifestacao, 'ciencia'); assert.strictEqual(f.eventos[0].chave, CH(1)); assert.match(f.eventos[0].dhEvento, /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d-03:00$/);
});

test('rodada: sem pacote fiscal, UF ausente e espera de uma hora', async () => {
  await assert.rejects(sefaz.rodada({ fiscal: null, cfg: { nfe: {} } }), (e) => e.codigo === 'sem_fiscal' && e.status === 503);
  await assert.rejects(sefaz.rodada(novoCtx(fiscalFalso({}), { cfg: { nfe: { cnpj: CNPJ_EMP } } })), (e) => e.codigo === 'config' && /UF da empresa/.test(e.message));
  const f = fiscalFalso({});
  const ctx = novoCtx(f); ctx.cfg.nfe.estado = { aguardarAte: Date.now() + 60000 };
  assert.deepStrictEqual(await sefaz.rodada(ctx), { lotes: 0, notas: 0, resumos: 0, ciencias: 0, mensagem: 'Aguardando a Receita liberar nova consulta.' });
  assert.strictEqual(f.chamadas.length, 0);
  const f2 = fiscalFalso({ dist: () => ({ cStat: '137', xMotivo: 'Nenhum documento', ultNSU: '9' }) });
  const ctx2 = novoCtx(f2); ctx2.cfg.nfe.estado = { aguardarAte: Date.now() + 60000 }; ctx2.forcar = true;
  const r = await sefaz.rodada(ctx2);
  assert.strictEqual(r.lotes, 1); assert.strictEqual(ctx2.cfg.nfe.estado.ultNSU, '9'); assert.ok(ctx2.cfg.nfe.estado.aguardarAte > Date.now() + 3500 * 1000);
});

test('rodada: 656 (consumo indevido) espera uma hora e NÃO avança o NSU; resposta sem cStat vira erro 502', async () => {
  const ctx = novoCtx(fiscalFalso({ dist: () => ({ cStat: '656', xMotivo: 'Consumo Indevido', ultNSU: '77' }) }));
  const r = await sefaz.rodada(ctx);
  assert.strictEqual(r.mensagem, 'A Receita pediu para esperar uma hora (consumo indevido).');
  assert.strictEqual(ctx.cfg.nfe.estado.ultNSU, undefined);
  assert.ok(ctx.cfg.nfe.estado.aguardarAte > Date.now());
  await assert.rejects(sefaz.rodada(novoCtx(fiscalFalso({ dist: () => ({}) }))), (e) => e.codigo === 'resposta' && e.status === 502);
  await assert.rejects(sefaz.rodada(novoCtx(fiscalFalso({ dist: () => { throw new Error('xml'); } }))), (e) => e.codigo === 'resposta');
  const ctx3 = novoCtx(fiscalFalso({ dist: () => ({ cStat: '999', xMotivo: 'Rejeição' }) }));
  assert.strictEqual((await sefaz.rodada(ctx3)).mensagem, 'Receita: 999 Rejeição');
});

// COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: nota sem destinatário é aceita como compra (nota.destinatario vazio passa no filtro de CNPJ) e XML estranho é engolido sem registro (catch vazio em sefaz.js)
test('rodada: guarda a nota de compra, ignora a de outro CNPJ, cria resumo + ciência e registra o NSU', async () => {
  const docs = [
    { tipo: 'procNFe', xml: nfeXml(CH(1), CNPJ_EMP) },
    { tipo: 'procNFe', xml: nfeXml(CH(2), '99999999000199') },
    { tipo: 'resNFe', xml: JSON.stringify({ chave: CH(3), documentoEmitente: CNPJ_FORN, nomeEmitente: 'Madeireira &amp; Cia', dhEmi: '2026-04-01T08:00:00-03:00', valor: 250, situacao: 1 }) },
  ];
  const f = fiscalFalso({
    dist: () => ({ cStat: '138', xMotivo: 'ok', ultNSU: '40', maxNSU: '40', documentos: docs }),
    retEvento: { cStat: '128', xMotivo: 'lote', eventos: [{ chave: CH(3), cStat: '135', xMotivo: 'ok' }] },
  });
  f.lerResumoNfe = (xml) => { const j = JSON.parse(xml); return { chave: j.chave, documentoEmitente: j.documentoEmitente, nomeEmitente: j.nomeEmitente, dhEmi: j.dhEmi, valor: j.valor, situacao: j.situacao }; };
  const ctx = novoCtx(f);
  const r = await sefaz.rodada(ctx);
  assert.strictEqual(r.notas, 1); assert.strictEqual(r.ignoradas, 1); assert.strictEqual(r.resumos, 1); assert.strictEqual(r.ciencias, 1); assert.strictEqual(r.lotes, 1);
  assert.strictEqual(ctx.db.cols.notas[CH(1)].origem, 'receita'); assert.strictEqual(ctx.db.cols.notas[CH(2)], undefined);
  const res = ctx.db.cols.notas[CH(3)];
  assert.strictEqual(res.resumo, true); assert.strictEqual(res.valor, 250); assert.strictEqual(res.emissao, '2026-04-01'); assert.strictEqual(res.emitente.nome, 'Madeireira & Cia'); assert.strictEqual(res.situacao, '1');
  assert.strictEqual(ctx.cfg.nfe.estado.ultNSU, '40');
  assert.strictEqual(ctx.cfg.nfe.estado.pendentes[CH(3)].ciencia, true);
  assert.strictEqual(f.eventos.length, 1);
});

test('rodada: 573 conta como ciência feita; 596 (fora do prazo) tira da fila; resumo de nota cancelada/denegada não entra na fila', async () => {
  const resumo = (n, sit) => ({ tipo: 'resNFe', xml: JSON.stringify({ chave: CH(n), documentoEmitente: CNPJ_FORN, nomeEmitente: 'F', dhEmi: '2026-04-01T08:00:00-03:00', valor: 10, situacao: sit }) });
  const f = fiscalFalso({
    dist: () => ({ cStat: '138', xMotivo: 'ok', ultNSU: '5', maxNSU: '5', documentos: [resumo(10, 1), resumo(11, 1), resumo(12, 3)] }),
    retEvento: { cStat: '128', xMotivo: 'lote', eventos: [{ chave: CH(10), cStat: '573', xMotivo: 'dup' }, { chave: CH(11), cStat: '596', xMotivo: 'prazo' }] },
  });
  f.lerResumoNfe = (xml) => JSON.parse(xml); // o falso devolve o JSON cru (chave, situacao...)
  const ctx = novoCtx(f);
  const r = await sefaz.rodada(ctx);
  assert.strictEqual(r.ciencias, 1); // 573 conta como ciência já registrada
  assert.strictEqual(ctx.cfg.nfe.estado.pendentes[CH(10)].ciencia, true);
  assert.strictEqual(CH(11) in ctx.cfg.nfe.estado.pendentes, false);
  assert.strictEqual(CH(12) in ctx.cfg.nfe.estado.pendentes, false);
  assert.strictEqual(ctx.db.cols.notas[CH(12)].resumo, true);
});

test('rodada: evento 110111 (cancelamento pelo fornecedor) marca a nota cancelada e devolve o preço anterior da matéria-prima', async () => {
  const f = fiscalFalso({ dist: () => ({ cStat: '138', xMotivo: 'ok', ultNSU: '9', maxNSU: '9', documentos: [{ tipo: 'procEventoNFe', xml: JSON.stringify({ tipoEvento: '110111', chave: CH(20) }) }, { tipo: 'resEvento', xml: JSON.stringify({ tipoEvento: '110110', chave: CH(21) }) }] }) });
  const ctx = novoCtx(f);
  ctx.db.cols.materiais.m1 = { nome: 'MDF', preco: 150, precoOrigem: 'nota', precoEm: '2026-02-10', historico: [{ data: '2026-01-10', preco: 100, notaId: CH(19), item: 1, fornecedor: 'F' }, { data: '2026-02-10', preco: 150, notaId: CH(20), item: 1, fornecedor: 'F' }] };
  ctx.db.cols.notas[CH(20)] = { chave: CH(20), emitente: { cnpj: CNPJ_FORN }, itens: [{ n: 1, materialId: 'm1' }] };
  ctx.db.cols.notas[CH(21)] = { chave: CH(21), itens: [] };
  ctx.db.cols.contasPagar = { ['nf' + CH(20) + '-1']: { notaChave: CH(20), pagoEm: null, valor: 1 }, ['nf' + CH(20) + '-2']: { notaChave: CH(20), pagoEm: '2026-03-01', valor: 1 } };
  ctx.cfg.nfe.estado = { pendentes: { [CH(20)]: { desde: Date.now(), ciencia: true } } };
  await sefaz.rodada(ctx);
  assert.strictEqual(ctx.db.cols.notas[CH(20)].cancelada, true);
  assert.strictEqual(ctx.db.cols.notas[CH(21)].cancelada, undefined); // outro tipo de evento não cancela
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 100);
  assert.deepStrictEqual(Object.keys(ctx.db.cols.contasPagar), ['nf' + CH(20) + '-2']); // só a conta já paga permanece
  assert.strictEqual(CH(20) in ctx.cfg.nfe.estado.pendentes, false);
});

test('rodada: pendência sem XML há mais de 7 dias sai da fila de ciência', async () => {
  const f = fiscalFalso({ dist: () => ({ cStat: '137', xMotivo: 'n', ultNSU: '1' }) });
  const ctx = novoCtx(f);
  ctx.cfg.nfe.estado = { pendentes: { [CH(30)]: { desde: Date.now() - 8 * 24 * 3600e3, ciencia: true }, [CH(31)]: { desde: Date.now() - 6 * 24 * 3600e3, ciencia: true } } };
  await sefaz.rodada(ctx);
  assert.deepStrictEqual(Object.keys(ctx.cfg.nfe.estado.pendentes), [CH(31)]);
});
