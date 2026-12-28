// Montagem da tela (servidor/tela.js): a linha /*@@PARTE nome@@*/ do index.html vira o conteúdo de partes/nome.js, byte a byte,
// e o servidor de verdade entrega a página inteira com a política de conteúdo do mesmo texto, também quando só a parte muda ou falta.
// O servidor roda de uma cópia do programa em pasta temporária (só código), com uma parte tirada da tela de verdade.
// Uso: node tools/teste-tela.js
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const tela = require(path.join(RAIZ, 'servidor', 'tela.js'));
const csp = require(path.join(RAIZ, 'servidor', 'csp.js'));
const TELA_REAL = path.join(RAIZ, 'web', 'index.html');
const sha = (texto) => 'sha256-' + crypto.createHash('sha256').update(texto, 'utf8').digest('base64');

const pastas = [], procs = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-tela-')); pastas.push(d); return d; };
after(async () => {
  for (const s of procs) await desliga(s);
  for (const d of pastas) fs.rmSync(d, { recursive: true, force: true });
});

// grava a página e as partes numa pasta nova; devolve o caminho da página
function monta(pagina, partes) {
  const d = temp();
  fs.mkdirSync(path.join(d, 'partes'));
  for (const [nome, texto] of Object.entries(partes || {})) fs.writeFileSync(path.join(d, 'partes', nome + '.js'), texto);
  fs.writeFileSync(path.join(d, 'index.html'), pagina);
  return path.join(d, 'index.html');
}

// ---------- montagem ----------

test('sem marcador: devolve o arquivo igual (\\n, \\r\\n, acento, emoji, sem quebra no fim)', () => {
  for (const texto of ['<p>oi</p>\n', '<p>oi</p>\r\n<b>x</b>\r\n', 'Medição, orçamento e ção\n', 'pronto 🪚🙂\nfim', '', '/*@@CUSTO-INICIO@@*/\n$& $1\n']) {
    const arq = monta(texto);
    assert.strictEqual(tela.ler(arq), texto);
    const m = tela.montar(arq);
    assert.strictEqual(m.texto, texto);
    const st = fs.statSync(arq);
    assert.deepStrictEqual(m.arquivos, [{ arq, mtimeMs: st.mtimeMs, size: st.size }]);
  }
});

test('com marcador: a linha inteira, com a quebra dela, vira o conteúdo da parte', () => {
  const casos = [
    ['meio', 'a\n/*@@PARTE um@@*/\nb\n', { um: 'x();\ny();\n' }, 'a\nx();\ny();\nb\n'],
    ['marcador com \\r\\n', 'a\r\n/*@@PARTE um@@*/\r\nb\r\n', { um: 'x();\r\n' }, 'a\r\nx();\r\nb\r\n'],
    ['primeira linha', '/*@@PARTE um@@*/\nb\n', { um: 'x();\n' }, 'x();\nb\n'],
    ['última linha', 'a\n/*@@PARTE um@@*/\n', { um: 'x();\n' }, 'a\nx();\n'],
    ['duas partes seguidas', 'a\n/*@@PARTE um@@*/\n/*@@PARTE dois-2@@*/\nb', { um: 'x();\n', 'dois-2': 'ção 🪚\n' }, 'a\nx();\nção 🪚\nb'],
    ['duas partes separadas', '/*@@PARTE dois@@*/\nmeio\n/*@@PARTE um@@*/\n', { um: '1\n', dois: '2\n' }, '2\nmeio\n1\n'],
    ['parte que é só uma linha em branco', 'a\n/*@@PARTE um@@*/\nb\n', { um: '\n' }, 'a\n\nb\n'],
  ];
  for (const [nome, pagina, partes, esperado] of casos) assert.strictEqual(tela.ler(monta(pagina, partes)), esperado, nome);
});

test('troca literal: $&, $`, $\' , $1 e $$ da parte saem intactos', () => {
  const parte = 'r = s.replace(/a/g, "$&$&"); p = "$`"; q = "$\'"; u = "$1"; d = "$$";\n';
  assert.strictEqual(tela.ler(monta('antes\n/*@@PARTE um@@*/\ndepois\n', { um: parte })),
    'antes\nr = s.replace(/a/g, "$&$&"); p = "$`"; q = "$\'"; u = "$1"; d = "$$";\ndepois\n');
});

