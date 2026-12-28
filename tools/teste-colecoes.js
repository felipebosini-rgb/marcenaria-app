// Coleções (contrato 5): toda coleção do servidor diz quem pode vê-la, e as listas do servidor, do shim e da demonstração
// conferem entre si. Sem servidor e sem Playwright. Lê COLS e SO_SERVIDOR de servidor/server.js, COLS de web/shim.js e de
// web/demo-shim.js, o objeto cache inicial de web/shim.js, e a regra de cada coleção em servidor/vista.js.
// Uso: node tools/teste-colecoes.js
'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const temChave = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
const repetidos = (l) => l.filter((c, i) => l.indexOf(c) !== i);
const dif = (a, b) => a.filter((x) => !b.includes(x));

// lista de strings de `var|const|let NOME = [ ... ];` (a declaração pode ocupar várias linhas); null se não achar
function lista(texto, nome) {
  const m = texto.match(new RegExp('(?:var|const|let)\\s+' + nome + '\\s*=\\s*(\\[[\\s\\S]*?\\])\\s*;'));
  if (!m) return null;
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}
// corpo do objeto `cache: { ... }` dentro de `var st = { ... }` do shim; null se não achar
function corpoCacheDoShim(texto) {
  const i = texto.indexOf('var st = {');
  if (i < 0) return null;
  const a = texto.indexOf('cache: {', i);
  if (a < 0) return null;
  const p = texto.indexOf('{', a);
  let prof = 0;
  for (let k = p; k < texto.length; k++) {
    if (texto[k] === '{') prof++;
    else if (texto[k] === '}') { prof--; if (prof === 0) return texto.slice(p + 1, k); }
  }
  return null;
}

// coleções que não vão à tela do shim, com o motivo
const SEM_TELA = {
  chavesOp: 'chave de operação guardada pelo servidor; nunca vai à tela',
  novidadesVistas: 'até qual novidade cada pessoa viu; só o servidor usa',
};
// coleções do shim que a demonstração não tem, com o motivo
const FALTAM_NO_DEMO = {
  contatosWhatsapp: 'a demonstração não tem WhatsApp',
  conversas: 'a demonstração não tem WhatsApp',
  solicitacoes: 'a demonstração não tem WhatsApp',
  aprovacoes: 'a demonstração não tem WhatsApp',
};

const serverTxt = ler('servidor/server.js');
const shimTxt = ler('web/shim.js');
const demoTxt = ler('web/demo-shim.js');
const COLS = lista(serverTxt, 'COLS');
const SO = lista(serverTxt, 'SO_SERVIDOR');
const COLS_SHIM = lista(shimTxt, 'COLS');
const COLS_DEMO = lista(demoTxt, 'COLS');
const corpoCache = corpoCacheDoShim(shimTxt);

// sem a declaração não há o que conferir: é falha, nunca "nada a conferir"
const declaracoes = {
  'COLS em servidor/server.js': COLS,
  'SO_SERVIDOR em servidor/server.js': SO,
  'COLS em web/shim.js': COLS_SHIM,
  'COLS em web/demo-shim.js': COLS_DEMO,
  'objeto cache de st em web/shim.js': corpoCache,
};
for (const [nome, achou] of Object.entries(declaracoes)) {
  confere('declaração achada: ' + nome, achou !== null && achou !== undefined, 'não achei a declaração no texto do arquivo');
}
if (falhas.length) {
  console.error('\n' + falhas.length + ' teste(s) falharam (declaração não achada: o teste não confere nada sem ela).');
  process.exit(1);
}
const CACHE_SHIM = [...corpoCache.matchAll(/(\w+)\s*:\s*\{\s*\}/g)].map((m) => m[1]);

// ---------- listas sem repetição ----------
for (const [nome, l] of [['COLS do servidor', COLS], ['SO_SERVIDOR', SO], ['COLS do shim', COLS_SHIM], ['COLS da demonstração', COLS_DEMO], ['cache de st no shim', CACHE_SHIM]]) {
  const r = repetidos(l);
  confere('nenhuma coleção repetida em ' + nome, r.length === 0, 'repetida: ' + r.join(', '));
}

// ---------- SO_SERVIDOR dentro de COLS ----------
const soFora = dif(SO, COLS);
confere('toda coleção de SO_SERVIDOR está em COLS', soFora.length === 0, 'fora de COLS: ' + soFora.join(', '));

// ---------- servidor e shim ----------
const { criar } = require(path.join(RAIZ, 'servidor/vista.js'));
const { REGRAS } = criar(() => ({}), undefined);
const semRegra = COLS.filter((c) => !temChave(REGRAS, c));
confere('toda coleção de COLS do servidor tem regra própria em servidor/vista.js', semRegra.length === 0,
  'sem regra: ' + semRegra.join(', ') + '. Escreva em servidor/vista.js quem pode ver, mesmo que sejam todos (ex.: nome: () => true).');

