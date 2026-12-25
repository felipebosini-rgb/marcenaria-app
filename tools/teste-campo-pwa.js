// Marceneiro pelo link (?campo no navegador): manifesto, service worker e o que ele NUNCA guarda.
// Liga o servidor de verdade no modo nuvem e roda o sw.js num ambiente simulado (sem navegador).
// Também roda o web/shim.js da tela normal na nuvem num navegador de mentira, sem rede e com rede (contrato M2b).
// Provas: KL_SHIM=/caminho/shim.js node tools/teste-campo-pwa.js servidor (um shim com defeito tem de derrubar algum caso).
// Uso: node tools/teste-campo-pwa.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const nodeCrypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const WEB = path.join(RAIZ, 'web');
const DOM = 'klistocch.teste.app';
const porta = 19950 + Math.floor(Math.random() * 40);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 300)));
  if (!ok) falhas.push(nome);
}
function pedido(metodo, caminho, corpo, o) {
  o = o || {};
  return new Promise((ok, falha) => {
    const h = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https' };
    if (o.cookie) h.cookie = o.cookie;
    if (o.chave) h['x-chave'] = o.chave;
    let b = null;
    if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const r = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (res) => {
      const partes = []; res.on('data', (d) => partes.push(d));
      res.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: res.statusCode, t, j, h: res.headers }); });
    });
    r.on('error', falha); r.end(b || undefined);
  });
}

// ---------- o sw.js num "navegador" de mentira: fetch, caches e eventos ----------
// redeLigada: { on, codigo (todo pedido responde esse status, 502/503/504), atraso (ms antes de responder) }
// KL_SW=/caminho/sw.js roda outro sw.js (a prova com o sw.js antigo)
function simularSw(redeLigada) {
  const ouvintes = {}, guardado = new Map(), buscados = [], abertos = [], pulos = { n: 0 };
  const resposta = (corpo, st) => ({ ok: (st || 200) < 400, status: st || 200, type: 'basic', corpo, clone() { return resposta(corpo, st); } });
  const caixa = {
    put: async (k, r) => { guardado.set(typeof k === 'string' ? k : k.url, r); },
    add: async (req) => { const u = typeof req === 'string' ? req : req.url, p = new URL(u, 'https://' + DOM).pathname; if ((redeLigada.falhaAdd || []).indexOf(p) >= 0) throw new Error('add falhou'); guardado.set(p, resposta('rede:' + u)); },
  };
  const ctx = {
    self: { location: new URL('https://' + DOM + '/sw.js'), addEventListener: (n, f) => { ouvintes[n] = f; }, skipWaiting: async () => { pulos.n++; }, clients: { claim: async () => { } } },
    caches: { open: async (nome) => { abertos.push(nome); return caixa; }, keys: async () => [], delete: async () => true, match: async (k) => guardado.get(k) },
    fetch: async (req) => {
      buscados.push(req.url);
      if (!redeLigada.on) throw new Error('sem rede');
      if (redeLigada.atraso) await esp(redeLigada.atraso); // rede lenta: o service worker espera a resposta, sem limite de tempo
      const caminho = new URL(req.url).pathname;
      if (redeLigada.codigo) return resposta('erro do servidor ' + caminho, redeLigada.codigo);
      return resposta('rede:' + caminho);
    },
    Request: function (u) { this.url = u; },
    Response: function (corpo, o) { this.corpo = corpo; this.status = (o && o.status) || 200; },
    URL, Promise, console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(process.env.KL_SW ? path.resolve(process.env.KL_SW) : path.join(WEB, 'sw.js'), 'utf8'), ctx);
  // dispara um "fetch" e diz se o service worker respondeu (e com o quê) ou deixou passar direto
  async function pedir(caminho, o) {
    o = o || {};
    let resp = null;
    const ev = { request: { url: 'https://' + DOM + caminho, method: o.metodo || 'GET', mode: o.navegar ? 'navigate' : 'cors' }, respondWith: (p) => { resp = p; } };
    ouvintes.fetch(ev);
    if (!resp) return { passou: true };
    const r = await resp; await esp(5);
    return { passou: false, r };
  }
  return { ouvintes, guardado, buscados, abertos, pedir, pulos };
}

