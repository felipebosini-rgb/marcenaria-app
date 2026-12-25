// Fila do aparelho da ficha de medição (contrato M2a2). Servidor real em pasta temporária e web/shim.js num navegador
// mínimo (indexedDB em memória, com falhas pedidas). Os 15 casos do contrato, com cada variação escrita no seu caso.
// Os valores esperados saem do contrato e de servidor/medicao.js, nunca do que o código devolveu.
// Uso: node tools/teste-fila-medicao.js [pasta-do-servidor]
// Provas: KL_SHIM=/caminho/shim.js node tools/teste-fila-medicao.js servidor (um shim com defeito tem de derrubar algum caso).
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
const SHIM = fs.readFileSync(process.env.KL_SHIM ? path.resolve(process.env.KL_SHIM) : path.join(RAIZ, 'web', 'shim.js'), 'utf8');
let porta = 22200 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
const RE_NOME = /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/;
const RE_APARELHO = /^[a-z0-9]{16}$/;
const AVISO_RECUSADA = 'Uma foto não foi aceita e saiu da ficha. Ela continua guardada neste aparelho.';
const AVISO_SUMIDA = 'Uma foto não estava mais neste aparelho e saiu da ficha.';
const AVISO_ESPACO = 'Este aparelho está sem espaço';
const ERRO_SEM_ESPACO = 'Não consegui guardar a foto neste aparelho. Libere espaço e tente de novo.';

function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 500)));
  if (!ok) falhas.push(nome);
}

// ---------- pedido HTTP ----------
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

// ---------- servidor de verdade ----------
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

// ---------- comparações e esperas ----------
function norm(x) {
  if (Array.isArray(x)) return x.map(norm);
  if (x && typeof x === 'object') { const o = {}; Object.keys(x).sort().forEach((k) => { if (x[k] !== undefined) o[k] = norm(x[k]); }); return o; }
  return x;
}
const iguais = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const chavesDe = (o) => Object.keys(o || {}).sort().join(',');
// condição verdadeira por 150 ms seguidos (ou até o prazo)
async function estavel(cond, ms) {
  const fim = Date.now() + (ms || 8000); let desde = null;
  while (Date.now() < fim) {
    if (cond()) { if (desde === null) desde = Date.now(); if (Date.now() - desde >= 150) return true; } else desde = null;
    await esp(15);
  }
  return false;
}

// ---------- indexedDB em memória (falhas pedidas: put, leitura) ----------
// idb.falha.put = 'todas' | nome da loja: as gravações dessa loja dão erro. idb.leitura[loja] = n: as próximas n leituras dão erro.
// idb.quebrado = true: a conexão está quebrada e toda leitura do estado (kv/estado) dá erro até uma abertura dar certo (que põe false).
function idbMemoria(reaproveita) {
  if (reaproveita) return reaproveita;
  const stores = { kv: new Map(), fotos: new Map() };
  const copia = (n, v) => (n === 'kv' && v !== undefined ? JSON.parse(JSON.stringify(v)) : v);
  const idb = { stores, falha: { put: null }, leitura: {}, abrirFalha: 0, quebrado: false, fila: [], ativa: null };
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
        get(k) { return pede((r) => { if (idb.quebrado && n === 'kv' && k === 'estado') { if (r.onerror) r.onerror(); return; } if (idb.leitura[n] > 0 && (n !== 'kv' || k === 'estado')) { idb.leitura[n]--; if (r.onerror) r.onerror(); return; } r.result = copia(n, m.get(k)); if (r.onsuccess) r.onsuccess(); }); },
        getAllKeys() { return pede((r) => { r.result = [...m.keys()]; if (r.onsuccess) r.onsuccess(); }); },
        put(v, k) { return pede(() => { const falha = idb.falha.put && (idb.falha.put === 'todas' || idb.falha.put === n); if (falha) { if (t.onerror) t.onerror(); desfaz(); return; } registra(k); m.set(k, copia(n, v)); }); },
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
  // idb.abrirFalha = n: as próximas n aberturas do banco dão erro (o banco não abre)
  idb.open = () => {
    const r = {};
    if (idb.abrirFalha > 0) { idb.abrirFalha--; setTimeout(() => { if (r.onerror) r.onerror(); }, 0); return r; }
    setTimeout(() => { idb.quebrado = false; r.result = banco; if (r.onupgradeneeded) r.onupgradeneeded(); if (r.onsuccess) r.onsuccess(); }, 0);
    return r;
  };
  return idb;
}
class LeitorMinimo {
  readAsDataURL(b) { setTimeout(() => { this.result = 'data:' + (b.type || '') + ';base64,' + Buffer.from(b).toString('base64'); if (this.onload) this.onload(); }, 0); }
}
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
  // ouvintes da janela: fecha() dispara o pagehide do aparelho (S2, rodada E, item 7)
  const ouvintes = {};
  ctx.window = ctx; ctx.addEventListener = (tipo, f) => { ouvintes[tipo] = f; }; ctx.ouvintes = ouvintes;
  vm.createContext(ctx);
  vm.runInContext(SHIM, ctx);
  return ctx;
}

// Aparelho: web/shim.js com o servidor de verdade por trás. r.offline: sem rede. r.falha503: próximos POST /api/op
// dão 503 antes de chegar. r.falhaAll: próximos GET /api/all caem. r.perderResposta: próximo POST /api/op grava e a
// resposta se perde. r.gateFoto / r.gateAll: função rodada antes do próximo POST de foto / GET /api/all (uma vez).
function dispositivo(p, nome, reaproveita) {
  const idb = idbMemoria(reaproveita);
  const avisos = [];
  // login401: as próximas buscas (/api/changes) dão 401 com erro login; semMedicoesNaAll: /api/all sai sem a coleção medicoes
  const r = { offline: false, falha503: 0, falhaAll: 0, perderResposta: 0, posts: 0, chavesOp: [], gateFoto: null, gateAll: null, login401: 0, semMedicoesNaAll: false };
  const ida = async (m, c, corpo, h) => {
    if (process.env.KL_DEBUG) console.log('  [' + nome + '] ' + m + ' ' + c + (r.offline ? ' (offline)' : '') + (m === 'POST' && c.indexOf('/api/op') === 0 ? ' x-op ' + (h['x-op'] || '') : ''));
    if (r.offline) throw new Error('sem rede');
    if (m === 'GET' && c.indexOf('/api/all') === 0) {
      if (r.falhaAll > 0) { r.falhaAll--; throw new Error('/api/all caiu'); }
      if (r.gateAll) { const g = r.gateAll; r.gateAll = null; await g(); }
    }
    if (m === 'POST' && c.indexOf('/api/foto') === 0) {
      r.posts++;
      if (r.gateFoto) { const g = r.gateFoto; r.gateFoto = null; await g(); }
    }
    if (m === 'POST' && c.indexOf('/api/op') === 0) {
      r.chavesOp.push(h['x-op'] || '');
      if (r.falha503 > 0) { r.falha503--; return { s: 503, j: { erro: 'indisponivel' }, t: '{"erro":"indisponivel"}' }; }
    }
    if (m === 'GET' && c.indexOf('/api/changes') === 0 && r.login401 > 0) { r.login401--; return { s: 401, j: { erro: 'login' }, t: '{"erro":"login"}' }; }
    const res = await rede(p, m, c, corpo, h);
    if (m === 'GET' && c.indexOf('/api/all') === 0 && r.semMedicoesNaAll && res.j && res.j.cols) delete res.j.cols.medicoes;
    if (m === 'POST' && c.indexOf('/api/op') === 0 && r.perderResposta > 0) { r.perderResposta--; throw new Error('resposta perdida'); }
    return res;
  };
  const w = navegador(ida, idb, { toast: (t) => avisos.push(t) });
  return { nome, p, r, w, idb, avisos, copia: {}, db: null, assets: null };
}
// fecha o aparelho como o navegador: dispara pagehide antes de a página morrer. Só então o aparelho novo abre com o mesmo armazenamento (S2, rodada E, item 7)
async function fecha(d) { if (typeof d.w.ouvintes.pagehide !== 'function') throw new Error('o aparelho não registrou pagehide'); d.w.ouvintes.pagehide({}); await esp(200); }
async function prepara(d) {
  await esp(60);
  d.w.KlNet.agora();
  await estavel(() => d.w.KlNet.online(), 5000);
  d.db = await d.w.claude.use('db');
  d.assets = await d.w.claude.use('assets');
  d.db.collection('medicoes').onSnapshot((s) => { const c = {}; s.docs.forEach((x) => { if (x.exists) c[x.id] = x.data(); }); d.copia = c; });
  await sync(d);
}
// (S2) cada aba guarda a sua fila em fila:<aba>: o ajudante junta, como a tela vê, as filas do disco e a sobra do estado
const kvEstado = (d) => {
  const e = d.idb.stores.kv.get('estado') || {};
  const filas = [...d.idb.stores.kv.entries()].filter(([k]) => k.indexOf('fila:') === 0).map(([, v]) => v || {});
  const junta = (campo) => [].concat(...filas.map((f) => (Array.isArray(f[campo]) ? f[campo] : [])), Array.isArray(e[campo]) ? e[campo] : []);
  return Object.assign({}, e, { queue: junta('queue'), recusados: junta('recusados'), rever: Object.assign({}, e.rever || {}, ...filas.map((f) => f.rever || {})), relerTudo: e.relerTudo === true || filas.some((f) => f.relerTudo === true) });
};
const filaTam = (d) => (d.idb.stores.kv.has('estado') ? kvEstado(d).queue.length : -1); // sem estado no disco: -1, para que 'fila 0' não passe por vazio
const ultimaFila = (d) => { const q = kvEstado(d).queue || []; return q[q.length - 1]; };
async function sync(d) {
  d.w.KlNet.agora();
  await esp(20);
  await estavel(() => d.w.KlNet.online() && filaTam(d) === 0, 8000);
  await esp(250); // a busca depois do envio (inclusive a de rever) termina
}
async function srvTodos(p) { const t = await rede(p, 'GET', '/api/all'); return t.j ? t.j.cols : {}; }
async function srvDoc(p, cid) { return (await srvTodos(p)).medicoes[cid]; }
const cont = (d, trecho) => d.avisos.filter((t) => t.indexOf(trecho) >= 0).length;
const blobDe = (texto, tipo) => Object.assign(Buffer.from(texto), { type: tipo || 'image/jpeg' });
const arquivosComTexto = (dados, texto) => fs.readdirSync(path.join(dados, 'fotos')).filter((f) => {
  try { return fs.readFileSync(path.join(dados, 'fotos', f)).toString('utf8') === texto; } catch (e) { return false; }
});
const lixeiraComTexto = (dados, texto) => {
  const pasta = path.join(dados, 'fotos', 'lixeira'); // paraLixeira(FOTOS, nome): a lixeira fica dentro de fotos/
  if (!fs.existsSync(pasta)) return [];
  return fs.readdirSync(pasta).filter((f) => {
    try { return fs.readFileSync(path.join(pasta, f)).toString('utf8') === texto; } catch (e) { return false; }
  });
};
const semTmp = (obj) => JSON.stringify(obj || {}).indexOf('tmp-') < 0;
const comodo = (id, extra) => Object.assign({ projetoId: 'pr1', nome: 'Cômodo', paredes: 'ficha', forma: 'quatro' }, extra || {});

