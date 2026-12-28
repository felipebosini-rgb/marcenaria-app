// Avisos da aprovação do cliente antes da produção (web/index.html, trecho entre /*@@ACEITE-INICIO@@ e /*@@ACEITE-FIM@@*/),
// rodado fora do navegador: a linha de cada situação da tabela, o selo, o banner do desenho, o valor e as versões paralelas.
// Uso: node tools/teste-aceite-avisos.js  (conferir também com TZ=America/Sao_Paulo e TZ=UTC)
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = require('../servidor/tela').ler(path.join(__dirname, '..', 'web', 'index.html'));
const i = html.indexOf('/*@@ACEITE-INICIO@@'), j = html.indexOf('/*@@ACEITE-FIM@@*/');
if (i < 0 || j < i) { console.error('FALHOU: marcadores da aprovação não achados em web/index.html'); process.exit(1); }

const ctx = { pad: (n) => String(n).padStart(2, '0') };
vm.createContext(ctx);
vm.runInContext(html.slice(i, j), ctx);
// o trecho roda em outro contexto (vm): o retorno vira JSON para comparar com objetos deste processo
const sit = (...a) => JSON.parse(JSON.stringify(ctx.aceiteSituacao(...a)));

// data no fuso local (o teste roda com o TZ de quem executa)
const L = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString();
const pedido = (o) => Object.assign({
  n: 1, estado: 'aprovado', projetoId: 'p1',
  resposta: { respondeuEm: L(2026, 12, 21) },
  desenho: { versao: 'v1', idGravacao: 'g1', enviadoEm: L(2026, 12, 21), sha256: 'h1' },
}, o);
const doc = (atual, versoes) => ({ id: 'p1', atual, versoes });
const v1 = { id: 'v1', enviadoEm: L(2026, 12, 21), idGravacao: 'g1', sha256: 'h1' };
const v2 = { id: 'v2', enviadoEm: L(2026, 12, 23), idGravacao: 'g2', sha256: 'h2' };
const txts = (r) => r.linhas.map((x) => x.txt);
const linha = (r, id) => r.linhas.filter((x) => x.id === id);

let falhas = 0, passou = 0;
const ok = (n, fn) => { try { fn(); passou++; console.log('PASSOU ' + n); } catch (e) { falhas++; console.log('FALHOU ' + n + ' → ' + e.message); } };

ok('nenhum pedido: "Não há aprovação do cliente registrada." e sem selo', () => {
  const r = sit([], { id: 'p1' }, null);
  assert.deepStrictEqual(r.linhas, [{ id: 'aceite', txt: 'Não há aprovação do cliente registrada.', ok: false }]);
  assert.strictEqual(r.selo, null);
  assert.strictEqual(r.desenhoOutro, false);
});

ok('só pedido cancelado ou anulado: não vale nada', () => {
  const r = sit([pedido({ n: 1, estado: 'cancelado' }), pedido({ n: 2, estado: 'anulado' })], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['Não há aprovação do cliente registrada.']);
  assert.strictEqual(r.selo, null);
});

ok('aberto com aprovado antigo: "O pedido nº 2 ainda não foi respondido. O último aprovado é o nº 1."', () => {
  const r = sit([pedido({ n: 1 }), pedido({ n: 2, estado: 'aberto' })], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['O pedido nº 2 ainda não foi respondido. O último aprovado é o nº 1.']);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aguardando cliente' });
});

ok('aberto sem aprovado antigo: só a primeira frase', () => {
  const r = sit([pedido({ n: 1, estado: 'aberto' })], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['O pedido nº 1 ainda não foi respondido.']);
});

