// Custo previsto fechado, parte A (servidor/custo-previsto.js): conta em centavos, conferência do que a pessoa viu,
// documento e parte sem dinheiro, e paridade com a conta da tela (web/partes/custo-contas.js, entre
// /*@@CUSTO-INICIO@@ e /*@@CUSTO-FIM@@*/, mais a função areaChapa, do web/index.html). Sem disco e sem rede: a rota
// e o servidor ligado são a parte B.
// Uso: node tools/teste-custo-previsto.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CP = require('../servidor/custo-previsto');

const RAIZ = path.join(__dirname, '..');
const { ErroCusto, escala, sanear, calcular, conferirVisto, atualDe, doProjeto, montar, semDinheiro } = CP;
const HOJE = '2026-12-23';
const AGORA = '2026-12-23T12:00:00.000Z';
const ID1 = 'cp0123456789abcdef', ID2 = 'cpfedcba9876543210';

// ---- a conta da tela, carregada da página montada (web/index.html com web/partes/custo-contas.js) ----
const html = require('../servidor/tela').ler(path.join(RAIZ, 'web', 'index.html'));
const ini = html.indexOf('/*@@CUSTO-INICIO@@'), fim = html.indexOf('/*@@CUSTO-FIM@@*/');
const linhaAreaChapa = /^function areaChapa\(m\)\{.*\}$/m.exec(html);
if (ini < 0 || fim < ini || !linhaAreaChapa) { console.error('FALHOU: marcadores do custo ou areaChapa não achados em web/index.html'); process.exit(1); }

function carregarTela(materiais, precif) {
  const ctx = {
    todayISO: () => HOJE,
    S: { materiais: materiais || [], precif: precif || null },
    UNIDADES: { chapa: 'chapa', m2: 'm²', m: 'metro', un: 'unidade' },
    normaliza: (t) => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim(),
  };
  ctx.matById = (id) => ctx.S.materiais.find((m) => m.id === id);
  vm.createContext(ctx);
  vm.runInContext(linhaAreaChapa[0], ctx); // areaChapa fica fora dos marcadores: carregada da própria linha
  vm.runInContext(html.slice(ini, fim), ctx);
  return ctx;
}

let falhas = 0, passou = 0;
const ok = (nome, fn) => {
  try { fn(); passou++; console.log('PASSOU ' + nome); }
  catch (e) { falhas++; console.log('FALHOU ' + nome + ' → ' + e.message); }
};
const copia = (x) => JSON.parse(JSON.stringify(x));
const mapa = (lista) => Object.fromEntries(lista.map((x) => [x.id, x]));
const abs = (x) => (x < 0n ? -x : x);
function recusa(fn, codigo, status) {
  let erro = null;
  try { fn(); } catch (e) { erro = e; }
  assert.ok(erro instanceof ErroCusto, 'devia recusar com ErroCusto, deu: ' + (erro && erro.message));
  assert.strictEqual(erro.codigo, codigo);
  if (status) assert.strictEqual(erro.status, status);
  return erro;
}
function todasAsChaves(x, acc = []) {
  if (x && typeof x === 'object') for (const k of Object.keys(x)) { acc.push(k); todasAsChaves(x[k], acc); }
  return acc;
}

// ---- projeto-base: MDF chapa 25,5 m² com perda 15% (6 chapas), fita 109,1 m com folga 10% (120 m), 40 dobradiças, 20 h × 45 ----
const mats = () => [
  { id: 'mdf', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850, precoOrigem: 'manual', precoEm: '2026-11-02', fornecedor: 'Madeireira X', historico: [] },
  { id: 'fita', nome: 'Fita de borda', unidade: 'm', preco: 0.84 },
  { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 8.9 },
];
function projetoBase(extra) {
  return Object.assign({ perda: 15, folga: 10, horas: { producao: 20, montagem: 0, valorHora: 45 }, itens: [
    { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, metros: 0, pecas: 20 } },
    { desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { area: 0, metros: 109.1, pecas: 0 } },
    { desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 40 } },
  ] }, extra || {});
}
const calcBase = (lista) => calcular(sanear(projetoBase()), mapa(lista || mats()), 45, HOJE);
// projeto com um item ocl sem matéria-prima e um item à mão (fora da lista de compras)
function projetoComExtras() {
  const p = projetoBase();
  p.itens.push({ desc: 'Puxador', origem: 'ocl', tipo: 'ferragem', base: { area: 0, metros: 0, pecas: 4 } });
  p.itens.push({ desc: 'Frete', origem: 'manual', qtd: 1, precoManual: 150 });
  return p;
}

