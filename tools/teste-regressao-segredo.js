// Regressão das senhas do config.json (AES-256-GCM com chave mestra) e do cadastro do certificado digital (com o pacote fiscal simulado).
// Uso: node tools/teste-regressao-segredo.js
'use strict';
process.env.KLISTOCCH_CHAVE_MESTRA = 'chave-mestra-so-para-teste-0123456789abcdef';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const segredo = require(path.join(__dirname, '..', 'servidor', 'segredo.js'));
const certificado = require(path.join(__dirname, '..', 'servidor', 'certificado.js'));

test('proteger/abrir: cifra com prefixo aes2:, sem o texto original, e abre de volta (inclusive com acentos)', () => {
  assert.strictEqual(segredo.disponivel(), true);
  const v = segredo.proteger('Senha-ção-123', 'asaas/apiKey');
  assert.ok(v.startsWith('aes2:')); assert.ok(!v.includes('Senha')); assert.strictEqual(segredo.protegido(v), true);
  assert.strictEqual(segredo.abrir(v, 'asaas/apiKey'), 'Senha-ção-123');
  assert.notStrictEqual(segredo.proteger('Senha-ção-123', 'asaas/apiKey'), v); // IV novo a cada vez
  assert.strictEqual(segredo.proteger(v, 'asaas/apiKey'), v); // já protegido: não cifra de novo
  assert.strictEqual(segredo.proteger('', 'asaas/apiKey'), ''); assert.strictEqual(segredo.proteger(null, 'asaas/apiKey'), '');
  assert.strictEqual(segredo.abrir('texto puro', 'asaas/apiKey'), 'texto puro'); assert.strictEqual(segredo.abrir(null, 'asaas/apiKey'), ''); assert.strictEqual(segredo.abrir(undefined, 'asaas/apiKey'), '');
  assert.strictEqual(segredo.protegido(123), false); assert.strictEqual(segredo.protegido('dpapi:abc'), true);
});

test('cifrarAes/abrirAes: chave errada ou texto adulterado não abre; chaveDe é por finalidade', () => {
  const k1 = segredo.chaveDe('segredos'), k2 = segredo.chaveDe('backup');
  assert.strictEqual(k1.length, 32); assert.notDeepStrictEqual(k1, k2); assert.deepStrictEqual(segredo.chaveDe('segredos'), k1);
  const c = segredo.cifrarAes('olá', k1);
  assert.strictEqual(segredo.abrirAes(c, k1), 'olá');
  assert.throws(() => segredo.abrirAes(c, k2));
  const b = Buffer.from(c, 'base64'); b[b.length - 1] ^= 1;
  assert.throws(() => segredo.abrirAes(b.toString('base64'), k1));
});

// COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: segredo adulterado ou de outra chave abre como texto vazio, só com aviso no console; a tela mostra "credenciais não configuradas"
test('abrir: valor aes1 adulterado devolve texto vazio (sem estourar) e avisa no console', () => {
  const orig = console.error; let aviso = '';
  console.error = (m) => { aviso += m; };
  try {
    const v = 'aes1:' + segredo.cifrarAes('outra-senha-qualquer', segredo.chaveDe('segredos')); // aes1 da versão anterior, sem o campo
    const b = Buffer.from(v.slice(5), 'base64'); b[20] ^= 1;
    assert.strictEqual(segredo.abrir('aes1:' + b.toString('base64'), 'asaas/apiKey'), '');
    assert.match(aviso, /chave mestra mudou/);
  } finally { console.error = orig; }
});

test('protegerTudo cifra todos os caminhos de segredo e só avisa mudança quando mudou; aberto() devolve cópia aberta sem alterar o original', () => {
  const cfg = {
    asaas: { apiKey: 'ak', webhookToken: 'wt', ambiente: 'sandbox' }, sicredi: { apiKey: 'sk', codigoAcesso: 'ca', cooperativa: '0101' },
    certificados: { a: { senha: 'pfx-senha', nome: 'A' } }, fiscal: { responsavelTecnico: { csrtCodigo: 'csrt' }, api: { focus: { tokenProducao: 'tp', webhookSegredo: 'ws' }, nuvemfiscal: { clientSecret: 'cs' } } },
    whatsapp: { token: 'tk', segredoApp: 'sa' }, porta: 8080,
  };
  assert.strictEqual(segredo.protegerTudo(cfg), true);
  for (const v of [cfg.asaas.apiKey, cfg.asaas.webhookToken, cfg.sicredi.apiKey, cfg.sicredi.codigoAcesso, cfg.certificados.a.senha, cfg.fiscal.responsavelTecnico.csrtCodigo,
    cfg.fiscal.api.focus.tokenProducao, cfg.fiscal.api.focus.webhookSegredo, cfg.fiscal.api.nuvemfiscal.clientSecret, cfg.whatsapp.token, cfg.whatsapp.segredoApp]) assert.ok(v.startsWith('aes2:'), v);
  assert.strictEqual(cfg.asaas.ambiente, 'sandbox'); assert.strictEqual(cfg.sicredi.cooperativa, '0101'); assert.strictEqual(cfg.porta, 8080); // o que não é segredo fica
  assert.strictEqual(segredo.protegerTudo(cfg), false);
  const antes = JSON.stringify(cfg);
  const ab = segredo.aberto(cfg);
  assert.strictEqual(ab.asaas.apiKey, 'ak'); assert.strictEqual(ab.certificados.a.senha, 'pfx-senha'); assert.strictEqual(ab.whatsapp.segredoApp, 'sa'); assert.strictEqual(ab.fiscal.api.nuvemfiscal.clientSecret, 'cs');
  assert.strictEqual(JSON.stringify(cfg), antes);
  // config só com parte dos campos não estoura
  assert.strictEqual(segredo.protegerTudo({}), false);
  assert.deepStrictEqual(segredo.aberto({ asaas: {} }), { asaas: {} });
});

