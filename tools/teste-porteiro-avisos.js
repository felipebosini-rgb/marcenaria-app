'use strict';
// Avisos guardados do porteiro (nuvem/porteiro/avisos.js). As empresas são falsas: um servidor HTTP num socket de
// verdade, numa pasta temporária. Uso: node tools/teste-porteiro-avisos.js (três vezes seguidas, tem de passar
// nas três). Só nomes inventados: exemplo.com e empresas alfa, beta e gama. Ao fim, fecha os servidores e apaga as pastas, mesmo
// quando um teste falha.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'avisos.js'));

const ALFA = 'a1a1a1a1a1a1a1a1';
const BETA = 'b2b2b2b2b2b2b2b2';
const GAMA = 'c3c3c3c3c3c3c3c3';
const TEMPOS = {
  prazo: 2000, esperas: [20, 40], validade: 60000, guardaNaoEntregue: 30 * 24 * 3600 * 1000, limpezaDia: 3600000,
  encerrar: 500,
};
const RE_NOME_AVISO = /^\d{15}-\d{6}-[0-9a-f]{32}\.av$/;

const servidores = [];
const pastas = [];
after(() => {
  for (const s of servidores) { s.close(); s.closeAllConnections(); }
  for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
});

function novaPasta() {
  const p = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'av-')));
  pastas.push(p);
  return p;
}

function pausa(ms) { return new Promise((ok) => setTimeout(ok, ms)); }

async function esperarQue(cond, ms) {
  const limite = Date.now() + (ms || 5000);
  while (!cond()) {
    if (Date.now() > limite) throw new Error('prazo de espera esgotado');
    await pausa(10);
  }
}

function sha(b) { return crypto.createHash('sha256').update(b).digest('hex'); }

// status por número da entrega: sequencia(503, 200) → 503 na primeira, 200 nas seguintes
function sequencia(...codigos) {
  return (n) => (n <= codigos.length ? codigos[n - 1] : codigos[codigos.length - 1]);
}

// chave falsa da empresa (32 bytes, nova a cada chamada, como o cofre devolve)
function chaveFalsa(id) {
  return Buffer.from(crypto.createHash('sha256').update('chave-falsa|' + id).digest());
}

function registroFalso(empresas) {
  return {
    porId: (id) => (empresas.has(id) ? { id, estado: empresas.get(id).estado } : null),
    chaveDe: (id) => {
      if (!empresas.has(id)) throw new Error('Empresa não encontrada.');
      return chaveFalsa(id);
    },
  };
}

// processos falsos: abrir() conta, espera o portão (se houver) e devolve o socket da empresa
function processosFalsos(empresas, contagem) {
  return {
    aberta: (id) => empresas.has(id) && empresas.get(id).aberta,
    abrir: async (emp) => {
      const e = emp && empresas.get(emp.id);
      if (!e) throw new Error('Empresa encerrada ou inexistente.');
      contagem.chamadas += 1;
      contagem.abrindo += 1;
      contagem.maxAbrindo = Math.max(contagem.maxAbrindo, contagem.abrindo);
      try {
        if (e.portao) await e.portao;
        if (e.recusas > 0) { e.recusas -= 1; throw new Error('abertura recusada'); }
      } finally {
        contagem.abrindo -= 1;
      }
      e.abriuN += 1;
      return { socketPath: e.sock, token: e.token, fim: () => { e.fimN += 1; } };
    },
  };
}

// empresa de mentira: servidor HTTP no socket da pasta dela. status(n) diz a resposta da n-ésima entrega.
async function criarEmpresa(raiz, nome, id, opcoes) {
  const o = opcoes || {};
  const e = {
    id, nome, estado: 'ativa', aberta: !!o.aberta, token: crypto.randomBytes(16).toString('hex'),
    sock: path.join(raiz, nome + '.sock'), status: o.status || (() => 200), atraso: o.atraso || 0,
    recebidos: [], emVoo: 0, maxVoo: 0, abriuN: 0, fimN: 0, recusas: o.recusas || 0, portao: null, soltar: null,
  };
  e.servidor = http.createServer((req, res) => {
    if (o.semLer) { res.writeHead(401); res.end("recusado"); return; }
    const partes = [];
    e.emVoo += 1;
    e.maxVoo = Math.max(e.maxVoo, e.emVoo);
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const tokenOk = req.headers['x-klistocch-porteiro'] === e.token;
      e.recebidos.push({
        caminho: req.url, metodo: req.method, cabecalhos: req.headers, corpo: Buffer.concat(partes), tokenOk,
      });
      const st = tokenOk ? e.status(e.recebidos.length) : 403;
      setTimeout(() => { res.writeHead(st); res.end(); e.emVoo -= 1; }, e.atraso);
    });
  });
  await new Promise((ok) => e.servidor.listen(e.sock, ok));
  servidores.push(e.servidor);
  return e;
}

