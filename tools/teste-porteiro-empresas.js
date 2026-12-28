// Cadastro de empresas e endereço → empresa (nuvem/porteiro/empresas.js). Só nomes inventados (exemplo.com).
// Uso: node tools/teste-porteiro-empresas.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar, slugValido, RESERVADOS, ErroEmpresa } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const { FUSOS } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const chaves = require(path.join(RAIZ, 'nuvem', 'porteiro', 'chaves.js'));
const crypto = require('crypto');
const MESTRA = 'mestra-inventada-de-teste-0123456789';
const MESTRA_ERRADA = 'outra-mestra-inventada-de-teste-99999';
const DOM = 'exemplo.com';
const pastas = [];
const temp = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-empresas-')); pastas.push(p); return p; };
after(() => { for (const p of pastas) fs.rmSync(p, { recursive: true, force: true }); });
const reg = (pasta) => criar(pasta || temp(), { dominio: DOM, avisar: () => {} });
const codigoDe = (fn) => {
  try { fn(); } catch (e) { return e instanceof ErroEmpresa ? e.codigo : 'outro: ' + e.message; }
  return null;
};
const HEX = '0123456789abcdef';
const empresa = (ex) => Object.assign({ id: HEX, slug: 'alfa', nome: 'Alfa', estado: 'teste', dominios: [], criadaEm: '2026-12-26T12:00:00.000Z' }, ex);
const gravarBruto = (pasta, obj) => {
  const texto = typeof obj === 'string' ? obj : JSON.stringify(obj);
  fs.writeFileSync(path.join(pasta, 'empresas.json'), texto);
  return pasta;
};

test('slugValido: aceita minúsculas, números e hífen no meio; recusa maiúscula, hífen no fim ou duplo, reservado e tamanho errado', () => {
  for (const s of ['alfa', 'abc', 'alfa-2', 'a-b', 'demonstracao', 'a'.repeat(31)]) assert.ok(slugValido(s), s);
  for (const s of ['Alfa', 'ab', 'a'.repeat(32), 'alfa-', 'al--fa', '1alfa', 'alfa beta', 'alfa.beta', 'www', 'arq', '', undefined, null, 5]) {
    assert.ok(!slugValido(s), String(s));
  }
});

test('RESERVADOS: a lista do contrato, com arq reservado e demonstracao livre', () => {
  const lista = ['www', 'painel', 'api', 'admin', 'administrador', 'suporte', 'status', 'arq', 'app', 'demo', 'mail', 'email',
    'smtp', 'imap', 'pop', 'ftp', 'ns1', 'ns2', 'webhook', 'webhooks', 'ajuda', 'site', 'blog', 'loja', 'entrar', 'login',
    'conta', 'contas', 'cobranca', 'static', 'cdn', 'assets'];
  assert.strictEqual(RESERVADOS.size, lista.length);
  for (const s of lista) assert.ok(RESERVADOS.has(s), s);
  assert.ok(!RESERVADOS.has('demonstracao'));
});

test('criar: dominio da plataforma tem de ser texto em minúsculas', () => {
  assert.throws(() => criar(temp(), { dominio: 'Exemplo.com', avisar: () => {} }));
  assert.throws(() => criar(temp(), { avisar: () => {} }));
});

test('adicionar: estado teste, dominios vazio, id de 16 letras hex fixo, nome aparado, criadaEm ISO', () => {
  const r = reg();
  const e = r.adicionar({ slug: 'alfa', nome: '  Alfa Móveis  ' });
  assert.match(e.id, /^[0-9a-f]{16}$/);
  assert.strictEqual(e.slug, 'alfa');
  assert.strictEqual(e.nome, 'Alfa Móveis');
  assert.strictEqual(e.estado, 'teste');
  assert.deepStrictEqual(e.dominios, []);
  assert.strictEqual(new Date(e.criadaEm).toISOString(), e.criadaEm);
  assert.deepStrictEqual(r.porId(e.id), e);
});

