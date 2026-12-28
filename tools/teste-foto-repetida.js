// Foto repetida (contrato M2a1): a mesma chave de envio, mandada outra vez, dá uma foto só. Se a resposta de
// POST /api/foto se perde, ou o servidor responde 503, o aparelho manda a foto de novo com a MESMA chave, e o servidor
// devolve a foto que já gravou (X-Op-Repetida: 1). Parte 1: servidor ligado de verdade, em pasta temporária.
// Parte 2: web/shim.js num navegador mínimo, com indexedDB em memória e o servidor de verdade por trás (com falhas pedidas).
// Saída ok/FALHOU, código 1 com falha.
// Uso: node tools/teste-foto-repetida.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 22000 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-foto-rep-')); pastas.push(p); return p; };
async function roda(nome, fn) { try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); } }

// ---------- pedido HTTP (corpo: Buffer, texto ou objeto JSON) ----------
function rede(p, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; if (!h['content-type']) h['content-type'] = 'application/octet-stream'; }
    else if (typeof corpo === 'string') b = Buffer.from(corpo);
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: p, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => {
        const t = Buffer.concat(partes).toString('utf8');
        let j = null; try { j = JSON.parse(t); } catch (e) { j = null; }
        ok({ s: rs.statusCode, j, t, h: rs.headers });
      });
    });
    rq.on('error', (e) => ok({ s: 0, j: null, t: e.message, h: {} }));
    rq.end(b || undefined);
  });
}

// ---------- servidor ligado de verdade ----------
async function liga(dados) {
  const p0 = porta++;
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222' }));
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 100; i++) {
    await esp(50);
    if (saiu !== null) throw new Error('o servidor fechou: ' + log);
    const m = /localhost:(\d+)/.exec(log);
    if (m) return { proc, porta: Number(m[1]), saiu: () => saiu };
  }
  throw new Error('o servidor não ligou: ' + log);
}
function desliga(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill('SIGTERM'); });
}

