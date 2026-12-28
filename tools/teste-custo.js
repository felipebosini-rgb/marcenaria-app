// Custo do móvel e preço sugerido (web/index.html, trecho entre /*@@CUSTO-INICIO@@ e /*@@CUSTO-FIM@@*/), rodado fora do
// navegador: leitura do CSV do OpenCutList com ambiente, mão de obra, rateio em centavos, composição do preço que fecha
// centavo a centavo e custo por ambiente. Uso: node tools/teste-custo.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = require('../servidor/tela').ler(path.join(__dirname, '..', 'web', 'index.html'));
const i = html.indexOf('/*@@CUSTO-INICIO@@'), j = html.indexOf('/*@@CUSTO-FIM@@*/');
if (i < 0 || j < i) { console.error('FALHOU: marcadores do custo não achados em web/index.html'); process.exit(1); }

const HOJE = '2026-12-23';

function carregar(materiais, precif) {
  const ctx = {
    todayISO: () => HOJE,
    S: { materiais: materiais || [], precif: precif || null },
    UNIDADES: { chapa: 'chapa', m2: 'm²', m: 'metro', un: 'unidade' },
    normaliza: (t) => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(),
    areaChapa: (m) => (Number(m && m.comprimentoChapa) || 2750) * (Number(m && m.larguraChapa) || 1850) / 1e6,
  };
  ctx.matById = (id) => ctx.S.materiais.find((m) => m.id === id);
  vm.createContext(ctx);
  vm.runInContext(html.slice(i, j), ctx);
  return ctx;
}

let falhas = 0, passou = 0;
const ok = (n, fn) => { try { fn(); passou++; console.log('PASSOU ' + n); } catch (e) { falhas++; console.log('FALHOU ' + n + ' → ' + e.message); } };
const cent = (v) => Math.round(v * 100);

const Q = { disponivel: true, aliquotaDas: 0.045, fixos: 0.11, comissao: 0.05, frete: 0, margem: 0.2, rt: 0, valorHora: 45 };

ok('composição: materiais + mão de obra + imposto + fixos + RT + comissão + lucro = preço, centavo a centavo (2.000 casos)', () => {
  const c = carregar();
  let semente = 7; const rnd = () => { semente = (semente * 16807) % 2147483647; return semente / 2147483647; };
  for (let k = 0; k < 2000; k++) {
    const q = { aliquotaDas: Math.round(rnd() * 0.19 * 1e6) / 1e6, fixos: Math.round(rnd() * 0.3 * 1e4) / 1e4, comissao: Math.round(rnd() * 0.1 * 1000) / 1000, frete: Math.round(rnd() * 0.05 * 1000) / 1000, margem: Math.round(rnd() * 0.3 * 1000) / 1000 };
    const mat = Math.round(rnd() * 8000000) / 100, mo = Math.round(rnd() * 500000) / 100, rt = Math.round(rnd() * 0.15 * 1000) / 1000;
    const r = c.composicaoPreco(mat, mo, q, rt);
    if (!r) { assert.ok(q.aliquotaDas + q.fixos + q.comissao + q.frete + q.margem + rt >= 0.95); continue; }
    const soma = ['materiais', 'maoObra', 'das', 'fixos', 'rt', 'comissao', 'frete', 'lucro'].reduce((t, x) => t + cent(r[x]), 0);
    assert.strictEqual(soma, cent(r.preco), JSON.stringify({ q, mat, mo, rt, r }));
    // cada parte fica a 1 centavo da porcentagem dela sobre o preço; nenhuma negativa
    for (const [x, pc] of [['das', q.aliquotaDas], ['fixos', q.fixos], ['rt', rt], ['comissao', q.comissao], ['frete', q.frete], ['lucro', q.margem]]) {
      assert.ok(Math.abs(cent(r[x]) - r.preco * 100 * pc) <= 1 + 1e-6 && r[x] >= 0, x + ' ' + JSON.stringify({ q, mat, mo, rt, r }));
    }
    assert.ok(r.minimo <= r.preco + 1e-9);
  }
});

ok('composição de exemplo: custo 10.000 (8.000 materiais + 2.000 mão de obra), DAS 4,5%, fixos 11%, RT 10%, comissão 5%, margem 20%', () => {
  const r = carregar().composicaoPreco(8000, 2000, Q, 0.1);
  // 10.000 ÷ (1 − 0,505) = 20.202,02
  assert.deepStrictEqual([r.preco, r.das, r.fixos, r.rt, r.comissao], [20202.02, 909.09, 2222.22, 2020.2, 1010.1]);
  assert.strictEqual(cent(r.lucro), cent(20202.02) - 1000000 - 90909 - 222222 - 202020 - 101010);
  // mínimo sem prejuízo: sem a margem, 10.000 ÷ (1 − 0,305)
  assert.strictEqual(r.minimo, Math.round(1000000 / 0.695) / 100);
});

ok('margem 0: lucro nunca negativo (custos de R$ 0,01 a R$ 5.000) e o preço é o mínimo', () => {
  const c = carregar();
  for (let k = 1; k <= 500000; k += 997) {
    const r = c.composicaoPreco(k / 100, 0, { aliquotaDas: 0.0731, fixos: 0.1234, comissao: 0.035, frete: 0.017, margem: 0 }, 0.07);
    assert.ok(r.lucro === 0 && r.preco === r.minimo, JSON.stringify(r));
  }
});

ok('RT fora da faixa (vinda da API) fica entre 0% e 50%', () => {
  const c = carregar();
  assert.strictEqual(c.composicaoPreco(100, 0, { margem: 0.2 }, -0.5).rt, 0);
  assert.strictEqual(JSON.stringify(c.composicaoPreco(100, 0, { margem: 0.2 }, 9)), JSON.stringify(c.composicaoPreco(100, 0, { margem: 0.2 }, 0.5)));
});

ok('composição: porcentagens juntas a partir de 95% não dão preço', () => {
  assert.strictEqual(carregar().composicaoPreco(100, 0, { aliquotaDas: 0.1, margem: 0.5, comissao: 0.2, fixos: 0.15 }, 0), null);
});

