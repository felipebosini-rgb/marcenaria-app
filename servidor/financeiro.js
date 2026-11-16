'use strict';
/*
 * Financeiro do escritório: contas a pagar (das notas de compra e lançadas à mão), DAS estimado do Simples Nacional
 * e os parâmetros do preço sugerido do móvel (preço por dentro: DAS, despesas fixas, RT, comissão, frete e margem). O fluxo de caixa é montado na tela, com as parcelas
 * dos projetos (a receber) e as contas a pagar.
 *
 * Valores do Simples: Anexo II (indústria) do pacote fiscal. Anexos I e III não têm tabela aqui: com eles, a alíquota
 * efetiva é digitada à mão. Tudo é estimativa: quem apura o DAS é o contador.
 */
const emissor = require('./emissor');

const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const dia = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function somaDias(iso, n) { const p = String(iso).split('-').map(Number); return dia(new Date(p[0], p[1] - 1, p[2] + n)); }
const idConta = (chave, i) => 'nf' + chave + '-' + i;

/*
 * Contas a pagar a partir das duplicatas (cobr/dup) de uma nota de compra. Sem duplicatas: uma conta no valor total
 * vencendo 28 dias depois da emissão, marcada "confirmar vencimento". Não mexe em conta que já existe (nem na já paga).
 */
function contasDaNota(ctx, nota) {
  if (!nota || nota.resumo || !nota.chave || !(nota.valor > 0)) return 0;
  const col = ctx.db.cols.contasPagar;
  if (!col) return 0;
  const forn = (nota.emitente && (nota.emitente.fantasia || nota.emitente.nome)) || '';
  const desc = 'NF ' + (nota.numero || '') + (forn ? ' · ' + forn : '');
  const dups = (nota.duplicatas || []).filter((d) => d.vDup > 0 && /^\d{4}-\d{2}-\d{2}$/.test(d.dVenc));
  const lista = dups.length
    ? dups.map((d, i) => ({ i: i + 1, valor: r2(d.vDup), vence: d.dVenc, parcela: d.nDup || String(i + 1).padStart(3, '0'), confirmar: false }))
    : [{ i: 1, valor: r2(nota.valor), vence: somaDias(nota.emissao || dia(new Date()), 28), parcela: '', confirmar: true }];
  let n = 0;
  for (const x of lista) {
    const id = idConta(nota.chave, x.i);
    if (col[id]) continue;
    ctx.aplicar('set', 'contasPagar', id, {
      descricao: desc + (lista.length > 1 ? ' · parcela ' + x.i + '/' + lista.length : ''), fornecedor: forn, valor: x.valor, vence: x.vence, pagoEm: null,
      origem: 'nota', notaChave: nota.chave, categoria: 'material', confirmarVencimento: x.confirmar, criadoEm: dia(new Date()),
    });
    n++;
  }
  return n;
}

// nota cancelada pelo fornecedor: as contas ainda não pagas saem
function cancelarContasDaNota(ctx, chave) {
  const col = ctx.db.cols.contasPagar || {};
  for (const id of Object.keys(col)) if (col[id].notaChave === chave && !col[id].pagoEm) ctx.aplicar('delete', 'contasPagar', id);
}

// ---------- faturamento ----------
const mesDe = (iso) => String(iso || '').slice(0, 7);
function mesesAntes(mes, n) { const [a, m] = mes.split('-').map(Number); const d = new Date(a, m - 1 - n, 1); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }

// faturamento por mês: NF-e autorizadas (se a marcenaria já emite) ou, sem notas, as parcelas recebidas
function faturamento(db) {
  const porNota = {}, porRecebido = {};
  for (const n of Object.values(db.cols.notasFiscais || {})) {
    if (n.status !== 'autorizada' || n.ambiente !== 1) continue;
    const m = mesDe(n.emitidaEm); porNota[m] = r2((porNota[m] || 0) + (Number(n.valor) || 0));
  }
  for (const p of Object.values(db.cols.projetos || {})) {
    for (const x of p.parcelas || []) if (x && x.pagoEm) { const m = mesDe(x.pagoEm); porRecebido[m] = r2((porRecebido[m] || 0) + (Number(x.valor) || 0)); }
  }
  const temNota = Object.keys(porNota).length > 0;
  return { base: temNota ? 'notas' : 'recebimentos', porMes: temNota ? porNota : porRecebido };
}

// DAS estimado do mês (AAAA-MM)
function das(ctx, mes) {
  const F = ctx.fiscal;
  const f = emissor.config(ctx.cfg);
  const fat = faturamento(ctx.db);
  let sugestao = 0;
  for (let i = 1; i <= 12; i++) sugestao += fat.porMes[mesesAntes(mes, i)] || 0;
  sugestao = r2(sugestao);
  const rbt12 = f.rbt12 != null ? Number(f.rbt12) : sugestao;
  const anexo = f.anexo || 'II';
  const faturamentoMes = r2(fat.porMes[mes] || 0);
  const r = { mes, anexo, rbt12, rbt12Informado: f.rbt12 != null, sugestaoRbt12: sugestao, base: fat.base, faturamentoMes, aliquota: null, partilha: null, das: null, aviso: '' };
  if (anexo !== 'II') {
    if (f.aliquotaManual == null) { r.aviso = 'Para o Anexo ' + anexo + ' o Klistocch não tem a tabela: informe a alíquota efetiva que o contador passar.'; return r; }
    r.aliquota = Number(f.aliquotaManual);
  } else if (rbt12 > 4800000) {
    r.aviso = 'A receita dos últimos 12 meses passa do limite do Simples Nacional (R$ 4,8 milhões). Fale com o contador.';
    return r;
  } else if (!F) {
    r.aviso = 'A parte fiscal não carregou neste computador.';
    return r;
  } else {
    // sem receita nos 12 meses (empresa nova): primeira faixa
    const base = rbt12 > 0 ? rbt12 : 1;
    const p = F.partilhaDas(base);
    r.aliquota = p.efetiva;
    r.partilha = { irpj: p.irpj, csll: p.csll, cofins: p.cofins, pis: p.pis, cpp: p.cpp, ipi: p.ipi, icms: p.icms, icmsForaDoDas: p.icmsForaDoDas };
    if (p.icmsForaDoDas) r.aviso = 'Acima do sublimite de R$ 3,6 milhões o ICMS sai do DAS e é pago à parte. Fale com o contador.';
  }
  r.das = r2(r.aliquota * faturamentoMes);
  return r;
}

