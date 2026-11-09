'use strict';
/*
 * Nuvem Fiscal — https://dev.nuvemfiscal.com.br
 *
 * Token OAuth2 (client_credentials) em https://auth.nuvemfiscal.com.br/oauth/token, escopo "empresa nfe", válido por
 * 30 dias. API: sandbox https://api.sandbox.nuvemfiscal.com.br, produção https://api.nuvemfiscal.com.br. As credenciais
 * são de um ambiente só (sandbox OU produção), escolhido ao criá-las no console da Nuvem Fiscal.
 *  - emitir:     POST /nfe {ambiente, referencia, infNFe} — o corpo espelha o XML (mesmos nomes do Manual do
 *                Contribuinte); pode voltar já com o resultado ou "pendente" (consulta depois)
 *  - consultar:  GET /nfe/{id}, ou GET /nfe?cpf_cnpj&ambiente&referencia quando ainda não se sabe o id
 *  - arquivos:   GET /nfe/{id}/xml (nfeProc) e /nfe/{id}/pdf
 *  - cancelar:   POST /nfe/{id}/cancelamento {justificativa}; CC-e: POST /nfe/{id}/carta-correcao {correcao}
 *  - inutilizar: POST /nfe/inutilizacoes {ambiente, cnpj, ano, serie, numero_inicial, numero_final, justificativa}
 * O número (nNF) é do Klistocch. O infNFe sai do mesmo gerador de XML da emissão direta (conferido contra o XSD da
 * SEFAZ nos testes) e é convertido para JSON: números onde o leiaute é numérico, texto nos códigos (CFOP, NCM, CST).
 * A empresa e o certificado A1 são cadastrados no console da Nuvem Fiscal.
 *
 * A CONFIRMAR EM HOMOLOGAÇÃO: formato do corpo de erro e o que acontece ao repetir a mesma "referencia".
 */
const { ErroCobranca } = require('./cobranca-erro');
const { pedir, indisponivel } = require('./provedor-http');

const NOME = 'a Nuvem Fiscal';
const API = { 1: 'https://api.nuvemfiscal.com.br', 2: 'https://api.sandbox.nuvemfiscal.com.br' };
const AUTH = 'https://auth.nuvemfiscal.com.br/oauth/token';

// ---------- XML da NF-e → infNFe em JSON ----------
// campos inteiros do leiaute (os demais com número são texto: códigos, CEP, CNPJ, CFOP, NCM, CST, CSOSN, tPag…)
const INTEIROS = new Set(['cUF', 'mod', 'serie', 'nNF', 'tpNF', 'idDest', 'tpImp', 'tpEmis', 'cDV', 'tpAmb', 'finNFe', 'indFinal', 'indPres', 'indIntermed',
  'procEmi', 'CRT', 'indIEDest', 'nItem', 'indTot', 'orig', 'modFrete', 'indPag', 'modBC', 'modBCST', 'indEscala', 'indSomaPISST', 'indSomaCOFINSST', 'tpIntegra', 'indISS', 'indProc']);
// listas (podem repetir no XML)
const LISTAS = new Set(['det', 'detPag', 'dup', 'NFref', 'autXML', 'obsCont', 'obsFisco', 'procRef', 'vol', 'reboque', 'lacres', 'DI', 'adi', 'detExport', 'rastro', 'med', 'arma']);
// valores e quantidades: vProd, vNF, qCom, pPIS…
const DECIMAL = /^(v|q|p)[A-Z]/;
const desescapa = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
function valor(nome, texto) {
  if (INTEIROS.has(nome) && /^-?\d+$/.test(texto)) return Number(texto);
  if (DECIMAL.test(nome) && /^-?\d+(\.\d+)?$/.test(texto)) return Number(texto);
  return texto;
}
// leitor do XML que o próprio gerador produz (sem CDATA, sem comentários, atributos simples)
function xmlParaObjeto(xml) {
  const re = /<(\/?)([A-Za-z_][\w.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|([^<]+)/g;
  const raiz = { filhos: {} }, pilha = [{ nome: '#', obj: raiz.filhos, texto: '' }];
  let m;
  while ((m = re.exec(xml))) {
    if (m[5] != null) { pilha[pilha.length - 1].texto += m[5]; continue; }
    const [, fecha, nome, attrs, vazio] = m;
    if (nome === 'xml' || nome.startsWith('?')) continue;
    if (fecha) {
      const el = pilha.pop();
      const pai = pilha[pilha.length - 1].obj;
      const temFilhos = Object.keys(el.obj).length > 0;
      const v = temFilhos ? el.obj : valor(nome, desescapa(el.texto.trim()));
      if (LISTAS.has(nome)) (pai[nome] = pai[nome] || []).push(v); else pai[nome] = v;
      continue;
    }
    const obj = {};
    const ra = /([\w:.-]+)="([^"]*)"/g; let a;
    while ((a = ra.exec(attrs || ''))) if (!/^xmlns/.test(a[1]) && a[1] !== 'Id') obj[a[1]] = valor(a[1], desescapa(a[2]));
    if (vazio) { const pai = pilha[pilha.length - 1].obj; if (LISTAS.has(nome)) (pai[nome] = pai[nome] || []).push(obj); else pai[nome] = obj; continue; }
    pilha.push({ nome, obj, texto: '' });
  }
  return raiz.filhos;
}
function infNFeJson(xml) {
  const o = xmlParaObjeto(xml);
  const inf = (o.NFe && o.NFe.infNFe) || o.infNFe;
  if (!inf) throw new Error('XML sem infNFe');
  return inf;
}

