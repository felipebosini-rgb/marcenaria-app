'use strict';
/*
 * NF-e do projeto emitida por um provedor (API de terceiros): Focus NFe ou Nuvem Fiscal.
 *
 * O provedor guarda o certificado A1, monta e assina o XML, fala com a SEFAZ (e com a contingência quando ela cai) e
 * devolve o XML autorizado e o DANFE. O Klistocch continua decidindo o que vai na nota (emissor.rascunho / dadosNfe:
 * mesmos padrões, mesmas conferências), numera, guarda o XML e o PDF (obrigação de 5 anos) e trata cada resposta.
 *
 * Regras de segurança da emissão (as mesmas da emissão direta):
 *  - o número é reservado e gravado ANTES de chamar o provedor; nunca é reaproveitado para outra nota;
 *  - cada nota tem uma referência própria (id "nf…"), enviada ao provedor: reenviar a mesma referência nunca gera nota nova;
 *  - falha de rede no envio: a nota fica "enviando" e o Klistocch CONSULTA a referência antes de qualquer nova tentativa;
 *  - nota em processamento é consultada sozinha a cada minuto (acompanhar), até autorizar ou ser rejeitada.
 *
 * ctx: o mesmo de emissor.js ({ fiscal, cfg, aberto, gravarConfig, db, aplicar, dados, segredoAberto, testeProvedor? })
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ErroCobranca } = require('./cobranca-erro');

const erro = (codigo, mensagem, status) => new ErroCobranca(codigo, mensagem, status || 422);
const PROVEDORES = {
  focus: { nome: 'Focus NFe', modulo: './provedor-focus' },
  nuvemfiscal: { nome: 'Nuvem Fiscal', modulo: './provedor-nuvemfiscal' },
};

// adaptador do provedor escolhido, com as credenciais abertas (só em memória)
function provedor(ctx, id) {
  const def = PROVEDORES[id];
  if (!def) throw erro('provedor', 'Escolha o provedor da nota em Configurações → Nota fiscal eletrônica.');
  const f = (ctx.cfg.fiscal || {});
  const api = (ctx.aberto.fiscal && ctx.aberto.fiscal.api) || {};
  const teste = ctx.testeProvedor || null;
  return require(def.modulo).criar({ cred: api[id] || {}, emitente: f.emitente || {}, fiscal: ctx.fiscal, teste: teste && teste[id], esperaMs: teste ? 30 : undefined });
}

// credenciais que faltam para o ambiente (texto do problema, ou '')
function faltaCredencial(ctx, id, ambiente) {
  const api = (ctx.cfg.fiscal && ctx.cfg.fiscal.api) || {};
  if (id === 'focus') {
    const k = ambiente === 1 ? 'tokenProducao' : 'tokenHomologacao';
    return api.focus && api.focus[k] ? '' : 'Cole o token de ' + (ambiente === 1 ? 'produção' : 'homologação') + ' da Focus NFe em Configurações → Nota fiscal eletrônica.';
  }
  if (id === 'nuvemfiscal') return api.nuvemfiscal && api.nuvemfiscal.clientId && api.nuvemfiscal.clientSecret ? '' : 'Informe o Client ID e o Client Secret da Nuvem Fiscal em Configurações → Nota fiscal eletrônica.';
  return 'Escolha o provedor da nota em Configurações → Nota fiscal eletrônica.';
}

// ---------- arquivos (mesma pasta da emissão direta) ----------
const pastaNfe = (ctx) => { const d = path.join(ctx.dados, 'arquivos', 'nfe'); fs.mkdirSync(d, { recursive: true }); return d; };
function gravar(ctx, nome, conteudo) { const a = path.join(pastaNfe(ctx), nome); fs.writeFileSync(a + '.tmp', conteudo); fs.renameSync(a + '.tmp', a); return nome; }

const agoraIso = () => new Date().toISOString();
const novaRef = () => 'nf' + crypto.randomBytes(8).toString('hex');

/*
 * Aplica o resultado do provedor na nota. Quando autorizada (ou denegada), baixa e guarda o XML e o PDF.
 * r: { estado, chave?, numero?, serie?, protocolo?, cStat?, xMotivo?, idExterno?, mensagem? }
 */
