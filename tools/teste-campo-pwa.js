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
  const ouvintes = {}, guardado = new Map(), buscados = [], abertos = [];
  const resposta = (corpo, st) => ({ ok: (st || 200) < 400, status: st || 200, type: 'basic', corpo, clone() { return resposta(corpo, st); } });
  const caixa = {
    put: async (k, r) => { guardado.set(typeof k === 'string' ? k : k.url, r); },
    add: async (req) => { const u = typeof req === 'string' ? req : req.url; guardado.set(new URL(u, 'https://' + DOM).pathname, resposta('rede:' + u)); },
  };
  const ctx = {
    self: { location: new URL('https://' + DOM + '/sw.js'), addEventListener: (n, f) => { ouvintes[n] = f; }, skipWaiting: async () => { }, clients: { claim: async () => { } } },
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
  return { ouvintes, guardado, buscados, abertos, pedir };
}

// ---------- tela normal na nuvem (contrato M2b): web/shim.js num navegador mínimo, sem servidor ----------
class Ev { constructor(t, o) { this.type = t; this.detail = o && o.detail; } }
class Url extends URL { static createObjectURL() { return 'blob:x'; } static revokeObjectURL() { } }
// elemento de mentira: guarda os filhos e o que foi pedido por querySelector (q), para o teste achar o formulário
function elFalso() {
  const el = { filhos: [], q: {}, setAttribute() { }, addEventListener() { }, appendChild(c) { el.filhos.push(c); return c; }, remove() { }, style: {}, innerHTML: '', textContent: '', value: '', disabled: false, focus() { },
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
        put(v, k) { m.set(k, JSON.parse(JSON.stringify(v))); depois(() => { if (t.oncomplete) t.oncomplete(); }); return {}; },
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
async function responde(m, caminho) {
  if (!m.rede.on) throw new Error('sem rede');
  const so = caminho.split('?')[0];
  if (so === '/api/ping') {
    if (m.pingFalha) throw new Error('ping caiu');
    if (m.pingNuvem !== undefined) return { status: 200, json: { nuvem: m.pingNuvem, versao: m.versao } }; // 200, mas nuvem não é booleano (ponto 6)
    return { status: 200, json: { nuvem: !!m.nuvem, versao: m.versao } };
  }
  if (so === '/api/changes') return (m.login401 || !m.logado) ? { status: 401, json: { erro: 'login' } } : { status: 200, json: { seq: 1, full: true, cols: m.cols || {}, recorte: 'r1', versao: m.versao } };
  if (so === '/api/all') return { status: 200, json: { seq: 1, cols: m.cols || {}, recorte: 'r1', versao: m.versao } };
  if (so === '/api/sessao') return m.sessao();
  if (so === '/api/sair') { m.logado = false; return { status: 200, json: { ok: true } }; }
  if (so === '/api/login') return m.loginOk ? { status: 200, json: { ok: true } } : { status: 401, json: { mensagem: 'Usuário ou senha errados.' } };
  if (so === '/api/op') return m.opFalha ? { status: 503, json: null } : { status: 200, json: { ok: true, seq: 1 } };
  return { status: 404, json: { erro: 'nao existe' } };
}
// o: { protocolo, host, campo, app, nuvem (resposta do ping), pingFalha, redeLigada, login401, loginOk, logado, versao, opFalha, cols, estado, sessao: () => resposta, kvTela }
function mundoShim(o) {
  const m = { reg: 0, recargas: 0, permsMudaram: 0, pronto: false, primeiroNuvem: undefined, ouvintes: {}, chamadas: [], rede: { on: o.redeLigada !== false }, nuvem: o.nuvem, pingFalha: !!o.pingFalha,
    login401: !!o.login401, loginOk: !!o.loginOk, logado: o.logado !== false, versao: o.versao || 'v1', opFalha: !!o.opFalha, pingNuvem: o.pingNuvem, cols: o.cols, idb: idbFalso(),
    sessao: o.sessao || (() => ({ status: 200, json: { perms: ['proj.ver', 'fin.ver'], admin: false } })) };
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
    navigator: { serviceWorker: { register: () => { m.reg++; return Promise.resolve(); } }, userAgent: '' },
    localStorage: { getItem: () => '', setItem() { } }, indexedDB: m.idb,
    document: { body: elFalso(), head: elFalso(), hidden: false, addEventListener() { }, createElement: elFalso, getElementsByTagName: () => [elFalso()] },
    matchMedia: () => ({ matches: false }), confirm: () => true,
    klPermsMudaram: () => { m.permsMudaram++; },
    fetch: async (caminho, opc) => { m.chamadas.push(opc.method + ' ' + caminho); const r = await responde(m, caminho); return { status: r.status, json: async () => { if (r.json === undefined) throw new Error('sem corpo'); return r.json; } }; },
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
  db.collection('projetos').onSnapshot(function () { if (!m.pronto) { m.pronto = true; m.primeiroNuvem = m.ctx.KL_NUVEM === true; } });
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
  confere('shim: sair apaga o kv/tela e recarrega a página', !m.idb.stores.kv.has('tela') && m.recargas === 1, 'recargas ' + m.recargas + ' kv ' + [...m.idb.stores.kv.keys()].join(','));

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
  await testaShimNuvem();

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
  } finally {
    proc.kill('SIGTERM');
    await new Promise((ok) => proc.once('exit', ok));
    fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(dados + '-bk', { recursive: true, force: true });
  }
  console.log(falhas.length ? '\n' + falhas.length + ' falha(s).' : '\nCampo pelo link OK: manifesto, service worker, ícones e /api/* fora do cache.');
  process.exit(falhas.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
