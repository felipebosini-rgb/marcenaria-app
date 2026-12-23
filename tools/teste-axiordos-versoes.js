// Projeto do Axiordos guardado no servidor com versões (contrato M1-A): leitura do manifesto do .axarq, regras de envio e
// escolha (servidor/axiordos.js) e o servidor ligado de verdade (no computador, na queda, ao apagar, com coleção do futuro
// e na nuvem). Saída ok/FALHOU, código 1 com falha. Uso: node tools/teste-axiordos-versoes.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const axiordos = require(path.join(PASTA, 'axiordos.js'));
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
let porta = 20100 + Math.floor(Math.random() * 100);
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-axiordos-')); pastas.push(p); return p; };
async function roda(nome, fn) {
  try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); }
}

// ---------- montador de ZIP (só para o teste: as variações ruins saem daqui) ----------
// entradas: [{ nome, conteudo, metodo (8 padrão), ajuste: {crc, usize, csize, flags, lho} }]; fim: {disco, noDisco, entradas, tamDir, posDir}
function montaZip(entradas, fim, comentario) {
  fim = fim || {};
  comentario = comentario || Buffer.alloc(0);
  const locais = [], centrais = [];
  let pos = 0;
  for (const e of entradas) {
    const nome = Buffer.from(e.nome || 'manifesto.json', 'utf8');
    const bruto = Buffer.isBuffer(e.conteudo) ? e.conteudo : Buffer.from(e.conteudo || '', 'utf8');
    const metodo = e.metodo === undefined ? 8 : e.metodo;
    const comp = metodo === 8 ? zlib.deflateRawSync(bruto) : bruto;
    const crc = zlib.crc32(bruto);
    const a = Object.assign({ crc, usize: bruto.length, csize: comp.length, flags: 0, lho: pos }, e.ajuste || {});
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(a.flags, 6); loc.writeUInt16LE(metodo, 8);
    loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(bruto.length, 22); loc.writeUInt16LE(nome.length, 26);
    const bloco = Buffer.concat([loc, nome, comp]);
    locais.push(bloco);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(a.flags, 8); cen.writeUInt16LE(metodo, 10);
    cen.writeUInt32LE(a.crc, 16); cen.writeUInt32LE(a.csize, 20); cen.writeUInt32LE(a.usize, 24); cen.writeUInt16LE(nome.length, 28);
    cen.writeUInt32LE(a.lho, 42);
    centrais.push(Buffer.concat([cen, nome]));
    pos += bloco.length;
  }
  const cd = Buffer.concat(centrais);
  const reg = Buffer.alloc(22);
  reg.writeUInt32LE(0x06054b50, 0);
  reg.writeUInt16LE(fim.disco === undefined ? 0 : fim.disco, 4);
  reg.writeUInt16LE(0, 6);
  reg.writeUInt16LE(fim.noDisco === undefined ? entradas.length : fim.noDisco, 8);
  reg.writeUInt16LE(fim.entradas === undefined ? entradas.length : fim.entradas, 10);
  reg.writeUInt32LE(fim.tamDir === undefined ? cd.length : fim.tamDir, 12);
  reg.writeUInt32LE(fim.posDir === undefined ? pos : fim.posDir, 16);
  reg.writeUInt16LE(comentario.length, 20);
  return Buffer.concat(locais.concat([cd, reg, comentario]));
}
const uuidDe = (hex) => '00000000-0000-0000-0000-' + hex.padStart(12, '0');
const ID_P1 = uuidDe('a1'), ID_P2 = uuidDe('c3');
const JSON_BASE = { formato: 'axiordos-arq-projeto', versao_formato: 24, versao_programa: '0.1.0', criado_em: '2026-11-30T00:53:20Z',
  gravado_em: '2026-12-04T13:45:10Z', id_projeto: ID_P1, id_gravacao: uuidDe('b2') };
const manifestoJson = (mod) => JSON.stringify(Object.assign({}, JSON_BASE, mod));
// um .axarq mínimo com o manifesto dado (o servidor só lê o manifesto)
const arqDe = (mod, extra) => montaZip([Object.assign({ conteudo: manifestoJson(mod) }, extra || {})]);

// ---------- manifesto (funções puras sobre arquivo) ----------
let seqLeitura = 0;
const dirLeitura = novaPasta();
async function lerBytes(bytes) {
  const f = path.join(dirLeitura, 'a' + (seqLeitura++) + '.axarq');
  fs.writeFileSync(f, bytes);
  return axiordos.lerManifesto(f);
}
const ehRecusa = (e) => e instanceof axiordos.ErroAxiordos && e.status === 415 && e.codigo === 'arquivo_invalido';

