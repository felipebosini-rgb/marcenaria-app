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
  // p2: o custo guardou a foto do MDF a R$ 90 (m²); o cadastro está em R$ 100. p3: custo antigo, sem foto, com o MDF a R$ 90
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { clienteId: 'c1', nome: 'MDF guardado a 90', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 }, precoSalvo: { materialId: 'm1', nome: 'MDF Branco TX', preco: 90, unidade: 'm2', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 180 } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p3', data: { clienteId: 'c1', nome: 'Antigo com MDF mudado', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 } }], perda: 0, folga: 0, mult: 2.2, atualizadoEm: '2026-11-02', total: 180 } } });
  // p4 (manter) e p6 (reimportar): MDF guardado a R$ 90 com o cadastro a R$ 100; p5: matéria-prima excluída (mx)
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p4', data: { clienteId: 'c1', nome: 'Mantém o preço', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 }, precoSalvo: { materialId: 'm1', nome: 'MDF Branco TX', preco: 90, unidade: 'm2', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 180 } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p5', data: { clienteId: 'c1', nome: 'Puxador excluído', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Puxador Inox', origem: 'ocl', tipo: 'ferragem', materialId: 'mx', qtd: 3, base: { pecas: 3 }, precoSalvo: { materialId: 'mx', nome: 'Puxador Inox', preco: 12, unidade: 'un', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 36 } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p6', data: { clienteId: 'c1', nome: 'Reimportar CSV', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 }, precoSalvo: { materialId: 'm1', nome: 'MDF Branco TX', preco: 90, unidade: 'm2', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 180 } } });
  // p7: troca do orçamento (o MDF de 2 m² a R$ 100, com o CSV do teste de troca); p8: só item à mão, sem item do CSV
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p7', data: { clienteId: 'c1', nome: 'Troca do orçamento', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 }, precoSalvo: { materialId: 'm1', nome: 'MDF Branco TX', preco: 100, unidade: 'm2', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 200 } } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p8', data: { clienteId: 'c1', nome: 'Só item à mão', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Puxador', origem: 'manual', materialId: null, qtd: 3, precoManual: 40 }], perda: 15, folga: 10, mult: 2.2, total: 120 } } });
  // p9: projeto antigo (sem a foto dos preços), com o MDF de 2 m² salvo a R$ 90 = R$ 180; hoje a R$ 100 = R$ 200
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p9', data: { clienteId: 'c1', nome: 'Antigo com troca', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'MDF Branco TX', origem: 'ocl', tipo: 'chapa', materialId: 'm1', qtd: 2, base: { area: 2 } }], perda: 0, folga: 0, mult: 2.2, total: 180 } } });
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
  // preços salvos: o custo do p2 não muda sozinho quando o cadastro muda
  await abrir('p2');
  ok('preços salvos: aviso visível e o custo mostrado é o salvo (R$ 180,00); diferença de R$ 200,00 em texto', await page.evaluate(() => {
    const a = document.querySelector('#custo-precos');
    return !!a && a.offsetParent !== null && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 18000 && /O preço de MDF Branco TX mudou/.test(a.textContent) && /R\$\s?90,00 por m² → R\$\s?100,00 por m²/.test(a.textContent) && /200,00/.test(a.textContent) && document.documentElement.scrollWidth <= window.innerWidth;
  }));
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g2 = r.j && r.j.cols.projetos.p2.custo;
  ok('salvar sem atualizar: mesmo total (R$ 180,00), mesma foto salva e a data dos preços guardados', g2 && g2.total === 180 && g2.itens[0].precoSalvo.preco === 90 && g2.precosEm === '2026-12-01', JSON.stringify(g2));
  await abrir('p2');
  ok('abre de novo: o aviso continua', await page.evaluate(() => !!document.querySelector('#custo-precos')));
  await page.evaluate(() => document.querySelector('#custo-box [data-action="custo-precos"]').click());
  await sleep(300);
  ok('atualizar preços: total vai a R$ 200,00 e o aviso some', await page.evaluate(() => cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 20000 && !document.querySelector('#custo-precos')));
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g3 = r.j && r.j.cols.projetos.p2.custo;
  ok('salva a atualização: total R$ 200,00 e foto nova (R$ 100,00)', g3 && g3.total === 200 && g3.itens[0].precoSalvo.preco === 100, JSON.stringify(g3));

  // projeto antigo: o aviso mostra os dois números; recusar a confirmação não grava; aceitar grava
  await abrir('p3');
  ok('projeto antigo: o aviso mostra o salvo (R$ 180,00) e o de hoje (R$ 200,00)', await page.evaluate(() => {
    const a = document.querySelector('#custo-precos');
    return !!a && /Custo salvo em 02\/11\/2026/.test(a.textContent) && /180,00/.test(a.textContent) && /200,00/.test(a.textContent);
  }));
  let msg = '';
  page.once('dialog', (d) => { msg = d.message(); d.dismiss(); });
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g4 = r.j && r.j.cols.projetos.p3.custo;
  ok('projeto antigo: recusar a confirmação não grava (segue R$ 180,00, sem data nova)', /180,00/.test(msg) && /200,00/.test(msg) && g4.total === 180 && !g4.precosEm, msg + ' ' + JSON.stringify(g4));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await sleep(300);
  await abrir('p3');
  page.once('dialog', (d) => d.accept());
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g5 = r.j && r.j.cols.projetos.p3.custo;
  ok('projeto antigo: aceitar a confirmação grava o custo de hoje (R$ 200,00) com a data dos preços', g5 && g5.total === 200 && /^\d{4}-\d{2}-\d{2}$/.test(g5.precosEm || ''), JSON.stringify(g5));

  // (a) manter esconde o aviso, deixa o link "Atualizar preços" e não muda o custo
  await abrir('p4');
  ok('manter: o aviso aparece antes de clicar', await page.evaluate(() => !!document.querySelector('#custo-precos')));
  await page.evaluate(() => document.querySelector('#custo-box [data-action="custo-manter"]').click());
  await sleep(300);
  ok('manter: o aviso some, aparece o link "Atualizar preços" e o custo segue R$ 180,00', await page.evaluate(() => {
    const em = document.querySelector('#custo-precos-em');
    return !document.querySelector('#custo-precos') && !!em && !!em.querySelector('button[data-action="custo-precos"]') && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 18000;
  }));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await sleep(300);

  // (b) matéria-prima excluída: abre com a marca, salva sem mudar o total nem o materialId
  await abrir('p5');
  ok('excluída: a tabela marca "matéria-prima excluída" e o custo segue R$ 36,00', await page.evaluate(() => /matéria-prima excluída/.test(document.querySelector('#custo-box .custo-t').textContent) && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 3600));
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g6 = r.j && r.j.cols.projetos.p5.custo;
  ok('excluída: salvar mantém o total (R$ 36,00), o materialId e o preço salvo', g6 && g6.total === 36 && g6.itens[0].materialId === 'mx' && g6.itens[0].precoSalvo.preco === 12, JSON.stringify(g6));

  // (c) reimportar o CSV pela tela mantém o preço salvo da matéria-prima que continua
  const csv = path.join(DADOS, 'reimporta.csv');
  fs.writeFileSync(csv, 'Número;Nome;Quantidade;Comprimento de corte;Largura de corte;Material;Tipo de material\nA-01-01;Lateral;1;2750;1850;MDF Branco TX;Chapa\n');
  await abrir('p6');
  await page.setInputFiles('#ocl-in', csv);
  await sleep(800);
  ok('reimportar: o painel de troca aparece antes de trocar', await page.evaluate(() => !!document.querySelector('#custo-troca')));
  await page.click('#custo-troca-sim');
  await sleep(300);
  ok('reimportar: a linha do MDF segue a R$ 90,00 (preço salvo), não a R$ 100,00 de hoje', await page.evaluate(() => {
    const linha = document.querySelector('.custo-t tbody tr');
    return !!linha && /R\$\s?90,00/.test(linha.children[3].textContent) && !/100,00/.test(linha.children[3].textContent);
  }));
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g7 = r.j && r.j.cols.projetos.p6.custo;
  ok('reimportar: salvar guarda o preço salvo (R$ 90,00) e o total é a quantidade × R$ 90,00', g7 && g7.itens.length === 1 && g7.itens[0].precoSalvo.preco === 90 && g7.total === Math.round(g7.itens[0].qtd * 90 * 100) / 100, JSON.stringify(g7));

  // troca do orçamento importado (p7): com itens do CSV no custo, o painel aparece e nada muda até Trocar
  const antesP7 = JSON.stringify((await pedido('GET', '/api/all')).j.cols.projetos.p7);
  const csv7 = path.join(DADOS, 'troca-p7.csv');
  fs.writeFileSync(csv7, 'Número;Nome;Quantidade;Comprimento de corte;Largura de corte;Material;Tipo de material\nA-01-01;Lateral;1;2750;1850;MDF Branco TX;Chapa\n');
  const csv7b = path.join(DADOS, 'troca-p7-b.csv');
  fs.writeFileSync(csv7b, 'Número;Nome;Quantidade;Comprimento de corte;Largura de corte;Material;Tipo de material\nA-01-01;Lateral;1;1000;1000;MDF Branco TX;Chapa\n');
  await abrir('p7');
  const quadroAntes = await page.evaluate(() => document.querySelector('#custo-box').textContent);
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  ok('troca: com itens do CSV no custo, o painel aparece no lugar da tabela', await page.evaluate(() => {
    const p = document.querySelector('#custo-troca');
    return !!p && /Trocar o orçamento importado\?/.test(p.textContent) && /Custo antes/.test(p.textContent) && /200,00/.test(p.textContent) && !document.querySelector('.custo-t');
  }));
  ok('troca: o painel mostra antes, depois, as diferenças e a linha do MDF com os números certos', await page.evaluate(() => {
    const t = (document.querySelector('#custo-troca') || {}).textContent || '';
    return /Custo antes\s*R\$\s?200,00\s*→\s*depois\s*R\$\s?509,00\s*\(\+R\$\s?309,00\)/.test(t) && /Diferença por quantidade:\s*\+R\$\s?309,00/.test(t) && /Diferença por preço:\s*\+R\$\s?0,00\s*\(os preços guardados foram mantidos\)/.test(t) && /MDF Branco TX:\s*2 m²\s*→\s*5,09 m²,\s*\+R\$\s?309,00/.test(t) && /Mudaram/.test(t) && !/Entraram|Saíram/.test(t) && /Itens à mão e mão de obra não mudam/.test(t);
  }));
  ok('troca: 390 px sem rolagem horizontal com o painel aberto (página e .modal)', await page.evaluate(() => {
    const m = document.querySelector('.modal');
    return document.documentElement.scrollWidth <= window.innerWidth && !!m && m.scrollWidth <= m.clientWidth;
  }));
  await page.setInputFiles('#ocl-in', csv7b);
  await sleep(500);
  ok('troca: outro CSV substitui o pendente (o painel passa a mostrar o novo, de R$ 100,00)', await page.evaluate(() => {
    const t = (document.querySelector('#custo-troca') || {}).textContent || '';
    return /Novo: troca-p7-b\.csv/.test(t) && /depois\s*R\$\s?100,00/.test(t) && !/troca-p7\.csv/.test(t);
  }));
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  await page.fill('#cs-perda', '15');
  await page.dispatchEvent('#cs-perda', 'change');
  await sleep(300);
  // com perda de 15%, o custo na tela é R$ 230,00 (2 m²) e o arquivo dá 5,85 m² = R$ 585,00: +R$ 355,00
  ok('troca: mudar a perda com o painel aberto recalcula o painel (R$ 230,00 → R$ 585,00, +R$ 355,00)', await page.evaluate(() => /Custo antes\s*R\$\s?230,00\s*→\s*depois\s*R\$\s?585,00\s*\(\+R\$\s?355,00\)/.test((document.querySelector('#custo-troca') || {}).textContent || '')));
  await page.fill('#cs-perda', '0');
  await page.dispatchEvent('#cs-perda', 'change');
  await sleep(300);
  await page.evaluate(() => document.querySelector('#custo-form [data-action="custo-add"]').click());
  await sleep(200);
  ok('troca: + Item com a troca pendente não acrescenta item (o painel segue e a tabela não aparece)', await page.evaluate(() => !!document.querySelector('#custo-troca') && !document.querySelector('.custo-t') && /Primeiro escolha: Trocar ou Manter o atual\./.test(document.body.textContent)));
  // o aviso só conta se for deste clique: o texto do #toast é limpo antes (o "+ Item" acima já mostrou a mesma frase)
  await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  await page.click('#custo-form button[type=submit]');
  await sleep(500);
  r = await pedido('GET', '/api/all');
  ok('troca: salvar com a troca pendente não grava e avisa', JSON.stringify(r.j.cols.projetos.p7) === antesP7 && await page.evaluate(() => /Primeiro escolha: Trocar ou Manter o atual\./.test(document.querySelector('#toast').textContent) && !!document.querySelector('#custo-troca')));
  await page.click('#custo-troca-nao');
  await sleep(300);
  ok('manter o atual: a tabela volta com o custo de antes (R$ 200,00) e o quadro é o mesmo de antes', await page.evaluate((a) => !document.querySelector('#custo-troca') && !!document.querySelector('.custo-t') && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 20000 && document.querySelector('#custo-box').textContent === a, quadroAntes));
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  await page.click('#custo-troca-sim');
  await sleep(300);
  ok('trocar: a tabela volta sem o painel e o custo muda (é maior que R$ 200,00)', await page.evaluate(() => !document.querySelector('#custo-troca') && !!document.querySelector('.custo-t') && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) > 20000));
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g8 = r.j && r.j.cols.projetos.p7.custo;
  ok('salvar depois de trocar: grava o arquivo novo, o MDF de 5,09 m² a R$ 100,00 (total R$ 509,00)', g8 && g8.arquivo && g8.arquivo.nome === 'troca-p7.csv' && g8.total === 509 && g8.itens.length === 1 && g8.itens[0].precoSalvo.preco === 100, JSON.stringify(g8));
  // projeto sem item do CSV: importa direto, sem painel
  await abrir('p8');
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  ok('sem itens do CSV no custo: importa direto, sem painel', await page.evaluate(() => !document.querySelector('#custo-troca') && !!document.querySelector('.custo-t')));
  ok('sem itens do CSV no custo: o item à mão (Puxador) continua e o total é o do arquivo com perda de 15% mais o item (R$ 705,00)', await page.evaluate(() => [...document.querySelectorAll('.custo-t .cs-desc')].some((i) => i.value === 'Puxador') && cents(document.querySelector('.custo-res div:nth-child(1) b').textContent) === 70500));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await sleep(300);

  // preço salvo diferente do cadastro: a troca mantém os R$ 90,00 guardados (o cadastro está a R$ 100,00)
  await abrir('p4');
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  ok('troca com preço salvo diferente do cadastro: o MDF segue a R$ 90,00 (antes R$ 180,00, depois R$ 458,10, só por quantidade)', await page.evaluate(() => {
    const t = (document.querySelector('#custo-troca') || {}).textContent || '';
    return /Custo antes\s*R\$\s?180,00\s*→\s*depois\s*R\$\s?458,10/.test(t) && /Diferença por preço:\s*\+R\$\s?0,00\s*\(os preços guardados foram mantidos\)/.test(t);
  }));
  await page.evaluate(() => document.querySelector('#custo-troca-nao').click());
  await sleep(300);
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await sleep(300);

  // projeto antigo (p9, sem a foto dos preços): o painel diz o custo na tela e o salvo; Trocar e salvar grava o total de hoje
  await abrir('p9');
  ok('projeto antigo: o aviso mostra o custo salvo (R$ 180,00) e o da tela agora (R$ 200,00)', await page.evaluate(() => {
    const a = document.querySelector('#custo-precos');
    return !!a && /Custo salvo/.test(a.textContent) && /180,00/.test(a.textContent) && /Com os preços de hoje, na tela agora:\s*R\$\s?200,00/.test(a.textContent);
  }));
  await page.setInputFiles('#ocl-in', csv7);
  await sleep(500);
  ok('projeto antigo com troca: o painel mostra o custo na tela (R$ 200,00 → R$ 509,00) e o salvo (R$ 180,00), sem "os preços guardados foram mantidos"', await page.evaluate(() => {
    const t = (document.querySelector('#custo-troca') || {}).textContent || '';
    return /Custo na tela, com os preços de hoje:\s*R\$\s?200,00\s*→\s*R\$\s?509,00\s*\(\+R\$\s?309,00\)/.test(t) && /Custo salvo deste projeto:\s*R\$\s?180,00/.test(t) && !/guardados foram mantidos/.test(t);
  }));
  await page.click('#custo-troca-sim');
  await sleep(300);
  page.once('dialog', (d) => d.accept());
  await page.click('#custo-form button[type=submit]');
  await sleep(800);
  r = await pedido('GET', '/api/all');
  const g9 = r.j && r.j.cols.projetos.p9.custo;
  ok('projeto antigo com troca: salvar confirma a mudança e grava o arquivo novo, com total R$ 509,00', g9 && g9.total === 509 && g9.arquivo && g9.arquivo.nome === 'troca-p7.csv', JSON.stringify(g9));

  ok('sem erros de JavaScript na página', erros.length === 0, erros.join(' | '));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.\n' + log.slice(-800) : 'Tela do custo: tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
