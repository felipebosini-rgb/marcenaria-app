// Testes de proteção dos dados: boletos, fotos, celular, backup, arquivos danificados e a fila do app.
// Liga o servidor de verdade (com um Asaas simulado) e roda a camada do app (web/shim.js) num navegador mínimo.
// Uso: node tools/teste-dados.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 19300 + Math.floor(Math.random() * 300);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + detalhe));
  if (!ok) falhas.push(nome);
}

// ---------- Asaas simulado ----------
function asaasFalso(atraso) {
  const st = { posts: 0, pagamentos: {}, atraso: atraso || 0 };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => setTimeout(() => {
      const u = new URL(req.url, 'http://x');
      res.setHeader('content-type', 'application/json');
      if (u.pathname === '/customers' && req.method === 'GET') return res.end(JSON.stringify({ data: [] }));
      if (u.pathname === '/customers' && req.method === 'POST') return res.end(JSON.stringify({ id: 'cus_1' }));
      if (u.pathname === '/payments' && req.method === 'GET') {
        const ref = u.searchParams.get('externalReference');
        return res.end(JSON.stringify({ data: Object.values(st.pagamentos).filter((p) => p.externalReference === ref) }));
      }
      if (u.pathname === '/payments' && req.method === 'POST') {
        st.posts++; const j = JSON.parse(b); const id = 'pay_' + st.posts;
        st.pagamentos[id] = { id, status: 'PENDING', externalReference: j.externalReference, bankSlipUrl: 'http://boleto/' + id };
        return res.end(JSON.stringify(st.pagamentos[id]));
      }
      const m = u.pathname.match(/^\/payments\/(.+)$/);
      if (m && st.pagamentos[m[1]]) return res.end(JSON.stringify(st.pagamentos[m[1]]));
      res.statusCode = 404; res.end('{}');
    }, st.atraso));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, st, url: 'http://127.0.0.1:' + srv.address().port })));
}

// ---------- servidor Klistocch ----------
async function liga(dados, env, esperaFalhar) {
  const p0 = porta++;
  const cfgArq = path.join(dados, 'config.json');
  if (!fs.existsSync(cfgArq)) fs.writeFileSync(cfgArq, JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222', asaas: { apiKey: 'k' } }));
  else { try { const c = JSON.parse(fs.readFileSync(cfgArq, 'utf8')); c.porta = p0; fs.writeFileSync(cfgArq, JSON.stringify(c)); } catch (e) { /* arquivo estragado de propósito */ } }
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }, env || {}) });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 60; i++) {
    await esp(100);
    if (saiu !== null) { if (esperaFalhar) return { saiu, log }; throw new Error('o servidor fechou: ' + log); }
    const m = /localhost:(\d+)/.exec(log);
    if (m) return { proc, porta: Number(m[1]), log: () => log };
  }
  throw new Error('o servidor não ligou: ' + log);
}
const ipRede = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
function pedido(s, metodo, caminho, corpo, h, celular) {
  return new Promise((ok) => {
    const host = celular ? ipRede.address : '127.0.0.1';
    const headers = Object.assign({ 'content-type': 'application/json' }, celular ? { 'x-chave': '222222', host: host + ':' + s.porta } : {}, h || {});
    const rq = http.request({ host, port: s.porta, path: caminho, method: metodo, headers }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    if (corpo !== undefined) rq.write(Buffer.isBuffer(corpo) || typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
    rq.end();
  });
}
const celular = (s, m, c, corpo, h) => pedido(s, m, c, corpo, h, true);
const novaPasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-teste-'));
async function desliga(s) { await pedido(s, 'POST', '/api/desligar'); await esp(250); try { s.proc.kill(); } catch (e) { /* já saiu */ } }
const projeto = async (s) => (await pedido(s, 'GET', '/api/all')).j.cols.projetos.p1;

async function base(s, extra) {
  await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Cliente', cpfCnpj: '52998224725', telefone: '41999999999' } });
  await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: Object.assign({ clienteId: 'c1', nome: 'Cozinha', status: 'producao', valor: 2000, fotos: [],
    parcelas: [{ tipo: 'Entrada', valor: 1000, vence: '2026-11-10', pagoEm: null }, { tipo: 'Parcela 1/1', valor: 1000, vence: '2026-12-10', pagoEm: null }] }, extra || {}) });
}
// o que a tela grava ao salvar "Editar pagamentos": só os campos do formulário, com o id da parcela
const doFormulario = (ps) => ps.map((x) => ({ id: x.id, tipo: x.tipo, valor: x.valor, vence: x.vence, pagoEm: x.pagoEm || null }));

