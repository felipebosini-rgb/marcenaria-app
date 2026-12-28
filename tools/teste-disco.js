// Gravação com garantia no disco nos dois modos: normal e com node --permission (servidor/disco.js).
// Cada cenário roda no próprio processo (normal) e num filho com --permission (restrito), que é o modo em que o
// Node recusa fsync. Os filhos são mortos no fim, mesmo quando um teste falha.
// Uso: node tools/teste-disco.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const assert = require('node:assert');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const TEMPO_LIMITE = 30000;
const vivos = [];   // filhos ainda não encerrados
const pastas = [];  // pastas temporárias criadas

after(() => {
  for (const p of vivos) { try { p.kill('SIGKILL'); } catch (e) { /* já saiu */ } }
  for (const d of pastas) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* segue */ } }
});

function temp(nome) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-disco-' + nome + '-')));
  pastas.push(d);
  return d;
}

// Os cenários são funções sem fechamento: rodam igual no processo normal e dentro do filho restrito (que as
// recebe pelo texto). Recebem `m` com os módulos, a pasta de trabalho e `restrito`.
const CENARIOS = {
  troca: async (m) => {
    const arq = m.path.join(m.pasta, 'dados.json');
    m.fs.writeFileSync(arq, 'versão antiga');
    m.arquivo.gravarArquivoSeguro(arq, 'versão nova com acentuação: ção, ã, é');
    m.assert.strictEqual(m.fs.readFileSync(arq, 'utf8'), 'versão nova com acentuação: ção, ã, é');
    m.assert.ok(!m.fs.existsSync(arq + '.tmp'), 'sobrou .tmp');
    const grande = 'ç'.repeat(1536 * 1024); // 3 MiB em UTF-8
    m.arquivo.gravarArquivoSeguro(arq, grande);
    m.assert.strictEqual(m.fs.statSync(arq).size, 3 * 1024 * 1024);
    m.assert.ok(m.fs.readFileSync(arq, 'utf8') === grande, 'conteúdo de 3 MB não bate');
    m.assert.ok(!m.fs.existsSync(arq + '.tmp'), 'sobrou .tmp no arquivo grande');
    return null;
  },

  diario: async (m) => {
    const lote = (seq) => JSON.stringify({ seq, em: '2026-12-28T10:00:00.000Z', ops: [{ op: 'set', coll: 'clientes', id: 'c' + seq, data: { nome: 'Cliente ' + seq } }] });
    const d = m.diarioMod.criar(m.pasta);
    try {
      for (const seq of [1, 2, 3]) d.escrever(lote(seq));
      d.cortar();
      d.escrever(lote(4));
      const r = d.ler(0);
      m.assert.deepStrictEqual(r.lotes.map((o) => o.seq), [1, 2, 3, 4]);
      m.assert.deepStrictEqual(r.avisos, []);
      return r.lotes.map((o) => o.seq);
    } finally { d.fechar(); }
  },

  diario_falha: async (m) => {
    const lote = (seq) => JSON.stringify({ seq, em: '2026-12-28T10:00:00.000Z', ops: [{ op: 'set', coll: 'clientes', id: 'c' + seq, data: { nome: 'Cliente ' + seq } }] });
    const flag = m.path.join(m.pasta, 'teste-falha-diario');
    const d = m.diarioMod.criar(m.pasta, { teste: true });
    try {
      d.escrever(lote(1));
      m.fs.writeFileSync(flag, '');
      let falhou = false;
      try { d.escrever(lote(2)); } catch (e) { falhou = true; }
      m.assert.strictEqual(falhou, true, 'a gravação com falha simulada devia falhar');
      m.fs.unlinkSync(flag);
      d.escrever(lote(2));
      const r = d.ler(0);
      m.assert.deepStrictEqual(r.lotes.map((o) => o.seq), [1, 2], 'o lote falho ficou no diário');
      m.assert.deepStrictEqual(r.avisos, [], 'sobrou pedaço do lote falho');
      return r.lotes.map((o) => o.seq);
    } finally { d.fechar(); }
  },

  gravar_com_sync: async (m) => {
    const arq = m.path.join(m.pasta, 'grande.json');
    const grande = 'ç'.repeat(1536 * 1024); // 3 MiB
    await new Promise((ok, no) => m.disco.gravarComSync(arq, grande, (e) => (e ? no(e) : ok())));
    m.assert.strictEqual(m.fs.statSync(arq).size, 3 * 1024 * 1024);
    m.assert.ok(m.fs.readFileSync(arq, 'utf8') === grande, 'conteúdo de 3 MB não bate');
    const erro = await new Promise((ok) => m.disco.gravarComSync(m.path.join(m.pasta, 'nao-existe', 'x.json'), 'a', (e) => ok(e)));
    m.assert.ok(erro, 'pasta inexistente devia dar erro no cb');
    m.assert.strictEqual(erro.code, 'ENOENT');
    return { codigo: erro.code };
  },

  forcar_aberto: async (m) => {
    const sha = (b) => m.crypto.createHash('sha256').update(b).digest('hex');
    const arq = m.path.join(m.pasta, 'projeto.axarq.tmp');
    const buf = Buffer.alloc(2.5 * 1024 * 1024); // 2,5 MiB: passa do pedaço de 1 MiB
    for (let i = 0; i < buf.length; i++) buf[i] = (i * 31) & 0xff;
    m.fs.writeFileSync(arq, buf);
    await m.disco.forcarArquivoAberto(arq);
    m.assert.ok(sha(m.fs.readFileSync(arq)) === sha(buf), 'o conteúdo mudou ao forçar');
    m.assert.ok(!m.fs.existsSync(arq + '.sinc'), 'sobrou .sinc');
    let codigo = null;
    try { await m.disco.forcarArquivoAberto(arq + '-nao-existe'); } catch (e) { codigo = e.code; }
    m.assert.strictEqual(codigo, 'ENOENT');
    return { sha256: sha(buf) };
  },

  mensagens: async (m) => {
    const dir = m.path.join(m.pasta, 'whatsapp');
    const msgs = m.mensagens.criar(dir);
    msgs.registrar({ dir: 'entrada', conversa: 'alfa', autor: 'Cliente de teste', numero: '5500000000000', tipo: 'texto',
      texto: 'olá, teste', metaId: 'meta-1', em: '2026-12-28T10:00:00.000Z' });
    msgs.registrar({ dir: 'saida', conversa: 'alfa', autor: 'Equipe de teste', numero: '5500000000000', tipo: 'texto',
      texto: 'resposta de teste', em: '2026-12-28T10:01:00.000Z' });
    const linhas = m.fs.readFileSync(m.path.join(dir, 'mensagens-2026-12.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    m.assert.deepStrictEqual(linhas.map((x) => x.texto), ['olá, teste', 'resposta de teste']);
    m.assert.ok(msgs.jaVisto('meta-1'), 'o id recebido devia estar lembrado');
    return { linhas: linhas.length };
  },

  forcar_pasta: async (m) => {
    // pasta que não existe: não estoura. Pasta existente: no restrito deixa o .sinc; no normal não cria nada
    m.disco.forcarPasta(m.path.join(m.pasta, 'nao-existe'));
    m.disco.forcarPasta(m.pasta);
    const sinc = m.fs.existsSync(m.path.join(m.pasta, '.sinc'));
    m.assert.strictEqual(sinc, m.restrito, 'o .sinc devia existir só no modo restrito');
    return { sinc };
  },

  // só no restrito: o fsync direto é recusado (é o motivo deste módulo). Se um Node novo deixar, o teste registra.
  fsync_direto: async (m) => {
    const fd = m.disco.abrirParaGravar(m.path.join(m.pasta, 'direto.txt'));
    try {
      m.disco.escreverTudo(fd, 'teste');
      try { m.fs.fsyncSync(fd); return { liberado: true }; }
      catch (e) { m.assert.strictEqual(e.code, 'ERR_ACCESS_DENIED'); return { liberado: false, codigo: e.code }; }
    } finally { m.fs.closeSync(fd); }
  },

  // só no restrito, Linux: o descritor de abrirParaGravar e de abrirParaAcrescentar tem o bit O_SYNC
  o_sync: async (m) => {
    const BIT_SYNC = 0o4010000;
    const flags = (fd) => {
      const linha = m.fs.readFileSync('/proc/self/fdinfo/' + fd, 'utf8').split('\n').find((l) => l.startsWith('flags:'));
      return parseInt(linha.split(':')[1].trim(), 8);
    };
    const a = m.disco.abrirParaGravar(m.path.join(m.pasta, 'gravar.txt'));
    let fa; try { fa = flags(a); } finally { m.fs.closeSync(a); }
    const b = m.disco.abrirParaAcrescentar(m.path.join(m.pasta, 'acrescentar.txt'));
    let fb; try { fb = flags(b); } finally { m.fs.closeSync(b); }
    m.assert.ok((fa & BIT_SYNC) === BIT_SYNC, 'abrirParaGravar sem O_SYNC');
    m.assert.ok((fb & BIT_SYNC) === BIT_SYNC, 'abrirParaAcrescentar sem O_SYNC');
    return { gravar: true, acrescentar: true };
  },
};

function modulosDoProcesso(pasta) {
  return {
    fs, path: require('path'), crypto: require('crypto'), assert, pasta, restrito: false,
    disco: require(path.join(PASTA, 'disco.js')),
    arquivo: require(path.join(PASTA, 'arquivo.js')),
    diarioMod: require(path.join(PASTA, 'diario.js')),
    mensagens: require(path.join(PASTA, 'whatsapp', 'mensagens.js')),
  };
}

// o filho restrito recebe o cenário pelo texto e os módulos pelo caminho do servidor
function scriptFilho(nome, pasta) {
  const S = (x) => JSON.stringify(x);
  return [
    "'use strict';",
    `const cenario = (${CENARIOS[nome].toString()});`,
    'const m = {',
    "  fs: require('fs'), path: require('path'), crypto: require('crypto'), assert: require('assert'),",
    `  pasta: ${S(pasta)}, restrito: true,`,
    `  disco: require(${S(path.join(PASTA, 'disco.js'))}),`,
    `  arquivo: require(${S(path.join(PASTA, 'arquivo.js'))}),`,
    `  diarioMod: require(${S(path.join(PASTA, 'diario.js'))}),`,
    `  mensagens: require(${S(path.join(PASTA, 'whatsapp', 'mensagens.js'))}),`,
    '};',
    'cenario(m).then(',
    "  (r) => { process.stdout.write('RESULTADO ' + JSON.stringify(r === undefined ? null : r) + '\\n'); },",
    "  (e) => { process.stderr.write('FALHOU: ' + String((e && e.stack) || e).slice(0, 2000) + '\\n'); process.exitCode = 1; });",
  ].join('\n');
}

function filho(nome, pasta, extra) {
  const script = path.join(pasta, 'filho-' + nome + '.js');
  fs.writeFileSync(script, scriptFilho(nome, pasta));
  const args = ['--permission', '--allow-fs-read=' + PASTA, '--allow-fs-read=' + pasta, '--allow-fs-write=' + pasta]
    .concat(extra, [script]);
  return new Promise((ok) => {
    const p = spawn(process.execPath, args, { cwd: pasta, stdio: ['ignore', 'pipe', 'pipe'] });
    vivos.push(p);
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    const tmr = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* já saiu */ } }, TEMPO_LIMITE);
    p.on('close', (codigo) => {
      clearTimeout(tmr);
      vivos.splice(vivos.indexOf(p), 1);
      ok({ codigo, out, err });
    });
  });
}