ok('rateio pelo maior resto: soma exata, peso zero não recebe, sem pesos vai tudo para o último', () => {
  const c = carregar();
  assert.deepStrictEqual(Array.from(c.rateioPesos(100, [1, 1, 1])), [34, 33, 33]);
  assert.deepStrictEqual(Array.from(c.rateioPesos(1001, [3, 0, 1])), [751, 0, 250]);
  assert.deepStrictEqual(Array.from(c.rateioPesos(500, [0, 0])), [0, 500]);
});

const CSV = [
  'Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura;Borda Ymin;Borda Ymax;Etiquetas',
  'MDF Branco TX;Painel;2;1000 mm;500 mm;18 mm;Fita Branca;;Cozinha',
  'MDF Branco TX;Painel;1;2000 mm;500 mm;18 mm;Fita Branca;Fita Branca;Dormitório, Casal',
  'MDF Branco TX;Painel;1;500 mm;500 mm;18 mm;;;',
  'Dobradiça 35 mm;Ferragem;4;;;;;;Cozinha',
].join('\n');

ok('OpenCutList com etiqueta: material somado no todo e separado por ambiente (área, metros de fita e peças)', () => {
  const c = carregar();
  const r = c.lerOpenCutList(CSV);
  const mdf = r.grupos.find((g) => g.nome === 'MDF Branco TX'), fita = r.grupos.find((g) => g.nome === 'Fita Branca'), dob = r.grupos.find((g) => g.nome === 'Dobradiça 35 mm');
  assert.strictEqual(Math.round(mdf.area * 1000) / 1000, 2.25);
  assert.deepStrictEqual(Object.keys(mdf.amb), ['Cozinha', 'Dormitório']);
  assert.strictEqual(Math.round(mdf.amb.Cozinha.area * 1000) / 1000, 1);
  assert.strictEqual(Math.round(mdf.amb['Dormitório'].area * 1000) / 1000, 1);
  assert.strictEqual(Math.round(fita.metros * 100) / 100, 6);
  assert.deepStrictEqual([fita.amb.Cozinha.metros, fita.amb['Dormitório'].metros].map((x) => Math.round(x * 100) / 100), [2, 4]);
  assert.strictEqual(dob.amb.Cozinha.pecas, 4);
});

ok('OpenCutList sem coluna de etiqueta: nada de ambiente (como antes)', () => {
  const c = carregar();
  const r = c.lerOpenCutList(CSV.split('\n').map((l) => l.split(';').slice(0, 8).join(';')).join('\n'));
  assert.ok(r.grupos.every((g) => !g.amb));
});

function custoDe(c, materiais) {
  const r = c.lerOpenCutList(CSV);
  return { perda: 0, folga: 0, mult: 2.2, itens: r.grupos.map((g) => ({ desc: g.desc, origem: 'ocl', tipo: g.tipo, materialId: (materiais.find((m) => m.nome === g.nome) || {}).id || null, base: Object.assign({ area: g.area, metros: g.metros, pecas: g.pecas }, g.amb ? { amb: g.amb } : {}) })) };
}
const MATS = [{ id: 'm1', nome: 'MDF Branco TX', unidade: 'm2', preco: 100 }, { id: 'm2', nome: 'Fita Branca', unidade: 'm', preco: 2.5 }, { id: 'm3', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 12 }];

ok('custo por ambiente: soma de todos os ambientes = custo total; peça sem etiqueta, item à mão e mão de obra em "Geral"', () => {
  const c = carregar(MATS, Q);
  const k = custoDe(c, MATS);
  k.itens.push({ desc: 'Frete', origem: 'manual', materialId: null, qtd: 1, precoManual: 150 });
  k.horas = { producao: 10, montagem: 6, valorHora: null };
  c.custoCalc(k);
  // materiais: 2,25 m² × 100 + 6 m × 2,50 + 4 × 12 + 150 = 438; mão de obra 16 h × 45 (padrão) = 720
  assert.deepStrictEqual([k.materiais, k.maoObra, k.total], [438, 720, 1158]);
  const L = c.custoPorAmbiente(k);
  assert.deepStrictEqual(Array.from(L, (a) => a.nome), ['Cozinha', 'Dormitório', 'Geral']);
  // Cozinha: 100 de MDF + 5 de fita + 48 de dobradiças; Dormitório: 100 + 10; Geral: 25 (MDF sem etiqueta) + 150 + 720
  assert.deepStrictEqual(Array.from(L, (a) => a.custo), [153, 110, 895]);
  assert.strictEqual(cent(L.reduce((t, a) => t + a.custo, 0)), cent(k.total));
});

ok('projeto antigo (sem horas nem RT): o total é o mesmo de antes, só dos materiais', () => {
  const c = carregar(MATS, Q);
  const k = custoDe(c, MATS);
  c.custoCalc(k);
  assert.deepStrictEqual([k.maoObra, k.total, k.materiais], [0, 288, 288]);
});

ok('valor da hora do projeto vence o padrão da empresa; sem padrão nem valor, mão de obra 0', () => {
  const c = carregar(MATS, Q);
  const k = { itens: [], perda: 0, folga: 0, horas: { producao: 2, montagem: 1, valorHora: 60 } };
  c.custoCalc(k); assert.strictEqual(k.maoObra, 180);
  const c2 = carregar(MATS, null);
  const k2 = { itens: [], perda: 0, folga: 0, horas: { producao: 2, montagem: 1, valorHora: null } };
  c2.custoCalc(k2); assert.strictEqual(k2.maoObra, 0);
});

ok('etiquetas com nome de propriedade do JavaScript (constructor, __proto__, toString) e "cozinha"/"Cozinha": soma fecha, nada no protótipo', () => {
  const c = carregar(MATS, Q);
  const csv = ['Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura;Etiquetas',
    'MDF Branco TX;Painel;1;1000 mm;1000 mm;18 mm;constructor', 'MDF Branco TX;Painel;1;1000 mm;1000 mm;18 mm;__proto__',
    'MDF Branco TX;Painel;1;1000 mm;1000 mm;18 mm;toString', 'MDF Branco TX;Painel;1;1000 mm;1000 mm;18 mm;Cozinha', 'MDF Branco TX;Painel;1;1000 mm;1000 mm;18 mm;cozinha'].join('\n');
  const g = c.lerOpenCutList(csv).grupos[0];
  const k = { perda: 0, folga: 0, itens: [{ desc: g.desc, origem: 'ocl', tipo: g.tipo, materialId: 'm1', base: { area: g.area, metros: g.metros, pecas: g.pecas, amb: JSON.parse(JSON.stringify(g.amb)) } }] };
  c.custoCalc(k);
  const L = c.custoPorAmbiente(k);
  assert.deepStrictEqual(Array.from(L, (a) => a.nome), ['constructor', '__proto__', 'toString', 'Cozinha']);
  assert.deepStrictEqual(Array.from(L, (a) => a.custo), [100, 100, 100, 200]);
  assert.strictEqual(vm.runInContext('({}).area', vm.createContext({})), undefined);
  assert.strictEqual(vm.runInContext('typeof ({}).area', c), 'undefined');
});