// ---------- dados e arquivos ----------
const sha = (texto) => crypto.createHash('sha256').update(texto).digest('hex');
// nome que o servidor dá à foto da chave: 16 hex do sha256 de 'foto:' + chave, mais a extensão
const nomeDaChave = (chave, ext) => sha('foto:' + chave).slice(0, 16) + '.' + (ext || 'jpg');
const chaveNova = () => 'op' + crypto.randomBytes(12).toString('hex');
const FORMATO = /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/;
const pastaFotos = (d) => path.join(d, 'fotos');
const arquivosFotos = (d) => fs.readdirSync(pastaFotos(d), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
const tmpsFotos = (d) => arquivosFotos(d).filter((f) => f.endsWith('.tmp'));
const lerFoto = (d, nome) => { try { return fs.readFileSync(path.join(pastaFotos(d), nome)).toString('utf8'); } catch (e) { return null; } };
const comTexto = (d, texto) => arquivosFotos(d).filter((f) => lerFoto(d, f) === texto);
// foto pelo mesmo caminho que o app usa: chave no cabeçalho (x-op) ou na URL (?xop=, app Android)
function envia(s, corpo, o) {
  o = o || {};
  const h = { 'content-type': o.tipo || 'image/jpeg' };
  if (o.chave) h['x-op'] = o.chave;
  return rede(s.porta, 'POST', o.xop ? '/api/foto?xop=' + o.xop : '/api/foto', corpo, h);
}

// ---------- parte 1: servidor ----------
async function testesServidor() {
  const dados = novaPasta();
  let s = await liga(dados);
  try {
    // 1) a mesma chave duas vezes: mesmo id; a segunda volta marcada; um arquivo só
    const c1 = chaveNova();
    const a = await envia(s, Buffer.from('foto-um'), { chave: c1 });
    const b = await envia(s, Buffer.from('foto-um'), { chave: c1 });
    confere('mesma chave duas vezes: 200 nos dois, mesmo id (o da chave), a segunda com X-Op-Repetida, um arquivo só com o conteúdo certo',
      a.s === 200 && b.s === 200 && !!a.j && !!b.j && a.j.id === nomeDaChave(c1) && b.j.id === a.j.id && a.h['x-op-repetida'] === undefined &&
      b.h['x-op-repetida'] === '1' && arquivosFotos(dados).length === 1 && lerFoto(dados, a.j.id) === 'foto-um', a.t + ' | ' + b.t + ' | ' + arquivosFotos(dados).join(','));

    // 2) a mesma chave por ?xop= (app Android) dá o mesmo id que pelo cabeçalho
    const c2 = chaveNova();
    const a2 = await envia(s, Buffer.from('foto-dois'), { chave: c2 });
    const b2 = await envia(s, Buffer.from('foto-dois'), { xop: c2 });
    confere('mesma chave por ?xop=: mesmo id que pelo cabeçalho, marcada como repetida',
      a2.s === 200 && b2.s === 200 && !!a2.j && !!b2.j && a2.j.id === b2.j.id && b2.h['x-op-repetida'] === '1' && lerFoto(dados, a2.j.id) === 'foto-dois', a2.t + ' | ' + b2.t);

    // 3) dois envios juntos com a mesma chave: um arquivo só
    const c3 = chaveNova();
    const [p1, p2] = await Promise.all([envia(s, Buffer.from('foto-tres'), { chave: c3 }), envia(s, Buffer.from('foto-tres'), { chave: c3 })]);
    const marcadas = [p1, p2].filter((r) => r.h['x-op-repetida'] === '1').length;
    confere('dois envios juntos com a mesma chave: 200 nos dois, mesmo id, um volta marcado como repetido, arquivos de fotos/ = 3 até aqui',
      p1.s === 200 && p2.s === 200 && !!p1.j && !!p2.j && p1.j.id === p2.j.id && p1.j.id === nomeDaChave(c3) && marcadas === 1 &&
      arquivosFotos(dados).length === 3, p1.t + ' | ' + p2.t + ' | ' + arquivosFotos(dados).join(','));

    // 4) repetição depois de SIGKILL e de religar o servidor: mesmo id, a foto continua inteira
    const c4 = chaveNova();
    const a4 = await envia(s, Buffer.from('foto-quatro'), { chave: c4 });
    s.proc.kill('SIGKILL'); await desliga(s);
    s = await liga(dados);
    const b4 = await envia(s, Buffer.from('foto-quatro'), { chave: c4 });
    confere('repetição depois de SIGKILL e de religar: mesmo id, marcada como repetida, a foto continua inteira',
      a4.s === 200 && b4.s === 200 && !!a4.j && !!b4.j && a4.j.id === b4.j.id && b4.h['x-op-repetida'] === '1' && lerFoto(dados, a4.j.id) === 'foto-quatro', a4.t + ' | ' + b4.t);

    // 5) a mesma chave com outro conteúdo: 409, o arquivo não muda
    const c5 = chaveNova();
    await envia(s, Buffer.from('foto-cinco'), { chave: c5 });
    const d5 = await envia(s, Buffer.from('outra foto'), { chave: c5 });
    confere('mesma chave com outro conteúdo: 409 chave_repetida com a mensagem certa, sem X-Op-Repetida, o arquivo continua igual',
      d5.s === 409 && !!d5.j && d5.j.erro === 'chave_repetida' && d5.j.mensagem === 'Esta chave de envio já foi usada em outra foto. Nada foi gravado.' &&
      d5.h['x-op-repetida'] === undefined && lerFoto(dados, nomeDaChave(c5)) === 'foto-cinco', d5.t);

    // 6) chaves diferentes com o mesmo conteúdo: dois arquivos
    const e6a = await envia(s, Buffer.from('igual'), { chave: chaveNova() });
    const e6b = await envia(s, Buffer.from('igual'), { chave: chaveNova() });
    confere('chaves diferentes com o mesmo conteúdo: dois arquivos, cada um com o seu id',
      e6a.s === 200 && e6b.s === 200 && !!e6a.j && !!e6b.j && e6a.j.id !== e6b.j.id && lerFoto(dados, e6a.j.id) === 'igual' && lerFoto(dados, e6b.j.id) === 'igual', e6a.t + ' | ' + e6b.t);

    // 7) sem chave, e com chave fora do formato: 200, nomes sorteados e diferentes a cada envio, nenhum marcado
    const f = [
      await envia(s, Buffer.from('sem-chave')),
      await envia(s, Buffer.from('sem-chave')),
      await envia(s, Buffer.from('chave-ruim'), { chave: 'op123' }),
      await envia(s, Buffer.from('chave-ruim'), { chave: 'op123' }),
      await envia(s, Buffer.from('chave-ruim'), { xop: 'abc' }),
      await envia(s, Buffer.from('chave-ruim'), { xop: 'abc' }),
    ];
    const ids = f.map((r) => r.j && r.j.id);
    confere('sem chave e chave malformada: 200, nomes no formato e todos diferentes, nenhum marcado como repetido',
      f.every((r) => r.s === 200) && ids.every((i) => FORMATO.test(i || '')) && new Set(ids).size === 6 && f.every((r) => r.h['x-op-repetida'] === undefined), ids.join(' '));

    // 8) resto pela metade de <nome>.tmp, deixado à mão antes do envio: a foto grava inteira
    const c8 = chaveNova();
    fs.writeFileSync(path.join(pastaFotos(dados), nomeDaChave(c8) + '.tmp'), 'pela-met');
    const g8 = await envia(s, Buffer.from('foto-oito-inteira'), { chave: c8 });
    confere('resto de <nome>.tmp pela metade, deixado antes do envio: a foto grava inteira e o .tmp some',
      g8.s === 200 && !!g8.j && g8.j.id === nomeDaChave(c8) && lerFoto(dados, g8.j.id) === 'foto-oito-inteira' && tmpsFotos(dados).length === 0, g8.t + ' tmp: ' + tmpsFotos(dados).join(','));

    // 8b) erro de disco: uma PASTA no lugar do <nome>.tmp impede a gravação: 503 gravacao e nenhuma foto com o nome definitivo;
    // tirada a pasta, o reenvio com a mesma chave grava a foto inteira
    const c8b = chaveNova();
    const travaTmp = path.join(pastaFotos(dados), nomeDaChave(c8b) + '.tmp');
    fs.mkdirSync(travaTmp);
    const q8b = await envia(s, Buffer.from('foto-disco'), { chave: c8b });
    const semDefinitiva = !fs.existsSync(path.join(pastaFotos(dados), nomeDaChave(c8b)));
    fs.rmdirSync(travaTmp);
    const r8b = await envia(s, Buffer.from('foto-disco'), { chave: c8b });
    confere('erro de disco (pasta no lugar do .tmp): 503 gravacao, sem foto definitiva; sem a pasta, o reenvio grava a foto inteira',
      q8b.s === 503 && !!q8b.j && q8b.j.erro === 'gravacao' && semDefinitiva && r8b.s === 200 && !!r8b.j && r8b.j.id === nomeDaChave(c8b) &&
      lerFoto(dados, r8b.j.id) === 'foto-disco' && tmpsFotos(dados).length === 0, q8b.t + ' | ' + r8b.t);

    // 9) tipo errado (415) e corpo vazio (400): iguais a antes
    const h9 = await envia(s, Buffer.from('texto'), { tipo: 'text/plain', chave: chaveNova() });
    const v9 = await envia(s, Buffer.alloc(0), { chave: chaveNova() });
    confere('tipo errado: 415 tipo; corpo vazio: 400 vazio, mesmo com chave', h9.s === 415 && !!h9.j && h9.j.erro === 'tipo' && v9.s === 400 && !!v9.j && v9.j.erro === 'vazio', h9.t + ' | ' + v9.t);

    // 10) foto enviada com chave: aceita num projeto (fotosAdd) e sai em /blob com o conteúdo
    const j10 = await envia(s, Buffer.from('foto-dez'), { chave: chaveNova() });
    const pr = await rede(s.porta, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'pr-dez', data: { nome: 'Projeto dez', status: 'producao', valor: 100, fotosAdd: [j10.j && j10.j.id] } });
    const bl = await rede(s.porta, 'GET', '/blob/' + (j10.j && j10.j.id));
    const tudo = (await rede(s.porta, 'GET', '/api/all')).j;
    confere('foto com chave aceita por fotosAdd de um projeto e sai em /blob com o conteúdo',
      pr.s === 200 && bl.s === 200 && bl.t === 'foto-dez' && !!tudo && !!tudo.cols.projetos['pr-dez'] && tudo.cols.projetos['pr-dez'].fotos.indexOf(j10.j.id) >= 0, pr.t + ' | blob ' + bl.s);

    confere('nenhum .tmp sobrando em fotos/ no fim', tmpsFotos(dados).length === 0, tmpsFotos(dados).join(','));
  } finally { await desliga(s); }
}