// o que uma resposta do provedor pode mudar, conforme a situação da nota NO MOMENTO de aplicar (uma consulta lenta que
// volta depois de um cancelamento não pode desfazê-lo)
function aceita(atual, estado) {
  if (!atual) return false;
  if (atual.status === 'enviando') return true;
  if (atual.status === 'autorizada') return estado === 'autorizada' || estado === 'cancelada';
  if (atual.status === 'cancelada') return estado === 'cancelada';
  if (atual.status === 'denegada') return estado === 'denegada';
  if (atual.status === 'rejeitada') return estado === 'autorizada' || estado === 'denegada'; // o provedor sabe mais (duplicidade resolvida)
  return false;
}
const DUPLICIDADE = ['204', '539'];
async function concluir(ctx, prov, nota, r, dica) {
  const agora = ctx.db.cols.notasFiscais[nota.id];
  if (!aceita(agora, r.estado)) return Object.assign({}, agora);
  nota = agora;
  // duplicidade na SEFAZ (204/539): a nota pode já existir com este número; não vira "rejeitada" (o número iria para
  // inutilizar e o projeto ficaria sem nota). Fica em envio e o acompanhamento consulta até achar a autorizada.
  const dup = r.estado === 'rejeitada' && DUPLICIDADE.includes(String(r.cStat));
  if (dup && !nota.duplicidade) {
    ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'enviando', duplicidade: true, cStat: String(r.cStat), xMotivo: String(r.xMotivo || '') + ' — o Klistocch está conferindo no provedor qual nota ficou com este número.', atualizadaEm: agoraIso() });
    return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
  }
  const patch = { atualizadaEm: agoraIso(), naoConsta: false };
  // conferido de novo e continua duplicada: o número é de outra NF-e (outro sistema, painel do provedor). Não é desta
  // venda e não pode ser inutilizado.
  if (dup) patch.numeroUsadoFora = true;
  if (r.idExterno) patch.idExterno = r.idExterno;
  if (r.chave) patch.chave = r.chave;
  if (r.cStat != null) patch.cStat = String(r.cStat);
  if (r.xMotivo != null) patch.xMotivo = String(r.xMotivo);
  if (r.protocolo) patch.protocolo = r.protocolo;
  if (r.estado === 'processando') {
    patch.status = 'enviando';
    if (!r.cStat) patch.xMotivo = r.mensagem || 'O provedor recebeu a nota e está enviando à SEFAZ. O Klistocch confere sozinho a cada minuto.';
  } else if (r.estado === 'autorizada' || r.estado === 'denegada' || r.estado === 'cancelada') {
    patch.status = r.estado === 'cancelada' ? 'cancelada' : r.estado;
    if (!nota.autorizadaEm) patch.autorizadaEm = agoraIso();
    const atual = Object.assign({}, nota, patch);
    // XML autorizado: guardar é obrigação (5 anos). Se o provedor não entregar agora, tenta de novo no acompanhamento.
    if (!nota.xmlArquivo) {
      try { const x = await prov.baixarXml(atual); if (x && /<protNFe\b/.test(x)) patch.xmlArquivo = gravar(ctx, nota.id + '.xml', x); } catch (e) { patch.faltaXml = true; }
      if (!patch.xmlArquivo) patch.faltaXml = true; else patch.faltaXml = false;
    }
    if (!nota.pdfArquivo) {
      try { const pdf = await prov.baixarPdf(atual); if (pdf && pdf.length > 100 && pdf.subarray(0, 4).toString('latin1') === '%PDF') patch.pdfArquivo = gravar(ctx, nota.id + '.pdf', pdf); } catch (e) { /* o DANFE sai do XML */ }
    }
  } else if (r.estado === 'rejeitada' || r.estado === 'recusada') {
    patch.status = 'rejeitada';
  }
  if (patch.status && patch.status !== 'enviando') patch.dica = dica(patch.cStat || '');
  if (dup) patch.dica = 'A SEFAZ já tem outra NF-e com o número ' + nota.numero + ' (emitida fora do Klistocch: outro sistema ou o painel do provedor). Confira com o contador, ajuste o próximo número em Configurações e emita de novo. Este número não deve ser inutilizado.';
  ctx.aplicar('update', 'notasFiscais', nota.id, patch);
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}

