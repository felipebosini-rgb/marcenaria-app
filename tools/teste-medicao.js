'use strict';
// Ficha de medição (servidor/medicao.js): regras, contas, conflito por campo entre celulares, limites, conferência,
// cômodo excluído e os pontos da correção do M0 (A a F). Uso: node tools/teste-medicao.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const M = require('../servidor/medicao');

const { ErroMedicao, LIMITES, gravar, conferir, desfazer, contasDaMedicao, desvioNoCanto,
  conflitosDaMedicao, seloDaMedicao, fotosDaMedicao } = M;

const AGORA = '2026-12-24T12:00:00.000Z';
const APA_J = 'joao00001';
const APA_M = 'maria0001';
const FOTO = '0123456789abcdef.jpg';

const ctx = (over) => Object.assign({
  agora: AGORA, por: 'João', projetoExiste: true, comodosNoProjeto: 0, fotoExiste: () => true, tolerancia: 5,
}, over || {});

// o que o server.js faz com o resultado: o atual, mais o que mudou (data), e a versão nova
function aplica(atual, r) {
  const doc = Object.assign({}, atual || {}, r.data);
  assert.deepStrictEqual(doc, r.doc, 'atual mais data tem de ser o documento que sai do módulo');
  doc.v = (atual && atual.v ? atual.v : 0) + 1;
  return doc;
}
// grava como o server.js: devolve o resultado do módulo com `doc` já montado e versionado
function grava(atual, dados, over, op) {
  const r = gravar(atual, op || 'update', dados, ctx(over));
  return Object.assign({}, r, { doc: aplica(atual, r) });
}
function confere(d, extra, over) {
  const r = conferir(d, Object.assign({ versao: d.v, ressalvas: [] }, extra || {}), ctx(over));
  return Object.assign({}, r, { doc: aplica(d, r) });
}
function desfaz(d, motivo, over) {
  const r = desfazer(d, { motivo }, ctx(over));
  return Object.assign({}, r, { doc: aplica(d, r) });
}

// ficha montada direto (dado já gravado, sem rev nem origem)
function doc(itens, extra) {
  const d = {
    v: 1, nome: 'Cozinha', paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'acabadas', piso: 'acabado' },
    estado: 'nao_conferida', historico: [],
  };
  Object.assign(d, extra || {});
  Object.assign(d, itens || {});
  return d;
}
const P = (L, comp, mais) => Object.assign({ t: 'parede', rot: L, comp }, mais || {});
const dg = (a, b, comp) => ({ t: 'diagonal', de: a, ate: b, comp });
// quadrilátero: paredes A 3520, B 2610, C 3520, D 2600 (padrão), com as diagonais pedidas
function quad(medidas, diags) {
  const m = Object.assign({ A: 3520, B: 2610, C: 3520, D: 2600 }, medidas || {});
  const d = {
    i_parede_a: P('A', m.A), i_parede_b: P('B', m.B), i_parede_c: P('C', m.C), i_parede_d: P('D', m.D),
    i_alt00001: { t: 'altura', comp: 2600 },
  };
  if (diags && diags.d13 !== undefined) d.i_diagonal_1_3 = dg(1, 3, diags.d13);
  if (diags && diags.d24 !== undefined) d.i_diagonal_2_4 = dg(2, 4, diags.d24);
  return doc(d);
}
// ficha conferível: quatro paredes, altura, acabamentos e as duas diagonais (4410 e 4348: prova fecha)
function fichaCompleta() {
  return quad(null, { d13: 4410, d24: 4348 });
}
const criada = () => grava(null, { projetoId: 'p1', nome: 'Cozinha' }, {}, 'set').doc;
const conferida = () => confere(fichaCompleta()).doc;
const itensNota = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [
  'i_n' + String(i + 1).padStart(7, '0'), { t: 'nota', texto: 'n' + i },
]));
const fotosN = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [
  'i_f' + String(i + 1).padStart(7, '0'), { t: 'foto', foto: (i + 1).toString(16).padStart(16, '0') + '.jpg' },
]));
const ressalva = (conta) => ({ conta, texto: 'Confirmei na obra com o cliente.' });

function recusa(fn, status, codigo) {
  let erro = null;
  try { fn(); } catch (e) { erro = e; }
  assert.ok(erro instanceof ErroMedicao, 'devia recusar com ErroMedicao, deu: ' + (erro && erro.message));
  assert.strictEqual(erro.status, status);
  if (codigo) assert.strictEqual(erro.codigo, codigo);
  return erro;
}
const copia = (x) => JSON.parse(JSON.stringify(x));
const perto = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `esperado ${b} ±${tol}, veio ${a}`);
const avisoDe = (r, conta) => r.avisos.find((a) => a.conta === conta);
const ultimoHistorico = (d) => d.historico[d.historico.length - 1];

let falhas = 0;
let passou = 0;
const ok = (nome, fn) => {
  try { fn(); passou++; console.log('PASSOU ' + nome); }
  catch (e) { falhas++; console.log('FALHOU ' + nome + ' → ' + e.message); }
};

// ---------------- 1. contas ----------------
ok('contas: cozinha da Ana, d24 esperada 4347,95 e cantos 89,23 / 90,77 / 89,07 / 90,93 (soma 360)', () => {
  const r = contasDaMedicao(quad(null, { d13: 4410 }), 5);
  perto(r.esquadro.diagonais.d24, 4347.95, 0.01);
  const [c1, c2, c3, c4] = r.esquadro.cantos;
  perto(c1, 89.23, 0.01); perto(c2, 90.77, 0.01); perto(c3, 89.07, 0.01); perto(c4, 90.93, 0.01);
  perto(c1 + c2 + c3 + c4, 360, 1e-9);
});

ok('contas: desvio no canto 1 de 34,90 em 2600 e 8,05 em 600', () => {
  const c1 = contasDaMedicao(quad(null, { d13: 4410 }), 5).esquadro.cantos[0];
  perto(desvioNoCanto(c1, 2600), 34.90, 0.01);
  perto(desvioNoCanto(c1, 600), 8.05, 0.01);
  const r = contasDaMedicao(quad(null, { d13: 4410 }), 5);
  const d1 = r.esquadro.desvios.find((x) => x.canto === 1);
  assert.strictEqual(d1.parede, 'D');
  perto(d1.mm, 34.90, 0.01);
});

ok('contas: só com d24 4348, d13 esperada 4409,95, calculada d13 e sem prova', () => {
  const r = contasDaMedicao(quad(null, { d24: 4348 }), 5);
  perto(r.esquadro.diagonais.d13, 4409.95, 0.01);
  assert.strictEqual(r.esquadro.calculada, 'd13');
  assert.ok(avisoDe(r, 'esquadro'), 'uma diagonal: aviso de esquadro');
  assert.strictEqual(r.esquadro.prova, null);
});

ok('contas: d13 4400 com d24 4348 dá diferença 10,1 na prova', () => {
  const r = contasDaMedicao(quad(null, { d13: 4400, d24: 4348 }), 5);
  perto(r.esquadro.prova.diferenca, 10.1, 0.05);
  perto(r.esquadro.prova.esperada, 4358.1, 0.1);
  assert.ok(avisoDe(r, 'diagonal').exigeRessalva);
});

ok('contas: parede C 3250 com d24 medida 4348 dá diferença 224,5 na prova', () => {
  const r = contasDaMedicao(quad({ C: 3250 }, { d13: 4410, d24: 4348 }), 5);
  perto(r.esquadro.prova.diferenca, 224.5, 0.05);
});

ok('contas: parede B 2601 dá diferença 5,4: avisa com tolerância 5, não avisa com 6', () => {
  const r5 = contasDaMedicao(quad({ B: 2601 }, { d13: 4410, d24: 4348 }), 5);
  perto(r5.esquadro.prova.diferenca, 5.4, 0.05);
  assert.ok(avisoDe(r5, 'diagonal'), 'com 5 avisa');
  const r6 = contasDaMedicao(quad({ B: 2601 }, { d13: 4410, d24: 4348 }), 6);
  assert.strictEqual(avisoDe(r6, 'diagonal'), undefined, 'com 6 não avisa');
});

ok('contas: triângulo impossível dá aviso diagonal e esquadro null, sem exceção', () => {
  const r = contasDaMedicao(quad(null, { d13: 9000, d24: 4348 }), 5);
  assert.strictEqual(r.esquadro, null);
  assert.ok(avisoDe(r, 'diagonal').exigeRessalva);
});

ok('contas: diagonais 4410 e 4348 dão fora_esquadro 62 e nenhum aviso de prova', () => {
  const r = contasDaMedicao(quad(null, { d13: 4410, d24: 4348 }), 5);
  assert.strictEqual(r.esquadro.diferenca, 62);
  const f = avisoDe(r, 'fora_esquadro');
  assert.ok(f && f.exigeRessalva === false, 'fora de esquadro não exige ressalva');
  assert.ok(f.texto.includes('diferença de 62 mm'), f.texto);
  assert.strictEqual(avisoDe(r, 'diagonal'), undefined);
});

ok('contas D.1: A 3520, B 2600, C 3400, D 2600, diagonais 4328 e 4328: prova fecha, um só fora_esquadro sem ressalva', () => {
  const d = quad({ A: 3520, B: 2600, C: 3400, D: 2600 }, { d13: 4328, d24: 4328 });
  const r = contasDaMedicao(d, 5);
  assert.ok(r.esquadro.prova.diferenca <= 5, 'a prova fecha');
  assert.strictEqual(avisoDe(r, 'diagonal'), undefined, 'prova fechada: sem aviso diagonal');
  assert.strictEqual(r.avisos.filter((a) => a.conta === 'fora_esquadro').length, 1, 'um aviso só');
  const f = avisoDe(r, 'fora_esquadro');
  assert.strictEqual(f.exigeRessalva, false);
  // canto 1 (parede D) desvia cerca de 60 mm; o maior dos quatro é o canto 4 (60,53), que é o que o texto traz
  const c1 = r.esquadro.desvios.find((x) => x.canto === 1);
  assert.strictEqual(c1.parede, 'D');
  perto(c1.mm, 60.5, 0.1);
  assert.ok(f.texto.includes('61 mm'), f.texto);
  assert.ok(/canto \d \(parede [BD]\)/.test(f.texto), f.texto);
  assert.ok(f.texto.includes('diferença de 0 mm'), 'com as duas diagonais, a diferença entra no texto');
});

ok('contas D.1: só uma diagonal com desvio de canto acima da tolerância avisa, sem diferença no texto', () => {
  const r = contasDaMedicao(quad({ A: 3520, B: 2600, C: 3400, D: 2600 }, { d13: 4328 }), 5);
  const f = avisoDe(r, 'fora_esquadro');
  assert.ok(f, 'desvio de canto avisa mesmo com uma diagonal');
  assert.ok(!f.texto.includes('diferença'), f.texto);
  assert.strictEqual(r.esquadro.calculada, 'd24');
  assert.ok(avisoDe(r, 'esquadro'), 'uma diagonal: sem prova');
});

ok('contas: sem diagonal dá esquadro não medido e esquadro null', () => {
  const r = contasDaMedicao(quad(null, null), 5);
  assert.strictEqual(r.esquadro, null);
  assert.strictEqual(avisoDe(r, 'esquadro').texto, 'Esquadro não medido.');
  assert.strictEqual(avisoDe(r, 'esquadro').exigeRessalva, false);
});

ok('contas: calculada diz a diagonal que não foi medida; null com as duas', () => {
  assert.strictEqual(contasDaMedicao(quad(null, { d13: 4410, d24: 4348 }), 5).esquadro.calculada, null);
  assert.strictEqual(contasDaMedicao(quad(null, { d13: 4410 }), 5).esquadro.calculada, 'd24');
  assert.strictEqual(contasDaMedicao(quad(null, { d24: 4348 }), 5).esquadro.calculada, 'd13');
});

ok('contas: trechos 850 + 1200 + 1470 fecham em 3520; 1740 acusa 3790', () => {
  const com = (resto) => doc({
    i_parede_a: P('A', 3520),
    i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, altura: 1000, resto },
  });
  assert.strictEqual(avisoDe(contasDaMedicao(com(1470), 5), 'trechos:i_vao00001'), undefined);
  const r = contasDaMedicao(com(1740), 5);
  const a = avisoDe(r, 'trechos:i_vao00001');
  assert.ok(a && a.exigeRessalva);
  assert.ok(a.texto.includes('3790') && a.texto.includes('3520'), a.texto);
});

ok('contas: trecho sem resto: 850 + 1200 cabe em 3520; 3000 + 1200 acusa', () => {
  const com = (dist) => doc({
    i_parede_a: P('A', 3520),
    i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist, largura: 1200, altura: 1000 },
  });
  assert.strictEqual(avisoDe(contasDaMedicao(com(850), 5), 'trechos:i_vao00001'), undefined);
  assert.ok(avisoDe(contasDaMedicao(com(3000), 5), 'trechos:i_vao00001'));
});

ok('contas: croqui não tem aviso de trechos nem de diagonal', () => {
  const d = doc({
    i_parede_a: P('A', 3520), i_parede_c: P('C', 3520),
    i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 3000, largura: 1200, altura: 1000 },
    i_diagonal_1_3: dg(1, 3, 4410), i_diagonal_2_4: dg(2, 4, 4000),
  }, { paredes: 'croqui', forma: 'outra' });
  const r = contasDaMedicao(d, 5);
  assert.strictEqual(r.esquadro, null);
  assert.strictEqual(avisoDe(r, 'trechos:i_vao00001'), undefined);
  assert.strictEqual(r.avisos.filter((a) => a.conta === 'diagonal' || a.conta === 'fora_esquadro' || a.conta === 'esquadro').length, 0);
});

ok('contas: vão mínimo 2598 de 2610/2612/2598, diferença 14', () => {
  const r = contasDaMedicao(doc({ i_parede_b: P('B', 2610, { compBaixo: 2612, compAlto: 2598 }) }), 5);
  const b = r.paredes.find((p) => p.rot === 'B');
  assert.strictEqual(b.vaoMinimo, 2598);
  assert.strictEqual(b.diferenca, 14);
});

ok('contas: alturas 2602, 2598, 2595 dão altura mínima 2595; sem altura dá null', () => {
  const r = contasDaMedicao(doc({
    i_alt00001: { t: 'altura', comp: 2602 }, i_alt00002: { t: 'altura', comp: 2598 }, i_alt00003: { t: 'altura', comp: 2595 },
  }), 5);
  assert.strictEqual(r.alturaMinima, 2595);
  assert.strictEqual(contasDaMedicao(doc({}), 5).alturaMinima, null);
});

ok('contas: item apagado fica fora das contas (diagonal apagada não conta)', () => {
  const d = quad(null, { d13: 4410, d24: 4348 });
  d.i_diagonal_2_4.apagado = true;
  const r = contasDaMedicao(d, 5);
  assert.ok(avisoDe(r, 'esquadro'), 'com só uma diagonal viva');
  assert.strictEqual(r.esquadro.prova, null);
});

ok('contas: tolerância inválida vale 5 (texto, 0, 31, decimal, null)', () => {
  const d = quad({ B: 2601 }, { d13: 4410, d24: 4348 });
  const base = JSON.stringify(contasDaMedicao(d, 5));
  for (const t of ['6', 0, 31, 5.5, null, undefined]) assert.strictEqual(JSON.stringify(contasDaMedicao(d, t)), base);
});

ok('contas: paredes acabadas e piso geram os avisos certos', () => {
  const r = contasDaMedicao(doc({}, { acabamento: { paredes: 'falta', piso: 'falta' } }), 5);
  assert.strictEqual(avisoDe(r, 'paredes_acabadas').exigeRessalva, true);
  assert.strictEqual(avisoDe(r, 'piso_acabado').exigeRessalva, false);
});

ok('contas: conflito de medida exige ressalva com o rótulo; conflito só de texto não exige; apagado não aparece', () => {
  const medida = doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'comp', valor: 3300, rev: 2, em: AGORA, por: 'Maria' }] }) });
  const a = avisoDe(contasDaMedicao(medida, 5), 'conflito:i_parede_a');
  assert.strictEqual(a.exigeRessalva, true);
  assert.strictEqual(a.texto, 'Parede A tem valores diferentes de dois celulares. Escolha qual vale.');
  const texto = doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'obs', valor: 'x', rev: 2, em: AGORA, por: 'Maria' }] }) });
  assert.strictEqual(avisoDe(contasDaMedicao(texto, 5), 'conflito:i_parede_a').exigeRessalva, false);
  const apagado = doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'comp', valor: 3300, rev: 2 }], apagado: true }) });
  assert.strictEqual(avisoDe(contasDaMedicao(apagado, 5), 'conflito:i_parede_a'), undefined);
  const apagadoAntes = doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'apagado', valor: true, rev: 2 }] }) });
  assert.strictEqual(avisoDe(contasDaMedicao(apagadoAntes, 5), 'conflito:i_parede_a').exigeRessalva, true);
});

ok('contas: limite aparece com mais de 200 itens', () => {
  const r = contasDaMedicao(doc(itensNota(201)), 5);
  assert.ok(avisoDe(r, 'limite'), 'aviso de limite');
  assert.strictEqual(avisoDe(contasDaMedicao(doc(itensNota(200)), 5), 'limite'), undefined);
});

ok('contas: item null, t desconhecido e valor que não é objeto são tratados como se não existissem', () => {
  const d = doc({ i_parede_a: null, i_parede_b: { t: 'xpto', comp: 2600 }, i_alt00001: 'texto', i_alt00002: { t: 'altura', comp: 2500 } });
  const r = contasDaMedicao(d, 5);
  assert.deepStrictEqual(r.paredes, []);
  assert.strictEqual(r.alturaMinima, 2500);
});

ok('trecho entre os marcadores roda sozinho num vm vazio e dá o mesmo resultado (trechos, conflito, limite, acabamento, croqui)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'servidor', 'medicao.js'), 'utf8');
  const ini = '/*@@MEDICAO-INICIO@@*/';
  const fim = '/*@@MEDICAO-FIM@@*/';
  const trecho = src.slice(src.indexOf(ini) + ini.length, src.indexOf(fim));
  assert.ok(!/require\(/.test(trecho), 'o trecho não pode usar require');
  assert.ok(!trecho.includes('Object.hasOwn'), 'o trecho não pode usar Object.hasOwn (celular antigo não tem)');
  const sandbox = vm.createContext({});
  vm.runInContext(trecho, sandbox);
  const casos = [
    quad(null, { d13: 4410 }),
    quad({ B: 2601 }, { d13: 4410, d24: 4348 }),
    quad(null, { d13: 9000 }),
    quad({ A: 3520, B: 2600, C: 3400, D: 2600 }, { d13: 4328, d24: 4328 }),
    doc({
      i_parede_a: P('A', 3520),
      i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 3000, largura: 1200, altura: 1000, resto: 1740 },
    }),
    doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'comp', valor: 3300, rev: 2, em: AGORA, por: 'Maria' }] }) }),
    doc(itensNota(201)),
    doc({ i_parede_a: P('A', 3520) }, { acabamento: { paredes: 'falta', piso: 'falta' } }),
    doc({ i_parede_a: P('A', 3520), i_parede_c: P('C', 3520) }, { paredes: 'croqui', forma: 'outra' }),
  ];
  for (const d of casos) {
    const a = JSON.parse(JSON.stringify(sandbox.contasDaMedicao(d, 5)));
    const b = JSON.parse(JSON.stringify(contasDaMedicao(d, 5)));
    assert.deepStrictEqual(a, b);
  }
});

// ---------------- 2. forma e gravação ----------------
ok('forma: decimal, texto, zero, negativo, 100001 e NaN em medida recusados com 422', () => {
  const d = criada();
  for (const comp of [3520.5, '3520', 0, -5, 100001, NaN]) {
    recusa(() => grava(d, { i_parede_a: { t: 'parede', comp } }), 422, 'medida');
  }
});

