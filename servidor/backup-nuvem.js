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
 * Trocar o destino: a lista do próprio destino manda quando traz `conferido: 1` (os índices gravados por este código
 * levam) e a prova de arquivos dele tem até 7 dias. Índice sem `conferido`, prova vencida, ou entrada que não bate com
 * a local é conferida no destino (tamanho ou existência); o que o destino não tem sai da lista e é enviado de novo.
 * Depois da troca, a passada (a cada 10 minutos, e um minuto depois de ligar) confere o último diário no destino: se ele não
 * está lá, o backup roda na mesma passada, sem esperar o dia seguinte. Destino fora do ar: a conferência recomeça na
 * passada seguinte, sem a espera de 1 hora (que vale só para backup que falhou). A prova de arquivos (5 sorteados)
 * roda a cada 7 dias, e de novo quando algo sai da lista, o destino não tem índice ou a prova não está em dia (também
 * depois de uma prova que falhou). Depois de encerrar(), a passada não consulta nem faz backup.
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
// até 3 tentativas para erro de rede (sem status) ou 5xx, com esperas de 0,5 s e 1,5 s; 403 e outros 4xx sobem na hora
async function comRepeticao(fn) {
  const esperas = [500, 1500];
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      const repetivel = !e || e.status === undefined || e.status >= 500;
      if (i >= esperas.length || !repetivel) throw e;
      await new Promise((ok) => setTimeout(ok, esperas[i]));
    }
  }
}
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
    // tamanho do que está no destino, ou null se não existe; outro erro sobe (nunca vira "não existe")
    async tamanho(chave) { try { return (await fs.promises.stat(local(chave))).size; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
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
    // tamanho pelo cabeçalho do HEAD; 404 = não existe; 403 e outro erro sobem (nunca vira "não existe"). Rede e 5xx
    // repetem (comRepeticao: o pedir em si não repete). 200 sem content-length numérico é erro.
    async tamanho(chave) {
      const r = await comRepeticao(() => cli.pedir('HEAD', chave));
      if (r.status === 404) return null;
      const cl = r.cabecalhos['content-length'];
      if (!/^\d+$/.test(String(cl || ''))) throw new Error('S3 HEAD sem tamanho (content-length)');
      return Number(cl);
    },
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
  // conferência do último diário no destino atual (ver passada): ultimoConferido = já conferido desde o último backup
  // bem-sucedido ou ao ligar; faltaNoDestino = o diário local não está no destino, então o próximo backup roda já
  let ultimoConferido = false, faltaNoDestino = false, conferindo = false, msgConferencia = '', ultimaFalha = 0;
  // desconfiado: a última prova de arquivos falhou (a lista do destino não vale sem conferir até um backup passar);
  // encerrado: depois de encerrar() a passada não consulta nem faz backup
  let desconfiado = false, encerrado = false;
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
  // Conferência com o destino. Trocar de pasta ou de balde, ou um destino gravado por versão antiga, não pode fazer a
  // lista local ser aceita sem conferir: a entrada do destino tem preferência (ver escolher).
  const soma = (c) => Object.values(c || {}).reduce((a, n) => a + (Number(n) || 0), 0);
  let temHistorico = false; // algum diário (local ou do destino) com dados: a trava de banco vazio continua valendo
  // roda fn sobre os itens, até 8 ao mesmo tempo; para no primeiro erro
  async function emLotes(itens, fn) {
    let i = 0, erro = null;
    const trabalho = async () => { while (i < itens.length && !erro) { const x = itens[i++]; try { await fn(x); } catch (e) { erro = erro || e; } } };
    await Promise.all(Array.from({ length: Math.min(8, itens.length) }, trabalho));
    if (erro) throw erro;
  }
  const arquivoNoDestino = async (k, e) => { const t = await ctx.destino.tamanho(k); return t !== null && (t === e.t || t === e.t + 32); };
  const diarioNoDestino = async (d) => (await ctx.destino.tamanho(inst + '/diario/' + d.id + '/db.json.gz')) !== null;
  // L: a entrada local; D: a do destino. D conferida vale como está, sem consulta, mesmo que a local seja diferente:
  // tamanho igual não prova conteúdo igual (A → B → A). Senão vale D se o destino a tem; senão L, se o destino a tem;
  // senão ela sai da lista e o arquivo ou diário é enviado de novo (o único custo é reenviar após envio interrompido)
  async function escolher(L, D, conferida, existe) {
    if (D && conferida) return D;
    if (D && (await existe(D))) return D;
    if (L && (await existe(L))) return L;
    return null;
  }
  async function sincronizar() {
    const ri = await lerRemoto('indice.json');
    const ra = await lerRemoto('arquivos-indice.json');
    const diariosRemotos = ri && Array.isArray(ri.diarios) ? ri.diarios.filter((d) => d && d.id) : [];
    if ([...indice.diarios, ...diariosRemotos].some((d) => soma(d.contagem) > 0)) temHistorico = true;
    // as listas novas ficam em variáveis; só no fim trocam enviados, diários e a prova
    const diarios = new Map(), arquivos = new Map();
    const locais = new Map(indice.diarios.map((d) => [d.id, d]));
    const remotos = new Map(diariosRemotos.map((d) => [d.id, d]));
    // a lista do destino só vale sem conferir se a prova de arquivos dele tem até 7 dias: uma cópia incompleta, ou um
    // objeto apagado nela, traz o `conferido` junto, e a conferência semanal conserta
    const provaEmDia = !desconfiado && !!(ri && ri.provaArquivos && Date.now() - Date.parse(ri.provaArquivos.em) <= 7 * DIA);
    const confDiarios = !!(ri && ri.conferido === 1 && provaEmDia);
    await emLotes([...new Set([...locais.keys(), ...remotos.keys()])], async (id) => {
      const v = await escolher(locais.get(id), remotos.get(id), confDiarios, diarioNoDestino);
      if (v) diarios.set(id, v);
    });
    const remotoArq = new Map(Object.entries(ra && ra.arquivos ? ra.arquivos : {}));
    const confArq = !!(ra && ra.conferido === 1 && provaEmDia);
    let saiu = false;
    await emLotes([...new Set([...Object.keys(enviados), ...remotoArq.keys()])], async (k) => {
      const v = await escolher(enviados[k], remotoArq.get(k), confArq, (e) => arquivoNoDestino(k, e));
      if (v) arquivos.set(k, v); else saiu = true;
    });
    let prova = indice.provaArquivos;
    if (ri && Array.isArray(ri.diarios) && ri.provaArquivos && (!prova || String(ri.provaArquivos.em) > String(prova.em))) prova = ri.provaArquivos;
    // algo saiu da lista, o destino não tem índice (destino novo) ou a prova do destino não está em dia: a prova roda
    // neste backup. Esta leitura é a única que decide: rodar não relê a data. A prova de um destino antigo não vale no novo
    if (saiu || ri === null || !provaEmDia) prova = null;
    enviados = Object.fromEntries(arquivos);
    indice.diarios = [...diarios.values()].sort((a, b) => a.id.localeCompare(b.id));
    indice.provaArquivos = prova;
    // o último diário que este processo tinha como feito saiu da lista (o destino não o tem): o resumo deixa de mostrá-lo
    // e o próximo backup roda já, sem esperar o dia seguinte
    if (estado.ultimo && !indice.diarios.some((d) => d.id === estado.ultimo.id)) { estado.ultimo = null; faltaNoDestino = true; }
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
    let n = 0, caiu = false, erro;
    const pastas = [['fotos', path.join(ctx.dados, 'fotos')], ['arquivos', path.join(ctx.dados, 'arquivos')], ['nfe', path.join(ctx.dados, 'arquivos', 'nfe')], ['certificados', path.join(ctx.dados, 'certificados')], ['whatsapp', path.join(ctx.dados, 'whatsapp')]];
    try {
      for (const [rot, dir] of pastas) {
        let nomes = [];
        try { nomes = await fs.promises.readdir(dir); } catch (e) { continue; }
        for (const nome of nomes) {
          if (!/^[A-Za-z0-9_.-]{1,120}$/.test(nome) || /\.(parcial|tmp|sinc)$/.test(nome)) continue;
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
    } catch (e) { caiu = true; erro = e; }
    // o que já foi para o destino fica registrado mesmo se o envio cair no meio: a próxima tentativa não reenvia
    try { gravarArquivoSeguro(MAN, JSON.stringify(enviados)); }
    catch (e2) {
      // envio e gravação da lista falharam: sobe o primeiro erro (o do envio); o segundo vai para o log
      if (!caiu) throw e2;
      console.error('Backup da nuvem: também não consegui gravar a lista de enviados:', String(e2 && e2.message || e2));
    }
    if (caiu) throw erro;
    await ctx.destino.gravar(inst + '/arquivos-indice.json', fecha(Buffer.from(JSON.stringify({ conferido: 1, arquivos: enviados }))));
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
    if (estado.rodando) return resumo(); // o backup em andamento: a resposta traz o destino e rodando: true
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
      const atual = JSON.parse(db.toString('utf8'));
      const totalAgora = Object.values(atual.cols || {}).reduce((a, c) => a + Object.keys(c || {}).length, 0);
      if (!totalAgora && (temHistorico || indice.diarios.some((d) => soma(d.contagem) > 0)) && !ctx.permitirVazio) {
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
      // a prova roda quando sincronizar a tirou (ver lá); aqui não se relê a data
      let provaArq = indice.provaArquivos;
      if (!provaArq) {
        try { provaArq = indice.provaArquivos = Object.assign({ em: agora.toISOString() }, await provarArquivos()); }
        catch (e) { desconfiado = true; throw e; }
      }
      const reg = { id, em: agora.toISOString(), motivo: motivo || 'diario', sha256: shaDb, tamanho: db.length, contagem, arquivosNovos: novos, cifrado: !!cifra, provado: true };
      indice.diarios.push(reg);
      // retenção
      const manter = aManter(indice.diarios);
      for (const x of indice.diarios.filter((d) => !manter.has(d.id))) {
        for (const nome of ['db.json.gz', 'config.json.gz', 'usuarios.json.gz']) await ctx.destino.apagar(inst + '/diario/' + x.id + '/' + nome).catch(() => {});
      }
      indice.diarios = indice.diarios.filter((d) => manter.has(d.id));
      gravarArquivoSeguro(IND, JSON.stringify(indice, null, 1));
      await ctx.destino.gravar(inst + '/indice.json', fecha(Buffer.from(JSON.stringify(Object.assign({}, indice, { conferido: 1 })))));
      estado = { rodando: false, ultimo: reg, erro: '', tentativa: estado.tentativa, provaArquivos: provaArq };
      faltaNoDestino = false;
      ultimoConferido = true;
      desconfiado = false;
    } catch (e) {
      estado.rodando = false;
      estado.erro = String(e && e.message || e).slice(0, 400);
      console.error('Backup da nuvem:', estado.erro);
    }
    return resumo();
  }

  // Conferência do último diário local no destino atual (ao ligar e a cada troca de destino). Não rejeita: o erro
  // vira estado.erro e a próxima passada tenta de novo, sem a espera de 1 hora.
  async function conferirUltimo() {
    const u = indice.diarios[indice.diarios.length - 1];
    const antes = estado.ultimo;
    conferindo = true;
    try {
      let existe;
      try { existe = await diarioNoDestino(u); }
      catch (e) {
        // destino fora do ar (403, rede): não conclui nada
        if (estado.rodando || estado.ultimo !== antes) return;
        msgConferencia = ('não consegui conferir o destino do backup (' + String(e && e.message || e) + ')').slice(0, 400);
        estado.erro = msgConferencia;
        return;
      }
      // um backup começou ou terminou durante a consulta: ele é que manda no estado
      if (estado.rodando || estado.ultimo !== antes) return;
      ultimoConferido = true;
      if (estado.erro && estado.erro === msgConferencia) estado.erro = '';
      // não existe no destino: o resumo não mostra o backup do destino antigo; indice.diarios fica (a trava depende dele)
      if (!existe) { faltaNoDestino = true; estado.ultimo = null; }
    } finally { conferindo = false; }
  }
  // passada: a cada 10 minutos, e um minuto depois de ligar (e nos testes, `passada`). Passou da hora do backup e o de hoje
  // (Brasília) ainda não foi feito → faz; sem o último diário no destino, faz já, sem olhar a hora.
  async function talvez() {
    if (!ctx.destino || estado.rodando || conferindo || encerrado) return;
    if (!ultimoConferido && indice.diarios.length) await conferirUltimo();
    if (estado.rodando || encerrado) return; // depois da consulta: encerrar() pode ter sido chamado nela
    const b = brasilia();
    const hoje = indice.diarios.some((d) => brasilia(new Date(d.em)).dia === b.dia && d.motivo === 'diario');
    if (!faltaNoDestino && (hoje || b.hora < (ctx.hora == null ? 3 : ctx.hora))) return;
    if (estado.erro && Date.now() - ultimaFalha < 3600 * 1000) return; // depois de uma falha, tenta de novo em 1 hora
    await rodar('diario');
    if (estado.erro) ultimaFalha = Date.now();
  }
  const passadaSegura = () => { talvez().catch((e) => console.error('Backup da nuvem (passada):', String(e && e.message || e))); };
  const tmr = setInterval(passadaSegura, 10 * 60 * 1000); tmr.unref();
  const tmr0 = setTimeout(passadaSegura, 60 * 1000); tmr0.unref();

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
  // passada: a mesma da agenda (usada nos testes)
  return { rodar, resumo, passada: talvez, encerrar() { encerrado = true; clearInterval(tmr); clearTimeout(tmr0); } };
}

module.exports = { criar, destinoDoAmbiente, destinoPasta, destinoS3, cifrarBuffer, abrirBuffer, fluxoCifrado, abrirArquivo, naoExiste, brasilia, MAGIC };
