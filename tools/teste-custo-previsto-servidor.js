// Custo previsto fechado, parte B (contrato PR 3): a rota /api/custo/fechar com o servidor ligado de verdade. No
// computador (sem login), na queda, com banco antigo sem a coleção e na nuvem (perfil sem proj.custo). Saída ok/FALHOU,
// código 1 com falha. Uso: node tools/teste-custo-previsto-servidor.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
let porta = 20400 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-custo-')); pastas.push(p); return p; };
async function roda(nome, fn) { try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); } }

// ---------- pedido HTTP e servidor ligado (como em teste-axiordos-versoes.js) ----------
function rede(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; h['content-type'] = 'application/octet-stream'; }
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
function matar(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(); s.proc.once('exit', () => ok()); s.proc.kill('SIGKILL'); });
}

// ---------- dados do teste ----------
const CH = (n) => 'op' + n.toString(16).padStart(24, '0');
// o que não pode sair para quem não tem proj.custo (semDinheiro não traz nenhuma destas chaves)
const PROIBIDAS = ['total', 'materiais', 'maoObra', 'precoSalvo', 'preco', 'precoOrigem', 'precoEm', 'notaChave', 'motivo', 'valorProjeto', 'precoManual'];
const chaves = (o, acc) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { acc.push(k); chaves(o[k], acc); } return acc; };
const dinheiroEm = (doc) => chaves(doc, []).filter((k) => PROIBIDAS.includes(k));
// os documentos do previsto que um /api/all, /api/changes ou /api/export devolveu
function docsPrevistos(j) {
  const out = [];
  if (j && j.cols && j.cols.custosPrevistos) out.push(...Object.values(j.cols.custosPrevistos));
  if (j && Array.isArray(j.ops)) for (const o of j.ops) if (o && o.coll === 'custosPrevistos' && o.doc) out.push(o.doc);
  return out;
}
// o documento sem v e sem a marca de substituição (para comparar o que não deve mudar)
const semV = (d) => { const o = Object.assign({}, d); delete o.v; delete o.substituidoPor; return JSON.stringify(o); };
const custoBase = () => ({
  itens: [
    { desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, metros: 0, pecas: 0 }, qtd: 0, qtdManual: false },
    { desc: 'Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { area: 0, metros: 109.1, pecas: 0 } },
    { desc: 'Dobradiça', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 40 } },
  ],
  perda: 15, folga: 10, mult: 2.2, rt: null, horas: { producao: 20, montagem: 0, valorHora: 45 }, arquivo: null,
});
// o que a pessoa viu na tela: 6 chapas, 120 m de fita a 0,84, 40 dobradiças a 8,90
const visto = (total, precoMdf) => ({ total, itens: [{ qtd: 6, preco: precoMdf }, { qtd: 120, preco: 0.84 }, { qtd: 40, preco: 8.9 }] });
const MDF = (preco) => ({ nome: 'MDF 18', unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, preco, precoOrigem: 'nota', precoEm: '2026-12-01', fornecedor: 'Madeireira Exemplo', historico: [{ notaId: 'NFE-1' }] });
const MATS = {
  fita: { nome: 'Fita de borda', unidade: 'm', preco: 0.84, precoOrigem: 'manual', precoEm: '2026-12-01' },
  dob: { nome: 'Dobradiça', unidade: 'un', preco: 8.9, precoOrigem: 'manual', precoEm: '2026-12-01' },
};
async function mats(envia, precoMdf) {
  for (const [id, data] of Object.entries(Object.assign({ mdf: MDF(precoMdf) }, MATS))) {
    const r = await envia({ op: 'set', coll: 'materiais', id, data });
    if (r.s !== 200) throw new Error('matéria ' + id + ': ' + r.t);
  }
}
const enviaDe = (s) => (b) => pedido(s, 'POST', '/api/op', b);
async function todos(s) { return (await pedido(s, 'GET', '/api/all')).j; }
async function vDe(s, id) { return Number(((await todos(s)).cols.projetos[id] || {}).v) || 0; }
async function previstos(s) { return (await todos(s)).cols.custosPrevistos || {}; }
async function atualDe(s, id) { const c = await previstos(s); return Object.keys(c).find((k) => c[k].projetoId === id && c[k].substituidoPor == null) || ''; }
const doProjeto = (c, id) => Object.values(c).filter((d) => d.projetoId === id).length;
// o seq de /api/all: se não muda depois de uma recusa, nada foi gravado
const seqDe = async (s) => (await todos(s)).seq;

