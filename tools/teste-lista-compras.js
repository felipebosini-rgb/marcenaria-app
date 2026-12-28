// Lista de compras, parte A (web/index.html, entre /*@@LISTA-INICIO@@ e /*@@LISTA-FIM@@*/): a conta sobre o documento de
// verdade (calcular + montar de servidor/custo-previsto.js) e sobre a versão sem dinheiro (semDinheiro). Sem navegador e
// sem rede. Uso: node tools/teste-lista-compras.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { calcular, sanear, montar, semDinheiro } = require('../servidor/custo-previsto');

const RAIZ = path.join(__dirname, '..');
const html = require('../servidor/tela').ler(path.join(RAIZ, 'web', 'index.html'));
const ini = html.indexOf('/*@@LISTA-INICIO@@'), fim = html.indexOf('/*@@LISTA-FIM@@*/');
if (ini < 0 || fim < ini) { console.error('FALHOU: marcadores da lista não achados em web/index.html'); process.exit(1); }

// helpers que a lista reaproveita e que ficam fora do bloco: cada um é lido da própria linha do web/index.html
const TRECHOS = [
  /^var UNIDADES=\{.*\};$/m,
  /^function normaliza\(t\)\{.*\}$/m,
  /^function n2\(v,c\)\{.*\}$/m,
  /^function trocaUnPl\(un,q\)\{.*\}$/m,
  /^function precoTxt\(v\)\{.*\}$/m,
  /^var esc=function\(s\)\{.*\};$/m,
  /^var brl=.*;$/m,
  /^var money=function\(v\)\{.*\};$/m,
];
const ctx = {};
vm.createContext(ctx);
for (const re of TRECHOS) {
  const m = re.exec(html);
  if (!m) { console.error('FALHOU: helper ' + re + ' não achado em web/index.html'); process.exit(1); }
  vm.runInContext(m[0], ctx);
}
vm.runInContext(html.slice(ini, fim), ctx);
const { listaCompras, listaTexto, listaQtdTxt } = ctx;

// função inteira de web/index.html (a tela): do "function nome(" até o "}" que fecha na coluna 0, ou a linha de uma só
function funcao(nome) {
  const linhas = html.split('\n');
  const i = linhas.findIndex((l) => l.startsWith('function ' + nome + '('));
  if (i < 0) { console.error('FALHOU: função ' + nome + ' não achada em web/index.html'); process.exit(1); }
  let j = i;
  while (j < linhas.length && linhas[j] !== '}' && !(j === i && linhas[j].endsWith('}'))) j++;
  return linhas.slice(i, j + 1).join('\n');
}
// estado mínimo para as funções da tela que a conta não usa: S, o projeto, a permissão, o aviso e o redesenho
ctx.avisos = [];
ctx.redesenhos = 0;
vm.runInContext([
  'var S={projetos:[],custosPrevistos:[],lista:null};',
  'var projById=function(id){return S.projetos.find(function(p){return p.id===id})};',
  'var temPerm=function(){return true};',
  'var toast=function(m,erro){avisos.push([m,!!erro])};',
  'var $=function(){return null};',
  'var listaRedesenha=function(){redesenhos++};',
  // o cadastro de clientes (nomeCliente, da folha): um cliente só, o do projeto-base
  'var D={get:function(id){return id==="c1"?{c:{nome:"Maria Souza"}}:null}};',
].join('\n'), ctx);
for (const nome of ['previstosDo', 'previstoAtual', 'previstoDoId', 'listaGuardaDoc', 'listaDados', 'listaSemPrevisto', 'listaPodeRefazer', 'listaAtualiza', 'listaTotTxt', 'listaMatHTML', 'listaTabelaHTML', 'custoRascunho', 'listaNotas', 'listaFolhaHTML', 'nomeCliente', 'custoQuandoTxt', 'pad']) {
  vm.runInContext(funcao(nome), ctx);
}

// objetos de dentro do contexto têm outro protótipo: as comparações passam por JSON
const H = (x) => JSON.parse(JSON.stringify(x));
const todas = (L) => [].concat(...Array.from(L.grupos, (g) => g.linhas));
const achar = (L, id) => todas(L).find((l) => l.materialId === id);
const nomes = (L) => Array.from(L.grupos, (g) => g.nome);
const pares = (x, acc = []) => {
  if (x && typeof x === 'object') for (const k of Object.keys(x)) { acc.push([k, x[k]]); pares(x[k], acc); }
  return acc;
};

