import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALIQUOTAS_IBS_CBS_2026, assinarNfe, calcularIbsCbs, calcularIs, gerarXmlNfe } from '../src/index.ts';
import type { Credenciais, DadosNfe } from '../src/index.ts';
import { base, semXmllint } from './fixtures.ts';

const SCHEMAS = fileURLToPath(new URL('../schemas/nfe/', import.meta.url));
function validar(xml: string): void {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-rtc-'));
  try {
    writeFileSync(join(dir, 'm.xml'), xml);
    execFileSync('xmllint', ['--noout', '--schema', join(SCHEMAS, 'nfe_v4.00.xsd'), join(dir, 'm.xml')], { stdio: 'pipe' });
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

const integral = { cst: '000', cClassTrib: '000001', ...ALIQUOTAS_IBS_CBS_2026 };

test('cálculo: alíquotas de teste de 2026 e redução de alíquota', () => {
  assert.deepEqual(calcularIbsCbs({ ...integral, base: 1000 }), { ibsUf: 1, ibsMun: 0, ibs: 1, cbs: 9, efetiva: { ibsUf: 0.001, ibsMun: 0, cbs: 0.009 } });
  const r = calcularIbsCbs({ ...integral, base: 1000, reducao: { ibsUf: 0.6, cbs: 0.6 } });
  assert.equal(r.cbs, 3.6);
  assert.equal(r.ibsUf, 0.4);
  assert.equal(calcularIs({ cst: '000', cClassTrib: '000001', base: 1000, aliquota: 0.1, especifico: { valorPorUnidade: 0.5, unidade: 'L', quantidade: 60 } }), 130);
});

test('NF-e com IBS/CBS e Imposto Seletivo valida no leiaute oficial (PL_010g)', { skip: semXmllint }, () => {
  const d: DadosNfe = {
    ...base,
    itens: [
      { ...base.itens[0], ibsCbs: { ...integral, base: 1000 }, is: { cst: '000', cClassTrib: '000001', base: 1000, aliquota: 0.1, especifico: { valorPorUnidade: 0.5, unidade: 'L', quantidade: 60 } } },
      { ...base.itens[1], ibsCbs: { ...integral, base: 275, reducao: { cbs: 0.6, ibsUf: 0.6 } } },
    ],
  };
  const { xml, vNF } = gerarXmlNfe(d);
  assert.equal(vNF, gerarXmlNfe(base).vNF, 'em 2026 o IBS/CBS é só destacado, não muda o total');
  assert.match(xml, /<IS><CSTIS>000<\/CSTIS><cClassTribIS>000001<\/cClassTribIS><vBCIS>1000\.00<\/vBCIS><pIS>10\.0000<\/pIS><adRemIS>0\.5000<\/adRemIS><uTrib>L<\/uTrib><qTrib>60\.0000<\/qTrib><vIS>130\.00<\/vIS><\/IS><IBSCBS>/);
  assert.match(xml, /<gCBS><pCBS>0\.9000<\/pCBS><gRed><pRedAliq>60\.0000<\/pRedAliq><pAliqEfet>0\.3600<\/pAliqEfet><\/gRed><vCBS>0\.99<\/vCBS><\/gCBS>/);
  assert.match(xml, /<ISTot><vIS>130\.00<\/vIS><\/ISTot><IBSCBSTot><vBCIBSCBS>1275\.00<\/vBCIBSCBS>/);
  assert.match(xml, /<vIBS>1\.11<\/vIBS>/);
  assert.match(xml, /<gCBS><vDif>0\.00<\/vDif><vDevTrib>0\.00<\/vDevTrib><vCBS>9\.99<\/vCBS>/);
  validar(assinarNfe(xml, cred));
  assert.throws(() => gerarXmlNfe({ ...base, itens: [{ ...base.itens[0], ibsCbs: { ...integral, cst: '1', base: 1 } }] }), /CST/);
});

test('arredondamento meio centavo para cima, sem erro de ponto flutuante', () => {
  const base = { cst: '000', cClassTrib: '000001', aliquotaIbsUf: 0, aliquotaIbsMun: 0.001 } as const;
  assert.equal(calcularIbsCbs({ ...base, base: 265, aliquotaCbs: 0.009 }).cbs, 2.39);
  assert.equal(calcularIbsCbs({ ...base, base: 4015, aliquotaCbs: 0 }).ibsMun, 4.02);
  assert.equal(calcularIbsCbs({ ...base, base: 1000.005, aliquotaCbs: 0 }).ibsMun, 1.0);
});

test('CST de IBS/CBS não suportado é recusado', () => {
  assert.throws(() => calcularIbsCbs({ cst: '000', cClassTrib: '000001', base: -1, aliquotaIbsUf: 0, aliquotaIbsMun: 0, aliquotaCbs: 0 }), /negativa/);
});