// ---------- servidor no computador (sem login) ----------
async function testesComputador() {
  const dados = novaPasta();
  let s = await liga(dados);
  try {
    let r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao', valor: 5000 } });
    confere('projeto p1 criado', r.s === 200, r.t);
    await mats(enviaDe(s), 318);
    const av = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', fs.readFileSync(FIXTURE));
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(1), v: await vDe(s, 'p1'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() });
    const id1 = r.j && r.j.id;
    const d1 = r.j && r.j.previsto;
    confere('fecha: 3.264,80, n 1, e o previsto volta no mesmo pedido', r.s === 200 && r.j.total === 3264.8 && r.j.n === 1 && !!d1 && d1.total === 3264.8, r.t);
    confere('o projeto ganha o custo (projetos.custo) com o total', ((await todos(s)).cols.projetos.p1.custo || {}).total === 3264.8);
    confere('o previsto guarda a nota de onde veio o preço, o valor do projeto e o desenho do Axiordos',
      !!d1 && d1.itens[0].notaChave === 'NFE-1' && d1.itens[0].precoOrigem === 'nota' && d1.valorProjeto === 5000 &&
      !!d1.desenho && !!av.j && d1.desenho.versao === av.j.versao, JSON.stringify([av.s, av.t.slice(0, 160), d1 && d1.desenho]));

    // o MDF sobe no cadastro: o previsto antigo não muda sozinho
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'materiais', id: 'mdf', data: MDF(349.8) });
    const cur = (await previstos(s))[id1];
    confere('MDF a 349,80 no cadastro: o previsto lido continua 3.264,80, MDF a 318,00 e a chave da nota antiga',
      !!cur && cur.total === 3264.8 && cur.itens[0].preco === 318 && cur.itens[0].notaChave === 'NFE-1', JSON.stringify(cur).slice(0, 300));
    const snap1 = semV(cur);

    let sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(2), v: await vDe(s, 'p1'), previstoVisto: id1, visto: visto(3455.6, 349.8), motivo: '  ', custo: custoBase() });
    confere('segundo fechamento sem motivo: 422 motivo e nada gravado (seq igual)', r.s === 422 && r.j.erro === 'motivo' && semV((await previstos(s))[id1]) === snap1 && (await seqDe(s)) === sq, r.t);

    const c3 = { projetoId: 'p1', chave: CH(3), v: await vDe(s, 'p1'), previstoVisto: id1, visto: visto(3455.6, 349.8), motivo: 'Troca do MDF', custo: custoBase() };
    r = await pedido(s, 'POST', '/api/custo/fechar', c3);
    const id2 = r.j && r.j.id;
    let c = await previstos(s);
    confere('segundo com motivo: 3.455,60, n 2, substitui o primeiro; o primeiro só ganha substituidoPor e nada mais muda',
      r.s === 200 && r.j.total === 3455.6 && r.j.n === 2 && !!c[id2] && c[id2].substitui === id1 && c[id2].motivo === 'Troca do MDF' &&
      c[id1].substituidoPor === id2 && semV(c[id1]) === snap1, r.t);

    // mesma chave duas vezes: em sequência e em paralelo, um fechamento só
    const n0 = doProjeto(c, 'p1');
    r = await pedido(s, 'POST', '/api/custo/fechar', c3);
    confere('mesma chave e mesmo pedido de novo: a resposta guardada com X-Op-Repetida, nenhum previsto novo',
      r.s === 200 && r.j.id === id2 && r.h['x-op-repetida'] === '1' && doProjeto(await previstos(s), 'p1') === n0, r.t);
    const c4 = { projetoId: 'p1', chave: CH(4), v: await vDe(s, 'p1'), previstoVisto: id2, visto: visto(3455.6, 349.8), motivo: 'Ajuste', custo: custoBase() };
    const [x, y] = await Promise.all([pedido(s, 'POST', '/api/custo/fechar', c4), pedido(s, 'POST', '/api/custo/fechar', c4)]);
    confere('mesma chave em paralelo: um fechamento só (um 200 e um repetido, com o mesmo id)',
      x.s === 200 && y.s === 200 && !!x.j && !!y.j && x.j.id === y.j.id && [x, y].filter((z) => z.h['x-op-repetida'] === '1').length === 1 &&
      doProjeto(await previstos(s), 'p1') === n0 + 1, x.t + y.t);

    // o que a pessoa viu não bate: nada gravado
    const vAtual = await vDe(s, 'p1');
    const idAtual = await atualDe(s, 'p1');
    const base = (k, extra) => Object.assign({ projetoId: 'p1', chave: CH(k), v: vAtual, previstoVisto: idAtual, visto: visto(3455.6, 349.8), motivo: 'Teste', custo: custoBase() }, extra);
    const antesRecusas = doProjeto(await previstos(s), 'p1');
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', base(11, { previstoVisto: '' }));
    confere('previsto visto errado: 409 previsto, seq igual', r.s === 409 && r.j.erro === 'previsto' && (await seqDe(s)) === sq, r.t);
    r = await pedido(s, 'POST', '/api/custo/fechar', base(12, { v: vAtual + 7 }));
    confere('versão do projeto errada: 409 versao, seq igual', r.s === 409 && r.j.erro === 'versao' && (await seqDe(s)) === sq, r.t);
    r = await pedido(s, 'POST', '/api/custo/fechar', base(13, { visto: visto(1, 349.8) }));
    confere('números vistos errados: 409 numeros, com o cálculo de agora, seq igual', r.s === 409 && r.j.erro === 'numeros' && !!r.j.calculado && r.j.calculado.total === 3455.6 && (await seqDe(s)) === sq, r.t);
    confere('nada gravado nas três recusas', doProjeto(await previstos(s), 'p1') === antesRecusas);

    // autor, data, número e preço mandados pela tela são ignorados
    const c5 = base(20, { motivo: 'Ajuste fino' });
    Object.assign(c5, { autor: 'Pessoa Falsa', n: 99, fechadoPor: 'Falso', fechadoEm: '2000-01-01T00:00:00.000Z', total: 1, previsto: { x: 1 } });
    Object.assign(c5.custo.itens[0], { precoSalvo: { preco: 1 }, preco: 1, total: 1, n: 50 });
    Object.assign(c5.custo, { total: 1, materiais: 9, precosEm: '1999-01-01' });
    r = await pedido(s, 'POST', '/api/custo/fechar', c5);
    const id4 = r.j && r.j.id;
    c = await previstos(s);
    const d4 = c[id4];
    confere('autor, data, n e preço mandados pela tela: ignorados (o servidor refaz a conta e assina)',
      r.s === 200 && !!d4 && d4.n === 4 && d4.fechadoPor === 'Computador do sistema' && d4.itens[0].preco === 349.8 && d4.total === 3455.6 && d4.substitui === idAtual, r.t);

    // matéria-prima excluída: 422 e o previsto que já existe continua igual
    await pedido(s, 'POST', '/api/op', { op: 'delete', coll: 'materiais', id: 'dob' });
    const antesExcl = semV((await previstos(s))[id4]);
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(30), v: await vDe(s, 'p1'), previstoVisto: id4, visto: visto(3455.6, 349.8), motivo: 'Sem dobradiça', custo: custoBase() });
    confere('matéria-prima excluída: 422 materia_excluida, o previsto lido continua igual e o seq não muda',
      r.s === 422 && r.j.erro === 'materia_excluida' && semV((await previstos(s))[id4]) === antesExcl && (await seqDe(s)) === sq, r.t);

    // a chave de um fechamento não serve para /api/op: o alvo é outro, então 409 (e não a resposta guardada)
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'custosPrevistos', id: 'p1', data: { projetoId: 'p1', total: 1 } }, { 'x-op': CH(3) });
    confere('/api/op com a chave do fechamento (coll custosPrevistos, id do projeto): 409 chave_repetida, sem a resposta guardada',
      r.s === 409 && r.j.erro === 'chave_repetida' && r.h['x-op-repetida'] === undefined && (await seqDe(s)) === sq, r.t);

    // corpo acima de 2 MB: 413 (não vira 400); JSON quebrado continua 400 pedido
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', Buffer.from('{"x":"' + 'a'.repeat(2 * 1024 * 1024 + 10) + '"}'));
    confere('corpo acima de 2 MB: 413 grande, nada gravado', r.s === 413 && r.j.erro === 'grande' && (await seqDe(s)) === sq, r.s + ' ' + r.t.slice(0, 160));
    r = await pedido(s, 'POST', '/api/custo/fechar', Buffer.from('{ruim'));
    confere('JSON quebrado no fechamento: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);

    // quem não pode gravar o previsto
    r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'custosPrevistos', id: 'cpfalso', data: { projetoId: 'p1', total: 1 } });
    confere('/api/op não grava o previsto: 403 so_servidor', r.s === 403 && r.j.erro === 'so_servidor', r.t);
    r = await pedido(s, 'POST', '/api/import', { cols: { custosPrevistos: { cpfalso: { projetoId: 'p1', total: 1 } } } });
    confere('importação recusa o previsto: 400 so_servidor', r.s === 400 && r.j.erro === 'so_servidor', r.t);
    // o celular da obra é testado na nuvem: no computador, pedido de 127.0.0.1 vale como escritório

    // excluir o projeto leva os previstos dele no mesmo lote
    r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { nome: 'Sala', status: 'producao', valor: 100 } });
    const v2 = await vDe(s, 'p2');
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p2', chave: CH(40), v: v2, previstoVisto: '', visto: { total: 20, itens: [] }, motivo: '', custo: { itens: [], horas: { producao: 2, montagem: 0, valorHora: 10 } } });
    confere('projeto só com horas: fecha em 20,00', r.s === 200 && r.j.total === 20, r.t);
    r = await pedido(s, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'p2' });
    c = await previstos(s);
    confere('excluir o projeto leva os previstos dele no mesmo lote (os do p1 ficam)', r.s === 200 && doProjeto(c, 'p2') === 0 && doProjeto(c, 'p1') > 0, r.t);

    // a dobradiça volta ao cadastro (o teste da matéria excluída já passou)
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'materiais', id: 'dob', data: MATS.dob });
    // queda logo depois de responder: tudo volta do disco
    const c6 = { projetoId: 'p1', chave: CH(50), v: await vDe(s, 'p1'), previstoVisto: await atualDe(s, 'p1'), visto: visto(3455.6, 349.8), motivo: 'Antes da queda', custo: custoBase() };
    r = await pedido(s, 'POST', '/api/custo/fechar', c6);
    const id6 = r.j && r.j.id;
    confere('fecha antes da queda: n 5', r.s === 200 && r.j.n === 5, r.t);
    await matar(s);
    s = await liga(dados);
    const depois = await previstos(s);
    const pr = (await todos(s)).cols.projetos.p1;
    confere('queda: o previsto novo, a marca no anterior e o custo do projeto estão no disco',
      !!depois[id6] && depois[id6].n === 5 && depois[id4].substituidoPor === id6 && !!pr && pr.custo.total === 3455.6, JSON.stringify(Object.keys(depois)));
    r = await pedido(s, 'POST', '/api/custo/fechar', c6);
    confere('queda: a chave continua no disco (a mesma chave devolve o mesmo previsto, sem gravar outro)',
      r.s === 200 && r.j.id === id6 && r.h['x-op-repetida'] === '1' && doProjeto(await previstos(s), 'p1') === doProjeto(depois, 'p1'), r.t);
  } finally { await desliga(s); }
}