const HOJE = '2026-12-23', AGORA = '2026-12-23T12:00:00.000Z', ID1 = 'cp0123456789abcdef';
const MATS = () => ({
  mdf: { id: 'mdf', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850, precoOrigem: 'manual', precoEm: '2026-11-02', fornecedor: 'Madeireira X', historico: [] },
  fita: { id: 'fita', nome: 'Fita de borda', unidade: 'm', preco: 0.84 },
  dob: { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 8.9, fornecedor: '  ferragens  SUL ' },
  par: { id: 'par', nome: 'Puxador Inox', unidade: 'un', preco: 12.5, fornecedor: 'Ferragens Sul' },
  // unidade do cadastro que não bate com a medida do desenho (fita em "un"), e matéria-prima em m² e em kg
  fb: { id: 'fb', nome: 'Fita Branca', unidade: 'un', preco: 2, fornecedor: 'Madeireira X' },
  pl: { id: 'pl', nome: 'Painel Laminado', unidade: 'm2', preco: 100, fornecedor: 'Madeireira X' },
  cola: { id: 'cola', nome: 'Cola PVA', unidade: 'kg', preco: 30, fornecedor: 'Madeireira X' },
  selante: { id: 'selante', nome: 'Selante', unidade: 'kg', preco: 20, fornecedor: 'Madeireira X' },
});
// projeto-base: MDF 25,5 m² com perda 15% (6 chapas), fita 109,1 m com folga 10% (120 m), 40 dobradiças
const PROJETO = () => ({
  perda: 15, folga: 10, horas: { producao: 20, montagem: 0, valorHora: 45 }, itens: [
    { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, metros: 0, pecas: 20 } },
    { desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { area: 0, metros: 109.1, pecas: 0 } },
    { desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 40 } },
  ],
});
// o documento do previsto: o mesmo caminho do servidor (calcular + montar), sem disco
function docDe(p, materiais) {
  const calc = calcular(sanear(p), materiais || MATS(), 45, HOJE);
  const m = montar({ calc, projeto: { valor: 5000 }, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null });
  return m.ops[0].data;
}

let falhas = 0, passou = 0;
const ok = (nome, fn) => {
  try { fn(); passou++; console.log('PASSOU ' + nome); }
  catch (e) { falhas++; console.log('FALHOU ' + nome + ' → ' + e.message); }
};

ok('grupos por fornecedor: ordem alfabética, primeira grafia, "Sem fornecedor conhecido" por último', () => {
  const doc = docDe(PROJETO());
  const L = listaCompras(doc);
  assert.deepStrictEqual(nomes(L), ['ferragens SUL', 'Madeireira X', 'Sem fornecedor conhecido']);
  assert.deepStrictEqual(H(listaCompras(doc, 'fornecedor')), H(L), 'o padrão é fornecedor');
});

ok('grupos por tipo: Chapas e madeiras, Fitas de borda, Ferragens, sem grupo vazio', () => {
  const L = listaCompras(docDe(PROJETO()), 'tipo');
  assert.deepStrictEqual(nomes(L), ['Chapas e madeiras', 'Fitas de borda', 'Ferragens']);
});

ok('quantidades: 6 chapas com o tamanho da chapa, 120 metros de fita, 40 unidades', () => {
  const L = listaCompras(docDe(PROJETO()));
  const chapa = achar(L, 'mdf');
  assert.strictEqual(chapa.qtd, 6);
  assert.strictEqual(listaQtdTxt(chapa), '6 chapas');
  assert.deepStrictEqual(H(chapa.chapa), { comprimento: 2750, largura: 1850 });
  assert.strictEqual(chapa.semChapa, false);
  assert.strictEqual(listaQtdTxt(achar(L, 'fita')), '120 metros');
  assert.strictEqual(listaQtdTxt(achar(L, 'dob')), '40 unidades');
});

ok('singular e unidades: 1 unidade, 1 chapa, 2,5 m²', () => {
  assert.strictEqual(listaQtdTxt({ un: 'un', qtd: 1 }), '1 unidade');
  assert.strictEqual(listaQtdTxt({ un: 'chapa', qtd: 1 }), '1 chapa');
  assert.strictEqual(listaQtdTxt({ un: 'm2', qtd: 2.5 }), '2,5 m²');
});

ok('duas linhas do desenho com a mesma matéria-prima viram uma com a soma e chapaSomada', () => {
  const p = PROJETO();
  p.itens = [
    { desc: 'Tampo MDF 18', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 12.75, metros: 0, pecas: 0 } },
    { desc: 'Lateral MDF 18', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 12.75, metros: 0, pecas: 0 } },
  ];
  const doc = docDe(p);
  const L = listaCompras(doc);
  const ls = todas(L);
  assert.strictEqual(ls.length, 1, 'uma linha só');
  assert.strictEqual(ls[0].qtd, 6);
  assert.strictEqual(ls[0].somada, true);
  assert.strictEqual(L.chapaSomada, true);
  assert.deepStrictEqual(H(ls[0].nomesDesenho), ['Tampo MDF 18', 'Lateral MDF 18']);
  assert.strictEqual(listaQtdTxt(ls[0]), '6 chapas');
  assert.strictEqual(doc.itens.reduce((s, x) => s + x.qtd, 0), 6, 'a soma confere com os itens');
  assert.strictEqual(ls[0].total, 1908);
});

