// NF-e do projeto pelos provedores (Focus NFe e Nuvem Fiscal), contra provedores simulados que conferem o formato
// do pedido (campos obrigatórios e tipos) e imitam o que a documentação diz: emissão assíncrona, referência repetida,
// rejeição da SEFAZ, recusa antes da SEFAZ, queda de conexão depois do envio, provedor fora do ar, token errado.
// Uso: node tools/teste-emissao-api.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const PORTA = 18900 + Math.floor(Math.random() * 90);
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-api-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const esp = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'ok     ' : 'FALHOU ') + n + (!c && x !== undefined ? ' → ' + String(typeof x === 'string' ? x : JSON.stringify(x)).slice(0, 400) : '')); };
const CNPJ = '11222333000181';
const corpoDe = (req) => new Promise((ok2) => { const p = []; req.on('data', (d) => p.push(d)); req.on('end', () => ok2(Buffer.concat(p).toString('utf8'))); });
const responde = (res, st, obj, tipo) => { res.writeHead(st, { 'content-type': tipo || 'application/json' }); res.end(typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj)); };
const xmlAutorizado = (chave, n) => '<?xml version="1.0" encoding="UTF-8"?><nfeProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe' + chave + '" versao="4.00"><ide><nNF>' + n + '</nNF></ide></infNFe></NFe><protNFe versao="4.00"><infProt><chNFe>' + chave + '</chNFe><nProt>141260000000' + n + '</nProt><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>';
const PDF = Buffer.from('%PDF-1.4\n% DANFE simulado\n' + 'x'.repeat(300));

// ---------- Focus NFe simulada ----------
const focus = { modo: 'normal', notas: {}, posts: {}, consultasAteAutorizar: 1, ultimoCorpo: null, eventos: [], noDisco: {} };
const REQ_FOCUS = ['natureza_operacao', 'data_emissao', 'tipo_documento', 'finalidade_emissao', 'local_destino', 'consumidor_final', 'presenca_comprador', 'cnpj_emitente', 'inscricao_estadual_emitente',
  'nome_destinatario', 'logradouro_destinatario', 'numero_destinatario', 'bairro_destinatario', 'municipio_destinatario', 'uf_destinatario', 'indicador_inscricao_estadual_destinatario', 'items'];