// ---------- caso 1 ----------
async function caso1(p) {
  const d = dispositivo(p, 'a1'); await prepara(d);
  d.r.offline = true;
  const c = d.db.doc('medicoes/sala000001');
  await c.set(comodo('sala000001', { nome: 'Sala', i_parede_a: { t: 'parede', comp: 1000 } })); // cômodo criado sem rede
  await c.update({ i_parede_a: { t: 'parede', comp: 1200 } }); // mede A
  await c.update({ i_parede_a: { t: 'parede', comp: 1250 } }); // corrige A
  await c.update({ i_parede_b: { t: 'parede', comp: 2000 } }); // mede B
  await c.update({ i_parede_a: { t: 'parede', obs: 'canto' } }); // obs do mesmo item de comp
  await esp(250);
  const cp = d.copia.sala000001 || {};
  confere('caso 1: sem rede, a cópia mostra comp e obs do mesmo item, o t, e a fila tem as 5 gravações',
    cp.i_parede_a && cp.i_parede_a.comp === 1250 && cp.i_parede_a.obs === 'canto' && cp.i_parede_a.t === 'parede' &&
    cp.i_parede_b && cp.i_parede_b.comp === 2000 && filaTam(d) === 5, JSON.stringify(cp) + ' fila ' + filaTam(d));
  d.r.offline = false;
  await sync(d);
  const srv = await srvDoc(p, 'sala000001');
  confere('caso 1: religada a rede, o servidor tem os valores finais, sem antes, fila vazia, cópia igual ao servidor',
    !!srv && srv.i_parede_a.comp === 1250 && srv.i_parede_a.obs === 'canto' && srv.i_parede_a.antes === undefined &&
    srv.i_parede_b.comp === 2000 && filaTam(d) === 0 && iguais(d.copia.sala000001, srv),
    JSON.stringify(srv) + ' | copia ' + JSON.stringify(d.copia.sala000001));
}

// ---------- caso 2 ----------
async function caso2(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000002', data: comodo('sala000002', { nome: 'Copa', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a2'); await prepara(d);
  d.r.offline = true;
  const c = d.db.doc('medicoes/sala000002');
  const CHAVES_FILA = 'aparelho,comp,medidoEm,revVista,t';
  await c.update({ i_parede_a: { t: 'parede', comp: 1100 } }); // só o campo mudado
  const q1 = ultimaFila(d);
  confere('caso 2: a fila leva só o campo mudado, t, revVista, aparelho e medidoEm',
    chavesDe(q1.data.i_parede_a) === CHAVES_FILA && q1.data.i_parede_a.comp === 1100 && q1.data.i_parede_a.revVista === 1 &&
    q1.data.i_parede_a.aparelho === kvEstado(d).aparelho && typeof q1.data.i_parede_a.medidoEm === 'string', JSON.stringify(q1 && q1.data));
  const inteiro = Object.assign({}, d.copia.sala000002.i_parede_a, { comp: 1200 }); // item inteiro como a tela lê, comp mudado
  await c.update({ i_parede_a: inteiro });
  const q2 = ultimaFila(d);
  confere('caso 2: mandar o item inteiro com um campo mudado dá na fila o mesmo que o campo sozinho',
    chavesDe(q2.data.i_parede_a) === CHAVES_FILA && q2.data.i_parede_a.comp === 1200 && q2.data.i_parede_a.revVista === 1, JSON.stringify(q2 && q2.data));
  const n = filaTam(d);
  await c.update({ i_parede_a: { t: 'parede', comp: 1200 } }); // valor igual ao da cópia
  await c.update({ i_parede_a: Object.assign({}, d.copia.sala000002.i_parede_a) }); // item inteiro sem nenhuma mudança
  confere('caso 2: valor igual ao da cópia, e o item inteiro sem mudança, não entram na fila', filaTam(d) === n, 'fila ' + n + ' -> ' + filaTam(d));
  d.r.offline = false;
  await sync(d);
  const srv = await srvDoc(p, 'sala000002');
  confere('caso 2: depois da rede, o servidor tem comp 1200 e a cópia é igual ao servidor', !!srv && srv.i_parede_a.comp === 1200 && iguais(d.copia.sala000002, srv), JSON.stringify(srv && srv.i_parede_a));
}

// ---------- caso 3 ----------
async function caso3(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000003', data: comodo('sala000003', { nome: 'Quarto',
    i_parede_a: { t: 'parede', comp: 1000 }, i_parede_c: { t: 'parede', comp: 1000 },
    i_vao0001a: { t: 'vao', tipo: 'porta', parede: 'A', largura: 800 }, i_vao0002b: { t: 'vao', tipo: 'porta', parede: 'B', largura: 700 } }) });
  const A = dispositivo(p, 'a3'), B = dispositivo(p, 'b3');
  await prepara(A); await prepara(B);
  A.r.offline = true; B.r.offline = true;
  await A.db.doc('medicoes/sala000003').update({ i_parede_a: { t: 'parede', comp: 1100 }, i_vao0001a: { t: 'vao', largura: 850 }, i_vao0002b: { t: 'vao', tipo: 'janela' } });
  await B.db.doc('medicoes/sala000003').update({ i_parede_a: { t: 'parede', compBaixo: 1090 }, i_vao0001a: { t: 'vao', largura: 900 }, i_vao0002b: { t: 'vao', largura: 750 } });
  await esp(200);
  A.r.offline = false; await sync(A);
  B.r.offline = false; await sync(B);
  let srv = await srvDoc(p, 'sala000003');
  confere('caso 3: dois aparelhos, campos diferentes do mesmo item: ficam os dois (comp e compBaixo), sem antes',
    !!srv && srv.i_parede_a.comp === 1100 && srv.i_parede_a.compBaixo === 1090 && srv.i_parede_a.antes === undefined, JSON.stringify(srv && srv.i_parede_a));
  confere('caso 3: mesmo campo: o último vale (largura 900) e o outro vai para antes (850)',
    !!srv && srv.i_vao0001a.largura === 900 && (srv.i_vao0001a.antes || []).some((l) => l.campo === 'largura' && l.valor === 850), JSON.stringify(srv && srv.i_vao0001a));
  confere('caso 3: o colega troca o tipo do vão e este muda a largura: ficam os dois, sem antes',
    !!srv && srv.i_vao0002b.tipo === 'janela' && srv.i_vao0002b.largura === 750 && srv.i_vao0002b.antes === undefined, JSON.stringify(srv && srv.i_vao0002b));
  // item inteiro vindo de uma leitura antiga: B lê o item agora, sem rede; A muda o item; B grava o item lido
  B.r.offline = true;
  const lidoB = Object.assign({}, B.copia.sala000003.i_parede_c);
  await A.db.doc('medicoes/sala000003').update({ i_parede_c: { t: 'parede', comp: 1500 } });
  await sync(A);
  await B.db.doc('medicoes/sala000003').update({ i_parede_c: Object.assign({}, lidoB, { comp: 1300 }) });
  await esp(200);
  B.r.offline = false; await sync(B);
  srv = await srvDoc(p, 'sala000003');
  confere('caso 3: item inteiro de leitura antiga: o valor do colega (1500) vai para antes e o de quem gravou (1300) vale',
    !!srv && srv.i_parede_c.comp === 1300 && (srv.i_parede_c.antes || []).some((l) => l.campo === 'comp' && l.valor === 1500), JSON.stringify(srv && srv.i_parede_c));
}

// ---------- caso 4 ----------
async function caso4(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000004', data: comodo('sala000004', { nome: 'Varanda',
    i_parede_a: { t: 'parede', comp: 1000 }, i_parede_c: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a4'); await prepara(d);
  const c = d.db.doc('medicoes/sala000004');
  d.r.offline = true;
  await c.update({ i_parede_a: { t: 'parede', comp: null } }); // null limpa o campo
  confere('caso 4: null limpa o campo na cópia do aparelho', !('comp' in (d.copia.sala000004.i_parede_a || {})), JSON.stringify(d.copia.sala000004.i_parede_a));
  d.r.offline = false;
  await sync(d);
  let srv = await srvDoc(p, 'sala000004');
  confere('caso 4: null limpa o campo no servidor, e a cópia fica igual ao servidor',
    !!srv && !('comp' in srv.i_parede_a) && iguais(d.copia.sala000004, srv), JSON.stringify(srv && srv.i_parede_a));
  await c.update({ i_parede_c: { t: 'parede', apagado: true } }); // apaga o item
  await sync(d);
  srv = await srvDoc(p, 'sala000004');
  confere('caso 4: item apagado no servidor', !!srv && srv.i_parede_c.apagado === true, JSON.stringify(srv && srv.i_parede_c));
  await c.update({ i_parede_c: { t: 'parede', comp: 1000 } }); // medido de novo com o mesmo valor
  await sync(d);
  srv = await srvDoc(p, 'sala000004');
  confere('caso 4: item apagado medido de novo com o mesmo valor volta (sem apagado, comp 1000)',
    !!srv && srv.i_parede_c.comp === 1000 && srv.i_parede_c.apagado === undefined && iguais(d.copia.sala000004, srv), JSON.stringify(srv && srv.i_parede_c));
}