function portao(e) {
  e.portao = new Promise((ok) => { e.soltar = ok; });
}

function montar(pasta, empresas, extra) {
  const x = extra || {};
  const contagem = x.contagem || { chamadas: 0, abrindo: 0, maxAbrindo: 0 };
  return criar({
    pasta,
    registro: registroFalso(empresas),
    processos: processosFalsos(empresas, contagem),
    avisar: x.avisar || (() => {}),
    tempos: Object.assign({}, TEMPOS, x.tempos || {}),
    limites: Object.assign({}, x.limites || {}),
    agora: x.agora,
  });
}

function aviso(texto, ip) {
  return {
    caminho: '/webhooks/asaas',
    cabecalhos: { 'asaas-access-token': 'token-falso-' + texto, 'content-type': 'application/json' },
    corpo: Buffer.from('{"texto":"' + texto + '"}', 'utf8'),
    ip: ip || '198.51.100.7',
  };
}

function avisosNaFila(pasta, id, origem) {
  const dir = path.join(pasta, id, origem || 'asaas');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith('.av'));
}

test('fechada: guarda, entrega o corpo igual e os cabeçalhos certos, apaga; pasta 0700; deveGuardar', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA);
  const empresas = new Map([[ALFA, alfa]]);
  const pasta = path.join(raiz, 'avisos');
  const av = montar(pasta, empresas);
  av.iniciar();
  try {
    assert.strictEqual(av.ehAviso('POST', '/webhooks/asaas'), true);
    assert.strictEqual(av.ehAviso('POST', '/webhooks/focus'), true);
    assert.strictEqual(av.ehAviso('POST', '/webhooks/whatsapp'), true);
    assert.strictEqual(av.ehAviso('GET', '/webhooks/whatsapp'), false);
    assert.strictEqual(av.ehAviso('POST', '/api/login'), false);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '198.51.100.7'), true);
    const a = aviso('pago-alfa-1');
    assert.strictEqual(av.guardar(ALFA, a), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 1);
    const r = alfa.recebidos[0];
    assert.strictEqual(sha(r.corpo), sha(a.corpo));
    assert.strictEqual(r.caminho, '/webhooks/asaas');
    assert.strictEqual(r.metodo, 'POST');
    assert.strictEqual(r.tokenOk, true);
    assert.strictEqual(r.cabecalhos['asaas-access-token'], a.cabecalhos['asaas-access-token']);
    assert.strictEqual(r.cabecalhos['content-type'], 'application/json');
    assert.strictEqual(r.cabecalhos['x-real-ip'], '198.51.100.7');
    assert.strictEqual(r.cabecalhos['x-forwarded-proto'], 'https');
    assert.strictEqual(r.cabecalhos['content-length'], String(a.corpo.length));
    assert.strictEqual(r.cabecalhos.outro, undefined);
    await esperarQue(() => avisosNaFila(pasta, ALFA).length === 0 && av.situacao().avisos === 0);
    assert.strictEqual(alfa.abriuN, 1);
    assert.strictEqual(alfa.fimN, 1);
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(pasta, ALFA, 'asaas')).mode & 0o777, 0o700);
    alfa.aberta = true;
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '198.51.100.7'), false);
  } finally {
    await av.encerrar();
  }
});

test('repetido na fila não entra de novo; sem sucesso, tenta de novo depois da espera', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: sequencia(503, 200) });
  const pasta = path.join(raiz, 'avisos');
  const av = montar(pasta, new Map([[ALFA, alfa]]));
  av.iniciar();
  try {
    const a = aviso('repetido-1');
    assert.strictEqual(av.guardar(ALFA, a), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 1);
    const nomes = avisosNaFila(pasta, ALFA);
    assert.strictEqual(nomes.length, 1);
    assert.match(nomes[0], RE_NOME_AVISO);
    assert.strictEqual(av.guardar(ALFA, aviso('repetido-1')), 'repetido');
    await esperarQue(() => alfa.recebidos.length === 2 && avisosNaFila(pasta, ALFA).length === 0);
    await pausa(150);
    assert.strictEqual(alfa.recebidos.length, 2);
    assert.strictEqual(sha(alfa.recebidos[1].corpo), sha(a.corpo));
    assert.strictEqual(alfa.abriuN, 2);
    assert.strictEqual(alfa.fimN, 2);
  } finally {
    await av.encerrar();
  }
});