// ---- escala e arredondamento ----
ok('escala: exemplos fixados pelo plano (arredondar meio para cima, pelo texto)', () => {
  assert.strictEqual(escala(0.8433, 4), 8433n);
  assert.strictEqual(escala(1.005, 2), 101n);
  assert.strictEqual(escala(120.5, 3), 120500n);
  assert.strictEqual(escala(0.84335, 4), 8434n);
  assert.strictEqual(escala('2.5e2', 1), 2500n);
});
ok('escala: notação 1e-7 vale zero; NaN, infinito, negativo, texto com vírgula ou lixo dão null', () => {
  assert.strictEqual(escala(1e-7, 4), 0n);
  assert.strictEqual(escala('1e-7', 4), 0n);
  assert.strictEqual(escala(-0, 2), 0n);
  for (const v of [NaN, Infinity, -Infinity, -1, -0.001, 'abc', '1,5', '', null, undefined, {}]) assert.strictEqual(escala(v, 2), null, String(v));
});
ok('total do item: 0,8433 × 120,5 m = 101,62', () => {
  const lista = [{ id: 'f', nome: 'Fita', unidade: 'm', preco: 0.8433 }];
  const r = calcular(sanear({ itens: [{ desc: 'Fita', origem: 'ocl', tipo: 'fita', materialId: 'f', base: { area: 0, metros: 120.5, pecas: 0 } }], folga: 0 }), mapa(lista), null, HOJE);
  assert.strictEqual(r.itens[0].qtd, 120.5);
  assert.strictEqual(r.itens[0].total, 101.62);
  assert.strictEqual(r.total, 101.62);
});
ok('arredondamento na entrada: quantidade a 3 casas e preço a 4, pelo texto', () => {
  const s = sanear({ itens: [{ desc: 'X', origem: 'manual', qtd: 1.2345, precoManual: 0.12345 }] });
  assert.strictEqual(s.itens[0].qtd, 1.235);
  assert.strictEqual(s.itens[0].precoManual, 0.1235);
});

// ---- conta do projeto-base ----
ok('base: MDF 318 → 3.264,80 (6 chapas, 120 m, 40 peças, mão de obra 900)', () => {
  const r = calcBase();
  assert.deepStrictEqual(r.itens.map((i) => i.qtd), [6, 120, 40]);
  assert.strictEqual(r.itens[0].total, 1908);
  assert.strictEqual(r.materiais, 2364.8);
  assert.strictEqual(r.maoObra.total, 900);
  assert.strictEqual(r.total, 3264.8);
});
ok('base: MDF a 349,80 → 3.455,60', () => {
  const lista = mats().map((m) => (m.id === 'mdf' ? Object.assign({}, m, { preco: 349.8 }) : m));
  assert.strictEqual(calcBase(lista).total, 3455.6);
});
ok('preço da tela (precoSalvo 1,00, precoManual, total e materiais de quem mandou) é ignorado', () => {
  const p = projetoBase();
  p.itens[0].precoSalvo = { materialId: 'mdf', preco: 1, unidade: 'chapa', em: HOJE };
  p.itens[0].precoManual = 9999;
  p.total = 5; p.materiais = 1; p.autor = 'outro';
  assert.strictEqual(calcular(sanear(p), mapa(mats()), 45, HOJE).total, 3264.8);
});
ok('matéria-prima excluída: 422 materia_excluida com o nome do item; id de propriedade do JavaScript também', () => {
  const p = projetoBase(); p.itens[2].materialId = 'constructor';
  const e = recusa(() => calcular(sanear(p), mapa(mats()), 45, HOJE), 'materia_excluida', 422);
  assert.ok(e.message.includes('Dobradiça 35 mm') && e.message.includes('não existe mais no cadastro'));
});
ok('sem preço: 0, origem sem, semPreco 1; o preço digitado do item não entra', () => {
  const lista = mats(); lista[1] = { id: 'fita', nome: 'Fita de borda', unidade: 'm' };
  const p = projetoBase(); p.itens[1].precoManual = 5;
  const r = calcular(sanear(p), mapa(lista), 45, HOJE);
  assert.strictEqual(r.itens[1].preco, 0);
  assert.strictEqual(r.itens[1].precoOrigem, 'sem');
  assert.strictEqual(r.itens[1].total, 0);
  assert.deepStrictEqual(r.incompleto, { semMateria: 0, semPreco: 1 });
});
ok('sem matéria-prima: ocl conta em semMateria e entra na lista; item à mão fica de fora da compra', () => {
  const r = calcular(sanear(projetoComExtras()), mapa(mats()), 45, HOJE);
  assert.deepStrictEqual(r.incompleto, { semMateria: 1, semPreco: 0 });
  assert.strictEqual(r.itens[3].un, 'un');
  assert.strictEqual(r.itens[3].compra, true);
  assert.strictEqual(r.itens[3].qtd, 4);
  assert.strictEqual(r.itens[4].compra, false);
  assert.strictEqual(r.itens[4].total, 150);
  assert.strictEqual(r.total, 3414.8);
});
ok('valor da hora: sem valor no projeto usa o padrão; sem nenhum, 422 valor_hora; sem horas, zero', () => {
  const p = projetoBase(); p.horas.valorHora = null;
  assert.strictEqual(calcular(sanear(p), mapa(mats()), 45, HOJE).maoObra.total, 900);
  recusa(() => calcular(sanear(p), mapa(mats()), undefined, HOJE), 'valor_hora', 422);
  const q = projetoBase({ horas: null });
  assert.strictEqual(calcular(sanear(q), mapa(mats()), undefined, HOJE).maoObra.total, 0);
});
ok('mão de obra sem itens: 20 h × 45 = 900; lista vazia e sem horas é "Não há nada para fechar."', () => {
  assert.strictEqual(calcular(sanear({ itens: [], horas: { producao: 20, montagem: 0, valorHora: 45 } }), {}, null, HOJE).total, 900);
  const e = recusa(() => sanear({ itens: [], horas: null }), 'custo_invalido', 422);
  assert.strictEqual(e.message, 'Não há nada para fechar.');
  recusa(() => sanear({ itens: [], horas: { producao: 0, montagem: 0, valorHora: 45 } }), 'custo_invalido', 422);
});
ok('valor alto demais para centavos exatos: 422 valor_alto, sem número arredondado', () => {
  const lista = [{ id: 'g', nome: 'Ouro', unidade: 'un', preco: 1e7 }];
  recusa(() => calcular(sanear({ itens: [{ desc: 'G', origem: 'ocl', tipo: 'ferragem', materialId: 'g', qtd: 1e7 }] }), mapa(lista), null, HOJE), 'valor_alto', 422);
});

