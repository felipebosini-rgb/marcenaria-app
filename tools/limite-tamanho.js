#!/usr/bin/env node
// Limite de tamanho de arquivo e de função em servidor/, nuvem/ e web/ (contrato 6, rodada 2).
// Arquivo com mais de 800 linhas e função com mais de 200 linhas precisam estar em
// tools/limites-tamanho.txt, com um teto. O teto só pode descer.
//
// Um item acima do teto (ou novo acima do limite) só é erro se for maior que na base de comparação
// ou se não existir lá. Se já estava acima na base com tamanho igual ou maior, vira aviso. A base é
// --base REF; sem ela, o merge-base com origin/main; sem nenhum dos dois, a conferência é absoluta
// e a saída diz isso.
//
// Conta: arquivos do git com .js, .ts ou .html. Fora: *.test.js, *.test.ts, pastas test/ e tests/,
// e servidor/novidades-sistema-lista.js (texto para o usuário, cresce por natureza).
// Função: linha que termina em '{' e começa por 'function nome(' ou 'const|let|var nome = ... => {',
// até a primeira linha seguinte com a mesma indentação que começa com '}'.
// Não conta a função 'criar' na coluna 0: é a fábrica que embrulha o arquivo inteiro.
//
// Uso:
//   node tools/limite-tamanho.js                      confere (saída 1 se falhar)
//   node tools/limite-tamanho.js --base REF           confere contra REF
//   node tools/limite-tamanho.js --so-avisar          mesmo relatório, saída 0
//   node tools/limite-tamanho.js --apertar [CHAVE...] baixa tetos (só as chaves dadas)
//   node tools/limite-tamanho.js --criar              cria a lista (recusa se já existe)
//
// Só módulos nativos. Funciona de qualquer pasta: a raiz é a do próprio arquivo.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const LIMITE_ARQUIVO = 800;
const LIMITE_FUNCAO = 200;
const FOLGA_PERCENTUAL = 15;
const LISTA = 'tools/limites-tamanho.txt';
const PASTAS_CONTADAS = ['servidor/', 'nuvem/', 'web/'];
const EXTENSOES_CONTADAS = ['.js', '.ts', '.html'];
const ARQUIVO_FORA = 'servidor/novidades-sistema-lista.js';
const PASTAS_DE_TESTE = ['test', 'tests'];

// Saída do git não pode passar de 64 MB. Acima disso, o erro diz o arquivo; nunca vira "arquivo novo".
const MAX_SAIDA_GIT = 64 * 1024 * 1024;

const CABECALHO = [
  '# Arquivos e funções acima do limite de tamanho (contrato 6).',
  `# Limites: arquivo ${LIMITE_ARQUIVO} linhas, função ${LIMITE_FUNCAO} linhas. Cada linha: teto<TAB>chave.`,
  '# Chave de arquivo: caminho. Chave de função: caminho::nome.',
  '# O teto só desce: --apertar baixa o que diminuiu e tira o que já coube.',
  '# Não suba um teto sem o ok do Felipe.',
];

const ORIENTACAO =
  'Saídas, nesta ordem: 1) mover o código para um arquivo próprio, sem mudar comportamento; ' +
  '2) se só mudou de lugar, trocar o caminho na lista e manter o número; ' +
  '3) para subir o número, pedir o ok do Felipe. Não suba o número sozinho.';

const USO = [
  'uso: node tools/limite-tamanho.js [--base REF] [--so-avisar]',
  '     node tools/limite-tamanho.js --apertar [CHAVE...]',
  '     node tools/limite-tamanho.js --criar',
].join('\n');

