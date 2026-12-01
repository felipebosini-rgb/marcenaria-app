'use strict';
/*
 * Chamada à API do Claude (Messages API), por HTTPS direto, sem pacote npm (decisão P8 do plano: o servidor não tem
 * dependências). Usada só pela atendente do WhatsApp (atendente.js).
 *
 *  - Chave: variável KLISTOCCH_CLAUDE_CHAVE da implantação (nunca no config.json nem na tela, nunca no log).
 *  - Tentativas: 429, 5xx, 529 (sobrecarga) e falha de rede repetem até 3 vezes, com espera crescente (respeita
 *    retry-after até 20 s). 400, 401, 403 e 404 não repetem.
 *  - Gasto: cada resposta soma o custo (tabela PRECO, US$ por milhão de tokens) no arquivo whatsapp/gasto.json da pasta
 *    dos dados, por dia (horário de Brasília). Passou do limite do dia: recusa antes de chamar (ErroCobranca
 *    'limite_gasto'), e a atendente passa as conversas para uma pessoa.
 *
 * Pedido: { modelo, sistema: [blocos], ferramentas, mensagens, esforco, maxTokens }
 * Resposta: o JSON da API (content, stop_reason, usage) + custoUsd.
 */
const fs = require('fs');
const path = require('path');
const { pedir } = require('../provedor-http');
const { ErroCobranca } = require('../cobranca-erro');

const VERSAO_API = '2026-10-21';
const MODELO_ATENDIMENTO = 'claude-haiku-5-5';
const MODELO_EQUIPE = 'claude-sonnet-5-5';
// US$ por milhão de tokens: entrada, saída, leitura de cache, gravação de cache (5 min). Conferir no piloto.
// Haiku 5.5: esta tabela vale até 100 mil tokens de entrada (a atendente fica bem abaixo disso).
const PRECO = {
  'claude-haiku-5-5': { ent: 0.10, sai: 0.50, cacheLe: 0.01, cacheGrava: 0.125 },
  'claude-sonnet-5-5': { ent: 2, sai: 10, cacheLe: 0.10, cacheGrava: 2.5 },
};
const TENTATIVAS = 3;
const diaBrasilia = (d) => new Date((d || new Date()).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);

function custo(modelo, uso) {
  const p = PRECO[modelo] || PRECO[MODELO_EQUIPE];
  const u = uso || {};
  return ((u.input_tokens || 0) * p.ent + (u.output_tokens || 0) * p.sai + (u.cache_read_input_tokens || 0) * p.cacheLe + (u.cache_creation_input_tokens || 0) * p.cacheGrava) / 1e6;
}

/*
 * o: { chave, base (só nos testes), dir (pasta whatsapp/ dos dados), limiteDia: () => US$, esperaMs (testes) }
 */