ok('mudança com aprovado antigo (nº 1 aprovado e nº 2 mudança)', () => {
  const r = sit([pedido({ n: 1 }), pedido({ n: 2, estado: 'mudanca' })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(txts(r), ['O cliente pediu mudança no pedido nº 2. O último aprovado é o nº 1.']);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Cliente pediu mudança' });
  assert.strictEqual(r.desenhoOutro, false);
});

ok('mudança sem aprovado: " Não há pedido aprovado."', () => {
  const r = sit([pedido({ n: 1, estado: 'mudanca' })], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['O cliente pediu mudança no pedido nº 1. Não há pedido aprovado.']);
});

ok('aprovado sem desenho: linha com "sem desenho do Axiordos" e selo "Aprovado pelo cliente"', () => {
  const r = sit([pedido({ desenho: null })], { id: 'p1' }, null);
  assert.deepStrictEqual(r.linhas, [{ id: 'aceite', txt: 'Aprovado pelo cliente em 21/12, pedido nº 1, sem desenho do Axiordos. O sistema não consegue conferir a versão.', ok: false }]);
  assert.deepStrictEqual(r.selo, { cor: 'ok', txt: 'Aprovado pelo cliente' });
  assert.strictEqual(r.desenhoOutro, false);
});

ok('aprovado e mesmo desenho (versão): ok:true, selo verde', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(r.linhas, [{ id: 'aceite', txt: 'Aprovado pelo cliente em 21/12, pedido nº 1. O desenho é o mesmo.', ok: true }]);
  assert.deepStrictEqual(r.selo, { cor: 'ok', txt: 'Aprovado pelo cliente' });
  assert.strictEqual(r.desenhoOutro, false);
});

ok('mesmo desenho com outra versão e mesmo idGravacao', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v9', [{ id: 'v9', idGravacao: 'g1', enviadoEm: L(2026, 12, 23) }]));
  assert.strictEqual(r.linhas[0].ok, true);
});

ok('mesmo desenho com outra versão e mesmo sha256 (idGravacao diferente)', () => {
  const r = sit([pedido({ desenho: { versao: 'v1', idGravacao: 'g1', enviadoEm: L(2026, 12, 21), sha256: 'abc' } })], { id: 'p1' },
    doc('v9', [{ id: 'v9', idGravacao: 'g9', sha256: 'abc', enviadoEm: L(2026, 12, 23) }]));
  assert.strictEqual(r.linhas[0].ok, true);
});

ok('sha256 vazio não conta como igual', () => {
  const r = sit([pedido({ desenho: { versao: 'v1', enviadoEm: L(2026, 12, 21), sha256: '' } })], { id: 'p1' },
    doc('v9', [{ id: 'v9', sha256: '', enviadoEm: L(2026, 12, 23) }]));
  assert.strictEqual(r.linhas[0].ok, false);
  assert.strictEqual(r.desenhoOutro, true);
});

ok('atual mais nova: "salvo de novo depois da aprovação", selo "conferir"', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v2', [v1, v2]));
  assert.deepStrictEqual(txts(r), ['O desenho foi salvo de novo depois da aprovação (aprovado: o de 21/12; atual: o de 23/12). Confira se algo que o cliente viu mudou.']);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
  assert.strictEqual(r.desenhoOutro, true);
});

ok('atual mais antiga: "mais antigo que o aprovado"', () => {
  const antiga = { id: 'v0', enviadoEm: L(2026, 12, 21) };
  const r = sit([pedido({ desenho: { versao: 'v1', enviadoEm: L(2026, 12, 23), sha256: 'h1' } })], { id: 'p1' }, doc('v0', [antiga]));
  assert.deepStrictEqual(txts(r), ['O desenho que vale hoje é mais antigo que o aprovado (aprovado: o de 23/12; atual: o de 21/12). Confira qual vai para a produção.']);
  assert.strictEqual(r.desenhoOutro, true);
});

ok('atual mais nova que a aprovada, mas enviada antes da resposta: "O desenho atual é mais novo", não "salvo de novo"', () => {
  // aprovado (desenho de 21/12, resposta em 23/12); a atual é de 22/12: foi enviada antes de o cliente responder
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 23) } })], { id: 'p1' }, doc('v2', [v1, { id: 'v2', enviadoEm: L(2026, 12, 22), sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), ['O desenho atual é mais novo que o aprovado (aprovado: o de 21/12; atual: o de 22/12). Confira se algo que o cliente viu mudou.']);
  assert.strictEqual(r.desenhoOutro, true);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
});

ok('atual enviada no mesmo instante da resposta: não é "salvo de novo" (só depois), vira "mais novo"', () => {
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 23) } })], { id: 'p1' }, doc('v2', [v1, { id: 'v2', enviadoEm: L(2026, 12, 23), sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), ['O desenho atual é mais novo que o aprovado (aprovado: o de 21/12; atual: o de 23/12). Confira se algo que o cliente viu mudou.']);
});

