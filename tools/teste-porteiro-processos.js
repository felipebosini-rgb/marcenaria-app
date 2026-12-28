'use strict';
// Processos das empresas (nuvem/porteiro/processos.js). O programa da empresa é um programa falso, escrito numa raiz
// temporária como servidor/server.js. Uso: node tools/teste-porteiro-processos.js (três vezes seguidas, tem de passar
// nas três). Só nomes inventados: exemplo.com; empresas alfa, beta, gama, mudo e alfa-dois. Termina matando os
// processos e apagando as pastas, mesmo quando um teste falha.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar: criarRegistro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
const { criar: criarProcessos } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'processos.js'));

const DOM = 'exemplo.com';
const MESTRA = 'mestra-falsa-so-para-teste-com-mais-de-32-caracteres';
const TEMPOS = {
  pronto: 5000, parada: 300, paradaTarefa: 300, matar: 800, passada: 20,
  janelaQuedas: 3000, manutencao: 500, esperas: [10, 20, 30],
};
const VARIAVEIS_DA_EMPRESA = ['KLISTOCCH_BACKUP_DESTINO', 'KLISTOCCH_DADOS', 'KLISTOCCH_INSTANCIA', 'KLISTOCCH_NUVEM',
  'KLISTOCCH_PORTEIRO', 'NODE_ENV', 'PATH', 'TZ'];

// programa da empresa de mentira: lê a primeira linha da entrada, ouve no kl.sock e responde o que viu.
// Caminhos: /info, /acesso, /cair, /ocupado, /livre, /proxima, /log, /erro, /grande, /demorar, /lento.
// Sai no SIGTERM (depois de 600 ms se /lento) e quando a entrada fecha. A empresa 'mudo' nunca manda pronto.
function programaFalso() {
  const fs = require('fs');
  const path = require('path');
  const http = require('http');
  const crypto = require('crypto');
  let entrada = null;
  let lento = false;
  let buf = '';
  const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
  const linha = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  const resposta = (res, obj, depois) => {
    const t = JSON.stringify(obj);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(t) });
    res.end(t, depois);
  };
  function rota(req, res) {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    const q = u.searchParams;
    if (p === '/info') {
      const tok = String(req.headers['x-klistocch-porteiro'] || '');
      return resposta(res, {
        pid: process.pid, env: Object.keys(process.env).sort(), campos: Object.keys(entrada).sort(),
        modulos: entrada.modulos, dominios: entrada.dominios, instancia: process.env.KLISTOCCH_INSTANCIA,
        chavesIA: { claude: entrada.chaves.claude !== '', transcricao: entrada.chaves.transcricao !== '' },
        chaveTamanho: Buffer.from(entrada.chave, 'base64').length,
        tokenBate: tok === entrada.token, tokenHash: sha(tok),
      });
    }
    if (p === '/acesso') {
      try {
        if (q.get('modo') === 'gravar') fs.writeFileSync(q.get('alvo'), 'x');
        else fs.readFileSync(q.get('alvo'));
        return resposta(res, { ok: true });
      } catch (err) {
        return resposta(res, { ok: false, erro: err.code || 'erro' });
      }
    }
    if (p === '/cair') return resposta(res, { caindo: true }, () => process.exit(1));
    if (p === '/ocupado' || p === '/livre') {
      linha({ ocupado: p === '/ocupado' });
      return resposta(res, { ok: true });
    }
    if (p === '/proxima') {
      let v;
      if (q.has('iso')) v = q.get('iso');
      else if (q.get('em') === 'null') v = null;
      else v = new Date(Date.now() + Number(q.get('em'))).toISOString();
      linha({ proximaTarefa: v });
      return resposta(res, { ok: true });
    }
    if (p === '/log') {
      process.stdout.write(q.get('texto') + '\n');
      return resposta(res, { ok: true });
    }
    if (p === '/erro') {
      process.stderr.write(q.get('texto') + '\n');
      return resposta(res, { ok: true });
    }
    if (p === '/grande') {
      process.stdout.write('x'.repeat(70000) + '\n');
      return resposta(res, { ok: true });
    }
    if (p === '/demorar') return setTimeout(() => resposta(res, { ok: true }), Number(q.get('ms')) || 0);
    if (p === '/lento') {
      lento = true;
      return resposta(res, { ok: true });
    }
    return resposta(res, { eco: p });
  }
  process.on('SIGTERM', () => setTimeout(() => process.exit(0), lento ? 600 : 0));
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => {
    if (entrada) return;
    buf += d;
    const i = buf.indexOf('\n');
    if (i === -1) return;
    entrada = JSON.parse(buf.slice(0, i));
    const sock = path.join(process.env.KLISTOCCH_DADOS, 'kl.sock');
    fs.rmSync(sock, { force: true });
    http.createServer(rota).listen(sock, () => {
      if (process.env.KLISTOCCH_INSTANCIA !== 'mudo') linha({ pronto: true });
    });
  });
  process.stdin.on('end', () => process.exit(0));
}

