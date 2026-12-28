// Travas de senha e de chave gravadas em disco (travas.json) e cookie da sessão no https (__Host-kl_sessao).
// Reiniciar o servidor (inclusive com SIGKILL) não pode destravar quem estava travado.
// Uso: node tools/teste-travas.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const travas = require(path.join(PASTA, 'travas.js'));
const { cookies } = require(path.join(PASTA, 'acesso.js'));
const DOM = 'gestao.teste.com.br';
const MESTRA = 'chave-mestra-de-teste-com-mais-de-32-caracteres';
const SENHA_ADMIN = 'senha-forte-123';
const SENHA_MARIA = 'maria-senha-boa-1';
let porta = 20100 + Math.floor(Math.random() * 200);
const vivos = [];
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const agora = () => Date.now();
const temp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-travas-' + n + '-'));
const lerTravas = (dados) => fs.readFileSync(path.join(dados, 'travas.json'), 'utf8');
const cookieDe = (r) => String((r.h['set-cookie'] || [])[0] || '').split(';')[0];

after(() => { for (const p of vivos) { try { p.kill('SIGKILL'); } catch (e) { /* já saiu */ } } });

// ---------- servidor de verdade ----------
function pedido(p0, metodo, caminho, corpo, o) {
  o = o || {};
  return new Promise((ok, falha) => {
    const h = { host: o.host || DOM };
    if (o.cookie) h.cookie = o.cookie;
    if (o.chave) h['x-chave'] = o.chave;
    if (o.ip) h['x-real-ip'] = o.ip; // o Caddy escreve o X-Real-IP
    if (o.origin !== false) h.origin = 'https://' + DOM;
    h['x-forwarded-proto'] = o.proto || 'https';
    let b = null;
    if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const r = http.request({ host: '127.0.0.1', port: p0, method: metodo, path: caminho, headers: h }, (res) => {
      const partes = []; res.on('data', (d) => partes.push(d));
      res.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: res.statusCode, j, t, h: res.headers }); });
    });
    r.on('error', falha);
    r.end(b || undefined);
  });
}
async function liga(dados, extra) {
  const p0 = porta++;
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: MESTRA, KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: SENHA_ADMIN, KLISTOCCH_BACKUP_DESTINO: 'pasta',
    KLISTOCCH_BACKUP_DIR: path.join(dados, '..', path.basename(dados) + '-bk'), KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TRAVA_ESPERA_S: '3',
    KLISTOCCH_PORTA: String(p0),
  }, extra || {});
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  const s = { porta: p0, proc, log: () => log, saiu: () => saiu, dados };
  vivos.push(proc);
  for (let i = 0; i < 100; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor fechou: ' + log);
    try { const r = await pedido(p0, 'GET', '/api/saude'); if (r.s === 200) return s; } catch (e) { /* ainda ligando */ }
  }
  throw new Error('o servidor não ligou: ' + log);
}
function desliga(s, sinal) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill(sinal || 'SIGTERM'); });
}
// SIGKILL deixa a trava da pasta (servidor.trava) com a batida recente; no teste ela é tirada para não esperar 30 s
async function matar(s, dados) {
  await desliga(s, 'SIGKILL');
  fs.rmSync(path.join(dados, 'servidor.trava'), { force: true });
}
async function logaAdmin(P) {
  const r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN }, { ip: '192.0.2.1' });
  assert.strictEqual(r.s, 200, r.t);
  return cookieDe(r);
}

// ---------- unidade: travas.js ----------
function arquivoCom(conteudo) {
  const f = path.join(temp('uni'), 'travas.json');
  if (conteudo !== undefined) fs.writeFileSync(f, conteudo);
  return f;
}

test('mapa: o mesmo Map para o mesmo nome, já com o que estava no disco', () => {
  const f = arquivoCom(JSON.stringify({ v: 1, mapas: { ip: [['203.0.113.9', { n: 12, ini: agora() - 1000, ate: agora() + 60000 }]] } }));
  const t = travas.criar(f, { avisar: () => {} });
  const m = t.mapa('ip');
  assert.strictEqual(t.mapa('ip'), m);
  assert.strictEqual(m.get('203.0.113.9').n, 12);
  t.encerrar();
});