ok('forma: zero aceito em dist, resto, peitoril, guarnição, alturaPiso e altura de ponto; recusado em comp e largura', () => {
  const d = criada();
  const r = grava(d, { i_vao00001: { t: 'vao', tipo: 'janela', dist: 0, largura: 1000, altura: 1000, peitoril: 0, resto: 0, guarnicao: 0 } });
  assert.strictEqual(r.doc.i_vao00001.dist, 0);
  const p = grava(d, { i_pon00001: { t: 'ponto', tipo: 'tomada', dist: 0, altura: 0 } });
  assert.strictEqual(p.doc.i_pon00001.altura, 0);
  const o = grava(d, { i_obs00001: { t: 'obstaculo', dist: 0, alturaPiso: 0, largura: 300, altura: 300, sai: 200 } });
  assert.strictEqual(o.doc.i_obs00001.alturaPiso, 0);
  recusa(() => grava(d, { i_parede_a: { t: 'parede', comp: 0 } }), 422, 'medida');
  recusa(() => grava(d, { i_vao00002: { t: 'vao', tipo: 'janela', largura: 0, altura: 1000 } }), 422, 'medida');
});

ok('forma: parede I, tipo desconhecido, nome que não combina e troca de tipo recusados', () => {
  const d = criada();
  recusa(() => grava(d, { i_parede_i: { t: 'parede', comp: 1000 } }), 422, 'item_nome');
  recusa(() => grava(d, { i_alt00001: { t: 'xpto' } }), 422, 'item_tipo');
  recusa(() => grava(d, { i_parede_a: { t: 'altura', comp: 1000 } }), 422, 'item_nome');
  const d2 = grava(d, { i_alt00001: { t: 'altura', comp: 2600 } }).doc;
  recusa(() => grava(d2, { i_alt00001: { t: 'nota', texto: 'x' } }), 422, 'item_tipo');
});

ok('forma: parede I num vão recusada (422 parede); rot diferente do nome recusado', () => {
  const d = criada();
  recusa(() => grava(d, { i_vao00001: { t: 'vao', tipo: 'janela', parede: 'I', dist: 100, largura: 800, altura: 1000 } }), 422, 'parede');
  recusa(() => grava(d, { i_parede_a: { t: 'parede', rot: 'B', comp: 3520 } }), 422, 'item_nome');
  assert.strictEqual(grava(d, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } }).doc.i_parede_a.rot, 'A');
});

ok('forma: foto com nome errado e foto que não existe recusadas', () => {
  const d = criada();
  recusa(() => grava(d, { i_foto0001: { t: 'foto', foto: '../x.jpg' } }), 422, 'foto');
  recusa(() => grava(d, { i_foto0001: { t: 'foto', foto: FOTO } }, { fotoExiste: () => false }), 422, 'foto');
});

ok('forma: campo desconhecido e __proto__ são descartados (JSON.parse), no documento e no item', () => {
  const dados = JSON.parse('{"nome":"Z","zz":1,"__proto__":{"x":1},"i_parede_a":{"t":"parede","comp":3520,"zzz":5,"__proto__":{"y":1}}}');
  const r = grava(criada(), dados);
  assert.ok(!('zzz' in r.doc.i_parede_a));
  assert.ok(!('zz' in r.doc));
  assert.strictEqual(Object.getPrototypeOf(r.doc), Object.prototype);
  assert.strictEqual(Object.getPrototypeOf(r.doc.i_parede_a), Object.prototype);
  assert.strictEqual(({}).y, undefined);
  assert.strictEqual(({}).x, undefined);
});

ok('forma: nome do cômodo cortado em 60 letras; nome com emoji no limite corta por letra', () => {
  assert.strictEqual(grava(criada(), { nome: 'a'.repeat(70) }).doc.nome.length, 60);
  const e = grava(criada(), { nome: 'a'.repeat(59) + '😀😀' }).doc.nome;
  assert.strictEqual(e, 'a'.repeat(59) + '😀');
});

ok('forma: textos cortados por letra (legenda, obs, onde, desc, texto), não recusados; emoji não parte', () => {
  const f = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, legenda: 'a'.repeat(250) } });
  assert.strictEqual(Array.from(f.doc.i_foto0001.legenda).length, 200);
  const n = grava(criada(), { i_nota0001: { t: 'nota', texto: 'b'.repeat(1200) } });
  assert.strictEqual(Array.from(n.doc.i_nota0001.texto).length, 1000);
  recusa(() => grava(criada(), { i_nota0001: { t: 'nota', texto: 123 } }), 422, 'texto');
  const o = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, obs: 'o'.repeat(250) } });
  assert.strictEqual(Array.from(o.doc.i_parede_a.obs).length, 200);
  const a = grava(criada(), { i_alt00001: { t: 'altura', comp: 2600, onde: 'p'.repeat(250) } });
  assert.strictEqual(Array.from(a.doc.i_alt00001.onde).length, 200);
  const ob = grava(criada(), { i_obs00001: { t: 'obstaculo', dist: 1, largura: 1, altura: 1, sai: 1, desc: 'd'.repeat(250) } });
  assert.strictEqual(Array.from(ob.doc.i_obs00001.desc).length, 200);
  const emo = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, obs: '😀'.repeat(250) } }).doc.i_parede_a.obs;
  assert.strictEqual(Array.from(emo).length, 200);
  assert.ok(Array.from(emo).every((ch) => ch === '😀'), 'sem meio emoji');
});

ok('forma: campos do servidor vindos da tela são ignorados, no documento e no item', () => {
  const r = grava(criada(), {
    criadoPor: 'Outro', estado: 'conferida', historico: [{ o: 'x' }], conferencia: { x: 1 },
    excluidoEm: 'x', excluidoPor: 'x', chegouDepois: true,
    i_parede_a: {
      t: 'parede', comp: 3520, rev: 99, em: 'x', por: 'x', antes: [1], origem: { comp: { rev: 99, aparelho: 'hack0001' } },
      aparelho: APA_J, revVista: 0, resolvido: ['comp'], medidoEm: undefined,
    },
  });
  assert.strictEqual(r.doc.criadoPor, 'João');
  assert.strictEqual(r.doc.estado, 'nao_conferida');
  assert.deepStrictEqual(r.doc.historico, []);
  assert.strictEqual(r.doc.conferencia, null);
  assert.strictEqual(r.doc.excluidoEm, undefined);
  assert.strictEqual(r.doc.chegouDepois, undefined);
  const it = r.doc.i_parede_a;
  assert.strictEqual(it.rev, 1);
  assert.strictEqual(it.em, AGORA);
  assert.strictEqual(it.antes, undefined);
  assert.strictEqual(it.origem.comp.rev, 1, 'a origem é do servidor, não a da tela');
  assert.strictEqual(it.origem.comp.aparelho, APA_J, 'o aparelho da origem é o da gravação, não o que a tela mandou na origem');
  for (const campo of ['aparelho', 'revVista', 'resolvido']) assert.ok(!(campo in it), campo + ' não fica no item');
});

ok('forma: atual e dados não são alterados', () => {
  const atual = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520 } }).doc;
  const dados = { i_parede_a: { comp: 3530, revVista: 1, aparelho: APA_J }, nome: 'Sala' };
  const a0 = copia(atual), d0 = copia(dados);
  gravar(atual, 'update', dados, ctx());
  assert.deepStrictEqual(atual, a0);
  assert.deepStrictEqual(dados, d0);
});

ok('forma: medidoEm inválido é descartado e ISO é regravado com toISOString', () => {
  const r = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, medidoEm: 'não é data' } });
  assert.strictEqual(r.doc.i_parede_a.medidoEm, undefined);
  const s = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, medidoEm: '2026-12-24T09:00:00-03:00' } });
  assert.strictEqual(s.doc.i_parede_a.medidoEm, '2026-12-24T12:00:00.000Z');
});

ok('forma: tipo ausente ou null ao criar: vão vira vao, ponto vira outro; null em item existente mantém o atual; fora da lista 422', () => {
  const v = grava(criada(), { i_vao00001: { t: 'vao', dist: 10, largura: 800, altura: 2100 } }).doc;
  assert.strictEqual(v.i_vao00001.tipo, 'vao');
  const v2 = grava(criada(), { i_vao00001: { t: 'vao', tipo: null, largura: 800, altura: 2100 } }).doc;
  assert.strictEqual(v2.i_vao00001.tipo, 'vao');
  const p = grava(criada(), { i_pon00001: { t: 'ponto', altura: 1000 } }).doc;
  assert.strictEqual(p.i_pon00001.tipo, 'outro');
  const e = grava(criada(), { i_vao00001: { t: 'vao', tipo: 'porta', largura: 800, altura: 2100 } }).doc;
  const e2 = grava(e, { i_vao00001: { tipo: null } }).doc;
  assert.strictEqual(e2.i_vao00001.tipo, 'porta', 'null mantém o atual');
  recusa(() => grava(criada(), { i_vao00001: { t: 'vao', tipo: 'xpto', largura: 800, altura: 2100 } }), 422, 'tipo');
});

ok('forma: abre vazio limpa o campo, igual a parede vazia', () => {
  const e = grava(criada(), { i_vao00001: { t: 'vao', tipo: 'porta', abre: 'esquerda', largura: 800, altura: 2100 } }).doc;
  assert.strictEqual(e.i_vao00001.abre, 'esquerda');
  const f = grava(e, { i_vao00001: { abre: '' } }).doc;
  assert.strictEqual(f.i_vao00001.abre, undefined);
  recusa(() => grava(e, { i_vao00001: { abre: 'cima' } }), 422, 'abre');
});

ok('forma: diagonal aceita de/ate nas duas ordens e grava pelo nome; recusa números que não são os do nome', () => {
  const d = grava(criada(), { i_diagonal_1_3: { t: 'diagonal', de: 3, ate: 1, comp: 4410 } }).doc;
  assert.strictEqual(d.i_diagonal_1_3.de, 1);
  assert.strictEqual(d.i_diagonal_1_3.ate, 3);
  recusa(() => grava(criada(), { i_diagonal_1_3: { t: 'diagonal', de: 2, ate: 1, comp: 4410 } }), 422, 'item_nome');
  recusa(() => grava(criada(), { i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 1, comp: 4410 } }), 422, 'item_nome');
  recusa(() => grava(criada(), { i_diagonal_1_3: { t: 'diagonal', de: 1, comp: 4410 } }), 422, 'diagonal');
  recusa(() => grava(criada(), { i_diagonal_3_1: { t: 'diagonal', de: 1, ate: 3, comp: 4410 } }), 422, 'item_nome');
});

ok('forma: gravação repetida igual não muda nada (mudou: false)', () => {
  const d1 = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520 } });
  const d2 = grava(d1.doc, { i_parede_a: { comp: 3520 } });
  assert.strictEqual(d2.mudou, false);
  assert.strictEqual(d2.doc.i_parede_a.rev, 1);
  assert.deepStrictEqual(d2.doc.i_parede_a, d1.doc.i_parede_a);
});

ok('gravar: criar põe os campos do servidor; nome vazio vira Cômodo', () => {
  const r = gravar(null, 'set', { projetoId: 'p1', nome: '   ' }, ctx());
  assert.strictEqual(r.op, 'set');
  assert.strictEqual(r.doc.nome, 'Cômodo');
  assert.strictEqual(r.doc.estado, 'nao_conferida');
  assert.strictEqual(r.doc.conferencia, null);
  assert.strictEqual(r.doc.criadoEm, AGORA);
  assert.strictEqual(r.doc.criadoPor, 'João');
});

ok('gravar: set em existente não apaga itens; update sem documento 404; delete 403; projeto inexistente 422', () => {
  const d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520 } }).doc;
  const r = gravar(d, 'set', { nome: 'Sala' }, ctx());
  assert.strictEqual(r.op, 'update');
  assert.ok(r.doc.i_parede_a, 'item continua');
  recusa(() => gravar(null, 'update', {}, ctx()), 404, 'nao_encontrado');
  recusa(() => gravar(d, 'delete', {}, ctx()), 403, 'medicao_apagar');
  recusa(() => gravar(null, 'set', { projetoId: 'p1' }, ctx({ projetoExiste: false })), 422, 'projeto');
});

ok('gravar: dois itens diferentes ficam os dois, em duas gravações seguidas com a mesma revisão vista', () => {
  const d0 = criada();
  const d1 = grava(d0, { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J, revVista: 0 } }).doc;
  const d2 = grava(d1, { i_parede_b: { t: 'parede', comp: 2610, aparelho: APA_M, revVista: 0 } }, { por: 'Maria' }).doc;
  assert.ok(d2.i_parede_a && d2.i_parede_b, 'os dois ficam');
  assert.strictEqual(d2.i_parede_a.comp, 3520);
  assert.strictEqual(d2.i_parede_b.comp, 2610);
  const d3 = grava(d0, { i_parede_b: { t: 'parede', comp: 2610, aparelho: APA_M, revVista: 0 } }, { por: 'Maria' }).doc;
  const d4 = grava(d3, { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J, revVista: 0 } }).doc;
  assert.ok(d4.i_parede_a && d4.i_parede_b, 'na ordem inversa também');
});

ok('gravar: junta campo a campo; null limpa; campo ausente fica como estava', () => {
  const d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, obs: 'x' }, i_parede_b: { t: 'parede', comp: 2610 } }).doc;
  assert.ok(d.i_parede_a && d.i_parede_b);
  const e = grava(d, { i_parede_a: { comp: 3530 } }).doc;
  assert.strictEqual(e.i_parede_a.comp, 3530);
  assert.strictEqual(e.i_parede_a.obs, 'x', 'campo ausente fica');
  const f = grava(e, { i_parede_a: { obs: null } }).doc;
  assert.strictEqual(f.i_parede_a.obs, undefined, 'null limpa');
});

// ---------------- 3. conflito por campo (A), item apagado (B), leitura (C) ----------------
ok('A: origem guarda quem gravou cada campo; t, rot, de e ate não têm origem', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { obs: 'lateral', aparelho: APA_M, revVista: 1 } }).doc;
  assert.strictEqual(d.i_parede_a.origem.comp.aparelho, APA_J);
  assert.strictEqual(d.i_parede_a.origem.obs.aparelho, APA_M);
  assert.strictEqual(d.i_parede_a.origem.obs.rev, 2);
  assert.strictEqual(d.i_parede_a.origem.t, undefined);
  assert.strictEqual(d.i_parede_a.origem.rot, undefined);
  d = grava(d, { i_parede_a: { obs: null, aparelho: APA_M, revVista: 2 } }).doc;
  assert.strictEqual(d.i_parede_a.origem.obs, undefined, 'campo limpo perde a origem');
});

ok('A: o exemplo de Maria e João sem rede: comp igual não muda, compAlto preenche, compBaixo conflita e guarda 3522 de Maria', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_M } }).doc;
  d = grava(d, { i_parede_a: { compBaixo: 3522, aparelho: APA_M, revVista: 1 } }, { por: 'Maria' }).doc;
  assert.strictEqual(d.i_parede_a.rev, 2);
  const j1 = grava(d, { i_parede_a: { comp: 3520, revVista: 0, aparelho: APA_J } }).doc;
  assert.strictEqual(j1.i_parede_a.rev, 2, 'valor igual: nada muda, nem a origem');
  assert.strictEqual(j1.i_parede_a.antes, undefined);
  const j2 = grava(j1, { i_parede_a: { compAlto: 3516, revVista: 0, aparelho: APA_J } }).doc;
  assert.strictEqual(j2.i_parede_a.antes, undefined, 'preencher campo vazio não é conflito');
  const j3 = grava(j2, { i_parede_a: { compBaixo: 3400, revVista: 0, aparelho: APA_J } }).doc;
  assert.strictEqual(j3.i_parede_a.compBaixo, 3400, 'o valor novo vale');
  const l = j3.i_parede_a.antes[0];
  assert.strictEqual(l.campo, 'compBaixo');
  assert.strictEqual(l.valor, 3522);
  assert.strictEqual(l.por, 'Maria');
  assert.strictEqual(l.rev, 4, 'a revisão da linha é a nova do item');
});

ok('A: conflito com autores diferentes; a linha leva em, por e medidoEm da origem, e valor antigo', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J, medidoEm: '2026-12-24T08:00:00.000Z' } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M, medidoEm: '2026-12-24T09:00:00.000Z' } },
    { por: 'Maria', agora: '2026-12-24T10:00:00.000Z' }).doc;
  const r = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J, medidoEm: '2026-12-24T11:00:00.000Z' } },
    { por: 'João', agora: '2026-12-24T12:00:00.000Z' }).doc;
  const l = r.i_parede_a.antes[0];
  assert.strictEqual(l.valor, 3300);
  assert.strictEqual(l.por, 'Maria');
  assert.strictEqual(l.em, '2026-12-24T10:00:00.000Z');
  assert.strictEqual(l.medidoEm, '2026-12-24T09:00:00.000Z');
  assert.strictEqual(l.rev, 3);
  assert.strictEqual(r.i_parede_a.medidoEm, '2026-12-24T11:00:00.000Z', 'o medidoEm do item é o da última gravação');
});

ok('A: outro aparelho com revisão antiga guarda antes; o valor novo vale', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } });
  assert.strictEqual(r.doc.i_parede_a.comp, 3520, 'o valor novo vale');
  assert.strictEqual(r.doc.i_parede_a.antes.length, 1);
  assert.strictEqual(r.doc.i_parede_a.antes[0].valor, 3300);
});

ok('A: o mesmo aparelho, duas gravações com a mesma revVista (3250 depois 3520), sem conflito', () => {
  const d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J, revVista: 0 } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3520, aparelho: APA_J, revVista: 0 } });
  assert.strictEqual(r.doc.i_parede_a.antes, undefined);
  assert.strictEqual(r.doc.i_parede_a.comp, 3520);
});

ok('A: sequência João, Maria, João atrasado guarda o valor da Maria', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.antes[0].valor, 3300);
  assert.strictEqual(d.i_parede_a.antes[0].por, 'Maria');
});

ok('A: preencher campo vazio não é conflito', () => {
  const d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J } }).doc;
  const r = grava(d, { i_parede_a: { obs: 'lateral', revVista: 0, aparelho: APA_M } });
  assert.strictEqual(r.doc.i_parede_a.antes, undefined);
  assert.strictEqual(r.doc.i_parede_a.obs, 'lateral');
});

ok('A: conteúdo igual não muda rev nem origem (mudou: false)', () => {
  const d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3520, aparelho: APA_M, revVista: 0 } });
  assert.strictEqual(r.mudou, false);
  assert.strictEqual(r.doc.i_parede_a.rev, 1);
  assert.strictEqual(r.doc.i_parede_a.origem.comp.aparelho, APA_J);
});

ok('A: antes continua depois de nova gravação do mesmo aparelho', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3530, revVista: 3, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.antes.length, 1);
});

ok('A: no máximo 5 linhas por campo, e são as últimas', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3000, aparelho: APA_J } }).doc;
  for (let n = 0; n < 7; n++) {
    d = grava(d, { i_parede_a: { comp: 3100 + n, revVista: 1, aparelho: n % 2 ? APA_M : APA_J } }).doc;
  }
  assert.strictEqual(d.i_parede_a.antes.length, 5);
  assert.deepStrictEqual(d.i_parede_a.antes.map((l) => l.valor), [3101, 3102, 3103, 3104, 3105]);
  assert.ok(d.i_parede_a.antes.every((l) => l.campo === 'comp'));
});

ok('A: o limite de 5 vale por campo: dois campos com conflito (seis conflitos cada) guardam 5 cada', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3000, compBaixo: 3000, aparelho: APA_J } }).doc;
  for (let n = 0; n < 7; n++) {
    d = grava(d, { i_parede_a: { comp: 3100 + n, compBaixo: 3200 + n, revVista: 1, aparelho: n % 2 ? APA_M : APA_J } }).doc;
  }
  assert.strictEqual(d.i_parede_a.antes.filter((l) => l.campo === 'comp').length, 5);
  assert.strictEqual(d.i_parede_a.antes.filter((l) => l.campo === 'compBaixo').length, 5);
});

