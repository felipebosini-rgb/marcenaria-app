// Pedido de aprovação do cliente, parte 1a-B (servidor ligado de verdade): /api/aceite com a coleção, os arquivos e a versão
// do desenho presos, a resposta registrada, a chave de operação e a queda. Sem tela (vem na 1b).
// Saída ok/FALHOU, código 1 com falha. Uso: node tools/teste-aceite-servidor.js [pasta-do-servidor]
'use strict';
const crypto = require('crypto');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
const axiordos = require(path.join(PASTA, 'axiordos.js'));
let porta = 20600 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-aceite-')); pastas.push(p); return p; };
async function roda(nome, fn) { try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); } }
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
let chN = 0;
const novaChave = () => 'op' + (++chN).toString(16).padStart(24, '0');

// ---------- pedido HTTP e servidor ligado (como em teste-custo-previsto-servidor.js) ----------
function rede(porta, metodo, caminho, corpo, headers, deFora) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    // deFora: sai por 127.0.0.2, que o servidor não trata como o próprio computador (o celular da obra entra só com a chave)
    const opc = { host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h };
    if (deFora) opc.localAddress = '127.0.0.2';
    const rq = http.request(opc, (rs) => {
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
const pedido = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h, false);
const pedidoDeFora = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h, true);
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

// ---------- um .axarq de teste: ZIP com manifesto.json (o servidor só lê o manifesto) ----------
function zip(nome, conteudo) {
  const nb = Buffer.from(nome, 'utf8');
  const dados = zlib.deflateRawSync(conteudo);
  const crc = zlib.crc32(conteudo);
  const loc = Buffer.alloc(30);
  loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(8, 8);
  loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(dados.length, 18); loc.writeUInt32LE(conteudo.length, 22); loc.writeUInt16LE(nb.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(dados.length, 20); cen.writeUInt32LE(conteudo.length, 24); cen.writeUInt16LE(nb.length, 28);
  const local = Buffer.concat([loc, nb, dados]);
  const cd = Buffer.concat([cen, nb]);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10);
  fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, cd, fim]);
}
const uuidDe = (hex) => '00000000-0000-0000-0000-' + hex.padStart(12, '0');
function axarqNovo(idProjeto, i) {
  const man = { formato: 'axiordos-arq-projeto', versao_formato: 24, versao_programa: '0.1.0', criado_em: '2026-11-30T00:53:20Z',
    gravado_em: '2026-12-04T13:45:10Z', id_projeto: idProjeto, id_gravacao: uuidDe((0x100 + i).toString(16)) };
  return zip('manifesto.json', Buffer.from(JSON.stringify(man), 'utf8'));
}

// ---------- consultas e dados ----------
const todos = async (s) => (await pedido(s, 'GET', '/api/all')).j;
const docAceite = async (s, id) => ((await todos(s)).cols.aceitesCliente || {})[id] || null;
async function contaPedidos(s, projeto) {
  const c = (await todos(s)).cols.aceitesCliente || {};
  return Object.keys(c).filter((k) => c[k].projetoId === projeto).length;
}
async function abertos(s) {
  const c = (await todos(s)).cols.aceitesCliente || {};
  return Object.keys(c).filter((k) => c[k].projetoId === 'p1' && c[k].estado === 'aberto').map((k) => Object.assign({ id: k }, c[k]));
}
// o último pedido do projeto como a tela veria agora (o de maior n que não está cancelado), ou null
async function vistoUltimo(s, projetoId) {
  const c = (await todos(s)).cols.aceitesCliente || {};
  let melhor = null;
  for (const k of Object.keys(c)) {
    if (c[k].projetoId !== (projetoId || 'p1') || c[k].estado === 'cancelado') continue;
    if (!melhor || c[k].n > c[melhor].n) melhor = k;
  }
  return melhor ? { id: melhor, estado: c[melhor].estado } : null;
}
const atualAx = async (s) => ((await todos(s)).cols.axiordosProjetos || {}).p1 || {};
async function versaoDe(s, id) {
  const ax = await atualAx(s);
  return (ax.versoes || []).find((v) => v.id === id) || {};
}
const segura = (v, id) => Array.isArray(v.seguradaPor) && v.seguradaPor.includes(id);
const seqDe = async (s) => (await todos(s)).seq;
const axDe = async (s, id) => ((await todos(s)).cols.axiordosProjetos || {})[id] || {};
// uma versão nova do desenho de qualquer projeto (base '' = sem versão de referência); devolve a versão atual dele
async function enviaVersao(s, projetoId, i, base, idProjeto) {
  const r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=' + projetoId + '&base=' + base, axarqNovo(idProjeto, i));
  if (r.s !== 200) throw new Error('nova versão ' + i + ' de ' + projetoId + ': ' + r.s + ' ' + r.t);
  return (await axDe(s, projetoId)).atual;
}
const noDisco = (dados, id) => fs.existsSync(path.join(dados, 'arquivos', id));
// PNG 1x1 válido (a mesma imagem do teste-empresa.js), para a logo da empresa
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function sobe(s, nome, bytes) {
  const r = await pedido(s, 'POST', '/api/arquivo?nome=' + encodeURIComponent(nome), bytes);
  if (r.s !== 200 || !r.j || !r.j.id) throw new Error('upload de ' + nome + ': ' + r.s + ' ' + r.t);
  return r.j;
}
async function novaVersao(s, i, base, idProjeto) {
  const r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + base, axarqNovo(idProjeto, i));
  if (r.s !== 200) throw new Error('nova versão ' + i + ': ' + r.s + ' ' + r.t);
  return (await atualAx(s)).atual;
}
// o projeto p1 com 3 arquivos (2 PNG e 1 PDF), um cliente e um desenho guardado (o do modelo de teste de custo)
async function prepara(s, idProjeto) {
  const blocos = [crypto.randomBytes(300), crypto.randomBytes(300), crypto.randomBytes(300)];
  const nomes = ['sala.png', 'cozinha.png', 'medidas.pdf'];
  await pedido(s, 'POST', '/api/op', { coll: 'clientes', id: 'c1', op: 'set', data: { nome: 'Ana Souza', telefone: '(11) 99999-0000' } });
  const f = [];
  for (let i = 0; i < 3; i++) f.push(await sobe(s, nomes[i], blocos[i]));
  await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'set', data: { nome: 'Cozinha', clienteId: 'c1', valor: 18500, arquivos: f } });
  const av = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', fs.readFileSync(FIXTURE));
  if (av.s !== 200) throw new Error('versão inicial: ' + av.s + ' ' + av.t);
  const ax = await atualAx(s);
  return { f, sha: blocos.map(sha256), atual: ax.atual, v1: ax.atual, idProjeto };
}
const corpoFechar = (st, extra) => Object.assign({ chave: novaChave(), projetoId: 'p1', arquivos: [st.f[0].id, st.f[1].id, st.f[2].id],
  versao: st.atual, semDesenho: false, mostraValor: true, pessoas: [], observacao: '', ultimoVisto: null, atualVista: st.atual, valorVisto: 18500 }, extra || {});
// a resposta do cliente: a data é de um minuto atrás (dentro da tolerância do pedido)
const respostaBody = (id, v, extra) => Object.assign({ chave: novaChave(), id, v, tipo: 'aprovado', pessoa: 0, canal: 'whatsapp',
  respondeuEm: new Date(Date.now() - 60000).toISOString(), textoCliente: 'Pode seguir, aprovado.', depoisDoEnvio: true, citaPedido: true,
  semComprovante: 'Conversa só por texto' }, extra || {});