// ---------- caso 5 ----------
async function caso5(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000005', data: comodo('sala000005', { nome: 'Hall',
    i_vao0001a: { t: 'vao', tipo: 'porta', parede: 'A', largura: 800 } }) });
  const A = dispositivo(p, 'a5'), B = dispositivo(p, 'b5');
  await prepara(A); await prepara(B);
  A.r.offline = true; B.r.offline = true;
  await A.db.doc('medicoes/sala000005').update({ i_vao0001a: { t: 'vao', largura: 850 } });
  await B.db.doc('medicoes/sala000005').update({ i_vao0001a: { t: 'vao', largura: 900 } });
  A.r.offline = false; await sync(A);
  B.r.offline = false; await sync(B);
  await sync(A); // A recebe o que B gravou (a linha de antes)
  const antesA = (A.copia.sala000005 || {}).i_vao0001a;
  confere('preparo caso 5: o aparelho que sabe do conflito tem a linha de antes (largura 850)',
    !!antesA && (antesA.antes || []).some((l) => l.campo === 'largura' && l.valor === 850), JSON.stringify(antesA));
  // caso 5b (T6, correção 6): resolvido com revVista menor que a linha de antes: a linha continua no servidor e na cópia
  const linha5 = antesA.antes.find((l) => l.campo === 'largura');
  await A.db.doc('medicoes/sala000005').update({ i_vao0001a: { t: 'vao', resolvido: ['largura'], revVista: linha5.rev - 1 } });
  await sync(A);
  const srv5b = await srvDoc(p, 'sala000005');
  confere('caso 5b (T6): resolvido com revVista menor que a linha de antes: a linha continua no servidor e na cópia de A',
    !!srv5b && (srv5b.i_vao0001a.antes || []).some((l) => l.campo === 'largura') && (A.copia.sala000005.i_vao0001a.antes || []).some((l) => l.campo === 'largura'),
    JSON.stringify(srv5b && srv5b.i_vao0001a) + ' | copia ' + JSON.stringify(A.copia.sala000005 && A.copia.sala000005.i_vao0001a));
  await A.db.doc('medicoes/sala000005').update({ i_vao0001a: { t: 'vao', resolvido: ['largura'] } });
  await sync(A);
  await sync(B);
  const srv = await srvDoc(p, 'sala000005');
  confere('caso 5: resolvido: a linha some de antes no servidor (largura 900 fica)',
    !!srv && srv.i_vao0001a.largura === 900 && !(srv.i_vao0001a.antes || []).some((l) => l.campo === 'largura'), JSON.stringify(srv && srv.i_vao0001a));
  confere('caso 5: resolvido: a linha some de antes na cópia dos dois aparelhos',
    !!A.copia.sala000005 && A.copia.sala000005.i_vao0001a.antes === undefined && B.copia.sala000005.i_vao0001a.antes === undefined,
    JSON.stringify(A.copia.sala000005 && A.copia.sala000005.i_vao0001a) + ' | ' + JSON.stringify(B.copia.sala000005 && B.copia.sala000005.i_vao0001a));
}

// ---------- caso 5c (contrato M5, R1): resolvido com o valor da cópia leva o valor, mesmo igual a ela ----------
// A grava 900 (rev 2); B vê e grava 950 (rev 3); A, sem rede e com a cópia na rev 2, resolve "largura" com 900.
// O 900 tem de ir mesmo igual à cópia; o 950 de B vai para antes.
async function caso5c(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000026', data: comodo('sala000026', { nome: 'Sala',
    i_vao0001a: { t: 'vao', tipo: 'porta', parede: 'A', largura: 800 } }) });
  const A = dispositivo(p, 'a5c'), B = dispositivo(p, 'b5c');
  await prepara(A); await prepara(B);
  await A.db.doc('medicoes/sala000026').update({ i_vao0001a: { t: 'vao', largura: 900 } });
  await sync(A);
  await sync(B);
  A.r.offline = true;
  await B.db.doc('medicoes/sala000026').update({ i_vao0001a: { t: 'vao', largura: 950 } });
  await sync(B);
  const revA = A.copia.sala000026.i_vao0001a.rev;
  confere('preparo caso 5c: a cópia de A está na revisão 2, com largura 900',
    revA === 2 && A.copia.sala000026.i_vao0001a.largura === 900, JSON.stringify(A.copia.sala000026 && A.copia.sala000026.i_vao0001a));
  await A.db.doc('medicoes/sala000026').update({ i_vao0001a: { t: 'vao', largura: 900, resolvido: ['largura'], revVista: revA } });
  A.r.offline = false;
  await sync(A);
  const srv = await srvDoc(p, 'sala000026');
  confere('caso 5c: resolvido igual à cópia leva o 900 no servidor; o 950 de B vai para antes',
    !!srv && srv.i_vao0001a.largura === 900 && (srv.i_vao0001a.antes || []).some((l) => l.campo === 'largura' && l.valor === 950),
    JSON.stringify(srv && srv.i_vao0001a));
  confere('caso 5c: a cópia de A recebe o 950 em antes',
    (A.copia.sala000026.i_vao0001a.antes || []).some((l) => l.campo === 'largura' && l.valor === 950),
    JSON.stringify(A.copia.sala000026 && A.copia.sala000026.i_vao0001a));
}

// ---------- caso 6 ----------
async function caso6(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000006', data: comodo('sala000006', { nome: 'Lavanderia', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const A = dispositivo(p, 'a6'), B = dispositivo(p, 'b6');
  await prepara(A); await prepara(B);
  // a) B excluiu sem ter visto a medida que A gravou
  B.r.offline = true;
  await A.db.doc('medicoes/sala000006').update({ i_parede_a: { t: 'parede', comp: 1500 } });
  await sync(A);
  await B.db.doc('medicoes/sala000006').update({ excluido: true });
  B.r.offline = false; await sync(B);
  const s1 = await srvDoc(p, 'sala000006');
  confere('caso 6: excluir cômodo com medida que o outro aparelho gravou e este não viu: chegouDepois verdadeiro',
    !!s1 && s1.excluido === true && s1.chegouDepois === true, JSON.stringify(s1 && { excluido: s1.excluido, chegouDepois: s1.chegouDepois }));
  // b) quem excluiu já viu tudo: sem chegouDepois
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000066', data: comodo('sala000066', { nome: 'Depósito', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const C = dispositivo(p, 'c6'); await prepara(C);
  await C.db.doc('medicoes/sala000066').update({ excluido: true });
  await sync(C);
  const s2 = await srvDoc(p, 'sala000066');
  confere('caso 6: excluir cômodo com a medida já vista: chegouDepois falso',
    !!s2 && s2.excluido === true && s2.chegouDepois === false, JSON.stringify(s2 && { excluido: s2.excluido, chegouDepois: s2.chegouDepois }));
}

// ---------- caso 7 ----------
async function caso7(p, dados) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000007', data: comodo('sala000007', { nome: 'Banheiro' }) });
  // a) foto primeiro no aparelho
  const a = dispositivo(p, 'a7'); await prepara(a);
  const posts0 = a.r.posts;
  const up = await a.assets.upload(blobDe('foto-7a'), { primeiroNoAparelho: true });
  confere('caso 7: foto primeiro no aparelho: nenhum POST antes de devolver o tmp-', a.r.posts === posts0 && String(up.id).indexOf('tmp-') === 0, 'posts ' + posts0 + ' -> ' + a.r.posts + ' id ' + up.id);
  await a.db.doc('medicoes/sala000007').update({ i_foto0001: { t: 'foto', foto: up.id, legenda: 'Teto' } }); // item gravado antes do envio
  await sync(a);
  let srv = await srvDoc(p, 'sala000007');
  confere('caso 7a: item gravado logo depois da foto: fica com o nome do servidor, arquivo uma vez, cópia igual ao servidor',
    !!srv && RE_NOME.test(srv.i_foto0001.foto) && arquivosComTexto(dados, 'foto-7a').length === 1 && iguais(a.copia.sala000007, srv) && semTmp(srv),
    JSON.stringify(srv && srv.i_foto0001) + ' arquivos ' + arquivosComTexto(dados, 'foto-7a').length);
  // a2) a foto termina de subir antes de a tela gravar o item: o item sai com o nome do servidor
  const posts1 = a.r.posts;
  const up2 = await a.assets.upload(blobDe('foto-7b'), { primeiroNoAparelho: true });
  await estavel(() => a.r.posts > posts1 && filaTam(a) === 0, 8000);
  await a.db.doc('medicoes/sala000007').update({ i_foto0002: { t: 'foto', foto: up2.id, legenda: 'Piso' } });
  await sync(a);
  srv = await srvDoc(p, 'sala000007');
  confere('caso 7a2: a foto subiu antes de a tela gravar o item: o item fica com o nome do servidor (sem tmp-)',
    !!srv && RE_NOME.test(srv.i_foto0002.foto) && arquivosComTexto(dados, 'foto-7b').length === 1 && semTmp(srv), JSON.stringify(srv && srv.i_foto0002));
  // a3) assets.delete de um tmp- que já subiu vira fotodel do nome do servidor (a foto vai para a lixeira)
  const posts2 = a.r.posts;
  const up3 = await a.assets.upload(blobDe('foto-7c'), { primeiroNoAparelho: true });
  await estavel(() => a.r.posts > posts2 && filaTam(a) === 0, 8000);
  await a.assets.delete(up3.id);
  await sync(a);
  confere('caso 7a3: assets.delete de foto já trocada: vai para a lixeira pelo nome do servidor',
    lixeiraComTexto(dados, 'foto-7c').length === 1 && arquivosComTexto(dados, 'foto-7c').length === 0, 'lixeira ' + lixeiraComTexto(dados, 'foto-7c').length);
  // b) aparelho sem espaço
  const b = dispositivo(p, 'b7'); await prepara(b);
  b.idb.falha.put = 'todas';
  const posts3 = b.r.posts;
  const direto = await b.assets.upload(blobDe('foto-7d'), { primeiroNoAparelho: true });
  confere('caso 7b: aparelho sem espaço, com rede: a foto sobe direto e volta com o nome do servidor',
    b.r.posts === posts3 + 1 && RE_NOME.test(direto.id) && arquivosComTexto(dados, 'foto-7d').length === 1, JSON.stringify(direto) + ' posts ' + b.r.posts);
  b.r.offline = true;
  let msg = null;
  try { await b.assets.upload(blobDe('foto-7e'), { primeiroNoAparelho: true }); } catch (e) { msg = e.message; }
  b.idb.falha.put = null;
  confere('caso 7b: aparelho sem espaço, sem rede: erro com a mensagem certa, nada na fila e nenhuma foto guardada',
    msg === ERRO_SEM_ESPACO && kvEstado(b).queue.length === 0 && b.idb.stores.fotos.size === 0, msg + ' | fila ' + kvEstado(b).queue.length);
  // c) estado que não grava: a foto não é apagada do aparelho e o aviso de espaço aparece uma vez
  const c = dispositivo(p, 'c7'); await prepara(c);
  c.r.offline = true;
  const tc = await c.assets.upload(blobDe('foto-7f'), { primeiroNoAparelho: true });
  await c.db.doc('medicoes/sala000007').update({ i_foto0003: { t: 'foto', foto: tc.id, legenda: 'Janela' } });
  c.idb.falha.put = 'kv';
  c.r.offline = false;
  c.w.KlNet.agora();
  await esp(1500);
  c.idb.falha.put = null;
  srv = await srvDoc(p, 'sala000007');
  confere('caso 7c: estado que não grava: a foto fica no aparelho e o aviso de espaço aparece uma vez',
    c.idb.stores.fotos.has(tc.id) && cont(c, AVISO_ESPACO) === 1 && !!srv && RE_NOME.test(srv.i_foto0003.foto),
    'fotos guardadas ' + c.idb.stores.fotos.has(tc.id) + ' avisos ' + cont(c, AVISO_ESPACO) + ' ' + JSON.stringify(srv && srv.i_foto0003));
  // correção 7: a foto que ficou no aparelho sai na gravação seguinte do estado que der certo
  await c.db.doc('medicoes/sala000007').update({ i_parede_a: { t: 'parede', comp: 1010 } });
  await sync(c);
  const srv7 = await srvDoc(p, 'sala000007');
  confere('caso 7c (correção 7): a gravação seguinte do estado tira a foto do aparelho, e o servidor fica com o nome dela',
    !c.idb.stores.fotos.has(tc.id) && !!srv7 && RE_NOME.test(String(srv7.i_foto0003.foto)), 'fotos ' + c.idb.stores.fotos.has(tc.id));
}