// ---- preços salvos: cada item guarda a foto do cadastro usada na conta (o custo salvo não muda sozinho) ----
const copia = (x) => JSON.parse(JSON.stringify(x));
function cadastro() {
  return [
    { id: 'mdf', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850 },
    { id: 'fita', nome: 'Fita de borda', unidade: 'm', preco: 0.84 },
    { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 8.9 },
  ];
}
// base: MDF 25,5 m² com perda 15% (6 chapas), fita 109,1 m com folga 10% (120 m), 40 dobradiças, 20 h a R$ 45 = 3.264,80
function projetoBase() {
  return { perda: 15, folga: 10, horas: { producao: 20, montagem: 0, valorHora: 45 }, itens: [
    { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, pecas: 20 } },
    { desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { metros: 109.1 } },
    { desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { pecas: 40 } },
  ] };
}

ok('preços salvos 1: salva com o MDF a 318; muda o MDF para 349,80 e recalcula: total 3.264,80 e item 1.908,00; custoMudancas: 1 item, total 3.455,60, diferença 190,80, e o custo não muda', () => {
  const mats = cadastro();
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  const gravado = copia(k);
  mats[0].preco = 349.8;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.total), 326480, JSON.stringify(vivo));
  assert.strictEqual(cent(vivo.itens[0].total), 190800);
  const antes = copia(vivo);
  const r = c.custoMudancas(vivo);
  assert.strictEqual(r.lista.length, 1);
  assert.strictEqual(r.lista[0].tipo, 'mudou');
  assert.strictEqual(r.lista[0].materialId, 'mdf');
  assert.strictEqual(cent(r.total), 345560);
  assert.strictEqual(cent(r.diferenca), 19080);
  assert.deepStrictEqual(copia(vivo), antes);
});

ok('preços salvos 2: custoAtualizaPrecos leva o total a 3.455,60; depois não há mais mudança', () => {
  const mats = cadastro();
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  const gravado = copia(k);
  mats[0].preco = 349.8;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.strictEqual(cent(c.custoAtualizaPrecos(vivo).total), 345560);
  assert.strictEqual(c.custoMudancas(vivo).lista.length, 0);
});

ok('preços salvos 3: unidade do MDF passa de chapa para m², ou o tamanho da chapa muda: o total fica e aparece em custoMudancas', () => {
  let mats = cadastro(), c = carregar(mats, Q), k = projetoBase(); c.custoCalc(k);
  let g = copia(k);
  mats[0].unidade = 'm2';
  let vivo = copia(g); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.total), 326480);
  let r = c.custoMudancas(vivo);
  assert.deepStrictEqual(Array.from(r.lista, (x) => [x.materialId, x.tipo, x.unidadeMudou]), [['mdf', 'mudou', true]]);
  mats = cadastro(); c = carregar(mats, Q); k = projetoBase(); c.custoCalc(k); g = copia(k);
  mats[0].comprimentoChapa = 2440; mats[0].larguraChapa = 1220;
  vivo = copia(g); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.total), 326480);
  r = c.custoMudancas(vivo);
  assert.deepStrictEqual(Array.from(r.lista, (x) => [x.materialId, x.tipo, x.unidadeMudou]), [['mdf', 'mudou', false]]);
  // com a unidade m² a R$ 62,50: a quantidade é a área com a perda, e o total do item é quantidade × preço
  const mats2 = cadastro(), c2 = carregar(mats2, Q), k2 = projetoBase(); c2.custoCalc(k2);
  const g2 = copia(k2);
  mats2[0].unidade = 'm2'; mats2[0].preco = 62.5;
  const v2 = copia(g2); c2.custoAtualizaPrecos(v2);
  assert.strictEqual(v2.itens[0].unBase, 'm2');
  assert.strictEqual(v2.itens[0].qtd, Math.round(25.5 * 1.15 * 100) / 100);
  assert.strictEqual(cent(v2.itens[0].total), cent(v2.itens[0].qtd * 62.5));
  // chapa 2440 × 1220: 25,5 m² com 15% de perda dão 29,325 ÷ 2,9768 = 9,85, então 10 chapas a R$ 318,00
  const mats3 = cadastro(), c3 = carregar(mats3, Q), k3 = projetoBase(); c3.custoCalc(k3);
  const g3 = copia(k3);
  mats3[0].comprimentoChapa = 2440; mats3[0].larguraChapa = 1220;
  const v3 = copia(g3); c3.custoAtualizaPrecos(v3);
  assert.strictEqual(v3.itens[0].qtd, 10);
  assert.strictEqual(cent(v3.itens[0].total), cent(10 * 318));
});

ok('preços salvos 4: MDF excluído ou sem preço hoje: item fica com a foto salva, aparece em custoMudancas e atualizar mantém', () => {
  let mats = cadastro(), c = carregar(mats, Q), k = projetoBase(); c.custoCalc(k);
  let g = copia(k);
  mats.splice(0, 1);
  let vivo = copia(g); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.itens[0].total), 190800);
  let r = c.custoMudancas(vivo);
  assert.deepStrictEqual(Array.from(r.lista, (x) => [x.tipo, x.nome]), [['excluida', 'MDF Branco TX']]);
  assert.strictEqual(cent(c.custoAtualizaPrecos(vivo).total), 326480);
  mats = cadastro();
  c = carregar(mats, Q); k = projetoBase(); c.custoCalc(k); g = copia(k);
  delete mats[0].preco;
  vivo = copia(g); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.itens[0].total), 190800);
  r = c.custoMudancas(vivo);
  assert.deepStrictEqual(Array.from(r.lista, (x) => [x.tipo, x.nome]), [['semPreco', 'MDF Branco TX']]);
  assert.strictEqual(cent(c.custoAtualizaPrecos(vivo).total), 326480);
});

