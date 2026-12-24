// Histórico e cartão do custo previsto num Chromium sem janela (Playwright), com o servidor de verdade, em 390 px: a tabela
// do histórico (um número por linha), a quantidade no plural, <b> em descrição, motivo e nome como texto, a faixa sem
// espaço sobrando, o previsto que chega com a janela aberta (sem redesenhar a tabela), o cartão depois que o preço muda
// e "Usar este como padrão" desligado com o painel aberto. Precisa do Playwright (não entra no CI): sem ele, diz
// NÃO EXECUTADO e sai com 0. Uso: NODE_PATH=$(npm root -g) node tools/teste-custo-historico-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PORTA = 18796;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-custo-hist-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
// os previstos entram no banco antes de o servidor ligar: custosPrevistos não aceita /api/op (só /api/custo/fechar)
const CP = {
  cpA: { projetoId: 'hx', n: 1, fechadoEm: '2026-11-20T17:10:00.000Z', fechadoPor: 'Ana', motivo: '', substitui: null, substituidoPor: 'cpB', desenho: null, arquivo: null, perda: 0, folga: 0, mult: 2.2,
    itens: [
      { n: 1, desc: '<b>Lateral</b> topo', tipo: 'chapa', origem: 'ocl', materialId: 'mb', material: '<b>MDF</b> Negro', un: 'chapa', qtd: 5, preco: 20, precoOrigem: 'manual', total: 100 },
      { n: 2, desc: 'Fita ' + 'Z'.repeat(70), tipo: 'fita', origem: 'ocl', materialId: 'mf', material: 'Fita branca', un: 'metro', qtd: 34.3, preco: 3, precoOrigem: 'manual', total: 102.9 },
      { n: 3, desc: 'Puxador A', tipo: 'ferragem', origem: 'ocl', materialId: 'mp', material: 'Puxador', un: 'unidade', qtd: 1, preco: 0, precoOrigem: 'sem', total: 0 },
      { n: 4, desc: 'Puxador B', tipo: 'ferragem', origem: 'ocl', materialId: 'mp', material: 'Puxador', un: 'unidade', qtd: 2, preco: 0, precoOrigem: 'sem', total: 0 },
    ],
    materiais: 202.9, maoObra: { total: 0, horas: 0, valorHora: 0 }, total: 202.9, valorProjeto: 900, incompleto: { semMateria: 0, semPreco: 2 } },
  cpB: { projetoId: 'hx', n: 2, fechadoEm: '2026-12-01T14:10:00.000Z', fechadoPor: 'Bia', motivo: '<b>urgente</b> cliente', substitui: 'cpA', substituidoPor: null, desenho: null, arquivo: null, perda: 0, folga: 0, mult: 2.2,
    itens: [{ n: 1, desc: 'Lateral longa', tipo: 'chapa', origem: 'ocl', materialId: 'mb', material: '<b>MDF</b> Negro', un: 'metro', qtd: 1, preco: 250, precoOrigem: 'manual', total: 250 }],
    materiais: 250, maoObra: { total: 0, horas: 0, valorHora: 0 }, total: 250, valorProjeto: 900, incompleto: { semMateria: 0, semPreco: 0 } },
};
fs.writeFileSync(path.join(DADOS, 'db.json'), JSON.stringify({ seq: 0, cols: { custosPrevistos: CP } }));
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
const opSet = (coll, id, data) => pedido('POST', '/api/op', { op: 'set', coll, id, data });

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  await opSet('config', 'geral', { mod: { fiscal: true, financeiro: true } });
  await opSet('clientes', 'c1', { nome: 'Cliente Teste' });
  await opSet('materiais', 'mb', { nome: 'MDF Negro', unidade: 'chapa', preco: 20, comprimentoChapa: 2750, larguraChapa: 1850 });
  await opSet('materiais', 'mf', { nome: 'Fita branca', unidade: 'm', preco: 3 });
  await opSet('materiais', 'mp', { nome: 'Puxador', unidade: 'un' });
  await opSet('projetos', 'hx', { clienteId: 'c1', nome: 'Cozinha com histórico', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Lateral topo', origem: 'ocl', tipo: 'chapa', materialId: 'mb', qtd: 5, base: { area: 5 } }], perda: 0, folga: 0, mult: 2.2 } });

  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return fim(0); }
  const URL_TELA = 'http://127.0.0.1:' + PORTA + '/';
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto(URL_TELA);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');

  // cada espera diz qual era, para a falha apontar o passo
  const nomeia = (quem, p) => p.catch((e) => { throw new Error(quem + ': ' + String(e.message).split('\n')[0]); });
  const esperaTxt = (sel, rx, ms) => nomeia('esperaTxt ' + sel + ' ' + rx.source, page.waitForFunction(([s, src]) => { const el = document.querySelector(s); return !!el && new RegExp(src).test(el.textContent); }, [sel, rx.source], { timeout: ms || 10000 }));
  const esperaToast = (t) => nomeia('esperaToast ' + t, page.waitForFunction((x) => ((document.querySelector('#toast') || {}).textContent || '').replace(/\s/g, ' ').indexOf(x.replace(/\s/g, ' ')) >= 0, t, { timeout: 10000 }));
  const limpaToast = () => page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; });
  const fechaJanela = () => nomeia('fechaJanela', page.waitForFunction(() => !document.querySelector('#custo-box'), null, { timeout: 10000 }));
  const clica = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  const abrePainel = async () => { await clica('#custo-fechar-btn'); await nomeia('abrePainel #custo-fechar', page.waitForSelector('#custo-fechar', { timeout: 10000 })); };
  const confirma = () => clica('#custo-fechar-sim');
  const mkProj = async (pid, mid, preco, qtd) => {
    await opSet('materiais', mid, { nome: 'MDF ' + mid, unidade: 'm2', preco });
    return opSet('projetos', pid, { clienteId: 'c1', nome: 'Cenário ' + pid, valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Lateral ' + mid, origem: 'ocl', tipo: 'chapa', materialId: mid, qtd, base: { area: qtd } }], perda: 0, folga: 0, mult: 2.2, total: Math.round(qtd * preco * 100) / 100 } });
  };
  const abrir = async (pid) => {
    const sel = '[data-action="custo"][data-id="' + pid + '"]';
    await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
    await page.evaluate((s) => document.querySelector(s).click(), sel);
    await page.waitForSelector('#custo-box .custo-res', { timeout: 10000 });
    await page.waitForSelector('#custo-prev-area', { timeout: 10000 });
  };
  const fechaCusto = () => page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  // o número de linhas que um elemento ocupa na tela (um retângulo por linha de texto)
  const linhasDe = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((el) => {
    const r = document.createRange(); r.selectNodeContents(el); const t = new Set();
    for (const x of r.getClientRects()) if (x.height > 0) t.add(Math.round(x.top));
    return { txt: el.textContent.replace(/\s+/g, ' ').trim(), linhas: t.size };
  }), sel);
  const cabeNoModal = () => page.evaluate(() => { const m = document.querySelector('.modal'); return document.documentElement.scrollWidth <= window.innerWidth && !!m && m.scrollWidth <= m.clientWidth + 1; });

  // ----- H1: faixa e histórico do previsto com dois fechamentos (hx: o B substitui o A) -----
  await abrir('hx');
  ok('faixa: a última linha visível não tem margem sobrando embaixo', await page.evaluate(() => {
    const w = document.querySelector('#custo-previsto > div'); if (!w) return false;
    const vis = [...w.children].filter((e) => e.getClientRects().length > 0); const ult = vis[vis.length - 1];
    return !!ult && getComputedStyle(ult).marginBottom === '0px' && getComputedStyle(vis[0]).marginTop === '0px';
  }));
  await page.evaluate(() => document.querySelector('#custo-hist > summary').click());
  await page.evaluate(() => document.querySelectorAll('#custo-hist .cs-prev > summary').forEach((s) => s.click()));
  await esperaTxt('#custo-hist', /Histórico do previsto \(2\)/);

  const pl = await page.evaluate(() => ({
    a: document.querySelector('#custo-hist [data-id="cpA"]').textContent.replace(/\s+/g, ' '),
    b: document.querySelector('#custo-hist [data-id="cpB"]').textContent.replace(/\s+/g, ' '),
    descA: document.querySelector('#custo-hist [data-id="cpA"] tbody tr').children[0].textContent,
    descTags: document.querySelector('#custo-hist [data-id="cpA"] tbody tr').children[0].querySelectorAll('b').length,
    matA: document.querySelector('#custo-hist [data-id="cpA"] tbody tr').children[1].textContent,
    tagsUrgente: [...document.querySelectorAll('#custo-hist [data-id="cpB"] b')].filter((x) => x.textContent === 'urgente').length,
  }));
  ok('histórico: quantidade no plural, "5 chapas" e "34,3 metros"', /5 chapas/.test(pl.a) && /34,3 metros/.test(pl.a), pl.a.slice(0, 300));
  ok('histórico: quantidade 1 segue no singular, "1 metro"', /1 metro(?!s)/.test(pl.b), pl.b.slice(0, 300));
  ok('histórico: <b> na descrição aparece como texto, sem virar negrito', pl.descA.indexOf('<b>Lateral</b> topo') >= 0 && pl.descTags === 0, pl.descA + ' | tags ' + pl.descTags);
  ok('histórico: <b> no nome da matéria-prima aparece como texto', pl.matA.indexOf('<b>MDF</b> Negro') >= 0, pl.matA);
  ok('histórico: <b> no motivo aparece como texto, sem virar negrito', pl.b.indexOf('Motivo: <b>urgente</b> cliente') >= 0 && pl.tagsUrgente === 0, pl.b.slice(0, 200));
  ok('histórico: duas linhas da mesma matéria-prima sem preço contam como 1 matéria-prima', /1 matéria-prima sem preço\./.test(pl.a) && !/2 matérias-primas/.test(pl.a), pl.a.slice(0, 300));
  const nums = await linhasDe('#custo-hist .num');
  ok('390 px: nenhuma célula de número do histórico ocupa mais de uma linha', nums.length > 0 && nums.every((x) => x.linhas <= 1), JSON.stringify(nums.filter((x) => x.linhas > 1)).slice(0, 300));
  ok('390 px: página e modal sem estouro com o histórico e os fechamentos abertos', await cabeNoModal());
  // o botão Usar este como padrão (vhHint) fica desligado com o painel de fechar aberto
  await abrePainel();
  const vh = await page.evaluate(() => { const b = document.querySelector('[data-action="custo-vh-padrao"]'); return b ? b.disabled : 'ausente'; });
  ok('com o painel de fechar aberto, "Usar este como padrão" fica desligado (estado lido: ' + vh + ')', vh === true || vh === 'ausente', 'estado: ' + vh);
  await clica('#custo-fechar-nao');
  await sleep(300);
  await fechaCusto();
  await fechaJanela();

  // ----- H2: previsto que chega com a janela aberta: a faixa e o histórico trocam, a tabela é a mesma -----
  await mkProj('hz', 'mz', 100, 2);
  await abrir('hz');
  await page.fill('#cs-perda', '7'); await page.dispatchEvent('#cs-perda', 'change');
  await page.waitForSelector('#custo-box table', { timeout: 10000 });
  await page.evaluate(() => { document.querySelector('#custo-box table').__marca = 'mesma'; });
  await page.evaluate(() => { document.querySelector('#custo-form').dataset.teste = 'aberta'; });
  const outra = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await outra.goto(URL_TELA);
    await outra.waitForSelector('#tab-projetos', { timeout: 15000 });
    await outra.click('#tab-projetos');
    await outra.waitForSelector('[data-action="custo"][data-id="hz"]', { state: 'attached', timeout: 15000 });
    await outra.evaluate(() => document.querySelector('[data-action="custo"][data-id="hz"]').click());
    await outra.waitForSelector('#custo-fechar-btn', { timeout: 10000 });
    await outra.evaluate(() => document.querySelector('#custo-fechar-btn').click());
    await outra.waitForSelector('#custo-fechar-sim', { timeout: 10000 });
    await outra.evaluate(() => document.querySelector('#custo-fechar-sim').click());
    await outra.waitForFunction(() => /Custo previsto fechado/.test((document.querySelector('#toast') || {}).textContent || ''), null, { timeout: 10000 });
  } finally { await outra.close().catch(() => {}); }
  await nomeia('H2 faixa sem o previsto novo', page.waitForFunction(() => /Previsto fechado em/.test((document.querySelector('#custo-previsto') || {}).textContent || ''), null, { timeout: 10000 }));
  const h2 = await page.evaluate(() => ({ marca: (document.querySelector('#custo-box table') || {}).__marca, perda: document.querySelector('#cs-perda').value, hist: ((document.querySelector('#custo-hist > summary') || {}).textContent || ''), faixa: document.querySelector('#custo-previsto').textContent.replace(/\s+/g, ' ') }));
  ok('previsto que chega com a janela aberta: a faixa mostra o fechado e a tabela é a mesma (sem redesenhar)', h2.marca === 'mesma', 'marca: ' + h2.marca);
  ok('previsto que chega com a janela aberta: o histórico aparece com um fechamento', /Histórico do previsto \(1\)/.test(h2.hist), h2.hist);
  ok('previsto que chega com a janela aberta: o campo digitado (perda 7) segue como estava', h2.perda === '7', 'perda: ' + h2.perda);
  await fechaCusto();
  await fechaJanela();

  // ----- H3: o cartão segue "Custo previsto" depois de o preço mudar no cadastro -----
  await mkProj('hw', 'mw', 100, 2);
  await abrir('hw'); await abrePainel(); await limpaToast(); await confirma();
  await esperaToast('Custo previsto fechado: R$ 200,00.');
  await fechaJanela();
  await opSet('materiais', 'mw', { nome: 'MDF mw', unidade: 'm2', preco: 120 });
  await page.goto(URL_TELA);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');
  await page.waitForSelector('[data-action="custo"][data-id="hw"]', { state: 'attached', timeout: 15000 });
  const cartao = await page.evaluate(() => document.querySelector('[data-action="custo"][data-id="hw"]').textContent.replace(/\s+/g, ' ').trim());
  ok('cartão: depois de o preço mudar no cadastro, segue "Custo previsto R$ 200,00"', /^Custo previsto R\$\s?200,00/.test(cartao) && !/não fechado/.test(cartao), cartao);

  ok('sem erros de JavaScript na página', erros.length === 0, erros.join(' | '));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.\n' + log.slice(-800) : 'Histórico e cartão do custo previsto: tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
