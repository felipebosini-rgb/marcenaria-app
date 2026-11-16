// Custo do móvel e preço sugerido (web/index.html, trecho entre /*@@CUSTO-INICIO@@ e /*@@CUSTO-FIM@@*/), rodado fora do
// navegador: leitura do CSV do OpenCutList com ambiente, mão de obra, rateio em centavos, composição do preço que fecha
// centavo a centavo e custo por ambiente. Uso: node tools/teste-custo.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'web', 'index.html'), 'utf8');
const i = html.indexOf('/*@@CUSTO-INICIO@@'), j = html.indexOf('/*@@CUSTO-FIM@@*/');
if (i < 0 || j < i) { console.error('FALHOU: marcadores do custo não achados em web/index.html'); process.exit(1); }

function carregar(materiais, precif) {
  const ctx = {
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

console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Custo do móvel: tudo certo (' + passou + ' testes).');
process.exit(falhas ? 1 : 0);
