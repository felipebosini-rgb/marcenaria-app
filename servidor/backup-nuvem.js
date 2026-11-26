'use strict';
/*
 * Backup fora do servidor (modo nuvem): uma vez por dia, numa pasta montada (outro disco/volume) ou num armazenamento
 * compatível com S3 (Cloudflare R2, AWS S3, Backblaze B2). O que vai:
 *
 *   <instancia>/diario/<AAAA-MM-DDTHHMMSSZ>/db.json.gz         banco (todas as coleções)
 *   <instancia>/diario/<…>/config.json.gz                      configurações (as senhas já vão cifradas pela chave mestra)
 *   <instancia>/diario/<…>/usuarios.json.gz                    usuários do escritório (só o hash das senhas)
 *   <instancia>/arquivos/<pasta>/<nome>                        fotos, arquivos do projeto, XML das NF-e, certificados e
 *                                                              mensagens do WhatsApp (um arquivo por mês),
 *                                                              enviados uma vez (e de novo só se mudarem)
 *   <instancia>/indice.json e arquivos-indice.json             o que existe, para restaurar sem listar o balde
 *
 * Cifra: no S3 vai sempre cifrado (AES-256-GCM, chave derivada da chave mestra; formato KLB1 | iv | dados | tag).
 * Na pasta, só com KLISTOCCH_BACKUP_CIFRAR=1. Sem a chave mestra o backup cifrado não abre: guarde-a fora do servidor.
 *
 * Retenção: 30 diários e o primeiro de cada mês nos últimos 12 meses. Os arquivos (fotos etc.) não saem pela retenção.
 * Prova: a cada backup o banco é baixado de volta, aberto e conferido (sha256 e leitura das coleções); uma vez por
 * semana 5 arquivos sorteados também são baixados e conferidos. Restaurar: servidor/restaurar.js (sempre numa pasta nova).
 *
 * Variáveis: KLISTOCCH_BACKUP_DESTINO (pasta | s3 | nenhum), KLISTOCCH_BACKUP_DIR (padrão /backups),
 * KLISTOCCH_S3_ENDPOINT (R2: https://<conta>.r2.cloudflarestorage.com), KLISTOCCH_S3_BALDE, KLISTOCCH_S3_REGIAO (R2: auto),
 * KLISTOCCH_S3_CHAVE, KLISTOCCH_S3_SEGREDO (use uma chave que só lê e grava neste balde), KLISTOCCH_BACKUP_HORA (padrão 3).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { Transform, Writable, Readable, pipeline } = require('stream');
const s3 = require('./s3');
const { gravarArquivoSeguro, lerJson } = require('./arquivo');

const MAGIC = Buffer.from('KLB1');
const DIA = 24 * 3600 * 1000;

// ---------- cifra ----------
function cifrarBuffer(b, chave) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const ct = Buffer.concat([c.update(b), c.final()]);
  return Buffer.concat([MAGIC, iv, ct, c.getAuthTag()]);
}
function abrirBuffer(b, chave) {
  if (b.length < 32 || !b.subarray(0, 4).equals(MAGIC)) throw new Error('arquivo de backup sem o formato KLB1 (cifrado com outra versão?)');
  if (!chave) throw new Error('backup cifrado: defina KLISTOCCH_CHAVE_MESTRA (a mesma da implantação)');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, b.subarray(4, 16));
  d.setAuthTag(b.subarray(b.length - 16));
  return Buffer.concat([d.update(b.subarray(16, b.length - 16)), d.final()]);
}
function fluxoCifrado(chave) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  let comecou = false;
  const cabeca = (t) => { if (!comecou) { comecou = true; t.push(Buffer.concat([MAGIC, iv])); } };
  return new Transform({
    transform(pedaco, _e, cb) { cabeca(this); cb(null, c.update(pedaco)); },
    flush(cb) { cabeca(this); const f = c.final(); if (f.length) this.push(f); this.push(c.getAuthTag()); cb(); },
  });
}

// abre (em fluxo) um arquivo baixado, cifrado ou não, gravando em arqSaida (ou em lugar nenhum) → sha256 do conteúdo
async function abrirArquivo(arqEntrada, arqSaida, chave) {
  const st = await fs.promises.stat(arqEntrada);
  const fd = await fs.promises.open(arqEntrada, 'r');
  const cab = Buffer.alloc(16), tag = Buffer.alloc(16);
  let cifrado = false;
  try {
    await fd.read(cab, 0, 16, 0);
    cifrado = st.size >= 32 && cab.subarray(0, 4).equals(MAGIC);
    if (cifrado) await fd.read(tag, 0, 16, st.size - 16);
  } finally { await fd.close(); }
  const hash = crypto.createHash('sha256');
  const etapas = [];
  if (cifrado) {
    if (!chave) throw new Error('backup cifrado: defina KLISTOCCH_CHAVE_MESTRA (a mesma da implantação)');
    const d = crypto.createDecipheriv('aes-256-gcm', chave, cab.subarray(4, 16));
    d.setAuthTag(tag);
    etapas.push(st.size > 32 ? fs.createReadStream(arqEntrada, { start: 16, end: st.size - 17 }) : Readable.from([]), d);
  } else etapas.push(fs.createReadStream(arqEntrada));
  etapas.push(new Transform({ transform(p, _e, cb) { hash.update(p); cb(null, p); } }));
  etapas.push(arqSaida ? fs.createWriteStream(arqSaida) : new Writable({ write(_p, _e, cb) { cb(); } }));
  await new Promise((ok, falha) => pipeline(...etapas, (e) => (e ? falha(e) : ok())));
  return hash.digest('hex');
}
const naoExiste = (e) => !!e && (e.code === 'ENOENT' || e.status === 404);

// ---------- destinos ----------
function destinoPasta(raiz) {
  raiz = path.resolve(raiz);
  const local = (chave) => path.join(raiz, ...s3.chaveOk(chave).split('/'));
  return {
    nome: 'pasta', descricao: raiz,
    async gravar(chave, corpo) {
      const d = local(chave); await fs.promises.mkdir(path.dirname(d), { recursive: true });
      const tmp = d + '.parcial';
      if (Buffer.isBuffer(corpo)) await fs.promises.writeFile(tmp, corpo);
      else await new Promise((ok, falha) => { const o = fs.createWriteStream(tmp); corpo.on('error', falha); o.on('error', falha); o.on('finish', ok); corpo.pipe(o); });
      await fs.promises.rename(tmp, d);
    },
    async baixar(chave) { return fs.promises.readFile(local(chave)); },
    async baixarArquivo(chave, arq) { await fs.promises.copyFile(local(chave), arq); },
    async apagar(chave) { await fs.promises.rm(local(chave), { force: true }); },
  };
}
function destinoS3(c) {
  const cli = s3.cliente(c);
  return {
    nome: 's3', descricao: c.endpoint.replace(/^https?:\/\//, '').replace(/\/.*$/, '') + '/' + c.balde,
    async gravar(chave, corpo, tamanho) { await cli.pedir('PUT', chave, { corpo, tamanho, tipo: 'application/octet-stream' }); },
    async baixar(chave) { return (await cli.pedir('GET', chave)).corpo; },
    async baixarArquivo(chave, arq) { await cli.pedir('GET', chave, { paraArquivo: arq }); },
    async apagar(chave) { await cli.pedir('DELETE', chave); },
  };
}
function destinoDoAmbiente(env) {
  const d = String(env.KLISTOCCH_BACKUP_DESTINO || 'pasta');
  if (d === 'nenhum') return null;
  if (d === 's3') return destinoS3({ endpoint: env.KLISTOCCH_S3_ENDPOINT || '', balde: env.KLISTOCCH_S3_BALDE || '', regiao: env.KLISTOCCH_S3_REGIAO || 'auto', chave: env.KLISTOCCH_S3_CHAVE || '', segredo: env.KLISTOCCH_S3_SEGREDO || '' });
  return destinoPasta(env.KLISTOCCH_BACKUP_DIR || '/backups');
}

// hora e data de Brasília (o servidor roda em UTC)
function brasilia(d) { const x = new Date((d || new Date()).getTime() - 3 * 3600 * 1000); return { dia: x.toISOString().slice(0, 10), hora: x.getUTCHours() }; }

/*
 * ctx: { dados, instancia, destino, chave (Buffer|null), cifrar (bool), gravarSincrono(), contar() → {colecao: n}, hora }
 */
