'use strict';
/*
 * Recorte por perfil (docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md §6, §13.6 e §13.10 item 7).
 * O servidor manda a cada sessão só o que o perfil lê, em /api/all, /api/changes (operação por operação) e /api/export.
 * Puro: recebe as coleções por uma função (cols()) e as permissões como Set (acesso.js PERMISSOES).
 *
 * Para cada coleção, a regra devolve, dadas as permissões: true (vê tudo como está), false (não vê a coleção) ou uma
 * função doc → doc recortado | null (não vê este documento). Coleção sem regra: ninguém vê (nasce fechada e o teste tools/teste-colecoes.js falha).
 * Toda coleção de COLS do servidor tem regra escrita aqui, mesmo que seja true; as da fase 2 já ficam com a regra pronta.
 */
const { semDinheiro } = require('./custo-previsto');
const sem = (d, campos) => { const o = Object.assign({}, d); for (const k of campos) delete o[k]; return o; };
const CAMPOS_RECEBER = ['parcelas', 'cobranca']; // do projeto: plano de pagamento e boletos (fin.receber)
// do projeto: custo e margem (proj.custo, D28). `custo` guarda os itens do SketchUp/OpenCutList, preços, multiplicador
// (margem) e total; os outros nomes ficam reservados para não vazarem se uma tela futura gravá-los à parte.
const CAMPOS_CUSTO = ['custo', 'custoTotal', 'margem', 'precoSugerido'];
// nota de compra sem o custo de cada item (quem vê o financeiro, mas não o custo do projeto)
function notaSemCusto(d) {
  if (!Array.isArray(d.itens)) return d;
  const o = Object.assign({}, d);
  o.itens = d.itens.map((it) => (it && typeof it === 'object' ? sem(it, ['custo']) : it));
  return o;
}
// nota de compra sem preço nem custo (quem não vê o financeiro nem o custo do projeto)
function notaSemPreco(d) {
  const o = sem(d, ['valor', 'duplicatas']);
  if (Array.isArray(d.itens)) o.itens = d.itens.map((it) => (it && typeof it === 'object' ? sem(it, ['vUnCom', 'vProd', 'custo', 'valor', 'preco']) : it));
  return o;
}

// modulo: (nome) => bool (modulos.js). Sem o módulo "atendente", os pedidos de orçamento e as aprovações da atendente
// não vão para a tela (ficam guardados no servidor e voltam quando o módulo for ligado).
function criar(cols, modulo) {
  const atendente = () => !modulo || modulo('atendente');
  const REGRAS = {
    // já era assim (todos os perfis do escritório veem); ficou escrito em 28/12/2026 para a decisão ser visível.
    // Se é para restringir alguma, quem decide é o Felipe.
    clientes: () => true,
    ocorrencias: () => true,
    config: () => true,
    materiais: () => true,
    notasFiscais: () => true,
    compromissos: () => true,
    // chave de operação → resposta guardada: nunca sai do servidor
    chavesOp: () => false,
    // até qual novidade do sistema cada pessoa já viu: só o servidor usa
    novidadesVistas: () => false,
    contasPagar: (p) => p.has('fin.ver'),
    // D28: o custo de cada item só para proj.custo; fin.ver sem ele vê valor e duplicatas, sem o custo
    notas: (p) => p.has('proj.custo') || (p.has('fin.ver') ? notaSemCusto : notaSemPreco),
    // sem fin.receber: sem plano de pagamento e boletos; sem proj.custo (D28): sem custo e margem
    projetos: (p) => {
      const tira = [].concat(p.has('fin.receber') ? [] : CAMPOS_RECEBER, p.has('proj.custo') ? [] : CAMPOS_CUSTO);
      return !tira.length || ((d) => sem(d, tira));
    },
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
    // WhatsApp: quem escreveu e o resumo de cada conversa, só para quem atende
    contatosWhatsapp: (p) => p.has('whatsapp.atender'),
    conversas: (p) => p.has('whatsapp.atender'),
    solicitacoes: (p) => atendente() && (p.has('whatsapp.atender') || p.has('whatsapp.aprovar')),
    aprovacoes: (p) => atendente() && p.has('whatsapp.aprovar'),
    // o .axarq do Axiordos por projeto (axiordos.js): quem vê o projeto vê as versões do desenho; não há dinheiro, só nome e
    // data. O celular da obra não recebe (colsCampo, e o campo não entra em /api/changes).
    axiordosProjetos: () => true,
    // o previsto do custo (custo-previsto.js): quem tem proj.custo vê tudo; os outros, só a lista sem dinheiro
    custosPrevistos: (p) => p.has('proj.custo') || semDinheiro,
    // o pedido de aprovação do cliente (aceite.js): quem é do escritório vê (nome e telefone das pessoas, texto do cliente,
    // valor do projeto); o celular da obra não recebe a coleção
    aceitesCliente: () => true,
    // a ficha de medição (medicao.js): o escritório vê; não há dinheiro na ficha. O celular da obra não recebe a coleção
    // (colsCampo em server.js), e a regra fica escrita aqui para a decisão ser visível e testada.
    medicoes: () => true,
  };
  // coleção sem regra própria (inclusive nomes herdados, como constructor e toString) não é vista por ninguém
  const regraVista = (perms, coll) => (Object.prototype.hasOwnProperty.call(REGRAS, coll) ? REGRAS[coll](perms) : false);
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
  return { vista, vistaCols, opVista, colVisivel, regraVista, sem, CAMPOS_RECEBER, CAMPOS_CUSTO, notaSemPreco, notaSemCusto, REGRAS };
}

module.exports = { criar, sem, notaSemPreco, notaSemCusto, CAMPOS_RECEBER, CAMPOS_CUSTO };
