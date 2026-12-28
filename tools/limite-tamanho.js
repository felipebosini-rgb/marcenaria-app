#!/usr/bin/env node
// Limite de tamanho de arquivo e de função em servidor/, nuvem/ e web/ (contrato 6).
// Arquivo com mais de 800 linhas e função com mais de 200 linhas precisam estar em
// tools/limites-tamanho.txt, com um teto. O teto só pode descer.
//
// Conta: arquivos do git com .js, .ts ou .html. Fora: *.test.js, *.test.ts, pastas test/ e tests/,
// e servidor/novidades-sistema-lista.js (texto para o usuário, cresce por natureza).
// Função: linha que termina em '{' e começa por 'function nome(' ou 'const|let|var nome = ... => {',
// até a primeira linha seguinte com a mesma indentação que começa com '}'.
// Não conta a função 'criar' na coluna 0: é a fábrica que embrulha o arquivo inteiro.
//
// Uso:
//   node tools/limite-tamanho.js             confere (saída 1 se falhar)
//   node tools/limite-tamanho.js --apertar   baixa tetos e tira o que já coube
//   node tools/limite-tamanho.js --criar     cria a lista (recusa se já existe)
//
// Só módulos nativos. Funciona de qualquer pasta: a raiz é a do próprio arquivo.
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..');
const LIMITE_ARQUIVO = 800;
const LIMITE_FUNCAO = 200;
const FOLGA_PERCENTUAL = 5;
const LISTA = 'tools/limites-tamanho.txt';
const PASTAS_CONTADAS = ['servidor/', 'nuvem/', 'web/'];
const EXTENSOES_CONTADAS = ['.js', '.ts', '.html'];
const ARQUIVO_FORA = 'servidor/novidades-sistema-lista.js';
const PASTAS_DE_TESTE = ['test', 'tests'];

const CABECALHO = [
  '# Arquivos e funções acima do limite de tamanho (contrato 6).',
  `# Limites: arquivo ${LIMITE_ARQUIVO} linhas, função ${LIMITE_FUNCAO} linhas. Cada linha: teto<TAB>chave.`,
  '# Chave de arquivo: caminho. Chave de função: caminho::nome.',
  '# O teto só desce: --apertar baixa o que diminuiu e tira o que já coube.',
  '# Não suba um teto sem o ok do Felipe.',
];

const ORIENTACAO =
  'Mova código para um arquivo próprio, sem mudar comportamento. ' +
  'Não suba o número: isso precisa do ok do Felipe. ' +
  'Moveu a função ou o arquivo inteiro? Troque o caminho na lista, com o mesmo número.';

const USO = 'uso: node tools/limite-tamanho.js [--apertar | --criar]';

// function nome( ou export/async function nome( ou function* nome(
const RE_FUNCAO = /^\s*(?:export\s+)?(?:async\s+)?function\s*\*?\s*(\w+)\s*\(/;
// const|let|var nome = ... => {   ou   const nome = function ... {
const RE_FUNCAO_ATRIBUIDA = /^\s*(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=.*(?:=>|function\b.*)\s*\{$/;
const RE_NUMERO = /^-?[0-9]+$/;

class ErroDeUso extends Error {}

function limiteDe(tipo) {
  return tipo === 'arquivo' ? LIMITE_ARQUIVO : LIMITE_FUNCAO;
}

// Tamanho mais 5%, arredondado para cima: 4000 vira 4200, 201 vira 212.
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
  const r = spawnSync('git', ['-C', raiz, 'ls-files', '-z'], { encoding: 'buffer' });
  if (r.error) throw new ErroDeUso(`não consegui rodar o git: ${r.error.message}`);
  if (r.status !== 0) throw new ErroDeUso('git ls-files falhou: ' + r.stderr.toString('utf8').trim());
  return r.stdout.toString('utf8').split('\0').filter(conta).sort();
}

function lerLinhas(raiz, rel) {
  let dados;
  try {
    dados = fs.readFileSync(path.join(raiz, rel));
  } catch (erro) {
    throw new ErroDeUso(`${rel}: listado pelo git, mas não consegui ler (${erro.code || erro.message})`);
  }
  const linhas = decodificar(dados, rel).split('\n');
  if (linhas[linhas.length - 1] === '') linhas.pop();
  return linhas;
}

function fimDaFuncao(linhas, inicio, rel) {
  const indent = indentacao(linhas[inicio]);
  for (let k = inicio + 1; k < linhas.length; k++) {
    if (linhas[k].startsWith(indent + '}')) return k;
  }
  throw new ErroDeUso(`${rel}: função da linha ${inicio + 1} sem '}' com a mesma indentação`);
}

// Lista [nome, tamanho em linhas] das funções do arquivo. Repetido no mesmo arquivo: a Map guarda o maior.
function funcoesDe(linhas, rel) {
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
    achados.push([nome, fimDaFuncao(linhas, i, rel) - i + 1]);
  });
  return achados;
}

