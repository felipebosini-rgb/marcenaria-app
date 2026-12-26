// Porteiro com duas empresas de verdade: o porteiro (nuvem/porteiro) na frente de dois servidor/server.js em modo nuvem,
// alfa e beta, cada uma com pasta, porta, domínio, chave mestra e administrador próprios (mesmo usuário, senhas
// diferentes). Registro real; todo pedido vai pelo porteiro, com Host à mão. Só nomes inventados (exemplo.com, alfa,
// beta, delta). Termina sozinho em menos de 60 s, matando os processos e apagando as pastas também quando falha.
// Uso: node tools/teste-porteiro-real.js
// Nada de log do servidor na tela: ele imprime a chave dos celulares na partida.
'use strict';
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar: criarRegistro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const { criar: criarPorteiro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'porteiro.js'));
const { criarTentativas } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'limites.js'));

const DOM = 'exemplo.com';
const HOST_ALFA = 'alfa.' + DOM;
const HOST_BETA = 'beta.' + DOM;
const HOST_DELTA = 'delta.' + DOM;
const MESTRA = 'chave-mestra-de-teste-com-mais-de-32-caracteres';
const ADMIN = 'gestor';
const SENHA = { alfa: 'senha-alfa-forte-1', beta: 'senha-beta-forte-2' };
const IP = '198.51.100.7';
const MB = 1024 * 1024;
const NOVIDADES = path.join(__dirname, 'novidades-sistema-vazia.json');
const LIMITE_TOTAL_MS = 55000;
const ESPERA_SAIDA_MS = 30000;

const pastas = [];
const vivos = [];
const ctx = {}; // estado compartilhado entre os testes: cookies, empresas e o porteiro
let relogio = null;

const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const temp = (nome) => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-porteiro-real-' + nome + '-'));
  pastas.push(p);
  return p;
};
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const token = () => crypto.randomBytes(16).toString('hex');
const opId = () => 'op' + crypto.randomBytes(12).toString('hex');
const cookieDe = (r) => (r.h['set-cookie'] || []).find((c) => c.startsWith('__Host-kl_sessao=')) || '';
const valorCookie = (r) => cookieDe(r).split(';')[0];
const jsonDe = (r) => {
  try { return JSON.parse(r.t); } catch (e) { return null; }
};

// pedido HTTP. o: host, caminho, metodo, corpo (objeto ou Buffer), cookie, chave, origem, extra (cabeçalhos a mais)
function pedido(porta, o) {
  return new Promise((ok, falha) => {
    const metodo = o.metodo || 'GET';
    const h = Object.assign({ host: o.host, 'x-real-ip': IP }, o.extra || {});
    if (o.cookie) h.cookie = o.cookie;
    if (o.chave) h['x-chave'] = o.chave;
    if (metodo === 'POST') h.origin = o.origem || 'https://' + o.host;
    let corpo;
    if (o.corpo !== undefined) {
      const bruto = Buffer.isBuffer(o.corpo);
      corpo = bruto ? o.corpo : Buffer.from(JSON.stringify(o.corpo), 'utf8');
      h['content-type'] = bruto ? 'application/octet-stream' : 'application/json';
      h['content-length'] = corpo.length;
    }
    const q = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: o.caminho, headers: h, agent: false },
      (res) => {
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => {
          const buf = Buffer.concat(partes);
          ok({ s: res.statusCode, h: res.headers, buf, t: buf.toString('utf8') });
        });
        res.on('error', falha);
      });
    q.on('error', falha);
    q.end(corpo);
  });
}

// porta livre agora (o servidor da empresa precisa de número fixo)
function portaLivre() {
  return new Promise((ok, falha) => {
    const s = net.createServer();
    s.once('error', falha);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
  });
}