test('adicionar: erros por código (slug inválido ou reservado, nome vazio, longo ou com controle, slug repetido)', () => {
  const r = reg();
  r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'Alfa', nome: 'Beta' })), 'slug');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'www', nome: 'Beta' })), 'slug');
  assert.strictEqual(codigoDe(() => r.adicionar({ nome: 'Beta' })), 'slug');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: '' })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: '   ' })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta' })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: 'a'.repeat(81) })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: 'Beta\u0007' })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: 'Beta\nGama' })), 'nome');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'alfa', nome: 'Outra' })), 'existe');
  assert.strictEqual(r.adicionar({ slug: 'beta', nome: 'a'.repeat(80) }).nome.length, 80);
  assert.strictEqual(r.listar().length, 2);
});

test('encerrada: o endereço nunca é reaproveitado, e a empresa não sai da lista', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.mudarEstado(alfa.id, 'encerrada');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'alfa', nome: 'Nova' })), 'existe');
  assert.strictEqual(r.porId(alfa.id).estado, 'encerrada');
  assert.strictEqual(r.listar().length, 1);
});

test('mudarEstado: nao_encontrada, estado inválido, encerrada não volta, igual não grava, e ativa funciona', () => {
  const pasta = temp();
  const r = reg(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  assert.strictEqual(codigoDe(() => r.mudarEstado('deadbeefdeadbeef', 'ativa')), 'nao_encontrada');
  assert.strictEqual(codigoDe(() => r.mudarEstado(alfa.id, 'pausada')), 'estado');
  assert.strictEqual(r.mudarEstado(alfa.id, 'ativa').estado, 'ativa');
  r.mudarEstado(alfa.id, 'encerrada');
  assert.strictEqual(codigoDe(() => r.mudarEstado(alfa.id, 'ativa')), 'encerrada');
  assert.strictEqual(codigoDe(() => r.mudarEstado(alfa.id, 'teste')), 'encerrada');
  assert.strictEqual(r.mudarEstado(alfa.id, 'encerrada').estado, 'encerrada');

  const r2 = reg(temp());
  const beta = r2.adicionar({ slug: 'beta', nome: 'Beta' });
  const renomear = fs.renameSync;
  let gravacoes = 0;
  fs.renameSync = (...a) => { gravacoes++; return renomear(...a); };
  try { r2.mudarEstado(beta.id, 'teste'); } finally { fs.renameSync = renomear; }
  assert.strictEqual(gravacoes, 0, 'mudar para o estado que já está não deveria gravar');
});

test('definirDominios: aparado, em minúsculas, repetido entra uma vez; o domínio fica com a empresa', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const e = r.definirDominios(alfa.id, ['  Loja.Cliente.com.br ', 'loja.cliente.com.br', 'shop.cliente.com']);
  assert.deepStrictEqual(e.dominios, ['loja.cliente.com.br', 'shop.cliente.com']);
  assert.strictEqual(r.doEndereco('LOJA.cliente.com.br').id, alfa.id);
});

test('definirDominios: recusa domínio inválido, da plataforma, sub da plataforma e IP', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  for (const d of ['192.0.2.1', 'localhost', 'exemplo.com', 'x.exemplo.com', 'alfa.cliente.com.', 'a..b.com', '', 123, ' ']) {
    assert.strictEqual(codigoDe(() => r.definirDominios(alfa.id, [d])), 'dominio', String(d));
  }
  assert.strictEqual(codigoDe(() => r.definirDominios(alfa.id, 'loja.cliente.com')), 'dominio');
  assert.strictEqual(codigoDe(() => r.definirDominios('deadbeefdeadbeef', ['loja.cliente.com'])), 'nao_encontrada');
  assert.deepStrictEqual(r.porId(alfa.id).dominios, []);
});

test('definirDominios: no máximo 5 domínios (repetido não conta duas vezes)', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const seis = ['d1', 'd2', 'd3', 'd4', 'd5', 'd6'].map((x) => x + '.cliente.com');
  assert.strictEqual(codigoDe(() => r.definirDominios(alfa.id, seis)), 'dominio');
  assert.strictEqual(r.definirDominios(alfa.id, seis.slice(0, 5)).dominios.length, 5);
  assert.strictEqual(r.definirDominios(alfa.id, ['d1.cliente.com', 'D1.cliente.com', 'd2.cliente.com']).dominios.length, 2);
});

