'use strict';
/*
 * Notas fiscais de compra (NF-e) e preço das matérias-primas.
 * Lê o XML da nota (importado à mão ou baixado da Receita), guarda os itens e,
 * quando um item já está ligado a uma matéria-prima, atualiza o preço dela.
 *
 * Preço unitário de um item = (valor dos produtos − desconto + frete + seguro + outras + IPI + ICMS-ST) ÷ quantidade ÷ fator
 * O fator converte a unidade da nota para a unidade do cadastro (ex.: rolo de 50 m de fita → fator 50 para preço por metro).
 */
const { ErroCobranca } = require('./cobranca-erro');

function desescapa(t) {
  return String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
}
// conteúdo do primeiro <nome>…</nome> (as tags da NF-e não têm prefixo)
function tag(xml, nome) {
  const m = new RegExp('<(?:\\w+:)?' + nome + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?' + nome + '>').exec(xml || '');
  return m ? m[1] : '';
}
const texto = (xml, nome) => desescapa(tag(xml, nome).trim());
const num = (xml, nome) => { const v = texto(xml, nome); return v ? Number(v) : 0; };

// NF-e (nfeProc ou NFe sozinha) → objeto da nota
function lerNFe(xml) {
  xml = String(xml || '');
  const inf = /<infNFe\b[^>]*Id="NFe(\d{44})"[^>]*>([\s\S]*?)<\/infNFe>/.exec(xml);
  if (!inf) throw new ErroCobranca('xml_invalido', 'Este arquivo não é o XML de uma NF-e.', 422);
  const corpo = inf[2];
  const ide = tag(corpo, 'ide'), emit = tag(corpo, 'emit'), dest = tag(corpo, 'dest'), total = tag(corpo, 'ICMSTot');
  const itens = [];
  const re = /<det\b[^>]*nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g;
  let m;
  while ((m = re.exec(corpo))) {
    const prod = tag(m[2], 'prod'), imp = tag(m[2], 'imposto');
    const q = num(prod, 'qCom');
    const extra = num(prod, 'vFrete') + num(prod, 'vSeg') + num(prod, 'vOutro') - num(prod, 'vDesc') + num(tag(imp, 'IPI'), 'vIPI') + num(tag(imp, 'ICMS'), 'vICMSST');
    const vProd = num(prod, 'vProd');
    itens.push({
      n: Number(m[1]),
      cProd: texto(prod, 'cProd'),
      xProd: texto(prod, 'xProd'),
      ncm: texto(prod, 'NCM'),
      uCom: texto(prod, 'uCom'),
      qCom: q,
      vUnCom: num(prod, 'vUnCom'),
      vProd: vProd,
      custo: Math.round((vProd + extra) * 100) / 100, // valor real pago pelo item
      materialId: null,
    });
  }
  if (!itens.length) throw new ErroCobranca('xml_invalido', 'A nota não tem itens.', 422);
  const autorizada = /<protNFe\b[\s\S]*?<cStat>100<\/cStat>/.test(xml);
  // duplicatas da cobrança (viram contas a pagar)
  const duplicatas = [];
  const reDup = /<dup>([\s\S]*?)<\/dup>/g;
  let d;
  while ((d = reDup.exec(tag(corpo, 'cobr')))) duplicatas.push({ nDup: texto(d[1], 'nDup'), dVenc: texto(d[1], 'dVenc'), vDup: num(d[1], 'vDup') });
  return {
    chave: inf[1],
    numero: texto(ide, 'nNF'),
    serie: texto(ide, 'serie'),
    emissao: (texto(ide, 'dhEmi') || texto(ide, 'dEmi')).slice(0, 10),
    emitente: { cnpj: texto(emit, 'CNPJ') || texto(emit, 'CPF'), nome: texto(emit, 'xNome'), fantasia: texto(emit, 'xFant') },
    destinatario: texto(dest, 'CNPJ') || texto(dest, 'CPF'),
    valor: num(total, 'vNF'),
    autorizada,
    duplicatas,
    itens,
  };
}

const r2 = (v) => Math.round(v * 10000) / 10000;
function precoDoItem(item, fator) {
  const f = Number(fator) > 0 ? Number(fator) : 1;
  return item.qCom > 0 ? r2(item.custo / item.qCom / f) : 0;
}

// procura o vínculo (fornecedor + código do produto) em todas as matérias-primas
function achaVinculo(materiais, cnpj, cProd) {
  for (const id of Object.keys(materiais)) {
    const v = (materiais[id].vinculos || []).find((x) => x.cnpj === cnpj && x.cProd === cProd);
    if (v) return { materialId: id, fator: v.fator || 1 };
  }
  return null;
}

// aplica o preço do item na matéria-prima, se esta nota for a mais recente para ela
function atualizaPreco(ctx, materialId, nota, item, fator) {
  const mat = ctx.db.cols.materiais[materialId];
  if (!mat) return;
  const preco = precoDoItem(item, fator);
  const hist = (mat.historico || []).filter((h) => !(h.notaId === nota.chave && h.item === item.n));
  hist.push({ data: nota.emissao, preco, notaId: nota.chave, item: item.n, fornecedor: nota.emitente.nome });
  hist.sort((a, b) => String(a.data).localeCompare(String(b.data)));
  const ultimo = hist[hist.length - 1];
  const patch = { historico: hist.slice(-40) };
  // vale a nota mais recente; um preço digitado à mão depois da última nota é mantido
  const manualMaisNovo = mat.precoOrigem === 'manual' && mat.precoEm && mat.precoEm > ultimo.data;
  if (!manualMaisNovo) {
    patch.preco = ultimo.preco;
    patch.precoEm = ultimo.data;
    patch.precoOrigem = 'nota';
    patch.fornecedor = ultimo.fornecedor;
  }
  ctx.aplicar('update', 'materiais', materialId, patch);
}

// nota cancelada pelo fornecedor: sai do histórico de preços e o preço volta para a nota anterior
function tirarPrecoDaNota(ctx, chave) {
  const nota = ctx.db.cols.notas[chave];
  const mats = new Set(((nota && nota.itens) || []).map((x) => x.materialId).filter(Boolean));
  for (const id of mats) {
    const mat = ctx.db.cols.materiais[id];
    if (!mat) continue;
    const hist = (mat.historico || []).filter((h) => h.notaId !== chave);
    if (hist.length === (mat.historico || []).length) continue;
    const patch = { historico: hist };
    if (mat.precoOrigem === 'nota') {
      const ultimo = hist[hist.length - 1];
      if (ultimo) Object.assign(patch, { preco: ultimo.preco, precoEm: ultimo.data, fornecedor: ultimo.fornecedor });
      else Object.assign(patch, { preco: null, precoEm: null, precoOrigem: null, fornecedor: null });
    }
    ctx.aplicar('update', 'materiais', id, patch);
  }
}

// grava a nota (id = chave). Itens com vínculo conhecido já atualizam o preço.
function guardarNota(ctx, nota, origem) {
  const ja = ctx.db.cols.notas[nota.chave];
  const materiais = ctx.db.cols.materiais;
  nota.itens.forEach((it, i) => {
    const anterior = ja && ja.itens && ja.itens[i];
    if (anterior && anterior.materialId) { it.materialId = anterior.materialId; it.fator = anterior.fator; return; }
    const v = achaVinculo(materiais, nota.emitente.cnpj, it.cProd);
    if (v) { it.materialId = v.materialId; it.fator = v.fator; }
  });
  const doc = Object.assign({}, nota, { origem: origem || 'xml', importadaEm: (ja && ja.importadaEm) || new Date().toISOString().slice(0, 10) });
  if (ja && ja.cancelada) doc.cancelada = true;
  ctx.aplicar('set', 'notas', nota.chave, doc);
  // nota cancelada não define preço
  if (!doc.cancelada) doc.itens.forEach((it) => { if (it.materialId) atualizaPreco(ctx, it.materialId, doc, it, it.fator); });
  if (ctx.db.cols.contasPagar && !doc.cancelada) require('./financeiro').contasDaNota(ctx, doc);
  return { chave: doc.chave, itens: doc.itens.length, vinculados: doc.itens.filter((x) => x.materialId).length };
}

// liga um item da nota a uma matéria-prima e lembra o vínculo para as próximas notas do mesmo fornecedor
function vincular(ctx, chave, n, materialId, fator) {
  const nota = ctx.db.cols.notas[chave];
  if (!nota) throw new ErroCobranca('nao_encontrado', 'Nota não encontrada.', 404);
  const itens = nota.itens.slice();
  const i = itens.findIndex((x) => x.n === n);
  if (i < 0) throw new ErroCobranca('nao_encontrado', 'Item não encontrado.', 404);
  const mat = ctx.db.cols.materiais[materialId];
  if (!mat) throw new ErroCobranca('nao_encontrado', 'Matéria-prima não encontrada.', 404);
  const f = Number(fator) > 0 ? Number(fator) : 1;
  itens[i] = Object.assign({}, itens[i], { materialId, fator: f });
  ctx.aplicar('update', 'notas', chave, { itens });
  const vinculos = (mat.vinculos || []).filter((v) => !(v.cnpj === nota.emitente.cnpj && v.cProd === itens[i].cProd));
  vinculos.push({ cnpj: nota.emitente.cnpj, cProd: itens[i].cProd, xProd: itens[i].xProd, fornecedor: nota.emitente.nome, fator: f });
  ctx.aplicar('update', 'materiais', materialId, { vinculos });
  if (!nota.cancelada) atualizaPreco(ctx, materialId, Object.assign({}, nota, { itens }), itens[i], f);
  // outras notas do mesmo fornecedor e produto, ainda sem vínculo
  for (const outra of Object.values(ctx.db.cols.notas)) {
    if (outra.chave === chave || outra.cancelada || outra.emitente.cnpj !== nota.emitente.cnpj) continue;
    let mudou = false;
    const its = outra.itens.map((x) => {
      if (x.cProd === itens[i].cProd && !x.materialId) { mudou = true; return Object.assign({}, x, { materialId, fator: f }); }
      return x;
    });
    if (mudou) {
      ctx.aplicar('update', 'notas', outra.chave, { itens: its });
      its.forEach((x) => { if (x.materialId === materialId && x.cProd === itens[i].cProd) atualizaPreco(ctx, materialId, outra, x, f); });
    }
  }
  return { ok: true, preco: precoDoItem(itens[i], f) };
}

module.exports = { lerNFe, guardarNota, vincular, tirarPrecoDaNota, precoDoItem, tag, texto, desescapa };
