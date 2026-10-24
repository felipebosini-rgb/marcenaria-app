'use strict';
/*
 * Cobrança por boleto no Asaas (API REST v3).
 * Só o servidor do computador da marcenaria fala com o gateway: a chave nunca vai para o celular
 * nem para a página.
 *
 * Configuração (config.json, campo "asaas", ou variáveis de ambiente):
 *   ambiente:      "sandbox" (padrão, para testes) ou "producao"
 *   apiKey:        chave de API do Asaas            (ASAAS_API_KEY)
 *   webhookToken:  token que você define ao criar o webhook no Asaas (ASAAS_WEBHOOK_TOKEN)
 */
const crypto = require('crypto');

const BASES = { sandbox: 'https://api-sandbox.asaas.com/v3', producao: 'https://api.asaas.com/v3' };
const TIMEOUT_MS = 15000;

class ErroCobranca extends Error {
  constructor(codigo, mensagem, status) {
    super(mensagem);
    this.codigo = codigo;
    this.status = status || 502;
  }
}

const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const soDigitos = (s) => String(s || '').replace(/\D/g, '');
const hoje = () => {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

// status do Asaas → status interno da cobrança
function statusInterno(s) {
  if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(s)) return 'paga';
  if (['REFUNDED', 'DELETED', 'CANCELLED'].includes(s)) return 'cancelada';
  if (s === 'OVERDUE') return 'vencida';
  return 'aberta';
}

function configAsaas(cfg) {
  const a = (cfg && cfg.asaas) || {};
  return {
    ambiente: process.env.ASAAS_AMBIENTE || a.ambiente || 'sandbox',
    apiKey: process.env.ASAAS_API_KEY || a.apiKey || '',
    webhookToken: process.env.ASAAS_WEBHOOK_TOKEN || a.webhookToken || '',
    // só para testes automatizados
    urlBase: process.env.ASAAS_URL || '',
  };
}

