'use strict';
/*
 * Notas de compra direto da Receita (Ambiente Nacional da NF-e).
 *
 * 1. Distribuição de DF-e: com o certificado A1 da empresa, busca as NF-e emitidas contra o CNPJ,
 *    em lotes de até 50, continuando sempre do último NSU recebido. Só existem os últimos 90 dias.
 * 2. Antes da manifestação, a Receita entrega só o resumo da nota (resNFe). O servidor envia a
 *    "Ciência da Operação" (evento 210210, assinado com o certificado) e o XML completo chega
 *    nas próximas consultas.
 * 3. A Receita bloqueia quem consulta sem necessidade (cStat 656). Quando não há nada novo,
 *    o servidor espera uma hora antes de consultar de novo.
 *
 * O protocolo (SOAP 1.2 com TLS mútuo, mensagens, leitura dos retornos e a assinatura XMLDSig do evento) vem do
 * pacote fiscal (servidor/fiscal, em Node puro: funciona em qualquer computador). Aqui fica só a rotina do Klistocch:
 * estado, ciência, espera de uma hora.
 */
const https = require('https');
const { ErroCobranca } = require('./cobranca-erro');
const notas = require('./notas');

const UF = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
  MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 };
const UMA_HORA = 3600 * 1000;

// data e hora de Brasília com fuso, como a SEFAZ pede (2026-10-29T10:00:00-03:00)
function agoraBrasilia() {
  const d = new Date(Date.now() - 3 * UMA_HORA);
  return d.toISOString().slice(0, 19) + '-03:00';
}

// certificado (saída de certificado.tlsDe com o pacote fiscal) → opções de TLS mútuo do pacote
function mtlsDe(cert, opcoes) {
  if (!cert || !cert.key || !cert.cert) throw new ErroCobranca('sem_certificado', 'Não consegui abrir o certificado digital para falar com a Receita.', 422);
  return { chavePem: cert.key, certificadoPem: cert.cert, cadeiaPem: cert.ca || [], ca: opcoes && opcoes.ca };
}
const credenciais = (cert) => ({ chavePrivadaPem: cert.key, certificadoPem: cert.cert });

let agenteTeste = null;
/*
 * Uma chamada SOAP pelo pacote fiscal, com os erros em português.
 * end: { url, wsdl, operacao? } (de fiscal.enderecoServico). opcoes.inseguroSoParaTeste: só com a Receita simulada.
 */
async function chamarSefaz(fiscal, end, xmlMsg, cert, opcoes) {
  const o = { url: end.url, wsdl: end.wsdl, operacao: end.operacao, xmlMsg, mtls: mtlsDe(cert, opcoes), timeoutMs: 40000 };
  if (opcoes && opcoes.inseguroSoParaTeste) o.agent = agenteTeste || (agenteTeste = new https.Agent({ rejectUnauthorized: false }));
  try {
    return await fiscal.chamar(o);
  } catch (e) {
    const m = String((e && e.message) || e);
    const cod = String((e && e.code) || '');
    if (/^HTTP 5\d\d/.test(m)) throw new ErroCobranca('indisponivel', 'O serviço da SEFAZ está indisponível agora (' + m.slice(5, 8) + '). Tente de novo em alguns minutos.', 503);
    if (/^HTTP 403/.test(m)) throw new ErroCobranca('certificado_recusado', 'A SEFAZ recusou o certificado digital (403). Confira se é o A1 da empresa e se não venceu.', 503);
    if (/^HTTP /.test(m)) throw new ErroCobranca('resposta', 'A SEFAZ respondeu com erro: ' + m.slice(0, 160), 502);
    if (/certificate|self.signed|issuer|CERT_/i.test(cod + ' ' + m)) throw new ErroCobranca('tls', 'Não consegui validar o certificado da SEFAZ (' + (cod || m) + '). Atualize o Klistocch para receber a cadeia ICP-Brasil.', 503);
    if (/nfeResultMsg/.test(m)) throw new ErroCobranca('resposta', 'Resposta inesperada da SEFAZ.', 502);
    throw Object.assign(new ErroCobranca('sem_conexao', 'Sem conexão com a SEFAZ. Tente de novo quando a internet voltar.', 503), { talvezEnviado: true });
  }
}

