// Teste do financeiro: contas a pagar das notas de compra, DAS estimado (Simples, Anexo II) e preço sugerido.
// Uso: node tools/teste-financeiro.js  (Node >= 22.18)
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const PORTA = 18792;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-fin-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 300) : '')); };
const perto = (a, b) => Math.abs(a - b) < 1e-6;

const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
const ipRede = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (i.family === 'IPv4' && !i.internal) return i.address; return null; })();
function pedido(method, p, body, o) {
  o = o || {};
  return new Promise((res) => {
    const h = { 'content-type': o.tipo || 'application/json' }; if (o.chave) h['x-chave'] = o.chave;
    const rq = http.request({ host: o.host || '127.0.0.1', port: PORTA, path: p, method, headers: h }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* texto */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(typeof body === 'string' ? body : JSON.stringify(body)); rq.end();
  });
}
// NF-e de compra mínima, com ou sem duplicatas
function nota(chave, dups) {
  const cobr = dups ? '<cobr><fat><nFat>1</nFat><vOrig>900.00</vOrig><vLiq>900.00</vLiq></fat>' + dups.map((d, i) => `<dup><nDup>00${i + 1}</nDup><dVenc>${d[0]}</dVenc><vDup>${d[1].toFixed(2)}</vDup></dup>`).join('') + '</cobr>' : '';
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${chave}" versao="4.00"><ide><nNF>${Number(chave.slice(25, 34))}</nNF><serie>1</serie><dhEmi>2026-10-10T09:00:00-03:00</dhEmi></ide>` +
    '<emit><CNPJ>76543210000155</CNPJ><xNome>Madeireira Exemplo Ltda</xNome><xFant>Madeireira</xFant></emit><dest><CNPJ>11222333000181</CNPJ></dest>' +
    '<det nItem="1"><prod><cProd>MDF15</cProd><xProd>MDF 15MM</xProd><NCM>44111390</NCM><uCom>UN</uCom><qCom>3.0000</qCom><vUnCom>300.00</vUnCom><vProd>900.00</vProd></prod><imposto></imposto></det>' +
    `<total><ICMSTot><vProd>900.00</vProd><vNF>900.00</vNF></ICMSTot></total>${cobr}</infNFe></NFe><protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}
const CH1 = '41261076543210000155550010000011111000011111', CH2 = '41261076543210000155550010000022221000022222';
const mes = (n) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 40 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }

  r = await pedido('POST', '/api/notas/xml', nota(CH1, [['2026-11-10', 450], ['2026-12-10', 450]]), { tipo: 'application/xml' });
  ok('nota de compra importada', r.s === 200, r.t);
  let c = (await pedido('GET', '/api/all')).j.cols.contasPagar;
  const ids1 = Object.keys(c).filter((k) => c[k].notaChave === CH1);
  ok('duas duplicatas viram duas contas a pagar', ids1.length === 2 && ids1.map((k) => c[k].vence).sort().join() === '2026-11-10,2026-12-10' && ids1.every((k) => c[k].valor === 450 && c[k].categoria === 'material' && c[k].origem === 'nota' && !c[k].pagoEm), JSON.stringify(c));
  await pedido('POST', '/api/op', { op: 'update', coll: 'contasPagar', id: ids1[0], data: { pagoEm: '2026-11-09' } });
  r = await pedido('POST', '/api/notas/xml', nota(CH1, [['2026-11-10', 450], ['2026-12-10', 450]]), { tipo: 'application/xml' });
  c = (await pedido('GET', '/api/all')).j.cols.contasPagar;
  ok('importar de novo não duplica nem desfaz o pagamento', Object.keys(c).filter((k) => c[k].notaChave === CH1).length === 2 && c[ids1[0]].pagoEm === '2026-11-09');
  r = await pedido('POST', '/api/notas/xml', nota(CH2, null), { tipo: 'application/xml' });
  c = (await pedido('GET', '/api/all')).j.cols.contasPagar;
  const sem = Object.values(c).filter((x) => x.notaChave === CH2);
  ok('nota sem duplicatas: uma conta, emissão + 28 dias, "confirmar vencimento"', sem.length === 1 && sem[0].vence === '2026-11-07' && sem[0].valor === 900 && sem[0].confirmarVencimento === true, JSON.stringify(sem));
  // nota cancelada pelo fornecedor: contas em aberto saem, a paga fica
  const fin = require('../servidor/financeiro');
  const ctxFalso = { db: { cols: { contasPagar: { a: { notaChave: 'X', pagoEm: null }, b: { notaChave: 'X', pagoEm: '2026-01-01' }, c: { notaChave: 'Y' } } } }, apagadas: [], aplicar(op, coll, id) { if (op === 'delete') { this.apagadas.push(id); delete this.db.cols[coll][id]; } } };
  fin.cancelarContasDaNota(ctxFalso, 'X');
  ok('nota cancelada: só as contas em aberto dela saem', ctxFalso.apagadas.join() === 'a');

  // receita: parcelas pagas nos meses anteriores
  const parcelas = [];
  for (let i = 1; i <= 12; i++) parcelas.push({ tipo: 'Parcela', valor: 10000, vence: mes(-i) + '-05', pagoEm: mes(-i) + '-05' });
  parcelas.push({ tipo: 'Parcela', valor: 7000, vence: mes(0) + '-05', pagoEm: mes(0) + '-05' });
  parcelas.push({ tipo: 'Parcela', valor: 99999, vence: mes(-13) + '-05', pagoEm: mes(-13) + '-05' });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { clienteId: 'c1', nome: 'Cozinha', valor: 227999, status: 'instalacao', parcelas } });
  r = await pedido('GET', '/api/financeiro/resumo?mes=' + mes(0));
  const d0 = r.j && r.j.das;
  ok('RBT12 sugerido soma os 12 meses anteriores (sem o mês atual e sem o 13º)', r.s === 200 && d0.sugestaoRbt12 === 120000 && d0.rbt12 === 120000 && d0.base === 'recebimentos', r.t);
  ok('1ª faixa do Anexo II: 4,5% e DAS = 4,5% × faturamento do mês', perto(d0.aliquota, 0.045) && d0.faturamentoMes === 7000 && d0.das === 315, r.t);
  r = await pedido('POST', '/api/financeiro/config', { rbt12: 500000, mes: mes(0) });
  const d1 = r.j && r.j.das;
  ok('RBT12 informado (500 mil): alíquota efetiva (500000×10% − 13.860) ÷ 500000', r.s === 200 && d1.rbt12Informado && perto(d1.aliquota, (500000 * 0.1 - 13860) / 500000) && d1.das === Math.round(7000 * d1.aliquota * 100) / 100, r.t);
  ok('partilha do DAS com ICMS dentro do DAS', d1 && d1.partilha && perto(d1.partilha.icms, d1.aliquota * 0.32) && d1.partilha.icmsForaDoDas === false, r.t);
  r = await pedido('POST', '/api/financeiro/config', { anexo: 'III' });
  ok('Anexo III sem tabela: pede a alíquota à mão', r.s === 200 && r.j.das.das === null && /alíquota efetiva/.test(r.j.das.aviso), r.t);
  r = await pedido('POST', '/api/financeiro/config', { aliquotaManual: 0.06 });
  ok('Anexo III com alíquota informada', r.s === 200 && perto(r.j.das.aliquota, 0.06) && r.j.das.das === 420, r.t);
  r = await pedido('POST', '/api/financeiro/config', { anexo: 'II', rbt12: 5000000 });
  ok('acima de R$ 4,8 milhões: aviso, sem cálculo', r.s === 200 && r.j.das.das === null && /limite do Simples/.test(r.j.das.aviso), r.t);
  r = await pedido('POST', '/api/financeiro/config', { rbt12: null });
  ok('RBT12 em branco volta para a soma do sistema', r.s === 200 && r.j.das.rbt12 === 120000 && !r.j.das.rbt12Informado, r.t);

  r = await pedido('POST', '/api/financeiro/config', { precificacao: { margem: 0.25, comissao: 0.05, frete: 0 } });
  const q = r.j && r.j.precificacao;
  ok('preço por dentro: custo ÷ (1 − DAS − margem − comissão); mínimo sem a margem', r.s === 200 && q.disponivel && perto(q.fator, 1 / (1 - 0.045 - 0.3)) && perto(q.fatorMinimo, 1 / (1 - 0.045 - 0.05)) && q.fixos === 0 && q.fixosAuto === null, r.t);
  r = await pedido('POST', '/api/financeiro/config', { precificacao: { margem: 0.6, comissao: 0.3, frete: 0 } });
  ok('margem + comissão absurda é recusada', r.s === 422, r.t);
  // despesas fixas: contas "Despesa fixa" dos 3 meses antes (média dos meses que têm) ÷ faturamento médio (10 mil)
  await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'fx1', data: { descricao: 'Aluguel', categoria: 'fixa', valor: 800, vence: mes(-1) + '-10' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'fx2', data: { descricao: 'Energia', categoria: 'fixa', valor: 200, vence: mes(-1) + '-15' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'fx3', data: { descricao: 'Aluguel', categoria: 'fixa', valor: 1200, vence: mes(-2) + '-10' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'fx4', data: { descricao: 'Antiga', categoria: 'fixa', valor: 9999, vence: mes(-5) + '-10' } });
  r = await pedido('GET', '/api/financeiro/resumo');
  let q2 = r.j && r.j.precificacao;
  ok('despesas fixas automáticas: (1.000 + 1.200) ÷ 2 = 1.100 ÷ 10.000 = 11% e entram no fator', r.s === 200 && q2.despesasFixasMes === 1100 && q2.mesesDespesas === 2 && q2.faturamentoMedio === 10000 && perto(q2.fixosAuto, 0.11) && perto(q2.fixos, 0.11) && !q2.fixosInformado && perto(q2.fator, 1 / (1 - 0.045 - 0.11 - 0.3)), r.t);
  r = await pedido('POST', '/api/financeiro/config', { precificacao: { fixos: 0.08, rt: 0.1, valorHora: 45 } });
  q2 = r.j && r.j.precificacao;
  ok('despesas fixas informadas (8%), RT padrão e valor da hora gravados; margem e comissão ficam', r.s === 200 && perto(q2.fixos, 0.08) && q2.fixosInformado && perto(q2.fixosAuto, 0.11) && perto(q2.rt, 0.1) && q2.valorHora === 45 && perto(q2.margem, 0.25) && perto(q2.comissao, 0.05) && perto(q2.fator, 1 / (1 - 0.045 - 0.08 - 0.3)), r.t);
  r = await pedido('POST', '/api/financeiro/config', { precificacao: { fixos: null } });
  ok('despesas fixas em branco voltam para o cálculo automático', r.s === 200 && perto(r.j.precificacao.fixos, 0.11) && r.j.precificacao.valorHora === 45, r.t);
  for (const [x, nome] of [[{ rt: 0.6 }, 'RT acima de 50%'], [{ fixos: 0.7 }, 'despesas fixas acima de 60%'], [{ valorHora: -1 }, 'valor da hora negativo'], [{ rt: -0.1 }, 'RT negativa']]) {
    r = await pedido('POST', '/api/financeiro/config', { precificacao: x });
    ok(nome + ' é recusado', r.s === 422, r.t);
  }

  if (ipRede) {
    r = await pedido('GET', '/api/all', undefined, { host: ipRede, chave: '654321' });
    ok('celular da obra não recebe contas a pagar', r.s === 200 && Object.keys(r.j.cols.contasPagar || {}).length === 0 && !/Madeireira/.test(r.t), r.s);
    r = await pedido('GET', '/api/financeiro/resumo', undefined, { host: ipRede, chave: '654321' });
    ok('/api/financeiro proibido para o campo', r.s === 403, r.t);
    r = await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'x1', data: { descricao: 'x', valor: 1 } }, { host: ipRede, chave: '654321' });
    ok('campo não lança conta', r.s === 403, r.t);
    r = await pedido('GET', '/api/financeiro/resumo', undefined, { host: ipRede, chave: '123456' });
    ok('outro computador do escritório vê o DAS', r.s === 200, r.t);
  }
  console.log(falhas ? falhas + ' falha(s).\n' + log.slice(-1500) : 'Financeiro: tudo certo.');
  srv.kill(); await sleep(500);
  try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa a pasta temporária */ }
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e, log); srv.kill(); process.exit(1); });
