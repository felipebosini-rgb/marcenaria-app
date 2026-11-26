'use strict';
/*
 * Restaura um backup da nuvem numa pasta NOVA (nunca por cima dos dados em uso).
 *
 *   node servidor/restaurar.js <pasta-nova> [id-do-backup | lista]
 *
 * Usa as mesmas variáveis do servidor: KLISTOCCH_BACKUP_DESTINO, KLISTOCCH_BACKUP_DIR ou KLISTOCCH_S3_*,
 * KLISTOCCH_INSTANCIA e KLISTOCCH_CHAVE_MESTRA (a mesma da implantação, se o backup é cifrado).
 * Sem id restaura o mais recente. Confere o sha256 do banco e de cada arquivo. Depois de conferir a pasta nova,
 * aponte KLISTOCCH_DADOS (ou o volume) para ela e ligue o servidor.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const bk = require('./backup-nuvem');
const segredo = require('./segredo');
const amb = require('./ambiente');

const PASTA_DE = { fotos: 'fotos', arquivos: 'arquivos', nfe: path.join('arquivos', 'nfe'), certificados: 'certificados', whatsapp: 'whatsapp' };

async function restaurar(destinoPasta, id, o) {
  o = o || {};
  const destino = o.destino || bk.destinoDoAmbiente(process.env);
  if (!destino) throw new Error('KLISTOCCH_BACKUP_DESTINO=nenhum: não há de onde restaurar.');
  const chave = o.chave !== undefined ? o.chave : segredo.chaveDe('backup');
  const inst = o.instancia || amb.INSTANCIA;
  const abre = (b) => (b.subarray(0, 4).equals(bk.MAGIC) ? bk.abrirBuffer(b, chave) : b);
  const log = o.log || console.log;
  const indice = JSON.parse(abre(await destino.baixar(inst + '/indice.json')).toString('utf8'));
  const lista = (indice.diarios || []).slice().sort((a, b) => a.id.localeCompare(b.id));
  if (id === 'lista') { lista.forEach((d) => log(d.id + '  ' + d.em + '  ' + Object.entries(d.contagem || {}).map(([k, v]) => k + ':' + v).join(' '))); return { lista }; }
  const reg = id ? lista.find((d) => d.id === id) : lista[lista.length - 1];
  if (!reg) throw new Error('backup ' + (id || '(nenhum)') + ' não encontrado. Use "lista" para ver os disponíveis.');
  destinoPasta = path.resolve(destinoPasta);
  if (fs.existsSync(destinoPasta) && fs.readdirSync(destinoPasta).length) throw new Error('a pasta ' + destinoPasta + ' não está vazia. Restaure sempre numa pasta nova.');
  fs.mkdirSync(destinoPasta, { recursive: true });
  const base = inst + '/diario/' + reg.id + '/';
  const db = zlib.gunzipSync(abre(await destino.baixar(base + 'db.json.gz')));
  if (crypto.createHash('sha256').update(db).digest('hex') !== reg.sha256) throw new Error('o banco do backup ' + reg.id + ' não confere (sha256). Tente outro.');
  JSON.parse(db.toString('utf8'));
  fs.writeFileSync(path.join(destinoPasta, 'db.json'), db);
  for (const nome of ['config.json', 'usuarios.json']) {
    try { fs.writeFileSync(path.join(destinoPasta, nome), zlib.gunzipSync(abre(await destino.baixar(base + nome + '.gz')))); }
    catch (e) { log('Aviso: ' + nome + ' não veio (' + e.message + ').'); }
  }
  let arquivos = {};
  try { arquivos = JSON.parse(abre(await destino.baixar(inst + '/arquivos-indice.json')).toString('utf8')).arquivos || {}; } catch (e) { log('Aviso: sem a lista de arquivos (' + e.message + ').'); }
  // cada arquivo: baixa para um temporário e abre em fluxo (um .skp de 300 MB não passa pela memória)
  let n = 0, ruins = 0;
  const tmp = path.join(destinoPasta, '.restaurando.tmp');
  for (const [k, info] of Object.entries(arquivos)) {
    const m = /\/arquivos\/(fotos|arquivos|nfe|certificados|whatsapp)\/([A-Za-z0-9_.-]+)$/.exec(k);
    if (!m) continue;
    const d = path.join(destinoPasta, PASTA_DE[m[1]]);
    fs.mkdirSync(d, { recursive: true });
    const final = path.join(d, m[2]);
    try {
      await destino.baixarArquivo(k, tmp);
      const h = await bk.abrirArquivo(tmp, final + '.parcial', chave);
      if (h !== info.h) throw new Error('conteúdo diferente do enviado');
      fs.renameSync(final + '.parcial', final);
      n++;
    } catch (e) {
      ruins++;
      fs.rmSync(final + '.parcial', { force: true });
      log('Aviso: ' + m[2] + ' não veio (' + e.message + '); fica de fora.');
    }
  }
  fs.rmSync(tmp, { force: true });
  for (const p of ['fotos', 'arquivos', 'backup']) fs.mkdirSync(path.join(destinoPasta, p), { recursive: true });
  // o servidor restaurado já conhece os backups e os arquivos que existem no destino (não reenvia nem esconde nada)
  fs.writeFileSync(path.join(destinoPasta, 'backup', 'nuvem-indice.json'), JSON.stringify(indice, null, 1));
  fs.writeFileSync(path.join(destinoPasta, 'backup', 'nuvem-enviados.json'), JSON.stringify(arquivos));
  log('Restaurado o backup ' + reg.id + ' (' + reg.em + ') em ' + destinoPasta + ': banco conferido, ' + n + ' arquivos' + (ruins ? ', ' + ruins + ' com problema' : '') + '.');
  return { id: reg.id, arquivos: n, ruins };
}

module.exports = { restaurar };

if (require.main === module) {
  const [pasta, id] = process.argv.slice(2);
  if (!pasta) { console.error('Uso: node servidor/restaurar.js <pasta-nova> [id-do-backup | lista]'); process.exit(1); }
  restaurar(pasta, id).catch((e) => { console.error('Não restaurei: ' + e.message); process.exit(1); });
}