// ---- sanear: recusas e descartes ----
const itemOk = () => ({ desc: 'Ferragem X', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 4 } });
ok('sanear recusa número inválido e dá o nome do item na mensagem', () => {
  const casos = [
    { qtd: NaN }, { qtd: Infinity }, { qtd: -1 }, { qtd: '12' }, { qtd: 1e7 + 1 },
    { precoManual: 1e7 + 1 }, { precoManual: -0.01 }, { precoManual: '3' },
    { base: { area: NaN, metros: 0, pecas: 0 } }, { base: { area: 0, metros: 0, pecas: 'x' } }, { base: 'x' },
    { tipo: 'vidro' }, { materialId: 'mdf/../x' }, { materialId: '' }, { qtdManual: 'sim', nomeSk: 5 },
    { base: { area: 0, metros: 0, pecas: 0, amb: [] } },
    { base: { area: 0, metros: 0, pecas: 0, amb: { Cozinha: { area: -1, metros: 0, pecas: 0 } } } },
  ];
  for (const extra of casos) {
    const it = Object.assign(itemOk(), extra);
    const e = recusa(() => sanear({ itens: [it] }), 'custo_invalido', 422);
    assert.ok(e.message.includes('Ferragem X'), 'sem o item na mensagem: ' + e.message);
  }
});
ok('sanear recusa perda 81, mais de 400 itens, horas com texto e ambientes demais', () => {
  recusa(() => sanear({ itens: [itemOk()], perda: 81 }), 'custo_invalido', 422);
  assert.strictEqual(sanear({ itens: [itemOk()], perda: 80 }).perda, 80);
  recusa(() => sanear({ itens: Array.from({ length: 401 }, itemOk) }), 'custo_invalido', 422);
  assert.strictEqual(sanear({ itens: Array.from({ length: 400 }, itemOk) }).itens.length, 400);
  recusa(() => sanear({ itens: [Object.assign(itemOk(), { })], horas: { producao: '20', montagem: 0 } }), 'custo_invalido', 422);
  const amb = {};
  for (let i = 0; i < 201; i++) amb['A' + i] = { area: 0, metros: 0, pecas: 0 };
  recusa(() => sanear({ itens: [Object.assign(itemOk(), { base: { area: 0, metros: 0, pecas: 0, amb } })] }), 'custo_invalido', 422);
});
ok('sanear descarta campo desconhecido, precoSalvo, total e materiais; desc corta em 300 no rascunho e em 120 na foto do previsto', () => {
  const it = Object.assign(itemOk(), { foo: 'x', precoSalvo: { preco: 1 }, total: 9, desc: 'y'.repeat(400) });
  const s = sanear({ itens: [it], foo: 1, autor: 'x', total: 5, materiais: 9 });
  const txt = JSON.stringify(s);
  for (const k of ['"foo"', '"autor"', '"precoSalvo"', '"total"', '"materiais"']) assert.ok(!txt.includes(k), k);
  assert.strictEqual(s.itens[0].desc.length, 300);
  assert.strictEqual(calcular(s, mapa(mats()), 45, HOJE).itens[0].desc.length, 120);
});
ok('sanear: __proto__ como chave de ambiente vira propriedade comum e não polui o protótipo', () => {
  const raw = '{"itens":[{"desc":"X","origem":"ocl","tipo":"chapa","materialId":"mdf","qtd":1,"base":{"area":1,"metros":0,"pecas":1,"amb":{"__proto__":{"area":1,"metros":0,"pecas":1}}}}]}';
  const s = sanear(JSON.parse(raw));
  const amb = s.itens[0].base.amb;
  assert.strictEqual(Object.getPrototypeOf(amb), Object.prototype);
  assert.strictEqual({}.area, undefined);
  assert.deepStrictEqual(Object.keys(amb), ['__proto__']);
  const ida = JSON.parse(JSON.stringify(s));
  assert.deepStrictEqual(Object.keys(ida.itens[0].base.amb), ['__proto__']);
});
ok('sanear: perda e folga ausentes têm 15 e 10; mult ausente, 2,2', () => {
  const s = sanear({ itens: [itemOk()] });
  assert.deepStrictEqual([s.perda, s.folga, s.mult], [15, 10, 2.2]);
});

