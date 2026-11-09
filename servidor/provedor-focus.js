'use strict';
/*
 * Focus NFe (API v2) — https://doc.focusnfe.com.br
 *
 * Homologação https://homologacao.focusnfe.com.br, produção https://api.focusnfe.com.br. Autenticação HTTP Basic:
 * usuário = token do ambiente, senha vazia (um token para cada ambiente, no painel da Focus em Tokens).
 *  - emitir:      POST /v2/nfe?ref=REF (assíncrono: 202 "processando_autorizacao"; a mesma ref é recusada com 422
 *                 enquanto processa ou depois de autorizada — reenviar nunca gera nota nova)
 *  - consultar:   GET /v2/nfe/REF?completa=1 (status processando_autorizacao | autorizado | erro_autorizacao | cancelado)
 *  - cancelar:    DELETE /v2/nfe/REF {justificativa}            (síncrono)
 *  - CC-e:        POST /v2/nfe/REF/carta_correcao {correcao}    (síncrono)
 *  - inutilizar:  POST /v2/nfe/inutilizacao {cnpj, serie, numero_inicial, numero_final, justificativa}
 *  - importar:    POST /v2/nfe/importacao?ref=REF, corpo = XML autorizado de nota emitida em outro sistema (depois dá para
 *                 cancelar ou corrigir por aqui); a Focus confere só se o emitente é a empresa da conta
 *  - arquivos:    caminho_xml_nota_fiscal, caminho_danfe… vêm como "/arquivos/…" (somados ao endereço da API)
 *  - aviso:       a Focus chama o Klistocch (gatilho "nfe") quando a nota muda; o aviso só dispara uma consulta
 *                 (emissor.webhookFocus), autenticado por um segredo próprio no cabeçalho
 * O Klistocch manda número e série (a numeração é dele, como na emissão direta). A empresa e o certificado A1 são
 * cadastrados no painel da Focus.
 *
 * A CONFIRMAR EM HOMOLOGAÇÃO (a documentação não deixa claro): nome da lista de pagamento na NF-e (formas_pagamento,
 * como na NFC-e), campos das duplicatas e o status "denegado" (tratado se vier).
 */
const { ErroCobranca } = require('./cobranca-erro');
const { pedir, indisponivel } = require('./provedor-http');

const NOME = 'a Focus NFe';
const BASE = { 1: 'https://api.focusnfe.com.br', 2: 'https://homologacao.focusnfe.com.br' };
const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

