#!/usr/bin/env node
/**
 * Gera o DANFE (NF-e em A4, NFC-e em cupom de 80 mm) de um XML autorizado (nfeProc) ou só assinado.
 *
 *   node bin/danfe.ts --xml nfeProc.xml [--saida danfe.html] [--pdf danfe.pdf]
 *
 * O HTML sai sempre. O PDF usa o Chromium pelo pacote `playwright`, se ele estiver instalado; sem ele, abra o HTML no
 * navegador e imprima em PDF.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { danfeHtml } from '../src/index.ts';

const { values: a } = parseArgs({ options: { xml: { type: 'string' }, saida: { type: 'string' }, pdf: { type: 'string' } } });

async function main(): Promise<void> {
  if (!a.xml) throw new Error('informe --xml arquivo.xml');
  const html = danfeHtml(readFileSync(a.xml, 'utf8'));
  const saida = a.saida ?? a.xml.replace(/\.xml$/i, '') + '-danfe.html';
  writeFileSync(saida, html);
  console.log(`HTML em ${saida}`);
  if (a.pdf) {
    let chromium: { launch(): Promise<{ newPage(): Promise<{ setContent(h: string): Promise<void>; pdf(o: object): Promise<Buffer> }>; close(): Promise<void> }> };
    try {
      ({ chromium } = (await import('playwright')) as unknown as { chromium: typeof chromium });
    } catch {
      throw new Error('para gerar o PDF instale o pacote playwright (e o Chromium), ou imprima o HTML em PDF pelo navegador');
    }
    const navegador = await chromium.launch();
    try {
      const pagina = await navegador.newPage();
      await pagina.setContent(html);
      writeFileSync(a.pdf, await pagina.pdf({ preferCSSPageSize: true, printBackground: true }));
      console.log(`PDF em ${a.pdf}`);
    } finally {
      await navegador.close();
    }
  }
}

main().catch((e: unknown) => {
  console.error(`erro: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