test('ordem mantida com cinco avisos, uma entrega por vez por empresa', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { atraso: 15 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]));
  av.iniciar();
  try {
    const avisos = [1, 2, 3, 4, 5].map((i) => aviso('ordem-' + i));
    for (const a of avisos) assert.strictEqual(av.guardar(ALFA, a), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 5 && av.situacao().avisos === 0);
    assert.deepStrictEqual(alfa.recebidos.map((r) => r.corpo.toString('utf8')),
      avisos.map((a) => a.corpo.toString('utf8')));
    assert.strictEqual(alfa.maxVoo, 1);
  } finally {
    await av.encerrar();
  }
});

test('408, 429 e 503 ficam e tentam de novo; abertura recusada também fica', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: sequencia(503, 408, 429, 200) });
  const gama = await criarEmpresa(raiz, 'gama', GAMA, { recusas: 1 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa], [GAMA, gama]]));
  av.iniciar();
  try {
    const a = aviso('retry-alfa');
    assert.strictEqual(av.guardar(ALFA, a), 'guardado');
    assert.strictEqual(av.guardar(GAMA, aviso('retry-gama')), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 4 && gama.recebidos.length === 1 && av.situacao().avisos === 0);
    for (const r of alfa.recebidos) assert.strictEqual(sha(r.corpo), sha(a.corpo));
    assert.strictEqual(alfa.abriuN, 4);
    assert.strictEqual(alfa.fimN, 4);
    assert.strictEqual(gama.abriuN, 1);
    assert.strictEqual(gama.fimN, 1);
  } finally {
    await av.encerrar();
  }
});

const DIA_TESTE = 24 * 3600 * 1000;

test('401 não apaga: vai para nao-entregues com aviso, e o endereço vai direto para a empresa pelo tempo da marca', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 401 });
  const pasta = path.join(raiz, 'avisos');
  const msgs = [];
  const av = montar(pasta, new Map([[ALFA, alfa]]), { avisar: (t) => msgs.push(t), tempos: { marcaRecusa: 400 } });
  av.iniciar();
  const ip = '203.0.113.9';
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('recusa-1', ip)), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(fs.readdirSync(path.join(pasta, 'nao-entregues', ALFA, 'asaas', 'recusados')).length, 1);
    assert.ok(msgs.includes('Aviso recusado pela empresa ' + ALFA + ' (/webhooks/asaas, status 401): guardado em ' +
      'nao-entregues. Se for do banco, confira pagamentos e estornos.'), 'texto da recusa: ' + JSON.stringify(msgs));
    assert.strictEqual(msgs.some((m) => m.includes(alfa.token)), false);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', ip), false);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '198.51.100.20'), true);
    await pausa(450);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', ip), true);
  } finally {
    await av.encerrar();
  }
});

test('uma entrega 2xx do mesmo endereço apaga a marca de recusa', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: (n) => (n === 1 ? 401 : 200) });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { tempos: { marcaRecusa: 60000 } });
  av.iniciar();
  const ip = '203.0.113.9';
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('marca-1', ip)), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', ip), false);
    assert.strictEqual(av.guardar(ALFA, aviso('marca-2', ip)), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 2 && av.situacao().avisos === 0);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', ip), true);
  } finally {
    await av.encerrar();
  }
});

test('a memória de marcas tem limite (limites.marcasRecusa): a mais antiga sai', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 401 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { limites: { marcasRecusa: 2 } });
  av.iniciar();
  try {
    for (const ip of ['192.0.2.1', '192.0.2.2', '192.0.2.3']) {
      assert.strictEqual(av.guardar(ALFA, aviso('limite-' + ip, ip)), 'guardado');
    }
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '192.0.2.3'), false);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '192.0.2.2'), false);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', '192.0.2.1'), true);
  } finally {
    await av.encerrar();
  }
});