ok('outro projeto do Axiordos (idProjeto diferente nas duas versões): vale antes do "salvo de novo"', () => {
  const va = { id: 'v1', enviadoEm: L(2026, 12, 21), idGravacao: 'g1', sha256: 'h1', idProjeto: 'AAA' };
  const vb = { id: 'v2', enviadoEm: L(2026, 12, 23), idGravacao: 'g2', sha256: 'h2', idProjeto: 'BBB' };
  const r = sit([pedido()], { id: 'p1' }, doc('v2', [va, vb]));
  assert.deepStrictEqual(txts(r), ['O desenho atual é outro projeto do Axiordos (aprovado: o de 21/12; atual: o de 23/12). Confira qual vai para a produção.']);
  assert.strictEqual(r.desenhoOutro, true);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
});

ok('outro projeto vale antes do valor e antes de "mais antigo"', () => {
  const va = { id: 'v1', enviadoEm: L(2026, 12, 21), idGravacao: 'g1', sha256: 'h1', idProjeto: 'AAA' };
  const vb = { id: 'v0', enviadoEm: L(2026, 12, 20), idGravacao: 'g0', sha256: 'h0', idProjeto: 'BBB' };
  const r = sit([pedido({ valor: 18500 })], { id: 'p1', valor: 19200 }, doc('v0', [va, vb]));
  assert.deepStrictEqual(r.linhas.map((x) => x.id), ['aceite', 'aceite-valor']);
  assert.strictEqual(r.linhas[0].txt, 'O desenho atual é outro projeto do Axiordos (aprovado: o de 21/12; atual: o de 20/12). Confira qual vai para a produção.');
});

ok('mesmo idProjeto nas duas: não é outro projeto (cai na regra de datas)', () => {
  const va = { id: 'v1', enviadoEm: L(2026, 12, 21), sha256: 'h1', idProjeto: 'AAA' };
  const vb = { id: 'v2', enviadoEm: L(2026, 12, 23), sha256: 'h2', idProjeto: 'AAA' };
  const r = sit([pedido()], { id: 'p1' }, doc('v2', [va, vb]));
  assert.deepStrictEqual(txts(r), ['O desenho foi salvo de novo depois da aprovação (aprovado: o de 21/12; atual: o de 23/12). Confira se algo que o cliente viu mudou.']);
});

ok('idProjeto vazio em uma das duas, ou versão aprovada que não está mais em versoes: não compara', () => {
  const va = { id: 'v1', enviadoEm: L(2026, 12, 21), sha256: 'h1', idProjeto: '' };
  const vb = { id: 'v2', enviadoEm: L(2026, 12, 23), sha256: 'h2', idProjeto: 'BBB' };
  const r1 = sit([pedido()], { id: 'p1' }, doc('v2', [va, vb]));
  assert.ok(!txts(r1)[0].includes('outro projeto'), txts(r1)[0]);
  const r2 = sit([pedido()], { id: 'p1' }, doc('v2', [vb]));
  assert.ok(!txts(r2)[0].includes('outro projeto'), txts(r2)[0]);
  assert.ok(txts(r2)[0].includes('salvo de novo'), txts(r2)[0]);
});

ok('projeto sem versão atual (doc null): "não é mais o atual do projeto"', () => {
  const r = sit([pedido()], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['O desenho aprovado não é mais o atual do projeto. Confira qual vai para a produção.']);
  assert.strictEqual(r.desenhoOutro, true);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
});

ok('projeto com doc mas atual vazia: também "não é mais o atual"', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('', [v1]));
  assert.strictEqual(r.desenhoOutro, true);
});

ok('mesmo dia: as duas datas com hora, "24/12 às 10:05" no formato', () => {
  const des = { versao: 'v1', enviadoEm: L(2026, 12, 24, 10, 5), sha256: 'h1' };
  const atualMesmoDia = { id: 'v2', enviadoEm: L(2026, 12, 24, 15, 40), sha256: 'h2' };
  const r = sit([pedido({ desenho: des })], { id: 'p1' }, doc('v2', [atualMesmoDia]));
  assert.deepStrictEqual(txts(r), ['O desenho foi salvo de novo depois da aprovação (aprovado: o de 24/12 às 10:05; atual: o de 24/12 às 15:40). Confira se algo que o cliente viu mudou.']);
});

ok('mesmo dia com a atual mais antiga na hora: texto de "mais antigo"', () => {
  const des = { versao: 'v1', enviadoEm: L(2026, 12, 24, 15, 40), sha256: 'h1' };
  const atualMesmoDia = { id: 'v0', enviadoEm: L(2026, 12, 24, 10, 5) };
  const r = sit([pedido({ desenho: des })], { id: 'p1' }, doc('v0', [atualMesmoDia]));
  assert.deepStrictEqual(txts(r), ['O desenho que vale hoje é mais antigo que o aprovado (aprovado: o de 24/12 às 15:40; atual: o de 24/12 às 10:05). Confira qual vai para a produção.']);
});