// Devolve Map chave -> { tipo: 'arquivo' | 'funcao', tamanho }, de tudo que conta.
function coletar(raiz) {
  const itens = new Map();
  for (const rel of arquivosDoGit(raiz)) {
    const linhas = lerLinhas(raiz, rel);
    itens.set(rel, { tipo: 'arquivo', tamanho: linhas.length });
    for (const [nome, tamanho] of funcoesDe(linhas, rel)) {
      const chave = `${rel}::${nome}`;
      const atual = itens.has(chave) ? itens.get(chave).tamanho : 0;
      itens.set(chave, { tipo: 'funcao', tamanho: Math.max(atual, tamanho) });
    }
  }
  return itens;
}

// Devolve Map chave -> teto. Linha malformada, teto não numérico ou não positivo, chave repetida: erro com o número da linha.
function lerLista(caminho) {
  if (!fs.existsSync(caminho)) throw new ErroDeUso(`a lista ${LISTA} não existe; crie com --criar`);
  const texto = decodificar(fs.readFileSync(caminho), LISTA);
  const tetos = new Map();
  texto.split('\n').forEach((linha, indice) => {
    const numero = indice + 1;
    if (linha === '' || linha.startsWith('#')) return;
    const partes = linha.split('\t');
    if (partes.length !== 2 || partes[1] === '') {
      throw new ErroDeUso(`${LISTA}, linha ${numero}: linha malformada, esperado 'teto<TAB>chave'`);
    }
    const [tetoTexto, chave] = partes;
    if (!RE_NUMERO.test(tetoTexto)) {
      throw new ErroDeUso(`${LISTA}, linha ${numero}: teto malformado: '${tetoTexto}'`);
    }
    const teto = Number(tetoTexto);
    if (teto <= 0) throw new ErroDeUso(`${LISTA}, linha ${numero}: número não positivo: ${teto}`);
    if (tetos.has(chave)) throw new ErroDeUso(`${LISTA}, linha ${numero}: chave repetida: ${chave}`);
    tetos.set(chave, teto);
  });
  return tetos;
}

function escreverLista(caminho, tetos) {
  const linhas = [...CABECALHO];
  for (const chave of [...tetos.keys()].sort()) linhas.push(`${tetos.get(chave)}\t${chave}`);
  fs.mkdirSync(path.dirname(caminho), { recursive: true });
  fs.writeFileSync(caminho, linhas.join('\n') + '\n', 'utf8');
}

// Devolve { erros, avisos, conferidos, naLista }.
function conferir(raiz) {
  const itens = coletar(raiz);
  const tetos = lerLista(path.join(raiz, LISTA));
  const erros = [];
  const avisos = [];
  for (const chave of [...itens.keys()].sort()) {
    const { tipo, tamanho } = itens.get(chave);
    const limite = limiteDe(tipo);
    if (tamanho <= limite) continue;
    if (!tetos.has(chave)) {
      erros.push(`erro: ${chave}: tamanho ${tamanho}, teto ${limite} (fora da lista)`);
    } else if (tamanho > tetos.get(chave)) {
      erros.push(`erro: ${chave}: tamanho ${tamanho}, teto ${tetos.get(chave)}`);
    }
  }
  for (const chave of [...tetos.keys()].sort()) {
    if (!itens.has(chave)) {
      avisos.push(`aviso: ${chave}: não existe mais; tire da lista`);
      continue;
    }
    const { tipo, tamanho } = itens.get(chave);
    if (tamanho <= limiteDe(tipo)) {
      avisos.push(`aviso: ${chave}: já cabe no limite (${tamanho} <= ${limiteDe(tipo)}); tire da lista`);
    }
  }
  return { erros, avisos, conferidos: itens.size, naLista: tetos.size };
}

function acaoConferir(raiz) {
  const { erros, avisos, conferidos, naLista } = conferir(raiz);
  for (const aviso of avisos) console.error(aviso);
  if (erros.length) {
    for (const erro of erros) console.error(erro);
    console.error(ORIENTACAO);
    return 1;
  }
  console.log(`Passou: ${conferidos} itens conferidos, ${naLista} na lista.`);
  return 0;
}

function acaoApertar(raiz) {
  const caminho = path.join(raiz, LISTA);
  const tetos = lerLista(caminho);
  const itens = coletar(raiz);
  const novos = new Map();
  let tirados = 0;
  for (const [chave, teto] of tetos) {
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
  const tetos = new Map();
  for (const [chave, { tipo, tamanho }] of coletar(raiz)) {
    if (tamanho > limiteDe(tipo)) tetos.set(chave, tetoDe(tamanho));
  }
  escreverLista(caminho, tetos);
  console.log(`Lista criada: ${tetos.size} itens em ${LISTA}.`);
  return 0;
}

// argv sem o 'node' e o nome do arquivo. Devolve o código de saída.
function principal(argv, raiz = RAIZ) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USO);
    return 0;
  }
  const desconhecidos = argv.filter((a) => a !== '--apertar' && a !== '--criar');
  const apertar = argv.includes('--apertar');
  const criar = argv.includes('--criar');
  if (desconhecidos.length || (apertar && criar)) {
    console.error(USO);
    return 2;
  }
  try {
    if (criar) return acaoCriar(raiz);
    if (apertar) return acaoApertar(raiz);
    return acaoConferir(raiz);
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