// liga um servidor/server.js em modo nuvem para a empresa: pasta, porta e domínio próprios
async function ligarEmpresa(slug) {
  const porta = await portaLivre();
  const dados = temp(slug + '-dados');
  const bk = temp(slug + '-bk');
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
    env: Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: slug + '.' + DOM, KLISTOCCH_CHAVE_MESTRA: MESTRA,
      KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: ADMIN,
      KLISTOCCH_ADMIN_SENHA: SENHA[slug], KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: bk,
      KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: NOVIDADES, KLISTOCCH_PORTA: String(porta),
    }),
    stdio: 'ignore', // o log traz a chave dos celulares: nunca sai para a tela
  });
  const emp = { slug, porta, proc, saiu: false };
  proc.on('exit', () => { emp.saiu = true; });
  vivos.push(emp);
  for (let i = 0; i < 150 && !emp.saiu; i++) {
    await esp(100);
    const r = await pedido(porta, { host: slug + '.' + DOM, caminho: '/api/saude' }).catch(() => null);
    if (r && r.s === 200) return emp;
  }
  throw new Error('o servidor da empresa ' + slug + ' não ligou');
}

// SIGTERM e espera sair (o servidor espera até 25 s pelos pedidos em andamento)
function desligar(emp) {
  return new Promise((ok, falha) => {
    if (emp.saiu) return ok();
    const t = setTimeout(() => falha(new Error('a empresa ' + emp.slug + ' não saiu em ' + ESPERA_SAIDA_MS + ' ms')),
      ESPERA_SAIDA_MS);
    emp.proc.once('exit', () => { clearTimeout(t); ok(); });
    emp.proc.kill('SIGTERM');
  });
}

function ouvir(servidor) {
  return new Promise((ok, falha) => {
    servidor.once('error', falha);
    servidor.listen(0, '127.0.0.1', () => ok(servidor.address().port));
  });
}

// síncrono: também roda pelo relógio de segurança
function limpar() {
  for (const e of vivos) {
    try { e.proc.kill('SIGKILL'); } catch (err) { /* já saiu */ }
  }
  if (ctx.porteiro) {
    ctx.porteiro.encerrar();
    ctx.porteiro.publico.closeAllConnections();
    ctx.porteiro.interno.closeAllConnections();
  }
  for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
  pastas.length = 0;
}

before(async () => {
  relogio = setTimeout(() => { limpar(); process.exit(1); }, LIMITE_TOTAL_MS);
  relogio.unref();
  const pasta = temp('porteiro');
  const registro = criarRegistro(path.join(pasta, 'cadastro'), { dominio: DOM, avisar: () => {} });
  registro.mudarEstado(registro.adicionar({ slug: 'alfa', nome: 'Alfa' }).id, 'ativa');
  registro.mudarEstado(registro.adicionar({ slug: 'beta', nome: 'Beta' }).id, 'ativa');
  const [alfa, beta] = await Promise.all([ligarEmpresa('alfa'), ligarEmpresa('beta')]);
  ctx.emp = { alfa, beta };
  const destinos = {
    alfa: { porta: alfa.porta, token: token() },
    beta: { porta: beta.porta, token: token() },
  };
  const tentativas = criarTentativas({ arq: path.join(pasta, 'travas.json'), avisar: () => {} });
  ctx.porteiro = criarPorteiro({ registro, tentativas, abrir: async (e) => destinos[e.slug], avisar: () => {} });
  ctx.porta = await ouvir(ctx.porteiro.publico);
});

after(() => {
  clearTimeout(relogio);
  limpar();
});

test('a) login na alfa com a senha da alfa: 200, cookie __Host- com Secure; /api/all com o cookie dá 200', async () => {
  const login = await pedido(ctx.porta, {
    host: HOST_ALFA, metodo: 'POST', caminho: '/api/login', corpo: { usuario: ADMIN, senha: SENHA.alfa },
  });
  assert.strictEqual(login.s, 200, 'login na alfa deu ' + login.s);
  const sc = cookieDe(login);
  assert.ok(sc.startsWith('__Host-kl_sessao='), 'o cookie da alfa não tem o nome __Host-kl_sessao');
  assert.ok(/;\s*Secure/i.test(sc), 'o cookie da alfa não tem Secure');
  ctx.ckAlfa = valorCookie(login);
  const all = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', cookie: ctx.ckAlfa });
  assert.strictEqual(all.s, 200, '/api/all na alfa deu ' + all.s);
});