const instancias = [];
const pastas = [];
after(async () => {
  await Promise.all(instancias.map((p) => p.encerrar()));
  for (const d of pastas) fs.rmSync(d, { recursive: true, force: true });
});

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function esperar(fn, ms = 4000) {
  const fim = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > fim) throw new Error('tempo esgotado esperando a condição');
    await pausa(15);
  }
}

function cenario() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-porteiro-processos-')));
  pastas.push(base);
  const raiz = path.join(base, 'raiz');
  fs.mkdirSync(path.join(raiz, 'servidor'), { recursive: true });
  fs.mkdirSync(path.join(raiz, 'web'));
  fs.writeFileSync(path.join(raiz, 'servidor', 'server.js'), "'use strict';\n(" + programaFalso.toString() + ')();\n');
  const registro = criarRegistro(path.join(base, 'cadastro'), { dominio: DOM, mestra: MESTRA, avisar: () => {} });
  return { base, raiz, registro, agenda: path.join(base, 'agenda.json'),
    pastaEmpresas: path.join(base, 'empresas'), avisos: [], linhas: [] };
}

// empresa cadastrada; a agenda diz "sem tarefa", para ninguém acordar sozinho na partida
function cadastrar(c, slug) {
  const e = c.registro.adicionar({ slug, nome: slug });
  let atual = { v: 1, proximas: {} };
  if (fs.existsSync(c.agenda)) atual = JSON.parse(fs.readFileSync(c.agenda, 'utf8'));
  atual.proximas[e.id] = null;
  fs.writeFileSync(c.agenda, JSON.stringify(atual));
  return e;
}

function novo(c, extra) {
  const p = criarProcessos(Object.assign({
    registro: c.registro, dominio: DOM, pastaEmpresas: c.pastaEmpresas, programa: { raiz: c.raiz },
    chaves: { claude: 'ia-falsa-claude', transcricao: 'ia-falsa-transcricao' }, agenda: c.agenda,
    avisar: (t) => c.avisos.push(t), registrar: (l) => c.linhas.push(l), tempos: TEMPOS,
  }, extra || {}));
  instancias.push(p);
  return p;
}

// pedido direto ao socket da empresa, com o token da partida (sem passar pelo porteiro)
function pedirSocket(d, caminho) {
  return new Promise((ok, falha) => {
    const req = http.request({
      socketPath: d.socketPath, path: caminho, method: 'GET', agent: false,
      headers: { 'x-klistocch-porteiro': d.token },
    }, (res) => {
      const partes = [];
      res.on('data', (x) => partes.push(x));
      res.on('end', () => {
        try { ok(JSON.parse(Buffer.concat(partes).toString('utf8'))); } catch (e) { ok(null); }
      });
      res.on('error', () => ok(null));
    });
    req.on('error', falha);
    req.end();
  });
}

// abre a empresa, pede um caminho e encerra o pedido
async function visitar(p, emp, caminho) {
  const d = await p.abrir({ id: emp.id });
  try {
    return await pedirSocket(d, caminho || '/info');
  } finally {
    d.fim();
  }
}

const estadoDe = (p, emp) => (p.situacao().find((x) => x.id === emp.id) || {}).estado;
const situacaoDe = (p, emp) => p.situacao().find((x) => x.id === emp.id);

test('20 pedidos juntos ligam um processo só', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  const ds = await Promise.all(Array.from({ length: 20 }, () => p.abrir({ id: alfa.id })));
  try {
    const pids = new Set();
    for (const d of ds) pids.add((await pedirSocket(d, '/info')).pid);
    assert.equal(pids.size, 1, 'mais de um processo para a mesma empresa');
  } finally {
    for (const d of ds) d.fim();
  }
});

