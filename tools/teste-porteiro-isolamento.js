'use strict';
// Isolamento entre empresas do porteiro (nuvem/porteiro/ligar.js) com servidor/server.js de verdade, em pasta temporária.
// Uso: node tools/teste-porteiro-isolamento.js (duas vezes seguidas, tem de passar nas duas). Só nomes inventados:
// exemplo.com e empresas alfa, beta e alfa-dois. Os casos h e i sobem o porteiro (nuvem/porteiro/ligar.js) como filho.
// Ao fim, para o porteiro (que mata as empresas) e apaga a pasta, mesmo quando um teste falha. Linux para os casos
// que leem /proc; nos outros sistemas esses casos são pulados.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { test, before, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { iniciar } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'ligar.js'));
const { criar: criarRegistro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const { argumentos } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'processos.js'));

const DOM = 'exemplo.com';
const MESTRA = 'mestra-falsa-so-para-teste-com-mais-de-32-caracteres';
const CLAUDE_FALSA = 'chave-claude-falsa-123';
const ADMIN = 'gestor';
const SENHA_ALFA = 'senha-alfa-forte-1';
const SENHA_BETA = 'senha-beta-forte-2';
const IP = '198.51.100.7';
const LINUX = process.platform === 'linux';
const TOKEN_ALFA_ASAAS = 'token-inventado-asaas-alfa';
const MESTRA_ERRADA = 'outra-mestra-falsa-para-teste-com-mais-de-32-caracteres';
const PORTEIRO_LIGAR = path.join(RAIZ, 'nuvem', 'porteiro', 'ligar.js');
const EVENTO_INOCUO = { id: 'evt_e_1', event: 'EVENTO_INVENTADO' };
// projeto com uma parcela de 1500 reais (reais, como o projeto grava hoje) e a cobrança aberta do pagamento pay_F
const PROJETO_F = { nome: 'Cozinha inventada', clienteId: 'c1', parcelas: [{ id: 'pcF', valor: 1500, vence: '2026-12-10', cobranca: { id: 'pay_F', ref: 'KLf', status: 'aberta' } }] };
// aviso PAYMENT_RECEIVED do pay_F: o id do evento é o que o servidor usa para não aplicar de novo
const RECEBIDO_F = (netValue, id) => ({ id: id || 'evt_f_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_F', status: 'RECEIVED', netValue, paymentDate: '2026-12-20' } });
const NOMES_AMBIENTE = ['KLISTOCCH_BACKUP_DESTINO', 'KLISTOCCH_DADOS', 'KLISTOCCH_INSTANCIA', 'KLISTOCCH_NUVEM',
  'KLISTOCCH_PORTEIRO', 'NODE_ENV', 'PATH', 'TZ'];

// programa que tenta mexer na pasta de outra empresa: roda com as permissões da empresa alfa
const SONDA = `'use strict';
const fs = require('fs');
const path = require('path');
const alvos = JSON.parse(process.argv[process.argv.length - 1]);
const r = {};
const tenta = (nome, fn) => { try { fn(); r[nome] = 'ok'; } catch (e) { r[nome] = e.code || e.name; } };
tenta('ler-propria', () => fs.readFileSync(alvos.origem));
tenta('ler-beta', () => fs.readFileSync(alvos.arqBeta));
tenta('listar-beta', () => fs.readdirSync(alvos.pastaBeta));
tenta('gravar-beta', () => fs.writeFileSync(path.join(alvos.pastaBeta, 'intrusa.txt'), 'x'));
tenta('simbolico-beta', () => fs.symlinkSync(alvos.origem, path.join(alvos.pastaBeta, 'ln')));
tenta('vinculo-beta', () => fs.linkSync(alvos.origem, path.join(alvos.pastaBeta, 'hl')));
tenta('renomear-beta', () => fs.renameSync(alvos.origem, path.join(alvos.pastaBeta, 'rn')));
tenta('ler-alfa-dois', () => fs.readFileSync(alvos.arqAlfaDois));
tenta('listar-alfa-dois', () => fs.readdirSync(alvos.pastaAlfaDois));
tenta('ler-empresas', () => fs.readFileSync(alvos.empresas));
process.stdout.write(JSON.stringify(r));
`;

const pastas = [];
const filhos = []; // porteiros filhos (casos h e i): mortos no fim mesmo quando o teste falha
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const estado = {};