// consulta a referência no provedor; nunca gera número novo
async function consultar(ctx, nota, dica) {
  const prov = provedor(ctx, nota.provedor);
  const r = await prov.consultar({ ref: nota.id, idExterno: nota.idExterno, ambiente: nota.ambiente, chave: nota.chave });
  if (r.estado === 'nao_encontrada') {
    ctx.aplicar('update', 'notasFiscais', nota.id, { xMotivo: 'O provedor não tem esta nota. Use "Enviar de novo" (vai o mesmo número).', naoConsta: true, atualizadaEm: agoraIso() });
    return Object.assign({}, ctx.db.cols.notasFiscais[nota.id], { naoConsta: true });
  }
  return concluir(ctx, prov, nota, r, dica);
}

// envia (ou reenvia a mesma referência) e trata a resposta
async function enviar(ctx, nota, dados, dica, devolver) {
  const prov = provedor(ctx, nota.provedor);
  let r;
  try {
    // a nota "enviando" e o número reservado vão para o disco ANTES do pedido: se o servidor cair no meio, o projeto não
    // fica sem nota (e emitir de novo só consulta a mesma referência)
    if (ctx.gravarSincrono) ctx.gravarSincrono();
    r = await prov.emitir({ ref: nota.id, dados, ambiente: nota.ambiente });
    if (r && r.estado === 'recusada') throw Object.assign(new ErroCobranca('provedor', r.xMotivo || 'O provedor recusou a nota antes da SEFAZ.', 422), { recusada: true });
  } catch (e) {
    if (e && e.talvezEnviado) {
      // a nota pode ter chegado ao provedor: consulta pela referência antes de qualquer nova tentativa
      ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'enviando', xMotivo: 'Falha de conexão no envio. Consultando o provedor.', atualizadaEm: agoraIso() });
      try { return await consultar(ctx, ctx.db.cols.notasFiscais[nota.id], dica); } catch (e2) {
        ctx.aplicar('update', 'notasFiscais', nota.id, { xMotivo: 'Sem resposta do provedor. A nota pode ter sido recebida: o Klistocch confere sozinho; se não constar, use "Enviar de novo" (o número é o mesmo).' });
        return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
      }
    }
    if (e && e.recusada) {
      // o provedor recusou o pedido antes da SEFAZ (dado inválido): a nota não existe lá. Se ninguém reservou outro número
      // depois deste, ele volta a ser o próximo (não fica buraco para inutilizar).
      const voltou = devolver ? devolver(nota.numero) : false;
      ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'rejeitada', cStat: '', xMotivo: e.message, numeroDevolvido: voltou, atualizadaEm: agoraIso(),
        dica: voltou ? 'Corrija o dado e emita de novo: o número ' + nota.numero + ' não chegou à SEFAZ e será usado na próxima nota.' : 'Corrija o dado e emita de novo (sai com outro número). Este número fica na lista para inutilizar.' });
      return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
    }
    if (e instanceof ErroCobranca) {
      // não chegou ao provedor (sem internet, token recusado, limite de pedidos): a nota fica em envio com o mesmo número
      ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'enviando', naoConsta: true, xMotivo: e.message + ' Depois de resolver, use "Enviar de novo": vai o mesmo número.', atualizadaEm: agoraIso() });
      return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
    }
    throw e;
  }
  if (r.estado === 'duplicada') return consultar(ctx, nota, dica); // a referência já existia: vale o que está lá
  return concluir(ctx, prov, nota, r, dica);
}

/*
 * Emissão pelo provedor. h: { rascunho, dadosNfe, registro, reservarNumero, dica } (de emissor.js, para não duplicar a regra).
 */