const msgErro = (j, t) => {
  if (j && j.error) return [j.error.message || j.error.code, (j.error.errors || []).map((e) => (e.field ? e.field + ': ' : '') + (e.message || '')).join('; ')].filter(Boolean).join(' — ');
  if (j && j.message) return j.message;
  return String(t || '').replace(/\s+/g, ' ').slice(0, 300);
};

const tokens = new Map(); // clientId → { token, ate }

function criar(o) {
  const cred = o.cred || {};
  const teste = o.teste || null; // nos testes: { api, auth }
  const fiscal = o.fiscal;
  const cnpj = String((o.emitente && o.emitente.cnpj) || '').toUpperCase().replace(/[^0-9A-Z]/g, ''); // CNPJ alfanumérico mantém as letras
  const apiBase = (amb) => (teste ? teste.api.replace(/\/$/, '') : API[amb === 1 ? 1 : 2]);
  const amb = (a) => (a === 1 ? 'producao' : 'homologacao');

  async function token(forcar) {
    if (!cred.clientId || !cred.clientSecret) throw new ErroCobranca('credencial', 'Informe o Client ID e o Client Secret da Nuvem Fiscal em Configurações → Nota fiscal eletrônica.', 422);
    const k = cred.clientId + '|' + (teste ? 't' : '');
    const t = tokens.get(k);
    if (t && !forcar && t.ate > Date.now()) return t.token;
    const corpo = new URLSearchParams({ grant_type: 'client_credentials', client_id: cred.clientId, client_secret: cred.clientSecret, scope: 'empresa nfe' }).toString();
    const r = await pedir({ url: teste ? teste.auth : AUTH, metodo: 'POST', corpo, tipo: 'application/x-www-form-urlencoded', tempoMs: 30000, nome: NOME });
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new ErroCobranca('credencial', 'A Nuvem Fiscal recusou o Client ID e o Client Secret. Confira no console da Nuvem Fiscal (credenciais do ambiente certo: sandbox para homologação).', 422);
    if (r.status >= 500) throw indisponivel('A Nuvem Fiscal', r);
    if (!r.json || !r.json.access_token) throw new ErroCobranca('resposta', 'Resposta inesperada da Nuvem Fiscal ao entrar.', 502);
    const validade = Math.max(60, Number(r.json.expires_in) || 3600) * 1000;
    tokens.set(k, { token: r.json.access_token, ate: Date.now() + validade - Math.min(3600 * 1000, validade / 10) });
    return r.json.access_token;
  }
  async function api(a, metodo, caminho, corpo, aceita) {
    let tk = await token();
    const ir = () => pedir({ url: apiBase(a) + caminho, metodo, cabecalhos: { authorization: 'Bearer ' + tk, accept: aceita || 'application/json' }, corpo, tempoMs: 90000, nome: NOME });
    let r = await ir();
    if (r.status === 401) { tk = await token(true); r = await ir(); } // token trocado no console: pega outro e tenta uma vez
    if (r.status === 401 || r.status === 403) throw new ErroCobranca('credencial', 'A Nuvem Fiscal recusou o acesso (' + r.status + '). Confira as credenciais e se a empresa ' + cnpj + ' está cadastrada no console.', 422);
    if (r.status === 429) throw new ErroCobranca('limite', 'A Nuvem Fiscal pediu para esperar (limite de pedidos). Tente de novo em um minuto.', 503);
    if (r.status >= 500) throw indisponivel('A Nuvem Fiscal', r);
    return r;
  }
  function interpretar(j) {
    const au = j.autorizacao || {};
    const st = String(j.status || '');
    const res = { idExterno: j.id, chave: j.chave || au.chave_acesso || '', numero: j.numero, serie: j.serie, protocolo: au.numero_protocolo || '',
      cStat: au.codigo_status != null ? String(au.codigo_status) : '', xMotivo: au.motivo_status || au.mensagem || '' };
    if (st === 'autorizado') res.estado = 'autorizada';
    else if (st === 'denegado') res.estado = 'denegada';
    else if (st === 'cancelado') res.estado = 'cancelada';
    else if (st === 'rejeitado') res.estado = 'rejeitada';
    else if (st === 'erro') res.estado = 'recusada'; // "erro que impediu a transmissão": não chegou à SEFAZ
    else res.estado = 'processando'; // pendente
    return res;
  }
  // todas as notas com a referência; se houver mais de uma (reenvio), vale a autorizada
  const PRIORIDADE = { autorizado: 0, cancelado: 1, denegado: 2, pendente: 3, rejeitado: 4, erro: 5 };
  async function porReferencia(ref, a) {
    const q = new URLSearchParams({ cpf_cnpj: cnpj, ambiente: amb(a), referencia: ref, $top: '10' }).toString();
    const r = await api(a, 'GET', '/nfe?' + q);
    if (r.status !== 200 || !r.json) throw new ErroCobranca('resposta', 'Resposta inesperada da Nuvem Fiscal (' + r.status + ').', 502);
    const lista = (r.json.data || []).filter((d) => !d.referencia || d.referencia === ref);
    lista.sort((x, y) => (PRIORIDADE[x.status] == null ? 9 : PRIORIDADE[x.status]) - (PRIORIDADE[y.status] == null ? 9 : PRIORIDADE[y.status]));
    return lista.length ? lista[0] : null;
  }
  async function idDe(nota) {
    if (nota.idExterno) return nota.idExterno;
    const d = await porReferencia(nota.id, nota.ambiente);
    if (!d) throw new ErroCobranca('nao_encontrado', 'A Nuvem Fiscal não tem esta nota.', 404);
    return d.id;
  }
  const evento = (j) => ({ protocolo: j.numero_protocolo || '', cStat: j.codigo_status != null ? String(j.codigo_status) : '', xMotivo: j.motivo_status || j.mensagem || '' });
  const ok = (j) => j && (j.status === 'registrado' || j.status === 'autorizado');
  const espera = (ms) => new Promise((f) => setTimeout(f, o.esperaMs != null ? o.esperaMs : ms));

  return {
    nome: 'nuvemfiscal',
    infNFeJson,
    corpoNfe(dados) {
      if (!fiscal) throw new ErroCobranca('sem_fiscal', 'Esta instalação precisa do pacote fiscal (Node 22.18 ou mais novo).', 503);
      return { ambiente: amb(dados.ambiente), infNFe: infNFeJson(fiscal.gerarXmlNfe(dados).xml) };
    },
    async emitir({ ref, dados, ambiente }) {
      let corpo;
      try { corpo = this.corpoNfe(dados); } catch (e) { if (e instanceof ErroCobranca) throw e; throw Object.assign(new ErroCobranca('dados', 'Não consegui montar a nota: ' + e.message, 422), { recusada: true }); }
      corpo.referencia = ref;
      const r = await api(ambiente, 'POST', '/nfe', corpo);
      if (r.status === 409) return { estado: 'duplicada' };
      if (r.status >= 400) throw Object.assign(new ErroCobranca('provedor', 'A Nuvem Fiscal recusou a nota: ' + msgErro(r.json, r.texto), 422), { recusada: true });
      if (!r.json || !r.json.status) throw new ErroCobranca('resposta', 'Resposta inesperada da Nuvem Fiscal ao emitir.', 502);
      let res = interpretar(r.json);
      for (const ms of [1500, 3000, 5000]) {
        if (res.estado !== 'processando') break;
        await espera(ms);
        const c = await api(ambiente, 'GET', '/nfe/' + encodeURIComponent(res.idExterno)).catch(() => null);
        if (c && c.status === 200 && c.json) res = interpretar(c.json);
      }
      return res;
    },
    // pela referência primeiro (acha a autorizada mesmo se houve reenvio); o id guardado fica de reserva
    async consultar(nota) {
      const d = await porReferencia(nota.ref || nota.id, nota.ambiente);
      if (d) return interpretar(d);
      if (nota.idExterno) {
        const r = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(nota.idExterno));
        if (r.status === 404) return { estado: 'nao_encontrada' };
        if (r.status !== 200 || !r.json) throw new ErroCobranca('resposta', 'Resposta inesperada da Nuvem Fiscal (' + r.status + ').', 502);
        return interpretar(r.json);
      }
      return { estado: 'nao_encontrada' };
    },
    async baixarXml(nota) {
      const r = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(await idDe(nota)) + '/xml', undefined, 'application/xml');
      return r.status === 200 ? r.buffer.toString('utf8') : '';
    },
    async baixarPdf(nota) {
      const r = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(await idDe(nota)) + '/pdf', undefined, 'application/pdf');
      return r.status === 200 ? r.buffer : null;
    },
    async cancelar(nota) {
      const id = await idDe(Object.assign({ id: nota.ref }, nota));
      let r = await api(nota.ambiente, 'POST', '/nfe/' + encodeURIComponent(id) + '/cancelamento', { justificativa: nota.justificativa });
      let j = r.json || {};
      for (const ms of [1500, 3000, 5000]) {
        if (j.status !== 'pendente') break;
        await espera(ms);
        const c = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(id) + '/cancelamento');
        if (c.status === 200 && c.json) j = c.json;
      }
      if (r.status < 300 && ok(j)) {
        const x = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(id) + '/cancelamento/xml', undefined, 'application/xml').catch(() => null);
        return Object.assign(evento(j), { xml: x && x.status === 200 ? x.buffer.toString('utf8') : '' });
      }
      throw Object.assign(new ErroCobranca('sefaz', 'A SEFAZ recusou o cancelamento: ' + (j.status === 'pendente' ? 'ainda em processamento, consulte de novo em instantes' : [j.codigo_status, j.motivo_status].filter(Boolean).join(' ') || msgErro(r.json, r.texto)), 422), { cStat: j.codigo_status });
    },
    async cartaCorrecao(nota) {
      const id = await idDe(Object.assign({ id: nota.ref }, nota));
      const r = await api(nota.ambiente, 'POST', '/nfe/' + encodeURIComponent(id) + '/carta-correcao', { correcao: nota.correcao });
      const j = r.json || {};
      if (r.status < 300 && ok(j)) {
        const x = await api(nota.ambiente, 'GET', '/nfe/' + encodeURIComponent(id) + '/carta-correcao/xml', undefined, 'application/xml').catch(() => null);
        return Object.assign(evento(j), { xml: x && x.status === 200 ? x.buffer.toString('utf8') : '' });
      }
      throw Object.assign(new ErroCobranca('sefaz', 'A SEFAZ recusou a carta de correção: ' + ([j.codigo_status, j.motivo_status].filter(Boolean).join(' ') || msgErro(r.json, r.texto)), 422), { cStat: j.codigo_status });
    },
    async inutilizar({ cnpj: c, serie, de, ate, justificativa, ambiente }) {
      const ano = Number(new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(2, 4));
      const r = await api(ambiente, 'POST', '/nfe/inutilizacoes', { ambiente: amb(ambiente), cnpj: c, ano, serie, numero_inicial: de, numero_final: ate, justificativa });
      const j = r.json || {};
      if (r.status < 300 && ok(j)) {
        const x = j.id ? await api(ambiente, 'GET', '/nfe/inutilizacoes/' + encodeURIComponent(j.id) + '/xml', undefined, 'application/xml').catch(() => null) : null;
        return Object.assign(evento(j), { xml: x && x.status === 200 ? x.buffer.toString('utf8') : '' });
      }
      throw new ErroCobranca('sefaz', 'A SEFAZ recusou a inutilização: ' + ([j.codigo_status, j.motivo_status].filter(Boolean).join(' ') || msgErro(r.json, r.texto)), 422);
    },
    async testar({ ambiente }) {
      await token(true);
      const r = await api(ambiente, 'GET', '/nfe?' + new URLSearchParams({ cpf_cnpj: cnpj, ambiente: amb(ambiente), $top: '1' }).toString());
      if (r.status === 200) return { ok: true, mensagem: 'Nuvem Fiscal aceitou as credenciais' };
      return { ok: false, mensagem: 'Nuvem Fiscal respondeu ' + r.status + ': ' + msgErro(r.json, r.texto) };
    },
  };
}

module.exports = { criar, infNFeJson, xmlParaObjeto };