test('montar: traz a data e o tamanho da página e de cada parte', () => {
  const arq = monta('/*@@PARTE um@@*/\n/*@@PARTE dois@@*/\n', { um: '1\n', dois: '22\n' });
  const lista = [arq, path.join(path.dirname(arq), 'partes', 'um.js'), path.join(path.dirname(arq), 'partes', 'dois.js')];
  assert.deepStrictEqual(tela.montar(arq).arquivos, lista.map((a) => { const st = fs.statSync(a); return { arq: a, mtimeMs: st.mtimeMs, size: st.size }; }));
});

test('erros: cada um é recusado e a mensagem traz o nome da parte', () => {
  const casos = [
    ['não existe', '/*@@PARTE medicao@@*/\n', {}, /"medicao".*não existe/],
    ['vazia', '/*@@PARTE medicao@@*/\n', { medicao: '' }, /"medicao".*vazia/],
    ['sem quebra no fim', '/*@@PARTE medicao@@*/\n', { medicao: 'x();' }, /"medicao".*quebra de linha/],
    ['citada duas vezes', '/*@@PARTE medicao@@*/\na\n/*@@PARTE medicao@@*/\n', { medicao: 'x();\n' }, /"medicao".*mais de uma vez/],
    ['marcador dentro da parte', '/*@@PARTE medicao@@*/\n', { medicao: 'x();\n/*@@PARTE outra@@*/\n', outra: 'y();\n' }, /"medicao".*marcador dentro.*outra/],
    ['no meio da linha', 'x(); /*@@PARTE medicao@@*/\n', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['com recuo', '  /*@@PARTE medicao@@*/\n', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['com algo depois', '/*@@PARTE medicao@@*/ x();\n', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['última linha sem quebra', 'a\n/*@@PARTE medicao@@*/', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['torto: falta @@', '/*@@PARTE medicao*/\n', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['torto: espaço a mais', '/*@@PARTE  medicao@@*/\n', { medicao: 'x();\n' }, /inválido.*medicao/],
    ['nome com maiúscula', '/*@@PARTE Medicao@@*/\n', { Medicao: 'x();\n' }, /inválido.*Medicao/],
    ['nome com acento', '/*@@PARTE medição@@*/\n', { 'medição': 'x();\n' }, /inválido.*medição/],
    ['nome que sai da pasta', '/*@@PARTE ../medicao@@*/\n', {}, /inválido.*\.\.\/medicao/],
    ['nome vazio', '/*@@PARTE @@*/\n', {}, /inválido/],
    ['só \\r antes', 'a\r/*@@PARTE medicao@@*/\n', { medicao: 'x();\n' }, /inválido.*medicao/],
  ];
  for (const [nome, pagina, partes, erro] of casos) {
    const arq = monta(pagina, partes);
    assert.throws(() => tela.ler(arq), (e) => { assert.ok(e instanceof Error, nome); assert.match(e.message, erro, nome); return true; }, nome);
    assert.throws(() => csp.paginaDoArquivo(arq), erro, nome + ' (csp)');
  }
});

test('página que não existe: o erro é o do sistema de arquivos (com code)', () => {
  assert.throws(() => tela.ler(path.join(temp(), 'index.html')), { code: 'ENOENT' });
});

// tira as linhas [de, ate) do texto para a parte "trecho"; devolve a página com o marcador e a parte
function recorta(texto, de, ate) {
  const linhas = texto.split(/(?<=\n)/);
  const parte = linhas.slice(de, ate).join('');
  assert.ok(parte.endsWith('\n'), 'o recorte tem de terminar em quebra de linha');
  return { pagina: linhas.slice(0, de).join('') + '/*@@PARTE trecho@@*/\n' + linhas.slice(ate).join(''), parte };
}

test('ida e volta: trecho da tela de verdade numa parte, montado, dá a página byte a byte', () => {
  const original = tela.ler(TELA_REAL);
  const n = original.split('\n').length;
  assert.ok(n > 1000, 'a tela tem só ' + n + ' linhas');
  for (const [de, ate] of [[0, 1], [Math.floor(n * 0.4), Math.floor(n * 0.8)], [Math.floor(n * 0.1), n - 1]]) {
    const { pagina, parte } = recorta(original, de, ate);
    assert.ok(!pagina.includes(parte), 'o trecho continuou na página');
    assert.ok(Buffer.from(original, 'utf8').equals(csp.paginaDoArquivo(monta(pagina, { trecho: parte })).corpo), 'linhas ' + de + ' a ' + ate);
  }
});

// ---------- ninguém fica de fora da montagem ----------

// arquivos de <web>/partes que o <web>/index.html não cita
function partesEsquecidas(web) {
  const pasta = path.join(web, 'partes');
  if (!fs.existsSync(pasta)) return [];
  const usadas = new Set(tela.montar(path.join(web, 'index.html')).arquivos.map((a) => a.arq));
  return fs.readdirSync(pasta, { recursive: true }).filter((f) => { const p = path.join(pasta, f); return fs.statSync(p).isFile() && !usadas.has(p); });
}
function conferePartes(web) {
  const esquecidas = partesEsquecidas(web);
  assert.ok(!esquecidas.length, 'arquivo em web/partes/ que o index.html não cita: ' + esquecidas.join(', '));
}

test('partes: todo arquivo de web/partes/ entra na página', () => {
  conferePartes(path.dirname(TELA_REAL));
});

test('partes: a conferência acusa, pelo nome, o arquivo esquecido', () => {
  const web = path.dirname(monta('/*@@PARTE um@@*/\n', { um: 'a();\n' }));
  conferePartes(web);
  fs.writeFileSync(path.join(web, 'partes', 'esquecida.js'), 'b();\n');
  assert.throws(() => conferePartes(web), /não cita: esquecida\.js$/);
  conferePartes(temp()); // sem a pasta partes/ não há o que conferir
});

// linhas de .js da pasta que leem o index.html da pasta web direto do disco, sem a montagem. Só vê caminho e leitura na mesma
// linha; index.html fora de uma pasta web (página inventada num teste) não conta.
const LEITURA = /readFileSync/;
const TELA_NO_DISCO = /\bweb['"`]?\s*[,/]\s*['"`]?index\.html/i;
function leiturasDiretas(pasta) {
  const achadas = [];
  for (const f of fs.readdirSync(pasta, { recursive: true }).filter((n) => n.endsWith('.js'))) {
    fs.readFileSync(path.join(pasta, f), 'utf8').split('\n').forEach((l, i) => { if (LEITURA.test(l) && TELA_NO_DISCO.test(l)) achadas.push(f + ':' + (i + 1)); });
  }
  return achadas;
}

test('ferramentas: nenhum .js de tools/ lê o index.html direto do disco', () => {
  const achadas = leiturasDiretas(__dirname);
  assert.ok(!achadas.length, 'leia a tela por servidor/tela.js (tela.ler), não do disco: ' + achadas.join(', '));
});

test('ferramentas: a conferência acusa a leitura direta, e só ela', () => {
  const d = temp();
  const le = 'const h = fs.' + 'readFileSync(';
  const direta = [
    "path.join(RAIZ, 'web', 'index.html'), 'utf8');",
    "path.join(raiz, 'web/index.html'), 'utf8');",
    "path.join(WEB, 'index.html'));",
    "process.argv[2] || 'web/index.html', 'utf8');",
  ];
  direta.forEach((resto, i) => fs.writeFileSync(path.join(d, 'direta' + i + '.js'), '// teste\n' + le + resto + '\n'));
  fs.writeFileSync(path.join(d, 'certa.js'), [
    "const h = tela.ler(path.join(RAIZ, 'web', 'index.html'));",
    le + "path.join(RAIZ, 'web', 'shim.js'), 'utf8');",
    le + "path.join(temporaria, 'index.html'), 'utf8');",
  ].join('\n'));
  assert.deepStrictEqual(leiturasDiretas(d).sort(), direta.map((_, i) => 'direta' + i + '.js:2'));
});

// ---------- cópia guardada (csp.js) ----------

test('paginaDoArquivo: guarda enquanto nada muda; trocar ou apagar só a parte invalida; erro não fica guardado', () => {
  const arq = monta('<script>\n/*@@PARTE um@@*/\n</script>\n', { um: 'a();\n' });
  const parte = path.join(path.dirname(arq), 'partes', 'um.js');
  const p1 = csp.paginaDoArquivo(arq);
  assert.strictEqual(p1.corpo.toString('utf8'), '<script>\na();\n</script>\n');
  assert.strictEqual(p1.politica, csp.politica('<script>\na();\n</script>\n'));
  assert.strictEqual(csp.paginaDoArquivo(arq), p1, 'sem mudança, volta a mesma cópia');
  assert.strictEqual(csp.politicaDoArquivo(arq), p1.politica);
  // muda o tamanho
  fs.writeFileSync(parte, 'bb();\n');
  const p2 = csp.paginaDoArquivo(arq);
  assert.strictEqual(p2.corpo.toString('utf8'), '<script>\nbb();\n</script>\n');
  assert.strictEqual(p2.politica, csp.politica('<script>\nbb();\n</script>\n'));
  // mesmo tamanho, só a data muda
  fs.writeFileSync(parte, 'cc();\n');
  fs.utimesSync(parte, new Date(), new Date(Date.now() + 5000));
  assert.strictEqual(csp.paginaDoArquivo(arq).corpo.toString('utf8'), '<script>\ncc();\n</script>\n');
  // a parte some e volta com outro texto, mesma data e mesmo tamanho: a cópia de antes não reaparece
  const st = fs.statSync(parte);
  fs.rmSync(parte);
  assert.throws(() => csp.paginaDoArquivo(arq), /"um".*não existe/);
  assert.throws(() => csp.politicaDoArquivo(arq), /"um".*não existe/);
  fs.writeFileSync(parte, 'dd();\n');
  fs.utimesSync(parte, st.atime, st.mtime);
  const p3 = csp.paginaDoArquivo(arq);
  assert.strictEqual(p3.corpo.toString('utf8'), '<script>\ndd();\n</script>\n');
  assert.strictEqual(p3.politica, csp.politica('<script>\ndd();\n</script>\n'));
});

// ---------- servidor de verdade ----------

const portaLivre = () => new Promise((ok, falha) => {
  const s = net.createServer();
  s.on('error', falha);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

// cópia do programa (só código, nunca dados, configuração nem .env) com um trecho da tela de verdade numa parte
function copiaDoPrograma() {
  const raiz = temp();
  const servidor = path.join(RAIZ, 'servidor');
  fs.cpSync(servidor, path.join(raiz, 'servidor'), {
    recursive: true,
    filter: (src) => { const rel = path.relative(servidor, src); return rel !== 'dados' && !rel.startsWith('config.json') && !path.basename(src).startsWith('.env'); },
  });
  fs.cpSync(path.join(RAIZ, 'web'), path.join(raiz, 'web'), { recursive: true });
  const inteira = tela.ler(TELA_REAL);
  const n = inteira.split('\n').length;
  const { pagina, parte } = recorta(inteira, Math.floor(n * 0.4), Math.floor(n * 0.8));
  const arqParte = path.join(raiz, 'web', 'partes', 'trecho.js');
  fs.mkdirSync(path.dirname(arqParte), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'web', 'index.html'), pagina);
  fs.writeFileSync(arqParte, parte);
  return { raiz, inteira, parte, arqParte };
}

async function liga(raiz) {
  const dados = temp(), porta = await portaLivre();
  const s = { porta, log: '', saiu: false };
  s.proc = spawn(process.execPath, [path.join(raiz, 'servidor', 'server.js')], {
    env: Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: 'localhost', KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres',
      KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'gestor', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123',
      KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: path.join(dados, 'bk'), KLISTOCCH_SEM_NAVEGADOR: '1',
      KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_PORTA: String(porta),
    }),
  });
  procs.push(s);
  s.proc.on('exit', () => { s.saiu = true; });
  s.proc.stdout.on('data', (d) => { s.log += d; }); s.proc.stderr.on('data', (d) => { s.log += d; });
  let no = 0;
  for (let i = 0; i < 200 && no !== 200 && !s.saiu; i++) {
    await new Promise((r) => setTimeout(r, 100));
    no = await pegar(s, '/api/saude').then((r) => r.status, () => 0);
  }
  if (no !== 200) throw new Error('o servidor não ligou: ' + s.log);
  return s;
}
function desliga(s) {
  if (s.saiu) return Promise.resolve();
  return new Promise((ok) => { s.proc.on('exit', ok); s.proc.kill('SIGTERM'); });
}
// o log chega por outro caminho que a resposta: espera um pouco antes de reprovar
async function noLog(s, re) {
  for (let i = 0; i < 40 && !re.test(s.log); i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(s.log, re);
}
// o http do Node manda o caminho cru, sem normalizar
const pegar = (s, caminho) => new Promise((ok, falha) => {
  const q = http.get({ host: '127.0.0.1', port: s.porta, path: caminho, headers: { host: 'localhost' } }, (res) => {
    const partes = []; res.on('data', (d) => partes.push(d));
    res.on('end', () => ok({ status: res.statusCode, cab: res.headers, corpo: Buffer.concat(partes) }));
  });
  q.on('error', falha);
});
// a página inteira, com a política dos hashes dela (os <script> achados por regex simples, sem usar o csp.js)
function conferePagina(r, texto, nome) {
  assert.strictEqual(r.status, 200, nome);
  assert.ok(r.corpo.equals(Buffer.from(texto, 'utf8')), nome + ': a página não é a esperada');
  assert.strictEqual(r.cab['content-type'], 'text/html; charset=utf-8', nome);
  const script = r.cab['content-security-policy'].split('; ').find((d) => d.startsWith('script-src '));
  const hs = [...new Set([...texto.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map((m) => sha(m[1].replace(/\r\n?/g, '\n'))))];
  assert.ok(hs.length >= 1, nome);
  assert.strictEqual(script, "script-src 'self' " + hs.map((h) => "'" + h + "'").join(' '), nome);
}
function confereErro(r) {
  assert.strictEqual(r.status, 500);
  assert.deepStrictEqual(JSON.parse(r.corpo.toString('utf8')), { erro: 'politica', mensagem: 'Não consegui montar a proteção da tela. A tela não foi enviada.' });
  assert.strictEqual(r.cab['content-security-policy'], undefined);
}

test('servidor: página inteira com a política dela; trocar, apagar e devolver só a parte, com ele ligado', async () => {
  const c = copiaDoPrograma();
  const s = await liga(c.raiz);
  for (const caminho of ['/', '/index.html', '/.//index.html']) conferePagina(await pegar(s, caminho), c.inteira, caminho);
  // a versão da tela é a do texto montado (e do shim.js), não a do index.html com o marcador
  const versao = crypto.createHash('sha256').update(c.inteira).update(fs.readFileSync(path.join(RAIZ, 'web', 'shim.js'))).digest('hex').slice(0, 12);
  assert.strictEqual(JSON.parse((await pegar(s, '/api/ping')).corpo).versao, versao);

  const nova = '// parte trocada com o servidor ligado: ção 🪚\n' + c.parte;
  fs.writeFileSync(c.arqParte, nova);
  const i = c.inteira.indexOf(c.parte);
  const trocada = c.inteira.slice(0, i) + nova + c.inteira.slice(i + c.parte.length);
  assert.notStrictEqual(trocada, c.inteira);
  conferePagina(await pegar(s, '/'), trocada, 'parte trocada');

  fs.rmSync(c.arqParte);
  assert.ok(!s.log.includes('trecho'), 'o log já citava a parte: ' + s.log);
  confereErro(await pegar(s, '/'));
  await noLog(s, /Política de conteúdo da tela não montada: .*"trecho".*não existe/);
  assert.strictEqual((await pegar(s, '/api/ping')).status, 200);

  fs.writeFileSync(c.arqParte, c.parte);
  conferePagina(await pegar(s, '/'), c.inteira, 'parte devolvida');
  await desliga(s);
});

test('servidor: liga com a parte ausente desde a partida (API 200, versão vazia, página 500, nome no log)', async () => {
  const c = copiaDoPrograma();
  fs.rmSync(c.arqParte);
  const s = await liga(c.raiz);
  await noLog(s, /Tela não montada na partida: .*"trecho".*não existe/);
  const ping = await pegar(s, '/api/ping');
  assert.strictEqual(ping.status, 200);
  // versão vazia: a tela já aberta ignora (web/shim.js) e não recarrega para cair na página 500
  assert.strictEqual(JSON.parse(ping.corpo).versao, '');
  confereErro(await pegar(s, '/'));
  await noLog(s, /Política de conteúdo da tela não montada: .*"trecho".*não existe/);
  await desliga(s);
});