test('env exatamente os 8 nomes; variáveis do porteiro não passam para a empresa', async () => {
  process.env.KLISTOCCH_CHAVE_MESTRA = 'falsa-so-para-teste';
  process.env.KLISTOCCH_S3_SEGREDO = 'falsa-so-para-teste';
  try {
    const c = cenario();
    const alfa = cadastrar(c, 'alfa');
    const p = novo(c);
    const info = await visitar(p, alfa);
    assert.deepEqual(info.env, [...VARIAVEIS_DA_EMPRESA].sort());
    assert.deepEqual(info.campos, ['chave', 'chaves', 'dominios', 'modulos', 'token']);
    assert.equal(info.tokenBate, true);
    assert.equal(info.chaveTamanho, 32);
    assert.deepEqual(info.dominios, ['alfa.exemplo.com']);
    assert.equal(info.instancia, 'alfa');
  } finally {
    delete process.env.KLISTOCCH_CHAVE_MESTRA;
    delete process.env.KLISTOCCH_S3_SEGREDO;
  }
});

test('chaves de IA só vão para a empresa com o módulo atendente', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const beta = cadastrar(c, 'beta');
  c.registro.definirModulos(alfa.id, ['atendente']);
  const p = novo(c);
  const a = await visitar(p, alfa);
  const b = await visitar(p, beta);
  assert.deepEqual(a.chavesIA, { claude: true, transcricao: true });
  assert.deepEqual(a.modulos, ['atendente']);
  assert.deepEqual(b.chavesIA, { claude: false, transcricao: false });
  assert.deepEqual(b.modulos, []);
});

test('saída: protocolo não vai ao registro; o resto vai cortado, sem token, e com ocupado e próxima só no protocolo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d = await p.abrir({ id: alfa.id });
  try {
    await pedirSocket(d, '/log?texto=' + encodeURIComponent('linha comum da empresa'));
    await pedirSocket(d, '/erro?texto=' + encodeURIComponent('vazou ' + d.token));
    await pedirSocket(d, '/grande');
    await pedirSocket(d, '/proxima?iso=' + encodeURIComponent('não é data'));
    await pedirSocket(d, '/proxima?em=' + 3 * 365 * 24 * 3600 * 1000);
    await pedirSocket(d, '/ocupado');
    await esperar(() => c.linhas.some((l) => l.startsWith('[alfa] x')));
    await pausa(100);
    assert.ok(c.linhas.includes('[alfa] linha comum da empresa'));
    assert.ok(c.linhas.includes('[alfa] vazou [oculto]'), 'o token saiu no registro');
    assert.ok(!c.linhas.some((l) => l.includes(d.token)), 'o token apareceu no registro');
    assert.ok(c.linhas.every((l) => l.length <= 2000 + 7), 'linha maior que 2000 letras no registro');
    assert.ok(!c.linhas.some((l) => l.includes('proximaTarefa') || l.includes('ocupado')), 'protocolo foi ao registro');
    assert.equal(situacaoDe(p, alfa).proxima, null, 'data inválida ou longe entrou na agenda');
    assert.equal(situacaoDe(p, alfa).ocupado, true);
  } finally {
    d.fim();
  }
});

test('fecha na parada, mas não com pedido em andamento nem com a empresa ocupada', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d = await p.abrir({ id: alfa.id });
  await pausa(TEMPOS.parada + 300);
  assert.equal(estadoDe(p, alfa), 'aberta', 'fechou com pedido em andamento');
  await pedirSocket(d, '/ocupado');
  d.fim();
  await pausa(TEMPOS.parada + 300);
  assert.equal(estadoDe(p, alfa), 'aberta', 'fechou com a empresa ocupada');
  await pedirSocket(d, '/livre');
  await esperar(() => estadoDe(p, alfa) === 'fechada');
});

test('religa no pedido seguinte, com token novo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d1 = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d1, '/info');
  d1.fim();
  await esperar(() => estadoDe(p, alfa) === 'fechada');
  const d2 = await p.abrir({ id: alfa.id });
  const i2 = await pedirSocket(d2, '/info');
  d2.fim();
  assert.notEqual(d2.token, d1.token, 'o token da partida nova é o mesmo');
  assert.equal(i2.tokenBate, true);
  assert.notEqual(i2.pid, i1.pid);
});

test('pedido que chega enquanto a empresa fecha é atendido pela partida nova', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d1 = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d1, '/info');
  await pedirSocket(d1, '/lento');
  d1.fim();
  await esperar(() => estadoDe(p, alfa) === 'fechando');
  const d2 = await p.abrir({ id: alfa.id });
  const i2 = await pedirSocket(d2, '/info');
  d2.fim();
  assert.equal(i2.tokenBate, true);
  assert.notEqual(i2.pid, i1.pid, 'o pedido não ganhou partida nova');
});