// function nome( ou export/async function nome( ou function* nome(
const RE_FUNCAO = /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)\s*\(/;
// const|let|var nome = ... => {   ou   const nome = function ... {
const RE_FUNCAO_ATRIBUIDA = /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=.*(?:=>|function\b.*)\s*\{$/;
const RE_NUMERO = /^-?[0-9]+$/;

class ErroDeUso extends Error {}
class ErroDeArgumentos extends Error {}

function limiteDe(tipo) {
  return tipo === 'arquivo' ? LIMITE_ARQUIVO : LIMITE_FUNCAO;
}

// Tamanho mais 15%, arredondado para cima: 4000 vira 4600, 201 vira 232.
function tetoDe(tamanho) {
  return Math.ceil((tamanho * (100 + FOLGA_PERCENTUAL)) / 100);
}

function decodificar(dados, rel) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(dados);
  } catch {
    throw new ErroDeUso(`${rel}: não está em UTF-8`);
  }
}

// Linhas do texto, sem o '\r' do fim: arquivo com CRLF mede igual ao com LF.
function separarLinhas(texto) {
  const linhas = texto.split('\n').map((linha) => linha.replace(/\r$/, ''));
  if (linhas[linhas.length - 1] === '') linhas.pop();
  return linhas;
}

function indentacao(linha) {
  return linha.match(/^\s*/)[0];
}

// Arquivo que conta: em servidor/, nuvem/ ou web/, com extensão certa, e fora os de teste.
function conta(rel) {
  if (!PASTAS_CONTADAS.some((p) => rel.startsWith(p))) return false;
  if (!EXTENSOES_CONTADAS.some((e) => rel.endsWith(e))) return false;
  if (rel === ARQUIVO_FORA) return false;
  const partes = rel.split('/');
  const nome = partes[partes.length - 1];
  if (nome.endsWith('.test.js') || nome.endsWith('.test.ts')) return false;
  return !partes.slice(0, -1).some((p) => PASTAS_DE_TESTE.includes(p));
}

function arquivosDoGit(raiz) {
  const r = spawnSync('git', ['-C', raiz, 'ls-files', '-z'], { encoding: 'buffer', maxBuffer: MAX_SAIDA_GIT });
  if (r.error) throw new ErroDeUso(`não consegui rodar o git: ${r.error.message}`);
  if (r.status !== 0) throw new ErroDeUso('git ls-files falhou: ' + r.stderr.toString('utf8').trim());
  return r.stdout.toString('utf8').split('\0').filter(conta).sort();
}

function ehArquivo(raiz, rel) {
  try {
    return fs.statSync(path.join(raiz, rel)).isFile();
  } catch {
    return false;
  }
}

function lerLinhas(raiz, rel) {
  let dados;
  try {
    dados = fs.readFileSync(path.join(raiz, rel));
  } catch (erro) {
    throw new ErroDeUso(`${rel}: listado pelo git, mas não consegui ler (${erro.code || erro.message})`);
  }
  return separarLinhas(decodificar(dados, rel));
}

function fimDaFuncao(linhas, inicio) {
  const indent = indentacao(linhas[inicio]);
  for (let k = inicio + 1; k < linhas.length; k++) {
    if (linhas[k].startsWith(indent + '}')) return k;
  }
  return null;
}

// Lista [nome, tamanho em linhas] das funções do arquivo. Função sem fechamento vira aviso e não é medida.
function funcoesDe(linhas, rel, avisos) {
  const achados = [];
  linhas.forEach((linha, i) => {
    if (!linha.endsWith('{')) return;
    let nome = null;
    const m = RE_FUNCAO.exec(linha);
    if (m) {
      if (m[1] === 'criar' && indentacao(linha) === '') return;
      nome = m[1];
    } else {
      const a = RE_FUNCAO_ATRIBUIDA.exec(linha);
      if (a) nome = a[1];
    }
    if (nome === null) return;
    const fim = fimDaFuncao(linhas, i);
    if (fim === null) {
      avisos.push(`aviso: ${rel}, linha ${i + 1}: função sem '}' com a mesma indentação; não foi medida`);
      return;
    }
    achados.push([nome, fim - i + 1]);
  });
  return achados;
}