function criaGateway(cfg) {
  const base = cfg.urlBase || BASES[cfg.ambiente] || BASES.sandbox;

  function mensagemAsaas(j) {
    const d = j && Array.isArray(j.errors) && j.errors[0] && j.errors[0].description;
    return d || 'O Asaas recusou a operação.';
  }

  // tentativas > 1 só para leituras (GET). Em escritas, quem chama decide como recuperar.
  async function chamar(metodo, caminho, corpo, tentativas) {
    if (!cfg.apiKey) throw new ErroCobranca('sem_chave', 'A chave do Asaas não está configurada neste computador.', 503);
    const n = tentativas || 1;
    let erro = null;
    for (let i = 1; i <= n; i++) {
      try {
        const r = await fetch(base + caminho, {
          method: metodo,
          headers: { accept: 'application/json', 'content-type': 'application/json', access_token: cfg.apiKey, 'user-agent': 'Klistocch-Servidor' },
          body: corpo === undefined ? undefined : JSON.stringify(corpo),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const txt = await r.text();
        let j = null;
        try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
        if (r.ok) return j;
        if (r.status === 401 || r.status === 403) throw new ErroCobranca('chave_invalida', 'O Asaas recusou a chave. Confira a chave e o ambiente (sandbox ou produção).', 503);
        if (r.status === 429 || r.status >= 500) erro = new ErroCobranca('indisponivel', 'O Asaas está indisponível agora. Tente de novo em instantes.', 503);
        else throw new ErroCobranca('recusado', mensagemAsaas(j), 422);
      } catch (e) {
        if (e instanceof ErroCobranca) { if (e.codigo !== 'indisponivel') throw e; erro = e; }
        else erro = new ErroCobranca('sem_conexao', 'Sem conexão com o Asaas. Tente de novo quando a internet voltar.', 503);
      }
      if (i < n) await pausa(700 * i);
    }
    throw erro;
  }
  return { chamar };
}

// garante que o cliente existe no Asaas e devolve o id dele
async function clienteNoAsaas(g, cliente, guardaId) {
  if (cliente.asaasId) return cliente.asaasId;
  const cpf = soDigitos(cliente.cpfCnpj);
  if (!cpf) throw new ErroCobranca('sem_cpf', 'Falta o CPF ou CNPJ do cliente. Cadastre-o no cliente antes de gerar o boleto.', 422);
  const busca = await g.chamar('GET', '/customers?cpfCnpj=' + cpf, undefined, 2);
  let id = busca && busca.data && busca.data[0] && busca.data[0].id;
  if (!id) {
    const novo = await g.chamar('POST', '/customers', {
      name: cliente.nome,
      cpfCnpj: cpf,
      mobilePhone: soDigitos(cliente.telefone) || undefined,
      externalReference: cliente.id,
    });
    id = novo.id;
  }
  guardaId(id);
  return id;
}

// atualiza a parcela com o que o Asaas diz. Nunca rebaixa uma parcela paga sem evento de estorno.
function parcelaComPagamento(par, pg, evento) {
  const st = statusInterno(pg.status);
  const antes = (par.cobranca && par.cobranca.status) || null;
  if (antes === 'paga' && st !== 'paga' && !['PAYMENT_REFUNDED', 'PAYMENT_DELETED'].includes(evento)) return par;
  const c = Object.assign({}, par.cobranca, { status: st, atualizadaEm: hoje() });
  if (typeof pg.netValue === 'number') c.liquido = pg.netValue;
  const novo = Object.assign({}, par, { cobranca: c });
  if (st === 'paga') novo.pagoEm = pg.paymentDate || pg.clientPaymentDate || hoje();
  else if (antes === 'paga') novo.pagoEm = null;
  return novo;
}

// ---------- emitir boleto ----------
async function emitirBoleto(ctx, projetoId, indice) {
  const { db, aplicar } = ctx;
  const g = criaGateway(ctx.asaas);
  const p = db.cols.projetos[projetoId];
  if (!p) throw new ErroCobranca('nao_encontrado', 'Projeto não encontrado.', 404);
  const parcelas = Array.isArray(p.parcelas) ? p.parcelas.slice() : [];
  const par = parcelas[indice];
  if (!par) throw new ErroCobranca('nao_encontrado', 'Parcela não encontrada.', 404);
  if (par.pagoEm) throw new ErroCobranca('ja_paga', 'Esta parcela já está paga.', 409);
  if (par.cobranca && par.cobranca.id && par.cobranca.status !== 'cancelada') return par.cobranca;

  const valor = Number(par.valor) || 0;
  if (!(valor > 0)) throw new ErroCobranca('valor_invalido', 'O valor da parcela precisa ser maior que zero.', 422);
  if (!par.vence) throw new ErroCobranca('sem_vencimento', 'Defina o vencimento da parcela antes de gerar o boleto.', 422);
  const cli = db.cols.clientes[p.clienteId];
  if (!cli) throw new ErroCobranca('nao_encontrado', 'Cliente não encontrado.', 404);

  // a referência é guardada ANTES de chamar o Asaas, para que uma tentativa interrompida possa ser reconhecida depois
  const ref = (par.cobranca && par.cobranca.ref) || 'KL' + crypto.randomBytes(6).toString('hex');
  if (!(par.cobranca && par.cobranca.ref)) {
    parcelas[indice] = Object.assign({}, par, { cobranca: { ref: ref, status: 'emitindo' } });
    aplicar('update', 'projetos', projetoId, { parcelas });
  }

  const ja = await g.chamar('GET', '/payments?externalReference=' + encodeURIComponent(ref), undefined, 2);
  let pg = ja && ja.data && ja.data[0];
  if (!pg) {
    const customer = await clienteNoAsaas(g, cli, (id) => aplicar('update', 'clientes', p.clienteId, { asaasId: id }));
    pg = await g.chamar('POST', '/payments', {
      customer,
      billingType: 'BOLETO',
      value: valor,
      dueDate: par.vence,
      description: (p.nome || 'Projeto') + ' · ' + (cli.nome || 'Cliente'),
      externalReference: ref,
    });
  }
  const cobranca = { ref, id: pg.id, status: statusInterno(pg.status), url: pg.bankSlipUrl || '', fatura: pg.invoiceUrl || '', emitidaEm: hoje() };
  // relê o projeto: pode ter mudado enquanto falava com o Asaas
  const atual = db.cols.projetos[projetoId];
  const ps = Array.isArray(atual.parcelas) ? atual.parcelas.slice() : [];
  if (ps[indice]) {
    ps[indice] = Object.assign({}, ps[indice], { cobranca });
    aplicar('update', 'projetos', projetoId, { parcelas: ps });
  }
  return cobranca;
}

// ---------- verificar pagamentos (funciona sem internet pública) ----------
async function verificarPagamentos(ctx) {
  const { db, aplicar } = ctx;
  const g = criaGateway(ctx.asaas);
  const r = { conferidas: 0, pagas: 0, erros: 0 };
  for (const pid of Object.keys(db.cols.projetos)) {
    const p = db.cols.projetos[pid];
    const parcelas = Array.isArray(p.parcelas) ? p.parcelas.slice() : [];
    let mudou = false;
    for (let i = 0; i < parcelas.length; i++) {
      const c = parcelas[i] && parcelas[i].cobranca;
      if (!c || !c.id || c.status === 'paga' || c.status === 'cancelada') continue;
      try {
        const pg = await g.chamar('GET', '/payments/' + encodeURIComponent(c.id), undefined, 2);
        r.conferidas++;
        const novo = parcelaComPagamento(parcelas[i], pg, null);
        if (novo !== parcelas[i]) { parcelas[i] = novo; mudou = true; }
        if (novo.cobranca && novo.cobranca.status === 'paga') r.pagas++;
      } catch (e) {
        r.erros++;
        if (e instanceof ErroCobranca && ['sem_chave', 'chave_invalida', 'sem_conexao', 'indisponivel'].includes(e.codigo)) return Object.assign(r, { parou: e.codigo, mensagem: e.message });
      }
    }
    if (mudou) aplicar('update', 'projetos', pid, { parcelas });
  }
  return r;
}

// ---------- webhook ----------
function tokenOk(recebido, esperado) {
  if (!esperado || !recebido) return false;
  const a = Buffer.from(String(recebido)), b = Buffer.from(String(esperado));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function tratarWebhook(ctx, corpo) {
  const evento = corpo && corpo.event;
  const pg = corpo && corpo.payment;
  if (!evento || !pg || !pg.id) return { ok: true, ignorado: 'sem pagamento' };
  for (const pid of Object.keys(ctx.db.cols.projetos)) {
    const p = ctx.db.cols.projetos[pid];
    const parcelas = Array.isArray(p.parcelas) ? p.parcelas : [];
    for (let i = 0; i < parcelas.length; i++) {
      const c = parcelas[i] && parcelas[i].cobranca;
      if (!c) continue;
      if (c.id === pg.id || (pg.externalReference && c.ref === pg.externalReference)) {
        const novo = parcelaComPagamento(parcelas[i], pg, evento);
        if (novo !== parcelas[i]) {
          const ps = parcelas.slice();
          ps[i] = novo;
          ctx.aplicar('update', 'projetos', pid, { parcelas: ps });
        }
        return { ok: true, evento };
      }
    }
  }
  return { ok: true, ignorado: 'cobrança desconhecida' };
}

module.exports = { configAsaas, emitirBoleto, verificarPagamentos, tratarWebhook, tokenOk, ErroCobranca, statusInterno };
