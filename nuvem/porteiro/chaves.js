'use strict';
/*
 * Chave de cada empresa da nuvem, guardada embrulhada (AES-256-GCM) no empresas.json. A chave mestra vem de fora
 * (ambiente do servidor), nunca do arquivo. O id da empresa (16 hex, fixo) entra como dado associado: a chave de uma
 * empresa não abre outra. Qualquer defeito em desembrulhar lança ErroChave, sem nenhum valor na mensagem.
 *  - Formato: 'ch1:' + base64(iv 12 + tag 16 + cifrado 32).
 */
const crypto = require('crypto');

const PREFIXO = 'ch1:';
const TAM_CHAVE = 32;
const TAM_MINIMO_MESTRA = 32;
const TAM_EMBRULHO = 12 + 16 + TAM_CHAVE;
const RE_ID = /^[0-9a-f]{16}$/;

class ErroChave extends Error {
  constructor(mensagem) {
    super(mensagem);
    this.name = 'ErroChave';
    this.codigo = 'chave';
  }
}

// a mestra tem de ser texto com 32 caracteres ou mais
function mestraOk(texto) {
  return typeof texto === 'string' && [...texto].length >= TAM_MINIMO_MESTRA;
}

// chave de embrulho derivada da mestra (HMAC-SHA256, como servidor/segredo.js faz com as finalidades)
function chaveDaMestra(mestra) {
  return crypto.createHmac('sha256', mestra).update('marceneiro|chaves-das-empresas').digest();
}

function dadoAssociado(id) {
  return Buffer.from('marceneiro|chave|' + id, 'utf8');
}

function embrulhar(chave32, mestra, id) {
  if (!Buffer.isBuffer(chave32) || chave32.length !== TAM_CHAVE) {
    throw new Error('chave com tamanho errado (precisa de 32 bytes)');
  }
  if (!mestraOk(mestra)) throw new Error('chave mestra inválida (precisa de 32 caracteres ou mais)');
  if (typeof id !== 'string' || !RE_ID.test(id)) throw new Error('id da empresa inválido (precisa de 16 letras hex)');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chaveDaMestra(mestra), iv);
  c.setAAD(dadoAssociado(id));
  const ct = Buffer.concat([c.update(chave32), c.final()]);
  return PREFIXO + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}

function desembrulhar(texto, mestra, id) {
  if (typeof texto !== 'string' || !texto.startsWith(PREFIXO)) {
    throw new ErroChave('A chave guardada está em formato desconhecido.');
  }
  const corpo = texto.slice(PREFIXO.length);
  const b = Buffer.from(corpo, 'base64');
  if (b.length !== TAM_EMBRULHO || b.toString('base64') !== corpo) {
    throw new ErroChave('A chave guardada tem tamanho errado.');
  }
  if (!mestraOk(mestra) || typeof id !== 'string' || !RE_ID.test(id)) {
    throw new ErroChave('Mestra ou empresa inválida para abrir a chave.');
  }
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', chaveDaMestra(mestra), b.subarray(0, 12));
    d.setAAD(dadoAssociado(id));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  } catch (e) {
    throw new ErroChave('A chave não confere: mestra, empresa ou arquivo diferente.');
  }
}

module.exports = { mestraOk, embrulhar, desembrulhar, ErroChave };
