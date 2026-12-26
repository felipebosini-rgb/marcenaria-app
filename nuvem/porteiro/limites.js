'use strict';
/*
 * Limites do porteiro da nuvem: tamanho máximo do corpo por caminho e tentativas erradas somadas entre TODAS as empresas.
 *  - maxCorpo(caminho): bytes. Caminho fora da lista leva 2 MB.
 *  - Senha errada (login): contada por endereço (chaveIp: IPv6 pela faixa /64). 60 erros em 1 h travam o endereço por 1 h,
 *    desde o erro que completou os 60. Em andamento: cada pedido que passou conta até a resposta, para que 1000 pedidos
 *    ao mesmo tempo não passem antes da primeira resposta.
 *  - Chave do campo (x-chave dos celulares): conta cada par (empresa, chave) uma vez só por endereço, para um celular
 *    esquecido com a chave velha repetindo o mesmo erro o dia todo não travar o escritório. A marca é HMAC-SHA256 com um
 *    segredo de 32 bytes criado na partida: a chave nunca vai para o disco nem para log. Chave que já funcionou para a
 *    empresa continua passando, mesmo com o endereço travado ou num endereço novo (celular em 4G troca de endereço).
 *  - Só os contadores (n, ini, ate) vão para travas.json (travas.js). Em andamento, marcas erradas e marcas que
 *    funcionaram ficam só na memória.
 */
const crypto = require('crypto');
const travas = require('../../servidor/travas');
const { chaveIp, podar } = require('../../servidor/acesso');

const MB = 1024 * 1024;
const LIMITES = new Map([
  ['/api/login', 65536], ['/api/sair', 65536], ['/webhooks/focus', 65536],
  ['/webhooks/asaas', 256 * 1024], ['/webhooks/whatsapp', MB],
  ['/api/arquivo', 400 * MB], ['/api/axiordos/versao', 400 * MB], ['/api/import', 50 * MB],
  ['/api/foto', 20 * MB], ['/api/certificado', 16 * MB], ['/api/notas/xml', 10 * MB],
]);
const PADRAO = 2 * MB;

const MAX = 60;                 // erros (ou em andamento) por endereço que travam
const JANELA = 3600000;         // 1 h: janela e tempo da trava
const MAX_MARCAS_IP = 200;      // marcas erradas guardadas por endereço
const MAX_IPS_MARCAS = 5000;    // endereços com marcas erradas guardadas
const MAX_FUNCIONARAM = 500;    // chaves que já funcionaram, por empresa

const SEGREDO = crypto.randomBytes(32); // novo a cada partida do servidor

function maxCorpo(caminho) {
  return LIMITES.has(caminho) ? LIMITES.get(caminho) : PADRAO;
}

function marca(empresaId, chave) {
  return crypto.createHmac('sha256', SEGREDO).update(empresaId + '|' + chave).digest('hex');
}

// erros da janela; quem passou da janela sem estar travado recomeça do zero (aqui conta 0)
function contagem(e, t0) {
  return e && t0 - e.ini <= JANELA ? e.n : 0;
}

function criarTentativas(opcoes) {
  const o = opcoes || {};
  if (typeof o.arq !== 'string' || o.arq === '') throw new Error('criarTentativas: falta o arquivo de travas (arq)');
  const agora = typeof o.agora === 'function' ? o.agora : () => Date.now();
  const t = travas.criar(o.arq, { avisar: o.avisar, janelaMs: JANELA });
  const login = t.mapa('login');
  const campo = t.mapa('campo');
  const emAndLogin = new Map(); // endereço → pedidos de login que passaram e ainda não tiveram resposta
  const emAndChave = new Map(); // endereço → pedidos com chave que passaram e ainda não tiveram resposta
  const erradas = new Map();    // endereço → Map(marca → true): marcas erradas já contadas
  const funcionaram = new Map(); // empresaId → Map(marca → true): chaves que já funcionaram nela, em qualquer endereço

  // soma um erro; ao completar 60 (sem estar travado) trava 1 h desde este erro. Devolve true se acabou de travar.
  function somaErro(mapa, k) {
    const t0 = agora();
    const antes = mapa.get(k);
    const estavaTravado = !!(antes && antes.ate > t0);
    let e = antes;
    if (!e || (!estavaTravado && t0 - e.ini > JANELA)) e = { n: 0, ini: t0, ate: 0 };
    e.n += 1;
    if (e.n >= MAX && !(e.ate > t0)) e.ate = t0 + JANELA;
    mapa.delete(k); mapa.set(k, e); // o mais novo vai para o fim
    podar(mapa, t0);
    const travou = !estavaTravado && e.ate > t0;
    t.marcar(travou);
    return travou;
  }

  function sai(mapa, k) {
    const n = mapa.get(k) || 0;
    if (n <= 1) mapa.delete(k); else mapa.set(k, n - 1);
  }

  // ---------- senha (login) ----------
  function podeLogin(ip) {
    const k = chaveIp(ip), t0 = agora();
    const e = login.get(k);
    if (e && e.ate > t0) return false;
    const and = emAndLogin.get(k) || 0;
    if (contagem(e, t0) + and >= MAX) return false;
    emAndLogin.set(k, and + 1);
    return true;
  }

  // errou = a resposta foi 401 (senha errada)
  function fimLogin(ip, errou) {
    const k = chaveIp(ip);
    sai(emAndLogin, k);
    if (errou) somaErro(login, k);
  }

  // ---------- chave do campo (x-chave) ----------
  // pode: false → 429 sem chamar a empresa; contada: true se entrou em andamento (fimChave tira)
  function podeChave(ip, empresaId, chave) {
    const k = chaveIp(ip), t0 = agora(), m = marca(empresaId, chave);
    const fe = funcionaram.get(empresaId);
    if (fe && fe.has(m)) return { pode: true, contada: false };
    const e = campo.get(k);
    if (e && e.ate > t0) return { pode: false, contada: false };
    const and = emAndChave.get(k) || 0;
    if (contagem(e, t0) + and >= MAX) return { pode: false, contada: false };
    emAndChave.set(k, and + 1);
    return { pode: true, contada: true };
  }

  // resultado: 'certa' (entra nas que funcionaram), 'errada' (sai delas e, se a marca é nova para o endereço, soma 1),
  // 'nada' (só tira o em andamento)
  function fimChave(ip, empresaId, chave, contada, resultado) {
    const k = chaveIp(ip), m = marca(empresaId, chave);
    if (contada) sai(emAndChave, k);
    if (resultado === 'certa') {
      let fe = funcionaram.get(empresaId);
      if (!fe) { fe = new Map(); funcionaram.set(empresaId, fe); }
      fe.delete(m); fe.set(m, true);
      if (fe.size > MAX_FUNCIONARAM) fe.delete(fe.keys().next().value);
    } else if (resultado === 'errada') {
      const fe = funcionaram.get(empresaId);
      if (fe) fe.delete(m);
      let marcas = erradas.get(k);
      if (!marcas) {
        marcas = new Map();
        erradas.set(k, marcas);
        if (erradas.size > MAX_IPS_MARCAS) erradas.delete(erradas.keys().next().value);
      }
      if (!marcas.has(m)) {
        marcas.set(m, true);
        if (marcas.size > MAX_MARCAS_IP) marcas.delete(marcas.keys().next().value);
        if (somaErro(campo, k)) erradas.delete(k); // ao travar, a lista deste endereço sai da memória
      }
    }
  }

  function encerrar() { t.encerrar(); }

  return { podeLogin, fimLogin, podeChave, fimChave, encerrar };
}

module.exports = { maxCorpo, criarTentativas, MAX, JANELA };
