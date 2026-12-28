// Porteiro da nuvem (nuvem/porteiro/porteiro.js e limites.js): endereço → empresa, cabeçalhos, limites e travas.
// Uso: node tools/teste-porteiro.js. Só nomes inventados (exemplo.com, empresas alfa, beta e gama).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { Readable } = require('stream');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar: criarRegistro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const { criar: criarPorteiro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'porteiro.js'));
const { criarTentativas, maxCorpo } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'limites.js'));

const MB = 1024 * 1024;
const DOM = 'exemplo.com';
const TOKENS = { alfa: 'token-alfa-0001', beta: 'token-beta-0001', gama: 'token-gama-0001' };
const CHAVE_OK = 'chave-certa-0001';
const IP = (n) => '198.51.100.' + n; // endereços de documentação
const pastas = [];
after(() => { for (const p of pastas) fs.rmSync(p, { recursive: true, force: true }); });
const temp = (nome) => {
  const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-porteiro-' + nome + '-'));
  pastas.push(p);
  return p;
};

function ouvir(servidor) {
  return new Promise((ok) => servidor.listen(0, '127.0.0.1', () => ok(servidor.address().port)));
}
function respostaJson(res, status, texto) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texto) });
  res.end(texto);
}
function lerCorpo(req) {
  return new Promise((ok) => {
    const h = crypto.createHash('sha256');
    let n = 0;
    req.on('data', (c) => { n += c.length; h.update(c); });
    req.on('end', () => ok({ tamanho: n, sha256: h.digest('hex') }));
    // cortado pelo porteiro: não é erro do teste, só termina a leitura
    req.on('error', () => ok({ tamanho: n, sha256: null }));
    req.on('aborted', () => ok({ tamanho: n, sha256: null }));
  });
}

// empresa falsa: responde em JSON o que recebeu. comportamento(req, res, hits) → true se respondeu sozinho
async function empresaFalsa(nome, comportamento) {
  const hits = { n: 0 };
  const srv = http.createServer((req, res) => {
    hits.n++;
    if (comportamento && comportamento(req, res, hits)) return;
    lerCorpo(req).then((corpo) => {
      respostaJson(res, 200, JSON.stringify({
        empresa: nome, metodo: req.method, url: req.url, cabecalhos: req.headers,
        tamanho: corpo.tamanho, sha256: corpo.sha256,
      }));
    });
  });
  const porta = await ouvir(srv);
  return { srv, porta, hits };
}

// preparação comum: cadastro (alfa, beta e, se pedido, gama encerrada), empresas falsas e o porteiro ligado
async function cenario(o) {
  const opc = o || {};
  const pasta = temp('cen');
  const arq = path.join(pasta, 'travas.json');
  const registro = criarRegistro(path.join(pasta, 'cadastro'), { dominio: DOM, avisar: () => {} });
  registro.adicionar({ slug: 'alfa', nome: 'Alfa' });
  registro.adicionar({ slug: 'beta', nome: 'Beta' });
  const gama = registro.adicionar({ slug: 'gama', nome: 'Gama' });
  registro.mudarEstado(gama.id, 'encerrada');
  const emp = {};
  for (const slug of ['alfa', 'beta', 'gama']) emp[slug] = await empresaFalsa(slug, (opc.comportamentos || {})[slug]);
  const abriu = {};
  const abrirPadrao = async (e) => ({ porta: emp[e.slug].porta, token: TOKENS[e.slug] });
  const c = { pasta, arq, emp, abriu, registro };
  c.ligar = async () => {
    const tentativas = criarTentativas({ arq, avisar: () => {}, agora: opc.agora });
    const abrir = async (e) => {
      abriu[e.slug] = (abriu[e.slug] || 0) + 1;
      return opc.abrir ? opc.abrir(e) : abrirPadrao(e);
    };
    c.porteiro = criarPorteiro({ registro, tentativas, abrir, avisar: opc.avisar || (() => {}), tempos: opc.tempos, maxRecebendo: opc.maxRecebendo });
    c.pub = await ouvir(c.porteiro.publico);
    c.int = await ouvir(c.porteiro.interno);
  };
  c.desligar = async () => {
    const fechou = c.porteiro.encerrar();
    c.porteiro.publico.closeAllConnections();
    c.porteiro.interno.closeAllConnections();
    await fechou;
  };
  c.reiniciar = async () => { await c.desligar(); await c.ligar(); };
  c.fechar = async () => {
    await c.desligar();
    for (const s of Object.values(emp)) { s.srv.closeAllConnections(); s.srv.close(); }
  };
  await c.ligar();
  return c;
}

// pedido HTTP comum. Resolve com a resposta (completo=false se a resposta foi cortada no meio)
function pedir(porta, opc) {
  return new Promise((ok, falha) => {
    let resposta = false;
    const h = Object.assign({ host: opc.host }, opc.cabecalhos || {});
    const req = http.request({
      host: '127.0.0.1', port: porta, method: opc.metodo || 'GET', path: opc.caminho || '/', headers: h, agent: opc.agente || false,
    }, (res) => {
      resposta = true;
      const partes = [];
      let fim = false;
      const acaba = (completo) => {
        if (fim) return;
        fim = true;
        ok({ status: res.statusCode, cabecalhos: res.headers, corpo: Buffer.concat(partes).toString('utf8'), completo });
      };
      res.on('data', (c) => partes.push(c));
      res.on('end', () => acaba(true));
      res.on('error', () => acaba(false));
      res.on('aborted', () => acaba(false));
      res.on('close', () => acaba(false));
    });
    req.on('error', (e) => { if (!resposta) falha(e); });
    if (opc.corpoStream) opc.corpoStream.pipe(req);
    else req.end(opc.corpo);
  });
}

// texto cru (para pedidos que o HTTP do Node não deixa montar); resolve quando o servidor fecha a conexão
function cru(porta, texto) {
  return new Promise((ok, falha) => {
    const s = net.connect(porta, '127.0.0.1');
    let dados = '';
    const t = setTimeout(() => { s.destroy(); falha(new Error('cru: a conexão não fechou')); }, 5000);
    s.on('data', (c) => { dados += c.toString('latin1'); });
    s.on('error', () => {});
    s.on('connect', () => s.write(texto));
    s.on('close', () => { clearTimeout(t); ok(dados); });
  });
}

const login = (c, slug, ip, senha) => pedir(c.pub, {
  host: slug + '.' + DOM, metodo: 'POST', caminho: '/api/login',
  cabecalhos: { 'X-Real-IP': ip, 'Content-Type': 'application/json' },
  corpo: JSON.stringify({ usuario: 'usuario-teste', senha: senha || 'senha-errada-0001' }),
});
const chave = (c, slug, ip, k) => pedir(c.pub, {
  host: slug + '.' + DOM, caminho: '/api/dados', cabecalhos: { 'X-Real-IP': ip, 'X-Chave': k },
});
const negaLogin = (req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/api/login')) return false;
  respostaJson(res, 401, '{"erro":"senha"}');
  return true;
};
const exigeChave = (req, res) => {
  if (req.headers['x-chave'] === CHAVE_OK) return false;
  respostaJson(res, 401, '{"erro":"chave"}');
  return true;
};
const portaFechada = () => new Promise((ok) => {
  const s = http.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); });
});
// sem a Date, para comparar respostas
const resumo = (r) => {
  const h = Object.assign({}, r.cabecalhos);
  delete h.date;
  return JSON.stringify({ status: r.status, cabecalhos: h, corpo: r.corpo });
};

test('maxCorpo: tamanhos por caminho e 2 MB para o resto', () => {
  assert.equal(maxCorpo('/api/login'), 65536);
  assert.equal(maxCorpo('/webhooks/asaas'), 256 * 1024);
  assert.equal(maxCorpo('/webhooks/whatsapp'), MB);
  assert.equal(maxCorpo('/api/arquivo'), 400 * MB);
  assert.equal(maxCorpo('/api/import'), 50 * MB);
  assert.equal(maxCorpo('/api/foto'), 20 * MB);
  assert.equal(maxCorpo('/api/certificado'), 16 * MB);
  assert.equal(maxCorpo('/api/notas/xml'), 10 * MB);
  assert.equal(maxCorpo('/api/qualquer'), 2 * MB);
  assert.equal(maxCorpo('/api/login/extra'), 2 * MB);
});