ok('A: resolvido com revisão atual limpa antes e regrava com rev + 1; com revisão antiga não; formato errado é ignorado', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  const antiga = grava(d, { i_parede_a: { resolvido: ['comp'], revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(antiga.i_parede_a.antes.length, 1, 'revisão antiga: antes fica');
  const formato = grava(d, { i_parede_a: { resolvido: true, revVista: d.i_parede_a.rev, aparelho: APA_J } }).doc;
  assert.strictEqual(formato.i_parede_a.antes.length, 1, 'formato antigo de resolvido: ignorado');
  const atual = grava(d, { i_parede_a: { resolvido: ['comp'], revVista: d.i_parede_a.rev, aparelho: APA_J } }).doc;
  assert.strictEqual(atual.i_parede_a.antes, undefined, 'revisão atual: antes sai');
  assert.strictEqual(atual.i_parede_a.rev, d.i_parede_a.rev + 1, 'regravado com rev + 1');
});

ok('A: resolvido só tira as linhas dos campos listados', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3000, compBaixo: 3000, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3100, compBaixo: 3100, revVista: 1, aparelho: APA_M } }).doc;
  d = grava(d, { i_parede_a: { comp: 3200, compBaixo: 3200, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.antes.length, 2);
  const r = grava(d, { i_parede_a: { resolvido: ['comp'], revVista: d.i_parede_a.rev, aparelho: APA_J } }).doc;
  assert.deepStrictEqual(r.i_parede_a.antes.map((l) => l.campo), ['compBaixo']);
});

ok('A: dois aparelhos criando a parede A caem no mesmo item, com o conflito no campo', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { t: 'parede', comp: 3500, revVista: 0, aparelho: APA_M } }, { por: 'Maria' }).doc;
  assert.strictEqual(Object.keys(d).filter((k) => k === 'i_parede_a').length, 1);
  assert.strictEqual(d.i_parede_a.antes[0].valor, 3520);
});

ok('A: revVista maior que a rev atual, negativa, decimal, texto ou ausente vale 0 (conflito normal)', () => {
  const base = () => {
    let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
    return grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  };
  for (const rv of [999999, -1, 1.5, 'x', undefined]) {
    const r = grava(base(), { i_parede_a: { comp: 3520, revVista: rv, aparelho: APA_J } }).doc;
    assert.strictEqual(r.i_parede_a.antes[0].valor, 3300, 'revVista ' + String(rv));
  }
});

ok('A: revVista 999999 vale 0: a gravação de outro aparelho entra em conflito', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3520, revVista: 999999, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_parede_a.antes[0].valor, 3300);
});

ok('A: item sem origem (dado importado) conta como outro aparelho, com em e por do item', () => {
  const d = doc({ i_parede_a: P('A', 3520, { rev: 3, em: '2026-12-20T10:00:00.000Z', por: 'Ana' }) });
  const r = grava(d, { i_parede_a: { comp: 3530, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_parede_a.antes[0].valor, 3520);
  assert.strictEqual(r.i_parede_a.antes[0].por, 'Ana');
  assert.strictEqual(r.i_parede_a.antes[0].rev, 4);
});

ok('A: foto guarda quem criou (origem.foto); foto de outro celular sem legenda conta como não vista para quem exclui', () => {
  const d = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, aparelho: APA_M } }).doc;
  assert.strictEqual(d.i_foto0001.origem.foto.aparelho, APA_M);
  assert.strictEqual(grava(d, { excluido: true, aparelho: APA_J }).doc.chegouDepois, true, 'João exclui sem vistos');
  assert.strictEqual(grava(d, { excluido: true, aparelho: APA_J, vistos: { i_foto0001: 1 } }).doc.chegouDepois, false,
    'João viu a revisão 1 da foto');
  const dJoao = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, aparelho: APA_J } }).doc;
  assert.strictEqual(grava(dJoao, { excluido: true, aparelho: APA_J }).doc.chegouDepois, false, 'foto do próprio João');
});

ok('A: item importado sem origem: ao João mudar só a obs, o comp recebe a origem da Ana (rev 3); Maria com revVista 3 corrige sem conflito', () => {
  const d = doc({ i_parede_a: P('A', 3520, { rev: 3, em: '2026-12-20T10:00:00.000Z', por: 'Ana' }) });
  const j = grava(d, { i_parede_a: { obs: 'canto', revVista: 3, aparelho: APA_J } }).doc;
  assert.deepStrictEqual(j.i_parede_a.origem.comp, { rev: 3, aparelho: '', em: '2026-12-20T10:00:00.000Z', por: 'Ana' });
  const m = grava(j, { i_parede_a: { comp: 3530, revVista: 3, aparelho: APA_M } }).doc;
  assert.strictEqual(m.i_parede_a.comp, 3530);
  assert.strictEqual(m.i_parede_a.antes, undefined, 'sem conflito');
});

ok('B: apagar atrasado (medida já gravada por outro celular) deixa o item vivo, com o apagado em antes', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  const r = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(r.i_parede_a && !r.i_parede_a.apagado, 'o item continua vivo');
  assert.strictEqual(r.i_parede_a.comp, 3500);
  const l = r.i_parede_a.antes.find((x) => x.campo === 'apagado');
  assert.strictEqual(l.valor, true);
  assert.strictEqual(l.por, 'João', 'quem mandou o apagar');
  assert.strictEqual(l.rev, 3);
});

ok('B: apagado antes da medida atrasada: o item volta, com o apagado em antes; os dois jeitos dão item vivo', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.apagado, true, 'J apaga sem atraso');
  const r = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }).doc;
  assert.strictEqual(r.i_parede_a.apagado, undefined, 'o item volta');
  assert.strictEqual(r.i_parede_a.comp, 3500);
  assert.strictEqual(r.i_parede_a.antes[0].campo, 'apagado');
  assert.strictEqual(r.i_parede_a.antes[0].valor, true);
});

ok('B: medida nova em item apagado volta mesmo com valor igual e do mesmo aparelho, sem linha em antes', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3400, revVista: 2, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_parede_a.apagado, undefined);
  assert.strictEqual(r.i_parede_a.antes, undefined);
});

ok('B: apagar atrasado nas duas ordens: a medida atrasada e a apagada atrasada deixam o item vivo', () => {
  // ordem 1: a medida já gravada; o apagar chega atrasado
  let a = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  a = grava(a, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }).doc;
  a = grava(a, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!a.i_parede_a.apagado && a.i_parede_a.comp === 3500);
  // ordem 2: o apagar já gravado; a medida chega atrasada
  let b = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  b = grava(b, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  b = grava(b, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }).doc;
  assert.ok(!b.i_parede_a.apagado && b.i_parede_a.comp === 3500);
});

ok('B: apagar atrasado conta como mudança de medida (ficha conferida volta)', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }).doc;
  d = grava(d, {
    acabamento: { paredes: 'acabadas', piso: 'acabado' },
    i_alt00001: { t: 'altura', comp: 2600 }, i_parede_b: P('B', 2610), i_parede_c: P('C', 3520), i_parede_d: P('D', 2600),
  }).doc;
  d = confere(d).doc;
  const r = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(r.estado, 'nao_conferida', 'a ficha volta');
  assert.strictEqual(ultimoHistorico(r).motivo, 'Parede A');
});

ok('B: foto apagada não volta; a foto atrasada também fica apagada', () => {
  let d = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, aparelho: APA_J } }).doc;
  d = grava(d, { i_foto0001: { apagado: true, aparelho: APA_J } }).doc;
  const r = grava(d, { i_foto0001: { apagado: false, revVista: 0, aparelho: APA_M } }).doc;
  assert.strictEqual(r.i_foto0001.apagado, true);
  assert.deepStrictEqual(fotosDaMedicao(r, false), []);
  assert.deepStrictEqual(fotosDaMedicao(r, true), [FOTO]);
});

ok('B: apagar foto atrasada (legenda mudou depois por outro celular) deixa a foto viva, com o apagado em antes', () => {
  let d = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, aparelho: APA_J, legenda: 'x' } }).doc;
  d = grava(d, { i_foto0001: { legenda: 'y', revVista: 1, aparelho: APA_M } }).doc;
  const r = grava(d, { i_foto0001: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!r.i_foto0001.apagado, 'a foto continua viva');
  assert.strictEqual(r.i_foto0001.antes[0].campo, 'apagado');
  assert.strictEqual(r.i_foto0001.antes[0].valor, true);
});

ok('B: obs gravada em item apagado devolve o item (regra literal da correção: todo campo de conteúdo não nulo conta; dúvida no relatório)', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  const r = grava(d, { i_parede_a: { obs: 'só texto', revVista: 2, aparelho: APA_M } }).doc;
  assert.strictEqual(r.i_parede_a.apagado, undefined, 'obs é conteúdo, então volta (regra literal da correção)');
});

ok('C: conflitosDaMedicao: uma entrada por item e campo, com o valor atual, em, por e medidoEm da origem', () => {
  const d = doc({
    i_parede_a: P('A', 3520, {
      rev: 3, em: AGORA, por: 'João', origem: {
        comp: { rev: 3, aparelho: APA_M, em: '2026-12-24T10:00:00.000Z', por: 'Maria', medidoEm: '2026-12-24T09:00:00.000Z' },
        compBaixo: { rev: 2, aparelho: APA_M, em: '2026-12-24T10:00:00.000Z', por: 'Maria' },
      },
      antes: [
        { campo: 'comp', valor: 3300, rev: 3, em: '2026-12-24T11:00:00.000Z', por: 'João', medidoEm: '2026-12-24T08:00:00.000Z' },
        { campo: 'compBaixo', valor: 3522, rev: 3, em: '2026-12-24T11:00:00.000Z', por: 'João' },
      ],
    }),
  });
  const cs = conflitosDaMedicao(d);
  assert.strictEqual(cs.length, 2, 'uma entrada por campo');
  const c = cs.find((x) => x.campo === 'comp');
  assert.strictEqual(c.item, 'i_parede_a');
  assert.strictEqual(c.atual.valor, 3520);
  assert.strictEqual(c.atual.por, 'Maria');
  assert.strictEqual(c.atual.em, '2026-12-24T10:00:00.000Z');
  assert.strictEqual(c.atual.medidoEm, '2026-12-24T09:00:00.000Z');
  assert.strictEqual(c.antes.length, 1);
  assert.strictEqual(c.maisAntigo, false, 'o atual (09:00) é mais novo que a última linha (08:00)');
  const cb = cs.find((x) => x.campo === 'compBaixo');
  assert.strictEqual(cb.atual.medidoEm, null, 'sem medidoEm da origem: null');
});

ok('C: conflito de campo limpo: atual.valor é null', () => {
  const d = doc({
    i_parede_a: P('A', 3520, {
      rev: 3, origem: {}, antes: [{ campo: 'obs', valor: 'x', rev: 3, em: AGORA, por: 'Ana' }],
    }),
  });
  delete d.i_parede_a.comp;
  const c = conflitosDaMedicao(d)[0];
  assert.strictEqual(c.atual.valor, null);
});

ok('C: maisAntigo verdadeiro quando o que ficou é o mais antigo, e falso no caso contrário', () => {
  const antigo = doc({ i_parede_a: P('A', 3520, {
    origem: { comp: { rev: 1, aparelho: APA_J, medidoEm: '2026-12-24T10:00:00.000Z' } },
    antes: [{ campo: 'comp', valor: 3300, rev: 2, medidoEm: '2026-12-24T11:00:00.000Z' }],
  }) });
  assert.strictEqual(conflitosDaMedicao(antigo)[0].maisAntigo, true);
  const novo = doc({ i_parede_a: P('A', 3520, {
    origem: { comp: { rev: 1, aparelho: APA_J, medidoEm: '2026-12-24T12:00:00.000Z' } },
    antes: [{ campo: 'comp', valor: 3300, rev: 2, medidoEm: '2026-12-24T11:00:00.000Z' }],
  }) });
  assert.strictEqual(conflitosDaMedicao(novo)[0].maisAntigo, false);
});

ok('C: item sem origem (importado) e item null ou t desconhecido: não quebra', () => {
  const d = doc({
    i_parede_a: P('A', 3520, { em: AGORA, por: 'Ana', antes: [{ campo: 'comp', valor: 3300, rev: 2, em: AGORA, por: 'Ana' }] }),
    i_parede_b: null,
    i_parede_c: { t: 'xpto', antes: [{ campo: 'comp', valor: 1, rev: 1 }] },
  });
  const cs = conflitosDaMedicao(d);
  assert.strictEqual(cs.length, 1);
  assert.strictEqual(cs[0].atual.por, 'Ana');
});

ok('A: item null, t desconhecido e item que não é objeto no documento: a gravação cria o item como se não existisse', () => {
  const d = doc({ i_parede_a: null, i_parede_b: { t: 'xpto', comp: 2600 }, i_alt00001: 'texto' });
  const r = grava(d, { i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J } });
  assert.strictEqual(r.doc.i_parede_a.rev, 1);
  const r2 = grava(d, { nome: 'Sala' });
  assert.strictEqual(r2.doc.i_parede_a, null, 'item null fica como está');
  assert.strictEqual(fotosDaMedicao(d, true).length, 0);
  assert.strictEqual(seloDaMedicao(d), 'nao_conferida');
  recusa(() => confere(d), 422, 'incompleta');
});

