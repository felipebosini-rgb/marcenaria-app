// Fase 1 do financeiro (dinheiro seguro): diário antes da memória, quedas com kill -9, linha quebrada, lote tudo ou nada,
// chave de operação (X-Op), versão (X-Versao), importação sem as coleções do servidor, perfis e recorte por perfil
// (/api/all, /api/changes op a op, /api/export), fila do navegador com 423 e recarga quando a versão do servidor muda.
// Liga o servidor de verdade (no computador e na nuvem) e roda web/shim.js num navegador mínimo.
// Uso: node tools/teste-fase1.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
let porta = 19500 + Math.floor(Math.random() * 150);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kl-fase1-'));
const chaveOp = () => 'op' + crypto.randomBytes(12).toString('hex');

// ---------- servidor no computador (sem login: pedidos de 127.0.0.1 são do escritório) ----------
async function liga(dados, env) {
  const p0 = porta++;
  const cfgArq = path.join(dados, 'config.json');
  if (!fs.existsSync(cfgArq)) fs.writeFileSync(cfgArq, JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222' }));
  else { const c = JSON.parse(fs.readFileSync(cfgArq, 'utf8')); c.porta = p0; fs.writeFileSync(cfgArq, JSON.stringify(c)); }
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TESTE_DIARIO: '1' }, env || {}) });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 100; i++) {
    await esp(50);
    if (saiu !== null) throw new Error('o servidor fechou: ' + log);
    const m = /localhost:(\d+)/.exec(log);
    if (m) return { proc, porta: Number(m[1]), log: () => log, saiu: () => saiu };
  }
  throw new Error('o servidor não ligou: ' + log);
}
function desliga(s, sinal) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill(sinal || 'SIGTERM'); });
}
function pedido(s, metodo, caminho, corpo, h) {
  return new Promise((ok) => {
    const headers = Object.assign({ 'content-type': 'application/json' }, h || {});
    const rq = http.request({ host: '127.0.0.1', port: s.porta, path: caminho, method: metodo, headers }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    if (corpo !== undefined) rq.write(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
    rq.end();
  });
}
const op = (s, o, h) => pedido(s, 'POST', '/api/op', o, h);
const tudo = async (s) => (await pedido(s, 'GET', '/api/all')).j;

async function testesLocal() {
  const dados = novaPasta();
  let s = await liga(dados);

  // ---------- 1. queda com kill -9 logo depois da resposta, 20 vezes em pontos diferentes ----------
  // A gravação do db.json sai 300 ms depois da última alteração: as esperas caem antes, durante e depois dela
  // (e depois do corte do diário), e cada rodada também altera e apaga o que veio das anteriores.
  const esperado = {}; const apagados = new Set(); const problemas = [];
  const ESPERAS = [0, 5, 120, 250, 290, 300, 310, 320, 340, 400, 450, 600, 0, 30, 295, 305, 315, 330, 700, 1000];
  for (let i = 0; i < 20; i++) {
    const n = 1 + (i % 4);
    for (let j = 0; j < n; j++) {
      if (j === n - 1) await esp(ESPERAS[i]);
      const id = 'k' + i + '-' + j;
      const r = await op(s, { op: 'set', coll: 'clientes', id, data: { nome: 'Cliente ' + i + '.' + j, n: j } });
      if (r.s === 200) esperado[id] = 'Cliente ' + i + '.' + j; else problemas.push(id + ': ' + r.s);
    }
    if (i >= 1) { const id = 'k' + (i - 1) + '-0'; const r = await op(s, { op: 'update', coll: 'clientes', id, data: { nome: esperado[id] + ' alterado' } }); if (r.s === 200) esperado[id] += ' alterado'; }
    if (i >= 2 && i % 3 === 0) { const id = 'k' + (i - 2) + '-0'; const r = await op(s, { op: 'delete', coll: 'clientes', id }); if (r.s === 200) { delete esperado[id]; apagados.add(id); } }
    // a última gravação da rodada, e o kill -9 assim que a resposta chega
    const id = 'ultimo-' + i;
    const r = await op(s, { op: 'set', coll: 'clientes', id, data: { nome: 'Último ' + i } });
    s.proc.kill('SIGKILL');
    if (r.s === 200) esperado[id] = 'Último ' + i; else problemas.push(id + ': ' + r.s);
    await desliga(s);
    s = await liga(dados);
    const a = await tudo(s);
    for (const [k, v] of Object.entries(esperado)) if (!a.cols.clientes[k] || a.cols.clientes[k].nome !== v) problemas.push('rodada ' + i + ': ' + k + ' esperado "' + v + '", veio ' + JSON.stringify(a.cols.clientes[k] && a.cols.clientes[k].nome));
    for (const k of apagados) if (a.cols.clientes[k]) problemas.push('rodada ' + i + ': ' + k + ' voltou depois de apagado');
  }
  confere('20 quedas (kill -9 logo depois da resposta, em pontos diferentes): tudo o que foi confirmado está lá ao religar (' + Object.keys(esperado).length + ' clientes, ' + apagados.size + ' apagados)', !problemas.length, problemas.slice(0, 5).join(' | '));
  const a1 = await tudo(s);
  confere('todo documento gravado tem versão v (número da gravação)', Object.values(a1.cols.clientes).every((d) => Number.isInteger(d.v) && d.v > 0 && d.v <= a1.seq), JSON.stringify(Object.values(a1.cols.clientes).slice(0, 2)));

  // ---------- 1b. gravação imediata (importação) no meio da gravação de 300 ms, e queda logo depois ----------
  // A gravação em segundo plano não pode trocar o db.json por um mais velho depois da gravação imediata, nem cortar o
  // diário duas vezes (revisão da PR #7, achado 1). 12 rodadas, com a importação caindo antes, durante e depois.
  {
    const esp1b = {}; const prob1b = [];
    const MEIO = [280, 290, 295, 298, 300, 302, 305, 310, 315, 320, 330, 350];
    for (let i = 0; i < MEIO.length; i++) {
      const rs = [];
      for (let j = 0; j < 5; j++) rs.push(op(s, { op: 'set', coll: 'clientes', id: 'g' + i + '-' + j, data: { nome: 'G' + i + '.' + j } }).then((r) => ({ r, id: 'g' + i + '-' + j, nome: 'G' + i + '.' + j })));
      for (const x of await Promise.all(rs)) if (x.r.s === 200) esp1b[x.id] = x.nome; else prob1b.push(x.id + ': ' + x.r.s);
      await esp(MEIO[i]);
      const imp = pedido(s, 'POST', '/api/import', { cols: { clientes: { ['imp' + i]: { nome: 'Imp ' + i } } } });
      const dep = op(s, { op: 'set', coll: 'clientes', id: 'depois' + i, data: { nome: 'Depois ' + i } });
      const [ri, rd] = await Promise.all([imp, dep]);
      if (ri.s === 200) esp1b['imp' + i] = 'Imp ' + i; else prob1b.push('imp' + i + ': ' + ri.s + ' ' + ri.t);
      if (rd.s === 200) esp1b['depois' + i] = 'Depois ' + i;
      const rf = await op(s, { op: 'set', coll: 'clientes', id: 'fim' + i, data: { nome: 'Fim ' + i } });
      if (rf.s === 200) esp1b['fim' + i] = 'Fim ' + i;
      await esp(i % 3 === 0 ? 0 : 40 * (i % 4));
      s.proc.kill('SIGKILL'); await desliga(s);
      s = await liga(dados);
      if (/pulou/i.test(s.log())) prob1b.push('rodada ' + i + ': o diário parou ("pulou")');
      const a = await tudo(s);
      for (const [k, v] of Object.entries(esp1b)) if (!a.cols.clientes[k] || a.cols.clientes[k].nome !== v) prob1b.push('rodada ' + i + ': ' + k + ' sumiu');
    }
    confere('importação (gravação imediata) no meio da gravação em segundo plano + queda: nada confirmado se perde (' + Object.keys(esp1b).length + ' clientes, 12 rodadas)', !prob1b.length, prob1b.slice(0, 5).join(' | '));
  }

  // ---------- 1c. falha de disco na primeira partida depois da atualização (achado 2) ----------
  // db.json no formato antigo (sem v) força a migração (seq + 1); com o db.json.tmp ocupado a gravação ao ligar falha.
  // A gravação seguinte entra no diário e, depois de uma queda e com o disco de volta, precisa estar lá.
  {
    const d2 = novaPasta();
    let s2 = await liga(d2);
    await op(s2, { op: 'set', coll: 'clientes', id: 'velho', data: { nome: 'Velho' } });
    await desliga(s2);
    const arq = path.join(d2, 'db.json');
    const db0 = JSON.parse(fs.readFileSync(arq, 'utf8'));
    for (const c of Object.keys(db0.cols)) for (const d of Object.values(db0.cols[c])) if (d && typeof d === 'object') delete d.v;
    fs.writeFileSync(arq, JSON.stringify(db0));
    fs.mkdirSync(arq + '.tmp');
    s2 = await liga(d2);
    const falhouAoLigar = /Erro ao gravar os dados ao ligar/.test(s2.log());
    // versão depois da falha: tela A e tela B com a mesma versão; a segunda gravação precisa voltar 409 (revisão do 7863e43)
    const t0 = await tudo(s2);
    const vVelho = t0.cols.clientes.velho.v;
    const vOk = Object.values(t0.cols.clientes).every((d) => !Number.isInteger(d.v) || d.v <= t0.seq);
    const rb = await op(s2, { op: 'update', coll: 'clientes', id: 'velho', data: { tel: 'B' } }, { 'x-versao': String(vVelho) });
    const ra = await op(s2, { op: 'update', coll: 'clientes', id: 'velho', data: { tel: 'A' } }, { 'x-versao': String(vVelho) });
    confere('falha ao ligar: versões nunca acima do número do banco, e duas telas com a mesma versão → a segunda recebe 409', vOk && rb.s === 200 && ra.s === 409, 'v=' + vVelho + ' seq=' + t0.seq + ' B=' + rb.s + ' A=' + ra.s);
    const rn = await op(s2, { op: 'set', coll: 'clientes', id: 'novo', data: { nome: 'Novo' } });
    s2.proc.kill('SIGKILL'); await desliga(s2);
    fs.rmdirSync(arq + '.tmp');
    s2 = await liga(d2);
    const a2 = await tudo(s2);
    confere('falha de disco na primeira partida (migração da versão): a gravação seguinte não se perde e o diário não para', falhouAoLigar && rn.s === 200 && a2.cols.clientes.novo && a2.cols.clientes.novo.nome === 'Novo' && a2.cols.clientes.velho && a2.cols.clientes.velho.tel === 'B' && !/pulou/i.test(s2.log()), 'falhou ao ligar=' + falhouAoLigar + ' resp=' + rn.s + ' log=' + s2.log().slice(-300));
    await desliga(s2);
    // e se nem o diário gravar ao ligar: a migração é desfeita na memória (sem v), e nada pula nem repete
    const d3 = novaPasta();
    let s3 = await liga(d3);
    await op(s3, { op: 'set', coll: 'clientes', id: 'velho', data: { nome: 'Velho' } });
    await desliga(s3);
    const arq3 = path.join(d3, 'db.json');
    const db3 = JSON.parse(fs.readFileSync(arq3, 'utf8'));
    for (const c of Object.keys(db3.cols)) for (const d of Object.values(db3.cols[c])) if (d && typeof d === 'object') delete d.v;
    fs.writeFileSync(arq3, JSON.stringify(db3));
    fs.mkdirSync(arq3 + '.tmp');
    fs.writeFileSync(path.join(d3, 'teste-falha-diario'), '1');
    s3 = await liga(d3);
    const t3 = await tudo(s3);
    const semV = !Number.isInteger(t3.cols.clientes.velho.v) && t3.seq === db3.seq;
    fs.unlinkSync(path.join(d3, 'teste-falha-diario'));
    const r3 = await op(s3, { op: 'set', coll: 'clientes', id: 'novo3', data: { nome: 'Novo3' } });
    s3.proc.kill('SIGKILL'); await desliga(s3);
    fs.rmdirSync(arq3 + '.tmp');
    s3 = await liga(d3);
    const a3 = await tudo(s3);
    confere('falha do disco e do diário ao ligar: migração desfeita na memória, a gravação seguinte não se perde', semV && r3.s === 200 && a3.cols.clientes.novo3 && !/pulou/i.test(s3.log()), 'semV=' + semV + ' seq=' + t3.seq + '/' + db3.seq + ' r=' + r3.s + ' log=' + s3.log().slice(-300));
    await desliga(s3);
  }

  // ---------- 2. linha quebrada no fim do diário (queda no meio da escrita) ----------
  let r = await op(s, { op: 'set', coll: 'clientes', id: 'antes-da-quebra', data: { nome: 'Antes' } });
  s.proc.kill('SIGKILL'); await desliga(s);
  const DIARIO = path.join(dados, 'diario.jsonl');
  fs.appendFileSync(DIARIO, '{"seq":' + (a1.seq + 50) + ',"em":1,"ops":[{"op":"set","coll":"clientes","id":"quebrado","data":{"nome":"pela me');
  s = await liga(dados);
  let a = await tudo(s);
  let av = (await pedido(s, 'GET', '/api/avisos')).j.avisos.map((x) => x.texto).join(' | ');
  confere('linha quebrada no fim do diário: descartada com aviso, o que veio antes fica', r.s === 200 && a.cols.clientes['antes-da-quebra'] && !a.cols.clientes.quebrado && /pela metade/.test(av), av);
  r = await op(s, { op: 'set', coll: 'clientes', id: 'depois-da-quebra', data: { nome: 'Depois' } });
  s.proc.kill('SIGKILL'); await desliga(s); s = await liga(dados);
  a = await tudo(s);
  confere('depois da linha quebrada, a gravação seguinte também sobrevive a outra queda', r.s === 200 && a.cols.clientes['depois-da-quebra'] && a.cols.clientes['antes-da-quebra'], JSON.stringify(Object.keys(a.cols.clientes).slice(-3)));

  // ---------- 3. salto na sequência do diário: para ali, avisa e guarda os diários ----------
  await desliga(s); // saída normal: tudo no db.json, diários apagados
  confere('saída normal apaga os diários (tudo está no db.json)', !fs.existsSync(DIARIO) && !fs.existsSync(path.join(dados, 'diario.anterior.jsonl')), fs.readdirSync(dados).join(','));
  const seqDb = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8')).seq;
  fs.writeFileSync(DIARIO, JSON.stringify({ seq: seqDb + 1, em: 1, ops: [{ op: 'set', coll: 'clientes', id: 'g1', data: { nome: 'G1' } }] }) + '\n' +
    JSON.stringify({ seq: seqDb + 3, em: 1, ops: [{ op: 'set', coll: 'clientes', id: 'g3', data: { nome: 'G3' } }] }) + '\n');
  s = await liga(dados);
  a = await tudo(s);
  av = (await pedido(s, 'GET', '/api/avisos')).j.avisos.map((x) => x.texto).join(' | ');
  const guardados = fs.readdirSync(path.join(dados, 'backup')).filter((f) => /guardado/.test(f));
  confere('diário com salto de número: aplica até o salto, para, avisa e guarda os diários em backup/', a.cols.clientes.g1 && !a.cols.clientes.g3 && /pulou/.test(av) && guardados.length >= 1, av + ' / ' + guardados.join(','));

  // ---------- 4. banco recuperado do backup: diário velho não é aplicado (seq incompatível) ----------
  await desliga(s);
  const seq2 = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8')).seq;
  fs.copyFileSync(path.join(dados, 'db.json'), path.join(dados, 'backup', 'db-2000-01-01.json'));
  fs.writeFileSync(DIARIO, JSON.stringify({ seq: seq2 + 1, em: 1, ops: [{ op: 'set', coll: 'clientes', id: 'velho', data: { nome: 'Do banco perdido' } }] }) + '\n');
  fs.writeFileSync(path.join(dados, 'db.json'), '{"seq": 12, "cols": {"clientes": {'); // danificado
  for (const f of fs.readdirSync(path.join(dados, 'backup'))) if (/^db-/.test(f) && f !== 'db-2000-01-01.json') fs.unlinkSync(path.join(dados, 'backup', f));
  s = await liga(dados);
  a = await tudo(s);
  av = (await pedido(s, 'GET', '/api/avisos')).j.avisos.map((x) => x.texto).join(' | ');
  confere('banco recuperado do backup: o diário do banco perdido fica guardado e não é aplicado', a.cols.clientes['antes-da-quebra'] && !a.cols.clientes.velho && a.seq > seq2 + 999000 && /não foi aplicado/.test(av), av);

  // ---------- 5. lote com 3 operações: tudo ou nada (falha de escrita simulada) ----------
  const FALHA = path.join(dados, 'teste-falha-diario');
  fs.writeFileSync(FALHA, '1');
  const antes = await tudo(s);
  r = await pedido(s, 'POST', '/api/import', { cols: { clientes: { b1: { nome: 'B1' }, b2: { nome: 'B2' }, b3: { nome: 'B3' } } } });
  const r1 = await op(s, { op: 'set', coll: 'clientes', id: 'b4', data: { nome: 'B4' } });
  a = await tudo(s);
  confere('falha ao gravar no diário: lote de 3 recusado inteiro (503) e a memória não muda', r.s === 503 && r.j.erro === 'gravacao' && r1.s === 503 && !a.cols.clientes.b1 && !a.cols.clientes.b2 && !a.cols.clientes.b3 && !a.cols.clientes.b4 && a.seq === antes.seq, r.s + ' ' + r.t + ' / ' + r1.s + ' seq ' + antes.seq + '→' + a.seq);
  fs.unlinkSync(FALHA);
  r = await pedido(s, 'POST', '/api/import', { cols: { clientes: { b1: { nome: 'B1' }, b2: { nome: 'B2' }, b3: { nome: 'B3' } } } });
  a = await tudo(s);
  const vs = ['b1', 'b2', 'b3'].map((k) => a.cols.clientes[k] && a.cols.clientes[k].v);
  confere('com o disco de volta: o mesmo lote de 3 entra numa gravação só (mesma versão nos três)', r.s === 200 && r.j.importados === 3 && vs[0] && vs[0] === vs[1] && vs[1] === vs[2], r.t + ' ' + JSON.stringify(vs));
  s.proc.kill('SIGKILL'); await desliga(s); s = await liga(dados);
  a = await tudo(s);
  av = (await pedido(s, 'GET', '/api/avisos')).j.avisos.map((x) => x.texto).join(' | ');
  confere('depois da queda: o lote está lá, o recusado não, e o pedaço da escrita que falhou foi cortado (sem linha danificada)', a.cols.clientes.b3 && !a.cols.clientes.b4 && !/danificada|metade/.test(av), av);

  // ---------- 6. chave de operação: repetida = mesma resposta, nada gravado de novo (também depois de religar) ----------
  const k = chaveOp();
  const c1 = await op(s, { op: 'set', coll: 'clientes', id: 'ch1', data: { nome: 'Com chave' } }, { 'x-op': k });
  const seqC1 = (await tudo(s)).seq;
  const c2 = await op(s, { op: 'set', coll: 'clientes', id: 'ch1', data: { nome: 'Reenvio' } }, { 'x-op': k });
  a = await tudo(s);
  confere('chave repetida: mesma resposta, nada gravado de novo', c1.s === 200 && c2.s === 200 && JSON.stringify(c1.j) === JSON.stringify(c2.j) && c2.h['x-op-repetida'] === '1' && a.seq === seqC1 && a.cols.clientes.ch1.nome === 'Com chave', c1.t + ' ' + c2.t + ' seq ' + seqC1 + '→' + a.seq);
  confere('chaves de operação nunca vão para a tela (/api/all)', !a.cols.chavesOp, Object.keys(a.cols).join(','));
  r = await op(s, { op: 'set', coll: 'clientes', id: 'outro', data: { nome: 'x' } }, { 'x-op': k });
  confere('a mesma chave noutro registro é recusada (409) sem gravar', r.s === 409 && r.j.erro === 'chave_repetida' && !(await tudo(s)).cols.clientes.outro, r.t);
  s.proc.kill('SIGKILL'); await desliga(s); s = await liga(dados);
  const c3 = await op(s, { op: 'set', coll: 'clientes', id: 'ch1', data: { nome: 'Depois da queda' } }, { 'x-op': k });
  a = await tudo(s);
  const seqQ = a.seq;
  confere('chave repetida depois de queda (kill -9) e religar: mesma resposta, nada gravado', c3.s === 200 && JSON.stringify(c3.j) === JSON.stringify(c1.j) && a.cols.clientes.ch1.nome === 'Com chave', c3.t);
  await desliga(s); s = await liga(dados);
  const c4 = await op(s, { op: 'set', coll: 'clientes', id: 'ch1', data: { nome: 'Depois de desligar' } }, { 'x-op': k });
  a = await tudo(s);
  confere('chave repetida depois de desligar normalmente e religar (chave no db.json): idem', c4.s === 200 && JSON.stringify(c4.j) === JSON.stringify(c1.j) && a.cols.clientes.ch1.nome === 'Com chave' && a.seq === seqQ, c4.t + ' seq ' + seqQ + '→' + a.seq);
  const db1 = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8'));
  confere('chavesOp guardada no db.json com a resposta e o registro', db1.cols.chavesOp[k] && db1.cols.chavesOp[k].alvo === 'clientes/ch1' && db1.cols.chavesOp[k].corpo.seq === c1.j.seq, JSON.stringify(db1.cols.chavesOp[k]));
  r = await op(s, { op: 'set', coll: 'chavesOp', id: k, data: { em: 1 } });
  confere('chavesOp não se grava por /api/op', r.s === 403 && r.j.erro === 'so_servidor', r.t);

  // ---------- 7. versão (X-Versao) ----------
  const v0 = a.cols.clientes.ch1.v;
  r = await op(s, { op: 'update', coll: 'clientes', id: 'ch1', data: { nome: 'Versão errada' } }, { 'x-versao': String(v0 + 1000) });
  confere('versão errada: 409 com a versão e o documento atuais, nada gravado', r.s === 409 && r.j.erro === 'versao' && r.j.v === v0 && r.j.atual && r.j.atual.nome === 'Com chave', r.t);
  r = await op(s, { op: 'update', coll: 'clientes', id: 'ch1', data: { nome: 'Versão certa' } }, { 'x-versao': String(v0) });
  const v1 = r.j && r.j.v;
  confere('versão certa grava e devolve a versão nova (= número da gravação)', r.s === 200 && v1 > v0 && v1 === r.j.seq && (await tudo(s)).cols.clientes.ch1.v === v1, r.t);
  r = await op(s, { op: 'delete', coll: 'clientes', id: 'ch1' }, { 'x-versao': String(v1) });
  confere('apagar com a versão certa: v 0', r.s === 200 && r.j.v === 0, r.t);
  r = await op(s, { op: 'update', coll: 'clientes', id: 'ch1', data: { nome: 'Tela velha' } }, { 'x-versao': String(v1) });
  confere('documento apagado: 409 com v 0 e atual vazio', r.s === 409 && r.j.erro === 'versao' && r.j.v === 0 && r.j.atual === null && !(await tudo(s)).cols.clientes.ch1, r.t);
  r = await op(s, { op: 'set', coll: 'clientes', id: 'ch1', data: { nome: 'Criado de novo' } }, { 'x-versao': '0' });
  confere('X-Versao 0 cria o que não existe; recriado tem versão maior que a de antes (versão global)', r.s === 200 && r.j.v > v1, r.t);

  // ---------- 8. importação sem as coleções do servidor ----------
  r = await pedido(s, 'POST', '/api/import', { cols: { notasFiscais: { nf1: { status: 'autorizada' } }, chavesOp: { [chaveOp()]: { em: Date.now() } }, clientes: { i1: { nome: 'Importado' } } } });
  a = await tudo(s);
  const nomes = r.j && r.j.ignoradas ? r.j.ignoradas.map((x) => x.colecao).sort().join(',') : '';
  confere('importação recusa notasFiscais e chavesOp (400) com a lista e não grava nada', r.s === 400 && r.j.erro === 'so_servidor' && nomes === 'chavesOp,notasFiscais' && !a.cols.clientes.i1, r.t);
  r = await pedido(s, 'POST', '/api/import?ignorar=1', { cols: { notasFiscais: { nf1: { status: 'autorizada' } }, clientes: { i1: { nome: 'Importado' } } } });
  a = await tudo(s);
  confere('com ?ignorar=1 importa o resto e diz o que ficou de fora', r.s === 200 && r.j.importados === 1 && r.j.ignoradas.length === 1 && a.cols.clientes.i1 && !a.cols.notasFiscais.nf1, r.t);
  r = await pedido(s, 'GET', '/api/export');
  confere('exportar (computador do servidor): tudo, menos as chaves de operação', r.s === 200 && r.j.cols.clientes.i1 && !r.j.cols.chavesOp && r.j.cols.contasPagar, Object.keys((r.j && r.j.cols) || {}).join(','));

  // ---------- 9. versão do servidor e tempo do fsync ----------
  r = await pedido(s, 'GET', '/api/ping');
  const ch = await pedido(s, 'GET', '/api/changes?since=0');
  confere('/api/ping e /api/changes devolvem a versão do programa', r.j && /^[0-9a-f]{12}$/.test(r.j.versao) && ch.j.versao === r.j.versao, r.t);
  const t0 = Date.now();
  for (let i = 0; i < 200; i++) await op(s, { op: 'set', coll: 'ocorrencias', id: 'f' + i, data: { texto: 'fsync ' + i } });
  const ms = (Date.now() - t0) / 200;
  const info = (await pedido(s, 'GET', '/api/info')).j;
  const d = info && info.diario;
  console.log('      tempo do fsync (diário, ' + (d && d.gravacoes) + ' gravações neste disco): médio ' + (d && d.fsyncMedioMs) + ' ms, máximo ' + (d && d.fsyncMaxMs) + ' ms; pedido /api/op inteiro: ' + ms.toFixed(2) + ' ms em média (' + os.platform() + ', ' + os.tmpdir() + ')');
  resultado.fsync = d; resultado.opMs = ms;
  confere('tempo do fsync medido pelo servidor (/api/info)', d && d.gravacoes >= 200 && d.fsyncMedioMs >= 0, JSON.stringify(info));
  await desliga(s);
}
const resultado = {};

// ---------- servidor na nuvem: perfis e recorte ----------
const DOM = 'gestao.teste.com.br';
async function ligaNuvem(dados) {
  const p0 = porta++;
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(p0),
  });
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  const s = { porta: p0, proc, log: () => log, saiu: () => saiu };
  for (let i = 0; i < 100; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await nv(s, 'GET', '/api/saude');
    if (r.s === 200) return s;
  }
  throw new Error('o servidor (nuvem) não ligou: ' + log);
}
function nv(s, metodo, caminho, corpo, cookie, extra) {
  return new Promise((ok) => {
    const h = Object.assign({ host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' }, extra || {});
    if (cookie) h.cookie = cookie;
    let b = null;
    if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: s.porta, method: metodo, path: caminho, headers: h }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  const c = String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return c;
}

async function testesNuvem() {
  const dados = novaPasta();
  // um perfil da empresa: só agenda (sem nenhuma permissão do financeiro)
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ perfis: [{ id: 'agenda', nome: 'Só agenda', perms: [] }, { id: 'orcamento', nome: 'Orçamentista', perms: ['proj.custo'] }, { id: 'leitor', nome: 'Só lê o financeiro', perms: ['fin.ver'] }] }));
  let s = await ligaNuvem(dados);
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  let r = await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
  r = await nv(s, 'POST', '/api/usuarios', { nome: 'Bia', usuario: 'bia', senha: 'bia-senha-boa-1', perfil: 'financeiro' }, adm);
  r = await nv(s, 'POST', '/api/usuarios', { nome: 'Caio', usuario: 'caio', senha: 'caio-senha-boa-1', perfil: 'agenda' }, adm);
  r = await nv(s, 'POST', '/api/usuarios', { nome: 'Duda', usuario: 'duda', senha: 'duda-senha-boa-1', perfil: 'orcamento' }, adm);
  r = await nv(s, 'POST', '/api/usuarios', { nome: 'Edu', usuario: 'edu', senha: 'edu-senha-boa-12', perfil: 'leitor' }, adm);
  const us = await nv(s, 'GET', '/api/usuarios', undefined, adm);
  const pf = (u) => (us.j.usuarios.find((x) => x.usuario === u) || {}).perfil;
  confere('usuários com perfil: administrador, escritório (padrão), financeiro e personalizado; a lista traz os perfis com as permissões em português',
    us.s === 200 && pf('felipe') === 'admin' && pf('ana') === 'escritorio' && pf('bia') === 'financeiro' && pf('caio') === 'agenda' && us.j.perfis.some((p) => p.id === 'agenda' && p.personalizado) && us.j.perfis.find((p) => p.id === 'escritorio').permsNomes[0].length > 10, us.t);

  // dados do administrador (com chave de operação: chavesOp fica com algo)
  const X = () => ({ 'x-op': chaveOp() });
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'orcamento', parcelas: [{ id: 'pc1', tipo: 'Entrada', valor: 1000 }], custo: { itens: [{ desc: 'MDF Branco TX', origem: 'ocl', qtd: 2, nomeSk: 'MDF Branco' }], perda: 15, folga: 10, mult: 2.2, total: 777 } } }, adm, X());
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'c1', data: { descricao: 'MDF', valor: 500 } }, adm, X());
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'notas', id: 'nt1', data: { chave: 'nt1', valor: 300, duplicatas: [{ nDup: '1', vDup: 300 }], emitente: { nome: 'Madeireira' }, itens: [{ n: 1, xProd: 'MDF 18', qCom: 2, vUnCom: 150, vProd: 300, custo: 300 }] } }, adm, X());
  const ana = await entra(s, 'ana', 'ana-senha-boa-1');
  const bia = await entra(s, 'bia', 'bia-senha-boa-1');
  const caio = await entra(s, 'caio', 'caio-senha-boa-1');

  r = await nv(s, 'GET', '/api/sessao', undefined, ana);
  confere('sessão devolve o perfil e as permissões resolvidas', r.j.perfil === 'escritorio' && JSON.stringify(r.j.perms) === '["agenda.editar","fin.receber"]' && r.j.admin === false, r.t);
  const aAna = (await nv(s, 'GET', '/api/all', undefined, ana)).j;
  const nAna = aAna.cols.notas.nt1;
  confere('/api/all, escritório: sem contas a pagar, nota de compra sem preço nem custo, parcelas do projeto ficam',
    !aAna.cols.contasPagar && !aAna.cols.chavesOp && nAna && nAna.valor === undefined && nAna.duplicatas === undefined && nAna.itens[0].custo === undefined && nAna.itens[0].vUnCom === undefined && nAna.itens[0].xProd === 'MDF 18' && aAna.cols.projetos.p1.parcelas.length === 1,
    JSON.stringify({ cols: Object.keys(aAna.cols), nota: nAna }));
  const aCaio = (await nv(s, 'GET', '/api/all', undefined, caio)).j;
  confere('/api/all, perfil sem receber: projeto sem parcelas', aCaio.cols.projetos.p1 && aCaio.cols.projetos.p1.parcelas === undefined && aCaio.cols.projetos.p1.nome === 'Cozinha' && !aCaio.cols.contasPagar, JSON.stringify(aCaio.cols.projetos.p1));
  const aBia = (await nv(s, 'GET', '/api/all', undefined, bia)).j;
  const aAdm = (await nv(s, 'GET', '/api/all', undefined, adm)).j;
  confere('/api/all, financeiro e administrador: tudo (menos as chaves de operação)', aBia.cols.contasPagar.c1 && aBia.cols.notas.nt1.valor === 300 && aAdm.cols.contasPagar.c1 && !aAdm.cols.chavesOp && !aBia.cols.chavesOp, Object.keys(aAdm.cols).join(','));

  // ---------- D28: custo do projeto e custo dos itens das notas só para proj.custo ----------
  const duda = await entra(s, 'duda', 'duda-senha-boa-1');
  const edu = await entra(s, 'edu', 'edu-senha-boa-12');
  const aDuda = (await nv(s, 'GET', '/api/all', undefined, duda)).j;
  const aEdu = (await nv(s, 'GET', '/api/all', undefined, edu)).j;
  confere('D28 /api/all: escritório e perfil sem proj.custo não recebem o custo do projeto; financeiro, administrador e orçamentista recebem',
    aAna.cols.projetos.p1.custo === undefined && aCaio.cols.projetos.p1.custo === undefined && aEdu.cols.projetos.p1.custo === undefined &&
    aBia.cols.projetos.p1.custo.total === 777 && aAdm.cols.projetos.p1.custo.total === 777 && aDuda.cols.projetos.p1.custo.total === 777 && aDuda.cols.projetos.p1.parcelas === undefined,
    JSON.stringify([aAna.cols.projetos.p1, aEdu.cols.projetos.p1, aDuda.cols.projetos.p1]));
  confere('D28 /api/all: nota de compra com fin.ver e sem proj.custo vem com valor e duplicatas, sem o custo de cada item; com proj.custo, com o custo',
    aEdu.cols.notas.nt1.valor === 300 && aEdu.cols.notas.nt1.duplicatas.length === 1 && aEdu.cols.notas.nt1.itens[0].custo === undefined && aEdu.cols.notas.nt1.itens[0].xProd === 'MDF 18' &&
    aDuda.cols.notas.nt1.itens[0].custo === 300 && aBia.cols.notas.nt1.itens[0].custo === 300,
    JSON.stringify([aEdu.cols.notas.nt1, aDuda.cols.notas.nt1]));
  // ---------- D27: resumo do financeiro (DAS, preço sugerido) e parâmetros ----------
  const fr = async (ck) => (await nv(s, 'GET', '/api/financeiro/resumo', undefined, ck)).s;
  const fc = async (ck) => (await nv(s, 'POST', '/api/financeiro/config', { precificacao: { margem: 0.2, comissao: 0, frete: 0 } }, ck));
  const rsm = { ana: await fr(ana), caio: await fr(caio), duda: await fr(duda), edu: await fr(edu), bia: await fr(bia), adm: await fr(adm) };
  confere('D27 /api/financeiro/resumo: escritório e perfil sem fin.ver nem proj.custo recebem 403; fin.ver ou proj.custo leem',
    rsm.ana === 403 && rsm.caio === 403 && rsm.duda === 200 && rsm.edu === 200 && rsm.bia === 200 && rsm.adm === 200, JSON.stringify(rsm));
  {
    // orçamentista (proj.custo sem fin.ver): só as porcentagens do preço, nada de faturamento, RBT12, valor do DAS nem despesas
    const rd = (await nv(s, 'GET', '/api/financeiro/resumo', undefined, duda)).j, ra = (await nv(s, 'GET', '/api/financeiro/resumo', undefined, adm)).j;
    const proibidos = ['rbt12', 'faturamentoMes', 'sugestaoRbt12', 'das', 'partilha', 'despesasFixasMes', 'faturamentoMedio', 'fixosAuto', 'mesesFaturamento', 'mesesDespesas', 'baseFaturamento', 'base'];
    const vaza = proibidos.filter((k) => (rd.das && k in rd.das) || (rd.precificacao && k in rd.precificacao));
    confere('D27 resumo do orçamentista: só porcentagens (margem, DAS em %), sem faturamento, RBT12, valor do DAS nem despesas; o administrador vê tudo',
      vaza.length === 0 && 'margem' in rd.precificacao && 'aliquota' in rd.das && 'rbt12' in ra.das && 'faturamentoMedio' in ra.precificacao, JSON.stringify({ vaza, rd }));
  }
  const cfgR = { ana: await fc(ana), duda: await fc(duda), edu: await fc(edu), bia: await fc(bia) };
  confere('D27 /api/financeiro/config: só fin.config grava (escritório, orçamentista e "só lê o financeiro": 403; financeiro: 200)',
    cfgR.ana.s === 403 && cfgR.duda.s === 403 && cfgR.edu.s === 403 && cfgR.edu.j.erro === 'sem_permissao' && cfgR.bia.s === 200,
    JSON.stringify(Object.fromEntries(Object.entries(cfgR).map(([k, v]) => [k, v.s + ' ' + v.t.slice(0, 80)]))));
  r = await nv(s, 'GET', '/api/financeiro/outra', undefined, ana);
  const r0 = await nv(s, 'GET', '/api/financeiro/outra', undefined, bia);
  confere('D27 outra rota /api/financeiro/*: sem permissão 403 (não revela), com permissão 404', r.s === 403 && r0.s === 404, r.s + ' ' + r0.s);

  // /api/changes operação por operação
  const s0 = aAna.seq;
  await nv(s, 'POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'c2', data: { descricao: 'Fita', valor: 80 } }, adm, X());
  await nv(s, 'POST', '/api/op', { op: 'update', coll: 'notas', id: 'nt1', data: { conferida: true } }, adm, X());
  await nv(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha planejada' } }, adm, X());
  await nv(s, 'POST', '/api/op', { op: 'delete', coll: 'contasPagar', id: 'c1' }, adm, X());
  const chAna = (await nv(s, 'GET', '/api/changes?since=' + s0, undefined, ana)).j;
  const chCaio = (await nv(s, 'GET', '/api/changes?since=' + s0, undefined, caio)).j;
  const chAdm = (await nv(s, 'GET', '/api/changes?since=' + s0, undefined, adm)).j;
  const opN = chAna.ops.find((o) => o.coll === 'notas'), opP = chAna.ops.find((o) => o.coll === 'projetos'), opPc = chCaio.ops.find((o) => o.coll === 'projetos');
  confere('/api/changes, escritório: op a op, sem as de contas a pagar (nem a exclusão), nota sem preço, sem lista inteira',
    chAna.full === false && chAna.ops.length === 2 && !chAna.ops.some((o) => o.coll === 'contasPagar' || o.coll === 'chavesOp') && opN.doc.conferida === true && opN.doc.valor === undefined && opP.doc.parcelas.length === 1 && chAna.seq === chAdm.seq,
    JSON.stringify(chAna));
  confere('D28 /api/changes: escritório recebe a operação do projeto sem o custo; administrador com o custo',
    opP.doc.custo === undefined && opPc.doc.custo === undefined && chAdm.ops.find((o) => o.coll === 'projetos').doc.custo.total === 777 && opN.doc.itens[0].custo === undefined, JSON.stringify([opP.doc, opN.doc]));
  confere('/api/changes, perfil sem receber: projeto sem parcelas; administrador recebe as 4 operações', opPc && opPc.doc.parcelas === undefined && opPc.doc.nome === 'Cozinha planejada' && chAdm.ops.length === 4 && chAdm.ops.some((o) => o.coll === 'contasPagar' && o.doc === null), JSON.stringify(chCaio.ops) + ' / ' + chAdm.ops.length);

  // /api/export pelo mesmo recorte
  const eAna = (await nv(s, 'GET', '/api/export', undefined, ana)).j;
  const eAdm = (await nv(s, 'GET', '/api/export', undefined, adm)).j;
  confere('/api/export: escritório exporta só o que vê; o administrador, tudo (sem as chaves de operação)',
    eAna && !eAna.cols.contasPagar && eAna.cols.notas.nt1.valor === undefined && !eAna.cols.chavesOp && eAdm.cols.contasPagar.c2 && eAdm.cols.notas.nt1.valor === 300 && !eAdm.cols.chavesOp, JSON.stringify(Object.keys((eAna || {}).cols || {})));
  const eEdu = (await nv(s, 'GET', '/api/export', undefined, edu)).j;
  confere('D28 /api/export: sem proj.custo, sem o custo do projeto nem o custo dos itens das notas; o administrador exporta com eles',
    eAna.cols.projetos.p1.custo === undefined && eEdu.cols.projetos.p1.custo === undefined && eEdu.cols.notas.nt1.itens[0].custo === undefined && eEdu.cols.notas.nt1.valor === 300 && eAdm.cols.projetos.p1.custo.total === 777 && eAdm.cols.notas.nt1.itens[0].custo === 300,
    JSON.stringify([eAna.cols.projetos.p1, eEdu.cols.notas.nt1]));

  // gravação: o que o perfil não vê, não grava
  r = await nv(s, 'POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'c3', data: { descricao: 'x', valor: 1 } }, ana);
  const r2 = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'notas', id: 'nt1', data: { valor: 1 } }, ana);
  confere('escritório não grava contas a pagar nem notas de compra (403)', r.s === 403 && r.j.erro === 'sem_permissao' && r2.s === 403, r.t + ' ' + r2.t);
  r = await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha da agenda', status: 'orcamento', parcelas: [] } }, caio);
  const pAdm = (await nv(s, 'GET', '/api/all', undefined, adm)).j.cols.projetos.p1;
  confere('perfil sem receber grava o projeto inteiro (set) sem apagar nem mudar as parcelas', r.s === 200 && pAdm.nome === 'Cozinha da agenda' && pAdm.parcelas.length === 1 && pAdm.parcelas[0].valor === 1000, JSON.stringify(pAdm));
  confere('D28 gravação (set) de quem não tem proj.custo preserva o custo gravado', pAdm.custo && pAdm.custo.total === 777 && pAdm.custo.itens.length === 1, JSON.stringify(pAdm));
  r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { obs: 'do escritório', custo: { total: 1, itens: [] } } }, ana);
  const rSet = await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha da agenda', status: 'orcamento', obs: 'do escritório', parcelas: [{ id: 'pc1', tipo: 'Entrada', valor: 1000 }] } }, ana);
  const pAdm2 = (await nv(s, 'GET', '/api/all', undefined, adm)).j.cols.projetos.p1;
  confere('D28 escritório (update com custo, e set sem custo) não muda nem apaga o custo; o resto grava', r.s === 200 && rSet.s === 200 && pAdm2.obs === 'do escritório' && pAdm2.custo.total === 777 && pAdm2.custo.itens.length === 1, JSON.stringify(pAdm2));
  r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { custo: Object.assign({}, pAdm2.custo, { total: 800 }) } }, duda);
  const pAdm3 = (await nv(s, 'GET', '/api/all', undefined, adm)).j.cols.projetos.p1;
  confere('D28 quem tem proj.custo grava o custo (e não mexe nas parcelas, que não vê)', r.s === 200 && pAdm3.custo.total === 800 && pAdm3.parcelas.length === 1, JSON.stringify(pAdm3));
  r = await nv(s, 'POST', '/api/cobranca/verificar', {}, caio);
  confere('perfil sem receber não mexe em boletos (403)', r.s === 403 && r.j.erro === 'sem_permissao', r.t);
  r = await nv(s, 'POST', '/api/op', { op: 'update', coll: 'projetos', id: 'p1', data: { nome: 'Velha' } }, ana, { 'x-versao': '1' });
  confere('versão errada na nuvem: 409 com o documento como o perfil o vê', r.s === 409 && r.j.erro === 'versao' && r.j.atual && r.j.atual.nome === 'Cozinha da agenda', r.t);

  // importação na nuvem (administrador)
  r = await nv(s, 'POST', '/api/import', { cols: { chavesOp: { [chaveOp()]: { em: Date.now() } }, notasFiscais: { x: {} } } }, adm);
  confere('importação na nuvem recusa chavesOp e notasFiscais (400)', r.s === 400 && r.j.erro === 'so_servidor' && r.j.ignoradas.length === 2, r.t);

  // mudança de perfil derruba a sessão
  r = await nv(s, 'PATCH', '/api/usuarios/caio', { perfil: 'financeiro' }, ana);
  confere('só o administrador muda perfil (escritório: 403)', r.s === 403, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perfil: 'financeiro' }, adm);
  const velha = await nv(s, 'GET', '/api/all', undefined, ana);
  const bia2 = await nv(s, 'GET', '/api/all', undefined, bia);
  const ana2 = await entra(s, 'ana', 'ana-senha-boa-1');
  const ses = (await nv(s, 'GET', '/api/sessao', undefined, ana2)).j;
  const aAna2 = (await nv(s, 'GET', '/api/all', undefined, ana2)).j;
  confere('mudar o perfil derruba a sessão dela (401); entrando de novo vem com as permissões novas; as outras sessões seguem',
    r.s === 200 && velha.s === 401 && bia2.s === 200 && ses.perfil === 'financeiro' && ses.perms.includes('fin.ver') && aAna2.cols.contasPagar && aAna2.cols.contasPagar.c2, r.t + ' ' + velha.s + ' ' + bia2.s + ' ' + JSON.stringify(ses));
  r = await nv(s, 'PATCH', '/api/usuarios/bia', { perfil: 'inexistente' }, adm);
  confere('perfil desconhecido é recusado (422)', r.s === 422 && r.j.erro === 'perfil', r.t);

  // usuário de antes dos perfis (só papel escritório) ganha o perfil escritório ao carregar
  await desliga(s);
  const arqU = path.join(dados, 'usuarios.json');
  const U = JSON.parse(fs.readFileSync(arqU, 'utf8'));
  U.usuarios.dani = Object.assign({}, U.usuarios.caio, { nome: 'Dani', papel: 'escritorio' }); delete U.usuarios.dani.perfil;
  delete U.usuarios.felipe.perfil;
  fs.writeFileSync(arqU, JSON.stringify(U));
  s = await ligaNuvem(dados);
  const U2 = JSON.parse(fs.readFileSync(arqU, 'utf8'));
  const adm2 = await entra(s, 'felipe', 'senha-forte-123');
  const l2 = (await nv(s, 'GET', '/api/usuarios', undefined, adm2)).j.usuarios;
  confere('usuário existente com papel escritório migra para o perfil escritório (e o administrador para admin)', U2.usuarios.dani.perfil === 'escritorio' && U2.usuarios.felipe.perfil === 'admin' && l2.find((u) => u.usuario === 'dani').perfil === 'escritorio', JSON.stringify(U2.usuarios.dani));
  await desliga(s);
}