test('a) cada endereço chega só na sua empresa, com o token dela', async () => {
  const c = await cenario();
  try {
    const ra = JSON.parse((await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' })).corpo);
    const rb = JSON.parse((await pedir(c.pub, { host: 'beta.exemplo.com', caminho: '/api/x' })).corpo);
    assert.equal(ra.empresa, 'alfa');
    assert.equal(ra.cabecalhos['x-klistocch-porteiro'], TOKENS.alfa);
    assert.equal(rb.empresa, 'beta');
    assert.equal(rb.cabecalhos['x-klistocch-porteiro'], TOKENS.beta);
    assert.equal(c.emp.alfa.hits.n, 1);
    assert.equal(c.emp.beta.hits.n, 1);
  } finally { await c.fechar(); }
});

test('b) endereço sem empresa: respostas idênticas e a empresa não é aberta', async () => {
  const c = await cenario();
  try {
    const pedidos = [
      { host: 'desconhecida.exemplo.com', caminho: '/api/x' },
      { host: 'gama.exemplo.com', caminho: '/api/x' },
      { host: 'www.exemplo.com', caminho: '/' },
      { host: 'exemplo.com', caminho: '/api/x' },
      { host: 'alfa.exemplo.com', caminho: '/api/saude' },
    ];
    const respostas = [];
    for (const p of pedidos) respostas.push(await pedir(c.pub, p));
    const base = resumo(respostas[0]);
    for (const r of respostas) assert.equal(resumo(r), base);
    assert.equal(respostas[0].status, 404);
    assert.match(respostas[0].cabecalhos['content-type'], /text\/html/);
    assert.match(respostas[0].corpo, /Endereço não encontrado/);
    const head = await pedir(c.pub, { host: 'desconhecida.exemplo.com', metodo: 'HEAD', caminho: '/x' });
    assert.equal(head.status, 404);
    assert.equal(head.corpo, '');
    assert.deepEqual(c.abriu, {});
  } finally { await c.fechar(); }
});

test('c) cabeçalhos de fora que falam de endereço, IP ou empresa não chegam; Cookie, Host e Origin chegam', async () => {
  const doisCookies = (req, res) => {
    if (req.url !== '/dois-cookies') return false;
    res.setHeader('Set-Cookie', ['a=1; Path=/', 'b=2; Path=/']);
    res.end('ok');
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: doisCookies } });
  try {
    const r = await pedir(c.pub, {
      host: 'alfa.exemplo.com', caminho: '/api/x',
      cabecalhos: {
        'X-Forwarded-Host': 'beta.exemplo.com', 'X-Forwarded-For': '10.0.0.9', 'X-Klistocch-Empresa': 'beta',
        'X-Klistocch-Porteiro': 'token-falso-0001', Forwarded: 'for=10.0.0.9;host=beta.exemplo.com',
        'X-Real-IP': '203.0.113.9', Origin: 'https://alfa.exemplo.com', Cookie: 'kl_sessao=abc',
      },
    });
    const e = JSON.parse(r.corpo).cabecalhos;
    for (const nome of ['x-forwarded-host', 'x-forwarded-for', 'x-klistocch-empresa', 'forwarded']) {
      assert.equal(e[nome], undefined, nome);
    }
    assert.equal(e['x-klistocch-porteiro'], TOKENS.alfa);
    assert.equal(e['x-real-ip'], '203.0.113.9');
    assert.equal(e['x-forwarded-proto'], 'https');
    assert.equal(e.host, 'alfa.exemplo.com');
    assert.equal(e.origin, 'https://alfa.exemplo.com');
    assert.equal(e.cookie, 'kl_sessao=abc');

    const r2 = await pedir(c.pub, {
      host: 'alfa.exemplo.com', caminho: '/api/x',
      cabecalhos: { Connection: 'X-Real-IP, Cookie', 'X-Real-IP': '203.0.113.9', Cookie: 'kl_sessao=abc' },
    });
    const e2 = JSON.parse(r2.corpo).cabecalhos;
    assert.equal(e2.cookie, 'kl_sessao=abc');
    assert.equal(e2['x-real-ip'], '203.0.113.9');

    const r3 = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/dois-cookies' });
    assert.deepEqual(r3.cabecalhos['set-cookie'], ['a=1; Path=/', 'b=2; Path=/']);
  } finally { await c.fechar(); }
});

function lendoDevagar(req, res) {
  const h = crypto.createHash('sha256');
  let n = 0;
  req.on('data', (c) => { n += c.length; h.update(c); req.pause(); setTimeout(() => req.resume(), 1); });
  req.on('end', () => respostaJson(res, 200, JSON.stringify({ tamanho: n, sha256: h.digest('hex') })));
  return true;
}

test('d) 30 MB em /api/arquivo chegam com o mesmo sha256; memória não cresce mais de 60 MB com a empresa lendo devagar', async () => {
  const c = await cenario({ comportamentos: { alfa: lendoDevagar } });
  try {
    const total = 30 * MB, tamanho = 64 * 1024;
    const hc = crypto.createHash('sha256');
    const gerador = async function* () {
      for (let i = 0; i < total / tamanho; i++) {
        const b = crypto.randomBytes(tamanho);
        hc.update(b);
        yield b;
      }
    };
    const base = process.memoryUsage().rss;
    let pico = base;
    const medidor = setInterval(() => { pico = Math.max(pico, process.memoryUsage().rss); }, 10);
    let r;
    try {
      r = await pedir(c.pub, {
        host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
        cabecalhos: { 'Content-Length': String(total) }, corpoStream: Readable.from(gerador()),
      });
    } finally { clearInterval(medidor); }
    assert.equal(r.status, 200);
    const j = JSON.parse(r.corpo);
    assert.equal(j.tamanho, total);
    assert.equal(j.sha256, hc.digest('hex'));
    assert.ok(pico - base < 60 * MB, 'memória cresceu ' + Math.round((pico - base) / MB) + ' MB');
  } finally { await c.fechar(); }
});

test('e) Content-Length grande demais → 413 sem abrir; em pedaços além do limite → 413', async () => {
  const c = await cenario();
  try {
    const r1 = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/login', corpo: Buffer.alloc(100000, 0x61),
    });
    assert.equal(r1.status, 413);
    assert.equal(JSON.parse(r1.corpo).erro, 'grande');
    assert.equal(c.abriu.alfa, undefined);

    const pedacos = Readable.from((async function* () { for (let i = 0; i < 5; i++) yield Buffer.alloc(16 * 1024, 0x62); })());
    const r2 = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/login',
      cabecalhos: { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' }, corpoStream: pedacos,
    });
    assert.equal(r2.status, 413);
    assert.equal(JSON.parse(r2.corpo).erro, 'grande');
  } finally { await c.fechar(); }
});

test('f) corpo parado → 408', async () => {
  const c = await cenario({ tempos: { corpoParado: 300 } });
  try {
    const texto = await cru(c.pub,
      'POST /api/arquivo HTTP/1.1\r\nHost: alfa.exemplo.com\r\nContent-Length: 1000\r\n\r\n0123456789');
    assert.match(texto, /^HTTP\/1\.1 408 /);
    assert.match(texto, /\{"erro":"parado"\}/);
  } finally { await c.fechar(); }
});

test('g) empresa responde 401 sem ler o corpo: o cliente recebe o 401', async () => {
  const nega = (req, res) => {
    if (req.url !== '/nega') return false;
    respostaJson(res, 401, '{"erro":"senha"}');
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: nega } });
  try {
    const r = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/nega', corpo: Buffer.alloc(MB, 0x78),
    });
    assert.equal(r.status, 401);
    assert.equal(r.completo, true);
    assert.equal(JSON.parse(r.corpo).erro, 'senha');
  } finally { await c.fechar(); }
});

test('h) porta fechada → 503 e o pedido não chega; empresa que corta depois de receber → 502 e recebe uma vez; resposta cortada → erro para o cliente', async () => {
  const fechada = await portaFechada();
  const c1 = await cenario({ abrir: async () => ({ porta: fechada, token: TOKENS.alfa }) });
  try {
    const r = await pedir(c1.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 503);
    assert.equal(r.cabecalhos['retry-after'], '5');
    assert.equal(JSON.parse(r.corpo).erro, 'empresa_indisponivel');
  } finally { await c1.fechar(); }

  const corta = (req, res) => {
    if (req.url !== '/corta') return false;
    lerCorpo(req).then(() => req.socket.destroy());
    return true;
  };
  const cortaNoMeio = (req, res) => {
    if (req.url !== '/corte') return false;
    res.writeHead(200, { 'Content-Length': 1000 });
    res.write('x'.repeat(100));
    setTimeout(() => req.socket.destroy(), 50);
    return true;
  };
  const c2 = await cenario({ comportamentos: { alfa: (req, res, hits) => corta(req, res, hits) || cortaNoMeio(req, res, hits) } });
  try {
    const r2 = await pedir(c2.pub, { host: 'alfa.exemplo.com', caminho: '/corta' });
    assert.equal(r2.status, 502);
    assert.equal(JSON.parse(r2.corpo).erro, 'empresa_indisponivel');
    assert.equal(c2.emp.alfa.hits.n, 1, 'a empresa recebeu o pedido mais de uma vez');

    const r3 = await pedir(c2.pub, { host: 'alfa.exemplo.com', caminho: '/corte' });
    assert.equal(r3.completo, false, 'resposta cortada apareceu como completa');
  } finally { await c2.fechar(); }
});

test('i) empresa que não responde → 504', async () => {
  const segura = (req, res) => {
    if (req.url !== '/demora') return false;
    lerCorpo(req);
    return true;
  };
  const c = await cenario({ tempos: { respostaParada: 300 }, comportamentos: { alfa: segura } });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/demora' });
    assert.equal(r.status, 504);
    assert.equal(JSON.parse(r.corpo).erro, 'demorou');
  } finally { await c.fechar(); }
});

