import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { danfeHtml, danfeNfeHtml, lerDanfe } from '../src/index.ts';

const amostra = '/tmp/claude-0/sim.PCH9/nfe-proc.xml';

test('DANFE da NF-e: dados, aviso de homologação e escape de HTML', { skip: !existsSync(amostra) }, () => {
  const xml = readFileSync(amostra, 'utf8').replace('Refrigerante Cola 2L', 'Refri <script>x</script> & cia');
  const html = danfeHtml(xml);
  assert.match(html, /DANFE/);
  assert.match(html, /SEM VALOR FISCAL/);
  assert.ok(!html.includes('<script>x</script>'));
  assert.match(html, /&lt;script&gt;/);
  const d = lerDanfe(xml);
  assert.equal(danfeNfeHtml(d), html);
});
