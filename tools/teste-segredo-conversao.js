// Conversão das senhas guardadas no config.json: aes1 (versão anterior, sem o campo) vira aes2 (preso ao campo),
// volta para aes1 para a versão anterior, e o servidor de verdade (liga, converte, religa, volta).
// Dados inventados. Uso: node tools/teste-segredo-conversao.js
'use strict';
process.env.KLISTOCCH_CHAVE_MESTRA = 'chave-mestra-so-para-teste-0123456789abcdef';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const segredo = require(path.join(__dirname, '..', 'servidor', 'segredo.js'));

const RAIZ = path.join(__dirname, '..');
const CHAVE = segredo.chaveDe('segredos');
const CHAVE_TXT = process.env.KLISTOCCH_CHAVE_MESTRA;
const SEGREDO = 'senha-inventada-do-asaas-987';
const aes1 = (t) => 'aes1:' + segredo.cifrarAes(t, CHAVE); // do jeito que a versão anterior guardava

// roda f sem mostrar os avisos do console; devolve o resultado e os avisos
function sem(f) {
  const orig = console.error; const avisos = [];
  console.error = (m) => { avisos.push(String(m)); };
  try { return { r: f(), avisos }; } finally { console.error = orig; }
}

// as 12 senhas do config.json, com um texto inventado em cada uma
const PARES = [
  ['asaas/apiKey', 'chave-asaas-1'], ['asaas/webhookToken', 'wh-1'], ['sicredi/apiKey', 'sk-1'], ['sicredi/codigoAcesso', 'ca-1'],
  ['certificados/a/senha', 'pfx-1'], ['fiscal/responsavelTecnico/csrtCodigo', 'csrt-1'], ['fiscal/api/focus/tokenHomologacao', 'fh-1'],
  ['fiscal/api/focus/tokenProducao', 'fp-1'], ['fiscal/api/focus/webhookSegredo', 'ws-1'], ['fiscal/api/nuvemfiscal/clientSecret', 'cs-1'],
  ['whatsapp/token', 'tk-1'], ['whatsapp/segredoApp', 'sa-1'],
];
const lerCampo = (cfg, campo) => campo.split('/').reduce((o, k) => o[k], cfg);
function escreveCampo(cfg, campo, valor) {
  const cam = campo.split('/'); const ultimo = cam.pop();
  cam.reduce((o, k) => o[k], cfg)[ultimo] = valor;
}
// config com as 12 senhas; cada uma vira valorDe(campo, texto)
function montaCfg(valorDe) {
  const cfg = { asaas: { ambiente: 'sandbox' }, sicredi: { cooperativa: '0101' }, certificados: { a: { nome: 'A' } }, fiscal: { responsavelTecnico: {}, api: { focus: {}, nuvemfiscal: {} } }, whatsapp: {}, porta: 8080 };
  for (const [campo, t] of PARES) escreveCampo(cfg, campo, valorDe(campo, t));
  return cfg;
}

test('aes2 copiado para outro campo não abre; no campo certo abre, também depois do cache', () => {
  const v = segredo.proteger('chave-asaas-inventada', 'asaas/apiKey');
  assert.ok(v.startsWith('aes2:'));
  assert.strictEqual(segredo.abrir(v, 'asaas/apiKey'), 'chave-asaas-inventada'); // no campo certo: enche o cache
  const cfg = { asaas: { apiKey: v }, sicredi: { apiKey: v } };
  const { r: ab, avisos } = sem(() => segredo.aberto(cfg));
  assert.strictEqual(ab.asaas.apiKey, 'chave-asaas-inventada');
  assert.strictEqual(ab.sicredi.apiKey, '');
  assert.match(avisos.join(''), /chave mestra mudou/);
  assert.strictEqual(cfg.sicredi.apiKey, v); // o original não muda
  // sem cache: um aes2 cifrado direto abre no campo certo e não abre no errado
  const outro = 'aes2:' + segredo.cifrarAes('texto-sem-cache', CHAVE, 'asaas/apiKey');
  assert.strictEqual(sem(() => segredo.abrir(outro, 'asaas/apiKey')).r, 'texto-sem-cache');
  assert.strictEqual(sem(() => segredo.abrir(outro, 'sicredi/apiKey')).r, '');
});