test('cheio por quantidade: a partir de limites.avisos, não guarda mais', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const pasta = path.join(raiz, 'avisos');
  const av = montar(pasta, new Map([[ALFA, alfa]]), { tempos: { esperas: [600000] }, limites: { avisos: 3 } });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('cheio-1')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('cheio-2')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('cheio-3')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('cheio-4')), 'cheio');
    assert.strictEqual(av.guardar(ALFA, aviso('cheio-5')), 'cheio');
    assert.strictEqual(avisosNaFila(pasta, ALFA).length, 3);
  } finally {
    await av.encerrar();
  }
});

test('cheio por tamanho: a soma dos arquivos acima de limites.bytes não entra', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]),
    { tempos: { esperas: [600000] }, limites: { bytes: 5000 } });
  av.iniciar();
  try {
    const grande = (corpo) => ({ caminho: '/webhooks/whatsapp', cabecalhos: {}, corpo, ip: '198.51.100.7' });
    assert.strictEqual(av.guardar(ALFA, grande(crypto.randomBytes(2000))), 'guardado');
    assert.strictEqual(av.guardar(ALFA, grande(crypto.randomBytes(2000))), 'cheio');
    assert.ok(av.situacao().bytes <= 5000);
  } finally {
    await av.encerrar();
  }
});

test('porteiro religado: o módulo novo na mesma pasta entrega o que ficou, na ordem', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const empresas = new Map([[ALFA, alfa]]);
  const pasta = path.join(raiz, 'avisos');
  const av1 = montar(pasta, empresas, { tempos: { esperas: [600000] } });
  av1.iniciar();
  const b1 = aviso('religado-1');
  const b2 = aviso('religado-2');
  assert.strictEqual(av1.guardar(ALFA, b1), 'guardado');
  assert.strictEqual(av1.guardar(ALFA, b2), 'guardado');
  await esperarQue(() => alfa.recebidos.length >= 1);
  await av1.encerrar();
  alfa.status = () => 200;
  const av2 = montar(pasta, empresas);
  av2.iniciar();
  try {
    await esperarQue(() => avisosNaFila(pasta, ALFA).length === 0 && av2.situacao().avisos === 0);
    const ultimos = alfa.recebidos.slice(-2).map((r) => r.corpo.toString('utf8'));
    assert.deepStrictEqual(ultimos, [b1.corpo.toString('utf8'), b2.corpo.toString('utf8')]);
  } finally {
    await av2.encerrar();
  }
});

test('o arquivo no disco não tem corpo, token nem chave em texto; copiado para outra empresa não abre', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const beta = await criarEmpresa(raiz, 'beta', BETA);
  const empresas = new Map([[ALFA, alfa], [BETA, beta]]);
  const pasta = path.join(raiz, 'avisos');
  const av1 = montar(pasta, empresas, { tempos: { esperas: [600000] } });
  av1.iniciar();
  const marca = 'marca-secreta-' + crypto.randomBytes(8).toString('hex');
  const a = aviso(marca);
  assert.strictEqual(av1.guardar(ALFA, a), 'guardado');
  await esperarQue(() => alfa.recebidos.length >= 1);
  await av1.encerrar();
  const nome = avisosNaFila(pasta, ALFA)[0];
  const arq = path.join(pasta, ALFA, 'asaas', nome);
  const dado = fs.readFileSync(arq);
  assert.strictEqual(dado.includes(Buffer.from(marca, 'utf8')), false);
  assert.strictEqual(dado.includes(Buffer.from(a.corpo.toString('base64'), 'utf8')), false);
  assert.strictEqual(dado.includes(Buffer.from(alfa.token, 'utf8')), false);
  assert.strictEqual(dado.includes(Buffer.from(chaveFalsa(ALFA).toString('base64'), 'utf8')), false);
  assert.strictEqual(dado.includes(chaveFalsa(ALFA)), false);
  // copiado para a pasta da beta: não abre com a chave dela
  fs.mkdirSync(path.join(pasta, BETA, 'asaas'), { recursive: true, mode: 0o700 });
  fs.copyFileSync(arq, path.join(pasta, BETA, 'asaas', nome));
  alfa.status = () => 200;
  const msgs = [];
  const av2 = montar(pasta, empresas, { avisar: (t) => msgs.push(t) });
  av2.iniciar();
  try {
    await esperarQue(() => fs.existsSync(path.join(pasta, 'nao-entregues', BETA, 'asaas', nome))
      && avisosNaFila(pasta, ALFA).length === 0 && av2.situacao().avisos === 0);
    assert.strictEqual(beta.recebidos.length, 0);
    assert.ok(msgs.some((m) => m.includes('não abre') && m.includes(BETA)));
    assert.strictEqual(alfa.recebidos.length, 2);
    assert.strictEqual(alfa.recebidos[1].corpo.toString('utf8'), a.corpo.toString('utf8'));
  } finally {
    await av2.encerrar();
  }
});