test('leitura descarta entrada malformada (chave que não é texto ou com mais de 200, n/ini/ate inválidos)', () => {
  const f = arquivoCom(JSON.stringify({ v: 1, mapas: { usuario: [
    ['maria', { n: 3, ini: agora(), ate: 0 }],
    [5, { n: 3, ini: agora(), ate: 0 }],
    ['x'.repeat(201), { n: 3, ini: agora(), ate: 0 }],
    ['negativo', { n: -1, ini: agora(), ate: 0 }],
    ['ate-texto', { n: 1, ini: agora(), ate: 'nunca' }],
    ['sem-valor', null],
    ['so-um-item'],
  ] } }));
  const m = travas.criar(f, { avisar: () => {} }).mapa('usuario');
  assert.deepStrictEqual([...m.keys()], ['maria']);
});

test('leitura tira o que já não vale (vencida há mais de 15 min) e mantém o que ainda conta', () => {
  const now = agora();
  const f = arquivoCom(JSON.stringify({ v: 1, mapas: { usuario: [
    ['velha', { n: 10, ini: now - 20 * 60000, ate: now - 5 * 60000 }],
    ['recente', { n: 10, ini: now - 60000, ate: now - 1000 }],
  ] } }));
  const m = travas.criar(f, { avisar: () => {} }).mapa('usuario');
  assert.deepStrictEqual([...m.keys()], ['recente']);
});

test('relógio andou para trás: início do futuro vira agora, e fim de 1 ano vira no máximo 15 min', () => {
  const now = agora();
  const f = arquivoCom(JSON.stringify({ v: 1, mapas: { usuario: [['maria', { n: 10, ini: now + 86400000, ate: now + 365 * 86400000 }]] } }));
  const e = travas.criar(f, { avisar: () => {} }).mapa('usuario').get('maria');
  assert.ok(e.ini <= agora(), 'início: ' + e.ini);
  assert.ok(e.ate > agora() && e.ate <= agora() + 15 * 60000, 'fim: ' + (e.ate - agora()));
});

test('janelaMs: sem ele o fim volta limitado a 15 min; com janelaMs de 60 min volta igual ao gravado', () => {
  const now = agora();
  const conteudo = JSON.stringify({ v: 1, mapas: { ip: [['203.0.113.50', { n: 60, ini: now - 30 * 60000, ate: now + 50 * 60000 }]] } });
  const padrao = travas.criar(arquivoCom(conteudo), { avisar: () => {} }).mapa('ip').get('203.0.113.50');
  assert.ok(padrao.ate > agora() && padrao.ate <= agora() + 15 * 60000, 'sem janelaMs, fim: ' + (padrao.ate - agora()));
  const sem = travas.criar(arquivoCom(conteudo), { avisar: () => {}, janelaMs: 60 * 60000 }).mapa('ip').get('203.0.113.50');
  assert.strictEqual(sem.ini, now - 30 * 60000);
  assert.strictEqual(sem.ate, now + 50 * 60000, 'com janelaMs de 60 min o fim deveria voltar igual ao gravado');
});

test('arquivo ilegível: começa vazio com aviso; arquivo ausente: vazio sem aviso', () => {
  const avisos = [];
  const ruim = arquivoCom('{estragado');
  assert.strictEqual(travas.criar(ruim, { avisar: (t) => avisos.push(t) }).mapa('ip').size, 0);
  assert.strictEqual(avisos.length, 1);
  const semAviso = [];
  const ausente = path.join(temp('ausente'), 'travas.json');
  assert.strictEqual(travas.criar(ausente, { avisar: (t) => semAviso.push(t) }).mapa('ip').size, 0);
  assert.strictEqual(semAviso.length, 0);
});

test('gravação: marcar(true) grava já; marcar(false) grava em 1 s; encerrar grava o que falta', async () => {
  const f = arquivoCom();
  const t = travas.criar(f, { avisar: () => {} });
  t.mapa('ip').set('198.51.100.1', { n: 10, ini: agora(), ate: agora() + 60000 });
  t.marcar(true);
  assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.1'));
  t.mapa('ip').set('198.51.100.2', { n: 1, ini: agora(), ate: 0 });
  t.marcar(false);
  assert.ok(!lerTravas(path.dirname(f)).includes('198.51.100.2'), 'não deveria ter gravado ainda');
  await esp(1200);
  assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.2'));
  t.mapa('ip').set('198.51.100.3', { n: 1, ini: agora(), ate: 0 });
  t.marcar(false);
  t.encerrar();
  assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.3'));
});

test('gravação: no máximo 5000 entradas por mapa, as mais novas', () => {
  const f = arquivoCom();
  const t = travas.criar(f, { avisar: () => {} });
  const m = t.mapa('ip');
  for (let i = 0; i < 5003; i++) m.set('10.0.' + Math.floor(i / 256) + '.' + (i % 256), { n: 1, ini: agora(), ate: 0 });
  t.marcar(true);
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(d.mapas.ip.length, 5000);
  assert.strictEqual(d.mapas.ip[0][0], '10.0.0.3'); // os três primeiros saíram
  t.encerrar();
});