test('config com aes1 nos 12 caminhos: converte, abre igual, 2ª conversão devolve 0; aes1 adulterado fica intocado', () => {
  const cfg = montaCfg((campo, t) => aes1(t));
  const campoRuim = 'whatsapp/segredoApp';
  const b = Buffer.from(lerCampo(cfg, campoRuim).slice(5), 'base64'); b[20] ^= 1;
  escreveCampo(cfg, campoRuim, 'aes1:' + b.toString('base64'));
  const ruim = lerCampo(cfg, campoRuim);
  assert.strictEqual(segredo.antigos(cfg).length, 11);
  assert.ok(!segredo.antigos(cfg).includes(campoRuim));
  assert.strictEqual(segredo.converterAntigos(cfg), 11);
  for (const [campo] of PARES) {
    if (campo === campoRuim) assert.strictEqual(lerCampo(cfg, campo), ruim, 'o adulterado mudou');
    else assert.ok(lerCampo(cfg, campo).startsWith('aes2:'), campo);
  }
  const { r: ab, avisos } = sem(() => segredo.aberto(cfg));
  for (const [campo, t] of PARES) assert.strictEqual(lerCampo(ab, campo), campo === campoRuim ? '' : t, campo);
  assert.match(avisos.join(''), /chave mestra mudou/);
  assert.strictEqual(ab.asaas.ambiente, 'sandbox');
  assert.strictEqual(segredo.converterAntigos(cfg), 0);
});

test('voltarAntigo: aes2 vira aes1 e abre sem dado associado (como a versão antiga); o que não confere fica', () => {
  const cfg = montaCfg((campo, t) => segredo.proteger(t, campo));
  assert.deepStrictEqual(segredo.voltarAntigo(cfg), { voltou: 12, falhou: 0, campos: [] });
  for (const [campo, t] of PARES) {
    const v = lerCampo(cfg, campo);
    assert.ok(v.startsWith('aes1:'), campo);
    assert.strictEqual(segredo.abrirAes(v.slice(5), CHAVE), t, campo); // a versão antiga não passa campo
  }
  // aes2 adulterado: não volta, conta como falha e fica como está
  const cfg2 = montaCfg((campo, t) => segredo.proteger(t, campo));
  const b = Buffer.from(lerCampo(cfg2, 'asaas/apiKey').slice(5), 'base64'); b[20] ^= 1;
  const ruim = 'aes2:' + b.toString('base64');
  escreveCampo(cfg2, 'asaas/apiKey', ruim);
  assert.deepStrictEqual(segredo.voltarAntigo(cfg2), { voltou: 11, falhou: 1, campos: ['asaas/apiKey'] });
  assert.strictEqual(cfg2.asaas.apiKey, ruim);
});

test('aes1 que embrulha um aes2 abre no campo certo e converte certo', () => {
  const dentro = segredo.proteger('senha-embrulhada', 'sicredi/apiKey');
  const fora = 'aes1:' + segredo.cifrarAes(dentro, CHAVE);
  assert.strictEqual(segredo.abrir(fora, 'sicredi/apiKey'), 'senha-embrulhada');
  assert.strictEqual(sem(() => segredo.abrir(fora, 'asaas/apiKey')).r, '');
  const cfg = { sicredi: { apiKey: fora } };
  assert.strictEqual(segredo.converterAntigos(cfg), 1);
  assert.ok(cfg.sicredi.apiKey.startsWith('aes2:'));
  assert.strictEqual(segredo.abrir(cfg.sicredi.apiKey, 'sicredi/apiKey'), 'senha-embrulhada');
});

test('proteger com campo desconhecido ou sem campo lança (com a chave mestra)', () => {
  assert.throws(() => segredo.proteger('x', 'asaas/apikey'), /campo desconhecido/);
  assert.throws(() => segredo.proteger('x'), /campo desconhecido/);
  assert.throws(() => segredo.proteger('x', 'asaas/apiKey/extra'), /campo desconhecido/);
  assert.ok(segredo.proteger('x', 'certificados/meu-a1/senha').startsWith('aes2:'));
  assert.ok(segredo.campoConhecido('fiscal/api/focus/webhookSegredo'));
  assert.ok(!segredo.campoConhecido('certificados/a/b/senha'));
});

