// WhatsApp, bloco E do plano da atendente: as telas. Com a Meta e o Claude simulados (sem internet, sem custo).
// Servidor: abrir a conversa pelo app (mensagens, áudio transcrito, foto; marca como lida), responder pelo app (a
// conversa passa para quem respondeu), mídia só com nome gerado pelo servidor, encerrar (a próxima mensagem reabre),
// permissões (sem whatsapp.atender: 403 e nada de conversas no /api/all).
// Tela (Playwright, se houver): aba WhatsApp com contagem, "Aguardando sua decisão" com os botões do pedido de visita,
// lista e conversa (foto, áudio com transcrição, "o que a atendente gravou"), Assumir, responder, Encerrar, celular
// (390 px: lista ou conversa, com voltar, sem rolagem lateral) e "Desligar atendente" em Configurações.
// Uso: node tools/teste-whatsapp-telas.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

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
const meta = { enviados: [], modelos: [] };
const WABA = '209876543210123';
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
        if (req.method === 'POST' && u.pathname === '/v23.0/' + WABA + '/message_templates') {
          const b = JSON.parse(buf.toString('utf8'));
          meta.modelos.push(b);
          return j(200, { id: 'tpl' + meta.modelos.length, status: b.name === 'aviso_equipe' ? 'APPROVED' : 'PENDING', category: 'UTILITY' });
        }
        if (req.method === 'GET' && u.pathname === '/v23.0/' + WABA + '/message_templates') return j(200, { data: meta.modelos.map((x) => ({ name: x.name, language: x.language, status: 'APPROVED' })) });
        if (req.method === 'GET' && u.pathname === '/v23.0/' + NUM_ID) return j(200, { display_phone_number: '+55 41 3000-0000', verified_name: 'Klistocch', quality_rating: 'GREEN' });
        if (req.method === 'GET' && u.pathname === '/v23.0/midia-audio-1') return j(200, { url: 'http://127.0.0.1:' + srv.address().port + '/baixar/audio-1', mime_type: 'audio/ogg; codecs=opus', file_size: 10 });
        if (req.method === 'GET' && u.pathname === '/baixar/audio-1') { res.writeHead(200, { 'content-type': 'audio/ogg' }); return res.end('OGG-AUDIO!'); }
        if (req.method === 'GET' && u.pathname === '/v23.0/midia-foto-1') return j(200, { url: 'http://127.0.0.1:' + srv.address().port + '/baixar/foto-1', mime_type: 'image/png', file_size: 68 });
        if (req.method === 'GET' && u.pathname === '/baixar/foto-1') { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(PNG); }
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
async function ligaNuvem(simPorta) {
  const porta = 20120 + Math.floor(Math.random() * 120);
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-wa-t-'));
  const sim = 'http://127.0.0.1:' + simPorta;
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(porta),
    KLISTOCCH_CLAUDE_CHAVE: CHAVE_CLAUDE, KLISTOCCH_TRANSCRICAO_CHAVE: CHAVE_TR, KLISTOCCH_MODULOS: 'atendente',
    KLISTOCCH_WHATSAPP_TESTE: JSON.stringify({ base: sim, claude: sim, transcricao: sim, esperaMs: 150, tickMs: 200, minutoMs: 1000, horaLembrete: '00:00', horaFimLembrete: '24:00' }),
  });
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 150; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await pedido(porta, 'GET', '/api/saude', undefined, BASE);
    if (r.s === 200) return { porta, dados, proc, log: () => log };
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
const msgBotao = (de, id, titulo) => envelope({ contacts: [{ profile: { name: 'Fulano' }, wa_id: de }], messages: [{ from: de, id: 'wamid.B' + (++seqMsg), timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: 'button_reply', button_reply: { id, title: titulo || id } } }] });
const msgAudio = (de) => envelope({ contacts: [{ profile: { name: 'Carla' }, wa_id: de }], messages: [{ from: de, id: 'wamid.AU' + (++seqMsg), timestamp: String(Math.floor(Date.now() / 1000)), type: 'audio', audio: { id: 'midia-audio-1', mime_type: 'audio/ogg; codecs=opus' } }] });
// espera a fila da atendente esvaziar (sem pedidos novos ao Claude nem envios por um tempo)
async function calma(ms) {
  let a = -1, b = -1;
  for (let i = 0; i < 60; i++) { await esp(ms || 250); if (claude.pedidos.length === a && meta.enviados.length === b) return; a = claude.pedidos.length; b = meta.enviados.length; }
}
const paraNum = (n) => meta.enviados.filter((x) => x.to === n);
const textoDe = (m) => (m.text && m.text.body) || '';
const ultimoUser = (b) => { const m = b.messages[b.messages.length - 1]; return typeof m.content === 'string' ? m.content : JSON.stringify(m.content); };
const nomesFerr = (b) => (b.tools || []).map((x) => x.name).sort().join(',');
const ver = async (s, adm) => (await nv(s, 'GET', '/api/all', undefined, adm)).j.cols;