ok('valor: 18500 contra 18500.004 é igual (sem linha)', () => {
  const r = sit([pedido({ valor: 18500 })], { id: 'p1', valor: 18500.004 }, doc('v1', [v1]));
  assert.deepStrictEqual(linha(r, 'aceite-valor'), []);
  assert.strictEqual(r.linhas[0].ok, true);
});

ok('valor: 18500 contra 18500.01 é diferente (linha de valor, selo "conferir")', () => {
  const r = sit([pedido({ valor: 18500 })], { id: 'p1', valor: 18500.01 }, doc('v1', [v1]));
  assert.deepStrictEqual(linha(r, 'aceite-valor'), [{ id: 'aceite-valor', txt: 'O cliente aprovou R$ 18.500,00 e o projeto está em R$ 18.500,01.', ok: false }]);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
  assert.strictEqual(r.linhas[0].ok, true, 'a linha verde continua junto da de valor');
});

ok('valor da tabela: "O cliente aprovou R$ 18.500,00 e o projeto está em R$ 19.200,00."', () => {
  const r = sit([pedido({ valor: 18500 })], { id: 'p1', valor: 19200 }, doc('v1', [v1]));
  assert.strictEqual(linha(r, 'aceite-valor')[0].txt, 'O cliente aprovou R$ 18.500,00 e o projeto está em R$ 19.200,00.');
});

ok('valor só com o pedido que vale aprovado: aberto com valor não gera linha', () => {
  const r = sit([pedido({ n: 1, estado: 'aberto', valor: 18500 })], { id: 'p1', valor: 19200 }, null);
  assert.deepStrictEqual(linha(r, 'aceite-valor'), []);
});

ok('pedido que não mostrou valor, ou projeto sem valor: nada', () => {
  assert.deepStrictEqual(linha(sit([pedido({ valor: undefined })], { id: 'p1', valor: 19200 }, doc('v1', [v1])), 'aceite-valor'), []);
  assert.deepStrictEqual(linha(sit([pedido({ valor: 18500 })], { id: 'p1' }, doc('v1', [v1])), 'aceite-valor'), []);
  assert.deepStrictEqual(linha(sit([pedido({ valor: null })], { id: 'p1', valor: 19200 }, doc('v1', [v1])), 'aceite-valor'), []);
});

