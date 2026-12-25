// Testes da troca de destino do backup da nuvem: a lista local só vale depois de conferida no destino, e quem já foi
// atingido por uma versão antiga se conserta no backup seguinte. Cenários (a) a (n) do contrato: (a) a (j) a troca em
// si; (k) troca no mesmo dia com a passada, e com o destino fora do ar; (k2) sem troca, a passada não consulta de novo;
// (k3) banco vazio depois da troca segue barrado; (l) prova vencida ou em dia; (m) a prova refeita depois de a ida
// cair; (n) um 503 isolado no HEAD; (o) a data da prova é lida uma vez, na sincronização; (p) A → B → A com arquivo
// sumido em A e a 1ª tentativa falhando na prova; (q) PUT recusado (403) na troca, e B volta; (r) rodar durante rodar;
// (s) passada com a consulta presa e encerrar(), e rodar manual durante a consulta. Dados de mentira.
// Uso: node tools/teste-backup-troca-destino.js [pasta-do-servidor]   (padrão: servidor/)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const bk = require(path.join(PASTA, 'backup-nuvem.js'));
const { restaurar } = require(path.join(PASTA, 'restaurar.js'));

const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 300)));
  if (!ok) falhas.push(nome);
}
const CHAVE = crypto.randomBytes(32); // chave só desta execução
const DIA = 24 * 3600 * 1000;
const INST = 'teste';
const BALDE = 'balde-teste';
const tmpDirs = [], servidores = [], s3s = [];
function temp(n) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-troca-' + n + '-')); tmpDirs.push(d); return d; }

// dados de mentira: banco, configurações, usuários, fotos e um arquivo do projeto
function criarDados(nFotos, banco) {
  const dados = temp('dados');
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify(banco || { cols: { clientes: { c1: { nome: 'Cliente Inventado' } } } }));
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ empresa: 'Marcenaria de Teste' }));
  fs.writeFileSync(path.join(dados, 'usuarios.json'), JSON.stringify({ u1: { nome: 'Usuario Inventado' } }));
  fs.mkdirSync(path.join(dados, 'fotos'));
  fs.mkdirSync(path.join(dados, 'arquivos'));
  for (let i = 1; i <= nFotos; i++) fs.writeFileSync(path.join(dados, 'fotos', 'foto' + i + '.jpg'), 'foto de teste ' + i + ' ' + 'x'.repeat(i * 10));
  fs.writeFileSync(path.join(dados, 'arquivos', 'contrato.txt'), 'contrato de teste');
  return dados;
}
// um servidor (uma "inicialização" do programa) com o destino dado. hora: a da passada (0 = qualquer hora do dia)
function servidor(dados, destino, cifrar, hora) {
  const s = bk.criar({ dados, instancia: INST, destino, chave: CHAVE, cifrar: cifrar !== false, gravarSincrono() {}, hora });
  servidores.push(s);
  return s;
}
// o id do diário tem resolução de um segundo: espera antes de cada backup
async function backup(s) { await esp(1100); return s.rodar('diario'); }

async function restaurarDe(destino) {
  const pasta = temp('restaurado');
  const logs = [];
  const r = await restaurar(pasta, undefined, { destino, chave: CHAVE, instancia: INST, log: (m) => logs.push(String(m)) });
  return { pasta, ruins: r.ruins, avisos: logs.filter((m) => /Aviso/.test(m)) };
}
// banco e arquivos restaurados são iguais aos de origem
function mesmosDados(pasta, dados) {
  if (!fs.readFileSync(path.join(pasta, 'db.json')).equals(fs.readFileSync(path.join(dados, 'db.json')))) return false;
  for (const sub of ['fotos', 'arquivos']) {
    const a = fs.readdirSync(path.join(dados, sub)).sort();
    const b = fs.existsSync(path.join(pasta, sub)) ? fs.readdirSync(path.join(pasta, sub)).sort() : [];
    if (JSON.stringify(a) !== JSON.stringify(b)) return false;
    for (const n of a) if (!fs.readFileSync(path.join(dados, sub, n)).equals(fs.readFileSync(path.join(pasta, sub, n)))) return false;
  }
  return true;
}
const lerObjeto = (buf) => JSON.parse((buf.subarray(0, 4).equals(bk.MAGIC) ? bk.abrirBuffer(buf, CHAVE) : buf).toString('utf8'));
const existePasta = (raiz) => (k) => fs.existsSync(path.join(raiz, ...k.split('/')));
const existeS3 = (s3) => (k) => s3.objetos.has('/' + BALDE + '/' + k);
// o índice do destino só cita o que existe nele (diário: o banco; arquivo: o próprio arquivo)
async function indiceCoerente(destino, existe) {
  const diarios = lerObjeto(await destino.baixar(INST + '/indice.json'));
  const arq = lerObjeto(await destino.baixar(INST + '/arquivos-indice.json'));
  const diariosOk = diarios.diarios.every((d) => existe(INST + '/diario/' + d.id + '/db.json.gz'));
  const arquivosOk = Object.keys(arq.arquivos).every((k) => existe(k));
  return { ok: diariosOk && arquivosOk, diarios, arq };
}
// contador de chamadas a tamanho() e de arquivos gravados, em volta de um destino real
function contador(destino) {
  const c = { tamanho: 0, arquivosGravados: 0 };
  const d = Object.assign({}, destino, {
    tamanho: (k) => { c.tamanho++; return destino.tamanho(k); },
    gravar: (k, corpo, t) => { if (k.includes('/arquivos/')) c.arquivosGravados++; return destino.gravar(k, corpo, t); },
  });
  return { d, c };
}