// ---------- tela normal na nuvem (contrato M2b): web/shim.js num navegador mínimo, sem servidor ----------
class Ev { constructor(t, o) { this.type = t; this.detail = o && o.detail; } }
class Url extends URL { static createObjectURL() { return 'blob:x'; } static revokeObjectURL() { } }
// elemento de mentira: guarda os filhos e o que foi pedido por querySelector (q), para o teste achar o formulário
function elFalso() {
  const el = { filhos: [], q: {}, ls: {}, setAttribute() { }, addEventListener(t, f) { el.ls[t] = f; }, appendChild(c) { el.filhos.push(c); return c; }, remove() { el.removido = true; }, style: {}, innerHTML: '', textContent: '', value: '', disabled: false, focus() { },
    querySelector(s) { return el.q[s] || (el.q[s] = elFalso()); } };
  return el;
}
function carregaShim() { return fs.readFileSync(process.env.KL_SHIM ? path.resolve(process.env.KL_SHIM) : path.join(WEB, 'shim.js'), 'utf8'); }
// indexedDB em memória (kv e fotos); leituraFalha = true faz toda leitura dar erro
function idbFalso() {
  const stores = { kv: new Map(), fotos: new Map() }, idb = { stores, leituraFalha: false };
  const depois = (f) => setTimeout(f, 0);
  const banco = {
    transaction(n) {
      const m = stores[n], t = {};
      t.objectStore = () => ({
        get(k) { const r = {}; depois(() => { if (idb.leituraFalha) { if (r.onerror) r.onerror(); return; } r.result = m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined; if (r.onsuccess) r.onsuccess(); }); return r; },
        put(v, k) { if (idb.falhaTela && n === 'kv' && k === 'tela') { depois(() => { if (t.onerror) t.onerror(); }); return {}; }
          // gravação lenta de kv/tela (atrasoTela ms): o valor já aparece na leitura, a conclusão espera; aoTerminarTela vê a janela antes dela
          if (idb.atrasoTela && n === 'kv' && k === 'tela') { m.set(k, JSON.parse(JSON.stringify(v))); setTimeout(() => { if (idb.aoTerminarTela) idb.aoTerminarTela(); if (t.oncomplete) t.oncomplete(); }, idb.atrasoTela); return {}; }
          m.set(k, JSON.parse(JSON.stringify(v))); depois(() => { if (t.oncomplete) t.oncomplete(); }); return {}; },
        delete(k) { m.delete(k); depois(() => { if (t.oncomplete) t.oncomplete(); }); return {}; },
        clear() { m.clear(); depois(() => { if (t.oncomplete) t.oncomplete(); }); return {}; },
      });
      return t;
    },
  };
  idb.open = () => { const r = {}; depois(() => { r.result = banco; if (r.onsuccess) r.onsuccess(); }); return r; };
  return idb;
}
// o servidor de mentira: ping, changes (com ou sem login), sessão (o que o teste mandar), sair, login, op
async function responde(m, caminho, opc) {
  if (!m.rede.on) throw new Error('sem rede');
  const so = caminho.split('?')[0];
  if (so === '/api/ping') {
    if (m.pingFalha) throw new Error('ping caiu');
    if (m.pingNuvem !== undefined) return { status: 200, json: { nuvem: m.pingNuvem, versao: m.versao } }; // 200, mas nuvem não é booleano (ponto 6)
    return { status: 200, json: { nuvem: !!m.nuvem, versao: m.versao } };
  }
  if (so === '/api/changes' && m.chave401) return { status: 401, json: { erro: 'chave' } };
  // alterações com since (correções 6, ponto 1; correções 7): como o servidor (server.js, /api/changes), since menor que o
  // primeiro registro (ou maior que o seq) responde a lista inteira, since=-1 inclusive; antes de m.mudancas.seq manda as
  // operações; a partir dele, nenhuma
  if (so === '/api/changes' && m.mudancas) {
    if (caminho === '/api/changes?since=-1' && m.inteiraAtraso) await esp(m.inteiraAtraso);
    if (caminho === '/api/changes?since=-1' && m.inteiraFalha) return { status: 503, json: null };
    const desde = Number((/since=(-?\d+)/.exec(caminho) || [0, 0])[1]), mu = m.mudancas, primeiro = mu.primeiro || 1, rec = mu.recorte || 'r1';
    if (desde < primeiro - 1 || desde > mu.seq) return { status: 200, json: { seq: mu.seq, full: true, cols: mu.cols || {}, recorte: rec, versao: m.versao } };
    return { status: 200, json: { seq: mu.seq, full: false, recorte: rec, ops: desde < mu.seq ? mu.ops : [] } };
  }
  if (so === '/api/changes') return (m.login401 || !m.logado) ? { status: 401, json: { erro: 'login' } } : { status: 200, json: { seq: 1, full: true, cols: m.cols || {}, recorte: 'r1', versao: m.versao } };
  if (so === '/api/all' && m.allAtraso) await esp(m.allAtraso);
  if (so === '/api/all' && m.allFalha) return { status: 503, json: null };
  if (so === '/api/all') return m.mudancas ? { status: 200, json: { seq: m.mudancas.seq, cols: m.mudancas.cols || {}, recorte: m.mudancas.recorte || 'r1' } } : { status: 200, json: { seq: 1, cols: m.cols || {}, recorte: 'r1', versao: m.versao } };
  if (so === '/api/info' && m.infoStatus) return { status: m.infoStatus, json: { erro: 'sem permissão' } };
  if (so === '/api/sessao') return m.sessao();
  if (so === '/api/sair') { if (m.sairFalha) return { status: 503, json: null }; if (m.sair401) return { status: 401, json: { erro: 'login' } }; m.logado = false; return { status: 200, json: { ok: true } }; }
  if (so === '/api/login') return m.loginOk ? { status: 200, json: { ok: true } } : { status: 401, json: { mensagem: 'Usuário ou senha errados.' } };
  if (so === '/api/op') {
    if (m.opAtraso) await esp(m.opAtraso);
    const corpoOp = opc && typeof opc.body === 'string' ? JSON.parse(opc.body) : {}; // a coleção da alteração: opRecusaColl recusa (403), opFalhaColl falha (503)
    if (m.opFalhaColl && corpoOp.coll === m.opFalhaColl) return { status: 503, json: null };
    if (m.opStatus || (m.opRecusaColl && corpoOp.coll === m.opRecusaColl)) return { status: m.opStatus || 403, json: m.opSemMensagem ? { erro: 'campo_nao_permitido' } : { mensagem: 'sem permissão' } };
    return m.opFalha ? { status: 503, json: null } : { status: 200, json: { ok: true, seq: 1 } };
  }
  return { status: 404, json: { erro: 'nao existe' } };
}
// o: { protocolo, host, campo, app, nuvem (resposta do ping), pingFalha, redeLigada, login401, loginOk, logado, versao, opFalha, cols, estado, sessao: () => resposta, kvTela }
// localStorage de mentira: guarda o que a tela grava (kl_chave); chave: valor já guardado (opcional)
function lsFalso(chave) { const s = new Map(); if (chave !== undefined) s.set('kl_chave', chave); return { getItem: (k) => (s.has(k) ? s.get(k) : null), setItem: (k, v) => { s.set(k, String(v)); } }; }
// sessionStorage de mentira: a recarga de cada versão é guardada na aba; ss (Map) é compartilhado entre aberturas
function ssFalso(mapa) { const s = mapa || new Map(); return { getItem: (k) => (s.has(k) ? s.get(k) : null), setItem: (k, v) => { s.set(k, String(v)); } }; }
function mundoShim(o) {
  const m = { reg: 0, recargas: 0, permsMudaram: 0, pronto: false, primeiroNuvem: undefined, ouvintes: {}, chamadas: [], rede: { on: o.redeLigada !== false }, nuvem: o.nuvem, pingFalha: !!o.pingFalha,
    login401: !!o.login401, loginOk: !!o.loginOk, logado: o.logado !== false, versao: o.versao || 'v1', opFalha: !!o.opFalha, pingNuvem: o.pingNuvem, cols: o.cols, idb: idbFalso(),
    sessao: o.sessao || (() => ({ status: 200, json: { perms: ['proj.ver', 'fin.ver'], admin: false } })) };
  m.idb.falhaTela = !!o.kvTelaFalha; // gravação de kv/tela que falha (ponto 9)
  m.idb.atrasoTela = o.atrasoTela || 0; // conclusão de kv/tela adiada (correções 5, ponto 2)
  m.idb.aoTerminarTela = () => { const f = fundoDeEntrar(m); m.janelaNaGravacao = f ? !f.removido : null; };
  m.opAtraso = o.opAtraso || 0; m.sairFalha = !!o.sairFalha; m.chave401 = !!o.chave401; m.infoStatus = o.infoStatus || 0;
  m.mudancas = o.mudancas; m.opStatus = o.opStatus || 0; m.sair401 = !!o.sair401; m.opRecusaColl = o.opRecusaColl || ''; m.opFalhaColl = o.opFalhaColl || ''; m.inteiraFalha = !!o.inteiraFalha; m.inteiraAtraso = o.inteiraAtraso || 0; m.allFalha = !!o.allFalha; m.allAtraso = o.allAtraso || 0; m.opSemMensagem = !!o.opSemMensagem; // correções 6: alterações do servidor com since, e status de /api/op
  if (o.kvTela !== undefined) m.idb.stores.kv.set('tela', JSON.parse(JSON.stringify(o.kvTela)));
  if (o.estado !== undefined) m.idb.stores.kv.set('estado', JSON.parse(JSON.stringify(o.estado)));
  const loc = { protocol: o.protocolo || 'https:', hostname: o.host || DOM, search: o.campo ? '?campo' : '', reload() {
    m.recargas++;
    const t = m.idb.stores.kv.get('tela');
    m.kvNaRecarga = t ? JSON.parse(JSON.stringify(t)) : null; // o que estava gravado no momento da recarga
    m.chamadasNaRecarga = m.chamadas.slice();
  } };
  m.ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, JSON, Object, Array, String, Number, Math, Uint8Array, Error, Date, RegExp,
    URL: Url, Event: Ev, CustomEvent: Ev, location: loc, unescape, encodeURIComponent, AbortController,
    crypto: { getRandomValues: (a) => nodeCrypto.randomFillSync(a) },
    navigator: { serviceWorker: { register: () => { m.reg++; return Promise.resolve(); } }, userAgent: '', onLine: o.onLine }, // onLine: rede do navegador (correções 6, ponto 2)
    localStorage: lsFalso(o.chaveGuardada), indexedDB: m.idb,
    document: { body: elFalso(), head: elFalso(), hidden: false, addEventListener() { }, createElement: elFalso, getElementsByTagName: () => [elFalso()] },
    matchMedia: () => ({ matches: false }), confirm: () => true, sessionStorage: ssFalso(o.ss),
    klPermsMudaram: () => { m.permsMudaram++; },
    fetch: async (caminho, opc) => { m.chamadas.push(opc.method + ' ' + caminho); const r = await responde(m, caminho, opc); return { status: r.status, json: async () => { if (r.json === undefined) throw new Error('sem corpo'); return r.json; } }; },
    dispatchEvent: (ev) => { m.eventos = (m.eventos || []).concat([ev.type]); },
    addEventListener: (tipo, f) => { m.ouvintes[tipo] = f; },
  };
  if (o.app) m.ctx.KlApp = { cfg: () => '{"addr":"","key":""}', req() { }, procurar() { }, salvarCfg() { } };
  m.ctx.window = m.ctx;
  vm.createContext(m.ctx);
  return m;
}
async function espera(cond, ms) { const fim = Date.now() + ms; while (Date.now() < fim) { if (cond()) return true; await esp(20); } return cond(); }
// roda o shim e espera a primeira mostra (notificar); o primeiro notificar já vê KL_NUVEM
async function sobe(m) {
  vm.runInContext(carregaShim(), m.ctx);
  const db = await m.ctx.claude.use('db');
  db.collection('projetos').onSnapshot(function (s) { if (!m.pronto) { m.pronto = true; m.primeiroNuvem = m.ctx.KL_NUVEM === true; m.metaPrimeiro = s.metadata; } });
  await espera(function () { return m.pronto; }, 6000);
  await esp(250);
  return m;
}
// a chamada pode rejeitar (sem rede e sem guardada): o caso então falha, não derruba o teste
async function apiSessao(m) { try { return await m.ctx.KlNet.api('GET', '/api/sessao'); } catch (e) { return { erro: String(e.message) }; } }
// a caixa de entrar (login) que a tela abriu: o elemento que tem o formulário #kl-login
function caixaDeEntrar(m) {
  const fundo = m.ctx.document.body.filhos.find((f) => f.filhos && f.filhos[0] && f.filhos[0].q && f.filhos[0].q['#kl-login']);
  return fundo ? fundo.filhos[0] : null;
}
// o fundo da caixa de entrar, mesmo fechado (removido vira true); null se a tela não abriu a caixa
function fundoDeEntrar(m) { return m.ctx.document.body.filhos.find((f) => f.filhos && f.filhos[0] && f.filhos[0].q && f.filhos[0].q['#kl-login']) || null; }
// ---------- service worker: a página e a tela (contrato M2b, ponto 7) ----------
async function instalaSw(rede) {
  const sw = simularSw(rede);
  await new Promise((ok) => sw.ouvintes.install({ waitUntil: (p) => p.then(ok, ok) }));
  return sw;
}
async function testaSwPagina() {
  const rede = { on: true };
  const sw = await instalaSw(rede);
  confere('sw: a instalação abre o cache klistocch-campo-v2', sw.abertos.indexOf('klistocch-campo-v2') >= 0, sw.abertos.join(','));
  await sw.pedir('/?campo', { navegar: true });
  const paginaAntes = sw.guardado.get('/index.html').corpo;
  const marca = await sw.pedir('/marca', { navegar: true });
  const shim = await sw.pedir('/shim.js', { navegar: true });
  const outro = await sw.pedir('/qualquer', { navegar: true });
  confere('sw: /marca navegada passa direto e não troca a página guardada', marca.passou && sw.guardado.get('/index.html').corpo === paginaAntes, 'página ' + sw.guardado.get('/index.html').corpo);
  confere('sw: /shim.js e outro endereço navegados passam direto e não trocam a página guardada', shim.passou && outro.passou && sw.guardado.get('/index.html').corpo === paginaAntes, 'página ' + sw.guardado.get('/index.html').corpo);
  const idx = await sw.pedir('/index.html', { navegar: true });
  confere('sw: /index.html navegado é a página (vai à rede e guarda)', !idx.passou && idx.r.corpo === 'rede:/index.html', idx.r && idx.r.corpo);
  const logo = await sw.pedir('/marca');
  confere('sw: /marca carregada como imagem segue guardada (a logo para o menu sem internet)', !logo.passou && sw.guardado.has('/marca'), [...sw.guardado.keys()].join(','));
  rede.codigo = 502;
  const logo502 = await sw.pedir('/marca');
  rede.codigo = 0;
  confere('sw: 502 da logo (fora da lista da tela) entrega o 502, sem trocar pela cópia', !logo502.passou && logo502.r.status === 502, logo502.r && logo502.r.status);

  // 502, 503 e 504 da página e de um arquivo da tela: a cópia guardada, com status 200
  const rede2 = { on: true };
  const sw2 = await instalaSw(rede2);
  await sw2.pedir('/?campo', { navegar: true }); // a cópia da página passa a ser 'rede:/'
  const det = [];
  let copiaOk = true;
  for (const codigo of [502, 503, 504]) {
    rede2.codigo = codigo;
    const p = await sw2.pedir('/?campo', { navegar: true });
    const a = await sw2.pedir('/shim.js');
    det.push(codigo + ': página ' + p.r.status + ' ' + p.r.corpo + ', shim ' + a.r.status + ' ' + a.r.corpo);
    if (!(p.r.status === 200 && p.r.corpo === 'rede:/' && a.r.status === 200 && a.r.corpo === 'rede:/shim.js')) copiaOk = false;
  }
  rede2.codigo = 0;
  confere('sw: 502, 503 e 504 entregam a cópia guardada da página e dos arquivos da tela', copiaOk, det.join(' | '));

  // sem cópia guardada (nada instalado): a resposta do servidor segue como está
  const sw3 = simularSw({ on: true, codigo: 502 });
  const semCopia = await sw3.pedir('/?campo', { navegar: true });
  const semCopiaArq = await sw3.pedir('/shim.js');
  confere('sw: 502 sem cópia guardada entrega a resposta do servidor (página e arquivo)', !semCopia.passou && semCopia.r.status === 502 && semCopiaArq.r.status === 502, (semCopia.r && semCopia.r.status) + ' ' + (semCopiaArq.r && semCopiaArq.r.status));

  // rede lenta (2,5 s) ainda é a resposta da rede: o service worker não desiste da rede por tempo
  const rede4 = { on: true, atraso: 2500 };
  const sw4 = await instalaSw(rede4);
  const lenta = await sw4.pedir('/?campo', { navegar: true });
  confere('sw: rede lenta (2,5 s) entrega a rede, não a cópia guardada', !lenta.passou && lenta.r.corpo === 'rede:/', lenta.r && lenta.r.corpo);
}