test('b) o cookie da alfa não entra na beta; a senha da alfa não entra na beta', async () => {
  const loginBeta = await pedido(ctx.porta, {
    host: HOST_BETA, metodo: 'POST', caminho: '/api/login', corpo: { usuario: ADMIN, senha: SENHA.beta },
  });
  assert.strictEqual(loginBeta.s, 200, 'login na beta deu ' + loginBeta.s);
  ctx.ckBeta = valorCookie(loginBeta);
  const cruzado = await pedido(ctx.porta, { host: HOST_BETA, caminho: '/api/all', cookie: ctx.ckAlfa });
  assert.strictEqual(cruzado.s, 401, 'o cookie da alfa entrou na beta: ' + cruzado.s);
  const senhaCruzada = await pedido(ctx.porta, {
    host: HOST_BETA, metodo: 'POST', caminho: '/api/login', corpo: { usuario: ADMIN, senha: SENHA.alfa },
  });
  assert.strictEqual(senhaCruzada.s, 401, 'a senha da alfa entrou na beta: ' + senhaCruzada.s);
});

test('c) cliente criado na alfa aparece na alfa e em nenhum lugar do que a beta devolve', async () => {
  const grava = await pedido(ctx.porta, {
    host: HOST_ALFA, metodo: 'POST', caminho: '/api/op', cookie: ctx.ckAlfa, extra: { 'x-op': opId() },
    corpo: { coll: 'clientes', id: 'cli-alfa-1', op: 'set', data: { nome: 'Cliente Alfa' } },
  });
  assert.strictEqual(grava.s, 200, '/api/op na alfa deu ' + grava.s);
  const naAlfa = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', cookie: ctx.ckAlfa });
  assert.ok(naAlfa.t.includes('Cliente Alfa'), 'o cliente não apareceu na alfa');
  const naBeta = await pedido(ctx.porta, { host: HOST_BETA, caminho: '/api/all', cookie: ctx.ckBeta });
  assert.strictEqual(naBeta.s, 200, '/api/all na beta deu ' + naBeta.s);
  assert.ok(!naBeta.t.includes('Cliente Alfa'), 'o cliente da alfa apareceu na beta');
});

test('d) cookie da alfa num endereço da beta, com X-Forwarded-Host e X-Klistocch-Empresa forjados: 401', async () => {
  const r = await pedido(ctx.porta, {
    host: HOST_BETA, caminho: '/api/all', cookie: ctx.ckAlfa,
    extra: { 'x-forwarded-host': HOST_ALFA, 'x-klistocch-empresa': 'alfa' },
  });
  assert.strictEqual(r.s, 401, 'a troca de cabeçalho deixou o cookie da alfa entrar na beta: ' + r.s);
});

test('e) POST /api/op na alfa com Origin da beta: 403', async () => {
  const r = await pedido(ctx.porta, {
    host: HOST_ALFA, metodo: 'POST', caminho: '/api/op', cookie: ctx.ckAlfa, origem: 'https://' + HOST_BETA,
    extra: { 'x-op': opId() }, corpo: { coll: 'clientes', id: 'cli-alfa-2', op: 'set', data: { nome: 'Cliente Alfa Dois' } },
  });
  assert.strictEqual(r.s, 403, 'o POST com Origin de outra empresa deu ' + r.s);
});

test('f) chave do campo da alfa: passa na alfa, 401 na beta', async () => {
  const info = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/info', cookie: ctx.ckAlfa });
  assert.strictEqual(info.s, 200, '/api/info na alfa deu ' + info.s);
  const chave = String((jsonDe(info) || {}).chaveCampo || '').replace(/\D/g, '');
  assert.strictEqual(chave.length, 12, 'a chave do campo da alfa não tem 12 números');
  const naAlfa = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', chave });
  assert.strictEqual(naAlfa.s, 200, 'a chave da alfa na alfa deu ' + naAlfa.s);
  const naBeta = await pedido(ctx.porta, { host: HOST_BETA, caminho: '/api/all', chave });
  assert.strictEqual(naBeta.s, 401, 'a chave da alfa na beta deu ' + naBeta.s);
});