// roda um cenário no modo pedido; devolve o que o cenário devolveu (o filho devolve pela saída)
async function rodar(nome, restrito, extra) {
  const pasta = temp(nome + (restrito ? '-restrito' : '-normal'));
  if (!restrito) {
    const r = await CENARIOS[nome](modulosDoProcesso(pasta));
    return r === undefined ? null : r;
  }
  const r = await filho(nome, pasta, extra || []);
  assert.strictEqual(r.codigo, 0, 'o filho restrito falhou (' + nome + '):\n' + r.err.trim());
  const linha = r.out.split('\n').find((l) => l.startsWith('RESULTADO '));
  assert.ok(linha, 'o filho restrito não devolveu o resultado (' + nome + ')');
  return JSON.parse(linha.slice('RESULTADO '.length));
}

const TITULOS = {
  troca: '1 gravarArquivoSeguro troca o arquivo, aceita acento e 3 MB, sem .tmp sobrando',
  diario: '2 diário: 3 escritas, corte, mais 1, ler devolve as 4 na ordem',
  diario_falha: '3 diário: lote com falha simulada não fica e o próximo entra',
  gravar_com_sync: '4 gravarComSync grava 3 MB e erro de pasta inexistente chega no cb',
  forcar_aberto: '5 forcarArquivoAberto mantém o conteúdo (sha256 igual)',
  mensagens: '7 mensagens.registrar grava as linhas e lembra o id recebido',
  forcar_pasta: '9 forcarPasta não estoura e só no restrito deixa o .sinc',
};
for (const nome of Object.keys(TITULOS)) {
  test(TITULOS[nome] + ' [normal]', () => rodar(nome, false));
  test(TITULOS[nome] + ' [restrito]', () => rodar(nome, true));
}

test('6 no restrito, fsync direto falha com ERR_ACCESS_DENIED (motivo do disco.js)', async (t) => {
  const r = await rodar('fsync_direto', true);
  if (r.liberado) t.diagnostic('este Node deixou o fsync direto no modo restrito: o motivo do disco.js mudou');
  else assert.strictEqual(r.codigo, 'ERR_ACCESS_DENIED');
});

test('8 no restrito (Linux): o descritor de abrirParaGravar e de abrirParaAcrescentar tem O_SYNC',
  { skip: process.platform !== 'linux' && 'só Linux tem /proc/self/fdinfo' },
  async () => {
    const r = await rodar('o_sync', true, ['--allow-fs-read=/proc']);
    assert.deepStrictEqual(r, { gravar: true, acrescentar: true });
  });