ok('sem matéria-prima: grupo próprio no fim, com a medida bruta de base; tipo: também no fim', () => {
  const p = PROJETO();
  p.itens = p.itens.slice(0, 1).concat([
    { desc: 'Painel de fundo', origem: 'ocl', tipo: 'chapa', base: { area: 8.25, metros: 0, pecas: 0 } },
    { desc: 'Travessa', origem: 'ocl', tipo: 'madeira', base: { area: 1.2, metros: 12.5, pecas: 0 } },
    { desc: 'Borda do fundo', origem: 'ocl', tipo: 'fita', base: { area: 0, metros: 120, pecas: 0 } },
    { desc: 'Puxador sem cadastro', origem: 'ocl', tipo: 'ferragem', base: { area: 0, metros: 0, pecas: 14 } },
  ]);
  const doc = docDe(p);
  const L = listaCompras(doc);
  assert.deepStrictEqual(nomes(L), ['Madeireira X', 'Sem matéria-prima ligada']);
  assert.strictEqual(L.semMateria, 4);
  const sem = L.grupos[L.grupos.length - 1];
  assert.deepStrictEqual(Array.from(sem.linhas, (l) => listaQtdTxt(l)),
    ['8,25 m² de peças', '12,5 metros, 1,2 m²', '120 metros de borda', '14 peças']);
  assert.deepStrictEqual(nomes(listaCompras(doc, 'tipo')), ['Chapas e madeiras', 'Sem matéria-prima ligada']);
});

ok('linha com quantidade 0 e medida bruta toda 0 não entra', () => {
  const p = { perda: 15, folga: 10, itens: [
    { desc: 'Vazio', origem: 'ocl', tipo: 'chapa', base: { area: 0, metros: 0, pecas: 0 } },
    { desc: 'Zero', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 0, metros: 0, pecas: 0 } },
  ] };
  const L = listaCompras(docDe(p));
  assert.strictEqual(L.grupos.length, 0);
  assert.strictEqual(L.semMateria, 0);
});

ok('sem preço marcado: linha com semPreco e a contagem no resultado', () => {
  const m = MATS();
  m.mdf = Object.assign({}, m.mdf, { preco: 0 });
  const L = listaCompras(docDe(PROJETO(), m));
  assert.strictEqual(achar(L, 'mdf').semPreco, true);
  assert.strictEqual(achar(L, 'fita').semPreco, false);
  assert.strictEqual(L.semPreco, 1);
  assert.strictEqual(L.temPrecos, true);
});

ok('mão de obra e frete ficam fora, com a contagem; item à mão ligado a matéria-prima entra', () => {
  const p = PROJETO();
  p.itens.push({ desc: 'Frete', origem: 'manual', tipo: null, materialId: null, qtd: 1, precoManual: 300 });
  p.itens.push({ desc: 'Puxador da porta', origem: 'manual', tipo: 'ferragem', materialId: 'par', qtd: 4 });
  const doc = docDe(p);
  const L = listaCompras(doc);
  assert.strictEqual(L.fora, 1);
  assert.ok(!todas(L).some((l) => l.nome === 'Frete'), 'frete não entra');
  const par = achar(L, 'par');
  assert.strictEqual(par.qtd, 4);
  assert.strictEqual(par.total, 50);
  const esperado = doc.itens.filter((x) => x.compra).reduce((s, x) => s + Math.round(x.total * 100), 0) / 100;
  assert.strictEqual(L.total, esperado, 'o total é só o que se compra');
  assert.notStrictEqual(L.total, doc.total, 'sem a mão de obra');
});

ok('mesmo resultado, menos dinheiro, com o documento passado por semDinheiro', () => {
  const doc = docDe(PROJETO());
  const sem = (L) => {
    const c = H(L);
    delete c.total; delete c.temPrecos;
    c.grupos.forEach((g) => { delete g.total; g.linhas.forEach((l) => { delete l.preco; delete l.total; }); });
    return c;
  };
  const B = listaCompras(semDinheiro(doc));
  assert.deepStrictEqual(sem(listaCompras(doc)), sem(B));
  assert.strictEqual(B.temPrecos, false);
  assert.strictEqual(B.total, null);
});

ok('JSON da lista sem dinheiro e o texto sem preços não têm valor nenhum', () => {
  const B = listaCompras(semDinheiro(docDe(PROJETO())));
  const dinheiro = pares(B).filter(([k]) => k === 'preco' || k === 'total');
  assert.ok(dinheiro.every(([, v]) => v === null), 'nenhum preço ou total com valor');
  assert.ok(!JSON.stringify(B).includes('precoOrigem'));
  assert.ok(!listaTexto(B, { projeto: 'Cozinha', precos: true }).includes('R$'), 'precos sem temPrecos não mostra R$');
  assert.ok(!listaTexto(B, { projeto: 'Cozinha' }).includes('R$'));
  assert.ok(!listaTexto(B, { projeto: 'Cozinha', precos: true }).includes('sem preço'));
});