// despesas fixas do mês: média das contas a pagar "Despesa fixa" dos 3 meses antes deste (pelo vencimento),
// contando só os meses que têm alguma; sem nenhuma nesses meses, as deste mês
function despesasFixas(db, mes) {
  const por = {};
  for (const c of Object.values(db.cols.contasPagar || {})) {
    if (!c || c.categoria !== 'fixa') continue;
    const m = mesDe(c.vence); if (!m) continue;
    por[m] = r2((por[m] || 0) + (Number(c.valor) || 0));
  }
  const ant = [1, 2, 3].map((i) => por[mesesAntes(mes, i)] || 0).filter((v) => v > 0);
  if (ant.length) return { mes: r2(ant.reduce((t, v) => t + v, 0) / ant.length), meses: ant.length };
  return { mes: por[mes] || 0, meses: por[mes] ? 1 : 0 };
}

// faturamento médio do mês: média dos 12 meses antes deste, só dos meses com faturamento (empresa nova não puxa para baixo)
function faturamentoMedio(db, mes) {
  const fat = faturamento(db);
  const v = []; for (let i = 1; i <= 12; i++) { const x = fat.porMes[mesesAntes(mes, i)] || 0; if (x > 0) v.push(x); }
  return { mes: v.length ? r2(v.reduce((t, x) => t + x, 0) / v.length) : 0, meses: v.length, base: fat.base };
}

/*
 * Parâmetros do preço sugerido do móvel ("preço por dentro"): cada porcentagem sai do preço de venda.
 *   preço = custo ÷ (1 − (DAS + despesas fixas + RT + comissão + frete + margem))
 * O DAS é a alíquota efetiva do Simples (o imposto é pago sobre o preço). As despesas fixas entram como porcentagem
 * do faturamento: despesas fixas do mês ÷ faturamento médio do mês (ou a porcentagem que a empresa informar).
 * A RT do arquiteto é de cada projeto (aqui só o padrão). fator e fatorMinimo são sem RT.
 */
function precificacao(ctx) {
  const F = ctx.fiscal;
  const f = emissor.config(ctx.cfg);
  const pr = Object.assign({ margem: 0.2, comissao: 0, frete: 0, rt: 0, fixos: null, valorHora: null }, f.precificacao || {});
  const mes = dia(new Date()).slice(0, 7);
  const df = despesasFixas(ctx.db, mes), fm = faturamentoMedio(ctx.db, mes);
  const fixosAuto = df.mes > 0 && fm.mes > 0 ? Math.round(df.mes / fm.mes * 10000) / 10000 : null;
  const fixos = pr.fixos != null ? Number(pr.fixos) : (fixosAuto != null && fixosAuto < 0.6 ? fixosAuto : 0);
  const base = { margem: pr.margem, comissao: pr.comissao, frete: pr.frete, rt: pr.rt, valorHora: pr.valorHora,
    fixos, fixosInformado: pr.fixos != null, fixosAuto, despesasFixasMes: df.mes, mesesDespesas: df.meses, faturamentoMedio: fm.mes, mesesFaturamento: fm.meses, baseFaturamento: fm.base };
  if (pr.fixos == null && fixosAuto != null && fixosAuto >= 0.6) base.avisoFixos = 'As despesas fixas passam de 60% do faturamento médio: confira as contas "Despesa fixa" ou informe a porcentagem.';
  const d = das(ctx, mes);
  if (!F || d.aliquota == null) return Object.assign({ disponivel: false, aviso: d.aviso || 'Sem a alíquota do Simples.' }, base);
  let aliquotaDas = d.aliquota;
  if (d.partilha && d.partilha.icmsForaDoDas) aliquotaDas -= d.partilha.icms; // acima do sublimite o ICMS é pago à parte (fica fora daqui)
  aliquotaDas = Math.round(aliquotaDas * 1e6) / 1e6;
  const semLucro = aliquotaDas + fixos + pr.comissao + pr.frete;
  const soma = semLucro + pr.margem;
  if (soma >= 0.95) return Object.assign({ disponivel: false, aviso: 'DAS, despesas fixas, comissão, frete e margem passam de 95% do preço. Baixe a margem ou as despesas.', aliquotaDas }, base);
  return Object.assign({ disponivel: true, fator: 1 / (1 - soma), fatorMinimo: 1 / (1 - semLucro), aliquotaDas, rbt12: d.rbt12, anexo: d.anexo }, base);
}

module.exports = { contasDaNota, cancelarContasDaNota, faturamento, das, precificacao, despesasFixas, faturamentoMedio, somaDias };