async function testesManifesto() {
  const real = fs.readFileSync(FIXTURE);
  const m = await lerBytes(real).catch((e) => e);
  confere('exemplo real: formato 24, projeto e gravação com os ids certos',
    m.formato === 24 && m.idProjeto === ID_P1 && m.idGravacao === uuidDe('b2'), JSON.stringify(m));
  confere('exemplo real: gravado_em e programa', m.gravadoEm === '2026-12-04T13:45:10Z' && m.programa === '0.1.0', JSON.stringify(m));

  const texto = manifestoJson({});
  const aceitos = [
    ['método 0 (sem compressão)', montaZip([{ conteudo: texto, metodo: 0 }])],
    ['ZIP com comentário no fim', montaZip([{ conteudo: texto }], {}, Buffer.from('gerado por teste'))],
    ['ids em maiúsculas viram minúsculas', arqDe({ id_projeto: ID_P1.toUpperCase(), id_gravacao: uuidDe('B2') })],
  ];
  for (const [nome, bytes] of aceitos) {
    const r = await lerBytes(bytes).catch((e) => e);
    confere('aceita: ' + nome, r.formato === 24 && r.idProjeto === ID_P1 && r.idGravacao === uuidDe('b2'), JSON.stringify(r));
  }

  const recusados = [
    ['arquivo de texto', Buffer.from('isto não é um projeto, é um bilhete')],
    ['arquivo vazio', Buffer.alloc(0)],
    ['arquivo de poucos bytes', Buffer.from('PK\x03\x04abc')],
    ['ZIP sem manifesto.json', montaZip([{ nome: 'outro.txt', conteudo: 'oi' }])],
    ['dois manifesto.json', montaZip([{ conteudo: texto }, { conteudo: texto }])],
    ['manifesto de mais de 64 KB declarado', montaZip([{ conteudo: texto + ' '.repeat(70000) }])],
    ['bomba (tamanho declarado pequeno, conteúdo de 200 KB)', montaZip([{ conteudo: 'a'.repeat(200000), ajuste: { usize: 100 } }])],
    ['CRC-32 errado', montaZip([{ conteudo: texto, ajuste: { crc: 0x12345678 } }])],
    ['tamanho descompactado diferente do real', montaZip([{ conteudo: texto, ajuste: { usize: 10 } }])],
    ['criptografado (bit 0 das flags)', montaZip([{ conteudo: texto, ajuste: { flags: 1 } }])],
    ['método de compressão desconhecido', montaZip([{ conteudo: texto, metodo: 12 }])],
    ['método 0 com tamanhos diferentes', montaZip([{ conteudo: texto, metodo: 0, ajuste: { csize: 5 } }])],
    ['ZIP truncado (cortado no fim)', real.subarray(0, real.length - 100)],
    ['cabeçalho local fora do arquivo', montaZip([{ conteudo: texto, ajuste: { lho: 1000000 } }])],
    ['dados que passam do diretório', montaZip([{ conteudo: texto, ajuste: { csize: 999999 } }])],
    ['diretório fora do arquivo', montaZip([{ conteudo: texto }], { posDir: 5000000 })],
    ['diretório que passa do fim do diretório', montaZip([{ conteudo: texto }], { tamDir: 999 })],
    ['diretório de mais de 16 MB', montaZip([{ conteudo: texto }], { tamDir: 17 * 1024 * 1024 })],
    ['mais de um disco', montaZip([{ conteudo: texto }], { disco: 1 })],
    ['ZIP64 (posição 0xFFFFFFFF)', montaZip([{ conteudo: texto }], { posDir: 0xffffffff })],
    ['ZIP64 (entradas 0xFFFF)', montaZip([{ conteudo: texto }], { entradas: 0xffff, noDisco: 0xffff })],
    ['nenhuma entrada', montaZip([{ conteudo: texto }], { entradas: 0, noDisco: 0 })],
    ['JSON inválido', arqDe(null, { conteudo: '{ isto não é json' })],
    ['JSON que é lista', montaZip([{ conteudo: '[1, 2]' }])],
    ['JSON que é null', montaZip([{ conteudo: 'null' }])],
  ];
  // campos do manifesto: cada um estragado do seu jeito
  const campos = [
    ['formato de outro programa', { formato: 'outro' }],
    ['sem formato', { formato: undefined }],
    ['versão de formato 0', { versao_formato: 0 }],
    ['versão de formato acima de 100000', { versao_formato: 100001 }],
    ['versão de formato quebrada (2.5)', { versao_formato: 2.5 }],
    ['versão de formato em texto', { versao_formato: '24' }],
    ['id do projeto que não é UUID', { id_projeto: 'projeto-1' }],
    ['id do projeto numérico', { id_projeto: 123 }],
    ['id da gravação que não é UUID', { id_gravacao: '0000' }],
    ['gravado_em que não é data', { gravado_em: 'ontem' }],
    ['gravado_em vazio', { gravado_em: '' }],
    ['gravado_em com mais de 40 caracteres (data válida)', { gravado_em: '2026-12-04T13:45:10.000000000000000000000Z' }],
  ];
  for (const [nome, mod] of campos) recusados.push(['campo inválido: ' + nome, arqDe(mod)]);
  for (const [nome, bytes] of recusados) {
    const e = await lerBytes(bytes).then(() => null, (x) => x);
    confere('recusado (415 arquivo_invalido): ' + nome, !!e && ehRecusa(e), e ? (e.stack || e) : 'aceitou');
  }

  // os últimos 400 bytes do exemplo real, um de cada vez trocado (XOR 0xFF): resultado ou 415, nunca outro erro
  const ruins = [];
  for (let i = real.length - 400; i < real.length; i++) {
    const b = Buffer.from(real);
    b[i] ^= 0xff;
    try { await lerBytes(b); } catch (e) { if (!ehRecusa(e)) ruins.push(i + ': ' + ((e && e.stack) || e)); }
  }
  confere('byte trocado nos últimos 400 do exemplo: resultado ou 415, nunca outro erro', ruins.length === 0, ruins.slice(0, 3).join(' | '));

  const prog = await lerBytes(arqDe({ versao_programa: '0.1\u0007.2' + 'x'.repeat(60) })).catch((e) => e);
  confere('programa sem caracteres de controle e com até 40 caracteres', prog.programa.startsWith('0.1.2x') && prog.programa.length === 40 && !/[\u0000-\u001f]/.test(prog.programa), JSON.stringify(prog));
  const semPrograma = await lerBytes(arqDe({ versao_programa: undefined })).catch((e) => e);
  confere('programa ausente vira texto vazio', semPrograma.programa === '', JSON.stringify(semPrograma));
}

// ---------- regras de envio e escolha (puras) ----------
function versao(i, extra) {
  const hex = i.toString(16).padStart(16, '0');
  return Object.assign({ id: hex + '.axarq', idProjeto: ID_P1, idGravacao: uuidDe(i.toString(16)), gravadoEm: '2026-12-04T13:45:10Z',
    tamanho: 100 + i, sha256: 'sha' + i, formato: 24, programa: '0.1.0', enviadoEm: '2026-12-23T10:00:00.000Z', por: 'Teste', via: 'tela' }, extra || {});
}
const enviaRegra = (doc, v, base, substituir) => axiordos.enviar(doc, v, { base: base, substituir: !!substituir });
const copia = (x) => JSON.parse(JSON.stringify(x));