function criar(ctx) {
  const inst = ctx.instancia;
  const IND = path.join(ctx.dados, 'backup', 'nuvem-indice.json');
  const MAN = path.join(ctx.dados, 'backup', 'nuvem-enviados.json');
  fs.mkdirSync(path.dirname(IND), { recursive: true });
  let indice = { diarios: [], provaArquivos: null }, enviados = {};
  try { indice = Object.assign(indice, lerJson(IND)); } catch (e) { /* começa vazio */ }
  try { enviados = lerJson(MAN); } catch (e) { enviados = {}; }
  let estado = { rodando: false, ultimo: indice.diarios.length ? indice.diarios[indice.diarios.length - 1] : null, erro: '', tentativa: '' };
  const cifra = ctx.cifrar && ctx.chave;
  const fecha = (b) => (cifra ? cifrarBuffer(b, ctx.chave) : b);
  const abre = (b) => (b.subarray(0, 4).equals(MAGIC) ? abrirBuffer(b, ctx.chave) : b);

  // o índice e a lista de arquivos do destino entram na conta antes de gravar os novos: um servidor ligado com a
  // pasta vazia (ou recém-restaurado) nunca apaga da lista os backups que já existem lá
  async function lerRemoto(nome) {
    try { return JSON.parse(abre(await ctx.destino.baixar(inst + '/' + nome)).toString('utf8')); }
    catch (e) {
      if (naoExiste(e)) return null;
      const m = /authenticate|KLISTOCCH_CHAVE_MESTRA|bad decrypt/i.test(String(e.message)) ? 'o ' + nome + ' do destino está cifrado com outra chave mestra (KLISTOCCH_CHAVE_MESTRA diferente da que fez os backups)' : 'não consegui ler ' + nome + ' no destino do backup (' + e.message + ')';
      throw new Error(m + '; nada foi gravado por cima');
    }
  }
  async function sincronizar() {
    const ri = await lerRemoto('indice.json');
    if (ri && Array.isArray(ri.diarios)) {
      const porId = new Map(indice.diarios.map((d) => [d.id, d]));
      for (const d of ri.diarios) if (d && d.id && !porId.has(d.id)) porId.set(d.id, d);
      indice.diarios = [...porId.values()].sort((a, b) => a.id.localeCompare(b.id));
      if (ri.provaArquivos && (!indice.provaArquivos || String(ri.provaArquivos.em) > String(indice.provaArquivos.em))) indice.provaArquivos = ri.provaArquivos;
    }
    const ra = await lerRemoto('arquivos-indice.json');
    if (ra && ra.arquivos) for (const [k, v] of Object.entries(ra.arquivos)) if (!enviados[k]) enviados[k] = v;
  }
  const shaLocal = async (arq) => { const h = crypto.createHash('sha256'); await new Promise((ok, falha) => pipeline(fs.createReadStream(arq), new Writable({ write(p, _e, cb) { h.update(p); cb(); } }), (e) => (e ? falha(e) : ok()))); return h.digest('hex'); };

  async function enviarArquivo(pasta, nome, arq, st) {
    const chave = inst + '/arquivos/' + pasta + '/' + nome;
    const hash = crypto.createHash('sha256');
    // o sha256 é calculado no caminho (um Transform: nada se perde enquanto o destino ainda prepara a gravação)
    const conta = new Transform({ transform(pedaco, _e, cb) { hash.update(pedaco); cb(null, pedaco); } });
    // pipeline: um erro de leitura (arquivo apagado no meio) chega até o destino, que desiste do envio
    const etapas = [fs.createReadStream(arq), conta].concat(cifra ? [fluxoCifrado(ctx.chave)] : []);
    const corpo = pipeline(...etapas, () => {});
    await ctx.destino.gravar(chave, corpo, st.size + (cifra ? 32 : 0));
    enviados[chave] = { t: st.size, m: Math.floor(st.mtimeMs), h: hash.digest('hex') };
  }
  // fotos, arquivos do projeto, XML das NF-e e certificados ainda não enviados (ou que mudaram)
  async function enviarArquivos() {
    let n = 0;
    const pastas = [['fotos', path.join(ctx.dados, 'fotos')], ['arquivos', path.join(ctx.dados, 'arquivos')], ['nfe', path.join(ctx.dados, 'arquivos', 'nfe')], ['certificados', path.join(ctx.dados, 'certificados')], ['whatsapp', path.join(ctx.dados, 'whatsapp')]];
    for (const [rot, dir] of pastas) {
      let nomes = [];
      try { nomes = await fs.promises.readdir(dir); } catch (e) { continue; }
      for (const nome of nomes) {
        if (!/^[A-Za-z0-9_.-]{1,120}$/.test(nome) || /\.(parcial|tmp)$/.test(nome)) continue;
        const arq = path.join(dir, nome);
        let st; try { st = await fs.promises.stat(arq); } catch (e) { continue; }
        if (!st.isFile()) continue;
        const k = inst + '/arquivos/' + rot + '/' + nome;
        const ja = enviados[k];
        if (ja && ja.t === st.size && ja.m === Math.floor(st.mtimeMs)) continue;
        // mesmo tamanho, outra data (arquivo restaurado ou copiado): se o conteúdo é o mesmo, não reenvia
        if (ja && ja.t === st.size && ja.h && (await shaLocal(arq)) === ja.h) { enviados[k] = Object.assign({}, ja, { m: Math.floor(st.mtimeMs) }); continue; }
        await enviarArquivo(rot, nome, arq, st);
        if (++n % 20 === 0) gravarArquivoSeguro(MAN, JSON.stringify(enviados));
      }
    }
    gravarArquivoSeguro(MAN, JSON.stringify(enviados));
    await ctx.destino.gravar(inst + '/arquivos-indice.json', fecha(Buffer.from(JSON.stringify({ arquivos: enviados }))));
    return n;
  }

  // 30 diários + o primeiro de cada mês (12 meses)
  function aManter(lista) {
    const ordenada = lista.slice().sort((a, b) => a.id.localeCompare(b.id));
    const manter = new Set(ordenada.slice(-30).map((x) => x.id));
    const meses = new Map();
    for (const x of ordenada) { const m = x.id.slice(0, 7); if (!meses.has(m)) meses.set(m, x.id); }
    [...meses.values()].slice(-12).forEach((id) => manter.add(id));
    return manter;
  }

  // sorteia até 5 arquivos (de preferência até 50 MB), baixa para um temporário e confere em fluxo (sem encher a memória)
  async function provarArquivos() {
    const todas = Object.keys(enviados);
    if (!todas.length) return { conferidos: 0 };
    const pequenas = todas.filter((k) => enviados[k].t <= 50 * 1024 * 1024);
    const chaves = pequenas.length ? pequenas : todas;
    const amostra = [];
    for (let i = 0; i < Math.min(5, chaves.length); i++) amostra.push(chaves[crypto.randomInt(chaves.length)]);
    const tmp = path.join(ctx.dados, 'backup', 'prova.tmp');
    try {
      for (const k of amostra) {
        await ctx.destino.baixarArquivo(k, tmp);
        if ((await abrirArquivo(tmp, null, ctx.chave)) !== enviados[k].h) throw new Error('prova: o arquivo ' + k.split('/').pop() + ' voltou diferente do enviado');
      }
    } finally { await fs.promises.rm(tmp, { force: true }); }
    return { conferidos: amostra.length };
  }

  async function rodar(motivo) {
    if (!ctx.destino) throw new Error('Backup desligado (KLISTOCCH_BACKUP_DESTINO=nenhum).');
    if (estado.rodando) return estado;
    estado.rodando = true; estado.tentativa = new Date().toISOString();
    try {
      ctx.gravarSincrono();
      await sincronizar();
      const agora = new Date();
      const id = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '').replace(/^(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
      const base = inst + '/diario/' + id + '/';
      const db = fs.readFileSync(path.join(ctx.dados, 'db.json'));
      const shaDb = crypto.createHash('sha256').update(db).digest('hex');
      // banco vazio quando o último backup tinha dados (volume errado, pasta perdida): não vira "o mais recente"
      const soma = (c) => Object.values(c || {}).reduce((a, n) => a + (Number(n) || 0), 0);
      const atual = JSON.parse(db.toString('utf8'));
      const totalAgora = Object.values(atual.cols || {}).reduce((a, c) => a + Object.keys(c || {}).length, 0);
      if (!totalAgora && indice.diarios.some((d) => soma(d.contagem) > 0) && !ctx.permitirVazio) {
        throw new Error('o banco está vazio e o backup anterior tem dados: o backup ficou suspenso para não esconder os anteriores. Restaure (servidor/restaurar.js) ou, se o banco vazio for de propósito, defina KLISTOCCH_BACKUP_PERMITIR_VAZIO=1');
      }
      await ctx.destino.gravar(base + 'db.json.gz', fecha(zlib.gzipSync(db)));
      for (const nome of ['config.json', 'usuarios.json']) {
        const arq = path.join(ctx.dados, nome);
        if (fs.existsSync(arq)) await ctx.destino.gravar(base + nome + '.gz', fecha(zlib.gzipSync(fs.readFileSync(arq))));
      }
      const novos = await enviarArquivos();
      // prova: o banco volta igual e abre
      const volta = zlib.gunzipSync(abre(await ctx.destino.baixar(base + 'db.json.gz')));
      if (crypto.createHash('sha256').update(volta).digest('hex') !== shaDb) throw new Error('prova: o banco voltou diferente do enviado');
      const lido = JSON.parse(volta.toString('utf8'));
      if (!lido || !lido.cols) throw new Error('prova: o banco enviado não abre');
      const contagem = {};
      for (const c of Object.keys(lido.cols)) contagem[c] = Object.keys(lido.cols[c] || {}).length;
      // prova semanal de arquivos sorteados
      let provaArq = indice.provaArquivos;
      if (!provaArq || Date.now() - Date.parse(provaArq.em) > 7 * DIA) provaArq = indice.provaArquivos = Object.assign({ em: agora.toISOString() }, await provarArquivos());
      const reg = { id, em: agora.toISOString(), motivo: motivo || 'diario', sha256: shaDb, tamanho: db.length, contagem, arquivosNovos: novos, cifrado: !!cifra, provado: true };
      indice.diarios.push(reg);
      // retenção
      const manter = aManter(indice.diarios);
      for (const x of indice.diarios.filter((d) => !manter.has(d.id))) {
        for (const nome of ['db.json.gz', 'config.json.gz', 'usuarios.json.gz']) await ctx.destino.apagar(inst + '/diario/' + x.id + '/' + nome).catch(() => {});
      }
      indice.diarios = indice.diarios.filter((d) => manter.has(d.id));
      gravarArquivoSeguro(IND, JSON.stringify(indice, null, 1));
      await ctx.destino.gravar(inst + '/indice.json', fecha(Buffer.from(JSON.stringify(indice))));
      estado = { rodando: false, ultimo: reg, erro: '', tentativa: estado.tentativa, provaArquivos: provaArq };
    } catch (e) {
      estado.rodando = false;
      estado.erro = String(e && e.message || e).slice(0, 400);
      console.error('Backup da nuvem:', estado.erro);
    }
    return resumo();
  }

  // confere a cada 10 minutos: passou da hora do backup e o de hoje (Brasília) ainda não foi feito → faz
  let ultimaFalha = 0;
  function talvez() {
    if (!ctx.destino || estado.rodando) return;
    const b = brasilia();
    const hoje = indice.diarios.some((d) => brasilia(new Date(d.em)).dia === b.dia && d.motivo === 'diario');
    if (hoje || b.hora < (ctx.hora == null ? 3 : ctx.hora)) return;
    if (estado.erro && Date.now() - ultimaFalha < 3600 * 1000) return; // depois de uma falha, tenta de novo em 1 hora
    rodar('diario').then(() => { if (estado.erro) ultimaFalha = Date.now(); });
  }
  const tmr = setInterval(talvez, 10 * 60 * 1000); tmr.unref();
  const tmr0 = setTimeout(talvez, 60 * 1000); tmr0.unref();

  function resumo() {
    const u = estado.ultimo;
    const atrasado = !u || Date.now() - Date.parse(u.em) > 30 * 3600 * 1000;
    return {
      destino: ctx.destino ? ctx.destino.nome : 'nenhum', onde: ctx.destino ? ctx.destino.descricao : '', cifrado: !!cifra,
      rodando: estado.rodando, ultimo: u ? { em: u.em, tamanho: u.tamanho, arquivosNovos: u.arquivosNovos, provado: u.provado, contagem: u.contagem } : null,
      erro: estado.erro, tentativa: estado.tentativa, diarios: indice.diarios.length, atrasado,
      provaArquivos: indice.provaArquivos, arquivos: Object.keys(enviados).length,
    };
  }
  return { rodar, resumo, encerrar() { clearInterval(tmr); clearTimeout(tmr0); } };
}

module.exports = { criar, destinoDoAmbiente, destinoPasta, destinoS3, cifrarBuffer, abrirBuffer, fluxoCifrado, abrirArquivo, naoExiste, brasilia, MAGIC };