ok('texto com preços: linhas e total que fecham com a lista; texto de um grupo traz o total dele', () => {
  const L = listaCompras(docDe(PROJETO()));
  const txt = listaTexto(L, { projeto: 'Casa Teste', empresa: 'Marcenaria X', precos: true });
  // o Intl põe espaço não separável (U+00A0) depois de "R$", como no resto do app
  const nb = (s) => s.replace(/R\$ /g, 'R$\u00a0');
  const esperado = nb(['Lista de compras: Casa Teste', 'Marcenaria X', '', 'FERRAGENS SUL',
    '- 40 unidades: Dobradiça 35 mm · R$ 8,90 cada · R$ 356,00', '', 'MADEIREIRA X',
    '- 6 chapas: MDF Branco TX (2750 × 1850 mm) · R$ 318,00 cada · R$ 1.908,00', '', 'SEM FORNECEDOR CONHECIDO',
    '- 120 metros: Fita de borda · R$ 0,84 cada · R$ 100,80', '', 'Total: R$ 2.364,80'].join('\n'));
  assert.strictEqual(txt, esperado);
  const grupo = listaTexto(L, { grupo: 1, precos: true });
  assert.ok(grupo.includes('MADEIREIRA X') && !grupo.includes('FERRAGENS SUL'));
  assert.ok(grupo.endsWith(nb('Total: R$ 1.908,00')));
});

ok('texto sem a opção de preços não tem R$ nem sem preço, mesmo com o documento completo', () => {
  const txt = listaTexto(listaCompras(docDe(PROJETO())), { projeto: 'Casa Teste' });
  assert.ok(!txt.includes('R$') && !txt.includes('sem preço'));
  assert.ok(txt.startsWith('Lista de compras: Casa Teste\n\n'));
});

ok('singular na medida bruta: 1 metro de borda, 1 peça, 1 metro na madeira; 2 peças e 2 metros no plural', () => {
  const doc = {
    itens: [
      { desc: 'Borda 1 m', origem: 'ocl', tipo: 'fita', base: { area: 0, metros: 1, pecas: 0 } },
      { desc: 'Puxador', origem: 'ocl', tipo: 'ferragem', base: { area: 0, metros: 0, pecas: 1 } },
      { desc: 'Travessa', origem: 'ocl', tipo: 'madeira', base: { area: 1.2, metros: 1, pecas: 0 } },
      { desc: 'Dobradiças', origem: 'ocl', tipo: 'ferragem', base: { area: 0, metros: 0, pecas: 2 } },
      { desc: 'Borda 2 m', origem: 'ocl', tipo: 'fita', base: { area: 0, metros: 2, pecas: 0 } },
    ],
  };
  const L = listaCompras(doc);
  const brutas = {};
  todas(L).forEach((l) => { brutas[l.nome] = l.bruta; });
  assert.deepStrictEqual(brutas, {
    'Borda 1 m': '1 metro de borda',
    'Puxador': '1 peça',
    'Travessa': '1 metro, 1,2 m²',
    'Dobradiças': '2 peças',
    'Borda 2 m': '2 metros de borda',
  });
});

ok('o documento do previsto não muda com a lista', () => {
  const doc = docDe(PROJETO());
  const antes = H(doc);
  listaCompras(doc);
  listaCompras(doc, 'tipo');
  listaTexto(listaCompras(doc), { precos: true });
  assert.deepStrictEqual(H(doc), antes);
});

// ---- correções do PR 5, parte 1 (itens 1 a 6): tudo passa por calcular + montar de verdade ----
const doc1 = (itens, materiais) => docDe({ perda: 15, folga: 10, itens }, materiais);

ok('item 1: fita de 120 m ligada a matéria-prima em "un" fica na lista com quantidade 0 e a medida do desenho', () => {
  const L = listaCompras(doc1([
    { desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } },
  ]));
  const ls = todas(L);
  assert.strictEqual(ls.length, 1, 'a linha fica');
  assert.strictEqual(ls[0].qtd, 0);
  assert.strictEqual(ls[0].conferirUnidade, true);
  assert.strictEqual(ls[0].bruta, '120 metros de borda');
  assert.strictEqual(listaQtdTxt(ls[0]), '120 metros de borda');
  assert.strictEqual(L.conferirUnidade, 1, 'a contagem no resultado');
  const txt = listaTexto(L, { projeto: 'Casa', precos: true });
  assert.ok(txt.includes('- 120 metros de borda: Fita Branca (confira a unidade no cadastro)\n'), 'linha do texto sem preço por unidade');
  assert.ok(!/\bcada\b/.test(txt), 'sem "cada" nessa linha (cadastro não conta)');
});

ok('item 1: com quantidade de outro item, a linha soma e marca a medida que ficou de fora', () => {
  const L = listaCompras(doc1([
    { desc: 'Dobradiça de bordas', origem: 'ocl', tipo: 'ferragem', materialId: 'fb', base: { area: 0, metros: 0, pecas: 10 } },
    { desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } },
  ]));
  const ls = todas(L);
  assert.strictEqual(ls.length, 1, 'uma linha só');
  assert.strictEqual(ls[0].qtd, 10);
  assert.strictEqual(listaQtdTxt(ls[0]), '10 unidades');
  assert.strictEqual(ls[0].conferirUnidade, true);
  assert.strictEqual(ls[0].bruta, '120 metros de borda');
  assert.strictEqual(L.conferirUnidade, 1);
  const nb = (s) => s.replace(/R\$ /g, 'R$\u00a0');
  const txt = listaTexto(L, { precos: true });
  assert.ok(txt.includes(nb('- 10 unidades: Fita Branca (confira a unidade no cadastro: mais 120 metros de borda sem quantidade) · R$ 2,00 cada · R$ 20,00')), txt);
});