test('j) 60 senhas erradas entre alfa e beta travam o endereço nas duas; outro endereço e a sessão passam; a trava vale depois de reiniciar', async () => {
  const c = await cenario({ comportamentos: { alfa: negaLogin, beta: negaLogin } });
  try {
    const ip = IP(1);
    for (let i = 0; i < 60; i++) {
      const r = await login(c, i % 2 ? 'alfa' : 'beta', ip);
      assert.equal(r.status, 401, 'tentativa ' + (i + 1));
    }
    const a = await login(c, 'alfa', ip), b = await login(c, 'beta', ip);
    assert.equal(a.status, 429);
    assert.equal(b.status, 429);
    assert.equal(JSON.parse(a.corpo).erro, 'tentativas');
    assert.equal((await login(c, 'alfa', IP(2))).status, 401);
    const s = await pedir(c.pub, {
      host: 'alfa.exemplo.com', caminho: '/api/dados', cabecalhos: { 'X-Real-IP': ip, Cookie: 'kl_sessao=abc' },
    });
    assert.equal(s.status, 200);
    await c.reiniciar();
    assert.equal((await login(c, 'beta', ip)).status, 429);
  } finally { await c.fechar(); }
});

test('k) 200 logins ao mesmo tempo com a empresa segurando a resposta: no máximo 60 chegam', async () => {
  const segurados = [];
  const segura = (req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/login') return false;
    lerCorpo(req).then(() => segurados.push(res));
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: segura } });
  try {
    let recusados = 0;
    const promessas = [];
    for (let i = 0; i < 200; i++) {
      promessas.push(login(c, 'alfa', IP(3)).then((r) => { if (r.status === 429) recusados++; return r; }));
    }
    const espera = Date.now();
    while (!(recusados === 140 && segurados.length === 60)) {
      if (Date.now() - espera > 10000) break;
      await new Promise((ok) => setTimeout(ok, 10));
    }
    assert.equal(c.emp.alfa.hits.n, 60, 'empresa recebeu mais de 60 logins');
    assert.equal(recusados, 140);
    for (const res of segurados) respostaJson(res, 401, '{"erro":"senha"}');
    const todas = await Promise.all(promessas);
    assert.equal(todas.filter((r) => r.status === 401).length, 60);
    assert.equal(todas.filter((r) => r.status === 429).length, 140);
  } finally { await c.fechar(); }
});

test('l) a mesma chave errada 100 vezes não trava', async () => {
  const c = await cenario({ comportamentos: { alfa: exigeChave } });
  try {
    for (let i = 0; i < 100; i++) {
      const r = await chave(c, 'alfa', IP(4), 'chave-errada-0001');
      assert.equal(r.status, 401, 'pedido ' + (i + 1));
    }
  } finally { await c.fechar(); }
});

test('l) 60 chaves erradas diferentes travam o endereço; a 61ª é 429', async () => {
  const c = await cenario({ comportamentos: { alfa: exigeChave } });
  try {
    for (let i = 0; i < 60; i++) {
      assert.equal((await chave(c, 'alfa', IP(5), 'chave-errada-' + i)).status, 401, 'chave ' + i);
    }
    const r = await chave(c, 'alfa', IP(5), 'chave-errada-60');
    assert.equal(r.status, 429);
    assert.equal(JSON.parse(r.corpo).erro, 'tentativas');
  } finally { await c.fechar(); }
});

test('l) chave que já funcionou continua passando com o endereço travado', async () => {
  const c = await cenario({ comportamentos: { alfa: exigeChave } });
  try {
    const ip = IP(6);
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200);
    for (let i = 0; i < 60; i++) {
      assert.equal((await chave(c, 'alfa', ip, 'chave-errada-' + i)).status, 401);
    }
    assert.equal((await chave(c, 'alfa', ip, 'chave-errada-60')).status, 429);
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200);
  } finally { await c.fechar(); }
});

test('m) nenhuma chave nem senha no arquivo de travas', async () => {
  const c = await cenario({ comportamentos: { alfa: (req, res) => negaLogin(req, res) || exigeChave(req, res) } });
  try {
    const ip = IP(8);
    for (let i = 0; i < 60; i++) {
      await login(c, 'alfa', ip, 'senha-muito-secreta-0099');
      await chave(c, 'alfa', ip, 'chave-muito-secreta-' + i);
    }
    await c.porteiro.encerrar();
    const texto = fs.readFileSync(c.arq, 'utf8');
    assert.ok(texto.includes('"login"'), 'a trava de senha deveria estar no arquivo');
    assert.ok(!texto.includes('senha-muito-secreta'), 'senha no arquivo de travas');
    assert.ok(!texto.includes('chave-muito-secreta'), 'chave no arquivo de travas');
  } finally { await c.fechar(); }
});

test('n) interno: /saude e /tls-permitido, nunca para a internet', async () => {
  const c = await cenario();
  try {
    const saude = await pedir(c.int, { host: 'alfa.exemplo.com', caminho: '/saude' });
    assert.equal(saude.status, 200);
    assert.equal(JSON.parse(saude.corpo).ok, true);
    assert.equal((await pedir(c.int, { host: 'x', caminho: '/tls-permitido?domain=alfa.exemplo.com' })).status, 200);
    assert.equal((await pedir(c.int, { host: 'x', caminho: '/tls-permitido?domain=painel.exemplo.com' })).status, 200);
    assert.equal((await pedir(c.int, { host: 'x', caminho: '/tls-permitido?domain=desconhecida.exemplo.com' })).status, 404);
    assert.equal((await pedir(c.int, { host: 'x', caminho: '/outra-coisa' })).status, 404);
    assert.equal((await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/saude' })).status, 404);
  } finally { await c.fechar(); }
});

test('o) upgrade e CONNECT são fechados, sem 101 nem 200', async () => {
  const c = await cenario();
  try {
    const up = await cru(c.pub, 'GET /api/x HTTP/1.1\r\nHost: alfa.exemplo.com\r\nUpgrade: websocket\r\n'
      + 'Connection: Upgrade\r\nSec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==\r\nSec-WebSocket-Version: 13\r\n\r\n');
    assert.ok(!up.includes(' 101 '), 'upgrade aceito');
    const con = await cru(c.pub, 'CONNECT alfa.exemplo.com:443 HTTP/1.1\r\nHost: alfa.exemplo.com:443\r\n\r\n');
    assert.ok(!con.includes(' 200 '), 'CONNECT aceito');
  } finally { await c.fechar(); }
});

test('p) url //beta.exemplo.com/api/login com Host alfa vai para alfa e conta como login', async () => {
  const c = await cenario({ comportamentos: { alfa: negaLogin, beta: negaLogin } });
  try {
    const ip = IP(7);
    for (let i = 0; i < 60; i++) {
      const r = await pedir(c.pub, {
        host: 'alfa.exemplo.com', metodo: 'POST', caminho: '//beta.exemplo.com/api/login',
        cabecalhos: { 'X-Real-IP': ip, 'Content-Type': 'application/json' }, corpo: '{}',
      });
      assert.equal(r.status, 401, 'tentativa ' + (i + 1));
    }
    assert.equal(c.emp.beta.hits.n, 0, 'o pedido foi para beta');
    assert.equal((await login(c, 'beta', ip)).status, 429);
  } finally { await c.fechar(); }
});

// quantos timers do Node estão ativos agora (o do próprio teste, já disparado, não conta)
const contaTimers = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;

test('c8b) pedido com corpo que a porta fechada recusa não deixa timer vivo depois da resposta 503', async () => {
  const fechada = await portaFechada();
  const c = await cenario({ abrir: async () => ({ porta: fechada, token: TOKENS.alfa }) });
  try {
    const antes = contaTimers();
    const r = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/op',
      cabecalhos: { 'Content-Type': 'application/json' }, corpo: JSON.stringify({ x: 'y'.repeat(20000) }),
    });
    assert.equal(r.status, 503);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(contaTimers(), antes, 'ficou um timer vivo depois do 503 (corpo de tamanho fixo)');
    // o mesmo com o corpo em pedaços (chunked): a entrada termina depois da resposta própria do porteiro
    const pedacos = Readable.from((async function* () { for (let i = 0; i < 4; i++) yield Buffer.alloc(4096, 0x79); })());
    const r2 = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/op',
      cabecalhos: { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/octet-stream' }, corpoStream: pedacos,
    });
    assert.equal(r2.status, 503);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(contaTimers(), antes, 'ficou um timer vivo depois do 503 (corpo em pedaços)');
  } finally { await c.fechar(); }
});

test('c8b) o tempo de resposta é de parada: resposta que anda devagar chega inteira; resposta que para é cortada', async () => {
  const devagar = (req, res) => {
    if (req.url !== '/devagar') return false;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    let n = 0;
    const t = setInterval(() => {
      n++;
      res.write('pedaco' + n + '\n');
      if (n === 10) { clearInterval(t); res.end(); }
    }, 100);
    req.socket.on('close', () => clearInterval(t));
    return true;
  };
  const para = (req, res) => {
    if (req.url !== '/para') return false;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.write('inicio');
    return true;
  };
  const c = await cenario({ tempos: { respostaParada: 300 }, comportamentos: { alfa: (req, res, h) => devagar(req, res, h) || para(req, res, h) } });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/devagar' });
    assert.equal(r.completo, true, 'resposta que andava devagar foi cortada');
    assert.match(r.corpo, /pedaco10/);
    const p = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/para' });
    assert.equal(p.completo, false, 'resposta parada apareceu como completa');
  } finally { await c.fechar(); }
});