test('sem chave mestra, antigos e converterAntigos não mexem em nada', () => {
  const env = Object.assign({}, process.env); delete env.KLISTOCCH_CHAVE_MESTRA;
  const codigo = 'const s = require(' + JSON.stringify(path.join(RAIZ, 'servidor', 'segredo.js')) + '); '
    + "const c = { asaas: { apiKey: 'aes1:AAAA' } }; console.log(JSON.stringify([s.antigos(c), s.converterAntigos(c), c.asaas.apiKey]));";
  const r = spawnSync(process.execPath, ['-e', codigo], { env, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), [[], 0, 'aes1:AAAA']);
});

// ---------- servidor de verdade ----------
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));
function portaLivre() {
  return new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
}
function saude(porta) {
  return new Promise((ok) => {
    const rq = http.request({ host: '127.0.0.1', port: porta, path: '/api/saude', method: 'GET' }, (rs) => { rs.resume(); ok(rs.statusCode === 200); });
    rq.on('error', () => ok(false)); rq.end();
  });
}
// liga o servidor de verdade na pasta de dados; a saída passa sem a senha (se aparecer, o teste falha)
async function ligaServidor(dados, porta) {
  const env = Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_CHAVE_MESTRA: CHAVE_TXT, KLISTOCCH_PORTA: String(porta), KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_BACKUP_DESTINO: 'nenhum' });
  delete env.KLISTOCCH_NUVEM;
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = false; proc.on('exit', () => { saiu = true; });
  const s = { proc, log: () => log.split(SEGREDO).join('[SENHA OCULTA]') };
  for (let i = 0; i < 150; i++) {
    await espera(100);
    if (saiu) throw new Error('o servidor fechou sem ligar: ' + s.log());
    if (await saude(porta)) return s;
  }
  proc.kill('SIGKILL');
  throw new Error('o servidor não ligou: ' + s.log());
}
async function desliga(s) {
  if (s.proc.exitCode !== null || s.proc.signalCode !== null) return;
  s.proc.kill('SIGTERM');
  for (let i = 0; i < 100 && s.proc.exitCode === null && s.proc.signalCode === null; i++) await espera(100);
}
const cfgArq = (dados) => path.join(dados, 'config.json');
const lerCfg = (dados) => JSON.parse(fs.readFileSync(cfgArq(dados), 'utf8'));