ok('preços salvos 5: projeto antigo (sem foto, sem precosEm): custoLegado devolve salvo e hoje; preço igual, custo novo ou só itens à mão: null', () => {
  const mats = cadastro(); mats[0].preco = 349.8;
  const c = carregar(mats, Q);
  const antigo = projetoBase(); antigo.total = 3264.8; antigo.atualizadoEm = '2026-11-02';
  const L = c.custoLegado(antigo);
  assert.strictEqual(L.salvo, 3264.8);
  assert.strictEqual(cent(L.hoje), 345560);
  assert.strictEqual(L.em, '2026-11-02');
  const igual = cadastro(); const c2 = carregar(igual, Q);
  const antigo2 = projetoBase(); antigo2.total = 3264.8;
  assert.strictEqual(c2.custoLegado(antigo2), null);
  const novo = projetoBase(); novo.total = 3264.8; novo.precosEm = '2026-11-02';
  assert.strictEqual(c.custoLegado(novo), null);
  const amao = { perda: 0, folga: 0, total: 150, itens: [{ desc: 'Frete', origem: 'manual', materialId: null, qtd: 1, precoManual: 150 }] };
  assert.strictEqual(c.custoLegado(amao), null);
});

ok('preços salvos 6: trocar a matéria-prima de um item usa o de hoje só nele; voltar devolve o salvo; item novo com a mesma matéria-prima usa o salvo', () => {
  const mats = cadastro(); mats.push({ id: 'freijo', nome: 'MDF Freijó', unidade: 'chapa', preco: 400, comprimentoChapa: 2750, larguraChapa: 1850 });
  const c = carregar(mats, Q);
  const k = projetoBase(); k.itens.push({ desc: 'MDF Branco TX · 18 mm (peça)', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 1, pecas: 1 } });
  c.custoCalc(k);
  const gravado = copia(k);
  mats[0].preco = 349.8;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.strictEqual(vivo.itens[0].preco, 318);
  assert.strictEqual(vivo.itens[3].preco, 318);
  vivo.itens[0].materialId = 'freijo'; c.custoCalc(vivo);
  assert.strictEqual(vivo.itens[0].preco, 400);
  assert.strictEqual(vivo.itens[3].preco, 318, 'o outro item com MDF continua com o preço salvo');
  vivo.itens[0].materialId = 'mdf'; c.custoCalc(vivo);
  assert.strictEqual(vivo.itens[0].preco, 318, 'voltou: preço salvo');
  vivo.itens.push({ desc: 'MDF Branco TX · nova', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 1, pecas: 1 } });
  c.custoCalc(vivo);
  assert.strictEqual(vivo.itens[4].preco, 318, 'item novo (reimportação): preço salvo');
});

ok('preços salvos 7: fita 0,8433 → 0,8441 aparece como mudança', () => {
  const mats = cadastro(); mats[1].preco = 0.8433;
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  const gravado = copia(k);
  mats[1].preco = 0.8441;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.deepStrictEqual(Array.from(c.custoMudancas(vivo).lista, (x) => [x.materialId, x.tipo, x.antes, x.agora]), [['fita', 'mudou', 0.8433, 0.8441]]);
});

ok('precosEm: a data mais antiga entre os itens; sem matéria-prima no custo, hoje', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase();
  k.itens[0].precoSalvo = { materialId: 'mdf', nome: 'MDF', preco: 318, unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, em: '2026-11-20' };
  k.itens[1].precoSalvo = { materialId: 'fita', nome: 'Fita', preco: 0.84, unidade: 'm', em: '2026-11-02' };
  c.custoCalc(k);
  assert.strictEqual(c.custoPrecosEm(k), '2026-11-02');
  assert.strictEqual(c.custoPrecosEm({ itens: [{ desc: 'Frete', origem: 'manual', materialId: null, qtd: 1, precoManual: 150 }] }), HOJE);
});

ok('preços salvos 8: projeto antigo com MDF excluída, ou MDF sem preço: semPreco 1 e hoje 1.356,80', () => {
  let mats = cadastro(); mats.splice(0, 1);
  let c = carregar(mats, Q);
  let antigo = projetoBase(); antigo.total = 3264.8;
  let L = c.custoLegado(antigo);
  assert.strictEqual(L.semPreco, 1);
  assert.strictEqual(cent(L.hoje), 135680);
  mats = cadastro(); delete mats[0].preco;
  c = carregar(mats, Q);
  antigo = projetoBase(); antigo.total = 3264.8;
  L = c.custoLegado(antigo);
  assert.strictEqual(L.semPreco, 1);
  assert.strictEqual(cent(L.hoje), 135680);
});

ok('preços salvos 9: atualizar renova a data das fotos que têm preço hoje; com tudo igual, a data mostrada é a de hoje', () => {
  const mats = cadastro();
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  k.itens.forEach((it) => { it.precoSalvo.em = '2026-11-02'; });
  const gravado = copia(k);
  mats[0].preco = 349.8;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.deepStrictEqual(copia(c.custoDatasPrecos(vivo)), { de: '2026-11-02', ate: '2026-11-02' });
  c.custoAtualizaPrecos(vivo);
  assert.deepStrictEqual(copia(c.custoDatasPrecos(vivo)), { de: HOJE, ate: HOJE });
});

ok('preços salvos 10: custoSemPreco: MDF excluída em projeto antigo conta 1; trocada para outra matéria-prima com preço e recalculada, 0', () => {
  const mats = cadastro(); mats.splice(0, 1);
  mats.push({ id: 'freijo', nome: 'MDF Freijó', unidade: 'chapa', preco: 400, comprimentoChapa: 2750, larguraChapa: 1850 });
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  assert.strictEqual(c.custoSemPreco(k), 1);
  k.itens[0].materialId = 'freijo'; c.custoCalc(k);
  assert.strictEqual(k.itens[0].preco, 400);
  assert.strictEqual(c.custoSemPreco(k), 0);
});

