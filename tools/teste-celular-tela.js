// Tela no celular: nada passa da largura da tela (a página não rola de lado) e os campos têm letra de 16 px
// (com menos, o Safari do iPhone dá zoom ao tocar no campo e a página passa a escorregar de lado).
// Usa a demonstração (tools/demo.js), que é a tela real com dados de exemplo, em 320 e 375 px: todas as abas,
// o cronograma da agenda e os modais que abrem pelos botões de cada aba.
// O Chromium não reproduz o zoom do iPhone: o teste prova que nada passa da largura e que todo campo tem 16 px.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-celular-tela.js
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };

const ABAS = ['inicio', 'clientes', 'projetos', 'agenda', 'financeiro', 'materiais', 'campo', 'config'];
// botões que só abrem um modal ou trocam a vista (os que gravam, enviam ou baixam ficam de fora)
const ABRE = new Set(['novo-projeto', 'novo-cliente', 'abrir-cliente', 'evento', 'editar-projeto', 'arquivos', 'custo', 'pagamentos',
  'agendar', 'nota', 'foto', 'comp-novo', 'comp', 'conta-nova', 'conta-edita', 'novo-material', 'ligar-item', 'material', 'abrir-arquivo']);

// o que passa da largura sem estar dentro de um quadro que rola ou corta; modal que rola de lado; campo com letra < 16 px
function conferir() {
  const W = document.documentElement.clientWidth;
  const desc = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  const largos = [];
  for (const el of document.querySelectorAll('body *')) {
    const rc = el.getBoundingClientRect();
    if (!rc.width || rc.right <= W + 1 || el.closest('#demo-faixa')) continue;
    let a = el.parentElement, preso = false;
    while (a && a !== document.body) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX)) { preso = true; break; } a = a.parentElement; }
    if (!preso) largos.push(desc(el) + ' (direita ' + Math.round(rc.right) + ' px)');
  }
  const modais = [...document.querySelectorAll('.modal')].filter((m) => m.scrollWidth > m.clientWidth + 1).map((m) => 'modal ' + m.clientWidth + ' < ' + m.scrollWidth);
  const campos = [...document.querySelectorAll('input,select,textarea')].filter((c) => c.offsetParent && !/^(checkbox|radio|range|file|hidden)$/.test(c.type) && parseFloat(getComputedStyle(c).fontSize) < 16)
    .map((c) => desc(c) + (c.name ? '[' + c.name + ']' : '') + ' ' + getComputedStyle(c).fontSize);
  return { largos: largos.slice(0, 6), modais, campos: campos.slice(0, 6) };
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-celular-'));
  const demo = path.join(tmp, 'demo.html');
  execFileSync(process.execPath, [path.join(RAIZ, 'tools/demo.js'), demo], { stdio: 'ignore' });
  // a demonstração sai sem doctype/head (a publicação põe); aqui ela ganha os dois, com o mesmo meta viewport da tela
  const pagina = path.join(tmp, 'celular.html');
  fs.writeFileSync(pagina, '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + fs.readFileSync(demo, 'utf8') + '</body></html>');
  const browser = await playwright.chromium.launch();
  try {
    for (const largura of [320, 375, 700]) {
      const ctx = await browser.newContext({ viewport: { width: largura, height: 740 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const erros = []; page.on('pageerror', (e) => erros.push(e.message));
      page.on('dialog', (d) => d.dismiss()); page.on('popup', (p) => p.close());
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await page.goto('file://' + pagina);
      await page.waitForSelector('#tab-inicio');
      await page.waitForTimeout(800);
      const ruins = [];
      const olha = async (onde) => { const r = await page.evaluate(conferir); if (r.largos.length || r.modais.length || r.campos.length) ruins.push(onde + ': ' + r.largos.concat(r.modais, r.campos).join('; ')); };
      const aba = async (t) => {
        await page.evaluate(() => { const m = document.querySelector('#modal'); if (m) m.innerHTML = ''; });
        // clique pelo próprio botão: no celular o menu de abas rola de lado e o "Conectado" fica por cima
        await page.$eval('[data-action="tab"][data-tab="' + t + '"]', (b) => b.click());
        await page.waitForTimeout(250);
      };
      let modais = 0; const abertos = new Set();
      for (const t of ABAS) {
        await aba(t); await olha(t);
        if (t === 'agenda') { await page.$eval('[data-action="ag-view"][data-v="cronograma"]', (b) => b.click()); await page.waitForTimeout(250); await olha('agenda/cronograma'); }
        const acoes = await page.$$eval('#content [data-action], #controls [data-action]', (els) => [...new Set(els.map((e) => e.dataset.action))]);
        for (const a of acoes) {
          if (!ABRE.has(a)) continue;
          await aba(t);
          const clicou = await page.evaluate((a) => { const b = document.querySelector('#content [data-action="' + a + '"], #controls [data-action="' + a + '"]'); if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; }, a);
          if (!clicou) continue;
          // o custo lê a configuração de preço depois de abrir; fechar antes disso dá erro (falha antiga, fora deste teste)
          await page.waitForTimeout(a === 'custo' ? 900 : 300);
          if (await page.$('#modal .modal')) { modais++; abertos.add(a); }
          await olha(t + ' > ' + a);
        }
      }
      // campos das tabelas editáveis (custo, itens da nota, ficha fiscal) têm letra menor no computador: no celular, 16 px
      const tabelas = await page.evaluate(() => {
        const m = document.createElement('div'); m.innerHTML = '<form class="custo"><table class="tbl"><tr><td><input><select><option>x</option></select></td></tr></table></form><table class="tbl-ed"><tr><td><input><select><option>x</option></select></td></tr></table>';
        document.body.appendChild(m);
        const r = [...m.querySelectorAll('input,select')].map((c) => getComputedStyle(c).fontSize).filter((f) => parseFloat(f) < 16);
        m.remove(); return r;
      });
      if (tabelas.length) ruins.push('tabelas editáveis: ' + tabelas.join(', '));
      const faltou = ['pagamentos', 'custo', 'novo-cliente', 'novo-projeto', 'conta-nova'].filter((a) => !abertos.has(a));
      ok(largura + ' px: percorreu as abas e abriu modais (' + modais + ')', modais >= 10 && !faltou.length, 'não abriu: ' + faltou.join(', '));
      ok(largura + ' px: nada passa da largura da tela e todo campo tem 16 px', ruins.length === 0, ruins.join(' | '));
      ok(largura + ' px: sem erro de script', erros.length === 0, erros.join(' | '));
      await ctx.close();
    }
    // no computador nada muda: o campo continua com a letra da tela (15 px)
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto('file://' + pagina); await page.waitForSelector('#tab-inicio');
    await page.locator('[data-action="tab"][data-tab="clientes"]').first().click();
    await page.locator('#content [data-action="novo-cliente"], #controls [data-action="novo-cliente"]').first().click();
    await page.waitForSelector('#modal input:not([type=hidden])');
    const fs15 = await page.$eval('#modal input:not([type=hidden])', (c) => getComputedStyle(c).fontSize);
    ok('computador: campo do modal continua com 15 px', fs15 === '15px', fs15);
    await ctx.close();
  } finally {
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo.');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU: ' + (e && e.stack || e)); process.exit(1); });