ok('E.2: rev gravada que não é inteiro vale 0; item de t desconhecido e não-objeto não contam no limite', () => {
  const d = doc({ i_parede_a: P('A', 3520, { rev: 'x', em: AGORA, por: 'Ana' }), i_zz000001: { t: 'xpto', comp: 1 } });
  d.i_zz000002 = 'lixo';
  const r = grava(d, { i_parede_a: { comp: 3530, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_parede_a.rev, 1, 'rev inválida vale 0, então a nova é 1');
  // 200 notas válidas + um item de t desconhecido e um texto: a gravação de mais uma nota ainda é a 201ª, aceita com aviso
  const cheio = doc(Object.assign(itensNota(200), { i_zz000001: { t: 'xpto' }, i_zz000002: 'lixo' }));
  const aceita = grava(cheio, { i_zz000201: { t: 'nota', texto: 'mais uma' } }).doc;
  assert.strictEqual(Object.keys(aceita).filter((k) => k.startsWith('i_') && typeof aceita[k] === 'object' && aceita[k].t === 'nota').length, 201);
});

ok('conferir: conflito de medida exige ressalva da conta conflito:<item>; com ressalva escrita confere', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  d = grava(d, {
    acabamento: { paredes: 'acabadas', piso: 'acabado' },
    i_parede_b: P('B', 2610), i_parede_c: P('C', 3520), i_parede_d: P('D', 2600), i_alt00001: { t: 'altura', comp: 2600 },
  }).doc;
  const e = recusa(() => confere(d), 422, 'ressalva');
  assert.deepStrictEqual(e.extra.contas, ['conflito:i_parede_a']);
  const ok2 = confere(d, { ressalvas: [{ conta: 'conflito:i_parede_a', texto: 'Medi de novo, ficou 3520.' }] });
  assert.strictEqual(seloDaMedicao(ok2.doc), 'conferida_ressalva');
});

// ---------------- 4. limites ----------------
ok('limites: 201 itens aceito com aviso limite; 401 recusado; editar item com 401 já gravados aceito', () => {
  const d201 = doc(itensNota(200));
  const aceita = grava(d201, { i_zz000201: { t: 'nota', texto: 'mais uma' } });
  assert.strictEqual(Object.keys(aceita.doc).filter((k) => k.startsWith('i_')).length, 201);
  assert.ok(avisoDe(contasDaMedicao(aceita.doc, 5), 'limite'), 'aviso de limite');
  const d400 = doc(itensNota(400));
  recusa(() => grava(d400, { i_zz000401: { t: 'nota', texto: 'mais' } }), 422, 'limite');
  const d401 = doc(itensNota(401));
  const edita = grava(d401, { i_n0000001: { texto: 'trocado' } });
  assert.strictEqual(edita.doc.i_n0000001.texto, 'trocado');
});

ok('limites: 1000 itens contando os apagados; 1001 recusado; editar um dos 1000 aceito', () => {
  const todos = Object.fromEntries(Object.entries(itensNota(1000)).map(([k, v]) => [k, Object.assign({}, v, { apagado: true })]));
  const d1000 = doc(todos);
  recusa(() => grava(d1000, { i_zz000001: { t: 'nota', texto: 'nova' } }), 422, 'limite');
  const edita = grava(d1000, { i_n0000001: { texto: 'trocado' } });
  assert.strictEqual(edita.doc.i_n0000001.texto, 'trocado');
  assert.strictEqual(edita.doc.i_n0000001.apagado, undefined, 'nota apagada com medida nova volta');
});

ok('limites: 41 fotos aceito, 81 recusado; editar foto com 80 já gravadas aceito', () => {
  const d40 = doc(fotosN(40));
  assert.strictEqual(fotosDaMedicao(grava(d40, { i_zz000041: { t: 'foto', foto: FOTO } }).doc, false).length, 41);
  const d80 = doc(fotosN(80));
  recusa(() => grava(d80, { i_zz000081: { t: 'foto', foto: FOTO } }), 422, 'limite');
  const edita = grava(d80, { i_f0000001: { legenda: 'nova' } });
  assert.strictEqual(edita.doc.i_f0000001.legenda, 'nova');
});

ok('limites: ficha importada com 81 fotos aceita parede nova e continua recusando foto nova', () => {
  const d81 = doc(fotosN(81));
  assert.strictEqual(grava(d81, { i_parede_a: { t: 'parede', comp: 3520 } }).doc.i_parede_a.comp, 3520);
  const e = recusa(() => grava(d81, { i_zz000082: { t: 'foto', foto: FOTO } }), 422, 'limite');
  assert.ok(e.message.includes('80 fotos'), e.message);
});

ok('limites: com 401 vivos, item novo que já nasce apagado é aceito (ativos não cresceu)', () => {
  const d401 = doc(itensNota(401));
  const r = grava(d401, { i_zz000402: { t: 'nota', texto: 'nasce apagada', apagado: true } }).doc;
  assert.strictEqual(r.i_zz000402.apagado, true);
  assert.strictEqual(Object.keys(r).filter((k) => k.startsWith('i_')).length, 402);
});

ok('limites: 20 cômodos aceito (19 existentes), 40 já existentes recusado', () => {
  assert.strictEqual(gravar(null, 'set', { projetoId: 'p1' }, ctx({ comodosNoProjeto: 19 })).op, 'set');
  recusa(() => gravar(null, 'set', { projetoId: 'p1' }, ctx({ comodosNoProjeto: 40 })), 422, 'limite');
  assert.ok(LIMITES.comodos === 20 && LIMITES.itens === 200 && LIMITES.fotos === 40);
});

// ---------------- 5. conferência e desfazer ----------------
ok('conferir: ficha completa fica conferida', () => {
  const r = confere(fichaCompleta());
  assert.strictEqual(r.doc.estado, 'conferida');
  assert.strictEqual(seloDaMedicao(r.doc), 'conferida');
});

ok('conferir: falta parede ou altura recusado com o que falta', () => {
  const d = fichaCompleta();
  delete d.i_parede_c;
  const e = recusa(() => confere(d), 422, 'incompleta');
  assert.ok(e.message.includes('C'), e.message);
  const s = fichaCompleta();
  delete s.i_alt00001;
  recusa(() => confere(s), 422, 'incompleta');
});

ok('conferir: diagonal que não fecha sem ressalva dá 422 com a conta; com ressalva confere', () => {
  const d = quad(null, { d13: 4410, d24: 4400 });
  const e = recusa(() => confere(d), 422, 'ressalva');
  assert.deepStrictEqual(e.extra.contas, ['diagonal']);
  const r = confere(d, { ressalvas: [{ conta: 'diagonal', texto: 'Medi de novo, a trena escorregou.' }] });
  assert.strictEqual(seloDaMedicao(r.doc), 'conferida_ressalva');
});

ok('conferir: ressalva de 9 letras recusada; de exatamente 10 letras aceita', () => {
  const d = quad(null, { d13: 4410, d24: 4400 });
  recusa(() => confere(d, { ressalvas: [{ conta: 'diagonal', texto: 'abcdefghi' }] }), 422, 'ressalva');
  const r = confere(d, { ressalvas: [{ conta: 'diagonal', texto: 'abcdefghij' }] });
  assert.strictEqual(seloDaMedicao(r.doc), 'conferida_ressalva');
});

ok('conferir: guarda só a primeira ressalva válida de cada conta exigida', () => {
  const d = quad(null, { d13: 4410, d24: 4400 });
  const r = confere(d, { ressalvas: [
    { conta: 'diagonal', texto: 'curta' },
    { conta: 'diagonal', texto: 'Medi de novo, a trena escorregou.' },
    { conta: 'diagonal', texto: 'Outra ressalva bem longa para a mesma conta.' },
  ] });
  assert.deepStrictEqual(r.doc.conferencia.ressalvas, [{ conta: 'diagonal', texto: 'Medi de novo, a trena escorregou.' }]);
});

ok('conferir: mais de 500 ressalvas no pedido dá 422; 500 passa', () => {
  const d = quad(null, { d13: 4410, d24: 4400 });
  const muitas = Array.from({ length: 501 }, () => ({ conta: 'diagonal', texto: 'abcdefghijk' }));
  recusa(() => confere(d, { ressalvas: muitas }), 422, 'ressalva');
  const quinhentas = muitas.slice(0, 500);
  assert.strictEqual(seloDaMedicao(confere(d, { ressalvas: quinhentas }).doc), 'conferida_ressalva');
});

ok('conferir: sem paredes acabadas pede ressalva; com ressalva fica com ressalva', () => {
  const d = fichaCompleta();
  d.acabamento = { paredes: 'falta', piso: 'acabado' };
  const e = recusa(() => confere(d), 422, 'ressalva');
  assert.deepStrictEqual(e.extra.contas, ['paredes_acabadas']);
  const r = confere(d, { ressalvas: [ressalva('paredes_acabadas')] });
  assert.strictEqual(seloDaMedicao(r.doc), 'conferida_ressalva');
});

ok('conferir: sem diagonal vira conferida_ressalva com a ressalva do servidor', () => {
  const r = confere(quad(null, null));
  assert.strictEqual(seloDaMedicao(r.doc), 'conferida_ressalva');
  assert.deepStrictEqual(r.doc.conferencia.ressalvas, [{ conta: 'esquadro', texto: 'Esquadro não medido.' }]);
});

ok('conferir: só uma diagonal idem, com o texto de sem prova', () => {
  const r = confere(quad(null, { d13: 4410 }));
  assert.deepStrictEqual(r.doc.conferencia.ressalvas, [{ conta: 'esquadro', texto: 'Só uma diagonal medida: sem prova das medidas.' }]);
});

ok('conferir: ressalva desnecessária é descartada', () => {
  const r = confere(fichaCompleta(), { ressalvas: [{ conta: 'piso_acabado', texto: 'piso de taco mesmo' }] });
  assert.deepStrictEqual(r.doc.conferencia.ressalvas, []);
});

ok('conferir: versão antiga dá 409', () => {
  const d = fichaCompleta();
  recusa(() => conferir(d, { versao: d.v - 1, ressalvas: [] }, ctx()), 409, 'versao');
});

ok('conferir: croqui só pede altura', () => {
  const d = doc({ i_alt00001: { t: 'altura', comp: 2600 } }, { paredes: 'croqui', forma: 'outra', acabamento: { paredes: 'acabadas', piso: 'acabado' } });
  const r = confere(d);
  assert.strictEqual(r.doc.estado, 'conferida');
  recusa(() => confere(doc({}, { paredes: 'croqui' })), 422, 'incompleta');
});

ok('conferir: forma outra pede no mínimo uma parede com medida', () => {
  const sem = doc({ i_alt00001: { t: 'altura', comp: 2600 } }, { forma: 'outra' });
  const e = recusa(() => confere(sem), 422, 'incompleta');
  assert.ok(e.message.includes('pelo menos uma parede'), e.message);
  const com = doc({ i_alt00001: { t: 'altura', comp: 2600 }, i_parede_c: P('C', 3000) }, { forma: 'outra' });
  assert.strictEqual(confere(com).doc.estado, 'conferida');
});

ok('conferir: mudar medida volta com a linha no histórico, com o nome do que mudou', () => {
  const r = confere(fichaCompleta());
  const g = grava(r.doc, { i_parede_a: { comp: 3530 } });
  assert.strictEqual(g.doc.estado, 'nao_conferida');
  assert.strictEqual(g.doc.conferencia, null);
  assert.strictEqual(ultimoHistorico(g.doc).o, 'voltou');
  assert.strictEqual(ultimoHistorico(g.doc).motivo, 'Parede A');
});

ok('conferir: foto, nota, obs e nome não voltam a ficha', () => {
  const r = confere(fichaCompleta());
  assert.strictEqual(grava(r.doc, { i_foto0001: { t: 'foto', foto: FOTO } }).doc.estado, 'conferida');
  assert.strictEqual(grava(r.doc, { i_nota0001: { t: 'nota', texto: 'x' } }).doc.estado, 'conferida');
  assert.strictEqual(grava(r.doc, { i_parede_a: { obs: 'lateral' } }).doc.estado, 'conferida');
  assert.strictEqual(grava(r.doc, { nome: 'Sala' }).doc.estado, 'conferida');
});

ok('volta: criar, apagar e restaurar item de medida voltam a ficha; o motivo diz o item', () => {
  const criar = grava(conferida(), { i_parede_e: { t: 'parede', comp: 1000 } }).doc;
  assert.strictEqual(criar.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(criar).motivo, 'Parede E');
  const apagar = grava(conferida(), { i_parede_a: { apagado: true } }).doc;
  assert.strictEqual(apagar.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(apagar).motivo, 'Parede A');
  // mesmo aparelho em toda a sequência: gravação sem aparelho conflita com o que outro celular gravou (regra da correção)
  const vao = grava(conferida(), { i_vao00001: { t: 'vao', tipo: 'janela', dist: 100, largura: 800, altura: 1000, aparelho: APA_J } }).doc;
  const b = grava(confere(vao).doc, { i_vao00001: { apagado: true, aparelho: APA_J } }).doc;
  assert.strictEqual(b.estado, 'nao_conferida');
  assert.strictEqual(b.i_vao00001.apagado, true);
  const c = confere(b).doc;
  const restaura = grava(c, { i_vao00001: { apagado: false, aparelho: APA_J } }).doc;
  assert.strictEqual(restaura.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(restaura).motivo, 'Vão');
});

ok('volta: editar vão, editar ponto (criado e tipo) e forma, paredes e acabamento voltam a ficha', () => {
  const comVao = confere(grava(conferida(), { i_vao00001: { t: 'vao', tipo: 'janela', dist: 100, largura: 800, altura: 1000 } }).doc).doc;
  assert.strictEqual(grava(comVao, { i_vao00001: { dist: 200 } }).doc.estado, 'nao_conferida');
  const comPonto = grava(comVao, { i_pon00001: { t: 'ponto', tipo: 'tomada', altura: 300 } }).doc;
  const conf = confere(comPonto).doc;
  const mudaTipo = grava(conf, { i_pon00001: { tipo: 'luz' } }).doc;
  assert.strictEqual(mudaTipo.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(mudaTipo).motivo, 'Ponto');
  assert.strictEqual(grava(conferida(), { forma: 'outra' }).doc.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(grava(conferida(), { forma: 'outra' }).doc).motivo, 'Forma');
  assert.strictEqual(grava(conferida(), { paredes: 'croqui' }).doc.estado, 'nao_conferida');
  assert.strictEqual(grava(conferida(), { acabamento: { piso: 'falta' } }).doc.estado, 'nao_conferida');
});

ok('volta: onde, desc, ordem e legenda não voltam; excluir o cômodo também não', () => {
  assert.strictEqual(grava(conferida(), { i_alt00001: { onde: 'parede da pia' } }).doc.estado, 'conferida', 'onde');
  const comObs = confere(grava(conferida(), { i_obs00001: { t: 'obstaculo', dist: 100, largura: 300, altura: 300, sai: 200 } }).doc).doc;
  assert.strictEqual(grava(comObs, { i_obs00001: { desc: 'pilar' } }).doc.estado, 'conferida', 'desc');
  assert.strictEqual(grava(conferida(), { ordem: 5 }).doc.estado, 'conferida', 'ordem');
  const comFoto = grava(conferida(), { i_foto0001: { t: 'foto', foto: FOTO, legenda: 'x' } }).doc;
  assert.strictEqual(comFoto.estado, 'conferida', 'criar foto não volta');
  assert.strictEqual(grava(comFoto, { i_foto0001: { legenda: 'y' } }).doc.estado, 'conferida', 'legenda');
  const excl = grava(conferida(), { excluido: true }).doc;
  assert.strictEqual(excl.estado, 'conferida', 'excluir o cômodo');
});

ok('conferir: histórico para em 20 linhas', () => {
  let d = fichaCompleta();
  for (let n = 0; n < 15; n++) {
    d = confere(d).doc;
    d = desfaz(d, 'refazer').doc;
  }
  assert.strictEqual(d.historico.length, 20);
});

ok('desfazer: com motivo volta; sem motivo 422; em ficha não conferida 409', () => {
  const c = confere(fichaCompleta());
  const r = desfaz(c.doc, 'medi de novo');
  assert.strictEqual(r.doc.estado, 'nao_conferida');
  assert.strictEqual(ultimoHistorico(r.doc).o, 'desfez');
  assert.strictEqual(ultimoHistorico(r.doc).motivo, 'medi de novo');
  recusa(() => desfazer(c.doc, { motivo: '   ' }, ctx()), 422, 'motivo');
  recusa(() => desfazer(fichaCompleta(), { motivo: 'x' }, ctx()), 409, 'nao_conferida');
});

// ---------------- 6. cômodo excluído ----------------
ok('excluído: marca, recebe medida depois (chegouDepois), restaura', () => {
  const d = fichaCompleta();
  const m = grava(d, { excluido: true });
  assert.strictEqual(m.doc.excluido, true);
  assert.strictEqual(m.doc.excluidoEm, AGORA);
  const c = grava(m.doc, { i_parede_a: { comp: 3600 } });
  assert.strictEqual(c.doc.chegouDepois, true);
  const r = grava(c.doc, { excluido: false });
  assert.strictEqual(r.doc.excluido, false);
  assert.strictEqual(r.doc.excluidoEm, '');
  assert.strictEqual(r.doc.chegouDepois, false);
  recusa(() => conferir(m.doc, { versao: m.doc.v, ressalvas: [] }, ctx()), 404, 'nao_encontrado');
});

// ---------------- 7. mensagens e histórico sem legenda, observação nem anotação ----------------
ok('mensagens e histórico não levam legenda, observação nem anotação', () => {
  const d = grava(fichaCompleta(), {
    i_foto0001: { t: 'foto', foto: FOTO, legenda: 'SEGREDO-LEGENDA' },
    i_parede_a: { obs: 'SEGREDO-OBS' },
    i_nota0001: { t: 'nota', texto: 'SEGREDO-NOTA' },
  }).doc;
  const r = confere(d);
  const g = grava(r.doc, { i_parede_a: { comp: 3600, obs: 'SEGREDO-OBS2' } });
  assert.ok(!JSON.stringify(g.doc.historico).includes('SEGREDO'));
  const e = recusa(() => grava(d, { i_foto0002: { t: 'foto', foto: 'ruim.jpg', legenda: 'SEGREDO-LEGENDA' } }), 422, 'foto');
  assert.ok(!e.message.includes('SEGREDO'));
  const n = recusa(() => grava(d, { i_nota0002: { t: 'nota', texto: 123, obs: 'SEGREDO-NOTA' } }), 422, 'texto');
  assert.ok(!n.message.includes('SEGREDO'));
  assert.ok(!JSON.stringify(conflitosDaMedicao(g.doc)).includes('SEGREDO-LEGENDA'));
  const nota = grava(r.doc, { i_nota0003: { t: 'nota', texto: 'SEGREDO-NOTA' } });
  assert.strictEqual(nota.doc.estado, 'conferida', 'anotação não volta a ficha');
  assert.ok(!JSON.stringify(nota.doc.historico).includes('SEGREDO'));
});

// ---------------- 8. fotos, selo e leituras ----------------
ok('fotosDaMedicao: só as vivas, e com incluirApagadas as apagadas também', () => {
  const d = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO }, i_foto0002: { t: 'foto', foto: '1123456789abcdef.png' } }).doc;
  d.i_foto0002.apagado = true;
  assert.deepStrictEqual(fotosDaMedicao(d, false), [FOTO]);
  assert.deepStrictEqual(fotosDaMedicao(d, true), [FOTO, '1123456789abcdef.png']);
});

// ---------------- 9. segunda rodada da correção do M0 ----------------
// cômodo de Maria: quatro paredes gravadas por ela (rev 1 cada)
const comodoDeMaria = () => grava(criada(), {
  i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_M },
  i_parede_b: { t: 'parede', comp: 2610, aparelho: APA_M },
  i_parede_c: { t: 'parede', comp: 3520, aparelho: APA_M },
  i_parede_d: { t: 'parede', comp: 2600, aparelho: APA_M },
}, { por: 'Maria' }).doc;
// vão de João (800), Maria grava 900 vendo a revisão 1
const vaoComMaria = () => {
  const d = grava(criada(), { i_vao00001: { t: 'vao', tipo: 'janela', largura: 800, altura: 1000, aparelho: APA_J } }).doc;
  return grava(d, { i_vao00001: { largura: 900, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
};
const linhas = (it) => (it.antes || []).map((l) => l.campo + ':' + l.valor);

ok('2ª rodada 1: João, sem rede, manda 820 (revVista 1) e depois apaga: o item fica vivo, com largura 900 e apagado em antes', () => {
  let d = vaoComMaria();
  d = grava(d, { i_vao00001: { largura: 820, revVista: 1, aparelho: APA_J } }).doc;
  const r = grava(d, { i_vao00001: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!r.i_vao00001.apagado, 'o item continua vivo');
  assert.strictEqual(r.i_vao00001.largura, 820);
  assert.ok(linhas(r.i_vao00001).includes('largura:900'), linhas(r.i_vao00001).join(' '));
  assert.ok(linhas(r.i_vao00001).includes('apagado:true'), linhas(r.i_vao00001).join(' '));
});

ok('2ª rodada 1: João limpa a largura (null) antes de apagar, sem rede: o item fica vivo e a largura 900 vai para antes', () => {
  let d = vaoComMaria();
  d = grava(d, { i_vao00001: { largura: null, revVista: 1, aparelho: APA_J } }).doc;
  const r = grava(d, { i_vao00001: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!r.i_vao00001.apagado, 'o item continua vivo');
  assert.strictEqual(r.i_vao00001.largura, undefined, 'o campo continua limpo');
  assert.ok(linhas(r.i_vao00001).includes('largura:900'), linhas(r.i_vao00001).join(' '));
  assert.ok(linhas(r.i_vao00001).includes('apagado:true'), linhas(r.i_vao00001).join(' '));
});

ok('2ª rodada 1: ordem inversa, apaga atrasado primeiro e limpa o campo depois: item vivo, as duas linhas em antes', () => {
  let d = vaoComMaria();
  d = grava(d, { i_vao00001: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!d.i_vao00001.apagado, 'o apagar atrasado não apaga');
  d = grava(d, { i_vao00001: { largura: null, revVista: 1, aparelho: APA_J } }).doc;
  assert.ok(!d.i_vao00001.apagado, 'continua vivo depois de limpar');
  assert.strictEqual(d.i_vao00001.largura, undefined);
  assert.ok(linhas(d.i_vao00001).includes('largura:900'), linhas(d.i_vao00001).join(' '));
  assert.ok(linhas(d.i_vao00001).includes('apagado:true'), linhas(d.i_vao00001).join(' '));
});

ok('2ª rodada 1: apagar com a revisão atual apaga de verdade, sem linha em antes', () => {
  const d = vaoComMaria();
  const r = grava(d, { i_vao00001: { apagado: true, revVista: 2, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_vao00001.apagado, true);
  assert.strictEqual(r.i_vao00001.antes, undefined);
});

ok('2ª rodada 2: João exclui sem ver as quatro paredes de Maria: chegouDepois true; aparelho e vistos não são gravados', () => {
  const r = grava(comodoDeMaria(), { excluido: true, aparelho: APA_J });
  assert.strictEqual(r.doc.excluido, true);
  assert.strictEqual(r.doc.chegouDepois, true);
  assert.ok(!('vistos' in r.doc) && !('aparelho' in r.doc), 'não vai para o cômodo');
  assert.ok(!('vistos' in r.data) && !('aparelho' in r.data), 'não vai para a gravação');
});

ok('2ª rodada 2: João exclui só itens dele mesmo ainda na fila (sem vistos): chegouDepois false', () => {
  const j = grava(criada(), {
    i_parede_a: { t: 'parede', comp: 3520, aparelho: APA_J }, i_parede_b: { t: 'parede', comp: 2610, aparelho: APA_J },
  }).doc;
  assert.strictEqual(grava(j, { excluido: true, aparelho: APA_J }).doc.chegouDepois, false);
});

ok('2ª rodada 2: vistos completo, com a revisão de cada item, dá chegouDepois false; com aparelho inválido vale o mesmo', () => {
  const m = comodoDeMaria();
  const vistos = { i_parede_a: 1, i_parede_b: 1, i_parede_c: 1, i_parede_d: 1 };
  assert.strictEqual(grava(m, { excluido: true, aparelho: APA_J, vistos }).doc.chegouDepois, false);
  assert.strictEqual(grava(m, { excluido: true, aparelho: 'X!', vistos }).doc.chegouDepois, false);
});

ok('2ª rodada 2: Maria mudou a parede A depois da revisão vista: João exclui com vistos de A antiga, chegouDepois true', () => {
  const m = grava(comodoDeMaria(), { i_parede_a: { comp: 3600, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  const vistos = { i_parede_a: 1, i_parede_b: 2, i_parede_c: 1, i_parede_d: 1 };
  assert.strictEqual(grava(m, { excluido: true, aparelho: APA_J, vistos }).doc.chegouDepois, true);
});

ok('2ª rodada 2: vistos malformado (texto, lista, null, número, __proto__ por JSON.parse, valores inválidos): sem erro, chegouDepois true', () => {
  const m = comodoDeMaria();
  const malformados = [
    'texto', [1, 2], null, 7,
    JSON.parse('{"__proto__":{"i_parede_a":1,"i_parede_b":1,"i_parede_c":1,"i_parede_d":1}}'),
    { i_parede_a: 'x', i_parede_b: -1, i_parede_c: 99, i_parede_d: 1.5 },
  ];
  for (const vistos of malformados) {
    const r = grava(m, { excluido: true, aparelho: APA_J, vistos });
    assert.strictEqual(r.doc.chegouDepois, true, 'vistos: ' + JSON.stringify(vistos));
  }
});

ok('2ª rodada 2: na gravação que exclui, a regra de vistos vale mesmo que ela mude um item; vistos não entra no cômodo', () => {
  const m = comodoDeMaria();
  const r = grava(m, {
    excluido: true, aparelho: APA_J, vistos: { i_parede_a: 1, i_parede_b: 1, i_parede_c: 1, i_parede_d: 1 },
    i_parede_b: { comp: 2620, aparelho: APA_J, revVista: 1 },
  });
  assert.strictEqual(r.doc.chegouDepois, false);
  assert.strictEqual(r.doc.i_parede_b.comp, 2620);
});

ok('2ª rodada 3: Maria 3300, João atrasado 3520, João de novo 3300: no fim não há conflito, a linha 3300 fica guardada', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3300, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 0, aparelho: APA_J } }).doc;
  assert.strictEqual(conflitosDaMedicao(d).length, 1, 'com 3520 há conflito');
  assert.ok(avisoDe(contasDaMedicao(d, 5), 'conflito:i_parede_a').exigeRessalva, 'e exige ressalva');
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 2, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.comp, 3300);
  assert.deepStrictEqual(d.i_parede_a.antes.map((l) => [l.campo, l.valor]), [['comp', 3300]], 'a linha fica guardada');
  assert.deepStrictEqual(conflitosDaMedicao(d), []);
  assert.strictEqual(avisoDe(contasDaMedicao(d, 5), 'conflito:i_parede_a'), undefined);
});

ok('2ª rodada 4: medir de novo item apagado com 400 vivos é aceito; a recusa é só para item novo', () => {
  const d = doc(Object.assign(itensNota(400), { i_zz000401: { t: 'nota', texto: 'x', apagado: true } }));
  const r = grava(d, { i_zz000401: { texto: 'volta', aparelho: APA_J } });
  assert.strictEqual(r.doc.i_zz000401.apagado, undefined, 'o item voltou');
  assert.strictEqual(r.doc.i_zz000401.texto, 'volta');
  recusa(() => grava(d, { i_zz000402: { t: 'nota', texto: 'mais' } }), 422, 'limite');
});

ok('2ª rodada 4: ficha com 81 fotos (importada) aceita editar legenda e recusa foto nova', () => {
  const d = doc(fotosN(81));
  assert.strictEqual(grava(d, { i_f0000001: { legenda: 'nova' } }).doc.i_f0000001.legenda, 'nova');
  recusa(() => grava(d, { i_zz000082: { t: 'foto', foto: FOTO } }), 422, 'limite');
});

ok('2ª rodada 5: apagar atrasado repetido não põe outra linha apagado; sem mais nada, mudou false', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(d.i_parede_a.antes.filter((l) => l.campo === 'apagado').length, 1);
  const r = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } });
  assert.strictEqual(r.mudou, false);
  assert.deepStrictEqual(r.doc.i_parede_a, d.i_parede_a);
});

ok('2ª rodada 5: apagar atrasado repetido com outra mudança junto: continua uma linha apagado só', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J } }).doc;
  const s = grava(d, { i_parede_a: { apagado: true, comp: 3600, revVista: 1, aparelho: APA_J } });
  assert.strictEqual(s.mudou, true);
  assert.strictEqual(s.doc.i_parede_a.antes.filter((l) => l.campo === 'apagado').length, 1);
  assert.strictEqual(s.doc.i_parede_a.comp, 3600);
});