test('c8b) 413 com corpo em pedaços não deixa timer vivo depois da resposta do porteiro', async () => {
  const c = await cenario();
  try {
    const antes = contaTimers();
    const pedacos = Readable.from((async function* () { for (let i = 0; i < 5; i++) yield Buffer.alloc(16 * 1024, 0x62); })());
    const r = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/login',
      cabecalhos: { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/json' }, corpoStream: pedacos,
    });
    assert.equal(r.status, 413);
    await new Promise((ok) => setTimeout(ok, 200));
    assert.equal(contaTimers(), antes, 'ficou um timer vivo depois do 413');
  } finally { await c.fechar(); }
});

// ---------- rodada de correção 1 (contrato c10) ----------
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
const T30 = { timeout: 30000 };
const semConexaoFechada = (r) => assert.notEqual(String(r.cabecalhos.connection || '').toLowerCase(), 'close', 'veio Connection: close');

// empresa que trava sozinha: 401 nas 10 primeiras chaves erradas, 429 depois
function travaSozinha() {
  let erradas = 0;
  return (req, res) => {
    if (req.headers['x-chave'] === CHAVE_OK) return false;
    erradas++;
    if (erradas <= 10) respostaJson(res, 401, '{"erro":"chave"}');
    else respostaJson(res, 429, '{"erro":"bloqueada"}');
    return true;
  };
}
// 401 de chave (chave errada) ou de senha (login sem chave errada)
const chaveOuSenha = (req, res) => exigeChave(req, res) || negaLogin(req, res);
// responde 401 para qualquer pedido de /api/arquivo, sem ler o corpo
const sai401 = (req, res) => {
  if (!req.url.startsWith('/api/arquivo')) return false;
  respostaJson(res, 401, '{"erro":"senha"}');
  return true;
};

test('1) (R) chave errada com a empresa já bloqueada conta como errada: 60 chegam, a 61ª é 429 do porteiro', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: travaSozinha() } });
  try {
    for (let i = 0; i < 60; i++) {
      const r = await chave(c, 'alfa', IP(20), 'chave-errada-' + i);
      assert.equal(r.status, i < 10 ? 401 : 429, 'chave ' + i);
    }
    assert.equal(c.emp.alfa.hits.n, 60);
    const r = await chave(c, 'alfa', IP(20), 'chave-errada-60');
    assert.equal(r.status, 429);
    assert.equal(JSON.parse(r.corpo).erro, 'tentativas');
    assert.equal(c.emp.alfa.hits.n, 60, 'a 61ª chave chegou à empresa');
  } finally { await c.fechar(); }
});

test('2) (R) x-chave só conta em /api/, /blob/ e /arquivo/: login com x-chave chega à empresa com o endereço travado', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: chaveOuSenha } });
  try {
    const ip = IP(21);
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200);
    for (let i = 0; i < 60; i++) {
      assert.equal((await chave(c, 'alfa', ip, 'chave-errada-' + i)).status, 401, 'chave ' + i);
    }
    assert.equal((await chave(c, 'alfa', ip, 'chave-errada-60')).status, 429);
    const corpo = JSON.stringify({ usuario: 'usuario-teste', senha: 'senha-errada-0001' });
    const comChaveErrada = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/login', corpo,
      cabecalhos: { 'X-Real-IP': ip, 'X-Chave': 'chave-errada-60', 'Content-Type': 'application/json' },
    });
    assert.equal(comChaveErrada.status, 401, 'o login não chegou à empresa');
    assert.equal(JSON.parse(comChaveErrada.corpo).erro, 'chave');
    // senha errada com a chave certa: a chave que já funcionou não sai da lista
    const comChaveCerta = await pedir(c.pub, {
      host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/login', corpo,
      cabecalhos: { 'X-Real-IP': ip, 'X-Chave': CHAVE_OK, 'Content-Type': 'application/json' },
    });
    assert.equal(comChaveCerta.status, 401);
    assert.equal(JSON.parse(comChaveCerta.corpo).erro, 'senha');
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200, 'a chave que funcionou saiu da lista');
  } finally { await c.fechar(); }
});

test('3) (R) chave que funcionou num endereço passa no outro já travado; a mesma chave em outra empresa não passa', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: exigeChave } });
  try {
    assert.equal((await chave(c, 'alfa', IP(22), CHAVE_OK)).status, 200);
    for (let i = 0; i < 60; i++) {
      assert.equal((await chave(c, 'alfa', IP(23), 'chave-errada-' + i)).status, 401, 'chave ' + i);
    }
    assert.equal((await chave(c, 'alfa', IP(23), 'chave-errada-60')).status, 429);
    assert.equal((await chave(c, 'alfa', IP(23), CHAVE_OK)).status, 200, 'a chave que funcionou em outro endereço não passou');
    assert.equal((await chave(c, 'beta', IP(23), CHAVE_OK)).status, 429, 'a chave da alfa passou na beta');
    assert.equal(c.emp.beta.hits.n, 0, 'a chave da alfa chegou à beta');
  } finally { await c.fechar(); }
});

test('4) (R) 413 com Content-Length de 30 MB em /api/foto, 20 vezes, sem Connection: close', T30, async () => {
  const c = await cenario();
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    for (let i = 0; i < 20; i++) {
      const r = await pedir(c.pub, { host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/foto', corpo: Buffer.alloc(30 * MB, 0x61), agente });
      assert.equal(r.status, 413, 'pedido ' + (i + 1));
      assert.equal(r.completo, true, 'pedido ' + (i + 1) + ' cortado');
      semConexaoFechada(r);
    }
  } finally { agente.destroy(); await c.fechar(); }
});

test('4) (R) 413 com 30 MB em pedaços (chunked) em /api/foto, 8 vezes, sem Connection: close', T30, async () => {
  const c = await cenario();
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    // o cliente HTTP do Node para de mandar o corpo depois que a resposta termina (medido: o porteiro segue lendo),
    // então cada volta espera o corte de 1 s
    for (let i = 0; i < 8; i++) {
      const pedacos = Readable.from((async function* () { for (let k = 0; k < 30; k++) yield Buffer.alloc(MB, 0x62); })());
      const r = await pedir(c.pub, {
        host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/foto', agente,
        cabecalhos: { 'Transfer-Encoding': 'chunked', 'Content-Type': 'application/octet-stream' }, corpoStream: pedacos,
      });
      assert.equal(r.status, 413, 'pedido ' + (i + 1));
      assert.equal(r.completo, true, 'pedido ' + (i + 1) + ' cortado');
      semConexaoFechada(r);
    }
  } finally { agente.destroy(); await c.fechar(); }
});

test('4) (R) empresa que dá 401 sem ler um corpo de 30 MB: o cliente recebe o 401, 20 vezes', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: sai401 } });
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    for (let i = 0; i < 20; i++) {
      const r = await pedir(c.pub, {
        host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/arquivo?nome=dado.bin', corpo: Buffer.alloc(30 * MB, 0x63), agente,
      });
      assert.equal(r.status, 401, 'pedido ' + (i + 1));
      assert.equal(r.completo, true, 'pedido ' + (i + 1) + ' cortado');
      assert.equal(JSON.parse(r.corpo).erro, 'senha');
      semConexaoFechada(r);
    }
  } finally { agente.destroy(); await c.fechar(); }
});

test('4) (R) POST de 5 MB a endereço desconhecido: 404 inteiro, 20 vezes, sem Connection: close', T30, async () => {
  const c = await cenario();
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    for (let i = 0; i < 20; i++) {
      const r = await pedir(c.pub, { host: 'ninguem.exemplo.com', metodo: 'POST', caminho: '/qualquer', corpo: Buffer.alloc(5 * MB, 0x64), agente });
      assert.equal(r.status, 404, 'pedido ' + (i + 1));
      assert.equal(r.completo, true, 'pedido ' + (i + 1) + ' cortado');
      semConexaoFechada(r);
    }
  } finally { agente.destroy(); await c.fechar(); }
});

test('5) (R) empresa que para de ler: corpo de 30 MB parado na empresa → 504 demorou depois de empresaParada', T30, async () => {
  const parada = (req, res) => {
    if (!req.url.startsWith('/api/arquivo')) return false;
    req.pause();
    return true;
  };
  const c = await cenario({ tempos: { empresaParada: 300 }, comportamentos: { alfa: parada } });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', metodo: 'POST', caminho: '/api/arquivo?nome=dado.bin', corpo: Buffer.alloc(30 * MB, 0x65) });
    assert.equal(r.status, 504);
    assert.equal(JSON.parse(r.corpo).erro, 'demorou');
  } finally { await c.fechar(); }
});