ok('preços salvos 11: MDF excluída com precoManual 50 no item: custoSemPreco 0 e zerado false; sem precoManual: zerado true', () => {
  const mats = cadastro(); mats.splice(0, 1);
  const c = carregar(mats, Q);
  const k = projetoBase(); k.itens[0].precoManual = 50; c.custoCalc(k);
  assert.strictEqual(c.custoSemPreco(k), 0);
  assert.deepStrictEqual(Array.from(c.custoCompara(k), (x) => [x.tipo, x.zerado]), [['excluida', false]]);
  const k2 = projetoBase(); c.custoCalc(k2);
  assert.strictEqual(c.custoSemPreco(k2), 1);
  assert.deepStrictEqual(Array.from(c.custoCompara(k2), (x) => [x.tipo, x.zerado]), [['excluida', true]]);
});

// ---- troca do orçamento importado: o que muda antes de trocar (custoComparaImporta não altera o custo) ----
// novos = os itens do OpenCutList do arquivo novo (mesma forma que oclItens devolve)
ok('troca 1: MDF de 25,5 m² para 30 m² (perda 15): 6 → 7 chapas, porQtd 318, porPreco 0, diferença 318, 1 em mudaram; c não muda', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase(); c.custoCalc(k);
  const antes = copia(k);
  const novos = projetoBase().itens; novos[0].base = { area: 30, pecas: 20 };
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.antes), cent(r.depois), r.diferenca, r.porQtd, r.porPreco], [326480, 358280, 318, 318, 0], JSON.stringify(r));
  assert.deepStrictEqual(Array.from(r.mudaram, (x) => [x.nome, x.un, x.qtdAntes, x.qtdDepois, x.totalAntes, x.totalDepois]), [['MDF Branco TX', 'chapa', 6, 7, 1908, 2226]]);
  assert.deepStrictEqual([r.entraram.length, r.sairam.length, r.iguais], [0, 0, 2]);
  assert.deepStrictEqual(copia(k), antes);
});

ok('troca 2: MDF guardado a 318 e cadastro a 349,80: o mesmo resultado (preço salvo mantido)', () => {
  const mats = cadastro();
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  const gravado = copia(k);
  mats[0].preco = 349.8;
  const vivo = copia(gravado); c.custoCalc(vivo);
  assert.strictEqual(cent(vivo.total), 326480);
  const novos = projetoBase().itens; novos[0].base = { area: 30, pecas: 20 };
  const r = c.custoComparaImporta(vivo, novos);
  assert.deepStrictEqual([cent(r.depois), r.porQtd, r.porPreco, r.diferenca], [358280, 318, 0, 318], JSON.stringify(r));
  assert.strictEqual(r.mudaram.length, 1);
});

ok('troca 3: sai a dobradiça, entra a corrediça (com matéria-prima) e um parafuso sem matéria-prima: tudo em porQtd, soma exata; semPreco só no parafuso', () => {
  const mats = cadastro(); mats.push({ id: 'cor', nome: 'Corrediça 45 cm', unidade: 'un', preco: 20 });
  const c = carregar(mats, Q);
  const k = projetoBase(); c.custoCalc(k);
  const novos = projetoBase().itens.slice(0, 2);
  novos.push({ desc: 'Corrediça 45 cm', origem: 'ocl', tipo: 'ferragem', materialId: 'cor', base: { pecas: 4 } });
  novos.push({ desc: 'Parafuso 4x40', origem: 'ocl', tipo: 'ferragem', materialId: null, base: { pecas: 100 } });
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual(Array.from(r.sairam, (x) => x.nome), ['Dobradiça 35 mm']);
  assert.deepStrictEqual(Array.from(r.entraram, (x) => [x.nome, x.semPreco]), [['Corrediça 45 cm', false], ['Parafuso 4x40', true]]);
  assert.deepStrictEqual([r.mudaram.length, r.iguais, r.porPreco], [0, 2, 0]);
  assert.deepStrictEqual([cent(r.porQtd), cent(r.diferenca)], [-27600, -27600], JSON.stringify(r));
});

ok('troca 4: dois itens com a mesma matéria-prima viram uma linha só, somada (5 + 2 chapas = 7)', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase(); c.custoCalc(k);
  const novos = projetoBase().itens; novos[0].base = { area: 20, pecas: 10 };
  novos.splice(1, 0, { desc: 'MDF Branco TX · 18 mm (peça)', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 5.5, pecas: 5 } });
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual(Array.from(r.mudaram, (x) => [x.qtdAntes, x.qtdDepois, cent(x.totalDepois)]), [[6, 7, 222600]]);
  assert.deepStrictEqual([r.entraram.length, r.sairam.length, r.iguais], [0, 0, 2]);
});

ok('troca 5: item à mão e mão de obra entram nos dois totais e ficam fora das listas', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase(); k.itens.push({ desc: 'Frete', origem: 'manual', materialId: null, qtd: 1, precoManual: 150 }); c.custoCalc(k);
  const novos = projetoBase().itens; novos[0].base = { area: 30, pecas: 20 };
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.antes), cent(r.depois), r.diferenca], [341480, 373280, 318]);
  assert.ok(![...r.entraram, ...r.sairam, ...r.mudaram].some((x) => x.nome === 'Frete'));
  assert.strictEqual(r.iguais, 2);
});

ok('troca 6: quantidade digitada à mão conta em qtdManual (e a troca a substitui pela do arquivo)', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase(); k.itens[0].qtd = 5; k.itens[0].qtdManual = true; k.itens[2].qtd = 40; k.itens[2].qtdManual = true; c.custoCalc(k);
  const r = c.custoComparaImporta(k, projetoBase().itens);
  assert.strictEqual(r.qtdManual, 2);
  assert.deepStrictEqual(Array.from(r.mudaram, (x) => [x.nome, x.qtdAntes, x.qtdDepois]), [['MDF Branco TX', 5, 6]]);
});

// ---- troca: a conta por preço usa o preço de antes; a escolha e o preço à mão que a pessoa já fez continuam ----
ok('troca 7: fita a R$ 0,8433 por metro, de 10,3 m para 120,5 m (sem perda nem folga): antes 8,69, depois 101,62, porQtd 92,93, porPreco 0', () => {
  const c = carregar([{ id: 'fita', nome: 'Fita de borda', unidade: 'm', preco: 0.8433 }], Q);
  const k = { perda: 0, folga: 0, itens: [{ desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { metros: 10.3 } }] };
  c.custoCalc(k);
  const novos = [{ desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { metros: 120.5 } }];
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.antes), cent(r.depois), cent(r.porQtd), cent(r.porPreco)], [869, 10162, 9293, 0], JSON.stringify(r));
});