ok('2ª rodada 7: resolvido com uma linha vista e outra mais nova no mesmo campo: sai só a vista', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3400, revVista: 2, aparelho: APA_M } }, { por: 'Maria' }).doc;
  assert.deepStrictEqual(d.i_parede_a.antes.map((l) => [l.valor, l.rev]), [[3300, 3], [3520, 4]]);
  const r = grava(d, { i_parede_a: { resolvido: ['comp'], revVista: 3, aparelho: APA_J } }).doc;
  assert.deepStrictEqual(r.i_parede_a.antes.map((l) => [l.valor, l.rev]), [[3520, 4]]);
});

ok('2ª rodada 7: voltar para o valor anterior com resolvido e a revisão atual na mesma gravação: valor trocado, antes vazio', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3250, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3300, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  d = grava(d, { i_parede_a: { comp: 3520, revVista: 1, aparelho: APA_J } }).doc;
  const r = grava(d, { i_parede_a: { comp: 3300, resolvido: ['comp'], revVista: d.i_parede_a.rev, aparelho: APA_J } }).doc;
  assert.strictEqual(r.i_parede_a.comp, 3300);
  assert.strictEqual(r.i_parede_a.antes, undefined);
});

ok('2ª rodada 7: a linha apagado leva em, por e medidoEm da gravação que apagou, e a revisão nova', () => {
  let d = grava(criada(), { i_parede_a: { t: 'parede', comp: 3400, aparelho: APA_J } }).doc;
  d = grava(d, { i_parede_a: { comp: 3500, revVista: 1, aparelho: APA_M, medidoEm: '2026-12-24T09:00:00.000Z' } }, { por: 'Maria' }).doc;
  const r = grava(d, { i_parede_a: { apagado: true, revVista: 1, aparelho: APA_J, medidoEm: '2026-12-24T11:00:00.000Z' } }).doc;
  const l = r.i_parede_a.antes.find((x) => x.campo === 'apagado');
  assert.strictEqual(l.valor, true);
  assert.strictEqual(l.rev, 3);
  assert.strictEqual(l.em, AGORA);
  assert.strictEqual(l.por, 'João');
  assert.strictEqual(l.medidoEm, '2026-12-24T11:00:00.000Z');
});