// preenche a caixa de entrar que a tela abriu e envia; false se a caixa não apareceu
async function enviaLogin(m) {
  const caixa = caixaDeEntrar(m);
  const f = caixa && caixa.q['#kl-login'];
  if (!f) return false;
  caixa.q['#kl-u'].value = 'felipe';
  caixa.q['#kl-s'].value = 'senha-forte-123';
  await f.onsubmit({ preventDefault() { } });
  return true;
}
async function testaShimNuvem() {
  const guardada = { perms: ['proj.ver', 'fin.ver'], admin: false };
  let m = await sobe(mundoShim({ nuvem: true }));
  confere('shim: tela normal com https e ping de nuvem registra o service worker uma vez', m.reg === 1, 'registros ' + m.reg);
  m = await sobe(mundoShim({ nuvem: true, protocolo: 'http:' }));
  confere('shim: http fora de localhost não registra, mesmo com ping de nuvem', m.reg === 0, 'registros ' + m.reg);
  m = await sobe(mundoShim({ nuvem: false, protocolo: 'http:', host: 'localhost' }));
  confere('shim: instalação local (ping sem nuvem), mesmo em localhost, não registra', m.reg === 0, 'registros ' + m.reg);
  m = await sobe(mundoShim({ pingFalha: true }));
  confere('shim: ping sem resposta e nada guardado não registra', m.reg === 0, 'registros ' + m.reg);
  m = await sobe(mundoShim({ nuvem: true, campo: true }));
  confere('shim: ?campo registra como antes, uma vez só', m.reg === 1, 'registros ' + m.reg);
  m = await sobe(mundoShim({ nuvem: true, app: true }));
  confere('shim: app Android nunca registra', m.reg === 0, 'registros ' + m.reg);

  // sem rede com kv/tela guardado
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada } }));
  confere('shim: sem rede, com kv/tela guardado, KL_NUVEM é verdadeiro antes do primeiro notificar', m.primeiroNuvem === true && m.ctx.KL_NUVEM === true, 'primeiro notificar ' + m.primeiroNuvem);
  confere('shim: sem rede, com nuvem guardada, o service worker é registrado na partida', m.reg === 1, 'registros ' + m.reg);
  let r = await apiSessao(m);
  confere('shim: sem rede, GET /api/sessao devolve as permissões guardadas', r.status === 200 && !!r.json && r.json.perms.indexOf('fin.ver') >= 0, JSON.stringify(r));

  // permissões guardadas diferentes das do servidor: ao voltar a rede, a tela é avisada uma vez
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: { perms: ['proj.ver'], admin: false } } }));
  r = await apiSessao(m);
  confere('shim: sem rede, a permissão guardada (menos perms) é a que vale', r.status === 200 && !!r.json && r.json.perms.length === 1, JSON.stringify(r));
  m.rede.on = true; m.ouvintes.online();
  const voltou = await espera(function () { return m.permsMudaram >= 1; }, 4000);
  m.ouvintes.online(); await esp(300);
  confere('shim: ao voltar a rede, com permissões diferentes do servidor, klPermsMudaram é chamada uma vez', voltou && m.permsMudaram === 1, 'chamadas ' + m.permsMudaram);

  // permissões guardadas iguais às do servidor: ao voltar a rede, só desmarca (a tela não é redesenhada)
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada } }));
  await apiSessao(m);
  m.rede.on = true; m.ouvintes.online(); await esp(300);
  confere('shim: ao voltar a rede, com permissões iguais às guardadas, klPermsMudaram não é chamada', m.permsMudaram === 0, 'chamadas ' + m.permsMudaram);

  // erro do servidor (502, 503, 504) e 401 de /api/sessao
  for (const codigo of [502, 503, 504]) {
    m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => ({ status: codigo, json: null }) }));
    r = await apiSessao(m);
    confere(codigo + ' do servidor devolve a permissão guardada com status 200', r.status === 200 && !!r.json && r.json.perms.length === 2, JSON.stringify(r));
  }
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => ({ status: 401, json: { erro: 'login' } }) }));
  r = await apiSessao(m);
  await esp(50);
  const kv401 = m.idb.stores.kv.get('tela') || {};
  confere('shim: 401 de /api/sessao devolve o 401 e apaga a permissão guardada (o nuvem fica)', r.status === 401 && kv401.nuvem === true && !kv401.sessao, JSON.stringify(r) + ' ' + JSON.stringify(kv401));

  // sessão que demora mais de 4 s: a guardada vale em cerca de 4 s; a resposta que chega depois é guardada
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => new Promise((ok) => setTimeout(() => ok({ status: 200, json: { perms: ['proj.ver'], admin: false } }), 4500)) }));
  const ini = Date.now();
  r = await apiSessao(m);
  const gastou = Date.now() - ini;
  confere('shim: sessão que demora mais de 4 s devolve a guardada em cerca de 4 s', r.status === 200 && !!r.json && r.json.perms.length === 2 && gastou >= 3900 && gastou < 4400, gastou + ' ms ' + JSON.stringify(r));
  await esp(900);
  const kvDemora = m.idb.stores.kv.get('tela') || {};
  confere('shim: a sessão que chega depois dos 4 s é guardada (troca a permissão)', !!kvDemora.sessao && kvDemora.sessao.perms.length === 1, JSON.stringify(kvDemora));

  // 401 de login em /api/changes (usuário e senha)
  m = await sobe(mundoShim({ nuvem: true, login401: true, kvTela: { nuvem: true, sessao: guardada } }));
  await esp(80);
  const kvLogin = m.idb.stores.kv.get('tela') || {};
  confere('shim: 401 de login apaga a sessão guardada e mantém a nuvem', kvLogin.nuvem === true && !kvLogin.sessao && m.ctx.KL_NUVEM === true, JSON.stringify(kvLogin));

  // entrar com sucesso: a sessão guardada sai antes da recarga (o formulário é preenchido e enviado)
  m = await sobe(mundoShim({ nuvem: true, login401: true, loginOk: true, kvTela: { nuvem: true, sessao: guardada } }));
  await esp(400);
  const formEntrar = caixaDeEntrar(m) && caixaDeEntrar(m).q['#kl-login'];
  if (formEntrar) {
    caixaDeEntrar(m).q['#kl-u'].value = 'felipe';
    caixaDeEntrar(m).q['#kl-s'].value = 'senha-forte-123';
    await formEntrar.onsubmit({ preventDefault() { } });
  }
  await esp(50);
  confere('shim: entrar com sucesso apaga a sessão guardada antes de recarregar', !!formEntrar && m.recargas === 1 && !!m.kvNaRecarga && m.kvNaRecarga.nuvem === true && !m.kvNaRecarga.sessao, 'formulário ' + !!formEntrar + ' recargas ' + m.recargas + ' ' + JSON.stringify(m.kvNaRecarga));

  // sair apaga tudo o que a tela guardou neste navegador
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada } }));
  await m.ctx.KlNet.sair();
  await esp(50);
  const kvSair = m.idb.stores.kv.get('tela') || {};
  confere('shim: sair (com 200) deixa o kv/tela só com a nuvem e sessão nula (ponto 8), e recarrega a página', kvSair.nuvem === true && kvSair.sessao === null && !kvSair.sairPendente && m.recargas === 1, 'recargas ' + m.recargas + ' kv ' + JSON.stringify(kvSair));

  // sair sem rede: a marca fica; ao religar, o primeiro pedido com sessão é o sair, e só depois vem a leitura
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada } }));
  await m.ctx.KlNet.sair();
  await esp(50);
  const marca = m.idb.stores.kv.get('tela') || {};
  confere('shim: sair sem rede grava a marca de sair em vez de apagar', marca.nuvem === true && marca.sairPendente === true && !marca.sessao && m.recargas === 1, JSON.stringify(marca));
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: marca }));
  m.chamadas.length = 0;
  m.rede.on = true; m.ouvintes.online(); await esp(400);
  const iSair = m.chamadas.indexOf('POST /api/sair');
  const iLeitura = m.chamadas.findIndex((c) => c.indexOf('GET /api/changes') === 0);
  confere('shim: sair pendente: o primeiro pedido com sessão é /api/sair, nenhuma leitura antes dele', iSair === 0 && iLeitura > iSair, JSON.stringify(m.chamadas));
  confere('shim: sair pendente: depois do 401 aparece a janela de entrar', !!caixaDeEntrar(m), 'sem formulário de entrar');

  // ?campo não lê nem grava o registro (o ping diz que não é nuvem: se gravasse, apagaria)
  const original = { nuvem: true, sessao: guardada };
  m = await sobe(mundoShim({ nuvem: false, campo: true, kvTela: original }));
  confere('shim: ?campo não lê nem grava kv/tela', m.ctx.KL_NUVEM !== true && JSON.stringify(m.idb.stores.kv.get('tela')) === JSON.stringify(original), JSON.stringify(m.idb.stores.kv.get('tela')));

  // sem rede e nada guardado: GET /api/sessao falha como antes
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false }));
  const rejeitou = !!(await apiSessao(m)).erro;
  confere('shim: sem rede e nada guardado, GET /api/sessao falha como antes', rejeitou, 'não rejeitou');

  // versão nova depois da atualização do servidor: uma recarga, com a versão nova gravada antes; a abertura seguinte não recarrega
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, versao: 'v2', kvTela: { nuvem: true, sessao: guardada, versao: 'v1' } }));
  m.rede.on = true; m.ouvintes.online(); await esp(500);
  confere('shim: versão nova com a rede de volta: uma recarga, e a versão nova gravada antes dela', m.recargas === 1 && !!m.kvNaRecarga && m.kvNaRecarga.versao === 'v2', 'recargas ' + m.recargas + ' ' + JSON.stringify(m.kvNaRecarga));
  const kvV2 = JSON.parse(JSON.stringify(m.idb.stores.kv.get('tela') || null));
  m = await sobe(mundoShim({ nuvem: true, versao: 'v2', kvTela: kvV2 }));
  await esp(300);
  confere('shim: na abertura seguinte, com a mesma versão, nenhuma recarga', m.recargas === 0, 'recargas ' + m.recargas);

  // versão nova com alteração na fila: a recarga espera o envio (que falha uma vez)
  const estadoComFila = { cache: {}, queue: [{ op: 'set', coll: 'clientes', id: 'cfila', data: { nome: 'Fila' }, chave: 'opfila0000000001' }], recusados: [], seq: 0, aparelho: 'abcdefghijklmnop', rever: {} };
  m = await sobe(mundoShim({ nuvem: true, versao: 'v2', opFalha: true, estado: estadoComFila, kvTela: { nuvem: true, sessao: guardada, versao: 'v1' } }));
  await esp(300);
  confere('shim: versão nova com alteração na fila: não recarrega antes de enviar', m.recargas === 0, 'recargas ' + m.recargas);
  m.opFalha = false; m.ouvintes.online(); await esp(500);
  confere('shim: a recarga vem depois do envio da fila', m.recargas === 1 && (m.chamadasNaRecarga || []).indexOf('POST /api/op') >= 0, 'recargas ' + m.recargas + ' ' + JSON.stringify(m.chamadasNaRecarga));

  // sessão vencida (sem sessão guardada): a cópia não aparece sem rede; a fila fica no disco; com rede e sessão, tudo volta e a fila é enviada
  const copiaSemSessao = { cache: { clientes: { c1: { nome: 'Ana' } } }, queue: [{ op: 'set', coll: 'clientes', id: 'cfila', data: { nome: 'Fila' }, chave: 'opfila0000000002' }], recusados: [], seq: 0, aparelho: 'abcdefghijklmnop', rever: {} };
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: copiaSemSessao, cols: { clientes: { c1: { nome: 'Ana' }, cfila: { nome: 'Fila' } } } }));
  const db = await m.ctx.claude.use('db');
  let ultimo = null;
  db.collection('clientes').onSnapshot((s) => { ultimo = s; });
  await esp(50);
  confere('shim: sessão vencida: a cópia não aparece sem rede', !!ultimo && ultimo.docs.length === 0, JSON.stringify(ultimo && ultimo.docs.length));
  confere('shim: sessão vencida sem rede avisa', m.ctx.document.body.filhos.some((f) => /Entre com internet/.test(f.textContent || '')), 'sem aviso');
  const estadoNoDisco = m.idb.stores.kv.get('estado');
  confere('shim: sessão vencida: a fila e a cópia continuam no disco', !!estadoNoDisco && estadoNoDisco.queue.length === 1 && !!estadoNoDisco.cache.clientes.c1, JSON.stringify(estadoNoDisco && estadoNoDisco.queue));
  m.rede.on = true; m.ouvintes.online(); await esp(500);
  confere('shim: com rede e sessão, a cópia volta e a fila é enviada', !!ultimo && ultimo.docs.length === 2 && m.chamadas.indexOf('POST /api/op') >= 0, 'docs ' + (ultimo && ultimo.docs.length) + ' ' + JSON.stringify(m.chamadas));

  // ponto 6 (complemento): ping 200 com nuvem que não é booleano não mexe em kv/tela (a versão já guardada evita outra gravação)
  // nuvem com valor que não é booleano ('sim' e null): a tela não muda kv/tela com ele
  const tela6 = { nuvem: true, sessao: guardada, versao: 'v1' };
  for (const valor of ['sim', null]) {
    m = await sobe(mundoShim({ nuvem: true, pingNuvem: valor, kvTela: tela6 }));
    await esp(200);
    confere('shim: ping 200 com nuvem ' + JSON.stringify(valor) + ' não muda kv/tela', JSON.stringify(m.idb.stores.kv.get('tela')) === JSON.stringify(tela6), JSON.stringify(m.idb.stores.kv.get('tela')));
    m = await sobe(mundoShim({ nuvem: true, pingNuvem: valor }));
    await esp(200);
    confere('shim: ping 200 com nuvem ' + JSON.stringify(valor) + ' não cria kv/tela', !m.idb.stores.kv.has('tela'), JSON.stringify(m.idb.stores.kv.get('tela')));
  }

  // ponto 6 (complemento): o ping que falhou na partida repete uma vez quando a conexão volta
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, pingFalha: true }));
  m.rede.on = true; m.pingFalha = false; m.chamadas.length = 0;
  m.ouvintes.online(); await esp(500);
  const pingsVolta = m.chamadas.filter((c) => c === 'GET /api/ping').length;
  confere('shim: ping que falhou repete uma vez quando a conexão volta', pingsVolta === 1 && (m.idb.stores.kv.get('tela') || {}).nuvem === true, 'pings ' + pingsVolta + ' ' + JSON.stringify(m.chamadas));

  // login que dá certo com a sessão de OUTRA pessoa de novo em kv/tela (o registro voltou ao disco antes do envio): ela sai antes da recarga
  const outra = { usuario: 'outra', nome: 'Outra Pessoa', perms: ['proj.ver'], admin: false };
  m = await sobe(mundoShim({ nuvem: true, login401: true, loginOk: true, kvTela: { nuvem: true, sessao: null } }));
  await esp(400);
  m.idb.stores.kv.set('tela', { nuvem: true, sessao: JSON.parse(JSON.stringify(outra)) });
  const enviouOutra = await enviaLogin(m);
  await esp(50);
  const naRecargaOutra = JSON.stringify(m.kvNaRecarga || null);
  confere('shim: login certo com a sessão de outra pessoa em kv/tela: ela sai antes da recarga', enviouOutra && m.recargas === 1 && !!m.kvNaRecarga && m.kvNaRecarga.nuvem === true && !m.kvNaRecarga.sessao && naRecargaOutra.indexOf('outra') < 0, 'caixa ' + enviouOutra + ' recargas ' + m.recargas + ' ' + naRecargaOutra);
}