// ---------- parte 2: aparelho (web/shim.js num navegador mínimo) ----------
// indexedDB em memória: o ramo da foto da fila precisa de idbPut, idbGet e idbDel
// a loja kv guarda cópia (como o navegador de verdade, que serializa): o que o aparelho muda só vale se gravar
// (salvar); a loja fotos guarda o blob como está
function idbMemoria() {
  const stores = { kv: new Map(), fotos: new Map() };
  const copia = (n, v) => (n === 'kv' && v !== undefined ? JSON.parse(JSON.stringify(v)) : v);
  const idb = { fila: [], ativa: null };
  // (S2) uma transação de cada vez, como o idbFalso do teste-campo-pwa
  function proxima() { if (idb.ativa || !idb.fila.length) return; const t = idb.fila.shift(); idb.ativa = t; t.roda(); }
  const banco = {
    createObjectStore(n) { if (!stores[n]) stores[n] = new Map(); },
    transaction(n) {
      const m = stores[n];
      const t = { oncomplete: null, onerror: null, onabort: null, pedidos: [], diario: [], terminou: false, abortar: false };
      const registra = (k) => t.diario.push({ k, has: m.has(k), val: m.get(k) });
      const fecha = () => { if (idb.ativa === t) { idb.ativa = null; proxima(); } };
      const desfaz = () => { if (t.terminou) return; t.terminou = true; for (let i = t.diario.length - 1; i >= 0; i--) { const d = t.diario[i]; if (d.has) m.set(d.k, d.val); else m.delete(d.k); } fecha(); if (t.onabort) t.onabort(); };
      const pede = (f) => { const r = {}; t.pedidos.push(() => f(r)); return r; };
      t.objectStore = () => ({
        get(k) { return pede((r) => {  r.result = copia(n, m.get(k)); if (r.onsuccess) r.onsuccess(); }); },
        getAllKeys() { return pede((r) => { r.result = [...m.keys()]; if (r.onsuccess) r.onsuccess(); }); },
        put(v, k) { return pede(() => {  registra(k); m.set(k, copia(n, v)); }); },
        delete(k) { return pede(() => { registra(k); m.delete(k); }); },
        clear() { return pede(() => { for (const k of [...m.keys()]) registra(k); m.clear(); }); },
      });
      t.abort = () => { t.abortar = true; };
      const passo = () => setTimeout(() => {
        if (t.terminou) return;
        if (t.abortar) return desfaz();
        if (t.pedidos.length) { t.pedidos.shift()(); return passo(); }
        t.terminou = true; fecha(); if (t.oncomplete) t.oncomplete();
      }, 0);
      t.roda = passo;
      idb.fila.push(t); proxima();
      return t;
    },
  };
  return {
    stores,
    open() { const r = {}; setTimeout(() => { r.result = banco; if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }, 0); return r; },
  };
}
class LeitorMinimo {
  readAsDataURL(b) { setTimeout(() => { this.result = 'data:' + (b.type || '') + ';base64,' + Buffer.from(b).toString('base64'); if (this.onload) this.onload(); }, 0); }
}
// navegador mínimo: o fetch e o app (KlApp) vão para `ida`, que devolve {s, j, t}
function navegador(ida, idb, extra) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, JSON, Object, Array, String, Number, Math, Uint8Array, Error, Date,
    location: { search: '', reload() { } }, btoa: (x) => Buffer.from(x, 'binary').toString('base64'), unescape, encodeURIComponent, AbortController,
    crypto: { getRandomValues: (a) => crypto.randomFillSync(a) },
    localStorage: { getItem: () => '', setItem() { } }, indexedDB: idb,
    document: { body: null, addEventListener() { }, hidden: false },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() { } },
    FileReader: LeitorMinimo,
    fetch: async (c, o) => { const r = await ida(o.method, c, o.body, o.headers || {}); return { status: r.s, json: async () => r.j }; },
  };
  Object.assign(ctx, extra || {});
  ctx.window = ctx; ctx.addEventListener = () => { };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'web', 'shim.js'), 'utf8'), ctx);
  return ctx;
}

