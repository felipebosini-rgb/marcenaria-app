'use strict';
/*
 * Servidor Klistocch — roda no computador da marcenaria (Windows).
 * Sem dependências: só o Node. Guarda tudo em ./dados (db.json + fotos/).
 * O sistema do escritório abre em http://localhost:8787 e os celulares dos marceneiros
 * conectam pelo Wi-Fi (app Klistocch Campo).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const cobranca = require('./cobranca');

const RAIZ = __dirname;
// Instalado no Windows: os dados ficam em ProgramData (o launcher informa por KLISTOCCH_DADOS).
const DADOS = process.env.KLISTOCCH_DADOS ? path.resolve(process.env.KLISTOCCH_DADOS) : path.join(RAIZ, 'dados');
const FOTOS = path.join(DADOS, 'fotos');
const BACKUP = path.join(DADOS, 'backup');
const WEB = fs.existsSync(path.join(RAIZ, 'web')) ? path.join(RAIZ, 'web') : path.join(RAIZ, '..', 'web');
const CFG_ARQ = path.join(process.env.KLISTOCCH_DADOS ? DADOS : RAIZ, 'config.json');
const DB_ARQ = path.join(DADOS, 'db.json');
const COLS = ['clientes', 'projetos', 'ocorrencias', 'config'];
const MAX_FOTO = 20 * 1024 * 1024;
const MAX_JSON = 2 * 1024 * 1024;

for (const d of [DADOS, FOTOS, BACKUP]) fs.mkdirSync(d, { recursive: true });

// ---------- configuração (porta e chave de acesso) ----------
for (const d of [DADOS, FOTOS, BACKUP]) fs.mkdirSync(d, { recursive: true });
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CFG_ARQ, 'utf8')); } catch (e) { cfg = {}; }
if (!cfg.porta) cfg.porta = 8787;
if (!cfg.chave) cfg.chave = String(crypto.randomInt(100000, 1000000));
try { fs.writeFileSync(CFG_ARQ, JSON.stringify(cfg, null, 2)); } catch (e) { /* segue */ }

// ---------- banco (arquivo JSON, gravação atômica) ----------
let db = { seq: 0, cols: { clientes: {}, projetos: {}, ocorrencias: {}, config: {} } };
try {
  const lido = JSON.parse(fs.readFileSync(DB_ARQ, 'utf8'));
  if (lido && lido.cols) { db = lido; for (const c of COLS) if (!db.cols[c]) db.cols[c] = {}; }
} catch (e) {
  if (fs.existsSync(DB_ARQ)) {
    const ruim = DB_ARQ + '.ilegivel-' + Date.now();
    try { fs.copyFileSync(DB_ARQ, ruim); console.error('Aviso: db.json ilegível, cópia guardada em ' + ruim); } catch (e2) { /* segue */ }
  }
}
const log = []; // últimas operações para os celulares acompanharem
let sujo = false, gravando = false;
function gravarAgora() {
  if (gravando) { sujo = true; return; }
  gravando = true; sujo = false;
  const tmp = DB_ARQ + '.tmp';
  fs.writeFile(tmp, JSON.stringify(db), (err) => {
    if (!err) fs.rename(tmp, DB_ARQ, () => fim());
    else { console.error('Erro ao gravar:', err.message); fim(); }
  });
  function fim() { gravando = false; if (sujo) agendarGravacao(); }
}
let tmrGravar = null;
function agendarGravacao() { clearTimeout(tmrGravar); tmrGravar = setTimeout(gravarAgora, 300); }

function aplicar(op, coll, id, data) {
  const col = db.cols[coll];
  if (op === 'delete') delete col[id];
  else if (op === 'set') col[id] = data;
  else col[id] = Object.assign({}, col[id] || {}, data);
  db.seq += 1;
  log.push({ seq: db.seq, coll, id, doc: op === 'delete' ? null : col[id] });
  if (log.length > 3000) log.splice(0, log.length - 3000);
  agendarGravacao();
}