async function testesServidor() {
  // 1) boletos
  {
    const a = await asaasFalso(0); const d = novaPasta(); const s = await liga(d, { ASAAS_URL: a.url });
    await base(s);
    let p = await projeto(s);
    confere('parcelas recebem id no servidor', p.parcelas.every((x) => x.id), JSON.stringify(p.parcelas));
    const e1 = await pedido(s, 'POST', '/api/cobranca/emitir', { projetoId: 'p1', parcelaId: p.parcelas[0].id });
    p = await projeto(s);
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: doFormulario(p.parcelas).map((x, i) => (i === 1 ? Object.assign(x, { tipo: 'Saldo' }) : x)) } });
    p = await projeto(s);
    confere('salvar pagamentos mantém o boleto', p.parcelas[0].cobranca && p.parcelas[0].cobranca.id === e1.j.id, JSON.stringify(p.parcelas[0]));
    const e2 = await pedido(s, 'POST', '/api/cobranca/emitir', { projetoId: 'p1', parcelaId: p.parcelas[0].id });
    confere('não gera boleto duplicado depois de salvar', a.st.posts === 1 && e2.j.id === e1.j.id, 'boletos criados: ' + a.st.posts);
    const mexe = await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: doFormulario(p.parcelas).map((x, i) => (i === 0 ? Object.assign(x, { valor: 900 }) : x)) } });
    confere('recusa mudar valor de parcela com boleto emitido', mexe.s === 409, 'status ' + mexe.s);
    const tira = await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: doFormulario(p.parcelas).slice(1) } });
    confere('recusa remover parcela com boleto emitido', tira.s === 409, 'status ' + tira.s);
    const apaga = await pedido(s, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'p1' });
    confere('recusa excluir projeto com boleto em aberto', apaga.s === 409, 'status ' + apaga.s);
    // tela antiga: parcelas sem id, na ordem por vencimento
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: p.parcelas.map((x) => ({ tipo: x.tipo, valor: x.valor, vence: x.vence, pagoEm: null })) } });
    p = await projeto(s);
    confere('tela antiga (sem id) também mantém o boleto', p.parcelas[0].cobranca && p.parcelas[0].cobranca.id === e1.j.id, JSON.stringify(p.parcelas[0]));
    // dois cliques ao mesmo tempo
    a.st.atraso = 300;
    const [r1, r2] = await Promise.all([1, 2].map(() => pedido(s, 'POST', '/api/cobranca/emitir', { projetoId: 'p1', parcelaId: p.parcelas[1].id })));
    confere('dois cliques simultâneos geram um boleto só', a.st.posts === 2 && [r1.s, r2.s].sort().join() === '200,409', 'boletos: ' + a.st.posts + ', respostas ' + r1.s + '/' + r2.s);
    // verificação lenta + edição do escritório no meio
    a.st.pagamentos.pay_1.status = 'RECEIVED'; a.st.pagamentos.pay_1.paymentDate = '2026-10-26';
    a.st.atraso = 600;
    const v = pedido(s, 'POST', '/api/cobranca/verificar', {});
    await esp(150);
    p = await projeto(s);
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: doFormulario(p.parcelas).map((x) => (x.id === p.parcelas[1].id ? x : x)).concat([{ id: 'novaPc', tipo: 'Extra', valor: 50, vence: '2027-01-10', pagoEm: '2026-10-25' }]) } });
    await v;
    p = await projeto(s);
    confere('verificar pagamentos não desfaz edição feita no meio', p.parcelas.some((x) => x.id === 'novaPc') && p.parcelas[0].pagoEm === '2026-10-26', JSON.stringify(p.parcelas.map((x) => [x.id, x.pagoEm])));
    // pagamento confirmado: a tela que estava aberta salva sem a data e ela fica
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { parcelas: doFormulario(p.parcelas).map((x, i) => (i === 0 ? Object.assign(x, { pagoEm: null }) : x)) } });
    p = await projeto(s);
    confere('pagamento do banco não some ao salvar tela antiga', p.parcelas[0].pagoEm === '2026-10-26', JSON.stringify(p.parcelas[0]));
    await desliga(s); a.srv.close();
  }
  // 2) fotos, celular e arquivos
  {
    const d = novaPasta(); const s = await liga(d);
    await base(s);
    const foto = async (quem) => (await quem(s, 'POST', '/api/foto', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), { 'content-type': 'image/jpeg' })).j.id;
    const f1 = await foto(pedido), f2 = await foto(celular), f3 = await foto(celular);
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotosAdd: [f1] } });
    // dois celulares sem rede: cada um manda a lista que tinha (app antigo) ou só a foto nova
    await celular(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotos: [f2] } });
    await celular(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotosAdd: [f3] } });
    let p = await projeto(s);
    confere('fotos de dois celulares e do escritório ficam todas', [f1, f2, f3].every((f) => p.fotos.includes(f)), JSON.stringify(p.fotos));
    const zera = await celular(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotos: [] } });
    p = await projeto(s);
    confere('celular não consegue zerar a lista de fotos', zera.s === 200 && p.fotos.length === 3, 'fotos: ' + p.fotos.length);
    const rem = await celular(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotosRemove: [f1] } });
    confere('celular não retira fotos', rem.s === 403, 'status ' + rem.s);
    const del = await celular(s, 'DELETE', '/api/foto/' + f1);
    confere('celular não apaga arquivo de foto', del.s === 403 && fs.existsSync(path.join(d, 'fotos', f1)), 'status ' + del.s);
    const emUso = await pedido(s, 'DELETE', '/api/foto/' + f1);
    confere('foto em uso não é apagada', emUso.s === 409 && fs.existsSync(path.join(d, 'fotos', f1)), 'status ' + emUso.s);
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { fotosRemove: [f1] } });
    const ok = await pedido(s, 'DELETE', '/api/foto/' + f1);
    confere('foto retirada vai para a lixeira', ok.s === 200 && fs.existsSync(path.join(d, 'fotos', 'lixeira', f1)), 'status ' + ok.s);
    // serviço saiu de produção enquanto o celular estava sem rede: a foto entra, o andamento não
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { status: 'orcamento' } });
    const f4 = await foto(celular);
    const tarde = await celular(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { status: 'finalizado', fotosAdd: [f4] } });
    p = await projeto(s);
    confere('foto do celular entra mesmo se o serviço mudou de etapa', tarde.s === 200 && p.fotos.includes(f4) && p.status === 'orcamento', 'status ' + tarde.s + ', etapa ' + p.status);
    // o celular só vê clientes dos serviços em andamento
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c2', data: { nome: 'Outro', telefone: '41888', endereco: 'Rua X' } });
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { clienteId: 'c2', nome: 'Sala', status: 'instalacao', valor: 9 } });
    let all = (await celular(s, 'GET', '/api/all')).j;
    confere('celular vê só clientes com serviço em andamento', Object.keys(all.cols.clientes).join() === 'c2' && !all.cols.projetos.p2.valor, 'clientes ' + Object.keys(all.cols.clientes).join());
    const seq = all.seq;
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { status: 'producao' } });
    const ch = (await celular(s, 'GET', '/api/changes?since=' + seq)).j;
    confere('cliente aparece no celular quando o serviço volta para produção', ch.full && ch.cols.clientes.c1 && ch.cols.projetos.p1, JSON.stringify(ch).slice(0, 200));
    // arquivos do projeto: em uso não apaga; backup externo leva
    const up = (await pedido(s, 'POST', '/api/arquivo?nome=cozinha.skp', Buffer.from('SKP'), { 'content-type': 'application/octet-stream' })).j;
    await pedido(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { arquivos: [up] } });
    const delA = await pedido(s, 'DELETE', '/api/arquivo/' + up.id);
    confere('arquivo em uso não é apagado', delA.s === 409, 'status ' + delA.s);
    const destino = novaPasta();
    await pedido(s, 'POST', '/api/backup', { pasta: destino });
    confere('backup externo leva os arquivos do projeto', fs.existsSync(path.join(destino, 'Klistocch-backup', 'arquivos', up.id)), fs.readdirSync(path.join(destino, 'Klistocch-backup')).join());
    await desliga(s);
  }
  // 3) arquivos danificados
  {
    const d = novaPasta(); let s = await liga(d); await base(s); await desliga(s);
    fs.mkdirSync(path.join(d, 'backup'), { recursive: true });
    fs.copyFileSync(path.join(d, 'db.json'), path.join(d, 'backup', 'db-2026-01-01.json'));
    const t = fs.readFileSync(path.join(d, 'db.json'), 'utf8');
    fs.writeFileSync(path.join(d, 'db.json'), t.slice(0, t.length / 2));
    s = await liga(d);
    const all = (await pedido(s, 'GET', '/api/all')).j;
    const av = (await pedido(s, 'GET', '/api/avisos')).j;
    confere('db.json danificado: recupera do backup e avisa', !!all.cols.projetos.p1 && av.avisos.length > 0 && fs.readdirSync(d).some((x) => x.includes('ilegivel')), JSON.stringify(av));
    await desliga(s);
    // sem backup: não sobe vazio
    const d2 = novaPasta(); s = await liga(d2); await base(s); await desliga(s);
    fs.writeFileSync(path.join(d2, 'db.json'), '{"seq": 3, "cols": {');
    const r = await liga(d2, null, true);
    confere('db.json danificado e sem backup: não sobe vazio', r.saiu === 2 && /backup/.test(r.log), 'saída ' + r.saiu);
    // config.json danificado: volta da cópia .bak
    const d3 = novaPasta(); s = await liga(d3); await desliga(s);
    s = await liga(d3); await desliga(s); // segunda gravação cria a cópia
    const antes = JSON.parse(fs.readFileSync(path.join(d3, 'config.json'), 'utf8'));
    fs.writeFileSync(path.join(d3, 'config.json'), '{"porta": 1');
    s = await liga(d3);
    const depois = JSON.parse(fs.readFileSync(path.join(d3, 'config.json'), 'utf8'));
    confere('config.json danificado: recupera da cópia e mantém as chaves', depois.chaveCampo === antes.chaveCampo && depois.asaas && depois.asaas.apiKey === 'k', JSON.stringify(depois).slice(0, 160));
    await desliga(s);
  }
}