test('servidor de verdade: aes1 vira aes2 com cópia; religa sem mudar; volta com o servidor desligado; sem senha na saída', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segconv-'));
  try {
    const original = aes1(SEGREDO);
    fs.writeFileSync(cfgArq(dados), JSON.stringify({ asaas: { apiKey: original, ambiente: 'sandbox' }, porta: 8080 }, null, 2));
    let s = await ligaServidor(dados, await portaLivre());
    await desliga(s);
    assert.ok(!s.log().includes(SEGREDO), 'a saída do servidor trouxe a senha');
    const c1 = lerCfg(dados);
    assert.ok(c1.asaas.apiKey.startsWith('aes2:'), c1.asaas.apiKey.slice(0, 8));
    assert.strictEqual(sem(() => segredo.abrir(c1.asaas.apiKey, 'asaas/apiKey')).r, SEGREDO);
    assert.strictEqual(JSON.parse(fs.readFileSync(cfgArq(dados) + '.antes-aes2', 'utf8')).asaas.apiKey, original);
    // religa: nada muda
    s = await ligaServidor(dados, await portaLivre());
    await desliga(s);
    assert.strictEqual(lerCfg(dados).asaas.apiKey, c1.asaas.apiKey);
    assert.doesNotMatch(s.log(), /Senhas convertidas/);
    assert.ok(!s.log().includes(SEGREDO));
    // volta para aes1 com o servidor desligado
    const r = spawnSync(process.execPath, [path.join(RAIZ, 'servidor', 'segredo-voltar.js'), dados], { env: Object.assign({}, process.env, { KLISTOCCH_CHAVE_MESTRA: CHAVE_TXT }), encoding: 'utf8' });
    const saida = String(r.stdout) + String(r.stderr);
    assert.strictEqual(r.status, 0, saida);
    assert.ok(!saida.includes(SEGREDO), 'o programa de volta imprimiu a senha');
    const c3 = lerCfg(dados);
    assert.ok(c3.asaas.apiKey.startsWith('aes1:'));
    assert.strictEqual(segredo.abrirAes(c3.asaas.apiKey.slice(5), CHAVE), SEGREDO);
    assert.strictEqual(JSON.parse(fs.readFileSync(cfgArq(dados) + '.antes-de-voltar', 'utf8')).asaas.apiKey, c1.asaas.apiKey);
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

test('cópia impossível (existe uma PASTA com o nome da cópia): o servidor liga e o config segue em aes1', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segconv-'));
  try {
    const original = aes1(SEGREDO);
    fs.writeFileSync(cfgArq(dados), JSON.stringify({ asaas: { apiKey: original }, porta: 8080 }, null, 2));
    fs.mkdirSync(cfgArq(dados) + '.antes-aes2');
    const s = await ligaServidor(dados, await portaLivre());
    await desliga(s);
    assert.strictEqual(lerCfg(dados).asaas.apiKey, original);
    assert.match(s.log(), /Não consegui guardar a cópia/);
    assert.ok(!s.log().includes(SEGREDO));
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

// ---------- correções da revisão: aes1 embrulhado, programa de volta, trava, aviso da conversão ----------
const VOLTAR = path.join(RAIZ, 'servidor', 'segredo-voltar.js');
const rodaVoltar = (dados) => spawnSync(process.execPath, [VOLTAR, dados], { env: Object.assign({}, process.env, { KLISTOCCH_CHAVE_MESTRA: CHAVE_TXT }), encoding: 'utf8' });

test('voltarAntigo: aes1 que embrulha aes2 volta para aes1 simples e conta em voltou; o texto abre sem o campo', () => {
  const dentro = segredo.proteger('senha-embrulhada-volta', 'asaas/apiKey');
  const cfg = { asaas: { apiKey: 'aes1:' + segredo.cifrarAes(dentro, CHAVE) } };
  assert.deepStrictEqual(segredo.voltarAntigo(cfg), { voltou: 1, falhou: 0, campos: [] });
  assert.ok(cfg.asaas.apiKey.startsWith('aes1:'));
  assert.strictEqual(segredo.abrirAes(cfg.asaas.apiKey.slice(5), CHAVE), 'senha-embrulhada-volta');
});

test('voltarAntigo: aes1 simples e aes1 que nem abre não contam; aes1 embrulhado que não abre no campo conta em falhou com o nome', () => {
  const simples = 'aes1:' + segredo.cifrarAes('senha-simples', CHAVE);
  const cfgA = { asaas: { apiKey: simples } };
  assert.deepStrictEqual(segredo.voltarAntigo(cfgA), { voltou: 0, falhou: 0, campos: [] });
  assert.strictEqual(cfgA.asaas.apiKey, simples);
  const b = Buffer.from(simples.slice(5), 'base64'); b[20] ^= 1;
  const adulterado = 'aes1:' + b.toString('base64');
  const cfgB = { asaas: { apiKey: adulterado } };
  assert.deepStrictEqual(segredo.voltarAntigo(cfgB), { voltou: 0, falhou: 0, campos: [] });
  assert.strictEqual(cfgB.asaas.apiKey, adulterado);
  const dentro = segredo.proteger('senha-do-sicredi', 'sicredi/apiKey');
  const cfgC = { asaas: { apiKey: 'aes1:' + segredo.cifrarAes(dentro, CHAVE) } };
  assert.deepStrictEqual(segredo.voltarAntigo(cfgC), { voltou: 0, falhou: 1, campos: ['asaas/apiKey'] });
});

test('segredo-voltar.js: aes1 embrulhado volta para aes1 simples, com a cópia, e a senha não aparece na saída', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segvolta-'));
  try {
    const dentro = segredo.proteger('senha-embrulhada-programa', 'asaas/apiKey');
    fs.writeFileSync(cfgArq(dados), JSON.stringify({ asaas: { apiKey: 'aes1:' + segredo.cifrarAes(dentro, CHAVE) }, porta: 8080 }, null, 2));
    const r = rodaVoltar(dados);
    const saida = String(r.stdout) + String(r.stderr);
    assert.strictEqual(r.status, 0, saida);
    assert.ok(!saida.includes('senha-embrulhada-programa'));
    const c = lerCfg(dados);
    assert.ok(c.asaas.apiKey.startsWith('aes1:'));
    assert.strictEqual(segredo.abrirAes(c.asaas.apiKey.slice(5), CHAVE), 'senha-embrulhada-programa');
    assert.ok(fs.existsSync(cfgArq(dados) + '.antes-de-voltar'));
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

test('segredo-voltar.js: senha que não confere mostra o nome do campo, nunca o valor, e não grava nada', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segvolta-'));
  try {
    const v = segredo.proteger('senha-que-nao-confere', 'asaas/apiKey');
    const b = Buffer.from(v.slice(5), 'base64'); b[20] ^= 1;
    const texto = JSON.stringify({ asaas: { apiKey: 'aes2:' + b.toString('base64') }, porta: 8080 }, null, 2);
    fs.writeFileSync(cfgArq(dados), texto);
    const r = rodaVoltar(dados);
    const saida = String(r.stdout) + String(r.stderr);
    assert.strictEqual(r.status, 1, saida);
    assert.match(saida, /asaas\/apiKey/);
    assert.ok(!saida.includes('senha-que-nao-confere') && !saida.includes(v.slice(5, 40)), 'a saída trouxe valor de senha');
    assert.strictEqual(fs.readFileSync(cfgArq(dados), 'utf8'), texto);
    assert.ok(!fs.existsSync(cfgArq(dados) + '.antes-de-voltar'));
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

test('segredo-voltar.js: com trava de batida fresca (servidor ligado) recusa e não mexe no config; com trava velha funciona', () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segvolta-'));
  try {
    const texto = JSON.stringify({ asaas: { apiKey: segredo.proteger('senha-com-servidor', 'asaas/apiKey') }, porta: 8080 }, null, 2);
    fs.writeFileSync(cfgArq(dados), texto);
    const trava = path.join(dados, 'servidor.trava');
    fs.writeFileSync(trava, JSON.stringify({ dono: 'abc123', host: 'maquina-de-teste', pid: 1, batida: Date.now() }));
    let r = rodaVoltar(dados);
    let saida = String(r.stdout) + String(r.stderr);
    assert.strictEqual(r.status, 1, saida);
    assert.match(saida, /servidor está ligado nesta pasta; pare antes/);
    assert.match(saida, /Se ele acabou de cair, espere 30 segundos e tente de novo\./);
    assert.strictEqual(fs.readFileSync(cfgArq(dados), 'utf8'), texto);
    assert.ok(!fs.existsSync(cfgArq(dados) + '.antes-de-voltar'));
    fs.writeFileSync(trava, JSON.stringify({ dono: 'abc123', host: 'maquina-de-teste', pid: 1, batida: Date.now() - 60000 }));
    r = rodaVoltar(dados);
    saida = String(r.stdout) + String(r.stderr);
    assert.strictEqual(r.status, 0, saida);
    assert.ok(lerCfg(dados).asaas.apiKey.startsWith('aes1:'));
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});

test('conversão: se o config.json não grava, não diz "Senhas convertidas" e avisa que tenta de novo ao ligar', async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segconv-'));
  try {
    const original = aes1(SEGREDO);
    fs.writeFileSync(cfgArq(dados), JSON.stringify({ asaas: { apiKey: original }, porta: 8080 }, null, 2));
    fs.mkdirSync(cfgArq(dados) + '.tmp'); // a gravação do config.json passa por config.json.tmp: não troca o arquivo; a cópia (.antes-aes2.tmp) segue
    const s = await ligaServidor(dados, await portaLivre());
    await desliga(s);
    assert.doesNotMatch(s.log(), /Senhas convertidas/);
    assert.match(s.log(), /Não consegui gravar o config.json/);
    assert.ok(!s.log().includes(SEGREDO));
    assert.strictEqual(lerCfg(dados).asaas.apiKey, original);
  } finally { fs.rmSync(dados, { recursive: true, force: true }); }
});