async function emitir(ctx, projetoId, ajustes, h) {
  const doProjeto = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.projetoId === projetoId);
  if (doProjeto.some((n) => n.status === 'autorizada')) throw erro('ja_emitida', 'Este projeto já tem nota autorizada. Para trocar, cancele a nota antes.', 409);
  const pendente = doProjeto.find((n) => n.status === 'enviando');
  if (pendente) {
    if (!pendente.provedor) throw erro('modo_antigo', 'Esta nota foi enviada direto na SEFAZ (modo retirado). Consulte a chave no portal da NF-e e use "Importar XML autorizado" ou inutilize o número.', 409);
    // primeiro pergunta ao provedor; só reenvia (mesma referência, mesmo número) se ele não tiver a nota
    // (sem resposta do provedor, o erro sobe: reenviar sem saber poderia ir em dobro)
    const c = await consultar(ctx, pendente, h.dica);
    if (!c.naoConsta) return c;
    let dados = null;
    try { dados = JSON.parse(fs.readFileSync(path.join(pastaNfe(ctx), pendente.id + '-dados.json'), 'utf8')); } catch (e) { /* sem os dados guardados */ }
    if (!dados) throw erro('sem_dados', 'Não achei os dados da nota em envio. Consulte de novo em instantes.', 409);
    // a regra de 2027 vale de novo no reenvio (ex.: o administrador tirou a liberação da produção enquanto a nota estava em envio)
    const p27 = h.conferirSimples2027 ? h.conferirSimples2027(ctx, pendente.operacao, pendente.ambiente, String(pendente.emitidaEm || '').slice(0, 10)) : '';
    if (p27) throw erro('dados', p27, 422);
    return enviar(ctx, ctx.db.cols.notasFiscais[pendente.id], dados, h.dica, (n) => h.devolverNumero(ctx, n));
  }
  const r = h.rascunho(ctx, projetoId, ajustes);
  if (r.problemas.length) throw erro('dados', r.problemas[0], 422);
  const prov = ctx.cfg.fiscal.provedor;
  // a data que vale é a do envio (dhEmi): se virou o ano desde o rascunho, a regra de 2027 é conferida de novo, antes de gastar o número
  const emissao = h.agora();
  const p27 = h.conferirSimples2027 ? h.conferirSimples2027(ctx, r.operacao ? r.operacao.id : null, r.ambiente, emissao.slice(0, 10), r.simples2027) : '';
  if (p27) throw erro('dados', p27, 422);
  const numero = h.reservarNumero(ctx); // grava a configuração antes de chamar o provedor
  const dados = h.dadosNfe(ctx, r, numero, String(crypto.randomInt(10000000, 100000000)), emissao);
  const id = novaRef();
  // os dados ficam guardados: um reenvio manda exatamente a mesma nota
  gravar(ctx, id + '-dados.json', JSON.stringify(dados));
  const reg = h.registro(ctx, r); // itens e impostos por item (emissor.registroNota)
  const nota = {
    id, provedor: prov, projetoId, clienteId: r.clienteId, numero, serie: r.serie, ambiente: r.ambiente, status: 'enviando', cStat: '', xMotivo: 'Enviando ao provedor.',
    protocolo: '', chave: '', emitidaEm: emissao, valor: reg.valor, destinatario: r.destinatario.nome,
    itens: reg.itens, impostos: reg.impostos, operacao: reg.operacao, idDest: reg.idDest, indFinal: reg.indFinal,
    ...(reg.simples2027Liberacao ? { simples2027Liberacao: reg.simples2027Liberacao } : {}),
    parcelas: r.parcelas, meioPagamento: r.meioPagamento, xmlArquivo: '', pdfArquivo: '', eventos: [],
  };
  ctx.aplicar('set', 'notasFiscais', id, nota);
  const cMun = r.destinatario.endereco.codMunicipio;
  const cli = ctx.db.cols.clientes[r.clienteId];
  if (cli && cMun && cli.codIbge !== cMun) ctx.aplicar('update', 'clientes', r.clienteId, { codIbge: cMun });
  return enviar(ctx, nota, dados, h.dica, (n) => h.devolverNumero(ctx, n));
}