async function testesAparelho() {
  const dados = novaPasta();
  const s = await liga(dados);
  // o que o aparelho manda: vai ao servidor de verdade, salvo as falhas pedidas (503 antes de chegar; resposta perdida depois de gravar)
  // regras.kv: a loja kv do aparelho desta parte (anotada quando o POST de foto chega)
  const regras = { falhas503: 0, perderResposta: 0, kv: null };
  const log = [];
  let emVoo = 0; // pedidos ao servidor ainda sem resposta (o aparelho só termina a rodada quando zera)
  const blob = (texto) => Object.assign(Buffer.from(texto), { type: 'image/jpeg' });
  // (S2) a fila de cada aba vai em fila:<aba>: o ajudante junta as filas do disco e a sobra do estado
  const filasDisco = (idb) => { const todas = []; for (const [k, v] of idb.stores.kv) { if (k.indexOf('fila:') === 0) todas.push(...((v && v.queue) || [])); } const e = idb.stores.kv.get('estado'); if (e && Array.isArray(e.queue)) todas.push(...e.queue); return todas; };
  const chaveNaFila = (idb) => { const q = filasDisco(idb); return q[0] ? q[0].chave : undefined; };
  const filaVazia = (idb) => !!idb.stores.kv.get('estado') && filasDisco(idb).length === 0;
  // espera com condição: a condição verdadeira e nada no ar; no máximo 5 s (depois disso, a checagem é que decide)
  async function esperaAte(cond) {
    const fim = Date.now() + 5000;
    while (Date.now() < fim && !(emVoo === 0 && cond())) await esp(10);
  }
  async function atende(m, c, corpo, h) {
    emVoo++;
    try {
      if (m === 'POST' && c.indexOf('/api/foto') === 0) {
        const xop = (h['x-op'] || (/[?&]xop=([^&]+)/.exec(c) || [])[1] || '');
        // a chave que está na fila do aparelho no instante em que o POST chega (tem de ser a enviada)
        log.push({ caminho: c, xop: xop, chaveKv: regras.kv ? chaveNaFila(regras.kv) : undefined });
        if (regras.falhas503 > 0) { regras.falhas503--; return { s: 503, j: { erro: 'indisponivel' }, t: '{"erro":"indisponivel"}' }; }
        const r = await rede(s.porta, m, c, corpo, h);
        if (regras.perderResposta > 0) { regras.perderResposta--; throw new Error('conexão caiu depois de gravar'); }
        return r;
      }
      return await rede(s.porta, m, c, corpo, h);
    } finally { emVoo--; }
  }
  const ida = atende;
  try {
    // A) envio direto cuja resposta se perde: a fila reenvia com a mesma chave; um arquivo só; o projeto fica com o id definitivo
    {
      const idb = idbMemoria();
      regras.kv = idb;
      regras.perderResposta = 1;
      const w = navegador(ida, idb);
      await esp(100);
      w.KlNet.agora(); await esperaAte(() => w.KlNet.online());
      const online = w.KlNet.online();
      const assets = await w.claude.use('assets');
      const db = await w.claude.use('db');
      const up = await assets.upload(blob('foto-aparelho-a'));
      await db.doc('projetos/pr-a').set({ nome: 'Projeto A', status: 'producao', valor: 100, fotosAdd: [up.id] });
      w.KlNet.agora(); await esperaAte(() => filaVazia(idb));
      const fotos = log.filter((x) => x.caminho.indexOf('/api/foto') === 0);
      const nomes = comTexto(dados, 'foto-aparelho-a');
      const tudo = (await rede(s.porta, 'GET', '/api/all')).j;
      const pr = tudo && tudo.cols.projetos['pr-a'];
      const ficou = idb.stores.kv.get('estado');
      confere('envio direto com resposta perdida: aparelho online, a fila reenvia com a mesma chave e um arquivo só no servidor',
        online && fotos.length === 2 && fotos[0].xop && fotos[0].xop === fotos[1].xop && /^op[0-9a-f]{24}$/.test(fotos[0].xop) && nomes.length === 1,
        'online ' + online + ' tentativas ' + fotos.length + ' arquivos ' + nomes.length);
      confere('projeto fica com o id definitivo da foto (sem tmp-) e a fila e a foto guardada no aparelho esvaziam',
        !!pr && nomes.length === 1 && pr.fotos.indexOf(nomes[0]) >= 0 && JSON.stringify(pr).indexOf('tmp-') < 0 &&
        !!ficou && filasDisco(idb).length === 0 && idb.stores.fotos.size === 0, JSON.stringify(pr) + ' fila ' + filasDisco(idb).length);
    }

    // B) duas tentativas da fila que falham com 503 mandam a mesma chave, e a terceira grava uma vez
    {
      const idb = idbMemoria();
      regras.kv = idb;
      regras.falhas503 = 2;
      const w = navegador(ida, idb);
      await esp(100);
      const assets = await w.claude.use('assets');
      await assets.upload(blob('foto-aparelho-b'));
      await esp(50);
      const chave = chaveNaFila(idb);
      const n0 = log.length;
      for (let i = 0; i < 3; i++) { w.KlNet.agora(); await esperaAte(() => log.length - n0 >= i + 1); }
      await esperaAte(() => chaveNaFila(idb) === undefined); // o servidor já recebeu; a fila esvazia quando a resposta chega ao aparelho
      const tentativas = log.slice(n0);
      const nomes = comTexto(dados, 'foto-aparelho-b');
      confere('fila com 503 duas vezes: as três tentativas mandam a mesma chave (a da fila), e uma foto só no servidor',
        !!chave && tentativas.length === 3 && tentativas.every((x) => x.xop === chave) && nomes.length === 1 && !(chaveNaFila(idb) !== undefined),
        'chave ' + chave + ' tentativas ' + JSON.stringify(tentativas) + ' arquivos ' + nomes.length);
    }

    // C) item antigo na fila, sem chave: ganha uma, guarda antes do envio e mantém entre tentativas
    {
      const idb = idbMemoria();
      regras.kv = idb;
      idb.stores.kv.set('estado', { cache: {}, queue: [{ op: 'foto', tmp: 'tmp-antigo' }], recusados: [], seq: 0, recorte: '' });
      idb.stores.fotos.set('tmp-antigo', { blob: blob('foto-aparelho-c'), type: 'image/jpeg' });
      regras.falhas503 = 1;
      const w = navegador(ida, idb);
      await esp(100);
      const n0 = log.length;
      w.KlNet.agora(); await esperaAte(() => log.length - n0 >= 1);
      const guardada = chaveNaFila(idb);
      const primeira = log[n0] && log[n0].xop;
      w.KlNet.agora(); await esperaAte(() => log.length - n0 >= 2);
      const tentativas = log.slice(n0);
      const nomes = comTexto(dados, 'foto-aparelho-c');
      confere('item antigo sem chave: ganha uma, a chave já está na fila quando o POST chega (a mesma enviada) e as tentativas mandam a mesma',
        !!primeira && guardada === primeira && !!log[n0] && log[n0].chaveKv === primeira && tentativas.length === 2 && tentativas.every((x) => x.xop === primeira) &&
        /^op[0-9a-f]{24}$/.test(primeira) && nomes.length === 1,
        'guardada ' + guardada + ' primeira ' + primeira + ' tentativas ' + JSON.stringify(tentativas));
    }

    // D) modo app (window.KlApp): o caminho leva ?xop=op...; envio direto perdido por 503 e reenvio pela fila com o mesmo ?xop=
    {
      const idb = idbMemoria();
      regras.kv = idb;
      let w = null;
      const KlApp = {
        cfg: () => JSON.stringify({ addr: 'http://127.0.0.1:' + s.porta, key: '' }),
        req: (id, metodo, caminho, tipo, bodyB64) => {
          const corpo = bodyB64 ? Buffer.from(bodyB64, 'base64') : undefined;
          atende(metodo, caminho, corpo, tipo ? { 'content-type': tipo } : {}).then((r) => w.KlNet.done(id, r.s, r.t));
        },
      };
      regras.falhas503 = 1;
      w = navegador(ida, idb, { KlApp: KlApp });
      await esp(100);
      w.KlNet.agora(); await esperaAte(() => w.KlNet.online());
      const assets = await w.claude.use('assets');
      const n0 = log.length;
      await assets.upload(blob('foto-aparelho-d'));
      w.KlNet.agora(); await esperaAte(() => filaVazia(idb));
      const tentativas = log.slice(n0).filter((x) => x.caminho.indexOf('/api/foto') === 0);
      const nomes = comTexto(dados, 'foto-aparelho-d');
      confere('modo app: o caminho leva ?xop=op... em toda tentativa, a mesma chave, e uma foto só',
        tentativas.length === 2 && tentativas.every((x) => x.caminho === '/api/foto?xop=' + tentativas[0].xop) && /^op[0-9a-f]{24}$/.test(tentativas[0].xop) && nomes.length === 1,
        JSON.stringify(tentativas) + ' arquivos ' + nomes.length);
    }
  } finally { await desliga(s); }
}

(async () => {
  await roda('servidor: foto com chave', testesServidor);
  await roda('aparelho: fila e envio direto', testesAparelho);
  for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nFoto repetida OK: chave no servidor (cabeçalho e ?xop=, repetição, SIGKILL, 409, nome sorteado sem chave), resto de .tmp, projeto e /blob, e o aparelho (resposta perdida, 503 e item antigo sem chave, modo app).');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