ok('nº 2 cancelado: vale o nº 1 aprovado', () => {
  const r = sit([pedido({ n: 1 }), pedido({ n: 2, estado: 'cancelado' })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(txts(r), ['Aprovado pelo cliente em 21/12, pedido nº 1. O desenho é o mesmo.']);
});

ok('nº 2 anulado: vale o nº 1 aprovado', () => {
  const r = sit([pedido({ n: 1 }), pedido({ n: 2, estado: 'anulado' })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(txts(r), ['Aprovado pelo cliente em 21/12, pedido nº 1. O desenho é o mesmo.']);
});

ok('lista fora de ordem: vale o de maior número', () => {
  const r = sit([pedido({ n: 1 }), pedido({ n: 3, estado: 'mudanca' }), pedido({ n: 2 })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(txts(r), ['O cliente pediu mudança no pedido nº 3. O último aprovado é o nº 2.']);
});

ok('versões paralelas sem pedido: "Há duas versões do desenho esperando escolha."', () => {
  const r = sit([], { id: 'p1' }, doc('v1', [v1, { id: 'v5', paralela: true }]));
  assert.deepStrictEqual(linha(r, 'aceite-paralelas'), [{ id: 'aceite-paralelas', txt: 'Há duas versões do desenho esperando escolha.', ok: false }]);
  assert.strictEqual(r.linhas.length, 2);
});

ok('versões paralelas com pedido aprovado: linha a mais, sem esconder as outras', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v1', [v1, { id: 'v5', paralela: true }]));
  assert.deepStrictEqual(r.linhas.map((x) => x.id), ['aceite', 'aceite-paralelas']);
  assert.strictEqual(r.linhas[0].ok, true);
});

ok('três versões (atual e duas paralelas): "Há 3 versões do desenho esperando escolha."', () => {
  const r = sit([], { id: 'p1' }, doc('v1', [v1, { id: 'v5', paralela: true }, { id: 'v6', paralela: true }]));
  assert.strictEqual(linha(r, 'aceite-paralelas')[0].txt, 'Há 3 versões do desenho esperando escolha.');
});

ok('paralela sem atual, uma só: não vira linha (não há o que escolher)', () => {
  const r = sit([], { id: 'p1' }, doc('', [{ id: 'v5', paralela: true }]));
  assert.deepStrictEqual(linha(r, 'aceite-paralelas'), []);
});

ok('listas vazias, null e campos faltando não quebram', () => {
  const casos = [
    [null, null, null], [undefined, undefined, undefined], [[], {}, {}], [[null, 'x', 3], null, null],
    [[{}], {}, { versoes: null, atual: 'v1' }], [[{ estado: 'aprovado' }], {}, null],
    [[{ n: 1, estado: 'aprovado', desenho: {} }], { valor: 'x' }, { versoes: [null, 3, { id: 'v1' }], atual: 'v1' }],
    [[{ n: 1, estado: 'mudanca' }], null, { versoes: [{ paralela: true }, { paralela: true }] }],
  ];
  casos.forEach((c) => { const r = sit(c[0], c[1], c[2]); assert.ok(Array.isArray(r.linhas) && r.linhas.length >= 1, JSON.stringify(c)); });
});

ok('texto nunca mostra "undefined" nem "null" com campos faltando', () => {
  const r = sit([{ estado: 'aberto' }], { id: 'p1' }, null);
  assert.ok(!/undefined|null/.test(txts(r).join(' | ')), txts(r).join(' | '));
});

ok('a entrada não é alterada (ordem da lista original mantida)', () => {
  const lista = [pedido({ n: 1 }), pedido({ n: 2, estado: 'mudanca' })];
  sit(lista, { id: 'p1' }, null);
  assert.deepStrictEqual(lista.map((d) => d.n), [1, 2]);
});

ok('data no fuso local: 22/12 01:30 UTC aparece no dia local (confere com o TZ de quem roda)', () => {
  const iso = '2026-12-22T01:30:00Z';
  const d = new Date(iso);
  const dia = ctx.pad(d.getDate()) + '/' + ctx.pad(d.getMonth() + 1);
  const r = sit([pedido({ desenho: { versao: 'v1', enviadoEm: iso, sha256: 'h1' } })], { id: 'p1' }, doc('v2', [{ id: 'v2', enviadoEm: L(2026, 12, 25) }]));
  assert.ok(txts(r)[0].includes('(aprovado: o de ' + dia + ';'), txts(r)[0]);
});

ok('aceiteDiaISO e aceiteDM do trecho usam o dia local', () => {
  assert.strictEqual(ctx.aceiteDM(L(2026, 12, 21, 23, 0)), '21/12');
  assert.strictEqual(ctx.aceiteDMHM(L(2026, 12, 21, 9, 5)), '21/12 às 09:05');
  assert.strictEqual(ctx.aceiteDM(null), '-');
  assert.strictEqual(ctx.aceiteDiaISO(undefined), '');
});

const GENERICA = 'O desenho atual é diferente do aprovado. Confira qual vai para a produção.';

ok('enviadoEm empatado, atual depois da resposta: frase genérica (não "salvo de novo")', () => {
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 21, 10) } })], { id: 'p1' },
    doc('v2', [v1, { id: 'v2', enviadoEm: L(2026, 12, 21), sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), [GENERICA]);
  assert.strictEqual(r.desenhoOutro, true);
  assert.deepStrictEqual(r.selo, { cor: 'warn', txt: 'Aprovado pelo cliente: conferir' });
});

ok('enviadoEm empatado, atual antes da resposta: frase genérica (não "mais novo")', () => {
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 23) } })], { id: 'p1' },
    doc('v2', [v1, { id: 'v2', enviadoEm: L(2026, 12, 21), sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), [GENERICA]);
});

ok('data do desenho aprovado ausente: frase genérica', () => {
  const r = sit([pedido({ desenho: { versao: 'v1', idGravacao: 'g1', sha256: 'h1' } })], { id: 'p1' },
    doc('v2', [v1, v2]));
  assert.deepStrictEqual(txts(r), [GENERICA]);
  assert.strictEqual(r.desenhoOutro, true);
});

ok('data da versão atual ausente: frase genérica, mesmo com a atual sem data', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v2', [v1, { id: 'v2', sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), [GENERICA]);
});