test('g) arquivo de 5 MB sobe pela alfa e volta com o mesmo sha256; a beta não devolve', async () => {
  const bytes = crypto.randomBytes(5 * MB);
  const up = await pedido(ctx.porta, {
    host: HOST_ALFA, metodo: 'POST', caminho: '/api/arquivo?nome=' + encodeURIComponent('planta-teste.pdf'),
    cookie: ctx.ckAlfa, corpo: bytes,
  });
  assert.strictEqual(up.s, 200, 'envio do arquivo na alfa deu ' + up.s);
  const id = (jsonDe(up) || {}).id;
  assert.ok(/^[a-f0-9]{16}\.pdf$/.test(id || ''), 'id do arquivo fora do formato esperado');
  const baixa = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/arquivo/' + id, cookie: ctx.ckAlfa });
  assert.strictEqual(baixa.s, 200, 'download na alfa deu ' + baixa.s);
  assert.strictEqual(sha256(baixa.buf), sha256(bytes), 'o arquivo voltou diferente na alfa');
  const naBeta = await pedido(ctx.porta, { host: HOST_BETA, caminho: '/arquivo/' + id, cookie: ctx.ckBeta });
  assert.notStrictEqual(naBeta.s, 200, 'a beta devolveu o arquivo da alfa: ' + naBeta.s);
  assert.notStrictEqual(sha256(naBeta.buf), sha256(bytes), 'a beta devolveu o conteúdo do arquivo da alfa');
});

test('h) alfa.exemplo.com/ traz a tela com Content-Security-Policy; delta.exemplo.com/ dá 404 da plataforma', async () => {
  const tela = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/' });
  assert.strictEqual(tela.s, 200, 'a tela da alfa deu ' + tela.s);
  assert.ok(tela.h['content-security-policy'], 'a tela da alfa não trouxe Content-Security-Policy');
  const nao = await pedido(ctx.porta, { host: HOST_DELTA, caminho: '/' });
  assert.strictEqual(nao.s, 404, 'o endereço sem empresa deu ' + nao.s);
  assert.ok(nao.t.includes('Endereço não encontrado'), 'o 404 do endereço sem empresa não é o esperado');
});

test('i) beta desligada (SIGTERM e espera sair): beta dá 503; a alfa segue 200', async () => {
  await desligar(ctx.emp.beta);
  const beta = await pedido(ctx.porta, { host: HOST_BETA, caminho: '/api/all', cookie: ctx.ckBeta });
  assert.strictEqual(beta.s, 503, 'a beta desligada deu ' + beta.s);
  const alfa = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', cookie: ctx.ckAlfa });
  assert.strictEqual(alfa.s, 200, 'a alfa depois de desligar a beta deu ' + alfa.s);
});

test('j) 61 chaves erradas do endereço na alfa de verdade: a 61ª é a mensagem do porteiro; o endereço de sempre segue entrando', { timeout: 30000 }, async () => {
  const outro = { 'x-real-ip': '198.51.100.77' };
  for (let i = 0; i < 60; i++) {
    const r = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', chave: 'chave-errada-' + i, extra: outro });
    assert.ok([401, 429].includes(r.s), 'chave ' + i + ' deu ' + r.s);
  }
  const barrada = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', chave: 'chave-errada-60', extra: outro });
  assert.strictEqual(barrada.s, 429);
  assert.ok(barrada.t.includes('Espere uma hora.'), 'a 61ª não veio do porteiro: ' + barrada.t);
  const info = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/info', cookie: ctx.ckAlfa });
  const chaveCerta = String((jsonDe(info) || {}).chaveCampo || '').replace(/\D/g, '');
  const sempre = await pedido(ctx.porta, { host: HOST_ALFA, caminho: '/api/all', chave: chaveCerta });
  assert.strictEqual(sempre.s, 200, 'o endereço de sempre não entrou: ' + sempre.s);
});
