// Limite de tamanho de arquivo e de função (contrato 6, rodada 2): o conferidor tools/limite-tamanho.js em
// pastas temporárias com git (arquivo e função nos limites, folga de 15%, comparação com a base, --so-avisar,
// --apertar com chaves, arquivo sumido, função sem fechamento, lista malformada, UTF-8) e, no fim, a
// conferência do repositório de verdade, no modo que o ambiente pede (push, PR ou normal).
// Uso: node tools/teste-tamanho.js
'use strict';
const { execFileSync, spawnSync } = require('child_process');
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

// Repositório temporário com os arquivos dados (caminho -> texto), git add e, se dado, a lista (chave -> teto).
function repo(arquivos, tetos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limite-tamanho-'));
  criadas.push(dir);
  spawnSync('git', ['init', '-q', dir]);
  for (const [rel, conteudo] of Object.entries(arquivos)) escreve(dir, rel, conteudo);
  if (tetos) L.escreverLista(path.join(dir, L.LISTA), new Map(Object.entries(tetos)));
  spawnSync('git', ['-C', dir, 'add', '-A']);
  return dir;
}

function escreve(dir, rel, conteudo) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, conteudo);
}

// Commit com tudo o que está no índice; devolve o sha.
function commit(dir, msg) {
  spawnSync('git', ['-C', dir, 'add', '-A']);
  const r = spawnSync(
    'git',
    ['-C', dir, '-c', 'user.name=teste', '-c', 'user.email=teste@exemplo.invalido', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', msg],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) throw new Error('commit falhou: ' + r.stderr);
  return spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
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

function temAviso(conf, trecho) {
  return conf.avisos.some((a) => a.includes(trecho));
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
    'arquivo de 801 linhas falha (fora da lista), com quanto passou',
    temErro(conf, 'erro: servidor/a.js: tamanho 801, passou 1 do limite de 800 (fora da lista)'),
    conf.erros,
  );
}
{
  const dir = repo({ 'servidor/a.js': linhas(1000) }, { 'servidor/a.js': 1000 });
  confere('arquivo na lista com tamanho igual ao teto passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(1001) }, { 'servidor/a.js': 1000 });
  confere('arquivo na lista com um a mais que o teto falha', temErro(L.conferir(dir), 'servidor/a.js: tamanho 1001, teto 1000, passou 1 do teto'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(700) }, { 'servidor/a.js': 900 });
  const conf = L.conferir(dir);
  confere('item da lista que já cabe no limite gera aviso e não falha', conf.erros.length === 0 && temAviso(conf, 'já cabe'), conf.avisos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, { 'servidor/sumiu.js': 900 });
  const conf = L.conferir(dir);
  confere('item da lista que não existe mais gera aviso e não falha', conf.erros.length === 0 && temAviso(conf, 'não existe mais'), conf.avisos);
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
{
  const dir = repo({ 'servidor/a.js': linhas(10), 'servidor/b.js': linhas(10) }, {});
  fs.rmSync(path.join(dir, 'servidor/b.js'));
  const conf = L.conferir(dir);
  confere('arquivo listado pelo git e sumido do disco vira aviso e é ignorado', conf.erros.length === 0 && temAviso(conf, 'servidor/b.js: listado pelo git, mas não existe no disco; ignorado'), conf.avisos);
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
  confere('função de 201 linhas falha (fora da lista), com quanto passou', temErro(L.conferir(dir), 'erro: servidor/f.js::grande: tamanho 201, passou 1 do limite de 200 (fora da lista)'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 201) }, { 'servidor/f.js::grande': 201 });
  confere('função na lista com teto igual ao tamanho passa', L.conferir(dir).erros.length === 0, L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 202) }, { 'servidor/f.js::grande': 201 });
  confere('função na lista com um a mais que o teto falha', temErro(L.conferir(dir), 'servidor/f.js::grande: tamanho 202, teto 201, passou 1 do teto'), L.conferir(dir).erros);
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
  let conf = null;
  let msg = '';
  try {
    conf = L.conferir(dir);
  } catch (e) {
    msg = e.message;
  }
  confere(
    'função sem } de mesma indentação vira aviso com arquivo e linha, sem derrubar a conferência',
    conf !== null && conf.erros.length === 0 && temAviso(conf, "servidor/sem.js, linha 1: função sem '}' com a mesma indentação; não foi medida"),
    msg || (conf && conf.avisos),
  );
}

// ---------- Folga, criar, apertar ----------

confere(
  'teto é tamanho mais 15% para cima: 4000 vira 4600, 201 vira 232, 800 vira 920',
  L.tetoDe(4000) === 4600 && L.tetoDe(201) === 232 && L.tetoDe(800) === 920,
  [L.tetoDe(4000), L.tetoDe(201), L.tetoDe(800)],
);
{
  const dir = repo({ 'servidor/a.js': linhas(4000), 'servidor/b.js': linhas(100) }, undefined);
  fs.rmSync(path.join(dir, L.LISTA), { force: true });
  const saida = silencio(() => L.principal(['--criar'], dir));
  const texto = fs.readFileSync(path.join(dir, L.LISTA), 'utf8');
  confere('--criar cria a lista com teto de 4000 em 4600 e sem item abaixo do limite', saida.retorno === 0 && texto.includes('4600\tservidor/a.js') && !texto.includes('servidor/b.js'), texto);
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
  confere('--apertar baixa o teto para tamanho mais 15%', tetos.get('servidor/a.js') === 4600, tetos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000) }, { 'servidor/a.js': 4500 });
  silencio(() => L.principal(['--apertar'], dir));
  confere('--apertar não sobe teto: 4500 continua 4500', L.lerLista(path.join(dir, L.LISTA)).get('servidor/a.js') === 4500, L.lerLista(path.join(dir, L.LISTA)));
}
{
  const dir = repo({ 'servidor/a.js': linhas(700), 'servidor/c.js': linhas(4000) }, { 'servidor/a.js': 900, 'servidor/sumiu.js': 900, 'servidor/c.js': 4600 });
  silencio(() => L.principal(['--apertar'], dir));
  const tetos = L.lerLista(path.join(dir, L.LISTA));
  confere('--apertar tira o que já coube e o que sumiu', !tetos.has('servidor/a.js') && !tetos.has('servidor/sumiu.js') && tetos.get('servidor/c.js') === 4600, tetos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000), 'servidor/novo.js': linhas(900) }, { 'servidor/a.js': 4600 });
  silencio(() => L.principal(['--apertar'], dir));
  confere('--apertar nunca acrescenta item acima do limite', !L.lerLista(path.join(dir, L.LISTA)).has('servidor/novo.js') && temErro(L.conferir(dir), 'servidor/novo.js: tamanho 900'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000), 'servidor/c.js': linhas(4000) }, { 'servidor/a.js': 5000, 'servidor/c.js': 5000 });
  silencio(() => L.principal(['--apertar', 'servidor/a.js'], dir));
  const tetos = L.lerLista(path.join(dir, L.LISTA));
  confere('--apertar com chave mexe só nela', tetos.get('servidor/a.js') === 4600 && tetos.get('servidor/c.js') === 5000, tetos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(4000) }, { 'servidor/a.js': 5000 });
  const saida = silencio(() => L.principal(['--apertar', 'servidor/x.js'], dir));
  confere('--apertar com chave que não está na lista é erro', saida.retorno === 1 && saida.err.some((e) => e.includes('servidor/x.js não está na lista')), saida.err);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  const saida = silencio(() => L.principal(['--apertar', '--criar'], dir));
  confere('--apertar e --criar juntos é uso errado (saída 2)', saida.retorno === 2, saida.retorno);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  const saida = silencio(() => L.principal(['--xpto'], dir));
  confere('opção desconhecida é uso errado (saída 2)', saida.retorno === 2, saida.retorno);
}
{
  const saida = silencio(() => L.principal(['--help']));
  confere('--help mostra o uso e sai com 0', saida.retorno === 0 && saida.out.some((o) => o.includes('--so-avisar')), saida.out);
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
{
  const dir = repo({ 'servidor/a.js': linhas(4000) }, { 'servidor/a.js': 5000 });
  const conf = L.conferir(dir);
  confere('teto folgado demais gera aviso de encolheu, sem erro', conf.erros.length === 0 && temAviso(conf, 'encolheu (teto 5000, tamanho 4000); aperte com --apertar servidor/a.js'), conf.avisos);
}
{
  const dir = repo({ 'servidor/a.js': linhas(900) }, {});
  const saida = silencio(() => L.principal([], dir));
  confere('erro traz a orientação de três saídas', saida.retorno === 1 && saida.err.some((e) => e.includes('Saídas, nesta ordem')), saida.err);
}

// ---------- Comparação com a base ----------

// Base: servidor/a.js com 900 linhas (commit 1, origin/main); depois outro commit no ramo; depois o disco muda.
function cenarioDeBase() {
  const dir = repo({ 'servidor/a.js': linhas(900) }, {});
  const base = commit(dir, 'base');
  spawnSync('git', ['-C', dir, 'update-ref', 'refs/remotes/origin/main', base]);
  escreve(dir, 'servidor/outro.js', linhas(10));
  commit(dir, 'ramo');
  escreve(dir, 'servidor/a.js', linhas(1100));
  escreve(dir, 'servidor/novo.js', linhas(900));
  spawnSync('git', ['-C', dir, 'add', 'servidor/novo.js']);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/a.js', 1035]]));
  return { dir, base };
}
{
  const { dir, base } = cenarioDeBase();
  const conf = L.conferir(dir);
  confere(
    'cresceu acima do teto em relação à base: erro com quanto passou; novo acima do limite fora da lista: erro',
    temErro(conf, 'erro: servidor/a.js: 900 na base, 1100 agora, teto 1035, passou 65 do teto') && temErro(conf, 'erro: servidor/novo.js: tamanho 900, passou 100 do limite de 800 (fora da lista)'),
    conf.erros,
  );
  confere('sem --base, a base é o merge-base com origin/main e a saída diz qual', temAviso(conf, '(merge-base com origin/main)'), conf.avisos);
  const explicita = L.conferir(dir, base);
  confere('--base REF é usada e a saída diz qual', temAviso(explicita, `(${base})`) && temErro(explicita, 'servidor/a.js'), explicita.avisos);
  const sim = silencio(() => L.principal(['--so-avisar'], dir));
  confere('--so-avisar mostra os erros e sai com 0', sim.retorno === 0 && sim.err.some((e) => e.startsWith('erro: servidor/a.js')) && sim.err.some((e) => e.includes('Modo --so-avisar')), sim.err);
  const ref = silencio(() => L.principal(['--base', 'nao-existe-mesmo'], dir));
  confere('--base com referência que não existe é erro', ref.retorno === 1 && ref.err.some((e) => e.includes('base não encontrada: nao-existe-mesmo')), ref.err);
}
{
  const dir = repo({ 'servidor/a.js': linhas(1200) }, { 'servidor/a.js': 1000 });
  const base = commit(dir, 'base');
  spawnSync('git', ['-C', dir, 'update-ref', 'refs/remotes/origin/main', base]);
  escreve(dir, 'servidor/a.js', linhas(1150));
  const conf = L.conferir(dir);
  confere(
    'já estava acima do teto na base com tamanho igual ou maior: aviso, não erro',
    conf.erros.length === 0 && temAviso(conf, 'já estava acima do teto antes deste ramo (1200 na base, 1150 agora)'),
    conf,
  );
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  commit(dir, 'base');
  const conf = L.conferir(dir);
  confere('sem origin/main, a conferência é absoluta e diz isso', temAviso(conf, 'sem origin/main; conferência absoluta'), conf.avisos);
  const saida = silencio(() => L.principal([], dir, { semBase: 'fetch de origin/main falhou' }));
  confere('motivo de conferência absoluta aparece na saída', saida.err.some((e) => e === 'aviso: fetch de origin/main falhou; conferência absoluta'), saida.err);
}
{
  const saida = silencio(() => L.principal(['--criar', '--base', 'main'], repo({ 'servidor/a.js': linhas(10) }, {})));
  confere('--base com --criar é erro (só vale para conferir)', saida.retorno === 1 && saida.err.some((e) => e.includes('só valem para conferir')), saida.err);
}

// ---------- Lista na base e junção sem commit ----------

// Base com a lista (chave -> teto) e os arquivos; depois o disco muda. Devolve o diretório.
function baseComLista(arquivos, tetos) {
  const dir = repo(arquivos, tetos);
  const base = commit(dir, 'base');
  spawnSync('git', ['-C', dir, 'update-ref', 'refs/remotes/origin/main', base]);
  return dir;
}
{
  const dir = baseComLista({ 'servidor/a.js': linhas(900) }, { 'servidor/a.js': 1035 });
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/a.js', 1100]]));
  const conf = L.conferir(dir);
  confere('teto que subiu em relação à base: aviso, não erro', conf.erros.length === 0 && temAviso(conf, 'servidor/a.js: teto subiu de 1035 para 1100: precisa do ok do Felipe'), conf);
}
{
  const dir = baseComLista({ 'servidor/a.js': linhas(900), 'servidor/c.js': linhas(100) }, { 'servidor/a.js': 1035 });
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/a.js', 1035], ['servidor/c.js', 900]]));
  const conf = L.conferir(dir);
  confere(
    'item novo na lista, sem troca de caminho: aviso',
    temAviso(conf, 'servidor/c.js: item novo na lista (teto 900): só vale para o que mudou de lugar com o mesmo número; senão, precisa do ok do Felipe'),
    conf.avisos,
  );
}
{
  // Troca de caminho: velho.js sai da lista e novo/velho.js entra com teto igual ou menor e mesmo nome de arquivo.
  const dir = baseComLista({ 'servidor/velho.js': linhas(700) }, { 'servidor/velho.js': 900 });
  spawnSync('git', ['-C', dir, 'rm', '-q', 'servidor/velho.js']);
  escreve(dir, 'servidor/novo/velho.js', linhas(700));
  spawnSync('git', ['-C', dir, 'add', 'servidor/novo/velho.js']);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/novo/velho.js', 900]]));
  const conf = L.conferir(dir);
  confere('troca de caminho com o mesmo nome e teto igual: sem aviso de item novo', !temAviso(conf, 'item novo'), conf.avisos);
}
{
  // Troca com teto maior: não é troca, tem aviso.
  const dir = baseComLista({ 'servidor/velho.js': linhas(700) }, { 'servidor/velho.js': 900 });
  spawnSync('git', ['-C', dir, 'rm', '-q', 'servidor/velho.js']);
  escreve(dir, 'servidor/novo/velho.js', linhas(700));
  spawnSync('git', ['-C', dir, 'add', 'servidor/novo/velho.js']);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/novo/velho.js', 1000]]));
  const conf = L.conferir(dir);
  confere('troca com teto maior que o do item que saiu: aviso de item novo', temAviso(conf, 'servidor/novo/velho.js: item novo na lista (teto 1000)'), conf.avisos);
}
{
  // Função com o mesmo nome em outro arquivo: troca de caminho; nome diferente: aviso.
  const dir = baseComLista({ 'servidor/f.js': linhas(10) }, { 'servidor/a.js::grande': 300 });
  escreve(dir, 'servidor/b.js', funcao('grande', 250));
  spawnSync('git', ['-C', dir, 'add', 'servidor/b.js']);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/b.js::grande', 250]]));
  const conf = L.conferir(dir);
  confere('função com o mesmo nome em outro arquivo e teto menor: troca de caminho, sem aviso', !temAviso(conf, 'item novo'), conf.avisos);
}
{
  const dir = baseComLista({ 'servidor/f.js': linhas(10) }, { 'servidor/velho.js': 900 });
  escreve(dir, 'servidor/outro.js', linhas(100));
  spawnSync('git', ['-C', dir, 'add', 'servidor/outro.js']);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/outro.js', 900]]));
  const conf = L.conferir(dir);
  confere('item novo com nome diferente do que saiu: aviso', temAviso(conf, 'servidor/outro.js: item novo na lista (teto 900)'), conf.avisos);
}
{
  // A lista não existe na base (este ramo a cria): nada disso é dito.
  const dir = repo({ 'servidor/a.js': linhas(10), 'servidor/c.js': linhas(900) }, undefined);
  commit(dir, 'base sem lista');
  spawnSync('git', ['-C', dir, 'update-ref', 'refs/remotes/origin/main', spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim()]);
  L.escreverLista(path.join(dir, L.LISTA), new Map([['servidor/c.js', 900]]));
  const conf = L.conferir(dir);
  confere('lista que não existe na base: não diz nada sobre itens novos', conf.erros.length === 0 && !temAviso(conf, 'item novo') && !temAviso(conf, 'teto subiu'), conf.avisos);
}
{
  // Erro de teto com base mostra o tamanho da base.
  const dir = baseComLista({ 'servidor/a.js': linhas(1900) }, { 'servidor/a.js': 1800 });
  escreve(dir, 'servidor/a.js', linhas(1901));
  const conf = L.conferir(dir);
  confere(
    'item acima do teto com base mostra "1900 na base, 1901 agora, teto 1800"',
    temErro(conf, 'erro: servidor/a.js: 1900 na base, 1901 agora, teto 1800, passou 101 do teto'),
    conf.erros,
  );
}
{
  // Sem base (lista sem commit), o erro de teto fica como antes.
  const dir = repo({ 'servidor/a.js': linhas(1901) }, { 'servidor/a.js': 1800 });
  const conf = L.conferir(dir);
  confere('sem base, o erro de teto não mostra a base', temErro(conf, 'erro: servidor/a.js: tamanho 1901, teto 1800, passou 101 do teto'), conf.erros);
}
{
  const dir = repo({ 'servidor/a.js': linhas(10) }, {});
  commit(dir, 'base');
  const sha = spawnSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(dir, '.git', 'MERGE_HEAD'), sha + '\n');
  const conf = L.conferir(dir);
  confere(
    'junção sem commit: a conferência diz para fazer o commit, no fim dos erros',
    conf.erros.length > 0 && conf.erros[conf.erros.length - 1] === 'Há uma junção sem commit: faça o commit dela antes de conferir.',
    conf.erros,
  );
  fs.rmSync(path.join(dir, '.git', 'MERGE_HEAD'));
  const sem = L.conferir(dir);
  confere('sem junção em curso, a mensagem não aparece', !sem.erros.some((e) => e.includes('junção sem commit')), sem.erros);
}

