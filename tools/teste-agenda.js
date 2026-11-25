// Compromissos manuais da agenda e tela de perfis (servidor): validação do compromisso, permissão agenda.editar,
// celular da obra sem a coleção, /api/perfis (criar, alterar, voltar ao padrão, excluir) e o efeito na hora.
// Liga o servidor de verdade (no computador e na nuvem).
// Uso: node tools/teste-agenda.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 19700 + Math.floor(Math.random() * 150);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-agenda-'));

// ---------- servidor no computador (sem login) ----------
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
    if (m) return { proc, porta: Number(m[1]), log: () => log, saiu: () => saiu };
  }
  throw new Error('o servidor não ligou: ' + log);
}
function desliga(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill('SIGTERM'); });
}
function pedido(s, metodo, caminho, corpo, h) {
  return new Promise((ok) => {
    const headers = Object.assign({ 'content-type': 'application/json' }, h || {});
    const rq = http.request({ host: '127.0.0.1', port: s.porta, path: caminho, method: metodo, headers }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    if (corpo !== undefined) rq.write(JSON.stringify(corpo));
    rq.end();
  });
}

async function testesLocal() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    const op = (o, h) => pedido(s, 'POST', '/api/op', o, h);
    await op({ op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Maria' } });
    await op({ op: 'set', coll: 'clientes', id: 'c2', data: { nome: 'João' } });
    await op({ op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', clienteId: 'c1', status: 'producao' } });
    let r = await op({ op: 'set', coll: 'compromissos', id: 'k1', data: { titulo: 'Medição', data: '2026-11-12', hora: '09:00', horaFim: '10:30', clienteId: 'c1', projetoId: 'p1', endereco: 'Rua A, 1', obs: 'levar trena' } });
    confere('compromisso completo é gravado', r.s === 200, r.t);
    r = await op({ op: 'set', coll: 'compromissos', id: 'k2', data: { titulo: 'Feriado', data: '2026-12-24', dias: 3 } });
    confere('compromisso de vários dias, sem hora e sem cliente, é gravado', r.s === 200, r.t);
    const casos = [
      ['sem título', { data: '2026-11-12' }],
      ['título só com espaços', { titulo: '   ', data: '2026-11-12' }],
      ['título com mais de 120 letras', { titulo: 'x'.repeat(121), data: '2026-11-12' }],
      ['sem data', { titulo: 'A' }],
      ['data que não existe (31/02)', { titulo: 'A', data: '2026-02-31' }],
      ['hora inválida', { titulo: 'A', data: '2026-11-12', hora: '25:00' }],
      ['fim antes do início', { titulo: 'A', data: '2026-11-12', hora: '10:00', horaFim: '09:00' }],
      ['fim sem início', { titulo: 'A', data: '2026-11-12', horaFim: '09:00' }],
      ['0 dias', { titulo: 'A', data: '2026-11-12', dias: 0 }],
      ['61 dias', { titulo: 'A', data: '2026-11-12', dias: 61 }],
      ['dias quebrados', { titulo: 'A', data: '2026-11-12', dias: 1.5 }],
      ['hora com vários dias', { titulo: 'A', data: '2026-11-12', hora: '08:00', dias: 2 }],
      ['cliente que não existe', { titulo: 'A', data: '2026-11-12', clienteId: 'zz' }],
      ['projeto que não existe', { titulo: 'A', data: '2026-11-12', projetoId: 'zz' }],
      ['projeto de outro cliente', { titulo: 'A', data: '2026-11-12', clienteId: 'c2', projetoId: 'p1' }],
      ['campo desconhecido', { titulo: 'A', data: '2026-11-12', status: 'producao' }],
      ['observação gigante', { titulo: 'A', data: '2026-11-12', obs: 'x'.repeat(2001) }],
    ];
    const ruins = [];
    for (const [nome, data] of casos) { const x = await op({ op: 'set', coll: 'compromissos', id: 'kx', data }); if (x.s !== 422) ruins.push(nome + ' → ' + x.s); }
    confere('compromisso inválido é recusado (422) com mensagem: ' + casos.length + ' casos', !ruins.length, ruins.join('; '));
    r = await op({ op: 'update', coll: 'compromissos', id: 'k1', data: { hora: '11:00' } });
    confere('alteração que deixa o compromisso inválido (fim antes do início) é recusada', r.s === 422, r.t);
    r = await op({ op: 'update', coll: 'compromissos', id: 'k1', data: { titulo: 'Medição da cozinha', hora: '08:00' } });
    confere('alteração válida é gravada', r.s === 200, r.t);
    r = await op({ op: 'update', coll: 'compromissos', id: 'nao-existe', data: { titulo: 'X' } });
    confere('alterar compromisso apagado devolve 404', r.s === 404, r.t);
    r = await op({ op: 'update', coll: 'compromissos', id: 'k1', data: { gcal: { cal: '', id: 'ev1', h: 'abc' } } });
    confere('guardar o evento do Google no compromisso', r.s === 200, r.t);
    let t = (await pedido(s, 'GET', '/api/all')).j;
    confere('/api/all traz os compromissos', t.cols.compromissos && t.cols.compromissos.k1 && t.cols.compromissos.k1.titulo === 'Medição da cozinha' && t.cols.compromissos.k1.gcal.id === 'ev1' && t.cols.compromissos.k2 && !t.cols.compromissos.kx, JSON.stringify(t.cols.compromissos));
    r = await op({ op: 'set', coll: 'compromissos', id: 'k3', data: { titulo: 'Com data de criação estranha', data: '2026-11-12', criadoEm: '<img src=x onerror=alert(1)>' } });
    confere('compromisso novo com data de criação que não é data é recusado', r.s === 422, r.t);
    r = await op({ op: 'update', coll: 'compromissos', id: 'k1', data: { gcal: { cal: '', id: 'ev1', h: 'abc', outro: 1 } } });
    confere('dados do Google com campo a mais são recusados', r.s === 422, r.t);
    r = await op({ op: 'update', coll: 'compromissos', id: 'k1', data: { gcal: { id: 'x'.repeat(201) } } });
    confere('id de evento do Google gigante é recusado', r.s === 422, r.t);
    // cliente excluído depois: o compromisso continua editável
    await op({ op: 'set', coll: 'clientes', id: 'c9', data: { nome: 'Some' } });
    await op({ op: 'set', coll: 'compromissos', id: 'k4', data: { titulo: 'Do cliente que sai', data: '2026-11-14', clienteId: 'c9' } });
    await op({ op: 'delete', coll: 'clientes', id: 'c9' });
    r = await op({ op: 'update', coll: 'compromissos', id: 'k4', data: { titulo: 'Ainda edito' } });
    confere('cliente excluído depois não trava a edição do compromisso', r.s === 200, r.t);
    r = await op({ op: 'delete', coll: 'compromissos', id: 'k2' });
    confere('compromisso é excluído', r.s === 200, r.t);
    await desliga(s);
    const s2 = await liga(dados);
    t = (await pedido(s2, 'GET', '/api/all')).j;
    confere('compromissos continuam lá depois de religar', t.cols.compromissos.k1 && !t.cols.compromissos.k2, JSON.stringify(t.cols.compromissos));
    await desliga(s2);
  } finally { if (s.saiu() === null) await desliga(s); }
}

// ---------- servidor na nuvem: permissão e perfis ----------
const DOM = 'gestao.teste.com.br';
async function ligaNuvem(dados) {
  const p0 = porta++;
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(p0),
  });
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  const s = { porta: p0, proc, log: () => log, saiu: () => saiu };
  for (let i = 0; i < 100; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await nv(s, 'GET', '/api/saude');
    if (r.s === 200) return s;
  }
  throw new Error('o servidor (nuvem) não ligou: ' + log);
}
function nv(s, metodo, caminho, corpo, cookie, extra) {
  return new Promise((ok) => {
    const h = Object.assign({ host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' }, extra || {});
    if (cookie) h.cookie = cookie;
    let b = null;
    if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: s.porta, method: metodo, path: caminho, headers: h }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  const c = String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return c;
}

async function testesNuvem() {
  const dados = novaPasta();
  const s = await ligaNuvem(dados);
  try {
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
    await nv(s, 'POST', '/api/usuarios', { nome: 'Bia', usuario: 'bia', senha: 'bia-senha-boa-1', perfil: 'financeiro' }, adm);
    const ana = await entra(s, 'ana', 'ana-senha-boa-1');
    const bia = await entra(s, 'bia', 'bia-senha-boa-1');
    const comp = (id, titulo) => ({ op: 'set', coll: 'compromissos', id, data: { titulo, data: '2026-11-13' } });

    let r = await nv(s, 'GET', '/api/perfis', undefined, ana);
    const pf = (L, id) => (L || []).find((p) => p.id === id) || {};
    confere('perfis prontos vêm com agenda.editar (Administrador, Financeiro e Escritório) e a lista de permissões traz grupo e nome',
      r.s === 200 && ['admin', 'financeiro', 'escritorio'].every((id) => pf(r.j.perfis, id).perms.includes('agenda.editar')) &&
      r.j.permissoes.some((x) => x.id === 'agenda.editar' && x.grupo === 'Agenda' && /compromissos/.test(x.nome)) && r.j.permissoes.length === 11, r.t);
    r = await nv(s, 'POST', '/api/op', comp('a1', 'Visita da Ana'), ana);
    confere('Escritório cria compromisso', r.s === 200, r.t);
    r = await nv(s, 'GET', '/api/all', undefined, adm);
    confere('compromisso criado na nuvem guarda quem criou', r.j.cols.compromissos.a1 && r.j.cols.compromissos.a1.criadoPor === 'ana', JSON.stringify(r.j.cols.compromissos));
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'compromissos', id: 'a0', data: { titulo: 'Forjado', data: '2026-11-13', criadoPor: 'felipe' } }, ana);
    await nv(s, 'POST', '/api/op', { op: 'update', coll: 'compromissos', id: 'a1', data: { criadoPor: 'felipe', criadoEm: '<b>x</b>' } }, ana);
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'compromissos', id: 'a1', data: { titulo: 'Visita da Ana', data: '2026-11-13' } }, ana);
    r = await nv(s, 'GET', '/api/all', undefined, adm);
    confere('quem criou e quando não podem ser trocados pela tela (set, update e set por cima)', r.j.cols.compromissos.a0.criadoPor === 'ana' && r.j.cols.compromissos.a1.criadoPor === 'ana' && r.j.cols.compromissos.a1.criadoEm === undefined, JSON.stringify(r.j.cols.compromissos));
    r = await nv(s, 'POST', '/api/op', comp('b1', 'Reunião da Bia'), bia);
    confere('Financeiro cria compromisso', r.s === 200, r.t);
    // celular da obra: não recebe nem grava compromissos
    const chave = (await nv(s, 'GET', '/api/info', undefined, adm)).j.chaveCampo;
    const cel = { 'x-chave': chave };
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao' } }, adm);
    r = await nv(s, 'GET', '/api/all', undefined, undefined, cel);
    confere('celular da obra não recebe os compromissos', r.s === 200 && Object.keys(r.j.cols.compromissos || {}).length === 0 && r.j.cols.projetos.p1, r.t);
    r = await nv(s, 'POST', '/api/op', comp('k9', 'Do celular'), undefined, cel);
    confere('celular da obra não grava compromisso', r.s === 403, r.t);

    // só o administrador grava perfis
    r = await nv(s, 'POST', '/api/perfis', { nome: 'Pirata', perms: ['fin.ver'] }, ana);
    confere('quem não é administrador não cria perfil (403)', r.s === 403, r.t);
    r = await nv(s, 'PATCH', '/api/perfis/escritorio', { perms: ['fin.ver', 'fin.pagar'] }, ana);
    confere('quem não é administrador não altera perfil (403)', r.s === 403, r.t);
    r = await nv(s, 'PATCH', '/api/perfis/admin', { perms: [] }, adm);
    confere('Administrador não muda', r.s === 409, r.t);
    r = await nv(s, 'POST', '/api/perfis', { nome: 'Montador', perms: ['agenda.editar', 'nao.existe'] }, adm);
    confere('permissão desconhecida é recusada', r.s === 422, r.t);
    r = await nv(s, 'POST', '/api/perfis', { nome: '  ', perms: [] }, adm);
    confere('perfil sem nome é recusado', r.s === 422, r.t);
    r = await nv(s, 'POST', '/api/perfis', { nome: 'escritório', perms: [] }, adm);
    confere('perfil com nome repetido é recusado', r.s === 409, r.t);
    r = await nv(s, 'POST', '/api/perfis', { nome: 'Montador de Obra', perms: ['agenda.editar', 'agenda.editar'] }, adm);
    const mont = pf(r.j && r.j.perfis, 'montador-de-obra');
    confere('administrador cria o perfil "Montador de Obra" (id do nome, sem repetir permissão)', r.s === 200 && mont.personalizado && JSON.stringify(mont.perms) === '["agenda.editar"]' && mont.usuarios === 0, r.t);
    r = await nv(s, 'POST', '/api/perfis', { nome: 'Montador-de obra!', perms: [] }, adm);
    confere('nome parecido ganha outro id', r.s === 200 && pf(r.j.perfis, 'montador-de-obra-2').nome === 'Montador-de obra!', r.t);
    const cfg = JSON.parse(fs.readFileSync(path.join(dados, 'config.json'), 'utf8'));
    confere('perfis gravados no config.json', Array.isArray(cfg.perfis) && cfg.perfis.some((p) => p.id === 'montador-de-obra'), JSON.stringify(cfg.perfis));

    await nv(s, 'POST', '/api/usuarios', { nome: 'Caio', usuario: 'caio', senha: 'caio-senha-boa-1', perfil: 'montador-de-obra' }, adm);
    const caio = await entra(s, 'caio', 'caio-senha-boa-1');
    r = await nv(s, 'POST', '/api/op', comp('c1', 'Montagem'), caio);
    confere('Montador cria compromisso', r.s === 200, r.t);
    r = await nv(s, 'GET', '/api/all', undefined, caio);
    confere('Montador não vê contas a pagar nem parcelas', r.s === 200 && !r.j.cols.contasPagar && r.j.cols.compromissos.c1, Object.keys((r.j && r.j.cols) || {}).join(','));
    r = await nv(s, 'POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'x1', data: { descricao: 'MDF', valor: 10 } }, caio);
    confere('Montador não lança conta a pagar', r.s === 403, r.t);
    r = await nv(s, 'DELETE', '/api/perfis/montador-de-obra', undefined, adm);
    confere('perfil em uso não é excluído', r.s === 409 && /Troque o perfil/.test(r.j.mensagem), r.t);
    r = await nv(s, 'GET', '/api/perfis', undefined, adm);
    confere('a lista conta os usuários de cada perfil', pf(r.j.perfis, 'montador-de-obra').usuarios === 1 && pf(r.j.perfis, 'admin').usuarios === 1, r.t);

    // tirar a permissão do Escritório vale na próxima ação, sem derrubar a sessão
    r = await nv(s, 'PATCH', '/api/perfis/escritorio', { perms: ['fin.receber'] }, adm);
    confere('administrador tira agenda.editar do Escritório', r.s === 200 && pf(r.j.perfis, 'escritorio').alterado && !pf(r.j.perfis, 'escritorio').perms.includes('agenda.editar'), r.t);
    r = await nv(s, 'POST', '/api/op', comp('a2', 'Outra visita'), ana);
    confere('Escritório sem a permissão: o servidor recusa o compromisso na hora (403)', r.s === 403 && /compromissos/.test(r.j.mensagem), r.t);
    r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'compromissos', id: 'a1', data: { titulo: 'Mudado' } }, ana);
    confere('Escritório sem a permissão não altera nem exclui', r.s === 403 && (await nv(s, 'POST', '/api/op', { op: 'delete', coll: 'compromissos', id: 'a1' }, ana)).s === 403, r.t);
    r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'compromissos', id: 'a1', data: { gcal: { id: 'ev9' } } }, ana);
    confere('sem a permissão ainda guarda o evento do Google (sincronização)', r.s === 200, r.t);
    r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'compromissos', id: 'a1', data: {} }, ana);
    confere('sem a permissão, alteração vazia é recusada', r.s === 403, r.t);
    r = await nv(s, 'GET', '/api/sessao', undefined, ana);
    confere('a sessão continua e mostra as permissões novas', r.s === 200 && JSON.stringify(r.j.perms) === '["fin.receber"]', r.t);
    r = await nv(s, 'GET', '/api/all', undefined, ana);
    confere('sem a permissão continua vendo os compromissos', r.s === 200 && r.j.cols.compromissos.a1, r.t);
    r = await nv(s, 'PATCH', '/api/perfis/escritorio', { nome: 'Atendimento' }, adm);
    confere('nome do perfil pronto pode mudar', r.s === 200 && pf(r.j.perfis, 'escritorio').nome === 'Atendimento', r.t);
    r = await nv(s, 'PATCH', '/api/perfis/escritorio', { padrao: true }, adm);
    const esc = pf(r.j && r.j.perfis, 'escritorio');
    confere('voltar ao padrão devolve nome e permissões do Escritório', r.s === 200 && esc.nome === 'Escritório' && !esc.alterado && esc.perms.includes('agenda.editar'), r.t);
    r = await nv(s, 'POST', '/api/op', comp('a3', 'De novo'), ana);
    confere('de volta ao padrão, o Escritório cria compromisso', r.s === 200, r.t);
    r = await nv(s, 'DELETE', '/api/perfis/financeiro', undefined, adm);
    confere('perfil pronto não é excluído', r.s === 409, r.t);
    r = await nv(s, 'DELETE', '/api/perfis/montador-de-obra-2', undefined, adm);
    confere('perfil personalizado sem usuário é excluído', r.s === 200 && !r.j.perfis.some((p) => p.id === 'montador-de-obra-2'), r.t);
    r = await nv(s, 'DELETE', '/api/perfis/montador-de-obra', undefined, ana);
    confere('quem não é administrador não exclui perfil', r.s === 403, r.t);
  } finally { await desliga(s); }
}

(async () => {
  await testesLocal();
  await testesNuvem();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nAgenda e perfis OK: compromissos validados, celular sem compromissos, permissão agenda.editar e tela de perfis no servidor.');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