test('definirDominios: domínio de outra empresa é dominio_usado, mesmo se a outra estiver encerrada', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const beta = r.adicionar({ slug: 'beta', nome: 'Beta' });
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  assert.strictEqual(codigoDe(() => r.definirDominios(beta.id, ['loja.cliente.com.br'])), 'dominio_usado');
  r.definirDominios(alfa.id, ['loja.cliente.com.br']); // a própria empresa pode manter o seu
  r.mudarEstado(alfa.id, 'encerrada');
  assert.strictEqual(codigoDe(() => r.definirDominios(beta.id, ['loja.cliente.com.br'])), 'dominio_usado');
});

test('doEndereco: os casos do contrato (alfa cadastrada, beta não; sem empresa padrão)', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  const quer = (host) => { const e = r.doEndereco(host); return e ? e.slug : null; };
  assert.strictEqual(quer('alfa.exemplo.com'), 'alfa');
  assert.strictEqual(quer('ALFA.exemplo.com:443'), 'alfa');
  assert.strictEqual(quer('alfa.exemplo.com:8080'), 'alfa');
  assert.strictEqual(quer('loja.cliente.com.br'), 'alfa');
  assert.strictEqual(quer('LOJA.cliente.com.br:443'), 'alfa');
  for (const host of ['exemplo.com', 'www.exemplo.com', 'beta.exemplo.com', 'x.alfa.exemplo.com', 'alfa.exemplo.com.',
    'alfaexemplo.com', 'alfa.exemplo.com.mal.com', '__proto__.exemplo.com', 'constructor.exemplo.com', '', undefined,
    null, 42, ':443', 'alfa.exemplo.com.:443', 'a'.repeat(261), 'loja.cliente.com.']) {
    assert.strictEqual(r.doEndereco(host), null, String(host));
  }
  assert.strictEqual(r.doEndereco('a'.repeat(250) + '.alfa.exemplo.com'), null);
  assert.strictEqual(r.porId('__proto__'), null);
  assert.strictEqual(r.porId('constructor'), null);
});

test('doEndereco: empresa encerrada não atende nem pelo endereço nem pelo domínio próprio', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  r.mudarEstado(alfa.id, 'encerrada');
  assert.strictEqual(r.doEndereco('alfa.exemplo.com'), null);
  assert.strictEqual(r.doEndereco('loja.cliente.com.br'), null);
});

test('tlsPermitido: domínio da plataforma, painel e endereço de empresa sim; porta, endereço sem empresa e encerrada não', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  for (const nome of ['exemplo.com', 'painel.exemplo.com', 'alfa.exemplo.com', 'loja.cliente.com.br', 'ALFA.exemplo.com']) {
    assert.strictEqual(r.tlsPermitido(nome), true, nome);
  }
  for (const nome of ['alfa.exemplo.com:443', 'exemplo.com:443', 'beta.exemplo.com', 'www.exemplo.com', 'alfa.exemplo.com.', '', undefined]) {
    assert.strictEqual(r.tlsPermitido(nome), false, String(nome));
  }
  r.mudarEstado(alfa.id, 'encerrada');
  assert.strictEqual(r.tlsPermitido('alfa.exemplo.com'), false);
});

test('mexer na cópia devolvida não muda o registro', () => {
  const r = reg();
  const e = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.definirDominios(e.id, ['loja.cliente.com.br']);
  e.nome = 'Trocado'; e.estado = 'ativa'; e.dominios.push('x.cliente.com');
  const l = r.listar();
  l[0].slug = 'outro'; l[0].dominios.length = 0;
  const p = r.porId(e.id);
  p.nome = 'Trocado de novo'; p.dominios.push('y.cliente.com');
  r.doEndereco('alfa.exemplo.com').estado = 'encerrada';
  const real = r.porId(e.id);
  assert.strictEqual(real.nome, 'Alfa');
  assert.strictEqual(real.estado, 'teste');
  assert.deepStrictEqual(real.dominios, ['loja.cliente.com.br']);
  assert.strictEqual(r.doEndereco('alfa.exemplo.com').slug, 'alfa');
});

