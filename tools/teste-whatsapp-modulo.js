// WhatsApp: a atendente como módulo vendido à parte (KLISTOCCH_MODULOS=atendente). Liga o servidor três vezes na mesma
// pasta de dados: com o módulo (a atendente responde, o áudio é transcrito e entra no gasto do dia e do mês, áudio de mais
// de 10 minutos não é transcrito), sem o módulo (o WhatsApp continua recebendo e a equipe responde; a conversa que estava
// com a atendente passa para a equipe; rotas da atendente dão 403; aprovações e pedidos de orçamento não vão para a tela;
// nada vai ao Claude nem à transcrição; novidades do módulo somem; tela com o cartão "módulo não contratado", sem
// "Devolver à atendente" e sem a permissão de aprovar, que fica guardada no perfil) e com o módulo de novo (tudo volta).
// Meta, Claude e transcrição simulados (sem internet, sem custo).
// Uso: node tools/teste-whatsapp-modulo.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const { PERMISSOES } = require(path.join(RAIZ, 'servidor', 'acesso.js'));
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 600)));
  if (!ok) falhas.push(nome);
}
const DOM = 'gestao.teste.com.br';
const BASE = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
const procs = [];
const NUM_ID = '109876543210987';
const TOKEN = 'EAAGteste' + 'x'.repeat(40);
const SEGREDO = crypto.randomBytes(16).toString('hex');
const CHAVE_CLAUDE = 'sk-ant-teste-' + crypto.randomBytes(8).toString('hex');
const CHAVE_TR = 'sk-tr-teste-' + crypto.randomBytes(8).toString('hex');

// ---------- Meta simulada ----------
const meta = { enviados: [] };
// ---------- Claude simulado: cada pedido consome a próxima resposta do roteiro (senão, um "Oi!") ----------
const claude = { pedidos: [], roteiro: [], cabecalhos: [] };
const tr = { pedidos: [] };
function ligaSimulados() {
  return new Promise((ok) => {
    const srv = http.createServer((req, res) => {
      const partes = []; req.on('data', (c) => partes.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(partes);
        const j = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
        const u = new URL(req.url, 'http://x');
        if (u.pathname === '/v1/messages') {
          claude.cabecalhos.push(req.headers);
          const b = JSON.parse(buf.toString('utf8'));
          claude.pedidos.push(b);
          const passo = claude.roteiro.shift();
          const r = typeof passo === 'function' ? passo(b) : passo;
          const responde = () => {
          if (r && r.status) return j(r.status, r.json || { type: 'error', error: { type: 'api_error', message: 'falha simulada' } });
          return j(200, Object.assign({ id: 'msg_' + claude.pedidos.length, type: 'message', role: 'assistant', model: b.model, stop_reason: 'end_turn', usage: { input_tokens: 1200, output_tokens: 60 } }, r ? Object.assign({}, r, { atraso: undefined }) : { content: [{ type: 'text', text: 'Oi! Tudo bem?' }] }));
          };
          if (r && r.atraso) return setTimeout(responde, r.atraso);
          return responde();
        }
        if (u.pathname === '/v1/audio/transcriptions') {
          tr.pedidos.push({ h: req.headers, corpo: buf.toString('latin1') });
          return j(200, { text: 'quero um guarda-roupa para o quarto do casal' });
        }
        if (req.headers.authorization !== 'Bearer ' + TOKEN) return j(401, { error: { message: 'Invalid OAuth access token', code: 190 } });
        if (req.method === 'POST' && u.pathname === '/v23.0/' + NUM_ID + '/messages') {
          const b = JSON.parse(buf.toString('utf8'));
          meta.enviados.push(b);
          return j(200, { messages: [{ id: 'wamid.SAIDA' + meta.enviados.length }] });
        }
        if (req.method === 'GET' && u.pathname === '/v23.0/midia-audio-1') return j(200, { url: 'http://127.0.0.1:' + srv.address().port + '/baixar/audio-1', mime_type: 'audio/ogg; codecs=opus', file_size: 10 });
        if (req.method === 'GET' && u.pathname === '/baixar/audio-1') { res.writeHead(200, { 'content-type': 'audio/ogg' }); return res.end('OGG-AUDIO!'); }
        // áudio de mais de 10 minutos (3 MB): baixa e fica para tocar, mas não vai para a transcrição
        if (req.method === 'GET' && u.pathname === '/v23.0/midia-audio-2') return j(200, { url: 'http://127.0.0.1:' + srv.address().port + '/baixar/audio-2', mime_type: 'audio/ogg; codecs=opus', file_size: 3 * 1024 * 1024 });
        if (req.method === 'GET' && u.pathname === '/baixar/audio-2') { res.writeHead(200, { 'content-type': 'audio/ogg' }); return res.end(Buffer.alloc(3 * 1024 * 1024, 7)); }
        return j(404, { error: { message: 'nao existe', code: 100 } });
      });
    });
    srv.listen(0, '127.0.0.1', () => ok(srv));
  });
}