// ---------- banco antigo, sem a coleção custosPrevistos ----------
async function testesBancoAntigo() {
  const dados = novaPasta();
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify({ seq: 1, cols: { projetos: { p1: { nome: 'Cozinha', status: 'producao', valor: 5000, v: 1 } }, materiais: {} } }));
  const s = await liga(dados);
  try {
    await mats(enviaDe(s), 318);
    const r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(1), v: await vDe(s, 'p1'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() });
    confere('banco antigo sem a coleção: liga e fecha (3.264,80, n 1)', r.s === 200 && r.j.n === 1 && r.j.total === 3264.8, r.t);
  } finally { await desliga(s); }
}

// ---------- servidor na nuvem (login, perfis) ----------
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
  const h = Object.assign({ host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' }, extra || {});
  if (cookie) h.cookie = cookie;
  return rede(s.porta, metodo, caminho, corpo, h);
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
    await nv(s, 'POST', '/api/usuarios', { nome: 'Davi', usuario: 'davi', senha: 'davi-senha-boa-1' }, adm);
    await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['proj.custo'] }, adm);
    await nv(s, 'PATCH', '/api/usuarios/davi', { perms: ['fin.ver'] }, adm);
    const ana = await entra(s, 'ana', 'ana-senha-boa-1');
    const davi = await entra(s, 'davi', 'davi-senha-boa-1');
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao', valor: 5000 } }, adm);
    await mats((b) => nv(s, 'POST', '/api/op', b, adm), 318);
    const vNuvem = async () => Number(((await nv(s, 'GET', '/api/all', undefined, adm)).j.cols.projetos.p1 || {}).v) || 0;

    const seqN = async (cookie) => (await nv(s, 'GET', '/api/all', undefined, cookie)).j.seq;
    let sqN = await seqN(adm);
    let r = await nv(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(1), v: await vNuvem(), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() }, davi);
    confere('sem proj.custo: 403 sem_permissao ao fechar, seq igual', r.s === 403 && r.j.erro === 'sem_permissao' && (await seqN(adm)) === sqN, r.t);
    r = await nv(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(2), v: await vNuvem(), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() }, ana);
    const id1 = r.j && r.j.id;
    confere('com proj.custo: fecha, e o fechadoPor é o nome de quem fechou (Ana)', r.s === 200 && r.j.total === 3264.8 && r.j.previsto && r.j.previsto.fechadoPor === 'Ana', r.t);

    const dv = await nv(s, 'GET', '/api/all', undefined, davi);
    const docsDavi = docsPrevistos(dv.j);
    confere('Davi (sem proj.custo) lê o previsto sem nenhum campo de dinheiro, e vê quem fechou',
      dv.s === 200 && docsDavi.length === 1 && dinheiroEm(docsDavi[0]).length === 0 && docsDavi[0].n === 1 && docsDavi[0].fechadoPor === 'Ana', JSON.stringify(dinheiroEm(docsDavi[0] || {})));
    const ch = await nv(s, 'GET', '/api/changes?since=0', undefined, davi);
    const ex = await nv(s, 'GET', '/api/export', undefined, davi);
    // ao menos um documento: sem isso, "nenhum dinheiro" passaria vazio
    confere('Davi: /api/changes e /api/export também sem dinheiro; o export traz o previsto',
      docsPrevistos(ch.j).length >= 1 && docsPrevistos(ch.j).every((d) => dinheiroEm(d).length === 0) && docsPrevistos(ex.j).length === 1 && dinheiroEm(docsPrevistos(ex.j)[0]).length === 0, ch.t.slice(0, 200));

    const va = await nv(s, 'GET', '/api/all', undefined, ana);
    confere('Ana (com proj.custo) vê o total e o motivo', !!va.j.cols.custosPrevistos && !!Object.values(va.j.cols.custosPrevistos)[0].total, va.t.slice(0, 200));

    // o seq antes do segundo fechamento: o recorte de /api/changes a partir dele traz só o que mudou
    const sqAntes2 = (await nv(s, 'GET', '/api/all', undefined, davi)).j.seq;
    r = await nv(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(3), v: await vNuvem(), previstoVisto: id1, visto: visto(3264.8, 318), motivo: 'Refaz', custo: custoBase() }, ana);
    const dv2 = docsPrevistos((await nv(s, 'GET', '/api/all', undefined, davi)).j);
    confere('segundo fechamento: o substituído some para Davi, só o novo fica', r.s === 200 && dv2.length === 1 && dv2[0].n === 2, r.t + ' ' + JSON.stringify(dv2.map((d) => d.n)));
    const id2n = r.j && r.j.id;
    const mud = await nv(s, 'GET', '/api/changes?since=' + sqAntes2, undefined, davi);
    const opsPrev = (mud.j && mud.j.ops || []).filter((o) => o.coll === 'custosPrevistos');
    const opsProj = (mud.j && mud.j.ops || []).filter((o) => o.coll === 'projetos' && o.id === 'p1');
    confere('recorte desde o seq antes: full:false; o substituído vai como doc null; o novo vai sem dinheiro; o projeto vai sem custo',
      mud.s === 200 && mud.j.full === false &&
      opsPrev.some((o) => o.id === id1 && o.doc === null) &&
      opsPrev.some((o) => o.id === id2n && !!o.doc && o.doc.n === 2 && dinheiroEm(o.doc).length === 0) &&
      opsProj.length >= 1 && opsProj.every((o) => !!o.doc && !Object.hasOwn(o.doc, 'custo')),
      mud.t.slice(0, 300));
    // o celular da obra (x-chave do campo): sem o previsto, e não fecha
    const cel = { 'x-chave': (await nv(s, 'GET', '/api/info', undefined, adm)).j.chaveCampo };
    sqN = await seqN(adm);
    r = await nv(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(4), v: await vNuvem(), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() }, undefined, cel);
    confere('celular da obra não fecha: 403 so_escritorio, seq igual', r.s === 403 && r.j.erro === 'so_escritorio' && (await seqN(adm)) === sqN, r.t);
    r = await nv(s, 'GET', '/api/all', undefined, undefined, cel);
    confere('celular da obra não recebe a coleção do previsto', r.s === 200 && !r.j.cols.custosPrevistos, Object.keys((r.j && r.j.cols) || {}).join(','));
  } finally { await desliga(s); }
}

