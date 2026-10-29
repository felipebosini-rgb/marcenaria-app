/**
 * Cadeia de confiança ICP-Brasil para o servidor na nuvem. Os webservices da SEFAZ usam certificados da ICP-Brasil, que
 * o Windows aceita e o Linux (lista da Mozilla) não; sem eles o TLS falha com "unable to get local issuer certificate".
 * O pacote oficial do ITI (zip com os .crt das ACs) vira um bundle PEM, apontado por SGPC_CA_EXTRA.
 */
import { X509Certificate, createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';

/** Pacote com os certificados de todas as ACs da ICP-Brasil, publicado pelo ITI. Conferir se o endereço mudou. */
export const URL_PACOTE_ICP_BRASIL = 'https://acraiz.icpbrasil.gov.br/credenciadas/CertificadosAC-ICP-Brasil/ACcompactado.zip';

/** Lê um zip simples (stored ou deflate, sem zip64 nem cifra). */
const MAX_ENTRADAS = 2000;
const MAX_ENTRADA = 4 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;

export function lerZip(zip: Buffer): Array<{ nome: string; dados: Buffer }> {
  let fim = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw new Error('arquivo zip inválido (sem diretório central)');
  const total = zip.readUInt16LE(fim + 10);
  if (total > MAX_ENTRADAS) throw new Error(`zip com entradas demais (${total})`);
  let acumulado = 0;
  let p = zip.readUInt32LE(fim + 16);
  if (p === 0xffffffff) throw new Error('zip64 não suportado');
  const saida: Array<{ nome: string; dados: Buffer }> = [];
  for (let n = 0; n < total; n++) {
    if (zip.readUInt32LE(p) !== 0x02014b50) throw new Error('zip inválido (entrada do diretório central)');
    const flags = zip.readUInt16LE(p + 8);
    const metodo = zip.readUInt16LE(p + 10);
    const crc = zip.readUInt32LE(p + 16);
    const tamanho = zip.readUInt32LE(p + 20);
    const original = zip.readUInt32LE(p + 24);
    const lNome = zip.readUInt16LE(p + 28), lExtra = zip.readUInt16LE(p + 30), lComent = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const nome = zip.subarray(p + 46, p + 46 + lNome).toString(flags & 0x800 ? 'utf8' : 'latin1');
    p += 46 + lNome + lExtra + lComent;
    if (nome.endsWith('/') || !/\.(crt|cer|pem|der)$/i.test(nome)) continue;
    if (original > MAX_ENTRADA) throw new Error(`entrada grande demais no zip: ${nome}`);
    acumulado += original;
    if (acumulado > MAX_TOTAL) throw new Error('zip descompacta além do limite');
    if (flags & 1) throw new Error(`entrada cifrada no zip: ${nome}`);
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`zip inválido (cabeçalho local de ${nome})`);
    const ini = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    if (ini + tamanho > zip.length) throw new Error(`zip truncado ou inválido (${nome})`);
    const bruto = zip.subarray(ini, ini + tamanho);
    let dados: Buffer;
    if (metodo === 0) dados = Buffer.from(bruto);
    else if (metodo === 8) dados = inflateRawSync(bruto, { maxOutputLength: MAX_ENTRADA });
    else throw new Error(`método de compressão ${metodo} não suportado (${nome})`);
    if (dados.length !== original || crc32(dados) !== crc) throw new Error(`zip corrompido (tamanho ou CRC de ${nome})`);
    saida.push({ nome, dados });
  }
  return saida;
}

export interface CertificadoAc {
  pem: string;
  titular: string;
  emissor: string;
  raiz: boolean;
  validoAte: Date;
  /** SHA-256 do DER, em hex maiúsculo com dois-pontos, como os navegadores e o ITI mostram. */
  sha256: string;
}

function pemsDe(dados: Buffer): Buffer[] {
  const texto = dados.toString('latin1');
  if (texto.includes('-----BEGIN CERTIFICATE-----')) {
    return [...texto.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g)].map((m) => Buffer.from(m[1].replace(/\s+/g, ''), 'base64'));
  }
  return [dados];
}

/** Extrai os certificados de AC (só os que são AC) de um pacote zip, sem repetir. */
export function certificadosDoPacote(zip: Buffer): CertificadoAc[] {
  const vistos = new Map<string, CertificadoAc>();
  for (const { nome, dados } of lerZip(zip)) {
    if (!/\.(crt|cer|pem|der)$/i.test(nome)) continue;
    for (const der of pemsDe(dados)) {
      let x: X509Certificate;
      try {
        x = new X509Certificate(der);
      } catch {
        continue;
      }
      if (!x.ca) continue;
      const sha256 = createHash('sha256').update(x.raw).digest('hex').toUpperCase().replace(/(..)(?!$)/g, '$1:');
      if (vistos.has(sha256)) continue;
      vistos.set(sha256, { pem: x.toString(), titular: x.subject.replace(/\n/g, ', '), emissor: x.issuer.replace(/\n/g, ', '), raiz: x.subject === x.issuer && x.checkIssued(x), validoAte: new Date(x.validTo), sha256 });
    }
  }
  return [...vistos.values()];
}

/** Bundle PEM com um comentário por certificado (titular e SHA-256), para conferência. */
export function montarBundle(certs: CertificadoAc[]): string {
  return certs
    .sort((a, b) => Number(b.raiz) - Number(a.raiz) || a.titular.localeCompare(b.titular))
    .map((c) => `# ${c.raiz ? 'RAIZ ' : ''}${c.titular}\n# SHA-256 ${c.sha256}\n${c.pem.trim()}\n`)
    .join('\n');
}