ok('troca 8: quantidade antiga digitada à mão em 0 e novo de 7 chapas a R$ 318: porQtd 2.226,00, porPreco 0, qtdManual 1', () => {
  const c = carregar(cadastro(), Q);
  const k = projetoBase(); k.itens[0].qtd = 0; k.itens[0].qtdManual = true; c.custoCalc(k);
  const novos = projetoBase().itens; novos[0].base = { area: 30, pecas: 20 };
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.porQtd), cent(r.porPreco), r.qtdManual], [222600, 0, 1], JSON.stringify(r));
  assert.deepStrictEqual(Array.from(r.mudaram, (x) => [x.qtdAntes, x.qtdDepois]), [[0, 7]]);
});

ok('troca 9: item sem matéria-prima com preço à mão de R$ 1,00 para R$ 1,50, 100 → 120 un: porQtd 20,00, porPreco 60,00, soma = diferença 80,00', () => {
  const c = carregar([], Q);
  const k = { perda: 0, folga: 0, itens: [{ desc: 'Parafuso 4x40', origem: 'ocl', tipo: 'ferragem', materialId: null, precoManual: 1, base: { pecas: 100 } }] };
  c.custoCalc(k);
  assert.strictEqual(cent(k.total), 10000);
  const novos = [{ desc: 'Parafuso 4x40', origem: 'ocl', tipo: 'ferragem', materialId: null, precoManual: 1.5, base: { pecas: 120 } }];
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.porQtd), cent(r.porPreco), cent(r.diferenca)], [2000, 6000, 8000], JSON.stringify(r));
  assert.strictEqual(r.mudaram.length, 1);
});

const CSV_MDF = 'Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura\nMDF Branco TX;Painel;6;2750;1850;18\n';
ok('escolha 1: MDF escolhido à mão e depois excluído do cadastro: o mesmo CSV mantém a matéria-prima, o preço (R$ 318,00) e o total (R$ 2.226,00); diferença 0', () => {
  const mats = cadastro(); const c = carregar(mats, Q);
  const k = { perda: 15, folga: 10, mult: 2.2, itens: c.oclItens(c.lerOpenCutList(CSV_MDF), null) };
  k.itens[0].materialId = 'mdf'; // a escolha da tela (ainda não salva): o nome do SketchUp não casa com o cadastro
  c.custoCalc(k);
  assert.strictEqual(cent(k.total), 222600, JSON.stringify(k.itens));
  mats.splice(0, 1); // o MDF sai do cadastro
  const novos = c.oclItens(c.lerOpenCutList(CSV_MDF), k);
  assert.strictEqual(novos[0].materialId, 'mdf');
  const d = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(d.antes), cent(d.depois), cent(d.diferenca), cent(d.porQtd), cent(d.porPreco), d.mudaram.length, d.iguais], [222600, 222600, 0, 0, 0, 0, 1], JSON.stringify(d));
});

ok('escolha 2: preço digitado à mão de item do CSV sem matéria-prima continua (R$ 1,50 × 100 = R$ 150,00) e não muda na troca', () => {
  const c = carregar([], Q);
  const csv = 'Material;Tipo de material;Quantidade\nParafuso 4x40;Ferragem;100';
  const k = { perda: 0, folga: 0, itens: c.oclItens(c.lerOpenCutList(csv), null) };
  k.itens[0].precoManual = 1.5; c.custoCalc(k);
  assert.strictEqual(cent(k.total), 15000);
  const novos = c.oclItens(c.lerOpenCutList(csv), k);
  assert.strictEqual(novos[0].precoManual, 1.5);
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.diferenca), cent(r.porQtd), cent(r.porPreco), r.iguais], [0, 0, 0, 1], JSON.stringify(r));
});

ok('escolha 3: fita ligada a matéria-prima em m² não dá NaN (base.area é 0)', () => {
  const c = carregar([{ id: 'fm2', nome: 'Fita em m²', unidade: 'm2', preco: 5 }], Q);
  const csv = 'Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura;Borda Ymin\nMDF Branco TX;Painel;1;1000;500;18;Fita Branca';
  const fita = c.oclItens(c.lerOpenCutList(csv), null).find((i) => i.tipo === 'fita');
  assert.ok(fita, 'sem fita');
  assert.strictEqual(fita.base.area, 0);
  fita.materialId = 'fm2';
  const k = { perda: 15, folga: 10, itens: [fita] };
  c.custoCalc(k);
  assert.ok(Number.isFinite(k.total) && k.itens[0].qtd === 0, JSON.stringify(k));
});

ok('escolha 4: projeto antigo com matéria-prima excluída e sem foto com preço; MDF recadastrado a R$ 318,00 com o nome do SketchUp: troca para ele, 30 m² com perda 15 → 7 chapas, R$ 2.226,00', () => {
  const mats = [{ id: 'mdf2', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850, nomesSketchup: ['MDF Branco TX · 18 mm'] }];
  const c = carregar(mats, Q);
  const csv = 'Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura\nMDF Branco TX;Painel;6;2750;1850;18\n';
  const k = { perda: 15, folga: 10, mult: 2.2, itens: c.oclItens(c.lerOpenCutList(csv), null) };
  k.itens[0].materialId = 'mdf-excluida'; // o id antigo não existe mais no cadastro, e o item não tem preço salvo nem digitado
  c.custoCalc(k);
  const novos = c.oclItens(c.lerOpenCutList(csv), k);
  assert.strictEqual(novos[0].materialId, 'mdf2', JSON.stringify(novos));
  const d = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(d.depois), d.entraram.length, d.entraram[0].qtdDepois], [222600, 1, 7], JSON.stringify(d));
});