// ---------- queda no meio do lote do fechamento (o diário ficou com metade da linha) ----------
// ao religar, ou está tudo (projeto, previsto novo, marca no anterior e chave) ou nada; com a linha inteira, tudo
async function testesLoteCortado() {
  const visto2 = { total: 3582.8, itens: [{ qtd: 7, preco: 318 }, { qtd: 120, preco: 0.84 }, { qtd: 40, preco: 8.9 }] };
  for (const cortado of [true, false]) {
    const dados = novaPasta();
    const diario = path.join(dados, 'diario.jsonl');
    const pid = cortado ? 'p7' : 'p8';
    let s = await liga(dados);
    try {
      await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: pid, data: { nome: 'Varanda', status: 'producao', valor: 5000 } });
      await mats(enviaDe(s), 318);
      const r1 = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: pid, chave: CH(70), v: await vDe(s, pid), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() });
      if (r1.s !== 200) throw new Error('primeiro fechamento: ' + r1.t);
      await esp(1000); // o db.json sai 300 ms depois da gravação: o próximo lote fica só no diário
      const antes = fs.existsSync(diario) ? fs.statSync(diario).size : 0;
      // perda de 20% (7 chapas, não 6): outro total, para ver no projeto qual versão ficou
      const custo2 = Object.assign(custoBase(), { perda: 20 });
      const pedido2 = { projetoId: pid, chave: CH(71), v: await vDe(s, pid), previstoVisto: r1.j.id, visto: visto2, motivo: 'Perda maior', custo: custo2 };
      const r2 = await pedido(s, 'POST', '/api/custo/fechar', pedido2);
      if (r2.s !== 200) throw new Error('segundo fechamento: ' + r2.t);
      await matar(s); // queda logo depois de responder
      const lote = fs.readFileSync(diario).subarray(antes);
      confere('o lote do segundo fechamento está no diário (o db.json ainda não o levou)', lote.toString('utf8').includes(r2.j.id), lote.toString('utf8').slice(0, 200));
      if (cortado) fs.truncateSync(diario, antes + Math.floor(lote.length / 2));
      s = await liga(dados);
      const c = await previstos(s);
      const pr = (await todos(s)).cols.projetos[pid] || {};
      const v3 = await vDe(s, pid);
      if (cortado) {
        confere('lote cortado no meio: ao religar, nada do segundo fechamento (projeto, previsto novo, marca e chave)',
          !!pr.custo && pr.custo.total === 3264.8 && !c[r2.j.id] && doProjeto(c, pid) === 1 && c[r1.j.id].substituidoPor == null,
          JSON.stringify(pr.custo || null).slice(0, 200) + ' previstos: ' + doProjeto(c, pid));
        const r3 = await pedido(s, 'POST', '/api/custo/fechar', Object.assign({}, pedido2, { v: v3 }));
        confere('lote cortado: a chave não ficou gravada (o mesmo pedido vira um fechamento novo, n 2)',
          r3.s === 200 && r3.j.n === 2 && !r3.h['x-op-repetida'], r3.t);
      } else {
        confere('lote inteiro: ao religar, tudo do segundo fechamento está lá (projeto, previsto n 2, marca no anterior)',
          !!pr.custo && pr.custo.total === 3582.8 && !!c[r2.j.id] && c[r2.j.id].n === 2 && c[r1.j.id].substituidoPor === r2.j.id,
          JSON.stringify(pr.custo || null).slice(0, 200));
        const r3 = await pedido(s, 'POST', '/api/custo/fechar', Object.assign({}, pedido2, { v: v3 }));
        confere('lote inteiro: a chave também ficou (mesmo id, com X-Op-Repetida)', r3.s === 200 && r3.j.id === r2.j.id && r3.h['x-op-repetida'] === '1', r3.t);
      }
    } catch (e) {
      confere('lote cortado (' + (cortado ? 'cortado' : 'inteiro') + ') (execução)', false, (e && e.stack) || e);
    } finally { await desliga(s); }
  }
}