function testesRegras() {
  // 13 envios em cadeia: sobram as 10 últimas e a atual; saem as 3 primeiras
  let doc = null, sairam = [];
  for (let i = 1; i <= 13; i++) {
    const r = enviaRegra(doc, versao(i), doc ? doc.atual : '');
    doc = r.doc;
    sairam = sairam.concat(r.removidas);
  }
  confere('13 envios: sobram 10 versões e a última é a atual', doc.versoes.length === 10 && doc.atual === versao(13).id && doc.versoes[0].id === versao(4).id, JSON.stringify(doc.versoes.map((v) => v.id)));
  confere('13 envios: saem as 3 mais antigas (ids devolvidos em removidas)', sairam.join() === [1, 2, 3].map((i) => versao(i).id).join(), sairam.join());

  // paralela antiga e versão com seguradaPor não saem, mesmo fora das últimas 10
  doc = enviaRegra(null, versao(1), '').doc;
  doc = enviaRegra(doc, versao(2), doc.atual).doc;
  let r = enviaRegra(doc, versao(50), versao(1).id);
  confere('base velha: entra como paralela (conflito) e a atual não muda', r.situacao === 'conflito' && r.doc.atual === versao(2).id &&
    r.doc.versoes.some((v) => v.id === versao(50).id && v.paralela === true), JSON.stringify(r.doc));
  doc = copia(r.doc);
  doc.versoes[0].seguradaPor = ['cliente'];
  let saem = [];
  for (let i = 3; i <= 14; i++) {
    r = enviaRegra(doc, versao(i), doc.atual);
    doc = r.doc;
    saem = saem.concat(r.removidas);
  }
  const ids = doc.versoes.map((v) => v.id);
  confere('paralela e versão com seguradaPor ficam mesmo fora das últimas 10', ids.includes(versao(50).id) && ids.includes(versao(1).id) &&
    !saem.includes(versao(1).id) && !saem.includes(versao(50).id) && doc.atual === versao(14).id, JSON.stringify(ids));

  // a atual antiga, escolhida de volta, não sai quando a lista passa de 10
  doc = null;
  for (let i = 1; i <= 10; i++) doc = enviaRegra(doc, versao(i), doc ? doc.atual : '').doc;
  doc = axiordos.escolher(doc, { versao: versao(1).id, atualVista: versao(10).id, paralelasVistas: [] });
  r = enviaRegra(doc, versao(99), versao(10).id);
  confere('a atual antiga, escolhida de volta, não sai ao chegar a 11 versões', r.situacao === 'conflito' && r.removidas.length === 0 &&
    r.doc.atual === versao(1).id && r.doc.versoes.some((v) => v.id === versao(1).id), JSON.stringify(r.removidas));

  // trocar o desenho e voltar: o idProjeto segue a versão escolhida
  const a = enviaRegra(null, versao(1), '').doc;
  const outro = versao(2, { idProjeto: ID_P2 });
  let e = null;
  try { enviaRegra(a, outro, a.atual); } catch (x) { e = x; }
  confere('outro desenho sem substituir: 409 outro_projeto', e && e.status === 409 && e.codigo === 'outro_projeto', e && e.message);
  const antes = JSON.stringify(a);
  r = enviaRegra(a, outro, a.atual, true);
  confere('substituir: o outro desenho guardado vira o atual', r.doc.idProjeto === ID_P2 && r.doc.atual === outro.id, JSON.stringify(r.doc));
  const volta = axiordos.escolher(r.doc, { versao: versao(1).id, atualVista: r.doc.atual, paralelasVistas: [] });
  confere('escolher a versão antiga devolve o desenho dela', volta.idProjeto === ID_P1 && volta.atual === versao(1).id, JSON.stringify(volta));
  confere('o documento de entrada não é alterado', JSON.stringify(a) === antes);

  // mesmo arquivo: ja_guardada e sem nada a mais; mesma gravação com outro conteúdo: 409
  const x = versao(5);
  const d5 = enviaRegra(null, x, '').doc;
  const dup = enviaRegra(d5, x, d5.atual);
  confere('mesmo arquivo: ja_guardada, sem versão nova e sem removidas', dup.situacao === 'ja_guardada' && dup.versao === x.id && dup.doc.versoes.length === 1 && dup.removidas.length === 0, JSON.stringify(dup));
  e = null;
  try { enviaRegra(d5, versao(5, { sha256: 'outro' }), d5.atual); } catch (y) { e = y; }
  confere('mesma gravação com conteúdo diferente: 409 gravacao_repetida', e && e.status === 409 && e.codigo === 'gravacao_repetida', e && e.message);

  // o caso real: 10 versões, escolhe a mais antiga e envia com base nela. A antiga continua; sai só a que passou das 10 e não era a atual
  doc = null;
  for (let i = 1; i <= 10; i++) doc = enviaRegra(doc, versao(i), doc ? doc.atual : '').doc;
  doc = axiordos.escolher(doc, { versao: versao(1).id, atualVista: versao(10).id, paralelasVistas: [] });
  r = enviaRegra(doc, versao(11), versao(1).id);
  confere('caso real: escolhe a mais antiga e envia com base nela: guardada, a antiga continua e nada sai', r.situacao === 'guardada' &&
    r.removidas.length === 0 && r.doc.versoes.some((v) => v.id === versao(1).id) && r.doc.atual === versao(11).id, JSON.stringify(r.removidas));
  r = enviaRegra(r.doc, versao(12), versao(11).id);
  confere('o envio seguinte tira só as que passaram das 10 e não eram a atual (v1 e v2)', r.situacao === 'guardada' &&
    r.removidas.join() === [versao(1).id, versao(2).id].join() && r.doc.versoes.some((v) => v.id === versao(11).id), r.removidas.join());
  // doc nulo com base preenchida (projeto sem versão atual): a versão entra como a atual
  r = enviaRegra(null, versao(1), versao(7).id);
  confere('doc nulo com base preenchida: a versão entra como a atual, não paralela', r.situacao === 'guardada' && r.doc.atual === versao(1).id &&
    r.doc.versoes.length === 1 && r.doc.versoes[0].paralela === false, JSON.stringify(r.doc));

  // escolher: a tela precisa ter visto a atual e as paralelas
  const base = enviaRegra(enviaRegra(null, versao(1), '').doc, versao(2), versao(1).id).doc;
  const cen = enviaRegra(base, versao(60), versao(1).id).doc;
  const P = versao(60).id;
  const erro = (f) => { try { f(); return null; } catch (x2) { return x2; } };
  let x2 = erro(() => axiordos.escolher(null, { versao: P, atualVista: '', paralelasVistas: [] }));
  confere('escolher com doc vazio: 404 versao', x2 && x2.status === 404 && x2.codigo === 'versao', x2 && x2.message);
  x2 = erro(() => axiordos.escolher(cen, { versao: 'ffffffffffffffff.axarq', atualVista: cen.atual, paralelasVistas: [P] }));
  confere('escolher versão que não está guardada: 404 versao', x2 && x2.status === 404, x2 && x2.message);
  x2 = erro(() => axiordos.escolher(cen, { versao: P, atualVista: versao(1).id, paralelasVistas: [P] }));
  confere('escolher com a atual velha: 409 mudou', x2 && x2.status === 409 && x2.codigo === 'mudou', x2 && x2.message);
  x2 = erro(() => axiordos.escolher(cen, { versao: P, atualVista: cen.atual, paralelasVistas: [] }));
  confere('escolher sem ter visto a paralela: 409 mudou', x2 && x2.status === 409 && x2.codigo === 'mudou', x2 && x2.message);
  const antesEsc = JSON.stringify(cen);
  const esc = axiordos.escolher(cen, { versao: P, atualVista: cen.atual, paralelasVistas: [P] });
  confere('escolher certo: a paralela vira a atual, nenhuma fica em espera e nada sai', esc.atual === P && esc.idProjeto === ID_P1 &&
    esc.versoes.every((v) => v.paralela === false) && esc.versoes.length === cen.versoes.length && JSON.stringify(cen) === antesEsc, JSON.stringify(esc));
  const propria = axiordos.escolher(cen, { versao: cen.atual, atualVista: cen.atual, paralelasVistas: [P] });
  confere('escolher a própria atual vale: atual igual e paralelas resolvidas', propria.atual === cen.atual && propria.versoes.every((v) => v.paralela === false), JSON.stringify(propria));
  const duasP = enviaRegra(enviaRegra(base, versao(61), versao(1).id).doc, versao(62), versao(1).id).doc;
  const ordem = axiordos.escolher(duasP, { versao: versao(61).id, atualVista: duasP.atual, paralelasVistas: [versao(62).id, versao(61).id] });
  confere('a ordem das paralelas vistas não importa', ordem.atual === versao(61).id, JSON.stringify(ordem.atual));
}

