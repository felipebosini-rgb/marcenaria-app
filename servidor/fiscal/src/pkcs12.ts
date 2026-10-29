/**
 * Leitor de certificado A1 (.pfx/.p12, PKCS#12) sem dependências e sem openssl.
 * Os A1 emitidos no Brasil costumam usar cifras antigas (RC2-40 no certificado e 3DES na chave), que o OpenSSL 3 e o
 * Node só abrem com o provedor "legacy"; por isso o RC2 está implementado aqui (RFC 2268). Também lê os .pfx modernos
 * (PBES2 com PBKDF2 e AES). A senha é conferida pelo MAC do arquivo antes de qualquer decifragem. Nada é gravado.
 */
import { createDecipheriv, createHash, createHmac, createPrivateKey, pbkdf2Sync, timingSafeEqual, X509Certificate } from 'node:crypto';

// ---------- DER/BER mínimo ----------

interface No {
  tag: number;
  /** Bytes do nó inteiro (cabeçalho + conteúdo). */
  bruto: Buffer;
  /** Conteúdo sem o cabeçalho. */
  valor: Buffer;
  filhos?: No[];
}

function lerNo(buf: Buffer, pos: number): { no: No; fim: number } {
  if (pos + 2 > buf.length) throw new Error('certificado: arquivo truncado');
  const tag = buf[pos];
  let p = pos + 1;
  let tam = buf[p++];
  let indefinido = false;
  if (tam === 0x80) indefinido = true;
  else if (tam & 0x80) {
    const n = tam & 0x7f;
    if (n > 4) throw new Error('certificado: comprimento ASN.1 inválido');
    tam = 0;
    for (let i = 0; i < n; i++) tam = tam * 256 + buf[p++];
  }
  const construido = (tag & 0x20) !== 0;
  if (!construido) {
    if (indefinido) throw new Error('certificado: comprimento indefinido em tipo primitivo');
    if (p + tam > buf.length) throw new Error('certificado: arquivo truncado');
    return { no: { tag, bruto: buf.subarray(pos, p + tam), valor: buf.subarray(p, p + tam) }, fim: p + tam };
  }
  const filhos: No[] = [];
  let q = p;
  if (indefinido) {
    while (!(buf[q] === 0 && buf[q + 1] === 0)) {
      if (q >= buf.length) throw new Error('certificado: arquivo truncado');
      const r = lerNo(buf, q);
      filhos.push(r.no);
      q = r.fim;
    }
    return { no: { tag, bruto: buf.subarray(pos, q + 2), valor: buf.subarray(p, q), filhos }, fim: q + 2 };
  }
  const limite = p + tam;
  if (limite > buf.length) throw new Error('certificado: arquivo truncado');
  while (q < limite) {
    const r = lerNo(buf, q);
    filhos.push(r.no);
    q = r.fim;
  }
  return { no: { tag, bruto: buf.subarray(pos, limite), valor: buf.subarray(p, limite), filhos }, fim: limite };
}

const der = (buf: Buffer): No => lerNo(buf, 0).no;

/** Conteúdo de OCTET STRING primitiva (0x04, ou [0] implícito 0x80) ou construída (0x24/0xa0, comum em BER). */
function octetos(n: No): Buffer {
  if (n.tag === 0x04 || n.tag === 0x80) return n.valor;
  if ((n.tag === 0x24 || n.tag === 0xa0) && n.filhos) return Buffer.concat(n.filhos.map(octetos));
  throw new Error(`certificado: esperado OCTET STRING, veio tag 0x${n.tag.toString(16)}`);
}

function oid(n: No): string {
  if (n.tag !== 0x06) throw new Error('certificado: esperado OID');
  const b = n.valor;
  const partes = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) {
      partes.push(v);
      v = 0;
    }
  }
  return partes.join('.');
}

function inteiro(n: No): number {
  if (n.tag !== 0x02) throw new Error('certificado: esperado INTEGER');
  if (n.valor.length > 4) throw new Error('certificado: INTEGER grande demais');
  let v = 0;
  for (const x of n.valor) v = v * 256 + x;
  return v;
}