ok('item 1: quantidade 0 digitada à mão, ou base toda 0, fica fora da lista', () => {
  const L1 = listaCompras(doc1([
    { desc: 'Borda', origem: 'ocl', tipo: 'fita', materialId: 'fb', qtd: 0, qtdManual: true, base: { area: 0, metros: 120, pecas: 0 } },
  ]));
  assert.strictEqual(L1.grupos.length, 0, 'digitada à mão com 0: fora');
  assert.strictEqual(L1.conferirUnidade, 0);
  const L2 = listaCompras(doc1([
    { desc: 'Borda vazia', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 0, pecas: 0 } },
  ]));
  assert.strictEqual(L2.grupos.length, 0, 'base toda 0: fora');
});

ok('item 2: sem matéria-prima, qtdManual dá quantidade e unidade do tipo; 0 fica fora; preço 0 é sem preço; uma linha por descrição', () => {
  const doc = doc1([
    { desc: 'Puxador avulso', origem: 'ocl', tipo: 'ferragem', materialId: null, qtd: 4, qtdManual: true, precoManual: 12.5 },
    { desc: 'Fita avulsa', origem: 'ocl', tipo: 'fita', materialId: null, qtd: 0, qtdManual: true, precoManual: 1 },
    { desc: 'Parafuso', origem: 'ocl', tipo: 'ferragem', materialId: null, qtd: 100, qtdManual: true, precoManual: 0 },
    { desc: 'Avulso sem medida', origem: 'ocl', tipo: 'ferragem', materialId: null, qtd: 5, precoManual: 2 },
    { desc: 'Painel de fundo', origem: 'ocl', tipo: 'chapa', materialId: null, base: { area: 2.25, metros: 0, pecas: 0 }, precoManual: 10 },
    { desc: 'Painel de fundo', origem: 'ocl', tipo: 'chapa', materialId: null, base: { area: 3.5, metros: 0, pecas: 0 }, precoManual: 10 },
  ]);
  const L = listaCompras(doc);
  const ls = todas(L);
  const de = (n) => ls.find((l) => l.nome === n);
  assert.strictEqual(ls.length, 4, 'a fita de 0 fica fora');
  assert.strictEqual(de('Fita avulsa'), undefined);
  const pux = de('Puxador avulso');
  assert.strictEqual(listaQtdTxt(pux), '4 unidades');
  assert.strictEqual(pux.preco, undefined, 'sem "cada": a linha leva só o total');
  assert.strictEqual(pux.total, 50);
  const par = de('Parafuso');
  assert.strictEqual(par.semPreco, true);
  assert.strictEqual(par.total, 0);
  assert.strictEqual(L.semPreco, 1, 'o preço 0 conta em semPreco');
  assert.strictEqual(listaQtdTxt(de('Avulso sem medida')), '5 unidades', 'sem base, sem medida bruta: a quantidade');
  const painel = de('Painel de fundo');
  assert.strictEqual(listaQtdTxt(painel), '5,75 m² de peças', 'as duas linhas viram uma, com a base somada');
  assert.strictEqual(painel.preco, undefined);
  // o total do painel tem de ser a soma, em centavos, dos dois itens do documento (sem refazer a conta na mão)
  const itensPainel = doc.itens.filter((x) => x.desc === 'Painel de fundo');
  assert.strictEqual(itensPainel.length, 2);
  const totalCent = itensPainel.reduce((s, x) => s + Math.round(x.total * 100), 0);
  assert.strictEqual(Math.round(painel.total * 100), totalCent, 'o total é a soma dos dois itens');
  assert.strictEqual(L.semMateria, 4);
  const txt = listaTexto(L, { projeto: 'Casa', precos: true });
  assert.ok(txt.includes('- 4 unidades: Puxador avulso · R$\u00a050,00'), 'linha sem "cada"');
  assert.ok(!txt.includes('NaN') && !txt.includes('undefined'));
  assert.ok(txt.includes('- 100 unidades: Parafuso · sem preço'));
  assert.ok(txt.includes('(incompleto: 1 sem preço)'));
});

ok('item 3: o tipo da linha somada é o primeiro não nulo; semChapa segue esse tipo', () => {
  const L = listaCompras(doc1([
    { desc: 'Tampo', origem: 'ocl', tipo: null, materialId: 'pl', base: { area: 2, metros: 0, pecas: 0 } },
    { desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'pl', base: { area: 1, metros: 0, pecas: 0 } },
  ]));
  const ls = todas(L);
  assert.strictEqual(ls.length, 1);
  assert.strictEqual(ls[0].tipo, 'chapa');
  assert.strictEqual(ls[0].semChapa, true, 'm² de chapa: cadastre como chapa');
  assert.strictEqual(listaQtdTxt(ls[0]), '3,45 m²');
  assert.strictEqual(ls[0].somada, true);
});