// ---------- falha do disco e queda no aceite (servidor com o gancho de teste do diário) ----------
async function testesDiscoAceite() {
  const dados = novaPasta();
  const flag = path.join(dados, 'teste-falha-diario');
  let s = await liga(dados, { KLISTOCCH_TESTE_DIARIO: '1' });
  try {
    const st = await prepara(s, 'p1');
    const corpo = corpoFechar(st);
    const seg = async () => JSON.stringify((await versaoDe(s, st.atual)).seguradaPor || null);
    let sq = await seqDe(s);
    const segAntes = await seg();
    fs.writeFileSync(flag, '1');
    let r = await pedido(s, 'POST', '/api/aceite/fechar', corpo);
    fs.unlinkSync(flag);
    confere('12. falha do disco no fechar: 503 ou 507 gravacao, seq igual, nenhum pedido, versão sem segurar',
      (r.s === 503 || r.s === 507) && !!r.j && r.j.erro === 'gravacao' && (await seqDe(s)) === sq && (await contaPedidos(s, 'p1')) === 0 && (await seg()) === segAntes, r.t);
    r = await pedido(s, 'POST', '/api/aceite/fechar', corpo);
    confere('12. a mesma chave fecha depois da falha: 200, nº 1, sem X-Op-Repetida', r.s === 200 && r.j.n === 1 && r.h['x-op-repetida'] === undefined, r.t);
    const idP = r.j && r.j.id;
    const d = await docAceite(s, idP);
    const corpoR = respostaBody(idP, d.v, { tipo: 'mudanca', textoCliente: 'Quero outra cor.' });
    sq = await seqDe(s);
    const segP = await seg();
    fs.writeFileSync(flag, '1');
    r = await pedido(s, 'POST', '/api/aceite/resposta', corpoR);
    fs.unlinkSync(flag);
    const d2 = await docAceite(s, idP);
    confere('12. falha do disco na resposta (mudança): 503 ou 507, seq igual, pedido igual, versão ainda segurada',
      (r.s === 503 || r.s === 507) && !!r.j && r.j.erro === 'gravacao' && (await seqDe(s)) === sq && JSON.stringify(d2) === JSON.stringify(d) && (await seg()) === segP && segP !== 'null', r.t);
    r = await pedido(s, 'POST', '/api/aceite/resposta', corpoR);
    confere('12. a mesma chave registra a mudança depois da falha: 200, sem X-Op-Repetida', r.s === 200 && r.j.estado === 'mudanca' && r.h['x-op-repetida'] === undefined, r.t);
    confere('12. a mudança solta a versão', !segura(await versaoDe(s, st.atual), idP), JSON.stringify(await versaoDe(s, st.atual)));

    // queda no meio do lote: a última linha do diário cortada; ao ligar, nem o pedido nem o segurar
    await esp(1000); // o db.json sai 300 ms depois da gravação: o próximo lote fica só no diário
    const diario = path.join(dados, 'diario.jsonl');
    const antes = fs.existsSync(diario) ? fs.statSync(diario).size : 0;
    const corpo2 = corpoFechar(st, { ultimoVisto: await vistoUltimo(s) });
    r = await pedido(s, 'POST', '/api/aceite/fechar', corpo2);
    const idN2 = r.j && r.j.id;
    confere('12. fecha nº 2 antes da queda', r.s === 200 && r.j.n === 2, r.t);
    await matar(s);
    const lote = fs.readFileSync(diario).subarray(antes);
    confere('12. o lote do nº 2 está no diário (o db.json ainda não o levou)', lote.toString('utf8').includes(idN2), lote.toString('utf8').slice(0, 160));
    fs.truncateSync(diario, antes + Math.floor(lote.length / 2));
    s = await liga(dados);
    confere('12. queda com a última linha cortada: nem o pedido nº 2 nem o segurar da versão',
      (await docAceite(s, idN2)) === null && !segura(await versaoDe(s, st.atual), idN2), JSON.stringify(await docAceite(s, idN2)));
    r = await pedido(s, 'POST', '/api/aceite/fechar', corpo2);
    confere('12. a mesma chave fecha de novo depois da queda: nº 2, sem X-Op-Repetida', r.s === 200 && r.j.n === 2 && r.h['x-op-repetida'] === undefined, r.t);
  } finally { await desliga(s); }
}

// ---------- banco antigo, sem a coleção aceitesCliente ----------
async function testesBancoSemAceite() {
  const dados = novaPasta();
  let s = await liga(dados);
  let st;
  try {
    st = await prepara(s, 'p1');
    await esp(1000); // o db.json sai 300 ms depois da gravação
  } finally { await desliga(s); }
  const arq = path.join(dados, 'db.json');
  const banco = JSON.parse(fs.readFileSync(arq, 'utf8'));
  if (!banco.cols) throw new Error('db.json sem o campo cols');
  delete banco.cols.aceitesCliente;
  fs.writeFileSync(arq, JSON.stringify(banco));
  s = await liga(dados);
  try {
    const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st));
    confere('13. banco antigo sem a coleção aceitesCliente: liga e fecha, nº 1', r.s === 200 && r.j.n === 1, r.t);
  } finally { await desliga(s); }
}

// ---------- o documento de um pedido com 4 arquivos (informação: o tamanho em bytes) ----------
async function testesDocumentoQuatro() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    const st = await prepara(s, 'p1');
    const extra = await sobe(s, 'extra.png', crypto.randomBytes(300));
    await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'update', data: { arquivos: [st.f[0], st.f[1], st.f[2], extra] } });
    const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[0].id, st.f[1].id, st.f[2].id, extra.id] }));
    confere('15. pedido com 4 arquivos: 200 e 4 arquivos no documento', r.s === 200 && !!r.j.pedido && r.j.pedido.arquivos.length === 4, r.t);
    const doc = await docAceite(s, r.j.id);
    console.log('info  documento do pedido com 4 arquivos: ' + Buffer.byteLength(JSON.stringify(doc), 'utf8') + ' bytes');
  } finally { await desliga(s); }
}

// ---------- parte S: foto da conversa no WhatsApp e pessoas do pedido (servidor ligado, com as regras de agora) ----------
async function testesFotoDaConversa() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    const st = await prepara(s, 'p1');
    // um pedido novo com as pessoas dadas (o cliente entra sozinho); o último visto vem do servidor, como a tela leria
    const novo = async (pessoas) => {
      const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { pessoas: pessoas || [], ultimoVisto: await vistoUltimo(s, 'p1') }));
      if (r.s !== 200 || !r.j || !r.j.id) throw new Error('fechar pedido: ' + r.s + ' ' + r.t);
      return r.j.id;
    };
    // a resposta usa a versão atual do pedido (v) lida agora
    const responde = async (id, extra) => pedido(s, 'POST', '/api/aceite/resposta', respostaBody(id, (await docAceite(s, id)).v, extra || {}));
    const conjuge = [{ nome: 'Carlos Souza', vinculo: 'conjuge', telefone: '(11) 98888-7777' }];

    const idA = await novo(conjuge);
    let doc = await docAceite(s, idA);
    confere('S. pedido com cônjuge na lista: cliente e cônjuge no documento', !!doc && doc.pessoas.length === 2 && doc.pessoas[0].vinculo === 'cliente' && doc.pessoas[1].vinculo === 'conjuge', JSON.stringify(doc && doc.pessoas));
    let r = await responde(idA, { semComprovante: '' });
    confere('S. WhatsApp sem foto e sem motivo: 422 com a mensagem certa', r.s === 422 && !!r.j && r.j.erro === 'sem_comprovante' && r.j.mensagem === 'Anexe a foto da conversa ou escreva por que não tem.', r.t);
    r = await responde(idA, { semComprovante: '   \t  ' });
    confere('S. WhatsApp com só espaços no motivo: 422', r.s === 422 && !!r.j && r.j.erro === 'sem_comprovante', r.t);
    doc = await docAceite(s, idA);
    confere('S. a recusa não grava nada: o pedido segue aberto e sem resposta', !!doc && doc.estado === 'aberto' && doc.resposta === null, JSON.stringify(doc && doc.estado));
    r = await responde(idA, { canal: 'pessoalmente', textoCliente: '', semComprovante: '' });
    confere('S. pessoalmente sem foto nem motivo: 200 e aprovado', r.s === 200 && !!r.j && r.j.estado === 'aprovado', r.t);

    const idB = await novo([]);
    r = await responde(idB, { semComprovante: '  Só pelo\tWhatsApp  ' });
    doc = await docAceite(s, idB);
    confere('S. WhatsApp com motivo: 200 e o motivo gravado já limpo', r.s === 200 && !!doc && !!doc.resposta && doc.resposta.semComprovante === 'Só pelo WhatsApp', r.t);

    const bytes = crypto.randomBytes(300);
    const foto = await sobe(s, 'conversa.png', bytes);
    const idC = await novo([]);
    r = await responde(idC, { comprovante: foto.id, semComprovante: '' });
    doc = await docAceite(s, idC);
    confere('S. WhatsApp com foto: 200 e o comprovante guarda o sha256 do arquivo', r.s === 200 && !!doc && !!doc.resposta && !!doc.resposta.comprovante &&
      doc.resposta.comprovante.id === foto.id && doc.resposta.comprovante.sha256 === sha256(bytes), r.t);
    const rDel = await pedido(s, 'DELETE', '/api/arquivo/' + foto.id);
    confere('S. apagar a foto da conversa presa: 409 com o texto exato', rDel.s === 409 && !!rDel.j &&
      rDel.j.mensagem === 'Este arquivo é o comprovante do pedido de aprovação nº ' + (doc && doc.n) + ' e não pode ser apagado.', rDel.t);

    // quem respondeu não estava na lista: a pessoa vai com foraDaLista
    const idD = await novo(conjuge);
    r = await responde(idD, { pessoa: 'outra', quem: 'Vó Ana', vinculo: 'outro', canal: 'telefone', textoCliente: 'Falei com a vó.', semComprovante: 'Não tinha como fotografar.' });
    doc = await docAceite(s, idD);
    confere('S. resposta de outra pessoa: 200 e fica foraDaLista', r.s === 200 && !!doc && !!doc.resposta && doc.resposta.foraDaLista === true && doc.resposta.quem === 'Vó Ana', JSON.stringify(doc && doc.resposta));

    // o cônjuge da lista responde: não fica fora da lista
    const idE = await novo(conjuge);
    r = await responde(idE, { pessoa: 1, canal: 'telefone', textoCliente: 'Pode seguir.', semComprovante: 'Ligou para o escritório.' });
    doc = await docAceite(s, idE);
    confere('S. cônjuge da lista responde: 200, o nome da lista e não fica fora da lista', r.s === 200 && !!doc && !!doc.resposta && doc.resposta.foraDaLista === false && doc.resposta.quem === 'Carlos Souza', JSON.stringify(doc && doc.resposta));

    // a correção de pedido anulado segue a mesma regra
    const ra = await pedido(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id: idE, v: doc.v, motivo: 'Cliente quer corrigir' });
    confere('S. anular o pedido aprovado: 200', ra.s === 200 && !!ra.j && ra.j.estado === 'anulado', ra.t);
    r = await responde(idE, { tipo: 'mudanca', textoCliente: 'Pediu mudança.', semComprovante: '' });
    confere('S. correção de anulado pelo WhatsApp sem foto e sem motivo: 422', r.s === 422 && !!r.j && r.j.erro === 'sem_comprovante', r.t);
    r = await responde(idE, { tipo: 'mudanca', textoCliente: 'Pediu mudança.', semComprovante: 'Mandou de novo pelo WhatsApp.' });
    confere('S. a mesma correção com motivo: 200 e mudança', r.s === 200 && !!r.j && r.j.estado === 'mudanca', r.t);
    doc = await docAceite(s, idE);
    confere('S. a correção leva a resposta anulada ao histórico', !!doc && Array.isArray(doc.respostasAnuladas) && doc.respostasAnuladas.length === 1, JSON.stringify(doc && doc.respostasAnuladas));
  } finally { await desliga(s); }
}