function filho(n: No, i: number): No {
  const f = n.filhos?.[i];
  if (!f) throw new Error('certificado: estrutura PKCS#12 inesperada');
  return f;
}

// ---------- RC2 (RFC 2268) ----------

const PITABLE = Buffer.from(
  'd978f9c419ddb5ed28e9fd794aa0d89dc67e37832b76538e624c6488448bfba2179a59f587b34f1361456d8d09817d32bd8f40eb86b77b0bf09521225c6b4e82' +
    '54d66593ce60b21c7356c014a78cf1dc1275ca1f3bbee4d1423dd430a33cb6266fbf0eda4669075727f21d9bbc944303f811c7f690ef3ee706c3d52fc8661ed7' +
    '08e8eade8052eef784aa72ac354d6a2a961ad2715a1549744b9fd05e0418a4ecc2e0416e0f51cbcc2491af50a1f47039997c3a8523b8b47afc02365b25559731' +
    '2d5dfa98e38a92ae05df2910676cbac9d300e6cfe19ea82c6316013f58e289a90d38341bab33ffb0bb480c5fb9b1cd2ec5f3db47e5a59c770aa62068fe7fc1ad',
  'hex',
);

/** Expansão de chave do RC2 em 64 palavras de 16 bits. `bitsEfetivos` é 40 no RC2-40. */
export function rc2Chave(chave: Buffer, bitsEfetivos: number): Uint16Array {
  const T = chave.length;
  const L = new Uint8Array(128);
  L.set(chave);
  for (let i = T; i < 128; i++) L[i] = PITABLE[(L[i - 1] + L[i - T]) & 0xff];
  const T8 = (bitsEfetivos + 7) >> 3;
  const TM = 0xff >> (8 * T8 - bitsEfetivos);
  L[128 - T8] = PITABLE[L[128 - T8] & TM];
  for (let i = 127 - T8; i >= 0; i--) L[i] = PITABLE[L[i + 1] ^ L[i + T8]];
  const K = new Uint16Array(64);
  for (let i = 0; i < 64; i++) K[i] = L[2 * i] | (L[2 * i + 1] << 8);
  return K;
}

const ROT = [1, 2, 3, 5];

/** Um bloco de 8 bytes do RC2. A cifragem existe só para conferir os vetores da RFC nos testes. */
export function rc2Bloco(K: Uint16Array, bloco: Buffer, cifrar: boolean): Buffer {
  const R = [bloco.readUInt16LE(0), bloco.readUInt16LE(2), bloco.readUInt16LE(4), bloco.readUInt16LE(6)];
  const a = (i: number) => R[(i + 3) & 3];
  const b = (i: number) => R[(i + 2) & 3];
  const c = (i: number) => R[(i + 1) & 3];
  if (cifrar) {
    let j = 0;
    const mix = () => {
      for (let i = 0; i < 4; i++) {
        const r = (R[i] + K[j++] + (a(i) & b(i)) + (~a(i) & c(i))) & 0xffff;
        R[i] = ((r << ROT[i]) | (r >>> (16 - ROT[i]))) & 0xffff;
      }
    };
    const mash = () => {
      for (let i = 0; i < 4; i++) R[i] = (R[i] + K[a(i) & 63]) & 0xffff;
    };
    for (let n = 0; n < 5; n++) mix();
    mash();
    for (let n = 0; n < 6; n++) mix();
    mash();
    for (let n = 0; n < 5; n++) mix();
  } else {
    let j = 63;
    const mix = () => {
      for (let i = 3; i >= 0; i--) {
        const r = ((R[i] >>> ROT[i]) | (R[i] << (16 - ROT[i]))) & 0xffff;
        R[i] = (r - K[j--] - (a(i) & b(i)) - (~a(i) & c(i))) & 0xffff;
      }
    };
    const mash = () => {
      for (let i = 3; i >= 0; i--) R[i] = (R[i] - K[a(i) & 63]) & 0xffff;
    };
    for (let n = 0; n < 5; n++) mix();
    mash();
    for (let n = 0; n < 6; n++) mix();
    mash();
    for (let n = 0; n < 5; n++) mix();
  }
  const out = Buffer.alloc(8);
  R.forEach((r, i) => out.writeUInt16LE(r, 2 * i));
  return out;
}

