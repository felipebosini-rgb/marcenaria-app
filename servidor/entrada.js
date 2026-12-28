'use strict';
/*
 * Entrada do porteiro (nuvem/porteiro): a empresa não tem .env próprio. Quem liga o processo manda, na entrada padrão,
 * uma linha JSON com a chave da empresa, o token do porteiro, os domínios, os módulos e as chaves da implantação:
 *   {"chave":"<base64 de 32 bytes>","token":"<64 hex>","dominios":["alfa.exemplo.com"],"modulos":["atendente"],
 *    "chaves":{"claude":"","transcricao":""}}
 * ler(fd) lê síncrono, um byte por vez, até o fim da linha (no máximo 64 KB e 10 s). conferir(texto) valida e devolve
 * o objeto congelado. Erro diz só o nome do campo ou o motivo, nunca o valor.
 */
const fs = require('fs');

const MAX_BYTES = 64 * 1024;
const MAX_MS = 10 * 1000;
const ESPERA_EAGAIN_MS = 10;
const HEX64 = /^[0-9a-f]{64}$/;

function erro(motivo) { return new Error('entrada do porteiro: ' + motivo); }

// lê até o '\n' da entrada padrão; EAGAIN (pipe ainda sem dados) espera 10 ms e tenta de novo
function ler(fd) {
  const inicio = Date.now();
  const bytes = [];
  const um = Buffer.alloc(1);
  for (;;) {
    if (Date.now() - inicio > MAX_MS) throw erro('passaram 10 s sem a linha completa');
    let n;
    try { n = fs.readSync(fd, um, 0, 1, null); }
    catch (e) {
      if (e.code === 'EAGAIN') { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ESPERA_EAGAIN_MS); continue; }
      throw erro('não consegui ler a entrada padrão (' + e.code + ')');
    }
    if (n === 0) throw erro('a entrada terminou antes do fim da linha');
    if (um[0] === 0x0a) return Buffer.from(bytes).toString('utf8');
    if (bytes.length >= MAX_BYTES) throw erro('a linha passou de 64 KB');
    bytes.push(um[0]);
  }
}

// texto da linha → { chave, token, dominios, modulos, chaves: { claude, transcricao } }, congelado
function conferir(texto) {
  let j;
  try { j = JSON.parse(texto); } catch (e) { throw erro('a linha não é JSON'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw erro('a linha não é um objeto JSON');

  const bytesChave = typeof j.chave === 'string' ? Buffer.from(j.chave, 'base64') : null;
  if (!bytesChave || bytesChave.length !== 32 || bytesChave.toString('base64') !== j.chave) throw erro('campo "chave" inválido');

  if (typeof j.token !== 'string' || !HEX64.test(j.token)) throw erro('campo "token" inválido');

  if (!Array.isArray(j.dominios) || j.dominios.length < 1 || j.dominios.length > 6 ||
      !j.dominios.every((d) => typeof d === 'string' && d.trim() !== '')) throw erro('campo "dominios" inválido');
  const dominios = j.dominios.map((d) => d.trim().toLowerCase());

  const modulos = j.modulos === undefined ? [] : j.modulos;
  if (!Array.isArray(modulos) || !modulos.every((m) => typeof m === 'string')) throw erro('campo "modulos" inválido');

  const chaves = j.chaves === undefined ? {} : j.chaves;
  if (!chaves || typeof chaves !== 'object' || Array.isArray(chaves)) throw erro('campo "chaves" inválido');
  const claude = chaves.claude === undefined ? '' : chaves.claude;
  const transcricao = chaves.transcricao === undefined ? '' : chaves.transcricao;
  if (typeof claude !== 'string') throw erro('campo "chaves.claude" inválido');
  if (typeof transcricao !== 'string') throw erro('campo "chaves.transcricao" inválido');

  return Object.freeze({
    chave: j.chave,
    token: j.token,
    dominios: Object.freeze(dominios),
    modulos: Object.freeze(modulos.slice()),
    chaves: Object.freeze({ claude, transcricao }),
  });
}

module.exports = { ler, conferir };
