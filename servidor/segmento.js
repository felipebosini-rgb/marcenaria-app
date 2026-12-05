'use strict';
/*
 * Segmento da empresa: marcenaria, estofaria ou os dois (pedido do Felipe, 04/12/2026; plano /planos/segmento-estofaria.md,
 * bloco A). A marcação diz o que o sistema mostra e usa: textos, NCM padrão da nota e o jeito da atendente do WhatsApp.
 *
 * Empresa sem a marcação (todas as que já existiam) é marcenaria: nada muda para ela.
 * Com os dois segmentos, cada projeto diz o seu (p.segmento); projeto sem o campo é marcenaria.
 * Com um só, o projeto segue o da empresa.
 */
const SEGMENTOS = { marcenaria: 'Marcenaria', estofaria: 'Estofaria' };
const ORDEM = Object.keys(SEGMENTOS);

// o que veio da tela → lista em ordem fixa, sem repetidos; null se veio algo que não é segmento ou veio vazio
function normalizar(v) {
  if (!Array.isArray(v)) return null;
  const s = new Set(v.map((x) => String(x || '').trim().toLowerCase()));
  if (!s.size || [...s].some((x) => !SEGMENTOS[x])) return null;
  return ORDEM.filter((k) => s.has(k));
}

// a lista gravada (cfg.empresa.segmentos no marcenaria-app); sem marcação ou com lixo, marcenaria
function daEmpresa(lista) {
  return normalizar(lista) || ['marcenaria'];
}

// segmento de um projeto: o dele, se tiver; senão o da empresa quando ela tem um só; senão marcenaria (projetos antigos)
function doProjeto(p, lista) {
  const seg = p && typeof p.segmento === 'string' ? p.segmento : '';
  if (SEGMENTOS[seg]) return seg;
  const l = daEmpresa(lista);
  return l.length === 1 ? l[0] : 'marcenaria';
}

module.exports = { SEGMENTOS, normalizar, daEmpresa, doProjeto };
