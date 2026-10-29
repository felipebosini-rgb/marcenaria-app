#!/usr/bin/env node
/**
 * Gera o bundle PEM das ACs da ICP-Brasil a partir do pacote oficial do ITI, para o servidor Linux confiar na SEFAZ.
 *
 *   node bin/icp-brasil.ts --saida /etc/sgpc/icp-brasil.pem          (baixa do ITI)
 *   node bin/icp-brasil.ts --zip ACcompactado.zip --saida icp.pem     (usa um pacote já baixado)
 *
 * Depois: SGPC_CA_EXTRA=/etc/sgpc/icp-brasil.pem. Confira as impressões SHA-256 das raízes com as publicadas pelo ITI.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { certificadosDoPacote, montarBundle, URL_PACOTE_ICP_BRASIL } from '../src/index.ts';

const { values: a } = parseArgs({ options: { zip: { type: 'string' }, url: { type: 'string', default: URL_PACOTE_ICP_BRASIL }, saida: { type: 'string' } } });

async function main(): Promise<void> {
  if (!a.saida) throw new Error('informe --saida arquivo.pem');
  let zip: Buffer;
  if (a.zip) zip = readFileSync(a.zip);
  else {
    const r = await fetch(a.url!);
    if (!r.ok) throw new Error(`HTTP ${r.status} ao baixar ${a.url}`);
    zip = Buffer.from(await r.arrayBuffer());
  }
  const certs = certificadosDoPacote(zip);
  if (!certs.length) throw new Error('nenhum certificado de AC no pacote');
  const agora = new Date();
  for (const c of certs.filter((c) => c.raiz)) console.log(`raiz: ${c.titular}\n      SHA-256 ${c.sha256}${c.validoAte < agora ? ' (VENCIDA)' : ''}`);
  writeFileSync(a.saida, montarBundle(certs));
  console.log(`${certs.length} certificados de AC (${certs.filter((c) => c.raiz).length} raízes) gravados em ${a.saida}`);
}

main().catch((e: unknown) => {
  console.error(`erro: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