test('aviso adulterado vai para nao-entregues; a fila segue com os outros', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const empresas = new Map([[ALFA, alfa]]);
  const pasta = path.join(raiz, 'avisos');
  const av1 = montar(pasta, empresas, { tempos: { esperas: [600000] } });
  av1.iniciar();
  assert.strictEqual(av1.guardar(ALFA, aviso('adulterado-1')), 'guardado');
  assert.strictEqual(av1.guardar(ALFA, aviso('adulterado-2')), 'guardado');
  await esperarQue(() => alfa.recebidos.length >= 1);
  await av1.encerrar();
  const nomes = avisosNaFila(pasta, ALFA).sort();
  const arq = path.join(pasta, ALFA, 'asaas', nomes[0]);
  const bytes = fs.readFileSync(arq);
  bytes[bytes.length - 1] ^= 0xff;
  fs.writeFileSync(arq, bytes);
  alfa.status = () => 200;
  const msgs = [];
  const av2 = montar(pasta, empresas, { avisar: (t) => msgs.push(t) });
  av2.iniciar();
  try {
    await esperarQue(() => avisosNaFila(pasta, ALFA).length === 0 && av2.situacao().avisos === 0);
    assert.ok(fs.existsSync(path.join(pasta, 'nao-entregues', ALFA, 'asaas', nomes[0])));
    assert.ok(msgs.some((m) => m.includes('não abre')));
    const ultimo = alfa.recebidos[alfa.recebidos.length - 1];
    assert.strictEqual(ultimo.corpo.toString('utf8'), '{"texto":"adulterado-2"}');
    assert.strictEqual(alfa.recebidos.length, 2);
  } finally {
    await av2.encerrar();
  }
});

test('aviso com mais de tempos.validade vai para nao-entregues; de lá, some depois de guardaNaoEntregue', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const pasta = path.join(raiz, 'avisos');
  const msgs = [];
  const av1 = montar(pasta, new Map([[ALFA, alfa]]),
    { avisar: (t) => msgs.push(t), tempos: { validade: 150, esperas: [100] } });
  av1.iniciar();
  assert.strictEqual(av1.guardar(ALFA, aviso('validade-1')), 'guardado');
  const nome = avisosNaFila(pasta, ALFA)[0];
  const naoEntregue = path.join(pasta, 'nao-entregues', ALFA, 'asaas', nome);
  try {
    await esperarQue(() => fs.existsSync(naoEntregue) && av1.situacao().avisos === 0);
    const n = alfa.recebidos.length;
    await pausa(250);
    assert.strictEqual(alfa.recebidos.length, n);
    assert.ok(msgs.some((m) => m.includes('prazo de entrega')));
  } finally {
    await av1.encerrar();
  }
  await pausa(20);
  const av2 = montar(pasta, new Map([[ALFA, alfa]]), { tempos: { guardaNaoEntregue: 1 } });
  av2.iniciar();
  try {
    await esperarQue(() => !fs.existsSync(naoEntregue));
  } finally {
    await av2.encerrar();
  }
});

test('empresa encerrada descarta a fila dela, com um aviso só', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA);
  alfa.estado = 'encerrada';
  const pasta = path.join(raiz, 'avisos');
  const msgs = [];
  const av = montar(pasta, new Map([[ALFA, alfa]]), { avisar: (t) => msgs.push(t) });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('encerrada-1')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('encerrada-2')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('encerrada-3')), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0 && avisosNaFila(pasta, ALFA).length === 0);
    assert.strictEqual(alfa.recebidos.length, 0);
    assert.strictEqual(alfa.abriuN, 0);
    assert.strictEqual(msgs.filter((m) => m.includes('encerrada')).length, 1);
  } finally {
    await av.encerrar();
  }
});

