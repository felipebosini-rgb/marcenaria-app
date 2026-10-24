'use strict';
/*
 * Certificado digital A1 (.pfx / .p12) usado nas conexões mTLS de bancos como o Sicoob.
 * O arquivo e a senha ficam só no computador do servidor. Nada disso sai para o celular.
 * Metadados (nome, validade) ficam em config.json, em "certificados".
 */
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const { ErroCobranca } = require('./cobranca-erro');

const MAX_BYTES = 10 * 1024 * 1024;
const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function idDe(nome) {
  return String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function publico(id, c) {
  return { id, nome: c.nome, titular: c.titular || '', validade: c.validade || '', enviadoEm: c.enviadoEm };
}

// lê titular e vencimento direto do certificado
function dadosDoCertificado(contexto) {
  const s = new tls.TLSSocket(null, { secureContext: contexto, isServer: true });
  try {
    const c = s.getCertificate();
    if (!c || !c.valid_to) return null;
    const d = new Date(c.valid_to);
    const validade = isNaN(d) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const titular = (c.subject && (c.subject.CN || c.subject.O)) || '';
    return { validade, titular: String(Array.isArray(titular) ? titular[0] : titular) };
  } finally { s.destroy(); }
}

// valida o arquivo e a senha; grava o .pfx e os metadados (o chamador salva o config.json)
function guardar({ dados, cfg, nome, validade, senha, arquivo }) {
  const id = idDe(nome);
  if (!id) throw new ErroCobranca('nome', 'Dê um nome para o certificado, por exemplo "sicoob-klistocch".', 422);
  if (!arquivo || !arquivo.length) throw new ErroCobranca('arquivo', 'Escolha o arquivo do certificado (.pfx ou .p12).', 422);
  if (arquivo.length > MAX_BYTES) throw new ErroCobranca('arquivo', 'O arquivo do certificado é grande demais.', 422);
  if (validade && !/^\d{4}-\d{2}-\d{2}$/.test(validade)) throw new ErroCobranca('validade', 'A validade precisa estar no formato dia/mês/ano.', 422);
  let contexto;
  try {
    contexto = tls.createSecureContext({ pfx: arquivo, passphrase: String(senha || '') });
  } catch (e) {
    throw new ErroCobranca('certificado_invalido', 'Não consegui abrir o certificado. Confira o arquivo (.pfx ou .p12) e a senha.', 422);
  }
  let info = null;
  try { info = dadosDoCertificado(contexto); } catch (e) { info = null; }
  if (info && info.validade) {
    if (info.validade < hoje()) throw new ErroCobranca('certificado_vencido', 'Este certificado venceu em ' + info.validade.split('-').reverse().join('/') + '. Renove com a certificadora.', 422);
    validade = info.validade;
  }
  const dir = path.join(dados, 'certificados');
  fs.mkdirSync(dir, { recursive: true });
  const arq = path.join(dir, id + '.pfx');
  const tmp = arq + '.tmp';
  fs.writeFileSync(tmp, arquivo);
  fs.renameSync(tmp, arq);
  cfg.certificados = cfg.certificados || {};
  cfg.certificados[id] = { nome: String(nome).trim().slice(0, 60), titular: (info && info.titular) || '', arquivo: arq, senha: String(senha || ''), validade: validade || '', enviadoEm: hoje() };
  return publico(id, cfg.certificados[id]);
}

function listar(cfg) {
  return Object.keys(cfg.certificados || {}).map((id) => publico(id, cfg.certificados[id]));
}

function remover(cfg, id) {
  const c = cfg.certificados && cfg.certificados[id];
  if (!c) return false;
  delete cfg.certificados[id];
  try { fs.unlinkSync(c.arquivo); } catch (e) { /* já sumiu */ }
  return true;
}

// opções de conexão TLS para o banco que usa este certificado
function tlsDe(cfg, id) {
  const c = cfg.certificados && cfg.certificados[id];
  if (!c) throw new ErroCobranca('sem_certificado', 'Certificado não cadastrado neste computador.', 422);
  return { pfx: fs.readFileSync(c.arquivo), passphrase: c.senha };
}

module.exports = { guardar, listar, remover, tlsDe, idDe };