function criar(o) {
  const arqGasto = path.join(o.dir, 'gasto.json');
  // gasto do dia (o limite vale para ele) e de cada mês (para o fornecedor cobrar o excedente; guarda 24 meses).
  // A transcrição dos áudios (OpenAI) conta no mesmo limite e no mesmo mês (módulo da atendente, 30/11/2026).
  let gasto = { dia: '', usd: 0, pedidos: 0, transcricoes: 0, meses: {} };
  try { gasto = Object.assign(gasto, JSON.parse(fs.readFileSync(arqGasto, 'utf8'))); } catch (e) { /* primeiro uso */ }
  if (!gasto.meses || typeof gasto.meses !== 'object') gasto.meses = {};
  const hoje = () => { const d = diaBrasilia(); if (gasto.dia !== d) Object.assign(gasto, { dia: d, usd: 0, pedidos: 0, transcricoes: 0 }); return gasto; };
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  function somar(usd, transcricao) {
    const g = hoje(), mes = g.dia.slice(0, 7);
    const m = g.meses[mes] || (g.meses[mes] = { usd: 0, pedidos: 0, transcricoes: 0, usdTranscricao: 0 });
    g.usd = r6(g.usd + usd); m.usd = r6(m.usd + usd);
    if (transcricao) { g.transcricoes++; m.transcricoes++; m.usdTranscricao = r6(m.usdTranscricao + usd); } else { g.pedidos++; m.pedidos++; }
    for (const k of Object.keys(g.meses).sort().slice(0, -24)) delete g.meses[k];
    try { fs.writeFileSync(arqGasto + '.tmp', JSON.stringify(g)); fs.renameSync(arqGasto + '.tmp', arqGasto); } catch (e) { console.error('Atendente: não consegui gravar o gasto do dia:', e.message); }
  }
  const pronto = () => !!o.chave;
  const limite = () => { const l = Number(o.limiteDia && o.limiteDia()); return l > 0 ? l : 0; };
  const estourou = () => limite() > 0 && hoje().usd >= limite();

  async function perguntar(p) {
    if (!o.chave) throw new ErroCobranca('sem_chave', 'A chave da API do Claude não está configurada no servidor (KLISTOCCH_CLAUDE_CHAVE).', 503);
    if (estourou()) throw new ErroCobranca('limite_gasto', 'A atendente chegou ao limite de gasto de hoje (US$ ' + limite().toFixed(2) + ').', 429);
    const corpo = { model: p.modelo, max_tokens: p.maxTokens || 4096, system: p.sistema, messages: p.mensagens, output_config: { effort: p.esforco || 'low' } };
    if (p.ferramentas && p.ferramentas.length) corpo.tools = p.ferramentas;
    const cab = { 'x-api-key': o.chave, 'anthropic-version': VERSAO_API };
    let ultimo = null;
    for (let t = 1; t <= TENTATIVAS; t++) {
      let r;
      try { r = await pedir({ url: (o.base || 'https://api.anthropic.com') + '/v1/messages', metodo: 'POST', cabecalhos: cab, corpo, tempoMs: 90000, nome: 'a API do Claude' }); }
      catch (e) { ultimo = e; if (t < TENTATIVAS) { await esperar(o, t, null); continue; } throw e; }
      if (r.status === 200 && r.json) {
        const usd = custo(p.modelo, r.json.usage);
        somar(usd);
        return Object.assign(r.json, { custoUsd: usd });
      }
      const msg = (r.json && r.json.error && r.json.error.message) || ('erro ' + r.status);
      if (r.status === 429 || r.status === 529 || r.status >= 500) {
        ultimo = new ErroCobranca('claude_fora', 'A API do Claude não respondeu (' + r.status + ').', 503);
        if (t < TENTATIVAS) { await esperar(o, t, r.cabecalhos && r.cabecalhos['retry-after']); continue; }
        throw ultimo;
      }
      // pedido errado ou chave recusada: não adianta repetir
      throw new ErroCobranca(r.status === 401 || r.status === 403 ? 'claude_chave' : 'claude_pedido', 'A API do Claude recusou o pedido (' + r.status + '): ' + String(msg).slice(0, 200), 502);
    }
    throw ultimo;
  }
  const gastoHoje = () => { const g = hoje(); return { limite: limite(), dia: g.dia, usd: g.usd, pedidos: g.pedidos, transcricoes: g.transcricoes }; };
  const gastoMeses = () => { hoje(); return JSON.parse(JSON.stringify(gasto.meses)); };
  return { perguntar, pronto, estourou, gastoHoje, gastoMeses, somarTranscricao: (usd) => somar(Number(usd) > 0 ? Number(usd) : 0, true) };
}

function esperar(o, tentativa, retryAfter) {
  const base = o.esperaMs != null ? o.esperaMs : 2000;
  const ra = Number(retryAfter);
  const ms = ra > 0 && o.esperaMs == null ? Math.min(ra * 1000, 20000) : base * tentativa;
  return new Promise((ok) => setTimeout(ok, ms));
}

module.exports = { criar, custo, diaBrasilia, MODELO_ATENDIMENTO, MODELO_EQUIPE, VERSAO_API, PRECO };