ok('2ª rodada 7: conflito de parede e de tipo de vão exige ressalva da conta conflito:<item>', () => {
  let p = grava(fichaCompleta(), { i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 100, largura: 800, altura: 1000, aparelho: APA_J } }).doc;
  p = grava(p, { i_vao00001: { parede: 'B', revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  p = grava(p, { i_vao00001: { parede: 'C', revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(avisoDe(contasDaMedicao(p, 5), 'conflito:i_vao00001').exigeRessalva, true, 'parede');
  let t = grava(fichaCompleta(), { i_vao00002: { t: 'vao', tipo: 'janela', largura: 800, altura: 1000, aparelho: APA_J } }).doc;
  t = grava(t, { i_vao00002: { tipo: 'porta', revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
  t = grava(t, { i_vao00002: { tipo: 'vao', revVista: 1, aparelho: APA_J } }).doc;
  assert.strictEqual(avisoDe(contasDaMedicao(t, 5), 'conflito:i_vao00002').exigeRessalva, true, 'tipo');
  const e = recusa(() => confere(p), 422, 'ressalva');
  assert.ok(e.extra.contas.includes('conflito:i_vao00001'), e.extra.contas.join(' '));
});

ok('2ª rodada 7: conferir com tolerância 6 e parede B 2601 não exige ressalva; com 5 exige', () => {
  const d = quad({ B: 2601 }, { d13: 4410, d24: 4348 });
  assert.strictEqual(seloDaMedicao(confere(d, {}, { tolerancia: 6 }).doc), 'conferida');
  const e = recusa(() => confere(d, {}, { tolerancia: 5 }), 422, 'ressalva');
  assert.deepStrictEqual(e.extra.contas, ['diagonal']);
});

ok('2ª rodada 7: legenda atrasada em foto apagada: a foto continua apagada', () => {
  let d = grava(criada(), { i_foto0001: { t: 'foto', foto: FOTO, legenda: 'x', aparelho: APA_J } }).doc;
  d = grava(d, { i_foto0001: { apagado: true, aparelho: APA_J } }).doc;
  const r = grava(d, { i_foto0001: { legenda: 'y', revVista: 1, aparelho: APA_M } }).doc;
  assert.strictEqual(r.i_foto0001.apagado, true);
  assert.strictEqual(r.i_foto0001.legenda, 'y');
  assert.deepStrictEqual(fotosDaMedicao(r, false), []);
});

// ---------- M4b: a cópia da conta na tela (C1 e C2, contrato M4b, ponto 15) ----------
const htmlTela = require('../servidor/tela').ler(path.join(__dirname, '..', 'web', 'index.html'));
const srvTrecho = fs.readFileSync(path.join(__dirname, '..', 'servidor', 'medicao.js'), 'utf8');
const MARC_INI = '/*@@MEDICAO-INICIO@@*/', MARC_FIM = '/*@@MEDICAO-FIM@@*/';
// cômodos para a comparação: exemplos fixos e 40 sorteados com semente fixa (a mesma em todo teste)
function cenariosContas() {
  let s = 20261224;
  const sorteio = (a, b) => { s = (s * 16807) % 2147483647; return a + (s % (b - a + 1)); };
  const escolhe = (lista) => lista[sorteio(0, lista.length - 1)];
  const fixos = [
    quad(null, { d13: 4410 }),
    quad(null, { d13: 9000 }),
    quad({ B: 2601 }, { d13: 4410, d24: 4348 }),
    quad(null, { d13: 4410, d24: 4348 }),
    doc({ i_parede_a: P('A', 3520) }),
    doc({ i_parede_a: P('A', 3520) }, { acabamento: { paredes: 'falta', piso: 'falta' } }),
    doc({ i_parede_a: P('A', 3520), i_parede_c: P('C', 3520) }, { paredes: 'croqui', forma: 'outra' }),
    doc(itensNota(201)),
    doc({ i_parede_a: P('A', 3520, { antes: [{ campo: 'comp', valor: 3300, rev: 2, em: AGORA, por: 'Maria' }] }) }),
    doc({ i_parede_a: { t: 'parede', rot: 'A', comp: 'abc' }, i_vaoa0001: { t: 'vao', tipo: 'janela', parede: 'Z', dist: null, largura: 'x' } }),
    doc({ i_parede_a: P('A', 3520, { compBaixo: 3500, compAlto: 3530 }), i_altu0001: { t: 'altura', comp: 2595 }, i_altu0002: { t: 'altura', comp: 2700 } }),
  ];
  const sorteados = [];
  for (let i = 0; i < 40; i++) {
    const itens = {};
    'ABCD'.split('').forEach((L) => {
      if (sorteio(0, 9) === 0) return;
      const comp = sorteio(2400, 4500), it = { t: 'parede', rot: L, comp };
      if (sorteio(0, 2) === 0) it.compBaixo = comp + sorteio(-20, 20);
      if (sorteio(0, 3) === 0) it.antes = [{ campo: 'comp', valor: comp + sorteio(1, 30), rev: 1, em: AGORA, por: 'Maria' }];
      itens['i_parede_' + L.toLowerCase()] = it;
    });
    if (sorteio(0, 2) > 0) itens.i_diagonal_1_3 = { t: 'diagonal', de: 1, ate: 3, comp: sorteio(3800, 5000) };
    if (sorteio(0, 2) > 0) itens.i_diagonal_2_4 = { t: 'diagonal', de: 2, ate: 4, comp: sorteio(3800, 5000) };
    for (let k = 1; k <= sorteio(0, 3); k++) itens['i_altu000' + k] = { t: 'altura', comp: sorteio(2300, 2800) };
    for (let k = 1; k <= sorteio(0, 3); k++) {
      const vao = { t: 'vao', tipo: escolhe(['porta', 'janela', 'vao']), parede: escolhe(['A', 'B', 'C', 'D', 'E']), dist: sorteio(0, 1500), largura: sorteio(500, 1400), resto: sorteio(0, 1500), altura: sorteio(1800, 2400) };
      if (sorteio(0, 3) === 0) vao.antes = [{ campo: 'largura', valor: vao.largura + 50, rev: 1, em: AGORA, por: 'Maria' }];
      if (sorteio(0, 5) === 0) vao.apagado = true;
      itens['i_vaoa000' + k] = vao;
    }
    for (let k = 1; k <= sorteio(0, 2); k++) itens['i_pont000' + k] = { t: 'ponto', tipo: 'tomada', parede: 'B', dist: sorteio(0, 2000), altura: 300 };
    for (let k = 1; k <= sorteio(0, 1); k++) itens['i_obst000' + k] = { t: 'obstaculo', desc: 'Viga', parede: 'C', dist: sorteio(0, 900), largura: 200, altura: 300 };
    const over = {};
    if (sorteio(0, 4) === 0) over.paredes = 'croqui';
    if (sorteio(0, 3) === 0) over.forma = 'outra';
    if (sorteio(0, 2) === 0) over.acabamento = { paredes: 'falta', piso: 'falta' };
    sorteados.push(doc(itens, over));
  }
  return fixos.concat(sorteados);
}
ok('C1 o trecho da tela é igual, byte a byte, ao do servidor (marcadores incluídos)', () => {
  const de = (x) => x.slice(x.indexOf(MARC_INI), x.indexOf(MARC_FIM) + MARC_FIM.length);
  assert.strictEqual(htmlTela.split(MARC_INI).length, 2, 'a tela tem um marcador de início');
  assert.strictEqual(htmlTela.split(MARC_FIM).length, 2, 'a tela tem um marcador de fim');
  assert.ok(de(srvTrecho).length > 1000, 'o trecho do servidor existe');
  assert.strictEqual(de(htmlTela), de(srvTrecho));
});
ok('C2 a conta da tela dá o mesmo resultado que a do servidor em 51 cômodos (exemplos, croqui, malformados, conflito, tolerâncias)', () => {
  const abre = 'var medContas=(function(){', fecha = 'return contasDaMedicao})();';
  const a = htmlTela.indexOf(abre);
  assert.ok(a >= 0, 'a tela tem var medContas');
  const b = htmlTela.indexOf(fecha, a);
  assert.ok(b > a, 'a tela fecha medContas');
  const sandboxTela = vm.createContext({});
  vm.runInContext(htmlTela.slice(a, b + fecha.length), sandboxTela);
  const casos = cenariosContas();
  assert.ok(casos.length >= 30, 'pelo menos 30 cômodos');
  const tols = [1, 5, 30, undefined, 'x', 0, 31];
  casos.forEach((d, i) => {
    const tol = tols[i % tols.length];
    assert.strictEqual(JSON.stringify(sandboxTela.medContas(d, tol)), JSON.stringify(contasDaMedicao(d, tol)), 'cômodo ' + i + ' (tolerância ' + String(tol) + ')');
  });
});

// ---------- M5 (R1): remoção não vista, conflito que a ficha não mostra (contrato M5, R1) ----------
// um ponto (ou vão) que o João pôs (rev 1) e a Maria removeu com a rev 1 vista (rev 2)
const removidoPelaMaria = (tipoAntes, extra) => {
  const base = tipoAntes === 'ponto'
    ? { i_pont0001: { t: 'ponto', tipo: 'tomada', altura: 300, aparelho: APA_J } }
    : { i_vao00001: { t: 'vao', tipo: 'porta', parede: 'A', dist: 100, largura: 800, altura: 2100, aparelho: APA_J } };
  let d = grava(criada(), base).doc;
  const nome = Object.keys(base)[0];
  d = grava(d, { [nome]: Object.assign({ apagado: true, revVista: 1, aparelho: APA_M }, extra || {}) }, { por: 'Maria' }).doc;
  return { d, nome };
};

ok('M5-1: trocar o tipo de item que outro celular removeu, sem ter visto a remoção, traz o item de volta e a remoção vai para antes (ponto e vão)', () => {
  let { d, nome } = removidoPelaMaria('ponto');
  let it = grava(d, { [nome]: { t: 'ponto', tipo: 'luz', revVista: 1, aparelho: APA_J } }).doc[nome];
  assert.strictEqual(it.apagado, undefined, 'ponto: sem apagado');
  assert.strictEqual(it.tipo, 'luz', 'ponto: tipo novo');
  assert.strictEqual(it.altura, 300, 'ponto: altura mantida');
  const lp = (it.antes || []).filter((l) => l.campo === 'apagado');
  assert.strictEqual(lp.length, 1, 'ponto: uma linha de apagado em antes');
  assert.deepStrictEqual([lp[0].valor, lp[0].por], [true, 'Maria'], 'ponto: a remoção da Maria');
  ({ d, nome } = removidoPelaMaria('vao'));
  it = grava(d, { [nome]: { t: 'vao', tipo: 'janela', revVista: 1, aparelho: APA_J } }).doc[nome];
  assert.strictEqual(it.apagado, undefined, 'vão: sem apagado');
  assert.strictEqual(it.tipo, 'janela', 'vão: tipo novo');
  assert.strictEqual(it.largura, 800, 'vão: largura mantida');
  const lv = (it.antes || []).filter((l) => l.campo === 'apagado');
  assert.strictEqual(lv.length, 1, 'vão: uma linha de apagado em antes');
  assert.deepStrictEqual([lv[0].valor, lv[0].por], [true, 'Maria'], 'vão: a remoção da Maria');
});

ok('M5-2: trocar o tipo com a remoção já vista não traz o item de volta e não põe linha em antes', () => {
  for (const tipo of ['ponto', 'vao']) {
    const { d, nome } = removidoPelaMaria(tipo);
    const novo = tipo === 'ponto' ? 'luz' : 'janela';
    const it = grava(d, { [nome]: { t: tipo, tipo: novo, revVista: 2, aparelho: APA_J } }).doc[nome];
    assert.strictEqual(it.apagado, true, tipo + ': continua apagado');
    assert.ok(!(it.antes || []).some((l) => l.campo === 'apagado'), tipo + ': sem linha de apagado em antes');
  }
});

ok('M5-3: mesmo tipo que já estava, com a remoção não vista: nada muda e o item continua apagado', () => {
  const { d, nome } = removidoPelaMaria('ponto');
  const r = grava(d, { [nome]: { t: 'ponto', tipo: 'tomada', revVista: 1, aparelho: APA_J } });
  assert.strictEqual(r.mudou, false, 'sem gravação');
  assert.strictEqual(r.doc[nome].apagado, true, 'continua apagado');
});

ok('M5-4: cômodo no croqui não conta conflito de parede; cômodo com paredes na ficha conta e exige ressalva', () => {
  const itens = { i_parede_a: P('A', 3250, { antes: [{ campo: 'comp', valor: 3520, rev: 2, em: AGORA, por: 'Maria' }] }), i_altu0001: { t: 'altura', comp: 2600 } };
  const croqui = doc(itens, { paredes: 'croqui' });
  assert.strictEqual(avisoDe(contasDaMedicao(croqui, 5), 'conflito:i_parede_a'), undefined, 'croqui: sem aviso');
  assert.strictEqual(seloDaMedicao(confere(croqui).doc), 'conferida', 'croqui: confere sem ressalva');
  // ficha completa (quatro paredes e as duas diagonais), para a conferência chegar à ressalva
  const ficha = quad({ A: 3250 }, { d13: 4410, d24: 4348 });
  ficha.i_parede_a.antes = [{ campo: 'comp', valor: 3520, rev: 2, em: AGORA, por: 'Maria' }];
  const av = avisoDe(contasDaMedicao(ficha, 5), 'conflito:i_parede_a');
  assert.ok(av && av.exigeRessalva === true, 'ficha: aviso que exige ressalva');
  const e = recusa(() => confere(ficha), 422, 'ressalva');
  assert.ok(e.extra.contas.includes('conflito:i_parede_a'), e.extra.contas.join(' '));
});

ok('M5-5: diagonal com conflito só conta na forma quatro com paredes na ficha; vão com conflito no croqui conta', () => {
  const diagonal = { i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410, antes: [{ campo: 'comp', valor: 4400, rev: 2, em: AGORA, por: 'Maria' }] } };
  assert.strictEqual(avisoDe(contasDaMedicao(doc(diagonal, { forma: 'outra' }), 5), 'conflito:i_diagonal_1_3'), undefined, 'forma outra: sem aviso');
  const av = avisoDe(contasDaMedicao(doc(diagonal, { forma: 'quatro', paredes: 'ficha' }), 5), 'conflito:i_diagonal_1_3');
  assert.ok(av && av.exigeRessalva === true, 'quatro e ficha: aviso que exige ressalva');
  const vao = { i_parede_a: P('A', 3520), i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 100, largura: 800, altura: 1000, antes: [{ campo: 'largura', valor: 750, rev: 2, em: AGORA, por: 'Maria' }] } };
  const avVao = avisoDe(contasDaMedicao(doc(vao, { paredes: 'croqui' }), 5), 'conflito:i_vao00001');
  assert.ok(avVao && avVao.exigeRessalva === true, 'vão no croqui: aviso que exige ressalva');
});

// ---------- F1a: a parede de frente, o desenho e as siglas (contrato f1a) ----------
{
  const { siglaDoItem, letrasDeFrente, cantosDaParede, doCantoDireito, paredeDeFrente, desenhoDaFrente, itensNoToque } = M;
  // parede A de 3520 x 2600 (quad() traz as outras paredes); os itens entram por cima
  const naA = (itens, extra) => { const d = quad(); Object.assign(d, itens || {}, extra || {}); return d; };
  const frenteA = (itens, extra) => paredeDeFrente(naA(itens, extra), 'A');
  const ache = (f, id) => f.itens.find((i) => i.id === id);
  const pick = (it) => ({ forma: it.forma, x1: it.x1, x2: it.x2, y1: it.y1, y2: it.y2, falta: it.falta, bordas: it.bordas });
  const cheia = { esq: true, dir: true, base: true, topo: true };
  const semTopo = { esq: true, dir: true, base: true, topo: false };
  const semNada = { esq: false, dir: false, base: false, topo: false };
  const caixaSigla = (s) => ({ l: s.x - s.w / 2, t: s.y - s.h / 2, r: s.x + s.w / 2, b: s.y + s.h / 2 });
  const caixaSimbolo = (it) => ({ l: it.x - 7, t: it.y - 7, r: it.x + 7, b: it.y + 7 });
  const tocam = (p, q) => Math.max(p.l - q.r, q.l - p.r) < 1 && Math.max(p.t - q.b, q.t - p.b) < 1;
  const caixaCentro = (cx, cy, w, h) => ({ l: cx - w / 2, t: cy - h / 2, r: cx + w / 2, b: cy + h / 2 });
  // as duas cotas que a tela escreve (A1), calculadas pela moldura do desenho; a altura é de pé (14 de largura, texto de altura)
  const cotasDaFrente = (f, des) => {
    const m = des.moldura;
    const cotas = [];
    if (f.largura !== null) { const t = f.largura + ' mm'; cotas.push(caixaCentro(m.x + m.w / 2, m.y + m.h + 16, t.length * 6.4 + 6, 14)); }
    if (f.altura !== null) { const t = f.altura + ' mm'; cotas.push(caixaCentro(m.x - 10, m.y + m.h / 2, 14, t.length * 6.4 + 6)); }
    return cotas;
  };
  // ponto de dentro de um item do desenho, em frações do retângulo (x, y são o canto de cima à esquerda)
  const dentroDe = (it, fx, fy) => ({ x: it.x + it.w * fx, y: it.y + it.h * fy });
  const naSigla = (des, p) => des.itens.some((it) => { const s = caixaSigla(it.sigla); return p.x >= s.l && p.x <= s.r && p.y >= s.t && p.y <= s.b; });

  ok('FR1 torneira a 600 e 1100 em parede de 3520: 600 da esquerda, 2920 da direita e 1100 do piso, pela escala; canto direito', () => {
    const f = frenteA({ i_torn0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 } });
    assert.strictEqual(f.w, 3520);
    assert.strictEqual(f.h, 2600);
    assert.strictEqual(ache(f, 'i_torn0001').forma, 'ponto');
    const d = desenhoDaFrente(f, {});
    const it = ache(d, 'i_torn0001');
    const e = d.escala;
    perto(it.x - d.moldura.x, 600 * e, 0.1);
    perto(d.moldura.x + d.moldura.w - it.x, 2920 * e, 0.1);
    perto(d.moldura.y + d.moldura.h - it.y, 1100 * e, 0.1);
    assert.deepStrictEqual(doCantoDireito(600, 3520), { mm: 2920, passa: false });
    assert.deepStrictEqual(doCantoDireito(3600, 3520), { mm: null, passa: true });
    assert.deepStrictEqual(doCantoDireito(3520, 3520), { mm: 0, passa: false });
    assert.strictEqual(doCantoDireito(null, 3520), null);
  });

  ok('FR2 cantos: A (1/D, 2/B), B (2/A, 3/C), C (3/B, 4/D), D (4/C, 1/A); null fora do quadrilátero e na letra F', () => {
    const q = quad();
    assert.deepStrictEqual(cantosDaParede(q, 'A'), { esq: { canto: 1, parede: 'D' }, dir: { canto: 2, parede: 'B' } });
    assert.deepStrictEqual(cantosDaParede(q, 'B'), { esq: { canto: 2, parede: 'A' }, dir: { canto: 3, parede: 'C' } });
    assert.deepStrictEqual(cantosDaParede(q, 'C'), { esq: { canto: 3, parede: 'B' }, dir: { canto: 4, parede: 'D' } });
    assert.deepStrictEqual(cantosDaParede(q, 'D'), { esq: { canto: 4, parede: 'C' }, dir: { canto: 1, parede: 'A' } });
    assert.strictEqual(cantosDaParede(doc({}, { forma: 'outra' }), 'A'), null);
    assert.strictEqual(cantosDaParede(q, 'F'), null);
  });

  ok('FR3 letras: oferecidas A, B, C e ponto na F dão A, B, C, F; apagado, foto e letra inválida não entram', () => {
    const d = quad();
    Object.assign(d, {
      i_pont0001: { t: 'ponto', tipo: 'tomada', parede: 'F', dist: 100, altura: 300 },
      i_pont0002: { t: 'ponto', tipo: 'tomada', parede: 'G', dist: 100, altura: 300, apagado: true },
      i_foto0001: { t: 'foto', foto: FOTO, parede: 'H' },
    });
    assert.deepStrictEqual(letrasDeFrente(d, ['A', 'B', 'C']), ['A', 'B', 'C', 'F']);
    assert.deepStrictEqual(letrasDeFrente(d, ['Z', 'a', 'A']), ['A', 'F']);
  });

  ok('FR4 ponto: dist e altura dão ponto; só dist, linha V (falta altura); só altura, linha H (falta distância); nenhum, sem medida; zero conta', () => {
    const f = frenteA({
      i_pa: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 600, altura: 1100 },
      i_pb: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 600 },
      i_pc: { t: 'ponto', tipo: 'luz', parede: 'A', altura: 1100 },
      i_pd: { t: 'ponto', tipo: 'luz', parede: 'A' },
      i_pe: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 0, altura: 0 },
    });
    assert.deepStrictEqual(pick(ache(f, 'i_pa')), { forma: 'ponto', x1: 600, x2: 600, y1: 1100, y2: 1100, falta: '', bordas: null });
    assert.deepStrictEqual(pick(ache(f, 'i_pb')), { forma: 'linhaV', x1: 600, x2: 600, y1: 0, y2: 2600, falta: 'altura', bordas: null });
    assert.deepStrictEqual(pick(ache(f, 'i_pc')), { forma: 'linhaH', x1: 0, x2: 3520, y1: 1100, y2: 1100, falta: 'distância', bordas: null });
    assert.ok(f.semMedida.includes('i_pd') && !f.itens.some((i) => i.id === 'i_pd'), 'sem medida fica fora de itens');
    assert.deepStrictEqual(pick(ache(f, 'i_pe')), { forma: 'ponto', x1: 0, x2: 0, y1: 0, y2: 0, falta: '', bordas: null });
  });

  ok('FR4 vão: porta com e sem altura; janela sem peitoril (quatro tracejadas), com peitoril sem altura e com tudo; vão sem tipo; sem dist e só resto = sem medida; sem largura = linha', () => {
    const f = frenteA({
      i_va01: { t: 'vao', tipo: 'porta', parede: 'A', dist: 1000, largura: 800, peitoril: 50, altura: 2100 },
      i_va02: { t: 'vao', tipo: 'porta', parede: 'A', dist: 1000, largura: 800 },
      i_va03: { t: 'vao', tipo: 'janela', parede: 'A', dist: 600, largura: 800, altura: 1000 },
      i_va04: { t: 'vao', tipo: 'janela', parede: 'A', dist: 600, largura: 800, peitoril: 900 },
      i_va05: { t: 'vao', tipo: 'janela', parede: 'A', dist: 600, largura: 800, peitoril: 900, altura: 1000 },
      i_va06: { t: 'vao', parede: 'A', dist: 100, largura: 500, peitoril: 1000, altura: 1200 },
      i_va07: { t: 'vao', tipo: 'janela', parede: 'A', largura: 500, resto: 300 },
      i_va08: { t: 'vao', tipo: 'janela', parede: 'A', dist: 2000 },
    });
    assert.deepStrictEqual(pick(ache(f, 'i_va01')), { forma: 'ret', x1: 1000, x2: 1800, y1: 50, y2: 2150, falta: '', bordas: cheia });
    assert.deepStrictEqual(pick(ache(f, 'i_va02')), { forma: 'ret', x1: 1000, x2: 1800, y1: 0, y2: 2600, falta: 'altura', bordas: semTopo });
    assert.deepStrictEqual(pick(ache(f, 'i_va03')), { forma: 'ret', x1: 600, x2: 1400, y1: 0, y2: 2600, falta: 'peitoril', bordas: semNada });
    assert.deepStrictEqual(pick(ache(f, 'i_va04')), { forma: 'ret', x1: 600, x2: 1400, y1: 900, y2: 2600, falta: 'altura', bordas: semTopo });
    assert.deepStrictEqual(pick(ache(f, 'i_va05')), { forma: 'ret', x1: 600, x2: 1400, y1: 900, y2: 1900, falta: '', bordas: cheia });
    assert.deepStrictEqual(pick(ache(f, 'i_va06')), { forma: 'ret', x1: 100, x2: 600, y1: 1000, y2: 2200, falta: '', bordas: cheia });
    assert.strictEqual(ache(f, 'i_va06').tipo, '');
    assert.ok(f.semMedida.includes('i_va07'), 'só resto: sem medida');
    assert.deepStrictEqual(pick(ache(f, 'i_va08')), { forma: 'linhaV', x1: 2000, x2: 2000, y1: 0, y2: 2600, falta: 'largura', bordas: null });
  });

  ok('FR4 obstáculo: sem alturaPiso falta altura do piso (quatro tracejadas); com alturaPiso sem altura falta altura; alturaPiso 0 conta como medida', () => {
    const f = frenteA({
      i_ob01: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 200, altura: 300 },
      i_ob02: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 200, alturaPiso: 100 },
      i_ob03: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 200, alturaPiso: 100, altura: 300 },
      i_ob04: { t: 'obstaculo', desc: 'Pilar', parede: 'A', dist: 1000, largura: 200, alturaPiso: 0, altura: 300 },
    });
    assert.deepStrictEqual(pick(ache(f, 'i_ob01')), { forma: 'ret', x1: 0, x2: 200, y1: 0, y2: 2600, falta: 'altura do piso', bordas: semNada });
    assert.deepStrictEqual(pick(ache(f, 'i_ob02')), { forma: 'ret', x1: 0, x2: 200, y1: 100, y2: 2600, falta: 'altura', bordas: semTopo });
    assert.deepStrictEqual(pick(ache(f, 'i_ob03')), { forma: 'ret', x1: 0, x2: 200, y1: 100, y2: 400, falta: '', bordas: cheia });
    assert.deepStrictEqual(pick(ache(f, 'i_ob04')), { forma: 'ret', x1: 1000, x2: 1200, y1: 0, y2: 300, falta: '', bordas: cheia });
  });

  ok('FR5 passa: ponto a 3600 vira 3520 com passa; a 3520 não passa; porta 3000 + 800 vai a 3520; altura 2700 passa; sem medida nada passa e a moldura cresce', () => {
    const f = frenteA({
      i_p1: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 3600, altura: 1100 },
      i_p2: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 3520, altura: 1100 },
      i_p3: { t: 'vao', tipo: 'porta', parede: 'A', dist: 3000, largura: 800, altura: 2100 },
      i_p4: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 600, altura: 2700 },
    });
    assert.strictEqual(ache(f, 'i_p1').x1, 3520);
    assert.strictEqual(ache(f, 'i_p1').passa, true);
    assert.strictEqual(ache(f, 'i_p2').x1, 3520);
    assert.strictEqual(ache(f, 'i_p2').passa, false);
    assert.strictEqual(ache(f, 'i_p3').x1, 3000);
    assert.strictEqual(ache(f, 'i_p3').x2, 3520);
    assert.strictEqual(ache(f, 'i_p3').passa, true);
    assert.strictEqual(ache(f, 'i_p4').passa, true);
    assert.strictEqual(ache(f, 'i_p4').y2, 2600);
    const g = paredeDeFrente(doc({ i_p5: { t: 'ponto', tipo: 'luz', parede: 'A', dist: 5000, altura: 1000 } }), 'A');
    assert.strictEqual(g.largura, null);
    assert.strictEqual(g.w, 5300);
    assert.strictEqual(ache(g, 'i_p5').passa, false);
  });

  ok('FR6 largura: compBaixo na falta de comp e compAlto na falta dos dois; comp ganha; croqui dá null mesmo com medida; altura é a menor e vale no croqui', () => {
    assert.strictEqual(paredeDeFrente(doc({ i_parede_a: P('A', 3520, { compBaixo: 3500 }) }), 'A').largura, 3520);
    const f1 = paredeDeFrente(doc({ i_parede_a: { t: 'parede', rot: 'A', compBaixo: 3500, compAlto: 3530 }, i_altu0001: { t: 'altura', comp: 2700 }, i_altu0002: { t: 'altura', comp: 2595 } }), 'A');
    assert.strictEqual(f1.largura, 3500);
    assert.strictEqual(f1.altura, 2595);
    assert.strictEqual(paredeDeFrente(doc({ i_parede_a: { t: 'parede', rot: 'A', compAlto: 3530 } }), 'A').largura, 3530);
    const f3 = paredeDeFrente(doc({ i_parede_a: P('A', 3520), i_altu0001: { t: 'altura', comp: 2600 } }, { paredes: 'croqui' }), 'A');
    assert.strictEqual(f3.largura, null);
    assert.strictEqual(f3.altura, 2600);
  });

  ok('FR7 três pontos a 600, 750 e 900 (altura 1100): três siglas em fileira, na ordem, cada uma com risco, nenhuma toca outra nem símbolo', () => {
    const f = frenteA({
      i_t1: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100 },
      i_t2: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 750, altura: 1100 },
      i_t3: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 900, altura: 1100 },
    });
    const d = desenhoDaFrente(f, {});
    const its = ['i_t1', 'i_t2', 'i_t3'].map((id) => ache(d, id));
    its.forEach((it) => {
      assert.strictEqual(it.sigla.texto, 'T');
      assert.ok(it.sigla.risco, 'sigla de grupo tem risco');
    });
    assert.strictEqual(its[0].sigla.y, its[1].sigla.y);
    assert.strictEqual(its[1].sigla.y, its[2].sigla.y);
    assert.ok(its[0].sigla.x < its[1].sigla.x && its[1].sigla.x < its[2].sigla.x, 'na ordem');
    // sigla contra sigla e sigla contra símbolo (símbolos de pontos vizinhos podem se sobrepor: o contrato não pede outra coisa)
    const siglas = its.map((it) => caixaSigla(it.sigla));
    const simbolos = its.map((it) => caixaSimbolo(it));
    siglas.forEach((p, i) => {
      siglas.forEach((q, j) => { if (j > i) assert.ok(!tocam(p, q), `siglas ${i} e ${j} se tocam`); });
      simbolos.forEach((q, j) => assert.ok(!tocam(p, q), `sigla ${i} toca o símbolo ${j}`));
    });
  });

  ok('FR8 trinta cômodos sorteados (semente fixa), seis pontos cada: nenhuma sigla toca outra e todas ficam dentro do desenho', () => {
    let s = 20261226;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const inteiro = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (let c = 0; c < 30; c++) {
      const d = quad();
      for (let k = 1; k <= 6; k++) {
        d['i_pt' + String(k).padStart(4, '0')] = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: inteiro(0, 3520), altura: inteiro(0, 2600) };
      }
      const des = desenhoDaFrente(paredeDeFrente(d, 'A'), {});
      const caixas = des.itens.map((it) => caixaSigla(it.sigla));
      caixas.forEach((p, i) => {
        assert.ok(p.l >= 0 && p.r <= 360 && p.t >= 0 && p.b <= des.altura, `sigla ${i} do cômodo ${c} fora do desenho`);
        for (let j = i + 1; j < caixas.length; j++) assert.ok(!tocam(p, caixas[j]), `siglas ${i} e ${j} do cômodo ${c} se tocam`);
      });
    }
  });

  ok('FR9 itensNoToque: tomada na janela vem antes da janela; longe dá []; toque a 22 entra e a 23 não; toque na sigla de item longe do símbolo entra', () => {
    const d = quad();
    Object.assign(d, {
      i_vao00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1000, largura: 800, peitoril: 800, altura: 1000 },
      i_pont0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 1200, altura: 1100 },
    });
    const des = desenhoDaFrente(paredeDeFrente(d, 'A'), {});
    const p = ache(des, 'i_pont0001');
    assert.deepStrictEqual(itensNoToque(des, p.x, p.y, 22), ['i_pont0001', 'i_vao00001']);
    assert.deepStrictEqual(itensNoToque(des, 0, 0, 22), []);
    assert.ok(itensNoToque(des, p.x + 22, p.y, 22).includes('i_pont0001'), 'a 22 entra');
    assert.ok(!itensNoToque(des, p.x + 23, p.y, 22).includes('i_pont0001'), 'a 23 não entra');
    assert.ok(itensNoToque(des, p.sigla.x, p.sigla.y, 5).includes('i_pont0001'), 'dentro da sigla entra mesmo longe do símbolo');
    assert.ok(!itensNoToque(des, p.x + 30, p.y, 5).includes('i_pont0001'), 'fora da sigla e longe do símbolo não entra');
  });

  ok('FR10 siglaDoItem: pontos por tipo, vãos (porta, janela, vão, sem tipo), obstáculo, tipo desconhecido e constructor', () => {
    const pontos = { agua_fria: 'AF', agua_quente: 'AQ', registro_agua: 'RA', esgoto: 'ESG', tomada: 'T', interruptor: 'S', gas: 'GAS', registro_gas: 'RG', ar_condicionado: 'AC', luz: 'L', outro: 'O' };
    for (const [tipo, sig] of Object.entries(pontos)) assert.strictEqual(siglaDoItem({ t: 'ponto', tipo }), sig, tipo);
    assert.strictEqual(siglaDoItem({ t: 'vao', tipo: 'porta' }), 'P');
    assert.strictEqual(siglaDoItem({ t: 'vao', tipo: 'janela' }), 'J');
    assert.strictEqual(siglaDoItem({ t: 'vao', tipo: 'vao' }), 'V');
    assert.strictEqual(siglaDoItem({ t: 'vao' }), 'V');
    assert.strictEqual(siglaDoItem({ t: 'obstaculo' }), 'OB');
    assert.strictEqual(siglaDoItem({ t: 'ponto', tipo: 'nenhum' }), '?');
    assert.strictEqual(siglaDoItem({ t: 'ponto', tipo: 'constructor' }), '?');
    assert.strictEqual(siglaDoItem({ t: 'vao', tipo: 'constructor' }), '?');
  });

  ok('FR11 a tela tem as dez funções (sete da ficha e três da tubulação, F4) e dá o mesmo JSON que o servidor num cômodo com um item de cada tipo', () => {
    const fecha = 'return contasDaMedicao})();';
    const a = htmlTela.indexOf('var medContas=(function(){');
    const b = htmlTela.indexOf(fecha, a);
    assert.ok(a >= 0 && b > a, 'a tela tem o trecho medContas');
    const sb = vm.createContext({});
    vm.runInContext(htmlTela.slice(a, b + fecha.length), sb);
    const tela = sb.medContas.frente;
    const nomes = ['siglaDoItem', 'letrasDeFrente', 'cantosDaParede', 'doCantoDireito', 'paredeDeFrente', 'desenhoDaFrente', 'itensNoToque',
      'leCano', 'canoPorExtenso', 'tubulacaoDoPonto'];
    assert.deepStrictEqual(Object.keys(tela).sort(), nomes.slice().sort());
    const d = naA({
      i_pa0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100 },
      i_va0001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1000, largura: 800, peitoril: 800, altura: 1000 },
      i_ob0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 2000, largura: 300, alturaPiso: 200 },
    });
    const mapa = { i_pa0001: 'AF1' };
    const fS = M.paredeDeFrente(d, 'A'), fT = tela.paredeDeFrente(d, 'A');
    assert.strictEqual(JSON.stringify(fT), JSON.stringify(fS));
    const dS = M.desenhoDaFrente(fS, mapa), dT = tela.desenhoDaFrente(fT, mapa);
    assert.strictEqual(JSON.stringify(dT), JSON.stringify(dS));
    assert.strictEqual(tela.siglaDoItem({ t: 'ponto', tipo: 'tomada' }), M.siglaDoItem({ t: 'ponto', tipo: 'tomada' }));
    // arrays da sandbox são de outro contexto: compara pelo JSON
    assert.strictEqual(JSON.stringify(tela.letrasDeFrente(d, ['A', 'B'])), JSON.stringify(M.letrasDeFrente(d, ['A', 'B'])));
    // toque no centro do ponto, em unidades do desenho: os dois lados acham o ponto
    const p = ache(dS, 'i_pa0001');
    const listaS = M.itensNoToque(dS, p.x, p.y, 22), listaT = tela.itensNoToque(dT, p.x, p.y, 22);
    assert.ok(listaS.length > 0 && listaT.length > 0, 'lista não vazia dos dois lados');
    assert.strictEqual(JSON.stringify(listaT), JSON.stringify(listaS));
  });

  const tiposDoServidor = () => {
    const srv = /ponto: \[('agua_fria'[^\]]*)\]/.exec(srvTrecho);
    assert.ok(srv, 'o servidor tem a lista de tipos de ponto');
    return srv[1].match(/'[a-z_]+'/g).map((s) => s.slice(1, -1));
  };
  const tiposDaTela = () => {
    const tela = /var MED_TIPOS_PONTO=\[(.*?)\];/.exec(htmlTela);
    assert.ok(tela, 'a tela tem MED_TIPOS_PONTO');
    return [...tela[1].matchAll(/\['([a-z_]+)','[^']*'\]/g)].map((m) => m[1]);
  };
  ok('FR16 a lista da tela é parte da do servidor, na mesma ordem relativa; todo tipo do servidor tem sigla diferente de ?', () => {
    const doServidor = tiposDoServidor(), daTela = tiposDaTela();
    assert.ok(daTela.length > 0, 'a tela tem tipos');
    let i = 0;
    for (const t of daTela) {
      i = doServidor.indexOf(t, i);
      assert.ok(i >= 0, 'tipo da tela que não existe no servidor, ou fora de ordem: ' + t);
      i++;
    }
    for (const tipo of doServidor) assert.notStrictEqual(M.siglaDoItem({ t: 'ponto', tipo }), '?', tipo);
  });
  ok('FR16b a tela tem os dois registros (só esta conferência sai se a tela for desfeita; o servidor fica com eles)', () => {
    const daTela = tiposDaTela();
    assert.ok(daTela.includes('registro_agua') && daTela.includes('registro_gas'),
      'a tela tem os dois registros; se a tela for desfeita, só esta conferência pode sair');
  });

  ok('FR12 dado malformado não derruba nada: dist em texto, item sem tipo, parede ausente, cômodo só com a forma, documento sem altura', () => {
    const d = quad();
    Object.assign(d, {
      i_m1: { t: 'ponto', parede: 'A', dist: '600', altura: 1100 },
      i_m2: { t: 'ponto', parede: 'A', dist: 600, altura: 1100 },
      i_m3: { t: 'ponto', dist: 600, altura: 1100 },
    });
    const f = paredeDeFrente(d, 'A');
    assert.strictEqual(ache(f, 'i_m1').forma, 'linhaH');
    assert.strictEqual(ache(f, 'i_m1').falta, 'distância');
    assert.strictEqual(ache(f, 'i_m2').tipo, '');
    assert.ok(!f.itens.some((i) => i.id === 'i_m3') && !f.semMedida.includes('i_m3'), 'sem parede não entra');
    assert.strictEqual(ache(desenhoDaFrente(f, {}), 'i_m2').sigla.texto, '?');
    assert.deepStrictEqual(letrasDeFrente(d, undefined), ['A']);
    const vazio = paredeDeFrente({ forma: 'quatro' }, 'A');
    assert.deepStrictEqual({ largura: vazio.largura, altura: vazio.altura, w: vazio.w, h: vazio.h, itens: vazio.itens, semMedida: vazio.semMedida },
      { largura: null, altura: null, w: 3000, h: 2600, itens: [], semMedida: [] });
    desenhoDaFrente(vazio, {});
    const semAlt = paredeDeFrente(doc({ i_parede_a: P('A', 3520) }), 'A');
    assert.strictEqual(semAlt.altura, null);
    assert.strictEqual(semAlt.h, 2600);
  });

  ok('FR13 sigla e cotas (A1 e A2): ponto, obstáculo e porta sem altura não tocam a cota da largura nem a da altura; a viga junto à esquerda fica dentro da parede', () => {
    const casos = [
      { sigla: 'AF1', id: 'i_ag0001', itens: { i_ag0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 300 } } },
      { sigla: 'OB1', id: 'i_ob0001', itens: { i_ob0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 200, altura: 300 } } },
      { sigla: 'P1', id: 'i_va0001', itens: { i_va0001: { t: 'vao', tipo: 'porta', parede: 'A', dist: 100, largura: 800 } } },
    ];
    casos.forEach((c) => {
      const f = frenteA(c.itens);
      assert.strictEqual(f.largura, 3520, c.sigla + ': largura');
      assert.strictEqual(f.altura, 2600, c.sigla + ': altura');
      const d = desenhoDaFrente(f, { [c.id]: c.sigla });
      const it = ache(d, c.id);
      assert.ok(it.sigla.texto.startsWith(c.sigla), c.sigla + ': texto ' + it.sigla.texto);
      const sg = caixaSigla(it.sigla);
      cotasDaFrente(f, d).forEach((q, j) => assert.ok(!tocam(sg, q),
        c.sigla + ' toca a cota ' + j + ': sigla ' + JSON.stringify(sg) + ', cota ' + JSON.stringify(q)));
    });
    // A2: a viga de 200 junto à borda esquerda: a sigla não passa da moldura
    const dB = desenhoDaFrente(frenteA(casos[1].itens), { i_ob0001: 'OB1' });
    assert.ok(caixaSigla(ache(dB, 'i_ob0001').sigla).l >= dB.moldura.x - 0.2, 'OB1 passa da borda esquerda da parede');
  });

  ok('FR14 toque (A3): no meio da porta embaixo da viga dá [porta, viga]; dentro de duas janelas dá a menor antes da maior', () => {
    // viga de 3000 sem altura do piso cobre a parede toda; porta 800 x 2100 dentro dela; a viga tem o id que vem antes na ordem
    const d1 = naA({
      i_ob0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 3000 },
      i_va0001: { t: 'vao', tipo: 'porta', parede: 'A', dist: 1000, largura: 800, altura: 2100 },
    });
    const des1 = desenhoDaFrente(paredeDeFrente(d1, 'A'), {});
    const porta = ache(des1, 'i_va0001');
    // o toque vai ao corpo da porta, fora da sigla "P" que fica no centro (tocar a sigla daria a porta por outro motivo)
    const p1 = dentroDe(porta, 0.5, 0.25);
    assert.ok(!naSigla(des1, p1), 'o toque cai numa sigla: escolha outro ponto');
    assert.deepStrictEqual(itensNoToque(des1, p1.x, p1.y, 22), ['i_va0001', 'i_ob0001']);
    // duas janelas completas, a menor dentro da maior; os ids põem a maior primeiro na ordem alfabética
    const d2 = naA({
      i_va0002: { t: 'vao', tipo: 'janela', parede: 'A', dist: 500, largura: 2000, peitoril: 300, altura: 1800 },
      i_va0003: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1000, largura: 600, peitoril: 800, altura: 800 },
    });
    const des2 = desenhoDaFrente(paredeDeFrente(d2, 'A'), {});
    const pequena = ache(des2, 'i_va0003');
    const p2 = dentroDe(pequena, 0.2, 0.2);
    assert.ok(!naSigla(des2, p2), 'o toque cai numa sigla: escolha outro ponto');
    assert.deepStrictEqual(itensNoToque(des2, p2.x, p2.y, 22), ['i_va0003', 'i_va0002']);
    // viga incompleta (sem altura do piso, 200 de largura) e janela completa: a viga tem o id antes; dentro das duas e fora das siglas dá [janela, viga]
    const d3 = naA({
      i_ob0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 1500, largura: 200 },
      i_va0004: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1000, largura: 2000, peitoril: 500, altura: 1500 },
    });
    const des3 = desenhoDaFrente(paredeDeFrente(d3, 'A'), {});
    // o desenho é normalizado (largura 360): o ponto sai dos próprios itens, dentro dos dois e fora das siglas
    const v3 = ache(des3, 'i_ob0001'), j3 = ache(des3, 'i_va0004');
    const p3 = [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7]].map(([fx, fy]) => ({ x: v3.x + v3.w * fx, y: j3.y + j3.h * fy })).find((q) => !naSigla(des3, q));
    assert.ok(p3, 'nenhum ponto dentro das duas fora das siglas');
    assert.deepStrictEqual(itensNoToque(des3, p3.x, p3.y, 22), ['i_va0004', 'i_ob0001']);
  });

  ok('FR15 siglas pelo mapa: id no mapa vale o texto dele; sem id vale siglaDoItem; falta altura e passa da parede somam o aviso', () => {
    const comMapa = (itens) => desenhoDaFrente(frenteA(itens), { i_x: 'AF12' });
    const incompleto = comMapa({ i_x: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600 } });
    assert.strictEqual(ache(incompleto, 'i_x').sigla.texto, 'AF12 altura?');
    const passa = comMapa({ i_x: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3600, altura: 1100 } });
    assert.strictEqual(ache(passa, 'i_x').sigla.texto, 'AF12 passa da parede?');
    const inteiro = comMapa({ i_x: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 } });
    assert.strictEqual(ache(inteiro, 'i_x').sigla.texto, 'AF12');
    const semId = desenhoDaFrente(frenteA({ i_x: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 } }), { i_outro: 'ZZ' });
    assert.strictEqual(ache(semId, 'i_x').sigla.texto, 'AF');
  });

  ok('FR8b trinta cômodos sorteados (semente 20261228): quatro pontos, uma janela e uma porta completas; siglas dentro do desenho, sem tocar outra sigla de ponto, símbolo de ponto nem cota', () => {
    let s = 20261228;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const inteiro = (a, b) => a + Math.floor(r() * (b - a + 1));
    for (let c = 0; c < 30; c++) {
      const d = quad();
      const mapa = {};
      for (let k = 1; k <= 4; k++) {
        const id = 'i_pt' + String(k).padStart(4, '0');
        mapa[id] = 'AF' + k;
        d[id] = { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: inteiro(0, 3520) };
        if (k > 1) d[id].altura = inteiro(0, 2600);
      }
      const larg = inteiro(600, 1000);
      d.i_va0005 = { t: 'vao', tipo: 'janela', parede: 'A', dist: inteiro(0, 3520 - larg), largura: larg, peitoril: inteiro(0, 900), altura: inteiro(600, 1200) };
      d.i_va0006 = { t: 'vao', tipo: 'porta', parede: 'A', dist: inteiro(0, 3520 - 800), largura: 800, altura: 2100 };
      const f = paredeDeFrente(d, 'A');
      const des = desenhoDaFrente(f, mapa);
      const cotas = cotasDaFrente(f, des);
      const caixasDe = (it) => caixaSigla(it.sigla);
      const pontos = des.itens.filter((it) => it.t === 'ponto');
      assert.strictEqual(pontos.length, 4, 'cômodo ' + c + ': quatro pontos');
      des.itens.forEach((it) => {
        const p = caixasDe(it);
        assert.ok(p.l >= 0 && p.r <= 360 && p.t >= 0 && p.b <= des.altura,
          'cômodo ' + c + ': sigla de ' + it.id + ' fora do desenho ' + JSON.stringify(p));
      });
      pontos.forEach((it, i) => {
        const p = caixasDe(it);
        pontos.forEach((outro, j) => {
          if (j > i) assert.ok(!tocam(p, caixasDe(outro)),
            'cômodo ' + c + ': siglas de ' + it.id + ' e ' + outro.id + ' se tocam ' + JSON.stringify([p, caixasDe(outro)]));
        });
        des.itens.filter((x) => x.forma === 'ponto').forEach((x) => {
          assert.ok(!tocam(p, caixaSimbolo(x)), 'cômodo ' + c + ': sigla de ' + it.id + ' toca o símbolo de ' + x.id
            + ' ' + JSON.stringify([p, caixaSimbolo(x)]));
        });
        cotas.forEach((q, j) => assert.ok(!tocam(p, q), 'cômodo ' + c + ': sigla de ' + it.id + ' toca a cota ' + j
          + ' ' + JSON.stringify([p, q])));
      });
    }
  });
}

