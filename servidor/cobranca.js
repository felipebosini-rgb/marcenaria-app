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
const { ErroCobranca } = require('./cobranca-erro');
const { configSicredi, criaSicredi, situacaoParaPagamento } = require('./sicredi');
const parcelas_ = require('./parcelas');

const BASES = { sandbox: 'https://api-sandbox.asaas.com/v3', producao: 'https://api.asaas.com/v3' };
const TIMEOUT_MS = 15000;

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
    banco: (cfg && cfg.banco) || 'asaas', // 'asaas' ou 'sicredi'
    sicredi: configSicredi(cfg && cfg.sicredi),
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

// Relê o projeto e altera só a parcela indicada (pelo id), para não desfazer o que outra tela gravou
// enquanto o banco respondia. fn recebe a parcela atual e devolve a nova (ou a mesma, para não gravar).
function mudaParcela(ctx, projetoId, parcelaId, indice, fn) {
  const p = ctx.db.cols.projetos[projetoId];
  if (!p) return null;
  const ps = Array.isArray(p.parcelas) ? p.parcelas.slice() : [];
  const i = parcelas_.posicao(ps, parcelaId, indice);
  if (i < 0) return null;
  const novo = fn(ps[i]);
  if (novo === ps[i]) return novo;
  ps[i] = novo;
  ctx.aplicar('update', 'projetos', projetoId, { parcelas: ps });
  return novo;
}

// ---------- emitir boleto ----------
function pagadorDe(cli) {
  const doc = soDigitos(cli.cpfCnpj);
  if (!doc) throw new ErroCobranca('sem_cpf', 'Falta o CPF ou CNPJ do cliente. Cadastre-o no cliente antes de gerar o boleto.', 422);
  const p = { tipoPessoa: doc.length === 14 ? 'PESSOA_JURIDICA' : 'PESSOA_FISICA', documento: doc, nome: String(cli.nome || 'Cliente').slice(0, 40) };
  if (cli.endereco) p.endereco = String(cli.endereco).slice(0, 40);
  if (cli.cidade) p.cidade = String(cli.cidade).slice(0, 40);
  if (cli.uf) p.uf = String(cli.uf).toUpperCase().slice(0, 2);
  if (soDigitos(cli.cep).length === 8) p.cep = soDigitos(cli.cep);
  if (soDigitos(cli.telefone)) p.telefone = soDigitos(cli.telefone).slice(0, 11);
  if (cli.email) p.email = String(cli.email).slice(0, 40);
  return p;
}

// parcelas com emissão em andamento neste servidor (dois cliques não geram dois boletos)
const emitindoAgora = new Set();

async function emitirBoleto(ctx, projetoId, indice, parcelaId) {
  const { db, aplicar } = ctx;
  let p = db.cols.projetos[projetoId];
  if (!p) throw new ErroCobranca('nao_encontrado', 'Projeto não encontrado.', 404);
  // parcelas antigas ainda sem id ganham um agora: a partir daqui a parcela é achada pelo id
  if ((p.parcelas || []).some((x) => x && !x.id)) { aplicar('update', 'projetos', projetoId, { parcelas: parcelas_.comIds(p.parcelas) }); p = db.cols.projetos[projetoId]; }
  const i0 = parcelas_.posicao(p.parcelas, parcelaId, indice);
  const par = i0 >= 0 ? p.parcelas[i0] : null;
  if (!par) throw new ErroCobranca('nao_encontrado', 'Parcela não encontrada. Atualize a tela e tente de novo.', 404);
  const chaveTrava = projetoId + ':' + par.id;
  if (emitindoAgora.has(chaveTrava)) throw new ErroCobranca('em_andamento', 'O boleto desta parcela já está sendo gerado. Aguarde alguns segundos.', 409);
  emitindoAgora.add(chaveTrava);
  try { return await emitir(ctx, projetoId, par.id, p, par); }
  finally { emitindoAgora.delete(chaveTrava); }
}