// Devolve { tamanho: linhas do arquivo, funcoes: Map nome -> tamanho }. Nome repetido: vale o maior.
function medirTexto(linhas, rel, avisos) {
  const funcoes = new Map();
  for (const [nome, tamanho] of funcoesDe(linhas, rel, avisos)) {
    funcoes.set(nome, Math.max(funcoes.get(nome) || 0, tamanho));
  }
  return { tamanho: linhas.length, funcoes };
}

// Devolve Map chave -> { tipo: 'arquivo' | 'funcao', tamanho }, de tudo que conta.
// Arquivo listado pelo git e sumido do disco vira aviso e é ignorado.
function coletar(raiz, avisos = []) {
  const itens = new Map();
  for (const rel of arquivosDoGit(raiz)) {
    if (!ehArquivo(raiz, rel)) {
      avisos.push(`aviso: ${rel}: listado pelo git, mas não existe no disco; ignorado`);
      continue;
    }
    const { tamanho, funcoes } = medirTexto(lerLinhas(raiz, rel), rel, avisos);
    itens.set(rel, { tipo: 'arquivo', tamanho });
    for (const [nome, t] of funcoes) {
      itens.set(`${rel}::${nome}`, { tipo: 'funcao', tamanho: t });
    }
  }
  return itens;
}

function gitSaida(raiz, args) {
  const r = spawnSync('git', ['-C', raiz, ...args], { encoding: 'utf8', maxBuffer: MAX_SAIDA_GIT });
  if (r.error) throw new ErroDeUso(`não consegui rodar o git: ${r.error.message}`);
  if (r.status !== 0) return null;
  return r.stdout.trim() || null;
}

// Devolve [sha da base ou null, aviso que diz qual base vale].
function resolverBase(raiz, ref, semBase) {
  if (semBase) return [null, `aviso: ${semBase}; conferência absoluta`];
  if (ref !== null) {
    const sha = gitSaida(raiz, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]);
    if (sha === null) throw new ErroDeUso(`base não encontrada: ${ref}`);
    return [sha, `aviso: base de comparação: ${sha.slice(0, 12)} (${ref})`];
  }
  if (gitSaida(raiz, ['rev-parse', '--verify', '-q', 'origin/main^{commit}']) === null) {
    return [null, 'aviso: sem origin/main; conferência absoluta'];
  }
  const sha = gitSaida(raiz, ['merge-base', 'origin/main', 'HEAD']);
  if (sha === null) return [null, 'aviso: sem merge-base com origin/main; conferência absoluta'];
  return [sha, `aviso: base de comparação: ${sha.slice(0, 12)} (merge-base com origin/main)`];
}

// Conteúdo de rel na base, como Buffer; null só se o caminho não existe lá. Outra falha, ou saída acima de 64 MB, é erro.
function lerDaBase(raiz, sha, rel) {
  const r = spawnSync('git', ['-C', raiz, 'show', `${sha}:${rel}`],
    { maxBuffer: MAX_SAIDA_GIT, env: { ...process.env, LC_ALL: 'C' } }); // LC_ALL: a mensagem lida abaixo sai em inglês
  if (r.error) {
    const motivo = r.error.code === 'ENOBUFS' ? `a saída passou de ${MAX_SAIDA_GIT / (1024 * 1024)} MB` : r.error.message;
    throw new ErroDeUso(`não consegui ler ${rel} na base: ${motivo}`);
  }
  if (r.status !== 0) {
    const erro = r.stderr.toString('utf8').trim();
    if (/does not exist|exists on disk, but not in/.test(erro)) return null;
    throw new ErroDeUso(`não consegui ler ${rel} na base: ${erro}`);
  }
  return r.stdout;
}

// Medição do arquivo na base (ou null se não existe lá), em cache por caminho.
function medidoNaBase(raiz, sha, rel, cache) {
  if (!cache.has(rel)) {
    const dados = lerDaBase(raiz, sha, rel);
    cache.set(rel, dados === null ? null : medirTexto(separarLinhas(decodificar(dados, `${rel} na base`)), rel, []));
  }
  return cache.get(rel);
}

