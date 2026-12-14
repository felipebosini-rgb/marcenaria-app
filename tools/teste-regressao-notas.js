// Regressão das notas de compra: leitura da NF-e, preço da matéria-prima (frete, IPI, fator), vínculo item→material,
// nota cancelada e preço digitado à mão. Em memória (sem servidor, sem rede).
// Uso: node tools/teste-regressao-notas.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const notas = require(path.join(__dirname, '..', 'servidor', 'notas.js'));

const CNPJ = '76543210000155';
const chaveDe = (n) => '4126' + '10' + CNPJ + '55' + '001' + String(n).padStart(9, '0') + '1' + '00000000'.slice(0, 8) + '0';

function det(n, cProd, xProd, q, vUn, extras) {
  const e = extras || {};
  const vProd = (q * vUn).toFixed(2);
  return `<det nItem="${n}"><prod><cProd>${cProd}</cProd><xProd>${xProd}</xProd><NCM>44111390</NCM><uCom>UN</uCom><qCom>${q.toFixed(4)}</qCom><vUnCom>${vUn.toFixed(2)}</vUnCom><vProd>${vProd}</vProd>` +
    (e.frete ? `<vFrete>${e.frete}</vFrete>` : '') + (e.seg ? `<vSeg>${e.seg}</vSeg>` : '') + (e.outro ? `<vOutro>${e.outro}</vOutro>` : '') + (e.desc ? `<vDesc>${e.desc}</vDesc>` : '') +
    `</prod><imposto>${e.ipi ? `<IPI><IPITrib><vIPI>${e.ipi}</vIPI></IPITrib></IPI>` : ''}${e.st ? `<ICMS><ICMS10><vICMSST>${e.st}</vICMSST></ICMS10></ICMS>` : ''}</imposto></det>`;
}
function xmlNota(chave, itens, o) {
  o = o || {};
  const p = o.prefixo ? o.prefixo + ':' : '';
  const dup = o.dups ? '<cobr>' + o.dups.map((d, i) => `<dup><nDup>00${i + 1}</nDup><dVenc>${d[0]}</dVenc><vDup>${d[1].toFixed(2)}</vDup></dup>`).join('') + '</cobr>' : '';
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${chave}"><ide><nNF>${o.numero || 7}</nNF><serie>1</serie><dhEmi>${o.emissao || '2026-03-10'}T10:00:00-03:00</dhEmi></ide>` +
    `<emit><CNPJ>${CNPJ}</CNPJ><xNome>${o.nome || 'Madeireira &amp; Filhos Ltda'}</xNome><xFant>Madeireira</xFant></emit><dest><CNPJ>11222333000181</CNPJ></dest>${itens.join('')}` +
    `<total><ICMSTot><vNF>${o.vNF || '0.00'}</vNF></ICMSTot></total>${dup}</infNFe></NFe>` +
    (o.cStat === false ? '' : `<protNFe><infProt><cStat>${o.cStat || 100}</cStat></infProt></protNFe>`) + '</nfeProc>';
}
const CH = (n) => String(n).padStart(44, '4');

// banco em memória com o mesmo contrato de ctx.aplicar do servidor
function novoCtx(materiais) {
  const cols = { notas: {}, materiais: materiais || {} };
  const log = [];
  const aplicar = (op, col, id, d) => {
    log.push([op, col, id]);
    if (op === 'set') cols[col][id] = JSON.parse(JSON.stringify(d));
    else if (op === 'update') cols[col][id] = Object.assign({}, cols[col][id], JSON.parse(JSON.stringify(d)));
    else throw new Error('op ' + op);
  };
  return { db: { cols }, aplicar, log };
}