async function emitir(ctx, projetoId, pid, p, par) {
  const { db, aplicar } = ctx;
  if (par.pagoEm) throw new ErroCobranca('ja_paga', 'Esta parcela já está paga.', 409);
  if (par.cobranca && par.cobranca.id && par.cobranca.status !== 'cancelada') return par.cobranca;

  const valor = Number(par.valor) || 0;
  if (!(valor > 0)) throw new ErroCobranca('valor_invalido', 'O valor da parcela precisa ser maior que zero.', 422);
  if (!par.vence) throw new ErroCobranca('sem_vencimento', 'Defina o vencimento da parcela antes de gerar o boleto.', 422);
  const cli = db.cols.clientes[p.clienteId];
  if (!cli) throw new ErroCobranca('nao_encontrado', 'Cliente não encontrado.', 404);

  const sic = ctx.asaas.banco === 'sicredi';
  // a referência é guardada ANTES de chamar o banco, para que uma tentativa interrompida possa ser reconhecida depois
  const jaTem = par.cobranca && par.cobranca.ref;
  if (sic && par.cobranca && par.cobranca.status === 'emitindo') {
    throw new ErroCobranca('verificar', 'Um boleto desta parcela pode ter sido registrado antes de uma falha. Confira no Internet Banking do Sicredi antes de gerar outro.', 409);
  }
  const ref = jaTem || ('KL' + crypto.randomBytes(sic ? 4 : 6).toString('hex'));
  if (!jaTem) mudaParcela(ctx, projetoId, pid, null, (x) => Object.assign({}, x, { cobranca: { ref: ref, status: 'emitindo' } }));

  let cobranca;
  if (sic) {
    let reg;
    try {
      reg = await criaSicredi(ctx.asaas.sicredi).registrar({ seuNumero: ref, vence: par.vence, valor: valor, pagador: pagadorDe(cli) });
    } catch (e) {
      // o banco recusou ou nem recebeu o pedido: nada foi registrado, então libera a parcela para nova tentativa
      if (e instanceof ErroCobranca && ['sem_chave', 'chave_invalida', 'recusado'].includes(e.codigo)) {
        mudaParcela(ctx, projetoId, pid, null, (x) => { if (!x.cobranca || x.cobranca.ref !== ref) return x; const l = Object.assign({}, x); delete l.cobranca; return l; });
      }
      throw e;
    }
    cobranca = { ref, id: reg.nossoNumero, status: 'aberta', url: '', linha: reg.linhaDigitavel || '', codigoBarras: reg.codigoBarras || '', emitidaEm: hoje() };
  } else {
    const g = criaGateway(ctx.asaas);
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
    cobranca = { ref, id: pg.id, status: statusInterno(pg.status), url: pg.bankSlipUrl || '', fatura: pg.invoiceUrl || '', emitidaEm: hoje() };
  }
  // relê o projeto: pode ter mudado enquanto falava com o banco
  const gravou = mudaParcela(ctx, projetoId, pid, null, (x) => Object.assign({}, x, { cobranca }));
  if (!gravou) console.error('Boleto ' + cobranca.id + ' emitido, mas a parcela ' + pid + ' do projeto ' + projetoId + ' não existe mais.');
  return cobranca;
}

// ---------- verificar pagamentos (funciona sem internet pública) ----------
let verificando = null;
async function verificarPagamentos(ctx) {
  // uma verificação por vez (a automática e o botão podem coincidir)
  if (verificando) return verificando;
  verificando = verificarAgora(ctx);
  try { return await verificando; } finally { verificando = null; }
}
async function verificarAgora(ctx) {
  const { db } = ctx;
  const sic = ctx.asaas.banco === 'sicredi';
  const g = criaGateway(ctx.asaas);
  const sg = sic ? criaSicredi(ctx.asaas.sicredi) : null;
  const r = { conferidas: 0, pagas: 0, erros: 0 };
  // lista o que conferir; cada resultado é gravado relendo a parcela na hora
  const fila = [];
  for (const pid of Object.keys(db.cols.projetos)) {
    (db.cols.projetos[pid].parcelas || []).forEach((x, i) => {
      const c = x && x.cobranca;
      if (c && c.id && c.status !== 'paga' && c.status !== 'cancelada') fila.push({ pid, parcelaId: x.id || null, i, cid: c.id });
    });
  }
  for (const it of fila) {
    try {
      let pg;
      if (sic) { const j = await sg.consultar(it.cid); pg = situacaoParaPagamento(j && j.situacao, j && j.dadosLiquidacao); }
      else pg = await g.chamar('GET', '/payments/' + encodeURIComponent(it.cid), undefined, 2);
      r.conferidas++;
      const novo = mudaParcela(ctx, it.pid, it.parcelaId, it.i, (x) => (x.cobranca && x.cobranca.id === it.cid ? parcelaComPagamento(x, pg, null) : x));
      if (novo && novo.cobranca && novo.cobranca.status === 'paga') r.pagas++;
    } catch (e) {
      r.erros++;
      if (e instanceof ErroCobranca && ['sem_chave', 'chave_invalida', 'sem_conexao', 'indisponivel'].includes(e.codigo)) return Object.assign(r, { parou: e.codigo, mensagem: e.message });
    }
  }
  return r;
}

// ---------- parcela travada em "emitindo" ----------
// Usado quando a conexão caiu no meio da emissão e a pessoa já conferiu no banco que o boleto não foi registrado.
function liberarParcela(ctx, projetoId, indice, parcelaId) {
  const p = ctx.db.cols.projetos[projetoId];
  if (!p) throw new ErroCobranca('nao_encontrado', 'Projeto não encontrado.', 404);
  const i = parcelas_.posicao(p.parcelas, parcelaId, indice);
  const par = i >= 0 ? p.parcelas[i] : null;
  if (!par) throw new ErroCobranca('nao_encontrado', 'Parcela não encontrada.', 404);
  if (!par.cobranca || par.cobranca.status !== 'emitindo') throw new ErroCobranca('nao_travada', 'Esta parcela não está com boleto pendente.', 409);
  if (emitindoAgora.has(projetoId + ':' + par.id)) throw new ErroCobranca('em_andamento', 'O boleto desta parcela está sendo gerado agora. Aguarde.', 409);
  mudaParcela(ctx, projetoId, par.id || null, i, (x) => { const l = Object.assign({}, x); delete l.cobranca; return l; });
  return { ok: true };
}

// ---------- testar as credenciais ----------
async function testarConexao(ctx) {
  if (ctx.asaas.banco === 'sicredi') { await criaSicredi(ctx.asaas.sicredi).testar(); return true; }
  await criaGateway(ctx.asaas).chamar('GET', '/customers?limit=1', undefined, 1);
  return true;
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

module.exports = { configAsaas, emitirBoleto, verificarPagamentos, liberarParcela, testarConexao, tratarWebhook, tokenOk, ErroCobranca, statusInterno, pagadorDe };
