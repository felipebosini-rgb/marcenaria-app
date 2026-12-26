'use strict';
/*
 * Travas de senha errada e de chave errada guardadas em disco (travas.json, na pasta dos dados).
 * Antes os contadores viviam só na memória: reiniciar o servidor zerava a trava de quem estava tentando adivinhar.
 *  - Cada mapa (ip, usuario, chave) é um Map que quem usa (acesso.js, server.js) altera direto; aqui só se lê e se grava.
 *  - marcar(true) (uma trava que acabou de ligar) grava já, salvo se a última gravação URGENTE terminou há menos de 1 s:
 *    aí agenda para completar esse 1 s. A gravação comum (marcar(false)) não conta nesse 1 s. Trava liberada com gravação
 *    comum pendente grava já e cancela a comum. marcar(false) agenda uma gravação em 1 s (um timer só).
 *    A gravação agendada leva o estado do momento.
 *  - Na leitura sai a entrada malformada e a que já não vale. Relógio que andou para trás não deixa ninguém travado
 *    para sempre: o início vira "agora" e o fim fica no máximo a janela (janelaMs; sem ele, 15 min) à frente.
 *  - Nunca grava senha nem chave digitada: só endereço, nome de usuário e contadores.
 */
const fs = require('fs');
const { gravarArquivoSeguro } = require('./arquivo');

const JANELA_MS = 15 * 60000; // entrada que já não vale há mais que isso sai na leitura
const MAX_CHAVE = 200;        // maior chave conhecida: resto é lixo
const MAX_ENTRADAS = 5000;    // por mapa, as mais novas
const ADIA_MS = 1000;         // contagem comum grava com esse atraso

function entradaOk(e) {
  const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  return !!e && typeof e === 'object' && num(e.n) && num(e.ini) && num(e.ate);
}

function criar(arq, opcoes) {
  const avisar = (opcoes && opcoes.avisar) || ((t) => console.error('AVISO: ' + t));
  const janela = opcoes && Number.isFinite(opcoes.janelaMs) && opcoes.janelaMs > 0 ? opcoes.janelaMs : JANELA_MS;
  const mapas = new Map(); // nome → Map(chave → { n, ini, ate })
  let tmr = null;
  // instante (performance.now, ms) em que terminou a última gravação urgente (marcar(true)); a comum não conta.
  // Começa em -Infinity: a primeira trava vai na hora, mesmo com o servidor recém-ligado (performance.now começa perto de 0).
  let ultimaUrgente = -Infinity;

  function carregar() {
    if (!fs.existsSync(arq)) return; // primeira vez: vazio, sem aviso
    let j = null;
    try { j = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || !j.mapas || typeof j.mapas !== 'object') {
      avisar('O arquivo de travas (travas.json) está ilegível. As travas começam vazias; quem estava travado pode tentar de novo.');
      return;
    }
    const agora = Date.now();
    for (const [nome, lista] of Object.entries(j.mapas)) {
      if (!Array.isArray(lista)) continue;
      const m = new Map();
      for (const par of lista) {
        if (!Array.isArray(par) || par.length !== 2) continue;
        const k = par[0], e = par[1];
        if (typeof k !== 'string' || k.length > MAX_CHAVE || !entradaOk(e)) continue;
        const ini = Math.min(e.ini, agora), ate = Math.min(e.ate, agora + janela);
        if (ate <= agora && agora - ini > janela) continue; // já não vale
        m.set(k, { n: e.n, ini, ate });
      }
      mapas.set(nome, m);
    }
  }
  carregar();

  // o Map do nome, sempre o mesmo objeto
  function mapa(nome) {
    let m = mapas.get(nome);
    if (!m) { m = new Map(); mapas.set(nome, m); }
    return m;
  }

  // urgente: veio de marcar(true); cancela o timer pendente (comum ou urgente) e marca ultimaUrgente ao terminar
  function gravar(urgente) {
    clearTimeout(tmr); tmr = null;
    const saida = {};
    for (const [nome, m] of mapas) saida[nome] = [...m].slice(-MAX_ENTRADAS); // os mais novos ficam no fim do Map
    try { gravarArquivoSeguro(arq, JSON.stringify({ v: 1, mapas: saida })); }
    catch (e) { console.error('Erro ao gravar as travas (travas.json): ' + e.message); } // a trava em memória continua valendo
    if (urgente) ultimaUrgente = performance.now();
  }

  function marcar(urgente) {
    if (urgente) {
      const falta = ultimaUrgente + ADIA_MS - performance.now();
      if (falta <= 0) { gravar(true); return; } // grava já; se havia gravação comum pendente, ela sai junto (gravar cancela o timer)
      if (tmr) return; // já tem gravação agendada: ela leva o estado do momento
      tmr = setTimeout(() => gravar(true), falta);
      if (tmr.unref) tmr.unref();
      return;
    }
    if (tmr) return;
    tmr = setTimeout(() => gravar(false), ADIA_MS);
    if (tmr.unref) tmr.unref();
  }

  // grava o que estiver pendente (desligar o servidor)
  function encerrar() { if (tmr) gravar(false); }

  return { mapa, marcar, encerrar };
}

module.exports = { criar };