ok('escolha 5: matéria-prima excluída sem nome que case no cadastro: o item volta ao id antigo (não some)', () => {
  const c = carregar([], Q);
  const csv = 'Material;Tipo de material;Quantidade;Comprimento de corte;Largura de corte;Espessura\nMDF Branco TX;Painel;6;2750;1850;18\n';
  const k = { perda: 15, folga: 10, itens: [{ desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf-excluida', base: { area: 30.525, pecas: 6 } }] };
  const novos = c.oclItens(c.lerOpenCutList(csv), k);
  assert.strictEqual(novos[0].materialId, 'mdf-excluida');
});

ok('escolha 6: matéria-prima sem preço com 6 un × R$ 50 digitados à mão: o mesmo CSV troca com diferença 0 e total R$ 300,00', () => {
  const c = carregar([{ id: 'pux', nome: 'Puxador Inox', unidade: 'un' }], Q);
  const csv = 'Material;Tipo de material;Quantidade\nPuxador Inox;Ferragem;6';
  const k = { perda: 0, folga: 0, itens: c.oclItens(c.lerOpenCutList(csv), null) };
  k.itens[0].materialId = 'pux'; k.itens[0].precoManual = 50; c.custoCalc(k);
  assert.strictEqual(cent(k.total), 30000, JSON.stringify(k.itens));
  const novos = c.oclItens(c.lerOpenCutList(csv), k);
  assert.strictEqual(novos[0].precoManual, 50, JSON.stringify(novos));
  const r = c.custoComparaImporta(k, novos);
  assert.deepStrictEqual([cent(r.depois), cent(r.diferenca), cent(r.porQtd), cent(r.porPreco), r.iguais], [30000, 0, 0, 0, 1], JSON.stringify(r));
});

// ---- custo previsto fechado (parte A): a conta da tela (custoFecharConta, custoDifere) confere com servidor/custo-previsto.js ----
const srv = require(path.join(__dirname, '..', 'servidor', 'custo-previsto.js'));
const mapaDe = (mats) => { const o = {}; mats.forEach((m) => { o[m.id] = m; }); return o; };
// o servidor refaz a conta com o que a tela mandou: sanear, calcular e conferirVisto (o servidor recebe cópias, como no HTTP)
function fechar(f, mats, valorHoraPadrao) {
  const calc = srv.calcular(srv.sanear(copia(f.custo)), mapaDe(mats), valorHoraPadrao === undefined ? 45 : valorHoraPadrao, HOJE);
  srv.conferirVisto(calc, copia(f.visto));
  return calc;
}
const PINO = () => ({ desc: 'Pino', origem: 'manual', tipo: null, materialId: null, qtd: 4, precoManual: 2.5, base: null });

ok('paridade 1: custoFecharConta do projeto do MDF (3.264,80) passa por sanear, calcular e conferirVisto do servidor, e não altera o custo', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase(); c.custoCalc(k);
  const antes = copia(k);
  const f = c.custoFecharConta(k);
  assert.deepStrictEqual(copia(k), antes);
  assert.strictEqual(cent(f.antes), 326480); assert.strictEqual(cent(f.depois), 326480);
  assert.strictEqual(f.semMateria, 0); assert.strictEqual(f.semPreco, 0); assert.deepStrictEqual(copia(f.excluidas), []);
  const calc = fechar(f, mats);
  assert.strictEqual(cent(calc.total), 326480, JSON.stringify(calc.total));
});

ok('paridade 2: salvo com o MDF a 318 e hoje a 349,80: antes 3.264,80, depois 3.455,60, e o servidor confere com 3.455,60', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase(); c.custoCalc(k);
  mats[0].preco = 349.8;
  const f = c.custoFecharConta(k);
  assert.strictEqual(cent(f.antes), 326480); assert.strictEqual(cent(f.depois), 345560);
  assert.strictEqual(cent(fechar(f, mats).total), 345560);
});

ok('paridade 3: MDF sem preço (semPreco 1) e um pino com preço digitado à mão: o servidor confere; o MDF entra como R$ 0,00 (total 1.366,80)', () => {
  const mats = cadastro(); delete mats[0].preco;
  const c = carregar(mats, Q); const k = projetoBase(); k.itens.push(PINO()); c.custoCalc(k);
  const f = c.custoFecharConta(k);
  assert.strictEqual(f.semPreco, 1);
  const calc = fechar(f, mats);
  // MDF 0 + fita 120 m × 0,84 + 40 dobradiças × 8,90 + 20 h × 45 + pino 4 × 2,50
  assert.strictEqual(cent(calc.total), 136680, JSON.stringify(calc.total));
  assert.strictEqual(calc.incompleto.semPreco, 1);
});

ok('paridade 4: precoManual de matéria-prima com preço não entra; quantidade 1,23456 à mão vira 1,235 no servidor e confere com o visto', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase();
  k.itens[0].precoManual = 999;
  const pino = PINO(); pino.qtd = 1.23456; pino.qtdManual = true; k.itens.push(pino); c.custoCalc(k);
  const f = c.custoFecharConta(k);
  assert.strictEqual(f.visto.itens[3].qtd, 1.23456);
  const calc = fechar(f, mats);
  assert.strictEqual(calc.itens[3].qtd, 1.235);
  // 1.908 + 100,80 + 356 + 900 + 1,235 × 2,50 (3,09)
  assert.strictEqual(cent(calc.total), 326789, JSON.stringify(calc.total));
});

ok('paridade 5: valor da hora nulo: o custo manda null, o servidor usa o padrão 45 e o total é 3.264,80', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase(); k.horas.valorHora = null; c.custoCalc(k);
  const f = c.custoFecharConta(k);
  assert.strictEqual(f.custo.horas.valorHora, null); assert.strictEqual(f.valorHora, 45);
  const calc = fechar(f, mats, 45);
  assert.strictEqual(cent(calc.total), 326480); assert.strictEqual(calc.maoObra.valorHora, 45);
});

ok('custoFecharConta sem horas: o custo não manda horas; matéria-prima excluída e item ocl sem matéria-prima são contados', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase(); k.horas = null;
  k.itens[0].materialId = 'sumiu';
  k.itens.push({ desc: 'Peça sem matéria', origem: 'ocl', tipo: 'chapa', materialId: null, base: { area: 1, pecas: 1 } });
  c.custoCalc(k);
  const f = c.custoFecharConta(k);
  assert.strictEqual('horas' in f.custo, false);
  assert.deepStrictEqual(copia(f.excluidas), ['MDF Branco TX · 18 mm']);
  assert.strictEqual(f.semMateria, 1);
});

ok('custoGuarda: a forma de sempre (total, horas com o valor da hora usado, materiais, precosEm, atualizadoEm) e não altera c', () => {
  const c = carregar(cadastro(), Q); const k = projetoBase(); c.custoCalc(k);
  const antes = copia(k);
  const g = copia(c.custoGuarda(k));
  assert.deepStrictEqual(antes, copia(k));
  assert.strictEqual(g.total, 3264.8); assert.strictEqual(g.materiais, 2364.8);
  assert.deepStrictEqual(g.horas, { producao: 20, montagem: 0, valorHora: 45 });
  assert.strictEqual(g.atualizadoEm, HOJE); assert.strictEqual(g.precosEm, HOJE);
  assert.strictEqual(g.itens.length, 3); assert.strictEqual(g.itens[0].guardados, undefined);
});

