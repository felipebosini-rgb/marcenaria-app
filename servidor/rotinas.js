'use strict';
/*
 * Quando a empresa está ocupada e quando precisa acordar (o porteiro desliga o servidor parado e o liga no pedido
 * seguinte, ou na hora marcada). calcular(e) é função pura: não lê disco nem relógio além de e.agora.
 *   ocupado        há trabalho em andamento: não pode fechar agora.
 *   proximaTarefa  ISO da próxima hora em que algo precisa rodar sem esperar pedido, ou null. Nunca antes de agora + 1 min.
 * Coleções podem vir vazias ou com registro nulo e estranho: nada disso lança.
 */
const fuso = require('./fuso');

const MIN = 60 * 1000, HORA = 60 * MIN, DIA = 24 * HORA;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const valores = (c) => (isObj(c) || Array.isArray(c) ? Object.values(c) : []);
// número (ms) ou texto de data (ISO); o que não for data vira NaN, e NaN nunca passa numa comparação
const ms = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);
const diaMenos = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') - n * DIA).toISOString().slice(0, 10);

function calcular(e) {
  const x = isObj(e) ? e : {};
  const agora = typeof x.agora === 'number' && Number.isFinite(x.agora) ? x.agora : Date.now();
  const hoje = fuso.local(agora).toISOString().slice(0, 10);
  const cand = []; // horas (ms) em que algo precisa rodar

  let ocupado = !!(x.emAndamento > 0 || x.consultandoReceita || x.verificandoBoletos || x.backupRodando || x.whatsappOcupado);

  // NF-e: a consulta da Receita espera o aguardarAte (até 24 h); sem ele, uma hora
  if (isObj(x.nfe) && x.nfe.ligado) {
    const ate = isObj(x.nfe.estado) ? ms(x.nfe.estado.aguardarAte) : NaN;
    cand.push(ate > agora && ate - agora <= DIA ? ate : agora + HORA);
  }

  // cobranças: o Asaas é conferido a cada 3 h (verificarAuto)
  const temAberta = valores(x.projetos).some((p) => isObj(p) && Array.isArray(p.parcelas) &&
    p.parcelas.some((par) => isObj(par) && isObj(par.cobranca) && par.cobranca.id && !['paga', 'cancelada'].includes(par.cobranca.status)));
  if (x.cobrancaPronta && temAberta) cand.push((x.ultimaVerificacaoMs || agora) + 3 * HORA);

  // notas: a emissão em andamento; a consulta do provedor a cada 10 min; o XML que falta, a cada hora
  for (const n of valores(x.notasFiscais)) {
    if (!isObj(n)) continue;
    const idade = agora - ms(n.emitidaEm);
    if (n.provedor && n.status === 'enviando') {
      if (idade < 15 * MIN) ocupado = true;
      else if (idade < 2 * DIA) cand.push(agora + 10 * MIN);
    }
    if ((n.status === 'autorizada' || n.status === 'cancelada') && n.faltaXml && idade < 7 * DIA) cand.push(agora + HORA);
  }

  if (x.whatsappAtivo) {
    // pedido de aprovação da atendente pendente: a equipe ainda pode responder
    for (const a of valores(x.aprovacoes)) {
      if (isObj(a) && a.status === 'pendente' && agora - ms(a.criadaEm) < 7 * DIA) ocupado = true;
    }
    // visita técnica: lembrete de véspera (data futura) e pergunta "virar projeto?" (até 7 dias atrás, ou hoje)
    const seteDiasAtras = diaMenos(hoje, 7);
    const precisa = valores(x.compromissos).some((k) => isObj(k) && k.tipo === 'visita_tecnica' && !k.cancelado && (
      (typeof k.data === 'string' && k.data > hoje && !k.lembreteEm) ||
      (k.solicitacaoId && !k.perguntouProjetoEm && typeof k.data === 'string' && k.data >= seteDiasAtras && k.data <= hoje)));
    if (precisa) cand.push(agora + HORA);
  }

  let proximaTarefa = null;
  const validos = cand.filter((t) => Number.isFinite(t));
  if (validos.length) proximaTarefa = new Date(Math.max(Math.min(...validos), agora + MIN)).toISOString();
  return { ocupado, proximaTarefa };
}

module.exports = { calcular };