test('marcar(true) em rajada: no máximo 2 gravações (a 1ª na hora e uma em 1 s), e depois de 1,3 s as 100 estão no disco', async () => {
  const f = arquivoCom();
  const t = travas.criar(f, { avisar: () => {} });
  const m = t.mapa('ip');
  const renomear = fs.renameSync;
  let gravacoes = 0;
  fs.renameSync = (...a) => { gravacoes++; return renomear(...a); };
  try {
    for (let i = 0; i < 100; i++) {
      m.set('203.0.113.' + i, { n: 10, ini: agora(), ate: agora() + 60000 });
      t.marcar(true);
    }
    assert.ok(gravacoes <= 2, 'gravações na rajada: ' + gravacoes);
    await esp(1300);
  } finally { fs.renameSync = renomear; }
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.strictEqual(d.mapas.ip.length, 100);
  t.encerrar();
});

test('gravação comum não atrasa a trava: marcar(false), 1,1 s depois marcar(true) grava já, sem espera', async () => {
  const f = arquivoCom();
  const t = travas.criar(f, { avisar: () => {} });
  const m = t.mapa('ip');
  m.set('198.51.100.20', { n: 1, ini: agora(), ate: 0 });
  t.marcar(false);
  await esp(1100); // a gravação comum já saiu
  assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.20'));
  m.set('198.51.100.21', { n: 10, ini: agora(), ate: agora() + 60000 });
  t.marcar(true);
  assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.21'), 'a trava esperou por causa da gravação comum');
  t.encerrar();
});

test('trava liberada com gravação comum pendente: grava já e cancela o timer comum (nenhuma gravação depois)', async () => {
  const f = arquivoCom();
  const t = travas.criar(f, { avisar: () => {} });
  const m = t.mapa('ip');
  m.set('198.51.100.30', { n: 10, ini: agora(), ate: agora() + 60000 });
  t.marcar(true); // primeira trava: na hora
  await esp(1100); // liberada de novo
  m.set('198.51.100.31', { n: 1, ini: agora(), ate: 0 });
  t.marcar(false); // timer comum pendente
  m.set('198.51.100.32', { n: 10, ini: agora(), ate: agora() + 60000 });
  const renomear = fs.renameSync;
  let gravacoes = 0;
  fs.renameSync = (...a) => { gravacoes++; return renomear(...a); };
  try {
    t.marcar(true); // liberada: grava já e cancela o timer comum
    assert.strictEqual(gravacoes, 1, 'a trava liberada não gravou na hora');
    assert.ok(lerTravas(path.dirname(f)).includes('198.51.100.32'));
    await esp(1200);
    assert.strictEqual(gravacoes, 1, 'o timer comum não foi cancelado');
  } finally { fs.renameSync = renomear; }
  t.encerrar();
});

// ---------- servidor: senha, chave, cookie ----------
test('10 senhas erradas travam a conta; depois de SIGKILL e religar, a senha certa ainda dá 429', async () => {
  const dados = temp('senha');
  let s = await liga(dados);
  const P = s.porta;
  const ck = await logaAdmin(P);
  let r = await pedido(P, 'POST', '/api/usuarios', { nome: 'Maria', usuario: 'maria', senha: SENHA_MARIA }, { cookie: ck });
  assert.strictEqual(r.s, 200, r.t);
  for (let i = 0; i < 10; i++) {
    const x = await pedido(P, 'POST', '/api/login', { usuario: 'maria', senha: 'errada-maria-' + i }, { ip: '192.0.2.' + (10 + i) });
    assert.strictEqual(x.s, 401, 'erro ' + i + ': ' + x.t);
  }
  r = await pedido(P, 'POST', '/api/login', { usuario: 'maria', senha: SENHA_MARIA }, { ip: '192.0.2.99' });
  assert.strictEqual(r.s, 429, 'antes do SIGKILL: ' + r.t);
  await matar(s, dados);
  s = await liga(dados);
  r = await pedido(s.porta, 'POST', '/api/login', { usuario: 'maria', senha: SENHA_MARIA }, { ip: '192.0.2.99' });
  assert.strictEqual(r.s, 429, 'depois de religar: ' + r.t);
  const txt = lerTravas(dados);
  assert.ok(!txt.includes('errada-maria-') && !txt.includes(SENHA_MARIA), 'travas.json guardou senha');
  assert.ok(txt.includes('maria'), 'o nome de usuário deveria estar no arquivo');
  await desliga(s);
});