function pedido(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    const b = corpo === undefined ? null : Buffer.isBuffer(corpo) ? corpo : Buffer.from(JSON.stringify(corpo));
    if (b) { if (!h['content-type']) h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const buf = Buffer.concat(partes), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, buf, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}

// novidades de teste: uma para todos e uma do módulo
const DIA = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const NOVID = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-wa-mod-nv-')), 'novidades.json');
fs.writeFileSync(NOVID, JSON.stringify([
  { id: 1, data: DIA, para: 'todos', titulo: 'Novidade geral', texto: 'Vale para todo mundo.' },
  { id: 2, data: DIA, para: 'escritorio', modulo: 'atendente', titulo: 'Novidade da atendente', texto: 'Só com o módulo.' },
]));

async function ligaNuvem(simPorta, dados, modulos) {
  const porta = 20300 + Math.floor(Math.random() * 300);
  const sim = 'http://127.0.0.1:' + simPorta;
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: NOVID, KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(porta),
    KLISTOCCH_CLAUDE_CHAVE: CHAVE_CLAUDE, KLISTOCCH_TRANSCRICAO_CHAVE: CHAVE_TR,
    KLISTOCCH_WHATSAPP_TESTE: JSON.stringify({ base: sim, claude: sim, transcricao: sim, esperaMs: 150 }),
  });
  if (modulos != null) env.KLISTOCCH_MODULOS = modulos; else delete env.KLISTOCCH_MODULOS;
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 150; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await pedido(porta, 'GET', '/api/saude', undefined, BASE);
    if (r.s === 200) { await esp(700); return { porta, dados, proc, log: () => log, parar: () => new Promise((ok) => { if (saiu !== null) return ok(); proc.once('exit', () => ok()); proc.kill('SIGTERM'); }) }; }
  }
  throw new Error('o servidor (nuvem) não ligou: ' + log);
}
const nv = (s, metodo, caminho, corpo, cookie) => pedido(s.porta, metodo, caminho, corpo, Object.assign({}, BASE, cookie ? { cookie } : {}));
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
}
function aviso(s, corpo) {
  const b = Buffer.from(JSON.stringify(corpo));
  return pedido(s.porta, 'POST', '/webhooks/whatsapp', b, { host: DOM, 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', SEGREDO).update(b).digest('hex') });
}
const envelope = (value) => ({ object: 'whatsapp_business_account', entry: [{ id: '555', changes: [{ field: 'messages', value: Object.assign({ messaging_product: 'whatsapp', metadata: { display_phone_number: '554130000000', phone_number_id: NUM_ID } }, value) }] }] });
let seqMsg = 0;
const msgTexto = (de, texto, nome) => envelope({ contacts: [{ profile: { name: nome || 'Fulano' }, wa_id: de }], messages: [{ from: de, id: 'wamid.T' + (++seqMsg), timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } }] });
const msgAudio = (de, midia) => envelope({ contacts: [{ profile: { name: 'Carla' }, wa_id: de }], messages: [{ from: de, id: 'wamid.AU' + (++seqMsg), timestamp: String(Math.floor(Date.now() / 1000)), type: 'audio', audio: { id: midia || 'midia-audio-1', mime_type: 'audio/ogg; codecs=opus' } }] });
async function calma(ms) {
  let a = -1, b = -1, t = -1;
  for (let i = 0; i < 60; i++) { await esp(ms || 250); if (claude.pedidos.length === a && meta.enviados.length === b && tr.pedidos.length === t) return; a = claude.pedidos.length; b = meta.enviados.length; t = tr.pedidos.length; }
}
const ver = async (s, adm) => (await nv(s, 'GET', '/api/all', undefined, adm)).j.cols;
const CARLA = '5541933334444', ZE = '5541955556666';
const CV_CARLA = 'wc554133334444', CV_ZE = 'wc554155556666';

// ---------- 1. com o módulo ----------
async function comModulo(sim, dados) {
  const s = await ligaNuvem(sim.address().port, dados, 'atendente');
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  let r = await nv(s, 'GET', '/api/sessao', undefined, adm);
  confere('com o módulo: a sessão diz que a atendente está contratada', r.s === 200 && JSON.stringify(r.j.modulos) === '["atendente"]', r.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, token: TOKEN, segredoApp: SEGREDO, ligado: true }, adm);
  confere('WhatsApp configurado', r.s === 200 && r.j.pronto && r.j.moduloAtendente === true, r.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { atendente: { ligada: true, nome: 'Lia', base: 'Atendemos Curitiba.', limiteDia: '2' } }, adm);
  confere('atendente ligada com nome e base', r.s === 200 && r.j.atendente.pronta && r.j.atendente.nome === 'Lia', r.t);
  r = await nv(s, 'POST', '/api/perfis', { nome: 'Vendas', perms: ['agenda.editar', 'whatsapp.atender', 'whatsapp.aprovar'] }, adm);
  confere('perfil Vendas com a permissão de aprovar', r.s === 200 && r.j.perfis.some((p) => p.nome === 'Vendas' && p.perms.includes('whatsapp.aprovar')), r.t);

  await aviso(s, msgTexto(CARLA, 'Boa tarde! Queria um orçamento', 'Carla'));
  await calma();
  let cols = await ver(s, adm);
  confere('com o módulo: conversa nova com a atendente e resposta da IA', cols.conversas[CV_CARLA].estado === 'ia' && claude.pedidos.length === 1 && meta.enviados.some((m) => m.to === CARLA), JSON.stringify(cols.conversas[CV_CARLA]));
  confere('com o módulo: aprovações e pedidos de orçamento vão para a tela de quem aprova', 'aprovacoes' in cols && 'solicitacoes' in cols, Object.keys(cols).join(','));

  await aviso(s, msgAudio(CARLA));
  await calma();
  r = await nv(s, 'GET', '/api/whatsapp/config', undefined, adm);
  const a1 = r.j.atendente;
  confere('áudio transcrito conta no gasto do dia e do mês', tr.pedidos.length === 1 && a1.transcricoesHoje === 1 && a1.gastoMes > a1.gastoHoje - 1e-9 && a1.gastoMes > 0, JSON.stringify(a1));
  const g = JSON.parse(fs.readFileSync(path.join(dados, 'whatsapp', 'gasto.json'), 'utf8'));
  const mes = g.meses[DIA.slice(0, 7)] || {};
  confere('gasto.json guarda o mês, com a transcrição à parte', mes.transcricoes === 1 && mes.pedidos >= 1 && mes.usdTranscricao > 0 && mes.usdTranscricao < 0.01 && Math.abs(mes.usd - g.usd) < 1e-9, JSON.stringify(g));

  await aviso(s, msgAudio(CARLA, 'midia-audio-2'));
  await calma();
  const conv = (await nv(s, 'GET', '/api/whatsapp/conversa?id=' + CV_CARLA, undefined, adm)).j;
  const ult = conv.mensagens.filter((m) => m.tipo === 'audio').pop() || {};
  confere('áudio de mais de 10 minutos: guardado, mas não vai para a transcrição', tr.pedidos.length === 1 && ult.midia && ult.transcricaoErro === true, JSON.stringify(ult).slice(0, 400));

  r = await nv(s, 'GET', '/api/novidades-sistema', undefined, adm);
  confere('com o módulo: a novidade da atendente aparece', r.s === 200 && r.j.novidades.map((x) => x.id).sort().join(',') === '1,2', r.t);
  await s.parar();
}

