import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, createVerify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assinarNfe, enderecoServico, enviNFe, gerarXmlNfe, incluirQrCode, textoQrCode, verificarAssinaturaNfe } from '../src/index.ts';
import type { Credenciais, DadosNfe } from '../src/index.ts';
import { base, semXmllint } from './fixtures.ts';

const SCHEMAS = fileURLToPath(new URL('../schemas/nfe/', import.meta.url));
function validar(xml: string, xsd: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-nfce-'));
  try {
    writeFileSync(join(dir, 'm.xml'), xml);
    execFileSync('xmllint', ['--noout', '--schema', join(SCHEMAS, xsd), join(dir, 'm.xml')], { stdio: 'pipe' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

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

// Venda de balcão: sem destinatário, dinheiro com troco.
const nfce: DadosNfe = {
  ...base, modelo: 65, serie: 1, numero: 15, consumidorFinal: 1, presenca: 1, naturezaOperacao: 'Venda ao consumidor',
  destinatario: undefined, meioPagamento: '01', valorPago: 100, parcelas: undefined,
  itens: [{ codigo: 'CERV1', descricao: 'Cerveja Pilsen 600ml', ncm: '22030000', cest: '0302100', cfop: '5102', unidade: 'UN', quantidade: 6, valorUnitario: 12.5,
    icms: { cst: '00', origem: 0, base: 75, aliquota: 0.17, valor: 12.75 }, pis: { cst: '01', base: 75, aliquota: 0.0165, valor: 1.24 }, cofins: { cst: '01', base: 75, aliquota: 0.076, valor: 5.7 } }],
};
const contingencia = { tipoEmissao: 9 as const, contingencia: { inicio: '2026-10-27T09:55:00-03:00', justificativa: 'Sem conexao com a internet no caixa' } };
const consumidor = { cpf: '12345678909', indIe: 9 as const };

test('NFC-e online, QR Code versão 3: chave modelo 65, leiaute oficial, sem CSC', { skip: semXmllint }, () => {
  const { xml, chave, vNF } = gerarXmlNfe(nfce);
  assert.equal(chave.slice(20, 22), '65');
  assert.equal(chave[34], '1');
  assert.equal(vNF, 75);
  assert.match(xml, /<tpImp>4<\/tpImp>/);
  assert.match(xml, /<vPag>100\.00<\/vPag><\/detPag><vTroco>25\.00<\/vTroco>/);
  assert.doesNotMatch(xml, /<dest>/);
  const final = incluirQrCode(assinarNfe(xml, cred), { uf: 'SC' });
  assert.match(final, new RegExp(`<qrCode>https://hom\\.sat\\.sef\\.sc\\.gov\\.br/nfce/consulta\\?p=${chave}\\|3\\|2</qrCode><urlChave>https://hom\\.sat\\.sef\\.sc\\.gov\\.br/nfce/consulta</urlChave></infNFeSupl><Signature`));
  assert.ok(verificarAssinaturaNfe(final), 'o infNFeSupl fica fora da assinatura');
  validar(final, 'nfe_v4.00.xsd');
  validar(enviNFe(1, final), 'enviNFe_v4.00.xsd');
});

test('NFC-e em contingência off-line, versão 3: QR Code assinado com o certificado', { skip: semXmllint }, () => {
  const { xml, chave } = gerarXmlNfe({ ...nfce, ...contingencia, destinatario: consumidor });
  assert.equal(chave[34], '9');
  assert.match(xml, /<tpEmis>9<\/tpEmis>.*<dhCont>2026-10-27T09:55:00-03:00<\/dhCont><xJust>Sem conexao/);
  const final = incluirQrCode(assinarNfe(xml, cred), { uf: 'SC', chavePrivadaPem: cred.chavePrivadaPem });
  const qr = /<qrCode>[^?]*\?p=([^<]*)<\/qrCode>/.exec(final)![1];
  const partes = qr.split('|');
  assert.deepEqual(partes.slice(0, 7), [chave, '3', '2', '27', '75.00', '2', '12345678909']);
  const ok = createVerify('RSA-SHA1').update(partes.slice(0, 7).join('|')).verify(cred.certificadoPem, partes[7], 'base64');
  assert.ok(ok, 'a assinatura do QR Code confere com o certificado');
  validar(final, 'nfe_v4.00.xsd');
  assert.throws(() => textoQrCode(assinarNfe(xml, cred), { uf: 'SC' }), /exige a chave/);
});

test('QR Code versão 2 (CSC): online e contingência', { skip: semXmllint }, () => {
  const csc = { id: '000001', codigo: 'ABCDEF0123456789' };
  const on = gerarXmlNfe(nfce);
  const qrOn = textoQrCode(assinarNfe(on.xml, cred), { uf: 'SC', versao: 2, csc });
  const esperadoHash = createHash('sha1').update(`${on.chave}|2|2|1${csc.codigo}`).digest('hex').toUpperCase();
  assert.equal(qrOn, `https://hom.sat.sef.sc.gov.br/nfce/consulta?p=${on.chave}|2|2|1|${esperadoHash}`);
  validar(incluirQrCode(assinarNfe(on.xml, cred), { uf: 'SC', versao: 2, csc }), 'nfe_v4.00.xsd');
  const off = gerarXmlNfe({ ...nfce, ...contingencia });
  const ass = assinarNfe(off.xml, cred);
  const partes = textoQrCode(ass, { uf: 'SC', versao: 2, csc }).split('?p=')[1].split('|');
  assert.equal(partes[5], Buffer.from(/<DigestValue>([^<]+)</.exec(ass)![1]).toString('hex'));
  assert.equal(partes[5].length, 56);
  validar(incluirQrCode(ass, { uf: 'SC', versao: 2, csc }), 'nfe_v4.00.xsd');
  assert.throws(() => textoQrCode(ass, { uf: 'SC', versao: 2 }), /CSC/);
});

test('regras da NFC-e que o XSD não pega', () => {
  assert.throws(() => gerarXmlNfe({ ...nfce, presenca: 2 }), /presencial/);
  assert.throws(() => gerarXmlNfe({ ...nfce, consumidorFinal: 0 }), /consumidor final/);
  assert.throws(() => gerarXmlNfe({ ...nfce, parcelas: [{ numero: 1, vencimento: '2026-11-27', valor: 75 }] }), /cobrança/);
  assert.throws(() => gerarXmlNfe({ ...nfce, destinatario: { cnpj: '98765432000198', indIe: 1, ie: '255987654' } }), /não contribuinte/);
  assert.throws(() => gerarXmlNfe({ ...nfce, meioPagamento: '03', valorPago: undefined }), /cartão/);
  assert.throws(() => gerarXmlNfe({ ...nfce, valorPago: 10 }), /menor/);
  assert.throws(() => gerarXmlNfe({ ...nfce, itens: [{ ...nfce.itens[0], cfop: '6102' }] }), /CFOP/);
  assert.throws(() => gerarXmlNfe({ ...nfce, tipoEmissao: 9 }), /contingência/);
  assert.throws(() => gerarXmlNfe({ ...base, ...contingencia }), /só da NFC-e/);
  assert.throws(() => gerarXmlNfe({ ...base, destinatario: undefined }), /destinatário/);
  const cartao = gerarXmlNfe({ ...nfce, meioPagamento: '03', valorPago: undefined, cartao: { integrado: false, bandeira: '01' } });
  assert.match(cartao.xml, /<tPag>03<\/tPag><vPag>75\.00<\/vPag><card><tpIntegra>2<\/tpIntegra><tBand>01<\/tBand><\/card>/);
  assert.throws(() => textoQrCode(assinarNfe(gerarXmlNfe(base).xml, cred), { uf: 'SC' }), /modelo 65/);
});

test('NFC-e de SC vai para a SVRS da NFC-e', () => {
  assert.equal(enderecoServico('SC', 2, 'autorizacao', 65).url, 'https://nfce-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx');
  assert.equal(enderecoServico('SC', 1, 'autorizacao', 65).url, 'https://nfce.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx');
  assert.equal(enderecoServico('SC', 2, 'autorizacao').url, 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx');
});