test('proximaTarefa: a empresa fecha e a passada acorda no horário marcado, sem pedido', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d, '/info');
  await pedirSocket(d, '/proxima?em=500');
  d.fim();
  const marcado = await esperar(() => situacaoDe(p, alfa).proxima);
  await esperar(() => estadoDe(p, alfa) === 'fechada');
  await esperar(() => estadoDe(p, alfa) === 'aberta');
  assert.ok(Date.now() >= Date.parse(marcado) - 20, 'acordou antes da hora marcada');
  assert.equal(situacaoDe(p, alfa).proxima, null, 'o horário ficou na memória depois de acordar');
  const d2 = await p.abrir({ id: alfa.id });
  const i2 = await pedirSocket(d2, '/info');
  d2.fim();
  assert.notEqual(i2.pid, i1.pid);
});

test('agenda: sobrevive a um processos novo, e a empresa com tarefa marcada não acorda antes da hora', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p1 = novo(c);
  p1.iniciar();
  const d = await p1.abrir({ id: alfa.id });
  await pedirSocket(d, '/proxima?em=3600000');
  d.fim();
  const gravada = await esperar(() => situacaoDe(p1, alfa).proxima);
  await esperar(() => estadoDe(p1, alfa) === 'fechada');
  const arq = JSON.parse(fs.readFileSync(c.agenda, 'utf8'));
  assert.equal(arq.proximas[alfa.id], gravada, 'a agenda não guardou o horário');
  await p1.encerrar();
  const p2 = novo(c);
  p2.iniciar();
  await pausa(150);
  assert.equal(estadoDe(p2, alfa), 'fechada', 'acordou antes da hora');
  assert.equal(situacaoDe(p2, alfa).proxima, gravada, 'o horário não voltou da agenda');
});

test('agenda danificada: todas acordam, no máximo duas ligando ao mesmo tempo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const beta = cadastrar(c, 'beta');
  const gama = cadastrar(c, 'gama');
  fs.writeFileSync(c.agenda, '{ isto não é json');
  const p = novo(c);
  p.iniciar();
  const logo = p.situacao();
  assert.equal(logo.filter((x) => x.estado === 'abrindo').length, 2, 'não ligou duas de uma vez');
  assert.equal(logo.filter((x) => x.estado === 'fechada').length, 1);
  const vistas = new Set();
  let maiorLigando = 0;
  await esperar(() => {
    const s = p.situacao();
    maiorLigando = Math.max(maiorLigando, s.filter((x) => x.estado === 'abrindo').length);
    for (const x of s) if (x.estado !== 'fechada') vistas.add(x.id);
    return vistas.size === 3;
  }, 6000);
  assert.ok(maiorLigando <= 2, 'mais de duas ligando ao mesmo tempo');
  assert.deepEqual([...vistas].sort(), [alfa.id, beta.id, gama.id].sort());
});

test('queda sem pedido: religa sozinha; apaga o servidor.trava e o kl.sock', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d, '/info');
  const pasta = path.join(c.pastaEmpresas, 'alfa');
  fs.writeFileSync(path.join(pasta, 'servidor.trava'), 'trava de teste');
  await pedirSocket(d, '/cair').catch(() => null);
  d.fim();
  await esperar(() => situacaoDe(p, alfa).estado === 'aberta' && situacaoDe(p, alfa).quedas === 1);
  assert.equal(fs.existsSync(path.join(pasta, 'servidor.trava')), false, 'a trava ficou');
  const d2 = await p.abrir({ id: alfa.id });
  const i2 = await pedirSocket(d2, '/info');
  d2.fim();
  assert.notEqual(i2.pid, i1.pid);
});

test('três quedas: manutenção com um aviso só; depois a próxima abertura tenta de novo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  for (let n = 0; n < 3; n++) {
    const d = await p.abrir({ id: alfa.id });
    await pedirSocket(d, '/cair').catch(() => null);
    d.fim();
    // a queda só conta quando a saída do processo chega: sem esperar, a rodada seguinte pegaria o processo que morre
    await esperar(() => situacaoDe(p, alfa).quedas === n + 1);
  }
  await esperar(() => estadoDe(p, alfa) === 'manutencao');
  assert.equal(c.avisos.filter((t) => t.includes('em manutenção')).length, 1);
  await assert.rejects(p.abrir({ id: alfa.id }), (e) => e.codigo === 'manutencao');
  await pausa(TEMPOS.manutencao + 100);
  const info = await visitar(p, alfa);
  assert.equal(info.tokenBate, true, 'a tentativa depois da manutenção não ligou');
  assert.equal(c.avisos.filter((t) => t.includes('em manutenção')).length, 1, 'avisou mais de uma vez');
});

