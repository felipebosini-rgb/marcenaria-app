// Tela do segmento da empresa (bloco A do plano /planos/segmento-estofaria.md) num Chromium sem janela (Playwright):
// Configurações → Empresa mostra e grava marcenaria, estofaria ou os dois; com estofaria o projeto pede "Tecido /
// revestimento" com sugestões de tecido; com os dois o projeto escolhe o segmento e o formulário acompanha; 390 px sem
// rolagem de lado. Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Fotos: KL_PRINTS=<pasta> node tools/teste-segmento-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PRINTS = process.env.KL_PRINTS || os.tmpdir();
const PORTA = 18860 + Math.floor(Math.random() * 40);
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-seg-tela-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
let srv = null, log = '', browser = null;
function pedido(method, p, body) {
  return new Promise((res) => {
    const rq = http.request({ host: '127.0.0.1', port: PORTA, path: p, method, headers: { 'content-type': 'application/json' } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
async function fim(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  try { srv && srv.kill(); } catch (e) { /* já saiu */ }
  if (codigo) console.log(log.slice(-1500));
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true }); } catch (e) { /* o sistema limpa */ } process.exit(codigo); }, 400);
}

(async () => {
  srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(RAIZ, 'tools/novidades-sistema-vazia.json') }) });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  if (r.s !== 200) { console.log('FALHOU: o servidor não ligou'); return fim(1); }
  await pedido('POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Ana Souza', telefone: '41999990000' } });

  browser = await playwright.chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  const projetos = async () => Object.entries(((await pedido('GET', '/api/all')).j || { cols: {} }).cols.projetos || {}).map(([id, x]) => Object.assign({ id }, x));
  const entra = async () => {
    await page.goto('http://127.0.0.1:' + PORTA + '/');
    await page.waitForSelector('#splash', { state: 'detached', timeout: 15000 }).catch(() => null);
    await page.waitForSelector('#tab-config', { state: 'visible', timeout: 15000 });
  };
  const rotulo = () => page.evaluate(() => document.querySelector('label[for="f-mat"]').textContent);
  const sugestoes = () => page.evaluate(() => [...document.querySelectorAll('#l-mat option')].map((o) => o.value));
  const novoProjeto = async () => {
    await page.click('#tab-projetos');
    await page.click('[data-action="novo-projeto"]');
    await page.waitForSelector('#f-mat');
    await page.selectOption('#f-cli', 'c1');
  };
  const salvar = async (nome) => {
    await page.click('#modal button[type="submit"]');
    for (let i = 0; i < 40; i++) { const p = (await projetos()).find((x) => x.nome === nome); if (p) return p; await sleep(200); }
    return null;
  };
  await entra();

  // Configurações → Empresa
  await page.click('#tab-config');
  await page.waitForFunction(() => { const s = document.querySelector('#emp-seg'); return s && s.value; }, null, { timeout: 8000 });
  ok('instalação nova: segmento Marcenaria', (await page.inputValue('#emp-seg')) === 'marcenaria');
  ok('texto dos módulos fala da marcenaria', await page.evaluate(() => /Ligue só o que a marcenaria vai usar/.test(document.body.textContent)));
  await page.selectOption('#emp-seg', 'estofaria');
  await page.locator('#emp-seg').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(PRINTS, 'segmento-empresa.png') });
  await page.click('[data-action="emp-salvar"]');
  for (let i = 0; i < 40; i++) { r = await pedido('GET', '/api/marca'); if (JSON.stringify(r.j.segmentos) === '["estofaria"]') break; await sleep(200); }
  ok('"Salvar empresa" grava estofaria', JSON.stringify(r.j.segmentos) === '["estofaria"]', r.t);
  await entra();
  await page.click('#tab-config');
  await page.waitForFunction(() => { const s = document.querySelector('#emp-seg'); return s && s.value === 'estofaria'; }, null, { timeout: 8000 }).catch(() => null);
  ok('depois de entrar de novo: Estofaria marcada e módulos falam da estofaria', (await page.inputValue('#emp-seg')) === 'estofaria' && await page.evaluate(() => /Ligue só o que a estofaria vai usar/.test(document.body.textContent)));

  // projeto numa estofaria: sem escolher segmento, material vira tecido
  await novoProjeto();
  const e1 = { seg: await page.evaluate(() => !!document.querySelector('#f-seg')), lb: await rotulo(), sug: await sugestoes(), nome: await page.getAttribute('#f-pnome', 'placeholder') };
  ok('estofaria: sem campo de segmento, "Tecido / revestimento" com sugestões de tecido', !e1.seg && e1.lb === 'Tecido / revestimento' && e1.sug.includes('Linho') && !e1.sug.some((x) => /MDF/.test(x)) && /Sofá/.test(e1.nome), JSON.stringify(e1));
  await page.fill('#f-pnome', 'Sofá retrátil 3 lugares');
  await page.fill('#f-mat', 'Linho cinza');
  await page.screenshot({ path: path.join(PRINTS, 'segmento-projeto-estofaria.png') });
  let p = await salvar('Sofá retrátil 3 lugares');
  ok('projeto da estofaria gravado com segmento estofaria', p && p.segmento === 'estofaria', JSON.stringify(p));

  // os dois: o projeto escolhe o segmento e o formulário acompanha
  r = await pedido('POST', '/api/empresa', { segmentos: ['marcenaria', 'estofaria'] });
  ok('os dois salvos pelo servidor', r.s === 200, r.t);
  await entra();
  await page.click('#tab-config');
  await page.waitForFunction(() => { const s = document.querySelector('#emp-seg'); return s && s.value === 'ambos'; }, null, { timeout: 8000 }).catch(() => null);
  ok('Configurações → Empresa mostra "Os dois"', (await page.inputValue('#emp-seg')) === 'ambos');
  ok('texto dos módulos fala da empresa', await page.evaluate(() => /Ligue só o que a empresa vai usar/.test(document.body.textContent)));
  await novoProjeto();
  ok('os dois: projeto novo começa em Marcenaria', (await page.inputValue('#f-seg')) === 'marcenaria' && (await rotulo()) === 'Material dos móveis');
  await page.selectOption('#f-seg', 'estofaria');
  const e2 = { lb: await rotulo(), sug: await sugestoes() };
  ok('trocar para Estofaria troca rótulo e sugestões', e2.lb === 'Tecido / revestimento' && e2.sug.includes('Veludo'), JSON.stringify(e2));
  await page.screenshot({ path: path.join(PRINTS, 'segmento-projeto-os-dois.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(200);
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  ok('390 px: formulário sem rolagem de lado', w.doc <= w.vw, JSON.stringify(w));
  await page.screenshot({ path: path.join(PRINTS, 'segmento-projeto-390.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.selectOption('#f-seg', 'marcenaria');
  ok('voltar para Marcenaria devolve o rótulo e o MDF', (await rotulo()) === 'Material dos móveis' && (await sugestoes()).includes('MDF Amadeirado'));
  await page.fill('#f-pnome', 'Cozinha planejada');
  p = await salvar('Cozinha planejada');
  ok('projeto de marcenaria gravado com segmento marcenaria', p && p.segmento === 'marcenaria', JSON.stringify(p));
  // editar o sofá: continua estofaria
  const sofa = (await projetos()).find((x) => x.nome === 'Sofá retrátil 3 lugares');
  await page.click('#tab-projetos');
  await page.click('[data-action="editar-projeto"][data-id="' + sofa.id + '"]').catch(() => null);
  await page.waitForSelector('#f-seg', { timeout: 5000 }).catch(() => null);
  ok('editar o sofá mostra Estofaria e Tecido', (await page.inputValue('#f-seg').catch(() => '')) === 'estofaria' && (await rotulo().catch(() => '')) === 'Tecido / revestimento');
  ok('sem erro de JavaScript na página', !erros.length, erros.join(' | '));
  console.log(falhas ? falhas + ' falha(s).' : 'Tela do segmento OK.');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHOU: ' + e.stack); fim(1); });