test('no máximo duas empresas entregando ao mesmo tempo', async () => {
  const raiz = novaPasta();
  const empresas = new Map();
  for (const [nome, id] of [['alfa', ALFA], ['beta', BETA], ['gama', GAMA]]) {
    const e = await criarEmpresa(raiz, nome, id);
    portao(e);
    empresas.set(id, e);
  }
  const contagem = { chamadas: 0, abrindo: 0, maxAbrindo: 0 };
  const av = montar(path.join(raiz, 'avisos'), empresas, { contagem });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('vaga-alfa')), 'guardado');
    assert.strictEqual(av.guardar(BETA, aviso('vaga-beta')), 'guardado');
    assert.strictEqual(av.guardar(GAMA, aviso('vaga-gama')), 'guardado');
    await esperarQue(() => contagem.chamadas === 2);
    await pausa(100);
    assert.strictEqual(contagem.chamadas, 2);
    empresas.get(ALFA).soltar();
    await esperarQue(() => contagem.chamadas === 3);
    empresas.get(BETA).soltar();
    empresas.get(GAMA).soltar();
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(contagem.maxAbrindo, 2);
    for (const id of [ALFA, BETA, GAMA]) assert.strictEqual(empresas.get(id).recebidos.length, 1);
  } finally {
    await av.encerrar();
  }
});

test('iniciar apaga o .tmp da fila e deixa o que não é aviso', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA);
  const pasta = path.join(raiz, 'avisos');
  const dir = path.join(pasta, ALFA, 'asaas');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, '000000000000001-000001-' + 'f'.repeat(32) + '.av.tmp'), 'pela metade');
  fs.writeFileSync(path.join(dir, 'leia-me.txt'), 'não é aviso');
  const av = montar(pasta, new Map([[ALFA, alfa]]));
  av.iniciar();
  try {
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['leia-me.txt']);
    assert.strictEqual(av.situacao().avisos, 0);
  } finally {
    await av.encerrar();
  }
});

test('cheio por endereço (limites.avisosPorIp): o mesmo endereço não guarda mais; outro endereço guarda', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { tempos: { esperas: [600000] }, limites: { avisosPorIp: 2 } });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('ip-1', '192.0.2.10')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('ip-2', '192.0.2.10')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('ip-3', '192.0.2.10')), 'cheio');
    assert.strictEqual(av.guardar(ALFA, aviso('ip-4', '192.0.2.11')), 'guardado');
  } finally {
    await av.encerrar();
  }
});

test('repetido: o mesmo corpo com outro token não é repetido; com outro host, é (o host não conta)', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 503 });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { tempos: { esperas: [600000] } });
  av.iniciar();
  const corpo = Buffer.from('{"texto":"token-trocado"}', 'utf8');
  const com = (token, host) => ({
    caminho: '/webhooks/asaas', cabecalhos: { 'asaas-access-token': token, host }, corpo, ip: '198.51.100.7',
  });
  try {
    assert.strictEqual(av.guardar(ALFA, com('certo', 'alfa.exemplo.com')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, com('errado', 'alfa.exemplo.com')), 'guardado');
    assert.strictEqual(av.guardar(ALFA, com('certo', 'outro.exemplo.com')), 'repetido');
  } finally {
    await av.encerrar();
  }
});

test('vencido que nunca foi tentado é tentado: com a empresa saudável, é entregue e não vai para nao-entregues', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 200 });
  const empresas = new Map([[ALFA, alfa]]);
  const pasta = path.join(raiz, 'avisos');
  const cinco = Date.now() - 5 * DIA_TESTE;
  const av1 = montar(pasta, empresas, { agora: () => cinco });
  av1.iniciar();
  assert.strictEqual(av1.guardar(ALFA, aviso('vencido-1')), 'guardado');
  await av1.encerrar(); // parado antes de tentar: o aviso fica no disco, com cinco dias e nunca tentado
  assert.strictEqual(alfa.recebidos.length, 0);
  const av2 = montar(pasta, empresas);
  av2.iniciar();
  try {
    await esperarQue(() => avisosNaFila(pasta, ALFA).length === 0 && av2.situacao().avisos === 0);
    assert.strictEqual(alfa.recebidos.length, 1);
    assert.strictEqual(alfa.recebidos[0].corpo.toString('utf8'), '{"texto":"vencido-1"}');
    assert.strictEqual(fs.existsSync(path.join(pasta, 'nao-entregues')), false);
  } finally {
    await av2.encerrar();
  }
});