test('dados relidos do disco iguais: o que foi gravado volta igual em outro registro', () => {
  const pasta = temp();
  const r = reg(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.adicionar({ slug: 'beta', nome: 'Beta' });
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  r.mudarEstado(alfa.id, 'ativa');
  const de = reg(pasta);
  assert.deepStrictEqual(de.listar(), r.listar());
  assert.strictEqual(de.doEndereco('loja.cliente.com.br').slug, 'alfa');
});

test('arquivo ausente sem .bak: começa vazio; a primeira gravação cria o arquivo', () => {
  const pasta = temp();
  const r = reg(pasta);
  assert.deepStrictEqual(r.listar(), []);
  r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  assert.ok(fs.existsSync(path.join(pasta, 'empresas.json')));
});

test('pasta que não existe é criada', () => {
  const pasta = path.join(temp(), 'nova', 'dentro');
  const r = reg(pasta);
  assert.deepStrictEqual(r.listar(), []);
  assert.ok(fs.statSync(pasta).isDirectory());
});

test('arquivo danificado lança registro_danificado com a menção ao .bak (e nunca começa vazio)', () => {
  const casos = {
    'JSON ilegível': '{isto não é json',
    'versão diferente de 1': { v: 2, empresas: [] },
    'empresas não é lista': { v: 1, empresas: 'x' },
    'id fora do formato': { v: 1, empresas: [empresa({ id: 'XYZ' })] },
    'estado desconhecido': { v: 1, empresas: [empresa({ estado: 'pausada' })] },
    'dominios não é lista de textos': { v: 1, empresas: [empresa({ dominios: 'loja.cliente.com' })] },
    'dominios com número': { v: 1, empresas: [empresa({ dominios: [5] })] },
    'slug repetido': { v: 1, empresas: [empresa({}), empresa({ id: '1123456789abcdef' })] },
    'id repetido': { v: 1, empresas: [empresa({}), empresa({ slug: 'beta' })] },
    'domínio repetido entre empresas': { v: 1, empresas: [empresa({ dominios: ['loja.cliente.com'] }),
      empresa({ id: '1123456789abcdef', slug: 'beta', dominios: ['loja.cliente.com'] })] },
    'empresa que não é objeto': { v: 1, empresas: [null] },
  };
  for (const [nome, conteudo] of Object.entries(casos)) {
    const pasta = gravarBruto(temp(), conteudo);
    assert.throws(() => reg(pasta), (e) => {
      assert.ok(e instanceof ErroEmpresa, nome);
      assert.strictEqual(e.codigo, 'registro_danificado', nome);
      assert.match(e.message, /empresas\.json\.bak/, nome);
      return true;
    }, nome);
  }
});

test('arquivo sumido com .bak: lança registro_danificado e não usa o .bak sozinho', () => {
  const pasta = temp();
  fs.writeFileSync(path.join(pasta, 'empresas.json.bak'), JSON.stringify({ v: 1, empresas: [empresa({})] }));
  assert.strictEqual(codigoDe(() => reg(pasta)), 'registro_danificado');
  assert.ok(!fs.existsSync(path.join(pasta, 'empresas.json')), 'não deveria ter criado o empresas.json');
});

test('gravação que falha: lança o erro e a memória fica como estava', () => {
  const pasta = temp();
  const r = reg(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  fs.mkdirSync(path.join(pasta, 'empresas.json.tmp')); // a gravação não consegue trocar o arquivo
  assert.throws(() => r.adicionar({ slug: 'beta', nome: 'Beta' }));
  assert.throws(() => r.mudarEstado(alfa.id, 'ativa'));
  assert.throws(() => r.definirDominios(alfa.id, ['loja.cliente.com.br']));
  assert.deepStrictEqual(r.listar(), [alfa]);
  assert.strictEqual(r.doEndereco('beta.exemplo.com'), null);
  assert.strictEqual(r.doEndereco('alfa.exemplo.com').estado, 'teste');
  assert.strictEqual(reg(pasta).listar().length, 1, 'no disco também não pode ter entrado a beta');
});

test('lerArquivo: empresas.json que é uma pasta lança registro_danificado (não parece vazio)', () => {
  const pasta = temp();
  fs.mkdirSync(path.join(pasta, 'empresas.json'));
  assert.equal(codigoDe(() => reg(pasta)), 'registro_danificado');
});

test('lerArquivo: empresas.json.bak que é pasta, com o principal sumido, lança registro_danificado', () => {
  const pasta = temp();
  fs.mkdirSync(path.join(pasta, 'empresas.json.bak'));
  assert.equal(codigoDe(() => reg(pasta)), 'registro_danificado');
});

// ---- bloco 2b: chave própria, módulos e fuso (nuvem/porteiro/chaves.js e empresas.js) ----
const tempReal = () => {
  const p = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-empresas-')));
  pastas.push(p);
  return p;
};
const regM = (pasta, mestra) => criar(pasta, { dominio: DOM, avisar: () => {}, mestra: mestra === undefined ? MESTRA : mestra });
const ehErroChave = (e) => e instanceof chaves.ErroChave && e.codigo === 'chave';

test('chaves: mestraOk pede texto com 32 caracteres ou mais', () => {
  assert.ok(chaves.mestraOk('a'.repeat(32)));
  assert.ok(chaves.mestraOk(MESTRA));
  assert.ok(!chaves.mestraOk('a'.repeat(31)));
  for (const x of [undefined, null, 5, '', ['a'.repeat(40)]]) assert.ok(!chaves.mestraOk(x), String(x));
});

test('chaves: embrulhar e desembrulhar devolvem a mesma chave, com prefixo ch1: e sem a chave à vista', () => {
  const k = crypto.randomBytes(32);
  const id = '0123456789abcdef';
  const t = chaves.embrulhar(k, MESTRA, id);
  assert.ok(t.startsWith('ch1:'));
  assert.ok(!t.includes(k.toString('base64')) && !t.includes(k.toString('hex')));
  assert.ok(chaves.desembrulhar(t, MESTRA, id).equals(k));
  assert.notStrictEqual(chaves.embrulhar(k, MESTRA, id), t, 'iv novo a cada embrulho');
});

test('chaves: embrulhar recusa chave de tamanho errado, mestra curta e id que não é de 16 hex', () => {
  const k = crypto.randomBytes(32);
  assert.throws(() => chaves.embrulhar(crypto.randomBytes(31), MESTRA, '0123456789abcdef'));
  assert.throws(() => chaves.embrulhar(k, 'curta', '0123456789abcdef'));
  assert.throws(() => chaves.embrulhar(k, MESTRA, 'alfa'));
  assert.throws(() => chaves.embrulhar(k, MESTRA, undefined));
});

test('chaves: defeito em desembrulhar lança ErroChave sem valor na mensagem', () => {
  const k = crypto.randomBytes(32);
  const id = '0123456789abcdef';
  const t = chaves.embrulhar(k, MESTRA, id);
  const corpo = t.slice(4);
  const b = Buffer.from(corpo, 'base64');
  const adulterado = Buffer.from(b);
  adulterado[40] ^= 0x01;
  const casos = {
    'prefixo errado': ['ch2:' + corpo, MESTRA, id],
    'sem prefixo': [corpo, MESTRA, id],
    'não é texto': [undefined, MESTRA, id],
    'tamanho errado': ['ch1:' + b.subarray(0, 59).toString('base64'), MESTRA, id],
    'base64 não canônico': [t + '=', MESTRA, id],
    'outra mestra': [t, MESTRA_ERRADA, id],
    'outro id': [t, MESTRA, '1123456789abcdef'],
    'id que é slug': [t, MESTRA, 'alfa'],
    'mestra curta': [t, 'curta', id],
    'adulterado': ['ch1:' + adulterado.toString('base64'), MESTRA, id],
  };
  for (const [nome, [valor, m, i]] of Object.entries(casos)) {
    assert.throws(() => chaves.desembrulhar(valor, m, i), (e) => {
      assert.ok(ehErroChave(e), nome);
      assert.ok(!e.message.includes(corpo) && !e.message.includes(k.toString('base64')), nome);
      assert.ok(!e.message.includes(MESTRA), nome);
      return true;
    }, nome);
  }
});

test('chaves: a chave de uma empresa não abre com o id de outra (o id entra como dado associado)', () => {
  const kA = crypto.randomBytes(32);
  const t = chaves.embrulhar(kA, MESTRA, '0123456789abcdef');
  assert.throws(() => chaves.desembrulhar(t, MESTRA, '1123456789abcdef'), ehErroChave);
  assert.ok(chaves.desembrulhar(t, MESTRA, '0123456789abcdef').equals(kA));
});

test('criar: mestra inválida (curta, vazia, nula ou número) é recusada na criação, sem mostrar o valor', () => {
  for (const m of ['curta', '', null, 42]) {
    assert.throws(() => criar(tempReal(), { dominio: DOM, avisar: () => {}, mestra: m }), /Chave mestra inválida/, String(m));
  }
});

test('sem mestra: a empresa não tem campo chave; chaveDe e conferirChaves recusam', () => {
  const pasta = tempReal();
  const r = reg(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const no = JSON.parse(fs.readFileSync(path.join(pasta, 'empresas.json'), 'utf8')).empresas[0];
  assert.ok(!('chave' in no));
  assert.throws(() => r.chaveDe(alfa.id), /Sem chave mestra/);
  assert.throws(() => r.conferirChaves(), /Sem chave mestra/);
});

test('chave própria por empresa: duas empresas, chaves diferentes; listar e porId nunca trazem a chave', () => {
  const r = regM(tempReal());
  const a = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const b = r.adicionar({ slug: 'beta', nome: 'Beta' });
  const ka = r.chaveDe(a.id);
  const kb = r.chaveDe(b.id);
  assert.strictEqual(ka.length, 32);
  assert.ok(!ka.equals(kb));
  assert.ok(!JSON.stringify(r.listar()).includes('ch1:'));
  assert.ok(!JSON.stringify(r.porId(a.id)).includes('ch1:'));
  assert.ok(!('chave' in r.porId(a.id)));
  assert.deepStrictEqual(r.conferirChaves(), []);
});

test('chave: sobrevive a adicionar, mudarEstado, definirDominios, definirModulos, definirFuso e à reabertura do disco', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const k = r.chaveDe(alfa.id);
  r.adicionar({ slug: 'beta', nome: 'Beta' });
  r.mudarEstado(alfa.id, 'ativa');
  r.definirDominios(alfa.id, ['loja.cliente.com.br']);
  r.definirModulos(alfa.id, ['atendente']);
  r.definirFuso(alfa.id, 'America/Manaus');
  assert.ok(r.chaveDe(alfa.id).equals(k));
  const de = regM(pasta);
  assert.ok(de.chaveDe(alfa.id).equals(k));
  assert.deepStrictEqual(de.conferirChaves(), []);
});

test('chave: encerrar não apaga a chave (quem encerra não perde a chave guardada)', () => {
  const r = regM(tempReal());
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const k = r.chaveDe(alfa.id);
  r.mudarEstado(alfa.id, 'encerrada');
  assert.ok(r.chaveDe(alfa.id).equals(k));
  assert.deepStrictEqual(r.conferirChaves(), [], 'encerrada fica fora da conferência');
});

test('o empresas.json traz o embrulho, nunca a chave em base64 nem em hex', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const k = r.chaveDe(alfa.id);
  const texto = fs.readFileSync(path.join(pasta, 'empresas.json'), 'utf8');
  assert.ok(texto.includes('"ch1:'));
  assert.ok(!texto.includes(k.toString('base64')));
  assert.ok(!texto.includes(k.toString('hex')));
});

test('conferirChaves: mestra errada lista as não encerradas; a chave não abre e chaveDe lança ErroChave', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  r.adicionar({ slug: 'beta', nome: 'Beta' });
  const errada = regM(pasta, MESTRA_ERRADA);
  assert.deepStrictEqual(errada.conferirChaves(), ['alfa', 'beta']);
  assert.throws(() => errada.chaveDe(alfa.id), ehErroChave);
  assert.deepStrictEqual(regM(pasta).conferirChaves(), []);
});

