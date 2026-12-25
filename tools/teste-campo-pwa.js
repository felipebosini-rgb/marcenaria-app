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
  const stores = { kv: new Map(), fotos: new Map() }, idb = { stores, leituraFalha: false, fila: [], ativa: null, falhaTransacao: null, parar: null, aoIniciar: null };
  const depois = (f) => setTimeout(f, 0);
  // uma transação roda por vez (na ordem de criação): cada pedido com um setTimeout; sem pedido pendente, completa
  function proxima() { if (idb.ativa || !idb.fila.length) return; const t = idb.fila.shift(); idb.ativa = t; t.roda(); }
  const banco = {
    transaction(n, modo) {
      const m = stores[n];
      const t = { modo, pedidos: [], diario: [], leu: [], apagaFila: false, espera: 0, antesFim: null, terminou: false, abortar: false, oncomplete: null, onerror: null, onabort: null };
      const registra = (k) => t.diario.push({ m, k, has: m.has(k), val: m.has(k) ? m.get(k) : undefined });
      const fecha = (x) => { if (idb.ativa === x) { idb.ativa = null; proxima(); } };
      const desfaz = () => { if (t.terminou) return; t.terminou = true; for (let i = t.diario.length - 1; i >= 0; i--) { const d = t.diario[i]; if (d.has) d.m.set(d.k, d.val); else d.m.delete(d.k); } fecha(t); if (t.onabort) t.onabort(); };
      const pede = (f) => { const r = {}; t.pedidos.push(() => f(r)); return r; };
      t.objectStore = () => ({
        get(k) { t.leu.push(k); return pede((r) => { if (idb.leituraFalha) { if (r.onerror) r.onerror(); return; } r.result = m.has(k) ? (n === 'fotos' ? m.get(k) : JSON.parse(JSON.stringify(m.get(k)))) : undefined; if (r.onsuccess) r.onsuccess(); }); },
        getAllKeys() { return pede((r) => { r.result = [...m.keys()]; if (r.onsuccess) r.onsuccess(); }); },
        put(v, k) { return pede((r) => {
          if (idb.falhaTela && n === 'kv' && k === 'tela') { if (r.onerror) r.onerror(); desfaz(); return; }
          registra(k); m.set(k, n === 'fotos' ? v : JSON.parse(JSON.stringify(v)));
          // gravação lenta de kv/tela (atrasoTela ms): o valor já aparece na leitura, a conclusão espera; aoTerminarTela vê a janela antes dela
          if (idb.atrasoTela && n === 'kv' && k === 'tela') { t.espera = idb.atrasoTela; t.antesFim = () => { if (idb.aoTerminarTela) idb.aoTerminarTela(); }; }
        }); },
        delete(k) { if (typeof k === 'string' && k.indexOf('fila:') === 0) t.apagaFila = true; return pede(() => { registra(k); m.delete(k); }); },
        clear() { return pede(() => { for (const k of [...m.keys()]) registra(k); m.clear(); }); },
      });
      t.abort = () => { t.abortar = true; };
      const passo = (atraso) => setTimeout(() => {
        if (t.terminou) return;
        if (t.abortar || (idb.parar && idb.parar(t))) return desfaz();
        if (idb.aoIniciar) idb.aoIniciar(t);
        if (t.pedidos.length) { const p = t.pedidos.shift(); p(); const e = t.espera; t.espera = 0; return passo(e); }
        if (idb.falhaTransacao && idb.falhaTransacao(t)) return desfaz();
        t.terminou = true; if (t.antesFim) t.antesFim(); fecha(t); if (t.oncomplete) t.oncomplete();
      }, atraso || 0);
      t.roda = () => passo(0);
      idb.fila.push(t); proxima();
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
    (m.opsEnviadas = m.opsEnviadas || []).push({ id: corpoOp.id, coll: corpoOp.coll, op: corpoOp.op, xop: opc && opc.headers ? opc.headers['x-op'] : undefined });
    if (m.opFalhaColl && corpoOp.coll === m.opFalhaColl) return { status: 503, json: null };
    if (m.opStatus || (m.opRecusaColl && corpoOp.coll === m.opRecusaColl)) return { status: m.opStatus || 403, json: m.opSemMensagem ? { erro: 'campo_nao_permitido' } : { mensagem: 'sem permissão' } };
    return m.opFalha ? { status: 503, json: null } : { status: 200, json: { ok: true, seq: 1 } };
  }
  if (so === '/api/foto') { (m.fotosEnviadas = m.fotosEnviadas || []).push(opc && opc.headers ? opc.headers['x-op'] : undefined); return { status: 200, json: { id: 'foto-' + m.fotosEnviadas.length + '.jpg' } }; }
  return { status: 404, json: { erro: 'nao existe' } };
}
// o: { protocolo, host, campo, app, nuvem (resposta do ping), pingFalha, redeLigada, login401, loginOk, logado, versao, opFalha, cols, estado, sessao: () => resposta, kvTela }
// localStorage de mentira: guarda o que a tela grava (kl_chave); chave: valor já guardado (opcional)
function lsFalso(chave) { const s = new Map(); if (chave !== undefined) s.set('kl_chave', chave); return { getItem: (k) => (s.has(k) ? s.get(k) : null), setItem: (k, v) => { s.set(k, String(v)); } }; }
// sessionStorage de mentira: a recarga de cada versão é guardada na aba; ss (Map) é compartilhado entre aberturas
function ssFalso(mapa) { const s = mapa || new Map(); return { getItem: (k) => (s.has(k) ? s.get(k) : null), setItem: (k, v) => { s.set(k, String(v)); } }; }
// navigator.locks de mentira: travas por nome, compartilhadas pelos mundos do mesmo grupo; ifAvailable devolve null se ocupada
function locksFalso(travas, m) {
  return {
    request(nome, a, b) {
      const opc = typeof a === 'function' ? {} : (a || {}), cb = typeof a === 'function' ? a : b;
      return new Promise((ok, no) => {
        if (travas.has(nome)) { if (opc.ifAvailable) { Promise.resolve(cb(null)).then(ok, no); return; } no(new Error('trava ocupada')); return; }
        travas.set(nome, { dono: m });
        const solta = () => { if (travas.has(nome) && travas.get(nome).dono === m) travas.delete(nome); };
        Promise.resolve(cb({ name: nome })).then(() => { solta(); ok(); }, (e) => { solta(); no(e); });
      });
    },
  };
}
// BroadcastChannel de mentira: entrega a todos os outros canais do mesmo nome; mundo morto não recebe nem responde
function bcFalso(bus, m) {
  return class {
    constructor(nome) { this.nome = nome; this.onmessage = null; this.dono = m; bus.push(this); }
    postMessage(d) { const copia = JSON.parse(JSON.stringify(d)); bus.forEach((c) => { if (c !== this && c.nome === this.nome && !c.dono.morto) setTimeout(() => { if (!c.dono.morto && typeof c.onmessage === 'function') c.onmessage({ data: JSON.parse(JSON.stringify(copia)) }); }, 0); }); }
    close() { }
  };
}
function mundoShim(o) {
  const m = { reg: 0, recargas: 0, permsMudaram: 0, pronto: false, primeiroNuvem: undefined, ouvintes: {}, chamadas: [], rede: { on: o.redeLigada !== false }, nuvem: o.nuvem, pingFalha: !!o.pingFalha,
    login401: !!o.login401, loginOk: !!o.loginOk, logado: o.logado !== false, versao: o.versao || 'v1', opFalha: !!o.opFalha, pingNuvem: o.pingNuvem, cols: o.cols, idb: o.banco || idbFalso(),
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
  // relógio desta aba (S2H, item 2): 'desloca' adianta o Date.now do shim sem esperar; com 0 é o relógio real
  const relogioAba = { desloca: 0 };
  class RelogioDeMentiraAba extends Date { static now() { return Date.now() + relogioAba.desloca; } }
  m.relogio = relogioAba;
  m.ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, JSON, Object, Array, String, Number, Math, Uint8Array, Error, Date: RelogioDeMentiraAba, RegExp,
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
  if (o.travas) m.ctx.navigator.locks = locksFalso(o.travas, m); // travas compartilhadas entre os mundos do mesmo grupo
  if (o.bc) m.ctx.BroadcastChannel = bcFalso(o.bus || [], m); // canal entre abas (sem locks)
  m.morrer = () => { m.morto = true; if (o.travas) for (const [nome, t] of [...o.travas]) if (t.dono === m) o.travas.delete(nome); }; // a aba fechou: some a trava e ela não responde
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
  confere('shim: sessão vencida: a fila e a cópia continuam no disco', !!estadoNoDisco && filasDoDisco(m).queue.length === 1 && !!estadoNoDisco.cache.clientes.c1, JSON.stringify(filasDoDisco(m).queue));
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
  // cópia com todas as coleções: se falta alguma, a partida zera o seq de propósito, e a gravação de rotina leva esse 0 ao disco
  const copiaCfg = { cache: { clientes: {}, projetos: {}, ocorrencias: {}, config: { geral: { telefone: '1111' } }, materiais: {}, notas: {}, notasFiscais: {}, contasPagar: {}, compromissos: {}, contatosWhatsapp: {}, conversas: {}, solicitacoes: {}, aprovacoes: {}, axiordosProjetos: {}, custosPrevistos: {}, aceitesCliente: {}, medicoes: {} }, queue: [], recusados: [], seq: 5, aparelho: 'abcdefghijklmnop', rever: {} };
  let m = await sobe(mundoShim({ nuvem: true, redeLigada: false, kvTela: { nuvem: true, sessao: null }, estado: copiaCfg }));
  const antesDisco = fotoDisco(m);
  const db = await m.ctx.claude.use('db');
  const assets = await m.ctx.claude.use('assets');
  const rSet = await recusou(() => db.doc('config/geral').set({ telefone: '2222' }));
  const rDel = await recusou(() => db.doc('config/geral').delete());
  const rUp = await recusou(() => assets.upload({ type: 'image/jpeg' }));
  const rApaga = await recusou(() => assets.delete('abc0123'));
  await esp(300);
  confere('ponto 1: com a cópia escondida, set, delete, upload e apagar foto rejeitam', rSet && rDel && rUp && rApaga, [rSet, rDel, rUp, rApaga].join(' '));
  confere('ponto 1: nada entra na fila nem muda a cópia do disco', m.ctx.KlNet.pendente('config', 'geral') === false && fotoDisco(m) === antesDisco, fotoDisco(m));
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
  m.relogio.desloca += 30200; // S2H, item 2: a janela de 30 s passa pelo relógio desta aba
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
  confere('acertos 1 (c): update recusado: um item em não aceitos e um aviso', (estadoJunto(m).recusados || []).length === 1 && avisosCom(m, /Não gravado: sem permissão\./).length === 1, JSON.stringify(estadoJunto(m).recusados || []).slice(0, 160));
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
  const discoD = JSON.parse(JSON.stringify(estadoJunto(m)));
  confere('acertos 1 (d): com a leitura falhando, o disco guarda relerTudo e o seq continua 1', discoD.relerTudo === true && discoD.seq === 1, JSON.stringify({ relerTudo: discoD.relerTudo, seq: discoD.seq }));
  const m2 = await sobe(mundoShim({ nuvem: true, cols: comAna(), mudancas: { seq: 1, ops: [], cols: comAna() }, estado: discoD, kvTela: JSON.parse(JSON.stringify(kvDe(m, 'tela'))) }));
  const c1b = await vigia(m2, 'clientes/c1'); await esp(200);
  confere('acertos 1 (d): fechada e aberta no meio, a releitura inteira vem do disco e a tela mostra Ana', pediuLeitura(m2, -1) >= 1 && !!c1b.dado && c1b.dado.nome === 'Ana', JSON.stringify(c1b.dado) + ' leituras ' + pediuLeitura(m2, -1));
  m.rede.on = true; m.chamadas.length = 0; m.ouvintes.online(); await esp(500);
  confere('acertos 1 (d): com a rede de volta, a tela volta sozinha a Ana com uma leitura inteira', !!c1.dado && c1.dado.nome === 'Ana' && pediuLeitura(m, -1) === 1, JSON.stringify(c1.dado) + ' leituras ' + pediuLeitura(m, -1));
  confere('acertos 1 (d): o seq do disco nunca fica -1 nem 0 por causa da releitura', estadoJunto(m).seq === 1 && estadoJunto(m2).seq === 1, JSON.stringify([estadoJunto(m).seq, estadoJunto(m2).seq]));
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
  confere('acertos 1 (h): depois da espera a leitura inteira volta sozinha, a tela mostra Ana e a marca sai', pediuLeitura(m, -1) === 1 && !!c1.dado && c1.dado.nome === 'Ana' && estadoJunto(m).relerTudo !== true, 'inteiras ' + pediuLeitura(m, -1) + ' ' + JSON.stringify(c1.dado));
  // i) compromisso recusado com /api/all certo: um aviso, sem marca e sem leitura inteira
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, cols: comCompro(), mudancas: { seq: 1, ops: [], cols: comCompro() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); await esp(50);
  db.doc('compromissos/k1').update({ titulo: 'Outra' }); await esp(800);
  confere('acertos 1 (i): compromisso recusado com /api/all certo: um aviso, sem marca e sem leitura inteira', avisosCom(m, /Não gravado: sem permissão/).length === 1 && pediuLeitura(m, -1) === 0 && estadoJunto(m).relerTudo !== true, avisosCom(m, /Não gravado/).length + ' avisos, inteiras ' + pediuLeitura(m, -1));
  // j) compromisso recusado com /api/all falhando: a marca vai ao disco antes da resposta dele; um aviso só; no fim, o do servidor
  m = await sobe(mundoShim({ nuvem: true, opStatus: 403, allFalha: true, allAtraso: 400, cols: comCompro(), mudancas: { seq: 1, ops: [], cols: comCompro() }, kvTela: tela }));
  db = await m.ctx.claude.use('db'); const k1 = await vigia(m, 'compromissos/k1'); await esp(50);
  db.doc('compromissos/k1').update({ titulo: 'Outra' }); await esp(200);
  confere('acertos 1 (j): /api/all ainda não respondeu e a marca já está no disco', estadoJunto(m).relerTudo === true, JSON.stringify(estadoJunto(m).relerTudo));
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
  confere('acertos 1 (l): com a gravação nova ainda na fila, a marca continua no disco', m.ctx.KlNet.naFila() === 1 && estadoJunto(m).relerTudo === true, JSON.stringify([m.ctx.KlNet.naFila(), estadoJunto(m).relerTudo]));
  m.opFalhaColl = ''; m.mudancas.cols.notas.n1 = { descricao: 'Nova' }; m.ctx.KlNet.agora(); await esp(1300);
  confere('acertos 1 (l): a marca sai quando a fila esvazia e a leitura inteira passa', estadoJunto(m).relerTudo !== true && filasDoDisco(m).queue.length === 0 && !!n1.dado && n1.dado.descricao === 'Nova', JSON.stringify([estadoJunto(m).relerTudo, filasDoDisco(m).queue.length]));
}

function filasDoDisco(m) {
  const queue = [], keys = [];
  for (const [k, v] of m.idb.stores.kv) { if (k.indexOf('fila:') === 0) { keys.push(k); queue.push(...((v && v.queue) || [])); } }
  const est = m.idb.stores.kv.get('estado');
  if (est && est.queue) queue.push(...est.queue);
  return { queue, keys };
}
// (S2) cada aba guarda a sua fila, recusados e marcas em fila:<aba>: o ajudante junta, como a tela vê, essas filas com a sobra do estado
function estadoJunto(m) {
  const e = m.idb.stores.kv.get('estado') || {};
  const filas = [...m.idb.stores.kv.entries()].filter(([k]) => k.indexOf('fila:') === 0).map(([, v]) => v || {});
  const junta = (c) => [].concat(...filas.map((f) => (Array.isArray(f[c]) ? f[c] : [])), Array.isArray(e[c]) ? e[c] : []);
  return Object.assign({}, e, { queue: junta('queue'), recusados: junta('recusados'), rever: Object.assign({}, e.rever || {}, ...filas.map((f) => f.rever || {})), relerTudo: e.relerTudo === true || filas.some((f) => f.relerTudo === true) });
}
// ponto 1: compara a fila e a cópia do disco, sem a forma do estado
function fotoDisco(m) {
  const c = (m.idb.stores.kv.get('estado') || {}).cache || {}, cheia = {};
  Object.keys(c).forEach((k) => { if (Object.keys(c[k] || {}).length) cheia[k] = c[k]; }); // coleção vazia não conta: a forma do cache muda quando a tela o normaliza
  return JSON.stringify({ fila: filasDoDisco(m).queue, copia: cheia, seq: (m.idb.stores.kv.get('estado') || {}).seq, recusados: estadoJunto(m).recusados });
}
function chavesFila(g) { return [...g.banco.stores.kv.keys()].filter((k) => k.indexOf('fila:') === 0); }
function enviosDe(m, id) { return (m.opsEnviadas || []).filter((o) => o.id === id).length; }
// um grupo de abas: o mesmo banco (o mesmo aparelho), as mesmas travas (se houver) e o mesmo canal entre abas
function grupoS2(comLocks) { const g = { banco: idbFalso(), travas: comLocks ? new Map() : undefined, bus: [] }; g.banco.stores.kv.set('tela', { nuvem: true, sessao: { perms: ['proj.ver', 'fin.ver'], admin: false } }); return g; }
function abaS2(g, o) { return mundoShim(Object.assign({ nuvem: true, redeLigada: false, banco: g.banco, travas: g.travas, bus: g.bus, bc: true }, o || {})); }
async function vigiaS2(m, caminho) { const v = await vigia(m, caminho); await esp(40); return v; }
// aba que fecha de verdade: o navegador dispara pagehide (o simulador guarda os ouvintes em m.ouvintes) e a aba morre (S2, rodada E, item 4)
async function fechaS2(m) { if (typeof m.ouvintes.pagehide !== 'function') throw new Error('sem ouvinte pagehide'); m.ouvintes.pagehide({}); await esp(200); m.morrer(); }
async function testaS2a() {
  const anaCols = () => ({ clientes: { c1: { nome: 'Ana' } } });
  // 8a.1: A e B vivas, sem rede, um item em cada: duas fila: no disco; B grava de novo e a de A continua
  let g = grupoS2(true);
  const A = abaS2(g, {}); await sobe(A);
  const B = abaS2(g, {}); await sobe(B);
  const dbA = await A.ctx.claude.use('db'), dbB = await B.ctx.claude.use('db');
  dbA.doc('clientes/a1').set({ nome: 'Ana' }); await esp(200);
  dbB.doc('clientes/b1').set({ nome: 'Bia' }); await esp(200);
  dbB.doc('clientes/b2').set({ nome: 'Bea' }); await esp(200);
  const f1 = filasDoDisco(A);
  confere('8a.1: duas filas no disco; a de A continua com a1, e a de B tem b1 e b2', chavesFila(g).length === 2 && f1.queue.some((q) => q.id === 'a1') && f1.queue.filter((q) => q.id === 'b1' || q.id === 'b2').length === 2, chavesFila(g).join(',') + ' ' + f1.queue.map((q) => q.id).join(','));

  // 8a.1 mais firme (S2, rodada F, item 5): A segue viva; B passa a janela de adoção com rede: a fila de A fica no disco e B não envia o item dela
  B.rede.on = true;
  for (let i = 0; i < 10; i++) { B.relogio.desloca += 31000; B.ctx.KlNet.agora(); await esp(300); }
  confere('8a.1 firme: com A viva, B com rede não adota: a1 segue na fila de A no disco e B não a envia', enviosDe(B, 'a1') === 0 && filasDoDisco(A).queue.some((q) => q.id === 'a1') && chavesFila(g).length === 1, 'envios a1 ' + enviosDe(B, 'a1') + ' chaves ' + chavesFila(g).join(','));

  // 8a.2: A morre (solta as travas); B, no tick, adota e envia a1 uma vez; a fila: de A some
  B.rede.on = true; A.morrer();
  // a adoção no tick acontece no máximo a cada 30 s (a janela começou no tick da partida de B): espera a janela
  for (let i = 0; i < 10 && enviosDe(B, 'a1') === 0; i++) { B.relogio.desloca += 31000; B.ctx.KlNet.agora(); await esp(300); }
  await esp(400);
  confere('8a.2: A morreu, B adota no tick, envia a1 uma vez e nenhuma fila: sobra no disco', enviosDe(B, 'a1') === 1 && chavesFila(g).length === 0, 'envios a1 ' + enviosDe(B, 'a1') + ' chaves ' + chavesFila(g).join(','));

  // 8a.3: docs: A muda c1, B regrava o estado com o valor antigo, A morre, C abre: mostra o de A; depois do envio liga a releitura
  g = grupoS2(true);
  g.banco.stores.kv.set('estado', estadoComFila6(5, [], { c1: { nome: 'Ana' } }));
  const A3 = abaS2(g, {}); await sobe(A3);
  const B3 = abaS2(g, {}); await sobe(B3);
  const dA3 = await A3.ctx.claude.use('db'), dB3 = await B3.ctx.claude.use('db');
  dA3.doc('clientes/c1').set({ nome: 'Carla' }); await esp(200);
  dB3.doc('clientes/c2').set({ nome: 'Bruna' }); await esp(200);
  A3.morrer();
  const C3 = abaS2(g, { mudancas: { seq: 5, ops: [], cols: {} } }); await sobe(C3); // lista desde 5 não vem inteira: a releitura só volta pelo since=-1
  const v3 = await vigiaS2(C3, 'clientes/c1');
  confere('8a.3: C mostra o valor de A (Carla) logo na primeira mostra', !!v3.dado && v3.dado.nome === 'Carla', JSON.stringify(v3.dado));
  C3.rede.on = true; C3.chamadas.length = 0; C3.ctx.KlNet.agora(); await esp(400);
  confere('8a.3: depois do envio, a releitura é ligada (lista inteira)', enviosDe(C3, 'c1') === 1 && C3.chamadas.indexOf('GET /api/changes?since=-1') >= 0, JSON.stringify(C3.chamadas));

  // 8a.4: estado antigo com queue, recusados e rever: migra, mostra, envia; o estado fica sem eles
  g = grupoS2(true);
  const antigo = estadoComFila6(5, [{ op: 'set', coll: 'clientes', id: 'x1', data: { nome: 'Xis' }, chave: 'opantiga0000001' }], { x1: { nome: 'Xis' } });
  antigo.recusados = [{ em: '2026-12-24T10:00:00.000Z', status: 403, motivo: 'sem permissão', op: 'set', coll: 'clientes', id: 'r1', data: {} }];
  antigo.rever = { 'medicoes/m1': 1 };
  g.banco.stores.kv.set('estado', antigo);
  const M4 = abaS2(g, {}); await sobe(M4);
  const pend4 = M4.ctx.KlNet.pendente('clientes', 'x1'), naFila4 = M4.ctx.KlNet.naFila();
  M4.rede.on = true; M4.ctx.KlNet.agora(); await esp(400);
  const est4 = g.banco.stores.kv.get('estado') || {};
  confere('8a.4: estado antigo migra para a fila, mostra e envia x1 uma vez; o estado fica sem queue, recusados e rever', pend4 === true && naFila4 === 1 && enviosDe(M4, 'x1') === 1 && !est4.queue && !est4.recusados && !est4.rever, 'pend ' + pend4 + ' fila ' + naFila4 + ' envios ' + enviosDe(M4, 'x1') + ' ' + JSON.stringify(est4).slice(0, 200));

  // 8a.5: adoção cuja transação falha: nada perdido nem duplicado; a próxima conclui
  g = grupoS2(true);
  const A5 = abaS2(g, {}); await sobe(A5);
  const dA5 = await A5.ctx.claude.use('db'); dA5.doc('clientes/a1').set({ nome: 'Ana' }); await esp(200);
  A5.morrer();
  g.banco.falhaTransacao = (t) => { if (t.apagaFila && !g.banco.usouFalha) { g.banco.usouFalha = true; return true; } return false; };
  const B5 = abaS2(g, { redeLigada: false }); await sobe(B5);
  const sobrou5 = chavesFila(g).length;
  g.banco.falhaTransacao = null;
  B5.ctx.KlNet.agora(); B5.rede.on = true; await esp(300); B5.ctx.KlNet.agora(); await esp(400);
  confere('8a.5: a adoção que falhou deixa a fila da outra aba; a próxima conclui e a1 sai uma vez', sobrou5 >= 1 && enviosDe(B5, 'a1') === 1 && chavesFila(g).length === 0, 'sobrou ' + sobrou5 + ' envios ' + enviosDe(B5, 'a1') + ' chaves ' + chavesFila(g).join(','));

  // 8a.6: sair em A conta as duas filas; geração soma 1; B recarrega no tick e não regrava nada
  g = grupoS2(true);
  const A6 = abaS2(g, {}); await sobe(A6);
  const B6 = abaS2(g, {}); await sobe(B6);
  const confirms6 = [];
  A6.ctx.confirm = (msg) => { confirms6.push(String(msg)); return true; };
  const dA6 = await A6.ctx.claude.use('db'), dB6 = await B6.ctx.claude.use('db');
  dA6.doc('clientes/a1').set({ nome: 'Ana' }); dB6.doc('clientes/b1').set({ nome: 'Bia' }); await esp(300);
  await A6.ctx.KlNet.sair(); await esp(200);
  confere('8a.6: sair em A conta as 2 pendências (a1 e b1)', confirms6.length === 1 && confirms6[0].indexOf('2 alteração') === 0, JSON.stringify(confirms6));
  confere('8a.6: a geração soma 1 e nenhuma fila:* nem estado sobra no disco', g.banco.stores.kv.get('geracao') === 1 && chavesFila(g).length === 0 && !g.banco.stores.kv.has('estado'), 'geracao ' + g.banco.stores.kv.get('geracao') + ' chaves ' + chavesFila(g).join(','));
  B6.ctx.KlNet.agora(); await esp(300);
  confere('8a.6: B recarrega no tick e não regrava nada', B6.recargas === 1 && chavesFila(g).length === 0 && !g.banco.stores.kv.has('estado'), 'recargas ' + B6.recargas + ' chaves ' + chavesFila(g).join(','));

  // 8a.6 com salvar atrasado (S2, rodada F, item 4): B muda menos de 300 ms antes do Sair de A; o salvar que vence depois não volta ao disco
  g = grupoS2(true);
  const A6s = abaS2(g, {}); await sobe(A6s);
  const B6s = abaS2(g, {}); await sobe(B6s);
  A6s.ctx.confirm = () => true;
  const dB6s = await B6s.ctx.claude.use('db');
  dB6s.doc('clientes/b1').set({ nome: 'Bia' }); await esp(50);
  // S2G, item 10: uma foto que ainda não subiu (tmp-) apagada logo antes do Sair: assets.delete chama salvar() sem true, e esse salvar vence depois do Sair
  const assB6s = await B6s.ctx.claude.use('assets'); const fotoB6s = await assB6s.upload(new Blob(['foto-8a6'], { type: 'image/jpeg' })); await esp(50);
  confere('8a.6 com salvar atrasado: a foto ainda não subiu (id tmp-) antes do delete', String(fotoB6s.id).indexOf('tmp-') === 0, String(fotoB6s.id));
  await assB6s.delete(fotoB6s.id);
  await A6s.ctx.KlNet.sair(); await esp(600);
  confere('8a.6 com salvar atrasado: depois do Sair, nada de B volta ao disco (sem estado, sem fila:*, geração 1)', g.banco.stores.kv.get('geracao') === 1 && !g.banco.stores.kv.has('estado') && chavesFila(g).length === 0, 'geracao ' + g.banco.stores.kv.get('geracao') + ' estado ' + g.banco.stores.kv.has('estado') + ' chaves ' + chavesFila(g).join(','));

  // 8a.7: campo não adota fila de tela, nem o contrário
  g = grupoS2(true);
  const T7 = abaS2(g, {}); await sobe(T7);
  const dT7 = await T7.ctx.claude.use('db'); dT7.doc('clientes/t1').set({ nome: 'Tela' }); await esp(200);
  const K7 = abaS2(g, { campo: true }); await sobe(K7);
  const vK7 = await vigiaS2(K7, 'clientes/t1');
  confere('8a.7: campo não adota a fila de tela (nada pendente na campo, a fila de tela segue no disco)', K7.ctx.KlNet.pendente('clientes', 't1') === false && K7.ctx.KlNet.naFila() === 0 && chavesFila(g).length === 1, 'pendente ' + K7.ctx.KlNet.pendente('clientes', 't1') + ' fila ' + K7.ctx.KlNet.naFila() + ' chaves ' + chavesFila(g).length + ' ' + JSON.stringify(vK7.dado));
  const dK7 = await K7.ctx.claude.use('db'); dK7.doc('clientes/k1').set({ nome: 'Campo' }); await esp(200);
  T7.morrer(); K7.morrer();
  const T7b = abaS2(g, {}); await sobe(T7b);
  const vT7 = await vigiaS2(T7b, 'clientes/t1'), vK7b = await vigiaS2(T7b, 'clientes/k1');
  confere('8a.7: tela adota a fila de tela (t1 pendente nela) e não a de campo (k1 fica no disco)', T7b.ctx.KlNet.pendente('clientes', 't1') === true && T7b.ctx.KlNet.pendente('clientes', 'k1') === false && chavesFila(g).length === 2, 'chaves ' + chavesFila(g).length + ' ' + JSON.stringify([vT7.dado, vK7b.dado]));

  // 8a.8: sem locks, com BroadcastChannel: viva respondeu, não adota; morta não responde, adota
  g = grupoS2(false);
  const A8 = abaS2(g, { bc: true }); await sobe(A8);
  const dA8 = await A8.ctx.claude.use('db'); dA8.doc('clientes/a1').set({ nome: 'Ana' }); await esp(200);
  const B8 = abaS2(g, { bc: true }); await sobe(B8);
  confere('8a.8: sem locks com canal: a aba viva respondeu e B não adota a1', chavesFila(g).length === 1 && B8.ctx.KlNet.naFila() === 0, chavesFila(g).join(',') + ' ' + B8.ctx.KlNet.naFila());
  A8.morrer();
  const C8 = abaS2(g, { bc: true }); await sobe(C8);
  C8.rede.on = true; C8.ctx.KlNet.agora(); await esp(400);
  confere('8a.8: com canal, aba morta não responde: C adota a1 e envia uma vez', enviosDe(C8, 'a1') === 1 && enviosDe(B8, 'a1') === 0, 'C ' + enviosDe(C8, 'a1') + ' B ' + enviosDe(B8, 'a1'));
  // sem locks e sem canal: todas tidas como mortas, adota e envia uma vez
  g = grupoS2(false);
  const A8b = abaS2(g, { bc: false }); await sobe(A8b);
  const dA8b = await A8b.ctx.claude.use('db'); dA8b.doc('clientes/a1').set({ nome: 'Ana' }); await esp(200);
  // A fecha com pagehide antes de B abrir: a fila gravada com vivo 0 não é de aba viva (S2, rodada E, item 4)
  await fechaS2(A8b);
  const B8b = abaS2(g, { bc: false }); await sobe(B8b);
  B8b.rede.on = true; B8b.ctx.KlNet.agora(); await esp(400);
  confere('8a.8: sem locks e sem canal, a aba é tida como morta: B adota e envia a1 uma vez', enviosDe(B8b, 'a1') === 1, 'envios ' + enviosDe(B8b, 'a1'));

  // 8a.8c: sem locks e sem canal, A morre sem pagehide: a fila é recente e B não adota; com vivo de 2 min atrás no disco, C adota e envia uma vez (S2, rodada E, item 4)
  g = grupoS2(false);
  const A8c = abaS2(g, { bc: false }); await sobe(A8c);
  const dA8c = await A8c.ctx.claude.use('db'); dA8c.doc('clientes/a1').set({ nome: 'Ana' }); await esp(200);
  const B8c = abaS2(g, { bc: false, redeLigada: true }); await sobe(B8c);
  A8c.morrer();
  B8c.ctx.KlNet.agora(); await esp(400);
  confere('8a.8c: A morreu sem pagehide e a fila é recente: B não adota a1 nem envia', enviosDe(B8c, 'a1') === 0 && chavesFila(g).length === 1, 'envios ' + enviosDe(B8c, 'a1') + ' chaves ' + chavesFila(g).join(','));
  // o vivo de A recua 2 min no disco (a fila ficou parada): a abertura seguinte adota
  const chaveA8c = chavesFila(g)[0], filaA8c = g.banco.stores.kv.get(chaveA8c);
  filaA8c.vivo = Date.now() - 120000; g.banco.stores.kv.set(chaveA8c, filaA8c);
  const C8c = abaS2(g, { bc: false, redeLigada: true }); await sobe(C8c);
  C8c.ctx.KlNet.agora(); await esp(400);
  confere('8a.8c: com vivo de 2 min atrás no disco, C adota a1 e envia uma vez', enviosDe(C8c, 'a1') === 1 && chavesFila(g).length === 0, 'envios ' + enviosDe(C8c, 'a1') + ' chaves ' + chavesFila(g).join(','));

  // 8a.9: aparelho: a segunda aba viva usa outro; recarregar sozinha mantém o mesmo
  g = grupoS2(true);
  g.banco.stores.kv.set('estado', estadoComFila6(5, [], {}));
  const A9 = abaS2(g, {}); await sobe(A9);
  const B9 = abaS2(g, {}); await sobe(B9);
  const apsA = [...g.travas.keys()].filter((k) => k.indexOf('kl-ap:') === 0);
  confere('8a.9: a segunda aba viva usa outro aparelho (duas travas de aparelho, a do estado com a primeira)', apsA.length === 2 && g.travas.get('kl-ap:abcdefghijklmnop').dono === A9, apsA.join(','));
  A9.morrer();
  const A9b = abaS2(g, {}); await sobe(A9b);
  confere('8a.9: recarregar sozinha mantém o mesmo aparelho', g.travas.get('kl-ap:abcdefghijklmnop') && g.travas.get('kl-ap:abcdefghijklmnop').dono === A9b, JSON.stringify([...g.travas.keys()]));

  // 8a.10: 401 de login com fila vazia: não apaga a fila: da outra aba
  g = grupoS2(true);
  const B10 = abaS2(g, {}); await sobe(B10);
  const dB10 = await B10.ctx.claude.use('db'); dB10.doc('clientes/b1').set({ nome: 'Bia' }); await esp(200);
  const A10 = abaS2(g, { redeLigada: true, logado: false, login401: true }); await sobe(A10); await esp(400);
  // A grava a sua fila só com relerTudo (na partida viu aba viva): não tem item. A chave de B segue com b1 e nenhuma outra fila tem item (S2, rodada E, item 6)
  const filaDe = (k) => (g.banco.stores.kv.get(k) || {}).queue || [];
  const chaveB10 = chavesFila(g).filter((k) => filaDe(k).some((q) => q.id === 'b1'));
  const outrasCom10 = chavesFila(g).filter((k) => chaveB10.indexOf(k) < 0 && filaDe(k).length > 0);
  confere('8a.10: 401 de login com fila vazia não apaga a fila da outra aba: a chave de B segue com b1 e nenhuma outra fila tem item', chaveB10.length === 1 && outrasCom10.length === 0, chavesFila(g).join(',') + ' b1 em ' + chaveB10.join(',') + ' outras com item ' + outrasCom10.join(','));

  // 8a.10b (S2G, rodada I, item 3): aba logada, com cliente vindo de cols; fila da aba vazia; x1 em estado.queue no disco; só então o 401 e agora()
  // Prova de que a função rodou: caso irmão, sem x1, o estado do disco some. Quebra: apagar sempre derruba os dois
  g = grupoS2(true);
  const A10b = abaS2(g, { redeLigada: true, logado: true, cols: { clientes: { c1: { nome: 'Ana' } } } }); await sobe(A10b); await esp(300);
  g.banco.stores.kv.set('estado', estadoComFila6(5, [{ op: 'set', coll: 'clientes', id: 'x1', data: { nome: 'Xis' }, chave: 'opantiga0000010' }], { x1: { nome: 'Xis' } }));
  A10b.login401 = true; A10b.ctx.KlNet.agora(); await esp(400);
  const est10b = g.banco.stores.kv.get('estado') || {};
  confere('8a.10b: 401 de login não apaga o item de estado.queue (x1 segue em estado.queue no disco)', (est10b.queue || []).some((q) => q.id === 'x1'), JSON.stringify((est10b.queue || []).map((q) => q.id)));
  const gI10b = grupoS2(true);
  const I10b = abaS2(gI10b, { redeLigada: true, logado: true, cols: { clientes: { c1: { nome: 'Ana' } } } }); await sobe(I10b); await esp(300);
  gI10b.banco.stores.kv.set('estado', estadoComFila6(5, [], { c1: { nome: 'Ana' } }));
  I10b.login401 = true; I10b.ctx.KlNet.agora(); await esp(400);
  // a rodada I (item 3) aceita "some ou fica vazio": o código regrava o estado com a cópia vazia depois de apagar
  const estIrmao10b = gI10b.banco.stores.kv.get('estado');
  const vazioIrmao10b = !estIrmao10b || (!(estIrmao10b.queue || []).length && Object.keys(estIrmao10b.cache || {}).every((c) => Object.keys(estIrmao10b.cache[c] || {}).length === 0));
  confere('8a.10b (irmão, sem x1): o 401 com a fila vazia faz a função rodar: o estado do disco some ou fica vazio (sem cópia, sem fila)', vazioIrmao10b, 'estado no disco: ' + JSON.stringify(estIrmao10b || null).slice(0, 160));

  // 8a.11: leitura inteira falhando: o aviso do item 6 sai na mesma volta, uma vez; a releitura que dá certo depois não repete
  g = grupoS2(true);
  const M11 = abaS2(g, { redeLigada: true, opStatus: 403, inteiraFalha: true, cols: anaCols(), mudancas: { seq: 1, ops: [], cols: anaCols() } }); await sobe(M11);
  const db11 = await M11.ctx.claude.use('db'); await esp(50);
  db11.doc('clientes/c1').update({ nome: 'Bia' }); await esp(800);
  const av11 = () => M11.ctx.document.body.filhos.filter((f) => /A tela ainda mostra o valor antigo/.test(String(f.textContent || ''))).length;
  confere('8a.11: leitura inteira falhando: o aviso sai na mesma volta, uma vez', av11() === 1, 'avisos ' + av11());
  M11.inteiraFalha = false; M11.ctx.KlNet.agora(); await esp(400);
  confere('8a.11: a releitura que dá certo depois não repete o aviso', av11() === 1, 'avisos ' + av11());

  // 8a.12: gravação ao fechar: a página morre logo depois da T1 (a fila vai ao disco, o estado não); a próxima abertura mostra a medida
  g = grupoS2(true);
  const A12 = abaS2(g, {}); await sobe(A12);
  g.banco.parar = (t) => { if (t.leu.indexOf('geracao') >= 0 && !g.banco.parou) { g.banco.parou = true; A12.morrer(); return true; } return false; };
  const dA12 = await A12.ctx.claude.use('db'); dA12.doc('clientes/a1').set({ nome: 'Ana' }); await esp(400);
  confere('8a.12: a fila com a1 está no disco mesmo com a página morta antes da T2', filasDoDisco(A12).queue.some((q) => q.id === 'a1'), chavesFila(g).join(','));
  const C12 = abaS2(g, {}); await sobe(C12);
  const v12 = await vigiaS2(C12, 'clientes/a1');
  confere('8a.12: a próxima abertura mostra a medida', !!v12.dado && v12.dado.nome === 'Ana', JSON.stringify(v12.dado));

  // 8a.14: estado com queue vazia e recusados cheios: continuam em Conexão depois de gravar e reabrir
  g = grupoS2(true);
  const e14 = estadoComFila6(5, [], {});
  e14.recusados = [{ em: '2026-12-24T10:00:00.000Z', status: 403, motivo: 'sem permissão', op: 'set', coll: 'clientes', id: 'r14', data: {} }];
  g.banco.stores.kv.set('estado', e14);
  const N14 = abaS2(g, {}); await sobe(N14);
  const cx14a = await abreConexao(N14);
  const dN14 = await N14.ctx.claude.use('db'); dN14.doc('clientes/c14').set({ nome: 'Catia' }); await esp(300);
  N14.morrer();
  const O14 = abaS2(g, {}); await sobe(O14);
  const cx14b = await abreConexao(O14);
  confere('8a.14: recusados continuam em Conexão depois de gravar e reabrir', !!cx14a && cx14a.innerHTML.indexOf('Não aceitos') >= 0 && !!cx14b && cx14b.innerHTML.indexOf('Não aceitos') >= 0, (cx14b ? cx14b.innerHTML.slice(0, 120) : 'sem janela'));

  // S2, rodada F (Fa): 8a.16 (ordem das adoções), 8a.17 (sem locks e sem canal, aba viva) e 8a.18 (leitura do geracao na partida)
  // 8a.16 (a): B grava a1 'B'; 20 ms depois A grava a1 'A'; A morre; B adota com rede: envia B e depois A (pelo em, não pela ordem das filas); a cópia de B mostra A
  {
    const gF = grupoS2(true);
    const OA = abaS2(gF, {}); await sobe(OA);
    const OB = abaS2(gF, { mudancas: { seq: 1, ops: [], cols: {} } }); await sobe(OB);
    const dOA = await OA.ctx.claude.use('db'), dOB = await OB.ctx.claude.use('db');
    dOB.doc('clientes/a1').set({ nome: 'B' }); await esp(20);
    dOA.doc('clientes/a1').set({ nome: 'A' }); await esp(300);
    const itemDe = (nome) => filasDoDisco({ idb: gF.banco }).queue.find((q) => q.data && q.data.nome === nome);
    const chaveB = itemDe('B') && itemDe('B').chave, chaveA = itemDe('A') && itemDe('A').chave;
    OA.morrer();
    // B adota offline (a adoção é local): a1 de A entra na fila de B antes de qualquer envio, para o intercala pelo em decidir a ordem
    for (let i = 0; i < 10 && OB.ctx.KlNet.naFila() < 2; i++) { OB.relogio.desloca += 31000; OB.ctx.KlNet.agora(); await esp(300); }
    // S2G, item 8: sem rede, logo após a adoção, a cópia de B mostra A (antes de mexer nas mudanças do servidor falso)
    const vOB0 = await vigiaS2(OB, 'clientes/a1');
    confere('8a.16 (a): sem rede, logo após a adoção, a cópia de B mostra A', OB.ctx.KlNet.naFila() === 2 && !!vOB0.dado && vOB0.dado.nome === 'A', JSON.stringify(vOB0.dado) + ' naFila ' + OB.ctx.KlNet.naFila());
    OB.rede.on = true; OB.ctx.KlNet.agora(); await esp(300);
    for (let i = 0; i < 10 && enviosDe(OB, 'a1') < 2; i++) { OB.relogio.desloca += 31000; OB.ctx.KlNet.agora(); await esp(300); }
    await esp(400);
    const xops = (OB.opsEnviadas || []).filter((o) => o.id === 'a1').map((o) => o.xop);
    // o servidor falso não aplica as ops: depois do envio, a lista dele tem a1 = A (último enviado) e a cópia de B lê isso
    OB.mudancas = { seq: 1, ops: [], primeiro: 1000000, cols: { clientes: { a1: { nome: 'A' } } } }; OB.ctx.KlNet.agora(); await esp(400); // lista inteira com a1 = A
    const vOB = await vigiaS2(OB, 'clientes/a1');
    confere('8a.16 (a): B envia a1 de B e depois a de A, uma vez cada (pela ordem do em)', !!chaveA && !!chaveB && xops.join() === [chaveB, chaveA].join(), 'xops ' + xops.join(',') + ' esperado ' + [chaveB, chaveA].join(','));
    confere('8a.16 (a): a cópia de B mostra A, e nenhuma fila sobra no disco', !!vOB.dado && vOB.dado.nome === 'A' && chavesFila(gF).length === 0, JSON.stringify(vOB.dado) + ' chaves ' + chavesFila(gF).join(','));
  }
  // 8a.16 (a inverso, S2G, item 8): A grava a1 'A'; 20 ms depois B grava a1 'B'; A morre; B adota sem rede: a mudança mais nova é a de B, e a cópia dela mostra B
  {
    const gI = grupoS2(true);
    const IA = abaS2(gI, {}); await sobe(IA);
    const IB = abaS2(gI, {}); await sobe(IB);
    const dIA = await IA.ctx.claude.use('db'), dIB = await IB.ctx.claude.use('db');
    dIA.doc('clientes/a1').set({ nome: 'A' }); await esp(20);
    dIB.doc('clientes/a1').set({ nome: 'B' }); await esp(300);
    IA.morrer();
    for (let i = 0; i < 10 && IB.ctx.KlNet.naFila() < 2; i++) { IB.relogio.desloca += 31000; IB.ctx.KlNet.agora(); await esp(300); }
    const vIB = await vigiaS2(IB, 'clientes/a1');
    confere('8a.16 (a inverso): sem rede, logo após a adoção, a cópia de B mostra B (a mudança mais nova é a dela)', IB.ctx.KlNet.naFila() === 2 && !!vIB.dado && vIB.dado.nome === 'B', JSON.stringify(vIB.dado) + ' naFila ' + IB.ctx.KlNet.naFila());
  }
  // 8a.17 (S2G, item 12): a aba viva regrava vivo a cada 20 s. O relógio desta aba é adiantado (Date do ctx); st não é tocado: um tick depois de 21 s regrava vivo
  {
    const gR = grupoS2(false);
    const relogio = { desloca: 0 };
    class RelogioDeMentira extends Date { static now() { return Date.now() + relogio.desloca; } }
    const VR = abaS2(gR, { bc: false, redeLigada: false }); VR.ctx.Date = RelogioDeMentira; await sobe(VR);
    const dVR = await VR.ctx.claude.use('db'); dVR.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
    const chaveVR = chavesFila(gR)[0];
    VR.ctx.KlNet.agora(); await esp(300);
    const v1 = (gR.banco.stores.kv.get(chaveVR) || {}).vivo;
    relogio.desloca += 21000;
    VR.ctx.KlNet.agora(); await esp(300);
    const v2 = (gR.banco.stores.kv.get(chaveVR) || {}).vivo;
    confere('8a.17 (relógio): depois de 21 s, um tick regrava vivo da fila de A (vivo mais novo em pelo menos 20 s)', typeof v1 === 'number' && typeof v2 === 'number' && v2 - v1 >= 20000, 'vivo ' + v1 + ' -> ' + v2);
  }
  // 8a.16 (b): A e B morrem sem rede (B grava antes; A, 20 ms depois); C abre com rede. As chaves das filas viram aaaaaaaaaa e zzzzzzzzzz, e depois o contrário: C envia B e depois A, e mostra A nas duas
  const ordemF = async (trocada) => {
    const gF = grupoS2(true);
    const PA = abaS2(gF, {}); await sobe(PA);
    const PB = abaS2(gF, {}); await sobe(PB);
    const dPA = await PA.ctx.claude.use('db'), dPB = await PB.ctx.claude.use('db');
    dPB.doc('clientes/a1').set({ nome: 'B' }); await esp(20);
    dPA.doc('clientes/a1').set({ nome: 'A' }); await esp(300);
    const itemDe = (nome) => filasDoDisco({ idb: gF.banco }).queue.find((q) => q.data && q.data.nome === nome);
    const cDe = (nome) => chavesFila(gF).find((k) => ((gF.banco.stores.kv.get(k) || {}).queue || []).some((q) => q.data && q.data.nome === nome));
    const cA = cDe('A'), cB = cDe('B');
    if (!cA || !cB) return { erro: 'sem fila de A ou de B no disco ' + chavesFila(gF).join(',') };
    const iA = itemDe('A'), iB = itemDe('B');
    const vA = gF.banco.stores.kv.get(cA), vB = gF.banco.stores.kv.get(cB);
    gF.banco.stores.kv.delete(cA); gF.banco.stores.kv.delete(cB);
    gF.banco.stores.kv.set(trocada ? 'fila:zzzzzzzzzz' : 'fila:aaaaaaaaaa', vA);
    gF.banco.stores.kv.set(trocada ? 'fila:aaaaaaaaaa' : 'fila:zzzzzzzzzz', vB);
    PA.morrer(); PB.morrer();
    const C = abaS2(gF, { redeLigada: true, mudancas: { seq: 1, ops: [], cols: {} } }); await sobe(C);
    for (let i = 0; i < 10 && enviosDe(C, 'a1') < 2; i++) { C.ctx.KlNet.agora(); await esp(300); }
    await esp(300);
    const xops = (C.opsEnviadas || []).filter((o) => o.id === 'a1').map((o) => o.xop);
    C.mudancas = { seq: 1, ops: [], primeiro: 1000000, cols: { clientes: { a1: { nome: 'A' } } } }; C.ctx.KlNet.agora(); await esp(400); // mesmo servidor falso: lista inteira com a1 = A depois do envio
    const v = await vigiaS2(C, 'clientes/a1');
    const ordem = xops.map((x) => (iB && x === iB.chave ? 'B' : iA && x === iA.chave ? 'A' : '?')).join(','); // rótulo de quem foi enviado: a chave da operação muda a cada execução
    return { erro: '', xops: xops.join(), ordem, esperado: [iB && iB.chave, iA && iA.chave].join(), envios: xops.length, valor: v.dado && v.dado.nome, chaves: chavesFila(gF).length, trocada };
  };
  {
    const o1 = await ordemF(false), o2 = await ordemF(true);
    confere('8a.16 (b): chaves aaaaaaaaaa (A) e zzzzzzzzzz (B): C envia B e depois A, uma vez cada, e mostra A', !o1.erro && o1.xops === o1.esperado && o1.envios === 2 && o1.valor === 'A' && o1.chaves === 0, JSON.stringify(o1));
    confere('8a.16 (b): chaves trocadas (A zzzzzzzzzz, B aaaaaaaaaa): mesma ordem de envio e mesmo valor', !o2.erro && o1.ordem === 'B,A' && o2.ordem === o1.ordem && o2.xops === o2.esperado && o2.valor === o1.valor && o2.chaves === 0, JSON.stringify(o2));
  }
  // 8a.17 (S2, rodada F, item 2): sem locks e sem canal, A viva com um item na fila: em 5 voltas nenhuma aba recarrega e B aberta não adota a1
  {
    const gF = grupoS2(false);
    const VA = abaS2(gF, { bc: false, redeLigada: false }); await sobe(VA);
    const dVA = await VA.ctx.claude.use('db'); dVA.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
    const chaveVA = chavesFila(gF)[0]; // a fila de A: é a única chave até B abrir
    const VB = abaS2(gF, { bc: false, redeLigada: false }); await sobe(VB);
    for (let i = 0; i < 5; i++) { VA.ctx.KlNet.agora(); VB.ctx.KlNet.agora(); await esp(1000); }
    confere('8a.17: sem locks e sem canal, A viva com item na fila: em 5 voltas nenhuma aba recarrega', VA.recargas === 0 && VB.recargas === 0, 'recargas A ' + VA.recargas + ' B ' + VB.recargas);
    confere('8a.17: B aberta não adota a1: a1 segue na fila de A (no disco), e B não tem a1 na sua fila', ((gF.banco.stores.kv.get(chaveVA) || {}).queue || []).some((q) => q.id === 'a1') && VB.ctx.KlNet.naFila() === 0 && VB.ctx.KlNet.pendente('clientes', 'a1') === false, 'naFila B ' + VB.ctx.KlNet.naFila() + ' fila de A ' + JSON.stringify(((gF.banco.stores.kv.get(chaveVA) || {}).queue || []).map((q) => q.id)) + ' chaves ' + chavesFila(gF).join(','));
  }
  // 8a.18 (S2, rodada F, item 3): leitura do geracao na partida. lerChave tenta 4 vezes: uma falha é absorvida sem aviso; quatro falhas dão um aviso só e o disco não muda
  const falhaGeracao = (banco, n) => { const c = { falta: n }; banco.aoIniciar = (t) => { banco.leituraFalha = c.falta > 0 && t.leu.indexOf('geracao') >= 0 && t.pedidos.length > 0; if (banco.leituraFalha) c.falta--; }; return c; };
  {
    const gF = grupoS2(true);
    const f1 = falhaGeracao(gF.banco, 1);
    const U1 = abaS2(gF, {}); await sobe(U1);
    confere('8a.18: uma falha de geracao na partida segue normal, sem aviso', f1.falta === 0 && avisosCom(U1, /Não consegui ler/).length === 0, 'falhas ' + (1 - f1.falta) + ' avisos ' + avisosCom(U1, /Não consegui ler/).length);
    const dU1 = await U1.ctx.claude.use('db'); dU1.doc('clientes/a1').set({ nome: 'Ana' }); await esp(400);
    confere('8a.18: depois da falha única, a alteração grava no disco (a fila de a1 existe)', chavesFila(gF).length === 1 && filasDoDisco({ idb: gF.banco }).queue.some((q) => q.id === 'a1'), chavesFila(gF).join(','));
  }
  {
    const gF = grupoS2(true);
    const f4 = falhaGeracao(gF.banco, 4);
    const U4 = abaS2(gF, {}); await sobe(U4);
    const av4 = () => avisosCom(U4, /Não consegui ler/).length;
    confere('8a.18: quatro falhas de geracao na partida dão um aviso "Não consegui ler…"', f4.falta === 0 && av4() === 1, 'falhas ' + (4 - f4.falta) + ' avisos ' + av4());
    const antes4 = JSON.stringify([...gF.banco.stores.kv.entries()]);
    const dU4 = await U4.ctx.claude.use('db'); dU4.doc('clientes/a1').set({ nome: 'Ana' }); await esp(400);
    const depois4 = JSON.stringify([...gF.banco.stores.kv.entries()]);
    confere('8a.18: quatro falhas: depois de uma alteração na tela o disco fica igual e o aviso não repete', depois4 === antes4 && av4() === 1, 'avisos ' + av4() + ' disco mudou ' + (depois4 !== antes4));
  }
  // 8a.15: sem locks: A parada, B adota e envia; A volta: recarrega sem enviar
  g = grupoS2(false);
  const A15 = abaS2(g, { bc: false }); await sobe(A15);
  const dA15 = await A15.ctx.claude.use('db'); dA15.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
  // A parada, sem pagehide e sem canal: o vivo da fila dela recua 2 min no disco para B adotar (S2, rodada E, item 5)
  const chaveA15 = chavesFila(g)[0], filaA15 = g.banco.stores.kv.get(chaveA15);
  filaA15.vivo = Date.now() - 120000; g.banco.stores.kv.set(chaveA15, filaA15);
  const B15 = abaS2(g, { bc: false, redeLigada: true }); await sobe(B15);
  B15.ctx.KlNet.agora(); await esp(400);
  confere('8a.15: B adota a1 e envia uma vez', enviosDe(B15, 'a1') === 1, 'envios ' + enviosDe(B15, 'a1'));
  A15.chamadas.length = 0; A15.ctx.KlNet.agora(); await esp(300);
  confere('8a.15: A volta: recarrega sem enviar nada', A15.recargas === 1 && A15.chamadas.filter((c) => c === 'POST /api/op').length === 0, 'recargas ' + A15.recargas + ' ' + JSON.stringify(A15.chamadas));

  // defeito 1 (rodada B): item de estado.queue sem chave: vai uma vez; o estado fica sem queue e a aba seguinte não o reenvia
  g = grupoS2(true);
  g.banco.stores.kv.set('estado', estadoComFila6(5, [{ op: 'set', coll: 'clientes', id: 'x2', data: { nome: 'Dois' } }], { x2: { nome: 'Dois' } }));
  const D1 = abaS2(g, {}); await sobe(D1);
  D1.rede.on = true; D1.ctx.KlNet.agora(); await esp(400);
  const envD1 = enviosDe(D1, 'x2'), estD1 = g.banco.stores.kv.get('estado') || {};
  D1.morrer();
  const D2 = abaS2(g, {}); await sobe(D2);
  D2.rede.on = true; D2.ctx.KlNet.agora(); await esp(400);
  confere('defeito 1: item de estado.queue sem chave vai uma vez; o estado fica sem queue e a aba seguinte não reenvia', envD1 === 1 && enviosDe(D2, 'x2') === 0 && !estD1.queue, 'envios ' + envD1 + ' ' + enviosDe(D2, 'x2') + ' queue ' + JSON.stringify(estD1.queue));

  // 8a.15 com foto (S2, rodada F, item 4): A parada leva uma foto na fila; B adota e envia a foto e a medida uma vez; a fila de A sai do disco
  g = grupoS2(false);
  const A15f = abaS2(g, { bc: false }); await sobe(A15f);
  const dA15f = await A15f.ctx.claude.use('db'); dA15f.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
  const assA15f = await A15f.ctx.claude.use('assets'); await assA15f.upload(new Blob(['foto-8a15'], { type: 'image/jpeg' })); await esp(300);
  const fotoA15f = filasDoDisco(A15f).queue.find((q) => q.op === 'foto');
  const chaveA15f = chavesFila(g)[0], filaA15f = g.banco.stores.kv.get(chaveA15f);
  filaA15f.vivo = Date.now() - 120000; g.banco.stores.kv.set(chaveA15f, filaA15f);
  const B15f = abaS2(g, { bc: false, redeLigada: true }); await sobe(B15f);
  for (let i = 0; i < 3; i++) { B15f.ctx.KlNet.agora(); await esp(400); }
  const fotosA15f = (B15f.fotosEnviadas || []).filter((x) => !!fotoA15f && x === fotoA15f.chave).length;
  confere('8a.15 com foto: B adota a1 e a foto, e envia cada um uma vez; a fila de A sai do disco', !!fotoA15f && enviosDe(B15f, 'a1') === 1 && fotosA15f === 1 && chavesFila(g).length === 0, 'foto ' + !!fotoA15f + ' a1 ' + enviosDe(B15f, 'a1') + ' fotos ' + fotosA15f + ' chaves ' + chavesFila(g).join(','));

  // 8a.4b (rodada B): versão antiga regrava e1 com a mesma chave e acrescenta e2: e1 não reenvia; e2 entra e vai uma vez
  g = grupoS2(true);
  const E4 = abaS2(g, {}); await sobe(E4);
  const dE4 = await E4.ctx.claude.use('db'); dE4.doc('clientes/e1').set({ nome: 'Ele' }); await esp(300);
  const itemE1 = filasDoDisco(E4).queue.find((q) => q.id === 'e1');
  E4.morrer();
  g.banco.stores.kv.set('estado', estadoComFila6(5, [itemE1, { op: 'set', coll: 'clientes', id: 'e2', data: { nome: 'Novo da antiga' }, chave: 'opantiga0000002' }], { e1: { nome: 'Ele' } }));
  const F4 = abaS2(g, {}); await sobe(F4);
  F4.rede.on = true; F4.ctx.KlNet.agora(); await esp(400);
  const estF4 = g.banco.stores.kv.get('estado') || {};
  confere('8a.4b: versão antiga regrava e1 com a mesma chave: e1 vai uma vez; e2, novo dela, entra e vai uma vez', enviosDe(F4, 'e1') === 1 && enviosDe(F4, 'e2') === 1 && chavesFila(g).length === 0 && !estF4.queue, 'e1 ' + enviosDe(F4, 'e1') + ' e2 ' + enviosDe(F4, 'e2') + ' chaves ' + chavesFila(g).join(',') + ' queue ' + JSON.stringify(estF4.queue));

  // 8a.13 (rodada B): B sobe viva, A morre, e B adota a fila de A no tick (até 30 s) e morre na fase 2, antes de gravar; C abre e mostra a1 (adotado) e c1 (novo), cada um uma vez
  g = grupoS2(true);
  const A13 = abaS2(g, { redeLigada: false }); await sobe(A13);
  const dA13 = await A13.ctx.claude.use('db'); dA13.doc('clientes/a1').set({ nome: 'Ana' }); await esp(400); // o salvar grava a fila com 250 ms de atraso
  let B13 = null;
  g.banco.parar = (t) => { if (t.apagaFila && B13 && !g.banco.parou13) { g.banco.parou13 = true; B13.morrer(); return true; } return false; };
  B13 = abaS2(g, { redeLigada: false }); await sobe(B13);
  A13.morrer();
  for (let i = 0; i < 10 && !g.banco.parou13; i++) { B13.relogio.desloca += 31000; B13.ctx.KlNet.agora(); await esp(300); }
  confere('8a.13: B morre na fase 2 da adoção: a1 segue na fila de A e B não enviou nada', g.banco.parou13 === true && enviosDe(B13, 'a1') === 0 && filasDoDisco({ idb: g.banco }).queue.some((q) => q.id === 'a1'), 'parou ' + g.banco.parou13 + ' envios ' + enviosDe(B13, 'a1'));
  const C13 = abaS2(g, { redeLigada: false }); await sobe(C13);
  const vA13 = await vigiaS2(C13, 'clientes/a1');
  const mostrou13 = !!vA13.dado && vA13.dado.nome === 'Ana'; // antes do envio: a tela já mostra o adotado
  const dC13 = await C13.ctx.claude.use('db'); dC13.doc('clientes/c1').set({ nome: 'Caio' }); await esp(400);
  C13.rede.on = true; C13.ctx.KlNet.agora(); await esp(400);
  confere('8a.13: C mostra a1 (adotado) e c1 (novo), cada um uma vez no servidor', enviosDe(C13, 'a1') === 1 && enviosDe(C13, 'c1') === 1 && mostrou13 && chavesFila(g).length === 0, 'a1 ' + enviosDe(C13, 'a1') + ' c1 ' + enviosDe(C13, 'c1') + ' mostrou ' + mostrou13 + ' ' + JSON.stringify(vA13.dado));
  // 8a.13 nas variantes (S2, rodada F, item 4): B grava um item seu (b1) antes da fase 1 (a), depois de lida a órfã e antes da fase 2 (b), e logo depois da fase 2 (c: B grava de novo; d: B só morre). B morre sem rede e C abre. (c) e (d) morrem depois da fase 2 que gravou: d é o caso que pega a fila da fase 2 sem o que B juntou (quebra iii)
  for (const variante of ['a', 'b', 'c', 'd']) {
    g = grupoS2(true);
    g.banco.stores.kv.set('estado', estadoComFila6(5, [], { b1: { nome: 'Bia' } }));
    const Av = abaS2(g, { redeLigada: false }); await sobe(Av);
    const dAv = await Av.ctx.claude.use('db'); dAv.doc('clientes/a1').set({ nome: 'Ana' }); await esp(400);
    const Bv = abaS2(g, { redeLigada: false }); await sobe(Bv);
    const dBv = await Bv.ctx.claude.use('db');
    let morreu = false, gravou = false, envolveu = false;
    const grava = () => { if (!gravou) { gravou = true; dBv.doc('clientes/b1').update({ nome: 'Bia novo' }); } };
    const mata = () => { if (!morreu) { morreu = true; Bv.morrer(); } };
    if (variante === 'a' || variante === 'd') grava();
    // S2G, item 9: a variante b grava só depois de lida a fila:<órfã> em adotaUma, na leitura de geracao que vem em seguida (não na do começo do tick)
    const chaveOrfa = chavesFila(g)[0]; let lidaOrfa = false, gravouComOrfa = null;
    g.banco.parar = (t) => {
      if (t.leu.indexOf(chaveOrfa) >= 0) lidaOrfa = true;
      if (variante === 'b' && lidaOrfa && t.leu.indexOf('geracao') >= 0 && !gravou) { gravouComOrfa = true; grava(); }
      if (!t.apagaFila) return false;
      if (variante === 'c' || variante === 'd') {
        if (!envolveu) { envolveu = true; const oc = t.oncomplete; t.oncomplete = () => { if (oc) oc(); if (variante === 'c') grava(); setTimeout(mata, 150); }; }
        return false;
      }
      if (!morreu) { mata(); return true; }
      return false;
    };
    Av.morrer();
    for (let i = 0; i < 10 && !morreu; i++) { Bv.relogio.desloca += 31000; Bv.ctx.KlNet.agora(); await esp(300); }
    const C13v = abaS2(g, { redeLigada: false }); await sobe(C13v);
    const vA13v = await vigiaS2(C13v, 'clientes/a1'), vB13v = await vigiaS2(C13v, 'clientes/b1');
    const mostrouA13v = !!vA13v.dado && vA13v.dado.nome === 'Ana', mostrouB13v = !!vB13v.dado && vB13v.dado.nome === 'Bia novo';
    if (variante === 'b') confere('8a.13 (b): o gancho dispara depois de lida a fila:<órfã> em adotaUma (não no começo do tick)', gravouComOrfa === true, 'gravou com órfã lida ' + gravouComOrfa);
    C13v.rede.on = true; C13v.ctx.KlNet.agora(); await esp(400); C13v.ctx.KlNet.agora(); await esp(400);
    confere('8a.13 (' + variante + '): B morre sem rede; C mostra o adotado (a1) e o novo de B (b1), cada um uma vez no servidor', morreu && gravou && mostrouA13v && mostrouB13v && enviosDe(C13v, 'a1') === 1 && enviosDe(C13v, 'b1') === 1 && chavesFila(g).length === 0, 'variante ' + variante + ' morreu ' + morreu + ' gravou ' + gravou + ' mostrou ' + mostrouA13v + '/' + mostrouB13v + ' a1 ' + enviosDe(C13v, 'a1') + ' b1 ' + enviosDe(C13v, 'b1') + ' chaves ' + chavesFila(g).join(','));
  }
  // 8a.19 (S2G, item 6): aparelho cheio. Toda gravação em kv falha: a órfã a1 segue no disco; B, com rede, tem b1 próprio: a1 e b1 chegam uma vez cada
  {
    const gG = grupoS2(true);
    const AG = abaS2(gG, {}); await sobe(AG);
    const dAG = await AG.ctx.claude.use('db'); dAG.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
    AG.morrer();
    gG.banco.falhaTransacao = (t) => t.modo === 'readwrite';
    const BG = abaS2(gG, { redeLigada: true }); await sobe(BG);
    const dBG = await BG.ctx.claude.use('db'); dBG.doc('clientes/b1').set({ nome: 'Bia' }); await esp(300);
    for (let i = 0; i < 12; i++) { BG.ctx.KlNet.agora(); await esp(600); }
    confere('8a.19: aparelho cheio (kv falha): a1 (órfã) e b1 (próprio) chegam uma vez cada; a fila de A segue no disco', enviosDe(BG, 'a1') === 1 && enviosDe(BG, 'b1') === 1 && chavesFila(gG).length === 1, 'a1 ' + enviosDe(BG, 'a1') + ' b1 ' + enviosDe(BG, 'b1') + ' chaves ' + chavesFila(gG).join(','));
    // S2G, rodada I, item 2: com as gravações ainda falhando, a mudança do servidor (a1 = Nova) chega pela leitura; sem rede, a órfã que segue no disco é relida a cada 30 s e não pode trazer Ana de volta
    BG.mudancas = { seq: 1, ops: [], primeiro: 1000000, cols: { clientes: { a1: { nome: 'Nova' } } } };
    BG.ctx.KlNet.agora(); await esp(400);
    const vNovaBG = await vigiaS2(BG, 'clientes/a1');
    confere('8a.19 (rodada I, item 2): com as gravações falhando, a leitura do servidor põe a1 = Nova na cópia', !!vNovaBG.dado && vNovaBG.dado.nome === 'Nova', JSON.stringify(vNovaBG.dado));
    BG.rede.on = false;
    const envA1Antes = enviosDe(BG, 'a1'), leiturasAntes = pediuLeitura(BG, -1);
    for (let i = 0; i < 2; i++) { BG.relogio.desloca += 31000; BG.ctx.KlNet.agora(); await esp(300); }
    const vFimBG = await vigiaS2(BG, 'clientes/a1');
    confere('8a.19 (rodada I, item 2): sem rede, 31 s duas vezes: a cópia segue Nova, nenhum envio novo de a1 e nenhuma leitura nova com since=-1', !!vFimBG.dado && vFimBG.dado.nome === 'Nova' && enviosDe(BG, 'a1') === envA1Antes && pediuLeitura(BG, -1) === leiturasAntes, 'cópia ' + JSON.stringify(vFimBG.dado) + ' envios a1 ' + enviosDe(BG, 'a1') + ' (antes ' + envA1Antes + ') leituras since=-1 ' + pediuLeitura(BG, -1) + ' (antes ' + leiturasAntes + ')');
  }
  // 8a.19 sem chave (S2G, item 6): item sem chave em estado.queue e kv falhando, sem rede. Conta só as tentativas de adoção (fase 2: lê o estado).
  // A adoção seguinte, depois da 2ª falha, fica para 30 s: espera até 3 tentativas (até ~75 s). Depois, x1 está uma vez na fila.
  {
    const gG = grupoS2(true);
    gG.banco.stores.kv.set('estado', estadoComFila6(5, [{ op: 'set', coll: 'clientes', id: 'x1', data: { nome: 'Xis' } }], { x1: { nome: 'Xis' } }));
    let tentativas = 0;
    gG.banco.falhaTransacao = (t) => { if (t.modo === 'readwrite' && t.leu.indexOf('estado') >= 0) tentativas++; return t.modo === 'readwrite'; };
    const CG = abaS2(gG, { redeLigada: false }); await sobe(CG);
    for (let i = 0; i < 10 && tentativas < 3; i++) { CG.relogio.desloca += 31000; CG.ctx.KlNet.agora(); await esp(300); }
    confere('8a.19 sem chave: depois de 3 tentativas com kv falhando, x1 está uma vez na fila (sem chave nova a cada tentativa)', tentativas >= 3 && CG.ctx.KlNet.naFila() === 1 && CG.ctx.KlNet.pendente('clientes', 'x1') === true, 'tentativas ' + tentativas + ' naFila ' + CG.ctx.KlNet.naFila() + ' chaves ' + chavesFila(gG).length);
  }
  // 8a.20 (S2G, item 7): trava muda. Helpers: travaMuda faz o pedido nunca responder para os nomes dados; travaTarde responde só o 1º pedido desses nomes, depois de ms
  const travaMuda = (m, nomes) => { const base = m.ctx.navigator.locks; m.ctx.navigator.locks = { request(nome, a, b) { if (nomes(nome)) return new Promise(() => { }); return base.request(nome, a, b); } }; };
  const travaTarde = (m, nomes, ms) => { const base = m.ctx.navigator.locks; let n = 0; m.ctx.navigator.locks = { request(nome, a, b) { if (nomes(nome) && n++ === 0) return new Promise((ok) => setTimeout(() => ok(base.request(nome, a, b)), ms)); return base.request(nome, a, b); } }; };
  // 8a.20 (a): kl-aba:<órfã> e kl-sobra nunca respondem: a tela abre em até 4 s e o item próprio (b1) é enviado; sem trava, nada da órfã é adotado
  {
    const gH = grupoS2(true);
    const AH = abaS2(gH, {}); await sobe(AH);
    const dAH = await AH.ctx.claude.use('db'); dAH.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
    const idAH = chavesFila(gH)[0].slice(5);
    AH.morrer();
    const BH = abaS2(gH, { redeLigada: true });
    travaMuda(BH, (n) => n === 'kl-aba:' + idAH || n === 'kl-sobra');
    const t0H = Date.now(); await sobe(BH); const tempoH = Date.now() - t0H;
    const dBH = await BH.ctx.claude.use('db'); dBH.doc('clientes/b1').set({ nome: 'Bia' }); await esp(300);
    for (let i = 0; i < 6; i++) { BH.ctx.KlNet.agora(); await esp(500); }
    confere('8a.20: trava muda: a tela abre em até 4 s, o item próprio b1 é enviado uma vez e a órfã a1 não é adotada', tempoH < 4700 && enviosDe(BH, 'b1') === 1 && enviosDe(BH, 'a1') === 0 && chavesFila(gH).length === 1, 'tempo ' + tempoH + ' b1 ' + enviosDe(BH, 'b1') + ' a1 ' + enviosDe(BH, 'a1') + ' chaves ' + chavesFila(gH).join(','));
  }
  // 8a.20 (b): o 1º pedido de kl-aba:<órfã> responde aos 3 s (depois do prazo de 2 s): essa resposta não adota; a seguinte adota, e a1 e b1 chegam uma vez cada
  {
    const gT = grupoS2(true);
    const AT = abaS2(gT, {}); await sobe(AT);
    const dAT = await AT.ctx.claude.use('db'); dAT.doc('clientes/a1').set({ nome: 'Ana' }); await esp(300);
    const idAT = chavesFila(gT)[0].slice(5);
    AT.morrer();
    const BT = abaS2(gT, { redeLigada: true });
    travaTarde(BT, (n) => n === 'kl-aba:' + idAT || n === 'kl-sobra', 3000);
    await sobe(BT);
    const dBT = await BT.ctx.claude.use('db'); dBT.doc('clientes/b1').set({ nome: 'Bia' }); await esp(300);
    for (let i = 0; i < 12; i++) { BT.ctx.KlNet.agora(); await esp(600); }
    await esp(3000);
    confere('8a.20 (b): trava que responde aos 3 s não adota duas vezes: a1 e b1 chegam uma vez cada e nenhuma fila sobra', enviosDe(BT, 'a1') === 1 && enviosDe(BT, 'b1') === 1 && chavesFila(gT).length === 0, 'a1 ' + enviosDe(BT, 'a1') + ' b1 ' + enviosDe(BT, 'b1') + ' chaves ' + chavesFila(gT).join(','));
  }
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
  await testaS2a();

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