// ---------- servidor na nuvem: quem fecha e registra é o usuário; anular só o administrador; sem sessão, 401 ----------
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
function nv(s, metodo, caminho, corpo, cookie) {
  const h = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  if (cookie) h.cookie = cookie;
  return rede(s.porta, metodo, caminho, corpo, h);
}
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  const c = String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return c;
}
async function testesNuvemAceite() {
  const dados = novaPasta();
  const s = await ligaNuvem(dados);
  try {
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
    const ana = await entra(s, 'ana', 'ana-senha-boa-1');
    const todosNv = async (c) => (await nv(s, 'GET', '/api/all', undefined, c)).j;
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Ana Souza', telefone: '(11) 99999-0000' } }, adm);
    const up = await nv(s, 'POST', '/api/arquivo?nome=' + encodeURIComponent('sala.png'), crypto.randomBytes(300), adm);
    if (up.s !== 200 || !up.j || !up.j.id) throw new Error('upload na nuvem: ' + up.s + ' ' + up.t);
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', clienteId: 'c1', valor: 18500, arquivos: [up.j] } }, adm);
    const av = await nv(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', fs.readFileSync(FIXTURE), adm);
    if (av.s !== 200) throw new Error('versão na nuvem: ' + av.s + ' ' + av.t);
    const atual = (((await todosNv(adm)).cols.axiordosProjetos || {}).p1 || {}).atual;
    const corpo = { chave: novaChave(), projetoId: 'p1', arquivos: [up.j.id], versao: atual, semDesenho: false, mostraValor: true, pessoas: [], observacao: '', ultimoVisto: null, atualVista: atual, valorVisto: 18500 };
    let r = await nv(s, 'POST', '/api/aceite/fechar', corpo, ana);
    confere('14. usuário comum fecha: 200 e o autor é o nome dele (Ana)', r.s === 200 && !!r.j.pedido && r.j.pedido.criadoPor === 'Ana', r.s + ' ' + r.t);
    const id = r.j && r.j.id;
    r = await nv(s, 'POST', '/api/aceite/enviado', { chave: novaChave(), id, pessoa: 0 }, ana);
    const doc1 = ((await todosNv(adm)).cols.aceitesCliente || {})[id] || {};
    confere('14. usuário comum envia: o envio leva o nome dele', r.s === 200 && (doc1.envios || []).some((e) => e.por === 'Ana'), r.t);
    r = await nv(s, 'POST', '/api/aceite/resposta', respostaBody(id, doc1.v, {}), ana);
    confere('14. usuário comum registra a resposta: 200 e aprovado', r.s === 200 && r.j.estado === 'aprovado', r.t);
    const doc2 = ((await todosNv(adm)).cols.aceitesCliente || {})[id] || {};
    confere('14. a resposta leva o nome de quem registrou (Ana)', !!doc2.resposta && doc2.resposta.registradoPor === 'Ana', JSON.stringify(doc2.resposta && doc2.resposta.registradoPor));
    r = await nv(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id, v: doc2.v, motivo: 'teste' }, ana);
    confere('14. anular por usuário comum: 403 so_admin', r.s === 403 && r.j.erro === 'so_admin', r.t);
    r = await nv(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id, v: doc2.v, motivo: 'Cliente pediu para refazer' }, adm);
    confere('14. anular por administrador: 200 e anulado', r.s === 200 && r.j.estado === 'anulado', r.t);
    r = await nv(s, 'POST', '/api/aceite/fechar', corpo);
    confere('14. sem sessão: 401', r.s === 401, r.s + ' ' + r.t);
  } finally { await desliga(s); }
}

