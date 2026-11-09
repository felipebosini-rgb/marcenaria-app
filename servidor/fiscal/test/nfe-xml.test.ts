import { fileURLToPath } from 'node:url';
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gerarXmlNfe, digitoVerificador, cnpjValido, type DadosNfe } from '../src/nfe-xml.ts';
import { lerNfe } from '../src/nfe.ts';
import { assinarNfe, verificarAssinaturaNfe, type Credenciais } from '../src/assinatura.ts';

// Certificado autoassinado só para estes testes (o XSD exige a Signature); apagado logo após a geração.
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

const XSD = fileURLToPath(new URL('../schemas/nfe/nfe_v4.00.xsd', import.meta.url));

import { base, semXmllint } from './fixtures.ts';

function validar(xml: string): void {
  xml = assinarNfe(xml, cred);
  assert.ok(verificarAssinaturaNfe(xml));
  const f = join(mkdtempSync(join(tmpdir(), 'nfe-')), 'nfe.xml');
  writeFileSync(f, xml);
  execFileSync('xmllint', ['--noout', '--schema', XSD, f], { stdio: 'pipe' });
}

test('DV da chave (módulo 11): exemplo manual e consistência com a chave gerada', () => {
  assert.equal(digitoVerificador('0'.repeat(43)), 0);
  const { chave } = gerarXmlNfe(base);
  assert.equal(Number(chave[43]), digitoVerificador(chave.slice(0, 43)));
});

test('XML da venda faturada valida contra o XSD 4.00',{ skip: semXmllint },  () => {
  const r = gerarXmlNfe(base);
  assert.equal(r.chave.length, 44);
  assert.equal(r.vNF, 1000 + 68 + 275);
  validar(r.xml);
});

test('com parcelas e leitura de volta pelo leitor de NF-e',{ skip: semXmllint },  () => {
  const r = gerarXmlNfe({ ...base, parcelas: [{ numero: 1, vencimento: '2026-11-27', valor: 700 }, { numero: 2, vencimento: '2026-12-27', valor: 643 }] });
  validar(r.xml);
  assert.equal(lerNfe(r.xml).itens.length, 2);
});

test('soma de parcelas diferente do total é rejeitada', () => {
  assert.throws(() => gerarXmlNfe({ ...base, parcelas: [{ numero: 1, vencimento: '2026-11-27', valor: 1 }] }), /parcelas/);
});

test('Simples (CSOSN 102) valida',{ skip: semXmllint },  () => {
  const r = gerarXmlNfe({ ...base, emitente: { ...base.emitente, crt: 1 }, itens: [{ ...base.itens[1], icms: { csosn: '102', origem: 0 } }] });
  validar(r.xml);
});

test('Simples com crédito (CSOSN 101): pCredSN e vCredICMSSN no grupo ICMSSN101, válido no XSD', { skip: semXmllint }, () => {
  const r = gerarXmlNfe({ ...base, emitente: { ...base.emitente, crt: 1 }, itens: [{ ...base.itens[1], icms: { csosn: '101', origem: 0, aliquotaCredito: 0.0256, valorCredito: 7.04 } }] });
  assert.match(r.xml, /<ICMSSN101><orig>0<\/orig><CSOSN>101<\/CSOSN><pCredSN>2\.5600<\/pCredSN><vCredICMSSN>7\.04<\/vCredICMSSN><\/ICMSSN101>/);
  assert.match(r.xml, /<vICMS>0\.00<\/vICMS>/);
  validar(r.xml);
  assert.throws(() => gerarXmlNfe({ ...base, emitente: { ...base.emitente, crt: 1 }, itens: [{ ...base.itens[1], icms: { csosn: '101', origem: 0, aliquotaCredito: 0, valorCredito: 0 } }] }), /CSOSN 101/);
});

