// Processo da empresa (bloco 2b do porteiro): liga servidor/server.js de verdade do jeito que o porteiro liga, com
// permissões do Node (--permission), entrada padrão (chave, token, domínios), socket kl.sock (modo 0600) e o token do
// porteiro em todo pedido. Só nomes inventados (exemplo.com, alfa). Termina em menos de 60 s, matando os processos e
// apagando as pastas também quando falha. Só Linux/macOS (no Windows não há kl.sock: o teste fica como pulado).
// Uso: node tools/teste-empresa-processo.js
'use strict';
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const WINDOWS = process.platform === 'win32';
const DOM = 'alfa.exemplo.com';
const ADMIN = 'gestor';
const SENHA = 'senha-alfa-forte-1';
const IP = '198.51.100.7';
const LIMITE_TOTAL_MS = 55000;
const ESPERA_PRONTO_MS = 20000;
const ESPERA_SAIDA_MS = 30000;

const pastas = [];
const vivos = [];
const saidas = []; // stdout + stderr de cada processo, para conferir o que apareceu na tela
let relogio = null;

const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const temp = (nome) => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-empresa-processo-' + nome + '-'));
  pastas.push(p);
  return fs.realpathSync(p);
};
const chaveNova = () => crypto.randomBytes(32).toString('base64');
const tokenNovo = () => crypto.randomBytes(32).toString('hex');

// entrada padrão que o porteiro manda (uma linha JSON)
function entradaDe(chave, token) {
  return { chave, token, dominios: [DOM], modulos: [], chaves: { claude: '', transcricao: '' } };
}