ok('item 4: "pode sobrar uma chapa" só com a unidade do cadastro em chapa (m² somado não marca)', () => {
  const soma = listaCompras(doc1([
    { desc: 'Tampo', origem: 'ocl', tipo: 'chapa', materialId: 'pl', base: { area: 2, metros: 0, pecas: 0 } },
    { desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'pl', base: { area: 1, metros: 0, pecas: 0 } },
  ]));
  assert.strictEqual(soma.chapaSomada, false, 'm² somado: sem a marca');
  const chapas = listaCompras(docDe(PROJETO()));
  assert.strictEqual(chapas.chapaSomada, false, 'MDF de uma só linha: sem a marca');
  const duas = listaCompras(doc1([
    { desc: 'Tampo MDF', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 12.75, metros: 0, pecas: 0 } },
    { desc: 'Lateral MDF', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 12.75, metros: 0, pecas: 0 } },
  ]));
  assert.strictEqual(duas.chapaSomada, true, 'chapa inteira somada: com a marca');
});

ok('item 5: quantidade com até 3 casas (0,125 kg; 0,004 kg)', () => {
  const L = listaCompras(doc1([
    { desc: 'Cola', origem: 'ocl', tipo: 'ferragem', materialId: 'cola', qtd: 0.125, qtdManual: true },
    { desc: 'Selante', origem: 'ocl', tipo: 'ferragem', materialId: 'selante', qtd: 0.004, qtdManual: true },
  ]));
  assert.strictEqual(listaQtdTxt(achar(L, 'cola')), '0,125 kg');
  assert.strictEqual(listaQtdTxt(achar(L, 'selante')), '0,004 kg');
});

ok('item 6: total com algo sem preço: "Total: R$ X (incompleto: N sem preço)"; sem preços, nada disso', () => {
  const m = MATS();
  m.mdf = Object.assign({}, m.mdf, { preco: 0 });
  const L = listaCompras(docDe(PROJETO(), m));
  const nb = (s) => s.replace(/R\$ /g, 'R$\u00a0');
  const txt = listaTexto(L, { projeto: 'Casa Teste', precos: true });
  assert.ok(txt.endsWith(nb('Total: R$ 456,80 (incompleto: 1 sem preço)')), txt);
  assert.ok(txt.includes('- 6 chapas: MDF Branco TX (2750 × 1850 mm) · sem preço'));
  const grupo = listaTexto(L, { grupo: 1, precos: true });
  assert.ok(grupo.endsWith(nb('Total: R$ 0,00 (incompleto: 1 sem preço)')), grupo);
  assert.ok(!listaTexto(L, { projeto: 'Casa Teste' }).includes('incompleto'));
});

// ---- correções da rodada 2, parte A (A1 a A4 sem navegador): as funções são as da tela, carregadas do web/index.html ----
const nbsp = (s) => s.replace(/R\$ /g, 'R$\u00a0');
// PROJETO mais uma borda ligada a "Fita Branca" (un, R$ 2,00) com 120 m: a unidade não bate, a linha fica a conferir
const COM_FB = () => { const p = PROJETO(); p.itens.push({ desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } }); return p; };
const ALERTA = 'Este previsto não está mais disponível. Feche a janela e abra de novo.';
const PREV1 = () => Object.assign({}, docDe(PROJETO()), { id: 'cp01', projetoId: 'p1', n: 1, substituidoPor: 'cp02' });
const PREV2 = () => Object.assign({}, docDe(PROJETO()), { id: 'cp02', projetoId: 'p1', n: 2, substituidoPor: null });
const PROJ = [{ id: 'p1', nome: 'Casa', clienteId: 'c1' }];
const estado = (sets) => Object.assign({ projetos: PROJ, custosPrevistos: [], lista: null }, sets);

ok('A1: previsto que saiu da coleção (substituído) segue pela cópia de S.lista.doc, com o aviso de um mais novo', () => {
  ctx.S = estado({ custosPrevistos: [PREV2()], lista: { pid: 'p1', id: 'cp01', modo: 'fornecedor', precos: false, grupo: '', doc: H(PREV1()) } });
  const d = ctx.listaDados();
  assert.ok(d, 'a lista abre com a cópia');
  assert.strictEqual(d.prev.id, 'cp01');
  assert.strictEqual(d.novo, true, 'aviso de previsto mais novo');
  assert.strictEqual(d.L.grupos.length, 3);
});