// ---------- recusas e casos de borda: chave de outro projeto, projeto inexistente, pedidos juntos, padrão da hora ----------
async function testesRecusas() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao', valor: 5000 } });
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { nome: 'Sala', status: 'producao', valor: 100 } });
    await mats(enviaDe(s), 318);
    let r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p1', chave: CH(1), v: await vDe(s, 'p1'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() });
    const id1 = r.j && r.j.id;
    confere('recusas: primeiro fechamento de p1 em 3.264,80', r.s === 200 && r.j.total === 3264.8, r.t);

    // a chave já usada em p1 não serve para p2
    let sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p2', chave: CH(1), v: await vDe(s, 'p2'), previstoVisto: '', visto: { total: 20, itens: [] }, motivo: '', custo: { itens: [], horas: { producao: 2, montagem: 0, valorHora: 10 } } });
    confere('chave usada em outro projeto: 409 chave_repetida, seq igual', r.s === 409 && r.j.erro === 'chave_repetida' && (await seqDe(s)) === sq, r.t);

    // projeto que não existe
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'pno', chave: CH(2), v: 0, previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() });
    confere('projeto inexistente: 404 projeto, seq igual', r.s === 404 && r.j.erro === 'projeto' && (await seqDe(s)) === sq, r.t);

    // dois pedidos com chaves diferentes e o mesmo projeto visto: um grava, o outro perde (o projeto já mudou)
    const v1 = await vDe(s, 'p1');
    sq = await seqDe(s);
    const pa = { projetoId: 'p1', chave: CH(3), v: v1, previstoVisto: id1, visto: visto(3264.8, 318), motivo: 'Um', custo: custoBase() };
    const pb = Object.assign({}, pa, { chave: CH(4), motivo: 'Outro' });
    const [ra, rb] = await Promise.all([pedido(s, 'POST', '/api/custo/fechar', pa), pedido(s, 'POST', '/api/custo/fechar', pb)]);
    const oks = [ra, rb].filter((z) => z.s === 200), nos = [ra, rb].filter((z) => z.s === 409);
    confere('dois pedidos com chaves diferentes ao mesmo tempo: um 200 e um 409 (versao), um previsto novo só',
      oks.length === 1 && nos.length === 1 && nos[0].j.erro === 'versao' && (await seqDe(s)) === sq + 1 && doProjeto(await previstos(s), 'p1') === 2,
      ra.t.slice(0, 200) + ' | ' + rb.t.slice(0, 200));

    // valor da hora em branco: sem o padrão da empresa, 422; com o padrão (45) gravado, a mão de obra sai certa
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p3', data: { nome: 'Varanda', status: 'producao', valor: 100 } });
    const comHoraVazia = () => Object.assign(custoBase(), { horas: { producao: 20, montagem: 0, valorHora: null } });
    sq = await seqDe(s);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p3', chave: CH(5), v: await vDe(s, 'p3'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: comHoraVazia() });
    confere('horas com valor da hora em branco e sem padrão: 422 valor_hora, seq igual', r.s === 422 && r.j.erro === 'valor_hora' && (await seqDe(s)) === sq, r.t);
    const cf = await pedido(s, 'POST', '/api/financeiro/config', { precificacao: { valorHora: 45 } });
    confere('padrão da empresa gravado pela rota de configuração (45)', cf.s === 200, cf.t);
    r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p3', chave: CH(6), v: await vDe(s, 'p3'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: comHoraVazia() });
    const vhP3 = (((((await todos(s)).cols.projetos.p3 || {}).custo) || {}).horas || {}).valorHora;
    confere('valor da hora em branco com o padrão 45: mão de obra 900, total 3.264,80, e o projeto guarda 45',
      r.s === 200 && r.j.total === 3264.8 && vhP3 === 45, r.t + ' valorHora gravado: ' + vhP3);
  } finally { await desliga(s); }
}