test('conferirChaves: empresa sem chave (criada sem mestra) entra na lista e chaveDe lança ErroChave', () => {
  const pasta = tempReal();
  const alfa = reg(pasta).adicionar({ slug: 'alfa', nome: 'Alfa' });
  const com = regM(pasta);
  com.adicionar({ slug: 'beta', nome: 'Beta' });
  assert.deepStrictEqual(com.conferirChaves(), ['alfa']);
  assert.throws(() => com.chaveDe(alfa.id), ehErroChave);
});

test('chave copiada para outra empresa no arquivo não abre (e aparece na conferência)', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const beta = r.adicionar({ slug: 'beta', nome: 'Beta' });
  const arq = path.join(pasta, 'empresas.json');
  const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
  j.empresas.find((x) => x.id === beta.id).chave = j.empresas.find((x) => x.id === alfa.id).chave;
  fs.writeFileSync(arq, JSON.stringify(j));
  const de = regM(pasta);
  assert.throws(() => de.chaveDe(beta.id), ehErroChave);
  assert.deepStrictEqual(de.conferirChaves(), ['beta']);
  assert.ok(de.chaveDe(alfa.id));
});

test('fuso: padrão America/Sao_Paulo; fora da lista é recusado; todos os FUSOS o Node aceita', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  assert.strictEqual(alfa.fuso, 'America/Sao_Paulo');
  const beta = r.adicionar({ slug: 'beta', nome: 'Beta', fuso: 'America/Manaus' });
  assert.strictEqual(beta.fuso, 'America/Manaus');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'gama', nome: 'Gama', fuso: 'Europe/Lisbon' })), 'fuso');
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'gama', nome: 'Gama', fuso: '' })), 'fuso');
  assert.strictEqual(codigoDe(() => r.definirFuso(alfa.id, 'UTC')), 'fuso');
  assert.strictEqual(r.definirFuso(alfa.id, 'America/Rio_Branco').fuso, 'America/Rio_Branco');
  assert.strictEqual(codigoDe(() => r.definirFuso('deadbeefdeadbeef', 'America/Rio_Branco')), 'nao_encontrada');
  assert.strictEqual(r.listar().length, 2);
  assert.strictEqual(FUSOS.length, 16);
  for (const f of FUSOS) assert.doesNotThrow(() => new Intl.DateTimeFormat('pt-BR', { timeZone: f }), f);
});