test('6) (R) lixo cru no socket → 400 e conexão fechada; lixo depois de um arquivo que anda devagar não põe 400 no meio', T30, async () => {
  const devagar = (req, res) => {
    if (!req.url.startsWith('/api/devagar')) return false;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.write('inicio-do-arquivo\n');
    let n = 0;
    const t = setInterval(() => {
      n++;
      res.write('pedaco' + n + '\n');
      if (n === 10) { clearInterval(t); res.end(); }
    }, 100);
    req.socket.on('close', () => clearInterval(t));
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: devagar } });
  try {
    const lixo = await cru(c.pub, 'LIXO SEM SENTIDO\r\n\r\n');
    assert.match(lixo, /^HTTP\/1\.1 400/);
    const dados = await new Promise((ok) => {
      const s = net.connect(c.pub, '127.0.0.1');
      let texto = '';
      const t = setTimeout(() => s.destroy(), 6000);
      s.on('data', (x) => { texto += x.toString('latin1'); });
      s.on('error', () => {});
      s.on('connect', () => {
        s.write('GET /api/devagar HTTP/1.1\r\nHost: alfa.exemplo.com\r\n\r\n');
        setTimeout(() => s.write('LIXO SEM SENTIDO\r\n\r\n'), 150);
      });
      s.on('close', () => { clearTimeout(t); ok(texto); });
    });
    const i = dados.indexOf('inicio-do-arquivo');
    assert.ok(i >= 0, 'o arquivo não começou');
    assert.ok(!dados.slice(i).includes('400 Bad Request'), 'um 400 caiu no meio da resposta');
  } finally { await c.fechar(); }
});

test('7) (R) empresa que demora a abrir: 503 com erro empresa_indisponivel; abrir que termina depois é ignorado', T30, async () => {
  let c = null;
  const lenta = async (e) => {
    await espera(500);
    return { porta: c.emp[e.slug].porta, token: TOKENS[e.slug] };
  };
  c = await cenario({ tempos: { abrir: 200 }, abrir: lenta });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.corpo).erro, 'empresa_indisponivel');
    assert.equal(c.emp.alfa.hits.n, 0, 'a empresa foi chamada depois do prazo de abrir');
    await espera(700);
  } finally { await c.fechar(); }
});

test('8) encerrar() devolve promessa que resolve com os dois servidores fechados; keep-alive do público é 150 s', T30, async () => {
  const c = await cenario();
  try {
    assert.equal(c.porteiro.publico.keepAliveTimeout, 150000);
    await c.porteiro.encerrar();
    assert.equal(c.porteiro.publico.listening, false);
    assert.equal(c.porteiro.interno.listening, false);
  } finally {
    c.porteiro.publico.close();
    c.porteiro.interno.close();
    for (const s of Object.values(c.emp)) { s.srv.closeAllConnections(); s.srv.close(); }
  }
});

test('8) pedido sem X-Real-IP válido avisa uma vez por partida', T30, async () => {
  const avisos = [];
  const c = await cenario({ avisar: (t) => avisos.push(t) });
  try {
    for (let i = 0; i < 3; i++) {
      assert.equal((await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' })).status, 200);
    }
    assert.deepEqual(avisos.filter((t) => t.includes('X-Real-IP')),
      ['Pedido sem X-Real-IP: confira o Caddy. Sem ele, todos contam como o mesmo endereço.']);
  } finally { await c.fechar(); }
});

test('8) ligação por socketPath: o pedido chega pelo arquivo .sock; arquivo inexistente → 503', T30, async () => {
  const pasta = temp('sock');
  const sock = path.join(pasta, 'alfa.sock');
  const srv = http.createServer((req, res) => respostaJson(res, 200, '{"via":"socket"}'));
  await new Promise((ok) => srv.listen(sock, ok));
  const c = await cenario({
    abrir: async (e) => (e.slug === 'alfa'
      ? { socketPath: sock, token: TOKENS.alfa }
      : { socketPath: path.join(pasta, 'nao-existe.sock'), token: TOKENS.beta }),
  });
  try {
    const ok1 = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(ok1.status, 200);
    assert.equal(JSON.parse(ok1.corpo).via, 'socket');
    assert.equal((await pedir(c.pub, { host: 'beta.exemplo.com', caminho: '/api/x' })).status, 503);
  } finally {
    await c.fechar();
    srv.closeAllConnections();
    srv.close();
  }
});

test('8) cliente que desiste no login: o pedido à empresa é destruído; 60 desistências não travam o login', T30, async () => {
  const fechou = { n: 0 };
  const desiste = (req, res) => {
    if (!req.url.endsWith('/api/login') || !req.headers['x-desiste']) return false;
    req.on('close', () => { fechou.n++; });
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: desiste } });
  try {
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => {
        const q = http.request({
          host: '127.0.0.1', port: c.pub, method: 'POST', path: '/api/login', agent: false,
          headers: { host: 'alfa.exemplo.com', 'x-real-ip': IP(24), 'content-type': 'application/json', 'content-length': 1000, 'x-desiste': 'sim' },
        });
        q.on('error', () => {});
        q.on('response', () => {});
        q.write('{"usuario":');
        setTimeout(() => { q.destroy(); ok(); }, 30);
      });
    }
    await espera(300);
    assert.equal(fechou.n, 60, 'o pedido à empresa não foi destruído');
    const l = await login(c, 'alfa', IP(24), 'senha-errada-0001');
    assert.equal(l.status, 200, 'o login travou depois das desistências: ' + l.status);
  } finally { await c.fechar(); }
});

test('8) x-klistocch-* na resposta da empresa não chega ao cliente', T30, async () => {
  const vaza = (req, res) => {
    if (!req.url.startsWith('/vaza')) return false;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Klistocch-Teste': 'vazou' });
    res.end('ok');
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: vaza } });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/vaza' });
    assert.equal(r.status, 200);
    assert.equal(r.cabecalhos['x-klistocch-teste'], undefined);
  } finally { await c.fechar(); }
});

// ---------- rodada de correção 2 (contrato c11) ----------
test('encerrar com telas abertas: resposta em andamento chega inteira com Connection: close; promessa em menos de 2 s', T30, async () => {
  const segura = (req, res) => {
    if (!req.url.startsWith('/segura')) return false;
    setTimeout(() => respostaJson(res, 200, '{"ok":true}'), 300);
    return true;
  };
  const c = await cenario({ comportamentos: { alfa: segura } });
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  try {
    const pendente = pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/segura', agente });
    await espera(100);
    const t0 = Date.now();
    const fim = c.porteiro.encerrar();
    const r = await pendente;
    assert.equal(r.status, 200);
    assert.equal(r.completo, true, 'a resposta foi cortada');
    assert.equal(String(r.cabecalhos.connection || '').toLowerCase(), 'close', 'a resposta não veio com Connection: close');
    await fim;
    assert.ok(Date.now() - t0 < 2000, 'encerrar levou ' + (Date.now() - t0) + ' ms');
  } finally { agente.destroy(); await c.fechar(); }
});

test('encerrar com empresa que nunca responde: a promessa resolve no prazo tempos.encerrar', T30, async () => {
  const nunca = (req, res) => req.url.startsWith('/nunca');
  const c = await cenario({ tempos: { encerrar: 300 }, comportamentos: { alfa: nunca } });
  try {
    const pendente = pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/nunca' }).catch(() => null);
    await espera(100);
    const t0 = Date.now();
    await c.porteiro.encerrar();
    assert.ok(Date.now() - t0 < 2000, 'encerrar levou ' + (Date.now() - t0) + ' ms');
    await pendente;
  } finally { await c.fechar(); }
});

test('encerrar: o erro de login já contado está no travas.json quando a promessa resolve', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: negaLogin } });
  try {
    assert.equal((await login(c, 'alfa', IP(25))).status, 401);
    await c.porteiro.encerrar();
    const texto = fs.readFileSync(c.arq, 'utf8');
    assert.ok(texto.includes('"login"'), 'o erro de login não foi gravado');
  } finally { await c.fechar(); }
});

test('funcionaram por empresa: 600 chaves certas na beta não tiram a da alfa', T30, async () => {
  const c = await cenario({ comportamentos: { alfa: exigeChave } });
  try {
    const ip = IP(26);
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200);
    for (let i = 0; i < 600; i++) {
      assert.equal((await chave(c, 'beta', ip, 'chave-beta-' + i)).status, 200, 'beta ' + i);
    }
    for (let i = 0; i < 60; i++) {
      assert.equal((await chave(c, 'alfa', ip, 'chave-errada-' + i)).status, 401, 'chave ' + i);
    }
    assert.equal((await chave(c, 'alfa', ip, 'chave-errada-60')).status, 429);
    assert.equal((await chave(c, 'alfa', ip, CHAVE_OK)).status, 200, 'a chave da alfa saiu da lista');
  } finally { await c.fechar(); }
});

// c4b: fim() do destino, manutenção e teto de recebimento
async function esperarAte(fn, ms) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > (ms || 3000)) return false;
    await espera(10);
  }
  return true;
}