ok('custoSemPreco: preço 0 no cadastro conta como sem preço (como o servidor); preço digitado à mão não conta', () => {
  const mats = cadastro(); mats[0].preco = 0;
  const c = carregar(mats, Q); const k = projetoBase(); c.custoCalc(k);
  assert.strictEqual(c.custoSemPreco(k), 1);
  const mats2 = cadastro(); delete mats2[0].preco;
  const c2 = carregar(mats2, Q); const k2 = projetoBase(); k2.itens[0].precoManual = 50; c2.custoCalc(k2);
  assert.strictEqual(c2.custoSemPreco(k2), 0);
});

ok('custoDifere: o rascunho de calcular() não difere do documento de montar; muda quantidade, preço, horas ou descrição = true; só a ordem = false', () => {
  const mats = cadastro(); const c = carregar(mats, Q);
  const k = projetoBase(); k.itens.push(PINO()); c.custoCalc(k);
  const f = c.custoFecharConta(k);
  const calc = srv.calcular(srv.sanear(copia(f.custo)), mapaDe(mats), 45, HOJE);
  const doc = srv.montar({ calc: calc, projeto: { valor: 3500 }, projetoId: 'p1', atual: null, id: 'prev1', agora: '2026-12-23T12:00:00.000Z', por: 'Ana' }).ops[0].data;
  const r = copia(calc.rascunho);
  assert.strictEqual(c.custoDifere(r, doc), false, 'rascunho do servidor contra o documento');
  assert.strictEqual(c.custoDifere(k, doc), false, 'custo da tela contra o documento');
  assert.strictEqual(c.custoDifere(null, doc), false);
  assert.strictEqual(c.custoDifere(k, null), false);
  const muda = (fn) => { const x = copia(r); fn(x); return x; };
  assert.strictEqual(c.custoDifere(muda((x) => { x.itens[0].base.area = 30; }), doc), true, 'quantidade');
  assert.strictEqual(c.custoDifere(muda((x) => { x.itens[3].precoManual = 3; }), doc), true, 'preço');
  assert.strictEqual(c.custoDifere(muda((x) => { x.horas.producao = 21; }), doc), true, 'horas');
  assert.strictEqual(c.custoDifere(muda((x) => { x.itens[0].desc = 'MDF Outro · 18 mm'; }), doc), true, 'descrição');
  assert.strictEqual(c.custoDifere(muda((x) => { x.itens.reverse(); }), doc), false, 'só a ordem');
});

ok('A1: matéria-prima que existe e está sem preço hoje entra com a foto de hoje: MDF salvo a 318 e cadastro sem preço → antes 3.264,80, depois 1.356,80, semPreco 1, o servidor confere sem 409', () => {
  const mats = cadastro(); const c = carregar(mats, Q); const k = projetoBase(); c.custoCalc(k);
  delete mats[0].preco;
  const antes = copia(k);
  const f = c.custoFecharConta(k);
  assert.deepStrictEqual(copia(k), antes, 'custoFecharConta não altera o custo');
  assert.strictEqual(cent(f.antes), 326480); assert.strictEqual(cent(f.depois), 135680, JSON.stringify(f.depois));
  assert.strictEqual(f.semPreco, 1);
  assert.strictEqual(f.visto.itens[0].preco, 0);
  assert.strictEqual(cent(fechar(f, mats).total), 135680);
});

// M1: a tela e o servidor podem diferir 1 centavo no total (arredondamento); com itens e horas iguais, custoDifere dá false
// a conta de cada caso é só a de um item (1 un × R$ 1,005) ou só a de horas (1,3333 h × R$ 45): nada se soma entre eles
function casoM1(nome, k, muda, comFolga) {
  ok(nome, () => {
    const mats = []; const c = carregar(mats, Q);
    c.custoCalc(k);
    const f = c.custoFecharConta(k);
    const calc = fechar(f, mats);
    const doc = srv.montar({ calc: calc, projeto: { valor: 3500 }, projetoId: 'p1', atual: null, id: 'prev1', agora: '2026-12-23T12:00:00.000Z', por: 'Ana' }).ops[0].data;
    assert.strictEqual(Math.abs(cent(k.total) - cent(doc.total)), 1, 'o total da tela (' + k.total + ') e o do servidor (' + doc.total + ') diferem 1 centavo');
    assert.strictEqual(c.custoDifere(k, doc), false, 'depois de fechar, o rascunho é igual ao previsto');
    const alterado = (fn) => { const x = copia(k); fn(x); return x; };
    assert.strictEqual(c.custoDifere(alterado(muda), doc), true, 'mudança de quantidade ou de horas');
    const com = (d) => { const x = copia(doc); x.total = (Math.round(k.total * 100) + Math.round(d * 100)) / 100; return x; };
    assert.strictEqual(c.custoDifere(k, com(comFolga[0])), false, 'diferença de ' + comFolga[0] + ' (itens + 1 centavo) cabe na folga');
    assert.strictEqual(c.custoDifere(k, com(comFolga[1])), true, 'diferença de ' + comFolga[1] + ' passa da folga');
  });
}
casoM1('M1 só 1 un × R$ 1,005: custoDifere = false; quantidade muda = true; total fora da folga (2 centavos) = true',
  { perda: 15, folga: 10, horas: null, itens: [{ desc: 'Parafuso', origem: 'manual', tipo: null, materialId: null, qtd: 1, precoManual: 1.005, base: null }] },
  (x) => { x.itens[0].qtd = 2; }, [0.02, 0.05]);
casoM1('M1 só 1,3333 h × R$ 45: custoDifere = false; horas mudam = true; total fora da folga (1 centavo) = true',
  { perda: 15, folga: 10, horas: { producao: 1.3333, montagem: 0, valorHora: 45 }, itens: [] },
  (x) => { x.horas.producao = 2; }, [0.01, 0.02]);

console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Custo do móvel: tudo certo (' + passou + ' testes).');
process.exit(falhas ? 1 : 0);
