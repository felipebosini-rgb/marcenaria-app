import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  assinarEvento, distPorChave, distPorNsu, distPorUltNsu, enderecoServico, envEvento, envelopeSoap, extrairResultado, gerarEventoManifestacao,
  gerarXmlNfe, lerResumoEvento, lerResumoNfe, lerRetornoDistDfe, proximaConsulta, temDocumentos, verificarAssinatura,
} from '../src/index.ts';
import type { Credenciais } from '../src/index.ts';
import { base, semXmllint } from './fixtures.ts';

const SCHEMAS = fileURLToPath(new URL('../schemas/', import.meta.url));
function validar(xml: string, xsd: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-dfe-'));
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

const { chave } = gerarXmlNfe(base);
const b = { ambiente: 2 as const, cnpj: '98.765.432/0001-98' };

test('consultas de distribuição validam contra o XSD oficial', { skip: semXmllint }, () => {
  validar(distPorUltNsu({ ...b, ultNSU: 0 }), 'dfe-distribuicao/distDFeInt_v1.01.xsd');
  validar(distPorUltNsu({ ...b, cUFAutor: '42', ultNSU: '123' }), 'dfe-distribuicao/distDFeInt_v1.01.xsd');
  validar(distPorNsu({ ...b, nsu: 7 }), 'dfe-distribuicao/distDFeInt_v1.01.xsd');
  validar(distPorChave({ ...b, chave }), 'dfe-distribuicao/distDFeInt_v1.01.xsd');
  assert.match(distPorUltNsu({ ...b, ultNSU: 5 }), /<ultNSU>000000000000005<\/ultNSU>/);
  assert.throws(() => distPorChave({ ...b, chave: '1' }), /chave/);
  assert.throws(() => distPorNsu({ ...b, nsu: 'x' }), /nsu/);
});

test('endereços e envelope do Ambiente Nacional', () => {
  const d = enderecoServico('SC', 2, 'distribuicaoDFe');
  assert.equal(d.url, 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx');
  assert.equal(d.operacao, 'nfeDistDFeInteresse');
  assert.equal(enderecoServico('SC', 1, 'distribuicaoDFe').url, 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx');
  assert.equal(enderecoServico('SC', 2, 'recepcaoEventoNacional').url, 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx');
  assert.equal(enderecoServico('XX', 2, 'distribuicaoDFe').url, d.url, 'o Ambiente Nacional não depende da UF');
  const env = envelopeSoap(d.wsdl, '<m/>', d.operacao);
  assert.match(env, /<nfeDistDFeInteresse xmlns="http:\/\/www\.portalfiscal\.inf\.br\/nfe\/wsdl\/NFeDistribuicaoDFe"><nfeDadosMsg><m\/><\/nfeDadosMsg><\/nfeDistDFeInteresse>/);
  assert.equal(extrairResultado('<s:Envelope><s:Body><nfeDistDFeInteresseResponse xmlns="x"><nfeDistDFeInteresseResult><a/></nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></s:Body></s:Envelope>'), '<a/>');
});

test('retorno: descompacta os docZip, lê resumos e respeita a espera de uma hora', { skip: semXmllint }, () => {
  const NS = 'http://www.portalfiscal.inf.br/nfe';
  const resNFe = `<resNFe xmlns="${NS}" versao="1.01"><chNFe>${chave}</chNFe><CNPJ>12345678000195</CNPJ><xNome>Cervejaria Teste</xNome><IE>255123456</IE><dhEmi>2026-10-27T10:00:00-03:00</dhEmi><tpNF>1</tpNF><vNF>1275.00</vNF><digVal>YWJj</digVal><dhRecbto>2026-10-27T10:00:05-03:00</dhRecbto><nProt>342260000000001</nProt><cSitNFe>1</cSitNFe></resNFe>`;
  const resEvento = `<resEvento xmlns="${NS}" versao="1.01"><cOrgao>91</cOrgao><CNPJ>98765432000198</CNPJ><chNFe>${chave}</chNFe><dhEvento>2026-10-27T11:00:00-03:00</dhEvento><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Ciencia da Operacao</xEvento><dhRecbto>2026-10-27T11:00:05-03:00</dhRecbto><nProt>891260000000002</nProt></resEvento>`;
  validar(resNFe, 'dfe-distribuicao/resNFe_v1.01.xsd');
  validar(resEvento, 'dfe-distribuicao/resEvento_v1.01.xsd');
  const z = (x: string) => gzipSync(Buffer.from(x)).toString('base64');
  const ret = `<retDistDFeInt xmlns="${NS}" versao="1.01"><tpAmb>2</tpAmb><verAplic>1.7.4</verAplic><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><dhResp>2026-10-27T11:30:00-03:00</dhResp><ultNSU>000000000000002</ultNSU><maxNSU>000000000000005</maxNSU><loteDistDFeInt><docZip NSU="000000000000001" schema="resNFe_v1.01.xsd">${z(resNFe)}</docZip><docZip NSU="000000000000002" schema="resEvento_v1.01.xsd">${z(resEvento)}</docZip></loteDistDFeInt></retDistDFeInt>`;
  validar(ret, 'dfe-distribuicao/retDistDFeInt_v1.01.xsd');
  const r = lerRetornoDistDfe(ret);
  assert.ok(temDocumentos(r.cStat));
  assert.deepEqual(r.documentos.map((d) => [d.nsu, d.tipo]), [['000000000000001', 'resNFe'], ['000000000000002', 'resEvento']]);
  const n = lerResumoNfe(r.documentos[0].xml);
  assert.deepEqual([n.chave, n.documentoEmitente, n.valor, n.tipo, n.situacao, n.protocolo], [chave, '12345678000195', 1275, 1, 1, '342260000000001']);
  const e = lerResumoEvento(r.documentos[1].xml);
  assert.deepEqual([e.tipoEvento, e.descricao, e.sequencia], ['210210', 'Ciencia da Operacao', 1]);
  const agora = new Date('2026-10-27T14:30:00Z');
  assert.equal(proximaConsulta(r, agora).getTime(), agora.getTime(), 'ainda há documentos: pode seguir logo');
  assert.equal(proximaConsulta({ ...r, ultNSU: r.maxNSU }, agora).getTime(), agora.getTime() + 3600_000);
  assert.equal(proximaConsulta({ cStat: '137', ultNSU: '1', maxNSU: '2' }, agora).getTime(), agora.getTime() + 3600_000);
  assert.equal(proximaConsulta({ cStat: '656', ultNSU: '0', maxNSU: '0' }, agora).getTime(), agora.getTime() + 3600_000);
});

test('manifestação do destinatário: quatro tipos no leiaute oficial, cOrgao 91, assinados', { skip: semXmllint }, () => {
  const d = { ambiente: 2 as const, chave, cnpj: '98765432000198', dhEvento: '2026-10-27T11:00:00-03:00' };
  for (const [manifestacao, tipo] of [['confirmacao', '210200'], ['ciencia', '210210'], ['desconhecimento', '210220']] as const) {
    const { xml, id } = gerarEventoManifestacao({ ...d, manifestacao });
    assert.equal(id, `ID${tipo}${chave}01`);
    assert.match(xml, /<cOrgao>91<\/cOrgao>/);
    const ass = assinarEvento(xml, cred);
    assert.ok(verificarAssinatura(ass, 'infEvento'));
    validar(envEvento(1, [ass]), 'eventos/manifestacao-destinatario/envConfRecebto_v1.00.xsd');
  }
  const nr = gerarEventoManifestacao({ ...d, manifestacao: 'nao-realizada', justificativa: 'Mercadoria recusada na entrega pelo cliente' });
  validar(envEvento(2, [assinarEvento(nr.xml, cred)]), 'eventos/manifestacao-destinatario/envConfRecebto_v1.00.xsd');
  assert.throws(() => gerarEventoManifestacao({ ...d, manifestacao: 'nao-realizada' }), /justificativa/);
  assert.throws(() => gerarEventoManifestacao({ ...d, manifestacao: 'ciencia', justificativa: 'Justificativa que nao cabe aqui' }), /só/);
});