// ---------- caso 8 ----------
async function caso8(p, dados) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000008', data: comodo('sala000008', { nome: 'Área', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a8'); await prepara(d);
  d.r.offline = true;
  const tmp = await d.assets.upload(blobDe('foto-8-texto', 'text/plain'));
  await d.db.doc('medicoes/sala000008').update({ i_parede_a: { t: 'parede', comp: 1500 }, i_foto0008: { t: 'foto', foto: tmp.id, legenda: 'Recusada' } });
  d.r.offline = false;
  await sync(d);
  const srv = await srvDoc(p, 'sala000008');
  confere('caso 8: foto recusada (415): a medida da mesma fila entra, a foto sai da ficha, o aviso aparece e o blob fica no aparelho',
    !!srv && srv.i_parede_a.comp === 1500 && srv.i_foto0008 === undefined && cont(d, AVISO_RECUSADA) === 1 && d.idb.stores.fotos.has(tmp.id) &&
    (kvEstado(d).recusados || []).some((x) => x.op === 'foto' && x.status === 415) && d.copia.sala000008.i_foto0008 === undefined,
    JSON.stringify(srv) + ' avisos ' + JSON.stringify(d.avisos) + ' recusados ' + JSON.stringify(kvEstado(d).recusados));
  confere('caso 8: a foto recusada não chegou ao servidor como arquivo', arquivosComTexto(dados, 'foto-8-texto').length === 0, 'arquivos ' + arquivosComTexto(dados, 'foto-8-texto').length);
}

// ---------- caso 9 ----------
async function caso9(p, dados) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000009', data: comodo('sala000009', { nome: 'Closet', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a9'); await prepara(d);
  const c = d.db.doc('medicoes/sala000009');
  // a) sumida do aparelho
  d.r.offline = true;
  const t1 = await d.assets.upload(blobDe('foto-9a'));
  await c.update({ i_foto0001: { t: 'foto', foto: t1.id, legenda: 'Sumida' } });
  d.idb.stores.fotos.delete(t1.id);
  d.r.offline = false;
  let posts = d.r.posts;
  await sync(d);
  let srv = await srvDoc(p, 'sala000009');
  confere('caso 9a: foto sumida do aparelho: nenhum POST de foto, nenhum tmp- no servidor, item tirado, aviso',
    d.r.posts === posts && !!srv && srv.i_foto0001 === undefined && semTmp(srv) && cont(d, AVISO_SUMIDA) === 1 && filaTam(d) === 0,
    'posts ' + d.r.posts + ' ' + JSON.stringify(srv && srv.i_foto0001) + ' avisos ' + JSON.stringify(d.avisos));
  confere('caso 9a: foto sumida: a cópia da tela também tira o item (a tela vê a mudança)',
    !d.copia.sala000009.i_foto0001, JSON.stringify(d.copia.sala000009 && d.copia.sala000009.i_foto0001));
  await c.update({ nome: 'Closet 9a' }); // diagnóstico: outra gravação do cômodo avisa a tela de novo
  confere('caso 9a (diagnóstico): depois de outra gravação do cômodo, a cópia já não tem o item (falta só o aviso à tela)',
    !d.copia.sala000009.i_foto0001, JSON.stringify(d.copia.sala000009 && d.copia.sala000009.i_foto0001));
  // b) tmp- apagada antes de subir
  d.r.offline = true;
  const t2 = await d.assets.upload(blobDe('foto-9b'));
  await c.update({ i_foto0002: { t: 'foto', foto: t2.id, legenda: 'Apagada' } });
  await d.assets.delete(t2.id);
  confere('caso 9b: tmp- apagada antes de subir: a cópia da tela também não tem o item (a tela vê a mudança)',
    !d.copia.sala000009.i_foto0002, JSON.stringify(d.copia.sala000009 && d.copia.sala000009.i_foto0002));
  d.r.offline = false;
  posts = d.r.posts;
  await sync(d);
  srv = await srvDoc(p, 'sala000009');
  confere('caso 9b: tmp- apagada antes de subir: nenhum tmp- chega ao servidor, nenhum POST de foto, arquivo não existe',
    d.r.posts === posts && !!srv && srv.i_foto0002 === undefined && semTmp(srv) && arquivosComTexto(dados, 'foto-9b').length === 0,
    'posts ' + d.r.posts + ' ' + JSON.stringify(srv && srv.i_foto0002) + ' tmp no servidor: ' + !semTmp(srv));
  await c.update({ nome: 'Closet 9b' }); // diagnóstico: outra gravação do cômodo avisa a tela de novo
  confere('caso 9b (diagnóstico): depois de outra gravação do cômodo, a cópia já não tem o item (falta só o aviso à tela)',
    !d.copia.sala000009.i_foto0002, JSON.stringify(d.copia.sala000009 && d.copia.sala000009.i_foto0002));
  // c) erro de leitura do aparelho na primeira volta: nada sai da fila; a foto sobe na segunda
  d.r.offline = true;
  const t3 = await d.assets.upload(blobDe('foto-9c'));
  await c.update({ i_foto0003: { t: 'foto', foto: t3.id, legenda: 'Leitura' } });
  await esp(150); // o agendamento de 50 ms da gravação passa sem rede (lê a fila e falha no envio)
  d.idb.leitura.fotos = 1;
  d.r.offline = false;
  posts = d.r.posts;
  d.w.KlNet.agora();
  await esp(400);
  confere('caso 9c: erro de leitura do aparelho na primeira volta: nada sai da fila e nenhum POST de foto',
    filaTam(d) === 2 && d.r.posts === posts, 'fila ' + filaTam(d) + ' posts ' + d.r.posts);
  await estavel(() => filaTam(d) === 0, 8000);
  d.w.KlNet.agora();
  await sync(d);
  srv = await srvDoc(p, 'sala000009');
  confere('caso 9c: na segunda volta a foto sobe, com nome do servidor, arquivo uma vez',
    !!srv && RE_NOME.test(srv.i_foto0003.foto) && arquivosComTexto(dados, 'foto-9c').length === 1 && semTmp(srv), JSON.stringify(srv && srv.i_foto0003));
}

// ---------- caso 10 ----------
async function caso10(p, dados) {
  const d = dispositivo(p, 'a10'); await prepara(d);
  d.r.offline = true;
  const a = await d.assets.upload(blobDe('foto-A10'));
  const b = await d.assets.upload(blobDe('foto-B10'));
  await d.db.doc('projetos/pr10').set({ nome: 'Projeto 10', status: 'producao', valor: 100, fotosAdd: [b.id] });
  await esp(200);
  d.r.gateFoto = async () => { await d.assets.delete(a.id); }; // apaga a primeira foto durante o envio dela
  d.r.offline = false;
  await sync(d);
  const proj = (await srvTodos(p)).projetos.pr10;
  const fotos = proj && proj.fotos ? proj.fotos : [];
  const blobB = fotos.length === 1 ? await rede(p, 'GET', '/blob/' + fotos[0]) : { s: 0, t: '' };
  confere('caso 10: foto apagada durante o envio: a seguinte e o projeto atrás chegam; a apagada vai para a lixeira',
    !!proj && fotos.length === 1 && RE_NOME.test(fotos[0]) && blobB.s === 200 && blobB.t === 'foto-B10' &&
    arquivosComTexto(dados, 'foto-A10').length === 0 && lixeiraComTexto(dados, 'foto-A10').length === 1 && filaTam(d) === 0 && semTmp(proj),
    JSON.stringify(proj) + ' blob ' + blobB.s + ' A na pasta ' + arquivosComTexto(dados, 'foto-A10').length + ' na lixeira ' + lixeiraComTexto(dados, 'foto-A10').length);
}