test('pronto que nunca vem: a abertura é recusada e o processo é morto', async () => {
  const c = cenario();
  const mudo = cadastrar(c, 'mudo');
  const p = novo(c, { tempos: Object.assign({}, TEMPOS, { pronto: 300 }) });
  await assert.rejects(p.abrir({ id: mudo.id }), /caiu antes de ficar pronta/);
  const s = situacaoDe(p, mudo);
  assert.equal(s.estado, 'fechada');
  assert.equal(s.quedas, 1);
});

test('reabrir: a empresa aberta fecha, e a próxima partida usa os módulos novos', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  const d1 = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d1, '/info');
  d1.fim();
  assert.deepEqual(i1.modulos, []);
  assert.equal(i1.chavesIA.claude, false);
  c.registro.definirModulos(alfa.id, ['atendente']);
  await p.reabrir(alfa.id);
  assert.equal(estadoDe(p, alfa), 'fechada');
  const i2 = await visitar(p, alfa);
  assert.deepEqual(i2.modulos, ['atendente']);
  assert.equal(i2.chavesIA.claude, true);
  assert.notEqual(i2.pid, i1.pid);
});

test('empresa encerrada não liga, nem pela abertura nem pela passada', async () => {
  const c = cenario();
  const gama = cadastrar(c, 'gama');
  c.registro.mudarEstado(gama.id, 'encerrada');
  const p = novo(c);
  p.iniciar();
  await assert.rejects(p.abrir({ id: gama.id }));
  await pausa(100);
  assert.equal(p.situacao().some((x) => x.id === gama.id), false, 'a empresa encerrada apareceu na lista');
});

test('empresa sem chave no cadastro: a passada não repete o erro nem o aviso a cada volta', async () => {
  const c = cenario();
  // sem linha na agenda: a passada a acorda (semRegistro) em toda volta que o tempo de espera deixa
  const alfa = c.registro.adicionar({ slug: 'alfa', nome: 'alfa' });
  // a chave dela não abre: o registro de verdade continua para as outras empresas
  const reg = Object.create(c.registro);
  reg.chaveDe = (id) => {
    if (id === alfa.id) throw new Error('chave que não abre');
    return c.registro.chaveDe(id);
  };
  const p = novo(c, { registro: reg });
  p.iniciar();
  await pausa(300); // com tempos.passada de 20 ms, são dezenas de voltas
  assert.equal(c.avisos.filter((t) => t.includes('alfa')).length, 1, 'o aviso repetiu a cada passada');
  assert.equal(estadoDe(p, alfa), 'fechada');
});

test('empresa aberta que foi encerrada no cadastro é fechada pela passada, sem esperar a parada', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c, { tempos: Object.assign({}, TEMPOS, { parada: 60000 }) });
  p.iniciar();
  await visitar(p, alfa);
  assert.equal(estadoDe(p, alfa), 'aberta');
  c.registro.mudarEstado(alfa.id, 'encerrada');
  await esperar(() => estadoDe(p, alfa) === 'fechada');
});

test('encerrar: mata todos, espera a saída e a segunda chamada devolve a mesma promessa', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const beta = cadastrar(c, 'beta');
  const p = novo(c);
  p.iniciar();
  const da = await p.abrir({ id: alfa.id });
  const db = await p.abrir({ id: beta.id });
  const pidA = (await pedirSocket(da, '/info')).pid;
  const pidB = (await pedirSocket(db, '/info')).pid;
  da.fim();
  db.fim();
  const f1 = p.encerrar();
  assert.equal(p.encerrar(), f1);
  await f1;
  for (const pid of [pidA, pidB]) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(p.abrir({ id: alfa.id }));
});

test('permissão real: a empresa não lê nem grava a pasta de outra, nem a de nome que começa igual', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const beta = cadastrar(c, 'beta');
  const p = novo(c);
  const pastaDois = path.join(c.pastaEmpresas, 'alfa-dois');
  fs.mkdirSync(pastaDois, { recursive: true });
  fs.writeFileSync(path.join(pastaDois, 'segredo.txt'), 'dado inventado');
  const d = await p.abrir({ id: alfa.id });
  try {
    await visitar(p, beta);
    fs.writeFileSync(path.join(c.pastaEmpresas, 'beta', 'segredo.txt'), 'dado inventado');
    const lerDois = await pedirSocket(d, '/acesso?modo=ler&alvo=' + encodeURIComponent(path.join(pastaDois, 'segredo.txt')));
    assert.deepEqual(lerDois, { ok: false, erro: 'ERR_ACCESS_DENIED' });
    const gravarDois = await pedirSocket(d, '/acesso?modo=gravar&alvo=' + encodeURIComponent(path.join(pastaDois, 'novo.txt')));
    assert.deepEqual(gravarDois, { ok: false, erro: 'ERR_ACCESS_DENIED' });
    const lerBeta = await pedirSocket(d, '/acesso?modo=ler&alvo=' + encodeURIComponent(path.join(c.pastaEmpresas, 'beta', 'segredo.txt')));
    assert.deepEqual(lerBeta, { ok: false, erro: 'ERR_ACCESS_DENIED' });
    const proprio = await pedirSocket(d, '/acesso?modo=gravar&alvo=' + encodeURIComponent(path.join(c.pastaEmpresas, 'alfa', 'ok.txt')));
    assert.deepEqual(proprio, { ok: true });
  } finally {
    d.fim();
  }
});