ok('A1: sem previsto na coleção e sem um mais novo: a lista não abre e "Atualizar lista" avisa, sem mudar nada', () => {
  ctx.S = estado({ custosPrevistos: [], lista: { pid: 'p1', id: 'cp01', modo: 'fornecedor', precos: false, grupo: '1', doc: H(PREV1()) } });
  ctx.avisos.length = 0; ctx.redesenhos = 0;
  assert.strictEqual(ctx.listaDados(), null);
  ctx.listaAtualiza();
  assert.deepStrictEqual(H(ctx.avisos), [[ALERTA, true]]);
  assert.strictEqual(ctx.redesenhos, 0);
  assert.strictEqual(ctx.S.lista.id, 'cp01');
  assert.strictEqual(ctx.S.lista.grupo, '1');
});

ok('A1: "Atualizar lista" com um previsto mais novo troca o id, guarda a cópia e volta o trecho para Tudo', () => {
  ctx.S = estado({ custosPrevistos: [PREV2()], lista: { pid: 'p1', id: 'cp01', modo: 'tipo', precos: true, grupo: '1', doc: H(PREV1()) } });
  ctx.avisos.length = 0; ctx.redesenhos = 0;
  ctx.listaAtualiza();
  assert.strictEqual(ctx.S.lista.id, 'cp02');
  assert.strictEqual(ctx.S.lista.doc.id, 'cp02');
  assert.strictEqual(ctx.S.lista.grupo, '');
  assert.strictEqual(ctx.S.lista.modo, 'tipo', 'o agrupamento fica');
  assert.strictEqual(ctx.redesenhos, 1);
  assert.strictEqual(ctx.avisos.length, 0);
});

ok('A1: projeto sumido: sem dados, e "Atualizar lista" avisa com a mesma mensagem', () => {
  ctx.S = estado({ projetos: [], custosPrevistos: [PREV2()], lista: { pid: 'p1', id: 'cp01', modo: 'fornecedor', precos: false, grupo: '', doc: H(PREV1()) } });
  ctx.avisos.length = 0;
  assert.strictEqual(ctx.listaDados(), null);
  ctx.listaAtualiza();
  assert.deepStrictEqual(H(ctx.avisos), [[ALERTA, true]]);
});

ok('A2: fita de 120 m ligada a "un" a R$ 2,00: total incompleto com a unidade a conferir, sem R$ na linha', () => {
  const L = listaCompras(doc1([{ desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } }]));
  const txt = listaTexto(L, { projeto: 'Casa', precos: true });
  assert.ok(txt.endsWith('(incompleto: 1 com unidade a conferir)'), txt);
  assert.ok(!txt.includes('· R$'), 'a linha não leva preço nem total');
});

ok('A2: a linha sem preço e a conferir conta uma vez, em "sem preço"; a conferir sem preço fica fora', () => {
  const m = MATS();
  m.fb = Object.assign({}, m.fb, { preco: 0 });
  const L = listaCompras(docDe(COM_FB(), m));
  assert.strictEqual(L.faltas.sem, 1, 'a fb conta em sem preço');
  assert.strictEqual(L.faltas.conf, 0, 'e não de novo em a conferir');
  assert.ok(listaTexto(L, { precos: true }).endsWith(nbsp('Total: R$ 2.364,80 (incompleto: 1 sem preço)')));
});

ok('A2: só a conferir (fb com preço): "(incompleto: 1 com unidade a conferir)" no fim do texto', () => {
  const L = listaCompras(docDe(COM_FB()));
  assert.strictEqual(L.faltas.conf, 1);
  assert.ok(listaTexto(L, { precos: true }).endsWith(nbsp('Total: R$ 2.364,80 (incompleto: 1 com unidade a conferir)')));
});

ok('A2: mdf sem preço e fb a conferir: "(incompleto: 1 sem preço, 1 com unidade a conferir)" no total da lista', () => {
  const m = MATS();
  m.mdf = Object.assign({}, m.mdf, { preco: 0 });
  const txt = listaTexto(listaCompras(docDe(COM_FB(), m)), { projeto: 'Casa', precos: true });
  assert.ok(txt.endsWith(nbsp('Total: R$ 456,80 (incompleto: 1 sem preço, 1 com unidade a conferir)')), txt);
});

ok('A2: texto de um grupo conta só as linhas dele: o grupo sem a conferir não tem o aviso', () => {
  const L = listaCompras(docDe(COM_FB()));
  assert.deepStrictEqual(nomes(L), ['ferragens SUL', 'Madeireira X', 'Sem fornecedor conhecido']);
  assert.ok(listaTexto(L, { grupo: 0, precos: true }).endsWith(nbsp('Total: R$ 356,00')), 'ferragens: sem aviso');
  assert.ok(listaTexto(L, { grupo: 1, precos: true }).endsWith(nbsp('Total: R$ 1.908,00 (incompleto: 1 com unidade a conferir)')), 'madeireira: com o aviso');
  assert.ok(listaTexto(L, { precos: true }).endsWith(nbsp('Total: R$ 2.364,80 (incompleto: 1 com unidade a conferir)')), 'lista inteira');
});