test('modulos: aceita só os do catálogo, sem repetido, sem fora de lista; listar leva cópia', () => {
  const r = reg();
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  assert.deepStrictEqual(alfa.modulos, []);
  assert.deepStrictEqual(r.definirModulos(alfa.id, ['atendente']).modulos, ['atendente']);
  assert.strictEqual(codigoDe(() => r.definirModulos(alfa.id, ['financeiro'])), 'modulo');
  assert.strictEqual(codigoDe(() => r.definirModulos(alfa.id, ['atendente', 'atendente'])), 'modulo');
  assert.strictEqual(codigoDe(() => r.definirModulos(alfa.id, ['constructor'])), 'modulo');
  assert.strictEqual(codigoDe(() => r.definirModulos(alfa.id, [null])), 'modulo');
  assert.strictEqual(codigoDe(() => r.definirModulos(alfa.id, 'atendente')), 'modulo');
  assert.strictEqual(codigoDe(() => r.definirModulos('deadbeefdeadbeef', [])), 'nao_encontrada');
  assert.strictEqual(r.definirModulos(alfa.id, []).modulos.length, 0);
  r.definirModulos(alfa.id, ['atendente']);
  const l = r.listar();
  l[0].modulos.push('x');
  assert.deepStrictEqual(r.porId(alfa.id).modulos, ['atendente']);
  assert.strictEqual(codigoDe(() => r.adicionar({ slug: 'beta', nome: 'Beta', modulos: ['atendente'] })), null);
  assert.deepStrictEqual(r.listar().find((e) => e.slug === 'beta').modulos, []);
});