ok('data inválida na atual: frase genérica (nunca "mais novo" nem "salvo de novo")', () => {
  const r = sit([pedido()], { id: 'p1' }, doc('v2', [v1, { id: 'v2', enviadoEm: 'não é data', sha256: 'h2' }]));
  assert.deepStrictEqual(txts(r), [GENERICA]);
});

ok('"mais novo" só com as duas datas válidas e a atual maior (caso já coberto acima, sem empate)', () => {
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 23) } })], { id: 'p1' },
    doc('v2', [v1, { id: 'v2', enviadoEm: L(2026, 12, 22), sha256: 'h2' }]));
  assert.ok(txts(r)[0].startsWith('O desenho atual é mais novo que o aprovado'), txts(r)[0]);
});

ok('"mais antigo" continua valendo com as duas datas válidas', () => {
  const r = sit([pedido({ desenho: { versao: 'v1', enviadoEm: L(2026, 12, 23), sha256: 'h1' } })], { id: 'p1' },
    doc('v0', [{ id: 'v0', enviadoEm: L(2026, 12, 21) }]));
  assert.ok(txts(r)[0].startsWith('O desenho que vale hoje é mais antigo'), txts(r)[0]);
});

ok('sem duplicar: cada função pura está definida uma vez no web/index.html', () => {
  ['aceiteVale', 'aceiteDM', 'aceiteDMHM', 'aceiteDiaISO', 'aceiteRespondeuEm', 'aceiteSituacao'].forEach((nome) => {
    const n = html.split('function ' + nome + '(').length - 1;
    assert.strictEqual(n, 1, nome + ' aparece ' + n + ' vezes');
  });
});

ok('o trecho puro não tem travessão nem DOM', () => {
  const trecho = html.slice(i, j);
  assert.ok(!/[—–]/.test(trecho), 'travessão no trecho');
  assert.ok(!/document\.|\$\(/.test(trecho), 'DOM no trecho');
});

ok('quem respondeu fora da lista: a primeira linha da aprovação ganha a frase, sem mudar cor nem selo', () => {
  const r = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 21), foraDaLista: true } })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(r.linhas, [{ id: 'aceite', txt: 'Aprovado pelo cliente em 21/12, pedido nº 1. O desenho é o mesmo. Quem respondeu não estava na lista do pedido.', ok: true }]);
  assert.deepStrictEqual(r.selo, { cor: 'ok', txt: 'Aprovado pelo cliente' });
});

ok('foraDaLista com desenho diferente: a frase vai na linha do desenho (primeira), a de valor fica como está', () => {
  const r = sit([pedido({ valor: 18500, resposta: { respondeuEm: L(2026, 12, 21), foraDaLista: true } })], { id: 'p1', valor: 19200 }, doc('v2', [v1, v2]));
  assert.strictEqual(r.linhas[0].id, 'aceite');
  assert.ok(r.linhas[0].txt.endsWith(' Quem respondeu não estava na lista do pedido.'), r.linhas[0].txt);
  assert.deepStrictEqual(linha(r, 'aceite-valor'), [{ id: 'aceite-valor', txt: 'O cliente aprovou R$ 18.500,00 e o projeto está em R$ 19.200,00.', ok: false }]);
  assert.strictEqual(r.selo.cor, 'warn');
});

ok('foraDaLista ausente ou false: texto de hoje, letra por letra', () => {
  const sem = sit([pedido()], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(sem.linhas, [{ id: 'aceite', txt: 'Aprovado pelo cliente em 21/12, pedido nº 1. O desenho é o mesmo.', ok: true }]);
  const falso = sit([pedido({ resposta: { respondeuEm: L(2026, 12, 21), foraDaLista: false } })], { id: 'p1' }, doc('v1', [v1]));
  assert.deepStrictEqual(falso.linhas, sem.linhas);
});

ok('foraDaLista numa mudança de pedido: sem a frase (só a aprovação ganha)', () => {
  const r = sit([pedido({ n: 1, estado: 'mudanca', resposta: { respondeuEm: L(2026, 12, 21), foraDaLista: true } })], { id: 'p1' }, null);
  assert.deepStrictEqual(txts(r), ['O cliente pediu mudança no pedido nº 1. Não há pedido aprovado.']);
});

console.log('\n' + passou + ' passou, ' + falhas + ' falhou.');
if (falhas) { console.log('FALHOU'); process.exit(1); }
console.log('OK: avisos da aprovação conferidos.');