// dados da nota (emissor.dadosNfe) → corpo da Focus
function corpoNfe(d) {
  const em = d.emitente, ee = em.endereco, de = d.destinatario, ed = de.endereco || {};
  // valor da nota: produtos − desconto + frete (rateados por item pelo emissor)
  const total = r2(d.itens.reduce((s, it) => s + r2(it.quantidade * it.valorUnitario) - (it.desconto || 0) + (it.frete || 0), 0));
  const c = {
    natureza_operacao: d.naturezaOperacao,
    data_emissao: d.emissao, data_entrada_saida: d.emissao,
    tipo_documento: 1, finalidade_emissao: 1, local_destino: d.destinoOperacao || 1, consumidor_final: d.consumidorFinal == null ? 1 : d.consumidorFinal,
    presenca_comprador: d.presenca == null ? 1 : d.presenca,
    numero: d.numero, serie: d.serie,
    cnpj_emitente: em.cnpj, inscricao_estadual_emitente: em.ie, nome_emitente: em.razaoSocial, nome_fantasia_emitente: em.fantasia || undefined,
    logradouro_emitente: ee.logradouro, numero_emitente: ee.numero || 'S/N', complemento_emitente: ee.complemento || undefined, bairro_emitente: ee.bairro,
    municipio_emitente: ee.municipio, uf_emitente: ee.uf, cep_emitente: ee.cep, telefone_emitente: ee.fone || undefined,
    regime_tributario_emitente: em.crt || 1,
    nome_destinatario: de.razaoSocial,
    logradouro_destinatario: ed.logradouro, numero_destinatario: ed.numero || 'S/N', complemento_destinatario: ed.complemento || undefined, bairro_destinatario: ed.bairro,
    municipio_destinatario: ed.municipio, codigo_municipio_destinatario: ed.codMunicipio || undefined, uf_destinatario: ed.uf, cep_destinatario: ed.cep || undefined,
    telefone_destinatario: ed.fone || undefined, email_destinatario: de.email || undefined,
    indicador_inscricao_estadual_destinatario: de.indIe || 9, inscricao_estadual_destinatario: de.indIe === 1 && de.ie ? String(de.ie).replace(/\D/g, '') : undefined,
    modalidade_frete: d.modalidadeFrete == null ? 9 : d.modalidadeFrete,
    informacoes_adicionais_contribuinte: d.informacoesComplementares || undefined,
    items: d.itens.map((it, i) => {
      const pis = it.pis || {}, cof = it.cofins || {};
      const item = {
        numero_item: i + 1, codigo_produto: it.codigo, descricao: it.descricao, cfop: it.cfop, codigo_ncm: it.ncm,
        unidade_comercial: it.unidade || 'UN', quantidade_comercial: it.quantidade, valor_unitario_comercial: it.valorUnitario, valor_bruto: r2(it.quantidade * it.valorUnitario),
        unidade_tributavel: it.unidade || 'UN', quantidade_tributavel: it.quantidade, valor_unitario_tributavel: it.valorUnitario, inclui_no_total: 1,
        icms_origem: (it.icms && it.icms.origem) || 0, icms_situacao_tributaria: (it.icms && it.icms.csosn) || '102',
        pis_situacao_tributaria: pis.cst, cofins_situacao_tributaria: cof.cst,
      };
      if (it.desconto) item.valor_desconto = r2(it.desconto);
      if (it.frete) item.valor_frete = r2(it.frete);
      // CSOSN 101: alíquota (%) e valor do crédito do Simples (pCredSN / vCredICMSSN)
      if (it.icms && it.icms.csosn === '101') { item.icms_aliquota_credito_simples = Math.round(it.icms.aliquotaCredito * 1e6) / 1e4; item.icms_valor_credito_simples = r2(it.icms.valorCredito); }
      // CST 49/99 (outras operações): grupo com base, alíquota e valor zerados, como na emissão direta
      if (pis.base != null) Object.assign(item, { pis_base_calculo: pis.base, pis_aliquota_porcentual: pis.aliquota, pis_valor: pis.valor });
      if (cof.base != null) Object.assign(item, { cofins_base_calculo: cof.base, cofins_aliquota_porcentual: cof.aliquota, cofins_valor: cof.valor });
      return item;
    }),
    formas_pagamento: [{ indicador_pagamento: d.parcelas && d.parcelas.length ? 1 : 0, forma_pagamento: d.meioPagamento || '01', valor_pagamento: d.meioPagamento === '90' ? 0 : total }],
  };
  if (de.cnpj) c.cnpj_destinatario = de.cnpj; else c.cpf_destinatario = de.cpf;
  if (d.parcelas && d.parcelas.length) {
    c.numero_fatura = '1'; c.valor_original_fatura = total; c.valor_desconto_fatura = 0; c.valor_liquido_fatura = total;
    c.duplicatas = d.parcelas.map((p) => ({ numero: String(p.numero).padStart(3, '0'), data_vencimento: p.vencimento, valor: p.valor }));
  }
  for (const k of Object.keys(c)) if (c[k] === undefined) delete c[k];
  return c;
}

const semNFe = (ch) => String(ch || '').replace(/^NFe/, '');
const mensagemErros = (j) => {
  if (!j) return '';
  const lista = Array.isArray(j.erros) ? j.erros.map((e) => (e.campo ? e.campo + ': ' : '') + (e.mensagem || '')).filter(Boolean) : [];
  return [j.mensagem, lista.join('; ')].filter(Boolean).join(' — ');
};