// ---------- servidor no computador ----------
// liga o servidor da pasta (sem login: pedidos locais valem como escritório)
async function liga(dados, extra) {
  const p0 = porta++;
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222' }));
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }, extra || {}) });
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
function desliga(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill('SIGTERM'); });
}
function matar(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(); s.proc.once('exit', () => ok()); s.proc.kill('SIGKILL'); });
}
// pedido HTTP: corpo Buffer vai como arquivo; objeto vai como JSON
function rede(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => {
        const buf = Buffer.concat(partes); const t = buf.toString('utf8');
        let j = null; try { j = JSON.parse(t); } catch (e) { j = null; }
        ok({ s: rs.statusCode, j, t, buf, h: rs.headers });
      });
    });
    rq.on('error', (e) => ok({ s: 0, j: null, t: e.message, buf: Buffer.alloc(0), h: {} }));
    rq.end(b || undefined);
  });
}
const pedido = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h);
const listaArqs = (dados) => fs.readdirSync(path.join(dados, 'arquivos')).sort().join(',');
const sobras = (dados) => fs.readdirSync(path.join(dados, 'arquivos')).filter((f) => /\.(tmp|parcial)$/.test(f));

async function testesComputador() {
  const dados = novaPasta();
  const s = await liga(dados);
  const arqs = path.join(dados, 'arquivos');
  try {
    const docP1 = async () => ((await pedido(s, 'GET', '/api/all')).j.cols.axiordosProjetos || {}).p1 || {};
    const envia = (caminho, corpo) => pedido(s, 'POST', caminho, corpo);
    const baixa = (id) => pedido(s, 'GET', '/arquivo/' + id);
    let r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao' } });
    confere('projeto p1 criado para receber o projeto do Axiordos', r.s === 200, r.t);

    const real = fs.readFileSync(FIXTURE);
    const v1 = await envia('/api/axiordos/versao?projetoId=p1&base=', real);
    const id1 = v1.j && v1.j.versao;
    confere('primeira versão: guardada, vira a atual e sai com o nome de quem enviou', v1.s === 200 && v1.j.situacao === 'guardada' && v1.j.projeto.atual === id1 &&
      v1.j.projeto.versoes.length === 1 && v1.j.projeto.versoes[0].por === 'Computador do sistema' && v1.j.projeto.versoes[0].via === 'tela', v1.t);
    confere('o arquivo guardado tem os mesmos bytes e nome novo (16 hex + .axarq)', /^[a-f0-9]{16}\.axarq$/.test(id1) && fs.readFileSync(path.join(arqs, id1)).equals(real), id1);
    r = await baixa(id1);
    confere('a versão baixa com os mesmos bytes', r.s === 200 && r.buf.equals(real), r.s);

    const v2 = arqDe({ id_gravacao: uuidDe('b3'), gravado_em: '2026-12-05T10:00:00Z' });
    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id1, v2);
    const id2 = r.j && r.j.versao;
    confere('segunda versão com a base certa vira a atual; a primeira continua baixável com os mesmos bytes',
      r.s === 200 && r.j.situacao === 'guardada' && r.j.projeto.atual === id2 && r.j.projeto.versoes.length === 2 && (await baixa(id1)).buf.equals(real), r.t);

    const v3 = arqDe({ id_gravacao: uuidDe('b4') });
    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id1, v3);
    const id3 = r.j && r.j.versao;
    confere('base velha: conflito, a atual não muda, a nova fica como paralela e as duas são baixáveis',
      r.s === 200 && r.j.situacao === 'conflito' && r.j.projeto.atual === id2 && r.j.projeto.versoes.some((x) => x.id === id3 && x.paralela === true) &&
      (await baixa(id2)).s === 200 && (await baixa(id3)).s === 200, r.t);

    const antes = listaArqs(dados);
    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id2, real);
    confere('mesmo arquivo de novo: ja_guardada, sem versão nova e sem arquivo novo na pasta',
      r.s === 200 && r.j.situacao === 'ja_guardada' && r.j.versao === id1 && listaArqs(dados) === antes && r.j.projeto.versoes.length === 3, r.t);

    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id2, montaZip([{ conteudo: manifestoJson({}) + ' ' }]));
    confere('mesma identificação de gravação com conteúdo diferente: 409 gravacao_repetida e nada guardado',
      r.s === 409 && r.j.erro === 'gravacao_repetida' && listaArqs(dados) === antes, r.t);

    const outro = arqDe({ id_projeto: ID_P2, id_gravacao: uuidDe('b5') });
    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id2, outro);
    confere('outro desenho: 409 outro_projeto e nada guardado', r.s === 409 && r.j.erro === 'outro_projeto' && listaArqs(dados) === antes, r.t);
    r = await envia('/api/axiordos/versao?projetoId=p1&base=' + id2 + '&substituir=1', outro);
    const id5 = r.j && r.j.versao;
    confere('substituir=1: guarda o outro desenho e ele vira o atual', r.s === 200 && r.j.situacao === 'guardada' && r.j.projeto.idProjeto === ID_P2 && r.j.projeto.atual === id5, r.t);

    // dois envios juntos com a mesma base: um vale, o outro espera escolha
    const cur = (await docP1()).atual;
    const [c1, c2] = await Promise.all([
      envia('/api/axiordos/versao?projetoId=p1&base=' + cur, arqDe({ id_projeto: ID_P2, id_gravacao: uuidDe('b6') })),
      envia('/api/axiordos/versao?projetoId=p1&base=' + cur, arqDe({ id_projeto: ID_P2, id_gravacao: uuidDe('b7') })),
    ]);
    const d67 = await docP1();
    const sit = [c1.j && c1.j.situacao, c2.j && c2.j.situacao].sort().join(',');
    confere('dois envios juntos com a mesma base: um guardada, um conflito, as duas na lista',
      c1.s === 200 && c2.s === 200 && sit === 'conflito,guardada' && d67.versoes.some((x) => x.id === c1.j.versao) && d67.versoes.some((x) => x.id === c2.j.versao), c1.t + c2.t);

    // o mesmo arquivo duas vezes juntos: uma versão só
    const cur2 = (await docP1()).atual;
    const n0 = (await docP1()).versoes.length;
    const igual = arqDe({ id_projeto: ID_P2, id_gravacao: uuidDe('b8') });
    const [e1, e2] = await Promise.all([envia('/api/axiordos/versao?projetoId=p1&base=' + cur2, igual), envia('/api/axiordos/versao?projetoId=p1&base=' + cur2, igual)]);
    const d8 = await docP1();
    confere('mesmo arquivo duas vezes juntos: uma versão só (uma guardada, outra ja_guardada)',
      [e1.j && e1.j.situacao, e2.j && e2.j.situacao].sort().join(',') === 'guardada,ja_guardada' && d8.versoes.length === n0 + 1, e1.t + e2.t);

    // escolher: só vale com o que a tela viu
    const par = (await docP1()).versoes.filter((x) => x.paralela === true).map((x) => x.id);
    confere('há duas paralelas esperando escolha', par.length === 2, JSON.stringify(par));
    const dz = await docP1();
    const p = par[1];
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: p, atualVista: id1, paralelasVistas: par });
    confere('escolher com a atual velha: 409 mudou', r.s === 409 && r.j.erro === 'mudou', r.t);
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: p, atualVista: dz.atual, paralelasVistas: [p] });
    confere('escolher sem ter visto a paralela inteira (falta uma): 409 mudou', r.s === 409 && r.j.erro === 'mudou', r.t);
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: p, atualVista: dz.atual, paralelasVistas: par.slice().reverse() });
    confere('escolher com o que a tela viu: a paralela vira a atual, nenhuma fica em espera e nada sai',
      r.s === 200 && r.j.ok === true && r.j.projeto.atual === p && r.j.projeto.versoes.every((x) => x.paralela === false) &&
      r.j.projeto.versoes.length === dz.versoes.length && r.j.projeto.versoes.some((x) => x.id === par[0] && x.paralela === false), r.t);

    // pedidos recusados: nada muda na pasta
    let antes2 = listaArqs(dados);
    r = await envia('/api/axiordos/versao?projetoId=p1&base=', Buffer.from('isto não é um projeto'));
    confere('arquivo inválido: 415 com a mensagem certa e a pasta sem sobra (nem .tmp, nem .parcial)',
      r.s === 415 && r.j.erro === 'arquivo_invalido' && r.j.mensagem === 'Este arquivo não é um projeto do Axiordos ou está danificado.' &&
      listaArqs(dados) === antes2 && sobras(dados).length === 0, r.t);
    r = await envia('/api/axiordos/versao?projetoId=p1&base=', Buffer.alloc(0));
    confere('arquivo vazio: 400 vazio', r.s === 400 && r.j.erro === 'vazio' && listaArqs(dados) === antes2 && sobras(dados).length === 0, r.t);
    r = await envia('/api/axiordos/versao?projetoId=p1', real);
    confere('sem base: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);
    r = await envia('/api/axiordos/versao?projetoId=p1&base=nao-e-versao', real);
    confere('base que não é versão: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);
    r = await envia('/api/axiordos/versao?projetoId=p%2F1&base=', real);
    confere('projetoId com caractere proibido: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);
    r = await envia('/api/axiordos/versao?projetoId=zz&base=', real);
    confere('projeto que não existe: 404 projeto', r.s === 404 && r.j.erro === 'projeto', r.t);
    r = await pedido(s, 'POST', '/api/arquivo?nome=projeto.axarq', real);
    confere('envio genérico de .axarq: 415 tipo com o caminho certo', r.s === 415 && r.j.erro === 'tipo' && /quadro "Projeto do Axiordos"/.test(r.j.mensagem), r.t);
    r = await pedido(s, 'POST', '/api/arquivo/' + id1 + '/abrir');
    confere('abrir a versão no programa: 409 axiordos', r.s === 409 && r.j.erro === 'axiordos', r.t);
    r = await pedido(s, 'DELETE', '/api/arquivo/' + id1);
    confere('apagar a versão pelo quadro de arquivos: 409 em_uso', r.s === 409 && r.j.erro === 'em_uso', r.t);
    r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'axiordosProjetos', id: 'p1', data: { atual: 'x' } });
    confere('/api/op não grava axiordosProjetos: 403 so_servidor', r.s === 403 && r.j.erro === 'so_servidor', r.t);
    r = await pedido(s, 'POST', '/api/import', { cols: { axiordosProjetos: { p9: { atual: 'x' } } } });
    confere('importação recusa a coleção: 400 so_servidor com a lista', r.s === 400 && r.j.erro === 'so_servidor' &&
      r.j.ignoradas.some((x) => x.colecao === 'axiordosProjetos'), r.t);
    r = await pedido(s, 'GET', '/api/axiordos/versao');
    confere('método errado em /api/axiordos/versao: 404 rota', r.s === 404 && r.j.erro === 'rota', r.t);
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: 'nao', atualVista: '', paralelasVistas: [] });
    confere('escolher com dados em formato errado: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: '0123456789abcdef.axarq', atualVista: '', paralelasVistas: [] });
    confere('escolher versão que não existe: 404 versao', r.s === 404 && r.j.erro === 'versao', r.t);
    r = await pedido(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: p, atualVista: '', paralelasVistas: 'x' });
    confere('paralelasVistas que não é lista: 400 pedido', r.s === 400 && r.j.erro === 'pedido', r.t);
    confere('nenhuma sobra de envio na pasta depois de tudo', sobras(dados).length === 0, sobras(dados).join(','));
  } finally { await desliga(s); }
}