test('filas por origem: um 5xx no whatsapp não segura o asaas da mesma empresa', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 200 });
  alfa.status = (n) => (alfa.recebidos[n - 1].caminho === '/webhooks/whatsapp' ? 503 : 200);
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { tempos: { esperas: [600000] } });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, { caminho: '/webhooks/whatsapp', cabecalhos: {}, corpo: Buffer.from('{"w":1}', 'utf8'), ip: '198.51.100.7' }), 'guardado');
    assert.strictEqual(av.guardar(ALFA, aviso('asaas-1')), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 2 && av.situacao().avisos === 1);
    assert.deepStrictEqual(av.situacao().empresas.map((x) => x.origem), ['whatsapp']);
  } finally {
    await av.encerrar();
  }
});

test('cada vez que a fila ganha a vaga entrega até 20 avisos e volta para o fim da espera', async () => {
  const raiz = novaPasta();
  const ordem = [];
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => { ordem.push('alfa'); return 200; } });
  const beta = await criarEmpresa(raiz, 'beta', BETA, { status: () => { ordem.push('beta'); return 200; } });
  const gama = await criarEmpresa(raiz, 'gama', GAMA, { status: () => { ordem.push('gama'); return 200; } });
  portao(beta); // a beta segura uma das duas vagas até ser solta
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa], [BETA, beta], [GAMA, gama]]));
  av.iniciar();
  try {
    for (let i = 1; i <= 25; i++) assert.strictEqual(av.guardar(ALFA, aviso('vaga-' + i)), 'guardado');
    assert.strictEqual(av.guardar(BETA, aviso('vaga-beta')), 'guardado');
    assert.strictEqual(av.guardar(GAMA, aviso('vaga-gama')), 'guardado');
    await esperarQue(() => ordem.includes('gama'));
    assert.strictEqual(ordem.slice(0, ordem.indexOf('gama')).filter((x) => x === 'alfa').length, 20);
    beta.soltar();
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(ordem.filter((x) => x === 'alfa').length, 25);
  } finally {
    await av.encerrar();
  }
});

test('pasta de fila que não se lê: avisa e segue com as outras empresas', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA);
  const beta = await criarEmpresa(raiz, 'beta', BETA, { status: () => 503 });
  const empresas = new Map([[ALFA, alfa], [BETA, beta]]);
  const pasta = path.join(raiz, 'avisos');
  const av1 = montar(pasta, empresas, { tempos: { esperas: [600000] } });
  av1.iniciar();
  assert.strictEqual(av1.guardar(BETA, aviso('leitura-beta')), 'guardado');
  await esperarQue(() => beta.recebidos.length === 1);
  await av1.encerrar();
  // a fila asaas da alfa vira um arquivo: não se lê como pasta
  fs.mkdirSync(path.join(pasta, ALFA), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(pasta, ALFA, 'asaas'), 'não é pasta');
  beta.status = () => 200;
  const msgs = [];
  const av2 = montar(pasta, empresas, { avisar: (t) => msgs.push(t) });
  av2.iniciar();
  try {
    await esperarQue(() => av2.situacao().avisos === 0);
    assert.ok(msgs.some((m) => m.includes('Não consegui ler a fila asaas da empresa ' + ALFA)), JSON.stringify(msgs));
    assert.strictEqual(beta.recebidos.length, 2);
  } finally {
    await av2.encerrar();
  }
});

test('empresa que responde 401 sem ler um corpo de 256 KB: é 401, não erro, 20 vezes seguidas', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { semLer: true });
  const pasta = path.join(raiz, 'avisos');
  const msgs = [];
  const av = montar(pasta, new Map([[ALFA, alfa]]), { avisar: (t) => msgs.push(t) });
  av.iniciar();
  try {
    for (let i = 1; i <= 20; i++) {
      const corpo = Buffer.from('{"n":' + i + ',"pad":"' + 'x'.repeat(256 * 1024) + '"}', 'utf8');
      const a = { caminho: '/webhooks/asaas', cabecalhos: { 'asaas-access-token': 'tok-' + i }, corpo, ip: '198.51.100.7' };
      assert.strictEqual(av.guardar(ALFA, a), 'guardado');
      await esperarQue(() => av.situacao().avisos === 0, 10000);
    }
    assert.strictEqual(fs.readdirSync(path.join(pasta, 'nao-entregues', ALFA, 'asaas', 'recusados')).length, 20);
    assert.strictEqual(msgs.filter((m) => m.includes('status 401')).length, 20, JSON.stringify(msgs.slice(0, 3)));
    assert.strictEqual(msgs.some((m) => m.includes('Erro ao entregar')), false);
  } finally {
    await av.encerrar();
  }
});