// ---------- recorte das coleções da fase 2 (vista.js, sem servidor) ----------
function testesVista() {
  const cols = {
    titulos: { t1: { tipo: 'receber', valor: 1000, obs: 'interno' }, t2: { tipo: 'pagar', valor: 500 } },
    movimentos: { m1: { tipo: 'recebimento', tituloId: 't1', valor: 1000 }, m2: { tipo: 'pagamento', tituloId: 't2', valor: 500 }, m3: { tipo: 'estorno', tituloId: 't2', valor: 500 } },
    contasFin: { cf1: { nome: 'Sicredi', tipo: 'banco', saldoInicial: 99999, conta: '1234' } },
    extratos: { e1: { valor: 1 } }, fornecedores: { f1: { nome: 'Madeireira' } }, chavesOp: { opx: { em: 1 } }, clientes: { c1: { nome: 'Cliente' } },
  };
  const V = require(path.join(PASTA, 'vista.js')).criar(() => cols);
  const esc = new Set(['fin.receber']), nada = new Set(), tudo = new Set(['fin.receber', 'fin.ver', 'fin.pagar', 'fin.estornar', 'fin.aprovar', 'fin.config', 'proj.custo']);
  const ve = V.vistaCols(esc, cols);
  confere('fase 2, escritório: títulos só a receber e sem observação; movimentos só de receber; contas só nome e tipo; sem extratos, fornecedores e chaves',
    Object.keys(ve.titulos).join() === 't1' && ve.titulos.t1.obs === undefined && Object.keys(ve.movimentos).join() === 'm1' && JSON.stringify(ve.contasFin.cf1) === '{"nome":"Sicredi","tipo":"banco"}' && !ve.extratos && !ve.fornecedores && !ve.chavesOp && ve.clientes.c1, JSON.stringify(ve));
  const vn = V.vistaCols(nada, cols);
  confere('fase 2, perfil sem nenhuma permissão: nada do financeiro', !vn.titulos && !vn.movimentos && !vn.contasFin && vn.clientes.c1, Object.keys(vn).join(','));
  const vt = V.vistaCols(tudo, cols);
  confere('fase 2, administrador: tudo como está (sem cópia), menos as chaves de operação', vt.titulos === cols.titulos && vt.extratos === cols.extratos && !vt.chavesOp, Object.keys(vt).join(','));
  // título que deixa de ser visível (virou "a pagar"): vai como null, não some da lista de operações
  const o1 = V.opVista(esc, { seq: 9, coll: 'titulos', id: 't1', doc: { tipo: 'pagar', valor: 1000 } });
  const o2 = V.opVista(esc, { seq: 9, coll: 'extratos', id: 'e1', doc: { valor: 1 } });
  const o3 = V.opVista(tudo, { seq: 9, coll: 'chavesOp', id: 'opx', doc: { em: 1 } });
  const o4 = V.opVista(esc, { seq: 9, coll: 'titulos', id: 't9', doc: null });
  confere('op a op: documento que deixa de ser visível vai como null; coleção que o perfil não vê é omitida; exclusão passa', o1 && o1.doc === null && o1.id === 't1' && o2 === null && o3 === null && o4 && o4.doc === null, JSON.stringify([o1, o2, o3, o4]));
}