// S3 simulado em http (sem checar assinatura). Opções lidas a cada pedido (o teste pode mudá-las depois):
// negarHead: todo HEAD responde 403; negarHeadArquivos: 403 só no HEAD de /arquivos/; head503: quantos HEADs
// seguidos respondem 503 antes de voltar ao normal
function s3Falso(opcoes) {
  const o = opcoes || {};
  const objetos = new Map();
  const srv = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const k = decodeURIComponent(req.url.split('?')[0]);
      if (req.method === 'PUT') { objetos.set(k, Buffer.concat(partes)); res.statusCode = 200; return res.end(); }
      if (req.method === 'HEAD') {
        if (o.head503 > 0) { o.head503--; res.statusCode = 503; return res.end(); }
        if (o.negarHead || (o.negarHeadArquivos && k.includes('/arquivos/'))) { res.statusCode = 403; return res.end(); }
        if (!objetos.has(k)) { res.statusCode = 404; return res.end(); }
        res.setHeader('content-length', String(objetos.get(k).length));
        res.statusCode = 200;
        return res.end();
      }
      if (req.method === 'GET') {
        if (!objetos.has(k)) { res.statusCode = 404; return res.end('<Error>NoSuchKey</Error>'); }
        return res.end(objetos.get(k));
      }
      if (req.method === 'DELETE') { objetos.delete(k); res.statusCode = 204; return res.end(); }
      res.statusCode = 405;
      res.end();
    });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, objetos, url: 'http://127.0.0.1:' + srv.address().port })));
}
async function destinoS3Falso(opcoes) {
  const op = opcoes || {};
  const s3 = await s3Falso(op);
  s3s.push(s3);
  const destino = bk.destinoS3({ endpoint: s3.url, balde: BALDE, regiao: 'auto', chave: 'AKTESTE', segredo: 'segredo-de-teste' });
  return { s3, destino, opcoes: op };
}
// chave de um objeto no S3 simulado (como o fake guarda: /balde/chave)
const chaveS3 = (nome) => '/' + BALDE + '/' + INST + '/' + nome;
// texto de um índice (JSON) com a prova de arquivos `diasAtras` dias atrás
function envelhecerProva(texto, diasAtras) {
  const obj = JSON.parse(texto);
  obj.provaArquivos = Object.assign({}, obj.provaArquivos, { em: new Date(Date.now() - diasAtras * DIA).toISOString() });
  return JSON.stringify(obj);
}
// dados e um backup inicial numa pasta; devolve o `em` do diário feito e os dados
async function pastaComBackup(nFotos, nome) {
  const dados = criarDados(nFotos);
  const pasta = temp(nome);
  const r = await backup(servidor(dados, bk.destinoPasta(pasta), false));
  return { dados, pasta, emInicial: r.ultimo && r.ultimo.em, erro: r.erro };
}

async function cenario(nome, fn) {
  try { await fn(); } catch (e) { confere(nome + ') cenário terminou com exceção', false, e && e.message); }
}
// virada do dia (meia-noite de Brasília, 03:00 UTC) no meio de um cenário que usa a passada: espera passar se faltam
// menos de 10 s, para o dia não mudar entre o backup e a conferência
async function esperarVirada() {
  const fuso = 3 * 3600 * 1000;
  const agora = Date.now();
  const proxima = (Math.floor((agora - fuso) / DIA) + 1) * DIA + fuso;
  if (proxima - agora < 10000) await esp(proxima - agora + 1000);
}