// ---------- 2. sem o módulo ----------
async function semModulo(sim, dados) {
  const s = await ligaNuvem(sim.address().port, dados, null);
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  let r = await nv(s, 'GET', '/api/sessao', undefined, adm);
  confere('sem o módulo: a sessão não lista a atendente', r.s === 200 && Array.isArray(r.j.modulos) && !r.j.modulos.length, r.t);
  let cols = await ver(s, adm);
  const cv = cols.conversas[CV_CARLA];
  confere('sem o módulo: a conversa que estava com a atendente passa para a equipe, com o motivo', cv.estado === 'humano' && /não está ativa/.test(cv.passadaMotivo || ''), JSON.stringify(cv));
  confere('sem o módulo: aprovações e pedidos de orçamento não vão para a tela', !('aprovacoes' in cols) && !('solicitacoes' in cols) && 'conversas' in cols, Object.keys(cols).join(','));

  const pedidosAntes = claude.pedidos.length, trAntes = tr.pedidos.length, envAntes = meta.enviados.length;
  await aviso(s, msgTexto(ZE, 'oi, vocês fazem cozinha?', 'Zé'));
  await aviso(s, msgAudio(CARLA));
  await calma();
  cols = await ver(s, adm);
  confere('sem o módulo: mensagem nova chega e fica com a equipe, sem ir ao Claude', cols.conversas[CV_ZE] && cols.conversas[CV_ZE].estado === 'humano' && cols.conversas[CV_ZE].naoLidas === 1 && claude.pedidos.length === pedidosAntes && meta.enviados.length === envAntes, JSON.stringify(cols.conversas[CV_ZE]));
  const conv = (await nv(s, 'GET', '/api/whatsapp/conversa?id=' + CV_CARLA, undefined, adm)).j;
  const ult = conv.mensagens.filter((m) => m.tipo === 'audio').pop() || {};
  confere('sem o módulo: o áudio baixa para tocar, sem transcrição', tr.pedidos.length === trAntes && ult.midia && !ult.transcricao && !ult.transcricaoErro && !/transcri/.test(JSON.stringify(ult)), JSON.stringify(ult).slice(0, 400));

  r = await nv(s, 'POST', '/api/whatsapp/responder', { id: CV_ZE, texto: 'Fazemos sim, Zé!' }, adm);
  confere('sem o módulo: a equipe responde pela tela', r.s === 200 && meta.enviados.some((m) => m.to === ZE && m.text && m.text.body === 'Fazemos sim, Zé!'), r.t);
  r = await nv(s, 'POST', '/api/whatsapp/conversa/estado', { id: CV_ZE, estado: 'ia' }, adm);
  const r2 = await nv(s, 'POST', '/api/whatsapp/aprovacao', { id: 'qualquer', opcao: 'o0' }, adm);
  const r3 = await nv(s, 'POST', '/api/whatsapp/solicitacao', { id: 'qualquer', acao: 'projeto' }, adm);
  const r4 = await nv(s, 'POST', '/api/whatsapp/questionario/codigo', {}, adm);
  confere('sem o módulo: devolver à atendente, aprovação, pedido de orçamento e questionário dão 403', [r, r2, r3, r4].every((x) => x.s === 403 && x.j.erro === 'sem_modulo' && /não está ativo/.test(x.j.mensagem)), [r, r2, r3, r4].map((x) => x.s + ' ' + x.t).join(' | '));
  r = await nv(s, 'POST', '/api/whatsapp/conversa/estado', { id: CV_ZE, estado: 'encerrada' }, adm);
  confere('sem o módulo: encerrar continua valendo', r.s === 200 && r.j.conversa.estado === 'encerrada', r.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { atendente: { nome: 'Outra' } }, adm);
  const r5 = await nv(s, 'POST', '/api/whatsapp/config', { aprovacao: { prazoHoras: 4 } }, adm);
  confere('sem o módulo: a configuração da atendente não muda', r.s === 422 && r5.s === 422 && /não está ativo/.test(r.j.mensagem), r.t + ' | ' + r5.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { ligado: true }, adm);
  confere('sem o módulo: o número do WhatsApp continua configurável; a configuração da atendente fica guardada', r.s === 200 && r.j.moduloAtendente === false && r.j.pronto && r.j.atendente.nome === 'Lia' && r.j.atendente.ligada === true, r.t);

  r = await nv(s, 'GET', '/api/novidades-sistema', undefined, adm);
  confere('sem o módulo: a novidade da atendente some', r.s === 200 && r.j.novidades.map((x) => x.id).join(',') === '1', r.t);
  r = await nv(s, 'GET', '/api/perfis', undefined, adm);
  const vendas = r.j.perfis.find((p) => p.nome === 'Vendas');
  confere('sem o módulo: o perfil guarda a permissão de aprovar', vendas && vendas.perms.includes('whatsapp.aprovar'), r.t);
  await testesTela(s, vendas.id);
  await s.parar();
}

