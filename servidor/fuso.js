'use strict';
/*
 * Horário da empresa para as rotinas que falam com o cliente (atendente, aprovações, Claude).
 * Fora do porteiro: sempre Brasília (UTC−3, sem horário de verão desde 2019), como era antes. O relógio da máquina
 * não entra. No porteiro: o processo da empresa recebe o TZ dela, e o deslocamento sai daí.
 * local(d) devolve um Date deslocado: toISOString() mostra a hora local da empresa. Serve para ler dia e hora;
 * nada fiscal usa este módulo (sefaz.js e fiscal-regras.js ficam com o próprio cálculo).
 */
const { PORTEIRO } = require('./ambiente');

// minutos a somar em UTC para chegar à hora local da empresa
function deslocamentoMin(d) {
  return PORTEIRO ? -d.getTimezoneOffset() : -180;
}

function local(d) {
  const base = new Date(d == null ? Date.now() : d);
  return new Date(base.getTime() + deslocamentoMin(base) * 60000);
}

module.exports = { local, deslocamentoMin };