// ---------- correções 4 do M2b: cada caso leva o número do ponto do briefing ----------
function instalaSwResultado(rede) {
  const sw = simularSw(rede);
  return new Promise((ok) => sw.ouvintes.install({ waitUntil: (p) => p.then(() => ok(true), () => ok(false)) })).then((instalou) => ({ sw, instalou }));
}
function atraso(ms, r) { return new Promise((ok) => setTimeout(() => ok(r), ms)); }
// a caixa Conexão que a tela abre pelo botão da barra (o clique é disparado pelo teste)
async function abreConexao(m) {
  const btn = m.ctx.document.body.filhos.find((f) => f.ls && f.ls.click);
  if (!btn) return null;
  await btn.ls.click({});
  await esp(80);
  const fundo = m.ctx.document.body.filhos.find((f) => f.filhos && f.filhos[0] && /Conexão/.test(String(f.filhos[0].innerHTML || '')));
  return fundo ? fundo.filhos[0] : null;
}
async function testaInstalacaoSw() {
  let r = await instalaSwResultado({ on: true, falhaAdd: ['/index.html'] });
  confere('sw (ponto 3): se /index.html não baixa, a instalação rejeita e não assume', r.instalou === false && r.sw.pulos.n === 0, 'instalou ' + r.instalou + ' pulos ' + r.sw.pulos.n);
  r = await instalaSwResultado({ on: true, falhaAdd: ['/shim.js'] });
  confere('sw (ponto 3): se /shim.js não baixa, a instalação rejeita e não assume', r.instalou === false && r.sw.pulos.n === 0, 'instalou ' + r.instalou + ' pulos ' + r.sw.pulos.n);
  r = await instalaSwResultado({ on: true, falhaAdd: ['/icone-192.png'] });
  confere('sw (ponto 3): se um ícone não baixa, a instalação segue', r.instalou === true && r.sw.pulos.n === 1 && r.sw.guardado.has('/index.html') && r.sw.guardado.has('/shim.js'), 'instalou ' + r.instalou + ' pulos ' + r.sw.pulos.n);
}
async function testaCorrecoes4() {
  const guardada = { perms: ['proj.ver', 'fin.ver'], admin: false };
  const dormir = (perms) => ({ status: 200, json: { perms: perms, admin: false } });
  const recusou = async (f) => { try { await f(); return false; } catch (e) { return true; } };

  // ponto 1: sessão vencida (cópia escondida): nada se grava por cima do config/geral
  const copiaCfg = { cache: { config: { geral: { telefone: '1111' } } }, queue: [], recusados: [], seq: 5, aparelho: 'abcdefghijklmnop', rever: {} };
  let m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: copiaCfg }));
  const antesDisco = JSON.stringify(m.idb.stores.kv.get('estado'));
  const db = await m.ctx.claude.use('db');
  const assets = await m.ctx.claude.use('assets');
  const rSet = await recusou(() => db.doc('config/geral').set({ telefone: '2222' }));
  const rDel = await recusou(() => db.doc('config/geral').delete());
  const rUp = await recusou(() => assets.upload({ type: 'image/jpeg' }));
  const rApaga = await recusou(() => assets.delete('abc0123'));
  await esp(300);
  confere('ponto 1: com a cópia escondida, set, delete, upload e apagar foto rejeitam', rSet && rDel && rUp && rApaga, [rSet, rDel, rUp, rApaga].join(' '));
  confere('ponto 1: nada entra na fila nem muda a cópia do disco', m.ctx.KlNet.pendente('config', 'geral') === false && JSON.stringify(m.idb.stores.kv.get('estado')) === antesDisco, JSON.stringify(m.idb.stores.kv.get('estado')));
  m.rede.on = true; m.chamadas.length = 0; m.ouvintes.online(); await esp(400);
  const gravou = await db.doc('config/geral').set({ telefone: '4444' }).then(() => true, () => false);
  await esp(400);
  confere('ponto 1: depois do 200, a gravação entra e vai ao servidor', gravou && m.chamadas.indexOf('POST /api/op') >= 0, JSON.stringify(m.chamadas));

  // ponto 2: a resposta de /api/sessao que chega depois dos 4 s
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => atraso(4500, dormir(['proj.ver'])) }));
  await apiSessao(m); await esp(900);
  confere('ponto 2: resposta tardia diferente chama klPermsMudaram uma vez', m.permsMudaram === 1, 'chamadas ' + m.permsMudaram);
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => atraso(4500, dormir(['proj.ver', 'fin.ver'])) }));
  await apiSessao(m); await esp(900);
  confere('ponto 2: resposta tardia igual não chama klPermsMudaram', m.permsMudaram === 0, 'chamadas ' + m.permsMudaram);
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => atraso(4500, { status: 401, json: { erro: 'login' } }) }));
  const r401 = await apiSessao(m); await esp(900);
  confere('ponto 2: 401 tardio apaga a sessão guardada', r401.status === 200 && !(m.idb.stores.kv.get('tela') || {}).sessao, JSON.stringify(m.idb.stores.kv.get('tela')));
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada }, sessao: () => atraso(4500, dormir(['proj.ver'])) }));
  const pendente2 = apiSessao(m);
  await esp(300); m.logado = false; m.ouvintes.online();
  const r2 = await pendente2; await esp(900);
  confere('ponto 2: sessão apagada durante a espera devolve 401, e a resposta tardia não a grava de volta', r2.status === 401 && !(m.idb.stores.kv.get('tela') || {}).sessao, JSON.stringify(r2) + ' ' + JSON.stringify(m.idb.stores.kv.get('tela')));

  // ponto 4: com sair pendente, nenhum pedido da tela sai com a sessão antiga antes do POST /api/sair
  m = mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada, sairPendente: true } });
  vm.runInContext(carregaShim(), m.ctx);
  await Promise.allSettled([m.ctx.KlNet.api('GET', '/api/sessao'), m.ctx.KlNet.api('GET', '/api/changes?since=0')]);
  await espera(() => m.chamadas.indexOf('POST /api/sair') >= 0, 3000); await esp(300);
  const iSair = m.chamadas.indexOf('POST /api/sair');
  const antesSair = m.chamadas.slice(0, iSair < 0 ? m.chamadas.length : iSair);
  confere('ponto 4: com sair pendente, os pedidos da tela esperam e o primeiro com sessão é POST /api/sair', iSair >= 0 && !antesSair.some((c) => /\/api\/(sessao|changes|all|op)/.test(c)), JSON.stringify(m.chamadas));

  // ponto 5: outra aba entrou (a marca sumiu do disco): nenhum POST /api/sair, e a sessão do disco continua
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada, sairPendente: true } }));
  m.idb.stores.kv.set('tela', { nuvem: true, sessao: { perms: ['proj.ver'], admin: false } });
  m.rede.on = true; m.chamadas.length = 0; m.ouvintes.online(); await esp(500);
  const disco5 = m.idb.stores.kv.get('tela') || {};
  confere('ponto 5: marca de sair sumida do disco: nenhum POST /api/sair, e a sessão do disco continua', m.chamadas.indexOf('POST /api/sair') < 0 && !!disco5.sessao && disco5.sessao.perms.length === 1, JSON.stringify(m.chamadas.slice(0, 4)) + ' ' + JSON.stringify(disco5));

  // ponto 6: versão nova com alteração na fila que não sobe: o disco guarda a versão velha, também numa gravação da sessão
  const filaP6 = { cache: {}, queue: [{ op: 'set', coll: 'clientes', id: 'cfila6', data: { nome: 'Fila' }, chave: 'opfila0000000006' }], recusados: [], seq: 0, aparelho: 'abcdefghijklmnop', rever: {} };
  m = await sobe(mundoShim({ nuvem: true, versao: 'v2', opFalha: true, estado: filaP6, kvTela: { nuvem: true, sessao: guardada, versao: 'v1' } }));
  await esp(300);
  const rSes6 = await apiSessao(m); await esp(60);
  const versaoDisco = (m.idb.stores.kv.get('tela') || {}).versao;
  confere('ponto 6: versão nova com fila que não sobe: o disco continua com a versão velha, mesmo com gravação da sessão', versaoDisco === 'v1' && m.recargas === 0 && rSes6.status === 200, 'versao ' + versaoDisco + ' recargas ' + m.recargas);

  // ponto 7: janela Conexão sem rede na nuvem (o simulador desenha a caixa; o botão da barra é disparado pelo teste)
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada } }));
  let cx = await abreConexao(m);
  confere('ponto 7: sem rede, com alguém dentro: Sem conexão, botão de sair e sem campo de chave', !!cx && cx.innerHTML.indexOf('Sem conexão') >= 0 && cx.innerHTML.indexOf('id="kl-sair"') >= 0 && cx.innerHTML.indexOf('kl-key') < 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null } }));
  cx = await abreConexao(m);
  confere('ponto 7: sem rede e ninguém dentro: sem o botão de sair', !!cx && cx.innerHTML.indexOf('Sem conexão') >= 0 && cx.innerHTML.indexOf('id="kl-sair"') < 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada, sairPendente: true } }));
  cx = await abreConexao(m);
  confere('ponto 7: com sair pendente: sem o botão de sair', !!cx && cx.innerHTML.indexOf('id="kl-sair"') < 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');

  // ponto 8: "Não aceitos" some com a sessão vencida; sair numa instalação local não cria registro; ?campo não repete o ping
  const recusadoP8 = [{ em: new Date().toISOString(), status: 400, motivo: 'recusado de teste', op: 'set', coll: 'clientes', id: 'c8', data: {} }];
  const estadoP8 = { cache: {}, queue: [], recusados: recusadoP8, seq: 5, aparelho: 'abcdefghijklmnop', rever: {} };
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: estadoP8 }));
  cx = await abreConexao(m);
  confere('ponto 8: com sessão vencida, "Não aceitos" não aparece na janela', !!cx && cx.innerHTML.indexOf('Não aceitos') < 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada }, estado: estadoP8 }));
  cx = await abreConexao(m);
  confere('ponto 8: com a sessão, "Não aceitos" aparece (o caso normal continua)', !!cx && cx.innerHTML.indexOf('Não aceitos') >= 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  m = await sobe(mundoShim({ nuvem: false, kvTela: undefined }));
  await m.ctx.KlNet.sair(); await esp(50);
  confere('ponto 8: instalação local: sair não cria kv/tela (sem registro de nuvem)', !m.idb.stores.kv.has('tela') && m.recargas === 1, 'recargas ' + m.recargas + ' kv ' + [...m.idb.stores.kv.keys()].join(','));
  m = await sobe(mundoShim({ nuvem: true, campo: true, redeLigada: false, pingFalha: true }));
  m.rede.on = true; m.pingFalha = false; m.chamadas.length = 0; m.ouvintes.online(); await esp(500);
  confere('ponto 8: ?campo não repete o ping que falhou (a repetição é só da tela normal)', m.chamadas.filter((c) => c === 'GET /api/ping').length === 0, JSON.stringify(m.chamadas));

  // ponto 9: gravação de kv/tela que falha: uma recarga só (a abertura seguinte, com a mesma versão, não recarrega)
  const ss9 = new Map();
  const m9a = await sobe(mundoShim({ nuvem: true, versao: 'v2', kvTelaFalha: true, ss: ss9, kvTela: { nuvem: true, sessao: guardada, versao: 'v1' } }));
  await esp(300);
  const m9b = await sobe(mundoShim({ nuvem: true, versao: 'v2', kvTelaFalha: true, ss: ss9, kvTela: { nuvem: true, sessao: guardada, versao: 'v1' } }));
  await esp(300);
  confere('ponto 9: gravação de kv/tela que falha: uma recarga só entre duas aberturas', m9a.recargas === 1 && m9b.recargas === 0, 'recargas ' + m9a.recargas + ' e ' + m9b.recargas);

  // ponto 9 (espera de 30 s, ponto 5 de correcoes2-m2b): /api/sessao na reconexão pede no máximo uma vez a cada 30 s
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: guardada }, sessao: () => ({ status: 503, json: null }) }));
  await apiSessao(m);
  m.rede.on = true; m.chamadas.length = 0; m.ouvintes.online(); await esp(400);
  const n1 = m.chamadas.filter((c) => c === 'GET /api/sessao').length;
  m.ouvintes.online(); await esp(400);
  const n2 = m.chamadas.filter((c) => c === 'GET /api/sessao').length;
  await esp(30200);
  m.ouvintes.online(); await esp(400);
  const n3 = m.chamadas.filter((c) => c === 'GET /api/sessao').length;
  confere('ponto 9: a reconexão pede /api/sessao no máximo uma vez a cada 30 s', n1 === 1 && n2 === 1 && n3 === 2, [n1, n2, n3].join(' '));

  // ponto 9: login depois de sair pendente: o registro que a recarga lê não tem a marca nem a sessão de quem saiu
  m = await sobe(mundoShim({ nuvem: true, login401: true, loginOk: true, kvTela: { nuvem: true, sessao: null, sairPendente: true } }));
  await esp(400);
  const enviouL = await enviaLogin(m);
  await esp(50);
  const kvL = m.kvNaRecarga || {};
  confere('ponto 9: login depois de sair pendente: o registro da recarga não tem marca nem sessão antiga', enviouL && m.recargas === 1 && kvL.nuvem === true && !kvL.sairPendente && !kvL.sessao, 'caixa ' + enviouL + ' recargas ' + m.recargas + ' ' + JSON.stringify(kvL));

  // ponto 10: com a cópia escondida (sessão vencida), metadata.incompleto vale true na assinatura da coleção
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: estadoP8 }));
  const dbP10 = await m.ctx.claude.use('db');
  let metaP10 = null;
  dbP10.collection('clientes').onSnapshot((s) => { metaP10 = s.metadata; });
  await esp(50);
  confere('ponto 10: sessão vencida: metadata.incompleto é true na assinatura da coleção', !!metaP10 && metaP10.incompleto === true, JSON.stringify(metaP10));
}