function rc2CbcDecifrar(chave: Buffer, bitsEfetivos: number, iv: Buffer, dados: Buffer): Buffer {
  if (dados.length === 0 || dados.length % 8) throw new Error('certificado: bloco RC2 inválido');
  const K = rc2Chave(chave, bitsEfetivos);
  const out = Buffer.alloc(dados.length);
  let anterior = iv;
  for (let i = 0; i < dados.length; i += 8) {
    const c = dados.subarray(i, i + 8);
    const p = rc2Bloco(K, c, false);
    for (let k = 0; k < 8; k++) out[i + k] = p[k] ^ anterior[k];
    anterior = c;
  }
  const n = out[out.length - 1];
  if (n < 1 || n > 8 || !out.subarray(out.length - n).every((x) => x === n)) throw new Error('senha do certificado incorreta');
  return out.subarray(0, out.length - n);
}

// ---------- KDF do PKCS#12 (RFC 7292, apêndice B) ----------

interface Hash {
  nome: string;
  u: number;
  v: number;
}
const HASH: Record<string, Hash> = {
  '1.3.14.3.2.26': { nome: 'sha1', u: 20, v: 64 },
  '2.16.840.1.101.3.4.2.1': { nome: 'sha256', u: 32, v: 64 },
  '2.16.840.1.101.3.4.2.2': { nome: 'sha384', u: 48, v: 128 },
  '2.16.840.1.101.3.4.2.3': { nome: 'sha512', u: 64, v: 128 },
};
const SHA1 = HASH['1.3.14.3.2.26'];

/** Senha como BMPString (UTF-16BE) com terminador nulo, como o PKCS#12 exige. */
function senhaBmp(senha: string): Buffer {
  const b = Buffer.alloc(senha.length * 2 + 2);
  for (let i = 0; i < senha.length; i++) b.writeUInt16BE(senha.charCodeAt(i), 2 * i);
  return b;
}

function kdfPkcs12(senha: Buffer, sal: Buffer, iteracoes: number, id: 1 | 2 | 3, n: number, hash: Hash = SHA1): Buffer {
  const { nome, u, v } = hash;
  const D = Buffer.alloc(v, id);
  const repetir = (x: Buffer): Buffer => {
    const t = v * Math.ceil(x.length / v);
    const r = Buffer.alloc(t);
    for (let i = 0; i < t; i++) r[i] = x[i % x.length];
    return r;
  };
  const I = Buffer.concat([repetir(sal), repetir(senha)]);
  const saida: Buffer[] = [];
  for (let feito = 0; feito < n; feito += u) {
    let A = createHash(nome).update(D).update(I).digest();
    for (let r = 1; r < iteracoes; r++) A = createHash(nome).update(A).digest();
    saida.push(A);
    const B = Buffer.alloc(v);
    for (let i = 0; i < v; i++) B[i] = A[i % u];
    for (let j = 0; j < I.length; j += v) {
      let vaiUm = 1;
      for (let k = v - 1; k >= 0; k--) {
        const s = I[j + k] + B[k] + vaiUm;
        I[j + k] = s & 0xff;
        vaiUm = s >> 8;
      }
    }
  }
  return Buffer.concat(saida).subarray(0, n);
}

// ---------- decifragem por algoritmo ----------

const PBE_PKCS12: Record<string, { cifra: 'rc2' | 'des-ede3-cbc'; chave: number; bits?: number }> = {
  '1.2.840.113549.1.12.1.3': { cifra: 'des-ede3-cbc', chave: 24 },
  '1.2.840.113549.1.12.1.5': { cifra: 'rc2', chave: 16, bits: 128 },
  '1.2.840.113549.1.12.1.6': { cifra: 'rc2', chave: 5, bits: 40 },
};