// administrador criado antes de ligar, num processo filho curto (como o server.js faz na primeira partida)
function criarAdmin(dados) {
  const r = spawnSync(process.execPath, ['-e',
    "const a = require(process.env.KL_ACESSO);" +
    "const x = a.criar(process.env.KL_DIR, { adminUsuario: process.env.KL_USUARIO, adminSenha: process.env.KL_SENHA, adminNome: 'Gestor de teste', avisar: () => {}, perfis: () => [] });" +
    "x.encerrar();"], {
    env: { PATH: process.env.PATH, KL_ACESSO: path.join(RAIZ, 'servidor', 'acesso.js'), KL_DIR: dados, KL_USUARIO: ADMIN, KL_SENHA: SENHA },
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error('não criei o administrador do teste (saída ' + r.status + ')');
  assert.ok(fs.existsSync(path.join(dados, 'usuarios.json')), 'usuarios.json não foi criado');
}

// argumentos do node com permissões: o programa (raiz), a pasta da empresa e nada mais
function argsDe(raiz, dados) {
  return ['--permission',
    '--allow-fs-read=' + path.join(raiz, 'servidor'),
    '--allow-fs-read=' + path.join(raiz, 'web'),
    '--allow-fs-read=' + dados,
    '--allow-fs-write=' + dados,
    '--max-old-space-size=256',
    path.join(raiz, 'servidor', 'server.js')];
}

// liga a empresa: devolve { proc, saidas, pronto (promessa), saiu (promessa com o código) }
function ligar(dados, entradaTexto, raiz, extra) {
  const proc = spawn(process.execPath, argsDe(raiz || RAIZ, dados), {
    env: {
      PATH: process.env.PATH, TZ: 'America/Sao_Paulo', NODE_ENV: 'production', KLISTOCCH_NUVEM: '1', KLISTOCCH_PORTEIRO: '1',
      KLISTOCCH_DADOS: dados, KLISTOCCH_INSTANCIA: 'alfa', KLISTOCCH_BACKUP_DESTINO: 'nenhum', ...(extra || {}),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const emp = { proc, dados, saida: '', inicio: Date.now(), pronto: false, codigo: null, saiu: false };
  saidas.push(emp);
  vivos.push(emp);
  proc.stdout.on('data', (d) => { emp.saida += d.toString('utf8'); });
  proc.stderr.on('data', (d) => { emp.saida += d.toString('utf8'); });
  proc.on('exit', (codigo) => { emp.codigo = codigo; emp.saiu = true; });
  proc.stdin.on('error', () => { /* o processo pode sair antes de ler a entrada */ });
  proc.stdin.write(entradaTexto);
  emp.pronto = new Promise((ok, falha) => {
    const t0 = Date.now();
    const v = setInterval(() => {
      if (/\{"pronto":true\}/.test(emp.saida)) { clearInterval(v); emp.tempoPronto = Date.now() - t0; ok(); }
      else if (emp.saiu) { clearInterval(v); falha(new Error('o processo saiu antes de ficar pronto (código ' + emp.codigo + '): ' + emp.saida.slice(0, 400))); }
      else if (Date.now() - t0 > ESPERA_PRONTO_MS) { clearInterval(v); falha(new Error('não ficou pronto em ' + ESPERA_PRONTO_MS + ' ms')); }
    }, 50);
  });
  emp.pronto.catch(() => { /* quem espera por ela trata o erro; sem isto vira rejeição sem dono */ });
  return emp;
}

// espera o processo sair; devolve o código (falha se não sair no prazo)
function esperarSaida(emp) {
  return new Promise((ok, falha) => {
    if (emp.saiu) return ok(emp.codigo);
    const t = setTimeout(() => falha(new Error('o processo não saiu em ' + ESPERA_SAIDA_MS + ' ms')), ESPERA_SAIDA_MS);
    emp.proc.once('exit', (c) => { clearTimeout(t); ok(c); });
  });
}

// SIGTERM e espera sair com código 0
async function desligar(emp) {
  if (!emp.saiu) emp.proc.kill('SIGTERM');
  return esperarSaida(emp);
}

// pedido HTTP pelo socket da empresa. o: caminho, metodo, corpo, cookie, token (cabeçalho do porteiro), origem, extra (cabeçalhos a mais)
function pedido(emp, o) {
  return new Promise((ok, falha) => {
    const metodo = o.metodo || 'GET';
    const h = { host: DOM, 'x-real-ip': IP, 'x-forwarded-proto': 'https' };
    if (o.token !== undefined) h['x-klistocch-porteiro'] = o.token;
    if (o.cookie) h.cookie = o.cookie;
    if (o.extra) Object.assign(h, o.extra);
    if (metodo === 'POST') h.origin = o.origem || 'https://' + DOM;
    let corpo;
    if (o.corpo !== undefined) {
      corpo = Buffer.from(typeof o.corpo === 'string' ? o.corpo : JSON.stringify(o.corpo), 'utf8');
      h['content-type'] = 'application/json';
      h['content-length'] = corpo.length;
    }
    const q = http.request({ socketPath: path.join(emp.dados, 'kl.sock'), method: metodo, path: o.caminho, headers: h, agent: false },
      (res) => {
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => {
          const buf = Buffer.concat(partes);
          let j = null;
          try { j = JSON.parse(buf.toString('utf8')); } catch (e) { j = null; }
          ok({ s: res.statusCode, h: res.headers, t: buf.toString('utf8'), j });
        });
        res.on('error', falha);
      });
    q.on('error', falha);
    q.end(corpo);
  });
}

const cookieDe = (r) => (r.h['set-cookie'] || []).find((c) => c.startsWith('__Host-kl_sessao=')) || '';
const valorCookie = (r) => cookieDe(r).split(';')[0];

// VmRSS (memória) de um processo, em MB, no Linux; null onde não há /proc
function memoriaMB(pid) {
  try {
    const m = /VmRSS:\s+(\d+)\s+kB/.exec(fs.readFileSync('/proc/' + pid + '/status', 'utf8'));
    return m ? Math.round(Number(m[1]) / 1024) : null;
  } catch (e) { return null; }
}

// síncrono: também roda pelo relógio de segurança
function limpar() {
  for (const e of vivos) {
    try { e.proc.kill('SIGKILL'); } catch (err) { /* já saiu */ }
  }
  for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
  pastas.length = 0;
}

// linhas JSON que a empresa escreve na saída no modo do porteiro ({"ocupado":…}, {"proximaTarefa":…}); espera até sair uma
const linhasDe = (emp, chave) => emp.saida.split('\n').filter((l) => l.startsWith('{"' + chave));
async function esperaLinha(emp, chave) {
  const fim = Date.now() + 5000;
  while (Date.now() < fim && linhasDe(emp, chave).length === 0) await esp(50);
  return linhasDe(emp, chave);
}

if (WINDOWS) {
  test('processo da empresa: só Linux/macOS (no Windows não há kl.sock)', { skip: 'o socket kl.sock é só Linux/macOS' }, () => {});
} else {
  const DADOS = temp('dados');
  const CHAVE = chaveNova();
  const TOKEN = tokenNovo();
  let emp = null;
  let ckAdmin = '';

  relogio = setTimeout(() => { limpar(); process.exit(1); }, LIMITE_TOTAL_MS);
  relogio.unref();
  after(() => {
    clearTimeout(relogio);
    limpar();
  });

  test('a) liga pelo porteiro: {"pronto":true}, kl.sock com modo 0600 e o servidor responde no socket', async (t) => {
    criarAdmin(DADOS);
    // pasta nova: com usuários e sem db.json o servidor recusa (proteção contra volume errado); a primeira partida
    // de uma empresa nova leva KLISTOCCH_INICIAR_VAZIO=1, como o próprio aviso do servidor manda
    emp = ligar(DADOS, JSON.stringify(entradaDe(CHAVE, TOKEN)) + '\n', null, { KLISTOCCH_INICIAR_VAZIO: '1' });
    await emp.pronto;
    const st = fs.statSync(path.join(DADOS, 'kl.sock'));
    assert.ok(st.isSocket(), 'kl.sock não é um socket');
    assert.strictEqual(st.mode & 0o777, 0o600, 'kl.sock com modo ' + (st.mode & 0o777).toString(8));
    assert.ok(/\{"pronto":true\}/.test(emp.saida), 'falta {"pronto":true} na saída');
    assert.ok(!/porta/i.test(emp.saida.split('\n').find((l) => /ligado/.test(l)) || ''), 'a mensagem de ligado cita porta');
    t.diagnostic('tempo até pronto: ' + emp.tempoPronto + ' ms');
    t.diagnostic('memória (VmRSS) ocioso: ' + (memoriaMB(emp.proc.pid) === null ? 'sem /proc' : memoriaMB(emp.proc.pid) + ' MB'));
  });

  test('d) depois de pronto: {"ocupado":false} e {"proximaTarefa":null} (empresa sem nada pendente)', async () => {
    const ocupado = (await esperaLinha(emp, 'ocupado"')).map((l) => JSON.parse(l));
    const prox = (await esperaLinha(emp, 'proximaTarefa"')).map((l) => JSON.parse(l));
    assert.deepStrictEqual(ocupado, [{ ocupado: false }], 'linhas de ocupado: ' + JSON.stringify(ocupado));
    assert.deepStrictEqual(prox, [{ proximaTarefa: null }], 'linhas de proximaTarefa: ' + JSON.stringify(prox));
  });

  test('e) com a NF-e ligada (sem certificado), a empresa pede para acordar daqui a 50 a 70 minutos', async () => {
    const dados = temp('nfe');
    criarAdmin(dados);
    fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ nfe: { ligado: true } }));
    const outra = ligar(dados, JSON.stringify(entradaDe(chaveNova(), tokenNovo())) + '\n', null, { KLISTOCCH_INICIAR_VAZIO: '1' });
    try {
      await outra.pronto;
      const prox = (await esperaLinha(outra, 'proximaTarefa"')).map((l) => JSON.parse(l));
      assert.strictEqual(prox.length, 1, 'linhas de proximaTarefa: ' + JSON.stringify(prox));
      const minutos = (Date.parse(prox[0].proximaTarefa) - Date.now()) / 60000;
      assert.ok(minutos >= 50 && minutos <= 70, 'proximaTarefa a ' + minutos.toFixed(1) + ' min (esperado de 50 a 70)');
    } finally { await desligar(outra); }
  });

  test('f) sem o porteiro (nuvem comum) nenhuma linha de ocupado, de próxima tarefa ou de pronto sai na saída', async () => {
    const dados = temp('sem-porteiro');
    const porta = 19800 + Math.floor(Math.random() * 150);
    const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
      env: {
        PATH: process.env.PATH, TZ: 'America/Sao_Paulo', NODE_ENV: 'production', KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM,
        KLISTOCCH_CHAVE_MESTRA: chaveNova(), KLISTOCCH_DADOS: dados, KLISTOCCH_PORTA: String(porta), KLISTOCCH_BACKUP_DESTINO: 'nenhum',
        KLISTOCCH_INICIAR_VAZIO: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    vivos.push({ proc });
    let saida = '';
    proc.stdout.on('data', (d) => { saida += d.toString('utf8'); });
    proc.stderr.on('data', (d) => { saida += d.toString('utf8'); });
    try {
      for (let i = 0; i < 150 && !/ligado/.test(saida); i++) await esp(100);
      assert.ok(/ligado/.test(saida), 'o servidor não ligou: ' + saida.slice(0, 300));
      await esp(1500);
      assert.ok(!/"ocupado"|"proximaTarefa"|"pronto"/.test(saida), 'saiu linha do porteiro sem o porteiro');
    } finally { proc.kill('SIGTERM'); }
  });

  test('b) sem token ou com token errado: 403 em /api/saude, /webhooks/asaas e /; com o certo, /api/saude dá 200', async () => {
    for (const [nome, o] of [
      ['sem token', {}],
      ['token errado', { token: tokenNovo() }],
    ]) {
      const r1 = await pedido(emp, Object.assign({ caminho: '/api/saude' }, o));
      const r2 = await pedido(emp, Object.assign({ caminho: '/webhooks/asaas', metodo: 'POST', corpo: { event: 'PAYMENT_CONFIRMED' } }, o));
      const r3 = await pedido(emp, Object.assign({ caminho: '/' }, o));
      for (const r of [r1, r2, r3]) assert.strictEqual(r.s, 403, nome + ': ' + r.s);
      assert.deepStrictEqual(r1.j, { erro: 'porteiro' }, nome);
    }
    const ok = await pedido(emp, { caminho: '/api/saude', token: TOKEN });
    assert.strictEqual(ok.s, 200, 'com o token certo /api/saude deu ' + ok.s);
  });

  test('c) login pelo https da empresa, cliente gravado por /api/op, para com SIGTERM (saída 0, socket e trava somem) e volta com o dado', async () => {
    const login = await pedido(emp, { caminho: '/api/login', metodo: 'POST', token: TOKEN, corpo: { usuario: ADMIN, senha: SENHA } });
    assert.strictEqual(login.s, 200, 'login deu ' + login.s + ' ' + login.t);
    assert.ok(/;\s*Secure/i.test(cookieDe(login)), 'cookie sem Secure');
    ckAdmin = valorCookie(login);
    const grava = await pedido(emp, {
      caminho: '/api/op', metodo: 'POST', token: TOKEN, cookie: ckAdmin,
      corpo: { op: 'set', coll: 'clientes', id: 'cli-inventado-1', data: { nome: 'Cliente Inventado Um' } },
    });
    assert.strictEqual(grava.s, 200, '/api/op deu ' + grava.s + ' ' + grava.t);

    const codigo = await desligar(emp);
    assert.strictEqual(codigo, 0, 'saiu com código ' + codigo);
    assert.ok(!fs.existsSync(path.join(DADOS, 'kl.sock')), 'kl.sock ficou depois de sair');
    assert.ok(!fs.existsSync(path.join(DADOS, 'servidor.trava')), 'servidor.trava ficou depois de sair');

    emp = ligar(DADOS, JSON.stringify(entradaDe(CHAVE, TOKEN)) + '\n');
    await emp.pronto;
    const login2 = await pedido(emp, { caminho: '/api/login', metodo: 'POST', token: TOKEN, corpo: { usuario: ADMIN, senha: SENHA } });
    assert.strictEqual(login2.s, 200, 'login depois de religar deu ' + login2.s);
    ckAdmin = valorCookie(login2);
    const tudo = await pedido(emp, { caminho: '/api/all', token: TOKEN, cookie: ckAdmin });
    assert.strictEqual(tudo.s, 200, '/api/all deu ' + tudo.s);
    assert.ok(JSON.stringify(tudo.j.cols.clientes).includes('Cliente Inventado Um'), 'o cliente não voltou depois de religar');
  });

  test('d) a senha do Asaas cifrada no config.json só abre com a chave da empresa: o webhook aceita o token com a chave certa e recusa com outra', async () => {
    const TOKEN_ASAAS = 'token-inventado-asaas';
    const cfg = await pedido(emp, { caminho: '/api/cobranca/config', metodo: 'POST', token: TOKEN, cookie: ckAdmin,
      corpo: { banco: 'asaas', asaas: { ambiente: 'sandbox', apiKey: 'chave-inventada-do-asaas', webhookToken: TOKEN_ASAAS } } });
    assert.strictEqual(cfg.s, 200, 'configurar o banco deu ' + cfg.s + ' ' + cfg.t);
    const txt = fs.readFileSync(path.join(DADOS, 'config.json'), 'utf8');
    assert.ok(!txt.includes('chave-inventada-do-asaas'), 'a senha do Asaas ficou em texto no config.json');
    assert.ok(!txt.includes(TOKEN_ASAAS), 'o token do webhook ficou em texto no config.json');
    assert.ok(/"apiKey": "aes2:/.test(txt), 'a senha do Asaas não ficou cifrada (aes2)');
    const hook = { caminho: '/webhooks/asaas', metodo: 'POST', token: TOKEN, corpo: { event: 'EVENTO_INVENTADO' }, extra: { 'asaas-access-token': TOKEN_ASAAS } };
    const antes = await pedido(emp, hook);
    assert.strictEqual(antes.s, 200, 'com a chave certa o webhook devia aceitar o token: deu ' + antes.s);
    await desligar(emp);

    emp = ligar(DADOS, JSON.stringify(entradaDe(chaveNova(), TOKEN)) + '\n');
    await emp.pronto;
    const depois = await pedido(emp, hook);
    assert.strictEqual(depois.s, 401, 'com outra chave o token do webhook não devia valer: deu ' + depois.s);
    assert.strictEqual(emp.saiu, false, 'o processo caiu com outra chave');
    assert.ok(!emp.saida.includes('chave-inventada-do-asaas') && !emp.saida.includes(TOKEN_ASAAS), 'a senha apareceu na saída');
    // a senha continua no config.json: outra chave não apaga nem troca o que está guardado
    assert.ok(/"apiKey": "aes2:/.test(fs.readFileSync(path.join(DADOS, 'config.json'), 'utf8')), 'o config.json perdeu a senha cifrada');
    await desligar(emp);
    emp = ligar(DADOS, JSON.stringify(entradaDe(CHAVE, TOKEN)) + '\n');
    await emp.pronto;
    const volta = await pedido(emp, hook);
    assert.strictEqual(volta.s, 200, 'com a chave certa de volta o webhook devia aceitar de novo: deu ' + volta.s);
  });

  test('e) fechar a entrada padrão termina o processo com código 0', async () => {
    // a d) deixou uma empresa ligada nesta pasta: para ela antes (duas na mesma pasta não se ligam)
    const codigoD = await desligar(emp);
    assert.strictEqual(codigoD, 0, 'a empresa da d) saiu com ' + codigoD);
    const outra = ligar(DADOS, JSON.stringify(entradaDe(chaveNova(), TOKEN)) + '\n');
    await outra.pronto;
    outra.proc.stdin.end();
    const codigo = await esperarSaida(outra);
    assert.strictEqual(codigo, 0, 'fechou a entrada e saiu com ' + codigo);
    // a empresa principal volta a ligar para o caso seguinte
    emp = ligar(DADOS, JSON.stringify(entradaDe(CHAVE, TOKEN)) + '\n');
    await emp.pronto;
  });

  test('f) entrada inválida sai com código 2 e a saída não traz o valor da chave nem do token', async () => {
    const casos = [
      { nome: 'chave curta', texto: JSON.stringify(entradaDe('chave-curta-inventada', TOKEN)) + '\n' },
      { nome: 'sem fim de linha e fechada', texto: JSON.stringify(entradaDe(chaveNova(), TOKEN)), fecha: true },
      { nome: 'token errado', texto: JSON.stringify(entradaDe(chaveNova(), 'token-errado-inventado')) + '\n' },
    ];
    for (const c of casos) {
      const outra = ligar(temp('invalida'), c.texto);
      if (c.fecha) outra.proc.stdin.end();
      const codigo = await esperarSaida(outra);
      assert.strictEqual(codigo, 2, c.nome + ': saiu com ' + codigo);
      assert.ok(!outra.saida.includes('chave-curta-inventada'), c.nome + ': a chave apareceu na saída');
      assert.ok(!outra.saida.includes('token-errado-inventado'), c.nome + ': o token apareceu na saída');
      assert.ok(/entrada do porteiro/.test(outra.saida), c.nome + ': a mensagem não diz de onde veio o erro');
    }
  });

  test('g) servidor/ com dados ou config.json de outra instalação: não liga (saída 2)', async () => {
    for (const arquivo of ['config.json', 'dados']) {
      const copia = temp('copia');
      fs.cpSync(path.join(RAIZ, 'servidor'), path.join(copia, 'servidor'), {
        recursive: true,
        filter: (src) => !['dados', 'config.json', '.env'].includes(path.basename(src)),
      });
      fs.cpSync(path.join(RAIZ, 'web'), path.join(copia, 'web'), { recursive: true });
      if (arquivo === 'config.json') fs.writeFileSync(path.join(copia, 'servidor', 'config.json'), '{}');
      else fs.mkdirSync(path.join(copia, 'servidor', 'dados'));
      const outra = ligar(temp('dados-copia'), JSON.stringify(entradaDe(chaveNova(), TOKEN)) + '\n', copia);
      const codigo = await esperarSaida(outra);
      assert.strictEqual(codigo, 2, arquivo + ': saiu com ' + codigo);
      assert.ok(outra.saida.includes('Não ligo: há dados de outra instalação na pasta do programa.'), arquivo + ': mensagem errada');
    }
  });

  test('h) nenhum ERR_ACCESS_DENIED na saída do processo da empresa', async () => {
    const todas = saidas.map((e) => e.saida).join('\n');
    assert.ok(!todas.includes('ERR_ACCESS_DENIED'), 'a saída tem ERR_ACCESS_DENIED: ' + (todas.match(/.{0,160}ERR_ACCESS_DENIED.{0,160}/) || [''])[0]);
  });
}