// ---------- eventos ----------
function eventoRegistro(tipo, e, extra, nome) {
  return Object.assign({ tipo, em: agoraIso(), protocolo: e.protocolo || '', cStat: String(e.cStat || ''), arquivo: nome || '' }, extra);
}
async function cancelar(ctx, nota, justificativa) {
  const prov = provedor(ctx, nota.provedor);
  const e = await prov.cancelar({ ref: nota.id, idExterno: nota.idExterno, chave: nota.chave, ambiente: nota.ambiente, justificativa });
  const nome = e.xml ? gravar(ctx, nota.id + '-cancelamento-1.xml', e.xml) : '';
  const ev = eventoRegistro('cancelamento', e, { justificativa }, nome);
  ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'cancelada', canceladaEm: ev.em, eventos: (nota.eventos || []).concat([ev]) });
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}
async function cartaCorrecao(ctx, nota, correcao, sequencia) {
  const prov = provedor(ctx, nota.provedor);
  const e = await prov.cartaCorrecao({ ref: nota.id, idExterno: nota.idExterno, chave: nota.chave, ambiente: nota.ambiente, correcao, sequencia });
  const nome = e.xml ? gravar(ctx, nota.id + '-cce-' + sequencia + '.xml', e.xml) : '';
  const ev = eventoRegistro('cce', e, { sequencia, correcao }, nome);
  ctx.aplicar('update', 'notasFiscais', nota.id, { eventos: (nota.eventos || []).concat([ev]) });
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}
async function inutilizar(ctx, o) {
  const prov = provedor(ctx, ctx.cfg.fiscal.provedor);
  return prov.inutilizar(o);
}
async function testar(ctx, ambiente) {
  return provedor(ctx, ctx.cfg.fiscal.provedor).testar({ ambiente });
}

/*
 * Acompanhamento (a cada minuto): notas "enviando" de provedor são consultadas (cada uma no máximo a cada 50 s,
 * por até 2 dias); autorizadas sem XML guardado tentam baixar de novo.
 */
let acompanhando = false;
async function acompanhar(ctx, dica) {
  if (acompanhando) return;
  acompanhando = true;
  try {
    for (const n of Object.values(ctx.db.cols.notasFiscais || {})) {
      if (!n.provedor || !PROVEDORES[n.provedor]) continue;
      const desde = Date.parse(n.emitidaEm || '') || 0;
      // inclusive as "não consta": depois de uma queda de conexão o provedor pode registrar a nota um pouco depois
      if (n.status === 'enviando' && Date.now() - desde < 2 * 24 * 3600 * 1000 && Date.now() - (Date.parse(n.consultadaEm || '') || 0) > 50000) {
        ctx.aplicar('update', 'notasFiscais', n.id, { consultadaEm: agoraIso() });
        try { await consultar(ctx, ctx.db.cols.notasFiscais[n.id], dica); } catch (e) { /* tenta no próximo minuto */ }
      } else if ((n.status === 'autorizada' || n.status === 'cancelada') && n.faltaXml && Date.now() - (Date.parse(n.consultadaEm || '') || 0) > 10 * 60000) {
        ctx.aplicar('update', 'notasFiscais', n.id, { consultadaEm: agoraIso() });
        try {
          const prov = provedor(ctx, n.provedor);
          const x = await prov.baixarXml(n);
          if (x && /<protNFe\b/.test(x)) ctx.aplicar('update', 'notasFiscais', n.id, { xmlArquivo: gravar(ctx, n.id + '.xml', x), faltaXml: false });
        } catch (e) { /* tenta depois */ }
      }
    }
  } finally { acompanhando = false; }
}

module.exports = { PROVEDORES, emitir, consultar, cancelar, cartaCorrecao, inutilizar, testar, acompanhar, faltaCredencial, provedor, aceita };