const CIFRAS_PBES2: Record<string, { nome: string; chave: number }> = {
  '2.16.840.1.101.3.4.1.2': { nome: 'aes-128-cbc', chave: 16 },
  '2.16.840.1.101.3.4.1.22': { nome: 'aes-192-cbc', chave: 24 },
  '2.16.840.1.101.3.4.1.42': { nome: 'aes-256-cbc', chave: 32 },
  '1.2.840.113549.3.7': { nome: 'des-ede3-cbc', chave: 24 },
};

const PRF: Record<string, string> = {
  '1.2.840.113549.2.7': 'sha1',
  '1.2.840.113549.2.9': 'sha256',
  '1.2.840.113549.2.10': 'sha384',
  '1.2.840.113549.2.11': 'sha512',
};

function decifrarNode(nome: string, chave: Buffer, iv: Buffer, dados: Buffer): Buffer {
  try {
    const d = createDecipheriv(nome, chave, iv);
    return Buffer.concat([d.update(dados), d.final()]);
  } catch {
    throw new Error('senha do certificado incorreta');
  }
}

/** Teto de iterações aceito de um arquivo de terceiros: o laço do KDF roda em JS e trava o processo. */
const MAX_ITERACOES = 10_000_000;
const iteracoes = (n: No): number => {
  const it = inteiro(n);
  if (it < 1 || it > MAX_ITERACOES) throw new Error(`certificado: número de iterações inválido (${it})`);
  return it;
};

function decifrar(alg: No, dados: Buffer, senha: string): Buffer {
  const id = oid(filho(alg, 0));
  const params = filho(alg, 1);
  const pkcs12 = PBE_PKCS12[id];
  if (pkcs12) {
    const sal = octetos(filho(params, 0));
    const it = iteracoes(filho(params, 1));
    const p = senhaBmp(senha);
    const chave = kdfPkcs12(p, sal, it, 1, pkcs12.chave);
    const iv = kdfPkcs12(p, sal, it, 2, 8);
    return pkcs12.cifra === 'rc2' ? rc2CbcDecifrar(chave, pkcs12.bits!, iv, dados) : decifrarNode('des-ede3-cbc', chave, iv, dados);
  }
  if (id === '1.2.840.113549.1.5.13') {
    const kdf = filho(params, 0);
    if (oid(filho(kdf, 0)) !== '1.2.840.113549.1.5.12') throw new Error('certificado: só PBKDF2 é suportado em PBES2');
    const kp = filho(kdf, 1);
    const sal = octetos(filho(kp, 0));
    const it = iteracoes(filho(kp, 1));
    let prf: string | undefined = 'sha1';
    for (const f of (kp.filhos ?? []).slice(2)) if (f.tag === 0x30) prf = PRF[oid(filho(f, 0))];
    if (!prf) throw new Error('certificado: função do PBKDF2 não suportada');
    const esquema = filho(params, 1);
    const cifra = CIFRAS_PBES2[oid(filho(esquema, 0))];
    if (!cifra) throw new Error('certificado: cifra PBES2 não suportada');
    const chave = pbkdf2Sync(Buffer.from(senha, 'utf8'), sal, it, cifra.chave, prf);
    return decifrarNode(cifra.nome, chave, octetos(filho(esquema, 1)), dados);
  }
  throw new Error(`certificado: algoritmo de cifra não suportado (${id})`);
}

// ---------- PKCS#12 ----------

export interface CertificadoA1 {
  chavePrivadaPem: string;
  certificadoPem: string;
  /** Demais certificados do arquivo (cadeia da AC), em PEM. */
  cadeia: string[];
  /** CN do titular (nos e-CNPJ vem como "RAZAO SOCIAL:CNPJ"). */
  titular: string;
  validoAte: Date;
}