// ---------- correção depois da anulação, versão que sumiu, pedido mais novo, celular, arquivo tirado do projeto ----------
async function testesCorrecaoAnulado(s, st, dados) {
  // um projeto com um arquivo e uma versão do desenho (o manifesto leva o id do projeto da fixture, como nos outros testes)
  async function projeto(pid, i) {
    const f = await sobe(s, pid + '.png', crypto.randomBytes(300));
    const r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: 'Cozinha ' + pid, clienteId: 'c1', valor: 18500, arquivos: [f] } });
    if (r.s !== 200) throw new Error('projeto ' + pid + ': ' + r.s + ' ' + r.t);
    const v = await enviaVersao(s, pid, i, '', st.idProjeto);
    return { pid, f, v };
  }
  const fecha = async (pr, extra) => {
    const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, Object.assign({ projetoId: pr.pid, arquivos: [pr.f.id], versao: pr.v, atualVista: pr.v, ultimoVisto: await vistoUltimo(s, pr.pid) }, extra || {})));
    if (r.s !== 200) throw new Error('fechar ' + pr.pid + ': ' + r.s + ' ' + r.t);
    return r.j;
  };
  const doc = (id) => docAceite(s, id);
  // a versão do projeto do pedido (versaoDe lê só o p1)
  const versaoDoPedido = async (pid, vid) => ((await axDe(s, pid)).versoes || []).find((v) => v.id === vid) || {};
  const anula = async (id, motivo) => pedido(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id, v: (await doc(id)).v, motivo });
  const resp = async (id, extra) => pedido(s, 'POST', '/api/aceite/resposta', respostaBody(id, (await doc(id)).v, extra));
  const celular = { 'x-chave': '222222' };

  await roda('16. segunda-feira: mudança por engano, anulada na terça, a resposta certa entra no próprio pedido', async () => {
    const pr = await projeto('p31', 400);
    const id = (await fecha(pr)).id;
    const comp = await sobe(s, 'conversa-31.png', crypto.randomBytes(200));
    let r = await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança', comprovante: comp.id, semComprovante: '' });
    confere('16. mudança por engano: 200 e estado mudanca', r.s === 200 && r.j.estado === 'mudanca', r.t);
    const entre = new Date().toISOString();
    r = await anula(id, 'Registro por engano');
    confere('16. anulada: 200, e a resposta devolvida traz o pedido anulado', r.s === 200 && r.j.estado === 'anulado' && !!r.j.pedido && r.j.pedido.estado === 'anulado', r.t);
    confere('16. anular solta a versão', !segura(await versaoDoPedido(pr.pid, pr.v), id), JSON.stringify(await versaoDoPedido(pr.pid, pr.v)));
    const d1 = await doc(id);
    const rc = await pedido(s, 'DELETE', '/api/arquivo/' + comp.id);
    confere('16. comprovante da resposta anulada: apagar dá 409 com o texto exato', rc.s === 409 && !!rc.j && rc.j.mensagem === 'Este arquivo é o comprovante do pedido de aprovação nº ' + d1.n + ' e não pode ser apagado.', rc.t);
    const gc = await pedidoDeFora(s, 'GET', '/arquivo/' + comp.id, undefined, celular);
    confere('16. comprovante da resposta anulada: 403 para o celular da obra', gc.s === 403, gc.s);
    const corpoCerto = respostaBody(id, d1.v, { textoCliente: 'Pode seguir, aprovado.', respondeuEm: entre });
    r = await pedido(s, 'POST', '/api/aceite/resposta', corpoCerto);
    confere('16. resposta certa no próprio pedido: 200, aprovado, com o pedido no retorno', r.s === 200 && r.j.estado === 'aprovado' && !!r.j.pedido && r.j.pedido.estado === 'aprovado', r.t);
    const d2 = await doc(id);
    confere('16. o pedido guarda a resposta certa, anulado null e a errada no histórico',
      !!d2.resposta && d2.resposta.tipo === 'aprovado' && d2.resposta.respondeuEm === entre && d2.anulado === null &&
      Array.isArray(d2.respostasAnuladas) && d2.respostasAnuladas.length === 1 && d2.respostasAnuladas[0].resposta.tipo === 'mudanca' &&
      d2.respostasAnuladas[0].anulado.motivo === 'Registro por engano', JSON.stringify(d2));
    confere('16. a versão volta a ser presa pelo pedido', segura(await versaoDoPedido(pr.pid, pr.v), id), JSON.stringify(await versaoDoPedido(pr.pid, pr.v)));
    const rr = await pedido(s, 'POST', '/api/aceite/resposta', corpoCerto);
    confere('16. mesma chave da correção: resposta guardada, X-Op-Repetida e o pedido', rr.s === 200 && rr.h['x-op-repetida'] === '1' && !!rr.j.pedido && rr.j.pedido.estado === 'aprovado', rr.t);
    const rc2 = await pedido(s, 'DELETE', '/api/arquivo/' + comp.id);
    confere('16. comprovante antigo continua com 409 ao apagar depois da correção', rc2.s === 409, rc2.t);
  });

  await roda('16b. versão que sumiu da lista: a correção dá 409 versao_sumiu e nada muda', async () => {
    const pr = await projeto('p32', 500);
    const id = (await fecha(pr)).id;
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança' });
    await anula(id, 'Engano');
    let v = pr.v;
    for (let i = 0; i < 11; i++) v = await enviaVersao(s, 'p32', 501 + i, v, st.idProjeto);
    const antes = JSON.stringify(await doc(id));
    const sq = await seqDe(s);
    const r = await resp(id, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16b. versão que sumiu: 409 versao_sumiu com a mensagem nova', r.s === 409 && !!r.j && r.j.erro === 'versao_sumiu' &&
      r.j.mensagem === 'A versão do desenho deste pedido não está mais guardada. Feche um pedido novo e peça a resposta do cliente nele.', r.t);
    confere('16b. nada muda: o pedido e a seq iguais', JSON.stringify(await doc(id)) === antes && (await seqDe(s)) === sq, '');
  });

  await roda('16c. anulado que não é o último: 409 estado com a mensagem', async () => {
    const pr = await projeto('p33', 600);
    const id = (await fecha(pr)).id;
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança' });
    await anula(id, 'Engano');
    const n2 = await fecha(pr);
    confere('16c. pedido nº 2 fechado depois da anulação', n2.n === 2, JSON.stringify(n2));
    const r = await resp(id, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16c. anulado com pedido mais novo: 409 estado com a mensagem', r.s === 409 && !!r.j && r.j.erro === 'estado' &&
      r.j.mensagem === 'A resposta do pedido nº 1 foi anulada e já existe um pedido mais novo. Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.', r.t);
  });

  await roda('16d. cancelar e anular devolvem o pedido, também na repetida', async () => {
    const pr = await projeto('p35', 700);
    const id = (await fecha(pr)).id;
    const cc = { chave: novaChave(), id, v: (await doc(id)).v, motivo: 'Cliente desistiu' };
    let r = await pedido(s, 'POST', '/api/aceite/cancelar', cc);
    confere('16d. cancelar: 200 e o pedido cancelado no retorno', r.s === 200 && r.j.estado === 'cancelado' && !!r.j.pedido && r.j.pedido.estado === 'cancelado', r.t);
    r = await pedido(s, 'POST', '/api/aceite/cancelar', cc);
    confere('16d. cancelar repetido: X-Op-Repetida e o pedido', r.s === 200 && r.h['x-op-repetida'] === '1' && !!r.j.pedido && r.j.pedido.estado === 'cancelado', r.t);
    const pr2 = await projeto('p37', 701);
    const id2 = (await fecha(pr2)).id;
    await resp(id2, { textoCliente: 'Pode seguir, aprovado.' });
    const an = { chave: novaChave(), id: id2, v: (await doc(id2)).v, motivo: 'Refazer' };
    r = await pedido(s, 'POST', '/api/aceite/anular', an);
    confere('16d. anular: 200 e o pedido anulado no retorno', r.s === 200 && r.j.estado === 'anulado' && !!r.j.pedido && r.j.pedido.estado === 'anulado', r.t);
    r = await pedido(s, 'POST', '/api/aceite/anular', an);
    confere('16d. anular repetido: X-Op-Repetida e o pedido', r.s === 200 && r.h['x-op-repetida'] === '1' && !!r.j.pedido && r.j.pedido.estado === 'anulado', r.t);
  });

  await roda('10b. celular da obra: 403 nas cinco rotas do aceite', async () => {
    for (const rota of ['fechar', 'enviado', 'resposta', 'cancelar', 'anular']) {
      const r = await pedidoDeFora(s, 'POST', '/api/aceite/' + rota, {}, celular);
      confere('10b. campo: POST /api/aceite/' + rota + ' 403', r.s === 403, r.s + ' ' + r.t);
    }
  });

  await roda('11b. arquivo tirado do projeto depois do pedido vai para a lixeira no delete; o que segue no projeto não', async () => {
    const f1 = await sobe(s, 'ficou-36.png', crypto.randomBytes(200));
    const f2 = await sobe(s, 'tirado-36.png', crypto.randomBytes(200));
    const f3 = await sobe(s, 'anexo-36.png', crypto.randomBytes(200));
    let r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p36', op: 'set', data: { nome: 'Sala p36', clienteId: 'c1', valor: 18500, arquivos: [f1, f2, f3] } });
    if (r.s !== 200) throw new Error('projeto p36: ' + r.s + ' ' + r.t);
    const v = await enviaVersao(s, 'p36', 800, '', st.idProjeto);
    const j = await fecha({ pid: 'p36', f: f1, v }, { arquivos: [f1.id, f2.id] });
    confere('11b. pedido com dois arquivos: nº 1', j.n === 1, JSON.stringify(j));
    r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p36', op: 'update', data: { arquivos: [f1, f3] } });
    confere('11b. f2 tirado do projeto, mas o pedido ainda o leva: apagar dá 409', r.s === 200 && (await pedido(s, 'DELETE', '/api/arquivo/' + f2.id)).s === 409, r.t);
    r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p36', op: 'delete' });
    confere('11b. exclusão do projeto: 200', r.s === 200, r.s + ' ' + r.t);
    confere('11b. o arquivo que só o pedido levava foi para a lixeira', fs.existsSync(path.join(dados, 'arquivos', 'lixeira', f2.id)), '');
    confere('11b. os que seguem no projeto ficam fora da lixeira', fs.existsSync(path.join(dados, 'arquivos', f1.id)) && fs.existsSync(path.join(dados, 'arquivos', f3.id)) &&
      !fs.existsSync(path.join(dados, 'arquivos', 'lixeira', f1.id)) && !fs.existsSync(path.join(dados, 'arquivos', 'lixeira', f3.id)), '');
  });

  await roda('16e. tela viu o anulado; alguém corrige para aprovado; o fechar com o que viu: 409 mudou e nada gravado', async () => {
    const pr = await projeto('p41', 1000);
    const id = (await fecha(pr)).id;
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança' });
    await anula(id, 'Engano');
    const viu = await vistoUltimo(s, 'p41');
    confere('16e. a tela viu o nº 1 anulado', !!viu && viu.id === id && viu.estado === 'anulado', JSON.stringify(viu));
    const r1 = await resp(id, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16e. correção para aprovado: 200', r1.s === 200 && r1.j.estado === 'aprovado', r1.t);
    const sq = await seqDe(s);
    const antes = JSON.stringify(await doc(id));
    const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { projetoId: 'p41', arquivos: [pr.f.id], versao: pr.v, atualVista: pr.v, ultimoVisto: viu }));
    confere('16e. fechar com o que a tela viu (anulado) depois da correção: 409 mudou', r.s === 409 && !!r.j && r.j.erro === 'mudou', r.t);
    confere('16e. nada gravado: seq e pedido iguais', (await seqDe(s)) === sq && JSON.stringify(await doc(id)) === antes, '');
  });

  await roda('16f. nº 1 anulado e nº 2 fechado: a correção dá 409 com o texto novo; cancelar o nº 2 libera a correção, que prende a versão de novo', async () => {
    const pr = await projeto('p42', 1001);
    const id1 = (await fecha(pr)).id;
    await resp(id1, { tipo: 'mudanca', textoCliente: 'Pediu mudança' });
    await anula(id1, 'Engano');
    const n2 = await fecha(pr);
    confere('16f. nº 2 fechado depois da anulação', n2.n === 2, JSON.stringify(n2));
    let r = await resp(id1, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16f. nº 1 anulado com nº 2 aberto: 409 estado com o texto novo', r.s === 409 && !!r.j && r.j.erro === 'estado' &&
      r.j.mensagem === 'A resposta do pedido nº 1 foi anulada e já existe um pedido mais novo. Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.', r.t);
    r = await pedido(s, 'POST', '/api/aceite/cancelar', { chave: novaChave(), id: n2.id, v: (await doc(n2.id)).v, motivo: 'Refazer o pedido' });
    confere('16f. cancelar o nº 2: 200', r.s === 200 && r.j.estado === 'cancelado', r.t);
    r = await resp(id1, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16f. corrigir o nº 1 depois de cancelar o nº 2: 200 e aprovado', r.s === 200 && r.j.estado === 'aprovado', r.t);
    confere('16f. versão presa de novo pelo nº 1', segura(await versaoDoPedido(pr.pid, pr.v), id1), JSON.stringify(await versaoDoPedido(pr.pid, pr.v)));
  });

  await roda('16g. corrigir com a mesma foto do pedido anulado: 200; anexo do projeto como comprovante: 422', async () => {
    const pr = await projeto('p43', 1002);
    const id = (await fecha(pr)).id;
    const foto = await sobe(s, 'conversa-43.png', crypto.randomBytes(200));
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança', comprovante: foto.id, semComprovante: '' });
    await anula(id, 'Engano');
    let r = await resp(id, { textoCliente: 'Pode seguir, aprovado.', comprovante: pr.f.id, semComprovante: '' });
    confere('16g. anexo do projeto como comprovante na correção: 422 comprovante', r.s === 422 && !!r.j && r.j.erro === 'comprovante', r.t);
    r = await resp(id, { textoCliente: 'Pode seguir, aprovado.', comprovante: foto.id, semComprovante: '' });
    confere('16g. a mesma foto na correção: 200 e aprovado', r.s === 200 && r.j.estado === 'aprovado', r.t);
    const d = await doc(id);
    confere('16g. o comprovante da correção é a mesma foto', !!d.resposta && !!d.resposta.comprovante && d.resposta.comprovante.id === foto.id, JSON.stringify(d.resposta));
  });

  await roda('16h. correção com foto nova: o celular da obra recebe 403 na foto antiga, que segue no histórico', async () => {
    const pr = await projeto('p44', 1003);
    const id = (await fecha(pr)).id;
    const velha = await sobe(s, 'conversa-44a.png', crypto.randomBytes(200));
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança', comprovante: velha.id, semComprovante: '' });
    await anula(id, 'Engano');
    const nova = await sobe(s, 'conversa-44b.png', crypto.randomBytes(200));
    const r = await resp(id, { textoCliente: 'Pode seguir, aprovado.', comprovante: nova.id, semComprovante: '' });
    confere('16h. correção com foto nova: 200', r.s === 200, r.t);
    const gc = await pedidoDeFora(s, 'GET', '/arquivo/' + velha.id, undefined, { 'x-chave': '222222' });
    confere('16h. foto antiga (no histórico) para o celular: 403', gc.s === 403, gc.s);
    const gn = await pedidoDeFora(s, 'GET', '/arquivo/' + nova.id, undefined, { 'x-chave': '222222' });
    confere('16h. foto nova (comprovante atual) para o celular: 403', gn.s === 403, gn.s);
  });

  await roda('16i. excluir o projeto com comprovante no histórico e outro na resposta: os dois vão para a lixeira', async () => {
    const pr = await projeto('p45', 1004);
    const id = (await fecha(pr)).id;
    const c1 = await sobe(s, 'conversa-45a.png', crypto.randomBytes(200));
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança', comprovante: c1.id, semComprovante: '' });
    await anula(id, 'Engano');
    const c2 = await sobe(s, 'conversa-45b.png', crypto.randomBytes(200));
    const r1 = await resp(id, { textoCliente: 'Pode seguir, aprovado.', comprovante: c2.id, semComprovante: '' });
    confere('16i. correção com outra foto: 200', r1.s === 200, r1.t);
    const r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p45', op: 'delete' });
    confere('16i. exclusão do projeto: 200', r.s === 200, r.s + ' ' + r.t);
    confere('16i. comprovante do histórico na lixeira', fs.existsSync(path.join(dados, 'arquivos', 'lixeira', c1.id)), '');
    confere('16i. comprovante da resposta na lixeira', fs.existsSync(path.join(dados, 'arquivos', 'lixeira', c2.id)), '');
  });

  await roda('16j. duas correções ao mesmo tempo com a mesma foto e chaves diferentes (mesma versão lida): uma 200, outra 409; uma entrada só no histórico', async () => {
    const pr = await projeto('p46', 1005);
    const id = (await fecha(pr)).id;
    const foto = await sobe(s, 'conversa-46.png', crypto.randomBytes(200));
    await resp(id, { tipo: 'mudanca', textoCliente: 'Pediu mudança', comprovante: foto.id, semComprovante: '' });
    await anula(id, 'Engano');
    const v = (await doc(id)).v;
    const corpo = (texto) => respostaBody(id, v, { textoCliente: texto, comprovante: foto.id, semComprovante: '' });
    const [a, b] = await Promise.all([
      pedido(s, 'POST', '/api/aceite/resposta', corpo('Pode seguir, aprovado.')),
      pedido(s, 'POST', '/api/aceite/resposta', corpo('Pode seguir, aprovado, ok.')),
    ]);
    const oks = [a, b].filter((z) => z.s === 200);
    const nos = [a, b].filter((z) => z.s !== 200);
    confere('16j. uma correção 200 e a outra 409 (estado ou versao)', oks.length === 1 && nos.length === 1 && nos[0].s === 409 && !!nos[0].j &&
      (nos[0].j.erro === 'estado' || nos[0].j.erro === 'versao'), [a, b].map((z) => z.s + ' ' + z.t).join(' | '));
    const d = await doc(id);
    confere('16j. uma entrada só no histórico (a resposta errada)', d.estado === 'aprovado' && Array.isArray(d.respostasAnuladas) && d.respostasAnuladas.length === 1,
      JSON.stringify(d.respostasAnuladas && d.respostasAnuladas.length));
  });

  await roda('16l. nº 1 anulado e nº 2 aprovado: a correção do nº 1 dá 409 estado com o texto de pedido já respondido', async () => {
    const pr = await projeto('p48', 1007);
    const id1 = (await fecha(pr)).id;
    await resp(id1, { tipo: 'mudanca', textoCliente: 'Pediu mudança' });
    await anula(id1, 'Engano');
    const n2 = await fecha(pr);
    confere('16l. nº 2 fechado depois da anulação', n2.n === 2, JSON.stringify(n2));
    const ra = await resp(n2.id, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16l. nº 2 aprovado: 200', ra.s === 200 && ra.j.estado === 'aprovado', ra.t);
    const antes = JSON.stringify(await doc(id1));
    const r = await resp(id1, { textoCliente: 'Pode seguir, aprovado.' });
    confere('16l. nº 1 anulado com nº 2 aprovado: 409 estado com o texto novo', r.s === 409 && !!r.j && r.j.erro === 'estado' &&
      r.j.mensagem === 'A resposta do pedido nº 1 foi anulada e já existe um pedido mais novo. Feche um pedido novo para registrar outra resposta.', r.t);
    confere('16l. nada muda no nº 1', JSON.stringify(await doc(id1)) === antes, '');
  });

  await roda('16k. correção para mudança: a versão não fica presa', async () => {
    const pr = await projeto('p47', 1006);
    const id = (await fecha(pr)).id;
    await resp(id, { tipo: 'aprovado', textoCliente: 'Pode seguir, aprovado.' });
    await anula(id, 'Engano');
    confere('16k. anulado: versão solta', !segura(await versaoDoPedido(pr.pid, pr.v), id), JSON.stringify(await versaoDoPedido(pr.pid, pr.v)));
    const r = await resp(id, { tipo: 'mudanca', textoCliente: 'Quer trocar a cor.' });
    confere('16k. correção para mudança: 200 e estado mudanca', r.s === 200 && r.j.estado === 'mudanca', r.t);
    confere('16k. mudança não prende a versão', !segura(await versaoDoPedido(pr.pid, pr.v), id), JSON.stringify(await versaoDoPedido(pr.pid, pr.v)));
  });
}

// ---------- previsto preenchido: o pedido guarda {id, n} do custo previsto fechado pela rota /api/custo/fechar ----------
async function testesPrevistoNoPedido(s, st) {
  const CH9 = (n) => 'op' + n.toString(16).padStart(24, '0');
  const envia = (b) => pedido(s, 'POST', '/api/op', b);
  const custo = () => ({
    itens: [
      { desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, metros: 0, pecas: 0 }, qtd: 0, qtdManual: false },
      { desc: 'Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { area: 0, metros: 109.1, pecas: 0 } },
      { desc: 'Dobradiça', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 40 } },
    ],
    perda: 15, folga: 10, mult: 2.2, rt: null, horas: { producao: 20, montagem: 0, valorHora: 45 }, arquivo: null,
  });
  const visto = { total: 3264.8, itens: [{ qtd: 6, preco: 318 }, { qtd: 120, preco: 0.84 }, { qtd: 40, preco: 8.9 }] };
  const materiais = {
    mdf: { nome: 'MDF 18', unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, preco: 318, precoOrigem: 'nota', precoEm: '2026-12-01', fornecedor: 'Madeireira Exemplo', historico: [{ notaId: 'NFE-1' }] },
    fita: { nome: 'Fita de borda', unidade: 'm', preco: 0.84, precoOrigem: 'manual', precoEm: '2026-12-01' },
    dob: { nome: 'Dobradiça', unidade: 'un', preco: 8.9, precoOrigem: 'manual', precoEm: '2026-12-01' },
  };
  for (const [id, data] of Object.entries(materiais)) {
    const r = await envia({ op: 'set', coll: 'materiais', id, data });
    if (r.s !== 200) throw new Error('matéria ' + id + ': ' + r.s + ' ' + r.t);
  }
  const f = await sobe(s, 'p40.png', crypto.randomBytes(300));
  let r = await envia({ op: 'set', coll: 'projetos', id: 'p40', data: { nome: 'Cozinha p40', clienteId: 'c1', valor: 18500, arquivos: [f] } });
  if (r.s !== 200) throw new Error('projeto p40: ' + r.s + ' ' + r.t);
  const versao = await enviaVersao(s, 'p40', 900, '', st.idProjeto);
  const todosJ = (await pedido(s, 'GET', '/api/all')).j;
  r = await pedido(s, 'POST', '/api/custo/fechar', { projetoId: 'p40', chave: CH9(9001), v: Number(todosJ.cols.projetos.p40.v) || 0, previstoVisto: '', visto, motivo: '', custo: custo() });
  confere('previsto: fechado pela rota /api/custo/fechar com 3.264,80 (nº 1)', r.s === 200 && r.j.total === 3264.8 && r.j.n === 1 && !!r.j.id, r.t);
  const prevId = r.j && r.j.id;
  const f2 = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { projetoId: 'p40', arquivos: [f.id], versao, atualVista: versao, ultimoVisto: await vistoUltimo(s, 'p40') }));
  confere('previsto: o pedido leva {id, n} do custo previsto fechado', f2.s === 200 && !!f2.j.pedido && JSON.stringify(f2.j.pedido.previsto) === JSON.stringify({ id: prevId, n: 1 }), f2.t);
}