// ---- conferência com o que a pessoa viu ----
ok('conferirVisto: igual passa; 1 centavo passa; mais que itens+1 centavos dá 409 com os números', () => {
  const r = calcBase();
  const visto = () => ({ total: r.total, itens: r.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) });
  conferirVisto(r, visto());
  const v1 = visto(); v1.total = r.total + 0.01; conferirVisto(r, v1);
  const v4 = visto(); v4.total = r.total + 0.04; conferirVisto(r, v4);
  const v5 = visto(); v5.total = r.total + 0.05;
  const e = recusa(() => conferirVisto(r, v5), 'numeros', 409);
  assert.strictEqual(e.extra.calculado.total, 3264.8);
  assert.strictEqual(e.extra.calculado.itens.length, 3);
});
ok('conferirVisto: preço, quantidade ou número de itens diferente dá 409; forma ruim dá 400 pedido', () => {
  const r = calcBase();
  const visto = () => ({ total: r.total, itens: r.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) });
  const pr = visto(); pr.itens[0].preco = 319;
  recusa(() => conferirVisto(r, pr), 'numeros', 409);
  const qt = visto(); qt.itens[0].qtd = 5;
  recusa(() => conferirVisto(r, qt), 'numeros', 409);
  const nn = visto(); nn.itens.pop();
  recusa(() => conferirVisto(r, nn), 'numeros', 409);
  recusa(() => conferirVisto(r, { total: 'x', itens: [] }), 'pedido', 400);
  recusa(() => conferirVisto(r, null), 'pedido', 400);
});

// ---- documento e parte sem dinheiro ----
ok('montar: 1º fechamento é n 1, sem motivo; 2º é n 2, substitui o primeiro, e o primeiro só ganha substituidoPor', () => {
  const r1 = calcBase();
  const m1 = montar({ calc: r1, projeto: { valor: 5000 }, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null });
  assert.strictEqual(m1.ops.length, 1);
  const d1 = m1.ops[0];
  assert.deepStrictEqual([d1.op, d1.coll, d1.id], ['set', 'custosPrevistos', ID1]);
  assert.strictEqual(d1.data.n, 1);
  assert.strictEqual(d1.data.substitui, null);
  assert.strictEqual(d1.data.substituidoPor, null);
  assert.strictEqual(d1.data.motivo, '');
  assert.strictEqual(d1.data.valorProjeto, 5000);
  assert.strictEqual(d1.data.total, 3264.8);
  const col = { [ID1]: copia(d1.data) };
  const atual = atualDe(col, 'p1');
  assert.strictEqual(atual.id, ID1);
  const antes = copia(atual.doc);
  const r2 = calcBase(mats().map((m) => (m.id === 'mdf' ? Object.assign({}, m, { preco: 349.8 }) : m)));
  const m2 = montar({ calc: r2, projeto: {}, projetoId: 'p1', atual, id: ID2, motivo: 'Nova nota do MDF', agora: AGORA, por: 'Ana', desenho: null, arquivo: null });
  assert.strictEqual(m2.ops.length, 2);
  assert.strictEqual(m2.ops[0].data.n, 2);
  assert.strictEqual(m2.ops[0].data.substitui, ID1);
  assert.strictEqual(m2.ops[0].data.motivo, 'Nova nota do MDF');
  assert.strictEqual(m2.ops[0].data.total, 3455.6);
  assert.strictEqual(m2.ops[0].data.valorProjeto, null);
  assert.deepStrictEqual(m2.ops[1], { op: 'update', coll: 'custosPrevistos', id: ID1, data: { substituidoPor: ID2 } });
  assert.deepStrictEqual(atual.doc, antes, 'o atual não pode mudar dentro de montar');
});
ok('atualDe e doProjeto: só o de substituidoPor nulo; projeto sem previsto dá null', () => {
  const col = { a: { projetoId: 'p1', substituidoPor: 'b' }, b: { projetoId: 'p1', substituidoPor: null }, c: { projetoId: 'p2', substituidoPor: null } };
  assert.strictEqual(atualDe(col, 'p1').id, 'b');
  assert.strictEqual(atualDe(col, 'p9'), null);
  assert.deepStrictEqual(doProjeto(col, 'p1'), ['a', 'b']);
});
const CHAVES_SEM_DINHEIRO = ['projetoId', 'n', 'fechadoEm', 'fechadoPor', 'substitui', 'substituidoPor', 'desenho', 'arquivo', 'perda', 'folga', 'v', 'incompleto', 'foraDaLista', 'itens'];
const CHAVES_ITEM_SEM_DINHEIRO = ['n', 'desc', 'tipo', 'origem', 'materialId', 'material', 'un', 'chapa', 'base', 'qtd', 'qtdManual', 'fornecedor', 'semPreco'];
const PROIBIDAS = ['total', 'materiais', 'maoObra', 'motivo', 'valorProjeto', 'preco', 'precoEm', 'precoOrigem', 'notaChave', 'precoManual', 'precoSalvo', 'valorHora', 'custo'];
ok('semDinheiro: lista fechada, nenhuma chave de dinheiro, item à mão fora; substituído dá null', () => {
  const r = calcular(sanear(projetoComExtras()), mapa(mats()), 45, HOJE);
  const doc = montar({ calc: r, projeto: { valor: 5000 }, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null }).ops[0].data;
  assert.ok(todasAsChaves(doc).includes('total'), 'o documento completo tem dinheiro');
  const s = semDinheiro(doc);
  assert.deepStrictEqual(Object.keys(s).sort(), CHAVES_SEM_DINHEIRO.slice().sort());
  for (const k of todasAsChaves(s)) assert.ok(!PROIBIDAS.includes(k), 'chave de dinheiro na lista: ' + k);
  assert.deepStrictEqual(s.itens.map((i) => i.n), [1, 2, 3, 4]);
  for (const i of s.itens) for (const k of Object.keys(i)) assert.ok(CHAVES_ITEM_SEM_DINHEIRO.includes(k), 'item com chave fora da lista: ' + k);
  assert.strictEqual(s.foraDaLista, 1);
  assert.strictEqual(s.v, null);
  assert.strictEqual(semDinheiro(Object.assign({}, doc, { substituidoPor: ID2 })), null);
});
ok('semDinheiro: item sem preço leva semPreco true e nenhuma outra marca de preço', () => {
  const lista = mats(); lista[1] = { id: 'fita', nome: 'Fita de borda', unidade: 'm' };
  const r = calcular(sanear(projetoBase()), mapa(lista), 45, HOJE);
  const doc = montar({ calc: r, projeto: {}, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null }).ops[0].data;
  const s = semDinheiro(doc);
  assert.strictEqual(s.itens[1].semPreco, true);
  assert.strictEqual(s.itens[0].semPreco, undefined);
  assert.deepStrictEqual(s.incompleto, { semMateria: 0, semPreco: 1 });
});