// ---------- caso 11 ----------
async function caso11(p, dados) {
  const f1 = await rede(p, 'POST', '/api/foto', Buffer.from('foto-F1-11'), { 'content-type': 'image/jpeg' });
  const f2 = await rede(p, 'POST', '/api/foto', Buffer.from('foto-F2-11'), { 'content-type': 'image/jpeg' });
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'pr11', data: { nome: 'Projeto 11', status: 'producao', valor: 100 } });
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000011', data: comodo('sala000011', { nome: 'Cozinha', projetoId: 'pr11',
    i_parede_a: { t: 'parede', comp: 1000 }, i_foto0001: { t: 'foto', foto: f1.j.id } }) });
  const d = dispositivo(p, 'a11'); await prepara(d);
  d.r.offline = true;
  await d.db.doc('medicoes/sala000011').update({ i_parede_a: { t: 'parede', comp: 1234 }, i_foto0002: { t: 'foto', foto: f2.j.id } });
  await d.db.doc('medicoes/sala000111').set(comodo('sala000111', { projetoId: 'pr11', nome: 'Sala B', i_parede_a: { t: 'parede', comp: 900 } }));
  await esp(200);
  const del = await rede(p, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'pr11' });
  confere('caso 11: preparo: outro aparelho excluiu o projeto pr11 enquanto este estava sem rede', del.s === 200, del.t);
  d.r.offline = false;
  await sync(d);
  const recusados = kvEstado(d).recusados || [];
  // um aviso por cômodo que saiu da fila (dois cômodos, dois avisos), como em servidor/medicao.js e na tela
  confere('caso 11: um aviso por cômodo (dois cômodos, dois avisos), gravações em não aceitos com uma entrada por cômodo',
    cont(d, 'Medida não gravada') === 2 && recusados.length === 2 && recusados.every((x) => Array.isArray(x.data) && x.data.length === 1) &&
    recusados.some((x) => x.id === 'sala000011') && recusados.some((x) => x.id === 'sala000111'),
    'avisos ' + cont(d, 'Medida não gravada') + ' recusados ' + JSON.stringify(recusados.map((x) => [x.id, x.status, x.motivo])));
  confere('caso 11: cômodos fora da cópia, fila vazia, foto nova do cômodo excluído na lixeira',
    !d.copia.sala000011 && !d.copia.sala000111 && filaTam(d) === 0 && arquivosComTexto(dados, 'foto-F2-11').length === 0 && lixeiraComTexto(dados, 'foto-F2-11').length === 1,
    JSON.stringify(Object.keys(d.copia)) + ' fila ' + filaTam(d) + ' F2 lixeira ' + lixeiraComTexto(dados, 'foto-F2-11').length);
}

// ---------- caso 12 ----------
async function caso12(p) {
  // a) medida recusada (422) com a mudança do colega pulada no meio
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000012', data: comodo('sala000012', { nome: 'Hall', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const A = dispositivo(p, 'a12'), B = dispositivo(p, 'b12');
  await prepara(A); await prepara(B);
  B.r.offline = true;
  await B.db.doc('medicoes/sala000012').update({ i_parede_a: { t: 'parede', comp: 0 } });
  await esp(200);
  A.r.offline = false;
  await A.db.doc('medicoes/sala000012').update({ i_parede_a: { t: 'parede', comp: 3000 } });
  await sync(A);
  B.r.offline = false;
  B.r.falha503 = 1;
  B.w.KlNet.agora();
  await esp(500); // esta volta dá 503: a mudança do colega é pulada e fica em rever
  B.w.KlNet.agora();
  await estavel(() => filaTam(B) === 0, 8000);
  await esp(300);
  const srv = await srvDoc(p, 'sala000012');
  confere('caso 12a: medida recusada (422) com a mudança do colega pulada: a cópia fica igual ao servidor (comp 3000)',
    !!srv && srv.i_parede_a.comp === 3000 && iguais(B.copia.sala000012, srv) && (kvEstado(B).recusados || []).length === 1,
    'srv ' + JSON.stringify(srv && srv.i_parede_a) + ' copia ' + JSON.stringify(B.copia.sala000012 && B.copia.sala000012.i_parede_a));
  // b) gravação que não muda nada: o outro aparelho já gravou o mesmo valor
  B.r.offline = true;
  await B.db.doc('medicoes/sala000012').update({ i_parede_a: { t: 'parede', comp: 4000 } });
  await esp(200);
  B.r.offline = false;
  await A.db.doc('medicoes/sala000012').update({ i_parede_a: { t: 'parede', comp: 4000 } });
  await sync(A);
  await sync(B);
  const srv2 = await srvDoc(p, 'sala000012');
  confere('caso 12b: gravação que não muda nada: a cópia do aparelho fica igual ao servidor (comp 4000), fila vazia',
    !!srv2 && srv2.i_parede_a.comp === 4000 && iguais(B.copia.sala000012, srv2) && filaTam(B) === 0, JSON.stringify(B.copia.sala000012 && B.copia.sala000012.i_parede_a));
  // c) o /api/all falha na primeira vez: a cópia fica para a próxima volta
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000122', data: comodo('sala000122', { nome: 'Corredor', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const C = dispositivo(p, 'c12'), D = dispositivo(p, 'd12');
  await prepara(C); await prepara(D);
  C.r.offline = true;
  await C.db.doc('medicoes/sala000122').update({ i_parede_a: { t: 'parede', comp: 0 } });
  await esp(200); // o agendamento de 50 ms da gravação passa sem rede
  await D.db.doc('medicoes/sala000122').update({ i_parede_a: { t: 'parede', comp: 3000 } });
  await sync(D);
  C.r.offline = false;
  C.w.KL_REVER_ESPERA = [0]; // espera de teste: a volta seguinte já pede de novo (sem a espera, seriam 30 s)
  C.r.falhaAll = 1;
  C.r.falha503 = 1;
  C.w.KlNet.agora();
  await esp(500);
  C.w.KlNet.agora();
  await estavel(() => filaTam(C) === 0, 8000);
  await esp(300);
  confere('caso 12c: /api/all caiu na primeira vez: a cópia ainda não é a do servidor (fica para a próxima volta)',
    !iguais(C.copia.sala000122, await srvDoc(p, 'sala000122')), JSON.stringify(C.copia.sala000122));
  C.w.KlNet.agora();
  await esp(400);
  const srv3 = await srvDoc(p, 'sala000122');
  confere('caso 12c: na volta seguinte o /api/all responde e a cópia fica igual ao servidor (comp 3000)',
    !!srv3 && srv3.i_parede_a.comp === 3000 && iguais(C.copia.sala000122, srv3), JSON.stringify(C.copia.sala000122));
  // d) a resposta da gravação se perde depois de gravar; /api/changes funciona na mesma volta
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000123', data: comodo('sala000123', { nome: 'Sótão', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const E = dispositivo(p, 'e12'), F = dispositivo(p, 'f12');
  await prepara(E); await prepara(F);
  E.r.offline = true;
  await E.db.doc('medicoes/sala000123').update({ i_parede_a: { t: 'parede', comp: 2500 } });
  E.r.offline = false;
  E.r.perderResposta = 1;
  E.w.KlNet.agora();
  await esp(500);
  E.w.KlNet.agora();
  await estavel(() => filaTam(E) === 0, 8000);
  await esp(300);
  const srv4 = await srvDoc(p, 'sala000123');
  confere('caso 12d: resposta da gravação perdida depois de gravar: o reenvio leva a mesma chave e a cópia fica igual ao servidor (2500)',
    !!srv4 && srv4.i_parede_a.comp === 2500 && iguais(E.copia.sala000123, srv4) && E.r.chavesOp.length >= 2 && E.r.chavesOp[0] === E.r.chavesOp[1],
    'chaves ' + JSON.stringify(E.r.chavesOp) + ' srv ' + JSON.stringify(srv4 && srv4.i_parede_a));
  // e) medida digitada com o /api/all no ar: a resposta velha não volta a cópia
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000124', data: comodo('sala000124', { nome: 'Adega', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const G = dispositivo(p, 'g12'), H = dispositivo(p, 'h12');
  await prepara(G); await prepara(H);
  H.r.offline = true;
  await H.db.doc('medicoes/sala000124').update({ i_parede_a: { t: 'parede', comp: 0 } });
  await esp(200); // o agendamento de 50 ms da gravação passa sem rede
  await G.db.doc('medicoes/sala000124').update({ i_parede_a: { t: 'parede', comp: 3000 } });
  await sync(G);
  H.r.offline = false;
  H.r.falha503 = 1;
  H.w.KlNet.agora();
  await esp(500); // 503: a mudança de G é pulada e fica em rever
  H.r.gateAll = async () => { // a pessoa digita enquanto o /api/all está no ar; a gravação não sai (503)
    H.r.falha503 = 1;
    await H.db.doc('medicoes/sala000124').update({ i_parede_a: { t: 'parede', comp: 2222 } });
  };
  H.w.KlNet.agora();
  await esp(700);
  const copiaH = H.copia.sala000124 && H.copia.sala000124.i_parede_a;
  confere('caso 12e: medida digitada com o /api/all no ar: a resposta velha (3000) não volta a cópia (fica 2222, pendente)',
    !!copiaH && copiaH.comp === 2222 && filaTam(H) === 1, JSON.stringify(copiaH) + ' fila ' + filaTam(H));
  H.w.KlNet.agora();
  await sync(H);
  const srv5 = await srvDoc(p, 'sala000124');
  confere('caso 12e: depois da rede, o servidor tem 2222 e a cópia é igual ao servidor',
    !!srv5 && srv5.i_parede_a.comp === 2222 && iguais(H.copia.sala000124, srv5), JSON.stringify(srv5 && srv5.i_parede_a));
}

