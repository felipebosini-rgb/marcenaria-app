// Novidades do SISTEMA (caixa ao entrar com melhorias e correções, uma vez por pessoa).
// Lista: a do repositório passa na conferência e a conferência pega os erros mais prováveis. Servidor na nuvem: cada
// login vê só as do seu papel, conta nova não recebe a história, "Entendi" grava e nunca volta para trás, o registro
// nunca vai para a tela nem se grava por /api/op; o celular do marceneiro recebe a lista do celular e guarda no aparelho
// (o servidor não grava nada). Computador do servidor: um registro só para o escritório.
// Uso: node tools/teste-novidades-sistema.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const NS = require('../servidor/novidades-sistema');

const RAIZ = path.join(__dirname, '..');
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const procs = [];

// ---------- 1) a lista ----------
function testesLista() {
  const real = require('../servidor/novidades-sistema-lista');
  let e = null; try { NS.conferir(real); } catch (x) { e = x; }
  confere('a lista do repositório passa na conferência', !e && real.length > 0, e && e.message);
  confere('a lista não tem termos técnicos (PR, arquivo, servidor, GitHub)', real.every((x) => !/PR\s*#|\.js\b|servidor|github/i.test(x.titulo + ' ' + x.texto)));
  const base = { id: 1, data: '2026-11-29', para: 'todos', titulo: 'T', texto: 'x' };
  const recusa = (l, msg) => { let er = null; try { NS.conferir(l); } catch (x) { er = x; } confere(msg, !!er); };
  recusa([base, Object.assign({}, base)], 'id repetido é recusado');
  recusa([Object.assign({}, base, { id: 2 }), base], 'id fora de ordem é recusado');
  recusa([Object.assign({}, base, { data: '29/11/2026' })], 'data fora do formato é recusada');
  recusa([Object.assign({}, base, { data: '2026-11-31' })], 'dia que não existe (31 de novembro) é recusado');
  recusa([Object.assign({}, base, { data: '2026-12-05' }), Object.assign({}, base, { id: 2, data: '2026-12-03' })], 'data anterior à da novidade de cima é recusada');
  recusa([Object.assign({}, base, { para: 'casal' })], '"para" desconhecido é recusado');
  recusa([Object.assign({}, base, { texto: 'a'.repeat(NS.MAX_TEXTO + 1) })], 'texto longo demais é recusado');
  recusa([Object.assign({}, base, { titulo: '' })], 'título vazio é recusado');
  confere('duas novidades no mesmo dia passam', NS.conferir([base, Object.assign({}, base, { id: 2 })]).length === 2);
  // papéis
  const l = [
    { id: 1, data: '2026-11-28', para: 'todos', titulo: 'a', texto: 'a' },
    { id: 2, data: '2026-11-29', para: 'escritorio', titulo: 'b', texto: 'b' },
    { id: 3, data: '2026-11-29', para: 'admin', titulo: 'c', texto: 'c' },
    { id: 4, data: '2026-11-30', para: 'campo', titulo: 'd', texto: 'd' },
  ];
  const ns = NS.criar({ lista: l, cols: () => ({ novidadesVistas: {} }) });
  const ids = (q, p, c) => ns.paraQuem(q, p, c).map((x) => x.id).join();
  confere('administrador vê todos, escritório e admin (mais nova primeiro)', ids('a', 'admin') === '3,2,1', ids('a', 'admin'));
  confere('escritório vê todos e escritório', ids('e', 'escritorio') === '2,1', ids('e', 'escritorio'));
  confere('celular vê todos e campo', ids('', 'campo') === '4,1', ids('', 'campo'));
  // conta criada às 22h30 de Brasília (já é o dia seguinte em UTC): vê a novidade daquele dia, não as de antes
  confere('conta criada à noite em Brasília vê as do próprio dia', ids('n', 'admin', '2026-11-30T01:30:00.000Z') === '3,2', ids('n', 'admin', '2026-11-30T01:30:00.000Z'));
  confere('"Entendi" não passa do último id nem aceita lixo', ns.opsVistas('a', 99)[0].data.ate === 4 && ns.opsVistas('a', 'x')[0].data.ate === 0);
  const ns3 = NS.criar({ lista: l, cols: () => ({ novidadesVistas: { ana: { ate: 3, em: '2026-11-29T10:00:00.000Z' } } }) });
  confere('conta apagada e criada de novo com o mesmo nome não herda o registro antigo', ns3.paraQuem('ana', 'admin', '2026-11-29T15:00:00.000Z').map((x) => x.id).join() === '3,2' && ns3.paraQuem('ana', 'admin', '2026-11-20T15:00:00.000Z').length === 0);
  const ns2 = NS.criar({ lista: l, cols: () => ({ novidadesVistas: { a: { ate: 3 }, saiu: { ate: 1 }, _computador: { ate: 1 } } }) });
  confere('"Entendi" nunca volta para trás', ns2.opsVistas('a', 2).length === 0);
  const o = ns2.opsVistas('a', 4, (u) => u === 'a');
  confere('"Entendi" tira o registro de quem já não tem conta (e nunca o do computador)', o.some((x) => x.op === 'delete' && x.id === 'saiu') && !o.some((x) => x.id === '_computador' && x.op === 'delete') && o.some((x) => x.op === 'set' && x.id === 'a' && x.data.ate === 4), JSON.stringify(o));
}

// ---------- servidor ----------
const LISTA_TESTE = [
  { id: 1, data: '2000-01-01', para: 'todos', titulo: 'Antiga', texto: 'De antes de qualquer conta existir.' },
  { id: 2, data: '2999-12-30', para: 'admin', titulo: 'Só do administrador', texto: 'x' },
  { id: 3, data: '2999-12-30', para: 'escritorio', titulo: 'Do escritório', texto: 'x' },
  { id: 4, data: '2999-12-30', para: 'campo', titulo: 'Do celular', texto: 'x' },
  { id: 5, data: '2999-12-31', para: 'todos', titulo: 'Para todos', texto: 'x' },
];
function pedido(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    const b = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
    if (b) { h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}
async function liga(env, saude, headers) {
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1' }, env) });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  for (let i = 0; i < 100; i++) {
    await esp(100);
    const r = await pedido(env.porta, 'GET', saude, undefined, headers);
    if (r.s === 200) return () => log;
  }
  throw new Error('o servidor não ligou: ' + log);
}
const ids = (r) => ((r.j && r.j.novidades) || []).map((x) => x.id).join();

async function testesNuvem(lista) {
  const DOM = 'gestao.teste.com.br';
  const BASE = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  const porta = 19400 + Math.floor(Math.random() * 100);
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-'));
  const env = {
    porta, KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_ADMIN_NOME: 'Felipe Baptista', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(porta),
    KLISTOCCH_NOVIDADES: lista,
  };
  await liga(env, '/api/saude', BASE);
  const nv = (m, c, corpo, cookie) => pedido(porta, m, c, corpo, Object.assign({}, BASE, cookie ? { cookie } : {}));
  async function entra(u, s) { const r = await nv('POST', '/api/login', { usuario: u, senha: s }); if (r.s !== 200) throw new Error('não entrou ' + u + ': ' + r.t); return String((r.h['set-cookie'] || [''])[0]).split(';')[0]; }
  let r = await nv('GET', '/api/novidades-sistema');
  confere('nuvem: sem login, 401', r.s === 401, r.s);
  const adm = await entra('felipe', 'senha-forte-123');
  r = await nv('GET', '/api/novidades-sistema', undefined, adm);
  confere('nuvem: administrador vê as dele desde a criação da conta, mais nova primeiro, com o primeiro nome', r.s === 200 && ids(r) === '5,3,2' && r.j.nome === 'Felipe' && r.j.noAparelho === false, r.t);
  await nv('POST', '/api/usuarios', { nome: 'Ana Lima', usuario: 'ana', senha: 'ana-senha-boa-1', perfil: 'escritorio' }, adm);
  const ana = await entra('ana', 'ana-senha-boa-1');
  r = await nv('GET', '/api/novidades-sistema', undefined, ana);
  confere('nuvem: escritório não vê as só do administrador nem as do celular', ids(r) === '5,3', r.t);
  r = await nv('POST', '/api/novidades-sistema/vistas', { ate: 3 }, ana);
  confere('nuvem: "Entendi" grava e devolve o que falta', r.s === 200 && ids(r) === '5', r.t);
  r = await nv('POST', '/api/novidades-sistema/vistas', { ate: 1 }, ana);
  confere('nuvem: "Entendi" com id menor não volta para trás', ids(r) === '5', r.t);
  r = await nv('GET', '/api/novidades-sistema', undefined, adm);
  confere('nuvem: o "Entendi" da Ana não mexe no do administrador', ids(r) === '5,3,2', r.t);
  r = await nv('POST', '/api/novidades-sistema/vistas', { ate: 999 }, adm);
  confere('nuvem: "Entendi" do administrador até o último', ids(r) === '', r.t);
  r = await nv('GET', '/api/all', undefined, adm);
  confere('nuvem: o registro de quem viu nunca vai para a tela', r.s === 200 && !r.j.cols.novidadesVistas, Object.keys((r.j && r.j.cols) || {}).join());
  r = await nv('POST', '/api/op', { op: 'set', coll: 'novidadesVistas', id: 'ana', data: { ate: 0 } }, adm);
  confere('nuvem: o registro não se grava por /api/op', r.s === 403, r.t);
  r = await nv('GET', '/api/novidades-sistema', undefined, ana);
  confere('nuvem: e continua valendo', ids(r) === '5', r.t);
  // celular do marceneiro (entra pela chave do campo)
  const chaveCampo = ((await nv('GET', '/api/info', undefined, adm)).j || {}).chaveCampo;
  r = await pedido(porta, 'GET', '/api/novidades-sistema', undefined, Object.assign({}, BASE, { 'x-chave': chaveCampo }));
  confere('celular: recebe a lista do celular inteira, para o aparelho filtrar', r.s === 200 && ids(r) === '5,4,1' && r.j.noAparelho === true && r.j.nome === '', r.t);
  r = await pedido(porta, 'POST', '/api/novidades-sistema/vistas', { ate: 5 }, Object.assign({}, BASE, { 'x-chave': chaveCampo }));
  r = await pedido(porta, 'GET', '/api/novidades-sistema', undefined, Object.assign({}, BASE, { 'x-chave': chaveCampo }));
  confere('celular: o servidor não grava nada pelo aparelho', ids(r) === '5,4,1', r.t);
  r = await pedido(porta, 'GET', '/api/novidades-sistema', undefined, Object.assign({}, BASE, { 'x-chave': '000000000000' }));
  confere('celular com chave errada: 401', r.s === 401, r.s);
  // a Ana sai; no próximo "Entendi" o registro dela some
  await nv('DELETE', '/api/usuarios/ana', undefined, adm);
  await nv('POST', '/api/novidades-sistema/vistas', { ate: 5 }, adm);
  await esp(1500);
  let db = null; try { db = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8')); } catch (e) { db = null; }
  confere('nuvem: registro guardado no banco e o de quem saiu foi tirado', db && db.cols.novidadesVistas && db.cols.novidadesVistas.felipe && db.cols.novidadesVistas.felipe.ate === 5 && !db.cols.novidadesVistas.ana, db && JSON.stringify(db.cols.novidadesVistas));
}

async function testesComputador(lista) {
  const porta = 19500 + Math.floor(Math.random() * 100);
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-pc-'));
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta, chave: '123456', chaveCampo: '654321' }));
  await liga({ porta, KLISTOCCH_DADOS: dados, KLISTOCCH_NOVIDADES: lista }, '/api/ping');
  let r = await pedido(porta, 'GET', '/api/novidades-sistema');
  confere('computador: vê tudo do escritório e do administrador, sem nome', r.s === 200 && ids(r) === '5,3,2,1' && r.j.nome === '' && r.j.noAparelho === false, r.t);
  r = await pedido(porta, 'POST', '/api/novidades-sistema/vistas', { ate: 5 }, { 'x-chave': '123456' });
  confere('computador: "Entendi" de outro PC com a chave vale para o escritório', r.s === 200 && ids(r) === '', r.t);
  r = await pedido(porta, 'GET', '/api/novidades-sistema');
  confere('computador: e o do servidor também já viu', ids(r) === '', r.t);
}

(async () => {
  try {
    testesLista();
    const lista = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-lista-')), 'lista.json');
    fs.writeFileSync(lista, JSON.stringify(LISTA_TESTE));
    await testesNuvem(lista);
    await testesComputador(lista);
  } catch (e) { confere('sem erro inesperado', false, e.stack || e); }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  console.log(falhas.length ? '\n' + falhas.length + ' conferência(s) falharam.' : '\nTodas as conferências passaram.');
  process.exit(falhas.length ? 1 : 0);
})();