// ---------- Base grande e CRLF ----------

{
  // Base com arquivo de mais de 1 MiB, sem mudança: passa. Com o buffer padrão do Node (1 MiB) isto falharia.
  const texto = ('x'.repeat(99) + '\n').repeat(12000);
  const dir = baseComLista({ 'servidor/grande.js': texto }, { 'servidor/grande.js': L.tetoDe(12000) });
  const tamanho = fs.statSync(path.join(dir, 'servidor/grande.js')).size;
  let conf = null;
  let msg = '';
  try {
    conf = L.conferir(dir);
  } catch (e) {
    msg = e.message;
  }
  confere('arquivo de mais de 1 MiB na base, sem mudança: passa', tamanho > 1024 * 1024 && conf !== null && conf.erros.length === 0, msg || (conf && conf.erros) || tamanho);
}
{
  const dir = repo({ 'servidor/f.js': funcao('grande', 201).replace(/\n/g, '\r\n') }, {});
  confere('arquivo com CRLF: função de 201 linhas conta', temErro(L.conferir(dir), 'servidor/f.js::grande: tamanho 201'), L.conferir(dir).erros);
}
{
  const dir = repo({ 'servidor/c.js': linhas(801).replace(/\n/g, '\r\n') }, {});
  confere('arquivo com CRLF: 801 linhas, sem contar o CR do fim', temErro(L.conferir(dir), 'servidor/c.js: tamanho 801'), L.conferir(dir).erros);
}