// ---------- F4: tubulação (campo cano) no servidor: forma, arrumação, gravação, conta, moldura e texto (CN1 a CN29) ----------
{
  const { leCano, canoPorExtenso, tubulacaoDoPonto, paredeDeFrente, desenhoDaFrente } = M;
  // a conta como fica nos testes: trechos [x1, y1, x2, y2, estado] e curvas [eixo, mm, estado, frase], por caminho
  const trechosDe = (r) => r.caminhos.map((c) => c.trechos.map((t) => [t.x1, t.y1, t.x2, t.y2, t.estado]));
  const curvasDe = (r) => r.caminhos.map((c) => c.curvas.map((v) => [v.eixo, v.mm, v.estado, v.frase]));
  // parede de 3520 por 2600 medida; ponto a 600 do canto e 1100 do piso (padrão)
  const PAR = { largura: 3520, altura: 2600, w: 3520, h: 2600 };
  const SEM = { largura: null, altura: null, w: 3000, h: 2600 };
  const pt = (cano, dist, altura) => ({
    t: 'ponto', tipo: 'tomada', parede: 'A', cano, dist: dist === undefined ? 600 : dist, altura: altura === undefined ? 1100 : altura,
  });
  const tub = (cano, par, dist, altura) => tubulacaoDoPonto(pt(cano, dist, altura), par === undefined ? PAR : par);
  const MAIOR_CAMINHOS = [
    'cima:100000>esquerda:100000>baixo:100000>esquerda:100000>baixo',
    'baixo:100000>esquerda:100000>baixo:100000>esquerda:100000>baixo',
    'esquerda:100000>baixo:100000>esquerda:100000>baixo:100000>esquerda',
    'direita:100000>baixo:100000>esquerda:100000>baixo:100000>esquerda',
  ].join('+');

  // casos ignorados do plano (F4): usados por CN3 (leitura) e CN6 (gravação, com o cano antigo que deve continuar)
  const IGNORADOS = ['cima+diagonal', 'Cima', 'cima: 500>direita', 'cima+', '+cima', 'cima:500>', 'cima:0>direita', 'cima:0500>direita',
    'cima:100001>direita', 'cima:-5>direita', 'cima:1,5>direita', 'cima:5e2>direita', 'cima:500', 'cima>direita',
    'cima:500>cima', 'cima:500>baixo', 'cima:1>direita:1>cima:1>direita:1>cima:1>direita', 'cima+cima:500>direita',
    'cima+'.repeat(58) + 'baixo+baixo', 'a'.repeat(301), 12, true, {}];

  ok('CN1 aceitos como vieram: cima, cima+baixo, a curva com medida, a falta, 4 curvas, 100000 mm e o maior texto (259)', () => {
    for (const v of ['cima', 'cima+baixo', 'cima:500>direita:800>cima', 'cima:?>direita',
      'cima:100>direita:100>cima:100>direita:100>cima', 'cima:100000>direita']) {
      assert.strictEqual(leCano(v).texto, v, v);
    }
    assert.strictEqual(MAIOR_CAMINHOS.length, 259);
    assert.strictEqual(leCano(MAIOR_CAMINHOS).texto, MAIOR_CAMINHOS);
    assert.strictEqual(leCano(MAIOR_CAMINHOS).caminhos.length, 4);
  });

  ok('CN2 arrumados: espaços nas pontas, repetido sai antes de contar, ordem do primeiro lado; vazio, nulo e só espaços tiram o campo', () => {
    assert.strictEqual(leCano(' cima ').texto, 'cima');
    assert.strictEqual(leCano('baixo+cima+cima').texto, 'cima+baixo');
    assert.strictEqual(leCano('cima+cima+cima+cima+cima').texto, 'cima');
    assert.strictEqual(leCano('direita+cima:500>direita:800>cima').texto, 'cima:500>direita:800>cima+direita');
    for (const v of [undefined, null, '', '   ']) assert.deepStrictEqual(leCano(v), { texto: '', caminhos: [] }, String(v));
  });

  ok('CN3 ignorados (null): lado fora ou com maiúscula, espaço no meio, pedaço vazio, medida 0, 0500, 100001, -5, 1,5, 5e2; último com medida; meio sem medida; curva que não vira; 5 curvas; dois do mesmo lado; número; 301 letras', () => {
    for (const v of IGNORADOS) assert.strictEqual(leCano(v), null, JSON.stringify(v));
  });

  ok('CN4 tamanho: espaços nas pontas que passam de 300 caracteres são tirados e o miolo válido é aceito; sem espaço, 301 é null', () => {
    const cheio = ' '.repeat(100) + MAIOR_CAMINHOS + ' '.repeat(100);
    assert.ok(cheio.length > 300);
    assert.strictEqual(leCano(cheio).texto, MAIOR_CAMINHOS);
    assert.strictEqual(leCano('cima' + ' '.repeat(297)).texto, 'cima');
    // o limite de 300 só falha pelo tamanho: 300 aceito, 301 null (a linha do limite, se tirada, deixa o 301 passar)
    const limite = 'cima+'.repeat(59) + 'baixo';
    assert.strictEqual(limite.length, 300);
    assert.strictEqual(leCano(limite).texto, 'cima+baixo');
    const passa = 'cima+'.repeat(58) + 'baixo+baixo';
    assert.strictEqual(passa.length, 301);
    assert.strictEqual(leCano(passa), null);
    assert.strictEqual(leCano(' ' + passa + ' '), null, 'espaço nas pontas não salva: depois de tirar, continua 301');
  });

  ok('CN5 gravação: ponto novo com cano inválido nasce sem cano, com dist e altura; " baixo+cima " nasce "cima+baixo"', () => {
    const a = grava(criada(), { i_pa000001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100, cano: 'cima+diagonal', aparelho: APA_J } }).doc;
    assert.strictEqual(a.i_pa000001.dist, 600);
    assert.strictEqual(a.i_pa000001.altura, 1100);
    assert.strictEqual(a.i_pa000001.cano, undefined);
    const b = grava(criada(), { i_pa000001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100, cano: ' baixo+cima ', aparelho: APA_J } }).doc;
    assert.strictEqual(b.i_pa000001.cano, 'cima+baixo');
  });

  ok('CN6 cano inválido em gravação de ponto existente: dist 600 e altura 1100 gravam e o cano fica como estava', () => {
    const base = grava(criada(), { i_pa000001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 300, altura: 900, cano: 'cima', aparelho: APA_J } }).doc;
    for (const v of IGNORADOS) {
      const r = grava(base, { i_pa000001: { dist: 600, altura: 1100, cano: v, revVista: 1, aparelho: APA_J } });
      assert.strictEqual(r.doc.i_pa000001.dist, 600, JSON.stringify(v));
      assert.strictEqual(r.doc.i_pa000001.altura, 1100, JSON.stringify(v));
      assert.strictEqual(r.doc.i_pa000001.cano, 'cima', JSON.stringify(v));
    }
  });

  ok('CN7 cano inválido sozinho, em ficha conferida: aceito, nada muda e a ficha continua conferida', () => {
    let d = grava(fichaCompleta(), { i_pa000001: pt('cima') }).doc;
    d = confere(d).doc;
    assert.strictEqual(d.estado, 'conferida');
    const r = grava(d, { i_pa000001: { cano: 'cima+diagonal', revVista: 1, aparelho: APA_J } });
    assert.strictEqual(r.mudou, false);
    assert.strictEqual(r.doc.estado, 'conferida');
    assert.strictEqual(r.doc.i_pa000001.cano, 'cima');
  });

  ok('CN8 cano inválido com resolvido ["cano"] num conflito aberto no cano: o conflito continua e o valor não muda; com valor válido o mesmo resolvido fecha', () => {
    let d = grava(fichaCompleta(), { i_pa000001: pt('cima') }).doc;
    d = grava(d, { i_pa000001: { cano: 'baixo', revVista: 0, aparelho: APA_M } }, { por: 'Maria' }).doc;
    assert.ok(d.i_pa000001.antes.some((l) => l.campo === 'cano'), 'o conflito está aberto');
    const r = grava(d, { i_pa000001: { cano: 'cima+diagonal', resolvido: ['cano'], revVista: 2, aparelho: APA_J } });
    assert.strictEqual(r.mudou, false);
    assert.strictEqual(r.doc.i_pa000001.cano, 'baixo');
    assert.ok(r.doc.i_pa000001.antes.some((l) => l.campo === 'cano'), 'o conflito continua aberto');
    const fecha = grava(d, { i_pa000001: { cano: 'baixo', resolvido: ['cano'], revVista: 2, aparelho: APA_J } });
    assert.strictEqual(fecha.doc.i_pa000001.antes, undefined, 'controle: com valor válido o resolvido fecha o conflito');
  });

  ok('CN9 conflito do cano entre dois celulares: não junta, a conta pede ressalva; escolhido um valor, deixa de pedir', () => {
    let d = grava(fichaCompleta(), { i_pa000001: pt('cima') }).doc;
    d = grava(d, { i_pa000001: { cano: 'baixo', revVista: 0, aparelho: APA_M } }, { por: 'Maria' }).doc;
    assert.strictEqual(d.i_pa000001.cano, 'baixo', 'o valor da última gravação, sem junção');
    assert.ok(avisoDe(contasDaMedicao(d, 5), 'conflito:i_pa000001').exigeRessalva, 'exige ressalva');
    const e = recusa(() => confere(d), 422, 'ressalva');
    assert.deepStrictEqual(e.extra.contas, ['conflito:i_pa000001']);
    const ok2 = confere(d, { ressalvas: [{ conta: 'conflito:i_pa000001', texto: 'Medi de novo, ficou baixo.' }] });
    assert.strictEqual(seloDaMedicao(ok2.doc), 'conferida_ressalva');
    const fim = grava(d, { i_pa000001: { cano: 'baixo', resolvido: ['cano'], revVista: 2, aparelho: APA_J } }).doc;
    assert.strictEqual(avisoDe(contasDaMedicao(fim, 5), 'conflito:i_pa000001'), undefined);
    // escolher o outro valor (o do João) também fecha o conflito e deixa de pedir ressalva
    const outro = grava(d, { i_pa000001: { cano: 'cima', resolvido: ['cano'], revVista: 2, aparelho: APA_J } }).doc;
    assert.strictEqual(outro.i_pa000001.cano, 'cima', 'escolhido o outro valor');
    assert.strictEqual(avisoDe(contasDaMedicao(outro, 5), 'conflito:i_pa000001'), undefined, 'deixa de pedir ressalva');
    assert.strictEqual(seloDaMedicao(confere(outro).doc), 'conferida');
  });

  ok('CN10 mudar o cano (lado ou medida) volta a ficha para não conferida; gravar o mesmo valor não volta', () => {
    let d = grava(fichaCompleta(), { i_pa000001: pt('cima:500>direita') }).doc;
    d = confere(d).doc;
    assert.strictEqual(d.estado, 'conferida');
    const igual = grava(d, { i_pa000001: { cano: 'cima:500>direita', revVista: d.i_pa000001.rev, aparelho: APA_J } });
    assert.strictEqual(igual.doc.estado, 'conferida', 'mesmo valor: continua conferida');
    const mudou = grava(d, { i_pa000001: { cano: 'cima:600>direita', revVista: d.i_pa000001.rev, aparelho: APA_J } });
    assert.strictEqual(mudou.doc.estado, 'nao_conferida', 'medida nova: não conferida');
    const lado = grava(d, { i_pa000001: { cano: 'cima:500>esquerda', revVista: d.i_pa000001.rev, aparelho: APA_J } });
    assert.strictEqual(lado.doc.estado, 'nao_conferida', 'só o lado mudou: não conferida');
  });

  ok('CN11 gravação sem cano (tela antiga) não apaga o cano; cano null ou vazio tira o campo', () => {
    let d = grava(criada(), { i_pa000001: pt('cima') }).doc;
    d = grava(d, { i_pa000001: { dist: 700, revVista: 1, aparelho: APA_J } }).doc;
    assert.strictEqual(d.i_pa000001.cano, 'cima');
    assert.strictEqual(d.i_pa000001.dist, 700);
    const sem = grava(d, { i_pa000001: { cano: null, revVista: 2, aparelho: APA_J } }).doc;
    assert.strictEqual(sem.i_pa000001.cano, undefined);
    const vazio = grava(sem, { i_pa000001: { cano: 'baixo', revVista: 3, aparelho: APA_J } }).doc;
    const vazio2 = grava(vazio, { i_pa000001: { cano: '  ', revVista: 4, aparelho: APA_J } }).doc;
    assert.strictEqual(vazio2.i_pa000001.cano, undefined);
  });

  ok('CN12 item apagado: gravação só com cano inválido não o traz de volta; com cano válido traz', () => {
    const base = grava(criada(), { i_pa000001: pt('cima') }).doc;
    const apagado = grava(base, { i_pa000001: { apagado: true, revVista: 1, aparelho: APA_M } }, { por: 'Maria' }).doc;
    assert.strictEqual(apagado.i_pa000001.apagado, true);
    const ruim = grava(apagado, { i_pa000001: { cano: 'cima+diagonal', revVista: 2, aparelho: APA_J } }).doc;
    assert.strictEqual(ruim.i_pa000001.apagado, true, 'cano inválido não traz de volta');
    const bom = grava(apagado, { i_pa000001: { cano: 'baixo', revVista: 2, aparelho: APA_J } }).doc;
    assert.notStrictEqual(bom.i_pa000001.apagado, true, 'cano válido traz de volta');
    assert.strictEqual(bom.i_pa000001.cano, 'baixo');
  });

  ok('CN13 conta: cima:500>direita:800>cima dá três trechos (600,1100)-(600,1600)-(1400,1600)-(1400,2600) e as curvas a 1600 do piso e a 1400 do canto esquerdo', () => {
    const r = tub('cima:500>direita:800>cima');
    assert.strictEqual(r.estado, 'ok');
    assert.deepStrictEqual(trechosDe(r), [[[600, 1100, 600, 1600, 'ok'], [600, 1600, 1400, 1600, 'ok'], [1400, 1600, 1400, 2600, 'ok']]]);
    assert.deepStrictEqual(curvasDe(r), [[['piso', 1600, 'ok', 'curva a 1600 mm do piso'], ['esquerda', 1400, 'ok', 'curva a 1400 mm do canto esquerdo']]]);
  });

  ok('CN14 conta: baixo:300>esquerda:400>baixo dá (600,800), (200,800) e (200,0); curvas a 800 do piso e a 200 do canto esquerdo (trocar o sinal de esquerda derruba)', () => {
    const r = tub('baixo:300>esquerda:400>baixo');
    assert.deepStrictEqual(trechosDe(r), [[[600, 1100, 600, 800, 'ok'], [600, 800, 200, 800, 'ok'], [200, 800, 200, 0, 'ok']]]);
    assert.deepStrictEqual(curvasDe(r)[0].map((v) => [v[0], v[1], v[2]]), [['piso', 800, 'ok'], ['esquerda', 200, 'ok']]);
  });

  ok('CN15 conta: direita dá um trecho só, de (600,1100) a (3520,1100), sem curva', () => {
    const r = tub('direita');
    assert.deepStrictEqual(trechosDe(r), [[[600, 1100, 3520, 1100, 'ok']]]);
    assert.deepStrictEqual(curvasDe(r), [[]]);
  });

  ok('CN16 conta: cima:?>direita dá um trecho de (600,1100) a (600,2600), "falta", e mais nenhum; a curva é falta', () => {
    const r = tub('cima:?>direita');
    assert.deepStrictEqual(trechosDe(r), [[[600, 1100, 600, 2600, 'falta']]]);
    assert.deepStrictEqual(curvasDe(r), [[['piso', null, 'falta', '']]]);
  });

  ok('CN17 teto: cima:1500 é curva na linha do teto e não é passa; cima:1501 é passa até o teto; cima:2000 escreve 3100 e 2600', () => {
    const na = tub('cima:1500>direita');
    assert.strictEqual(na.caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(na.caminhos[0].curvas[0].mm, 2600);
    assert.deepStrictEqual(trechosDe(na)[0][0], [600, 1100, 600, 2600, 'ok']);
    const passa = tub('cima:1501>direita');
    assert.deepStrictEqual(trechosDe(passa), [[[600, 1100, 600, 2600, 'passa']]]);
    assert.deepStrictEqual(curvasDe(passa), [[['piso', null, 'passa', 'A curva ficaria a 2601 mm do piso e a parede tem 2600 mm de altura. Confira.']]]);
    const dois = tub('cima:2000>direita');
    assert.strictEqual(curvasDe(dois)[0][0][3], 'A curva ficaria a 3100 mm do piso e a parede tem 2600 mm de altura. Confira.');
  });

  ok('CN18 piso: baixo:1100 é curva no piso e não é passa; baixo:1300 é passa, "200 mm abaixo do piso", sem número negativo', () => {
    const na = tub('baixo:1100>direita');
    assert.strictEqual(na.caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(na.caminhos[0].curvas[0].mm, 0);
    const passa = tub('baixo:1300>direita');
    assert.strictEqual(passa.caminhos[0].curvas[0].estado, 'passa');
    assert.strictEqual(passa.caminhos[0].curvas[0].frase, 'A curva ficaria 200 mm abaixo do piso. Confira.');
    assert.deepStrictEqual(trechosDe(passa), [[[600, 1100, 600, 0, 'passa']]]);
  });

  ok('CN19 canto esquerdo: esquerda:600 é curva no canto e não é passa; esquerda:800 é passa, "200 mm além do canto esquerdo"', () => {
    const na = tub('esquerda:600>cima');
    assert.strictEqual(na.caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(na.caminhos[0].curvas[0].mm, 0);
    const passa = tub('esquerda:800>cima');
    assert.strictEqual(passa.caminhos[0].curvas[0].estado, 'passa');
    assert.strictEqual(passa.caminhos[0].curvas[0].frase, 'A curva ficaria 200 mm além do canto esquerdo. Confira.');
  });

  ok('CN20 canto direito: direita:2920 é curva no canto direito e não é passa; direita:3120 é passa, 3720 e 3520', () => {
    const na = tub('direita:2920>cima');
    assert.strictEqual(na.caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(na.caminhos[0].curvas[0].mm, 3520);
    const passa = tub('direita:3120>cima');
    assert.strictEqual(passa.caminhos[0].curvas[0].estado, 'passa');
    assert.strictEqual(passa.caminhos[0].curvas[0].frase, 'A curva ficaria a 3720 mm do canto esquerdo e a parede tem 3520 mm. Confira.');
  });

  ok('CN21 sem medida: sem largura direita:5000 não é passa; sem altura cima:5000 não é passa; baixo:1300 e esquerda:800 são passa nos dois casos', () => {
    const semL = { largura: null, altura: 2600, w: 3000, h: 2600 };
    const semA = { largura: 3520, altura: null, w: 3520, h: 2600 };
    assert.strictEqual(tub('direita:5000>cima', semL).caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(tub('cima:5000>direita', semA).caminhos[0].curvas[0].estado, 'ok');
    assert.strictEqual(tub('cima:5000>direita', SEM).caminhos[0].curvas[0].estado, 'ok');
    for (const par of [SEM, semL, semA]) {
      assert.strictEqual(tub('baixo:1300>direita', par).caminhos[0].curvas[0].estado, 'passa');
      assert.strictEqual(tub('esquerda:800>cima', par).caminhos[0].curvas[0].estado, 'passa');
    }
  });

  ok('CN22 ponto fora da parede: distância 3600 em parede de 3520 e altura 2700 em cômodo de 2600 dão "fora", sem trecho; a 3520 na borda não é fora e não tem trecho', () => {
    for (const [cano, dist, altura] of [['direita', 3600, 1100], ['cima:500>esquerda', 3600, 1100], ['cima:500>direita', 600, 2700]]) {
      const r = tub(cano, PAR, dist, altura);
      assert.strictEqual(r.estado, 'fora', cano);
      assert.deepStrictEqual(r.caminhos, [], cano);
    }
    const borda = tub('direita', PAR, 3520);
    assert.strictEqual(borda.estado, 'ok');
    assert.deepStrictEqual(trechosDe(borda), [[]]);
    assert.deepStrictEqual(curvasDe(borda), [[]]);
  });

  ok('CN23 sem distância, sem altura ou sem parede: sem_lugar, sem trecho; o texto por extenso continua', () => {
    const semDist = tubulacaoDoPonto({ parede: 'A', cano: 'cima', altura: 1100 }, PAR);
    const semAltura = tubulacaoDoPonto({ parede: 'A', cano: 'cima', dist: 600 }, PAR);
    const semParede = tubulacaoDoPonto({ cano: 'cima', dist: 600, altura: 1100 }, PAR);
    const semLugar = tubulacaoDoPonto(pt('cima'), null);
    for (const r of [semDist, semAltura, semParede, semLugar]) assert.deepStrictEqual(r, { estado: 'sem_lugar', caminhos: [] });
    assert.strictEqual(canoPorExtenso('cima'), 'sobe até o teto');
    assert.deepStrictEqual(tubulacaoDoPonto(pt(undefined), PAR), { estado: 'vazio', caminhos: [] });
    assert.deepStrictEqual(tubulacaoDoPonto(pt('cima+diagonal'), PAR), { estado: 'vazio', caminhos: [] }, 'inválido é vazio');
  });

  ok('CN24 ponto movido para 1000 do canto: o mesmo cima:500>direita:800>cima dá a segunda curva a 1800; o cano gravado é o mesmo', () => {
    const d = grava(criada(), { i_pa000001: pt('cima:500>direita:800>cima') }).doc;
    const m = grava(d, { i_pa000001: { dist: 1000, revVista: 1, aparelho: APA_J } }).doc;
    assert.strictEqual(m.i_pa000001.cano, 'cima:500>direita:800>cima');
    const r = tubulacaoDoPonto(m.i_pa000001, PAR);
    assert.strictEqual(r.caminhos[0].curvas[1].mm, 1800);
    assert.strictEqual(r.caminhos[0].curvas[1].frase, 'curva a 1800 mm do canto esquerdo');
  });

  ok('CN25 texto por extenso: os do plano, esquerda, vazio, nulo e inválido; a curva com medida escreve a medida', () => {
    assert.strictEqual(canoPorExtenso('cima:500>direita:800>cima'), 'sobe 500, vai 800 para a direita, sobe até o teto');
    assert.strictEqual(canoPorExtenso('cima+baixo'), 'sobe até o teto; desce até o piso');
    assert.strictEqual(canoPorExtenso('cima:?>direita'), 'sobe (medida?), vai para a direita até o canto direito');
    assert.strictEqual(canoPorExtenso('esquerda'), 'vai para a esquerda até o canto esquerdo');
    assert.strictEqual(canoPorExtenso('baixo:300>esquerda:400>baixo'), 'desce 300, vai 400 para a esquerda, desce até o piso');
    assert.strictEqual(canoPorExtenso(''), 'não informado');
    assert.strictEqual(canoPorExtenso(null), 'não informado');
    assert.strictEqual(canoPorExtenso('cima+diagonal'), 'não informado');
  });

  ok('CN26 moldura: parede e altura não medidas, ponto 600/1100 com direita:5000>cima:3000>direita dá w 5900 e h 4400; sem cano, w 3000 e h 2600', () => {
    const comCano = paredeDeFrente(doc({ i_pa000001: pt('direita:5000>cima:3000>direita') }), 'A');
    assert.strictEqual(comCano.w, 5900);
    assert.strictEqual(comCano.h, 4400);
    assert.strictEqual(comCano.canos.length, 1);
    assert.strictEqual(comCano.canos[0].estado, 'ok');
    const semCano = paredeDeFrente(doc({ i_pa000001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100 } }), 'A');
    assert.strictEqual(semCano.w, 3000);
    assert.strictEqual(semCano.h, 2600);
    assert.deepStrictEqual(semCano.canos, []);
  });

  ok('CN27 desenho: o primeiro trecho começa no centro do símbolo do ponto e o último termina na borda da moldura (até 0,1); só caminhos "ok" vão ao desenho', () => {
    const d = quad();
    d.i_pa000001 = pt('cima:500>direita');
    d.i_pa000002 = pt('direita', 3600);
    const f = paredeDeFrente(d, 'A');
    assert.deepStrictEqual(f.canos.map((c) => c.estado), ['ok', 'fora']);
    const des = desenhoDaFrente(f, {});
    assert.strictEqual(des.canos.length, 1, 'o ponto fora não tem faixa');
    const item = des.itens.find((i) => i.id === 'i_pa000001');
    const c = des.canos[0];
    assert.strictEqual(c.id, 'i_pa000001');
    const trechos = c.caminhos[0].trechos;
    assert.strictEqual(trechos.length, 2);
    perto(trechos[0].x1, item.x, 0.1);
    perto(trechos[0].y1, item.y, 0.1);
    perto(trechos[1].x2, des.moldura.x + des.moldura.w, 0.1);
    perto(trechos[1].y2, trechos[0].y2, 0.1);
  });

  ok('CN28 ponto a 2600 do piso (teto) com cima:?>direita: nenhum trecho e uma curva "falta" (a conta não cria trecho de comprimento zero)', () => {
    const r = tub('cima:?>direita', PAR, 600, 2600);
    assert.deepStrictEqual(trechosDe(r), [[]]);
    assert.deepStrictEqual(curvasDe(r), [[['piso', null, 'falta', '']]]);
  });

  ok('CN29 o maior texto grava e volta igual pela gravação; a ordem dos caminhos é cima, baixo, esquerda, direita', () => {
    const shuffled = ['direita:100000>baixo:100000>esquerda:100000>baixo:100000>esquerda', 'cima:100000>esquerda:100000>baixo:100000>esquerda:100000>baixo',
      'esquerda:100000>baixo:100000>esquerda:100000>baixo:100000>esquerda', 'baixo:100000>esquerda:100000>baixo:100000>esquerda:100000>baixo'].join('+');
    const d = grava(criada(), { i_pa000001: pt(shuffled) }).doc;
    assert.strictEqual(d.i_pa000001.cano, MAIOR_CAMINHOS);
    assert.strictEqual(MAIOR_CAMINHOS.length, 259);
  });
}

// ---------------- fechamento ----------------
console.log(`\n${passou} passaram, ${falhas} falharam`);
process.exit(falhas ? 1 : 0);
