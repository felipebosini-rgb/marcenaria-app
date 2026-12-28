'use strict';
// Porteiro ligado (nuvem/porteiro/ligar.js): configuração, chaves das empresas, trava da pasta de dados, porta ocupada
// e a limpeza de sobras que o servidor da empresa faz ao ligar. Uso: node tools/teste-porteiro-ligar.js. Só nomes
// inventados (exemplo.com; empresas alfa e beta). A agenda deixa todas sem tarefa, então nenhuma empresa acorda.
// Termina encerrando os serviços e matando os processos filhos, mesmo quando um teste falha.
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const { criar: criarRegistro } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'empresas.js'));
// ordem de arranque: o que liga o porteiro, na ordem em que acontece. Os criar de avisos e processos são espiados
// antes de o ligar.js ser carregado (ele guarda a função na primeira leitura)
const ORDEM = [];
const avisosMod = require(path.join(RAIZ, 'nuvem', 'porteiro', 'avisos.js'));
const processosMod = require(path.join(RAIZ, 'nuvem', 'porteiro', 'processos.js'));
for (const [modulo, rotulo] of [[avisosMod, 'avisos'], [processosMod, 'processos']]) {
  const criarOriginal = modulo.criar;
  modulo.criar = (o) => {
    const obj = criarOriginal(o);
    return Object.assign({}, obj, { iniciar: () => { ORDEM.push(rotulo); return obj.iniciar(); } });
  };
}
const ouvirOriginal = http.Server.prototype.listen;
http.Server.prototype.listen = function ouvirComRegistro(...args) {
  ORDEM.push('porta');
  return ouvirOriginal.apply(this, args);
};
const { iniciar } = require(path.join(RAIZ, 'nuvem', 'porteiro', 'ligar.js'));

const DOM = 'exemplo.com';
const MESTRA = 'mestra-falsa-so-para-teste-com-mais-de-32-caracteres';
const OUTRA = 'outra-mestra-falsa-so-para-teste-com-mais-de-32-caracteres';
const pastas = [];
const servicos = [];
const filhos = [];

after(async () => {
  for (const f of filhos) { try { f.kill('SIGKILL'); } catch (e) { /* já saiu */ } }
  for (const s of servicos) await s.encerrar();
  for (const d of pastas) fs.rmSync(d, { recursive: true, force: true });
});

function pastaNova(prefixo) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefixo)));
  pastas.push(base);
  return base;
}

// dados do porteiro numa pasta temporária; o cadastro vai para dados/plataforma, como o porteiro espera
function cenario() {
  const base = pastaNova('kl-porteiro-ligar-');
  const dados = path.join(base, 'dados');
  const plataforma = path.join(dados, 'plataforma');
  fs.mkdirSync(plataforma, { recursive: true });
  return { dados, plataforma, trava: path.join(plataforma, 'porteiro.trava'), agenda: path.join(plataforma, 'agenda.json') };
}

// cadastra estas empresas com esta mestra e deixa a agenda com todas sem tarefa
function cadastrar(c, mestra, slugs) {
  const reg = criarRegistro(c.plataforma, { dominio: DOM, mestra, avisar: () => {} });
  for (const slug of slugs) reg.adicionar({ slug, nome: slug });
  const proximas = {};
  for (const e of reg.listar()) proximas[e.id] = null;
  fs.writeFileSync(c.agenda, JSON.stringify({ v: 1, proximas }));
}

function ambiente(c, extra) {
  return Object.assign({
    PORTEIRO_DOMINIO: DOM, PORTEIRO_DADOS: c.dados, KLISTOCCH_CHAVE_MESTRA: MESTRA,
    PORTEIRO_PORTA: '0', PORTEIRO_PORTA_INTERNA: '0',
  }, extra || {});
}

async function ligar(env, extra) {
  const svc = await iniciar(env, extra);
  servicos.push(svc);
  return svc;
}

test('chave de algumas empresas não abre: avisa, segue e liga com as outras', async () => {
  const c = cenario();
  cadastrar(c, MESTRA, ['alfa']);
  cadastrar(c, OUTRA, ['beta']);
  const avisos = [];
  const svc = await ligar(ambiente(c), { avisar: (t) => avisos.push(t) });
  const deBeta = avisos.filter((t) => t.startsWith('A chave destas empresas'));
  assert.deepEqual(deBeta, ['A chave destas empresas não abre: beta. Elas ficam fora do ar.']);
  assert.ok(svc.portas.publica > 0 && svc.portas.interna > 0);
  await svc.encerrar();
});

test('chave de todas as empresas não abre: recusa com saída 2 e solta a trava', async () => {
  const c = cenario();
  cadastrar(c, OUTRA, ['beta']);
  await assert.rejects(iniciar(ambiente(c)), (e) => e.saida === 2 &&
    /A chave mestra não abre a chave das empresas: beta\. Não ligo\./.test(e.message));
  assert.equal(fs.existsSync(c.trava), false, 'a trava ficou depois da recusa');
});