// ---- correções da revisão (C12): tarefa que cai, spawn que falha, trava, reabrir, abrir e mascaramento ----
const { EventEmitter } = require('events');
const cpSpawn = require('child_process').spawn;

// grava a agenda com estas próximas (id → ISO ou null); quem não está aqui fica sem registro
function agendar(c, proximas) {
  fs.writeFileSync(c.agenda, JSON.stringify({ v: 1, proximas }));
}

// programa que cai antes de ficar pronto nas `caidas` primeiras partidas (conta em um arquivo da pasta da empresa)
function programaCaiNasPrimeiras(caidas) {
  return "'use strict';\nconst fs = require('fs');\nconst path = require('path');\n" +
    "const m = path.join(process.env.KLISTOCCH_DADOS, 'partidas');\n" +
    "const n = fs.existsSync(m) ? Number(fs.readFileSync(m, 'utf8')) : 0;\n" +
    "fs.writeFileSync(m, String(n + 1));\n" +
    "if (n < " + caidas + ") process.exit(1);\n" +
    "(" + programaFalso.toString() + ")();\n";
}

// programa que cria servidor.trava e ignora o SIGTERM: só o SIGKILL o tira
const PROGRAMA_TEIMOSO = "'use strict';\nconst fs = require('fs');\nconst path = require('path');\n" +
  "fs.writeFileSync(path.join(process.env.KLISTOCCH_DADOS, 'servidor.trava'), 'trava de teste');\n" +
  "process.on('SIGTERM', () => {});\n" +
  "process.stdout.write('{\"pronto\":true}\\n');\n" +
  "setInterval(() => {}, 1000);\n";

// programa que demora 300 ms para começar (fica em 'abrindo' por esse tempo)
const PROGRAMA_LENTO = "'use strict';\nAtomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);\n(" +
  programaFalso.toString() + ")();\n";

test('tarefa que cai na 1ª partida: a passada tenta de novo e a empresa acorda sem pedido de gente', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  agendar(c, { [alfa.id]: new Date(Date.now() - 1000).toISOString() });
  fs.writeFileSync(path.join(c.raiz, 'servidor', 'server.js'), programaCaiNasPrimeiras(1));
  const p = novo(c);
  p.iniciar();
  await esperar(() => estadoDe(p, alfa) === 'aberta');
  assert.equal(situacaoDe(p, alfa).quedas, 1, 'a 1ª partida devia ter caído');
  assert.equal(fs.readFileSync(path.join(c.pastaEmpresas, 'alfa', 'partidas'), 'utf8'), '2');
  assert.equal(situacaoDe(p, alfa).pedidos, 0);
  await p.encerrar();
});

test('encerrar no meio da abertura por tarefa: a agenda guarda o horário vencido', async () => {
  const c = cenario();
  const mudo = c.registro.adicionar({ slug: 'mudo', nome: 'mudo' });
  const vencida = new Date(Date.now() - 1000).toISOString();
  agendar(c, { [mudo.id]: vencida });
  const p = novo(c);
  p.iniciar();
  await esperar(() => estadoDe(p, mudo) === 'abrindo');
  await p.encerrar();
  const gravada = JSON.parse(fs.readFileSync(c.agenda, 'utf8')).proximas;
  assert.equal(gravada[mudo.id], vencida, 'o horário vencido sumiu da agenda');
});

test('encerrar no meio da abertura de quem estava sem registro: não entra na agenda', async () => {
  const c = cenario();
  const mudo = c.registro.adicionar({ slug: 'mudo', nome: 'mudo' });
  agendar(c, {});
  const p = novo(c);
  p.iniciar();
  await esperar(() => estadoDe(p, mudo) === 'abrindo');
  await p.encerrar();
  const gravada = JSON.parse(fs.readFileSync(c.agenda, 'utf8')).proximas;
  assert.equal(Object.prototype.hasOwnProperty.call(gravada, mudo.id), false, 'sem registro entrou na agenda');
});

