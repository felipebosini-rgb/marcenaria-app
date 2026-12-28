// Limite de tamanho de arquivo e de função (contrato 6): o conferidor tools/limite-tamanho.js em pastas
// temporárias com git (arquivo e função nos limites, tetos, bloco fora, lista malformada, --apertar, --criar,
// UTF-8) e, no fim, a conferência do repositório de verdade.
// Uso: node tools/teste-tamanho.js
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('./limite-tamanho.js');

const falhas = [];
const criadas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}

// Repositório temporário com os arquivos dados (caminho -> texto), git add e, opcionalmente, a lista (chave -> teto).
function repo(arquivos, tetos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limite-tamanho-'));
  criadas.push(dir);
  spawnSync('git', ['init', '-q', dir]);
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, conteudo);
  }
  if (tetos) L.escreverLista(path.join(dir, L.LISTA), new Map(Object.entries(tetos)));
  spawnSync('git', ['-C', dir, 'add', '-A']);
  return dir;
}

// Texto com exatamente n linhas.
function linhas(n) {
  return 'x();\n'.repeat(n);
}

// Função com exatamente n linhas (cabeçalho, corpo e '}'), na indentação dada.
function funcao(nome, n, indent = '', cabecalho = `function ${nome}(a) {`) {
  const corpo = Array(n - 2).fill(indent + '  x();');
  return [indent + cabecalho, ...corpo, indent + '}'].join('\n') + '\n';
}

// Roda uma função e devolve o que ela escreveu no console e o retorno.
function silencio(fn) {
  const saida = { out: [], err: [] };
  const log = console.log;
  const erro = console.error;
  console.log = (...a) => saida.out.push(a.join(' '));
  console.error = (...a) => saida.err.push(a.join(' '));
  try {
    saida.retorno = fn();
  } finally {
    console.log = log;
    console.error = erro;
  }
  return saida;
}

function temErro(conf, trecho) {
  return conf.erros.some((e) => e.includes(trecho));
}

// ---------- Arquivo ----------