// endereço do Ambiente Nacional (ou o da Receita simulada nos testes)
function enderecoNacional(fiscal, c, servico, urls) {
  if (!UF[c.uf]) throw new ErroCobranca('config', 'Escolha a UF da empresa em Configurações → Empresa.', 422);
  const e = fiscal.enderecoServico(c.uf, c.ambiente === 'producao' ? 1 : 2, servico);
  const teste = urls && (servico === 'distribuicaoDFe' ? urls.dist : urls.evento);
  return teste ? Object.assign({}, e, { url: teste }) : e;
}

// ---------- mensagens (pelo pacote fiscal) ----------
function pedidoDist(fiscal, c, ultNSU) {
  return fiscal.distPorUltNsu({ ambiente: c.ambiente === 'producao' ? 1 : 2, cnpj: c.cnpj, cUFAutor: String(UF[c.uf]), ultNSU: String(ultNSU || '0').replace(/^0+(?=\d)/, '') });
}
function eventoCiencia(fiscal, c, chave, cert) {
  const ev = fiscal.gerarEventoManifestacao({ ambiente: c.ambiente === 'producao' ? 1 : 2, chave, cnpj: c.cnpj, dhEvento: agoraBrasilia(), manifestacao: 'ciencia' });
  return fiscal.assinarEvento(ev.xml, credenciais(cert));
}

// ---------- rotina ----------
function lerResumo(fiscal, xml) {
  const r = fiscal.lerResumoNfe(xml);
  return {
    chave: r.chave,
    emitente: { cnpj: r.documentoEmitente, nome: notas.desescapa(r.nomeEmitente) },
    emissao: r.dhEmi.slice(0, 10),
    valor: r.valor || 0,
    situacao: String(r.situacao), // 1 autorizada, 2 denegada, 3 cancelada
  };
}

/*
 * Uma rodada: consulta enquanto houver documentos (até 10 lotes), guarda notas e resumos,
 * manda a ciência das notas novas. Estado em cfg.nfe (gravado pelo chamador).
 * ctx: { fiscal, db, aplicar, cfg (aberto), certificado (certificado.tlsDe com o pacote fiscal), urls?, opcoesTls?, forcar? }
 */