const REQ_ITEM = ['numero_item', 'codigo_produto', 'descricao', 'cfop', 'codigo_ncm', 'quantidade_comercial', 'valor_unitario_comercial', 'valor_bruto', 'unidade_comercial', 'icms_origem', 'icms_situacao_tributaria', 'pis_situacao_tributaria', 'cofins_situacao_tributaria'];
function chaveFalsa(n) { return ('41261111222333000181550010' + String(n).padStart(9, '0') + '1234567890').slice(0, 44); }
const srvFocus = http.createServer(async (req, res) => {
  const corpo = await corpoDe(req);
  const auth = String(req.headers.authorization || '');
  if (auth !== 'Basic ' + Buffer.from('tok-homolog-123:').toString('base64')) return responde(res, 401, 'HTTP Basic: Access denied.\n', 'text/html');
  const u = new URL(req.url, 'http://x');
  const j = corpo ? JSON.parse(corpo) : {};
  if (req.method === 'POST' && u.pathname === '/v2/nfe') {
    const ref = u.searchParams.get('ref');
    focus.posts[ref] = (focus.posts[ref] || 0) + 1;
    const ja = focus.notas[ref];
    if (ja && ja.status === 'processando_autorizacao') return responde(res, 422, { codigo: 'pending_operation', mensagem: 'A nota fiscal ainda está em processamento.' });
    if (ja && (ja.status === 'autorizado' || ja.status === 'cancelado')) return responde(res, 422, { codigo: 'already_processed', mensagem: 'A nota fiscal já foi autorizada.' });
    const faltam = REQ_FOCUS.filter((k) => j[k] == null).concat(!j.cpf_destinatario && !j.cnpj_destinatario ? ['cpf_destinatario'] : []);
    for (const it of j.items || []) for (const k of REQ_ITEM) if (it[k] == null) faltam.push('items.' + k);
    if (focus.modo === 'recusa') faltam.push('codigo_ncm (simulado)');
    if (faltam.length) return responde(res, 422, { codigo: 'erro_validacao_schema', mensagem: 'Erro de validação', erros: faltam.map((c) => ({ campo: c, mensagem: 'obrigatório' })) });
    focus.ultimoCorpo = j;
    // a nota "enviando" já está no disco quando o pedido chega ao provedor?
    try { focus.noDisco[ref] = fs.readFileSync(path.join(DADOS, 'db.json'), 'utf8').includes('"' + ref + '"'); } catch (e) { focus.noDisco[ref] = false; }
    const n = Number(j.numero);
    focus.notas[ref] = { status: 'processando_autorizacao', numero: n, serie: j.serie, consultas: 0, rejeita: focus.modo === 'rejeita', lento: focus.modo === 'lento', duplicada: focus.modo === 'duplicada' };
    if (focus.modo === 'cai') { req.socket.destroy(); focus.notas[ref].consultas = 99; return; } // recebeu e processou, mas a resposta não volta
    return responde(res, 202, { cnpj_emitente: CNPJ, ref, status: 'processando_autorizacao' });
  }
  let m = u.pathname.match(/^\/v2\/nfe\/([^/]+)$/);
  if (m && req.method === 'GET') {
    const nt = focus.notas[m[1]];
    if (!nt) return responde(res, 404, { codigo: 'nao_encontrado', mensagem: 'Nota fiscal não encontrada.' });
    nt.consultas++;
    if (nt.status === 'processando_autorizacao' && !nt.lento && nt.consultas >= focus.consultasAteAutorizar) nt.status = nt.rejeita || nt.duplicada ? 'erro_autorizacao' : 'autorizado';
    const base = { cnpj_emitente: CNPJ, ref: m[1], status: nt.status };
    if (nt.status === 'erro_autorizacao' && nt.duplicada) return responde(res, 200, Object.assign(base, { status_sefaz: '539', mensagem_sefaz: 'Rejeicao: Duplicidade de NF-e, com diferenca na Chave de Acesso' }));
    if (nt.status === 'erro_autorizacao') return responde(res, 200, Object.assign(base, { status_sefaz: '778', mensagem_sefaz: 'Rejeicao: Informado NCM inexistente' }));
    if (nt.status === 'processando_autorizacao') return responde(res, 200, base);
    return responde(res, 200, Object.assign(base, { status_sefaz: nt.status === 'cancelado' ? '135' : '100', mensagem_sefaz: 'Autorizado o uso da NF-e', chave_nfe: 'NFe' + chaveFalsa(nt.numero), numero: String(nt.numero), serie: String(nt.serie),
      protocolo: '141260000000' + nt.numero, caminho_xml_nota_fiscal: '/arquivos/' + m[1] + '-nfe.xml', caminho_danfe: '/arquivos/' + m[1] + '.pdf' }));
  }
  if (m && req.method === 'DELETE') {
    const nt = focus.notas[m[1]];
    if (!nt || nt.status !== 'autorizado') return responde(res, 422, { codigo: 'nfe_nao_autorizada', mensagem: 'Nota não autorizada' });
    if (!j.justificativa || j.justificativa.length < 15) return responde(res, 400, { codigo: 'requisicao_invalida', mensagem: 'justificativa curta' });
    nt.status = 'cancelado'; focus.eventos.push('cancelamento:' + m[1]);
    return responde(res, 200, { status: 'cancelado', status_sefaz: '135', mensagem_sefaz: 'Evento registrado e vinculado a NF-e', caminho_xml_cancelamento: '/arquivos/' + m[1] + '-can.xml' });
  }
  m = u.pathname.match(/^\/v2\/nfe\/([^/]+)\/carta_correcao$/);
  if (m && req.method === 'POST') {
    focus.eventos.push('cce:' + m[1] + ':' + j.correcao);
    return responde(res, 200, { status: 'autorizado', status_sefaz: '135', mensagem_sefaz: 'Evento registrado', caminho_xml_carta_correcao: '/arquivos/' + m[1] + '-cce.xml', numero_carta_correcao: 1 });
  }
  if (req.method === 'POST' && u.pathname === '/v2/nfe/inutilizacao') {
    focus.eventos.push('inut:' + j.serie + ':' + j.numero_inicial + '-' + j.numero_final + ':' + j.cnpj);
    return responde(res, 200, { status: 'autorizado', status_sefaz: '102', mensagem_sefaz: 'Inutilizacao de numero homologado', protocolo_sefaz: '141260000009999', caminho_xml: '/arquivos/inut.xml' });
  }
  m = u.pathname.match(/^\/arquivos\/(.+)$/);
  if (m && req.method === 'GET') {
    if (/\.pdf$/.test(m[1])) return responde(res, 200, PDF, 'application/pdf');
    const ref = m[1].replace(/-(nfe|can|cce)\.xml$/, '');
    const nt = focus.notas[ref];
    if (/-nfe\.xml$/.test(m[1]) && nt) return responde(res, 200, xmlAutorizado(chaveFalsa(nt.numero), nt.numero), 'application/xml');
    return responde(res, 200, '<procEventoNFe versao="1.00"><retEvento><infEvento><cStat>135</cStat></infEvento></retEvento></procEventoNFe>', 'application/xml');
  }
  responde(res, 404, { codigo: 'nao_encontrado', mensagem: 'rota' });
});