// ---------- correções 5 do M2b: cada caso leva o número do ponto do briefing ----------
async function testaCorrecoes5() {
  const guardada = { perms: ['proj.ver', 'fin.ver'], admin: false };

  // ponto 1: /api/info 403 com rede, na nuvem: Conectado e o botão de sair (quem entrou segue dentro)
  let m = await sobe(mundoShim({ nuvem: true, infoStatus: 403, kvTela: { nuvem: true, sessao: guardada } }));
  let cx = await abreConexao(m);
  confere('correções 5, ponto 1: /api/info 403 com rede mostra Conectado e o botão de sair', !!cx && cx.innerHTML.indexOf('Conectado ao servidor.') >= 0 && cx.innerHTML.indexOf('id="kl-sair"') >= 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');

  // ponto 1: kl_chave guardada e 401 de chave: a janela tem o campo da chave (kl-key)
  m = await sobe(mundoShim({ nuvem: true, chave401: true, chaveGuardada: '123456789012', kvTela: { nuvem: true, sessao: guardada } }));
  await esp(400);
  const janelaChave = m.ctx.document.body.filhos.find((f) => f.filhos && f.filhos[0] && /Conexão/.test(String(f.filhos[0].innerHTML || '')));
  confere('correções 5, ponto 1: kl_chave guardada e 401 de chave: a janela tem o campo kl-key', !!janelaChave && janelaChave.filhos[0].innerHTML.indexOf('kl-key') >= 0, janelaChave ? janelaChave.filhos[0].innerHTML.slice(0, 160) : 'sem janela');

  // ponto 2: a janela de entrar segue aberta enquanto a sessão é apagada (gravação lenta); a recarga vem depois
  m = await sobe(mundoShim({ nuvem: true, login401: true, loginOk: true, kvTela: { nuvem: true, sessao: guardada } }));
  await esp(400);
  m.idb.atrasoTela = 300;
  const enviou2 = await enviaLogin(m);
  await esp(700);
  confere('correções 5, ponto 2: a janela de entrar segue aberta até a sessão ser apagada, e a recarga vem depois', enviou2 && m.janelaNaGravacao === true && m.recargas === 1, 'caixa ' + enviou2 + ' janela na gravação ' + m.janelaNaGravacao + ' recargas ' + m.recargas);
  // ponto 3 (foco na senha): testado em tools/teste-sem-internet-tela.js, num navegador de verdade

  // ponto 4: sessão vencida com fila lenta: a cópia aparece e a gravação é aceita antes de a fila terminar
  const filaP4 = { cache: {}, queue: [{ op: 'set', coll: 'clientes', id: 'cfila4', data: { nome: 'Fila' }, chave: 'opfila4000000001' }], recusados: [], seq: 0, aparelho: 'abcdefghijklmnop', rever: {} };
  m = await sobe(mundoShim({ nuvem: true, opAtraso: 1500, estado: filaP4, cols: { clientes: { c1: { nome: 'Ana' }, cfila4: { nome: 'Fila' } } }, kvTela: { nuvem: true, sessao: null } }));
  const db4 = await m.ctx.claude.use('db');
  let docs4 = null;
  db4.collection('clientes').onSnapshot((s) => { docs4 = s.docs.length; });
  await esp(50);
  const docsAntes4 = docs4;
  const aceitou4 = await db4.doc('clientes/c2').set({ nome: 'Nova' }).then(() => true, () => false);
  confere('correções 5, ponto 4: sessão vencida com fila lenta: a cópia aparece e set é aceito antes de a fila terminar', docsAntes4 === 1 && aceitou4 && m.ctx.KlNet.pendente('clientes', 'cfila4') === true && m.chamadas.indexOf('POST /api/op') >= 0, 'docs ' + docsAntes4 + ' aceitou ' + aceitou4 + ' ' + JSON.stringify(m.chamadas));

  // ponto 6: com sair pendente, texto() não manda o pedido (a sessão antiga não sai); sem a marca, manda
  m = await sobe(mundoShim({ nuvem: true, sairFalha: true, kvTela: { nuvem: true, sessao: guardada, sairPendente: true } }));
  await esp(200);
  m.chamadas.length = 0;
  const rTexto = await m.ctx.KlNet.texto('/api/qualquer', 'x').then(() => 'aceitou', (e) => e.message);
  confere('correções 5, ponto 6: com sair pendente, texto() recusa e não manda o pedido', rTexto === 'sem conexão' && m.chamadas.indexOf('POST /api/qualquer') < 0, rTexto + ' ' + JSON.stringify(m.chamadas));
  m = await sobe(mundoShim({ nuvem: true, kvTela: { nuvem: true, sessao: guardada } }));
  m.chamadas.length = 0;
  const rTexto2 = await m.ctx.KlNet.texto('/api/qualquer', 'x').then(() => 'aceitou', (e) => e.message);
  confere('correções 5, ponto 6: sem sair pendente, texto() manda o pedido', rTexto2 === 'aceitou' && m.chamadas.indexOf('POST /api/qualquer') >= 0, rTexto2 + ' ' + JSON.stringify(m.chamadas));

  // ponto 7: 401 e depois 200 na mesma página: a entrada não pede mais usuário e senha, e a sessão volta a ser guardada
  m = await sobe(mundoShim({ nuvem: true, login401: true, kvTela: { nuvem: true, sessao: null } }));
  await esp(400);
  m.login401 = false; m.ouvintes.online(); await esp(400);
  const sess7 = await apiSessao(m);
  await esp(50);
  const kv7 = m.idb.stores.kv.get('tela') || {};
  confere('correções 5, ponto 7: 401 e depois 200 na mesma página: a sessão volta a ser guardada', sess7.status === 200 && !!kv7.sessao && kv7.sessao.perms.length === 2, JSON.stringify(sess7) + ' ' + JSON.stringify(kv7));

  // ponto 8: notificar (o primeiro aviso da coleção) também diz incompleto com sessão vencida, mesmo com a cópia completa
  const colsCheias = {};
  ['clientes', 'projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'compromissos', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'axiordosProjetos', 'custosPrevistos', 'aceitesCliente', 'medicoes'].forEach((c) => { colsCheias[c] = {}; });
  colsCheias.clientes = { c1: { nome: 'Ana' } };
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: { cache: colsCheias, queue: [], recusados: [], seq: 5, aparelho: 'abcdefghijklmnop', rever: {} } }));
  confere('correções 5, ponto 8: notificar com sessão vencida e cópia completa: metadata.incompleto é true', !!m.metaPrimeiro && m.metaPrimeiro.incompleto === true, JSON.stringify(m.metaPrimeiro));
}