test('10 chaves de celular erradas travam o endereço; depois de SIGKILL continua travado; outro endereço não', async () => {
  const dados = temp('chave');
  let s = await liga(dados);
  for (let i = 0; i < 10; i++) await pedido(s.porta, 'GET', '/api/all', undefined, { chave: 'chave-errada-' + i, ip: '198.51.100.7' });
  let r = await pedido(s.porta, 'GET', '/api/all', undefined, { chave: 'chave-errada-x', ip: '198.51.100.7' });
  assert.strictEqual(r.s, 429, 'antes do SIGKILL: ' + r.s);
  await matar(s, dados);
  s = await liga(dados);
  r = await pedido(s.porta, 'GET', '/api/all', undefined, { chave: 'chave-errada-y', ip: '198.51.100.7' });
  assert.strictEqual(r.s, 429, 'depois de religar: ' + r.s);
  r = await pedido(s.porta, 'GET', '/api/all', undefined, { chave: 'chave-errada-z', ip: '198.51.100.8' });
  assert.strictEqual(r.s, 401, 'outro endereço: ' + r.s);
  const txt = lerTravas(dados);
  assert.ok(!txt.includes('chave-errada-'), 'travas.json guardou a chave digitada');
  await desliga(s);
});

test('trava vencida no arquivo não segura; arquivo com lixo não impede de ligar e o login certo funciona', async () => {
  const dados = temp('vencida');
  const agoraMs = agora();
  fs.writeFileSync(path.join(dados, 'travas.json'), JSON.stringify({ v: 1, mapas: { usuario: [['felipe', { n: 10, ini: agoraMs - 20 * 60000, ate: agoraMs - 60000 }]] } }));
  let s = await liga(dados);
  let r = await pedido(s.porta, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN }, { ip: '192.0.2.1' });
  assert.strictEqual(r.s, 200, 'vencida: ' + r.t);
  await desliga(s);

  const lixo = temp('lixo');
  fs.writeFileSync(path.join(lixo, 'travas.json'), '{isto não é json');
  s = await liga(lixo);
  r = await pedido(s.porta, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN }, { ip: '192.0.2.1' });
  assert.strictEqual(r.s, 200, 'lixo: ' + r.t);
  assert.ok(/travas\.json/.test(s.log()), 'deveria avisar que o arquivo está ilegível');
  await desliga(s);
});

test('nome que não existe: 10 erros travam na memória (429 na 11ª) e o nome digitado não vai para o disco', async () => {
  const dados = temp('desconhecido');
  const s = await liga(dados);
  const P = s.porta;
  const digitado = 'minha-senha-secreta-9';
  for (let i = 0; i < 10; i++) {
    const x = await pedido(P, 'POST', '/api/login', { usuario: digitado, senha: 'qualquer-' + i }, { ip: '192.0.2.' + (120 + i) });
    assert.strictEqual(x.s, 401, 'erro ' + i + ': ' + x.t);
  }
  const r = await pedido(P, 'POST', '/api/login', { usuario: digitado, senha: 'qualquer-x' }, { ip: '192.0.2.200' });
  assert.strictEqual(r.s, 429, '11ª tentativa: ' + r.t);
  await esp(1500); // o endereço foi contado: a gravação comum acontece em 1 s
  const txt = fs.readFileSync(path.join(dados, 'travas.json'), 'utf8');
  assert.ok(txt.includes('192.0.2.120'), 'o endereço deveria estar no arquivo');
  assert.ok(!txt.includes(digitado), 'o nome digitado foi para o disco');
  await desliga(s);
});

test('no https o cookie é __Host-kl_sessao (Secure, Path=/, sem Domain); o nome antigo não vale no https; no http segue kl_sessao', async () => {
  const dados = temp('cookie');
  const s = await liga(dados);
  const P = s.porta;
  let r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN });
  const novo = String(r.h['set-cookie'][0]);
  assert.ok(novo.startsWith('__Host-kl_sessao='), novo);
  assert.match(novo, /; Secure/); assert.match(novo, /; Path=\//); assert.doesNotMatch(novo, /Domain=/);
  const token = novo.split(';')[0].split('=').slice(1).join('=');
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: '__Host-kl_sessao=' + token });
  assert.strictEqual(r.s, 200, 'com o nome novo: ' + r.s);
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: 'kl_sessao=' + token });
  assert.strictEqual(r.s, 401, 'o mesmo token com o nome antigo no https não pode valer: ' + r.s);

  r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN }, { proto: 'http' });
  assert.strictEqual(r.h['set-cookie'].length, 1, 'no http só um Set-Cookie');
  const velho = String(r.h['set-cookie'][0]);
  assert.ok(velho.startsWith('kl_sessao='), velho);
  assert.doesNotMatch(velho, /Secure/);
  const tokenHttp = velho.split(';')[0].split('=').slice(1).join('=');
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: 'kl_sessao=' + tokenHttp, proto: 'http' });
  assert.strictEqual(r.s, 200, 'no http com kl_sessao: ' + r.s);
  await desliga(s);
});