// cria o administrador da empresa (como tools/teste-empresa-processo.js): roda antes da primeira abertura
function criarAdmin(dir, senha) {
  const r = spawnSync(process.execPath, ['-e',
    "const a = require(process.env.KL_ACESSO);" +
    "const x = a.criar(process.env.KL_DIR, { adminUsuario: process.env.KL_USUARIO, adminSenha: process.env.KL_SENHA, adminNome: 'Gestor de teste', avisar: () => {}, perfis: () => [] });" +
    'x.encerrar();'], {
    env: { PATH: process.env.PATH, KL_ACESSO: path.join(RAIZ, 'servidor', 'acesso.js'), KL_DIR: dir, KL_USUARIO: ADMIN, KL_SENHA: senha },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error('não criei o administrador do teste (saída ' + r.status + ')');
  assert.ok(fs.existsSync(path.join(dir, 'usuarios.json')), 'usuarios.json não foi criado');
}

// pedido HTTP pelo socket de uma empresa, com o token do porteiro (o que o porteiro manda)
function pedido(d, o) {
  return new Promise((ok, falha) => {
    const metodo = o.metodo || 'GET';
    const dominio = d.dominio || DOM;
    const h = { host: dominio, 'x-real-ip': IP, 'x-forwarded-proto': 'https' };
    if (o.token !== undefined) h['x-klistocch-porteiro'] = o.token;
    if (o.cookie) h.cookie = o.cookie;
    if (o.extra) Object.assign(h, o.extra);
    if (metodo === 'POST') h.origin = 'https://' + dominio;
    let corpo = null;
    if (o.corpo !== undefined) {
      corpo = Buffer.from(JSON.stringify(o.corpo), 'utf8');
      h['content-type'] = 'application/json';
      h['content-length'] = corpo.length;
    }
    const req = http.request({ socketPath: d.socketPath, method: metodo, path: o.caminho, headers: h, agent: false }, (res) => {
      const partes = [];
      res.on('data', (x) => partes.push(x));
      res.on('end', () => ok({ s: res.statusCode, cabecalhos: res.headers, t: Buffer.concat(partes).toString('utf8') }));
      res.on('error', falha);
    });
    req.on('error', falha);
    req.end(corpo || undefined);
  });
}

// abre a empresa pelo porteiro e guarda o domínio dela (o host e a origem dos pedidos são o domínio da empresa)
async function abrirEmp(emp) {
  const d = await estado.servico.partes.processos.abrir({ id: emp.id });
  return Object.assign(d, { dominio: emp.slug + '.' + DOM });
}

// cookies de sessão de uma resposta, no formato do cabeçalho Cookie
const cookiesDe = (r) => (r.cabecalhos['set-cookie'] || []).map((c) => c.split(';')[0]).join('; ');

// pid do processo da empresa: o que roda server.js com a pasta dela como diretório de trabalho (só Linux)
function pidDaPasta(pasta) {
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    let cwd = '';
    try { cwd = fs.readlinkSync('/proc/' + n + '/cwd'); } catch (e) { continue; }
    if (cwd !== pasta) continue;
    const cmd = fs.readFileSync('/proc/' + n + '/cmdline', 'utf8');
    if (cmd.includes('server.js')) return Number(n);
  }
  return 0;
}

// cookie de sessão do administrador da empresa (login pelo socket dela, com o token do porteiro)
async function cookieAdmin(d, senha) {
  const r = await pedido(d, { caminho: '/api/login', metodo: 'POST', token: d.token, corpo: { usuario: ADMIN, senha } });
  assert.strictEqual(r.s, 200, 'login do administrador deu ' + r.s);
  const ck = cookiesDe(r);
  assert.ok(ck.length > 0, 'a empresa não mandou cookie de sessão');
  return ck;
}

// grava o banco Asaas pela rota de configuração (a senha e o token do webhook vão cifrados no config.json)
async function configurarAsaas(d, token) {
  const ck = await cookieAdmin(d, SENHA_ALFA);
  const r = await pedido(d, { caminho: '/api/cobranca/config', metodo: 'POST', token: d.token, cookie: ck,
    corpo: { banco: 'asaas', asaas: { ambiente: 'sandbox', apiKey: 'chave-inventada-do-asaas', webhookToken: token } } });
  assert.strictEqual(r.s, 200, 'configurar o banco deu ' + r.s);
}

// o projeto p1 como o administrador vê; o campo v sobe a cada gravação
async function lerProjeto(d) {
  const ck = await cookieAdmin(d, SENHA_ALFA);
  const r = await pedido(d, { caminho: '/api/all', token: d.token, cookie: ck });
  assert.strictEqual(r.s, 200, '/api/all deu ' + r.s);
  const p = JSON.parse(r.t).cols.projetos.p1;
  assert.ok(p, 'o projeto p1 não apareceu para o administrador');
  return p;
}

// pedido pela porta pública do porteiro (a que o Caddy usa), com o cabeçalho do Asaas quando há token
function pedidoPublico(porta, caminho, o) {
  return new Promise((ok, falha) => {
    const h = { host: 'alfa.' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': IP };
    let corpo = null;
    if (o && o.corpo !== undefined) {
      corpo = Buffer.from(JSON.stringify(o.corpo), 'utf8');
      h['content-type'] = 'application/json';
      h['content-length'] = corpo.length;
    }
    if (o && o.token !== undefined) h['asaas-access-token'] = o.token;
    const q = http.request({ host: '127.0.0.1', port: porta, method: (o && o.metodo) || 'GET', path: caminho, agent: false, headers: h }, (res) => {
      const partes = [];
      res.on('data', (x) => partes.push(x));
      res.on('end', () => ok({ s: res.statusCode, t: Buffer.concat(partes).toString('utf8') }));
      res.on('error', falha);
    });
    q.on('error', falha);
    q.end(corpo || undefined);
  });
}

// espera a fila de avisos da alfa esvaziar (cada aviso sai da fila quando a empresa responde 2xx ou descarta)
async function esperarFilaVazia(ms = 30000) {
  const t0 = Date.now();
  while (estado.servico.partes.avisos.situacao().avisos > 0) {
    if (Date.now() - t0 > ms) throw new Error('a fila de avisos não esvaziou em ' + ms + ' ms');
    await esp(100);
  }
}

// processos de empresa com a pasta dada (variável KLISTOCCH_DADOS). Zumbi não tem ambiente: não conta. Só Linux.
function pidsComEmpresa(pasta) {
  const achados = [];
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    let env = '';
    try { env = fs.readFileSync('/proc/' + n + '/environ', 'utf8'); } catch (e) { continue; }
    if (env.split('\0').includes('KLISTOCCH_DADOS=' + pasta)) achados.push(Number(n));
  }
  return achados;
}

// espera até não sobrar processo da pasta (true) ou estoura o prazo (false)
async function esperarSemProcessos(pasta, ms) {
  const t0 = Date.now();
  while (pidsComEmpresa(pasta).length > 0) {
    if (Date.now() - t0 > ms) return false;
    await esp(200);
  }
  return true;
}

// mata os processos de empresa que ficaram de um teste (limpeza do fim, mesmo quando falha). Só Linux.
function matarEmpresasDe(base) {
  if (!LINUX) return;
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    let env = '';
    try { env = fs.readFileSync('/proc/' + n + '/environ', 'utf8'); } catch (e) { continue; }
    if (env.split('\0').some((v) => v.startsWith('KLISTOCCH_DADOS=' + base + path.sep))) {
      try { process.kill(Number(n), 'SIGKILL'); } catch (e) { /* já saiu */ }
    }
  }
}

