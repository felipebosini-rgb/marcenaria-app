// Tela do custo do projeto num Chromium sem janela (Playwright), em 390 px: mão de obra, RT, custo por ambiente e a
// composição do preço que fecha com o preço sugerido; projeto antigo abre com o mesmo custo. Precisa do Playwright
// (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0. Uso: node tools/teste-custo-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PORTA = 18799;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-custo-tela-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (!c) falhas++; else passou++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }) });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
function pedido(method, p, body) {
  return new Promise((res) => {
    const rq = http.request({ host: '127.0.0.1', port: PORTA, path: p, method, headers: { 'content-type': 'application/json' } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
let browser = null;
async function fim(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  try { srv.kill(); } catch (e) { /* já saiu */ }
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa */ } process.exit(codigo); }, 400);
}
const mes = (n) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  await pedido('POST', '/api/op', { op: 'set', coll: 'config', id: 'geral', data: { mod: { fiscal: true, financeiro: true } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'materiais', id: 'm1', data: { nome: 'MDF Branco TX', unidade: 'm2', preco: 100 } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'materiais', id: 'm2', data: { nome: 'Fita Branca', unidade: 'm', preco: 2.5 } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Cliente Teste' } });
  const parcelas = []; for (let i = 1; i <= 12; i++) parcelas.push({ tipo: 'Parcela', valor: 10000, vence: mes(-i) + '-05', pagoEm: mes(-i) + '-05' });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'pf', data: { clienteId: 'c1', nome: 'Faturamento', valor: 120000, status: 'concluido', parcelas } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'contasPagar', id: 'fx1', data: { descricao: 'Aluguel', categoria: 'fixa', valor: 1100, vence: mes(-1) + '-10' } });
  const itens = [
    { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 0, base: { area: 2, metros: 3, pecas: 3, amb: { Cozinha: { area: 1, metros: 2, pecas: 2 }, 'Dormitório': { area: 1, metros: 1, pecas: 1 } } } },
    { desc: 'Fita: Fita Branca', origem: 'ocl', tipo: 'fita', materialId: 'm2', qtd: 0, base: { area: 0, metros: 4, pecas: 0, amb: { Cozinha: { area: 0, metros: 4, pecas: 0 } } } },
  ];
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { clienteId: 'c1', nome: 'Cozinha e dormitório', valor: 2000, status: 'orcamento', custo: { itens, perda: 0, folga: 0, mult: 2.2, total: 210 } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p0', data: { clienteId: 'c1', nome: 'Antigo', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Puxador', origem: 'manual', materialId: null, qtd: 3, precoManual: 40 }], perda: 15, folga: 10, mult: 2.2, total: 120 } } });
  r = await pedido('POST', '/api/financeiro/config', { precificacao: { margem: 0.2, comissao: 0.05, frete: 0, valorHora: 50 } });
  ok('preparo: valor da hora e margem gravados', r.s === 200 && r.j.precificacao.valorHora === 50, r.t);

  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return fim(0); }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');
  const abrir = async (pid) => {
    const sel = '[data-action="custo"][data-id="' + pid + '"]';
    await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
    await page.evaluate((s) => document.querySelector(s).click(), sel);
    await page.waitForSelector('#custo-box .custo-res', { timeout: 10000 });
    await page.waitForSelector('.comp-t', { timeout: 10000 });
  };
  await page.evaluate(() => { window.cents = (t) => Math.round(Number(String(t).replace(/[^\d,-]/g, '').replace(',', '.')) * 100); });

  // projeto antigo: mesmo custo, sem mão de obra, sem ambiente
  await abrir('p0');
  ok('projeto antigo abre com o mesmo custo (R$ 120,00), sem linha de mão de obra nem ambientes', await page.evaluate(() => {
    const t = document.querySelector('#custo-box').textContent;
    return cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 12000 && !/mão de obra R\$/.test(t) && !/Por ambiente/.test(t) && document.querySelector('#cs-hp').value === '' && document.querySelector('#cs-rt').value === '';
  }));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await sleep(300);

  await abrir('p1');
  await page.fill('#cs-hp', '4'); await page.dispatchEvent('#cs-hp', 'change');
  await page.fill('#cs-hm', '2'); await page.dispatchEvent('#cs-hm', 'change');
  await page.fill('#cs-rt', '10'); await page.dispatchEvent('#cs-rt', 'change');
  const v = await page.evaluate(() => {
    const linhas = [...document.querySelectorAll('.comp-t tr')].map((tr) => cents(tr.children[1].textContent));
    const total = linhas.pop();
    const amb = [...document.querySelectorAll('#custo-box .tbl')].find((t) => /Ambiente/.test(t.textContent));
    const mo = (document.querySelector('#custo-box').textContent.match(/Materiais (R\$\s?[\d.,]+) \+ mão de obra (R\$\s?[\d.,]+)/) || []);
    return { materiais: cents(mo[1]), maoObra: cents(mo[2]), total: cents(document.querySelector('.custo-res div:nth-child(1) b').textContent), somaComp: linhas.reduce((a, b) => a + b, 0), precoComp: total,
      precoSug: cents(document.querySelector('.custo-res div:nth-child(4) b').textContent),
      amb: amb ? [...amb.querySelectorAll('tbody tr')].map((tr) => [tr.children[0].textContent, cents(tr.children[1].textContent), cents(tr.children[2].textContent)]) : null,
      texto: document.querySelector('.comp-t').textContent, largura: document.documentElement.scrollWidth <= window.innerWidth };
  });
  ok('mão de obra: 6 h × R$ 50 (padrão da empresa) = R$ 300; custo = 210 + 300', v.materiais === 21000 && v.maoObra === 30000 && v.total === 51000, JSON.stringify(v));
  ok('composição fecha centavo a centavo com o preço sugerido', v.somaComp === v.precoComp && v.precoComp === v.precoSug && v.precoSug > 0, JSON.stringify(v));
  ok('composição mostra DAS, despesas fixas (11%), RT do arquiteto, comissão e lucro', /DAS/.test(v.texto) && /Despesas fixas/.test(v.texto) && /11% do preço/.test(v.texto) && /RT do arquiteto/.test(v.texto) && /Comissão/.test(v.texto) && /Lucro/.test(v.texto), v.texto);
  ok('por ambiente: Cozinha, Dormitório e Geral (mão de obra); custos e preços somam o total', !!v.amb && v.amb.map((a) => a[0]).join() === 'Cozinha,Dormitório,Geral' && v.amb.reduce((t, a) => t + a[1], 0) === 51000 && v.amb.reduce((t, a) => t + a[2], 0) === v.precoSug && v.amb[2][1] === 30000, JSON.stringify(v.amb));
  ok('390 px: sem rolagem horizontal', v.largura);

  if (process.env.FOTO) await (await page.$('#custo-box')).screenshot({ path: process.env.FOTO });
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g = r.j && r.j.cols.projetos.p1.custo;
  ok('gravado: horas com o valor da hora usado, RT, materiais e total com a mão de obra', g && g.horas && g.horas.producao === 4 && g.horas.montagem === 2 && g.horas.valorHora === 50 && g.rt === 0.1 && g.materiais === 210 && g.total === 510, JSON.stringify(g));
  ok('sem erros de JavaScript na página', erros.length === 0, erros.join(' | '));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.\n' + log.slice(-800) : 'Tela do custo: tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
