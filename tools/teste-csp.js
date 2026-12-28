// Política de conteúdo (CSP) da tela: os hashes dos <script> da página, a ordem das diretivas e o cabeçalho que o servidor de verdade manda.
// Liga o servidor (modo nuvem, localhost) e confere / e /index.html (com a política), /shim.js (sem ela).
// Uso: node tools/teste-csp.js
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const csp = require(path.join(RAIZ, 'servidor', 'csp.js'));
const WEB = fs.existsSync(path.join(RAIZ, 'web')) ? path.join(RAIZ, 'web') : path.join(RAIZ, '..', 'web');
const SENHA = 'senha-forte-123';
const DIRETIVAS = ['default-src', 'script-src', 'style-src', 'img-src', 'media-src', 'font-src', 'connect-src', 'worker-src', 'manifest-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors'];
const sha = (texto) => 'sha256-' + crypto.createHash('sha256').update(texto, 'utf8').digest('base64');

// ---------- unidade ----------

test('hash: texto de exemplo bate com o sha256 calculado direto pelo crypto', () => {
  const texto = 'var a = 1;';
  assert.deepStrictEqual(csp.hashes('<html><script>' + texto + '</script></html>'), [sha(texto)]);
});

test('hash: <script> vazio tem o hash do sha256 da cadeia vazia (valor conferido à mão)', () => {
  assert.deepStrictEqual(csp.hashes('<script></script>'), ["sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU="]);
});

test('hash: \\r\\n, \\r e \\n dão o mesmo hash (o navegador lê a página assim)', () => {
  const lf = '<script>\nif (a) {\nb();\n}\n</script>';
  const crlf = lf.replace(/\n/g, '\r\n');
  const cr = lf.replace(/\n/g, '\r');
  const h = csp.hashes(lf);
  assert.strictEqual(h.length, 1);
  assert.deepStrictEqual(csp.hashes(crlf), h);
  assert.deepStrictEqual(csp.hashes(cr), h);
});

test('hash: <script> com src não entra; sem repetidos', () => {
  const html = '<script src="shim.js"></script><script>x();</script><script>x();</script><script data-src="a.js">y();</script>';
  assert.deepStrictEqual(csp.hashes(html), [sha('x();'), sha('y();')]);
});

test('fim do script como o navegador lê: </script com espaço, tab ou quebra antes do > fecha o script', () => {
  assert.deepStrictEqual(csp.hashes('<script>a();</script\t\n bar><SCRIPT>b();</SCRIPT >'), [sha('a();'), sha('b();')]);
});

test('fim do script como o navegador lê: </script-x> dentro do script não fecha o script', () => {
  assert.deepStrictEqual(csp.hashes('<script>var s = "</script-x>";</script>'), [sha('var s = "</script-x>";')]);
});

test('política: diretivas na ordem certa, sem unsafe-inline nem unsafe-eval em script-src', () => {
  const pol = csp.politica('<script>a();</script>');
  const nomes = pol.split('; ').map((d) => d.split(' ')[0]);
  assert.deepStrictEqual(nomes, DIRETIVAS);
  const script = pol.split('; ').find((d) => d.startsWith('script-src '));
  assert.ok(!/unsafe-inline|unsafe-eval/.test(script), script);
  assert.strictEqual(script, "script-src 'self' '" + sha('a();') + "'");
  assert.ok(pol.includes("style-src 'self' 'unsafe-inline'"));
  assert.ok(pol.includes('connect-src \'self\' blob: https://viacep.com.br'));
  assert.ok(pol.includes("object-src 'none'") && pol.includes("frame-ancestors 'none'") && pol.includes("base-uri 'none'"));
});

test('política: página sem script fica só com \'self\' em script-src', () => {
  const script = csp.politica('<p>oi</p>').split('; ').find((d) => d.startsWith('script-src '));
  assert.strictEqual(script, "script-src 'self'");
});

test('politicaDoArquivo: arquivo trocado com o servidor ligado muda a política; sem troca, volta a mesma', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-csp-'));
  const arq = path.join(pasta, 'tela.html');
  try {
    fs.writeFileSync(arq, '<script>a();</script>');
    const p1 = csp.politicaDoArquivo(arq);
    assert.strictEqual(p1, csp.politica('<script>a();</script>'));
    assert.strictEqual(csp.politicaDoArquivo(arq), p1);
    fs.writeFileSync(arq, '<script>b();</script>');
    const p2 = csp.politicaDoArquivo(arq);
    assert.notStrictEqual(p2, p1);
    assert.strictEqual(p2, csp.politica('<script>b();</script>'));
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

// ---------- servidor de verdade ----------

const porta = 19990 + Math.floor(Math.random() * 40);
let proc = null, dados = null, log = '';
const pegar = (caminho) => new Promise((ok, falha) => {
  const q = http.get({ host: '127.0.0.1', port: porta, path: caminho, headers: { host: 'localhost' } }, (res) => {
    let corpo = ''; res.on('data', (d) => { corpo += d; });
    res.on('end', () => ok({ status: res.statusCode, cab: res.headers, corpo }));
  });
  q.on('error', falha);
});

before(async () => {
  dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-csp-srv-'));
  proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
    env: Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: 'localhost', KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres',
      KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: SENHA,
      KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: dados + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1',
      KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_PORTA: String(porta),
    }),
  });
  proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let no = 0;
  for (let i = 0; i < 100 && no !== 200; i++) {
    await new Promise((r) => setTimeout(r, 100));
    no = await pegar('/api/saude').then((r) => r.status, () => 0);
  }
  if (no !== 200) throw new Error('o servidor não ligou: ' + log);
});

after(() => {
  if (proc) proc.kill('SIGTERM');
  if (dados) { fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(dados + '-bk', { recursive: true, force: true }); }
});

test('servidor: / e /index.html trazem a política, com os hashes da tela de verdade', async () => {
  const html = require('../servidor/tela').ler(path.join(WEB, 'index.html'));
  // conferência independente: os <script> sem atributos de web/index.html, por regex simples
  const hashesDaTela = [...new Set([...html.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map((m) => sha(m[1].replace(/\r\n?/g, '\n'))))];
  assert.ok(hashesDaTela.length >= 1);
  for (const caminho of ['/', '/index.html']) {
    const r = await pegar(caminho);
    assert.strictEqual(r.status, 200, caminho);
    const pol = r.cab['content-security-policy'];
    assert.ok(pol, 'sem cabeçalho em ' + caminho);
    assert.strictEqual(pol, csp.politica(html), caminho);
    const script = pol.split('; ').find((d) => d.startsWith('script-src '));
    assert.ok(!/unsafe-inline|unsafe-eval/.test(script), script);
    for (const h of hashesDaTela) assert.ok(script.includes("'" + h + "'"), 'falta o hash ' + h + ' em ' + caminho);
    assert.strictEqual(script.split("'sha256-").length - 1, hashesDaTela.length, 'hashes a mais ou a menos em ' + caminho);
  }
});

test('servidor: /shim.js (arquivo que não é a tela) não traz a política', async () => {
  const r = await pegar('/shim.js');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.cab['content-security-policy'], undefined);
});