test('c4b) destino.fim é chamado uma vez quando a resposta termina', T30, async () => {
  const fins = [];
  let c = null;
  const abrir = (e) => ({ porta: c.emp[e.slug].porta, token: TOKENS[e.slug], fim: () => fins.push(e.slug) });
  c = await cenario({ abrir });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 200);
    assert.ok(await esperarAte(() => fins.length >= 1), 'fim não foi chamado');
    await espera(100);
    assert.deepEqual(fins, ['alfa'], 'fim chamado mais de uma vez');
  } finally { await c.fechar(); }
});

test('c4b) destino.fim é chamado uma vez quando o cliente desiste com a empresa segurando a resposta', T30, async () => {
  const fins = [];
  let c = null;
  const abrir = (e) => ({ porta: c.emp[e.slug].porta, token: TOKENS[e.slug], fim: () => fins.push(e.slug) });
  c = await cenario({ abrir, comportamentos: { alfa: () => true } });
  try {
    const q = http.request({ host: '127.0.0.1', port: c.pub, method: 'GET', path: '/api/x', agent: false, headers: { host: 'alfa.exemplo.com' } });
    q.on('error', () => {});
    q.on('response', () => {});
    q.end();
    assert.ok(await esperarAte(() => c.emp.alfa.hits.n === 1), 'a empresa não recebeu o pedido');
    q.destroy();
    assert.ok(await esperarAte(() => fins.length >= 1), 'fim não foi chamado depois da desistência');
    await espera(100);
    assert.deepEqual(fins, ['alfa'], 'fim chamado mais de uma vez');
  } finally { await c.fechar(); }
});

test('c4b) destino.fim é chamado uma vez quando a ligação à empresa falha (porta fechada)', T30, async () => {
  const fins = [];
  const fechada = await portaFechada();
  const c = await cenario({ abrir: () => ({ porta: fechada, token: TOKENS.alfa, fim: () => fins.push('alfa') }) });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 503);
    assert.ok(await esperarAte(() => fins.length >= 1), 'fim não foi chamado depois do erro');
    await espera(100);
    assert.deepEqual(fins, ['alfa'], 'fim chamado mais de uma vez');
  } finally { await c.fechar(); }
});

test('c4b) abrir que termina depois do prazo: 503 e, quando termina, o fim dele é chamado; a empresa não é chamada', T30, async () => {
  const fins = [];
  let c = null;
  const lenta = async (e) => {
    await espera(500);
    return { porta: c.emp[e.slug].porta, token: TOKENS[e.slug], fim: () => fins.push(e.slug) };
  };
  c = await cenario({ tempos: { abrir: 200 }, abrir: lenta });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.corpo).erro, 'empresa_indisponivel');
    assert.ok(await esperarAte(() => fins.length >= 1, 2000), 'o fim da abertura tardia não foi chamado');
    await espera(100);
    assert.deepEqual(fins, ['alfa'], 'fim chamado mais de uma vez');
    assert.equal(c.emp.alfa.hits.n, 0, 'a empresa foi chamada depois do prazo de abrir');
  } finally { await c.fechar(); }
});

test('c4b) cliente desiste enquanto a abertura ainda corre: o fim da abertura é chamado uma vez; a empresa não é chamada', T30, async () => {
  const fins = [];
  let c = null;
  const lenta = async (e) => {
    await espera(400);
    return { porta: c.emp[e.slug].porta, token: TOKENS[e.slug], fim: () => fins.push(e.slug) };
  };
  c = await cenario({ abrir: lenta });
  try {
    const q = http.request({ host: '127.0.0.1', port: c.pub, method: 'GET', path: '/api/x', agent: false, headers: { host: 'alfa.exemplo.com' } });
    q.on('error', () => {});
    q.on('response', () => {});
    q.end();
    await espera(100);
    q.destroy();
    assert.ok(await esperarAte(() => fins.length >= 1, 2000), 'o fim da abertura não foi chamado');
    await espera(100);
    assert.deepEqual(fins, ['alfa'], 'fim chamado mais de uma vez');
    assert.equal(c.emp.alfa.hits.n, 0, 'a empresa foi chamada depois da desistência');
  } finally { await c.fechar(); }
});

test('c4b) empresa em manutenção: 503 com Retry-After 60 e a mensagem de manutenção; a empresa não é chamada', T30, async () => {
  const c = await cenario({ abrir: () => { const e = new Error('Empresa em manutenção.'); e.codigo = 'manutencao'; return Promise.reject(e); } });
  try {
    const r = await pedir(c.pub, { host: 'alfa.exemplo.com', caminho: '/api/x' });
    assert.equal(r.status, 503);
    assert.equal(r.cabecalhos['retry-after'], '60');
    assert.deepEqual(JSON.parse(r.corpo), {
      erro: 'manutencao', mensagem: 'O sistema desta empresa está em manutenção. Já fomos avisados. Tente de novo em alguns minutos.',
    });
    assert.equal(c.emp.alfa.hits.n, 0);
  } finally { await c.fechar(); }
});

test('c4b) teto de 512 MB: dois envios de 400 MB (chunked) ao mesmo tempo → o segundo é 503 ocupado; ao cair o primeiro, passa', T30, async () => {
  const c = await cenario();
  let primeiro = null;
  try {
    primeiro = http.request({
      host: '127.0.0.1', port: c.pub, method: 'POST', path: '/api/arquivo', agent: false,
      headers: { host: 'alfa.exemplo.com', 'transfer-encoding': 'chunked', 'x-real-ip': IP(27) },
    });
    primeiro.on('error', () => {});
    primeiro.on('response', () => {});
    primeiro.flushHeaders();
    primeiro.write('x');
    await espera(150);
    const r2 = await pedir(c.pub, {
      host: 'beta.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
      cabecalhos: { 'transfer-encoding': 'chunked', 'x-real-ip': IP(28) },
    });
    assert.equal(r2.status, 503, 'o segundo envio passou do teto: ' + r2.status);
    assert.equal(r2.cabecalhos['retry-after'], '5');
    assert.equal(JSON.parse(r2.corpo).erro, 'ocupado');
    assert.equal(c.emp.beta.hits.n, 0, 'a empresa foi aberta antes de passar pelo teto');
    primeiro.destroy();
    let r3 = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 3000) {
      r3 = await pedir(c.pub, {
        host: 'beta.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
        cabecalhos: { 'transfer-encoding': 'chunked', 'x-real-ip': IP(28) },
      });
      if (r3.status === 200) break;
      await espera(20);
    }
    assert.equal(r3.status, 200, 'a reserva não voltou depois de o primeiro cair: ' + r3.status);
  } finally {
    if (primeiro) primeiro.destroy();
    await c.fechar();
  }
});

test('c4b) maxRecebendo de 1000 bytes: 600 reservados; outro de 600 → 503 ocupado; de 300 passa; ao terminar o de 600, outro de 600 passa', T30, async () => {
  // a empresa alfa lê o corpo e não responde: só a devolução no fim do corpo libera os 600 bytes
  const c = await cenario({ maxRecebendo: 1000, comportamentos: { alfa: (req) => { req.resume(); return true; } } });
  let primeiro = null;
  try {
    primeiro = http.request({
      host: '127.0.0.1', port: c.pub, method: 'POST', path: '/api/arquivo', agent: false,
      headers: { host: 'alfa.exemplo.com', 'content-length': 600, 'x-real-ip': IP(29) },
    });
    primeiro.on('error', () => {});
    primeiro.on('response', () => {});
    primeiro.write('x'.repeat(100));
    await espera(150);
    const r2 = await pedir(c.pub, {
      host: 'beta.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
      cabecalhos: { 'content-length': 600, 'x-real-ip': IP(30) }, corpo: 'y'.repeat(600),
    });
    assert.equal(r2.status, 503);
    assert.equal(JSON.parse(r2.corpo).erro, 'ocupado');
    const r3 = await pedir(c.pub, {
      host: 'beta.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
      cabecalhos: { 'content-length': 300, 'x-real-ip': IP(30) }, corpo: 'z'.repeat(300),
    });
    assert.equal(r3.status, 200, 'o de 300 com 600 reservados (900 de 1000) devia passar: ' + r3.status);
    primeiro.end('x'.repeat(500));
    await espera(200);
    const r4 = await pedir(c.pub, {
      host: 'beta.exemplo.com', metodo: 'POST', caminho: '/api/arquivo',
      cabecalhos: { 'content-length': 600, 'x-real-ip': IP(30) }, corpo: 'w'.repeat(600),
    });
    assert.equal(r4.status, 200, 'a reserva do de 600 não voltou depois do fim do corpo: ' + r4.status);
  } finally {
    if (primeiro) primeiro.destroy();
    await c.fechar();
  }
});