const FELIPE = '5541998765432', CARLA = '5541933334444', NOVO = '5541911112222';
const bsb = (d) => new Date((d || new Date()).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const dia = (n) => bsb(new Date(Date.now() + n * 864e5));
async function diz(s, de, texto, nome) { const n = paraNum(de).length; await aviso(s, msgTexto(de, texto, nome || 'Fulano')); await calma(150); return textosPara(de, n); }
const textosPara = (n, desde) => paraNum(n).slice(desde || 0).map((m) => textoDe(m) || (m.interactive && m.interactive.body && m.interactive.body.text) || '').join('\n---\n');
const ferr = (id, name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }] });
const fala = (texto) => ({ content: [{ type: 'text', text: texto }] });
const msgFoto = (de) => envelope({ contacts: [{ profile: { name: 'Carla' }, wa_id: de }], messages: [{ from: de, id: 'wamid.F' + (++seqMsg), timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'midia-foto-1', mime_type: 'image/png', caption: 'a parede da cozinha' } }] });
async function espera(fn, ms) { for (let i = 0; i < (ms || 5000) / 100; i++) { if (await fn()) return true; await esp(100); } return false; }
const telefone = require(path.join(RAIZ, 'servidor', 'telefone.js'));
const WC = (n) => 'wc' + telefone.chave(n);

