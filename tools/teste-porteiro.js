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
    c.porteiro = criarPorteiro({ registro, tentativas, abrir, avisar: opc.avisar || (() => {}), tempos: opc.tempos });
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