test('PORTEIRO_DADOS dentro de servidor/ ou web/, ou igual a elas: saída 2 listando só o nome', async () => {
  const dentro = [
    path.join(RAIZ, 'servidor'),
    path.join(RAIZ, 'servidor') + path.sep,
    path.join(RAIZ, 'web'),
    path.join(RAIZ, 'web', 'sub'),
    path.join(RAIZ, 'servidor', 'sub'),
  ];
  for (const pasta of dentro) {
    const c = cenario();
    let resultado;
    try {
      resultado = await iniciar(ambiente(c, { PORTEIRO_DADOS: pasta }));
      servicos.push(resultado); // se ligou, quem fecha é o after
    } catch (e) {
      resultado = e;
    }
    assert.ok(resultado instanceof Error && resultado.saida === 2 && /PORTEIRO_DADOS/.test(resultado.message) &&
      !resultado.message.includes(pasta), 'ligou ou recusou sem o nome: ' + pasta);
  }
});

test('falta de variável: a mensagem lista só os nomes, nunca os valores', async () => {
  const c = cenario();
  const segredo = 'segredo-curto-de-teste';
  await assert.rejects(iniciar(ambiente(c, { PORTEIRO_DOMINIO: undefined, KLISTOCCH_CHAVE_MESTRA: segredo })), (e) =>
    e.saida === 2 && /PORTEIRO_DOMINIO/.test(e.message) && /KLISTOCCH_CHAVE_MESTRA/.test(e.message) &&
    !e.message.includes(segredo));
});

test('porta interna ocupada: rejeita e a trava some', async () => {
  const c = cenario();
  cadastrar(c, MESTRA, ['alfa']);
  const ocupa = net.createServer();
  await new Promise((ok) => ocupa.listen(0, '0.0.0.0', ok));
  try {
    await assert.rejects(iniciar(ambiente(c, { PORTEIRO_PORTA_INTERNA: String(ocupa.address().port) })));
  } finally {
    await new Promise((ok) => ocupa.close(ok));
  }
  assert.equal(fs.existsSync(c.trava), false, 'a trava ficou depois de a porta falhar');
});

test('servidor da empresa ao ligar: apaga a sobra de envio cortado (.axarq.tmp.sinc) e deixa o arquivo bom', async () => {
  const dados = path.join(pastaNova('kl-porteiro-sobra-'), 'alfa');
  const arquivos = path.join(dados, 'arquivos');
  fs.mkdirSync(arquivos, { recursive: true });
  const id = crypto.randomBytes(8).toString('hex');
  const sobra = path.join(arquivos, id + '.axarq.tmp.sinc');
  const bom = path.join(arquivos, id + '.axarq');
  fs.writeFileSync(sobra, 'sobra de teste');
  fs.writeFileSync(bom, 'arquivo de teste');
  const entrada = JSON.stringify({
    chave: crypto.randomBytes(32).toString('base64'), token: crypto.randomBytes(32).toString('hex'),
    dominios: ['alfa.exemplo.com'], modulos: [], chaves: { claude: '', transcricao: '' },
  }) + '\n';
  const filho = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
    cwd: dados,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH || '', NODE_ENV: 'production', TZ: 'America/Sao_Paulo', KLISTOCCH_NUVEM: '1',
      KLISTOCCH_PORTEIRO: '1', KLISTOCCH_DADOS: dados, KLISTOCCH_INSTANCIA: 'alfa', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    },
  });
  filhos.push(filho);
  filho.stdin.on('error', () => { /* a empresa saiu antes: o teste mostra */ });
  filho.stdout.on('data', () => {});
  filho.stderr.on('data', () => {});
  filho.stdin.write(entrada);
  const pronto = new Promise((ok, falha) => {
    const tmr = setTimeout(() => falha(new Error('o servidor não ficou pronto em 30 s')), 30000);
    filho.stdout.on('data', (d) => { if (String(d).includes('"pronto":true')) { clearTimeout(tmr); ok(); } });
    filho.on('exit', (code) => { clearTimeout(tmr); falha(new Error('o servidor saiu com código ' + code)); });
  });
  try {
    await pronto;
    assert.equal(fs.existsSync(sobra), false, 'a sobra do envio cortado ficou');
    assert.equal(fs.existsSync(bom), true, 'apagou um arquivo que não era sobra');
  } finally {
    await new Promise((ok) => {
      if (filho.exitCode !== null || filho.signalCode !== null) return ok();
      filho.once('exit', ok);
      filho.stdin.end();
      setTimeout(() => { try { filho.kill('SIGKILL'); } catch (e) { /* já saiu */ } }, 3000).unref();
    });
  }
});

test('arranque: processos e avisos iniciam antes de a porta pública ouvir', async () => {
  const c = cenario();
  cadastrar(c, MESTRA, ['alfa']);
  ORDEM.length = 0;
  const svc = await ligar(ambiente(c), { avisar: () => {} });
  assert.deepStrictEqual(ORDEM.slice(0, 4), ['processos', 'avisos', 'porta', 'porta'], 'ordem: ' + ORDEM.join(', '));
  await svc.encerrar();
});