// Tamanho da chave na base, ou null se ela não existe lá.
function tamanhoNaBase(raiz, sha, chave, cache) {
  const sep = chave.indexOf('::');
  const rel = sep < 0 ? chave : chave.slice(0, sep);
  const medido = medidoNaBase(raiz, sha, rel, cache);
  if (medido === null) return null;
  if (sep < 0) return medido.tamanho;
  const tamanho = medido.funcoes.get(chave.slice(sep + 2));
  return tamanho === undefined ? null : tamanho;
}

// Devolve Map chave -> teto. Linha malformada, teto não numérico ou não positivo, chave repetida: erro com o número da linha.
function lerLista(caminho) {
  if (!fs.existsSync(caminho)) throw new ErroDeUso(`a lista ${LISTA} não existe; crie com --criar`);
  return lerListaTexto(decodificar(fs.readFileSync(caminho), LISTA), LISTA);
}

// Lê o texto de uma lista. rotulo aparece nas mensagens: a do disco, ou a da base.
function lerListaTexto(texto, rotulo) {
  const tetos = new Map();
  texto.split('\n').forEach((linha, indice) => {
    const numero = indice + 1;
    if (linha === '' || linha.startsWith('#')) return;
    const partes = linha.split('\t');
    if (partes.length !== 2 || partes[1] === '') {
      throw new ErroDeUso(`${rotulo}, linha ${numero}: linha malformada, esperado 'teto<TAB>chave'`);
    }
    const [tetoTexto, chave] = partes;
    if (!RE_NUMERO.test(tetoTexto)) {
      throw new ErroDeUso(`${rotulo}, linha ${numero}: teto malformado: '${tetoTexto}'`);
    }
    const teto = Number(tetoTexto);
    if (teto <= 0) throw new ErroDeUso(`${rotulo}, linha ${numero}: número não positivo: ${teto}`);
    if (tetos.has(chave)) throw new ErroDeUso(`${rotulo}, linha ${numero}: chave repetida: ${chave}`);
    tetos.set(chave, teto);
  });
  return tetos;
}

// Mesmo nome, sem contar a pasta: função com a mesma função, arquivo com o mesmo nome de arquivo.
function mesmoNome(a, b) {
  const fnA = a.includes('::');
  if (fnA !== b.includes('::')) return false;
  if (fnA) return a.slice(a.indexOf('::') + 2) === b.slice(b.indexOf('::') + 2);
  return path.posix.basename(a) === path.posix.basename(b);
}

// Compara a lista com a lista da base. Teto que subiu: aviso. Item novo: aviso, salvo troca de caminho
// (mesmo nome e teto igual ou menor que um item que saiu). Se a lista não existe na base, não diz nada.
function avisosDaListaNaBase(raiz, sha, tetos) {
  const dados = lerDaBase(raiz, sha, LISTA);
  if (dados === null) return [];
  const rotulo = `${LISTA} na base`;
  const antigos = lerListaTexto(decodificar(dados, rotulo), rotulo);
  const saiu = [...antigos.keys()].filter((chave) => !tetos.has(chave));
  const avisos = [];
  for (const [chave, teto] of tetos) {
    if (antigos.has(chave)) {
      const antes = antigos.get(chave);
      if (teto > antes) avisos.push(`aviso: ${chave}: teto subiu de ${antes} para ${teto}: precisa do ok do Felipe`);
      continue;
    }
    const troca = saiu.some((antiga) => mesmoNome(antiga, chave) && teto <= antigos.get(antiga));
    if (!troca) {
      avisos.push(
        `aviso: ${chave}: item novo na lista (teto ${teto}): só vale para o que mudou de lugar com o mesmo número; senão, precisa do ok do Felipe`,
      );
    }
  }
  return avisos;
}

function escreverLista(caminho, tetos) {
  const linhas = [...CABECALHO];
  for (const chave of [...tetos.keys()].sort()) linhas.push(`${tetos.get(chave)}\t${chave}`);
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  fs.writeFileSync(caminho, linhas.join('\n') + '\n', 'utf8');
}