// ---------- falha do disco (gancho de teste do diário): 503, nada muda, e a mesma chave fecha depois ----------
async function testesDiscoCheio() {
  const dados = novaPasta();
  const s = await liga(dados, { KLISTOCCH_TESTE_DIARIO: '1' });
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao', valor: 5000 } });
    await mats(enviaDe(s), 318);
    const sq = await seqDe(s);
    const fech = { projetoId: 'p1', chave: CH(9), v: await vDe(s, 'p1'), previstoVisto: '', visto: visto(3264.8, 318), motivo: '', custo: custoBase() };
    const flag = path.join(dados, 'teste-falha-diario');
    fs.writeFileSync(flag, '1');
    const r = await pedido(s, 'POST', '/api/custo/fechar', fech);
    fs.unlinkSync(flag);
    const pr = (await todos(s)).cols.projetos.p1 || {};
    confere('falha do disco: 503 (ou 507) gravacao, seq igual, nenhum previsto, projeto sem custo',
      (r.s === 503 || r.s === 507) && !!r.j && r.j.erro === 'gravacao' && (await seqDe(s)) === sq && doProjeto(await previstos(s), 'p1') === 0 && pr.custo === undefined, r.t);
    const ping = await pedido(s, 'GET', '/api/ping');
    confere('servidor segue de pé depois da falha', ping.s === 200, ping.t);
    const de = await pedido(s, 'POST', '/api/custo/fechar', fech);
    confere('a mesma chave fecha depois da falha: 200, n 1, sem X-Op-Repetida', de.s === 200 && de.j.n === 1 && de.h['x-op-repetida'] === undefined, de.t);
  } finally { await desliga(s); }
}

(async () => {
  await roda('fechamento no computador', testesComputador);
  await roda('recusas e casos de borda', testesRecusas);
  await roda('falha do disco', testesDiscoCheio);
  await roda('lote cortado no meio', testesLoteCortado);
  await roda('banco antigo sem a coleção', testesBancoAntigo);
  await roda('servidor na nuvem', testesNuvem);
  for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nCusto previsto fechado (parte B) OK: rota, conferência, chave de operação, coleções protegidas, queda, banco antigo e nuvem.');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