test('modulos: gravados em ordem alfabética (catálogo de teste com dois a mais, tirado no fim)', () => {
  const catalogo = require(path.join(RAIZ, 'servidor', 'modulos.js')).CATALOGO;
  catalogo.zeta = 'Teste zeta';
  catalogo.beta = 'Teste beta';
  try {
    const pasta = tempReal();
    const r = regM(pasta);
    const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
    assert.deepStrictEqual(r.definirModulos(alfa.id, ['zeta', 'atendente', 'beta']).modulos, ['atendente', 'beta', 'zeta']);
    const gravado = JSON.parse(fs.readFileSync(path.join(pasta, 'empresas.json'), 'utf8')).empresas[0];
    assert.deepStrictEqual(gravado.modulos, ['atendente', 'beta', 'zeta']);
  } finally {
    delete catalogo.zeta;
    delete catalogo.beta;
  }
});

test('definirModulos e definirFuso: gravação que falha não muda a memória', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  fs.mkdirSync(path.join(pasta, 'empresas.json.tmp'));
  assert.throws(() => r.definirModulos(alfa.id, ['atendente']));
  assert.throws(() => r.definirFuso(alfa.id, 'America/Manaus'));
  assert.deepStrictEqual(r.porId(alfa.id).modulos, []);
  assert.strictEqual(r.porId(alfa.id).fuso, 'America/Sao_Paulo');
  assert.ok(r.chaveDe(alfa.id).length === 32);
});

