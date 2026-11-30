// WhatsApp oficial, parte 1 (bloco A do plano da atendente): base sem IA, servidor na nuvem com a Meta simulada.
// Configuração (só com whatsapp.config, token e segredo cifrados no disco), verificação do aviso, assinatura,
// mensagens repetidas, quem escreveu (equipe, cliente com o 9 a mais ou a menos, desconhecido), mídia baixada depois,
// status de falha, janela de 24 h no envio, modelo de teste, erros da Meta em português, recorte das conversas por
// permissão, telefone dos usuários (normalizado, um por pessoa, escondido de quem não é administrador), desligado não
// guarda nada e as repetidas continuam ignoradas depois de religar o servidor.
// Tela (se o Playwright estiver instalado): Configurações › WhatsApp e o telefone na janela do usuário.
// Uso: node tools/teste-whatsapp-base.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const DOM = 'gestao.teste.com.br';
const BASE = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
const procs = [];
const NUM_ID = '109876543210987';
const TOKEN = 'EAAGteste' + 'x'.repeat(40);
const SEGREDO = crypto.randomBytes(16).toString('hex');

// ---------- Meta simulada ----------
const meta = { enviados: [], baixados: 0 };
function ligaMeta() {
  return new Promise((ok) => {
    const srv = http.createServer((req, res) => {
      const partes = []; req.on('data', (c) => partes.push(c));
      req.on('end', () => {
        const auth = req.headers.authorization === 'Bearer ' + TOKEN;
        const j = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (!auth) return j(401, { error: { message: 'Invalid OAuth access token', code: 190 } });
        const u = new URL(req.url, 'http://x');
        if (req.method === 'GET' && u.pathname === '/v23.0/' + NUM_ID) return j(200, { display_phone_number: '+55 41 3000-0000', verified_name: 'Klistocch Teste', quality_rating: 'GREEN' });
        if (req.method === 'POST' && u.pathname === '/v23.0/' + NUM_ID + '/messages') {
          const b = JSON.parse(Buffer.concat(partes).toString('utf8'));
          if (b.to === '5541900001111') return j(400, { error: { message: '(#131030) Recipient phone number not in allowed list', code: 131030 } });
          meta.enviados.push(b);
          return j(200, { messages: [{ id: 'wamid.SAIDA' + meta.enviados.length }] });
        }
        if (req.method === 'GET' && u.pathname === '/v23.0/midia-foto-1') return j(200, { url: 'http://127.0.0.1:' + srv.address().port + '/baixar/foto-1', mime_type: 'image/jpeg', file_size: 9 });
        if (req.method === 'GET' && u.pathname === '/baixar/foto-1') { meta.baixados++; res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end('FOTO-JPEG'); }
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
async function ligaNuvem(metaPorta, dadosExistentes, portaFixa) {
  const porta = portaFixa || 19990 + Math.floor(Math.random() * 120);
  const dados = dadosExistentes || fs.mkdtempSync(path.join(os.tmpdir(), 'kl-wa-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(porta),
    KLISTOCCH_WHATSAPP_TESTE: JSON.stringify({ base: 'http://127.0.0.1:' + metaPorta }),
  });
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 150; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await pedido(porta, 'GET', '/api/saude', undefined, BASE);
    if (r.s === 200) return { porta, dados, proc, log: () => log, saiu: () => saiu };
  }
  throw new Error('o servidor (nuvem) não ligou: ' + log);
}
async function desliga(s) {
  s.proc.kill('SIGTERM');
  for (let i = 0; i < 100 && s.saiu() === null; i++) await esp(100);
}
const nv = (s, metodo, caminho, corpo, cookie) => pedido(s.porta, metodo, caminho, corpo, Object.assign({}, BASE, cookie ? { cookie } : {}));
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
}
const us = (r, u) => ((r.j && r.j.usuarios) || []).find((x) => x.usuario === u) || {};
// aviso da Meta, assinado (ou não) com o segredo do app
function aviso(s, corpo, segredo) {
  const b = Buffer.from(JSON.stringify(corpo));
  const h = { host: DOM, 'content-type': 'application/json' };
  if (segredo !== null) h['x-hub-signature-256'] = 'sha256=' + crypto.createHmac('sha256', segredo || SEGREDO).update(b).digest('hex');
  return pedido(s.porta, 'POST', '/webhooks/whatsapp', b, h);
}
const envelope = (value) => ({ object: 'whatsapp_business_account', entry: [{ id: '555', changes: [{ field: 'messages', value: Object.assign({ messaging_product: 'whatsapp', metadata: { display_phone_number: '554130000000', phone_number_id: NUM_ID } }, value) }] }] });
const msgTexto = (de, id, texto, nome) => envelope({ contacts: [{ profile: { name: nome || 'Fulano' }, wa_id: de }], messages: [{ from: de, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: texto } }] });
const linhasMsgs = (dados) => {
  const dir = path.join(dados, 'whatsapp');
  let r = [];
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) r = r.concat(fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  return r;
};

async function testesServidor(metaSrv) {
  const mp = metaSrv.address().port;
  let s = await ligaNuvem(mp);
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
  const ana = await entra(s, 'ana', 'ana-senha-boa-1');

  // ---------- sem configuração ----------
  let r = await pedido(s.porta, 'GET', '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=123', undefined, { host: DOM });
  confere('sem configuração: verificação do aviso recusada', r.s === 403, r.t);
  r = await aviso(s, msgTexto('5541999990000', 'wamid.A0', 'oi'));
  confere('sem configuração: aviso da Meta responde 404 (nada guardado)', r.s === 404 && !linhasMsgs(s.dados).length, r.t);

  // ---------- permissões nas permissões e nos perfis ----------
  r = await nv(s, 'GET', '/api/perfis', undefined, adm);
  confere('três permissões novas no grupo WhatsApp, Administrador com todas, Escritório sem nenhuma',
    r.s === 200 && ['whatsapp.atender', 'whatsapp.aprovar', 'whatsapp.config'].every((id) => r.j.permissoes.some((x) => x.id === id && x.grupo === 'WhatsApp')) &&
    ['whatsapp.atender', 'whatsapp.aprovar', 'whatsapp.config'].every((id) => r.j.perfis.find((p) => p.id === 'admin').perms.includes(id)) &&
    !r.j.perfis.find((p) => p.id === 'escritorio').perms.some((x) => /^whatsapp/.test(x)), r.t);
  r = await nv(s, 'GET', '/api/whatsapp/config', undefined, ana);
  confere('Escritório sem whatsapp.config não vê a configuração', r.s === 403 && r.j.erro === 'sem_permissao', r.t);
  r = await nv(s, 'GET', '/api/whatsapp/config', undefined, adm);
  confere('administrador vê a configuração vazia e o endereço do aviso', r.s === 200 && !r.j.ligado && !r.j.temToken && r.j.enderecoAviso === 'https://' + DOM + '/webhooks/whatsapp', r.t);

  // ---------- configurar ----------
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, segredoApp: 'curto' }, adm);
  confere('segredo do app inválido é recusado com explicação', r.s === 422 && /32 letras/.test(r.j.mensagem), r.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, ligado: true }, adm);
  confere('não liga sem token e segredo', r.s === 422 && /Para ligar/.test(r.j.mensagem), r.t);
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, wabaId: '222333444555666', token: TOKEN, segredoApp: SEGREDO, ligado: true }, adm);
  const tokVer = r.j && r.j.tokenVerificacao;
  confere('configuração completa liga e gera o token de verificação', r.s === 200 && r.j.ligado && r.j.pronto && r.j.temToken && r.j.temSegredo && /^[A-Za-z0-9_-]{20,}$/.test(tokVer || ''), r.t);
  const cfgDisco = fs.readFileSync(path.join(s.dados, 'config.json'), 'utf8');
  confere('token e segredo ficam cifrados no config.json', !cfgDisco.includes(TOKEN) && !cfgDisco.includes(SEGREDO) && /"token": "aes1:/.test(cfgDisco) && /"segredoApp": "aes1:/.test(cfgDisco));
  confere('a resposta nunca traz o token nem o segredo', !r.t.includes(TOKEN) && !r.t.includes(SEGREDO));
  r = await nv(s, 'POST', '/api/whatsapp/config', { numeroId: NUM_ID, token: '', segredoApp: '' }, adm);
  confere('salvar com token e segredo em branco mantém os guardados', r.s === 200 && r.j.temToken && r.j.temSegredo && r.j.tokenVerificacao === tokVer, r.t);
  r = await nv(s, 'POST', '/api/whatsapp/conferir', {}, adm);
  confere('conferir na Meta traz o número exibido e o nome verificado', r.s === 200 && r.j.numeroExibido === '+55 41 3000-0000' && r.j.nomeVerificado === 'Klistocch Teste', r.t);

  // ---------- verificação do aviso ----------
  r = await pedido(s.porta, 'GET', '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=' + encodeURIComponent(tokVer) + '&hub.challenge=987654', undefined, { host: DOM });
  confere('verificação com o token certo devolve o desafio', r.s === 200 && r.t === '987654', r.t);
  r = await pedido(s.porta, 'GET', '/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=987654', undefined, { host: DOM });
  confere('verificação com token errado é recusada', r.s === 403, r.t);

  // ---------- telefone dos usuários ----------
  r = await nv(s, 'PATCH', '/api/usuarios/felipe', { telefone: '(41) 99876-5432', aprova: ['agenda', 'orcamentos'] }, adm);
  confere('telefone do usuário é normalizado e as áreas gravadas', r.s === 200 && us(r, 'felipe').telefone === '5541998765432' && JSON.stringify(us(r, 'felipe').aprova) === '["agenda","orcamentos"]', r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { telefone: '+55 41 99876 5432' }, adm);
  confere('o mesmo telefone em outra pessoa é recusado', r.s === 409 && r.j.erro === 'telefone_em_uso', r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { telefone: '123' }, adm);
  confere('telefone inválido é recusado', r.s === 422 && r.j.erro === 'telefone', r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { aprova: ['agenda', 'qualquer'] }, adm);
  confere('área de aprovação desconhecida é recusada', r.s === 422 && r.j.erro === 'aprova', r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { telefone: '41 98111-2222' }, ana);
  confere('só o administrador muda o telefone de alguém', r.s === 403, r.t);
  r = await nv(s, 'GET', '/api/usuarios', undefined, ana);
  confere('quem não é administrador não vê o telefone dos colegas', r.s === 200 && us(r, 'felipe').telefone === undefined, r.t);
  r = await nv(s, 'GET', '/api/sessao', undefined, adm);
  confere('mudar telefone não derruba a sessão', r.s === 200, r.t);

  // ---------- chegada das mensagens ----------
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'cl1', data: { nome: 'Maria Souza', telefone: '(41) 98888-7777' } }, adm);
  r = await aviso(s, msgTexto('5541999990000', 'wamid.A1', 'oi'), 'segredo-errado');
  confere('aviso com assinatura errada: 401 e nada guardado', r.s === 401 && !linhasMsgs(s.dados).length, r.t);
  r = await aviso(s, msgTexto('5541999990000', 'wamid.A1', 'oi'), null);
  confere('aviso sem assinatura: 401', r.s === 401, r.t);
  // o cliente escreve pelo número antigo, sem o 9 (o WhatsApp ainda o identifica assim)
  r = await aviso(s, msgTexto('554188887777', 'wamid.C1', 'Bom dia, quero um orçamento de cozinha', 'Maria'));
  confere('mensagem de cliente aceita', r.s === 200 && r.j.novas === 1, r.t);
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  const ctCli = r.j.cols.contatosWhatsapp && r.j.cols.contatosWhatsapp.wa554188887777, cvCli = r.j.cols.conversas && r.j.cols.conversas.wc554188887777;
  confere('cliente reconhecido pelo telefone do cadastro mesmo sem o 9', ctCli && ctCli.tipo === 'cliente' && JSON.stringify(ctCli.clienteIds) === '["cl1"]' && ctCli.nomeCadastro === 'Maria Souza' && ctCli.nomeWhatsapp === 'Maria', JSON.stringify(ctCli));
  confere('conversa criada com prévia, não lidas e a janela de 24 h', cvCli && cvCli.estado === 'humano' && /orçamento de cozinha/.test(cvCli.previa) && cvCli.naoLidas === 1 && !!cvCli.ultimaEntradaEm, JSON.stringify(cvCli));
  r = await aviso(s, msgTexto('554188887777', 'wamid.C1', 'Bom dia, quero um orçamento de cozinha', 'Maria'));
  const todas = linhasMsgs(s.dados).filter((x) => x.metaId === 'wamid.C1');
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  confere('mensagem repetida pela Meta é ignorada (uma linha, não lidas continua 1)', todas.length === 1 && r.j.cols.conversas.wc554188887777.naoLidas === 1, todas.length);
  await aviso(s, msgTexto('5541998765432', 'wamid.E1', 'teste da equipe', 'Felipe'));
  await aviso(s, msgTexto('5511912345678', 'wamid.D1', 'quanto custa?', 'Desconhecido'));
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  confere('equipe reconhecida pelo telefone do usuário', r.j.cols.contatosWhatsapp.wa554198765432 && r.j.cols.contatosWhatsapp.wa554198765432.tipo === 'equipe' && r.j.cols.contatosWhatsapp.wa554198765432.usuario === 'felipe', JSON.stringify(r.j.cols.contatosWhatsapp));
  confere('número sem cadastro fica como desconhecido', r.j.cols.contatosWhatsapp.wa551112345678 && r.j.cols.contatosWhatsapp.wa551112345678.tipo === 'desconhecido');
  // DDI de Configurações › Mensagens (config/geral): cliente de fora cadastrado sem o código do país
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'config', id: 'geral', data: { wa: { ddi: '1', empresa: '', modelos: {} } } }, adm);
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'cl2', data: { nome: 'John Smith', telefone: '415 555 0100' } }, adm);
  await aviso(s, msgTexto('14155550100', 'wamid.US1', 'hello', 'John'));
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  confere('o DDI das Configurações vale para o telefone do cadastro', r.j.cols.contatosWhatsapp.wa14155550100 && r.j.cols.contatosWhatsapp.wa14155550100.tipo === 'cliente' && JSON.stringify(r.j.cols.contatosWhatsapp.wa14155550100.clienteIds) === '["cl2"]', JSON.stringify(r.j.cols.contatosWhatsapp.wa14155550100));
  await nv(s, 'POST', '/api/op', { op: 'update', coll: 'config', id: 'geral', data: { wa: { ddi: '55', empresa: '', modelos: {} } } }, adm);
  // foto com legenda: guarda já, baixa depois
  r = await aviso(s, envelope({ contacts: [{ profile: { name: 'Maria' }, wa_id: '554188887777' }], messages: [{ from: '554188887777', id: 'wamid.F1', timestamp: String(Math.floor(Date.now() / 1000)), type: 'image', image: { id: 'midia-foto-1', mime_type: 'image/jpeg', caption: 'a parede' } }] }));
  let arqFoto = null;
  for (let i = 0; i < 30 && !arqFoto; i++) { await esp(100); arqFoto = (fs.readdirSync(path.join(s.dados, 'arquivos')).find((f) => /^wa-[0-9a-f]{16}\.jpg$/.test(f))) || null; }
  confere('foto: aviso aceito na hora e arquivo baixado depois', r.s === 200 && arqFoto && fs.readFileSync(path.join(s.dados, 'arquivos', arqFoto), 'utf8') === 'FOTO-JPEG', arqFoto);
  await esp(200);
  confere('foto: registro com a legenda e o status midia_ok', linhasMsgs(s.dados).some((x) => x.metaId === 'wamid.F1' && x.texto === 'a parede' && x.midia && x.midia.arquivo === arqFoto) && linhasMsgs(s.dados).some((x) => x.t === 'status' && x.metaId === 'wamid.F1' && x.status === 'midia_ok'));
  r = await nv(s, 'GET', '/arquivo/' + arqFoto, undefined, adm);
  confere('a foto do WhatsApp não sai pela rota dos arquivos do projeto', r.s === 404, r.s);

  // ---------- recorte por permissão ----------
  r = await nv(s, 'GET', '/api/all', undefined, ana);
  confere('Escritório sem whatsapp.atender não recebe contatos nem conversas', r.s === 200 && !r.j.cols.conversas && !r.j.cols.contatosWhatsapp, Object.keys(r.j.cols || {}).join(','));
  r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'conversas', id: 'wc554188887777', data: { estado: 'ia' } }, adm);
  confere('conversas só o servidor grava (nem o administrador por /api/op)', r.s === 403 && r.j.erro === 'so_servidor', r.t);
  await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['agenda.editar', 'fin.receber', 'whatsapp.atender'] }, adm);
  r = await nv(s, 'GET', '/api/all', undefined, ana);
  confere('com whatsapp.atender a pessoa passa a ver as conversas', r.s === 200 && r.j.cols.conversas && r.j.cols.conversas.wc554188887777, Object.keys(r.j.cols || {}).join(','));
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '41 98888-7777', texto: 'oi' }, ana);
  confere('atender não dá acesso à configuração nem ao envio de teste', r.s === 403, r.t);

  // ---------- envio ----------
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '(11) 97777-6666' }, adm);
  const ult = meta.enviados[meta.enviados.length - 1] || {};
  confere('teste com o modelo hello_world vai para a Meta no formato certo', r.s === 200 && r.j.metaId && ult.type === 'template' && ult.template.name === 'hello_world' && ult.template.language.code === 'en_US' && ult.to === '5511977776666', r.t + JSON.stringify(ult));
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '(11) 97777-6666', texto: 'olá' }, adm);
  confere('texto para quem não escreveu nas últimas 24 h é barrado antes da Meta', r.s === 422 && r.j.erro === 'janela_24h' && /24 horas/.test(r.j.mensagem), r.t);
  const antes = meta.enviados.length;
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '(41) 98888-7777', texto: 'Bom dia, Maria! Tudo bem?' }, adm);
  confere('texto dentro das 24 h sai (mesmo com o 9 a mais que o número do WhatsApp)', r.s === 200 && meta.enviados.length === antes + 1 && meta.enviados[antes].type === 'text' && meta.enviados[antes].text.body === 'Bom dia, Maria! Tudo bem?', r.t);
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  confere('o envio entra na conversa do cliente', /Tudo bem/.test(r.j.cols.conversas.wc554188887777.previa) && linhasMsgs(s.dados).some((x) => x.dir === 'saida' && x.conversa === 'wc554188887777' && x.autor === 'humano:felipe'), JSON.stringify(r.j.cols.conversas.wc554188887777));
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '(41) 90000-1111' }, adm);
  confere('erro da Meta (número fora da lista de teste) volta em português', r.s === 422 && r.j.erro === 'fora_da_lista' && /número de teste/.test(r.j.mensagem), r.t);
  // status de falha de entrega
  await aviso(s, envelope({ statuses: [{ id: 'wamid.SAIDA2', status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '554188887777', errors: [{ code: 131026, title: 'Message undeliverable' }] }] }));
  r = await nv(s, 'GET', '/api/all', undefined, adm);
  confere('status de falha fica no arquivo e na conversa', linhasMsgs(s.dados).some((x) => x.t === 'status' && x.status === 'failed') && r.j.cols.conversas.wc554188887777.ultimoErro && /undeliverable/.test(r.j.cols.conversas.wc554188887777.ultimoErro.texto), JSON.stringify(r.j.cols.conversas.wc554188887777));
  // token errado na Meta
  await nv(s, 'POST', '/api/whatsapp/config', { token: 'EAAGerrado' + 'y'.repeat(30) }, adm);
  r = await nv(s, 'POST', '/api/whatsapp/conferir', {}, adm);
  confere('token errado: mensagem para gerar outro', r.s === 502 && r.j.erro === 'token' && /token/.test(r.j.mensagem), r.t);
  await nv(s, 'POST', '/api/whatsapp/config', { token: TOKEN }, adm);

  // ---------- desligado e religar ----------
  r = await nv(s, 'POST', '/api/whatsapp/config', { ligado: false }, adm);
  confere('desligar pela configuração', r.s === 200 && !r.j.ligado, r.t);
  const nAntes = linhasMsgs(s.dados).length;
  r = await aviso(s, msgTexto('554188887777', 'wamid.C2', 'ainda aí?'));
  confere('desligado: responde 200 à Meta e não guarda nada', r.s === 200 && r.j.ignorado === 'desligado' && linhasMsgs(s.dados).length === nAntes, r.t);
  r = await nv(s, 'POST', '/api/whatsapp/testar', { numero: '(11) 97777-6666' }, adm);
  confere('desligado: envio recusado', r.s === 409 && r.j.erro === 'desligado', r.t);
  await nv(s, 'POST', '/api/whatsapp/config', { ligado: true }, adm);
  await desliga(s);
  s = await ligaNuvem(mp, s.dados);
  r = await aviso(s, msgTexto('554188887777', 'wamid.C1', 'Bom dia, quero um orçamento de cozinha', 'Maria'));
  confere('depois de religar o servidor, a repetida continua ignorada', r.s === 200 && r.j.novas === 0 && linhasMsgs(s.dados).filter((x) => x.metaId === 'wamid.C1').length === 1, r.t);
  const adm2 = await entra(s, 'felipe', 'senha-forte-123');
  r = await nv(s, 'GET', '/api/all', undefined, adm2);
  confere('contatos e conversas continuam depois de religar', r.j.cols.conversas.wc554188887777 && r.j.cols.contatosWhatsapp.wa554188887777, Object.keys(r.j.cols));
  return s;
}