// ---------- Repositório de verdade ----------

// Nome da base que vai para o git: só letras, números, ponto, barra e hífen, e não começa com hífen.
function nomeDaBaseValido(nome) {
  return /^[A-Za-z0-9._/-]+$/.test(nome) && !nome.startsWith('-');
}
confere(
  'nome da base do GitHub: aceita main e feature/x-1.2, recusa hífen inicial, espaço e ponto e vírgula',
  nomeDaBaseValido('main') && nomeDaBaseValido('feature/x-1.2') && !nomeDaBaseValido('-x') && !nomeDaBaseValido('a b') && !nomeDaBaseValido('a;rm -rf') && !nomeDaBaseValido(''),
  '',
);

// Modo da conferência do repositório, pelo ambiente do GitHub: push usa --so-avisar; PR busca a base
// com fetch e usa --base FETCH_HEAD; se o fetch falhar, a conferência é absoluta, dizendo isso.
function conferenciaDoRepositorio() {
  const evento = process.env.GITHUB_EVENT_NAME;
  const base = process.env.GITHUB_BASE_REF;
  if (evento === 'push') return { rotulo: 'envio para a main, --so-avisar', argv: ['--so-avisar'], opcoes: {} };
  if (base) {
    if (!nomeDaBaseValido(base)) return { falha: `GITHUB_BASE_REF com nome inválido: ${JSON.stringify(base)}` };
    try {
      execFileSync('git', ['-C', L.RAIZ, 'fetch', '--depth=1', 'origin', base], { stdio: 'pipe' });
      return { rotulo: `PR contra ${base}, --base FETCH_HEAD`, argv: ['--base', 'FETCH_HEAD'], opcoes: {} };
    } catch {
      return { rotulo: `PR contra ${base}, fetch falhou`, argv: [], opcoes: { semBase: `fetch de origin/${base} falhou` } };
    }
  }
  return { rotulo: 'conferência normal', argv: [], opcoes: {} };
}
{
  const c = conferenciaDoRepositorio();
  if (c.falha) {
    confere('conferência do repositório: ' + c.falha, false, c.falha);
  } else {
    console.log(`-- conferência do repositório (${c.rotulo}), saída inteira:`);
    const retorno = L.principal(c.argv, L.RAIZ, c.opcoes);
    confere(`conferência do repositório passa (${c.rotulo})`, retorno === 0, `saída ${retorno}`);
  }
}
{
  // Repositório temporário, conferido de qualquer pasta e sem opções: quem não mexeu no arquivo não é acusado.
  const dir = baseComLista({ 'servidor/a.js': linhas(900) }, { 'servidor/a.js': 1035 });
  fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
  fs.copyFileSync(path.join(L.RAIZ, 'tools', 'limite-tamanho.js'), path.join(dir, 'tools', 'limite-tamanho.js'));
  const saida = spawnSync(process.execPath, [path.join(dir, 'tools', 'limite-tamanho.js')], { cwd: os.tmpdir(), encoding: 'utf8', timeout: 10000 });
  confere('repositório temporário, sem opções e de qualquer pasta: quem não mexeu no arquivo não é acusado (saída 0)', saida.status === 0 && !saida.stderr.includes('erro:'), (saida.stderr || '') + (saida.stdout || ''));
}

for (const dir of criadas) fs.rmSync(dir, { recursive: true, force: true });

console.log(falhas.length ? `\n${falhas.length} falha(s): ${falhas.join('; ')}` : '\nTodos os testes passaram.');
process.exitCode = falhas.length ? 1 : 0;