// Devolve { erros, avisos, conferidos, naLista }. base: REF ou null; semBase: motivo para conferir sem base.
function conferir(raiz, base = null, semBase = null) {
  const avisos = [];
  const itens = coletar(raiz, avisos);
  const tetos = lerLista(path.join(raiz, LISTA));
  const [sha, avisoDaBase] = resolverBase(raiz, base, semBase);
  avisos.unshift(avisoDaBase);
  const cache = new Map();
  const erros = [];
  const jaEstavaAcima = (antes, tamanho) => antes !== null && antes >= tamanho;
  for (const chave of [...itens.keys()].sort()) {
    const { tipo, tamanho } = itens.get(chave);
    const limite = limiteDe(tipo);
    if (tamanho <= limite) continue;
    const antes = sha !== null ? tamanhoNaBase(raiz, sha, chave, cache) : null;
    if (!tetos.has(chave)) {
      if (jaEstavaAcima(antes, tamanho)) {
        avisos.push(`aviso: ${chave}: já estava acima do teto antes deste ramo (${antes} na base, ${tamanho} agora)`);
      } else {
        erros.push(`erro: ${chave}: tamanho ${tamanho}, passou ${tamanho - limite} do limite de ${limite} (fora da lista)`);
      }
    } else if (tamanho > tetos.get(chave)) {
      const teto = tetos.get(chave);
      if (jaEstavaAcima(antes, tamanho)) {
        avisos.push(`aviso: ${chave}: já estava acima do teto antes deste ramo (${antes} na base, ${tamanho} agora)`);
      } else if (antes !== null) {
        erros.push(`erro: ${chave}: ${antes} na base, ${tamanho} agora, teto ${teto}, passou ${tamanho - teto} do teto`);
      } else {
        erros.push(`erro: ${chave}: tamanho ${tamanho}, teto ${teto}, passou ${tamanho - teto} do teto`);
      }
    }
  }
  if (sha !== null) avisos.push(...avisosDaListaNaBase(raiz, sha, tetos));
  for (const chave of [...tetos.keys()].sort()) {
    const teto = tetos.get(chave);
    if (!itens.has(chave)) {
      avisos.push(`aviso: ${chave}: não existe mais; tire da lista`);
      continue;
    }
    const { tipo, tamanho } = itens.get(chave);
    const limite = limiteDe(tipo);
    if (tamanho <= limite) {
      avisos.push(`aviso: ${chave}: já cabe no limite (${tamanho} <= ${limite}); tire da lista`);
    } else if (teto > tetoDe(tamanho)) {
      avisos.push(`aviso: ${chave}: encolheu (teto ${teto}, tamanho ${tamanho}); aperte com --apertar ${chave}`);
    }
  }
  if (gitSaida(raiz, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']) !== null) {
    erros.push('Há uma junção sem commit: faça o commit dela antes de conferir.');
  }
  return { erros, avisos, conferidos: itens.size, naLista: tetos.size };
}

function acaoConferir(raiz, base, soAvisar, semBase) {
  const { erros, avisos, conferidos, naLista } = conferir(raiz, base, semBase);
  for (const aviso of avisos) console.error(aviso);
  if (erros.length) {
    for (const erro of erros) console.error(erro);
    console.error(ORIENTACAO);
    if (soAvisar) {
      console.error('Modo --so-avisar: saída 0 mesmo com os erros acima.');
      return 0;
    }
    return 1;
  }
  console.log(`Passou: ${conferidos} itens conferidos, ${naLista} na lista.`);
  return 0;
}

// chaves vazio: aperta todas. Chave que não está na lista é erro; só as chaves dadas mudam.
function acaoApertar(raiz, chaves) {
  const caminho = path.join(raiz, LISTA);
  const tetos = lerLista(caminho);
  for (const chave of chaves) {
    if (!tetos.has(chave)) throw new ErroDeUso(`${chave} não está na lista`);
  }
  const escolhidas = new Set(chaves.length ? chaves : [...tetos.keys()]);
  const avisos = [];
  const itens = coletar(raiz, avisos);
  for (const aviso of avisos) console.error(aviso);
  const novos = new Map();
  let tirados = 0;
  for (const [chave, teto] of tetos) {
    if (!escolhidas.has(chave)) {
      novos.set(chave, teto);
      continue;
    }
    if (!itens.has(chave)) {
      tirados++;
      continue;
    }
    const { tipo, tamanho } = itens.get(chave);
    if (tamanho <= limiteDe(tipo)) {
      tirados++;
      continue;
    }
    novos.set(chave, Math.min(teto, tetoDe(tamanho)));
  }
  escreverLista(caminho, novos);
  console.log(`Lista apertada: ${novos.size} itens, ${tirados} tirados.`);
  return 0;
}

function acaoCriar(raiz) {
  const caminho = path.join(raiz, LISTA);
  if (fs.existsSync(caminho)) throw new ErroDeUso(`${LISTA} já existe; --criar não sobrescreve`);
  const avisos = [];
  const itens = coletar(raiz, avisos);
  for (const aviso of avisos) console.error(aviso);
  const tetos = new Map();
  for (const [chave, { tipo, tamanho }] of itens) {
    if (tamanho > limiteDe(tipo)) tetos.set(chave, tetoDe(tamanho));
  }
  escreverLista(caminho, tetos);
  console.log(`Lista criada: ${tetos.size} itens em ${LISTA}.`);
  return 0;
}

// Lê os argumentos (sem 'node' e o nome do arquivo). Opção desconhecida ou mal usada: ErroDeArgumentos.
function lerArgumentos(argv) {
  const a = { criar: false, apertar: null, base: null, soAvisar: false, ajuda: false };
  let chaves = null;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--criar') {
      a.criar = true;
      chaves = null;
    } else if (t === '--apertar') {
      a.apertar = [];
      chaves = a.apertar;
    } else if (t === '--so-avisar') {
      a.soAvisar = true;
      chaves = null;
    } else if (t === '--base') {
      const valor = argv[i + 1];
      if (valor === undefined || valor.startsWith('-')) throw new ErroDeArgumentos('--base pede a referência');
      a.base = valor;
      i++;
      chaves = null;
    } else if (t === '--help' || t === '-h') {
      a.ajuda = true;
    } else if (chaves !== null && !t.startsWith('-')) {
      chaves.push(t);
    } else {
      throw new ErroDeArgumentos(`opção desconhecida: ${t}`);
    }
  }
  if (a.criar && a.apertar !== null) throw new ErroDeArgumentos('--criar e --apertar não combinam');
  return a;
}