test('lerNFe: custo do item soma frete, seguro, outras e IPI, ICMS-ST e subtrai desconto', () => {
  const x = xmlNota(CH(1), [det(1, 'A', 'Chapa MDF', 3, 300, { frete: '30.00', seg: '6.00', outro: '4.00', desc: '10.00', ipi: '45.00', st: '15.00' })], { dups: [['2026-04-10', 500], ['2026-05-10', 500]] });
  const n = notas.lerNFe(x);
  assert.strictEqual(n.itens[0].vProd, 900);
  assert.strictEqual(n.itens[0].custo, 990); // 900 + 30 + 6 + 4 - 10 + 45 + 15
  assert.strictEqual(n.itens[0].qCom, 3);
  assert.strictEqual(n.chave, CH(1));
  assert.strictEqual(n.emissao, '2026-03-10');
  assert.strictEqual(n.emitente.nome, 'Madeireira & Filhos Ltda'); // &amp; vira &
  assert.strictEqual(n.destinatario, '11222333000181');
  assert.strictEqual(n.autorizada, true);
  assert.deepStrictEqual(n.duplicatas, [{ nDup: '001', dVenc: '2026-04-10', vDup: 500 }, { nDup: '002', dVenc: '2026-05-10', vDup: 500 }]);
});

test('lerNFe: sem protocolo 100 não é autorizada; XML que não é NF-e e nota sem itens são recusados com 422', () => {
  assert.strictEqual(notas.lerNFe(xmlNota(CH(2), [det(1, 'A', 'x', 1, 10)], { cStat: 101 })).autorizada, false);
  assert.strictEqual(notas.lerNFe(xmlNota(CH(2), [det(1, 'A', 'x', 1, 10)], { cStat: false })).autorizada, false);
  assert.throws(() => notas.lerNFe('<html></html>'), (e) => e.status === 422 && e.codigo === 'xml_invalido' && /não é o XML de uma NF-e/.test(e.message));
  assert.throws(() => notas.lerNFe(''), (e) => e.codigo === 'xml_invalido');
  assert.throws(() => notas.lerNFe(xmlNota(CH(3), [])), (e) => e.codigo === 'xml_invalido' && /não tem itens/.test(e.message));
});

test('precoDoItem: custo ÷ quantidade ÷ fator, 4 casas; fator inválido vale 1; quantidade zero dá 0', () => {
  assert.strictEqual(notas.precoDoItem({ custo: 990, qCom: 3 }, 1), 330);
  assert.strictEqual(notas.precoDoItem({ custo: 500, qCom: 1 }, 50), 10); // rolo de 50 m → preço por metro
  assert.strictEqual(notas.precoDoItem({ custo: 100, qCom: 3 }, undefined), 33.3333);
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: fator zero, negativo ou texto vira 1 em silêncio, sem avisar a pessoa
  assert.strictEqual(notas.precoDoItem({ custo: 100, qCom: 3 }, 0), 33.3333);
  assert.strictEqual(notas.precoDoItem({ custo: 100, qCom: 3 }, -2), 33.3333);
  assert.strictEqual(notas.precoDoItem({ custo: 100, qCom: 0 }, 1), 0);
});

test('guardarNota: item com vínculo conhecido atualiza o preço da matéria-prima; item sem vínculo não', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF 15', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 2 }] } });
  const nota = notas.lerNFe(xmlNota(CH(10), [det(1, 'A', 'MDF', 4, 100, { frete: '40.00' }), det(2, 'B', 'Cola', 1, 20)]));
  const r = notas.guardarNota(ctx, nota, 'xml');
  assert.deepStrictEqual(r, { chave: CH(10), itens: 2, vinculados: 1 });
  const m = ctx.db.cols.materiais.m1;
  assert.strictEqual(m.preco, 55); // (400 + 40) ÷ 4 ÷ fator 2
  assert.strictEqual(m.precoEm, '2026-03-10');
  assert.strictEqual(m.precoOrigem, 'nota');
  assert.strictEqual(m.fornecedor, 'Madeireira & Filhos Ltda');
  assert.strictEqual(ctx.db.cols.notas[CH(10)].itens[0].materialId, 'm1');
  assert.strictEqual(ctx.db.cols.notas[CH(10)].itens[1].materialId, null);
  assert.strictEqual(ctx.db.cols.notas[CH(10)].origem, 'xml');
});