test('tarefa que cai 3 vezes: manutenção, e depois do prazo a passada tenta de novo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  agendar(c, { [alfa.id]: new Date(Date.now() - 1000).toISOString() });
  fs.writeFileSync(path.join(c.raiz, 'servidor', 'server.js'), programaCaiNasPrimeiras(3));
  const p = novo(c);
  p.iniciar();
  await esperar(() => estadoDe(p, alfa) === 'manutencao');
  await esperar(() => estadoDe(p, alfa) === 'aberta', 4000);
  assert.equal(c.avisos.filter((t) => t.includes('em manutenção')).length, 1);
  assert.equal(fs.readFileSync(path.join(c.pastaEmpresas, 'alfa', 'partidas'), 'utf8'), '4');
  await p.encerrar();
});

test('spawn que lança ou devolve sem pid: conta uma queda, rejeita, e a próxima tentativa abre', async () => {
  for (const modo of ['lanca', 'sempid']) {
    const c = cenario();
    const alfa = cadastrar(c, 'alfa');
    let chamadas = 0;
    const falso = (...args) => {
      chamadas++;
      if (chamadas > 1) return cpSpawn(...args);
      const e = Object.assign(new Error('falta de descritores'), { code: 'EMFILE' });
      if (modo === 'lanca') throw e;
      const sem = new EventEmitter();
      sem.pid = undefined;
      sem.stdin = null;
      sem.stdout = null;
      sem.stderr = null;
      setImmediate(() => sem.emit('error', e)); // chega depois: não pode contar a mesma queda de novo
      return sem;
    };
    const p = novo(c, { spawn: falso });
    await assert.rejects(p.abrir({ id: alfa.id }), (err) => err.codigo === 'nao_iniciou', modo);
    await pausa(50);
    const s = situacaoDe(p, alfa);
    assert.equal(s.quedas, 1, 'queda contada mais de uma vez (' + modo + ')');
    assert.notEqual(s.estado, 'abrindo', modo);
    assert.ok(c.avisos.some((t) => t.includes('não iniciou')), modo);
    const d = await p.abrir({ id: alfa.id });
    try {
      assert.equal((await pedirSocket(d, '/info')).tokenBate, true, modo);
    } finally {
      d.fim();
    }
    await p.encerrar();
  }
});

test('spawn que falha sempre: encerrar() termina sem processo', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const falso = () => { throw Object.assign(new Error('falta de descritores'), { code: 'EMFILE' }); };
  const p = novo(c, { spawn: falso });
  await assert.rejects(p.abrir({ id: alfa.id }));
  await p.encerrar();
  assert.equal(situacaoDe(p, alfa).estado, 'fechada');
});

test('saída pedida: a trava do servidor sai mesmo quando a empresa ignorou o SIGTERM', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  fs.writeFileSync(path.join(c.raiz, 'servidor', 'server.js'), PROGRAMA_TEIMOSO);
  const p = novo(c);
  const d = await p.abrir({ id: alfa.id });
  d.fim();
  const trava = path.join(c.pastaEmpresas, 'alfa', 'servidor.trava');
  assert.equal(fs.existsSync(trava), true, 'a empresa devia ter criado a trava');
  await p.encerrar();
  assert.equal(fs.existsSync(trava), false, 'a trava ficou depois de a empresa sair pedida');
});

test('reabrir chamado enquanto a empresa abre não derruba quem está esperando a abertura', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  fs.writeFileSync(path.join(c.raiz, 'servidor', 'server.js'), PROGRAMA_LENTO);
  const p = novo(c);
  // a tarefa liga a empresa (não conta pedido); reabrir e depois o pedido entram enquanto ela abre
  const tarefa = p.acordar(alfa.id);
  await pausa(30);
  assert.equal(estadoDe(p, alfa), 'abrindo');
  const troca = p.reabrir(alfa.id);
  const abrindo = p.abrir({ id: alfa.id });
  const d = await abrindo;
  await pausa(200); // o SIGTERM mata a empresa em poucos ms: esperar mostra se ela foi derrubada
  try {
    assert.equal((await pedirSocket(d, '/info')).tokenBate, true, 'a empresa caiu com o pedido na fila');
  } finally {
    d.fim();
  }
  await troca;
  await tarefa;
});

test('abrir que falha não deixa pedido contado: a empresa pode fechar depois', async () => {
  const c = cenario();
  const mudo = cadastrar(c, 'mudo');
  const p = novo(c, { tempos: Object.assign({}, TEMPOS, { pronto: 300 }) });
  await assert.rejects(p.abrir({ id: mudo.id }), /caiu antes de ficar pronta/);
  assert.equal(situacaoDe(p, mudo).pedidos, 0);
});