// argv sem o 'node' e o nome do arquivo. opcoes.semBase: motivo para conferir sem base (uso interno do teste).
// Devolve o código de saída.
function principal(argv, raiz = RAIZ, opcoes = {}) {
  let a;
  try {
    a = lerArgumentos(argv);
  } catch (erro) {
    if (erro instanceof ErroDeArgumentos) {
      console.error(`erro de uso: ${erro.message}`);
      console.error(USO);
      return 2;
    }
    throw erro;
  }
  if (a.ajuda) {
    console.log(USO);
    return 0;
  }
  try {
    if (a.criar || a.apertar !== null) {
      if (a.base !== null || a.soAvisar) throw new ErroDeUso('--base e --so-avisar só valem para conferir');
      if (a.criar) return acaoCriar(raiz);
      return acaoApertar(raiz, a.apertar);
    }
    return acaoConferir(raiz, a.base, a.soAvisar, opcoes.semBase || null);
  } catch (erro) {
    if (erro instanceof ErroDeUso) {
      console.error(`erro: ${erro.message}`);
      return 1;
    }
    throw erro;
  }
}

if (require.main === module) {
  process.exitCode = principal(process.argv.slice(2));
}

module.exports = {
  RAIZ,
  LISTA,
  LIMITE_ARQUIVO,
  LIMITE_FUNCAO,
  ErroDeUso,
  tetoDe,
  coletar,
  conferir,
  lerLista,
  escreverLista,
  principal,
};
