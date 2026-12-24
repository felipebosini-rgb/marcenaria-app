// Fotos do projeto excluído (card do Felipe de 24/12/2026, 01:01 UTC: "Corrigir"). Ao apagar um projeto (ou o cliente,
// que apaga os projetos um a um), o servidor manda as fotos dele para a lixeira (fotos/lixeira, somem depois de 30 dias),
// no mesmo /api/op que a tela usa. Servidor ligado de verdade, em pasta temporária. Saída ok/FALHOU, código 1 com falha.
// Uso: node tools/teste-fotos-projeto-excluido.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 20700 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-fotos-')); pastas.push(p); return p; };
async function roda(nome, fn) { try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); } }

// ---------- pedido HTTP e servidor ligado (como em teste-custo-previsto-servidor.js) ----------
function rede(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; if (!h['content-type']) h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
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
const pedido = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h);
async function liga(dados, extra) {
  const p0 = porta++;
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222' }));
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }, extra || {}) });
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

// ---------- dados do teste ----------
// chave de operação no formato que a tela manda (op + 24 hexadecimais)
const CH = (n) => 'op' + n.toString(16).padStart(24, '0');
const emFotos = (d, nome) => fs.existsSync(path.join(d, 'fotos', nome));
const naLixeira = (d, nome) => fs.existsSync(path.join(d, 'fotos', 'lixeira', nome));
const textoLixeira = (d, nome) => { try { return fs.readFileSync(path.join(d, 'fotos', 'lixeira', nome)).toString('utf8'); } catch (e) { return null; } };
// devolve a foto da lixeira para fotos/ (só para o teste repetir a exclusão com a foto de volta no lugar)
const devolve = (d, nome) => fs.renameSync(path.join(d, 'fotos', 'lixeira', nome), path.join(d, 'fotos', nome));
// foto de verdade: a rota /api/foto guarda o arquivo e devolve o nome (16 hex + extensão)
async function foto(s, texto) {
  const r = await pedido(s, 'POST', '/api/foto', Buffer.from(texto), { 'content-type': 'image/jpeg' });
  if (r.s !== 200 || !r.j || !r.j.id) throw new Error('foto: ' + r.t);
  return r.j.id;
}
const op = (s, corpo, chave) => pedido(s, 'POST', '/api/op', corpo, chave ? { 'x-op': chave } : undefined);
async function todos(s) { return (await pedido(s, 'GET', '/api/all')).j; }
async function projetoExiste(s, id) { return !!((await todos(s)).cols.projetos || {})[id]; }
// projeto novo com as fotos (fotosAdd é o caminho da tela, como em mesclarFotos)
async function criaProjeto(s, id, fotos, extra) {
  const r = await op(s, { op: 'set', coll: 'projetos', id, data: Object.assign({ nome: id, status: 'producao', valor: 100, fotosAdd: fotos }, extra || {}) });
  if (r.s !== 200) throw new Error('projeto ' + id + ': ' + r.t);
}

