import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:https';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { X509Certificate } from 'node:crypto';
import { certificadosDoPacote, chamar, confiancaPadrao, lerCertificadosPem, lerZip, montarBundle } from '../src/index.ts';

// Uma "ICP" de teste: raiz → AC intermediária → servidor (localhost), mais um certificado de cliente.
const dir = mkdtempSync(join(tmpdir(), 'sgpc-icp-'));
const ossl = (...a: string[]) => execFileSync('openssl', a, { cwd: dir, stdio: 'pipe' });
let zip: Buffer;
let servidor: Server;
let porta = 0;
const pem = (f: string) => readFileSync(join(dir, f), 'utf8');

before(async () => {
  writeFileSync(join(dir, 'ca.ext'), 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n');
  writeFileSync(join(dir, 'srv.ext'), 'subjectAltName=DNS:localhost\n');
  ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'raiz.key', '-out', 'raiz.pem', '-subj', '/CN=AC Raiz Teste v10', '-days', '3', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign');
  ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ac.key', '-out', 'ac.csr', '-subj', '/CN=AC SERPRO Teste');
  ossl('x509', '-req', '-in', 'ac.csr', '-CA', 'raiz.pem', '-CAkey', 'raiz.key', '-CAcreateserial', '-out', 'ac.pem', '-days', '3', '-extfile', 'ca.ext');
  ossl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'srv.key', '-out', 'srv.csr', '-subj', '/CN=localhost');
  ossl('x509', '-req', '-in', 'srv.csr', '-CA', 'ac.pem', '-CAkey', 'ac.key', '-CAcreateserial', '-out', 'srv.pem', '-days', '3', '-extfile', 'srv.ext');
  ossl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'cli.key', '-out', 'cli.pem', '-subj', '/CN=CLIENTE', '-days', '3');
  ossl('x509', '-in', 'raiz.pem', '-outform', 'DER', '-out', 'raiz.crt');
  writeFileSync(join(dir, 'ac.crt'), pem('ac.pem'));
  writeFileSync(join(dir, 'leia-me.txt'), 'pacote de teste');
  // raiz em DER (deflate), AC em PEM guardada sem compressão, folha (não é AC) e uma raiz repetida.
  execFileSync('zip', ['-q', 'pacote.zip', 'raiz.crt', 'leia-me.txt', 'srv.pem'], { cwd: dir });
  execFileSync('zip', ['-q', '-0', 'pacote.zip', 'ac.crt'], { cwd: dir });
  execFileSync('cp', ['raiz.crt', 'repetida.cer'], { cwd: dir });
  execFileSync('zip', ['-q', 'pacote.zip', 'repetida.cer'], { cwd: dir });
  zip = readFileSync(join(dir, 'pacote.zip'));
  // O servidor manda só o próprio certificado, sem a AC, como acontece com alguns servidores da SEFAZ.
  servidor = createServer({ key: pem('srv.key'), cert: pem('srv.pem'), requestCert: true, rejectUnauthorized: false }, (_q, r) => {
    r.end('<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><nfeResultMsg><ok/></nfeResultMsg></s:Body></s:Envelope>');
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  porta = (servidor.address() as AddressInfo).port;
});
after(() => {
  servidor.close();
  rmSync(dir, { recursive: true, force: true });
  delete process.env.SGPC_CA_EXTRA;
});

test('lê o zip (deflate e stored), ignorando o que não é certificado', () => {
  const nomes = lerZip(zip).map((e) => e.nome).sort();
  assert.deepEqual(nomes, ['ac.crt', 'raiz.crt', 'repetida.cer', 'srv.pem']);
  assert.throws(() => lerZip(Buffer.from('não é zip')), /zip/);
});

test('extrai só as ACs, sem repetir, e marca a raiz', () => {
  const certs = certificadosDoPacote(zip);
  assert.equal(certs.length, 2);
  const raiz = certs.find((c) => c.raiz)!;
  assert.match(raiz.titular, /AC Raiz Teste v10/);
  assert.match(raiz.sha256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(raiz.sha256.replace(/:/g, ''), new X509Certificate(readFileSync(join(dir, 'raiz.crt'))).fingerprint256.replace(/:/g, ''));
  assert.ok(!certs.find((c) => !c.raiz)!.raiz);
});

test('com SGPC_CA_EXTRA o TLS confia na cadeia; sem ele, recusa', async () => {
  const bundle = join(dir, 'icp.pem');
  writeFileSync(bundle, montarBundle(certificadosDoPacote(zip)));
  assert.equal(lerCertificadosPem(bundle).length, 2);
  const o = { url: `https://localhost:${porta}/ws`, wsdl: 'w', xmlMsg: '<a/>' };
  const mtls = { chavePem: pem('cli.key'), certificadoPem: pem('cli.pem') };
  delete process.env.SGPC_CA_EXTRA;
  await assert.rejects(chamar({ ...o, mtls: { ...mtls, ca: confiancaPadrao() } }), /issuer|self.signed|verify/i);
  process.env.SGPC_CA_EXTRA = bundle;
  assert.equal(await chamar({ ...o, mtls: { ...mtls, ca: confiancaPadrao() } }), '<ok/>');
  process.env.SGPC_CA_EXTRA = join(dir, 'leia-me.txt');
  assert.throws(() => confiancaPadrao(), /nenhum certificado/);
});

test('zip: recusa bomba de descompressão, CRC errado e entrada fora do arquivo', () => {
  const d = mkdtempSync(join(tmpdir(), 'zipbomba-'));
  try {
    const py = `import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nz.writestr('x.crt',b'\\0'*(20*1024*1024))\nz.close()`;
    const f = join(d, 'b.zip');
    execFileSync('python3', ['-c', py, f]);
    assert.throws(() => lerZip(readFileSync(f)), /grande demais|limite/);
    const ok = zip;
    const ruim = Buffer.from(ok);
    const central = ruim.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    ruim[central + 16] ^= 0xff; // CRC-32 da primeira entrada
    assert.throws(() => lerZip(ruim), /CRC/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