// ---------- caso 13 ----------
async function caso13(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000013', data: comodo('sala000013', { nome: 'Escritório', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a13'); await prepara(d);
  d.r.offline = true;
  const c = d.db.doc('medicoes/sala000013');
  await c.update({ i_parede_a: { t: 'parede', comp: 1100 } });
  await c.update({ i_parede_b: { t: 'parede', comp: 2000 } });
  await c.update({ i_parede_a: { t: 'parede', obs: 'canto' } });
  const antes = kvEstado(d);
  const chavesAntes = antes.queue.map((q) => q.chave);
  // fecha o aparelho e abre de novo com o mesmo armazenamento
  await fecha(d);
  const e = dispositivo(p, 'a13b', d.idb);
  e.r.offline = true;
  await esp(300);
  const depois = kvEstado(e);
  confere('caso 13: fechar e abrir com fila cheia: mesmo aparelho, as 3 gravações, as mesmas chaves',
    depois.aparelho === antes.aparelho && (depois.queue || []).length === 3 && iguais((depois.queue || []).map((q) => q.chave), chavesAntes),
    'aparelho ' + depois.aparelho + ' fila ' + JSON.stringify((depois.queue || []).map((q) => q.chave)));
  e.r.offline = false;
  await prepara(e);
  const srv = await srvDoc(p, 'sala000013');
  confere('caso 13: depois da rede, tudo chegou ao servidor (comp 1100, obs canto, parede B 2000), com as chaves da fila',
    !!srv && srv.i_parede_a.comp === 1100 && srv.i_parede_a.obs === 'canto' && srv.i_parede_b.comp === 2000 &&
    iguais(e.r.chavesOp.slice(0, 3), chavesAntes) && filaTam(e) === 0, JSON.stringify(srv && srv.i_parede_a) + ' chaves ' + JSON.stringify(e.r.chavesOp));
}

// ---------- caso 14 ----------
async function caso14(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000014', data: comodo('sala000014', { nome: 'Lavabo', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const idb = idbMemoria();
  idb.stores.kv.set('estado', { cache: {}, queue: [], recusados: [], seq: 0, recorte: '' }); // estado de antes: sem aparelho e sem rever
  const d = dispositivo(p, 'a14', idb);
  await prepara(d);
  const est = kvEstado(d);
  confere('caso 14: estado antigo (sem aparelho nem rever) abre: ganha um número de aparelho de 16 caracteres e rever vazio',
    RE_APARELHO.test(est.aparelho || '') && iguais(est.rever, {}), JSON.stringify({ aparelho: est.aparelho, rever: est.rever }));
  await d.db.doc('medicoes/sala000014').update({ i_parede_a: { t: 'parede', comp: 1500 } });
  await sync(d);
  const srv = await srvDoc(p, 'sala000014');
  confere('caso 14: a gravação do estado antigo chega, com o número do aparelho na origem do campo',
    !!srv && srv.i_parede_a.comp === 1500 && !!srv.i_parede_a.origem && srv.i_parede_a.origem.comp.aparelho === kvEstado(d).aparelho,
    JSON.stringify(srv && srv.i_parede_a));
}

// ---------- caso 14b (correção 1) ----------
async function caso14b(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000015', data: comodo('sala000015', { nome: 'Despensa', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const base = await srvDoc(p, 'sala000015');
  const idbA = idbMemoria();
  const antigo = { cache: { medicoes: { sala000015: base } }, queue: [{ op: 'update', coll: 'medicoes', id: 'sala000015', data: { i_parede_a: { t: 'parede', comp: 1700, revVista: base.i_parede_a.rev, aparelho: 'zz00zz00zz00zz00', medidoEm: new Date().toISOString() } }, chave: 'op' + 'ab'.repeat(12) }],
    recusados: [{ em: new Date().toISOString(), status: 422, motivo: 'antiga', op: 'update', coll: 'medicoes', id: 'sala000099', data: {} }], seq: 0, recorte: '' };
  idbA.stores.kv.set('estado', JSON.parse(JSON.stringify(antigo))); // estado de antes: sem aparelho
  const d = dispositivo(p, 'a14b', idbA); d.r.offline = true;
  await esp(400);
  const disco = kvEstado(d);
  confere('caso 14b (correção 1): estado antigo com fila, não aceitos e cópia, sem rede: o disco mantém tudo e ganha o número do aparelho',
    (disco.queue || []).length === 1 && (disco.recusados || []).length === 1 && !!(disco.cache && disco.cache.medicoes && disco.cache.medicoes.sala000015) && RE_APARELHO.test(disco.aparelho || ''),
    JSON.stringify({ fila: (disco.queue || []).length, recusados: (disco.recusados || []).length, aparelho: disco.aparelho }));
  await fecha(d);
  const e = dispositivo(p, 'b14b', idbA);
  await prepara(e);
  const srv = await srvDoc(p, 'sala000015');
  confere('caso 14b (correção 1): reaberto sem mexer, a fila chega ao servidor (comp 1700), a fila fica vazia e o aparelho é o do disco',
    !!srv && srv.i_parede_a.comp === 1700 && filaTam(e) === 0 && kvEstado(e).aparelho === disco.aparelho, JSON.stringify(srv && srv.i_parede_a) + ' fila ' + filaTam(e));
}

// ---------- caso 16 (correção 9) ----------
async function caso16(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000016', data: comodo('sala000016', { nome: 'Ateliê', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const idb16 = idbMemoria();
  const est16 = { cache: { medicoes: { sala000016: await srvDoc(p, 'sala000016') } },
    queue: [{ op: 'update', coll: 'medicoes', id: 'sala000016', data: { i_parede_a: { t: 'parede', comp: 1800, revVista: 1, aparelho: 'yy00yy00yy00yy00', medidoEm: '2026-12-24T00:00:00.000Z' } }, chave: 'op' + 'cd'.repeat(12) }],
    recusados: [], seq: 0, recorte: '', aparelho: 'yy00yy00yy00yy00', rever: {} };
  idb16.stores.kv.set('estado', JSON.parse(JSON.stringify(est16)));
  idb16.leitura.kv = 1000; // a leitura do estado falha sempre
  const d = dispositivo(p, 'a16', idb16);
  await esp(1500); // as 4 tentativas (300 ms entre elas) passam
  confere('caso 16 (correção 9): leitura do estado com erro permanente: o aviso aparece uma vez', cont(d, 'Não consegui ler') === 1, JSON.stringify(d.avisos));
  d.db = await d.w.claude.use('db');
  d.r.offline = true;
  await d.db.doc('medicoes/sala000016').update({ nome: 'Ateliê 2' });
  await esp(300);
  confere('caso 16 (correção 9): com a leitura falha, o estado do disco continua intacto', iguais(d.idb.stores.kv.get('estado'), est16), JSON.stringify(d.idb.stores.kv.get('estado')).slice(0, 300));
  // fim (T2, correção 9): a leitura volta; outro aparelho com o mesmo armazenamento leva a fila que ficou no disco
  idb16.leitura.kv = 0;
  await fecha(d);
  const e16 = dispositivo(p, 'b16', idb16);
  await esp(1000); // a leitura do estado passa antes do primeiro envio
  await prepara(e16);
  const srv16 = await srvDoc(p, 'sala000016');
  confere('caso 16 (correção 9, T2): com a leitura de volta, a fila preservada chega (comp 1800) e a fila do disco fica vazia',
    !!srv16 && srv16.i_parede_a.comp === 1800 && filaTam(e16) === 0, JSON.stringify(srv16 && srv16.i_parede_a) + ' fila ' + filaTam(e16));
}

// ---------- caso 17 (correção 6) ----------
async function caso17(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000017', data: comodo('sala000017', { nome: 'Lavabo 2', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a17'); await prepara(d);
  d.r.offline = true;
  d.idb.falha.put = 'todas'; // aparelho cheio: nada grava
  const c = d.db.doc('medicoes/sala000017');
  await c.update({ i_parede_a: { t: 'parede', comp: 1100 } });
  await c.update({ i_parede_a: { t: 'parede', comp: 1200 } });
  await esp(200);
  confere('caso 17 (correção 6): aparelho cheio e sem rede, duas medidas: o aviso de espaço aparece uma vez', cont(d, AVISO_ESPACO) === 1, 'avisos ' + cont(d, AVISO_ESPACO));
  d.idb.falha.put = null; d.r.offline = false;
  await c.update({ nome: 'Lavabo 2b' }); // grava o estado: a fila chega toda
  await sync(d);
  const srv = await srvDoc(p, 'sala000017');
  confere('caso 17 (correção 6): depois de liberar o espaço, a medida chega (comp 1200)', !!srv && srv.i_parede_a.comp === 1200, JSON.stringify(srv && srv.i_parede_a));
}

// ---------- caso 18 (correção 4) ----------
async function caso18(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000018', data: comodo('sala000018', { nome: 'Varanda 2', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a18'); await prepara(d);
  d.r.offline = true;
  const tmp = await d.assets.upload(blobDe('foto-18-texto', 'text/plain'));
  await d.db.doc('medicoes/sala000018').update({ i_foto0018: { t: 'foto', foto: tmp.id, legenda: 'Recusada' } });
  d.r.offline = false;
  await sync(d); // a foto é recusada (415): o item sai da ficha
  // a pessoa escreve a legenda enquanto isso: a tela manda o item sem t e a medida
  await d.db.doc('medicoes/sala000018').update({ i_foto0018: { legenda: 'Nova legenda' }, i_parede_a: { t: 'parede', comp: 1800 } });
  await sync(d);
  const srv = await srvDoc(p, 'sala000018');
  confere('caso 18 (correção 4): foto recusada enquanto a legenda é escrita: a parede chega (1800) e o item da foto não volta',
    !!srv && srv.i_parede_a.comp === 1800 && srv.i_foto0018 === undefined, JSON.stringify(srv));
}