function criar(o) {
  const cred = o.cred || {};
  const teste = o.teste || null; // nos testes: um endereço só para os dois ambientes
  const base = (amb) => (teste ? String(teste).replace(/\/$/, '') : BASE[amb === 1 ? 1 : 2]);
  const token = (amb) => (amb === 1 ? cred.tokenProducao : cred.tokenHomologacao) || '';
  const auth = (amb) => ({ authorization: 'Basic ' + Buffer.from(token(amb) + ':').toString('base64') });
  async function api(amb, metodo, caminho, corpo, tempoMs, tipo) {
    if (!token(amb)) throw new ErroCobranca('credencial', 'Falta o token de ' + (amb === 1 ? 'produção' : 'homologação') + ' da Focus NFe em Configurações → Nota fiscal eletrônica.', 422);
    const r = await pedir({ url: base(amb) + caminho, metodo, cabecalhos: auth(amb), corpo, tipo, tempoMs: tempoMs || 60000, nome: NOME });
    if (r.status === 401 || r.status === 403 && !r.json) throw new ErroCobranca('credencial', 'A Focus NFe recusou o token de ' + (amb === 1 ? 'produção' : 'homologação') + '. Confira no painel da Focus (Tokens) e cole de novo.', 422);
    // 403 com corpo: o token vale, mas não para este pedido. O caso comum é o CNPJ do emitente não estar na conta do token.
    if (r.status === 403) {
      const m = mensagemErros(r.json);
      throw new ErroCobranca('credencial', /emitente|cnpj/i.test(m)
        ? 'A Focus NFe não autorizou o CNPJ do emitente com este token: o CNPJ em Configurações → Nota fiscal eletrônica precisa ser o da empresa cadastrada na conta da Focus (ou o token é de outra empresa). Resposta da Focus: ' + m
        : 'A Focus NFe recusou o acesso: ' + (m || 'permissão negada') + '.', 422);
    }
    if (r.status === 429) throw new ErroCobranca('limite', 'A Focus NFe pediu para esperar (muitos pedidos). Tente de novo em um minuto.', 503);
    if (r.status >= 500) throw indisponivel('A Focus NFe', r);
    return r;
  }
  const arquivo = async (amb, caminho) => {
    if (!caminho) return null;
    const url = /^https?:\/\//.test(caminho) ? caminho : base(amb) + caminho;
    const r = await pedir({ url, cabecalhos: Object.assign(auth(amb), { accept: '*/*' }), tempoMs: 60000, nome: NOME });
    return r.status === 200 ? r.buffer : null;
  };
  // resposta da consulta → resultado do Klistocch
  function interpretar(j) {
    const st = String(j.status || '');
    const res = { chave: semNFe(j.chave_nfe), numero: j.numero ? Number(j.numero) : undefined, serie: j.serie ? Number(j.serie) : undefined,
      protocolo: j.protocolo || (j.protocolo_nota_fiscal && j.protocolo_nota_fiscal.numero_protocolo) || '', cStat: j.status_sefaz || '', xMotivo: j.mensagem_sefaz || mensagemErros(j),
      arquivos: { xml: j.caminho_xml_nota_fiscal, pdf: j.caminho_danfe, cancelamento: j.caminho_xml_cancelamento } };
    if (st === 'autorizado') res.estado = 'autorizada';
    else if (st === 'cancelado') res.estado = 'cancelada';
    else if (st === 'denegado') res.estado = 'denegada';
    else if (st === 'erro_autorizacao') res.estado = 'rejeitada';
    else res.estado = 'processando';
    return res;
  }
  async function consultarRef(ref, amb) {
    const r = await api(amb, 'GET', '/v2/nfe/' + encodeURIComponent(ref) + '?completa=1');
    if (r.status === 404) return { estado: 'nao_encontrada' };
    if (r.status !== 200 || !r.json) throw new ErroCobranca('resposta', 'Resposta inesperada da Focus NFe (' + r.status + ').', 502);
    return interpretar(r.json);
  }
  const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const ultimo = {}; // ref → caminhos dos arquivos da última consulta

  return {
    nome: 'focus',
    corpoNfe,
    async emitir({ ref, dados, ambiente }) {
      const r = await api(ambiente, 'POST', '/v2/nfe?ref=' + encodeURIComponent(ref), corpoNfe(dados));
      if (r.status === 422 && r.json && r.json.codigo === 'already_processed') return { estado: 'duplicada' };
      if (r.status === 422 && r.json && r.json.codigo === 'pending_operation') return { estado: 'processando' };
      if (r.status >= 400) {
        throw Object.assign(new ErroCobranca('provedor', 'A Focus NFe recusou a nota: ' + (mensagemErros(r.json) || r.texto.slice(0, 200)), 422), { recusada: true });
      }
      if (r.json && r.json.status && r.json.status !== 'processando_autorizacao') { const x = interpretar(r.json); ultimo[ref] = x.arquivos; return x; }
      // assíncrono: espera um pouco a SEFAZ (normalmente segundos); depois o acompanhamento continua sozinho
      for (const ms of [1500, 2500, 4000, 6000]) {
        await espera(o.esperaMs != null ? o.esperaMs : ms);
        const c = await consultarRef(ref, ambiente).catch(() => null);
        if (c && c.estado !== 'processando' && c.estado !== 'nao_encontrada') { ultimo[ref] = c.arquivos; return c; }
      }
      return { estado: 'processando' };
    },
    // nota autorizada emitida em outro sistema: a Focus passa a conhecê-la pela referência (400/422 "já importada": vale o que ela tem)
    async importar({ ref, xml, ambiente }) {
      const r = await api(ambiente, 'POST', '/v2/nfe/importacao?ref=' + encodeURIComponent(ref), Buffer.from(String(xml), 'utf8'), 60000, 'application/xml');
      if (r.status >= 400) {
        const c = await consultarRef(ref, ambiente).catch(() => null);
        if (c && c.estado !== 'nao_encontrada' && c.estado !== 'processando') { ultimo[ref] = c.arquivos; return c; }
        throw new ErroCobranca('provedor', 'A Focus NFe recusou a importação: ' + (mensagemErros(r.json) || r.texto.slice(0, 200) || r.status), 422);
      }
      const c = r.json && r.json.status ? interpretar(r.json) : await consultarRef(ref, ambiente);
      if (c.arquivos) ultimo[ref] = c.arquivos;
      return c;
    },
    async consultar({ ref, ambiente }) { const c = await consultarRef(ref, ambiente); if (c.arquivos) ultimo[ref] = c.arquivos; return c; },
    async baixarXml(nota) {
      let cam = ultimo[nota.id] && ultimo[nota.id].xml;
      if (!cam) { const c = await consultarRef(nota.id, nota.ambiente); cam = c.arquivos && c.arquivos.xml; }
      const b = await arquivo(nota.ambiente, cam);
      return b ? b.toString('utf8') : '';
    },
    async baixarPdf(nota) {
      let cam = ultimo[nota.id] && ultimo[nota.id].pdf;
      if (!cam) { const c = await consultarRef(nota.id, nota.ambiente); cam = c.arquivos && c.arquivos.pdf; }
      return arquivo(nota.ambiente, cam);
    },
    async cancelar({ ref, ambiente, justificativa }) {
      const r = await api(ambiente, 'DELETE', '/v2/nfe/' + encodeURIComponent(ref), { justificativa });
      const j = r.json || {};
      if (r.status === 200 && j.status === 'cancelado') {
        const x = await arquivo(ambiente, j.caminho_xml_cancelamento).catch(() => null);
        return { protocolo: j.protocolo || '', cStat: j.status_sefaz || '135', xMotivo: j.mensagem_sefaz || '', xml: x ? x.toString('utf8') : '' };
      }
      throw Object.assign(new ErroCobranca('sefaz', 'A SEFAZ recusou o cancelamento: ' + ([j.status_sefaz, j.mensagem_sefaz].filter(Boolean).join(' ') || mensagemErros(j) || r.status), 422), { cStat: j.status_sefaz });
    },
    async cartaCorrecao({ ref, ambiente, correcao }) {
      const r = await api(ambiente, 'POST', '/v2/nfe/' + encodeURIComponent(ref) + '/carta_correcao', { correcao });
      const j = r.json || {};
      if (r.status === 200 && j.status === 'autorizado') {
        const x = await arquivo(ambiente, j.caminho_xml_carta_correcao).catch(() => null);
        return { protocolo: j.protocolo || '', cStat: j.status_sefaz || '135', xMotivo: j.mensagem_sefaz || '', xml: x ? x.toString('utf8') : '' };
      }
      throw Object.assign(new ErroCobranca('sefaz', 'A SEFAZ recusou a carta de correção: ' + ([j.status_sefaz, j.mensagem_sefaz].filter(Boolean).join(' ') || mensagemErros(j) || r.status), 422), { cStat: j.status_sefaz });
    },
    async inutilizar({ cnpj, serie, de, ate, justificativa, ambiente }) {
      const r = await api(ambiente, 'POST', '/v2/nfe/inutilizacao', { cnpj, serie: String(serie), numero_inicial: String(de), numero_final: String(ate), justificativa });
      const j = r.json || {};
      if (r.status === 200 && j.status === 'autorizado') {
        const x = await arquivo(ambiente, j.caminho_xml).catch(() => null);
        return { protocolo: j.protocolo_sefaz || '', cStat: j.status_sefaz || '102', xMotivo: j.mensagem_sefaz || '', xml: x ? x.toString('utf8') : '' };
      }
      throw new ErroCobranca('sefaz', 'A SEFAZ recusou a inutilização: ' + ([j.status_sefaz, j.mensagem_sefaz].filter(Boolean).join(' ') || mensagemErros(j) || r.status), 422);
    },
    // o token vale se a Focus responde "não encontrada" para uma referência que não existe
    async testar({ ambiente }) {
      const r = await api(ambiente, 'GET', '/v2/nfe/klistocch-teste-de-conexao');
      if (r.status === 404 || r.status === 200) return { ok: true, mensagem: 'Focus NFe aceitou o token' };
      return { ok: false, mensagem: 'Focus NFe respondeu ' + r.status + (r.json ? ': ' + mensagemErros(r.json) : '') };
    },
  };
}

module.exports = { criar, corpoNfe, BASE };