// ---------- certificado ----------
const A1 = { certificadoPem: 'PEM', chavePrivadaPem: 'KEY', cadeia: ['CA'], titular: 'MOVEIS LTDA:11222333000181', validoAte: new Date(2099, 5, 15) };
const fiscalFalso = (a1) => ({ lerPfx: (buf, senha) => { if (senha !== 'ok') throw new Error('senha incorreta'); if (a1 === 'ruim') throw new Error('estrutura inválida'); return a1 || A1; } });

test('idDe: nome vira identificador sem acento, minúsculo, com hífen, até 40 letras', () => {
  assert.strictEqual(certificado.idDe('Sicoob Klistocch Ção!'), 'sicoob-klistocch-cao');
  assert.strictEqual(certificado.idDe('  --A--  '), 'a'); assert.strictEqual(certificado.idDe(''), ''); assert.strictEqual(certificado.idDe('x'.repeat(60)).length, 40);
});

test('cnpjDoCertificado: pega do final do titular; sem CNPJ devolve vazio', () => {
  assert.strictEqual(certificado.cnpjDoCertificado('', 'EMPRESA LTDA:11222333000181'), '11222333000181');
  assert.strictEqual(certificado.cnpjDoCertificado('', 'EMPRESA LTDA'), '');
  assert.strictEqual(certificado.cnpjDoCertificado('lixo', ''), '');
});

test('guardar: grava o .pfx, os metadados e devolve só os campos públicos (sem senha); recusa nome, arquivo, validade e senha ruins', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-cert-'));
  try {
    const cfg = {}; const arquivo = Buffer.from('conteudo-pfx');
    const base = { dados, cfg, nome: 'Meu A1', senha: 'ok', arquivo, fiscal: fiscalFalso() };
    const p = certificado.guardar(base);
    assert.deepStrictEqual(Object.keys(p).sort(), ['cnpj', 'enviadoEm', 'id', 'nome', 'titular', 'validade'].sort());
    assert.strictEqual(p.id, 'meu-a1'); assert.strictEqual(p.cnpj, '11222333000181'); assert.strictEqual(p.validade, '2099-06-15'); assert.strictEqual(p.titular, A1.titular);
    // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: a senha do certificado fica em claro no cfg até o servidor cifrar (certificado.guardar não cifra)
    assert.strictEqual(cfg.certificados['meu-a1'].senha, 'ok'); // a senha fica no config (cifrada depois pelo servidor), mas não vai ao público
    assert.deepStrictEqual(fs.readFileSync(path.join(dados, 'certificados', 'meu-a1.pfx')), arquivo);
    assert.deepStrictEqual(certificado.listar(cfg).map((x) => x.id), ['meu-a1']);
    const erro = (o, cod) => assert.throws(() => certificado.guardar(Object.assign({}, base, { cfg: {} }, o)), (e) => e.codigo === cod && e.status === 422);
    erro({ nome: '' }, 'nome'); erro({ arquivo: Buffer.alloc(0) }, 'arquivo'); erro({ arquivo: Buffer.alloc(10 * 1024 * 1024 + 1) }, 'arquivo');
    erro({ validade: '15/06/2099' }, 'validade'); erro({ senha: 'errada' }, 'certificado_invalido');
    assert.throws(() => certificado.guardar(Object.assign({}, base, { cfg: {}, senha: 'errada' })), /senha do certificado não confere/);
    assert.throws(() => certificado.guardar(Object.assign({}, base, { cfg: {}, fiscal: fiscalFalso('ruim') })), /Não consegui abrir o certificado/);
    erro({ fiscal: fiscalFalso(Object.assign({}, A1, { validoAte: new Date(2020, 0, 5) })) }, 'certificado_vencido');
    assert.throws(() => certificado.guardar(Object.assign({}, base, { cfg: {}, fiscal: fiscalFalso(Object.assign({}, A1, { validoAte: new Date(2020, 0, 5) })) })), /venceu em 05\/01\/2020/);
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

test('tlsDe: certificado não cadastrado, arquivo sumido e pfx ilegível dão erro 422; com o pacote fiscal devolve o par PEM e a cadeia', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-cert-'));
  try {
    const cfg = {};
    certificado.guardar({ dados, cfg, nome: 'a1', senha: 'ok', arquivo: Buffer.from('x'), fiscal: fiscalFalso() });
    assert.throws(() => certificado.tlsDe(cfg, 'nao', null), (e) => e.codigo === 'sem_certificado' && e.status === 422);
    const r = certificado.tlsDe(cfg, 'a1', fiscalFalso());
    assert.strictEqual(r.cert, 'PEM'); assert.strictEqual(r.key, 'KEY'); assert.deepStrictEqual(r.ca, ['CA']); assert.strictEqual(r.cnpj, '11222333000181'); assert.strictEqual(r.passphrase, 'ok');
    assert.throws(() => certificado.tlsDe(Object.assign({}, cfg, { certificados: { a1: Object.assign({}, cfg.certificados.a1, { senha: 'x' }) } }), 'a1', fiscalFalso()), (e) => e.codigo === 'certificado_invalido');
    assert.strictEqual(certificado.remover(cfg, 'a1'), true); assert.strictEqual(certificado.remover(cfg, 'a1'), false);
    assert.strictEqual(fs.existsSync(path.join(dados, 'certificados', 'a1.pfx')), false);
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});