{
  const dir = repo({ 'servidor/a.js': linhas(800) }, {});
  confere('arquivo de 800 linhas passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(801) }, {});
  const conf = L.conferir(dir);
  confere(
    'arquivo de 801 linhas falha (fora da lista)',
    temErro(conf, 'servidor/a.js: tamanho 801, teto 800 (fora da lista)'),
    conf.erros,
  );
}
{
  const dir = repo({ 'servidor/a.js': linhas(1000) }, { 'servidor/a.js': 1000 });
  confere('arquivo na lista com tamanho igual ao teto passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(1001) }, { 'servidor/a.js': 1000 });
  confere('arquivo na lista com um a mais que o teto falha', temErro(L.conferir(dir), 'tamanho 1001, teto 1000'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(700) }, { 'servidor/a.js': 900 });
  const conf = L.conferir(dir);
  confere('item da lista que já cabe no limite gera aviso e não falha', conf.erros.length === 0 && conf.avisos.some((a) => a.includes('já cabe')), conf.avisos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, { 'servidor/sumiu.js': 900 });
  const conf = L.conferir(dir);
  confere('item da lista que não existe mais gera aviso e não falha', conf.erros.length === 0 && conf.avisos.some((a) => a.includes('não existe mais')), conf.avisos);
}
{
  const dir = repo({ 'servidor/ação.js': linhas(801) }, {});
  confere('acento no nome e no conteúdo: arquivo UTF-8 conta', temErro(L.conferir(dir), 'servidor/ação.js: tamanho 801'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/ruim.js': Buffer.from([0x61, 0x0a, 0xff, 0xfe, 0x0a]) }, {});
  let msg = '';
  try {
    L.conferir(dir);
  } catch (e) {
    msg = e.message;
  }
  confere('arquivo que não está em UTF-8 é erro claro', msg.includes('não está em UTF-8'), msg);
}

// ---------- O que não conta ----------

{
  const dir = repo({ 'servidor/x.test.js': linhas(900), 'nuvem/y.test.ts': linhas(900) }, {});
  confere('*.test.js e *.test.ts ficam fora', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/test/x.js': linhas(900), 'nuvem/tests/y.ts': linhas(900) }, {});
  confere('pasta test/ e tests/ ficam fora', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/novidades-sistema-lista.js': linhas(900) }, {});
  confere('servidor/novidades-sistema-lista.js fica fora', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'tools/x.js': linhas(900), 'web/x.css': linhas(900), 'docs/x.js': linhas(900) }, {});
  confere('fora de servidor/, nuvem/ e web/, e extensão que não é .js/.ts/.html, não conta', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/fiscal/src/a.ts': linhas(801) }, {});
  confere('.ts conta', temErro(L.conferir(dir), 'servidor/fiscal/src/a.ts: tamanho 801'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'web/t.html': linhas(801) }, {});
  confere('.html conta como arquivo', temErro(L.conferir(dir), 'web/t.html: tamanho 801'), L.conferir(dir).erros);
}

// ---------- Função ----------

{
  const dir = repo({ 'servidor/f.js': funcao('grande', 200) }, {});
  confere('função de 200 linhas passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 201) }, {});
  confere('função de 201 linhas falha (fora da lista)', temErro(L.conferir(dir), 'servidor/f.js::grande: tamanho 201, teto 200 (fora da lista)'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 201) }, { 'servidor/f.js::grande': 201 });
  confere('função na lista com teto igual ao tamanho passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 202) }, { 'servidor/f.js::grande': 201 });
  confere('função na lista com um a mais que o teto falha', temErro(L.conferir(dir), 'servidor/f.js::grande: tamanho 202, teto 201'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'web/t.html': funcao('tela', 201) }, {});
  confere('função em .html conta', temErro(L.conferir(dir), 'web/t.html::tela: tamanho 201'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('criar', 300) }, {});
  confere('function criar( na coluna 0 fica fora', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('criar', 201, '  ') }, {});
  confere('criar( indentada conta', temErro(L.conferir(dir), 'servidor/f.js::criar: tamanho 201'), L.conferir(dir).erros);
}
{
  const texto = ['const server = http.createServer(async (req, res) => {', ...Array(199).fill('  x();'), '});', ''].join('\n');
  const dir = repo({ 'servidor/s.js': texto }, {});
  confere('const server = ... => { conta', temErro(L.conferir(dir), 'servidor/s.js::server: tamanho 201'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/u.js': 'function umaLinha(a) { return a; }\nconst v = () => { return 1; };\n' }, {});
  const itens = L.coletar(dir);
  confere('função de uma linha só não conta', !itens.has('servidor/u.js::umaLinha') && !itens.has('servidor/u.js::v'), [...itens.keys()]);
}
{
  const dir = repo({ 'servidor/i.js': '(function () {\n' + Array(300).fill('  x();').join('\n') + '\n})();\n' }, {});
  const itens = L.coletar(dir);
  confere('(function () { embrulhando o arquivo não conta como função', ![...itens.keys()].some((k) => k.includes('::')), [...itens.keys()]);
}
{
  const dir = repo({ 'servidor/r.js': funcao('ajuda', 150) + funcao('ajuda', 201) + funcao('ajuda', 120) }, {});
  confere('nome repetido no mesmo arquivo: vale a maior', L.coletar(dir).get('servidor/r.js::ajuda').tamanho === 201, L.coletar(dir).get('servidor/r.js::ajuda'));
}
{
  const dir = repo({ 'servidor/sem.js': 'function sem(a) {\n  x();\n' }, {});
  let msg = '';
  try {
    L.conferir(dir);
  } catch (e) {
    msg = e.message;
  }
  confere('função sem } de mesma indentação é erro claro com a linha', msg.includes("função da linha 1 sem '}'"), msg);
}

// ---------- Lista: criar, apertar, formato ----------

confere('teto é tamanho mais 5% para cima: 4000 vira 4200, 201 vira 212, 800 vira 840', L.tetoDe(4000) === 4200 && L.tetoDe(201) === 212 && L.tetoDe(800) === 840, [L.tetoDe(4000), L.tetoDe(201), L.tetoDe(800)]);
{
  const dir = repo({ 'servidor/a.js': linhas(4000), 'servidor/b.js': linhas(100) }, undefined);
  fs.rmSync(path.join(dir, L.LISTA), { force: true });
  const saida = silencio(() => L.principal(['--criar'], dir));
  const texto = fs.readFileSync(path.join(dir, L.LISTA), 'utf8');
  confere('--criar cria a lista com teto de 4000 em 4200 e sem item abaixo do limite', saida.retorno === 0 && texto.includes('4200\tservidor/a.js') && !texto.includes('servidor/b.js'), texto);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  const antes = fs.readFileSync(path.join(dir, L.LISTA), 'utf8');
  const saida = silencio(() => L.principal(['--criar'], dir));
  confere('--criar recusa se a lista já existe e não mexe nela', saida.retorno === 1 && fs.readFileSync(path.join(dir, L.LISTA), 'utf8') === antes, saida.err);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000) }, { 'servidor/a.js': 5000 });
  silencio(() => L.principal(['--apertar'], dir));
  const tetos = L.lerLista(path.join(dir, L.LISTA));
  confere('--apertar baixa o teto para tamanho mais 5%', tetos.get('servidor/a.js') === 4200, tetos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000) }, { 'servidor/a.js': 4100 });
  silencio(() => L.principal(['--apertar'], dir));
  confere('--apertar não sobe teto: 4100 continua 4100', L.lerLista(path.join(dir, L.LISTA)).get('servidor/a.js') === 4100, L.lerLista(path.join(dir, L.LISTA)));
}
{
  const dir = repo({ 'servidor/a.js': linhas(700), 'servidor/c.js': linhas(4000) }, { 'servidor/a.js': 900, 'servidor/sumiu.js': 900, 'servidor/c.js': 4200 });
  silencio(() => L.principal(['--apertar'], dir));
  const tetos = L.lerLista(path.join(dir, L.LISTA));
  confere('--apertar tira o que já coube e o que sumiu', !tetos.has('servidor/a.js') && !tetos.has('servidor/sumiu.js') && tetos.get('servidor/c.js') === 4200, tetos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000), 'servidor/novo.js': linhas(900) }, { 'servidor/a.js': 4200 });
  silencio(() => L.principal(['--apertar'], dir));
  confere('--apertar nunca acrescenta item acima do limite', !L.lerLista(path.join(dir, L.LISTA)).has('servidor/novo.js') && temErro(L.conferir(dir), 'servidor/novo.js: tamanho 900'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  const saida = silencio(() => L.principal(['--apertar', '--criar'], dir));
  confere('--apertar e --criar juntos é uso errado (saída 2)', saida.retorno === 2, saida.retorno);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, undefined);
  fs.rmSync(path.join(dir, L.LISTA), { force: true });
  const saida = silencio(() => L.principal([], dir));
  confere('sem a lista, a conferência falha com a orientação de criar', saida.retorno === 1 && saida.err.some((e) => e.includes('--criar')), saida.err);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  const cabecalho = fs.readFileSync(path.join(dir, L.LISTA), 'utf8').split('\n').slice(0, 5).join('\n') + '\n';
  const casos = [
    ['linha sem TAB', '900 servidor/a.js\n', 'linha 6: linha malformada'],
    ['teto vazio', '\tservidor/a.js\n', "linha 6: teto malformado: ''"],
    ['teto não numérico', 'abc\tservidor/a.js\n', "linha 6: teto malformado: 'abc'"],
    ['teto zero', '0\tservidor/a.js\n', 'linha 6: número não positivo: 0'],
    ['teto negativo', '-5\tservidor/a.js\n', 'linha 6: número não positivo: -5'],
    ['chave repetida', '900\tservidor/a.js\n900\tservidor/a.js\n', 'linha 7: chave repetida: servidor/a.js'],
  ];
  for (const [nome, corpo, esperado] of casos) {
    fs.writeFileSync(path.join(dir, L.LISTA), cabecalho + corpo);
    let msg = '';
    try {
      L.lerLista(path.join(dir, L.LISTA));
    } catch (e) {
      msg = e.message;
    }
    confere(`lista malformada: ${nome} dá erro com a linha`, msg.includes(esperado), msg);
  }
}

// ---------- Repositório de verdade ----------

{
  const saida = spawnSync(process.execPath, [path.join(L.RAIZ, 'tools', 'limite-tamanho.js')], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 10000 });
  confere('conferência do repositório passa de qualquer pasta (saída 0)', saida.status === 0, (saida.stderr || '') + (saida.stdout || ''));
}

for (const dir of criadas) fs.rmSync(dir, { recursive: true, force: true });

console.log(falhas.length ? `\n${falhas.length} falha(s): ${falhas.join('; ')}` : '\nTodos os testes passaram.');
process.exitCode = falhas.length ? 1 : 0;
