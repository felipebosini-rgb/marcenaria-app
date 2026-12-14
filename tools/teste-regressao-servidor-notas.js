// Regressão das rotas de notas de compra e da configuração da busca na Receita (server.js), com o servidor de verdade numa pasta temporária.
// Os testes dependem da ordem (cada um usa o que o anterior gravou). Os de acesso pela rede são pulados se o computador não tem IPv4 externo.
// Uso: node tools/teste-regressao-servidor-notas.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

// endereço da rede (não é o próprio computador): é por ele que o servidor cobra a chave; pelo 127.0.0.1 a pessoa é sempre o administrador
const IP_REDE = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (i.family === 'IPv4' && !i.internal) return i.address; return null; })();

const RAIZ = path.join(__dirname, '..');
const PORTA = 19500 + Math.floor(Math.random() * 90);
let saida = '';
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-reg-notas-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv = null;
function pedido(method, p, body, o) {
  o = o || {};
  return new Promise((res) => {
    const h = { 'content-type': o.tipo || 'application/json' }; if (o.chave !== null) h['x-chave'] = o.chave || '123456';
    const rq = http.request({ host: o.host || '127.0.0.1', port: PORTA, path: p, method, headers: h }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* texto */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(typeof body === 'string' ? body : JSON.stringify(body)); rq.end();
  });
}
const CNPJ_EMP = '11222333000181';
const nota = (chave, dest) => `<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}"><ide><nNF>8</nNF><serie>1</serie><dhEmi>2026-03-10T10:00:00-03:00</dhEmi></ide>` +
  `<emit><CNPJ>76543210000155</CNPJ><xNome>Madeireira</xNome></emit><dest><CNPJ>${dest}</CNPJ></dest><det nItem="1"><prod><cProd>MDF15</cProd><xProd>MDF 15</xProd><NCM>44111390</NCM><uCom>UN</uCom><qCom>4.0000</qCom><vUnCom>200.00</vUnCom><vProd>800.00</vProd><vFrete>40.00</vFrete></prod><imposto></imposto></det>` +
  `<total><ICMSTot><vNF>840.00</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
const CH1 = '41261076543210000155550010000033331000033333', CH2 = '41261076543210000155550010000044441000044444';

test.before(async () => {
  srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
  srv.stdout.on('data', (d) => { saida += d; }); srv.stderr.on('data', (d) => { saida += d; });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  assert.strictEqual(r.s, 200, 'servidor não subiu');
  // a porta pode ser de outro programa: só vale se ESTE servidor (com a pasta de dados deste teste) está de pé nela
  assert.strictEqual(srv.exitCode, null, 'o servidor deste teste saiu (porta ocupada?): ' + saida.slice(-300));
  assert.ok(saida.includes(DADOS), 'a porta respondeu, mas não é o servidor deste teste: ' + saida.slice(-300));
});
test.after(() => { if (srv) srv.kill(); try { fs.rmSync(DADOS, { recursive: true, force: true }); } catch (e) { /* ok */ } });

test('pelo endereço da rede as rotas de notas exigem a chave: sem chave ou com chave errada nada é gravado', { skip: !IP_REDE && 'sem endereço de rede neste computador' }, async () => {
  let r = await pedido('POST', '/api/notas/xml', nota(CH1, CNPJ_EMP), { tipo: 'application/xml', chave: null, host: IP_REDE });
  assert.strictEqual(r.s, 401);
  r = await pedido('POST', '/api/notas/xml', nota(CH1, CNPJ_EMP), { tipo: 'application/xml', chave: 'errada', host: IP_REDE });
  assert.strictEqual(r.s, 401);
  const todos = (await pedido('GET', '/api/all')).j;
  assert.deepStrictEqual(Object.keys((todos.cols && todos.cols.notas) || {}), []);
});

test('XML que não é NF-e volta 422 xml_invalido', async () => {
  const r = await pedido('POST', '/api/notas/xml', '<qualquer/>', { tipo: 'application/xml' });
  assert.strictEqual(r.s, 422); assert.strictEqual(r.j.erro, 'xml_invalido');
});

test('configuração da busca na Receita: valida CNPJ, certificado e UF, e grava só o que é válido', async () => {
  let r = await pedido('POST', '/api/nfe/config', { ligado: true, cnpj: '123' });
  assert.strictEqual(r.s, 422); assert.strictEqual(r.j.erro, 'config'); assert.match(r.j.mensagem, /CNPJ da empresa \(14 números\)/);
  r = await pedido('POST', '/api/nfe/config', { ligado: true, cnpj: CNPJ_EMP, uf: 'PR', certificado: 'nao-existe' });
  assert.strictEqual(r.s, 422); assert.match(r.j.mensagem, /Escolha o certificado digital/);
  r = await pedido('POST', '/api/nfe/config', { ligado: false, cnpj: CNPJ_EMP, uf: 'XX' });
  assert.strictEqual(r.s, 422); assert.strictEqual(r.j.mensagem, 'UF inválida.');
  r = await pedido('POST', '/api/nfe/config', { ligado: false, cnpj: '11.222.333/0001-81', uf: 'PR', ambiente: 'homologacao' });
  assert.strictEqual(r.s, 200);
  assert.strictEqual(r.j.cnpj, CNPJ_EMP); assert.strictEqual(r.j.uf, 'PR'); assert.strictEqual(r.j.ambiente, 'homologacao'); assert.strictEqual(r.j.ligado, false);
  r = await pedido('POST', '/api/nfe/config', { ligado: false, cnpj: CNPJ_EMP, ambiente: 'qualquer' });
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: ambiente desconhecido ('qualquer') cai em PRODUÇÃO da Receita em vez de ser recusado
  assert.strictEqual(r.j.ambiente, 'producao'); // valor desconhecido cai em produção
  assert.strictEqual(r.j.uf, 'PR'); // sem UF nova, mantém a anterior
  r = await pedido('GET', '/api/nfe/config');
  assert.strictEqual(r.s, 200); assert.strictEqual(r.j.cnpj, CNPJ_EMP);
});

test('nota emitida para outro CNPJ é recusada (422 outro_destinatario) quando a empresa está configurada; a da empresa entra', async () => {
  let r = await pedido('POST', '/api/notas/xml', nota(CH1, '99999999000199'), { tipo: 'application/xml' });
  assert.strictEqual(r.s, 422); assert.strictEqual(r.j.erro, 'outro_destinatario'); assert.match(r.j.mensagem, /outro CNPJ/);
  r = await pedido('POST', '/api/notas/xml', nota(CH2, CNPJ_EMP), { tipo: 'application/xml' });
  assert.strictEqual(r.s, 200); assert.deepStrictEqual(r.j, { chave: CH2, itens: 1, vinculados: 0 });
});

test('vincular com matéria-prima nova: cria o material (unidade desconhecida vira un; chapa ganha medidas padrão) e calcula o preço com frete e fator', async () => {
  let r = await pedido('POST', '/api/notas/vincular', { chave: CH2, n: 1, novo: { nome: '  MDF 15 mm  ', unidade: 'chapa' }, fator: 1 });
  assert.strictEqual(r.s, 200); assert.strictEqual(r.j.ok, true); assert.strictEqual(r.j.preco, 210); // (800 + 40) ÷ 4
  const id = r.j.materialId;
  let m = (await pedido('GET', '/api/all')).j.cols.materiais[id];
  assert.strictEqual(m.nome, 'MDF 15 mm'); assert.strictEqual(m.unidade, 'chapa'); assert.strictEqual(m.comprimentoChapa, 2750); assert.strictEqual(m.larguraChapa, 1850);
  assert.strictEqual(m.preco, 210); assert.strictEqual(m.precoOrigem, 'nota'); assert.strictEqual(m.vinculos[0].cProd, 'MDF15');
  r = await pedido('POST', '/api/notas/vincular', { chave: CH2, n: 1, novo: { nome: 'Cola', unidade: 'galão' }, fator: 4 });
  assert.strictEqual(r.j.preco, 52.5);
  m = (await pedido('GET', '/api/all')).j.cols.materiais[r.j.materialId];
  assert.strictEqual(m.unidade, 'un'); assert.strictEqual(m.comprimentoChapa, undefined);
});

test('vincular: nota, item ou matéria-prima inexistentes voltam 404 com código estável', async () => {
  let r = await pedido('POST', '/api/notas/vincular', { chave: 'nao-existe', n: 1, materialId: 'x' });
  assert.strictEqual(r.s, 404); assert.strictEqual(r.j.erro, 'nao_encontrado');
  r = await pedido('POST', '/api/notas/vincular', { chave: CH2, n: 9, materialId: 'x' });
  assert.strictEqual(r.s, 404); assert.match(r.j.mensagem, /Item não encontrado/);
  r = await pedido('POST', '/api/notas/vincular', { chave: CH2, n: 1, materialId: 'm-fantasma' });
  assert.strictEqual(r.s, 404); assert.match(r.j.mensagem, /Matéria-prima não encontrada/);
});

test('consultar a Receita com a busca desligada volta 409 desligado', async () => {
  const r = await pedido('POST', '/api/nfe/agora', {});
  assert.strictEqual(r.s, 409); assert.strictEqual(r.j.erro, 'desligado');
});

test('o celular (chave de campo, pela rede) não mexe na configuração da Receita nem importa nota', { skip: !IP_REDE && 'sem endereço de rede neste computador' }, async () => {
  let r = await pedido('POST', '/api/nfe/config', { ligado: false, cnpj: '00000000000000' }, { chave: '654321', host: IP_REDE });
  assert.strictEqual(r.s, 403);
  assert.strictEqual((await pedido('GET', '/api/nfe/config')).j.cnpj, CNPJ_EMP);
  r = await pedido('POST', '/api/notas/xml', nota('41261076543210000155550010000055551000055555', CNPJ_EMP), { tipo: 'application/xml', chave: '654321', host: IP_REDE });
  assert.strictEqual(r.s, 403);
});