function conferirMac(pfx: No, authSafe: Buffer, senha: string): void {
  const mac = pfx.filhos?.[2];
  if (!mac) throw new Error('certificado: arquivo sem MAC, a senha não pode ser conferida');
  const digestInfo = filho(mac, 0);
  const algHash = oid(filho(filho(digestInfo, 0), 0));
  const esperado = octetos(filho(digestInfo, 1));
  const sal = octetos(filho(mac, 1));
  const it = mac.filhos && mac.filhos.length > 2 ? iteracoes(filho(mac, 2)) : 1;
  const h = HASH[algHash];
  if (!h) throw new Error(`certificado: hash do MAC não suportado (${algHash})`);
  const chave = kdfPkcs12(senhaBmp(senha), sal, it, 3, h.u, h);
  const calc = createHmac(h.nome, chave).update(authSafe).digest();
  if (calc.length !== esperado.length || !timingSafeEqual(calc, esperado)) throw new Error('senha do certificado incorreta');
}

/** Abre um .pfx/.p12 em memória e devolve a chave privada e o certificado em PEM. */
export function lerPfx(arquivo: Buffer, senha: string): CertificadoA1 {
  const pfx = der(arquivo);
  if (pfx.tag !== 0x30 || !pfx.filhos || pfx.filhos.length < 2 || inteiro(filho(pfx, 0)) !== 3) {
    throw new Error('o arquivo não é um certificado PKCS#12 (.pfx/.p12)');
  }
  const ci = filho(pfx, 1);
  if (oid(filho(ci, 0)) !== '1.2.840.113549.1.7.1') throw new Error('certificado: PKCS#12 com integridade por chave pública não é suportado');
  const authSafe = octetos(filho(filho(ci, 1), 0));
  conferirMac(pfx, authSafe, senha);

  const chaves: Buffer[] = [];
  const certs: Buffer[] = [];
  const lerBags = (safeContents: Buffer): void => {
    for (const bag of der(safeContents).filhos ?? []) {
      const tipo = oid(filho(bag, 0));
      const valor = filho(filho(bag, 1), 0);
      if (tipo === '1.2.840.113549.1.12.10.1.1') chaves.push(valor.bruto);
      else if (tipo === '1.2.840.113549.1.12.10.1.2') chaves.push(decifrar(filho(valor, 0), octetos(filho(valor, 1)), senha));
      else if (tipo === '1.2.840.113549.1.12.10.1.3' && oid(filho(valor, 0)) === '1.2.840.113549.1.9.22.1') certs.push(octetos(filho(filho(valor, 1), 0)));
    }
  };
  for (const c of der(authSafe).filhos ?? []) {
    const tipo = oid(filho(c, 0));
    if (tipo === '1.2.840.113549.1.7.1') lerBags(octetos(filho(filho(c, 1), 0)));
    else if (tipo === '1.2.840.113549.1.7.6') {
      const eci = filho(filho(filho(c, 1), 0), 1);
      const conteudo = eci.filhos?.[2];
      if (conteudo) lerBags(decifrar(filho(eci, 1), octetos(conteudo), senha));
    } else throw new Error(`certificado: conteúdo PKCS#12 não suportado (${tipo})`);
  }
  if (chaves.length === 0) throw new Error('o certificado não contém a chave privada');
  if (certs.length === 0) throw new Error('o arquivo não contém o certificado');

  const chave = createPrivateKey({ key: chaves[0], format: 'der', type: 'pkcs8' });
  const x509 = certs.map((c) => new X509Certificate(c));
  const proprio = x509.find((c) => c.checkPrivateKey(chave));
  if (!proprio) throw new Error('nenhum certificado do arquivo corresponde à chave privada');
  return {
    chavePrivadaPem: chave.export({ format: 'pem', type: 'pkcs8' }) as string,
    certificadoPem: proprio.toString(),
    cadeia: x509.filter((c) => c !== proprio).map((c) => c.toString()),
    titular: proprio.subject.split('\n').find((l) => l.startsWith('CN='))?.slice(3) ?? proprio.subject,
    validoAte: new Date(proprio.validTo),
  };
}