async function testesServidor(s) {
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  let r, t, cols;
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, wabaId: WABA, token: TOKEN, segredoApp: SEGREDO, ligado: true, modeloAviso: { nome: 'aviso_equipe', idioma: 'pt_BR' }, atendente: { ligada: true, nome: 'Lia', empresa: 'Klistocch' } }, adm);
  confere('WhatsApp e atendente ligados', r.s === 200 && r.j.pronto && r.j.atendente.pronta, r.t);
  await nv(s, 'PATCH', '/api/usuarios/felipe', { telefone: '(41) 99876-5432', aprova: ['agenda', 'orcamentos'] }, adm);
  await nv(s, 'POST', '/api/usuarios', { nome: 'Ana Souza', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'clC', data: { nome: 'Carla Mendes', telefone: '(41) 93333-4444', endereco: 'Rua das Flores, 100', cidade: 'Curitiba' } }, adm);
  await diz(s, FELIPE, 'oi', 'Felipe');

  // ---------- conversa com texto, áudio e foto ----------
  claude.roteiro.push(ferr('tm1', 'atualizar_memoria', { resumo: 'Quer cozinha planejada; prefere MDF branco.' }));
  claude.roteiro.push(fala('Oi, Carla! Que bom falar com você.'));
  await diz(s, CARLA, 'Oi, quero uma cozinha', 'Carla');
  await aviso(s, msgAudio(CARLA)); await calma(200);
  await aviso(s, msgFoto(CARLA)); await calma(200);
  cols = await ver(s, adm);
  const cv = cols.conversas[WC(CARLA)];
  confere('conversa da Carla com a atendente e mensagens não lidas', cv && cv.estado === 'ia' && cv.naoLidas >= 3, JSON.stringify(cv));
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=' + WC(CARLA), undefined, adm);
  cols = await ver(s, adm);
  confere('ler sem "lida=1" (aba em segundo plano) não marca como lida', r.s === 200 && cols.conversas[WC(CARLA)].naoLidas >= 3, JSON.stringify(cols.conversas[WC(CARLA)]));
  confere('mídia baixada e transcrição marcam a conversa (msgsEm) para a tela recarregar', !!cols.conversas[WC(CARLA)].msgsEm, JSON.stringify(cols.conversas[WC(CARLA)]));
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=' + WC(CARLA) + '&lida=1', undefined, adm);
  const L = (r.j && r.j.mensagens) || [];
  const au = L.find((m) => m.tipo === 'audio'), ft = L.find((m) => m.tipo === 'imagem');
  confere('abrir a conversa: mensagens em ordem, com entrada e saída da atendente', r.s === 200 && L.length >= 5 && L[0].dir === 'entrada' && /cozinha/.test(L[0].texto) && L.some((m) => m.dir === 'saida' && m.autor === 'ia' && /Que bom/.test(m.texto)), r.t);
  confere('áudio com a transcrição; foto com a legenda e o arquivo baixado', au && au.transcricao === 'quero um guarda-roupa para o quarto do casal' && au.midiaOk === true && /^wa-[a-f0-9]{16}\.ogg$/.test(au.midia.arquivo) && ft && ft.texto === 'a parede da cozinha' && ft.midiaOk && /\.png$/.test(ft.midia.arquivo), JSON.stringify([au, ft]));
  confere('janela de 24 h aberta e a conversa vem junto', r.j && r.j.janelaAberta === true && r.j.conversa.id === WC(CARLA), r.t.slice(0, 300));
  confere('a resposta não leva dados internos (id da Meta, caminho do arquivo)', !/wamid\.|metaId|"caminho"|\/tmp\//.test(r.t), r.t.slice(0, 400));
  cols = await ver(s, adm);
  confere('abrir a conversa marca como lida', cols.conversas[WC(CARLA)].naoLidas === 0, JSON.stringify(cols.conversas[WC(CARLA)]));
  confere('a memória que a atendente gravou chega à tela (contatosWhatsapp)', /MDF branco/.test(cols.contatosWhatsapp['wa' + telefone.chave(CARLA)].resumo || ''), JSON.stringify(cols.contatosWhatsapp['wa' + telefone.chave(CARLA)]));
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=wcnaoexiste', undefined, adm);
  confere('conversa que não existe: 404', r.s === 404, r.t);

  // ---------- mídia ----------
  r = await nv(s, 'GET', '/api/whatsapp/midia/' + au.midia.arquivo, undefined, adm);
  confere('áudio: tipo audio/ogg, inline, sem cache público', r.s === 200 && /^audio\/ogg/.test(r.h['content-type']) && /inline/.test(r.h['content-disposition'] || '') && r.buf.toString() === 'OGG-AUDIO!' && /sandbox/.test(r.h['content-security-policy'] || ''), JSON.stringify(r.h));
  r = await nv(s, 'GET', '/api/whatsapp/midia/' + ft.midia.arquivo, undefined, adm);
  confere('foto: image/png', r.s === 200 && /^image\/png/.test(r.h['content-type']) && r.buf.equals(PNG), JSON.stringify(r.h));
  for (const nome of ['..%2Fconfig.json', 'wa-123.png', 'wa-0123456789abcdef.png', 'foto.png', '%2E%2E%2Fdados.json']) {
    r = await nv(s, 'GET', '/api/whatsapp/midia/' + nome, undefined, adm);
    confere('mídia com nome inválido ou inexistente (' + nome + '): 404', r.s === 404, r.s + ' ' + r.t.slice(0, 100));
  }
  r = await nv(s, 'GET', '/api/whatsapp/midia/' + au.midia.arquivo, undefined, '');
  confere('mídia sem login: recusada', r.s === 401 || r.s === 403, r.s);

  // ---------- responder pelo app ----------
  r = await nv(s, 'POST', '/api/whatsapp/responder', { id: WC(CARLA), texto: '   ' }, adm);
  confere('responder vazio: 422', r.s === 422, r.t);
  r = await nv(s, 'POST', '/api/whatsapp/responder', { id: WC(CARLA), texto: 'x'.repeat(4001) }, adm);
  confere('responder com mais de 4.000 letras: 422', r.s === 422, r.t);
  const nC = paraNum(CARLA).length, nPed = claude.pedidos.length;
  r = await nv(s, 'POST', '/api/whatsapp/responder', { id: WC(CARLA), texto: 'Oi Carla, aqui é o Felipe.\nPosso te ligar?' }, adm);
  await calma(150);
  cols = await ver(s, adm);
  const cv2 = cols.conversas[WC(CARLA)];
  confere('responder pelo app: chega à Carla e a conversa passa para o Felipe', r.s === 200 && paraNum(CARLA).length === nC + 1 && textoDe(paraNum(CARLA)[nC]) === 'Oi Carla, aqui é o Felipe.\nPosso te ligar?' && cv2.estado === 'humano' && cv2.assumidaPor === 'felipe', r.t + JSON.stringify(cv2));
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=' + WC(CARLA), undefined, adm);
  const ult = r.j.mensagens[r.j.mensagens.length - 1];
  confere('a mensagem do app fica registrada como do Felipe', ult.dir === 'saida' && ult.autor === 'humano:felipe', JSON.stringify(ult));
  await diz(s, CARLA, 'pode sim', 'Carla');
  confere('com a conversa assumida, a atendente não responde', claude.pedidos.length === nPed && paraNum(CARLA).length === nC + 1, claude.pedidos.length - nPed);

  // ---------- encerrar e reabrir ----------
  r = await nv(s, 'POST', '/api/whatsapp/conversa/estado', { id: WC(CARLA), estado: 'encerrada' }, adm);
  cols = await ver(s, adm);
  confere('encerrar: estado encerrada, quem encerrou e sem não lidas', r.s === 200 && cols.conversas[WC(CARLA)].estado === 'encerrada' && cols.conversas[WC(CARLA)].encerradaPor === 'felipe' && cols.conversas[WC(CARLA)].naoLidas === 0, JSON.stringify(cols.conversas[WC(CARLA)]));
  r = await nv(s, 'POST', '/api/whatsapp/conversa/estado', { id: WC(CARLA), estado: 'pausada' }, adm);
  confere('estado inválido: 422', r.s === 422, r.t);
  claude.roteiro.push(fala('Oi de novo, Carla!'));
  t = await diz(s, CARLA, 'oi, voltei', 'Carla');
  cols = await ver(s, adm);
  confere('mensagem nova reabre a conversa encerrada com a atendente, limpa', cols.conversas[WC(CARLA)].estado === 'ia' && cols.conversas[WC(CARLA)].naoLidas === 1 && /Oi de novo/.test(t) && cols.conversas[WC(CARLA)].encerradaPor == null && cols.conversas[WC(CARLA)].passadaMotivo == null && !!cols.conversas[WC(CARLA)].reabertaEm, JSON.stringify(cols.conversas[WC(CARLA)]) + t);

  // ---------- pedido de visita (para a tela) ----------
  claude.roteiro.push(ferr('tv1', 'pedir_visita', { opcoes: [{ data: dia(3), periodo: 'manha' }, { data: dia(4), periodo: 'horario', hora: '15:30' }] }));
  claude.roteiro.push(fala('Vou confirmar com a equipe!'));
  await diz(s, CARLA, 'quero marcar a visita', 'Carla');
  cols = await ver(s, adm);
  const apV = Object.entries(cols.aprovacoes || {}).find(([, a]) => a.tipo === 'visita' && a.status === 'pendente');
  confere('pedido de visita pendente para o Felipe', !!apV && JSON.stringify(apV[1].para) === '["felipe"]', JSON.stringify(cols.aprovacoes));
  // número novo, que fica com a atendente
  await diz(s, NOVO, 'Bom dia, vocês fazem painel de TV?', 'Gustavo');

  // ---------- permissões ----------
  const ana = await entra(s, 'ana', 'ana-senha-boa-1');
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=' + WC(CARLA), undefined, ana);
  let r2 = await nv(s, 'POST', '/api/whatsapp/responder', { id: WC(CARLA), texto: 'oi' }, ana);
  const r3 = await nv(s, 'GET', '/api/whatsapp/midia/' + au.midia.arquivo, undefined, ana);
  confere('sem whatsapp.atender: não lê, não responde, não vê mídia (403)', r.s === 403 && r2.s === 403 && r3.s === 403, [r.s, r2.s, r3.s].join(','));
  let cA = (await nv(s, 'GET', '/api/all', undefined, ana)).j.cols;
  confere('sem whatsapp.atender: nada de conversas, contatos e aprovações no /api/all', !cA.conversas && !cA.contatosWhatsapp && !cA.aprovacoes, Object.keys(cA).join(','));
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['agenda.editar', 'fin.receber', 'whatsapp.atender'] }, adm);
  const ana2 = await entra(s, 'ana', 'ana-senha-boa-1');
  r = await nv(s, 'GET', '/api/whatsapp/conversa?id=' + WC(NOVO), undefined, ana2);
  r2 = await nv(s, 'POST', '/api/whatsapp/aprovacao', { id: apV[0], opcao: 'o0' }, ana2);
  cA = (await nv(s, 'GET', '/api/all', undefined, ana2)).j.cols;
  confere('com whatsapp.atender: lê a conversa; sem whatsapp.aprovar não decide nem vê as aprovações', r.s === 200 && r2.s === 403 && !!cA.conversas && !cA.aprovacoes, [r.s, r2.s, Object.keys(cA).join(',')].join(' '));
  return { apId: apV[0] };
}

