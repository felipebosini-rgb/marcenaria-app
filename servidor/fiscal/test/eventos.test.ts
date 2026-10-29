import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assinarEvento, assinarInutilizacao, envEvento, eventoRegistrado, gerarEventoCancelamento, gerarEventoCce, gerarInutilizacao, gerarXmlNfe,
  inutilizada, lerRetornoEvento, lerRetornoInutilizacao, montarProcEvento, montarProcInutilizacao, verificarAssinatura,
} from '../src/index.ts';
import type { Credenciais } from '../src/index.ts';
import { base, semXmllint } from './fixtures.ts';

const SCHEMAS = fileURLToPath(new URL('../schemas/', import.meta.url));
function validar(xml: string, xsd: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-ev-'));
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
const dados = { ambiente: 2 as const, chave, cnpj: '12.345.678/0001-95', dhEvento: '2026-10-27T11:00:00-03:00' };

test('cancelamento: Id, leiaute oficial e assinatura', { skip: semXmllint }, () => {
  const { xml, id } = gerarEventoCancelamento({ ...dados, protocolo: '342260000000001', justificativa: 'Erro na digitacao do pedido & itens' });
  assert.equal(id, `ID110111${chave}01`);
  const assinado = assinarEvento(xml, cred);
  assert.ok(verificarAssinatura(assinado, 'infEvento'));
  assert.ok(!verificarAssinatura(assinado.replace('Cancelamento', 'Cancelamenta'), 'infEvento'));
  const lote = envEvento(1, [assinado]);
  validar(lote, 'eventos/cancelamento/envEventoCancNFe_v1.00.xsd');
  validar(lote, 'eventos/envelope/envEvento_v1.00.xsd');
});

test('carta de correção: leiaute oficial e assinatura, sequência até 20', { skip: semXmllint }, () => {
  const { xml, id } = gerarEventoCce({ ...dados, sequencia: 3, correcao: 'Corrigir o endereco de entrega para Rua B, 200' });
  assert.equal(id, `ID110110${chave}03`);
  const assinado = assinarEvento(xml, cred);
  assert.ok(verificarAssinatura(assinado, 'infEvento'));
  validar(envEvento(2, [assinado]), 'eventos/cce/envCCe_v1.00.xsd');
  assert.throws(() => gerarEventoCce({ ...dados, sequencia: 21, correcao: 'Corrigir o endereco de entrega' }), /sequência/);
});

test('validações de entrada', () => {
  const c = { ...dados, protocolo: '342260000000001' };
  assert.throws(() => gerarEventoCancelamento({ ...c, justificativa: 'curta' }), /justificativa/);
  assert.throws(() => gerarEventoCancelamento({ ...c, protocolo: '123', justificativa: 'Justificativa valida com mais de 15' }), /protocolo/);
  assert.throws(() => gerarEventoCancelamento({ ...c, chave: '123', justificativa: 'Justificativa valida com mais de 15' }), /chave/);
  assert.throws(() => gerarEventoCancelamento({ ...c, dhEvento: '2026-10-27T11:00:00', justificativa: 'Justificativa valida com mais de 15' }), /fuso/);
  assert.throws(() => envEvento(1, []), /1 a 20/);
});

test('inutilização: Id, leiaute oficial e assinatura', { skip: semXmllint }, () => {
  const { xml, id } = gerarInutilizacao({ ambiente: 2, cUF: '42', ano: 26, cnpj: '12345678000195', serie: 1, numeroInicial: 10, numeroFinal: 12, justificativa: 'Numeracao pulada por falha no sistema' });
  assert.equal(id, 'ID42261234567800019555001000000010000000012');
  assert.equal(id.length, 2 + 41);
  const assinado = assinarInutilizacao(xml, cred);
  assert.ok(verificarAssinatura(assinado, 'infInut'));
  validar(assinado, 'nfe/inutNFe_v4.00.xsd');
  assert.throws(() => gerarInutilizacao({ ambiente: 2, cUF: '42', ano: 26, cnpj: '12345678000195', serie: 1, numeroInicial: 12, numeroFinal: 10, justificativa: 'Numeracao pulada por falha' }), /menor/);
});

test('retornos: evento registrado e inutilização homologada, com procEvento no leiaute oficial', { skip: semXmllint }, () => {
  const { xml } = gerarEventoCancelamento({ ...dados, protocolo: '342260000000001', justificativa: 'Erro na digitacao do pedido' });
  const ev = assinarEvento(xml, cred);
  const ret = `<retEnvEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cOrgao>42</cOrgao><cStat>128</cStat><xMotivo>Lote de Evento Processado</xMotivo><retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cOrgao>42</cOrgao><cStat>135</cStat><xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${chave}</chNFe><tpEvento>110111</tpEvento><xEvento>Cancelamento registrado</xEvento><nSeqEvento>1</nSeqEvento><CNPJDest>98765432000198</CNPJDest><dhRegEvento>2026-10-27T11:00:05-03:00</dhRegEvento><nProt>342260000000002</nProt></infEvento></retEvento></retEnvEvento>`;
  const r = lerRetornoEvento(ret);
  assert.equal(r.cStat, '128');
  assert.equal(r.eventos.length, 1);
  assert.ok(eventoRegistrado(r.eventos[0].cStat));
  assert.equal(r.eventos[0].nProt, '342260000000002');
  validar(montarProcEvento(ev, r.eventos[0].xml), 'eventos/envelope/procEventoNFe_v1.00.xsd');

  const i = assinarInutilizacao(gerarInutilizacao({ ambiente: 2, cUF: '42', ano: 26, cnpj: '12345678000195', serie: 1, numeroInicial: 10, numeroFinal: 12, justificativa: 'Numeracao pulada por falha no sistema' }).xml, cred);
  const retI = `<retInutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><infInut><tpAmb>2</tpAmb><verAplic>SVRS</verAplic><cStat>102</cStat><xMotivo>Inutilizacao de numero homologado</xMotivo><cUF>42</cUF><ano>26</ano><CNPJ>12345678000195</CNPJ><mod>55</mod><serie>1</serie><nNFIni>10</nNFIni><nNFFin>12</nNFFin><dhRecbto>2026-10-27T11:00:05-03:00</dhRecbto><nProt>342260000000003</nProt></infInut></retInutNFe>`;
  const ri = lerRetornoInutilizacao(retI);
  assert.ok(inutilizada(ri.cStat));
  assert.equal(ri.nProt, '342260000000003');
  validar(montarProcInutilizacao(i, ri.xml), 'nfe/procInutNFe_v4.00.xsd');
});