ok('A2: total da linha na tabela: "—" com quantidade 0 (janela e folha); com quantidade, o total dela', () => {
  const L = listaCompras(doc1([{ desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } }]));
  const tab = ctx.listaTabelaHTML(L.grupos[0], true, false);
  assert.ok(tab.includes('<td class="r num l-tot">—</td>'), tab);
  assert.ok(tab.includes('<div class="lf-tv">—</div>'), tab);
  assert.ok(ctx.listaTabelaHTML(L.grupos[0], true, true).includes('<td class="r num l-tot">—</td>'), 'folha');
  const L2 = listaCompras(doc1([
    { desc: 'Dobradiça de bordas', origem: 'ocl', tipo: 'ferragem', materialId: 'fb', base: { area: 0, metros: 0, pecas: 10 } },
    { desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } },
  ]));
  const tab2 = ctx.listaTabelaHTML(L2.grupos[0], true, false);
  assert.ok(tab2.includes('<td class="r num l-tot">' + nbsp('R$ 20,00') + '</td>'), tab2);
  assert.ok(!tab2.includes('—</td>'), 'linha com quantidade não mostra o traço');
});

ok('A2: a linha a conferir sem quantidade não tem R$ no texto', () => {
  const L = listaCompras(doc1([{ desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } }]));
  const txt = listaTexto(L, { precos: true });
  assert.ok(!/- 120 metros de borda: Fita Branca[^\n]*R\$/.test(txt), 'sem R$ na linha');
});

// as funções da tela da A2 (tabela, notas e folha) rodam aqui com o mesmo documento: a conferir (fb em "un", 120 m)
const A_CONFERIR = () => doc1([{ desc: 'Borda Branca', origem: 'ocl', tipo: 'fita', materialId: 'fb', base: { area: 0, metros: 120, pecas: 0 } }]);

ok('A2: total do grupo na tabela com unidade a conferir: "(incompleto: 1 com unidade a conferir)"; sem preços, nada disso', () => {
  const L = listaCompras(A_CONFERIR());
  const tab = ctx.listaTabelaHTML(L.grupos[0], true, false);
  assert.ok(tab.includes('Total do grupo: '), tab);
  assert.ok(tab.includes('(incompleto: 1 com unidade a conferir)'), tab);
  assert.ok(!ctx.listaTabelaHTML(L.grupos[0], false, false).includes('(incompleto'), 'sem preços, sem o aviso');
});

ok('A2: notas com preços à vista: "O total está incompleto."; sem preços, a nota não traz essa frase', () => {
  const L = listaCompras(A_CONFERIR());
  const comPrecos = ctx.listaNotas({ L, precos: true });
  assert.ok(comPrecos.some((t) => t.includes('1 material com unidade a conferir')), comPrecos.join(' | '));
  assert.ok(comPrecos.some((t) => t.includes('O total está incompleto.')), comPrecos.join(' | '));
  const semPrecos = ctx.listaNotas({ L, precos: false });
  assert.ok(semPrecos.some((t) => t.includes('1 material com unidade a conferir')), semPrecos.join(' | '));
  assert.ok(!semPrecos.some((t) => t.includes('O total está incompleto.')), semPrecos.join(' | '));
});

ok('A2: folha com preços: o Total leva "(incompleto: 1 com unidade a conferir)"; sem preços, nem Total nem aviso', () => {
  const L = listaCompras(A_CONFERIR());
  const d = { L, p: { nome: 'Casa', clienteId: 'c1' }, prev: { fechadoEm: AGORA }, precos: true };
  const folha = ctx.listaFolhaHTML(d);
  assert.ok(/<p><b>Total: [^<]*<\/b> \(incompleto: 1 com unidade a conferir\)<\/p>/.test(folha), folha);
  assert.ok(folha.includes('Cliente: Maria Souza'), folha);
  const semPrecos = ctx.listaFolhaHTML(Object.assign({}, d, { precos: false }));
  assert.ok(!semPrecos.includes('<b>Total: '), semPrecos);
  assert.ok(!semPrecos.includes('(incompleto'), semPrecos);
});

ok('A3: o rascunho do custo muda com o preço salvo (preço, unidade, chapa), mas não com a data da foto', () => {
  const c = { perda: 15, folga: 10, mult: 2.2, itens: [{ desc: 'MDF', materialId: 'mdf', qtd: 6, precoSalvo: { materialId: 'mdf', nome: 'MDF', preco: 318, unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, em: '2026-11-02' } }] };
  const base = ctx.custoRascunho(c);
  const muda = (f) => { const d = H(c); f(d.itens[0].precoSalvo); return ctx.custoRascunho(d) !== base; };
  assert.strictEqual(ctx.custoRascunho(H(c)), base, 'sem mexer, igual');
  assert.strictEqual(muda((f) => { f.preco = 320; }), true, 'preço');
  assert.strictEqual(muda((f) => { f.unidade = 'm2'; }), true, 'unidade');
  assert.strictEqual(muda((f) => { f.larguraChapa = 1800; }), true, 'largura da chapa');
  assert.strictEqual(muda((f) => { f.em = '2026-12-01'; }), false, 'a data da foto não conta');
});

console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Lista de compras (parte A): tudo certo (' + passou + ' testes).');
process.exit(falhas ? 1 : 0);