// ---- paridade com a tela ----
const unidadeDoGrupo = (g, i) => (g.tipo === 'chapa' ? (i % 2 ? 'chapa' : 'm2') : g.tipo === 'fita' ? 'm' : g.tipo === 'ferragem' ? 'un' : 'm');
function compararParidade(c, r, nome) {
  const difs = [];
  assert.strictEqual(r.itens.length, c.itens.length, nome + ': número de itens');
  c.itens.forEach((ti, j) => {
    const si = r.itens[j];
    assert.strictEqual(si.qtd, ti.qtd, nome + ', item ' + (j + 1) + ' (' + ti.desc + '): quantidade');
    const dif = escala(si.total, 2) - BigInt(Math.round(ti.total * 100));
    if (dif !== 0n) difs.push('item ' + (j + 1) + ' (' + ti.desc + '): tela ' + ti.total + ', servidor ' + si.total);
    assert.ok(abs(dif) <= 1n, nome + ', item ' + (j + 1) + ': diferença de ' + dif + ' centavos');
  });
  const dt = escala(r.materiais, 2) - BigInt(Math.round(c.materiais * 100));
  assert.ok(abs(dt) <= BigInt(c.itens.length + 1), nome + ': materiais diferem ' + dt + ' centavos');
  return difs;
}
// o arquivo de exemplo: grupos do OpenCutList lidos pela própria tela, cada um com uma matéria-prima de unidade variada
function exemplo(tela) {
  const csv = fs.readFileSync(path.join(RAIZ, 'tools', 'fixtures', 'axiordos-orcamento.csv'), 'utf8');
  const grupos = tela.lerOpenCutList(csv).grupos;
  const lista = grupos.map((g, i) => ({ id: 'mp' + i, nome: g.nome, unidade: unidadeDoGrupo(g, i), preco: Math.round((10 + i * 7.3333) * 10000) / 10000, comprimentoChapa: 2750, larguraChapa: 1850 }));
  // grupo de fita não tem área (g.area é undefined): zero, como a conta usa (fita é por metro)
  const itens = grupos.map((g, i) => ({ desc: g.desc, origem: 'ocl', tipo: g.tipo, materialId: 'mp' + i, base: Object.assign({ area: g.area || 0, metros: g.metros || 0, pecas: g.pecas || 0 }, g.amb ? { amb: copia(g.amb) } : {}) }));
  return { lista, itens, grupos };
}
const TELA = carregarTela([], null);

ok('paridade: arquivo de exemplo (tools/fixtures/axiordos-orcamento.csv): quantidades iguais e totais a 1 centavo', () => {
  TELA.S.materiais = [];
  const ex = exemplo(TELA);
  assert.ok(ex.itens.length >= 3, 'o arquivo de exemplo deveria ter grupos');
  TELA.S.materiais = ex.lista; TELA.S.precif = null;
  const c = TELA.custoCalc({ perda: 15, folga: 10, mult: 2.2, itens: copia(ex.itens) });
  const r = calcular(sanear({ itens: copia(ex.itens), perda: 15, folga: 10 }), mapa(ex.lista), null, HOJE);
  const difs = compararParidade(c, r, 'arquivo de exemplo');
  console.log('  arquivo de exemplo: ' + ex.itens.length + ' itens; ' + (difs.length ? difs.length + ' com 1 centavo de diferença: ' + difs.join('; ') : 'totais iguais'));
});

