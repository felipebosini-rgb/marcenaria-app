import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalizar, assinarNfe, verificarAssinaturaNfe } from '../src/index.ts';
import type { Credenciais } from '../src/index.ts';
import { semXmllint } from './fixtures.ts';

// Certificado autoassinado, gerado só para estes testes e apagado no fim. Nunca use certificado real em testes.
let cred: Credenciais;
before(() => {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-subj', '/CN=TESTE SGPC', '-days', '2'], { stdio: 'ignore' });
    cred = { chavePrivadaPem: readFileSync(join(dir, 'k.pem'), 'utf8'), certificadoPem: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const ID = 'NFe42261012345678000190550010000001231000000019';
const nfe = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="${ID}"><ide><cUF>42</cUF><natOp>Venda &amp; revenda</natOp></ide><emit><CNPJ>12345678000190</CNPJ><xNome>Cervejaria &lt;Teste&gt;</xNome></emit><total><vNF>100.00</vNF></total></infNFe></NFe>`;

test('c14n: bate com o xmllint --c14n (atributos ordenados, vazios expandidos, escapes)',{ skip: semXmllint },  () => {
  const xml = `<?xml version="1.0"?><a xmlns="urn:x" z="1" b='2'><b/><c x="&amp;&quot;">t &amp; &lt;u&gt;</c></a>`;
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-c14n-'));
  try {
    writeFileSync(join(dir, 'a.xml'), xml);
    const esperado = execFileSync('xmllint', ['--c14n', join(dir, 'a.xml')], { encoding: 'utf8' });
    assert.equal(canonicalizar(xml), esperado);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('c14n: documento NFe do SGPC bate com o xmllint',{ skip: semXmllint },  () => {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-c14n-'));
  try {
    writeFileSync(join(dir, 'n.xml'), nfe);
    assert.equal(canonicalizar(nfe), execFileSync('xmllint', ['--c14n', join(dir, 'n.xml')], { encoding: 'utf8' }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('c14n: recusa CDATA, DOCTYPE e XML mal formado', () => {
  assert.throws(() => canonicalizar('<a><![CDATA[x]]></a>'), /CDATA/);
  assert.throws(() => canonicalizar('<!DOCTYPE a><a/>'), /DOCTYPE/);
  assert.throws(() => canonicalizar('<a><b></a>'), /mal formado/);
});

test('assina e verifica', () => {
  const assinado = assinarNfe(nfe, cred);
  assert.ok(assinado.endsWith('</Signature></NFe>'));
  assert.match(assinado, /<DigestValue>[A-Za-z0-9+/=]+<\/DigestValue>/);
  assert.equal(verificarAssinaturaNfe(assinado), true);
});

test('a assinatura cobre o infNFe: qualquer alteração invalida', () => {
  const assinado = assinarNfe(nfe, cred);
  assert.equal(verificarAssinaturaNfe(assinado.replace('100.00', '1.00')), false);
  assert.equal(verificarAssinaturaNfe(assinado.replace('Venda &amp; revenda', 'Venda')), false);
});

test('assinar duas vezes ou sem infNFe é recusado; XML sem assinatura não verifica', () => {
  const assinado = assinarNfe(nfe, cred);
  assert.throws(() => assinarNfe(assinado, cred), /já assinado/);
  assert.throws(() => assinarNfe('<NFe xmlns="http://www.portalfiscal.inf.br/nfe"></NFe>', cred), /infNFe/);
  assert.equal(verificarAssinaturaNfe(nfe), false);
});

test('assinatura de outro certificado não confere com o conteúdo adulterado do SignatureValue', () => {
  const assinado = assinarNfe(nfe, cred);
  const adulterado = assinado.replace(/<SignatureValue>(.)/, (_, c: string) => `<SignatureValue>${c === 'A' ? 'B' : 'A'}`);
  assert.equal(verificarAssinaturaNfe(adulterado), false);
});

// Interoperabilidade: confere a assinatura com libxml2 (xmllint) e OpenSSL, sem usar o nosso c14n nem o nosso verificador.
test('assinatura confere com xmllint --c14n + openssl (implementações independentes)',{ skip: semXmllint },  () => {
  const assinado = assinarNfe(nfe, cred);
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-interop-'));
  const c14n = (conteudo: string, nome: string): Buffer => {
    writeFileSync(join(dir, nome), conteudo);
    return execFileSync('xmllint', ['--c14n', join(dir, nome)]);
  };
  try {
    const infNfe = /<infNFe[\s\S]*<\/infNFe>/.exec(assinado)![0];
    // xmllint canonicaliza o documento todo; o infNFe é tudo menos a tag NFe externa, então comparamos o miolo.
    const doc = c14n(`<NFe xmlns="http://www.portalfiscal.inf.br/nfe">${infNfe}</NFe>`, 'n2.xml').toString('utf8');
    const miolo = doc.slice(doc.indexOf('<infNFe'), doc.lastIndexOf('</NFe>')).replace('<infNFe', '<infNFe xmlns="http://www.portalfiscal.inf.br/nfe"');
    const digest = execFileSync('openssl', ['dgst', '-sha1', '-binary'], { input: miolo }).toString('base64');
    assert.equal(/<DigestValue>([^<]+)<\/DigestValue>/.exec(assinado)![1], digest);

    const si = /<SignedInfo>[\s\S]*?<\/SignedInfo>/.exec(assinado)![0].replace('<SignedInfo>', '<SignedInfo xmlns="http://www.w3.org/2000/09/xmldsig#">');
    writeFileSync(join(dir, 'si.c14n'), c14n(si, 'si.xml'));
    writeFileSync(join(dir, 'sig.bin'), Buffer.from(/<SignatureValue>([^<]+)<\/SignatureValue>/.exec(assinado)![1], 'base64'));
    writeFileSync(join(dir, 'c.pem'), cred.certificadoPem);
    execFileSync('openssl', ['x509', '-in', join(dir, 'c.pem'), '-pubkey', '-noout', '-out', join(dir, 'pub.pem')]);
    const r = execFileSync('openssl', ['dgst', '-sha1', '-verify', join(dir, 'pub.pem'), '-signature', join(dir, 'sig.bin'), join(dir, 'si.c14n')], { encoding: 'utf8' });
    assert.match(r, /Verified OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