test('preço vale a nota MAIS RECENTE, mesmo importada fora de ordem; reimportar a mesma nota não duplica o histórico', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  const nova = notas.lerNFe(xmlNota(CH(21), [det(1, 'A', 'MDF', 1, 120)], { emissao: '2026-06-01' }));
  const velha = notas.lerNFe(xmlNota(CH(20), [det(1, 'A', 'MDF', 1, 100)], { emissao: '2026-02-01' }));
  notas.guardarNota(ctx, nova);
  notas.guardarNota(ctx, velha);
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 120);
  assert.strictEqual(ctx.db.cols.materiais.m1.precoEm, '2026-06-01');
  assert.deepStrictEqual(ctx.db.cols.materiais.m1.historico.map((h) => h.preco), [100, 120]);
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(21), [det(1, 'A', 'MDF', 1, 120)], { emissao: '2026-06-01' })));
  assert.strictEqual(ctx.db.cols.materiais.m1.historico.length, 2);
});

test('preço digitado à mão DEPOIS da última nota é mantido; antes da nota, a nota vence', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF', preco: 999, precoOrigem: 'manual', precoEm: '2026-07-01', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(30), [det(1, 'A', 'MDF', 1, 100)], { emissao: '2026-06-01' })));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 999);
  assert.strictEqual(ctx.db.cols.materiais.m1.precoOrigem, 'manual');
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: o preço manual mais novo é mantido, mas o histórico recebe a nota mesmo assim
  assert.strictEqual(ctx.db.cols.materiais.m1.historico.length, 1); // o histórico registra mesmo assim
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(31), [det(1, 'A', 'MDF', 1, 130)], { emissao: '2026-08-01' })));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 130);
  assert.strictEqual(ctx.db.cols.materiais.m1.precoOrigem, 'nota');
});

test('histórico de preços guarda só os 40 mais recentes', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  for (let i = 1; i <= 45; i++) {
    const mes = String(1 + ((i - 1) % 12)).padStart(2, '0'), ano = 2020 + Math.floor((i - 1) / 12);
    notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(100 + i), [det(1, 'A', 'MDF', 1, 10 + i)], { emissao: `${ano}-${mes}-15` })));
  }
  const h = ctx.db.cols.materiais.m1.historico;
  assert.strictEqual(h.length, 40);
  assert.strictEqual(h[0].preco, 16); // as 5 primeiras saíram
  assert.strictEqual(h[39].preco, 55);
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 55);
});

test('vincular: grava vínculo com fator, atualiza o preço e propaga para outras notas do mesmo fornecedor sem vínculo', () => {
  const ctx = novoCtx({ m1: { nome: 'Fita de borda' } });
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(40), [det(1, 'F', 'Fita rolo 50m', 2, 500)], { emissao: '2026-03-01' })));
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(41), [det(1, 'F', 'Fita rolo 50m', 1, 600)], { emissao: '2026-05-01' })));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, undefined);
  const r = notas.vincular(ctx, CH(40), 1, 'm1', 50);
  assert.deepStrictEqual(r, { ok: true, preco: 10 });
  const m = ctx.db.cols.materiais.m1;
  assert.strictEqual(m.vinculos.length, 1);
  assert.strictEqual(m.vinculos[0].fator, 50);
  assert.strictEqual(m.vinculos[0].cnpj, CNPJ);
  assert.strictEqual(ctx.db.cols.notas[CH(41)].itens[0].materialId, 'm1'); // propagou
  assert.strictEqual(m.preco, 12); // a nota de maio (600 ÷ 1 ÷ 50) é a mais recente
  assert.strictEqual(m.precoEm, '2026-05-01');
  assert.deepStrictEqual(m.historico.map((h) => h.preco), [10, 12]);
  // revincular com outro fator troca o vínculo (não duplica)
  notas.vincular(ctx, CH(40), 1, 'm1', 100);
  assert.strictEqual(ctx.db.cols.materiais.m1.vinculos.length, 1);
  assert.strictEqual(ctx.db.cols.materiais.m1.vinculos[0].fator, 100);
});