// ---------- Nuvem Fiscal simulada ----------
const nuvem = { tokens: 0, notas: {}, erros: [], eventos: [], modo: 'normal' };
const tipo = (v, t) => (t === 'int' ? Number.isInteger(v) : t === 'num' ? typeof v === 'number' : typeof v === 'string');
function confereInfNFe(b) {
  const e = [], inf = b.infNFe || {};
  const t = (cam, v, tp) => { if (!tipo(v, tp)) e.push(cam + ' deveria ser ' + tp + ' e veio ' + JSON.stringify(v)); };
  if (b.ambiente !== 'homologacao') e.push('ambiente');
  if (typeof b.referencia !== 'string' || b.referencia.length > 50) e.push('referencia');
  const ide = inf.ide || {};
  for (const k of ['cUF', 'mod', 'serie', 'nNF', 'tpNF', 'idDest', 'tpImp', 'tpEmis', 'finNFe', 'indFinal', 'indPres', 'procEmi']) t('ide.' + k, ide[k], 'int');
  for (const k of ['natOp', 'cMunFG', 'dhEmi']) t('ide.' + k, ide[k], 'str');
  t('emit.CNPJ', (inf.emit || {}).CNPJ, 'str'); t('emit.CRT', (inf.emit || {}).CRT, 'int'); t('emit.enderEmit.cMun', ((inf.emit || {}).enderEmit || {}).cMun, 'str'); t('emit.enderEmit.CEP', ((inf.emit || {}).enderEmit || {}).CEP, 'str');
  if (!Array.isArray(inf.det) || !inf.det.length) e.push('det deveria ser lista');
  for (const d of inf.det || []) {
    t('det.nItem', d.nItem, 'int'); const p = d.prod || {};
    for (const k of ['cProd', 'cEAN', 'xProd', 'NCM', 'CFOP', 'uCom', 'cEANTrib', 'uTrib']) t('det.prod.' + k, p[k], 'str');
    for (const k of ['qCom', 'vUnCom', 'vProd', 'qTrib', 'vUnTrib']) t('det.prod.' + k, p[k], 'num');
    t('det.prod.indTot', p.indTot, 'int');
    const sn = ((d.imposto || {}).ICMS || {}).ICMSSN102 || {}; t('ICMSSN102.orig', sn.orig, 'int'); t('ICMSSN102.CSOSN', sn.CSOSN, 'str');
  }
  t('total.ICMSTot.vNF', ((inf.total || {}).ICMSTot || {}).vNF, 'num');
  t('transp.modFrete', (inf.transp || {}).modFrete, 'int');
  const dp = (inf.pag || {}).detPag;
  if (!Array.isArray(dp)) e.push('pag.detPag deveria ser lista'); else for (const x of dp) { t('detPag.tPag', x.tPag, 'str'); t('detPag.vPag', x.vPag, 'num'); }
  if (inf.cobr && !Array.isArray(inf.cobr.dup)) e.push('cobr.dup deveria ser lista');
  return e;
}
let idN = 0;
const srvNuvem = http.createServer(async (req, res) => {
  const corpo = await corpoDe(req);
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/oauth/token' && req.method === 'POST') {
    const f = new URLSearchParams(corpo);
    if (f.get('grant_type') !== 'client_credentials' || f.get('client_id') !== 'cli-1' || f.get('client_secret') !== 'seg-1' || !/\bnfe\b/.test(f.get('scope') || '')) return responde(res, 401, { error: 'invalid_client' });
    nuvem.tokens++;
    return responde(res, 200, { access_token: 'tk-' + nuvem.tokens, token_type: 'bearer', expires_in: 2592000, scope: f.get('scope') });
  }
  if (!/^Bearer tk-\d+$/.test(String(req.headers.authorization || ''))) return responde(res, 401, { error: { code: 'Unauthorized', message: 'token' } });
  const j = corpo && /json/.test(String(req.headers['content-type'] || '')) ? JSON.parse(corpo) : {};
  if (u.pathname === '/nfe' && req.method === 'POST') {
    const e = confereInfNFe(j);
    if (e.length) { nuvem.erros.push(...e); return responde(res, 400, { error: { code: 'ValidationFailed', message: 'Dados inválidos', errors: e.map((x) => ({ field: x, message: 'tipo' })) } }); }
    const id = 'nfe_' + (++idN);
    const n = j.infNFe.ide.nNF;
    if (nuvem.modo === 'erro') { nuvem.notas[id] = { id, ambiente: 'homologacao', status: 'erro', referencia: j.referencia, numero: n, serie: j.infNFe.ide.serie, autorizacao: { status: 'erro', mensagem: 'Timeout na comunicação com a SEFAZ antes do envio' } }; return responde(res, 200, nuvem.notas[id]); }
    nuvem.notas[id] = { id, ambiente: 'homologacao', status: 'autorizado', referencia: j.referencia, numero: n, serie: j.infNFe.ide.serie, chave: chaveFalsa(n), valor_total: j.infNFe.total.ICMSTot.vNF,
      autorizacao: { status: 'registrado', codigo_status: 100, motivo_status: 'Autorizado o uso da NF-e', numero_protocolo: '14126000000' + n } };
    return responde(res, 200, nuvem.notas[id]);
  }
  if (u.pathname === '/nfe' && req.method === 'GET') {
    const lista = Object.values(nuvem.notas).filter((x) => (!u.searchParams.get('referencia') || x.referencia === u.searchParams.get('referencia')) && u.searchParams.get('cpf_cnpj') === CNPJ);
    return responde(res, 200, { '@count': lista.length, data: lista.slice(0, Number(u.searchParams.get('$top') || 10)) });
  }
  if (u.pathname === '/nfe/inutilizacoes' && req.method === 'POST') {
    if (!Number.isInteger(j.ano) || !Number.isInteger(j.serie) || !Number.isInteger(j.numero_inicial) || j.ambiente !== 'homologacao') return responde(res, 400, { error: { message: 'inutilizacao invalida' } });
    nuvem.eventos.push('inut:' + j.numero_inicial + '-' + j.numero_final);
    return responde(res, 200, { id: 'inu_1', status: 'registrado', codigo_status: 102, motivo_status: 'Inutilizacao homologada', numero_protocolo: '141260000008888' });
  }
  let m = u.pathname.match(/^\/nfe\/(nfe_\d+)(\/xml|\/pdf|\/cancelamento|\/cancelamento\/xml|\/carta-correcao|\/carta-correcao\/xml)?$/);
  if (m) {
    const nt = nuvem.notas[m[1]];
    if (!nt) return responde(res, 404, { error: { message: 'não encontrada' } });
    if (!m[2]) return responde(res, 200, nt);
    if (m[2] === '/xml') return responde(res, 200, xmlAutorizado(nt.chave, nt.numero), 'application/xml');
    if (m[2] === '/pdf') return responde(res, 200, PDF, 'application/pdf');
    if (m[2] === '/cancelamento' && req.method === 'POST') { nt.status = 'cancelado'; nuvem.eventos.push('cancelamento:' + j.justificativa); return responde(res, 200, { id: 'evt_c', status: 'registrado', codigo_status: 135, motivo_status: 'Evento registrado', numero_protocolo: '141260000007777' }); }
    if (m[2] === '/carta-correcao' && req.method === 'POST') { nuvem.eventos.push('cce:' + j.correcao); return responde(res, 200, { id: 'evt_cc', status: 'registrado', codigo_status: 135, motivo_status: 'Evento registrado', numero_protocolo: '141260000006666' }); }
    return responde(res, 200, '<procEventoNFe/>', 'application/xml');
  }
  responde(res, 404, { error: { message: 'rota' } });
});