// ---------- fluxo normal (sem falha) ----------
async function testesFluxo() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    // 1) o defeito: projeto com duas fotos, excluído num /api/op só (a tela não pede foto por foto)
    const a1 = await foto(s, 'foto-a1');
    const a2 = await foto(s, 'foto-a2');
    await criaProjeto(s, 'p1', [a1, a2]);
    let r = await op(s, { op: 'delete', coll: 'projetos', id: 'p1' }, CH(1));
    confere('projeto com 2 fotos excluído pelo /api/op: 200, as 2 saem de fotos/ e vão para fotos/lixeira com o mesmo conteúdo',
      r.s === 200 && !emFotos(dados, a1) && !emFotos(dados, a2) && naLixeira(dados, a1) && naLixeira(dados, a2) &&
      textoLixeira(dados, a1) === 'foto-a1' && textoLixeira(dados, a2) === 'foto-a2' && !(await projetoExiste(s, 'p1')), r.t);

    // 1b) foto enviada por /api/foto e ainda não ligada a projeto nenhum: excluir um projeto não a toca
    const solta = await foto(s, 'foto-solta');
    const p12f = await foto(s, 'foto-p12');
    await criaProjeto(s, 'p12', [p12f]);
    r = await op(s, { op: 'delete', coll: 'projetos', id: 'p12' }, CH(10));
    confere('foto enviada e ainda não ligada a projeto: continua em fotos/ depois de excluir um projeto (a do projeto vai para a lixeira)',
      r.s === 200 && emFotos(dados, solta) && !naLixeira(dados, solta) && naLixeira(dados, p12f) && !(await projetoExiste(s, 'p12')), r.t);

    // 2) foto que outro projeto ainda usa: fica onde está; a que só era do projeto excluído vai para a lixeira
    const b1 = await foto(s, 'foto-b1');
    const comum = await foto(s, 'foto-comum');
    await criaProjeto(s, 'p2', [b1, comum]);
    await criaProjeto(s, 'p3', [comum]);
    r = await op(s, { op: 'delete', coll: 'projetos', id: 'p2' }, CH(2));
    confere('foto usada também por outro projeto fica em fotos/; a que só era do projeto excluído vai para a lixeira',
      r.s === 200 && naLixeira(dados, b1) && emFotos(dados, comum) && !naLixeira(dados, comum) && (await projetoExiste(s, 'p3')), r.t);

    // 3) nome fora do formato de foto na lista: ignorado; nada fora da pasta de fotos é tocado
    const c1 = await foto(s, 'foto-c1');
    const sentinela = path.join(dados, 'x');
    fs.writeFileSync(sentinela, 'sentinela');
    await op(s, { op: 'set', coll: 'projetos', id: 'p4', data: { nome: 'p4', status: 'producao', valor: 100, fotos: ['../x', 'x.txt', '/etc/passwd', c1, c1, 42, null] } });
    r = await op(s, { op: 'delete', coll: 'projetos', id: 'p4' }, CH(3));
    confere('nome estranho na lista (../x): ignorado, a foto válida vai para a lixeira uma vez, o arquivo fora de fotos/ fica intacto',
      r.s === 200 && naLixeira(dados, c1) && textoLixeira(dados, c1) === 'foto-c1' && fs.existsSync(sentinela) &&
      fs.readFileSync(sentinela, 'utf8') === 'sentinela' && !fs.existsSync(path.join(dados, 'fotos', 'lixeira', 'x')), r.t);

    // 4) "fotos" que não é lista (projeto torto no banco): não derruba a exclusão nem a dos outros
    await op(s, { op: 'set', coll: 'projetos', id: 'p5', data: { nome: 'p5', status: 'producao', valor: 100, fotos: 'abc.jpg' } });
    await op(s, { op: 'set', coll: 'projetos', id: 'p6', data: { nome: 'p6', status: 'producao', valor: 100, fotos: { x: 1 } } });
    const g1 = await foto(s, 'foto-g1');
    await criaProjeto(s, 'p7', [g1]);
    const r5 = await op(s, { op: 'delete', coll: 'projetos', id: 'p5' }, CH(4));
    r = await op(s, { op: 'delete', coll: 'projetos', id: 'p7' }, CH(5));
    const ping = await pedido(s, 'GET', '/api/ping');
    confere('fotos que não é lista: exclusões 200, a foto do p7 vai para a lixeira, servidor segue de pé',
      r5.s === 200 && r.s === 200 && naLixeira(dados, g1) && !(await projetoExiste(s, 'p5')) && ping.s === 200, r5.t + r.t);
    const r0 = await op(s, { op: 'set', coll: 'projetos', id: 'p11', data: { nome: 'p11', status: 'producao', valor: 100 } });
    const r11 = await op(s, { op: 'delete', coll: 'projetos', id: 'p11' }, CH(16));
    confere('projeto sem nenhuma foto: exclui com 200 e não mexe na lixeira', r0.s === 200 && r11.s === 200 && !(await projetoExiste(s, 'p11')), r11.t);

    // 5) excluir o cliente: a tela apaga cada projeto dele (cada um com o seu /api/op) e depois o cliente
    await op(s, { op: 'set', coll: 'clientes', id: 'cli1', data: { nome: 'Cliente de teste' } });
    const d1 = await foto(s, 'foto-d1');
    const d2 = await foto(s, 'foto-d2');
    await criaProjeto(s, 'p8', [d1], { clienteId: 'cli1' });
    await criaProjeto(s, 'p9', [d2], { clienteId: 'cli1' });
    const rc = [
      await op(s, { op: 'delete', coll: 'projetos', id: 'p8' }, CH(6)),
      await op(s, { op: 'delete', coll: 'projetos', id: 'p9' }, CH(7)),
      await op(s, { op: 'delete', coll: 'clientes', id: 'cli1' }, CH(8)),
    ];
    confere('excluir cliente com 2 projetos: 200 nas três exclusões, as fotos dos dois projetos na lixeira',
      rc.every((x) => x.s === 200) && naLixeira(dados, d1) && naLixeira(dados, d2) && !emFotos(dados, d1) && !emFotos(dados, d2), rc.map((x) => x.t).join(' '));

    // 6) a mesma chave duas vezes: a segunda devolve a resposta guardada, sem erro e sem mexer de novo nas fotos
    const e1 = await foto(s, 'foto-e1');
    await criaProjeto(s, 'p10', [e1]);
    const k1 = await op(s, { op: 'delete', coll: 'projetos', id: 'p10' }, CH(9));
    const k1Lixeira = naLixeira(dados, e1) && textoLixeira(dados, e1) === 'foto-e1';
    // devolve a foto a fotos/ e repete o mesmo pedido com a mesma chave: a repetição não pode mandá-la de novo para a lixeira
    devolve(dados, e1);
    const k2 = await op(s, { op: 'delete', coll: 'projetos', id: 'p10' }, CH(9));
    confere('mesma chave de exclusão duas vezes: 200 nos dois, o segundo marcado como repetido; a foto vai para a lixeira na primeira e, devolvida a fotos/, fica lá na repetição',
      k1.s === 200 && k2.s === 200 && k2.h['x-op-repetida'] === '1' && k1Lixeira && emFotos(dados, e1) && !naLixeira(dados, e1), k1.t + k2.t);
  } finally { await desliga(s); }
}