// ---------- tela ----------
async function testesTela(s, info) {
  let playwright = null;
  try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO (tela): Playwright não instalado.'); return; }
  let browser;
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO (tela): Chromium não abriu.'); return; }
  const erros = [];
  async function contexto(vp) {
    const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 } });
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
    const page = await ctx.newPage();
    page.on('pageerror', (e) => erros.push(e.message));
    return { ctx, page };
  }
  async function login(page, u, senha) {
    await page.goto('http://' + DOM + '/');
    await page.waitForSelector('#kl-u', { timeout: 15000 });
    await page.fill('#kl-u', u); await page.fill('#kl-s', senha);
    await page.click('#kl-login button[type=submit]');
    await page.waitForSelector('#tab-config', { timeout: 15000 });
    await esp(800);
  }
  const prints = process.env.KL_PRINTS || os.tmpdir();
  try {
    const A = await contexto();
    const p = A.page;
    await login(p, 'felipe', 'senha-forte-123');
    await p.waitForFunction(() => !document.querySelector('#tab-whatsapp').hidden, null, { timeout: 8000 }).catch(() => null);
    const nw = await p.evaluate(() => ({ vis: !document.querySelector('#tab-whatsapp').hidden, n: document.querySelector('#n-whatsapp').hidden ? 0 : Number(document.querySelector('#n-whatsapp').textContent) }));
    confere('tela: aba WhatsApp aparece para o administrador, com a contagem (não lidas + decisão)', nw.vis && nw.n >= 2, JSON.stringify(nw));
    await p.click('#tab-whatsapp');
    await p.waitForSelector('.wa-dec', { timeout: 8000 });
    const dec = await p.evaluate(() => [...document.querySelectorAll('.wa-dec')].map((d) => ({ t: d.textContent, b: [...d.querySelectorAll('button')].map((x) => x.textContent) }))[0]);
    confere('tela: "Aguardando sua decisão" com o pedido de visita e os botões do WhatsApp', /Visita técnica/.test(dec.t) && /Carla Mendes/.test(dec.t) && !/Qual confirmo\?/.test(dec.t) && dec.b.length === 3 && /manhã/.test(dec.b[0]) && /15:30/.test(dec.b[1]) && dec.b[2] === 'Outra data', JSON.stringify(dec));
    const itens = await p.evaluate(() => [...document.querySelectorAll('.wa-it')].map((x) => x.textContent));
    confere('tela: lista com as conversas (Carla pelo nome do cadastro, número novo pelo nome do WhatsApp, com a última mensagem)', itens.some((x) => /^Carla Mendes/.test(x) && /Atendente/.test(x) && /Vou confirmar com a equipe/.test(x)) && itens.some((x) => /^Gustavo/.test(x) && /Atendente/.test(x)), JSON.stringify(itens));
    await p.screenshot({ path: path.join(prints, 'whatsapp-tela.png'), fullPage: true });
    // "Outra data": formulário na hora
    await p.click('.wa-dec [data-action="wa-outra"]');
    await p.waitForSelector('#wa-od-' + info.apId, { timeout: 3000 });
    confere('tela: "Outra data" abre dia e horário ali mesmo', !!(await p.$('#wa-oh-' + info.apId)) && !!(await p.$('[data-op="outra"]')));
    await p.click('.wa-dec [data-action="wa-outra"]');
    // decidir a primeira opção
    const nCarla = paraNum(CARLA).length;
    await p.click('.wa-dec [data-op="o0"]');
    await espera(async () => paraNum(CARLA).length > nCarla, 5000);
    let cols = await ver(s, await entra(s, 'felipe', 'senha-forte-123'));
    const ap = cols.aprovacoes[info.apId];
    confere('tela: tocar na opção confirma a visita (canal app), lança na agenda e avisa a cliente', ap.status === 'decidida' && ap.decisao.canal === 'app' && ap.compromissoId && cols.compromissos[ap.compromissoId] && cols.compromissos[ap.compromissoId].tipo === 'visita_tecnica' && paraNum(CARLA).length > nCarla, JSON.stringify(ap));
    await p.waitForFunction(() => /Nenhum pedido da atendente esperando/.test(document.querySelector('#content').textContent), null, { timeout: 8000 }).catch(() => null);
    confere('tela: o pedido decidido sai da lista sozinho', await p.evaluate(() => /Nenhum pedido da atendente esperando/.test(document.querySelector('#content').textContent)));
    // abrir a conversa da Carla
    await p.click('.wa-it:has-text("Carla Mendes")');
    await p.waitForSelector('#wa-msgs .wa-msg', { timeout: 8000 });
    await esp(400);
    const conv = await p.evaluate(() => ({
      img: !!document.querySelector('#wa-msgs img[src^="/api/whatsapp/midia/wa-"]'),
      audio: !!document.querySelector('#wa-msgs audio[src^="/api/whatsapp/midia/wa-"]'),
      tr: /guarda-roupa para o quarto do casal/.test(document.querySelector('#wa-msgs').textContent),
      grav: (document.querySelector('.wa-grav') || {}).textContent || '',
      fim: (() => { const b = document.querySelector('#wa-msgs'); return b.scrollHeight - b.scrollTop - b.clientHeight < 4; })(),
      botoes: [...document.querySelectorAll('.wa-cab button')].map((x) => x.textContent),
      imgOk: (() => { const i = document.querySelector('#wa-msgs img'); return i && i.complete && i.naturalWidth === 1; })(),
    }));
    confere('tela: conversa com foto, áudio e a transcrição, e já rolada até o fim', conv.img && conv.audio && conv.tr && conv.fim, JSON.stringify(conv));
    confere('tela: a foto carrega pelo servidor', conv.imgOk, JSON.stringify(conv));
    confere('tela: "o que a atendente gravou": cadastro, memória e a visita', /Cadastro:.*Carla Mendes/.test(conv.grav) && /MDF branco/.test(conv.grav) && /Visitas:/.test(conv.grav), conv.grav);
    confere('tela: com a atendente, botões Assumir e Encerrar', conv.botoes.includes('Assumir') && conv.botoes.includes('Encerrar') && !conv.botoes.includes('Devolver à atendente'), JSON.stringify(conv.botoes));
    await p.screenshot({ path: path.join(prints, 'whatsapp-conversa.png'), fullPage: true });
    await p.click('.wa-cab [data-e="humano"]');
    await p.waitForFunction(() => [...document.querySelectorAll('.wa-cab button')].some((x) => x.textContent === 'Devolver à atendente'), null, { timeout: 8000 }).catch(() => null);
    cols = await ver(s, await entra(s, 'felipe', 'senha-forte-123'));
    confere('tela: Assumir passa a conversa para a equipe e troca o botão', cols.conversas[WC(CARLA)].estado === 'humano' && await p.evaluate(() => [...document.querySelectorAll('.wa-cab button')].some((x) => x.textContent === 'Devolver à atendente')), JSON.stringify(cols.conversas[WC(CARLA)]));
    // responder pela tela; a lista atualiza por baixo sem apagar o que está sendo escrito
    await p.fill('#wa-resp', 'Combinado, Carla!');
    await diz(s, NOVO, 'e tem prazo?', 'Gustavo');
    await diz(s, CARLA, 'estou aqui', 'Carla');
    await aviso(s, msgFoto(CARLA)); await calma(200);
    await p.waitForFunction(() => /estou aqui/.test(document.querySelector('#wa-msgs').textContent) && document.querySelectorAll('#wa-msgs img').length >= 2, null, { timeout: 8000 }).catch(() => null);
    const foco = await p.evaluate(() => ({ txt: /estou aqui/.test(document.querySelector('#wa-msgs').textContent), imgs: document.querySelectorAll('#wa-msgs img').length, foco: document.activeElement && document.activeElement.id }));
    confere('tela: escrevendo na caixa, a mensagem e a foto novas aparecem (a foto depois de baixar) sem apagar o texto nem tirar o foco', (await p.inputValue('#wa-resp')) === 'Combinado, Carla!' && foco.txt && foco.imgs >= 2 && foco.foco === 'wa-resp', JSON.stringify(foco));
    const n2 = paraNum(CARLA).length;
    await p.click('[data-action="wa-enviar"]');
    await espera(async () => paraNum(CARLA).length > n2, 5000);
    await p.waitForFunction(() => /Combinado, Carla!/.test(document.querySelector('#wa-msgs').textContent), null, { timeout: 8000 }).catch(() => null);
    confere('tela: responder envia à Carla, limpa a caixa e mostra a mensagem com o nome de quem mandou', textoDe(paraNum(CARLA)[n2] || {}) === 'Combinado, Carla!' && (await p.inputValue('#wa-resp')) === '' && await p.evaluate(() => [...document.querySelectorAll('#wa-msgs .wa-msg.out')].some((m) => /felipe/.test(m.textContent) && /Combinado, Carla!/.test(m.textContent))), textosPara(CARLA, n2));
    await p.click('.wa-cab [data-e="encerrada"]');
    await p.waitForFunction(() => /Encerrada/.test((document.querySelector('.wa-it[aria-current="true"]') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => null);
    confere('tela: Encerrar marca a conversa como encerrada na lista', await p.evaluate(() => /Encerrada/.test((document.querySelector('.wa-it[aria-current="true"]') || {}).textContent || '')));
    // celular: lista ou conversa, com voltar
    const C = await contexto({ width: 390, height: 844 });
    await login(C.page, 'felipe', 'senha-forte-123');
    await C.page.waitForSelector('#tab-whatsapp:not([hidden])', { timeout: 8000 });
    await C.page.click('#tab-whatsapp');
    await C.page.waitForSelector('.wa-it', { timeout: 8000 });
    const m1 = await C.page.evaluate(() => ({ lista: getComputedStyle(document.querySelector('.wa-lista')).display !== 'none', conv: getComputedStyle(document.querySelector('.wa-conv')).display === 'none', larg: document.documentElement.scrollWidth <= window.innerWidth }));
    await C.page.click('.wa-it:has-text("Gustavo")');
    await C.page.waitForSelector('#wa-msgs .wa-msg', { timeout: 8000 });
    const m2 = await C.page.evaluate(() => ({ lista: getComputedStyle(document.querySelector('.wa-lista')).display === 'none', volta: getComputedStyle(document.querySelector('.wa-volta')).display !== 'none', larg: document.documentElement.scrollWidth <= window.innerWidth }));
    await C.page.screenshot({ path: path.join(prints, 'whatsapp-celular.png'), fullPage: true });
    await C.page.click('.wa-volta');
    const m3 = await C.page.evaluate(() => getComputedStyle(document.querySelector('.wa-lista')).display !== 'none' && !document.querySelector('.wa-conv .wa-msgs'));
    confere('tela no celular (390 px): lista, depois só a conversa com voltar, sem rolagem lateral', m1.lista && m1.conv && m1.larg && m2.lista && m2.volta && m2.larg && m3, JSON.stringify([m1, m2, m3]));
    // sem permissão: sem a aba
    const B = await contexto();
    await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['agenda.editar', 'fin.receber'] }, await entra(s, 'felipe', 'senha-forte-123'));
    await login(B.page, 'ana', 'ana-senha-boa-1');
    confere('tela: sem whatsapp.atender nem aprovar, a aba não aparece', await B.page.evaluate(() => document.querySelector('#tab-whatsapp').hidden));
    // Configurações: Desligar atendente
    await p.click('#tab-config');
    await p.waitForSelector('[data-action="wa-at-desligar"]', { timeout: 10000 });
    await p.click('[data-action="wa-at-desligar"]');
    await esp(800);
    const cfg = (await nv(s, 'GET', '/api/whatsapp/config', undefined, await entra(s, 'felipe', 'senha-forte-123'))).j;
    confere('Configurações: "Desligar atendente" desliga na hora e mantém o resto (nome Lia)', cfg.atendente.ligada === false && cfg.atendente.nome === 'Lia' && cfg.ligado === true && !(await p.$('[data-action="wa-at-desligar"]')), JSON.stringify(cfg.atendente));
    confere('tela: sem erro de JavaScript', !erros.length, erros.join(' | '));
  } finally { await browser.close(); }
}

(async () => {
  const sim = await ligaSimulados();
  let s = null;
  try {
    s = await ligaNuvem(sim.address().port);
    const info = await testesServidor(s);
    await testesTela(s, info);
  } catch (e) { falhas.push('exceção'); console.error('FALHOU: ' + (e.stack || e)); }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
  sim.close();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); if (s) console.error(s.log().split('\n').slice(-30).join('\n')); process.exit(1); }
  console.log('\nWhatsApp (telas) OK.');
  process.exit(0);
})();
