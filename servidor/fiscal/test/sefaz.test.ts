import { fileURLToPath } from 'node:url';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:https';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { assinarNfe, type Credenciais } from '../src/assinatura.ts';
import { gerarXmlNfe } from '../src/nfe-xml.ts';
import {
  autorizada, chamar, consReciNFe, consSitNFe, consStatServ, enderecoServico, enviNFe, envelopeSoap, extrairResultado,
  lerRetornoEnvio, lerRetornoStatus, montarProcNfe,
} from '../src/sefaz.ts';
import { base, semXmllint } from './fixtures.ts';

const SCHEMAS = fileURLToPath(new URL('../schemas/nfe/', import.meta.url));
function validar(xml: string, xsd: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-sefaz-'));
  try {
    writeFileSync(join(dir, 'm.xml'), xml);
    execFileSync('xmllint', ['--noout', '--schema', join(SCHEMAS, xsd), join(dir, 'm.xml')], { stdio: 'pipe' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Certificados autoassinados gerados só para o teste (servidor e cliente) e apagados em seguida.
let cliente: Credenciais;
let servidorCert: { key: string; cert: string };
let assinador: Credenciais;
function gerar(cn: string): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-subj', `/CN=${cn}`, '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-days', '2'], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let servidor: Server;
let porta = 0;
const recebidos: Array<{ corpo: string; cliente?: string; caminho: string; tipo: string }> = [];
let resposta = '';

before(async () => {
  const c = gerar('CLIENTE TESTE');
  cliente = { chavePrivadaPem: c.key, certificadoPem: c.cert };
  assinador = cliente;
  servidorCert = gerar('localhost');
  servidor = createServer({ key: servidorCert.key, cert: servidorCert.cert, requestCert: true, rejectUnauthorized: false }, (req, res) => {
    const partes: Buffer[] = [];
    req.on('data', (d: Buffer) => partes.push(d));
    req.on('end', () => {
      const peer = (req.socket as unknown as { getPeerCertificate(): { subject?: { CN?: string } } }).getPeerCertificate();
      recebidos.push({ corpo: Buffer.concat(partes).toString('utf8'), cliente: peer.subject?.CN, caminho: req.url ?? '', tipo: String(req.headers['content-type']) });
      res.setHeader('Content-Type', 'application/soap+xml');
      res.end(`<?xml version="1.0"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg xmlns="x">${resposta}</nfeResultMsg></soap:Body></soap:Envelope>`);
    });
  });
  await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
  porta = (servidor.address() as AddressInfo).port;
});
after(() => servidor.close());

const mtls = () => ({ chavePem: cliente.chavePrivadaPem, certificadoPem: cliente.certificadoPem, ca: servidorCert.cert });

test('SC usa a SVRS e os endereços batem com o ambiente', () => {
  assert.equal(enderecoServico('SC', 2, 'autorizacao').url, 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx');
  assert.equal(enderecoServico('sc', 1, 'statusServico').url, 'https://nfe.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx');
  assert.throws(() => enderecoServico('XX', 2, 'autorizacao'), /autorizador/);
});

test('PR tem SEFAZ própria para a NF-e, com caminhos /nfe/<Serviço> sem .asmx', () => {
  assert.equal(enderecoServico('PR', 2, 'statusServico').url, 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeStatusServico4');
  assert.equal(enderecoServico('pr', 1, 'autorizacao').url, 'https://nfe.sefa.pr.gov.br/nfe/NFeAutorizacao4');
  assert.equal(enderecoServico('PR', 2, 'consultaProtocolo').url, 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeConsultaProtocolo4');
  assert.equal(enderecoServico('PR', 2, 'recepcaoEvento').url, 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeRecepcaoEvento4');
  assert.equal(enderecoServico('PR', 2, 'inutilizacao').wsdl, 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4');
  assert.throws(() => enderecoServico('PR', 2, 'autorizacao', 65), /modelo 65/, 'NFC-e do PR não está cadastrada');
});

test('mensagens de serviço validam contra os XSD oficiais',{ skip: semXmllint },  () => {
  validar(consStatServ('SC', 2), 'consStatServ_v4.00.xsd');
  validar(consReciNFe(2, '421000000012345'), 'consReciNFe_v4.00.xsd');
  const { xml, chave } = gerarXmlNfe(base);
  validar(consSitNFe(2, chave), 'consSitNFe_v4.00.xsd');
  validar(enviNFe(1, assinarNfe(xml, assinador)), 'enviNFe_v4.00.xsd');
  validar(enviNFe(1, assinarNfe(xml, assinador), false), 'enviNFe_v4.00.xsd');
});

test('chamada com TLS mútuo: o servidor vê o certificado do cliente e a resposta é desembrulhada',{ skip: semXmllint },  async () => {
  resposta = '<retConsStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><cUF>42</cUF><dhRecbto>2026-10-27T10:00:00-03:00</dhRecbto><tMed>1</tMed></retConsStatServ>';
  const r = await chamar({ url: `https://localhost:${porta}/ws/NfeStatusServico/NfeStatusServico4.asmx`, wsdl: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4', xmlMsg: consStatServ('SC', 2), mtls: mtls() });
  const ultimo = recebidos.at(-1)!;
  assert.equal(ultimo.cliente, 'CLIENTE TESTE');
  assert.match(ultimo.tipo, /application\/soap\+xml/);
  assert.equal(ultimo.corpo, envelopeSoap('http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4', consStatServ('SC', 2)));
  validar(r, 'retConsStatServ_v4.00.xsd');
  assert.deepEqual(lerRetornoStatus(r), { cStat: '107', xMotivo: 'Servico em Operacao', tMed: '1' });
});

test('envio síncrono: lê o protocolo e monta o nfeProc',{ skip: semXmllint },  async () => {
  const { xml, chave } = gerarXmlNfe(base);
  const assinada = assinarNfe(xml, assinador);
  resposta = `<retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>42</cUF><dhRecbto>2026-10-27T10:00:01-03:00</dhRecbto><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><chNFe>${chave}</chNFe><dhRecbto>2026-10-27T10:00:01-03:00</dhRecbto><nProt>342260000000001</nProt><digVal>abc=</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></retEnviNFe>`;
  const r = lerRetornoEnvio(await chamar({ url: `https://localhost:${porta}/x`, wsdl: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4', xmlMsg: enviNFe(7, assinada), mtls: mtls() }));
  assert.equal(r.cStat, '104');
  assert.ok(r.protocolo && autorizada(r.protocolo.cStat));
  assert.equal(r.protocolo.chave, chave);
  assert.equal(r.protocolo.nProt, '342260000000001');
  const proc = montarProcNfe(assinada, r.protocolo.xml);
  validar(proc, 'procNFe_v4.00.xsd');
});

test('envio assíncrono devolve o recibo (cStat 103)', () => {
  const r = lerRetornoEnvio('<retEnviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cStat>103</cStat><xMotivo>Lote recebido com sucesso</xMotivo><cUF>42</cUF><dhRecbto>2026-10-27T10:00:01-03:00</dhRecbto><infRec><nRec>421000000012345</nRec><tMed>1</tMed></infRec></retEnviNFe>');
  assert.equal(r.recibo, '421000000012345');
  assert.equal(r.protocolo, undefined);
});

test('rejeição vem com cStat e motivo', () => {
  const r = lerRetornoEnvio('<retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><chNFe>' + '0'.repeat(44) + '</chNFe><cStat>539</cStat><xMotivo>Rejeicao: Duplicidade de NF-e</xMotivo></infProt></protNFe></retEnviNFe>');
  assert.equal(r.protocolo?.cStat, '539');
  assert.ok(!autorizada(r.protocolo!.cStat));
});

test('falhas de transporte e SOAP viram erro', async () => {
  assert.throws(() => extrairResultado('<Envelope><Body><Fault><Reason><Text>Certificado invalido</Text></Reason></Fault></Body></Envelope>'), /Certificado invalido/);
  await assert.rejects(chamar({ url: `https://localhost:${porta}/x`, wsdl: 'w', xmlMsg: '<a/>', mtls: { ...mtls(), ca: undefined } }), /self.signed|unable to verify|DEPTH/i);
});
