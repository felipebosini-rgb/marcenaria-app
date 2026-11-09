// Marceneiro pelo link (?campo no navegador): manifesto, service worker e o que ele NUNCA guarda.
// Liga o servidor de verdade no modo nuvem e roda o sw.js num ambiente simulado (sem navegador).
// Uso: node tools/teste-campo-pwa.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');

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
function simularSw(redeLigada) {
  const ouvintes = {}, guardado = new Map(), buscados = [];
  const resposta = (corpo, st) => ({ ok: (st || 200) < 400, status: st || 200, type: 'basic', corpo, clone() { return resposta(corpo, st); } });
  const caixa = {
    put: async (k, r) => { guardado.set(typeof k === 'string' ? k : k.url, r); },
    add: async (req) => { const u = typeof req === 'string' ? req : req.url; guardado.set(new URL(u, 'https://' + DOM).pathname, resposta('rede:' + u)); },
  };
  const ctx = {
    self: { location: new URL('https://' + DOM + '/sw.js'), addEventListener: (n, f) => { ouvintes[n] = f; }, skipWaiting: async () => { }, clients: { claim: async () => { } } },
    caches: { open: async () => caixa, keys: async () => [], delete: async () => true, match: async (k) => guardado.get(k) },
    fetch: async (req) => { buscados.push(req.url); if (!redeLigada.on) throw new Error('sem rede'); return resposta('rede:' + new URL(req.url).pathname); },
    Request: function (u) { this.url = u; },
    Response: function (corpo, o) { this.corpo = corpo; this.status = (o && o.status) || 200; },
    URL, Promise, console,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8'), ctx);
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
  return { ouvintes, guardado, buscados, pedir };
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