// ---- avisos de fora (opção avisos do porteiro) ----
const CAMINHOS_AVISO = ['/webhooks/asaas', '/webhooks/focus', '/webhooks/whatsapp'];
// avisos falsos: o que o porteiro pede (ehAviso, deveGuardar, esperarFila, guardar) e o que ele recebeu
function avisosFalsos(o) {
  const guardados = [];
  return {
    guardados,
    ehAviso: (m, c) => m === 'POST' && CAMINHOS_AVISO.includes(c),
    deveGuardar: () => (o.deveGuardar === undefined ? true : o.deveGuardar),
    guardar: (id, aviso) => {
      if (o.guardar) return o.guardar(id, aviso);
      guardados.push({ id, caminho: aviso.caminho, corpo: aviso.corpo, cabecalhos: aviso.cabecalhos, ip: aviso.ip });
      return 'guardado';
    },
  };
}
// alfa e beta falsas, como cenario(), com o avisos dado; abriu conta as aberturas de cada empresa
async function cenarioAvisos(avisos, opc) {
  const o = opc || {};
  const pasta = temp('avi');
  const arq = path.join(pasta, 'travas.json');
  const registro = criarRegistro(path.join(pasta, 'cadastro'), { dominio: DOM, avisar: () => {} });
  registro.adicionar({ slug: 'alfa', nome: 'Alfa' });
  registro.adicionar({ slug: 'beta', nome: 'Beta' });
  const emp = {};
  for (const slug of ['alfa', 'beta']) emp[slug] = await empresaFalsa(slug);
  const abriu = { alfa: 0, beta: 0 };
  const tentativas = criarTentativas({ arq, avisar: () => {} });
  const abrir = async (e) => {
    abriu[e.slug] += 1;
    if (o.atrasoAbrir) await espera(o.atrasoAbrir);
    return { porta: emp[e.slug].porta, token: TOKENS[e.slug] };
  };
  const porteiro = criarPorteiro({
    registro, tentativas, abrir, avisos, avisar: o.avisar || (() => {}), tempos: o.tempos, maxRecebendo: o.maxRecebendo,
    maxAvisos: o.maxAvisos,
  });
  const pub = await ouvir(porteiro.publico);
  await ouvir(porteiro.interno);
  const fechar = async () => {
    const fechou = porteiro.encerrar();
    porteiro.publico.closeAllConnections();
    porteiro.interno.closeAllConnections();
    await fechou;
    for (const s of Object.values(emp)) { s.srv.closeAllConnections(); s.srv.close(); }
  };
  return { emp, abriu, pub, fechar };
}
const CORPO_ASAAS = JSON.stringify({ event: 'PAYMENT_RECEIVED', payment: { id: 'pag-inventado-0001' } });
const postAviso = (c, slug, caminho, corpo, cab) => pedir(c.pub, {
  host: slug + '.' + DOM, metodo: 'POST', caminho, corpo,
  cabecalhos: Object.assign({ 'X-Real-IP': IP(40), 'Content-Type': 'application/json' }, cab || {}),
});

test('avisos) aviso de Asaas com empresa fechada: guarda com corpo e cabeçalhos, responde 200 e não abre a empresa', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS, { 'asaas-access-token': 'token-inventado-0001' });
    assert.equal(r.status, 200);
    assert.deepStrictEqual(JSON.parse(r.corpo), { ok: true });
    assert.equal(avisos.guardados.length, 1);
    const g = avisos.guardados[0];
    assert.equal(g.caminho, '/webhooks/asaas');
    assert.equal(g.corpo.toString('utf8'), CORPO_ASAAS);
    assert.equal(g.cabecalhos['asaas-access-token'], 'token-inventado-0001');
    assert.equal(g.ip, IP(40));
    assert.equal(c.abriu.alfa, 0, 'o aviso não pode abrir a empresa');
    assert.equal(c.emp.alfa.hits.n, 0, 'a empresa não recebeu o aviso pelo porteiro');
  } finally {
    await c.fechar();
  }
});

test('avisos) deveGuardar falso: o aviso segue direto para a empresa aberta', T30, async () => {
  const avisos = avisosFalsos({ deveGuardar: false });
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'beta', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.corpo).empresa, 'beta');
    assert.equal(avisos.guardados.length, 0);
    assert.equal(c.abriu.beta, 1);
  } finally {
    await c.fechar();
  }
});

test('avisos) GET em /webhooks/whatsapp segue direto, mesmo com a empresa fechada', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos);
  try {
    const r = await pedir(c.pub, { host: 'alfa.' + DOM, caminho: '/webhooks/whatsapp', cabecalhos: { 'X-Real-IP': IP(41) } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.corpo).empresa, 'alfa');
    assert.equal(avisos.guardados.length, 0);
    assert.equal(c.abriu.alfa, 1);
  } finally {
    await c.fechar();
  }
});

test('avisos) corpo de 300 KB no Asaas → 413, em Content-Length e em pedaços; nada guardado nem aberto', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos);
  try {
    const grande = 'x'.repeat(300 * 1024);
    const r1 = await postAviso(c, 'alfa', '/webhooks/asaas', grande);
    assert.equal(r1.status, 413);
    const r2 = await pedir(c.pub, {
      host: 'alfa.' + DOM, metodo: 'POST', caminho: '/webhooks/asaas', cabecalhos: { 'X-Real-IP': IP(42) },
      corpoStream: Readable.from([Buffer.alloc(100 * 1024, 120), Buffer.alloc(100 * 1024, 120), Buffer.alloc(100 * 1024, 120), Buffer.alloc(100 * 1024, 120)]),
    });
    assert.equal(r2.status, 413);
    assert.equal(avisos.guardados.length, 0);
    assert.equal(c.abriu.alfa, 0);
  } finally {
    await c.fechar();
  }
});

test('avisos) fila cheia → 503 ocupado com Retry-After 60; nada aberto', T30, async () => {
  const avisos = avisosFalsos({ guardar: () => 'cheio' });
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 503);
    assert.equal(r.cabecalhos['retry-after'], '60');
    assert.deepStrictEqual(JSON.parse(r.corpo), { erro: 'ocupado', mensagem: 'Tente de novo em instantes.' });
    assert.equal(c.abriu.alfa, 0);
  } finally {
    await c.fechar();
  }
});

test('avisos) exceção ao guardar → 503 e o aviso de erro não leva o corpo', T30, async () => {
  const msgs = [];
  const avisos = avisosFalsos({ guardar: () => { throw new Error('falha inventada'); } });
  const c = await cenarioAvisos(avisos, { avisar: (t) => msgs.push(t) });
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 503);
    assert.equal(JSON.parse(r.corpo).erro, 'ocupado');
    assert.ok(msgs.some((t) => t.includes('Aviso não guardado')), 'o erro devia ir a avisar: ' + JSON.stringify(msgs));
    assert.ok(msgs.every((t) => !t.includes('pag-inventado-0001')), 'o corpo não pode aparecer no aviso');
  } finally {
    await c.fechar();
  }
});

test('avisos) o porteiro pergunta a deveGuardar a empresa, o caminho e o endereço de quem mandou; falso segue direto', T30, async () => {
  const perguntas = [];
  const avisos = avisosFalsos({});
  avisos.deveGuardar = (id, caminho, ip) => { perguntas.push([id, caminho, ip]); return false; };
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.corpo).empresa, 'alfa');
    assert.equal(perguntas.length, 1);
    assert.equal(typeof perguntas[0][0], 'string');
    assert.equal(perguntas[0][1], '/webhooks/asaas');
    assert.equal(perguntas[0][2], IP(40));
    assert.equal(avisos.guardados.length, 0);
    assert.equal(c.abriu.alfa, 1);
  } finally {
    await c.fechar();
  }
});

test('avisos) reserva do teto volta depois de guardar: dois avisos de 600 bytes com teto de 1000 passam em sequência', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { maxAvisos: 1000 });
  try {
    const r1 = await postAviso(c, 'alfa', '/webhooks/asaas', 'a'.repeat(600));
    assert.equal(r1.status, 200);
    const r2 = await postAviso(c, 'beta', '/webhooks/asaas', 'b'.repeat(600));
    assert.equal(r2.status, 200, 'a reserva do primeiro não voltou: ' + r2.status);
    assert.equal(avisos.guardados.length, 2);
  } finally {
    await c.fechar();
  }
});

test('avisos) corpo parado no aviso → 408 e nada guardado', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { tempos: { corpoParado: 300 } });
  try {
    const resposta = await new Promise((ok, falha) => {
      const req = http.request({
        host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/asaas', agent: false,
        headers: { host: 'alfa.' + DOM, 'content-length': 100, 'x-real-ip': IP(43) },
      }, (res) => {
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => ok({ status: res.statusCode, corpo: Buffer.concat(partes).toString('utf8') }));
        res.on('error', () => {});
      });
      req.on('error', falha);
      req.write('x'.repeat(10));
    });
    assert.equal(resposta.status, 408);
    assert.equal(JSON.parse(resposta.corpo).erro, 'parado');
    assert.equal(avisos.guardados.length, 0);
  } finally {
    await c.fechar();
  }
});

