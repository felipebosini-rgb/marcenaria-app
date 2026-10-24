'use strict';
/*
 * API de Cobrança do Sicredi (boleto registrado, sem intermediário).
 * Só o servidor fala com o banco. As credenciais ficam no config.json, campo "sicredi".
 *
 *   ambiente:      "sandbox" (padrão) ou "producao"
 *   apiKey:        x-api-key do Portal do Desenvolvedor       (SICREDI_API_KEY)
 *   beneficiario:  código do beneficiário, 5 dígitos          (SICREDI_BENEFICIARIO)
 *   cooperativa:   4 dígitos                                  (SICREDI_COOPERATIVA)
 *   posto:         2 dígitos                                  (SICREDI_POSTO)
 *   codigoAcesso:  código de acesso do Internet Banking (Master) (SICREDI_CODIGO_ACESSO)
 *
 * O Sicredi não tem sandbox para a Cobrança v2. A consulta de pagamento é feita sob demanda,
 * pelo botão "Verificar pagamentos", e não depende de webhook.
 */
const { ErroCobranca } = require('./cobranca-erro');

const HOST = 'https://api-parceiro.sicredi.com.br';
const TIMEOUT_MS = 15000;
const MARGEM_MS = 30000;

function configSicredi(s) {
  const c = s || {};
  return {
    ambiente: process.env.SICREDI_AMBIENTE || c.ambiente || 'sandbox',
    apiKey: process.env.SICREDI_API_KEY || c.apiKey || '',
    beneficiario: process.env.SICREDI_BENEFICIARIO || c.beneficiario || '',
    cooperativa: process.env.SICREDI_COOPERATIVA || c.cooperativa || '',
    posto: process.env.SICREDI_POSTO || c.posto || '',
    codigoAcesso: process.env.SICREDI_CODIGO_ACESSO || c.codigoAcesso || '',
    urlBase: process.env.SICREDI_URL || '', // só para testes automatizados
  };
}

// Converte a situação do Sicredi para o formato que a cobrança usa (igual ao do Asaas).
function situacaoParaPagamento(situacao, dadosLiq) {
  const s = String(situacao || '').toUpperCase();
  if (s.startsWith('LIQUIDADO')) {
    const d = dadosLiq && dadosLiq.data ? String(dadosLiq.data).slice(0, 10) : null;
    return { status: 'RECEIVED', paymentDate: d, netValue: dadosLiq && typeof dadosLiq.valor === 'number' ? dadosLiq.valor : undefined };
  }
  if (s.startsWith('BAIXADO') || s === 'REJEITADO') return { status: 'CANCELLED' };
  if (s === 'VENCIDO') return { status: 'OVERDUE' };
  return { status: 'PENDING' };
}

function criaSicredi(cfg) {
  const base = cfg.urlBase || HOST + (cfg.ambiente === 'producao' ? '' : '/sb');
  let tok = null; // { access, refresh, exp, refreshExp }

  function mensagemSicredi(j) {
    return (j && (j.message || j.mensagem || j.error_description || j.error)) || 'O Sicredi recusou a operação.';
  }

  async function http(metodo, caminho, headers, corpo) {
    let r;
    try {
      r = await fetch(base + caminho, {
        method: metodo,
        headers: Object.assign({ accept: 'application/json', 'user-agent': 'Klistocch-Servidor' }, headers),
        body: corpo,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new ErroCobranca('sem_conexao', 'Sem conexão com o Sicredi. Tente de novo quando a internet voltar.', 503);
    }
    const txt = await r.text();
    let j = null;
    try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
    return { status: r.status, ok: r.ok, j };
  }

  function checarErro(r) {
    if (r.status === 401 || r.status === 403) throw new ErroCobranca('chave_invalida', 'O Sicredi recusou a chave ou o código de acesso. Confira as credenciais e o ambiente.', 503);
    if (r.status === 429 || r.status >= 500) throw new ErroCobranca('indisponivel', 'O Sicredi está indisponível agora. Tente de novo em instantes.', 503);
    throw new ErroCobranca('recusado', mensagemSicredi(r.j), 422);
  }

  async function autenticar() {
    if (!cfg.apiKey || !cfg.beneficiario || !cfg.cooperativa) throw new ErroCobranca('sem_chave', 'As credenciais do Sicredi não estão configuradas neste computador.', 503);
    if (tok && Date.now() < tok.exp - MARGEM_MS) return tok.access;
    const cabecalho = { 'x-api-key': cfg.apiKey, context: 'COBRANCA', 'content-type': 'application/x-www-form-urlencoded' };
    let form;
    if (tok && tok.refresh && Date.now() < tok.refreshExp - MARGEM_MS) {
      form = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tok.refresh });
      const r = await http('POST', '/auth/openapi/token', cabecalho, form.toString());
      if (r.ok && r.j && r.j.access_token) return salvaToken(r.j);
    }
    form = new URLSearchParams({
      grant_type: 'password',
      username: cfg.beneficiario + cfg.cooperativa,
      password: cfg.codigoAcesso,
      scope: 'cobranca',
    });
    const r = await http('POST', '/auth/openapi/token', cabecalho, form.toString());
    if (!r.ok || !r.j || !r.j.access_token) { tok = null; checarErro(r); }
    return salvaToken(r.j);
  }

  function salvaToken(j) {
    const agora = Date.now();
    tok = {
      access: j.access_token,
      refresh: j.refresh_token || null,
      exp: agora + (Number(j.expires_in) || 300) * 1000,
      refreshExp: agora + (Number(j.refresh_expires_in) || 1800) * 1000,
    };
    return tok.access;
  }

  // chamada autenticada; se o token foi recusado, renova uma vez e tenta de novo
  async function chamar(metodo, caminho, corpo) {
    for (let i = 0; i < 2; i++) {
      const access = await autenticar();
      const r = await http(metodo, caminho, {
        'x-api-key': cfg.apiKey,
        authorization: 'Bearer ' + access,
        cooperativa: cfg.cooperativa,
        posto: cfg.posto,
        'content-type': 'application/json',
      }, corpo === undefined ? undefined : JSON.stringify(corpo));
      if (r.ok) return r.j;
      if ((r.status === 401) && i === 0) { tok = null; continue; }
      checarErro(r);
    }
    throw new ErroCobranca('chave_invalida', 'O Sicredi recusou o acesso. Confira as credenciais.', 503);
  }

  // registra um boleto. Não repete a escrita: quem chama decide o que fazer se der erro de conexão.
  async function registrar(d) {
    return chamar('POST', '/cobranca/boleto/v1/boletos', {
      codigoBeneficiario: cfg.beneficiario,
      dataVencimento: d.vence,
      especieDocumento: 'DUPLICATA_MERCANTIL_INDICACAO',
      tipoCobranca: 'NORMAL',
      seuNumero: d.seuNumero,
      valor: d.valor,
      pagador: d.pagador,
    });
  }

  async function consultar(nossoNumero) {
    const q = '?codigoBeneficiario=' + encodeURIComponent(cfg.beneficiario) + '&nossoNumero=' + encodeURIComponent(nossoNumero);
    return chamar('GET', '/cobranca/boleto/v2/boletos' + q);
  }

  return { registrar, consultar, testar: autenticar };
}

module.exports = { configSicredi, criaSicredi, situacaoParaPagamento };