// queda no meio: mata o servidor logo depois da resposta e liga de novo na mesma pasta
async function testesQueda() {
  const dados = novaPasta();
  let s = await liga(dados);
  await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao' } });
  const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', fs.readFileSync(FIXTURE));
  const b = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, arqDe({ id_gravacao: uuidDe('b3') }));
  const idB = b.j && b.j.versao;
  await matar(s);
  s = await liga(dados);
  const d = ((await pedido(s, 'GET', '/api/all')).j.cols.axiordosProjetos || {}).p1 || {};
  confere('queda depois da resposta: as duas versões voltam na lista e os dois arquivos estão no disco',
    Array.isArray(d.versoes) && d.versoes.length === 2 && d.atual === idB && fs.existsSync(path.join(dados, 'arquivos', a.j.versao)) &&
    fs.existsSync(path.join(dados, 'arquivos', idB)), JSON.stringify(d));
  await desliga(s);
}

// apagar o projeto: o histórico vai para a lixeira, o de outro projeto fica
async function testesApagar() {
  const dados = novaPasta();
  let s = await liga(dados);
  const real = fs.readFileSync(FIXTURE);
  await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
  await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { nome: 'Quarto' } });
  const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p2&base=', real);
  const b = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', arqDe({ id_gravacao: uuidDe('c1') }));
  const idA = a.j.versao, idB = b.j.versao;
  const r = await pedido(s, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'p2' });
  confere('apagar o projeto: 200', r.s === 200, r.t);
  const cols = (await pedido(s, 'GET', '/api/all')).j.cols;
  const lix = (f) => fs.existsSync(path.join(dados, 'arquivos', 'lixeira', f));
  const aqui = (f) => fs.existsSync(path.join(dados, 'arquivos', f));
  confere('apagar o projeto tira o histórico dele e o arquivo vai para a lixeira',
    !(cols.axiordosProjetos || {}).p2 && lix(idA) && !aqui(idA), JSON.stringify(cols.axiordosProjetos));
  confere('o histórico do outro projeto fica onde está', ((cols.axiordosProjetos || {}).p1 || {}).atual === idB && aqui(idB) && !lix(idB));
  await desliga(s);
  s = await liga(dados);
  const depois = (await pedido(s, 'GET', '/api/all')).j.cols.axiordosProjetos || {};
  confere('depois de religar, o projeto apagado segue sem histórico', !depois.p2 && !!depois.p1, JSON.stringify(depois));
  await desliga(s);
}