// ---------- correções 6 (M2b, 5ª rodada, pontos 1 e 2) ----------
const colsTeste6 = ['clientes', 'projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'compromissos', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'axiordosProjetos', 'custosPrevistos', 'aceitesCliente', 'medicoes'];
function estadoComFila6(seq, fila, clientes) {
  const cache = {}; colsTeste6.forEach((c) => { cache[c] = {}; }); cache.clientes = clientes;
  return { cache, queue: fila, recusados: [], seq, aparelho: 'abcdefghijklmnop', rever: {} };
}
async function testaCorrecoes6() {
  // ponto 1: sessão vencida com gravação na fila. O servidor tem, depois do seq 5, o c1 do colega (seq 7).
  // A leitura pula o c1 (pendente) e volta o seq; depois do envio, a leitura desde 5 traz o c1 do colega.
  const fila1 = [{ op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Ana local' }, chave: 'opfila6000000001' }];
  const mudancas1 = { seq: 7, ops: [{ coll: 'clientes', id: 'c1', doc: { nome: 'Carlos do colega' } }], cols: { clientes: { c1: { nome: 'Carlos do colega' } } } };
  for (const codigo of [200, 403]) {
    const m = await sobe(mundoShim({ nuvem: true, opStatus: codigo === 403 ? 403 : 0, mudancas: mudancas1, estado: estadoComFila6(5, JSON.parse(JSON.stringify(fila1)), { c1: { nome: 'Ana local' } }), kvTela: { nuvem: true, sessao: null } }));
    await esp(200);
    const db = await m.ctx.claude.use('db');
    let c1 = null; db.doc('clientes/c1').onSnapshot((s) => { c1 = s.exists ? s.data() : null; });
    await esp(50);
    const iOp = m.chamadas.indexOf('POST /api/op');
    const depoisOp = iOp >= 0 ? m.chamadas.slice(iOp + 1) : [];
    // correções 7: a leitura depois da fila pede a lista inteira (since=-1), e não mais since=5
    confere('correções 6, ponto 1: sessão vencida com fila (/api/op ' + codigo + '): a leitura depois do envio pede since=-1 (lista inteira) e a tela fica com o c1 do servidor',
      iOp >= 0 && depoisOp.indexOf('GET /api/changes?since=-1') >= 0 && !!c1 && c1.nome === 'Carlos do colega', 'op ' + iOp + ' c1 ' + JSON.stringify(c1) + ' chamadas ' + JSON.stringify(m.chamadas));
  }
  // ponto 2: gravação recusada sem sessão. Sem rede no navegador: pede internet. Com rede no navegador e servidor fora: diz que os dados não chegaram.
  const textoSemInternet = 'Entre com internet antes de alterar. Nada foi gravado.';
  const textoNaoChegou = 'Os dados ainda não chegaram do servidor. Nada foi gravado; tente de novo em instantes.';
  const recusa = async (onLine) => {
    const m = await sobe(mundoShim({ nuvem: true, redeLigada: false, onLine, kvTela: { nuvem: true, sessao: null } }));
    const db = await m.ctx.claude.use('db');
    const r = await db.doc('clientes/c9').set({ nome: 'Nova' }).then(() => 'aceitou', (e) => e.message);
    await esp(50);
    const avisos = m.ctx.document.body.filhos.map((f) => f.textContent || '');
    return { r, avisos, temSemInternet: avisos.some((t) => t.indexOf(textoSemInternet) >= 0), temNaoChegou: avisos.some((t) => t.indexOf(textoNaoChegou) >= 0) };
  };
  const p2a = await recusa(false);
  confere('correções 6, ponto 2: navegador sem internet, gravação recusada pede internet e não diz que os dados não chegaram', p2a.r === 'sem sessão' && p2a.temSemInternet && !p2a.temNaoChegou, JSON.stringify(p2a));
  const p2b = await recusa(true);
  confere('correções 6, ponto 2: navegador com internet e servidor fora, gravação recusada diz que os dados não chegaram', p2b.r === 'sem sessão' && p2b.temNaoChegou && !p2b.temSemInternet, JSON.stringify(p2b));
}

// ---------- correções 7 (M2b, 6ª rodada, ponto 1): depois da fila, a leitura pede a lista inteira (since=-1) ----------
// Conta t1 na cópia e na fila; o servidor (recorte r1) não tem mais o t1. Com /api/op 403, o t1 não pode ficar na tela.
function estadoContaT1(seq, recorte, fila) {
  const cache = {}; colsTeste6.forEach((c) => { cache[c] = {}; }); cache.contasPagar = { t1: { descricao: 'Conta da cópia' } };
  return { cache, queue: fila, recusados: [], seq, recorte, aparelho: 'abcdefghijklmnop', rever: {} };
}
async function testaCorrecoes7() {
  // seq do servidor 7 (mais novo que o do aparelho) e 5 (igual ao do aparelho: o since=seq não traz nada)
  for (const seqServidor of [7, 5]) {
    const fila = [{ op: 'set', coll: 'contasPagar', id: 't1', data: { descricao: 'Conta local' }, chave: 'opfila7000000001' }];
    const m = await sobe(mundoShim({ nuvem: true, opStatus: 403, mudancas: { seq: seqServidor, ops: [], recorte: 'r1', cols: { clientes: {}, contasPagar: {} } }, estado: estadoContaT1(5, 'r0', fila), kvTela: { nuvem: true, sessao: null } }));
    await esp(200);
    const db = await m.ctx.claude.use('db');
    let t1 = null; db.doc('contasPagar/t1').onSnapshot((s) => { t1 = s.exists ? s.data() : null; });
    await esp(50);
    confere('correções 7, ponto 1: sessão nula, recorte r0, t1 na cópia e na fila, /api/op 403, servidor r1 sem t1 (seq do servidor ' + seqServidor + '): t1 não está na tela',
      m.chamadas.indexOf('POST /api/op') >= 0 && t1 === null && m.ctx.KlNet.pendente('contasPagar', 't1') === false, 'seq ' + seqServidor + ' t1 ' + JSON.stringify(t1) + ' chamadas ' + JSON.stringify(m.chamadas));
  }
}

// ---------- acertos 1 da fila (S1, 24/12/2026): sair com marca, botão Sair, recusas e releitura, entrar com formulário aberto ----------
const kvDe = (m, k) => m.idb.stores.kv.get(k) || {};
const avisosCom = (m, re) => m.ctx.document.body.filhos.filter((f) => re.test(String(f.textContent || '')));
const pediuLeitura = (m, desde) => m.chamadas.filter((c) => c === 'GET /api/changes?since=' + desde).length;
// o que a tela mostra de um registro: o vigia recebe cada mudança (undefined até a primeira)
async function vigia(m, caminho) { const db = await m.ctx.claude.use('db'); const v = { dado: undefined }; db.doc(caminho).onSnapshot((s) => { v.dado = s.exists ? s.data() : null; }); return v; }
async function testaAcertos1() {
  const guardada = { perms: ['proj.ver', 'fin.ver'], admin: false };
  const tela = { nuvem: true, sessao: guardada };
  const comAna = () => ({ clientes: { c1: { nome: 'Ana' } } });
  // a) marca de sair: outra aba gravou a marca por fora; a sessão que a pessoa mandou encerrar não volta por cima dela
  let m = await sobe(mundoShim({ nuvem: true, kvTela: tela }));
  m.idb.stores.kv.set('tela', { nuvem: true, sessao: null, sairPendente: true });
  await apiSessao(m); // /api/sessao 200: a aba guardaria a sessão, mas a marca do disco vale
  await esp(100);
  confere('acertos 1 (a): /api/sessao 200 não apaga a marca de sair gravada por outra aba', kvDe(m, 'tela').sairPendente === true && !kvDe(m, 'tela').sessao, JSON.stringify(kvDe(m, 'tela')));
  m.chamadas.length = 0; m.ctx.KlNet.agora(); await esp(300);
  confere('acertos 1 (a): na volta seguinte o primeiro pedido é POST /api/sair e a marca sai do disco', m.chamadas[0] === 'POST /api/sair' && kvDe(m, 'tela').sairPendente !== true, JSON.stringify(m.chamadas.slice(0, 3)));
  m = await sobe(mundoShim({ nuvem: true, sair401: true, kvTela: { nuvem: true, sessao: null, sairPendente: true } }));
  m.ctx.KlNet.agora(); await esp(300);
  confere('acertos 1 (a): 401 no sair também apaga a marca', m.chamadas.indexOf('POST /api/sair') >= 0 && kvDe(m, 'tela').sairPendente !== true, JSON.stringify(kvDe(m, 'tela')));
  m = await sobe(mundoShim({ nuvem: true, logado: false, login401: true, loginOk: true, kvTela: tela }));
  await esp(400);
  m.idb.stores.kv.set('tela', { nuvem: true, sessao: null, sairPendente: true }); // a marca chega por fora, com a janela de entrar aberta
  const entrou = await enviaLogin(m);
  await esp(150);
  confere('acertos 1 (a): login com 200 apaga a marca de sair', entrou && kvDe(m, 'tela').sairPendente !== true && m.recargas === 1, JSON.stringify(kvDe(m, 'tela')) + ' recargas ' + m.recargas);
  // b) botão Sair sem sessão guardada
  m = await sobe(mundoShim({ nuvem: true, infoStatus: 403, kvTela: { nuvem: true, sessao: null } }));
  let cx = await abreConexao(m);
  confere('acertos 1 (b): online, /api/info 403 e sem sessão guardada: tem o botão Sair', !!cx && cx.innerHTML.indexOf('id="kl-sair"') >= 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  m = await sobe(mundoShim({ nuvem: true, redeLigada: false, infoStatus: 403, kvTela: { nuvem: true, sessao: null } }));
  cx = await abreConexao(m);
  confere('acertos 1 (b): sem rede e sem sessão guardada: sem o botão Sair', !!cx && cx.innerHTML.indexOf('id="kl-sair"') < 0, cx ? cx.innerHTML.slice(0, 160) : 'sem janela');
  // c) recusa: a tela volta ao que está no servidor
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  let db = await m.ctx.claude.use('db');
  let c1 = await vigia(m, 'clientes/c1'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(800);
  confere('acertos 1 (c): update recusado: a tela volta a Ana', !!c1.dado && c1.dado.nome === 'Ana', JSON.stringify(c1.dado));
  confere('acertos 1 (c): update recusado: um item em não aceitos e um aviso', (kvDe(m, 'estado').recusados || []).length === 1 && avisosCom(m, /Não gravado: sem permissão\./).length === 1, JSON.stringify(kvDe(m, 'estado').recusados || []).slice(0, 160));
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, opAtraso: 300, mudancas: { seq: 1, ops: [], recorte: 'r1', cols: comAna() }, kvTela: tela })); // por alterações: só a lista inteira (since=-1) traz o que o colega mudou
  db = await m.ctx.claude.use('db'); c1 = await vigia(m, 'clientes/c1'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(100);
  m.mudancas.cols = { clientes: { c1: { nome: 'Caio' } } }; // o colega mudou o registro enquanto a gravação esperava
  await esp(700);
  confere('acertos 1 (c): com o colega mudando para Caio enquanto esperava, a tela mostra Caio', !!c1.dado && c1.dado.nome === 'Caio', JSON.stringify(c1.dado));
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); const c9 = await vigia(m, 'clientes/c9'); await esp(50);
  db.doc('clientes/c9').set({ nome: 'Dora' }); await esp(800);
  confere('acertos 1 (c): set de registro novo recusado some da tela', c9.dado === null, JSON.stringify(c9.dado));
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); c1 = await vigia(m, 'clientes/c1'); await esp(50);
  db.doc('clientes/c1').delete(); await esp(800);
  confere('acertos 1 (c): delete recusado: o registro volta', !!c1.dado && c1.dado.nome === 'Ana', JSON.stringify(c1.dado));
  // d) recusa com a leitura falhando: volta sozinha; fechada e aberta no meio, a releitura vem do disco
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, opAtraso: 300, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); c1 = await vigia(m, 'clientes/c1'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(100);
  m.rede.on = false; // a recusa chega, mas a leitura depois dela falha
  await esp(600);
  const discoD = JSON.parse(JSON.stringify(kvDe(m, 'estado')));
  confere('acertos 1 (d): com a leitura falhando, o disco guarda relerTudo e o seq continua 1', discoD.relerTudo === true && discoD.seq === 1, JSON.stringify({ relerTudo: discoD.relerTudo, seq: discoD.seq }));
  const m2 = await sobe(mundoShim({ nuvem: true, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, estado: discoD, kvTela: JSON.parse(JSON.stringify(kvDe(m, 'tela'))) }));
  const c1b = await vigia(m2, 'clientes/c1'); await esp(200);
  confere('acertos 1 (d): fechada e aberta no meio, a releitura inteira vem do disco e a tela mostra Ana', pediuLeitura(m2, -1) >= 1 && !!c1b.dado && c1b.dado.nome === 'Ana', JSON.stringify(c1b.dado) + ' leituras ' + pediuLeitura(m2, -1));
  m.rede.on = true; m.chamadas.length = 0; m.ouvintes.online(); await esp(500);
  confere('acertos 1 (d): com a rede de volta, a tela volta sozinha a Ana com uma leitura inteira', !!c1.dado && c1.dado.nome === 'Ana' && pediuLeitura(m, -1) === 1, JSON.stringify(c1.dado) + ' leituras ' + pediuLeitura(m, -1));
  confere('acertos 1 (d): o seq do disco nunca fica -1 nem 0 por causa da releitura', kvDe(m, 'estado').seq === 1 && kvDe(m2, 'estado').seq === 1, JSON.stringify([kvDe(m, 'estado').seq, kvDe(m2, 'estado').seq]));
  // e) três recusas numa volta: um aviso só, com a contagem
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: { clientes: { c1: { nome: 'Ana' }, c2: { nome: 'Ana' }, c3: { nome: 'Ana' } } }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'X' }); db.doc('clientes/c2').update({ nome: 'X' }); db.doc('clientes/c3').update({ nome: 'X' });
  await esp(800);
  confere('acertos 1 (e): três recusas numa volta dão um aviso só, com 3 alterações', avisosCom(m, /3 alterações não foram aceitas/).length === 1 && avisosCom(m, /Não gravado: /).length === 0, avisosCom(m, /aceitas|Não gravado/).map((f) => f.textContent).join(' | '));
  // f) outro item da fila responde 500: nenhuma leitura inteira enquanto ele espera; quando vira 200, lê uma vez
  m = await sobe(mundoShim({ nuvem: true, opRecusaColl: 'clientes', opFalhaColl: 'notas', cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); db.doc('notas/n1').set({ descricao: 'Teste' }); await esp(300);
  m.chamadas.length = 0;
  for (let i = 0; i < 4; i++) { m.ctx.KlNet.agora(); await esp(150); }
  confere('acertos 1 (f): com outro item dando 500, nenhuma leitura inteira (since=-1) em 4 voltas', pediuLeitura(m, -1) === 0 && m.ctx.KlNet.naFila() === 1, 'leituras ' + pediuLeitura(m, -1) + ' fila ' + m.ctx.KlNet.naFila());
  m.opFalhaColl = '';
  for (let i = 0; i < 3; i++) { m.ctx.KlNet.agora(); await esp(150); }
  confere('acertos 1 (f): quando o 500 vira 200, lê a lista inteira uma vez e a fila esvazia', pediuLeitura(m, -1) === 1 && m.ctx.KlNet.naFila() === 0, 'leituras ' + pediuLeitura(m, -1) + ' fila ' + m.ctx.KlNet.naFila());
  // g) entrar com formulário aberto: a linha que avisa só aparece com formulário sujo
  m = mundoShim({ nuvem: true, logado: false, login401: true, kvTela: tela });
  m.ctx.klAlteracaoPendente = () => true;
  await sobe(m); await esp(500);
  confere('acertos 1 (g): janela de entrar com formulário sujo tem a linha kl-perde', !!caixaDeEntrar(m) && caixaDeEntrar(m).innerHTML.indexOf('id="kl-perde"') >= 0, caixaDeEntrar(m) ? 'sem a linha' : 'sem janela');
  m = mundoShim({ nuvem: true, logado: false, login401: true, kvTela: tela });
  m.ctx.klAlteracaoPendente = () => false;
  await sobe(m); await esp(500);
  confere('acertos 1 (g): janela de entrar sem formulário sujo não tem a linha', !!caixaDeEntrar(m) && caixaDeEntrar(m).innerHTML.indexOf('kl-perde') < 0, caixaDeEntrar(m) ? 'com a linha' : 'sem janela');
  // h) leitura inteira que falha: a comum responde na mesma volta; a inteira espera a escada e volta sozinha
  const comCompro = () => ({ compromissos: { k1: { titulo: 'Reunião' } } });
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, inteiraFalha: true, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  m.ctx.KL_REVER_ESPERA = [1000];
  db = await m.ctx.claude.use('db'); c1 = await vigia(m, 'clientes/c1'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(500);
  const tentou = pediuLeitura(m, -1);
  confere('acertos 1 (h): a leitura inteira falhou e a tela segue conectada, porque a comum respondeu na mesma volta', tentou >= 1 && pediuLeitura(m, 1) >= 1 && m.ctx.KlNet.online() === true, JSON.stringify(m.chamadas));
  m.chamadas.length = 0; m.ctx.KlNet.agora(); await esp(100);
  confere('acertos 1 (h): leitura inteira que falha: a espera vale (nenhuma inteira logo depois) e a comum segue', tentou >= 1 && pediuLeitura(m, -1) === 0 && pediuLeitura(m, 1) >= 1, 'inteiras ' + tentou + ' chamadas ' + JSON.stringify(m.chamadas));
  m.inteiraFalha = false; await esp(1000); m.chamadas.length = 0; m.ctx.KlNet.agora(); await esp(400);
  confere('acertos 1 (h): depois da espera a leitura inteira volta sozinha, a tela mostra Ana e a marca sai', pediuLeitura(m, -1) === 1 && !!c1.dado && c1.dado.nome === 'Ana' && kvDe(m, 'estado').relerTudo !== true, 'inteiras ' + pediuLeitura(m, -1) + ' ' + JSON.stringify(c1.dado));
  // i) compromisso recusado com /api/all certo: um aviso, sem marca e sem leitura inteira
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: comCompro(), mudancas: { seq: 1, ops: [], cols: comCompro() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); await esp(50);
  db.doc('compromissos/k1').update({ titulo: 'Outra' }); await esp(800);
  confere('acertos 1 (i): compromisso recusado com /api/all certo: um aviso, sem marca e sem leitura inteira', avisosCom(m, /Não gravado: sem permissão/).length === 1 && pediuLeitura(m, -1) === 0 && kvDe(m, 'estado').relerTudo !== true, avisosCom(m, /Não gravado/).length + ' avisos, inteiras ' + pediuLeitura(m, -1));
  // j) compromisso recusado com /api/all falhando: a marca vai ao disco antes da resposta dele; um aviso só; no fim, o do servidor
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, allFalha: true, allAtraso: 400, cols: comCompro(), mudancas: { seq: 1, ops: [], cols: comCompro() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); const k1 = await vigia(m, 'compromissos/k1'); await esp(50);
  db.doc('compromissos/k1').update({ titulo: 'Outra' }); await esp(200);
  confere('acertos 1 (j): /api/all ainda não respondeu e a marca já está no disco', kvDe(m, 'estado').relerTudo === true, JSON.stringify(kvDe(m, 'estado').relerTudo));
  await esp(700); m.ctx.KlNet.agora(); await esp(300);
  confere('acertos 1 (j): /api/all falhou: um aviso só e a tela mostra o do servidor (Reunião)', avisosCom(m, /Não gravado: sem permissão/).length === 1 && !!k1.dado && k1.dado.titulo === 'Reunião', avisosCom(m, /Não gravado/).length + ' avisos, ' + JSON.stringify(k1.dado));
  // k) recusa só com erro (sem mensagem): aviso com a frase padrão, sem o código
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, opSemMensagem: true, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(800);
  confere('acertos 1 (k): recusa só com erro: aviso com a frase padrão, sem o código', avisosCom(m, /Não gravado: o servidor não aceitou a alteração\. A tela voltou ao que está no servidor\./).length === 1 && avisosCom(m, /campo_nao_permitido/).length === 0, avisosCom(m, /Não gravado/).map((f) => f.textContent).join(' | '));
  // l) gravação nova durante a leitura inteira: o valor novo fica na tela; a marca sai só quando a fila esvazia
  const semN1 = () => ({ clientes: { c1: { nome: 'Ana' } }, notas: {} });
  m = await sobe(mundoShim({ nuvem: true, opRecusaColl: 'clientes', opFalhaColl: 'notas', inteiraAtraso: 400, cols: comAna(), mudancas: { seq: 1, ops: [], cols: semN1() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); c1 = await vigia(m, 'clientes/c1'); const n1 = await vigia(m, 'notas/n1'); await esp(50);
  db.doc('clientes/c1').update({ nome: 'Bia' }); await esp(150);
  db.doc('notas/n1').set({ descricao: 'Nova' }); await esp(900);
  confere('acertos 1 (l): gravação feita durante a leitura inteira: o valor novo fica na tela e Ana volta', pediuLeitura(m, -1) >= 1 && !!n1.dado && n1.dado.descricao === 'Nova' && !!c1.dado && c1.dado.nome === 'Ana', JSON.stringify([n1.dado, c1.dado]));
  confere('acertos 1 (l): com a gravação nova ainda na fila, a marca continua no disco', m.ctx.KlNet.naFila() === 1 && kvDe(m, 'estado').relerTudo === true, JSON.stringify([m.ctx.KlNet.naFila(), kvDe(m, 'estado').relerTudo]));
  m.opFalhaColl = ''; m.mudancas.cols.notas.n1 = { descricao: 'Nova' }; m.ctx.KlNet.agora(); await esp(1300);
  confere('acertos 1 (l): a marca sai quando a fila esvazia e a leitura inteira passa', kvDe(m, 'estado').relerTudo !== true && (kvDe(m, 'estado').queue || []).length === 0 && !!n1.dado && n1.dado.descricao === 'Nova', JSON.stringify([kvDe(m, 'estado').relerTudo, (kvDe(m, 'estado').queue || []).length]));
}

(async () => {
  // ---------- arquivos ----------
  const man = JSON.parse(fs.readFileSync(path.join(WEB, 'manifest.webmanifest'), 'utf8'));
  confere('manifesto: nome, abre no modo campo, tela cheia', man.name === 'Klistocch Campo' && man.start_url === '/?campo' && man.display === 'standalone', JSON.stringify(man));
  const tam = (arq) => { const b = fs.readFileSync(path.join(WEB, arq.replace(/^\//, ''))); return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); };
  confere('ícones 192 e 512 existem e têm o tamanho declarado', man.icons.every((i) => tam(i.src) === i.sizes) && man.icons.some((i) => i.sizes === '512x512'), man.icons.map((i) => i.src).join(','));

  // ---------- service worker simulado ----------
  const rede = { on: true };
  const sw = simularSw(rede);
  await new Promise((ok) => sw.ouvintes.install({ waitUntil: (p) => p.then(ok, ok) }));
  confere('instalação guarda a tela (index.html e shim.js)', sw.guardado.has('/index.html') && sw.guardado.has('/shim.js'), [...sw.guardado.keys()].join(','));
  let nenhumApi = true;
  for (const c of ['/api/changes?since=0', '/api/ping', '/api/info', '/blob/0123456789abcdef.jpg', '/arquivo/abc', '/webhooks/asaas', '/api']) {
    const x = await sw.pedir(c); if (!x.passou) nenhumApi = false;
    const y = await sw.pedir(c, { navegar: true }); if (!y.passou) nenhumApi = false;
  }
  const post = await sw.pedir('/api/op', { metodo: 'POST' });
  confere('/api/*, /blob/*, /arquivo/* e /webhooks/* nunca passam pelo service worker', nenhumApi && post.passou, '');
  const antes = sw.guardado.size;
  await sw.pedir('/?campo', { navegar: true });
  confere('página com rede: vem da rede e a cópia é atualizada em /index.html', sw.guardado.get('/index.html').corpo === 'rede:/', sw.guardado.get('/index.html') && sw.guardado.get('/index.html').corpo);
  rede.on = false;
  const off = await sw.pedir('/?campo', { navegar: true });
  confere('página sem rede: abre a cópia guardada', !off.passou && off.r && /^rede:/.test(off.r.corpo), off.r && off.r.corpo);
  const offApi = await sw.pedir('/api/changes?since=0');
  confere('sem rede, /api/* continua passando direto (a fila do shim cuida)', offApi.passou, '');
  const outro = await sw.pedir('/qualquer.txt');
  confere('arquivo fora da lista não é guardado', outro.passou && sw.guardado.size === antes, sw.guardado.size);

  await testaSwPagina();
  await testaInstalacaoSw();
  await testaShimNuvem();
  await testaCorrecoes4();
  await testaCorrecoes5();
  await testaCorrecoes6();
  await testaCorrecoes7();
  await testaAcertos1();

  // ---------- servidor de verdade (nuvem) ----------
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-pwa-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados,
    KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'pasta',
    KLISTOCCH_BACKUP_DIR: dados + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_PORTA: String(porta), KLISTOCCH_TRAVA_ESPERA_S: '3',
  });
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let pronto = false;
  for (let i = 0; i < 100 && !pronto; i++) { await esp(100); try { pronto = (await pedido('GET', '/api/saude')).s === 200; } catch (e) { /* ligando */ } }
  if (!pronto) { console.error('o servidor não ligou: ' + log); process.exit(1); }
  try {
    let r = await pedido('GET', '/manifest.webmanifest');
    confere('manifesto servido como application/manifest+json', r.s === 200 && /^application\/manifest\+json/.test(r.h['content-type']) && JSON.parse(r.t).start_url === '/?campo', r.s + ' ' + r.h['content-type']);
    r = await pedido('GET', '/sw.js');
    confere('service worker servido como JavaScript, com Service-Worker-Allowed e sem cache longo', r.s === 200 && /^text\/javascript/.test(r.h['content-type']) && r.h['service-worker-allowed'] === '/' && r.h['cache-control'] === 'no-cache', JSON.stringify(r.h));
    r = await pedido('GET', '/icone-512.png');
    confere('ícone servido como image/png', r.s === 200 && r.h['content-type'] === 'image/png', r.s + ' ' + r.h['content-type']);
    r = await pedido('GET', '/?campo');
    confere('/?campo abre a tela (index.html com o shim)', r.s === 200 && /text\/html/.test(r.h['content-type']) && /<script src="shim.js">/.test(r.t), r.s);
    r = await pedido('GET', '/api/changes?since=0');
    confere('sem chave, o marceneiro recebe 401 (a tela pede a chave)', r.s === 401, r.s + ' ' + r.t);
    r = await pedido('POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' });
    const ck = String((r.h['set-cookie'] || [])[0] || '').split(';')[0];
    r = await pedido('GET', '/api/info', undefined, { cookie: ck });
    const chave = r.j && r.j.chaveCampo;
    confere('o escritório vê a chave de 12 números para passar ao marceneiro', chave && chave.replace(/\D/g, '').length === 12, r.t);
    let semCache = true; const vistos = [];
    for (const c of ['/api/ping', '/api/changes?since=0', '/api/all']) {
      r = await pedido('GET', c, undefined, { chave });
      vistos.push(c + '=' + r.s + ' ' + r.h['cache-control']);
      if (r.s !== 200 || r.h['cache-control'] !== 'no-store') semCache = false;
    }
    confere('com a chave do campo, as respostas de /api/* vêm com Cache-Control: no-store', semCache, vistos.join(' | '));
    // correções 7, ponto 1: since=-1 (menor que qualquer registro) responde a lista inteira, como o shim pede depois da fila
    r = await pedido('GET', '/api/changes?since=-1', undefined, { chave });
    confere('servidor: GET /api/changes?since=-1 responde a lista inteira (full: true)', r.s === 200 && !!r.j && r.j.full === true, r.s + ' ' + r.t.slice(0, 160));
  } finally {
    proc.kill('SIGTERM');
    await new Promise((ok) => proc.once('exit', ok));
    fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(dados + '-bk', { recursive: true, force: true });
  }
  console.log(falhas.length ? '\n' + falhas.length + ' falha(s).' : '\nCampo pelo link OK: manifesto, service worker, ícones e /api/* fora do cache.');
  process.exit(falhas.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