// backup diário (guarda os últimos 14)
function backup() {
  try {
    const nome = path.join(BACKUP, 'db-' + new Date().toISOString().slice(0, 10) + '.json');
    if (!fs.existsSync(nome) && fs.existsSync(DB_ARQ)) fs.copyFileSync(DB_ARQ, nome);
    const todos = fs.readdirSync(BACKUP).filter((f) => /^db-.*\.json$/.test(f)).sort();
    while (todos.length > 14) fs.unlinkSync(path.join(BACKUP, todos.shift()));
  } catch (e) { /* segue */ }
}
setTimeout(backup, 5000);
setInterval(backup, 6 * 3600 * 1000);

// ---------- utilidades ----------
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const EXT_TIPO = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
function local(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function autorizado(req, url) {
  if (local(req)) return true;
  const k = req.headers['x-chave'] || url.searchParams.get('k') || '';
  const a = Buffer.from(String(k)), b = Buffer.from(cfg.chave);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function json(res, status, obj) {
  const corpo = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(corpo);
}
function lerCorpo(req, max) {
  return new Promise((ok, falha) => {
    const partes = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > max) { falha(Object.assign(new Error('grande'), { status: 413 })); req.destroy(); } else partes.push(c); });
    req.on('end', () => ok(Buffer.concat(partes)));
    req.on('error', falha);
  });
}
function ips() {
  const r = [];
  for (const lista of Object.values(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) r.push(i.address);
  return r;
}

// ---------- rotas ----------
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-chave');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { return json(res, 400, { erro: 'url' }); }
  const p = url.pathname;
  try {
    if (p === '/api/ping') return json(res, 200, { ok: true, nome: 'Klistocch', v: 1 });

    // aviso de pagamento do Asaas: autenticado pelo token do cabeçalho, não pela chave dos celulares
    if (p === '/webhooks/asaas' && req.method === 'POST') {
      const asaas = cobranca.configAsaas(cfg);
      if (!cobranca.tokenOk(req.headers['asaas-access-token'], asaas.webhookToken)) return json(res, 401, { erro: 'token' });
      let corpo;
      try { corpo = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8')); } catch (e) { return json(res, 400, { erro: 'json' }); }
      return json(res, 200, cobranca.tratarWebhook({ db, aplicar }, corpo));
    }

    if (p.startsWith('/api/') || p.startsWith('/blob/')) {
      if (!autorizado(req, url)) return json(res, 401, { erro: 'chave' });

      if (p === '/api/info' && req.method === 'GET') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, { porta: cfg.porta, chave: cfg.chave, ips: ips() });
      }
      if (p === '/api/cobranca/emitir' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(m.projetoId)) || !Number.isInteger(m.indice)) return json(res, 400, { erro: 'pedido' });
        try {
          const c = await cobranca.emitirBoleto({ db, aplicar, asaas: cobranca.configAsaas(cfg) }, String(m.projetoId), m.indice);
          return json(res, 200, c);
        } catch (e) {
          if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message });
          throw e;
        }
      }
      if (p === '/api/cobranca/verificar' && req.method === 'POST') {
        try { return json(res, 200, await cobranca.verificarPagamentos({ db, aplicar, asaas: cobranca.configAsaas(cfg) })); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (p === '/api/all' && req.method === 'GET') return json(res, 200, { seq: db.seq, cols: db.cols });
      if (p === '/api/changes' && req.method === 'GET') {
        const desde = Number(url.searchParams.get('since')) || 0;
        if (desde === db.seq) return json(res, 200, { seq: db.seq, full: false, ops: [] });
        const primeiro = log.length ? log[0].seq : db.seq + 1;
        if (desde > db.seq || desde < primeiro - 1) return json(res, 200, { seq: db.seq, full: true, cols: db.cols });
        return json(res, 200, { seq: db.seq, full: false, ops: log.filter((o) => o.seq > desde) });
      }
      if (p === '/api/op' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        if (!COLS.includes(m.coll) || !/^[A-Za-z0-9_-]{1,64}$/.test(String(m.id)) || !['set', 'update', 'delete'].includes(m.op)) return json(res, 400, { erro: 'op' });
        if (m.op !== 'delete' && (typeof m.data !== 'object' || m.data === null || Array.isArray(m.data))) return json(res, 400, { erro: 'dados' });
        aplicar(m.op, m.coll, String(m.id), m.data);
        return json(res, 200, { seq: db.seq });
      }
      if (p === '/api/foto' && req.method === 'POST') {
        const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const ext = EXT_TIPO[tipo];
        if (!ext) return json(res, 415, { erro: 'tipo' });
        const corpo = await lerCorpo(req, MAX_FOTO);
        if (!corpo.length) return json(res, 400, { erro: 'vazio' });
        const id = crypto.randomBytes(8).toString('hex') + '.' + ext;
        fs.writeFileSync(path.join(FOTOS, id), corpo);
        return json(res, 200, { id });
      }
      let m2 = p.match(/^\/api\/foto\/([a-f0-9]{16}\.(?:jpg|png|webp|gif))$/);
      if (m2 && req.method === 'DELETE') { try { fs.unlinkSync(path.join(FOTOS, m2[1])); } catch (e) { /* já não existe */ } return json(res, 200, { ok: true }); }
      m2 = p.match(/^\/blob\/([a-f0-9]{16}\.(?:jpg|png|webp|gif))$/);
      if (m2 && req.method === 'GET') {
        const arq = path.join(FOTOS, m2[1]);
        if (!fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Type': TIPOS['.' + m2[1].split('.').pop()] || 'application/octet-stream', 'Cache-Control': 'private, max-age=31536000, immutable' });
        return fs.createReadStream(arq).pipe(res);
      }
      if (p === '/api/export' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="klistocch-dados.json"' });
        return res.end(JSON.stringify({ cols: db.cols }));
      }
      if (p === '/api/import' && req.method === 'POST') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, 50 * 1024 * 1024)).toString('utf8'));
        let n = 0;
        for (const c of COLS) for (const [id, doc] of Object.entries((m.cols && m.cols[c]) || {})) if (/^[A-Za-z0-9_-]{1,64}$/.test(id) && doc && typeof doc === 'object') { aplicar('set', c, id, doc); n++; }
        return json(res, 200, { importados: n });
      }
      return json(res, 404, { erro: 'rota' });
    }

    // arquivos do programa (a tela do escritório e o que o app guarda)
    if (req.method === 'GET') {
      let rel = p === '/' ? '/index.html' : p;
      const arq = path.normalize(path.join(WEB, rel));
      if (!arq.startsWith(WEB) || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) { res.writeHead(404); return res.end('Não encontrado'); }
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      return fs.createReadStream(arq).pipe(res);
    }
    res.writeHead(405); res.end();
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 500, { erro: e.status === 413 ? 'grande' : 'erro' });
    else res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('\nA porta ' + cfg.porta + ' já está em uso. O servidor Klistocch já está aberto em outra janela?');
  else console.error(e.message);
  process.exit(1);
});
server.listen(cfg.porta, '0.0.0.0', () => {
  console.log('==============================================');
  console.log(' Servidor Klistocch ligado');
  console.log('----------------------------------------------');
  console.log(' Neste computador:  http://localhost:' + cfg.porta);
  console.log(' Nos celulares (Wi-Fi da marcenaria):');
  for (const ip of ips()) console.log('     ' + ip + ':' + cfg.porta);
  console.log(' Chave de acesso dos celulares: ' + cfg.chave);
  console.log(' Dados guardados em: ' + DADOS);
  console.log('==============================================');
  console.log(' Deixe esta janela aberta. Para desligar, feche-a.');
  if (process.platform === 'win32' && !process.env.KLISTOCCH_SEM_NAVEGADOR) {
    require('child_process').exec('start "" http://localhost:' + cfg.porta);
  }
});
process.on('SIGINT', () => { gravarAgora(); setTimeout(() => process.exit(0), 400); });