// versão anterior do programa: uma coleção que o servidor não conhece continua no db.json depois de gravar e desligar
async function testesVoltar() {
  const dados = novaPasta();
  const vazias = {};
  for (const c of ['projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'chavesOp', 'compromissos', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'novidadesVistas']) vazias[c] = {};
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify({ seq: 5, cols: Object.assign({ clientes: { c0: { nome: 'Antiga', v: 5 } }, colecaoDoFuturo: { f1: { x: 1, v: 5 } } }, vazias) }));
  fs.writeFileSync(path.join(dados, 'diario.jsonl'), JSON.stringify({ seq: 6, em: Date.now(), ops: [{ op: 'set', coll: 'colecaoDoFuturo', id: 'f2', data: { x: 2 } }] }) + '\n' +
    JSON.stringify({ seq: 7, em: Date.now(), ops: [{ op: 'set', coll: 'colecaoDoFuturo', id: 'f3', data: { x: 3 } }, { op: 'set', coll: 'clientes', id: 'c2', data: { nome: 'Depois' } }] }) + '\n');
  const s = await liga(dados);
  const r = await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Nova' } });
  confere('banco com coleção que o programa não conhece: liga e grava', r.s === 200, r.t);
  await desliga(s);
  const db = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8'));
  confere('depois de gravar e desligar, a coleção desconhecida continua no db.json (f1 do db.json)',
    !!db.cols.colecaoDoFuturo && !!db.cols.colecaoDoFuturo.f1 && db.cols.colecaoDoFuturo.f1.x === 1, JSON.stringify(db.cols.colecaoDoFuturo));
  confere('o lote do diário que mexia nela também entra (f2)', !!db.cols.colecaoDoFuturo && !!db.cols.colecaoDoFuturo.f2, JSON.stringify(db.cols.colecaoDoFuturo));
  confere('a parte conhecida foi gravada junto (c0 e c1)', !!db.cols.clientes.c0 && !!db.cols.clientes.c1, JSON.stringify(db.cols.clientes));
  confere('o segundo lote do diário também entra, com a coleção desconhecida (f3) e a conhecida (c2)',
    !!db.cols.colecaoDoFuturo.f3 && !!db.cols.clientes.c2, JSON.stringify(db.cols.colecaoDoFuturo));
}

// ---------- falhas de disco, sobras, envio cortado e apagar no meio (rodada de correções M1-A) ----------
const docDe = async (s, id) => ((await pedido(s, 'GET', '/api/all')).j.cols.axiordosProjetos || {})[id] || null;
const CHAVE_TESTE = 'op' + 'a'.repeat(24);
const REAL = () => fs.readFileSync(FIXTURE);

// sobras de um envio cortado por queda somem ao ligar; o que não é sobra fica
async function testesSobras() {
  const dados = novaPasta();
  const arqs = path.join(dados, 'arquivos');
  fs.mkdirSync(arqs, { recursive: true });
  for (const f of ['aaaaaaaaaaaaaaaa.axarq.tmp', 'bbbbbbbbbbbbbbbb.axarq.tmp.parcial', 'cccccccccccccccc.pdf.parcial', 'dddddddddddddddd.pdf']) fs.writeFileSync(path.join(arqs, f), 'x');
  const s = await liga(dados);
  await desliga(s);
  confere('sobras de envio apagadas ao ligar; o arquivo que não é sobra fica', listaArqs(dados) === 'dddddddddddddddd.pdf', listaArqs(dados));
}

// 12 envios seguidos: sai só o que passou das 10 e não era a atual; o que fica baixa com os bytes certos
async function testesRetencao() {
  const dados = novaPasta();
  const arqs = path.join(dados, 'arquivos');
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const corpos = [], ids = [];
    let base = '';
    for (let i = 1; i <= 12; i++) {
      corpos.push(arqDe({ id_gravacao: uuidDe('e' + i.toString(16)) }));
      const r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + base, corpos[i - 1]);
      if (r.s !== 200 || r.j.situacao !== 'guardada') { confere('12 envios seguidos: cada um guardado', false, r.t); return; }
      ids.push(r.j.versao); base = r.j.versao;
    }
    const d = await docDe(s, 'p1');
    confere('12 envios seguidos: ficam 10 versões e a última é a atual', !!d && d.versoes.length === 10 && d.atual === ids[11], JSON.stringify(d && d.versoes.map((v) => v.id)));
    const lix = (f) => fs.existsSync(path.join(arqs, 'lixeira', f));
    const aqui = (f) => fs.existsSync(path.join(arqs, f));
    confere('as 2 que saíram estão na lixeira e não na pasta arquivos', lix(ids[0]) && lix(ids[1]) && !aqui(ids[0]) && !aqui(ids[1]), ids.slice(0, 2).join());
    let bytes = true;
    for (let i = 2; i < 12; i++) { const r = await pedido(s, 'GET', '/arquivo/' + ids[i]); if (r.s !== 200 || !r.buf.equals(corpos[i])) bytes = false; }
    confere('as 10 mantidas baixam com os bytes certos', bytes);
  } finally { await desliga(s); }
}