// ---------- camada do app (shim.js) num navegador mínimo ----------
function navegador(servidor) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, JSON, Object, Array, String, Number, Math, Uint8Array, Error, Date,
    location: { search: '' }, btoa: (x) => Buffer.from(x, 'binary').toString('base64'), unescape, encodeURIComponent, AbortController,
    crypto: { getRandomValues: (a) => require('crypto').randomFillSync(a) },
    localStorage: { getItem: () => '', setItem() {} }, indexedDB: { open() { throw new Error('sem idb'); } },
    document: { body: null, addEventListener() {}, hidden: false }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    fetch: async (c, o) => { const r = await servidor(o.method, c, o.body); return { status: r.s, json: async () => r.j }; },
  };
  ctx.window = ctx; ctx.addEventListener = () => {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'web', 'shim.js'), 'utf8'), ctx);
  return ctx;
}
async function testesApp() {
  const recebidas = [];
  const srv = async (m, c, corpo) => {
    if (c.startsWith('/api/changes')) return { s: 200, j: { seq: 1, full: false, ops: [] } };
    if (c === '/api/op') { const o = JSON.parse(corpo); if (o.id === 'p-saiu') return { s: 403, j: { erro: 'so_escritorio' } }; recebidas.push(o.id); return { s: 200, j: { seq: 2 } }; }
    return { s: 404, j: null };
  };
  const w = navegador(srv);
  const db = await w.claude.use('db');
  await esp(50);
  await db.doc('projetos/p-saiu').update({ status: 'finalizado' });
  await db.doc('projetos/p-outra').update({ status: 'finalizado', fotosAdd: ['a'] });
  await db.doc('projetos/p-outra').update({ fotosAdd: ['b'] });
  for (let i = 0; i < 4; i++) { w.KlNet.agora(); await esp(100); }
  confere('app: item recusado não trava os outros', recebidas.includes('p-outra'), 'servidor recebeu ' + JSON.stringify(recebidas));
  let fotos = null; db.doc('projetos/p-outra').onSnapshot((d) => { fotos = d.data() && d.data().fotos; });
  await esp(20);
  confere('app: fotos acrescentadas aparecem na hora', JSON.stringify(fotos) === '["a","b"]', JSON.stringify(fotos));
}

(async () => {
  if (!ipRede) console.log('Sem rede local: os testes do celular usam só o próprio computador e podem falhar.');
  await testesServidor();
  await testesApp();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nDados OK: boletos, fotos, celular, backup, arquivos danificados e fila do app.');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