test('login e sair no https mandam a limpeza do kl_sessao antigo; depois do sair o token não vale', async () => {
  const dados = temp('sair');
  const s = await liga(dados);
  const P = s.porta;
  let r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: SENHA_ADMIN });
  const sc = r.h['set-cookie'];
  assert.strictEqual(sc.length, 2, 'login: ' + JSON.stringify(sc));
  assert.strictEqual(sc[1], 'kl_sessao=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0');
  const ck = sc[0].split(';')[0];
  r = await pedido(P, 'POST', '/api/sair', {}, { cookie: ck });
  assert.strictEqual(r.s, 200, r.t);
  const sc2 = r.h['set-cookie'];
  assert.strictEqual(sc2.length, 2, 'sair: ' + JSON.stringify(sc2));
  assert.ok(sc2[0].startsWith('__Host-kl_sessao=; ') && /Max-Age=0/.test(sc2[0]), sc2[0]);
  assert.strictEqual(sc2[1], 'kl_sessao=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0');
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ck });
  assert.strictEqual(r.s, 401, 'depois do sair: ' + r.s);
  await desliga(s);
});

test('admin redefine a senha de um usuário travado: ele entra com a nova senha na hora', async () => {
  const dados = temp('redefine');
  const s = await liga(dados);
  const P = s.porta;
  const ck = await logaAdmin(P);
  let r = await pedido(P, 'POST', '/api/usuarios', { nome: 'Maria', usuario: 'maria', senha: SENHA_MARIA }, { cookie: ck });
  assert.strictEqual(r.s, 200, r.t);
  for (let i = 0; i < 10; i++) {
    const x = await pedido(P, 'POST', '/api/login', { usuario: 'maria', senha: 'errada-maria-' + i }, { ip: '192.0.2.' + (150 + i) });
    assert.strictEqual(x.s, 401, 'erro ' + i + ': ' + x.t);
  }
  r = await pedido(P, 'POST', '/api/login', { usuario: 'maria', senha: SENHA_MARIA }, { ip: '192.0.2.160' });
  assert.strictEqual(r.s, 429, 'travada: ' + r.t);
  const nova = 'maria-nova-senha-2';
  r = await pedido(P, 'PATCH', '/api/usuarios/maria', { senha: nova }, { cookie: ck });
  assert.strictEqual(r.s, 200, r.t);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'maria', senha: nova }, { ip: '192.0.2.161' });
  assert.strictEqual(r.s, 200, 'com a senha nova: ' + r.t);
  await desliga(s);
});

test('cookie com espaço-sem-quebra (U+00A0) no nome não vale; espaço comum antes do nome continua valendo', async () => {
  const dados = temp('espaco');
  const s = await liga(dados);
  const P = s.porta;
  const ck = await logaAdmin(P);
  let r = await pedido(P, 'GET', '/api/all', undefined, { cookie: '\u00a0' + ck });
  assert.strictEqual(r.s, 401, 'nome com U+00A0: ' + r.s);
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ' ' + ck });
  assert.strictEqual(r.s, 200, 'espaço comum: ' + r.s);
  await desliga(s);
});

test('cookies(): apara só espaço e tab, e em tempo linear', () => {
  const r = cookies({ headers: { cookie: '\t a \t=\t 1 2 \t; b=2;\u00a0c=3; d=; =x; semigual' } });
  assert.deepStrictEqual(r, { 'a': '1 2', 'b': '2', '\u00a0c': '3', 'd': '', '': 'x' });
  const valor = 'x' + '\t'.repeat(200000) + 'y';
  const ini = performance.now();
  const longo = cookies({ headers: { cookie: 'a=' + valor } });
  const gasto = performance.now() - ini;
  assert.strictEqual(longo.a, valor);
  assert.ok(gasto < 1000, 'cookies() levou ' + gasto.toFixed(0) + ' ms com 200 mil tabs');
});