// ---------- falha ao gravar (gancho de teste do diário): nenhuma foto sai do lugar ----------
async function testesFalhaGravar() {
  const dados = novaPasta();
  const s = await liga(dados, { KLISTOCCH_TESTE_DIARIO: '1' });
  try {
    const f = await foto(s, 'foto-f1');
    await criaProjeto(s, 'p1', [f]);
    const flag = path.join(dados, 'teste-falha-diario');
    fs.writeFileSync(flag, '1');
    const r = await op(s, { op: 'delete', coll: 'projetos', id: 'p1' }, CH(1));
    fs.unlinkSync(flag);
    confere('falha ao gravar: 503 ou 507 gravacao, a foto continua em fotos/, o projeto continua',
      (r.s === 503 || r.s === 507) && !!r.j && r.j.erro === 'gravacao' && emFotos(dados, f) && !naLixeira(dados, f) && (await projetoExiste(s, 'p1')), r.t);
    const de = await op(s, { op: 'delete', coll: 'projetos', id: 'p1' }, CH(1));
    confere('a mesma chave depois da falha: 200, sem X-Op-Repetida, foto na lixeira', de.s === 200 && de.h['x-op-repetida'] === undefined && naLixeira(dados, f) && !emFotos(dados, f), de.t);
  } finally { await desliga(s); }
}

(async () => {
  await roda('fotos do projeto excluído', testesFluxo);
  await roda('falha ao gravar', testesFalhaGravar);
  for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nFotos do projeto excluído OK: lixeira no /api/op, foto solta, foto compartilhada, nome estranho, lista torta, cliente, chave repetida e falha ao gravar.');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