test('avisos) teto próprio: aviso lento que enche o teto de avisos não impede POST de outra empresa', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { maxAvisos: 100, tempos: { corpoAviso: 5000 } });
  let lento = null;
  try {
    lento = http.request({
      host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/asaas', agent: false,
      headers: { host: 'alfa.' + DOM, 'content-length': 100, 'x-real-ip': IP(50) },
    });
    lento.on('error', () => {});
    lento.write('x'.repeat(10));
    await espera(100);
    const aviso = await postAviso(c, 'beta', '/webhooks/asaas', 'b'.repeat(100), { 'X-Real-IP': IP(51) });
    assert.equal(aviso.status, 503, 'o teto de avisos cheio devia dar 503, deu ' + aviso.status);
    assert.equal(aviso.cabecalhos['retry-after'], '5');
    const op = await pedir(c.pub, {
      host: 'beta.' + DOM, metodo: 'POST', caminho: '/api/op', corpo: '{}',
      cabecalhos: { 'X-Real-IP': IP(52), 'Content-Type': 'application/json' },
    });
    assert.equal(op.status, 200, 'o POST de outra empresa travou: ' + op.status);
    assert.equal(JSON.parse(op.corpo).empresa, 'beta');
    assert.equal(avisos.guardados.length, 0);
  } finally {
    if (lento) lento.destroy();
    await c.fechar();
  }
});

test('avisos) corpo de aviso que vai pingando passa de corpoAviso → 408, e a reserva volta', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { maxAvisos: 150, tempos: { corpoAviso: 300, corpoParado: 60000 } });
  try {
    let bate = null;
    const resposta = await new Promise((ok) => {
      const req = http.request({
        host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/asaas', agent: false,
        headers: { host: 'alfa.' + DOM, 'content-length': 100, 'x-real-ip': IP(53) },
      }, (res) => {
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => { clearInterval(bate); ok({ status: res.statusCode, corpo: Buffer.concat(partes).toString('utf8') }); });
        res.on('error', () => {});
      });
      req.on('error', () => {});
      bate = setInterval(() => { if (!req.destroyed) req.write('x'); }, 50);
      req.on('close', () => clearInterval(bate));
    });
    assert.equal(resposta.status, 408);
    assert.equal(JSON.parse(resposta.corpo).erro, 'parado');
    const r2 = await postAviso(c, 'beta', '/webhooks/asaas', 'b'.repeat(100), { 'X-Real-IP': IP(54) });
    assert.equal(r2.status, 200, 'a reserva do aviso parado não voltou: ' + r2.status);
    assert.equal(avisos.guardados.length, 1);
  } finally {
    await c.fechar();
  }
});

// esperarFila (avisos.js): endereço marcado por recusa com fila da origem não vazia não passa na frente da fila
test('avisos) esperarFila: endereço marcado com fila da origem não vazia → 503 com Retry-After 60, sem abrir a empresa', T30, async () => {
  const perguntas = [];
  const avisos = avisosFalsos({ deveGuardar: false });
  avisos.esperarFila = (id, caminho, ip) => { perguntas.push([id, caminho, ip]); return true; };
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 503);
    assert.equal(r.cabecalhos['retry-after'], '60');
    assert.equal(perguntas.length, 1);
    assert.equal(perguntas[0][1], '/webhooks/asaas');
    assert.equal(perguntas[0][2], IP(40));
    assert.equal(c.abriu.alfa, 0);
    assert.equal(avisos.guardados.length, 0);
  } finally {
    await c.fechar();
  }
});

test('avisos) esperarFila falso: o aviso segue direto para a empresa', T30, async () => {
  const avisos = avisosFalsos({ deveGuardar: false });
  avisos.esperarFila = () => false;
  const c = await cenarioAvisos(avisos);
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.corpo).empresa, 'alfa');
    assert.equal(c.abriu.alfa, 1);
  } finally {
    await c.fechar();
  }
});

// porteiro depois de abrir: se o pedido já foi respondido (408 pelo corpoAviso), não responde de novo
test('avisos) abertura que demora mais que corpoAviso → uma resposta só (408), sem "Erro inesperado" no aviso', T30, async () => {
  const msgs = [];
  const avisos = avisosFalsos({ deveGuardar: false });
  const c = await cenarioAvisos(avisos, { avisar: (t) => msgs.push(t), atrasoAbrir: 300, tempos: { corpoAviso: 100, abrir: 200 } });
  try {
    const r = await postAviso(c, 'alfa', '/webhooks/asaas', CORPO_ASAAS);
    assert.equal(r.status, 408);
    await espera(400);
    assert.ok(msgs.every((t) => !t.includes('Erro inesperado')), 'aviso de erro: ' + JSON.stringify(msgs));
    assert.equal(c.emp.alfa.hits.n, 0);
  } finally {
    await c.fechar();
  }
});

// teto por origem (maxAvisos) e reserva que cresce com os bytes que chegam
test('avisos) teto por origem: 40 whatsapp que declaram 1 MB e mandam 10 bytes não impedem asaas nem outro whatsapp', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { tempos: { corpoAviso: 20000 } });
  const lentos = [];
  try {
    for (let i = 0; i < 40; i++) {
      const req = http.request({
        host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/whatsapp', agent: false,
        headers: { host: 'alfa.' + DOM, 'content-length': 1024 * 1024, 'x-real-ip': IP(60 + i) },
      });
      req.on('error', () => {});
      req.write('x'.repeat(10));
      lentos.push(req);
    }
    await espera(200);
    const zap = await postAviso(c, 'beta', '/webhooks/whatsapp', 'z'.repeat(100), { 'X-Real-IP': IP(120) });
    assert.equal(zap.status, 200, 'o teto do whatsapp travou o próprio whatsapp: ' + zap.status);
    const asaas = await postAviso(c, 'beta', '/webhooks/asaas', CORPO_ASAAS, { 'X-Real-IP': IP(121) });
    assert.equal(asaas.status, 200, 'o teto do whatsapp travou o asaas: ' + asaas.status);
    assert.equal(avisos.guardados.length, 2);
  } finally {
    for (const r of lentos) r.destroy();
    await c.fechar();
  }
});

test('avisos) whatsapp cheio de verdade (teto de 1000 bytes): 503 com Retry-After 5 no meio do corpo; asaas passa; ao soltar, a reserva volta', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { maxAvisos: 1000 });
  let lento = null;
  try {
    lento = http.request({
      host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/whatsapp', agent: false,
      headers: { host: 'alfa.' + DOM, 'content-length': 5000, 'x-real-ip': IP(70) },
    });
    lento.on('error', () => {});
    lento.write('x'.repeat(900));
    await espera(100);
    const cheio = await postAviso(c, 'beta', '/webhooks/whatsapp', 'w'.repeat(200), { 'X-Real-IP': IP(71) });
    assert.equal(cheio.status, 503);
    assert.equal(cheio.cabecalhos['retry-after'], '5');
    const asaas = await postAviso(c, 'beta', '/webhooks/asaas', CORPO_ASAAS, { 'X-Real-IP': IP(72) });
    assert.equal(asaas.status, 200);
    lento.destroy();
    await espera(150);
    const cabe = await postAviso(c, 'beta', '/webhooks/whatsapp', 'w'.repeat(1000), { 'X-Real-IP': IP(73) });
    assert.equal(cabe.status, 200, 'a reserva do aviso parado não voltou: ' + cabe.status);
    assert.equal(avisos.guardados.length, 2);
  } finally {
    if (lento) lento.destroy();
    await c.fechar();
  }
});

test('avisos) limite por endereço: 8 MB por endereço e origem; o byte a mais desse endereço → 503; outro endereço e outra origem passam; ao soltar, volta', T30, async () => {
  const avisos = avisosFalsos({});
  const c = await cenarioAvisos(avisos, { tempos: { corpoAviso: 20000 } });
  const UM_MB = 1024 * 1024;
  const lentos = [];
  const escritas = [];
  try {
    for (let i = 0; i < 8; i++) {
      const req = http.request({
        host: '127.0.0.1', port: c.pub, method: 'POST', path: '/webhooks/whatsapp', agent: false,
        headers: { host: 'alfa.' + DOM, 'content-length': UM_MB, 'x-real-ip': IP(80) },
      });
      req.on('error', () => {});
      // 1 byte a menos que o declarado: o corpo fica aberto e a reserva segue (com 1 MB completo o corpo acabaria)
      escritas.push(new Promise((ok) => req.write(Buffer.alloc(UM_MB - 1, 120), ok)));
      lentos.push(req);
    }
    await Promise.all(escritas); // os 8 MB saíram do cliente
    await espera(300); // e o porteiro teve tempo de lê-los
    const a_mais = await postAviso(c, 'beta', '/webhooks/whatsapp', 'n'.repeat(10), { 'X-Real-IP': IP(80) });
    assert.equal(a_mais.status, 503);
    assert.equal(a_mais.cabecalhos['retry-after'], '5');
    const outro = await postAviso(c, 'beta', '/webhooks/whatsapp', 'o'.repeat(10), { 'X-Real-IP': IP(81) });
    assert.equal(outro.status, 200);
    const asaas = await postAviso(c, 'beta', '/webhooks/asaas', CORPO_ASAAS, { 'X-Real-IP': IP(80) });
    assert.equal(asaas.status, 200);
    for (const r of lentos) r.destroy();
    await espera(300);
    const volta = await postAviso(c, 'beta', '/webhooks/whatsapp', 'v'.repeat(UM_MB), { 'X-Real-IP': IP(80) });
    assert.equal(volta.status, 200, 'a reserva do endereço não voltou: ' + volta.status);
  } finally {
    for (const r of lentos) r.destroy();
    await c.fechar();
  }
});