// ---------- fila do navegador (web/shim.js) num navegador mínimo ----------
function navegador(servidor, extra) {
  const ctx = {
    console, setTimeout, clearTimeout, setInterval: () => 0, Promise, JSON, Object, Array, String, Number, Math, Uint8Array, Error, Date,
    location: { search: '', reload() { ctx.recarregou = (ctx.recarregou || 0) + 1; } }, btoa: (x) => Buffer.from(x, 'binary').toString('base64'), unescape, encodeURIComponent, AbortController,
    crypto: { getRandomValues: (a) => crypto.randomFillSync(a) },
    localStorage: { getItem: () => '', setItem() {} }, indexedDB: { open() { throw new Error('sem idb'); } },
    document: { body: null, addEventListener() {}, hidden: false }, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    fetch: async (c, o) => { const r = await servidor(o.method, c, o.body, o.headers || {}); return { status: r.s, json: async () => r.j }; },
  };
  Object.assign(ctx, extra || {});
  ctx.window = ctx; ctx.addEventListener = () => {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'web', 'shim.js'), 'utf8'), ctx);
  return ctx;
}
async function testesFila() {
  const chaves = { c423: [], c409: [] };
  let bloqueado = true, versao = 'aaaaaaaaaaaa';
  const avisos = [];
  const srv = async (m, c, corpo, h) => {
    if (c.startsWith('/api/ping')) return { s: 200, j: { ok: true, versao } };
    if (c.startsWith('/api/changes')) return { s: 200, j: { seq: 1, versao, full: false, ops: [] } };
    if (c === '/api/op') {
      const o = JSON.parse(corpo);
      chaves[o.id] = (chaves[o.id] || []).concat([h['x-op']]);
      if (o.id === 'c423') return bloqueado ? { s: 423, j: { erro: 'ocupado' } } : { s: 200, j: { seq: 2, v: 2 } };
      if (o.id === 'c409') return { s: 409, j: { erro: 'versao', v: 7, atual: { nome: 'Do servidor', v: 7 }, mensagem: 'Este registro mudou enquanto você editava.' } };
      return { s: 200, j: { seq: 3, v: 3 } };
    }
    return { s: 404, j: null };
  };
  const w = navegador(srv, { toast: (t) => avisos.push(String(t)) });
  const db = await w.claude.use('db');
  await esp(50);
  await db.doc('clientes/c423').update({ nome: 'Espera' });
  for (let i = 0; i < 3; i++) { w.KlNet.agora(); await esp(80); }
  const tentou = chaves.c423.length;
  // o servidor foi atualizado enquanto a alteração espera: avisa e não recarrega ainda
  versao = 'bbbbbbbbbbbb';
  w.KlNet.agora(); await esp(80);
  const recarregouCedo = w.recarregou || 0;
  bloqueado = false;
  for (let i = 0; i < 3; i++) { w.KlNet.agora(); await esp(80); }
  const ks = chaves.c423;
  confere('fila: 423 não descarta; espera e tenta de novo com a mesma chave X-Op até entrar', tentou >= 2 && ks.length > tentou && ks.every((k) => k === ks[0]) && /^op[0-9a-f]{24}$/.test(ks[0]), JSON.stringify(ks));
  confere('versão nova do servidor com fila cheia: avisa e só recarrega depois que a fila esvaziou', recarregouCedo === 0 && w.recarregou === 1 && avisos.some((t) => /atualizado/.test(t)), 'cedo ' + recarregouCedo + ', depois ' + w.recarregou + ' ' + JSON.stringify(avisos));
  // §13.7 + item 9: a recarga por versão nova não joga fora formulário aberto com alteração não salva
  const RR = w.KlNet.regraRecarga;
  confere('regra da recarga (isolada): sem versão nova nada; fila ou saindo espera; formulário sujo adia; limpo recarrega',
    RR({ recarregar: false, fila: 0, formularioSujo: true }) === 'nada' && RR({ recarregar: true, fila: 2, formularioSujo: false }) === 'esperar_fila' &&
    RR({ recarregar: true, fila: 0, saindo: true }) === 'esperar_fila' && RR({ recarregar: true, fila: 1, formularioSujo: true }) === 'esperar_fila' &&
    RR({ recarregar: true, fila: 0, formularioSujo: true }) === 'adiar_formulario' && RR({ recarregar: true, fila: 0, formularioSujo: false }) === 'recarregar', 'regra');
  let sujo = true;
  w.klAlteracaoPendente = () => sujo;
  const antesSujo = w.recarregou || 0, avisosAntes = avisos.length;
  versao = 'cccccccccccc';
  for (let i = 0; i < 3; i++) { w.KlNet.agora(); await esp(80); }
  const recarregouSujo = (w.recarregou || 0) - antesSujo;
  const avisoVersao = avisos.slice(avisosAntes).filter((t) => /Há uma versão nova; salve e clique para atualizar/.test(t)).length;
  sujo = false;
  for (let i = 0; i < 2; i++) { w.KlNet.agora(); await esp(80); }
  confere('versão nova com formulário alterado aberto: não recarrega, avisa uma vez "Há uma versão nova; salve e clique para atualizar"; salvo/fechado, recarrega',
    recarregouSujo === 0 && avisoVersao === 1 && (w.recarregou || 0) - antesSujo === 1, 'sujo ' + recarregouSujo + ', avisos ' + avisoVersao + ', depois ' + ((w.recarregou || 0) - antesSujo));
  delete w.klAlteracaoPendente;
  let visto = null; db.doc('clientes/c409').onSnapshot((d) => { visto = d.data(); });
  await db.doc('clientes/c409').update({ nome: 'Da tela' });
  for (let i = 0; i < 3; i++) { w.KlNet.agora(); await esp(80); }
  // perfil trocado: o recorte muda e a cópia do navegador larga o que o perfil não vê mais
  let recorte = 'r1', pediuTudo = 0;
  const w2 = navegador(async (m, c) => {
    if (c.startsWith('/api/changes')) {
      const since = Number(c.split('since=')[1]);
      if (since === 0) return { s: 200, j: { seq: 5, recorte, full: true, cols: { contasPagar: { c1: { descricao: 'MDF' } }, clientes: { k1: { nome: 'K' } } } } };
      return { s: 200, j: { seq: 5, recorte, full: false, ops: [] } };
    }
    if (c.startsWith('/api/all')) { pediuTudo++; return { s: 200, j: { seq: 6, recorte, cols: { clientes: { k1: { nome: 'K' } } } } }; }
    return { s: 404, j: null };
  });
  const db2 = await w2.claude.use('db');
  let contas = null; db2.collection('contasPagar').onSnapshot((q) => { contas = q.docs.length; });
  for (let i = 0; i < 2; i++) { w2.KlNet.agora(); await esp(60); }
  const antesC = contas;
  recorte = 'r2';
  for (let i = 0; i < 2; i++) { w2.KlNet.agora(); await esp(60); }
  confere('perfil trocado (recorte novo): a tela pede a lista inteira e apaga do navegador o que não vê mais', antesC === 1 && contas === 0 && pediuTudo === 1, 'antes ' + antesC + ', depois ' + contas + ', /api/all ' + pediuTudo);
  confere('fila: 409 de versão é descartado com aviso visível (uma tentativa só) e a tela mostra o que está no servidor', chaves.c409.length === 1 && avisos.some((t) => /Não gravado/.test(t)) && visto && visto.nome === 'Do servidor', JSON.stringify({ tentativas: chaves.c409.length, avisos, visto }));
}

(async () => {
  testesVista();
  await testesFila();
  await testesLocal();
  await testesNuvem();
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nFase 1 OK: diário (quedas, linha quebrada, lote), chave de operação, versão, importação, perfis e recorte, fila e versão da tela.' +
    (resultado.fsync ? ' fsync médio ' + resultado.fsync.fsyncMedioMs + ' ms (máx. ' + resultado.fsync.fsyncMaxMs + ' ms).' : ''));
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
