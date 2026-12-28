'use strict';
/*
 * Gravação com garantia no disco, também quando o servidor roda com as permissões do Node (node --permission).
 * Nesse modo o Node recusa fsync (ERR_ACCESS_DENIED). Então o arquivo é aberto com O_SYNC: cada escrita só volta
 * depois de estar no disco, que é a mesma garantia do fsync. No modo normal o comportamento é o de sempre.
 * Quem grava usa estas funções em vez de fs.openSync e fs.fsyncSync (arquivo.js, diario.js, server.js, whatsapp).
 */
const fs = require('fs');
const path = require('path');

const TAM_PEDACO = 1024 * 1024; // leitura e escrita do forcarArquivoAberto no modo restrito
const O_GRAVAR = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_SYNC;
const erroEio = (m) => Object.assign(new Error(m), { code: 'EIO' });

// true só quando o Node foi ligado com --permission (process.permission só existe nesse caso)
const restrito = () => process.permission !== undefined;

// descritor para gravar do zero (cria ou troca o conteúdo)
function abrirParaGravar(arq) {
  return restrito() ? fs.openSync(arq, O_GRAVAR, 0o666) : fs.openSync(arq, 'w');
}

// descritor para acrescentar no fim (cria se não existir)
function abrirParaAcrescentar(arq) {
  return restrito() ? fs.openSync(arq, 'as') : fs.openSync(arq, 'a');
}

// manda ao disco o que foi escrito no descritor. No modo restrito não faz nada: o descritor já foi aberto com
// O_SYNC, então cada escrita já volta só depois de estar no disco.
function forcar(fd) {
  if (restrito()) return;
  fs.fsyncSync(fd);
}

// escreve todos os bytes (texto em UTF-8 ou Buffer). Escrita que não avança é erro de gravação.
function escreverTudo(fd, dado) {
  const b = typeof dado === 'string' ? Buffer.from(dado, 'utf8') : dado;
  let p = 0;
  while (p < b.length) {
    const n = fs.writeSync(fd, b, p, b.length - p);
    if (!(n > 0)) throw erroEio('gravação incompleta');
    p += n;
  }
}

// a pasta também vai ao disco (arquivo novo ou renomeado). Erro é ignorado: Windows não abre pasta, e alguns sistemas
// não suportam. No modo restrito não existe fsync de pasta: grava 1 byte num arquivo .sinc dentro dela, aberto com
// O_SYNC. Como o tamanho vai a 0 (O_TRUNC) e volta a 1 a cada vez, o ext4 fecha o journal, e com ele vão as trocas
// de nome feitas antes. A garantia da troca de nome no modo restrito depende disso (limite conhecido, só ext4).
function forcarPasta(dir) {
  if (restrito()) {
    let fd = null;
    try { fd = fs.openSync(path.join(dir, '.sinc'), O_GRAVAR, 0o666); fs.writeSync(fd, '.'); } catch (e) { /* segue */ }
    finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* segue */ } } }
    return;
  }
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch (e) { /* Windows ou sistema sem suporte */ }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* segue */ } } }
}

// grava o texto no arquivo (cria ou troca) e manda ao disco antes de chamar cb(erro | null).
// O descritor é sempre fechado, com erro ou sem.
function gravarComSync(arq, texto, cb) {
  const dado = typeof texto === 'string' ? Buffer.from(texto, 'utf8') : texto;
  const abrir = (k) => (restrito() ? fs.open(arq, O_GRAVAR, 0o666, k) : fs.open(arq, 'w', k));
  abrir((e, fd) => {
    if (e) return cb(e);
    escreverAssincrono(fd, dado, 0, (e2) => {
      if (e2) return fs.close(fd, () => cb(e2));
      if (restrito()) return fs.close(fd, (e4) => cb(e4 || null));
      fs.fsync(fd, (e3) => fs.close(fd, (e4) => cb(e3 || e4 || null)));
    });
  });
}
function escreverAssincrono(fd, b, p, cb) {
  if (p >= b.length) return cb(null);
  fs.write(fd, b, p, b.length - p, null, (e, n) => {
    if (e) return cb(e);
    if (!(n > 0)) return cb(erroEio('gravação incompleta'));
    escreverAssincrono(fd, b, p + n, cb);
  });
}

// para arquivo já gravado por um fluxo (ex.: pedaços da nuvem): manda ao disco. No modo restrito, se o fsync for
// recusado (ERR_ACCESS_DENIED), copia o arquivo para <arq>.sinc com O_SYNC e troca pelo original. Outro erro sobe.
async function forcarArquivoAberto(arq) {
  const fh = await fs.promises.open(arq, 'r+');
  let negado = false;
  try { await fh.sync(); }
  catch (e) { if (!restrito() || e.code !== 'ERR_ACCESS_DENIED') throw e; negado = true; }
  finally { await fh.close(); }
  if (negado) await reescreverComSync(arq);
}
async function reescreverComSync(arq) {
  const sinc = arq + '.sinc';
  const origem = await fs.promises.open(arq, 'r');
  try {
    const destino = await fs.promises.open(sinc, O_GRAVAR, 0o666);
    try {
      const pedaco = Buffer.alloc(TAM_PEDACO);
      for (let pos = 0; ;) {
        const { bytesRead } = await origem.read(pedaco, 0, TAM_PEDACO, pos);
        if (bytesRead === 0) break;
        let p = 0;
        while (p < bytesRead) {
          const { bytesWritten } = await destino.write(pedaco, p, bytesRead - p);
          if (!(bytesWritten > 0)) throw erroEio('gravação incompleta');
          p += bytesWritten;
        }
        pos += bytesRead;
      }
    } finally { await destino.close(); }
  } catch (e) {
    try { await fs.promises.unlink(sinc); } catch (x) { /* já não existe */ }
    throw e;
  } finally { await origem.close(); }
  await fs.promises.rename(sinc, arq);
}

module.exports = { restrito, abrirParaGravar, abrirParaAcrescentar, forcar, escreverTudo, forcarPasta, gravarComSync, forcarArquivoAberto };