test('vincular: erros 404 para nota, item e matéria-prima inexistentes; fator inválido vira 1', () => {
  const ctx = novoCtx({ m1: { nome: 'X' } });
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(50), [det(1, 'A', 'x', 2, 10)])));
  assert.throws(() => notas.vincular(ctx, 'nao', 1, 'm1', 1), (e) => e.status === 404 && /Nota não encontrada/.test(e.message));
  assert.throws(() => notas.vincular(ctx, CH(50), 9, 'm1', 1), (e) => e.status === 404 && /Item não encontrado/.test(e.message));
  assert.throws(() => notas.vincular(ctx, CH(50), 1, 'mx', 1), (e) => e.status === 404 && /Matéria-prima não encontrada/.test(e.message));
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: fator 'abc' é gravado como 1 em silêncio
  assert.deepStrictEqual(notas.vincular(ctx, CH(50), 1, 'm1', 'abc'), { ok: true, preco: 10 });
  assert.strictEqual(ctx.db.cols.materiais.m1.vinculos[0].fator, 1);
});

test('tirarPrecoDaNota volta o preço para a nota anterior', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(60), [det(1, 'A', 'MDF', 1, 100)], { emissao: '2026-01-10' })));
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(61), [det(1, 'A', 'MDF', 1, 150)], { emissao: '2026-02-10' })));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 150);
  notas.tirarPrecoDaNota(ctx, CH(61));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 100);
  assert.strictEqual(ctx.db.cols.materiais.m1.precoEm, '2026-01-10');
  assert.deepStrictEqual(ctx.db.cols.materiais.m1.historico.map((h) => h.notaId), [CH(60)]);
  // cancelando a única nota que sobrou, o preço some
  notas.tirarPrecoDaNota(ctx, CH(60));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, null);
  assert.strictEqual(ctx.db.cols.materiais.m1.precoOrigem, null);
  assert.deepStrictEqual(ctx.db.cols.materiais.m1.historico, []);
});

test('tirarPrecoDaNota não mexe no preço digitado à mão; nota cancelada reimportada continua cancelada e sem preço', () => {
  const ctx = novoCtx({ m1: { nome: 'MDF', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  notas.guardarNota(ctx, notas.lerNFe(xmlNota(CH(70), [det(1, 'A', 'MDF', 1, 100)], { emissao: '2026-01-10' })));
  ctx.db.cols.materiais.m1.precoOrigem = 'manual'; ctx.db.cols.materiais.m1.preco = 77;
  notas.tirarPrecoDaNota(ctx, CH(70));
  assert.strictEqual(ctx.db.cols.materiais.m1.preco, 77);
  assert.deepStrictEqual(ctx.db.cols.materiais.m1.historico, []);
  // nota marcada como cancelada: reimportar o XML não faz o preço voltar
  const ctx2 = novoCtx({ m1: { nome: 'MDF', vinculos: [{ cnpj: CNPJ, cProd: 'A', fator: 1 }] } });
  ctx2.db.cols.notas[CH(71)] = { chave: CH(71), cancelada: true, itens: [] };
  const r = notas.guardarNota(ctx2, notas.lerNFe(xmlNota(CH(71), [det(1, 'A', 'MDF', 1, 100)])));
  assert.strictEqual(ctx2.db.cols.notas[CH(71)].cancelada, true);
  assert.strictEqual(ctx2.db.cols.materiais.m1.preco, undefined);
  // COMPORTAMENTO ATUAL, POSSÍVEL DEFEITO: a nota cancelada reimportada devolve vinculados: 1, embora nenhum preço seja aplicado
  assert.strictEqual(r.vinculados, 1);
});