async function main() {
  const dados = novaPasta();
  const st = {};
  let s = await liga(dados);
  try {
    await roda('preparo', async () => {
      const manifestoFixture = await axiordos.lerManifesto(FIXTURE);
      Object.assign(st, await prepara(s, manifestoFixture.idProjeto));
    });

    await roda('1 e 2. fechar com 3 arquivos e a versão atual; campos forjados ignorados', async () => {
      const corpo = corpoFechar(st, { n: 99, criadoPor: 'alguém', criadoEm: '2000-01-01T00:00:00Z', valor: 1, texto: 'forjado', estado: 'aprovado', sha256: '00' });
      st.corpo1 = corpo;
      const r = await pedido(s, 'POST', '/api/aceite/fechar', corpo);
      const d = r.j && r.j.pedido;
      confere('1. fecha: 200, nº 1, estado aberto', r.s === 200 && r.j.n === 1 && r.j.estado === 'aberto' && r.j.ok === true, r.s + ' ' + r.t);
      st.d1 = r.j && r.j.id;
      confere('1. arquivos com o sha256 calculado pelo teste, na ordem do pedido',
        !!d && d.arquivos.length === 3 && d.arquivos[0].sha256 === st.sha[0] && d.arquivos[2].sha256 === st.sha[2], JSON.stringify(d && d.arquivos));
      confere('1. versão do desenho presa pelo pedido', !!d && d.desenho && d.desenho.versao === st.atual && segura(await versaoDe(s, st.atual), st.d1), JSON.stringify(d && d.desenho));
      confere('1. texto da mensagem inteiro, com o valor em reais',
        !!d && d.valor === 18500 && /Valor: R\$[\s\u00a0]?18\.500,00/.test(d.texto) && d.texto.includes('Para aprovar, responda'), d && d.texto);
      confere('2. campos forjados ignorados (n, criadoPor, criadoEm, valor, texto, estado, sha256)',
        !!d && d.n === 1 && d.estado === 'aberto' && d.valor === 18500 && d.texto !== 'forjado' && d.criadoPor === 'Computador do sistema' && d.criadoEm !== '2000-01-01T00:00:00Z',
        JSON.stringify(d));
    });

    await roda('3. arquivo do pedido não apaga (409, texto exato) e abre em GET /arquivo/', async () => {
      const r = await pedido(s, 'DELETE', '/api/arquivo/' + st.f[0].id);
      confere('3. apagar anexo do pedido: 409 com o texto exato', r.s === 409 && r.j && r.j.mensagem === 'Este arquivo está no pedido de aprovação nº 1 e não pode ser apagado.', r.t);
      await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'update', data: { arquivos: [st.f[1], st.f[2]] } });
      const r2 = await pedido(s, 'DELETE', '/api/arquivo/' + st.f[0].id);
      confere('3. tirado do projeto por /api/op: continua 409', r2.s === 409, r2.t);
      const g = await pedido(s, 'GET', '/arquivo/' + st.f[0].id);
      confere('3. o arquivo abre em GET /arquivo/', g.s === 200, g.s);
    });

    await roda('4. fechar nº 2 cancela o nº 1 e troca a versão presa', async () => {
      const v1 = st.v1;
      const v2 = await novaVersao(s, 1, st.atual, st.idProjeto);
      st.atual = v2; st.v2 = v2;
      const a1antes = await docAceite(s, st.d1);
      const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: v2, atualVista: v2, ultimoVisto: { id: st.d1, estado: 'aberto' } }));
      confere('4. nº 2 fechado', r.s === 200 && r.j.n === 2, r.s + ' ' + r.t);
      const id2 = r.j && r.j.id; st.d2 = id2;
      const a1 = await docAceite(s, st.d1);
      confere('4. nº 1 cancelado, com o motivo e substituidoPor',
        !!a1 && a1.estado === 'cancelado' && /Substituído pelo pedido nº 2/.test(a1.cancelado.motivo) && a1.substituidoPor === id2, JSON.stringify(a1 && a1.cancelado));
      confere('4. versão antiga solta; a nova presa pelo nº 2', a1antes && !segura(await versaoDe(s, v1), st.d1) && segura(await versaoDe(s, v2), id2), '');
      const rr = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.d1, a1.v));
      confere('4. resposta ao nº 1 cancelado: 409 estado', rr.s === 409 && rr.j.erro === 'estado', rr.t);
    });

    await roda('5. resposta aprovada, tabulação, segunda resposta 409, anular solta a versão', async () => {
      const d2 = await docAceite(s, st.d2);
      const r = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.d2, d2.v, { textoCliente: 'Pode\tseguir, aprovado.' }));
      confere('5. aprovado: 200 e estado aprovado', r.s === 200 && r.j.estado === 'aprovado', r.s + ' ' + r.t);
      const d2b = await docAceite(s, st.d2);
      confere('5. tabulação vira espaço no texto do cliente', d2b.resposta && d2b.resposta.textoCliente === 'Pode seguir, aprovado.', d2b.resposta && d2b.resposta.textoCliente);
      confere('5. aprovado segura a versão', segura(await versaoDe(s, st.v2), st.d2), '');
      const r2 = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.d2, d2b.v));
      confere('5. segunda resposta: 409 estado', r2.s === 409 && r2.j.erro === 'estado', r2.t);
      const r3 = await pedido(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id: st.d2, v: d2b.v, motivo: 'Cliente pediu para refazer' });
      confere('5. anular (aqui, no computador do servidor): 200', r3.s === 200 && r3.j.estado === 'anulado', r3.s + ' ' + r3.t);
      const d2c = await docAceite(s, st.d2);
      confere('5. anulado: versão solta, resposta antiga continua no documento', !segura(await versaoDe(s, st.v2), st.d2) && !!(d2c && d2c.resposta), '');
    });

    await roda('6. mesma chave: uma gravação; outro alvo: 409; duas cópias juntas: um pedido', async () => {
      const antes = await contaPedidos(s, 'p1');
      const r = await pedido(s, 'POST', '/api/aceite/fechar', st.corpo1);
      confere('6. mesma chave de novo: 200 com X-Op-Repetida', r.s === 200 && r.h['x-op-repetida'] === '1', r.s + ' ' + JSON.stringify(r.h));
      confere('6. repetida não grava outro pedido', (await contaPedidos(s, 'p1')) === antes, '');
      const r2 = await pedido(s, 'POST', '/api/aceite/enviado', { chave: st.corpo1.chave, id: st.d1, pessoa: 0 });
      confere('6. mesma chave em outra rota: 409 chave_repetida', r2.s === 409 && r2.j.erro === 'chave_repetida', r2.t);
      const cc = novaChave();
      const corpoC = corpoFechar(st, { chave: cc, arquivos: [st.f[1].id], versao: st.v2, atualVista: st.v2, ultimoVisto: { id: st.d2, estado: 'anulado' } });
      const [x, y] = await Promise.all([pedido(s, 'POST', '/api/aceite/fechar', corpoC), pedido(s, 'POST', '/api/aceite/fechar', corpoC)]);
      confere('6. duas cópias do mesmo fechar ao mesmo tempo: as duas 200', x.s === 200 && y.s === 200, x.t + ' | ' + y.t);
      confere('6. duas cópias: um pedido só', !!(x.j && y.j) && x.j.id === y.j.id && (await contaPedidos(s, 'p1')) === antes + 1, '');
      const ab = (await abertos(s))[0];
      const c1 = corpoFechar(st, { chave: novaChave(), arquivos: [st.f[1].id], versao: st.v2, atualVista: st.v2, ultimoVisto: { id: ab.id, estado: 'aberto' } });
      const c2 = corpoFechar(st, { chave: novaChave(), arquivos: [st.f[2].id], versao: st.v2, atualVista: st.v2, ultimoVisto: { id: ab.id, estado: 'aberto' } });
      const [p, q] = await Promise.all([pedido(s, 'POST', '/api/aceite/fechar', c1), pedido(s, 'POST', '/api/aceite/fechar', c2)]);
      const respostas = [p, q];
      confere('6. dois fechar com chaves diferentes: um 200 e um 409 mudou',
        respostas.filter((r) => r.s === 200).length === 1 && respostas.some((r) => r.s === 409 && r.j && r.j.erro === 'mudou'), respostas.map((r) => r.s + ' ' + r.t).join(' | '));
      st.abertoP = (await abertos(s))[0].id;
    });

    await roda('7. último visto, valor, versão, data sem fuso e anular aberto', async () => {
      const ab = (await abertos(s))[0];
      const r1 = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: st.v2, atualVista: st.v2, ultimoVisto: null }));
      confere('7. último visto errado (null com pedido aberto): 409 mudou', r1.s === 409 && r1.j.erro === 'mudou', r1.t);
      const r2 = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: st.v2, atualVista: st.v2, ultimoVisto: { id: ab.id, estado: 'aberto' }, valorVisto: 1 }));
      confere('7. valor que mudou enquanto olhava: 409 valor_mudou', r2.s === 409 && r2.j.erro === 'valor_mudou', r2.t);
      const r3 = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(ab.id, ab.v + 5));
      confere('7. versão velha na resposta: 409 versao', r3.s === 409 && r3.j.erro === 'versao', r3.t);
      const r4 = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(ab.id, ab.v, { respondeuEm: '2026-12-23T11:50:00' }));
      confere('7. data sem fuso: 422 quando', r4.s === 422 && r4.j.erro === 'quando', r4.t);
      const r5 = await pedido(s, 'POST', '/api/aceite/anular', { chave: novaChave(), id: ab.id, v: ab.v, motivo: 'teste' });
      confere('7. anular um pedido aberto: 409 estado', r5.s === 409 && r5.j.erro === 'estado', r5.t);
    });

    await roda('8. comprovante: inexistente e anexo dão 422; o certo guarda o sha256; apagar dá 409', async () => {
      const ab = await docAceite(s, st.abertoP);
      const rInex = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.abertoP, ab.v, { comprovante: '0123456789abcdef.png' }));
      confere('8. comprovante que não existe: 422', rInex.s === 422 && rInex.j.erro === 'comprovante', rInex.t);
      const rAnexo = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.abertoP, ab.v, { comprovante: st.f[1].id }));
      confere('8. comprovante que é anexo de pedido: 422', rAnexo.s === 422 && rAnexo.j.erro === 'comprovante', rAnexo.t);
      // arquivo enviado por /api/arquivo, no projeto p1 (gravado por /api/op) e em nenhum pedido: 422, nada muda
      const foraPedido = await sobe(s, 'fora-do-pedido.png', crypto.randomBytes(200));
      const upProj = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'update', data: { arquivos: [st.f[1], st.f[2], foraPedido] } });
      confere('8. arquivo novo entra no projeto p1 por /api/op (fora de pedidos)', upProj.s === 200, upProj.t);
      const docAntesProj = JSON.stringify(await docAceite(s, st.abertoP));
      const seqAntesProj = await seqDe(s);
      const rProj = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.abertoP, ab.v, { comprovante: foraPedido.id, semComprovante: '' }));
      confere('8. comprovante que é arquivo do projeto e não de pedido: 422 comprovante', rProj.s === 422 && !!rProj.j && rProj.j.erro === 'comprovante', rProj.s + ' ' + rProj.t);
      confere('8. recusado no arquivo do projeto: seq igual e pedido igual, continua aberto',
        (await seqDe(s)) === seqAntesProj && JSON.stringify(await docAceite(s, st.abertoP)) === docAntesProj && (await docAceite(s, st.abertoP)).estado === 'aberto', rProj.t);
      // a logo da empresa tem o mesmo formato de nome (16 hex + extensão): passa do formato e é recusada por ser a logo
      const logoRes = await pedido(s, 'POST', '/api/empresa/logo', { arquivoB64: PNG_B64 });
      confere('8. logo da empresa gravada para o teste', logoRes.s === 200 && /^[a-f0-9]{16}\.png$/.test(String(logoRes.j && logoRes.j.logo)), logoRes.s + ' ' + logoRes.t);
      const idLogo = logoRes.j.logo;
      const docAntesLogo = JSON.stringify(await docAceite(s, st.abertoP));
      const seqAntesLogo = await seqDe(s);
      const rLogo = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.abertoP, ab.v, { comprovante: idLogo, semComprovante: '' }));
      confere('8. comprovante que é a logo da empresa: 422 comprovante', rLogo.s === 422 && !!rLogo.j && rLogo.j.erro === 'comprovante', rLogo.s + ' ' + rLogo.t);
      confere('8. recusado com a logo: seq igual, pedido igual, logo continua no disco',
        (await seqDe(s)) === seqAntesLogo && JSON.stringify(await docAceite(s, st.abertoP)) === docAntesLogo && fs.existsSync(path.join(dados, 'arquivos', idLogo)), rLogo.t);
      const bytesC = crypto.randomBytes(200);
      const c = await sobe(s, 'conversa.png', bytesC);
      st.comp = c;
      const rOk = await pedido(s, 'POST', '/api/aceite/resposta', respostaBody(st.abertoP, ab.v, { comprovante: c.id, semComprovante: '' }));
      confere('8. resposta com comprovante: 200 e aprovado', rOk.s === 200 && rOk.j.estado === 'aprovado', rOk.t);
      const dP = await docAceite(s, st.abertoP);
      confere('8. comprovante guarda o sha256 do arquivo', !!(dP.resposta && dP.resposta.comprovante) && dP.resposta.comprovante.sha256 === sha256(bytesC), JSON.stringify(dP.resposta));
      const rDel = await pedido(s, 'DELETE', '/api/arquivo/' + c.id);
      confere('8. apagar comprovante: 409 com o texto exato',
        rDel.s === 409 && rDel.j.mensagem === 'Este arquivo é o comprovante do pedido de aprovação nº ' + dP.n + ' e não pode ser apagado.', rDel.t);
    });

    await roda('1b. 11 versões novas depois do pedido nº 4: a versão dele fica; a velha sem pedido sai', async () => {
      for (let i = 0; i < 11; i++) st.atual = await enviaVersao(s, 'p1', 50 + i, st.atual, st.idProjeto);
      const lista = ((await atualAx(s)).versoes || []).map((v) => v.id);
      confere('1b. a versão do pedido nº 4 continua na lista e segurada por ele', lista.includes(st.v2) && segura(await versaoDe(s, st.v2), st.abertoP), JSON.stringify(lista));
      confere('1b. a versão do pedido nº 4 continua no disco', noDisco(dados, st.v2), '');
      confere('1b. a versão velha sem pedido saiu da lista e foi para a lixeira', !lista.includes(st.v1) && !noDisco(dados, st.v1) && fs.existsSync(path.join(dados, 'arquivos', 'lixeira', st.v1)), JSON.stringify(lista));
      confere('1b. retenção: as 10 recentes mais a versão segurada (11 na lista)', lista.length === 11, lista.length);
    });

    await roda('5b. mudança solta a versão; cancelar de aberto solta e grava motivo, data e autor; repetição por rota', async () => {
      // nº 5: a mudança solta a versão própria dele
      st.atual = await enviaVersao(s, 'p1', 70, st.atual, st.idProjeto);
      const v3 = st.atual;
      let r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: v3, atualVista: v3, ultimoVisto: await vistoUltimo(s) }));
      confere('5b. nº 5 fechado com a versão nova', r.s === 200 && r.j.n === 5, r.t);
      const n5 = r.j && r.j.id;
      const env = { chave: novaChave(), id: n5, pessoa: 0 };
      r = await pedido(s, 'POST', '/api/aceite/enviado', env);
      confere('5b. nº 5 enviado', r.s === 200, r.t);
      let sq = await seqDe(s);
      r = await pedido(s, 'POST', '/api/aceite/enviado', env);
      confere('5c. enviado com a mesma chave: resposta guardada, nada gravado', r.s === 200 && r.h['x-op-repetida'] === '1' && (await seqDe(s)) === sq, r.s + ' ' + r.t);
      const rc = respostaBody(n5, (await docAceite(s, n5)).v, { tipo: 'mudanca', textoCliente: 'Quero trocar a cor.' });
      r = await pedido(s, 'POST', '/api/aceite/resposta', rc);
      confere('5b. mudança: 200 e estado mudanca', r.s === 200 && r.j.estado === 'mudanca', r.t);
      confere('5b. mudança solta a versão', !segura(await versaoDe(s, v3), n5), JSON.stringify(await versaoDe(s, v3)));
      sq = await seqDe(s);
      r = await pedido(s, 'POST', '/api/aceite/resposta', rc);
      confere('5c. resposta com a mesma chave: guardada, nada gravado', r.s === 200 && r.h['x-op-repetida'] === '1' && (await seqDe(s)) === sq, r.t);

      // nº 6: cancelar um aberto solta a versão e grava motivo, data e autor
      st.atual = await enviaVersao(s, 'p1', 71, st.atual, st.idProjeto);
      const v4 = st.atual;
      r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: v4, atualVista: v4, ultimoVisto: await vistoUltimo(s) }));
      confere('5b. nº 6 fechado', r.s === 200 && r.j.n === 6, r.t);
      const n6 = r.j && r.j.id;
      const cc = { chave: novaChave(), id: n6, v: (await docAceite(s, n6)).v, motivo: 'Cliente desistiu' };
      r = await pedido(s, 'POST', '/api/aceite/cancelar', cc);
      confere('5b. cancelar nº 6: 200 e estado cancelado', r.s === 200 && r.j.estado === 'cancelado', r.t);
      const c6 = (await docAceite(s, n6)) || {};
      confere('5b. cancelar grava motivo, data e autor',
        !!c6.cancelado && c6.cancelado.motivo === 'Cliente desistiu' && c6.cancelado.por === 'Computador do sistema' && Math.abs(Date.parse(c6.cancelado.em) - Date.now()) < 60000, JSON.stringify(c6.cancelado));
      confere('5b. cancelar solta a versão', !segura(await versaoDe(s, v4), n6), JSON.stringify(await versaoDe(s, v4)));
      sq = await seqDe(s);
      r = await pedido(s, 'POST', '/api/aceite/cancelar', cc);
      confere('5c. cancelar com a mesma chave: guardada, nada gravado', r.s === 200 && r.h['x-op-repetida'] === '1' && (await seqDe(s)) === sq, r.t);

      // nº 5 (mudança) anulado; a mesma chave repetida não grava de novo
      const an = { chave: novaChave(), id: n5, v: (await docAceite(s, n5)).v, motivo: 'Refazer o desenho' };
      r = await pedido(s, 'POST', '/api/aceite/anular', an);
      confere('5c. anular nº 5 (mudança): 200 e anulado', r.s === 200 && r.j.estado === 'anulado', r.t);
      sq = await seqDe(s);
      r = await pedido(s, 'POST', '/api/aceite/anular', an);
      confere('5c. anular com a mesma chave: guardada, nada gravado', r.s === 200 && r.h['x-op-repetida'] === '1' && (await seqDe(s)) === sq, r.t);
    });

    await roda('6b. fechar repetido traz o pedido; resposta com comprovante: mesma chave em paralelo grava uma vez, chaves diferentes: uma recusada', async () => {
      const rep = await pedido(s, 'POST', '/api/aceite/fechar', st.corpo1);
      confere('6b. fechar repetido traz o pedido gravado (nº 1)', rep.s === 200 && rep.h['x-op-repetida'] === '1' && !!rep.j && !!rep.j.pedido && rep.j.pedido.n === 1, rep.t.slice(0, 200));
      const fechaNovo = async () => {
        const r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: st.atual, atualVista: st.atual, ultimoVisto: await vistoUltimo(s) }));
        if (r.s !== 200) throw new Error('fechar: ' + r.s + ' ' + r.t);
        return r.j.id;
      };
      const n7 = await fechaNovo();
      const b7 = crypto.randomBytes(200);
      const c7 = await sobe(s, 'conversa-7.png', b7);
      const corpo7 = respostaBody(n7, (await docAceite(s, n7)).v, { comprovante: c7.id, semComprovante: '' });
      const [a, b] = await Promise.all([pedido(s, 'POST', '/api/aceite/resposta', corpo7), pedido(s, 'POST', '/api/aceite/resposta', corpo7)]);
      confere('6b. comprovante, mesma chave em paralelo: as duas 200', a.s === 200 && b.s === 200, a.t + ' | ' + b.t);
      confere('6b. comprovante, mesma chave em paralelo: uma gravação só (um X-Op-Repetida)', [a, b].filter((z) => z.h['x-op-repetida'] === '1').length === 1, '');
      const d7 = await docAceite(s, n7);
      confere('6b. comprovante guarda o sha256 e o pedido fica aprovado', d7.estado === 'aprovado' && !!d7.resposta && !!d7.resposta.comprovante && d7.resposta.comprovante.sha256 === sha256(b7), JSON.stringify(d7 && d7.resposta));

      const n8 = await fechaNovo();
      const b8 = crypto.randomBytes(200);
      const c8 = await sobe(s, 'conversa-8.png', b8);
      const d8 = await docAceite(s, n8);
      const [p, q] = await Promise.all([
        pedido(s, 'POST', '/api/aceite/resposta', respostaBody(n8, d8.v, { comprovante: c8.id, semComprovante: '' })),
        pedido(s, 'POST', '/api/aceite/resposta', respostaBody(n8, d8.v, { comprovante: c8.id, semComprovante: '' })),
      ]);
      const oks = [p, q].filter((z) => z.s === 200);
      const nos = [p, q].filter((z) => z.s !== 200);
      confere('6b. comprovante, chaves diferentes em paralelo: um 200 e uma recusa', oks.length === 1 && nos.length === 1, [p, q].map((z) => z.s + ' ' + z.t).join(' | '));
      confere('6b. a recusa é 409 estado (saiu: ' + (nos.length ? nos[0].s + ' ' + ((nos[0].j && nos[0].j.erro) || '?') : 'nenhuma') + '; nada gravado duas vezes)',
        nos.length === 1 && nos[0].s === 409 && !!nos[0].j && nos[0].j.erro === 'estado', nos.length ? nos[0].t : '');
      const d8b = await docAceite(s, n8);
      confere('6b. o pedido nº 8 tem uma resposta só, com o comprovante', d8b.estado === 'aprovado' && !!d8b.resposta && !!d8b.resposta.comprovante && d8b.resposta.comprovante.id === c8.id, JSON.stringify(d8b.resposta && d8b.resposta.comprovante));
    });

    await roda('7b. atualVista errado, arquivo de outro projeto, versão paralela e projeto sem desenho', async () => {
      let r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [st.f[1].id], versao: st.atual, atualVista: st.v1, ultimoVisto: await vistoUltimo(s) }));
      confere('7b. atualVista errado: 409 mudou', r.s === 409 && r.j.erro === 'mudou', r.t);

      // projeto p9 com um arquivo próprio: o arquivo não pode entrar no pedido do p1
      await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p9', op: 'set', data: { nome: 'Sala', clienteId: 'c1', valor: 18500, arquivos: [] } });
      const outro = await sobe(s, 'outro.png', crypto.randomBytes(300));
      await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p9', op: 'update', data: { arquivos: [outro] } });
      r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { arquivos: [outro.id], versao: st.atual, atualVista: st.atual, ultimoVisto: await vistoUltimo(s) }));
      confere('7b. arquivo de outro projeto: 422 arquivo', r.s === 422 && r.j.erro === 'arquivo', r.t);

      // versão paralela no p9: a segunda envia sem base, então espera escolha
      const a9 = await enviaVersao(s, 'p9', 80, '', st.idProjeto);
      await enviaVersao(s, 'p9', 81, '', st.idProjeto);
      r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { projetoId: 'p9', arquivos: [outro.id], versao: a9, atualVista: a9, ultimoVisto: await vistoUltimo(s, 'p9') }));
      confere('7b. versão paralela esperando escolha: 409 paralelas', r.s === 409 && r.j.erro === 'paralelas', r.t);

      // projeto sem desenho guardado, fechado com semDesenho: desenho null
      await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p10', op: 'set', data: { nome: 'Quarto', clienteId: 'c1', valor: 18500, arquivos: [] } });
      const q10 = await sobe(s, 'quarto.png', crypto.randomBytes(300));
      await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p10', op: 'update', data: { arquivos: [q10] } });
      r = await pedido(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { projetoId: 'p10', arquivos: [q10.id], versao: '', semDesenho: true, atualVista: '', ultimoVisto: null }));
      confere('7b. sem desenho guardado e semDesenho: 200 com desenho null', r.s === 200 && !!r.j.pedido && r.j.pedido.desenho === null, r.t);
    });

    await roda('12. queda (SIGKILL) depois de gravar: ao ligar, os pedidos estão lá', async () => {
      const antes = await contaPedidos(s, 'p1');
      await matar(s);
      s = await liga(dados);
      confere('12. depois da queda: os pedidos continuam', (await contaPedidos(s, 'p1')) === antes, antes);
    });

    await roda('9. /api/op recusa a coleção', async () => {
      const r = await pedido(s, 'POST', '/api/op', { coll: 'aceitesCliente', id: 'ac0123456789abcdef', op: 'set', data: { estado: 'aprovado' } });
      confere('9. /api/op: 403 so_servidor', r.s === 403 && r.j.erro === 'so_servidor', r.t);
    });

    await roda('10. celular da obra: 403 nas rotas, sem a coleção no /api/all, comprovante 403, anexo comum 200', async () => {
      const campo = { 'x-chave': '222222' };
      const r = await pedidoDeFora(s, 'POST', '/api/aceite/fechar', corpoFechar(st, { chave: novaChave() }), campo);
      confere('10. campo: POST /api/aceite/fechar 403', r.s === 403, r.s + ' ' + r.t);
      const all = await pedidoDeFora(s, 'GET', '/api/all', undefined, campo);
      confere('10. campo: /api/all sem aceitesCliente', all.s === 200 && !!all.j && !!all.j.cols && all.j.cols.aceitesCliente === undefined, all.s);
      const gc = await pedidoDeFora(s, 'GET', '/arquivo/' + st.comp.id, undefined, campo);
      confere('10. campo: comprovante 403', gc.s === 403, gc.s);
      const ga = await pedidoDeFora(s, 'GET', '/arquivo/' + st.f[1].id, undefined, campo);
      confere('10. campo: anexo comum 200', ga.s === 200, ga.s);
    });

    await roda('11. excluir o projeto: pedidos somem; comprovante vai para a lixeira', async () => {
      const antes = await contaPedidos(s, 'p1');
      const r = await pedido(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'delete' });
      confere('11. exclusão do projeto: 200', r.s === 200, r.s + ' ' + r.t);
      confere('11. os pedidos do projeto sumiram', antes > 0 && (await contaPedidos(s, 'p1')) === 0, antes);
      confere('11. comprovante na lixeira', fs.existsSync(path.join(dados, 'arquivos', 'lixeira', st.comp.id)), '');
    });
    await roda('12b. falha do disco e queda no aceite', testesDiscoAceite);
    await roda('13. banco antigo sem a coleção aceitesCliente', testesBancoSemAceite);
    await roda('14. nuvem: autor é o nome do usuário, anular só administrador, sem sessão 401', testesNuvemAceite);
    await roda('15. documento de um pedido com 4 arquivos', testesDocumentoQuatro);
    await roda('S. foto da conversa e pessoas do pedido', testesFotoDaConversa);
    await testesCorrecaoAnulado(s, st, dados);
    await roda('previsto no pedido', () => testesPrevistoNoPedido(s, st));
  } finally {
    await desliga(s).catch(() => {});
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  }
  console.log(falhas.length ? falhas.length + ' falha(s): ' + falhas.join('; ') : 'Aprovação do cliente (servidor) OK');
  process.exit(falhas.length ? 1 : 0);
}
main().catch((e) => { console.log('FALHOU (execução) ' + ((e && e.stack) || e)); process.exit(1); });