// ---------- servidor Klistocch ----------
let srv = null, log = '';
function ligar(env) {
  srv = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }, env) });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
}
function pedido(method, p, body, o) {
  o = o || {};
  return new Promise((res) => {
    const h = { 'content-type': 'application/json' }; if (o.chave) h['x-chave'] = o.chave; if (o.host) h.host = o.host;
    // o celular precisa vir de outro endereço (127.0.0.1 é sempre o escritório): usa o IP da rede deste computador
    const rq = http.request({ host: o.chave ? (IP_REDE || '127.0.0.1') : '127.0.0.1', port: PORTA, path: p, method, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const b = Buffer.concat(partes), t = b.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* binário */ } res({ s: rs.statusCode, j, t, b, h: rs.headers }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
const IP_REDE = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (i.family === 'IPv4' && !i.internal) return i.address; return null; })();
const op = (coll, id, data) => pedido('POST', '/api/op', { op: 'set', coll, id, data });
const ouvir = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
function fim(codigo) {
  try { srv && srv.kill(); } catch (e) { /* já saiu */ } srvFocus.close(); srvNuvem.close();
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* temporária */ } process.exit(codigo); }, 400);
}

(async () => {
  const pf = await ouvir(srvFocus), pn = await ouvir(srvNuvem);
  const ENDF = 'http://127.0.0.1:' + pf;
  ligar({ KLISTOCCH_PROVEDOR_TESTE: JSON.stringify({ focus: ENDF, nuvemfiscal: { api: 'http://127.0.0.1:' + pn, auth: 'http://127.0.0.1:' + pn + '/oauth/token' } }) });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await esp(200); r = await pedido('GET', '/api/ping'); }
  if (r.s !== 200) { console.error('o servidor não ligou:\n' + log); return fim(1); }

  // ---------- configuração ----------
  const emitente = { razaoSocial: 'Klistocch Moveis Planejados Ltda', fantasia: 'Klistocch', cnpj: CNPJ, ie: '9012345678', crt: 1, endereco: { logradouro: 'Rua das Industrias', numero: '500', bairro: 'Cidade Industrial', codMunicipio: '4106902', municipio: 'Curitiba', uf: 'PR', cep: '81000000', fone: '4133334444' } };
  r = await pedido('POST', '/api/fiscal/config', { emitente, ambiente: 2, serie: 1, provedor: 'focus', api: { focus: { tokenHomologacao: 'tok-homolog-123' } } });
  ok('configura o provedor Focus', r.s === 200 && r.j.provedor === 'focus' && r.j.api.focus.temHomologacao && !r.t.includes('tok-homolog-123'), r.t);
  r = await pedido('POST', '/api/fiscal/config', { api: { focus: { tokenHomologacao: 'tem espaço e @' } } });
  ok('token com caracteres estranhos é recusado', r.s === 422, r.t);
  r = await pedido('POST', '/api/fiscal/status', {});
  ok('testar conexão com a Focus: token aceito', r.s === 200 && r.j.emOperacao === true && r.j.provedor === 'focus', r.t);
  r = await pedido('POST', '/api/fiscal/status', {}, { chave: '654321' });
  if (IP_REDE) ok('celular não mexe na nota fiscal', r.s === 403, r.s);

  // ---------- clientes e projetos ----------
  await op('clientes', 'c1', { nome: 'Marlene Souza', cpfCnpj: '529.982.247-25', tipoPessoa: 'PF', endereco: 'Rua das Flores, 120', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', cep: '80020-000', telefone: '41 99999-1111', email: 'marlene@exemplo.com' });
  const hoje = new Date(Date.now() - 3 * 3600e3), mais = (d) => new Date(hoje.getTime() + d * 864e5).toISOString().slice(0, 10);
  for (let i = 1; i <= 8; i++) await op('projetos', 'p' + i, { clienteId: 'c1', nome: (i === 1 ? 'Cozinha planejada' : 'Dormitório casal ' + i), valor: 10000 + i, status: 'producao', parcelas: i === 1 ? [{ id: 'a', tipo: 'Entrada', valor: 5000.5, vence: mais(1) }, { id: 'b', tipo: 'Parcela', valor: 5000.5, vence: mais(31) }] : [] });

  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p1' });
  ok('rascunho sem problemas, provedor focus, número 1', r.s === 200 && r.j.problemas.length === 0 && r.j.provedor === 'focus' && r.j.proximoNumero === 1, r.t);

  // ---------- 1) emissão normal (assíncrona) ----------
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p1' });
  const n1 = r.j;
  ok('Focus: nota autorizada depois da consulta', r.s === 200 && n1.status === 'autorizada' && n1.numero === 1 && /^nf[0-9a-f]{16}$/.test(n1.id) && n1.chave === chaveFalsa(1) && n1.provedor === 'focus', r.t);
  const fc = focus.ultimoCorpo || {};
  ok('Focus recebeu número, série, item, CSOSN 102, PIS/COFINS 49 e as duplicatas', fc.numero === 1 && fc.serie === 1 && fc.items[0].cfop === '5101' && fc.items[0].codigo_ncm === '94034000' && fc.items[0].icms_situacao_tributaria === '102' && fc.items[0].pis_situacao_tributaria === '49' &&
    fc.cpf_destinatario === '52998224725' && fc.duplicatas && fc.duplicatas.length === 2 && fc.duplicatas[0].numero === '001' && fc.formas_pagamento[0].valor_pagamento === 10001 && fc.indicador_inscricao_estadual_destinatario === 9, fc);
  ok('a nota "enviando" já estava gravada no disco quando o pedido saiu para o provedor', focus.noDisco[n1.id] === true, focus.noDisco);
  ok('XML autorizado e PDF guardados', n1.xmlArquivo === n1.id + '.xml' && n1.pdfArquivo === n1.id + '.pdf' && fs.existsSync(path.join(DADOS, 'arquivos', 'nfe', n1.id + '.xml')), n1);
  r = await pedido('GET', '/api/fiscal/danfe/' + n1.id);
  ok('DANFE em PDF (o do provedor)', r.s === 200 && /application\/pdf/.test(r.h['content-type']) && r.b.subarray(0, 4).toString() === '%PDF', r.s + ' ' + r.h['content-type']);
  r = await pedido('GET', '/api/fiscal/xml/' + n1.id);
  ok('XML para baixar', r.s === 200 && /<protNFe/.test(r.t), r.t.slice(0, 100));
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p1' });
  ok('projeto com nota autorizada não emite outra', r.s === 409, r.t);
  r = await pedido('POST', '/api/fiscal/cce', { chave: n1.id, correcao: 'Endereco de entrega: Rua das Flores, 120, fundos' });
  ok('carta de correção pela Focus', r.s === 200 && r.j.eventos.length === 1 && r.j.eventos[0].tipo === 'cce' && focus.eventos.some((e) => /^cce:/.test(e)), r.t);
  r = await pedido('POST', '/api/fiscal/cancelar', { chave: n1.id, justificativa: 'Cliente desistiu da compra' });
  ok('cancelamento pela Focus', r.s === 200 && r.j.status === 'cancelada' && focus.eventos.includes('cancelamento:' + n1.id), r.t);
  r = await pedido('GET', '/api/fiscal/danfe/' + n1.id);
  ok('nota cancelada: DANFE do XML com a tarja', r.s === 200 && /NOTA CANCELADA/.test(r.t), r.s);

  // ---------- 2) rejeição da SEFAZ ----------
  focus.modo = 'rejeita';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p2' });
  ok('rejeição da SEFAZ (778) vira nota rejeitada com dica', r.s === 200 && r.j.status === 'rejeitada' && r.j.cStat === '778' && r.j.numero === 2 && /NCM/.test(r.j.dica || ''), r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('número da rejeitada aparece para inutilizar', r.s === 200 && r.j.pulados.includes(2), r.j && r.j.pulados);
  r = await pedido('POST', '/api/fiscal/inutilizar', { de: 2, ate: 2, justificativa: 'Numeracao nao utilizada por rejeicao' });
  ok('inutilização pela Focus', r.s === 200 && r.j.protocolo === '141260000009999' && focus.eventos.includes('inut:1:2-2:' + CNPJ) && !r.j.config.pulados.includes(2), r.t);

  // ---------- 3) recusa antes da SEFAZ: o número volta ----------
  focus.modo = 'recusa';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p3' });
  ok('recusa da Focus (validação) explica o campo e devolve o número', r.s === 200 && r.j.status === 'rejeitada' && r.j.numeroDevolvido === true && /codigo_ncm/.test(r.j.xMotivo), r.t);
  focus.modo = 'normal';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p3' });
  ok('próxima emissão usa o mesmo número 3 (sem buraco)', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === 3, r.t);

  // ---------- 4) conexão cai depois do envio: consulta, não reenvia ----------
  focus.modo = 'cai';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p4' });
  const ref4 = r.j && r.j.id;
  ok('queda depois do envio: consulta e fica autorizada, sem segundo envio', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === 4 && focus.posts[ref4] === 1, r.t + ' posts=' + (focus.posts[ref4]));

  // ---------- 5) processamento demorado ----------
  focus.modo = 'lento';
  // dois cliques juntos: um envia, o outro espera (409), e a Focus recebe um pedido só
  const [ra, rb] = await Promise.all([pedido('POST', '/api/fiscal/emitir', { projetoId: 'p5' }), pedido('POST', '/api/fiscal/emitir', { projetoId: 'p5' })]);
  r = ra.s === 200 ? ra : rb;
  const outro5 = ra.s === 200 ? rb : ra;
  ok('dois cliques ao mesmo tempo: só um envio', r.s === 200 && outro5.s === 409 && Object.keys(focus.notas).filter((k) => focus.notas[k].numero === 5).length === 1, ra.s + ' ' + rb.s);
  const n5 = r.j;
  ok('SEFAZ demorando: nota fica "enviando" com explicação', r.s === 200 && n5.status === 'enviando' && /confere sozinho/.test(n5.xMotivo || ''), r.t);
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p5' });
  ok('"Enviar de novo" durante o processamento só consulta (sem segundo envio)', r.s === 200 && r.j.status === 'enviando' && focus.posts[n5.id] === 1, r.t);
  r = await pedido('POST', '/api/fiscal/config', { provedor: 'nuvemfiscal' });
  ok('não troca de provedor com nota em envio', r.s === 422 && /em envio/.test(r.j.mensagem), r.t);
  focus.notas[n5.id].lento = false;
  r = await pedido('POST', '/api/fiscal/consultar', { chave: n5.id });
  ok('consulta depois: autorizada', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === 5, r.t);

  // ---------- 6) provedor fora do ar: não chegou, reenvia o mesmo número ----------
  focus.modo = 'normal';
  await new Promise((f) => srvFocus.close(f));
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p6' });
  const n6 = r.j;
  ok('Focus fora do ar: nota em envio, marcada como "não chegou"', r.s === 200 && n6.status === 'enviando' && n6.naoConsta === true && n6.numero === 6, r.t);
  await new Promise((f) => srvFocus.listen(pf, '127.0.0.1', f));
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p6' });
  ok('voltou: "Enviar de novo" manda a mesma nota (mesmo número e referência)', r.s === 200 && r.j.status === 'autorizada' && r.j.id === n6.id && r.j.numero === 6 && focus.posts[n6.id] === 1, r.t);

  // ---------- 7) token errado ----------
  r = await pedido('POST', '/api/fiscal/config', { api: { focus: { tokenHomologacao: 'tok-errado-999' } } });
  r = await pedido('POST', '/api/fiscal/status', {});
  ok('testar com token errado explica o problema', r.s === 422 && /recusou o token/.test(r.j.mensagem), r.t);
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p7' });
  const n7 = r.j;
  ok('emitir com token errado: nota em envio com a explicação, sem gastar número novo depois', r.s === 200 && n7.status === 'enviando' && n7.naoConsta && /recusou o token/.test(n7.xMotivo), r.t);
  await pedido('POST', '/api/fiscal/config', { api: { focus: { tokenHomologacao: 'tok-homolog-123' } } });
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p7' });
  ok('token corrigido: a mesma nota sai (número 7)', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === 7 && r.j.id === n7.id, r.t);

  // ---------- duplicidade (539): número usado por outra NF-e fora do Klistocch ----------
  await op('projetos', 'p10', { clienteId: 'c1', nome: 'Rack sala', valor: 2500, status: 'producao' });
  focus.modo = 'duplicada';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p10' });
  const n10 = r.j;
  ok('duplicidade (539) não vira rejeitada de cara: fica em envio, conferindo', r.s === 200 && n10.status === 'enviando' && n10.duplicidade === true, r.t);
  r = await pedido('POST', '/api/fiscal/consultar', { chave: n10.id });
  ok('conferida de novo: rejeitada, com explicação, e o número não vai para inutilizar', r.s === 200 && r.j.status === 'rejeitada' && r.j.numeroUsadoFora === true && /não deve ser inutilizado/.test(r.j.dica), r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('número usado fora não aparece em "números sem nota"', !r.j.pulados.includes(n10.numero), r.j.pulados);
  focus.modo = 'normal';
  const ea = require(path.join(PASTA, 'emissao-api.js'));
  ok('resposta antiga do provedor não desfaz cancelamento nem autorização', ea.aceita({ status: 'cancelada' }, 'autorizada') === false && ea.aceita({ status: 'autorizada' }, 'processando') === false && ea.aceita({ status: 'enviando' }, 'autorizada') === true && ea.aceita({ status: 'autorizada' }, 'cancelada') === true);

  // ---------- celular e /api/op ----------
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p8' }, { chave: '654321' });
  if (IP_REDE) ok('celular da obra não emite nota', r.s === 403, r.s);
  r = await pedido('POST', '/api/op', { op: 'update', coll: 'notasFiscais', id: n6.id, data: { status: 'cancelada' } });
  ok('notas fiscais não mudam por /api/op', r.s === 403, r.s);

  // ---------- Nuvem Fiscal ----------
  r = await pedido('POST', '/api/fiscal/config', { provedor: 'nuvemfiscal', api: { nuvemfiscal: { clientId: 'cli-1', clientSecret: 'seg-1' } } });
  ok('troca para a Nuvem Fiscal', r.s === 200 && r.j.provedor === 'nuvemfiscal' && r.j.api.nuvemfiscal.temSegredo && !r.t.includes('seg-1'), r.t);
  r = await pedido('POST', '/api/fiscal/status', {});
  ok('testar conexão com a Nuvem Fiscal', r.s === 200 && r.j.emOperacao, r.t);
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p8' });
  const n8 = r.j;
  ok('Nuvem Fiscal: autorizada, infNFe com os tipos certos (inteiros, valores, códigos em texto, listas)', r.s === 200 && n8.status === 'autorizada' && n8.numero === 9 && n8.idExterno && nuvem.erros.length === 0, r.t + ' ' + nuvem.erros.join('; '));
  ok('Nuvem Fiscal: XML e PDF guardados', n8.xmlArquivo && n8.pdfArquivo && fs.existsSync(path.join(DADOS, 'arquivos', 'nfe', n8.pdfArquivo)), n8);
  r = await pedido('POST', '/api/fiscal/consultar', { chave: n8.id });
  ok('consulta pela Nuvem Fiscal', r.s === 200 && r.j.status === 'autorizada', r.t);
  r = await pedido('POST', '/api/fiscal/cce', { chave: n8.id, correcao: 'Complemento do endereco: casa 2' });
  ok('carta de correção pela Nuvem Fiscal', r.s === 200 && r.j.eventos.length === 1 && nuvem.eventos.some((e) => /^cce:/.test(e)), r.t);
  r = await pedido('POST', '/api/fiscal/cancelar', { chave: n8.id, justificativa: 'Erro no valor combinado' });
  ok('cancelamento pela Nuvem Fiscal', r.s === 200 && r.j.status === 'cancelada', r.t);
  ok('um token só para todos os pedidos (guardado por 30 dias)', nuvem.tokens <= 2, nuvem.tokens);
  await op('projetos', 'p9', { clienteId: 'c1', nome: 'Painel de TV', valor: 3000, status: 'producao' });
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p9' });
  const pula = r.j.numero + 1;
  r = await pedido('POST', '/api/fiscal/config', { proximoNumero: pula + 1 }); // pula um número de propósito
  r = await pedido('POST', '/api/fiscal/inutilizar', { de: pula, ate: pula, justificativa: 'Numero pulado na configuracao' });
  ok('inutilização pela Nuvem Fiscal', r.s === 200 && nuvem.eventos.includes('inut:' + pula + '-' + pula), r.t);

  // ---------- Nuvem Fiscal "erro" (não chegou à SEFAZ): o número volta ----------
  await op('projetos', 'p11', { clienteId: 'c1', nome: 'Banheiro', valor: 4000, status: 'producao' });
  nuvem.modo = 'erro';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p11' });
  const n11 = r.j;
  ok('Nuvem Fiscal "erro" (antes da SEFAZ): rejeitada com o motivo e o número devolvido', r.s === 200 && n11.status === 'rejeitada' && n11.numeroDevolvido === true && /Timeout/.test(n11.xMotivo), r.t);
  nuvem.modo = 'normal';
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p11' });
  ok('a próxima emissão usa o mesmo número', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === n11.numero, r.t);

  // ---------- numeração nunca volta para trás ----------
  r = await pedido('POST', '/api/fiscal/config', { proximoNumero: 3 });
  ok('próximo número menor que um já usado é recusado', r.s === 422, r.t);

  console.log(falhas ? '\n' + falhas + ' falha(s).' : '\nEmissão por API OK: Focus NFe e Nuvem Fiscal (emissão, consulta, rejeição, recusa, queda, fora do ar, token, CC-e, cancelamento e inutilização).');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.error(e); console.error(log.slice(-2000)); fim(1); });