test('arquivo antigo sem os campos novos é aceito: módulos vazios, fuso padrão e sem chave', () => {
  const pasta = gravarBruto(temp(), { v: 1, empresas: [empresa({})] });
  const e = reg(pasta).porId(HEX);
  assert.deepStrictEqual(e.modulos, []);
  assert.strictEqual(e.fuso, 'America/Sao_Paulo');
  assert.ok(!('chave' in e));
  assert.throws(() => regM(pasta).chaveDe(HEX), ehErroChave);
  assert.deepStrictEqual(regM(pasta).conferirChaves(), ['alfa']);
});

test('campo novo presente e inválido é registro_danificado; módulo desconhecido no arquivo é conservado', () => {
  const casos = {
    'chave que não é ch1:': { chave: 'abc' },
    'chave null': { chave: null },
    'chave número': { chave: 5 },
    'modulos que não é lista': { modulos: 'atendente' },
    'modulos com número': { modulos: [5] },
    'fuso fora da lista': { fuso: 'Europe/Lisbon' },
    'fuso null': { fuso: null },
  };
  for (const [nome, extra] of Object.entries(casos)) {
    const pasta = gravarBruto(temp(), { v: 1, empresas: [empresa(extra)] });
    assert.throws(() => reg(pasta), (e) => e instanceof ErroEmpresa && e.codigo === 'registro_danificado' && /bak/.test(e.message), nome);
  }
  const pasta = gravarBruto(temp(), { v: 1, empresas: [empresa({ modulos: ['futuro'], fuso: 'America/Manaus' })] });
  const e = reg(pasta).porId(HEX);
  assert.deepStrictEqual(e.modulos, ['futuro']);
  assert.strictEqual(e.fuso, 'America/Manaus');
});

test('chave guardada no arquivo com formato bom (ch1:) é aceita na leitura e abre com a mestra', () => {
  const pasta = tempReal();
  const r = regM(pasta);
  const alfa = r.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const k = r.chaveDe(alfa.id);
  const de = regM(pasta);
  assert.ok(de.chaveDe(alfa.id).equals(k));
});