// pasta arquivos sumida (renomeada) com o servidor ligado: 503 gravacao e o servidor segue; devolvida, o envio volta
async function testesPastaSumida() {
  const dados = novaPasta();
  const arqs = path.join(dados, 'arquivos');
  const guardada = path.join(dados, 'arquivos-guardados');
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', REAL());
    fs.renameSync(arqs, guardada);
    let r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, arqDe({ id_gravacao: uuidDe('f1') }));
    confere('pasta sumida: envio do .axarq recusado com 503 gravacao e a mensagem certa', r.s === 503 && r.j.erro === 'gravacao' &&
      /Nada foi guardado/.test(r.j.mensagem), r.t);
    r = await pedido(s, 'POST', '/api/arquivo?nome=planta.pdf', Buffer.from('%PDF-1.4 teste'));
    confere('pasta sumida: envio de .pdf pelo envio genérico: 503 gravacao', r.s === 503 && r.j.erro === 'gravacao', r.t);
    r = await pedido(s, 'GET', '/api/ping');
    confere('servidor segue respondendo com a pasta sumida', r.s === 200, r.t);
    // .axarq de 8 MB (ZIP com uma entrada extra grande, método 0) com a pasta ainda sumida
    const grande = montaZip([{ conteudo: manifestoJson({ id_gravacao: uuidDe('f2') }) }, { nome: 'grande.bin', conteudo: Buffer.alloc(8 * 1024 * 1024, 0x61), metodo: 0 }]);
    r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, grande);
    confere('pasta sumida, .axarq de 8 MB: 503 gravacao com a mensagem', r.s === 503 && !!r.j && r.j.erro === 'gravacao' &&
      /Nada foi guardado/.test(r.j.mensagem), r.t.slice(0, 300));
    r = await pedido(s, 'GET', '/api/ping');
    confere('servidor segue respondendo depois do .axarq de 8 MB', r.s === 200, r.t);
    fs.renameSync(guardada, arqs);
    r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, arqDe({ id_gravacao: uuidDe('f1') }));
    confere('pasta de volta: o envio volta a funcionar', r.s === 200 && r.j.situacao === 'guardada', r.t);
  } finally { await desliga(s); }
}

// falha do diário na rota nova: nada muda (documento e pasta), servidor de pé, e o reenvio funciona
async function testesDiarioFalha() {
  const dados = novaPasta();
  const s = await liga(dados, { KLISTOCCH_TESTE_DIARIO: '1' });
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', REAL());
    const antes = listaArqs(dados), docAntes = JSON.stringify(await docDe(s, 'p1'));
    const flag = path.join(dados, 'teste-falha-diario');
    fs.writeFileSync(flag, '1');
    const r = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, arqDe({ id_gravacao: uuidDe('f1') }));
    fs.unlinkSync(flag);
    confere('falha do diário na rota nova: 503 ou 507 gravacao, documento igual, nenhum arquivo novo na pasta',
      (r.s === 503 || r.s === 507) && !!r.j && r.j.erro === 'gravacao' && JSON.stringify(await docDe(s, 'p1')) === docAntes &&
      listaArqs(dados) === antes && sobras(dados).length === 0, r.t);
    const ping = await pedido(s, 'GET', '/api/ping');
    confere('servidor segue de pé depois da falha do diário', ping.s === 200, ping.t);
    const de = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao, arqDe({ id_gravacao: uuidDe('f1') }));
    confere('o reenvio depois da falha funciona: guardada', de.s === 200 && de.j.situacao === 'guardada', de.t);
  } finally { await desliga(s); }
}

// envio cortado no meio (Content-Length maior que o mandado e socket fechado): sem sobra, documento igual
async function testesCortado() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const real = REAL();
    const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', real);
    const antes = listaArqs(dados), docAntes = JSON.stringify(await docDe(s, 'p1'));
    await new Promise((ok) => {
      const rq = http.request({ host: '127.0.0.1', port: s.porta, method: 'POST', path: '/api/axiordos/versao?projetoId=p1&base=' + a.j.versao,
        headers: { 'content-type': 'application/octet-stream', 'content-length': real.length + 5000 } });
      rq.on('error', () => ok());
      rq.write(real.subarray(0, Math.floor(real.length / 2)));
      setTimeout(() => { rq.destroy(); ok(); }, 300);
    });
    await esp(400);
    confere('envio cortado no meio: sem sobra na pasta, documento igual e servidor de pé',
      sobras(dados).length === 0 && listaArqs(dados) === antes && JSON.stringify(await docDe(s, 'p1')) === docAntes &&
      (await pedido(s, 'GET', '/api/ping')).s === 200, sobras(dados).join(','));
  } finally { await desliga(s); }
}

