import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { lerPfx, rc2Bloco, rc2Chave } from '../src/pkcs12.ts';
import { assinarNfe, verificarAssinaturaNfe } from '../src/assinatura.ts';

// .pfx gerados pelo openssl só para o teste (chave descartável). O "legado" usa RC2-40 + 3DES, como os A1 brasileiros.
// Sem acento: no Windows a senha chega ao openssl pela variável de ambiente no codepage ANSI, não em UTF-8.
const SENHA = 'Teste@123';
const arquivos: Record<string, Buffer> = {};
let certPem = '';
let semLegacy: string | false = false;
before(() => {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-p12-'));
  try {
    const k = join(dir, 'k.pem');
    const c = join(dir, 'c.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-subj', '/CN=EMPRESA TESTE LTDA:12345678000195', '-days', '2'], { stdio: 'ignore' });
    certPem = readFileSync(c, 'utf8');
    const env = { ...process.env, SENHA_P12: SENHA };
    const gerar = (nome: string, extra: string[]) => {
      execFileSync('openssl', ['pkcs12', '-export', '-inkey', k, '-in', c, '-out', join(dir, nome), '-passout', 'env:SENHA_P12', ...extra], { stdio: 'ignore', env });
      arquivos[nome] = readFileSync(join(dir, nome));
    };
    gerar('moderno.pfx', []);
    gerar('aes128-sha1.pfx', ['-keypbe', 'AES-128-CBC', '-certpbe', 'AES-128-CBC', '-macalg', 'sha1']);
    try {
      gerar('legado.pfx', ['-legacy']);
      gerar('rc2-128.pfx', ['-legacy', '-certpbe', 'PBE-SHA1-RC2-128', '-keypbe', 'PBE-SHA1-3DES']);
    } catch {
      semLegacy = 'openssl sem provedor legacy para gerar o .pfx de teste';
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('RC2: vetores de teste da RFC 2268', () => {
  const v = (chave: string, bits: number, claro: string, cifrado: string) => {
    const K = rc2Chave(Buffer.from(chave, 'hex'), bits);
    assert.equal(rc2Bloco(K, Buffer.from(claro, 'hex'), true).toString('hex'), cifrado);
    assert.equal(rc2Bloco(K, Buffer.from(cifrado, 'hex'), false).toString('hex'), claro);
  };
  v('0000000000000000', 63, '0000000000000000', 'ebb773f993278eff');
  v('ffffffffffffffff', 64, 'ffffffffffffffff', '278b27e42e2f0d49');
  v('3000000000000000', 64, '1000000000000001', '30649edf9be7d2c2');
  v('88', 64, '0000000000000000', '61a8a244adacccf0');
  v('88bca90e90875a', 64, '0000000000000000', '6ccf4308974c267f');
  v('88bca90e90875a7f0f79c384627bafb2', 64, '0000000000000000', '1a807d272bbe5db1');
  v('88bca90e90875a7f0f79c384627bafb2', 128, '0000000000000000', '2269552ab0f85ca6');
});

const conferir = (nome: string) => {
  const r = lerPfx(arquivos[nome], SENHA);
  assert.equal(r.certificadoPem.replace(/\s/g, ''), certPem.replace(/\s/g, ''));
  assert.ok(new X509Certificate(r.certificadoPem).checkPrivateKey(createPrivateKey(r.chavePrivadaPem)));
  assert.equal(r.titular, 'EMPRESA TESTE LTDA:12345678000195');
  assert.ok(r.validoAte > new Date());
  return r;
};

test('abre .pfx moderno (PBES2/AES-256, MAC SHA-256)', () => {
  conferir('moderno.pfx');
});

test('abre .pfx com AES-128 e MAC SHA-1', () => {
  conferir('aes128-sha1.pfx');
});

test('abre .pfx legado (RC2-40 + 3DES), como os A1 brasileiros, sem openssl', { skip: semLegacy }, () => {
  const r = conferir('legado.pfx');
  const xml = '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe42261012345678000195550010000001231000000019"><ide><cUF>42</cUF></ide></infNFe></NFe>';
  assert.ok(verificarAssinaturaNfe(assinarNfe(xml, r)));
});

test('abre .pfx com RC2-128', { skip: semLegacy }, () => {
  conferir('rc2-128.pfx');
});

test('senha errada e arquivo inválido viram mensagem clara', () => {
  assert.throws(() => lerPfx(arquivos['moderno.pfx'], 'errada'), /senha do certificado incorreta/);
  if (!semLegacy) assert.throws(() => lerPfx(arquivos['legado.pfx'], 'errada'), /senha do certificado incorreta/);
  assert.throws(() => lerPfx(Buffer.from('não é pfx'), SENHA), /PKCS#12|certificado/);
  assert.throws(() => lerPfx(arquivos['moderno.pfx'].subarray(0, 200), SENHA), /truncado|certificado/);
});