ok('paridade: 2.000 casos sorteados (semente fixa): quantidades iguais e totais a 1 centavo', () => {
  let semente = 20261223;
  const rnd = () => { semente = (semente * 16807) % 2147483647; return semente / 2147483647; };
  const UN = ['chapa', 'm2', 'm', 'un', 'par', 'kg', 'l', 'cx'], TP = ['chapa', 'madeira', 'ferragem', 'fita'];
  let difs = 0, comparados = 0;
  for (let caso = 0; caso < 2000; caso++) {
    const nMats = 3, f = rnd() < 0.5;
    const lista = [];
    for (let i = 0; i < nMats; i++) {
      const med = rnd() < 0.3 ? {} : { comprimentoChapa: f ? 2750 : 2440, larguraChapa: f ? 1850 : 1220 }; // às vezes a chapa não tem medida no cadastro
      lista.push(Object.assign({ id: 'mp' + i, nome: 'Material ' + i, unidade: UN[Math.floor(rnd() * UN.length)], preco: Math.round(rnd() * 500 * 10000) / 10000 }, med));
    }
    const perda = Math.round(rnd() * 30 * 100) / 100, folga = Math.round(rnd() * 20 * 100) / 100;
    const n = 1 + Math.floor(rnd() * 8);
    // horas em metade dos casos (valor da hora sempre positivo: a conta da tela e a do servidor recusam zero com horas)
    const horas = rnd() < 0.5 ? { producao: Math.round(rnd() * 40 * 1000) / 1000, montagem: Math.round(rnd() * 10 * 1000) / 1000, valorHora: Math.round((30 + rnd() * 90) * 100) / 100 } : null;
    const itens = [];
    for (let k = 0; k < n; k++) {
      const tipo = TP[Math.floor(rnd() * 4)];
      const materialId = rnd() < 0.85 ? 'mp' + Math.floor(rnd() * nMats) : null;
      const base = rnd() < 0.85 ? { area: Math.round(rnd() * 60 * 1000) / 1000, metros: Math.round(rnd() * 200 * 10) / 10, pecas: Math.floor(rnd() * 50) } : null;
      itens.push({
        desc: 'Item ' + k, origem: rnd() < 0.8 ? 'ocl' : 'manual', tipo, materialId,
        qtd: Math.round(rnd() * 20 * 1000) / 1000, qtdManual: !!base && rnd() < 0.1,
        precoManual: Math.round(rnd() * 100 * 10000) / 10000, base,
      });
    }
    TELA.S.materiais = lista; TELA.S.precif = null;
    const c = TELA.custoCalc({ perda, folga, mult: 2.2, horas: copia(horas), itens: copia(itens) });
    const r = calcular(sanear({ itens: copia(itens), perda, folga, horas: copia(horas) }), mapa(lista), null, HOJE);
    try {
      difs += compararParidade(c, r, 'caso ' + caso).length; comparados += n;
      // o visto é o que a tela mostra: a conferência do servidor tem de passar
      conferirVisto(r, { total: c.total, itens: c.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) });
      // ida e volta: o rascunho que o servidor guarda, lido pela conta da tela, dá as mesmas quantidades e totais
      comparaIda(r, TELA.custoCalc(copia(r.rascunho)), 'caso ' + caso);
    }
    catch (e) { throw new Error('caso ' + caso + ': ' + e.message); }
  }
  console.log('  2.000 casos, ' + comparados + ' itens; diferenças de 1 centavo: ' + difs);
});

ok('tamanho: o documento do arquivo de exemplo, em JSON, fica abaixo de 30 KB', () => {
  TELA.S.materiais = [];
  const ex = exemplo(TELA);
  TELA.S.materiais = ex.lista;
  const r = calcular(sanear({ itens: copia(ex.itens), perda: 15, folga: 10 }), mapa(ex.lista), null, HOJE);
  const doc = montar({ calc: r, projeto: { valor: 1000 }, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: { nome: 'orcamento.csv', em: HOJE, linhas: 15 } }).ops[0].data;
  const tam = Buffer.byteLength(JSON.stringify(doc), 'utf8');
  console.log('  tamanho do documento do exemplo: ' + tam + ' bytes (limite 30.720)');
  assert.ok(tam < 30 * 1024, 'documento de ' + tam + ' bytes');
});

