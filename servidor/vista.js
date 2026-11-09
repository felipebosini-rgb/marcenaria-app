'use strict';
/*
 * Recorte por perfil (docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md §6, §13.6 e §13.10 item 7).
 * O servidor manda a cada sessão só o que o perfil lê, em /api/all, /api/changes (operação por operação) e /api/export.
 * Puro: recebe as coleções por uma função (cols()) e as permissões como Set (acesso.js PERMISSOES).
 *
 * Para cada coleção, a regra devolve, dadas as permissões: true (vê tudo como está), false (não vê a coleção) ou uma
 * função doc → doc recortado | null (não vê este documento). Coleção sem regra: vê tudo.
 * Hoje valem contasPagar, notas, projetos e chavesOp; as coleções da fase 2 já ficam com a regra pronta.
 */
const sem = (d, campos) => { const o = Object.assign({}, d); for (const k of campos) delete o[k]; return o; };
const CAMPOS_RECEBER = ['parcelas', 'cobranca']; // do projeto: plano de pagamento e boletos (fin.receber)
// nota de compra sem preço nem custo (quem não vê o financeiro nem o custo do projeto)
function notaSemPreco(d) {
  const o = sem(d, ['valor', 'duplicatas']);
  if (Array.isArray(d.itens)) o.itens = d.itens.map((it) => (it && typeof it === 'object' ? sem(it, ['vUnCom', 'vProd', 'custo', 'valor', 'preco']) : it));
  return o;
}

function criar(cols) {
  const REGRAS = {
    // chave de operação → resposta guardada: nunca sai do servidor
    chavesOp: () => false,
    contasPagar: (p) => p.has('fin.ver'),
    notas: (p) => p.has('fin.ver') || p.has('proj.custo') || notaSemPreco,
    projetos: (p) => p.has('fin.receber') || ((d) => sem(d, CAMPOS_RECEBER)),
    // fase 2: sem fin.ver, títulos só a receber e sem observação; contas só para escolher onde entrou o dinheiro
    titulos: (p) => p.has('fin.ver') || (p.has('fin.receber') && ((d) => (d.tipo === 'receber' ? sem(d, ['obs', 'observacao']) : null))),
    movimentos: (p) => p.has('fin.ver') || (p.has('fin.receber') && ((d) => {
      if (d.tipo === 'pagamento' || d.tipo === 'transferencia') return null;
      const t = d.tituloId ? ((cols() || {}).titulos || {})[d.tituloId] : null;
      return !d.tituloId || (t && t.tipo === 'receber') ? sem(d, ['obs', 'observacao']) : null;
    })),
    contasFin: (p) => p.has('fin.ver') || (p.has('fin.receber') && ((d) => { const o = { nome: d.nome, tipo: d.tipo }; if (d.id != null) o.id = d.id; if (d.v != null) o.v = d.v; return o; })),
    extratos: (p) => p.has('fin.ver'),
    fechamentos: (p) => p.has('fin.ver'),
    fornecedores: (p) => p.has('fin.ver'),
    recorrencias: (p) => p.has('fin.ver'),
  };
  const regraVista = (perms, coll) => { const r = REGRAS[coll]; return r ? r(perms) : true; };
  const colVisivel = (perms, coll) => regraVista(perms, coll) !== false;
  // o documento como este perfil o vê, ou null (não vê)
  function vista(perms, coll, doc) {
    const r = regraVista(perms, coll);
    if (r === false) return null;
    if (r === true || doc == null || typeof doc !== 'object') return doc;
    return r(doc);
  }
  // todas as coleções recortadas (as que o perfil vê inteiras vão como estão, sem cópia)
  function vistaCols(perms, todas) {
    const r = {};
    for (const c of Object.keys(todas)) {
      const regra = regraVista(perms, c);
      if (regra === false) continue;
      if (regra === true) { r[c] = todas[c]; continue; }
      const o = {};
      for (const id of Object.keys(todas[c])) { const d = regra(todas[c][id]); if (d != null) o[id] = d; }
      r[c] = o;
    }
    return r;
  }
  // uma operação do log ({seq, coll, id, doc}) como este perfil a vê: null = omitida (coleção que não vê); documento que
  // deixou de ser visível vai com doc null (a tela apaga)
  function opVista(perms, o) {
    if (!colVisivel(perms, o.coll)) return null;
    if (o.doc == null) return o;
    const d = vista(perms, o.coll, o.doc);
    return d === o.doc ? o : { seq: o.seq, coll: o.coll, id: o.id, doc: d == null ? null : d };
  }
  return { vista, vistaCols, opVista, colVisivel, regraVista, sem, CAMPOS_RECEBER, notaSemPreco, REGRAS };
}

module.exports = { criar, sem, notaSemPreco, CAMPOS_RECEBER };
