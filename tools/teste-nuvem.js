// Testes do modo nuvem: login, sessão, proxy, chave longa do celular, senhas cifradas, backup (pasta e S3 simulado),
// restauração, trava da pasta e desligamento sem perder o que está em andamento.
// Liga o servidor de verdade com KLISTOCCH_NUVEM=1. Uso: node tools/teste-nuvem.js [pasta-do-servidor]
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 19700 + Math.floor(Math.random() * 200);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 300)));
  if (!ok) falhas.push(nome);
}
const DOM = 'gestao.teste.com.br';
const MESTRA = 'chave-mestra-de-teste-com-mais-de-32-caracteres';
const temp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nuvem-' + n + '-'));

function envBase(dados, extra) {
  return Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: MESTRA, KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: path.join(dados, '..', path.basename(dados) + '-bk'),
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TRAVA_ESPERA_S: '3',
  }, extra || {});
}
async function liga(dados, extra, esperaFalhar) {
  const p0 = porta++;
  const env = envBase(dados, Object.assign({ KLISTOCCH_PORTA: String(p0) }, extra));
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 100; i++) {
    await esp(100);
    if (saiu !== null) { if (esperaFalhar) return { saiu, log: () => log }; throw new Error('o servidor fechou: ' + log); }
    try { const r = await pedido(p0, 'GET', '/api/saude'); if (r.s === 200) break; } catch (e) { /* ainda ligando */ }
  }
  if (esperaFalhar) { proc.kill('SIGKILL'); return { saiu: 'ligou', log: () => log }; }
  return { porta: p0, proc, log: () => log, saiu: () => saiu, env };
}
function desliga(s, sinal) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill(sinal || 'SIGTERM'); });
}
// o: { host, cookie, chave, ip, origin, proto, tipo }
function pedido(p0, metodo, caminho, corpo, o) {
  o = o || {};
  return new Promise((ok, falha) => {
    const h = { host: o.host || DOM };
    if (o.cookie) h.cookie = o.cookie;
    if (o.chave) h['x-chave'] = o.chave;
    if (o.ip) h['x-real-ip'] = o.ip; // o Caddy escreve o X-Real-IP
    if (o.xff) h['x-forwarded-for'] = o.xff;
    if (o.origin !== false) h.origin = o.origin || 'https://' + DOM;
    h['x-forwarded-proto'] = o.proto || 'https';
    Object.assign(h, o.cabecalhos || {});
    let b = null;
    if (corpo !== undefined) { b = Buffer.isBuffer(corpo) ? corpo : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo)); h['content-type'] = o.tipo || 'application/json'; h['content-length'] = b.length; }
    const r = http.request({ host: '127.0.0.1', port: p0, method: metodo, path: caminho, headers: h }, (res) => {
      const partes = []; res.on('data', (d) => partes.push(d));
      res.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: res.statusCode, j, t, h: res.headers }); });
    });
    r.on('error', falha);
    r.end(b || undefined);
  });
}
// roda um comando sem travar este processo (o S3 simulado mora aqui e precisa responder)
function rodar(args, env) {
  return new Promise((ok) => {
    const c = spawn(process.execPath, args, { env });
    let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
    c.on('exit', (status) => ok({ status, stdout, stderr }));
  });
}
const cookieDe = (r) => String((r.h['set-cookie'] || [])[0] || '').split(';')[0];

// ---------- S3 simulado (confere que a assinatura veio e guarda os objetos) ----------
function s3Falso() {
  const objetos = new Map();
  let semAssinatura = 0;
  const srv = http.createServer((req, res) => {
    const partes = []; req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      if (!/^AWS4-HMAC-SHA256 Credential=AKTESTE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/.test(String(req.headers.authorization || ''))) { semAssinatura++; res.statusCode = 403; return res.end('<Error>assinatura</Error>'); }
      const k = decodeURIComponent(req.url.split('?')[0]);
      if (req.method === 'PUT') { objetos.set(k, Buffer.concat(partes)); res.statusCode = 200; return res.end(); }
      if (req.method === 'GET') { if (!objetos.has(k)) { res.statusCode = 404; return res.end('<Error>NoSuchKey</Error>'); } return res.end(objetos.get(k)); }
      if (req.method === 'DELETE') { objetos.delete(k); res.statusCode = 204; return res.end(); }
      res.statusCode = 405; res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, objetos, semAssinatura: () => semAssinatura, url: 'http://127.0.0.1:' + srv.address().port })));
}