// ---------- caso 19 (correção 5) ----------
async function caso19(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000019', data: comodo('sala000019', { nome: 'Cozinha 3', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a19'); await prepara(d);
  const c = d.db.doc('medicoes/sala000019');
  d.r.offline = true;
  await c.update({ i_ponto001: { t: 'ponto', tipo: 'agua_fria', dist: 300 } }); // criado sem rede
  await c.update({ i_ponto001: { t: 'ponto', dist: 350 } }); // dist alterada: a cópia ainda não tem rev
  const q = ultimaFila(d);
  confere('caso 19 (correção 5): ponto criado sem rede e dist alterada: a segunda gravação leva o tipo',
    !!q && q.data.i_ponto001.tipo === 'agua_fria' && q.data.i_ponto001.dist === 350, JSON.stringify(q && q.data));
  d.r.offline = false; await sync(d);
  const srv = await srvDoc(p, 'sala000019');
  confere('caso 19 (correção 5): no servidor o ponto tem o tipo e a dist nova', !!srv && !!srv.i_ponto001 && srv.i_ponto001.tipo === 'agua_fria' && srv.i_ponto001.dist === 350, JSON.stringify(srv && srv.i_ponto001));
}

// ---------- caso 20 (correção 12) ----------
async function caso20(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000020', data: comodo('sala000020', { nome: 'Sala 20', acabamento: { paredes: 'falta', piso: 'falta' }, i_parede_a: { t: 'parede', comp: 1000 } }) });
  const A = dispositivo(p, 'a20'), B = dispositivo(p, 'b20');
  await prepara(A); await prepara(B);
  A.r.offline = true; B.r.offline = true;
  await A.db.doc('medicoes/sala000020').update({ acabamento: { paredes: 'acabadas' } });
  await B.db.doc('medicoes/sala000020').update({ acabamento: { piso: 'acabado' } });
  B.r.offline = false; await sync(B);
  A.r.offline = false; await sync(A);
  const srv = await srvDoc(p, 'sala000020');
  confere('caso 20 (correção 12): um muda paredes, o outro piso: ficam os dois',
    !!srv && srv.acabamento.paredes === 'acabadas' && srv.acabamento.piso === 'acabado', JSON.stringify(srv && srv.acabamento));
}

// ---------- caso 21 (correção 2) ----------
async function caso21(p, dados) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000021', data: comodo('sala000021', { nome: 'Escada', i_parede_a: { t: 'parede', comp: 1000 } }) });
  // a) a leitura da foto falha 10 vezes seguidas, mas a do estado funciona: a foto sai da ficha e a medida atrás dela chega
  const d = dispositivo(p, 'a21'); await prepara(d);
  d.r.offline = true;
  const t1 = await d.assets.upload(blobDe('foto-21a'));
  await d.db.doc('medicoes/sala000021').update({ i_foto0001: { t: 'foto', foto: t1.id, legenda: 'Ilegível' } });
  await d.db.doc('medicoes/sala000021').update({ i_parede_a: { t: 'parede', comp: 1300 } });
  d.idb.leitura.fotos = 10;
  d.r.offline = false;
  for (let i = 0; i < 12; i++) { d.w.KlNet.agora(); await esp(120); }
  await sync(d);
  const srv = await srvDoc(p, 'sala000021');
  confere('caso 21a (correção 2): foto ilegível (10 leituras seguidas) sai da ficha; a medida atrás dela chega; o blob fica no aparelho',
    !!srv && srv.i_parede_a.comp === 1300 && srv.i_foto0001 === undefined && d.idb.stores.fotos.has(t1.id) && cont(d, 'Uma foto não pôde ser lida') === 1 &&
    (kvEstado(d).recusados || []).some((x) => x.motivo === 'foto ilegível neste aparelho' && x.status === 0 && x.foto === t1.id) && filaTam(d) === 0,
    JSON.stringify(srv && srv.i_parede_a) + ' avisos ' + JSON.stringify(d.avisos) + ' fotos ' + d.idb.stores.fotos.has(t1.id));
  // b) a leitura da foto e a do estado falham: o banco é aberto de novo e a foto sobe depois
  const e = dispositivo(p, 'b21'); await prepara(e);
  e.r.offline = true;
  const t2 = await e.assets.upload(blobDe('foto-21b'));
  await e.db.doc('medicoes/sala000021').update({ i_foto0002: { t: 'foto', foto: t2.id, legenda: 'Banco' } });
  e.idb.leitura.fotos = 10; e.idb.quebrado = true;
  e.r.offline = false;
  for (let i = 0; i < 14; i++) { e.w.KlNet.agora(); await esp(120); }
  await sync(e);
  const srv2 = await srvDoc(p, 'sala000021');
  confere('caso 21b (correção 2): leitura da foto e do estado falham: o banco abre de novo, a foto sobe depois com nome do servidor, arquivo uma vez',
    !!srv2 && RE_NOME.test(String(srv2.i_foto0002 && srv2.i_foto0002.foto)) && arquivosComTexto(dados, 'foto-21b').length === 1 && cont(e, 'Uma foto não pôde ser lida') === 0,
    JSON.stringify(srv2 && srv2.i_foto0002) + ' arquivos ' + arquivosComTexto(dados, 'foto-21b').length + ' avisos ' + JSON.stringify(e.avisos));
  // c) (T1, correção 1) o banco não abre: a fila espera, o banco abre de novo e a foto e o projeto chegam
  const f = dispositivo(p, 'c21'); await prepara(f);
  f.r.offline = true;
  await f.assets.upload(blobDe('foto-21c'));
  await f.db.doc('projetos/pr1').update({ nome: 'Atrás do banco' });
  f.idb.leitura.fotos = 10; f.idb.quebrado = true; f.idb.abrirFalha = 3;
  const posts21c = f.r.posts;
  f.r.offline = false;
  let voltas21c = 0;
  while (f.idb.abrirFalha > 1 && voltas21c < 80) { f.w.KlNet.agora(); await esp(120); voltas21c++; }
  confere('caso 21c (correção 1, T1): banco que não abre: fila em 2, nenhum POST de foto, nenhum aviso de foto sumida, não aceitos vazio',
    filaTam(f) === 2 && f.r.posts === posts21c && cont(f, AVISO_SUMIDA) === 0 && (kvEstado(f).recusados || []).length === 0 && f.idb.abrirFalha === 1,
    'fila ' + filaTam(f) + ' posts ' + (f.r.posts - posts21c) + ' sumida ' + cont(f, AVISO_SUMIDA) + ' recusados ' + JSON.stringify(kvEstado(f).recusados) + ' abrirFalha ' + f.idb.abrirFalha + ' voltas ' + voltas21c);
  for (let i = 0; i < 6; i++) { f.w.KlNet.agora(); await esp(120); }
  await sync(f);
  const srv21c = await srvTodos(p);
  confere('caso 21c (T1): depois do banco abrir, a foto sobe uma vez, o nome do projeto é gravado e a fila do disco fica vazia',
    arquivosComTexto(dados, 'foto-21c').length === 1 && !!srv21c.projetos.pr1 && srv21c.projetos.pr1.nome === 'Atrás do banco' && filaTam(f) === 0 && cont(f, AVISO_SUMIDA) === 0,
    'arquivos ' + arquivosComTexto(dados, 'foto-21c').length + ' nome ' + (srv21c.projetos.pr1 && srv21c.projetos.pr1.nome) + ' fila ' + filaTam(f));
}

// ---------- caso 15 ----------
async function caso15(p) {
  const d = dispositivo(p, 'a15'); await prepara(d);
  d.r.offline = true;
  const dadosProjeto = { nome: 'Projeto 1 editado' };
  await d.db.doc('projetos/pr1').update(dadosProjeto);
  const q1 = ultimaFila(d);
  confere('caso 15: update de projeto põe na fila exatamente os dados mandados, sem campo a mais',
    !!q1 && q1.coll === 'projetos' && iguais(q1.data, dadosProjeto), JSON.stringify(q1));
  const dadosCompromisso = { titulo: 'Visita de medição', data: '2026-12-30', hora: '09:00' };
  await d.db.doc('compromissos/cmp00015').update(dadosCompromisso);
  const q2 = ultimaFila(d);
  confere('caso 15: update de compromisso põe na fila exatamente os dados mandados, sem campo a mais',
    !!q2 && q2.coll === 'compromissos' && iguais(q2.data, dadosCompromisso), JSON.stringify(q2));
  d.r.offline = false;
}

// ---------- caso 16b (T2, correção 9): erro passageiro na leitura do estado ----------
async function caso16b(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala00016b', data: comodo('sala00016b', { nome: 'Ateliê B', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const idb = idbMemoria();
  const est = { cache: { medicoes: { sala00016b: await srvDoc(p, 'sala00016b') } },
    queue: [{ op: 'update', coll: 'medicoes', id: 'sala00016b', data: { i_parede_a: { t: 'parede', comp: 1900, revVista: 1, aparelho: 'xx00xx00xx00xx00', medidoEm: '2026-12-24T00:00:00.000Z' } }, chave: 'op' + 'ef'.repeat(12) }],
    recusados: [], seq: 0, recorte: '', aparelho: 'xx00xx00xx00xx00', rever: {} };
  idb.stores.kv.set('estado', JSON.parse(JSON.stringify(est)));
  idb.leitura.kv = 2; // duas leituras do estado falham; a terceira passa
  const d = dispositivo(p, 'a16b', idb);
  await esp(1000); // as tentativas de leitura passam antes do primeiro envio
  await prepara(d);
  const srv = await srvDoc(p, 'sala00016b');
  confere('caso 16b (correção 9, T2): erro passageiro na leitura do estado: nenhum aviso de leitura, medida no servidor, fila do disco vazia, mesmo aparelho',
    cont(d, 'Não consegui ler') === 0 && !!srv && srv.i_parede_a.comp === 1900 && filaTam(d) === 0 && kvEstado(d).aparelho === est.aparelho,
    JSON.stringify(d.avisos) + ' ' + JSON.stringify(srv && srv.i_parede_a) + ' fila ' + filaTam(d));
}