// recusados (4xx) têm teto por empresa e origem (só a pasta recusados conta); vencido e 'não abre' não têm teto
function wpp(texto, ip) {
  return { caminho: '/webhooks/whatsapp', cabecalhos: { 'content-type': 'application/json' },
    corpo: Buffer.from('{"texto":"' + texto + '"}', 'utf8'), ip: ip || '198.51.100.7' };
}

test('recusados do whatsapp até encher não apagam o recusado do asaas; cada origem tem o seu teto', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: () => 401 });
  const pasta = path.join(raiz, 'avisos');
  const msgs = [];
  const av = montar(pasta, new Map([[ALFA, alfa]]), { avisar: (t) => msgs.push(t), limites: { naoEntregues: 1 } });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, wpp('rec-wpp-1')), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(av.guardar(ALFA, wpp('rec-wpp-2')), 'guardado');
    await esperarQue(() => msgs.some((m) => m.includes('nao-entregues cheia, apagado')));
    const dirWpp = path.join(pasta, 'nao-entregues', ALFA, 'whatsapp', 'recusados');
    assert.strictEqual(fs.readdirSync(dirWpp).length, 1);
    assert.strictEqual(av.guardar(ALFA, aviso('rec-asaas-1')), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(fs.readdirSync(path.join(pasta, 'nao-entregues', ALFA, 'asaas', 'recusados')).length, 1);
    assert.strictEqual(fs.readdirSync(dirWpp).length, 1, 'o recusado do whatsapp foi apagado pelo asaas');
  } finally {
    await av.encerrar();
  }
});

test('vencido vai para nao-entregues/<empresa>/<origem>/ mesmo com a pasta de recusados cheia', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: sequencia(401, 503) });
  const pasta = path.join(raiz, 'avisos');
  const av = montar(pasta, new Map([[ALFA, alfa]]), { limites: { naoEntregues: 0 }, tempos: { validade: 150, esperas: [100] } });
  av.iniciar();
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('cheia-recusa')), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(av.guardar(ALFA, aviso('cheia-vencido')), 'guardado');
    const nome = avisosNaFila(pasta, ALFA)[0];
    await esperarQue(() => fs.existsSync(path.join(pasta, 'nao-entregues', ALFA, 'asaas', nome)), 5000);
    assert.strictEqual(av.situacao().avisos, 0);
  } finally {
    await av.encerrar();
  }
});

test('esperarFila: endereço marcado com fila da origem não vazia dá true; sem fila, outro endereço ou outra origem dá false', async () => {
  const raiz = novaPasta();
  const alfa = await criarEmpresa(raiz, 'alfa', ALFA, { status: sequencia(401, 503) });
  const av = montar(path.join(raiz, 'avisos'), new Map([[ALFA, alfa]]), { tempos: { esperas: [600000] } });
  av.iniciar();
  const ip = '203.0.113.9';
  try {
    assert.strictEqual(av.guardar(ALFA, aviso('espera-1', ip)), 'guardado');
    await esperarQue(() => av.situacao().avisos === 0);
    assert.strictEqual(av.esperarFila(ALFA, '/webhooks/asaas', ip), false, 'marcado, mas sem fila');
    assert.strictEqual(av.guardar(ALFA, aviso('espera-2', '203.0.113.10')), 'guardado');
    await esperarQue(() => alfa.recebidos.length === 2);
    assert.strictEqual(av.situacao().avisos, 1);
    assert.strictEqual(av.deveGuardar(ALFA, '/webhooks/asaas', ip), false);
    assert.strictEqual(av.esperarFila(ALFA, '/webhooks/asaas', ip), true);
    assert.strictEqual(av.esperarFila(ALFA, '/webhooks/asaas', '198.51.100.20'), false, 'outro endereço');
    assert.strictEqual(av.esperarFila(ALFA, '/webhooks/whatsapp', ip), false, 'outra origem');
  } finally {
    await av.encerrar();
  }
});