test('reabrir: se a empresa caiu enquanto esperava os pedidos, não mata a partida nova', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c);
  p.iniciar();
  const d1 = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d1, '/info');
  const troca = p.reabrir(alfa.id); // o pedido d1 segue aberto: reabrir espera
  await pausa(50);
  await pedirSocket(d1, '/cair').catch(() => null);
  // só a contagem: 'fechada' dura pouco, porque a passada religa sozinha quem caiu
  await esperar(() => situacaoDe(p, alfa).quedas === 1);
  const d2 = await p.abrir({ id: alfa.id });
  const i2 = await pedirSocket(d2, '/info');
  await troca;
  try {
    assert.equal((await pedirSocket(d2, '/info')).tokenBate, true, 'reabrir matou a partida nova');
    assert.notEqual(i2.pid, i1.pid);
  } finally {
    d2.fim();
    d1.fim();
  }
});

test('chaves de IA mascaradas no registro, inclusive a da transcrição', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  c.registro.definirModulos(alfa.id, ['atendente']);
  const p = novo(c);
  const d = await p.abrir({ id: alfa.id });
  try {
    await pedirSocket(d, '/log?texto=' + encodeURIComponent('saiu ia-falsa-claude e ia-falsa-transcricao'));
    await esperar(() => c.linhas.some((l) => l.startsWith('[alfa] saiu')));
    assert.ok(c.linhas.includes('[alfa] saiu [oculto] e [oculto]'), 'a chave de IA saiu no registro: ' + c.linhas.join(' | '));
  } finally {
    d.fim();
  }
});

test('reabrir com pedido em andamento: pedido novo durante o fechamento não segura a parada; o fechamento termina logo e o pedido vai para a partida nova', async () => {
  const c = cenario();
  const alfa = cadastrar(c, 'alfa');
  const p = novo(c, { tempos: Object.assign({}, TEMPOS, { matar: 30000 }) });
  p.iniciar();
  const d1 = await p.abrir({ id: alfa.id });
  const i1 = await pedirSocket(d1, '/info');
  const inicio = Date.now();
  const troca = p.reabrir(alfa.id); // d1 segue aberto: reabrir espera o fim dele
  await pausa(50);
  assert.equal(estadoDe(p, alfa), 'fechando');
  const chegou = p.abrir({ id: alfa.id }); // chega durante o fechamento
  await pausa(50);
  d1.fim();
  await troca;
  assert.ok(Date.now() - inicio < 2000, 'o fechamento esperou ' + (Date.now() - inicio) + ' ms');
  const d2 = await chegou;
  try {
    const i2 = await pedirSocket(d2, '/info');
    assert.equal(i2.tokenBate, true);
    assert.notEqual(i2.pid, i1.pid);
  } finally {
    d2.fim();
  }
});

test('chave que não abre: avisa na primeira falha e depois no máximo uma vez por hora (relógio falso); volta a avisar se a chave abriu no meio', async () => {
  const c = cenario();
  const alfa = c.registro.adicionar({ slug: 'alfa', nome: 'alfa' });
  const T0 = 1000000000000;
  let t = T0;
  let falhas = 0;
  let abre = false;
  const reg = Object.create(c.registro);
  reg.chaveDe = (id) => {
    if (id === alfa.id && !abre) { falhas += 1; throw new Error('chave que não abre'); }
    return c.registro.chaveDe(id);
  };
  const p = novo(c, { registro: reg, agora: () => t });
  const avisosAlfa = () => c.avisos.filter((x) => x.includes('alfa')).length;
  p.iniciar();
  await esperar(() => falhas >= 1);
  assert.equal(avisosAlfa(), 1, 'a primeira falha tem de avisar');
  t += 60000;
  await esperar(() => falhas >= 2);
  t += 60000;
  await esperar(() => falhas >= 3);
  assert.equal(avisosAlfa(), 1, 'falha dentro da hora não avisa de novo');
  t = T0 + 3600000;
  await esperar(() => falhas >= 4);
  assert.equal(avisosAlfa(), 2, 'passada a hora, avisa de novo');
  abre = true;
  t += 60000;
  await esperar(() => estadoDe(p, alfa) === 'aberta');
  const d = await p.abrir({ id: alfa.id });
  d.fim();
  t += 1000; // o pedido acabou: a passada fecha a empresa (parada de 300 ms)
  await esperar(() => estadoDe(p, alfa) === 'fechada');
  abre = false;
  await p.acordar(alfa.id);
  assert.equal(avisosAlfa(), 3, 'depois de a chave ter aberto, a próxima falha avisa logo');
});