ok('base com área, metros ou peças null ou ausentes: vale 0 (a tela grava null na área da fita)', () => {
  const s = sanear({ itens: [{ desc: 'Fita', origem: 'ocl', tipo: 'fita', materialId: null, qtd: 0, base: { area: null, metros: 120.5 } }] });
  assert.strictEqual(s.itens[0].base.area, 0);
  assert.strictEqual(s.itens[0].base.pecas, 0);
  assert.strictEqual(s.itens[0].base.metros, 120.5);
  recusa(() => sanear({ itens: [{ desc: 'X', origem: 'ocl', base: { area: 'x', metros: 0, pecas: 0 } }] }), 'custo_invalido', 422);
});
// ---- correções do contrato PR 3 (rodada 1) ----
// ida e volta: o rascunho guardado, lido pela conta da tela, dá as mesmas quantidades e os mesmos totais (1 centavo por item)
function comparaIda(r, c2, nome) {
  assert.strictEqual(c2.itens.length, r.itens.length, nome + ': número de itens (ida e volta)');
  c2.itens.forEach((ti, j) => {
    const si = r.itens[j];
    assert.strictEqual(ti.qtd, si.qtd, nome + ', item ' + (j + 1) + ': quantidade (ida e volta)');
    assert.ok(Math.abs(Math.round(ti.total * 100) - Math.round(si.total * 100)) <= 1, nome + ', item ' + (j + 1) + ': total (ida e volta) tela ' + ti.total + ', servidor ' + si.total);
  });
  assert.ok(Math.abs(Math.round(c2.total * 100) - Math.round(r.total * 100)) <= c2.itens.length + 1, nome + ': total (ida e volta) tela ' + c2.total + ', servidor ' + r.total);
}
ok('escala: negativo dá null antes de arredondar (-1,005 e -0,005 com 2 casas)', () => {
  assert.strictEqual(escala(-1.005, 2), null);
  assert.strictEqual(escala(-0.005, 2), null);
  assert.strictEqual(escala('-0.005', 2), null);
  assert.strictEqual(escala(-0.0049, 2), null);
  assert.strictEqual(escala(-0, 2), 0n);
});
ok('valor da hora zero com horas > 0: 422 valor_hora, no projeto e no padrão; o zero do projeto não cai no padrão', () => {
  const p = projetoBase(); p.horas.valorHora = 0;
  recusa(() => calcular(sanear(p), mapa(mats()), 45, HOJE), 'valor_hora', 422);
  const q = projetoBase(); q.horas.valorHora = null;
  recusa(() => calcular(sanear(q), mapa(mats()), 0, HOJE), 'valor_hora', 422);
  assert.strictEqual(calcular(sanear(q), mapa(mats()), 45, HOJE).maoObra.total, 900);
  const z = projetoBase({ horas: { producao: 0, montagem: 0, valorHora: 0 } });
  assert.strictEqual(calcular(sanear(z), mapa(mats()), 0, HOJE).maoObra.total, 0);
});
ok('precoManual não vai para o rascunho quando há matéria-prima; a conta da tela dá o mesmo total (matéria sem preço)', () => {
  const lista = mats(); lista[2] = { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un' };
  const p = projetoBase(); p.itens[2].precoManual = 5;
  const r = calcular(sanear(p), mapa(lista), 45, HOJE);
  assert.strictEqual(r.itens[2].preco, 0);
  assert.ok(!('precoManual' in r.rascunho.itens[2]), 'o rascunho levou o precoManual');
  const c = carregarTela(lista, null).custoCalc(copia(r.rascunho));
  assert.strictEqual(c.itens[2].preco, 0);
  assert.strictEqual(Math.round(c.total * 100), Math.round(r.total * 100));
});
ok('preço zero no cadastro é sem preço (sem, semPreco 1, foto guarda 0); sem preço nenhum, a foto guarda null', () => {
  const lista = mats(); lista[0] = Object.assign({}, lista[0], { preco: 0 });
  const r = calcular(sanear(projetoBase()), mapa(lista), 45, HOJE);
  assert.strictEqual(r.itens[0].precoOrigem, 'sem');
  assert.strictEqual(r.itens[0].total, 0);
  assert.deepStrictEqual(r.incompleto, { semMateria: 0, semPreco: 1 });
  assert.strictEqual(r.rascunho.itens[0].precoSalvo.preco, 0);
  const l2 = mats(); delete l2[0].preco;
  const r2 = calcular(sanear(projetoBase()), mapa(l2), 45, HOJE);
  assert.strictEqual(r2.itens[0].precoOrigem, 'sem');
  assert.strictEqual(r2.rascunho.itens[0].precoSalvo.preco, null);
});
ok('precoOrigem nota: notaChave, precoEm e fornecedor são os da última entrada do histórico', () => {
  const lista = mats();
  lista[0] = Object.assign({}, lista[0], { precoOrigem: 'nota', precoEm: '2026-11-02', fornecedor: 'Madeireira X', historico: [
    { data: '2026-10-01', preco: 300, notaId: 'NFE-1', item: 1, fornecedor: 'Antiga' },
    { data: '2026-12-01', preco: 318, notaId: 'NFE-2', item: 3, fornecedor: 'Nova Madeira' }] });
  const it = calcular(sanear(projetoBase()), mapa(lista), 45, HOJE).itens[0];
  assert.deepStrictEqual([it.precoOrigem, it.notaChave, it.precoEm, it.fornecedor], ['nota', 'NFE-2', '2026-12-01', 'Nova Madeira']);
});
ok('nomeSk e nome do arquivo cortados em 200; nome de ambiente cortado em 120, e os que ficam iguais somam', () => {
  const longo = 'x'.repeat(300);
  const amb = {};
  amb[longo] = { area: 1, metros: 0, pecas: 1 };
  amb['x'.repeat(120) + 'zzz'] = { area: 2, metros: 0, pecas: 2 };
  const it = Object.assign(itemOk(), { nomeSk: longo, base: { area: 0, metros: 0, pecas: 4, amb } });
  const s = sanear({ itens: [it], arquivo: { nome: longo, em: HOJE, linhas: 3 } });
  assert.strictEqual(s.itens[0].nomeSk.length, 200);
  assert.strictEqual(s.arquivo.nome.length, 200);
  assert.deepStrictEqual(Object.keys(s.itens[0].base.amb), ['x'.repeat(120)]);
  assert.deepStrictEqual(s.itens[0].base.amb['x'.repeat(120)], { area: 3, metros: 0, pecas: 3 });
});
ok('mais de 200 ambientes continua recusado, com a mensagem que manda corrigir no desenho e importar de novo', () => {
  const amb = {};
  for (let i = 0; i < 201; i++) amb['A' + i] = { area: 0, metros: 0, pecas: 0 };
  const e = recusa(() => sanear({ itens: [Object.assign(itemOk(), { base: { area: 0, metros: 0, pecas: 0, amb } })] }), 'custo_invalido', 422);
  assert.ok(e.message.includes('Corrija os ambientes no desenho') && e.message.includes('importe o orçamento de novo'), e.message);
});
ok('rascunho com todos os campos: deepStrictEqual com o esperado (sem precoManual na matéria; amb, nomeSk, rt, mult e arquivo guardados)', () => {
  const p = {
    perda: 20, folga: 5, mult: 2.5, rt: 0.06,
    horas: { producao: 10.5, montagem: 4.25, valorHora: 60 },
    arquivo: { nome: 'cozinha.csv', em: '2026-12-20', linhas: 12 },
    itens: [{ desc: 'Lateral 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', nomeSk: 'MDF 18 Branco', qtd: 0, precoManual: 5, qtdManual: false,
      base: { area: 10, metros: 0, pecas: 4, amb: { Cozinha: { area: 6, metros: 0, pecas: 2 }, Sala: { area: 4, metros: 0, pecas: 2 } } } }],
  };
  const r = calcular(sanear(p), mapa(mats()), 45, HOJE);
  assert.deepStrictEqual(r.rascunho, {
    itens: [{ desc: 'Lateral 18 mm', origem: 'ocl', materialId: 'mdf', qtd: 3, tipo: 'chapa', nomeSk: 'MDF 18 Branco',
      base: { area: 10, metros: 0, pecas: 4, amb: { Cozinha: { area: 6, metros: 0, pecas: 2 }, Sala: { area: 4, metros: 0, pecas: 2 } } },
      precoSalvo: { materialId: 'mdf', nome: 'MDF Branco TX', preco: 318, unidade: 'chapa', em: HOJE, comprimentoChapa: 2750, larguraChapa: 1850 } }],
    perda: 20, folga: 5, mult: 2.5, rt: 0.06, arquivo: { nome: 'cozinha.csv', em: '2026-12-20', linhas: 12 },
    total: 1839, materiais: 954, horas: { producao: 10.5, montagem: 4.25, valorHora: 60 }, precosEm: HOJE, atualizadoEm: HOJE,
  });
  comparaIda(r, carregarTela(mats(), null).custoCalc(copia(r.rascunho)), 'todos os campos');
});
ok('ida e volta no arquivo de exemplo: o rascunho lido pela conta da tela dá as mesmas quantidades e totais', () => {
  TELA.S.materiais = [];
  const ex = exemplo(TELA);
  const r = calcular(sanear({ itens: copia(ex.itens), perda: 15, folga: 10 }), mapa(ex.lista), null, HOJE);
  comparaIda(r, carregarTela(ex.lista, null).custoCalc(copia(r.rascunho)), 'arquivo de exemplo');
});
ok('409 "números" se resolve reenviando extra.calculado como visto: quantidade digitada 2,3333 e matéria que perdeu o preço', () => {
  // 2,3333 entra como 2,333 (3 casas); a tela soma 2.333,30 e o servidor 2.333,00: 30 centavos, acima de 2 centavos de tolerância
  const lista1 = [{ id: 'cor', nome: 'Corrediça 45', unidade: 'un', preco: 1000 }];
  const p1 = { itens: [{ desc: 'Corrediça', origem: 'ocl', tipo: 'ferragem', materialId: 'cor', qtd: 2.3333, qtdManual: true }] };
  const r1 = calcular(sanear(p1), mapa(lista1), 45, HOJE);
  assert.strictEqual(r1.itens[0].qtd, 2.333);
  const e1 = recusa(() => conferirVisto(r1, { total: 2333.3, itens: [{ qtd: 2.3333, preco: 1000 }] }), 'numeros', 409);
  const reenv1 = { total: e1.extra.calculado.total, itens: e1.extra.calculado.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) };
  conferirVisto(calcular(sanear(p1), mapa(lista1), 45, HOJE), reenv1);
  // a pessoa viu o MDF a 318; o cadastro ficou sem preço
  const vistoAntes = () => ({ total: 3264.8, itens: [{ qtd: 6, preco: 318 }, { qtd: 120, preco: 0.84 }, { qtd: 40, preco: 8.9 }] });
  const lista2 = mats(); delete lista2[0].preco;
  const r2 = calcular(sanear(projetoBase()), mapa(lista2), 45, HOJE);
  const e2 = recusa(() => conferirVisto(r2, vistoAntes()), 'numeros', 409);
  const reenv2 = { total: e2.extra.calculado.total, itens: e2.extra.calculado.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) };
  conferirVisto(calcular(sanear(projetoBase()), mapa(lista2), 45, HOJE), reenv2);
});
ok('semDinheiro: chapa, desenho e arquivo saem só com os campos listados; campo estranho dentro deles não sai', () => {
  const r = calcular(sanear(projetoBase()), mapa(mats()), 45, HOJE);
  const desenho = { versao: 'v1', idGravacao: 'g1', gravadoEm: AGORA, enviadoEm: AGORA, segredo: 'x' };
  const arquivo = { nome: 'a.csv', em: HOJE, linhas: 2, total: 99 };
  const doc = montar({ calc: r, projeto: {}, projetoId: 'p1', atual: null, id: ID1, motivo: '', agora: AGORA, por: 'Ana', desenho, arquivo }).ops[0].data;
  doc.itens[0].chapa.extra = 'lixo';
  const s = semDinheiro(doc);
  assert.deepStrictEqual(Object.keys(s.desenho).sort(), ['enviadoEm', 'gravadoEm', 'idGravacao', 'versao']);
  assert.deepStrictEqual(Object.keys(s.arquivo).sort(), ['em', 'linhas', 'nome']);
  assert.deepStrictEqual(Object.keys(s.itens[0].chapa).sort(), ['comprimento', 'largura']);
  const txt = JSON.stringify(s);
  assert.ok(!txt.includes('segredo') && !txt.includes('"total":99') && !txt.includes('lixo'), 'campo estranho saiu');
});
console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Custo previsto (parte A): tudo certo (' + passou + ' testes).');
process.exit(falhas ? 1 : 0);