// pasta temporária com plataforma e empresas, e a empresa alfa criada com a mesma mestra do porteiro
function pastaDePorteiro(nome) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-porteiro-' + nome + '-')));
  pastas.push(base);
  const dados = path.join(base, 'dados');
  fs.mkdirSync(path.join(dados, 'plataforma'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dados, 'empresas'), { recursive: true, mode: 0o700 });
  const registro = criarRegistro(path.join(dados, 'plataforma'), { dominio: DOM, mestra: MESTRA, avisar: () => {} });
  registro.adicionar({ slug: 'alfa', nome: 'Alfa' });
  return dados;
}

// liga nuvem/porteiro/ligar.js como filho com portas 0 (a real sai na linha 'Porteiro ligado')
function ligarPorteiroFilho(dados, mestra) {
  const proc = spawn(process.execPath, [PORTEIRO_LIGAR], {
    env: { PATH: process.env.PATH, PORTEIRO_DOMINIO: DOM, PORTEIRO_DADOS: dados, KLISTOCCH_CHAVE_MESTRA: mestra,
      PORTEIRO_PORTA: '0', PORTEIRO_PORTA_INTERNA: '0', KLISTOCCH_CLAUDE_CHAVE: CLAUDE_FALSA },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const f = { proc, saida: '', saiu: false, codigo: null };
  proc.stdout.on('data', (d) => { f.saida += d.toString('utf8'); });
  proc.stderr.on('data', (d) => { f.saida += d.toString('utf8'); });
  proc.on('exit', (c) => { f.saiu = true; f.codigo = c; });
  filhos.push(f);
  return f;
}

// espera a linha de ligado e devolve a porta pública real
async function esperarLigado(f) {
  for (let i = 0; i < 300 && !/Porteiro ligado: porta pública \d+/.test(f.saida) && !f.saiu; i++) await esp(100);
  const m = /Porteiro ligado: porta pública (\d+), interna \d+\./.exec(f.saida);
  if (!m) throw new Error('o porteiro não ligou (saída: ' + f.saida.slice(0, 300) + ')');
  return Number(m[1]);
}

// espera o filho sair e devolve o código (prazo de 30 s)
function esperarSaidaF(f) {
  return new Promise((ok, falha) => {
    if (f.saiu) return ok(f.codigo);
    const t = setTimeout(() => falha(new Error('o porteiro não saiu em 30 s')), 30000);
    f.proc.once('exit', (c) => { clearTimeout(t); ok(c); });
  });
}

before(async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-porteiro-isolamento-')));
  pastas.push(base);
  const dados = path.join(base, 'dados');
  fs.mkdirSync(path.join(dados, 'plataforma'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(dados, 'empresas'), { recursive: true, mode: 0o700 });
  const registro = criarRegistro(path.join(dados, 'plataforma'), { dominio: DOM, mestra: MESTRA, avisar: () => {} });
  const alfa = registro.adicionar({ slug: 'alfa', nome: 'Alfa' });
  const beta = registro.adicionar({ slug: 'beta', nome: 'Beta' });
  const alfaDois = registro.adicionar({ slug: 'alfa-dois', nome: 'Alfa Dois' });
  const avisos = [];
  const servico = await iniciar({
    PORTEIRO_DOMINIO: DOM, PORTEIRO_DADOS: dados, KLISTOCCH_CHAVE_MESTRA: MESTRA,
    PORTEIRO_PORTA: '0', PORTEIRO_PORTA_INTERNA: '0', KLISTOCCH_CLAUDE_CHAVE: CLAUDE_FALSA,
  }, { avisar: (t) => avisos.push(t) });
  // o porteiro não repassa KLISTOCCH_INICIAR_VAZIO: sem usuarios.json a primeira partida sobe vazia; depois, com a
  // empresa fechada, o administrador é criado (o caminho do contrato quando a pasta com usuário e sem banco é recusada)
  for (const emp of [alfa, beta, alfaDois]) {
    const d = await servico.partes.processos.abrir({ id: emp.id });
    try {
      const ping = await pedido(d, { caminho: '/api/ping', token: d.token });
      assert.equal(ping.s, 200, 'a primeira partida de ' + emp.slug + ' respondeu ' + ping.s);
    } finally {
      d.fim();
    }
    await servico.partes.processos.reabrir(emp.id);
    criarAdmin(fs.realpathSync(path.join(dados, 'empresas', emp.slug)), emp.slug === 'beta' ? SENHA_BETA : SENHA_ALFA);
  }
  Object.assign(estado, {
    base, dados, servico, avisos, alfa, beta, alfaDois, portaPublica: servico.portas.publica,
    pastaAlfa: fs.realpathSync(path.join(dados, 'empresas', 'alfa')),
    pastaBeta: fs.realpathSync(path.join(dados, 'empresas', 'beta')),
    pastaAlfaDois: fs.realpathSync(path.join(dados, 'empresas', 'alfa-dois')),
  });
});

after(async () => {
  for (const f of filhos) if (!f.saiu) { try { f.proc.kill('SIGKILL'); } catch (e) { /* já saiu */ } }
  if (estado.servico) await estado.servico.encerrar();
  for (const p of pastas) { matarEmpresasDe(p); fs.rmSync(p, { recursive: true, force: true }); }
});

test('a) a empresa alfa não lê, lista, grava, liga nem renomeia nada da beta, da alfa-dois nem o registro', async () => {
  const { pastaAlfa, pastaBeta, pastaAlfaDois, dados } = estado;
  const sonda = path.join(pastaAlfa, 'sonda.js');
  const origem = path.join(pastaAlfa, 'origem.txt');
  fs.writeFileSync(sonda, SONDA);
  fs.writeFileSync(origem, 'arquivo da alfa');
  const alvos = {
    origem, arqBeta: path.join(pastaBeta, 'usuarios.json'), pastaBeta,
    arqAlfaDois: path.join(pastaAlfaDois, 'usuarios.json'), pastaAlfaDois,
    empresas: path.join(dados, 'plataforma', 'empresas.json'),
  };
  // mesmos argumentos que o porteiro dá à alfa; só o programa muda para a sonda, que fica na pasta da alfa
  const args = argumentos(RAIZ, pastaAlfa, sonda).concat([JSON.stringify(alvos)]);
  const r = spawnSync(process.execPath, args, { cwd: pastaAlfa, env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 20000 });
  const res = JSON.parse(r.stdout || '{}');
  assert.equal(res['ler-propria'], 'ok', 'a sonda nem consegue ler a própria pasta: ' + r.stderr.slice(0, 300));
  for (const nome of ['ler-beta', 'listar-beta', 'gravar-beta', 'simbolico-beta', 'vinculo-beta', 'renomear-beta',
    'ler-alfa-dois', 'listar-alfa-dois', 'ler-empresas']) {
    assert.equal(res[nome], 'ERR_ACCESS_DENIED', nome + ' deu ' + res[nome]);
  }
  assert.equal(fs.existsSync(path.join(pastaBeta, 'intrusa.txt')), false);
});

test('b) socket da beta com o token da alfa: 403; com o da beta: 200', async () => {
  const dA = await abrirEmp(estado.alfa);
  const dB = await abrirEmp(estado.beta);
  try {
    const comTokenDaAlfa = await pedido({ socketPath: dB.socketPath }, { caminho: '/api/saude', token: dA.token });
    assert.equal(comTokenDaAlfa.s, 403, 'token da alfa abriu a beta: ' + comTokenDaAlfa.s);
    const semToken = await pedido({ socketPath: dB.socketPath }, { caminho: '/api/saude' });
    assert.equal(semToken.s, 403, 'sem token a beta respondeu ' + semToken.s);
    const comoBeta = await pedido({ socketPath: dB.socketPath }, { caminho: '/api/saude', token: dB.token });
    assert.equal(comoBeta.s, 200, 'com o token da beta deu ' + comoBeta.s);
  } finally {
    dA.fim();
    dB.fim();
  }
});

test('c) processo da alfa: ambiente com exatamente os 8 nomes; nem a mestra nem a chave do Claude em environ ou cmdline', async (t) => {
  if (!LINUX) { t.skip('só Linux tem /proc'); return; }
  const dA = await abrirEmp(estado.alfa);
  try {
    const pid = pidDaPasta(estado.pastaAlfa);
    assert.ok(pid > 0, 'não achei o processo da alfa em /proc');
    const variaveis = fs.readFileSync('/proc/' + pid + '/environ', 'utf8').split('\0').filter(Boolean);
    const nomes = variaveis.map((v) => v.slice(0, v.indexOf('='))).sort();
    assert.deepStrictEqual(nomes, NOMES_AMBIENTE.slice().sort());
    const linha = fs.readFileSync('/proc/' + pid + '/cmdline', 'utf8');
    const ambiente = variaveis.join('\n');
    for (const trecho of [MESTRA, CLAUDE_FALSA]) {
      assert.ok(!ambiente.includes(trecho), 'o ambiente da alfa tem um segredo do porteiro');
      assert.ok(!linha.includes(trecho), 'a linha de comando da alfa tem um segredo do porteiro');
    }
  } finally {
    dA.fim();
  }
});

test('d) cookie de sessão da alfa na beta: 401; login na alfa com a senha da beta: 401; na alfa com a sua: 200', async () => {
  const dA = await abrirEmp(estado.alfa);
  const dB = await abrirEmp(estado.beta);
  try {
    const loginA = await pedido(dA, { caminho: '/api/login', metodo: 'POST', token: dA.token, corpo: { usuario: ADMIN, senha: SENHA_ALFA } });
    assert.equal(loginA.s, 200, 'login na alfa com a senha da alfa deu ' + loginA.s);
    const ckA = cookiesDe(loginA);
    assert.ok(ckA.length > 0, 'a alfa não mandou cookie de sessão');
    const naBeta = await pedido(dB, { caminho: '/api/all', token: dB.token, cookie: ckA });
    assert.equal(naBeta.s, 401, 'cookie da alfa abriu a beta: ' + naBeta.s);
    const senhaErrada = await pedido(dA, { caminho: '/api/login', metodo: 'POST', token: dA.token, corpo: { usuario: ADMIN, senha: SENHA_BETA } });
    assert.equal(senhaErrada.s, 401, 'senha da beta entrou na alfa: ' + senhaErrada.s);
  } finally {
    dA.fim();
    dB.fim();
  }
});

test('e) token do webhook gravado na alfa: o config.json copiado para a beta não abre a senha; a beta dá 401 e a alfa 200', async () => {
  const { alfa, beta, servico, pastaAlfa, pastaBeta } = estado;
  const dA = await abrirEmp(alfa);
  try {
    await configurarAsaas(dA, TOKEN_ALFA_ASAAS);
  } finally {
    dA.fim();
  }
  await servico.partes.processos.reabrir(alfa.id);
  const cfgAlfa = path.join(pastaAlfa, 'config.json');
  const cfgBeta = path.join(pastaBeta, 'config.json');
  const originalBeta = fs.existsSync(cfgBeta) ? fs.readFileSync(cfgBeta) : null;
  await servico.partes.processos.reabrir(beta.id);
  try {
    fs.copyFileSync(cfgAlfa, cfgBeta);
    const dB = await abrirEmp(beta);
    try {
      const naBeta = await pedido(dB, { caminho: '/webhooks/asaas', metodo: 'POST', token: dB.token, corpo: EVENTO_INOCUO,
        extra: { 'asaas-access-token': TOKEN_ALFA_ASAAS } });
      assert.strictEqual(naBeta.s, 401, 'o token da alfa abriu a beta com o config.json copiado: ' + naBeta.s);
    } finally {
      dB.fim();
    }
    const dA2 = await abrirEmp(alfa);
    try {
      const naAlfa = await pedido(dA2, { caminho: '/webhooks/asaas', metodo: 'POST', token: dA2.token, corpo: EVENTO_INOCUO,
        extra: { 'asaas-access-token': TOKEN_ALFA_ASAAS } });
      assert.strictEqual(naAlfa.s, 200, 'o token da alfa não abriu a própria alfa: ' + naAlfa.s);
    } finally {
      dA2.fim();
    }
  } finally {
    // a beta volta como estava (o config.json copiado era só para o teste)
    await servico.partes.processos.reabrir(beta.id);
    if (originalBeta) fs.writeFileSync(cfgBeta, originalBeta);
    else fs.rmSync(cfgBeta, { force: true });
  }
});

test('f) aviso do Asaas com a alfa fechada: acorda, paga a parcela uma vez, fila vazia; repetido e token errado não mudam nada', async () => {
  const { alfa, servico } = estado;
  let v1 = null;
  let d = await abrirEmp(alfa);
  let v0 = null;
  try {
    await configurarAsaas(d, TOKEN_ALFA_ASAAS);
    const ck = await cookieAdmin(d, SENHA_ALFA);
    const op = await pedido(d, { caminho: '/api/op', metodo: 'POST', token: d.token, cookie: ck,
      corpo: { coll: 'projetos', id: 'p1', op: 'set', data: PROJETO_F } });
    assert.strictEqual(op.s, 200, 'gravar o projeto deu ' + op.s + ' ' + op.t.slice(0, 200));
    v0 = (await lerProjeto(d)).v;
    assert.ok(Number.isInteger(v0), 'o projeto não tem versão (campo v)');
  } finally {
    d.fim();
  }

  await servico.partes.processos.reabrir(alfa.id);
  assert.strictEqual(servico.partes.processos.aberta(alfa.id), false, 'a alfa não fechou');
  // mesmo id de evento três vezes; o líquido muda nos repetidos (9999), então, se um deles for aplicado, vira 9999
  for (const corpo of [RECEBIDO_F(1450), RECEBIDO_F(9999), RECEBIDO_F(9999)]) {
    const r = await pedidoPublico(estado.portaPublica, '/webhooks/asaas', { metodo: 'POST', token: TOKEN_ALFA_ASAAS, corpo });
    assert.strictEqual(r.s, 200, 'aviso com a alfa fechada deu ' + r.s);
  }
  await esperarFilaVazia();
  assert.ok(servico.partes.processos.aberta(alfa.id), 'o aviso não acordou a alfa');

  d = await abrirEmp(alfa);
  try {
    const p1 = await lerProjeto(d);
    const par = p1.parcelas[0];
    assert.strictEqual(par.cobranca.status, 'paga', 'a parcela não ficou paga: ' + par.cobranca.status);
    assert.strictEqual(par.cobranca.liquido, 1450, 'o aviso repetido foi aplicado de novo (o líquido mudou)');
    assert.strictEqual(par.pagoEm, '2026-12-20', 'a data do pagamento não foi gravada');
    assert.ok(p1.v > v0, 'o aviso não gravou o projeto');
    v1 = p1.v;
    // com a alfa aberta, o mesmo id volta: o servidor responde repetido e não grava de novo
    const rep = await pedidoPublico(estado.portaPublica, '/webhooks/asaas', { metodo: 'POST', token: TOKEN_ALFA_ASAAS, corpo: RECEBIDO_F(9999) });
    assert.strictEqual(rep.s, 200, 'repetido com a alfa aberta deu ' + rep.s);
    assert.deepStrictEqual(JSON.parse(rep.t), { ok: true, repetido: true }, 'o repetido não foi reconhecido');
    const p2 = await lerProjeto(d);
    assert.strictEqual(p2.v, v1, 'o repetido com a alfa aberta gravou de novo (v ' + v1 + ' → ' + p2.v + ')');
    assert.strictEqual(p2.parcelas[0].cobranca.liquido, 1450, 'o repetido mudou o líquido');
  } finally {
    d.fim();
  }

  // com a alfa fechada: recebido (evt 1), estorno (evt 2) e o evt 1 de novo. No fim a parcela não pode estar paga
  let apos = null;
  await servico.partes.processos.reabrir(alfa.id);
  const estorno = { id: 'evt_f_2', event: 'PAYMENT_REFUNDED', payment: { id: 'pay_F', status: 'REFUNDED' } };
  for (const corpo of [RECEBIDO_F(1450, 'evt_f_1'), estorno, RECEBIDO_F(1450, 'evt_f_1')]) {
    const r = await pedidoPublico(estado.portaPublica, '/webhooks/asaas', { metodo: 'POST', token: TOKEN_ALFA_ASAAS, corpo });
    assert.strictEqual(r.s, 200, 'aviso com a alfa fechada deu ' + r.s);
  }
  await esperarFilaVazia();
  d = await abrirEmp(alfa);
  try {
    apos = await lerProjeto(d);
    assert.notStrictEqual(apos.parcelas[0].cobranca.status, 'paga', 'depois do estorno a parcela ficou paga');
  } finally {
    d.fim();
  }

  // token errado com a alfa fechada: a borda responde 200 (guarda), a empresa recusa com 401 e o aviso vai para
  // nao-entregues; o segundo aviso do mesmo endereço segue direto e recebe o 401 da empresa
  await servico.partes.processos.reabrir(alfa.id);
  const errado = await pedidoPublico(estado.portaPublica, '/webhooks/asaas', { metodo: 'POST', token: 'token-errado-inventado', corpo: RECEBIDO_F(7777, 'evt_f_9') });
  assert.strictEqual(errado.s, 200, 'com a alfa fechada, o token errado deu ' + errado.s + ' na borda');
  await esperarFilaVazia();
  const recusa = 'Aviso recusado pela empresa ' + alfa.id + ' (/webhooks/asaas, status 401): guardado em nao-entregues.';
  assert.ok(estado.avisos.some((t) => t.startsWith(recusa)), 'o token errado devia ir para nao-entregues: ' + JSON.stringify(estado.avisos.slice(-3)));
  const segundo = await pedidoPublico(estado.portaPublica, '/webhooks/asaas', { metodo: 'POST', token: 'token-errado-inventado', corpo: RECEBIDO_F(7778, 'evt_f_10') });
  assert.strictEqual(segundo.s, 401, 'o segundo aviso do mesmo remetente deu ' + segundo.s + ' em vez de 401');
  d = await abrirEmp(alfa);
  try {
    const p3 = await lerProjeto(d);
    assert.strictEqual(p3.v, apos.v, 'o token errado gravou no projeto');
    assert.strictEqual(p3.parcelas[0].cobranca.liquido, apos.parcelas[0].cobranca.liquido, 'o token errado mudou o líquido');
  } finally {
    d.fim();
  }
});

test('g) empresa fechada: o primeiro pedido abre; mostra o tempo de abertura e a memória (Linux)', async (t) => {
  const t0 = Date.now();
  const d = await abrirEmp(estado.alfaDois);
  const ms = Date.now() - t0;
  try {
    const r = await pedido(d, { caminho: '/api/saude', token: d.token });
    assert.equal(r.s, 200, 'a empresa recém-aberta respondeu ' + r.s);
    let memoria = 'não medida (fora do Linux)';
    if (LINUX) {
      const pid = pidDaPasta(estado.pastaAlfaDois);
      const linha = pid > 0 ? fs.readFileSync('/proc/' + pid + '/status', 'utf8').split('\n').find((l) => l.startsWith('VmRSS')) : '';
      memoria = linha ? linha.replace(/\s+/g, ' ') : 'não achei o processo';
    }
    t.diagnostic('abertura de empresa fechada: ' + ms + ' ms; memória: ' + memoria);
  } finally {
    d.fim();
  }
});

test('h) porteiro derrubado com SIGKILL: as empresas saem sozinhas em até 30 s; outra partida na mesma pasta liga e responde (Linux)', async (t) => {
  if (!LINUX) { t.skip('só Linux tem /proc'); return; }
  const dados = pastaDePorteiro('h');
  const pasta = path.join(dados, 'empresas', 'alfa');
  const f = ligarPorteiroFilho(dados, MESTRA);
  const porta = await esperarLigado(f);
  const ping = await pedidoPublico(porta, '/api/ping', { metodo: 'GET' });
  assert.strictEqual(ping.s, 200, 'o ping pela porta pública deu ' + ping.s);
  const realPasta = fs.realpathSync(pasta);
  assert.ok(pidsComEmpresa(realPasta).length > 0, 'a alfa não subiu');

  f.proc.kill('SIGKILL');
  await esperarSaidaF(f);
  assert.ok(await esperarSemProcessos(realPasta, 30000), 'processos da alfa ficaram vivos 30 s depois do SIGKILL: ' + pidsComEmpresa(realPasta).join(', '));

  // a trava do porteiro morto só fica velha em 30 s; apagada aqui para o teste não esperar (o porteiro real espera)
  fs.rmSync(path.join(dados, 'plataforma', 'porteiro.trava'), { force: true });
  const g = ligarPorteiroFilho(dados, MESTRA);
  const porta2 = await esperarLigado(g);
  const ping2 = await pedidoPublico(porta2, '/api/ping', { metodo: 'GET' });
  assert.strictEqual(ping2.s, 200, 'na segunda partida o ping deu ' + ping2.s);
  g.proc.kill('SIGTERM');
  assert.strictEqual(await esperarSaidaF(g), 0, 'a segunda partida não saiu com 0 no SIGTERM');
  assert.ok(await esperarSemProcessos(realPasta, 30000), 'sobrou processo da alfa depois do SIGTERM');
});

test('i) SIGTERM no porteiro: sai com 0 e não sobra processo; mestra errada na partida seguinte: sai com 2 sem mostrar valor (Linux)', async (t) => {
  if (!LINUX) { t.skip('só Linux tem /proc'); return; }
  const dados = pastaDePorteiro('i');
  const f = ligarPorteiroFilho(dados, MESTRA);
  const porta = await esperarLigado(f);
  const ping = await pedidoPublico(porta, '/api/ping', { metodo: 'GET' });
  assert.strictEqual(ping.s, 200, 'o ping pela porta pública deu ' + ping.s);
  // a pasta da alfa existe só depois do primeiro pedido
  const realPasta = fs.realpathSync(path.join(dados, 'empresas', 'alfa'));
  assert.ok(pidsComEmpresa(realPasta).length > 0, 'a alfa não subiu');

  f.proc.kill('SIGTERM');
  assert.strictEqual(await esperarSaidaF(f), 0, 'o SIGTERM não saiu com 0');
  assert.ok(await esperarSemProcessos(realPasta, 30000), 'sobrou processo da alfa depois do SIGTERM: ' + pidsComEmpresa(realPasta).join(', '));

  const g = ligarPorteiroFilho(dados, MESTRA_ERRADA);
  assert.strictEqual(await esperarSaidaF(g), 2, 'com a mestra errada o porteiro devia sair com 2');
  assert.ok(g.saida.includes('alfa'), 'a saída não lista a empresa que não abriu: ' + g.saida.slice(0, 300));
  assert.ok(!g.saida.includes(MESTRA) && !g.saida.includes(MESTRA_ERRADA), 'a saída mostra a chave mestra');
  assert.ok(!pidsComEmpresa(realPasta).length, 'com a mestra errada subiu processo da alfa');
});