(async () => {
  // ---------- assinatura S3 contra o vetor oficial da AWS ----------
  const s3 = require(path.join(PASTA, 's3.js'));
  const h = s3.assinar({ metodo: 'GET', url: new URL('https://example.amazonaws.com/'), regiao: 'us-east-1', servico: 'service', chave: 'AKIDEXAMPLE',
    segredo: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', hashCorpo: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', quando: new Date(Date.UTC(2015, 7, 30, 12, 36, 0)) });
  confere('assinatura S3 (SigV4) confere com o vetor get-vanilla da AWS', h.authorization === 'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31', h.authorization);
  let chaveRecusada = false; try { s3.chaveOk('klistocch/../x'); } catch (e) { chaveRecusada = true; }
  confere('nome de backup com ".." é recusado', chaveRecusada, '');

  // ---------- contadores de tentativas: encher a tabela não destrava ninguém ----------
  const ac = require(path.join(PASTA, 'acesso.js'));
  const mapa = new Map([['felipe', { n: 10, ini: Date.now(), ate: Date.now() + 900000 }]]);
  for (let i = 0; i < 6000; i++) mapa.set('inventado' + i, { n: 1, ini: Date.now(), ate: 0 });
  ac.podar(mapa, Date.now());
  confere('poda dos contadores mantém o usuário travado', mapa.has('felipe') && mapa.size <= 4000, mapa.size);
  const soTravados = new Map(); for (let i = 0; i < 5001; i++) soTravados.set('t' + i, { n: 10, ini: Date.now(), ate: Date.now() + 900000 });
  ac.podar(soTravados, Date.now());
  confere('poda não apaga travado enquanto couber (até 20 mil)', soTravados.size === 5001, soTravados.size);

  // ---------- não liga sem as variáveis ----------
  const d0 = temp('sem');
  const r0 = await liga(d0, { KLISTOCCH_CHAVE_MESTRA: 'curta' }, true);
  confere('sem chave mestra de 32 caracteres a nuvem não liga', r0.saiu === 2 && /KLISTOCCH_CHAVE_MESTRA/.test(r0.log()), r0.saiu + ' ' + r0.log());

  // ---------- servidor principal ----------
  const dados = temp('dados');
  const s = await liga(dados);
  const P = s.porta;
  let r = await pedido(P, 'GET', '/api/ping');
  confere('ping diz que é nuvem', r.s === 200 && r.j.nuvem === true, r.t);
  r = await pedido(P, 'GET', '/api/all', undefined, { host: '127.0.0.1:' + P });
  confere('outro endereço (Host) é recusado', r.s === 403, r.s);
  r = await pedido(P, 'GET', '/api/all');
  confere('sem login: 401 pedindo usuário e senha (127.0.0.1 não vale como escritório)', r.s === 401 && r.j.erro === 'login', r.t);
  for (let i = 0; i < 15; i++) await pedido(P, 'GET', '/api/changes?since=0', undefined, { ip: '203.0.113.9' });
  r = await pedido(P, 'GET', '/api/all', undefined, { ip: '203.0.113.9' });
  confere('pedidos sem credencial não travam o endereço (sessão vencida no escritório)', r.s === 401 && r.j.erro === 'login', r.t);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' }, { origin: false });
  confere('login sem Origin (fora da tela) é recusado', r.s === 403, r.s);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: 'errada-errada' });
  confere('senha errada: 401 com mensagem genérica', r.s === 401 && /Usuário ou senha incorretos/.test(r.j.mensagem), r.t);
  // 13 pessoas do mesmo escritório (mesmo endereço) entrando certo no mesmo minuto: ninguém é travado
  for (let i = 0; i < 13; i++) { const x = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' }, { ip: '198.51.100.40' }); if (x.s !== 200) { confere('13 entradas certas seguidas do mesmo endereço não travam', false, x.s + ' na ' + (i + 1) + 'ª'); break; } if (i === 12) confere('13 entradas certas seguidas do mesmo endereço não travam', true); }
  r = await pedido(P, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' });
  const ck = cookieDe(r);
  const sc = String((r.h['set-cookie'] || [])[0] || '');
  confere('login certo: cookie HttpOnly, SameSite=Lax e Secure (https pelo Caddy)', r.s === 200 && /HttpOnly/.test(sc) && /SameSite=Lax/.test(sc) && /Secure/.test(sc) && /^__Host-kl_sessao=[A-Za-z0-9_-]{43}$/.test(ck), sc);
  const sess = JSON.parse(fs.readFileSync(path.join(dados, 'sessoes.json'), 'utf8'));
  confere('no disco fica só o sha256 da sessão', !JSON.stringify(sess).includes(ck.split('=')[1]) && Object.keys(sess.sessoes).every((k) => /^[0-9a-f]{64}$/.test(k)), JSON.stringify(sess).slice(0, 120));
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ck });
  confere('com a sessão o escritório lê os dados', r.s === 200 && r.j.cols && r.j.cols.clientes, r.s);
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ck, origin: 'https://site-estranho.com' });
  confere('sessão com Origin de outro site é recusada', r.s === 403, r.s);
  r = await pedido(P, 'GET', '/api/info', undefined, { cookie: ck });
  const chaveCampo = r.j && r.j.chaveCampo;
  confere('info: endereço https e chave do celular com 12 números', r.s === 200 && r.j.endereco === 'https://' + DOM && /^\d{4}-\d{4}-\d{4}$/.test(chaveCampo || ''), r.t);

  // ---------- celular ----------
  r = await pedido(P, 'GET', '/api/all', undefined, { chave: chaveCampo.replace(/-/g, ''), ip: '198.51.100.1' });
  confere('celular entra com a chave longa (sem os traços também)', r.s === 200, r.s);
  r = await pedido(P, 'GET', '/api/usuarios', undefined, { chave: chaveCampo });
  confere('celular não vê os usuários', r.s !== 200, r.s);
  r = await pedido(P, 'GET', '/api/cobranca/config', undefined, { chave: chaveCampo });
  confere('celular não vê a configuração do banco', r.s === 403, r.s);
  // celular esquecido com a chave antiga, no mesmo IP (NAT) do escritório; o X-Forwarded-For muda a cada vez (escrito pelo cliente)
  for (let i = 0; i < 10; i++) await pedido(P, 'GET', '/api/all', undefined, { chave: '123456', ip: '198.51.100.7', xff: '10.0.0.' + i });
  r = await pedido(P, 'GET', '/api/all', undefined, { chave: '654321', ip: '198.51.100.7', xff: '10.9.9.9' });
  const outro = await pedido(P, 'GET', '/api/all', undefined, { chave: '654321', ip: '198.51.100.8' });
  confere('10 chaves erradas travam aquele endereço (X-Real-IP do Caddy; X-Forwarded-For não engana)', r.s === 429 && outro.s === 401, r.s + '/' + outro.s);
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ck, ip: '198.51.100.7' });
  const cel = await pedido(P, 'GET', '/api/all', undefined, { chave: chaveCampo, ip: '198.51.100.7' });
  confere('no endereço travado, quem já entrou e o celular com a chave certa continuam entrando', r.s === 200 && cel.s === 200, r.s + '/' + cel.s);
  // IPv6: o mesmo aparelho troca de endereço dentro da faixa /64
  for (let i = 0; i < 10; i++) await pedido(P, 'GET', '/api/all', undefined, { chave: '123456', ip: '2001:db8:1:2::' + (i + 1).toString(16) });
  r = await pedido(P, 'GET', '/api/all', undefined, { chave: '123456', ip: '2001:db8:1:2:ffff::77' });
  confere('IPv6: a trava vale para a faixa /64 inteira', r.s === 429, r.s);

  // ---------- configurações sensíveis na nuvem ----------
  r = await pedido(P, 'POST', '/api/cobranca/config', { banco: 'asaas', asaas: { ambiente: 'sandbox', apiKey: 'chave-secreta-do-asaas', webhookToken: 'tok-123' } }, { cookie: ck });
  const cfgTxt = fs.readFileSync(path.join(dados, 'config.json'), 'utf8');
  confere('banco configurado pelo escritório na nuvem; chave cifrada (aes2:) no config.json', r.s === 200 && !cfgTxt.includes('chave-secreta-do-asaas') && /"apiKey": "aes2:/.test(cfgTxt), r.t + cfgTxt.slice(0, 200));
  r = await pedido(P, 'POST', '/api/arquivo/0123456789abcdef.skp/abrir', {}, { cookie: ck });
  confere('abrir no SketchUp não existe na nuvem (409 com explicação)', r.s === 409 && /baixe o arquivo/.test(r.j.mensagem), r.t);
  r = await pedido(P, 'POST', '/api/desligar', {}, { cookie: ck });
  confere('desligar pela tela não existe na nuvem', r.s === 409, r.s);
  r = await pedido(P, 'POST', '/api/op', '{"op":', { cookie: ck });
  confere('JSON quebrado responde 400, não 500', r.s === 400, r.s);
  r = await pedido(P, 'POST', '/api/login', 'x'.repeat(70 * 1024));
  confere('corpo grande antes do login é recusado (413)', r.s === 413, r.s);

  // ---------- usuários ----------
  r = await pedido(P, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'curta' }, { cookie: ck });
  confere('senha fraca recusada', r.s === 422, r.t);
  r = await pedido(P, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, { cookie: ck });
  confere('usuário novo adicionado (papel escritório por padrão)', r.s === 200 && r.j.usuarios.some((u) => u.usuario === 'ana' && u.papel === 'escritorio'), r.t);
  r = await pedido(P, 'GET', '/api/sessao', undefined, { cookie: ck });
  confere('o primeiro usuário é administrador', r.s === 200 && r.j.admin === true && r.j.papel === 'admin', r.t);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'ANA', senha: 'ana-senha-boa-1' }, { ip: '192.0.2.50' });
  let ckAna = cookieDe(r);
  confere('usuário novo entra (nome sem diferença de maiúsculas)', r.s === 200, r.t);
  // ---------- papel escritório: usa o sistema, não configura ----------
  r = await pedido(P, 'GET', '/api/all', undefined, { cookie: ckAna });
  const e1 = await pedido(P, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'cA', data: { nome: 'Cliente da Ana' } }, { cookie: ckAna });
  confere('escritório lê e grava clientes', r.s === 200 && e1.s === 200, r.s + ' ' + e1.s);
  const e2 = await pedido(P, 'GET', '/api/cobranca/config', undefined, { cookie: ckAna });
  const e3 = await pedido(P, 'POST', '/api/certificado', { nome: 'x' }, { cookie: ckAna });
  const e4 = await pedido(P, 'GET', '/api/backup', undefined, { cookie: ckAna });
  const e5 = await pedido(P, 'GET', '/api/info', undefined, { cookie: ckAna });
  const e6 = await pedido(P, 'POST', '/api/import', { cols: {} }, { cookie: ckAna });
  const e7 = await pedido(P, 'POST', '/api/fiscal/config', { serie: 2 }, { cookie: ckAna });
  const e7b = await pedido(P, 'POST', '/api/fiscal/importar', { projetoId: 'p1', xml: '<nfeProc/>' }, { cookie: ckAna });
  confere('escritório não vê banco, certificado, backup, chave dos celulares, importação nem configuração fiscal (nem importa XML de nota)', [e2, e3, e4, e5, e6, e7, e7b].every((x) => x.s === 403), [e2, e3, e4, e5, e6, e7, e7b].map((x) => x.s).join(' '));
  const e8 = await pedido(P, 'POST', '/api/usuarios', { nome: 'Zé', usuario: 'ze', senha: 'ze-senha-boa-12' }, { cookie: ckAna });
  const e9 = await pedido(P, 'PATCH', '/api/usuarios/felipe', { papel: 'escritorio' }, { cookie: ckAna });
  confere('escritório não cria usuário nem muda papel de ninguém', e8.s === 403 && e9.s === 403, e8.s + ' ' + e9.s);
  r = await pedido(P, 'PATCH', '/api/usuarios/felipe', { papel: 'escritorio' }, { cookie: ck });
  confere('não rebaixa o último administrador', r.s === 409, r.t);
  r = await pedido(P, 'PATCH', '/api/usuarios/ana', { papel: 'admin' }, { cookie: ck });
  // mudar o perfil derruba as sessões (§6): entra de novo e já vem como administradora
  const a0x = await pedido(P, 'GET', '/api/backup', undefined, { cookie: ckAna });
  r = Object.assign(r, { s2: (await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'ana-senha-boa-1' }, { ip: '192.0.2.50' })) });
  ckAna = cookieDe(r.s2);
  const a0 = await pedido(P, 'GET', '/api/backup', undefined, { cookie: ckAna });
  confere('promovida a administradora, a sessão antiga cai e, entrando de novo, Ana vê o backup', r.s === 200 && a0x.s === 401 && a0.s === 200, r.s + ' ' + a0x.s + ' ' + a0.s);
  r = await pedido(P, 'PATCH', '/api/usuarios/ana', { papel: 'escritorio' }, { cookie: ck });
  const a1b = await pedido(P, 'GET', '/api/all', undefined, { cookie: ckAna });
  confere('rebaixada, a sessão dela cai (entra de novo com o papel novo)', r.s === 200 && a1b.s === 401, r.s + ' ' + a1b.s);
  r = await pedido(P, 'PATCH', '/api/usuarios/ana', { senha: 'redefinida-pelo-admin-1' }, { cookie: ck });
  const a2b = await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'redefinida-pelo-admin-1' }, { ip: '192.0.2.52' });
  confere('administrador redefine a senha de outro usuário', r.s === 200 && a2b.s === 200, r.s + ' ' + a2b.s);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'redefinida-pelo-admin-1' }, { ip: '192.0.2.50' });
  ckAna = cookieDe(r);
  r = await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'redefinida-pelo-admin-1' }, { ip: '192.0.2.51' });
  const ckAna2 = cookieDe(r);
  r = await pedido(P, 'POST', '/api/senha', { atual: 'redefinida-pelo-admin-1', nova: 'ana-senha-nova-2' }, { cookie: ckAna });
  const a1 = await pedido(P, 'GET', '/api/all', undefined, { cookie: ckAna });
  const a2 = await pedido(P, 'GET', '/api/all', undefined, { cookie: ckAna2 });
  confere('trocar a senha derruba as outras sessões e mantém a atual', r.s === 200 && a1.s === 200 && a2.s === 401, r.s + ' ' + a1.s + ' ' + a2.s);
  for (let i = 0; i < 10; i++) await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'errada-' + i }, { ip: '192.0.2.' + (60 + i) });
  r = await pedido(P, 'POST', '/api/login', { usuario: 'ana', senha: 'ana-senha-nova-2' }, { ip: '192.0.2.99' });
  confere('10 senhas erradas travam o usuário por 15 minutos, mesmo de outro endereço', r.s === 429, r.s);
  r = await pedido(P, 'DELETE', '/api/usuarios/ana', undefined, { cookie: ck });
  const a3 = await pedido(P, 'GET', '/api/all', undefined, { cookie: ckAna });
  confere('remover usuário corta a sessão dele na hora', r.s === 200 && a3.s === 401, r.s + ' ' + a3.s);
  r = await pedido(P, 'DELETE', '/api/usuarios/felipe', undefined, { cookie: ck });
  confere('não remove o próprio usuário', r.s === 409, r.s);

  // ---------- dados, foto e backup na pasta ----------
  await pedido(P, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Marlene Souza', cpfCnpj: '52998224725' } }, { cookie: ck });
  const foto = crypto.randomBytes(3000);
  r = await pedido(P, 'POST', '/api/foto', foto, { cookie: ck, tipo: 'image/jpeg' });
  const fotoId = r.j && r.j.id;
  r = await pedido(P, 'GET', '/blob/' + fotoId, undefined, { cookie: ck });
  const etag = r.h.etag;
  const r304 = await pedido(P, 'GET', '/blob/' + fotoId, undefined, { cookie: ck, cabecalhos: { 'if-none-match': etag } });
  const rSem = await pedido(P, 'GET', '/blob/' + fotoId, undefined, { cabecalhos: { 'if-none-match': etag } });
  confere('foto na nuvem: o navegador confere a sessão a cada uso (no-cache + ETag → 304; sem sessão, 401)', r.s === 200 && /no-cache/.test(r.h['cache-control']) && r304.s === 304 && rSem.s === 401, r.s + ' ' + r.h['cache-control'] + ' ' + r304.s + ' ' + rSem.s);
  r = await pedido(P, 'POST', '/api/import', { cols: { clientes: { c2: { nome: 'Importado' } } } }, { cookie: ck });
  confere('importar guarda antes uma cópia do banco', r.s === 200 && fs.readdirSync(path.join(dados, 'backup')).some((f) => /^antes-de-importar-/.test(f)), r.t);
  r = await pedido(P, 'POST', '/api/backup/agora', {}, { cookie: ck });
  const bkDir = s.env.KLISTOCCH_BACKUP_DIR;
  const diarios = fs.existsSync(path.join(bkDir, 'klistocch', 'diario')) ? fs.readdirSync(path.join(bkDir, 'klistocch', 'diario')) : [];
  confere('backup na pasta: banco, configurações e foto, conferido', r.s === 200 && r.j.ultimo && r.j.ultimo.provado && diarios.length === 1 && fs.existsSync(path.join(bkDir, 'klistocch', 'arquivos', 'fotos', fotoId)), r.t);
  r = await pedido(P, 'GET', '/api/backup', undefined, { cookie: ck });
  confere('tela vê o estado do backup', r.s === 200 && r.j.nuvem && r.j.destino === 'pasta' && r.j.diarios === 1, r.t);

  // ---------- desligar com pedido em andamento ----------
  await pedido(P, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c3', data: { nome: 'Último antes de desligar' } }, { cookie: ck });
  // um arquivo chegando aos poucos: o SIGTERM chega no meio e o envio termina antes de o servidor sair
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(4000)]);
  const lento = new Promise((ok) => {
    const rq = http.request({ host: '127.0.0.1', port: P, method: 'POST', path: '/api/arquivo?nome=grande.pdf', headers: { host: DOM, cookie: ck, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'content-type': 'application/pdf', 'content-length': pdf.length } }, (res) => {
      let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => ok({ s: res.statusCode, t }));
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.write(pdf.subarray(0, 1000));
    setTimeout(() => { rq.end(pdf.subarray(1000)); }, 1200);
  });
  await esp(300);
  const codigo = await desliga(s, 'SIGTERM');
  const rl = await lento;
  confere('desligar espera o arquivo que estava chegando', rl.s === 200 && /"id":"[a-f0-9]{16}\.pdf"/.test(rl.t), rl.s + ' ' + rl.t);
  const dbFinal = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8'));
  confere('SIGTERM grava tudo e sai com 0', codigo === 0 && dbFinal.cols.clientes.c3 && dbFinal.cols.clientes.c3.nome === 'Último antes de desligar', codigo + ' ' + s.log().slice(-300));
  confere('a trava da pasta é solta ao sair', !fs.existsSync(path.join(dados, 'servidor.trava')), '');

  // ---------- restaurar numa pasta nova ----------
  const nova = path.join(temp('rest'), 'dados');
  const rr = spawnSync(process.execPath, [path.join(PASTA, 'restaurar.js'), nova], { env: envBase(dados), encoding: 'utf8' });
  const dbRest = fs.existsSync(path.join(nova, 'db.json')) ? JSON.parse(fs.readFileSync(path.join(nova, 'db.json'), 'utf8')) : null;
  confere('restaurar: banco e foto voltam numa pasta nova', rr.status === 0 && dbRest && dbRest.cols.clientes.c1.nome === 'Marlene Souza' && fs.existsSync(path.join(nova, 'fotos', fotoId)), rr.stdout + rr.stderr);
  const rr2 = spawnSync(process.execPath, [path.join(PASTA, 'restaurar.js'), nova], { env: envBase(dados), encoding: 'utf8' });
  confere('restaurar não escreve por cima de pasta com dados', rr2.status !== 0 && /não está vazia/.test(rr2.stderr), rr2.stderr);
  // a cópia restaurada liga e as senhas abrem com a mesma chave mestra
  const mesmoDestino = { KLISTOCCH_BACKUP_DIR: bkDir };
  const indiceRemoto = () => JSON.parse(fs.readFileSync(path.join(bkDir, 'klistocch', 'indice.json'), 'utf8')).diarios.length;
  const antes = indiceRemoto();
  const s2 = await liga(nova, Object.assign({ KLISTOCCH_ADMIN_SENHA: '' }, mesmoDestino));
  r = await pedido(s2.porta, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' });
  const ck2 = cookieDe(r);
  r = await pedido(s2.porta, 'GET', '/api/cobranca/config', undefined, { cookie: ck2 });
  confere('cópia restaurada liga, o login vale e a chave do banco abre', r.s === 200 && r.j.asaas && r.j.asaas.temChave, r.t);
  r = await pedido(s2.porta, 'POST', '/api/backup/agora', {}, { cookie: ck2 });
  confere('primeiro backup depois de restaurar continua a lista do destino (não apaga os anteriores)', r.s === 200 && indiceRemoto() === antes + 1 && r.j.diarios === antes + 1, antes + ' → ' + indiceRemoto() + ' ' + r.t.slice(0, 200));
  await desliga(s2);

  // ---------- pasta de dados vazia com o mesmo destino (volume montado errado) ----------
  const vazia = temp('vazia');
  const s6 = await liga(vazia, mesmoDestino);
  r = await pedido(s6.porta, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' });
  r = await pedido(s6.porta, 'POST', '/api/backup/agora', {}, { cookie: cookieDe(r) });
  confere('banco vazio com backups cheios no destino: o backup fica suspenso e a lista do destino continua igual', r.s === 502 && /banco está vazio/.test(r.j.mensagem) && indiceRemoto() === antes + 1, r.s + ' ' + r.t.slice(0, 200));
  await desliga(s6);
  fs.rmSync(path.join(vazia, 'db.json'));
  const s7 = await liga(vazia, mesmoDestino, true);
  confere('pasta com usuários e sem o banco: não liga (volume errado) e explica', s7.saiu === 2 && /não tem o banco/.test(s7.log()), s7.saiu + ' ' + s7.log().slice(-200));
  const s8 = await liga(vazia, Object.assign({ KLISTOCCH_INICIAR_VAZIO: '1' }, mesmoDestino));
  confere('com KLISTOCCH_INICIAR_VAZIO=1 liga vazio de propósito', !!s8.porta, '');
  await desliga(s8);

  // ---------- trava: dois servidores na mesma pasta ----------
  const s3a = await liga(dados);
  const s3b = await liga(dados, {}, true);
  confere('segundo servidor na mesma pasta não liga (trava)', s3b.saiu === 3 && /Outro servidor Klistocch/.test(s3b.log()), s3b.saiu + ' ' + s3b.log().slice(-200));
  await desliga(s3a);

  // ---------- usuários danificados não viram "primeiro acesso" ----------
  fs.writeFileSync(path.join(dados, 'usuarios.json'), '{estragado');
  fs.writeFileSync(path.join(dados, 'usuarios.json.bak'), '{estragado também');
  const s4 = await liga(dados, { KLISTOCCH_ADMIN_USUARIO: 'invasor', KLISTOCCH_ADMIN_SENHA: 'invasor-senha-1' });
  r = await pedido(s4.porta, 'POST', '/api/login', { usuario: 'invasor', senha: 'invasor-senha-1' });
  confere('usuarios.json danificado e sem cópia: login fica fora (503), nada é recriado', r.s === 503 && !/invasor/.test(fs.readFileSync(path.join(dados, 'usuarios.json'), 'utf8')), r.t);
  await desliga(s4);

  // ---------- backup em S3 (simulado), cifrado ----------
  const fs3 = await s3Falso();
  const d5 = temp('s3');
  const envS3 = { KLISTOCCH_BACKUP_DESTINO: 's3', KLISTOCCH_S3_ENDPOINT: fs3.url, KLISTOCCH_S3_BALDE: 'balde', KLISTOCCH_S3_CHAVE: 'AKTESTE', KLISTOCCH_S3_SEGREDO: 'segredo-s3', KLISTOCCH_INSTANCIA: 'marcenaria1' };
  const s5 = await liga(d5, envS3);
  r = await pedido(s5.porta, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' });
  const ck5 = cookieDe(r);
  await pedido(s5.porta, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'z1', data: { nome: 'Cliente Secreto da Silva' } }, { cookie: ck5 });
  const foto5 = Buffer.concat([Buffer.from('FOTO-'), crypto.randomBytes(200 * 1024)]);
  r = await pedido(s5.porta, 'POST', '/api/foto', foto5, { cookie: ck5, tipo: 'image/png' });
  const foto5Id = r.j.id;
  const grande = Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(6 * 1024 * 1024)]);
  r = await pedido(s5.porta, 'POST', '/api/arquivo?nome=projeto.pdf', grande, { cookie: ck5, tipo: 'application/pdf' });
  const grandeId = r.j && r.j.id;
  r = await pedido(s5.porta, 'POST', '/api/backup/agora', {}, { cookie: ck5 });
  const nomes = [...fs3.objetos.keys()];
  const algumClaro = [...fs3.objetos.values()].some((b) => b.includes('Cliente Secreto') || b.includes(Buffer.from('FOTO-')));
  confere('backup no S3: assinado, com prova, e tudo cifrado (nada legível no balde)', r.s === 200 && r.j.cifrado && r.j.ultimo.provado && fs3.semAssinatura() === 0 && nomes.some((k) => /\/balde\/marcenaria1\/diario\/.+\/db\.json\.gz$/.test(k)) && nomes.some((k) => k.endsWith('/fotos/' + foto5Id)) && !algumClaro, r.t + ' ' + nomes.join(','));
  await desliga(s5);
  const nova5 = path.join(temp('rest5'), 'dados');
  const rr5 = await rodar([path.join(PASTA, 'restaurar.js'), nova5], envBase(d5, envS3));
  confere('restaurar do S3 cifrado devolve banco, foto e arquivo grande iguais (em fluxo)', rr5.status === 0 && JSON.parse(fs.readFileSync(path.join(nova5, 'db.json'), 'utf8')).cols.clientes.z1.nome === 'Cliente Secreto da Silva' &&
    fs.readFileSync(path.join(nova5, 'fotos', foto5Id)).equals(foto5) && grandeId && fs.readFileSync(path.join(nova5, 'arquivos', grandeId)).equals(grande), rr5.stdout + rr5.stderr);
  const rr6 = await rodar([path.join(PASTA, 'restaurar.js'), path.join(temp('rest6'), 'd')], envBase(d5, Object.assign({}, envS3, { KLISTOCCH_CHAVE_MESTRA: 'outra-chave-mestra-com-mais-de-32-caracteres' })));
  confere('com outra chave mestra o backup cifrado não abre', rr6.status !== 0, rr6.stdout + rr6.stderr);
  fs3.srv.close();

  console.log(falhas.length ? '\n' + falhas.length + ' falha(s).' : '\nNuvem OK: login, sessões, celular, senhas cifradas, backup, restauração, trava e desligamento.');
  process.exit(falhas.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
