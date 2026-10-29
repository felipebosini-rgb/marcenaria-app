import { createHash, createSign, createVerify, X509Certificate } from 'node:crypto';
import { canonicalizar } from './c14n.ts';

const NS_NFE = 'http://www.portalfiscal.inf.br/nfe';
const NS_DSIG = 'http://www.w3.org/2000/09/xmldsig#';
const ALG_C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ALG_ENVELOPED = `${NS_DSIG}enveloped-signature`;
// A NF-e 4.00 exige RSA-SHA1 e digest SHA-1 (Manual de Orientação do Contribuinte). Conferir se a nota técnica vigente mudou.
const ALG_RSA_SHA1 = `${NS_DSIG}rsa-sha1`;
const ALG_SHA1 = `${NS_DSIG}sha1`;

export interface Credenciais {
  /** Chave privada do certificado A1 em PEM. Vem do cofre; nunca do repositório. */
  chavePrivadaPem: string;
  /** Certificado X.509 em PEM. */
  certificadoPem: string;
}

const base64Der = (pem: string): string => pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');

/** Elemento assinável (infNFe, infEvento, infInut): `Id` obrigatório e um só por documento. */
function extrairInf(xml: string, inf: string): { bloco: string; id: string } {
  const m = new RegExp(`<${inf}\\b[^>]*\\sId="([0-9A-Za-z]{10,60})"[^>]*>[\\s\\S]*?</${inf}>`).exec(xml);
  if (!m) throw new Error(`${inf} com Id não encontrado`);
  // `<infNFe` também casaria com `<infNFeSupl` (NFC-e): conta só a tag exata.
  if (new RegExp(`<${inf}[\\s>]`).exec(xml.slice(m.index + 1))) throw new Error(`mais de um ${inf} no XML`);
  return { bloco: m[0], id: m[1] };
}

function signedInfo(id: string, digest: string): string {
  return (
    `<SignedInfo><CanonicalizationMethod Algorithm="${ALG_C14N}"></CanonicalizationMethod>` +
    `<SignatureMethod Algorithm="${ALG_RSA_SHA1}"></SignatureMethod>` +
    `<Reference URI="#${id}"><Transforms><Transform Algorithm="${ALG_ENVELOPED}"></Transform>` +
    `<Transform Algorithm="${ALG_C14N}"></Transform></Transforms>` +
    `<DigestMethod Algorithm="${ALG_SHA1}"></DigestMethod><DigestValue>${digest}</DigestValue></Reference></SignedInfo>`
  );
}

/**
 * Assina o elemento `inf` (XMLDSig enveloped, C14N inclusiva, RSA-SHA1) e insere o Signature como último filho de `raiz`.
 * Espera o XML gerado pelo SGPC: raiz com `xmlns` da NF-e, sem Signature e sem espaços entre as tags.
 */
export function assinarElemento(xml: string, inf: string, raiz: string, cred: Credenciais): string {
  if (xml.includes('<Signature')) throw new Error('XML já assinado');
  if (!xml.includes(`</${raiz}>`)) throw new Error(`elemento ${raiz} não encontrado`);
  const { bloco, id } = extrairInf(xml, inf);
  const digest = createHash('sha1').update(canonicalizar(bloco, { '': NS_NFE }), 'utf8').digest('base64');
  const si = signedInfo(id, digest);
  const valor = createSign('RSA-SHA1').update(canonicalizar(si, { '': NS_DSIG }), 'utf8').sign(cred.chavePrivadaPem, 'base64');
  const assinatura =
    `<Signature xmlns="${NS_DSIG}">${si}<SignatureValue>${valor}</SignatureValue>` +
    `<KeyInfo><X509Data><X509Certificate>${base64Der(cred.certificadoPem)}</X509Certificate></X509Data></KeyInfo></Signature>`;
  return xml.replace(`</${raiz}>`, `${assinatura}</${raiz}>`);
}

export const assinarNfe = (xml: string, cred: Credenciais): string => assinarElemento(xml, 'infNFe', 'NFe', cred);
export const assinarEvento = (xml: string, cred: Credenciais): string => assinarElemento(xml, 'infEvento', 'evento', cred);
export const assinarInutilizacao = (xml: string, cred: Credenciais): string => assinarElemento(xml, 'infInut', 'inutNFe', cred);

/** Confere digest e assinatura de um documento assinado (NFe, evento ou inutilização), usando o certificado embutido. Não valida a cadeia ICP-Brasil. */
export function verificarAssinatura(xml: string, inf = 'infNFe'): boolean {
  const sig = /<Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">([\s\S]*?)<\/Signature>/.exec(xml);
  if (!sig) return false;
  const si = /<SignedInfo>[\s\S]*?<\/SignedInfo>/.exec(sig[1]);
  const valor = /<SignatureValue>([^<]+)<\/SignatureValue>/.exec(sig[1]);
  const cert = /<X509Certificate>([^<]+)<\/X509Certificate>/.exec(sig[1]);
  const ref = /<Reference URI="#([0-9A-Za-z]+)">[\s\S]*?<DigestValue>([^<]+)<\/DigestValue>/.exec(sig[1]);
  if (!si || !valor || !cert || !ref) return false;
  const semAssinatura = xml.replace(sig[0], '');
  let alvo;
  try {
    alvo = extrairInf(semAssinatura, inf);
  } catch {
    return false;
  }
  if (alvo.id !== ref[1]) return false;
  const digest = createHash('sha1').update(canonicalizar(alvo.bloco, { '': NS_NFE }), 'utf8').digest('base64');
  if (digest !== ref[2]) return false;
  const pem = `-----BEGIN CERTIFICATE-----\n${cert[1].replace(/\s+/g, '')}\n-----END CERTIFICATE-----`;
  const chave = new X509Certificate(pem).publicKey;
  return createVerify('RSA-SHA1').update(canonicalizar(si[0], { '': NS_DSIG }), 'utf8').verify(chave, valor[1], 'base64');
}

export const verificarAssinaturaNfe = (xml: string): boolean => verificarAssinatura(xml, 'infNFe');