const doShimNoServidor = dif(COLS_SHIM, COLS);
confere('toda coleção do shim está no servidor', doShimNoServidor.length === 0, 'só no shim: ' + doShimNoServidor.join(', '));

const doServidorSemShim = dif(COLS, COLS_SHIM);
const semShimSemMotivo = doServidorSemShim.filter((c) => !temChave(SEM_TELA, c));
const motivoSobrando = Object.keys(SEM_TELA).filter((c) => !doServidorSemShim.includes(c));
confere('toda coleção do servidor está no shim, menos as que nunca vão à tela (com motivo no teste)',
  semShimSemMotivo.length === 0 && motivoSobrando.length === 0,
  'sem tela e sem motivo: ' + semShimSemMotivo.join(', ') + ' | motivo sem coleção sem tela: ' + motivoSobrando.join(', '));

// ---------- shim e demonstração ----------
const doDemoNoShim = dif(COLS_DEMO, COLS_SHIM);
confere('toda coleção da demonstração está no shim', doDemoNoShim.length === 0, 'só na demonstração: ' + doDemoNoShim.join(', '));

const doShimSemDemo = dif(COLS_SHIM, COLS_DEMO);
const demoSemMotivo = doShimSemDemo.filter((c) => !temChave(FALTAM_NO_DEMO, c));
const demoMotivoSobrando = Object.keys(FALTAM_NO_DEMO).filter((c) => !doShimSemDemo.includes(c));
confere('as coleções que faltam na demonstração são exatamente as listadas (com motivo)',
  demoSemMotivo.length === 0 && demoMotivoSobrando.length === 0,
  'faltam sem motivo: ' + demoSemMotivo.join(', ') + ' | motivo sem falta: ' + demoMotivoSobrando.join(', '));

// ---------- cache inicial do shim ----------
const cacheSemCol = dif(CACHE_SHIM, COLS_SHIM);
const colSemCache = dif(COLS_SHIM, CACHE_SHIM);
confere('o objeto cache inicial de st no shim tem as mesmas coleções da lista COLS dele',
  cacheSemCol.length === 0 && colSemCache.length === 0,
  'só no cache: ' + cacheSemCol.join(', ') + ' | só em COLS: ' + colSemCache.join(', '));

// ---------- comportamento com criar() ----------
try {
const acesso = require(path.join(RAIZ, 'servidor/acesso.js'));
const tudo = new Set(acesso.PERMISSOES);
const nenhuma = new Set();
const SEIS = ['clientes', 'ocorrencias', 'config', 'materiais', 'notasFiscais', 'compromissos'];

const db = {};
for (const c of COLS) db[c] = { doc1: { v: 1, nome: 'inventado' } };
db.colecaoNova = { a1: { v: 1, nome: 'inventado' } };
db.constructor = { a1: { v: 1, nome: 'inventado' } };

{
  const v = criar(() => db, () => true);
  const vc = v.vistaCols(tudo, db);
  confere('coleção inventada (colecaoNova) não aparece em vistaCols, mesmo com todas as permissões',
    !temChave(vc, 'colecaoNova'), 'apareceu em vistaCols');
  confere('coleção "constructor" não aparece em vistaCols, mesmo com todas as permissões',
    !temChave(vc, 'constructor'), 'apareceu em vistaCols');
  const opColecao = v.opVista(tudo, { seq: 1, coll: 'colecaoNova', id: 'a1', doc: { v: 1 } });
  confere('coleção inventada não aparece em opVista, mesmo com todas as permissões', opColecao === null, JSON.stringify(opColecao));
  const opExclusao = v.opVista(tudo, { seq: 2, coll: 'colecaoNova', id: 'a1', doc: null });
  confere('exclusão de coleção inventada não aparece em opVista (doc: null)', opExclusao === null, JSON.stringify(opExclusao));
  const opConstructor = v.opVista(tudo, { seq: 3, coll: 'constructor', id: 'a1', doc: null });
  confere('exclusão em "constructor" não aparece em opVista (doc: null)', opConstructor === null, JSON.stringify(opConstructor));
}

for (const [modo, modulo] of [['modulo ausente', undefined], ['modulo que nega tudo', () => false]]) {
  const v = criar(() => db, modulo);
  const vc = v.vistaCols(nenhuma, db);
  for (const c of SEIS) {
    const inteira = temChave(vc, c) && vc[c] === db[c];
    const op = { seq: 4, coll: c, id: 'doc1', doc: db[c].doc1 };
    confere(`${c} aparece inteira e sem cópia para perfil sem permissão (${modo})`, inteira && v.opVista(nenhuma, op) === op,
      'vistaCols: ' + (temChave(vc, c) ? 'presente, cópia ' + (vc[c] !== db[c]) : 'ausente'));
  }
}
} catch (e) {
  confere('comportamento de criar() roda sem erro', false, e.stack || e);
}

if (falhas.length) {
  console.error('\n' + falhas.length + ' teste(s) falharam.');
  process.exit(1);
}
console.log('\nColeções OK.');
process.exit(0);