async function testesTela(s) {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (e) { console.log('(sem Playwright: testes da tela pulados)'); return; }
  let browser;
  try { browser = await chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO (tela): Chromium não abriu.'); return; }
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let cookie = '';
    await ctx.route('**/*', async (route) => {
      const rq = route.request(), u = new URL(rq.url());
      if (u.hostname !== DOM) return route.abort();
      const h = Object.assign({}, BASE, cookie ? { cookie } : {});
      const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
      for (const k of ['x-op', 'x-versao']) if (rq.headers()[k]) h[k] = rq.headers()[k];
      const x = await pedido(s.porta, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
      const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
      const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
      await route.fulfill({ status: x.s || 502, headers: hh, body: x.buf || Buffer.alloc(0) });
    });
    const page = await ctx.newPage();
    page.on('dialog', (dl) => dl.accept());
    const erros = []; page.on('pageerror', (e) => erros.push(e.message));
    await page.goto('http://' + DOM + '/');
    await page.waitForSelector('#kl-u', { timeout: 15000 });
    await page.fill('#kl-u', 'felipe'); await page.fill('#kl-s', 'senha-forte-123');
    await page.click('#kl-login button[type=submit]');
    await page.waitForSelector('#tab-config', { timeout: 15000 });
    await esp(800);
    await page.evaluate(() => document.querySelector('#tab-config').click());
    await page.waitForSelector('#wa-api-box [data-action="wa-api-salvar"]', { timeout: 15000 });
    confere('tela: Configurações › WhatsApp mostra o número conferido e o endereço do aviso', await page.evaluate(() => {
      const t = document.querySelector('#wa-api-box').textContent;
      return /Klistocch Teste/.test(t) && /webhooks\/whatsapp$/.test(document.querySelector('#wa-api-end').value) && document.querySelector('#wa-api-tok').placeholder.includes('guardad') && document.querySelector('#wa-api-ver').value.length > 20;
    }));
    await page.evaluate(() => document.querySelector('#wa-api-box').previousElementSibling.previousElementSibling.scrollIntoView());
    await esp(200);
    await page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'whatsapp-config.png'), fullPage: false });
    await page.waitForSelector('[data-action="ac-wa"][data-u="ana"]', { timeout: 15000 });
    await page.click('[data-action="ac-wa"][data-u="ana"]');
    await page.waitForSelector('form[data-form="ac-wa"]');
    await page.fill('form[data-form="ac-wa"] input[name=telefone]', '(41) 98111-2222');
    await page.check('form[data-form="ac-wa"] input[value="posvenda"]');
    await page.click('form[data-form="ac-wa"] button[type=submit]');
    await esp(800);
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    const r = await nv(s, 'GET', '/api/usuarios', undefined, adm);
    confere('tela: janela WhatsApp do usuário grava telefone e área', us(r, 'ana').telefone === '5541981112222' && JSON.stringify(us(r, 'ana').aprova) === '["posvenda"]', r.t);
    await page.waitForFunction(() => /\+55 \(41\) 98111-2222/.test(document.querySelector('#ac-box').textContent), null, { timeout: 5000 }).catch(() => null);
    confere('tela: a lista de usuários mostra o telefone formatado', await page.evaluate(() => /\+55 \(41\) 98111-2222/.test(document.querySelector('#ac-box').textContent)));
    await page.setViewportSize({ width: 390, height: 800 });
    await esp(300);
    confere('tela: 390 px sem rolagem horizontal', await page.evaluate(() => document.documentElement.scrollWidth <= 390));
    confere('tela: sem erro de JavaScript', !erros.length, erros.join(' | '));
  } finally { await browser.close(); }
}

(async () => {
  const metaSrv = await ligaMeta();
  let s = null;
  try { s = await testesServidor(metaSrv); await testesTela(s); } catch (e) { falhas.push('exceção'); console.error('FALHOU: ' + (e.stack || e)); }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
  metaSrv.close();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nWhatsApp (base) OK.');
  process.exit(0);
})();