(async () => {
  await cenario('a', async () => {
    const dados = criarDados(6);
    const A = temp('pasta-a'), B = temp('pasta-b');
    const r1 = await backup(servidor(dados, bk.destinoPasta(A), false));
    confere('a) backup na pasta A sem erro', r1.erro === '', r1.erro);
    const r2 = await backup(servidor(dados, bk.destinoPasta(B), false));
    confere('a) troca para a pasta B: backup sem erro', r2.erro === '', r2.erro);
    const restB = await restaurarDe(bk.destinoPasta(B));
    confere('a) restaurar de B devolve todos os arquivos, sem aviso', mesmosDados(restB.pasta, dados) && restB.avisos.length === 0, restB.avisos.join(' | '));
    const ix = await indiceCoerente(bk.destinoPasta(B), existePasta(B));
    confere('a) o índice de B só cita diários e arquivos que existem em B', ix.ok, JSON.stringify(ix.diarios.diarios.map((d) => d.id)));
  });

  await cenario('b', async () => {
    const dados = criarDados(6);
    const A = temp('pasta-a');
    const r1 = await backup(servidor(dados, bk.destinoPasta(A), false));
    confere('b) backup inicial na pasta sem erro', r1.erro === '', r1.erro);
    const { s3, destino } = await destinoS3Falso();
    const r2 = await backup(servidor(dados, destino, true));
    confere('b) troca para S3 cifrado: backup sem erro', r2.erro === '', r2.erro);
    const restS3 = await restaurarDe(destino);
    confere('b) restaurar do S3 devolve todos os arquivos, sem aviso', mesmosDados(restS3.pasta, dados) && restS3.avisos.length === 0, restS3.avisos.join(' | '));
    const ix = await indiceCoerente(destino, existeS3(s3));
    confere('b) o índice do S3 só cita diários e arquivos que existem nele', ix.ok, JSON.stringify(ix.diarios.diarios.map((d) => d.id)));
  });

  await cenario('c', async () => {
    const dados = criarDados(4);
    const D = temp('pasta-d');
    // índice estragado pela versão antiga (sem conferido): cita um diário que não existe, um arquivo que não existe e
    // um arquivo com tamanho errado
    const DIARIO_FANTASMA = '2026-11-01T030000Z';
    fs.mkdirSync(path.join(D, INST), { recursive: true });
    fs.writeFileSync(path.join(D, INST, 'indice.json'), JSON.stringify({ diarios: [{ id: DIARIO_FANTASMA, em: '2026-11-01T06:00:00.000Z', motivo: 'diario', sha256: 'a'.repeat(64), tamanho: 10, contagem: { clientes: 1 }, arquivosNovos: 0, cifrado: false, provado: true }], provaArquivos: null }));
    fs.writeFileSync(path.join(D, INST, 'arquivos-indice.json'), JSON.stringify({ arquivos: {
      [INST + '/arquivos/fotos/foto-sumida.jpg']: { t: 500, m: 1, h: 'b'.repeat(64) },
      [INST + '/arquivos/fotos/foto1.jpg']: { t: 1, m: 1, h: 'c'.repeat(64) },
    } }));
    const r = await backup(servidor(dados, bk.destinoPasta(D)));
    confere('c) destino estragado: o backup seguinte roda sem erro', r.erro === '', r.erro);
    const ix = await indiceCoerente(bk.destinoPasta(D), existePasta(D));
    const tamanhoReal = fs.statSync(path.join(dados, 'fotos', 'foto1.jpg')).size;
    confere('c) o índice conserta: sem diário nem arquivo fantasma, e o tamanho errado é corrigido',
      ix.ok && !ix.diarios.diarios.some((d) => d.id === DIARIO_FANTASMA) && !(INST + '/arquivos/fotos/foto-sumida.jpg' in ix.arq.arquivos)
      && ix.arq.arquivos[INST + '/arquivos/fotos/foto1.jpg'].t === tamanhoReal, JSON.stringify(ix.arq.arquivos));
    const rest = await restaurarDe(bk.destinoPasta(D));
    confere('c) restaurar devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  await cenario('d', async () => {
    const dados = criarDados(5);
    const E = temp('pasta-e');
    const r1 = await backup(servidor(dados, bk.destinoPasta(E)));
    confere('d) primeiro backup sem erro', r1.erro === '', r1.erro);
    const { d, c } = contador(bk.destinoPasta(E));
    const r2 = await backup(servidor(dados, d));
    confere('d) segundo backup no mesmo destino: sem erro', r2.erro === '', r2.erro);
    confere('d) segundo backup no mesmo destino: zero consultas (tamanho)', c.tamanho === 0, c.tamanho);
    confere('d) segundo backup no mesmo destino: nenhum arquivo reenviado', c.arquivosGravados === 0, c.arquivosGravados);
  });

  await cenario('e', async () => {
    const dados = criarDados(8);
    const F = temp('pasta-f');
    const base = bk.destinoPasta(F);
    const total = fs.readdirSync(path.join(dados, 'fotos')).length + fs.readdirSync(path.join(dados, 'arquivos')).length;
    let tentativas = 0;
    // o destino cai depois de 5 arquivos gravados
    const caindo = Object.assign({}, base, {
      gravar: (k, corpo, t) => {
        if (k.includes('/arquivos/') && ++tentativas > 5) { if (corpo && corpo.destroy) corpo.destroy(); return Promise.reject(new Error('destino caiu no meio')); }
        return base.gravar(k, corpo, t);
      },
    });
    const r1 = await backup(servidor(dados, caindo));
    confere('e) envio interrompido: o backup registra o erro', /destino caiu/.test(r1.erro), r1.erro);
    const { d, c } = contador(base);
    const r2 = await backup(servidor(dados, d));
    confere('e) segunda tentativa termina sem erro', r2.erro === '', r2.erro);
    confere('e) segunda tentativa não reenvia os 5 que já tinham ido', c.arquivosGravados === total - 5, c.arquivosGravados + ' de ' + (total - 5));
    const rest = await restaurarDe(base);
    confere('e) restaurar devolve todos os arquivos, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  await cenario('f', async () => {
    // o S3 já tem um backup, com os dois índices SEM `conferido` (versão antiga); o HEAD de /arquivos/ recusa (403)
    const dados = criarDados(3);
    const { s3, destino, opcoes } = await destinoS3Falso();
    const r1 = await backup(servidor(dados, destino, false));
    confere('f) backup inicial no S3 sem erro', r1.erro === '', r1.erro);
    for (const nome of ['indice.json', 'arquivos-indice.json']) {
      const obj = JSON.parse(s3.objetos.get(chaveS3(nome)).toString('utf8'));
      delete obj.conferido;
      s3.objetos.set(chaveS3(nome), Buffer.from(JSON.stringify(obj)));
    }
    const nomes = ['indice.json', 'arquivos-indice.json'];
    const antes = nomes.map((n) => Buffer.from(s3.objetos.get(chaveS3(n))));
    opcoes.negarHeadArquivos = true;
    const r2 = await backup(servidor(dados, destino, false));
    confere('f) HEAD de arquivos recusado (403): o backup falha com o erro preenchido', /403/.test(r2.erro), r2.erro);
    confere('f) os dois índices do S3 ficam com os mesmos bytes de antes', nomes.every((n, i) => antes[i].equals(s3.objetos.get(chaveS3(n)))), '');
  });

  await cenario('g', async () => {
    const dados = criarDados(3);
    const Gp = temp('pasta-gp'), H = temp('pasta-h');
    const r0 = await backup(servidor(dados, bk.destinoPasta(Gp)));
    confere('g) backup com banco cheio sem erro', r0.erro === '', r0.erro);
    fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify({ cols: {} }));
    // mesmo processo: a segunda tentativa usa a mesma instância, depois de a primeira ter falhado
    const srv = servidor(dados, bk.destinoPasta(H));
    const r1 = await srv.rodar('diario');
    confere('g) destino trocado com banco vazio: a trava segura o backup', /banco está vazio/.test(r1.erro), r1.erro);
    const r2 = await srv.rodar('diario');
    confere('g) a trava continua valendo na tentativa seguinte (mesmo processo)', /banco está vazio/.test(r2.erro), r2.erro);
    confere('g) nada foi gravado no destino novo', !fs.existsSync(path.join(H, INST, 'indice.json')), '');
  });

  await cenario('h', async () => {
    const dados = criarDados(4);
    const I = temp('pasta-i'), J = temp('pasta-j');
    const r1 = await backup(servidor(dados, bk.destinoPasta(I)));
    const r2 = await backup(servidor(dados, bk.destinoPasta(J)));
    fs.writeFileSync(path.join(dados, 'fotos', 'nova.jpg'), 'foto nova, depois da troca');
    const r3 = await backup(servidor(dados, bk.destinoPasta(I)));
    confere('h) troca de ida, troca de volta: backups sem erro', r1.erro === '' && r2.erro === '' && r3.erro === '', [r1.erro, r2.erro, r3.erro].join(' | '));
    const rest = await restaurarDe(bk.destinoPasta(I));
    confere('h) restaurar da pasta antiga devolve tudo, com o arquivo novo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
    const ix = await indiceCoerente(bk.destinoPasta(I), existePasta(I));
    confere('h) o índice da pasta antiga só cita o que existe nela', ix.ok, JSON.stringify(ix.diarios.diarios.map((d) => d.id)));
  });

  await cenario('i', async () => {
    const dados = criarDados(3);
    const K = temp('pasta-k');
    const r1 = await backup(servidor(dados, bk.destinoPasta(K)));
    confere('i) backup inicial sem erro', r1.erro === '', r1.erro);
    const caminho = path.join(dados, 'fotos', 'foto2.jpg');
    const conteudo = fs.readFileSync(caminho);
    fs.rmSync(caminho);
    const r2 = await backup(servidor(dados, bk.destinoPasta(K)));
    confere('i) arquivo apagado do disco: backup sem erro', r2.erro === '', r2.erro);
    const ix = await indiceCoerente(bk.destinoPasta(K), existePasta(K));
    confere('i) arquivo apagado do disco continua no índice do destino', ix.arq.arquivos[INST + '/arquivos/fotos/foto2.jpg'] !== undefined, '');
    const rest = await restaurarDe(bk.destinoPasta(K));
    const restaurado = path.join(rest.pasta, 'fotos', 'foto2.jpg');
    confere('i) e é restaurado com o conteúdo de antes', fs.existsSync(restaurado) && fs.readFileSync(restaurado).equals(conteudo), '');
  });

  await cenario('j', async () => {
    // A → B; o arquivo muda no disco com o mesmo tamanho e outra data, vai só para B; volta para A: A tem de receber o novo
    const dados = criarDados(0);
    const c1 = 'conteudo-antigo-0001', c2 = 'conteudo-novo-000002'; // mesmo tamanho
    const caminho = path.join(dados, 'fotos', 'troca.jpg');
    fs.writeFileSync(caminho, c1);
    const A = temp('pasta-ja'), B = temp('pasta-jb');
    const r1 = await backup(servidor(dados, bk.destinoPasta(A)));
    confere('j) backup em A sem erro', r1.erro === '', r1.erro);
    const r2 = await backup(servidor(dados, bk.destinoPasta(B)));
    confere('j) troca para B: backup sem erro', r2.erro === '', r2.erro);
    fs.writeFileSync(caminho, c2);
    fs.utimesSync(caminho, new Date('2020-01-01T00:00:00Z'), new Date('2020-01-01T00:00:00Z'));
    const r3 = await backup(servidor(dados, bk.destinoPasta(B)));
    confere('j) em B, o arquivo muda (mesmo tamanho, outra data): backup sem erro', r3.erro === '', r3.erro);
    const r4 = await backup(servidor(dados, bk.destinoPasta(A)));
    confere('j) volta para A: backup sem erro', r4.erro === '', r4.erro);
    const rest = await restaurarDe(bk.destinoPasta(A));
    const restaurado = path.join(rest.pasta, 'fotos', 'troca.jpg');
    confere('j) restaurar de A devolve o conteúdo novo, sem aviso', fs.existsSync(restaurado) && fs.readFileSync(restaurado, 'utf8') === c2 && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (k) troca no mesmo dia: o último diário local não está no destino novo; a passada faz o backup já, sem esperar
  await cenario('k', async () => {
    await esperarVirada();
    const { dados, emInicial } = await pastaComBackup(4, 'pasta-k');
    const { destino } = await destinoS3Falso();
    await esp(1100);
    const sB = servidor(dados, destino, false, 0);
    await sB.passada();
    const r = sB.resumo();
    confere('k) troca no mesmo dia: a passada faz o backup no destino novo, sem erro', r.erro === '' && !!r.ultimo && r.ultimo.em !== emInicial, r.erro + ' ' + JSON.stringify(r.ultimo));
    const rest = await restaurarDe(destino);
    confere('k) restaurar do destino novo devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (k) destino novo fora do ar (HEAD 403): o último backup continua no resumo, com o erro; quando volta, a passada faz
  await cenario('k fora do ar', async () => {
    await esperarVirada();
    const { dados, emInicial } = await pastaComBackup(4, 'pasta-kf');
    const { destino, opcoes } = await destinoS3Falso({ negarHead: true });
    await esp(1100);
    const sB = servidor(dados, destino, false, 0);
    await sB.passada();
    const r1 = sB.resumo();
    confere('k) destino novo fora do ar: resumo().ultimo não perde o valor', !!r1.ultimo && r1.ultimo.em === emInicial, JSON.stringify(r1.ultimo));
    confere('k) destino novo fora do ar: o erro vem preenchido', /não consegui conferir/.test(r1.erro) && /403/.test(r1.erro), r1.erro);
    opcoes.negarHead = false;
    await esp(1100);
    await sB.passada();
    const r2 = sB.resumo();
    confere('k) destino voltou: a passada seguinte faz o backup, sem erro', r2.erro === '' && !!r2.ultimo && r2.ultimo.em !== emInicial, r2.erro);
    const rest = await restaurarDe(destino);
    confere('k) restaurar do destino devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (k2) sem troca, no mesmo dia: a passada consulta o último diário uma vez e não faz backup; a segunda não consulta
  await cenario('k2', async () => {
    await esperarVirada();
    const { dados, pasta, emInicial } = await pastaComBackup(3, 'pasta-k2');
    const { d, c } = contador(bk.destinoPasta(pasta));
    const s = servidor(dados, d, false, 0);
    await s.passada();
    const r1 = s.resumo();
    confere('k2) mesmo destino, mesmo dia: a passada consulta o último diário uma vez', c.tamanho === 1, c.tamanho);
    confere('k2) ... e não faz backup novo, sem erro', !!r1.ultimo && r1.ultimo.em === emInicial && r1.erro === '', r1.erro);
    await s.passada();
    confere('k2) a segunda passada não consulta nada', c.tamanho === 1, c.tamanho);
  });

  // (k3) banco vazio depois da troca: a trava de banco vazio continua barrando o backup no destino novo
  await cenario('k3', async () => {
    await esperarVirada();
    const { dados } = await pastaComBackup(3, 'pasta-k3');
    fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify({ cols: {} }));
    const B = temp('pasta-k3b');
    const sB = servidor(dados, bk.destinoPasta(B), false, 0);
    await sB.passada();
    confere('k3) banco vazio depois da troca: a passada continua barrada pela trava', /banco está vazio/.test(sB.resumo().erro), sB.resumo().erro);
    confere('k3) nada foi gravado no destino novo', !fs.existsSync(path.join(B, INST, 'indice.json')), '');
  });

  // (l) um arquivo sumiu do destino, que traz `conferido: 1`: com a prova vencida o arquivo é reenviado; com a prova em
  // dia não há consulta (e ele não volta: a conferência semanal é que conserta)
  async function destinoComArquivoSumido(nome) {
    const dados = criarDados(3);
    const B = temp(nome);
    const r1 = await backup(servidor(dados, bk.destinoPasta(B), false));
    fs.rmSync(path.join(B, INST, 'arquivos', 'fotos', 'foto2.jpg'));
    return { dados, B, erro1: r1.erro };
  }
  await cenario('l', async () => {
    const { dados, B, erro1 } = await destinoComArquivoSumido('pasta-l');
    confere('l) backup inicial sem erro', erro1 === '', erro1);
    // a prova de arquivos vence no destino e na lista local
    const destIndice = path.join(B, INST, 'indice.json'), localIndice = path.join(dados, 'backup', 'nuvem-indice.json');
    fs.writeFileSync(destIndice, envelhecerProva(fs.readFileSync(destIndice, 'utf8'), 8));
    fs.writeFileSync(localIndice, envelhecerProva(fs.readFileSync(localIndice, 'utf8'), 8));
    const { d, c } = contador(bk.destinoPasta(B));
    const r2 = await backup(servidor(dados, d, false));
    confere('l) prova vencida: o backup seguinte sem erro', r2.erro === '', r2.erro);
    confere('l) prova vencida: o arquivo que sumiu é reenviado (só ele)', c.arquivosGravados === 1, c.arquivosGravados);
    confere('l) prova vencida: o arquivo volta ao destino', fs.existsSync(path.join(B, INST, 'arquivos', 'fotos', 'foto2.jpg')), '');
  });
  await cenario('l2', async () => {
    const { dados, B, erro1 } = await destinoComArquivoSumido('pasta-l2');
    confere('l2) backup inicial sem erro', erro1 === '', erro1);
    const { d, c } = contador(bk.destinoPasta(B));
    const r2 = await backup(servidor(dados, d, false));
    confere('l2) prova em dia: backup sem erro', r2.erro === '', r2.erro);
    confere('l2) prova em dia: nenhuma consulta ao destino (tamanho)', c.tamanho === 0, c.tamanho);
    confere('l2) prova em dia: nenhum arquivo reenviado', c.arquivosGravados === 0, c.arquivosGravados);
  });

  // (m) A → B; a primeira ida a B cai na prova de arquivos (depois de gravar o banco e os arquivos); o servidor religa
  // e a passada refaz a prova em B: a prova de A não vale no destino novo
  await cenario('m', async () => {
    const dados = criarDados(3);
    const A = temp('pasta-ma'), B = temp('pasta-mb');
    const rA = await backup(servidor(dados, bk.destinoPasta(A), false));
    confere('m) backup em A sem erro', rA.erro === '', rA.erro);
    const base = bk.destinoPasta(B);
    let tentativasProva = 0;
    const caindo = Object.assign({}, base, {
      baixarArquivo: (k, arq) => (tentativasProva++ === 0 ? Promise.reject(new Error('destino caiu na prova')) : base.baixarArquivo(k, arq)),
    });
    await esp(1100);
    const rIda = await servidor(dados, caindo, false).rodar('diario');
    confere('m) a primeira ida a B cai na prova: o backup registra o erro', /destino caiu na prova/.test(rIda.erro), rIda.erro);
    const antesDoReinicio = Date.now();
    const sNovo = servidor(dados, base, false, 0);
    await esp(1100);
    await sNovo.passada();
    const r = sNovo.resumo();
    confere('m) o servidor religa e a passada faz o backup em B, sem erro', r.erro === '' && !!r.ultimo, r.erro);
    confere('m) a prova de arquivos é refeita em B, depois da troca', !!r.provaArquivos && Date.parse(r.provaArquivos.em) >= antesDoReinicio && r.provaArquivos.conferidos > 0, JSON.stringify(r.provaArquivos));
    const rest = await restaurarDe(base);
    confere('m) restaurar de B devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (n) um 503 isolado no HEAD não é erro: a tentativa repete e o backup termina sem erro
  await cenario('n', async () => {
    const dados = criarDados(3);
    const { s3, destino, opcoes } = await destinoS3Falso();
    const r1 = await backup(servidor(dados, destino, false));
    confere('n) backup inicial no S3 sem erro', r1.erro === '', r1.erro);
    // a prova do destino vence: o backup confere cada arquivo e diário com HEAD
    const remoto = chaveS3('indice.json');
    s3.objetos.set(remoto, Buffer.from(envelhecerProva(s3.objetos.get(remoto).toString('utf8'), 8)));
    opcoes.head503 = 1;
    const r2 = await backup(servidor(dados, destino, false));
    confere('n) um HEAD com 503: o backup termina sem erro', r2.erro === '', r2.erro);
    confere('n) o 503 foi de fato servido (e repetido)', opcoes.head503 === 0, opcoes.head503);
  });

  // (o) a data da prova é lida uma vez, na sincronização: a prova do destino tem 7 dias menos 1 min no começo do backup, e
  // o relógio passa de 7 dias logo depois de o banco ser gravado. Nesse backup a prova não é refeita
  await cenario('o', async () => {
    const dados = criarDados(3);
    const B = temp('pasta-o');
    const r0 = await backup(servidor(dados, bk.destinoPasta(B), false));
    confere('o) backup inicial sem erro', r0.erro === '', r0.erro);
    await esp(1100);
    // a prova do destino e a da lista local, ambas com 7 dias menos 1 min (conta com o relógio no instante do backup)
    const emVelho = new Date(Date.now() - 7 * DIA + 60000).toISOString();
    for (const arq of [path.join(B, INST, 'indice.json'), path.join(dados, 'backup', 'nuvem-indice.json')]) {
      const obj = JSON.parse(fs.readFileSync(arq, 'utf8'));
      obj.provaArquivos = Object.assign({}, obj.provaArquivos, { em: emVelho });
      fs.writeFileSync(arq, JSON.stringify(obj));
    }
    const base = bk.destinoPasta(B), relogioReal = Date.now;
    let deslocamento = 0, provasBaixadas = 0, depoisDoBanco = false;
    const dest = Object.assign({}, base, {
      baixarArquivo: (k, arq) => { provasBaixadas++; return base.baixarArquivo(k, arq); },
      gravar: (k, corpo, t) => {
        if (!depoisDoBanco && k.endsWith('/db.json.gz')) { depoisDoBanco = true; deslocamento = 120000; }
        return base.gravar(k, corpo, t);
      },
    });
    const s = servidor(dados, dest, false);
    Date.now = () => relogioReal() + deslocamento;
    let r1;
    try { r1 = await s.rodar('diario'); } finally { Date.now = relogioReal; }
    confere('o) backup sem erro', r1.erro === '', r1.erro);
    confere('o) a prova lida em dia não é refeita neste backup (nenhum arquivo sorteado é baixado)', provasBaixadas === 0, provasBaixadas);
    confere('o) a data da prova continua a do destino (não foi renovada)', !!r1.provaArquivos && r1.provaArquivos.em === emVelho, JSON.stringify(r1.provaArquivos));
  });

  // (p) A → B → A. Um arquivo novo (Y) entra depois de A e antes de B, então ao voltar para A ele não está lá e sai da
  // lista: isso faz a prova rodar nesta tentativa. Um arquivo (X) some de A, com a prova de A em dia: a 1ª tentativa
  // falha na prova (o sorteio pega X, forçado a passar por todos); a 2ª não confia na lista do destino, reenvia o que
  // falta e termina sem erro. Sem Y, a prova em dia de A não roda e X só volta na conferência semanal (ver o cabeçalho)
  await cenario('p', async () => {
    const dados = criarDados(3);
    const A = temp('pasta-pa'), B = temp('pasta-pb');
    const rA = await backup(servidor(dados, bk.destinoPasta(A), false));
    confere('p) backup em A sem erro', rA.erro === '', rA.erro);
    fs.writeFileSync(path.join(dados, 'fotos', 'y.jpg'), 'foto nova, só no backup de B');
    const rB = await backup(servidor(dados, bk.destinoPasta(B), false));
    confere('p) troca para B (com o arquivo novo): backup sem erro', rB.erro === '', rB.erro);
    const sumido = path.join(A, INST, 'arquivos', 'fotos', 'foto2.jpg');
    fs.rmSync(sumido);
    // a amostra da prova tem até 5 arquivos (aqui são 5 no total): o sorteio passa por todos, em ordem
    const sorteioReal = crypto.randomInt;
    let n = 0;
    crypto.randomInt = (max) => (n++) % max;
    let r1, r2;
    const sA = servidor(dados, bk.destinoPasta(A), false);
    try {
      await esp(1100);
      r1 = await sA.rodar('diario');
      await esp(1100);
      r2 = await sA.rodar('diario');
    } finally { crypto.randomInt = sorteioReal; }
    confere('p) 1ª tentativa falha na prova (o sorteio pega o arquivo sumido)', !!r1 && /ENOENT/.test(r1.erro), r1 && r1.erro);
    confere('p) 2ª tentativa termina sem erro', !!r2 && r2.erro === '', r2 && r2.erro);
    confere('p) o arquivo sumido e o arquivo novo voltam a A', fs.existsSync(sumido) && fs.existsSync(path.join(A, INST, 'arquivos', 'fotos', 'y.jpg')), '');
    const rest = await restaurarDe(bk.destinoPasta(A));
    confere('p) restaurar de A devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (q) troca para B com o PUT recusado (403): antes de qualquer passada, o resumo não mostra o backup de A e traz o
  // erro. B volta e a passada faz o backup
  await cenario('q', async () => {
    await esperarVirada();
    const dados = criarDados(3);
    const A = temp('pasta-qa');
    const rA = await backup(servidor(dados, bk.destinoPasta(A), false));
    confere('q) backup em A sem erro', rA.erro === '', rA.erro);
    const { destino } = await destinoS3Falso();
    let recusar = true;
    const recusado = Object.assign({}, destino, {
      gravar: (k, corpo, t) => (recusar ? Promise.reject(Object.assign(new Error('S3 PUT ' + k + ': 403'), { status: 403 })) : destino.gravar(k, corpo, t)),
    });
    const sB = servidor(dados, recusado, false, 0);
    const r1 = await sB.rodar('diario');
    confere('q) PUT recusado (403) na troca: resumo().ultimo é null', r1.ultimo === null, JSON.stringify(r1.ultimo));
    confere('q) PUT recusado: o erro vem preenchido', /403/.test(r1.erro), r1.erro);
    recusar = false;
    await esp(1100);
    await sB.passada();
    const r2 = sB.resumo();
    confere('q) B volta: a passada faz o backup, sem erro', r2.erro === '' && !!r2.ultimo, r2.erro);
    const rest = await restaurarDe(destino);
    confere('q) restaurar de B devolve tudo, sem aviso', mesmosDados(rest.pasta, dados) && rest.avisos.length === 0, rest.avisos.join(' | '));
  });

  // (r) rodar durante outro rodar: a resposta traz o destino e rodando: true (e não o estado interno)
  await cenario('r', async () => {
    const dados = criarDados(3);
    const R = temp('pasta-r');
    const s = servidor(dados, bk.destinoPasta(R), false);
    const emCurso = s.rodar('diario');
    const durante = await s.rodar('diario');
    const fim = await emCurso;
    confere('r) rodar durante outro rodar: a resposta traz o destino e rodando: true', durante.destino === 'pasta' && durante.rodando === true, JSON.stringify(durante));
    confere('r) o backup que estava em andamento termina sem erro', fim.erro === '', fim.erro);
  });

  // (s) a passada com a consulta presa: encerrar() antes de soltar, e nenhum backup roda. Depois, um rodar manual que
  // termina durante a consulta fica como o último backup: a passada não o troca
  await cenario('s', async () => {
    await esperarVirada();
    const { dados, pasta } = await pastaComBackup(3, 'pasta-s');
    const base = bk.destinoPasta(pasta);
    let soltar1, gravacoes1 = 0, segurar1 = true;
    const preso1 = new Promise((ok) => { soltar1 = ok; });
    // a consulta, quando solta, diz que o último diário não está no destino: sem encerrar(), a passada faria o backup
    const d1 = Object.assign({}, base, {
      tamanho: (k) => { if (segurar1) { segurar1 = false; return preso1.then(() => null); } return base.tamanho(k); },
      gravar: (k, corpo, t) => { gravacoes1++; return base.gravar(k, corpo, t); },
    });
    const s1 = servidor(dados, d1, false, 0);
    const p1 = s1.passada();
    s1.encerrar();
    soltar1();
    await p1;
    confere('s) passada com a consulta presa: encerrar() antes de soltar, e nenhum backup roda', gravacoes1 === 0, 'gravações: ' + gravacoes1);

    let soltar2, primeiro2 = true;
    const preso2 = new Promise((ok) => { soltar2 = ok; });
    const d2 = Object.assign({}, base, {
      tamanho: (k) => { if (primeiro2) { primeiro2 = false; return preso2.then(() => base.tamanho(k)); } return base.tamanho(k); },
    });
    const s2 = servidor(dados, d2, false, 0);
    const p2 = s2.passada();
    await esp(1100);
    const manual = await s2.rodar('diario');
    soltar2();
    await p2;
    const depois = s2.resumo();
    confere('s) rodar manual que termina durante a consulta: o último backup é o do manual', manual.erro === '' && !!manual.ultimo && !!depois.ultimo && depois.ultimo.em === manual.ultimo.em, JSON.stringify(depois.ultimo));
    s2.encerrar();
  });

  for (const s of servidores) s.encerrar();
  for (const s3 of s3s) { s3.srv.close(); if (s3.srv.closeAllConnections) s3.srv.closeAllConnections(); }
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
  console.log(falhas.length ? 'FALHOU: ' + falhas.length + ' verificação(ões)' : 'ok: todas as verificações passaram');
  process.exit(falhas.length ? 1 : 0);
})();