// ---------- 3. com o módulo de novo ----------
async function religa(sim, dados) {
  const s = await ligaNuvem(sim.address().port, dados, 'atendente');
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  let r = await nv(s, 'GET', '/api/whatsapp/config', undefined, adm);
  confere('religado: a atendente volta com a mesma configuração', r.s === 200 && r.j.moduloAtendente === true && r.j.atendente.pronta && r.j.atendente.nome === 'Lia' && /Curitiba/.test(r.j.atendente.base), r.t.slice(0, 400));
  const cols = await ver(s, adm);
  confere('religado: aprovações e pedidos de orçamento voltam para a tela', 'aprovacoes' in cols && 'solicitacoes' in cols, Object.keys(cols).join(','));
  r = await nv(s, 'POST', '/api/whatsapp/conversa/estado', { id: CV_CARLA, estado: 'ia' }, adm);
  confere('religado: devolver à atendente funciona', r.s === 200 && r.j.conversa.estado === 'ia', r.t);
  const antes = claude.pedidos.length;
  await aviso(s, msgTexto(CARLA, 'Voltei!', 'Carla'));
  await calma();
  confere('religado: a atendente responde de novo', claude.pedidos.length > antes, claude.pedidos.length + ' ' + antes);
  await s.parar();
}

// ---------- tela, sem o módulo ----------
async function testesTela(s, idVendas) {
  let playwright = null;
  try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO (tela): Playwright não instalado.'); return; }
  let browser;
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO (tela): Chromium não abriu.'); return; }
  const erros = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let cookie = '';
    await ctx.route('**/*', async (route) => {
      const rq = route.request(), u = new URL(rq.url());
      if (u.hostname !== DOM) return route.abort();
      const h = Object.assign({}, BASE, cookie ? { cookie } : {});
      const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
      for (const k of ['x-op', 'x-versao']) if (rq.headers()[k]) h[k] = rq.headers()[k];
      const body = rq.postDataBuffer();
      const x = await pedido(s.porta, rq.method(), u.pathname + u.search, body || undefined, h);
      const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
      const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
      await route.fulfill({ status: x.s || 502, headers: hh, body: x.buf || Buffer.alloc(0) });
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => erros.push(e.message));
    await p.goto('http://' + DOM + '/');
    await p.waitForSelector('#kl-u', { timeout: 15000 });
    await p.fill('#kl-u', 'felipe'); await p.fill('#kl-s', 'senha-forte-123');
    await p.click('#kl-login button[type=submit]');
    await p.waitForSelector('#tab-config', { timeout: 15000 });
    await esp(800);
    // a caixa de novidades pode abrir ao entrar
    const fecha = await p.waitForSelector('[data-action="nov-ok"]', { timeout: 5000 }).catch(() => null);
    const tNov = fecha ? await p.evaluate(() => document.querySelector('#modal').textContent) : '';
    confere('tela sem o módulo: a caixa de novidades não traz a da atendente', /Novidade geral/.test(tNov) && !/Novidade da atendente/.test(tNov), tNov.slice(0, 300));
    if (fecha) { await fecha.click(); await p.waitForFunction(() => !document.querySelector('#modal .modal-wrap'), null, { timeout: 5000 }).catch(() => null); }

    await p.waitForFunction(() => !document.querySelector('#tab-whatsapp').hidden, null, { timeout: 8000 }).catch(() => null);
    await p.click('#tab-whatsapp');
    await p.waitForSelector('.wa-it', { timeout: 8000 });
    const t1 = await p.evaluate(() => document.querySelector('#content').textContent);
    confere('tela sem o módulo: aba WhatsApp com as conversas e sem "Aguardando sua decisão"', /Carla/.test(t1) && !/Aguardando sua decisão/.test(t1), t1.slice(0, 300));
    await p.click('.wa-it:has-text("Carla")');
    await p.waitForSelector('.wa-cab', { timeout: 8000 });
    const bts = await p.$$eval('.wa-cab button', (l) => l.map((x) => x.textContent));
    confere('tela sem o módulo: conversa sem "Devolver à atendente", com "Encerrar"', !bts.includes('Devolver à atendente') && bts.includes('Encerrar'), bts.join(','));

    await p.click('#tab-config');
    await p.waitForFunction(() => /módulo não contratado/.test(document.querySelector('#content').textContent), null, { timeout: 10000 }).catch(() => null);
    const cfg = await p.evaluate(() => ({ t: document.querySelector('#content').textContent, nome: !!document.querySelector('#wa-at-nome'), q: !!document.querySelector('[data-action="wa-q-codigo"]') }));
    confere('tela sem o módulo: Configurações mostra "módulo não contratado" no lugar da atendente', /Atendente com IA: módulo não contratado/.test(cfg.t) && !cfg.nome && !cfg.q, JSON.stringify({ nome: cfg.nome, q: cfg.q }));
    confere('tela: "Mensagens prontas pelo WhatsApp" no lugar de "Avisos pelo WhatsApp"', /Mensagens prontas pelo WhatsApp/.test(cfg.t) && !/Avisos pelo WhatsApp/.test(cfg.t), '');

    await p.waitForSelector('[data-action="pf-edita"][data-p="' + idVendas + '"]', { timeout: 10000 });
    // "Novo perfil" sem o módulo: nenhuma caixa de whatsapp.aprovar, visível ou escondida (o perfil Vendas abaixo não cobre isso)
    await p.click('[data-action="pf-novo"]');
    await p.waitForSelector('form[data-form="perfil"]', { timeout: 5000 });
    const novoCaixas = await p.$$eval('form[data-form="perfil"] input[name=perm]', (l) => l.map((x) => ({ tipo: x.type, id: x.value, visivel: x.getClientRects().length > 0 })));
    const visiveis = novoCaixas.filter((x) => x.tipo === 'checkbox' && x.visivel).map((x) => x.id).sort();
    const esperadas = PERMISSOES.filter((x) => x !== 'whatsapp.aprovar').sort();
    confere('tela sem o módulo: novo perfil mostra as caixas do servidor menos "whatsapp.aprovar"', JSON.stringify(visiveis) === JSON.stringify(esperadas), visiveis.join(','));
    confere('tela sem o módulo: novo perfil sem campo escondido com "whatsapp.aprovar"', !novoCaixas.some((x) => x.id === 'whatsapp.aprovar'), JSON.stringify(novoCaixas.filter((x) => x.id === 'whatsapp.aprovar')));
    await p.click('form[data-form="perfil"] [data-action="close-modal"]');
    const fechou = await p.waitForFunction(() => !document.querySelector('form[data-form="perfil"]'), null, { timeout: 5000 }).then(() => true, () => false);
    confere('tela sem o módulo: "Cancelar" fecha o novo perfil', fechou, '');

    await p.click('[data-action="pf-edita"][data-p="' + idVendas + '"]');
    await p.waitForSelector('form[data-form="perfil"]', { timeout: 5000 });
    const caixas = await p.$$eval('form[data-form="perfil"] input[type=checkbox][name=perm]', (l) => l.map((x) => x.value));
    confere('tela sem o módulo: perfil sem a caixa "Responder aos pedidos de aprovação da atendente"', !caixas.includes('whatsapp.aprovar') && caixas.includes('whatsapp.atender'), caixas.join(','));
    await p.fill('#f-pfn', 'Vendas e WhatsApp');
    await p.click('form[data-form="perfil"] button[type=submit]');
    await esp(1200);
    const r = await nv(s, 'GET', '/api/perfis', undefined, cookie);
    const v = (r.j.perfis || []).find((x) => x.id === idVendas) || {};
    confere('tela sem o módulo: salvar o perfil mantém a permissão escondida', v.nome === 'Vendas e WhatsApp' && (v.perms || []).includes('whatsapp.aprovar') && (v.perms || []).includes('whatsapp.atender'), JSON.stringify(v));
    confere('tela: sem erro de JavaScript', !erros.length, erros.join(' | '));
  } finally { await browser.close(); }
}

(async () => {
  const sim = await ligaSimulados();
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-wa-mod-'));
  let ultimo = null;
  try {
    await comModulo(sim, dados);
    await semModulo(sim, dados);
    await religa(sim, dados);
  } catch (e) { falhas.push('exceção'); console.error('FALHOU: ' + (e.stack || e)); }
  for (const p of procs) { ultimo = p; try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
  sim.close();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nWhatsApp (módulo da atendente) OK.');
  process.exit(0);
})();