// o projeto é apagado enquanto o arquivo chega: 404 projeto, sem sobra, sem documento
async function testesApagarNoMeio() {
  const dados = novaPasta();
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const real = REAL();
    const antes = listaArqs(dados);
    const meio = Math.floor(real.length / 2);
    const resp = await new Promise((ok) => {
      const rq = http.request({ host: '127.0.0.1', port: s.porta, method: 'POST', path: '/api/axiordos/versao?projetoId=p1&base=',
        headers: { 'content-type': 'application/octet-stream', 'content-length': real.length } }, (rs) => {
        const partes = []; rs.on('data', (c) => partes.push(c));
        rs.on('end', () => ok({ s: rs.statusCode, t: Buffer.concat(partes).toString('utf8') }));
      });
      rq.on('error', (e) => ok({ s: 0, t: e.message }));
      rq.write(real.subarray(0, meio));
      setTimeout(async () => {
        await pedido(s, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'p1' });
        rq.end(real.subarray(meio));
      }, 300);
    });
    let j = null; try { j = JSON.parse(resp.t); } catch (e) { j = null; }
    confere('projeto apagado durante o envio: 404 projeto, sem sobra, sem documento e sem arquivo novo',
      resp.s === 404 && !!j && j.erro === 'projeto' && sobras(dados).length === 0 && listaArqs(dados) === antes && !(await docDe(s, 'p1')), resp.t);
  } finally { await desliga(s); }
}

// apagar o projeto com a mesma chave de operação duas vezes: a segunda devolve a primeira resposta e não refaz a lixeira
async function testesApagarRepetido() {
  const dados = novaPasta();
  const arqs = path.join(dados, 'arquivos');
  const s = await liga(dados);
  try {
    await pedido(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha' } });
    const a = await pedido(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', REAL());
    const idA = a.j.versao;
    const cab = { 'x-op': CHAVE_TESTE };
    const corpo = { op: 'delete', coll: 'projetos', id: 'p1' };
    const r1 = await pedido(s, 'POST', '/api/op', corpo, cab);
    // o arquivo volta à pasta à mão: se a segunda chamada refizesse a lixeira, ele sairia de novo
    fs.writeFileSync(path.join(arqs, idA), 'refeito à mão');
    const r2 = await pedido(s, 'POST', '/api/op', corpo, cab);
    confere('mesma chave de operação: mesma resposta, X-Op-Repetida, e a lixeira não foi refeita',
      r1.s === 200 && r2.s === 200 && r2.h['x-op-repetida'] === '1' && r1.t === r2.t && fs.existsSync(path.join(arqs, idA)) &&
      fs.existsSync(path.join(arqs, 'lixeira', idA)), r1.t + ' | ' + r2.t);
  } finally { await desliga(s); }
}

// ---------- servidor na nuvem (como em teste-agenda.js) ----------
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
  const h = Object.assign({ host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' }, extra || {});
  if (cookie) h.cookie = cookie;
  return rede(s.porta, metodo, caminho, corpo, h);
}
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  const c = String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return c;
}

async function testesNuvem() {
  const dados = novaPasta();
  const s = await ligaNuvem(dados);
  try {
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
    const ana = await entra(s, 'ana', 'ana-senha-boa-1');
    const chave = (await nv(s, 'GET', '/api/info', undefined, adm)).j.chaveCampo;
    const cel = { 'x-chave': chave };
    const real = fs.readFileSync(FIXTURE);
    await nv(s, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', status: 'producao' } }, adm);

    let r = await nv(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', real);
    confere('sem entrar: 401', r.s === 401, r.t);
    r = await nv(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=', real, ana);
    const idN = r.j && r.j.versao;
    confere('escritório envia e o servidor guarda o nome de quem enviou (Ana)', r.s === 200 && r.j.situacao === 'guardada' && r.j.projeto.versoes[0].por === 'Ana', r.t);
    const todos = await nv(s, 'GET', '/api/all', undefined, adm);
    confere('administrador vê o projeto do Axiordos em /api/all', !!todos.j.cols.axiordosProjetos && !!todos.j.cols.axiordosProjetos.p1 &&
      todos.j.cols.axiordosProjetos.p1.atual === idN, todos.t);
    const celular = await nv(s, 'GET', '/api/all', undefined, undefined, cel);
    confere('celular da obra não recebe o projeto do Axiordos', celular.s === 200 && !!celular.j.cols.projetos.p1 && !celular.j.cols.axiordosProjetos, Object.keys((celular.j && celular.j.cols) || {}).join(','));
    r = await nv(s, 'POST', '/api/axiordos/versao?projetoId=p1&base=' + idN, arqDe({ id_gravacao: uuidDe('b9') }), undefined, cel);
    confere('celular da obra não envia: 403 so_escritorio', r.s === 403 && r.j.erro === 'so_escritorio', r.t);
    r = await nv(s, 'POST', '/api/axiordos/escolher', { projetoId: 'p1', versao: idN, atualVista: idN, paralelasVistas: [] }, undefined, cel);
    confere('celular da obra não escolhe: 403 so_escritorio', r.s === 403 && r.j.erro === 'so_escritorio', r.t);
    r = await nv(s, 'GET', '/arquivo/' + idN, undefined, undefined, cel);
    confere('celular da obra não baixa a versão: 403 so_escritorio', r.s === 403 && r.j.erro === 'so_escritorio', r.t);
    r = await nv(s, 'GET', '/arquivo/' + idN, undefined, ana);
    confere('escritório baixa a versão com os mesmos bytes', r.s === 200 && r.buf.equals(real), r.s);
    r = await nv(s, 'POST', '/api/arquivo/' + idN + '/abrir', undefined, adm);
    confere('na nuvem, abrir o .axarq: 409 axiordos', r.s === 409 && r.j.erro === 'axiordos', r.t);
  } finally { await desliga(s); }
}

(async () => {
  await roda('manifesto do .axarq', testesManifesto);
  await roda('regras de envio e escolha', async () => testesRegras());
  await roda('servidor no computador', testesComputador);
  await roda('queda no meio', testesQueda);
  await roda('apagar projeto', testesApagar);
  await roda('versão anterior do programa', testesVoltar);
  await roda('sobras de envio ao ligar', testesSobras);
  await roda('retenção de 12 envios no servidor', testesRetencao);
  await roda('pasta arquivos sumida', testesPastaSumida);
  await roda('falha do diário na rota nova', testesDiarioFalha);
  await roda('envio cortado no meio', testesCortado);
  await roda('projeto apagado durante o envio', testesApagarNoMeio);
  await roda('apagar com a mesma chave de operação', testesApagarRepetido);
  await roda('servidor na nuvem', testesNuvem);
  for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nVersões do Axiordos OK: manifesto do .axarq recusado quando é ruim, envio com versões e paralelas, escolha, queda, apagar, coleção do futuro e nuvem.');
  process.exit(0);
})().catch((e) => { console.error('FALHOU: ' + (e.stack || e)); process.exit(1); });