// ---------- caso 18b (T7, correção 2): a legenda chega com t: 'foto' e sem foto ----------
async function caso18b(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala00018b', data: comodo('sala00018b', { nome: 'Varanda 2b', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a18b'); await prepara(d);
  d.r.offline = true;
  const tmp = await d.assets.upload(blobDe('foto-18b-texto', 'text/plain'));
  await d.db.doc('medicoes/sala00018b').update({ i_foto0018: { t: 'foto', foto: tmp.id, legenda: 'Recusada' } });
  d.r.offline = false;
  await sync(d); // a foto é recusada (415): o item sai da ficha
  // a legenda chega com t: 'foto' e sem foto, junto com uma medida
  await d.db.doc('medicoes/sala00018b').update({ i_foto0018: { t: 'foto', legenda: 'Nova legenda' }, i_parede_a: { t: 'parede', comp: 1800 } });
  await sync(d);
  const srv = await srvDoc(p, 'sala00018b');
  confere('caso 18b (T7, correção 2): foto recusada e legenda com t foto: a parede chega (1800) e o item da foto não volta',
    !!srv && srv.i_parede_a.comp === 1800 && srv.i_foto0018 === undefined, JSON.stringify(srv));
}

// ---------- caso 22 (T3, texto vazio) ----------
async function caso22(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000022', data: comodo('sala000022', { nome: 'Varanda 22', i_parede_a: { t: 'parede', comp: 1000 }, i_parede_b: { t: 'parede', comp: 2000, obs: 'canto' } }) });
  const d = dispositivo(p, 'a22'); await prepara(d);
  d.r.offline = true;
  const c = d.db.doc('medicoes/sala000022');
  await c.update({ i_parede_a: { t: 'parede', comp: 1000, obs: '' } });
  confere('caso 22 (T3): texto vazio que não muda nada (obs vazio, sem obs na cópia) não entra na fila', filaTam(d) === 0, 'fila ' + filaTam(d));
  await c.update({ i_parede_b: { t: 'parede', obs: '' } });
  const cp22 = d.copia.sala000022 || {};
  confere('caso 22 (T3): texto vazio que apaga o obs entra na fila, e a cópia perde o obs',
    filaTam(d) === 1 && cp22.i_parede_b !== undefined && !('obs' in cp22.i_parede_b) && cp22.i_parede_b.comp === 2000, JSON.stringify(cp22.i_parede_b) + ' fila ' + filaTam(d));
  d.r.offline = false;
  await sync(d);
  const srv22 = await srvDoc(p, 'sala000022');
  confere('caso 22 (T3): depois do sync, o servidor não tem obs e a cópia é igual ao servidor',
    !!srv22 && srv22.i_parede_b.obs === undefined && srv22.i_parede_b.comp === 2000 && iguais(d.copia.sala000022, srv22) && filaTam(d) === 0,
    JSON.stringify(srv22 && srv22.i_parede_b) + ' copia ' + JSON.stringify(d.copia.sala000022 && d.copia.sala000022.i_parede_b));
}

// ---------- caso 23 (T4, cômodo sem v) ----------
async function caso23(p) {
  const d = dispositivo(p, 'a23'); await prepara(d);
  d.r.offline = true;
  const c = d.db.doc('medicoes/sala000023');
  await c.set({ projetoId: 'pr1', nome: 'Sala', acabamento: { paredes: 'falta', piso: 'falta' } }); // cômodo criado sem rede, sem v
  await c.update({ nome: 'Sala', forma: 'quatro', ordem: 2, acabamento: { paredes: 'acabadas', piso: 'falta' } });
  const q23 = kvEstado(d).queue || [];
  const ult23 = q23[q23.length - 1];
  confere('caso 23 (T4): cômodo sem v: a 2ª gravação leva os quatro campos (nome, forma, ordem, acabamento)',
    q23.length === 2 && iguais(Object.keys(ult23.data).sort(), ['acabamento', 'forma', 'nome', 'ordem']) && iguais(ult23.data.acabamento, { paredes: 'acabadas', piso: 'falta' }),
    JSON.stringify(ult23 && ult23.data) + ' fila ' + q23.length);
  d.r.offline = false;
  await sync(d);
  d.r.offline = true;
  await c.update({ nome: 'Sala', ordem: 3 });
  const ult23b = ultimaFila(d);
  confere('caso 23 (T4): depois do sync, sem rede, update com nome e ordem igual leva só ordem',
    !!ult23b && iguais(Object.keys(ult23b.data).sort(), ['ordem']) && ult23b.data.ordem === 3, JSON.stringify(ult23b && ult23b.data));
  d.r.offline = false;
  await sync(d);
  const srv23 = await srvDoc(p, 'sala000023');
  confere('caso 23 (T4): no servidor, o cômodo tem os quatro campos e ordem 3',
    !!srv23 && srv23.ordem === 3 && srv23.forma === 'quatro' && srv23.acabamento.paredes === 'acabadas' && srv23.acabamento.piso === 'falta', JSON.stringify(srv23 && { ordem: srv23.ordem, forma: srv23.forma, acabamento: srv23.acabamento }));
}

// ---------- caso 24 (T5, /api/all sem medicoes) ----------
async function caso24(p) {
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000024', data: comodo('sala000024', { nome: 'Corredor 24', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const d = dispositivo(p, 'a24'); await prepara(d);
  d.r.semMedicoesNaAll = true; // a resposta do /api/all sai sem a coleção medicoes
  await d.db.doc('medicoes/sala000024').update({ i_parede_a: { t: 'parede', comp: 0 } }); // 422 no servidor
  await sync(d);
  confere('caso 24 (T5): medida recusada (422) com /api/all sem medicoes: o cômodo sai da cópia, rever e fila vazios',
    d.copia.sala000024 === undefined && Object.keys(kvEstado(d).rever || {}).length === 0 && filaTam(d) === 0 && cont(d, 'Medida não gravada') === 1,
    'copia ' + JSON.stringify(d.copia.sala000024) + ' rever ' + JSON.stringify(kvEstado(d).rever) + ' fila ' + filaTam(d) + ' avisos ' + JSON.stringify(d.avisos));
}

// ---------- caso 25 (T8, correções 3 e 4): sem leitura do disco, o 401 não apaga o que está guardado e o aviso aparece ----------
async function caso25(p) {
  const AVISO_SEMDISCO = 'não fica guardado neste aparelho';
  await rede(p, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: 'sala000025', data: comodo('sala000025', { nome: 'Lavanderia 25', i_parede_a: { t: 'parede', comp: 1000 } }) });
  const idb = idbMemoria();
  idb.stores.kv.set('estado', JSON.parse(JSON.stringify({ cache: { medicoes: { sala000025: await srvDoc(p, 'sala000025') } }, queue: [], recusados: [], seq: 0, recorte: '', aparelho: 'zz25zz25zz25zz25', rever: {} })));
  idb.leitura.kv = 1000; // a leitura do estado falha sempre: a tela não tem o disco nesta abertura
  const d = dispositivo(p, 'a25', idb);
  // sem tela neste teste: a janela de conexão que o 401 agenda não tem onde ser desenhada; a falha dela (promessa rejeitada) não derruba o processo
  const tmr25 = d.w.setTimeout;
  d.w.setTimeout = (fn, ms) => tmr25(() => { const x = fn(); if (x && typeof x.catch === 'function') x.catch(() => { }); }, ms);
  await esp(1500); // as 4 tentativas de leitura passam
  d.db = await d.w.claude.use('db');
  d.db.collection('medicoes').onSnapshot((s) => { const c = {}; s.docs.forEach((x) => { if (x.exists) c[x.id] = x.data(); }); d.copia = c; });
  const antes25 = JSON.stringify(idb.stores.kv.get('estado'));
  d.w.KlNet.agora(); await esp(400); // uma busca que dá certo: a cópia entra na memória
  const copiaOk25 = !!d.copia.sala000025;
  d.r.login401 = 1; // a nuvem pede login na próxima busca
  d.w.KlNet.agora(); await esp(400);
  confere('caso 25 (T8, correção 4): sem leitura do disco, o 401 com login não apaga o estado guardado',
    copiaOk25 && idb.stores.kv.has('estado') && JSON.stringify(idb.stores.kv.get('estado')) === antes25,
    'cópia antes do 401 ' + copiaOk25 + ' estado no disco ' + idb.stores.kv.has('estado'));
  d.r.offline = true;
  await d.db.doc('medicoes/sala000025').update({ i_parede_a: { t: 'parede', comp: 1500 } });
  await d.db.doc('medicoes/sala000025').update({ i_parede_a: { t: 'parede', comp: 1600 } });
  await esp(200);
  confere('caso 25 (T8, correção 3): medir sem leitura do disco mostra o aviso novo uma vez',
    cont(d, AVISO_SEMDISCO) === 1, JSON.stringify(d.avisos));
}

(async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-fila-med-'));
  pastas.push(dados);
  fs.mkdirSync(path.join(dados, 'fotos'), { recursive: true });
  const s = await liga(dados);
  const p = s.porta;
  try {
    const preparo = await rede(p, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'pr1', data: { nome: 'Projeto 1', status: 'producao', valor: 100 } });
    confere('preparo: projeto pr1 gravado no servidor', preparo.s === 200, preparo.t);
    const casos = [
      ['caso 1', caso1], ['caso 2', caso2], ['caso 3', caso3], ['caso 4', caso4], ['caso 5', caso5], ['caso 5c', caso5c], ['caso 6', caso6],
      ['caso 7', caso7], ['caso 8', caso8], ['caso 9', caso9], ['caso 10', caso10], ['caso 11', caso11], ['caso 12', caso12],
      ['caso 13', caso13], ['caso 14', caso14], ['caso 15', caso15],
      ['caso 14b', caso14b], ['caso 16', caso16], ['caso 17', caso17], ['caso 18', caso18], ['caso 19', caso19], ['caso 20', caso20], ['caso 21', caso21],
      ['caso 16b', caso16b], ['caso 18b', caso18b], ['caso 22', caso22], ['caso 23', caso23], ['caso 24', caso24], ['caso 25', caso25],
    ];
    for (const [nome, fn] of casos) {
      try { await fn(p, dados); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); }
    }
  } finally { await desliga(s); }
  for (const pasta of pastas) { try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' verificação(ões) falharam: ' + falhas.join('; ')); process.exit(1); }
  console.log('\nFila do aparelho: todas as verificações passaram (casos do contrato M2a2 e das correções).');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