async function rodada(ctx) {
  const fiscal = ctx.fiscal;
  if (!fiscal) throw new ErroCobranca('sem_fiscal', 'Esta instalação do Klistocch precisa do Node 22.18 ou mais novo para falar com a Receita. Atualize o Klistocch.', 503);
  const c = ctx.cfg.nfe;
  const est = c.estado || (c.estado = {});
  const res = { lotes: 0, notas: 0, resumos: 0, ciencias: 0, mensagem: '' };
  if (est.aguardarAte && Date.now() < est.aguardarAte && !ctx.forcar) {
    res.mensagem = 'Aguardando a Receita liberar nova consulta.';
    return res;
  }
  const endDist = enderecoNacional(fiscal, c, 'distribuicaoDFe', ctx.urls);
  const endEvento = enderecoNacional(fiscal, c, 'recepcaoEventoNacional', ctx.urls);
  est.pendentes = est.pendentes || {};
  for (let i = 0; i < 10; i++) {
    const t = await chamarSefaz(fiscal, endDist, pedidoDist(fiscal, c, est.ultNSU || '0'), ctx.certificado, ctx.opcoesTls);
    let r;
    try { r = fiscal.lerRetornoDistDfe(t); } catch (e) { throw new ErroCobranca('resposta', 'Resposta inesperada da Receita.', 502); }
    if (!r.cStat) throw new ErroCobranca('resposta', 'Resposta inesperada da Receita.', 502);
    res.lotes++;
    est.ultimo = { em: new Date().toISOString(), cStat: r.cStat, xMotivo: r.xMotivo };
    if (r.cStat === '656') { est.aguardarAte = Date.now() + UMA_HORA; res.mensagem = 'A Receita pediu para esperar uma hora (consumo indevido).'; break; }
    if (r.ultNSU) est.ultNSU = r.ultNSU;
    if (r.cStat === '137') { est.aguardarAte = Date.now() + UMA_HORA; break; }
    if (!fiscal.temDocumentos(r.cStat)) { res.mensagem = 'Receita: ' + r.cStat + ' ' + r.xMotivo; est.aguardarAte = Date.now() + UMA_HORA; break; }
    for (const d of r.documentos) {
      if (d.tipo === 'procNFe') {
        try {
          const nota = notas.lerNFe(d.xml);
          // a Receita também entrega notas em que a empresa é só transportadora ou autorizada: não são compras
          if (nota.destinatario && nota.destinatario !== c.cnpj) { delete est.pendentes[nota.chave]; res.ignoradas = (res.ignoradas || 0) + 1; continue; }
          notas.guardarNota(ctx, nota, 'receita'); res.notas++;
          delete est.pendentes[nota.chave]; // só depois de guardar: se der erro, continua pendente e volta na próxima consulta
        } catch (e) { /* xml estranho: segue */ }
      } else if (d.tipo === 'resNFe') {
        const s = lerResumo(fiscal, d.xml);
        if (!s.chave) continue;
        const ja = ctx.db.cols.notas[s.chave];
        if (!ja || ja.resumo) {
          ctx.aplicar('set', 'notas', s.chave, { chave: s.chave, resumo: true, emitente: s.emitente, emissao: s.emissao, valor: s.valor, itens: [], origem: 'receita', situacao: s.situacao, importadaEm: new Date().toISOString().slice(0, 10) });
          res.resumos++;
        }
        if (s.situacao === '1' && !est.pendentes[s.chave] && !(ja && !ja.resumo)) est.pendentes[s.chave] = { desde: Date.now(), ciencia: false };
      } else if (d.tipo === 'procEventoNFe' || d.tipo === 'resEvento') {
        // cancelamento pelo fornecedor
        const ev = fiscal.lerResumoEvento(d.xml);
        if (ev.tipoEvento === '110111') {
          if (ctx.db.cols.notas[ev.chave]) { notas.tirarPrecoDaNota(ctx, ev.chave); ctx.aplicar('update', 'notas', ev.chave, { cancelada: true }); }
          if (ctx.db.cols.contasPagar) require('./financeiro').cancelarContasDaNota(ctx, ev.chave);
          delete est.pendentes[ev.chave];
        }
      }
    }
    if (fiscal.proximaConsulta(r).getTime() > Date.now() || !r.maxNSU || Number(r.ultNSU) >= Number(r.maxNSU)) { est.aguardarAte = Date.now() + UMA_HORA; break; }
  }
  // ciência das notas novas (até 20 por lote)
  const semCiencia = Object.keys(est.pendentes).filter((k) => !est.pendentes[k].ciencia).slice(0, 20);
  if (semCiencia.length) {
    const eventos = semCiencia.map((ch) => eventoCiencia(fiscal, c, ch, ctx.certificado));
    const lote = fiscal.envEvento(Number(String(Date.now()).slice(-15)), eventos);
    const t = await chamarSefaz(fiscal, endEvento, lote, ctx.certificado, ctx.opcoesTls);
    const r = fiscal.lerRetornoEvento(t);
    const porChave = {};
    for (const ev of r.eventos) if (ev.chave) porChave[ev.chave] = ev;
    for (const ch of semCiencia) {
      const ev = porChave[ch];
      // 135 registrado; 573 duplicidade (já tinha ciência); 596 fora do prazo
      if (ev && (fiscal.eventoRegistrado(ev.cStat) || ev.cStat === '573')) { est.pendentes[ch].ciencia = true; delete est.pendentes[ch].erro; res.ciencias++; }
      else if (ev && ev.cStat === '596') delete est.pendentes[ch];
      else est.pendentes[ch].erro = ev ? ev.cStat + ' ' + ev.xMotivo : r.cStat + ' ' + r.xMotivo;
    }
    // o XML completo chega nos próximos lotes (na próxima consulta, daqui a uma hora)
  }
  // pendências antigas (mais de 7 dias sem XML) saem da fila
  for (const k of Object.keys(est.pendentes)) if (Date.now() - est.pendentes[k].desde > 7 * 24 * UMA_HORA) delete est.pendentes[k];
  return res;
}

module.exports = { rodada, pedidoDist, eventoCiencia, chamarSefaz, mtlsDe, credenciais, agoraBrasilia, UF };