test('Simples 103, 300 e 400 saem no grupo ICMSSN102 com o próprio código e validam', { skip: semXmllint }, () => {
  for (const csosn of ['103', '300', '400'] as const) {
    const r = gerarXmlNfe({ ...base, emitente: { ...base.emitente, crt: 1 }, itens: [{ ...base.itens[1], icms: { csosn, origem: 0 } }] });
    assert.ok(r.xml.includes(`<ICMSSN102><orig>0</orig><CSOSN>${csosn}</CSOSN></ICMSSN102>`));
    validar(r.xml);
  }
});

test('CNPJ alfanumérico: dígitos verificadores, chave de 44 caracteres e XML válido no XSD',{ skip: semXmllint },  () => {
  assert.ok(cnpjValido('11222333000181'));
  assert.ok(!cnpjValido('11222333000182'));
  // 12 primeiros caracteres alfanuméricos; os dois DV calculados pela regra da NT 2026.004.
  const base = '12ABC34501DE';
  const dv = (b: string): number => {
    let s = 0, p = 2;
    for (let i = b.length - 1; i >= 0; i--) { s += (b.charCodeAt(i) - 48) * p; p = p === 9 ? 2 : p + 1; }
    return s % 11 < 2 ? 0 : 11 - (s % 11);
  };
  const d1 = dv(base);
  const cnpj = base + d1 + dv(base + d1);
  assert.ok(cnpjValido(cnpj));
  const r = gerarXmlNfe({ ...base0(), emitente: { ...base0().emitente, cnpj } });
  assert.equal(r.chave.length, 44);
  assert.ok(r.chave.includes(cnpj));
  assert.equal(Number(r.chave[43]), digitoVerificador(r.chave.slice(0, 43)));
  validar(r.xml);
  assert.throws(() => gerarXmlNfe({ ...base0(), emitente: { ...base0().emitente, cnpj: '12.ABC-?' } }), /CNPJ/);
});
function base0(): DadosNfe { return base; }

test('venda não presencial leva indIntermed (rejeição 434) e o intermediador quando houver', { skip: semXmllint }, () => {
  const sem = gerarXmlNfe({ ...base, presenca: 9 });
  assert.match(sem.xml, /<indPres>9<\/indPres><indIntermed>0<\/indIntermed>/);
  validar(sem.xml);
  const com = gerarXmlNfe({ ...base, presenca: 2, intermediador: { cnpj: '11222333000181', idCadastro: 'loja-teste' } });
  assert.match(com.xml, /<indIntermed>1<\/indIntermed>/);
  assert.match(com.xml, /<\/pag><infIntermed><CNPJ>11222333000181<\/CNPJ><idCadIntTran>loja-teste<\/idCadIntTran><\/infIntermed>/);
  validar(com.xml);
  assert.doesNotMatch(gerarXmlNfe({ ...base, presenca: 1 }).xml, /indIntermed/);
});

test('cBenef sai depois do CEST e valida no XSD (rejeição 930)', { skip: semXmllint }, () => {
  const r = gerarXmlNfe({ ...base, itens: [{ ...base.itens[1], codigoBeneficio: 'SC850001' }] });
  assert.match(r.xml, /<CEST>0300100<\/CEST><cBenef>SC850001<\/cBenef><CFOP>/);
  validar(r.xml);
});

test('responsável técnico (rejeição 972), com CSRT opcional, valida no XSD', { skip: semXmllint }, () => {
  const r = gerarXmlNfe({ ...base, responsavelTecnico: { cnpj: '11222333000181', contato: 'Suporte SGPC', email: 'suporte@sgpc.com.br', fone: '(48) 99999-9999', csrt: { id: '1', codigo: 'G8063VRTNDMO886SFNK5LDUDEI24XJ22YIPO' } } });
  assert.match(r.xml, /<infRespTec><CNPJ>11222333000181<\/CNPJ><xContato>Suporte SGPC<\/xContato><email>suporte@sgpc.com.br<\/email><fone>48999999999<\/fone><idCSRT>01<\/idCSRT><hashCSRT>[A-Za-z0-9+/=]{28}<\/hashCSRT><\/infRespTec><\/infNFe>/);
  validar(r.xml);
});
