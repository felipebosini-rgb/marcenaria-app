'use strict';
/*
 * Certificado digital A1 (.pfx / .p12) usado nas conexões mTLS (bancos, Receita, SEFAZ) e na assinatura da NF-e.
 * O arquivo e a senha ficam só no computador do servidor. Nada disso sai para o celular.
 * Metadados (nome, titular, validade, CNPJ) ficam em config.json, em "certificados".
 * Com o pacote fiscal carregado, o .pfx é lido por fiscal.lerPfx (sem openssl, inclusive A1 antigos com RC2-40);
 * sem ele (Node antigo), só se confere o arquivo pelo próprio TLS do Node.
 */
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');
const { ErroCobranca } = require('./cobranca-erro');

const MAX_BYTES = 10 * 1024 * 1024;
const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function idDe(nome) {
  return String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function publico(id, c) {
  return { id, nome: c.nome, titular: c.titular || '', validade: c.validade || '', cnpj: c.cnpj || '', enviadoEm: c.enviadoEm };
}
const dataDe = (d) => (isNaN(d) ? '' : d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));

// CNPJ do e-CNPJ: no CN ("RAZAO SOCIAL:12345678000199") ou no campo otherName 2.16.76.1.3.3 do subjectAltName (ICP-Brasil)
function cnpjDoCertificado(pem, titular) {
  const cn = /:(\d{14})\s*$/.exec(String(titular || ''));
  if (cn) return cn[1];
  try {
    const der = new crypto.X509Certificate(pem).raw;
    const oid = Buffer.from([0x06, 0x05, 0x60, 0x4c, 0x01, 0x03, 0x03]);
    const i = der.indexOf(oid);
    if (i >= 0) {
      const m = /(\d{14})/.exec(der.subarray(i + oid.length, i + oid.length + 40).toString('latin1'));
      if (m) return m[1];
    }
  } catch (e) { /* sem CNPJ */ }
  return '';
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
function guardar({ dados, cfg, nome, validade, senha, arquivo, fiscal }) {
  const id = idDe(nome);
  if (!id) throw new ErroCobranca('nome', 'Dê um nome para o certificado, por exemplo "sicoob-klistocch".', 422);
  if (!arquivo || !arquivo.length) throw new ErroCobranca('arquivo', 'Escolha o arquivo do certificado (.pfx ou .p12).', 422);
  if (arquivo.length > MAX_BYTES) throw new ErroCobranca('arquivo', 'O arquivo do certificado é grande demais.', 422);
  if (validade && !/^\d{4}-\d{2}-\d{2}$/.test(validade)) throw new ErroCobranca('validade', 'A validade precisa estar no formato dia/mês/ano.', 422);
  let info = null;
  if (fiscal) {
    let a1;
    try { a1 = fiscal.lerPfx(arquivo, String(senha || '')); } catch (e) {
      throw new ErroCobranca('certificado_invalido', /senha/i.test(e.message) ? 'A senha do certificado não confere. Confira e tente de novo.' : 'Não consegui abrir o certificado. Confira o arquivo (.pfx ou .p12) e a senha.', 422);
    }
    info = { validade: dataDe(a1.validoAte), titular: a1.titular, cnpj: cnpjDoCertificado(a1.certificadoPem, a1.titular) };
  } else {
    let contexto;
    try {
      contexto = tls.createSecureContext({ pfx: arquivo, passphrase: String(senha || '') });
    } catch (e) {
      throw new ErroCobranca('certificado_invalido', 'Não consegui abrir o certificado. Confira o arquivo (.pfx ou .p12) e a senha.', 422);
    }
    try { info = dadosDoCertificado(contexto); } catch (e) { info = null; }
  }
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
  cfg.certificados[id] = { nome: String(nome).trim().slice(0, 60), titular: (info && info.titular) || '', arquivo: arq, senha: String(senha || ''), validade: validade || '', cnpj: (info && info.cnpj) || '', enviadoEm: hoje() };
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

/*
 * Opções de conexão TLS para quem usa este certificado: { pfx, passphrase } (bancos) e, com o pacote fiscal,
 * também o par PEM { cert, key, ca (cadeia da AC) } para a SEFAZ e para assinar o XML.
 */
function tlsDe(cfg, id, fiscal) {
  const c = cfg.certificados && cfg.certificados[id];
  if (!c) throw new ErroCobranca('sem_certificado', 'Certificado não cadastrado neste computador.', 422);
  let pfx;
  try { pfx = fs.readFileSync(c.arquivo); } catch (e) { throw new ErroCobranca('sem_certificado', 'O arquivo do certificado sumiu deste computador. Cadastre de novo em Configurações.', 422); }
  const r = { pfx, passphrase: c.senha, validade: c.validade || '', cnpj: c.cnpj || '' };
  if (fiscal) {
    let a1;
    try { a1 = fiscal.lerPfx(pfx, String(c.senha || '')); } catch (e) { throw new ErroCobranca('certificado_invalido', 'Não consegui abrir o certificado guardado (' + e.message + '). Cadastre de novo em Configurações.', 422); }
    r.cert = a1.certificadoPem; r.key = a1.chavePrivadaPem; r.ca = a1.cadeia; r.validoAte = a1.validoAte;
  }
  return r;
}

module.exports = { guardar, listar, remover, tlsDe, idDe, cnpjDoCertificado };
