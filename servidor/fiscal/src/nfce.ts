/**
 * Suplemento da NFC-e (infNFeSupl): o QR Code impresso no DANFE NFC-e e a URL de consulta pela chave.
 * Entra depois da assinatura, porque o QR Code da contingência usa a assinatura (ou o DigestValue, na versão 2) e o
 * infNFeSupl fica fora do trecho assinado.
 *
 * Versão 3 (NT 2025.001, padrão): na emissão normal o QR Code leva só chave, versão e ambiente, sem CSC; na contingência
 * off-line leva dia, valor e destinatário, assinados com o certificado do emitente (RSA-SHA1, base64).
 * Versão 2 (NT 2015.002): hash SHA-1 com o CSC; fica para a UF que ainda exigir.
 */
import { createHash, createSign } from 'node:crypto';

/** Endereços de consulta da NFC-e por UF. Conferir com a SEFAZ da UF antes de produção. */
export const URLS_NFCE: Record<string, { qrCode: Record<1 | 2, string>; urlChave: Record<1 | 2, string> }> = {
  SC: {
    qrCode: { 1: 'https://sat.sef.sc.gov.br/nfce/consulta', 2: 'https://hom.sat.sef.sc.gov.br/nfce/consulta' },
    urlChave: { 1: 'https://sat.sef.sc.gov.br/nfce/consulta', 2: 'https://hom.sat.sef.sc.gov.br/nfce/consulta' },
  },
};

export interface OpcoesQrCode {
  uf: string;
  /** 3 (padrão) ou 2. */
  versao?: 2 | 3;
  /** CSC (código de segurança do contribuinte), só na versão 2: id sem zeros à esquerda e o código. */
  csc?: { id: string; codigo: string };
  /** Chave privada do certificado do emitente, para assinar o QR Code da contingência na versão 3. */
  chavePrivadaPem?: string;
}

const tag = (xml: string, nome: string): string | undefined => new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1];

/** vNF no formato do QR Code: sem zeros à esquerda, duas casas. */
const valor = (v: string): string => Number(v).toFixed(2);

/** Monta o texto do QR Code a partir da NFC-e já assinada. */
export function textoQrCode(nfeAssinada: string, o: OpcoesQrCode): string {
  const chave = /<infNFe\b[^>]*\sId="NFe([0-9A-Z]{44})"/.exec(nfeAssinada)?.[1];
  if (!chave || chave.slice(20, 22) !== '65') throw new Error('o XML não é uma NFC-e (modelo 65)');
  const urls = URLS_NFCE[o.uf.toUpperCase()];
  if (!urls) throw new RangeError(`UF ${o.uf} sem URL de consulta da NFC-e cadastrada`);
  const tpAmb = tag(nfeAssinada, 'tpAmb') as '1' | '2';
  const offline = tag(nfeAssinada, 'tpEmis') === '9';
  const base = `${urls.qrCode[Number(tpAmb) as 1 | 2]}?p=`;
  const versao = o.versao ?? 3;

  if (versao === 3) {
    if (!offline) return `${base}${chave}|3|${tpAmb}`;
    if (!o.chavePrivadaPem) throw new Error('QR Code da contingência (versão 3) exige a chave do certificado para assinar');
    const dia = tag(nfeAssinada, 'dhEmi')!.slice(8, 10);
    const dest = /<dest>([\s\S]*?)<\/dest>/.exec(nfeAssinada)?.[1] ?? '';
    const cnpj = tag(dest, 'CNPJ');
    const cpf = tag(dest, 'CPF');
    const estrangeiro = /<idEstrangeiro/.test(dest);
    const [tpId, id] = cnpj ? ['1', cnpj] : cpf ? ['2', cpf] : estrangeiro ? ['3', ''] : ['', ''];
    // Campos assinados: tudo antes da assinatura (NT 2025.001, item 04). Conferir na homologação.
    const dados = `${chave}|3|${tpAmb}|${dia}|${valor(tag(nfeAssinada, 'vNF')!)}|${tpId}|${id}`;
    const assinatura = createSign('RSA-SHA1').update(dados, 'utf8').sign(o.chavePrivadaPem, 'base64');
    return `${base}${dados}|${assinatura}`;
  }

  if (!o.csc) throw new Error('QR Code versão 2 exige o CSC');
  const idToken = String(Number(o.csc.id));
  const hash = (s: string): string => createHash('sha1').update(s + o.csc!.codigo, 'utf8').digest('hex').toUpperCase();
  if (!offline) {
    const dados = `${chave}|2|${tpAmb}|${idToken}`;
    return `${base}${dados}|${hash(dados)}`;
  }
  const dia = tag(nfeAssinada, 'dhEmi')!.slice(8, 10);
  const digVal = Buffer.from(tag(nfeAssinada, 'DigestValue') ?? '', 'utf8').toString('hex');
  const dados = `${chave}|2|${tpAmb}|${dia}|${valor(tag(nfeAssinada, 'vNF')!)}|${digVal}|${idToken}`;
  return `${base}${dados}|${hash(dados)}`;
}

/** Insere o infNFeSupl (QR Code e URL de consulta) na NFC-e assinada, entre o infNFe e a assinatura. */
export function incluirQrCode(nfeAssinada: string, o: OpcoesQrCode): string {
  if (nfeAssinada.includes('<infNFeSupl>')) throw new Error('a NFC-e já tem infNFeSupl');
  if (!nfeAssinada.includes('<Signature')) throw new Error('assine a NFC-e antes de incluir o QR Code');
  const qr = textoQrCode(nfeAssinada, o);
  const tpAmb = Number(tag(nfeAssinada, 'tpAmb')) as 1 | 2;
  const urlChave = URLS_NFCE[o.uf.toUpperCase()].urlChave[tpAmb];
  return nfeAssinada.replace('</infNFe>', `</infNFe><infNFeSupl><qrCode>${qr}</qrCode><urlChave>${urlChave}</urlChave></infNFeSupl>`);
}
