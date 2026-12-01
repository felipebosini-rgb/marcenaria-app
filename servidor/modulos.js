'use strict';
/*
 * Módulos vendidos à parte (pedido do Felipe, 30/11/2026; plano /planos/atendente-modulo.md).
 * Quem liga é o fornecedor, no servidor: a linha KLISTOCCH_MODULOS do .env da instalação (nomes separados por vírgula).
 * A empresa não liga nem desliga daqui (as chaves de Configurações › Módulos são outra coisa: escondem o que ela não usa).
 * Mudou a linha: religar o servidor (docker compose up -d). Quando existir o painel unificado do fornecedor, ele passa a
 * decidir e esta lista vira só o ponto de partida.
 *
 * Catálogo de hoje:
 *   atendente  Atendente de WhatsApp: a IA que responde, transcrição dos áudios, questionário de primeiro uso, visitas com
 *              aprovação, lembretes e pedidos de orçamento. Sem ele, o WhatsApp oficial só recebe e a equipe responde.
 */
const CATALOGO = { atendente: 'Atendente de WhatsApp' };

function criar(env) {
  const lidos = String((env && env.KLISTOCCH_MODULOS) || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const ligados = new Set();
  for (const k of lidos) {
    if (CATALOGO[k]) ligados.add(k);
    else console.error('KLISTOCCH_MODULOS: módulo "' + k + '" não existe (ignorado). Existem: ' + Object.keys(CATALOGO).join(', ') + '.');
  }
  return {
    tem: (k) => ligados.has(k),
    lista: () => [...ligados].sort(),
  };
}

module.exports = { criar, CATALOGO };
