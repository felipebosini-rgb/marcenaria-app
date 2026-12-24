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

  // ----- fechamento do custo previsto (contrato PR 4, parte C): dados só deste bloco (projetos q1..q12, matérias-primas mc1..mc12) -----
  // aqui a tela fecha, confere e recupera.
  let fechamentosEnviados = 0, ultimaResposta = '';
  page.on('request', (rq) => { if (rq.method() === 'POST' && new URL(rq.url()).pathname === '/api/custo/fechar') fechamentosEnviados++; });
  page.on('response', async (rs) => { if (new URL(rs.url()).pathname === '/api/custo/fechar') ultimaResposta = rs.status() + ' ' + (await rs.text().catch(() => '')).slice(0, 160); });
  const opSet = (coll, id, data) => pedido('POST', '/api/op', { op: 'set', coll, id, data });
  const opUpd = (coll, id, data) => pedido('POST', '/api/op', { op: 'update', coll, id, data });
  const opDel = (coll, id) => pedido('POST', '/api/op', { op: 'delete', coll, id });
  const custoDe = (mid, qtd, preco) => ({ itens: [{ desc: 'Lateral ' + mid, origem: 'ocl', tipo: 'chapa', materialId: mid, qtd, base: { area: qtd } }], perda: 0, folga: 0, mult: 2.2, total: Math.round(qtd * preco * 100) / 100 });
  const mkProj = async (pid, mid, preco, qtd) => {
    await opSet('materiais', mid, { nome: 'MDF ' + mid, unidade: 'm2', preco });
    return opSet('projetos', pid, { clienteId: 'c1', nome: 'Cenário ' + pid, valor: 900, status: 'orcamento', custo: custoDe(mid, qtd, preco) });
  };
  // os previstos do projeto, do mais antigo para o mais novo (a chave da coleção é o id)
  const previstos = async (pid) => {
    const q = await pedido('GET', '/api/all');
    const col = (q.j && q.j.cols && q.j.cols.custosPrevistos) || {};
    return Object.keys(col).map((id) => Object.assign({ id }, col[id])).filter((x) => x.projetoId === pid).sort((a, b) => a.n - b.n);
  };
  const vDe = async (pid) => { const q = await pedido('GET', '/api/all'); return q.j.cols.projetos[pid].v; };
  const txt = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.textContent : ''; }, sel);
  const clica = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  // cada espera diz qual era, para a falha apontar o passo
  const nomeia = (quem, p) => p.catch((e) => { throw new Error(quem + ': ' + String(e.message).split('\n')[0]); });
  const esperaTxt = (sel, rx, ms) => nomeia('esperaTxt ' + sel + ' ' + rx.source, page.waitForFunction(([s, src]) => { const el = document.querySelector(s); return !!el && new RegExp(src).test(el.textContent); }, [sel, rx.source], { timeout: ms || 10000 }));
  // o money() põe espaço não separável entre R$ e o valor: compara com qualquer espaço
  const esperaToast = (t) => nomeia('esperaToast ' + t, page.waitForFunction((x) => ((document.querySelector('#toast') || {}).textContent || '').replace(/\s/g, ' ').indexOf(x.replace(/\s/g, ' ')) >= 0, t, { timeout: 10000 }));
  const limpaToast = () => page.evaluate(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; });
  const fechaJanela = () => nomeia('fechaJanela', page.waitForFunction(() => !document.querySelector('#custo-box'), null, { timeout: 10000 }));
  const abrePainel = async () => { await clica('#custo-fechar-btn'); await nomeia('abrePainel #custo-fechar', page.waitForSelector('#custo-fechar', { timeout: 10000 })); };
  const confirma = () => clica('#custo-fechar-sim');
  const botaoSim = () => page.evaluate(() => { const b = document.querySelector('#custo-fechar-sim'); return b ? { txt: b.textContent, dis: b.disabled } : null; });
  const setQtd = (v) => page.evaluate((x) => { const q = document.querySelector('#custo-box .cs-qtd'); q.value = x; q.dispatchEvent(new Event('input', { bubbles: true })); q.dispatchEvent(new Event('change', { bubbles: true })); }, v);
  const cabeNoModal = () => page.evaluate(() => { const m = document.querySelector('.modal'); return document.documentElement.scrollWidth <= window.innerWidth && !!m && m.scrollWidth <= m.clientWidth + 1; });
  // antes de cada cenário: sem rota interceptada, sem modo offline, sem janela aberta
  const arruma = async () => {
    await page.unroute('**/api/custo/fechar').catch(() => {});
    await page.context().setOffline(false).catch(() => {});
    await page.evaluate(() => { const b = document.querySelector('#custo-form [data-action="close-modal"]'); if (b && document.querySelector('#custo-box')) b.click(); }).catch(() => {});
    await sleep(300);
  };
  // um cenário que quebra não esconde os outros: registra a falha e segue
  const cenario = async (nome, fn) => {
    await arruma();
    try { await fn(); } catch (e) {
      // ao quebrar, diz onde a tela estava (toast, aviso, painel, faixa) para ler a falha sem abrir o navegador
      const st = await page.evaluate(() => ({ toast: ((document.querySelector('#toast') || {}).textContent || '').slice(0, 120), aviso: ((document.querySelector('#custo-fechar-aviso') || {}).textContent || '').slice(0, 160), painel: !!document.querySelector('#custo-fechar'), caixa: !!document.querySelector('#custo-box'), faixa: ((document.querySelector('#custo-previsto') || {}).textContent || '').slice(0, 120), foco: document.activeElement && document.activeElement.id, motivo: (document.querySelector('#cs-motivo') || {}).value, sim: !!document.querySelector('#custo-fechar-sim') })).catch(() => null);
      ok(nome + ': o passo parou', false, String(e.message).split('\n')[0] + ' | tela: ' + JSON.stringify(st) + ' | última resposta de fechar: ' + ultimaResposta);
    }
  };

  await cenario('C1', async () => {
    await mkProj('q1', 'mc1', 100, 2);
    await abrir('q1');
    await esperaTxt('#custo-previsto', /Custo previsto ainda não fechado\./);
    await abrePainel();
    const painel = await txt('#custo-fechar');
    ok('C1 painel de fechar: total R$ 200,00 e sem campo de motivo', /R\$\s?200,00/.test(painel) && !(await page.$('#cs-motivo')), painel.slice(0, 200));
    await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    const p = await previstos('q1');
    ok('C1 gravou um previsto de R$ 200,00, ainda sem substituído', p.length === 1 && p[0].total === 200 && p[0].substituidoPor == null, JSON.stringify(p).slice(0, 300));
    await abrir('q1');
    await esperaTxt('#custo-previsto', /Previsto fechado em[^:]*: R\$\s?200,00/);
    const f = await txt('#custo-previsto');
    ok('C1 faixa mostra "Previsto fechado em ...: R$ 200,00"', /Previsto fechado em[^:]*: R\$\s?200,00/.test(f), f.slice(0, 200));
  });

  await cenario('C2', async () => {
    await mkProj('q2', 'mc2', 100, 2);
    await abrir('q2'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await opSet('materiais', 'mc2', { nome: 'MDF mc2', unidade: 'm2', preco: 120 });
    await page.reload();
    await page.waitForSelector('#tab-projetos', { timeout: 15000 });
    await page.click('#tab-projetos');
    await abrir('q2');
    await esperaTxt('#custo-previsto', /Previsto fechado em/);
    const f = await txt('#custo-previsto');
    ok('C2 preço mudado no servidor e página recarregada: a faixa mantém o previsto de R$ 200,00', /Previsto fechado em[^:]*: R\$\s?200,00/.test(f), f.slice(0, 200));
  });

  // C3 e C4 usam o mesmo projeto: o segundo fechamento pede motivo e só envia com ele
  await cenario('C3 e C4', async () => {
    await mkProj('q3', 'mc3', 100, 2);
    await abrir('q3'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await abrir('q3');
    await esperaTxt('#custo-previsto', /Previsto fechado em/);
    await setQtd('3');
    await esperaTxt('#custo-previsto', /Há alterações não fechadas: R\$\s?300,00/);
    const f = await txt('#custo-previsto');
    ok('C3 alterações não fechadas: a faixa mostra R$ 300,00 e o previsto de R$ 200,00', /Há alterações não fechadas: R\$\s?300,00\s*\(previsto: R\$\s?200,00\)/.test(f), f.slice(0, 200));
    ok('C3 o botão diz "Fechar novo previsto"', /Fechar novo previsto/.test(await txt('#custo-fechar-btn')));
    await abrePainel();
    await page.waitForSelector('#cs-motivo', { timeout: 10000 });
    ok('C4 painel do segundo previsto: título "Fechar novo previsto?", campo de motivo e 390 px sem estouro', /Fechar novo previsto\?/.test(await txt('#custo-fechar h3')) && await cabeNoModal());
    const antes = fechamentosEnviados;
    await limpaToast(); await confirma();
    await esperaToast('Diga o motivo de fechar outro previsto.');
    const foco = await page.evaluate(() => document.activeElement && document.activeElement.id);
    ok('C4 sem motivo: não envia nada e o foco vai ao campo de motivo', fechamentosEnviados === antes && foco === 'cs-motivo' && !!(await page.$('#custo-fechar')), 'envios ' + (fechamentosEnviados - antes) + ', foco ' + foco);
    await page.fill('#cs-motivo', 'Quantidade de chapa ajustada');
    // clique de mouse de verdade: como o da pessoa, ele tira o foco do motivo (o que dispara a troca de quadro)
    await limpaToast(); await page.click('#custo-fechar-sim');
    await esperaToast('Custo previsto fechado: R$ 300,00.');
    await fechaJanela();
    const p = await previstos('q3');
    ok('C4 com motivo: fecha com R$ 300,00 e o anterior fica substituído pelo novo (dois previstos)', p.length === 2 && p[0].substituidoPor === p[1].id && p[1].total === 300 && p[1].motivo === 'Quantidade de chapa ajustada', JSON.stringify(p).slice(0, 300));
  });

  await cenario('C5', async () => {
    await mkProj('q5', 'mc5', 100, 2);
    await abrir('q5'); await abrePainel();
    await opSet('materiais', 'mc5', { nome: 'MDF mc5', unidade: 'm2', preco: 120 });
    await confirma();
    await esperaTxt('#custo-fechar-aviso', /Os números mudaram enquanto você olhava/);
    const av = await txt('#custo-fechar-aviso');
    ok('C5 409 numeros: aviso "R$ 200,00 → R$ 240,00" com o item que mudou de preço', /R\$\s?200,00\s*→\s*R\$\s?240,00/.test(av) && /preço/.test(av), av.slice(0, 250));
    ok('C5 o painel passa a mostrar o total do servidor (R$ 240,00)', /R\$\s?240,00/.test(await txt('#custo-fechar .custo-res')));
    await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 240,00.');
    await fechaJanela();
    const p = await previstos('q5');
    ok('C5 confirmar de novo fecha: um previsto de R$ 240,00', p.length === 1 && p[0].total === 240, JSON.stringify(p).slice(0, 300));
  });

  await cenario('C6', async () => {
    await mkProj('q6', 'mc6', 100, 2);
    await abrir('q6'); await abrePainel();
    const v0 = await vDe('q6');
    await opUpd('projetos', 'q6', { nome: 'Cenário q6 renomeado' });
    ok('C6 preparo: o projeto ganhou versão nova, com o mesmo custo', (await vDe('q6')) > v0);
    await limpaToast(); await confirma();
    await esperaTxt('#custo-fechar-aviso', /O projeto mudou em outro ponto\. Confira e confirme de novo\./);
    await page.waitForFunction(() => { const b = document.querySelector('#custo-fechar-sim'); return !!b && !b.disabled; }, null, { timeout: 10000 });
    ok('C6 custo igual: aviso "O projeto mudou em outro ponto" e o botão Fechar volta ligado', /Fechar previsto/.test((await botaoSim()).txt));
    await clica('#custo-fechar-sim');
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    const p = await previstos('q6');
    ok('C6 confirmar de novo fecha: um previsto de R$ 200,00', p.length === 1 && p[0].total === 200, JSON.stringify(p).slice(0, 300));
  });

  await cenario('C7', async () => {
    await mkProj('q7', 'mc7', 100, 2);
    await abrir('q7'); await abrePainel();
    await opUpd('projetos', 'q7', { custo: custoDe('mc7', 3, 100) });
    await limpaToast(); await confirma();
    await esperaTxt('#custo-fechar-aviso', /O custo deste projeto mudou no servidor/);
    const ab = await page.evaluate(() => { const b = document.querySelector('#custo-fechar [data-action="custo"]'); return { abrir: !!b && /Abrir de novo/.test(b.textContent), fechar: !!document.querySelector('#custo-fechar-sim') }; });
    ok('C7 custo diferente: aviso e "Abrir de novo" no lugar de Fechar', ab.abrir && !ab.fechar, JSON.stringify(ab));
    ok('C7 nada foi gravado pelo fechamento', (await previstos('q7')).length === 0);
  });

  await cenario('C8', async () => {
    await mkProj('q8', 'mc8', 100, 2);
    await abrir('q8');
    await page.waitForFunction(() => { const b = document.querySelector('#custo-fechar-btn'); return !!b && !b.disabled; }, null, { timeout: 10000 });
    await page.evaluate(() => { window.__tabelaAntes = document.querySelector('.custo-t'); });
    await page.context().setOffline(true);
    await page.waitForFunction(() => { const b = document.querySelector('#custo-fechar-btn'); return !!b && b.disabled; }, null, { timeout: 20000 });
    const off = await page.evaluate(() => { const h = document.querySelector('#custo-off'); return { dica: !!h && !h.hidden && /Precisa de internet para fechar\./.test(h.textContent), tabela: document.querySelector('.custo-t') === window.__tabelaAntes }; });
    ok('C8 sem internet: o botão Fechar desliga e aparece "Precisa de internet para fechar."', off.dica, JSON.stringify(off));
    ok('C8 a queda da conexão não redesenha a tabela', off.tabela);
    await page.context().setOffline(false);
    await page.waitForFunction(() => { const b = document.querySelector('#custo-fechar-btn'); return !!b && !b.disabled; }, null, { timeout: 20000 });
    const on = await page.evaluate(() => { const h = document.querySelector('#custo-off'); return { dica: !!h && !h.hidden, tabela: document.querySelector('.custo-t') === window.__tabelaAntes }; });
    ok('C8 volta a internet: o botão religa, a dica some e a tabela continua a mesma', !on.dica && on.tabela, JSON.stringify(on));
  });

  await cenario('C9', async () => {
    await mkProj('q9', 'mc9', 100, 2);
    await abrir('q9'); await abrePainel();
    let envios = 0, perdida = null;
    await page.route('**/api/custo/fechar', async (rota) => {
      envios++;
      if (envios === 1) {
        // o servidor grava e a resposta se perde no caminho
        const resp = await rota.fetch();
        try { perdida = await resp.json(); } catch (e) { perdida = null; }
        await rota.abort();
      } else await rota.continue();
    });
    await limpaToast(); await confirma();
    await esperaTxt('#custo-fechar-aviso', /Sem resposta do servidor\. Clique de novo: não fecha duas vezes\./);
    const b1 = await botaoSim();
    ok('C9 resposta perdida: aviso "Sem resposta do servidor" e o botão Fechar segue ligado', !!b1 && !b1.dis, JSON.stringify(b1));
    const p1 = await previstos('q9');
    ok('C9 o servidor gravou um previsto mesmo sem a resposta', p1.length === 1 && !!perdida && perdida.id === p1[0].id, JSON.stringify(p1).slice(0, 300));
    await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await page.unroute('**/api/custo/fechar');
    await fechaJanela();
    const p2 = await previstos('q9');
    ok('C9 clicar de novo devolve o mesmo previsto: só há um e a chamada foi repetida', envios === 2 && p2.length === 1 && !!perdida && p2[0].id === perdida.id, 'envios ' + envios + ', previstos ' + p2.length);
  });

  await cenario('C10', async () => {
    await mkProj('q10', 'mc10', 100, 2);
    await abrir('q10'); await abrePainel();
    // a resposta diz que o projeto mudou, mas nada chega pela sincronização: depois de 8 s, o aviso de tentar de novo
    await page.route('**/api/custo/fechar', (rota) => rota.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ erro: 'versao', mensagem: 'Este projeto mudou enquanto você olhava. Confira e feche de novo.' }) }));
    const t0 = Date.now();
    await limpaToast(); await confirma();
    await esperaTxt('#custo-fechar-aviso', /Este projeto mudou enquanto você olhava/);
    const esp = await botaoSim();
    ok('C10 espera: o botão mostra "Atualizando…" e fica desligado', !!esp && esp.dis && /Atualizando/.test(esp.txt), JSON.stringify(esp));
    await esperaTxt('#custo-fechar-aviso', /Não consegui atualizar o projeto\. Tente de novo\./, 15000);
    const dt = Date.now() - t0;
    const depois = await botaoSim();
    ok('C10 sem atualização em 8 s: aviso "Não consegui atualizar o projeto. Tente de novo." e o botão volta', dt >= 7500 && !!depois && !depois.dis && /Fechar previsto/.test(depois.txt), 'espera de ' + dt + ' ms');
    await page.unroute('**/api/custo/fechar');
    ok('C10 nada foi gravado', (await previstos('q10')).length === 0);
  });

  await cenario('C11', async () => {
    await mkProj('q11', 'mc11', 100, 2);
    await opDel('materiais', 'mc11');
    // sem abrir() de propósito: este projeto não tem tabela de composição (a matéria-prima sumiu)
    await page.waitForSelector('[data-action="custo"][data-id="q11"]', { state: 'attached', timeout: 15000 });
    await clica('[data-action="custo"][data-id="q11"]');
    await page.waitForSelector('#custo-box', { timeout: 10000 });
    await limpaToast();
    await clica('#custo-fechar-btn');
    await esperaToast('Escolha outra matéria-prima para: Lateral mc11.');
    ok('C11 matéria-prima excluída: o toast avisa e o painel de fechar não abre', await page.evaluate(() => !document.querySelector('#custo-fechar')));
    ok('C11 nada foi gravado', (await previstos('q11')).length === 0);
  });

  await cenario('C12', async () => {
    await mkProj('q12', 'mc12', 100, 2);
    await abrir('q12');
    const estado = () => page.evaluate(() => {
      const box = document.querySelector('#custo-box');
      const els = [...document.querySelectorAll('#custo-form input,#custo-form select,#custo-form button[data-action="custo-add"],#custo-form button[type="submit"]')].filter((el) => !box.contains(el));
      return { total: els.length, desligados: els.filter((el) => el.disabled).length };
    });
    const antes = await estado();
    ok('C12 antes de fechar: os campos de fora do quadro estão ligados', antes.total > 0 && antes.desligados === 0, JSON.stringify(antes));
    await abrePainel();
    const dentro = await estado();
    ok('C12 com o painel de fechar: todos os campos de fora do quadro desligados', dentro.total === antes.total && dentro.desligados === dentro.total, JSON.stringify(dentro));
    ok('C12 com o painel de fechar: 390 px sem estouro', await cabeNoModal());
    await clica('#custo-fechar-nao');
    await page.waitForFunction(() => !document.querySelector('#custo-fechar'), null, { timeout: 10000 });
    const depois = await estado();
    ok('C12 Voltar: os campos voltam ligados e a tabela volta', depois.desligados === 0 && !!(await page.$('.custo-t')), JSON.stringify(depois));
  });
  // histórico, cartão e o painel de troca sobre o previsto (contrato PR 4, parte C)
  const esperaCartao = (pid, rx) => nomeia('esperaCartao ' + pid + ' ' + rx.source, page.waitForFunction(([p, src]) => { const b = document.querySelector('button[data-action="custo"][data-id="' + p + '"]'); return !!b && new RegExp(src).test(b.textContent); }, [pid, rx.source], { timeout: 15000 }));
  const cartao = (pid) => page.evaluate((p) => { const b = document.querySelector('button[data-action="custo"][data-id="' + p + '"]'); return b ? b.textContent.replace(/\s+/g, ' ') : ''; }, pid);

  await cenario('C13', async () => {
    await mkProj('q13', 'mc13', 100, 2);
    await abrir('q13'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await abrir('q13');
    await esperaTxt('#custo-previsto', /Previsto fechado em/);
    await setQtd('3');
    await esperaTxt('#custo-previsto', /Há alterações não fechadas: R\$\s?300,00/);
    await abrePainel();
    await page.waitForSelector('#cs-motivo', { timeout: 10000 });
    await page.fill('#cs-motivo', 'Quantidade de chapa ajustada');
    await limpaToast(); await page.click('#custo-fechar-sim');
    await esperaToast('Custo previsto fechado: R$ 300,00.');
    await fechaJanela();
    await abrir('q13');
    await esperaTxt('#custo-hist', /Histórico do previsto \(2\)/);
    // abre o histórico e os dois fechamentos (o mais novo primeiro)
    await page.evaluate(() => document.querySelector('#custo-hist > summary').click());
    await page.evaluate(() => document.querySelectorAll('#custo-hist .cs-prev > summary')[0].click());
    await page.evaluate(() => document.querySelectorAll('#custo-hist .cs-prev > summary')[1].click());
    const novo = await page.evaluate(() => {
      const d = document.querySelectorAll('#custo-hist .cs-prev')[0];
      return { txt: d.textContent.replace(/\s+/g, ' '), tab: d.querySelector('table').textContent.replace(/\s+/g, ' '), qtd: d.querySelector('td.r.num').textContent.replace(/\s+/g, ' ').trim() };
    });
    ok('C13 histórico: o fechamento novo mostra total R$ 300,00, o motivo e a diferença de +R$ 100,00 para o de R$ 200,00', /R\$\s?300,00/.test(novo.txt) && /Motivo: Quantidade de chapa ajustada/.test(novo.txt) && /Diferença para o anterior \(R\$\s?200,00\):\s*\+R\$\s?100,00/.test(novo.txt), novo.txt.slice(0, 300));
    ok('C13 histórico: a quantidade sai com a unidade do cadastro ("3 m²"), não "m2"', novo.qtd === '3 m²' && !/m2/.test(novo.tab), novo.qtd + ' | ' + novo.tab.slice(0, 200));
    const velho = await page.evaluate(() => { const d = document.querySelectorAll('#custo-hist .cs-prev')[1]; return { txt: d.textContent.replace(/\s+/g, ' '), tab: d.querySelector('table').textContent.replace(/\s+/g, ' '), qtd: d.querySelector('td.r.num').textContent.replace(/\s+/g, ' ').trim() }; });
    ok('C13 histórico: o primeiro previsto diz que não tem anterior e a quantidade sai como "2 m²"', /Primeiro previsto deste projeto\./.test(velho.txt) && velho.qtd === '2 m²' && !/m2/.test(velho.tab), velho.qtd + ' | ' + velho.txt.slice(0, 200));
    // um redesenho (alteração não fechada) não fecha o histórico nem os fechamentos
    await setQtd('4');
    await esperaTxt('#custo-previsto', /Há alterações não fechadas: R\$\s?400,00/);
    const aberto = await page.evaluate(() => ({ hist: document.querySelector('#custo-hist').open, abertos: [...document.querySelectorAll('#custo-hist .cs-prev')].map((d) => d.open) }));
    ok('C13 continua aberto depois de um redesenho: histórico e os dois fechamentos', aberto.hist && aberto.abertos.length === 2 && aberto.abertos.every(Boolean), JSON.stringify(aberto));
    ok('C13 390 px sem estouro com o histórico e os fechamentos abertos', await cabeNoModal());
  });

  await cenario('C14', async () => {
    await mkProj('q14', 'mc14', 100, 2);
    await esperaCartao('q14', /Custo R\$\s?200,00\s\(não fechado\)/);
    ok('C14 sem previsto: o cartão diz "Custo R$ 200,00 (não fechado)"', /Custo R\$\s?200,00\s\(não fechado\)/.test(await cartao('q14')), await cartao('q14'));
    await abrir('q14'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await esperaCartao('q14', /Custo previsto R\$\s?200,00/);
    ok('C14 com previsto igual ao custo salvo: "Custo previsto R$ 200,00", sem "alterado"', /Custo previsto R\$\s?200,00/.test(await cartao('q14')) && !/alterado/.test(await cartao('q14')), await cartao('q14'));
    await abrir('q14'); await setQtd('3');
    await page.click('#custo-form button[type=submit]');
    await esperaCartao('q14', /Custo previsto R\$\s?200,00\s*·\s*alterado/);
    ok('C14 custo salvo de R$ 300,00 com previsto de R$ 200,00: "· alterado"', /Custo previsto R\$\s?200,00\s*·\s*alterado/.test(await cartao('q14')), await cartao('q14'));
  });

  await cenario('C15', async () => {
    await mkProj('q15', 'mc15', 100, 2);
    await abrir('q15'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await abrir('q15');
    await esperaTxt('#custo-previsto', /Previsto fechado em/);
    const csv15 = path.join(DADOS, 'troca-q15.csv');
    fs.writeFileSync(csv15, 'Número;Nome;Quantidade;Comprimento de corte;Largura de corte;Material;Tipo de material\nA-01-01;Lateral;1;2750;1850;MDF mc15;Chapa\n');
    await page.setInputFiles('#ocl-in', csv15);
    await esperaTxt('#custo-troca', /Trocar o orçamento importado\?/);
    const t15 = await txt('#custo-troca');
    ok('C15 o painel de troca diz que o previsto fechado não muda', /O previsto fechado \(R\$\s?200,00\) não muda\. Depois de trocar, feche outro\./.test(t15), t15.slice(0, 300));
    await page.evaluate(() => document.querySelector('#custo-troca-nao').click());
    await sleep(300);
    const p15 = await previstos('q15');
    ok('C15 a troca não mexe no previsto (segue um, de R$ 200,00)', p15.length === 1 && p15[0].total === 200, JSON.stringify(p15).slice(0, 300));
  });

  // ----- correções da tela do previsto (PR 4, rodada 1, parte 2): C16 a C22 -----
  // C16 (A1, texto): a matéria-prima sem preço hoje entra como R$ 0,00 no painel de fechar
  await cenario('C16', async () => {
    await opSet('materiais', 'mc16', { nome: 'MDF mc16', unidade: 'm2', preco: 100 });
    await opSet('projetos', 'q16', { clienteId: 'c1', nome: 'Cenário q16', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Lateral mc16', origem: 'ocl', tipo: 'chapa', materialId: 'mc16', qtd: 2, base: { area: 2 }, precoSalvo: { materialId: 'mc16', nome: 'MDF mc16', preco: 100, unidade: 'm2', em: '2026-12-01' } }], perda: 0, folga: 0, mult: 2.2, precosEm: '2026-12-01', atualizadoEm: '2026-12-01', total: 200 } });
    await opSet('materiais', 'mc16', { nome: 'MDF mc16', unidade: 'm2' });
    await abrir('q16'); await abrePainel();
    const painel = await txt('#custo-fechar');
    ok('C16 matéria-prima sem preço hoje: o painel diz "sem preço hoje: entra como R$ 0,00." e não "o preço salvo foi mantido"', /sem preço hoje: entra como R\$\s?0,00\./.test(painel) && !/o preço salvo foi mantido/.test(painel), painel.slice(0, 300));
  });

  // C17 (M2): Voltar e Cancelar desligados enquanto envia; resposta com a janela já fechada guarda o previsto, avisa e não apaga o rascunho
  await cenario('C17', async () => {
    await mkProj('q17', 'mc17', 100, 2);
    await abrir('q17'); await abrePainel();
    let libera17; const preso17 = new Promise((res) => { libera17 = res; });
    await page.route('**/api/custo/fechar', async (rota) => { await preso17; await rota.continue(); });
    await limpaToast(); await confirma();
    await page.waitForFunction(() => { const b = document.querySelector('#custo-fechar-sim'); return !!b && b.disabled; }, null, { timeout: 10000 });
    const presos = await page.evaluate(() => { const v = document.querySelector('#custo-fechar-nao'), c = document.querySelector('#custo-form [data-action="close-modal"]'); return { voltar: !!v && v.disabled, cancelar: !!c && c.disabled }; });
    ok('M2 enquanto envia: Voltar e Cancelar desligados', presos.voltar && presos.cancelar, JSON.stringify(presos));
    // a janela é fechada sem o botão (o Cancelar está desligado); a resposta chega depois
    await page.evaluate(() => { document.querySelector('#modal').innerHTML = ''; });
    await limpaToast();
    libera17();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await page.unroute('**/api/custo/fechar');
    const seguro = { janela: (await page.$('#custo-box')) !== null };
    const p = await previstos('q17');
    ok('M2 resposta com a janela fechada: guarda o previsto e avisa, sem reabrir a janela', p.length === 1 && p[0].total === 200 && !seguro.janela, JSON.stringify(seguro) + ' previstos ' + p.length);
  });

  // C18 (M4): projeto antigo: o painel mostra o custo salvo contra o de hoje, com a nota de custo antigo
  await cenario('C18', async () => {
    await opSet('materiais', 'mc18', { nome: 'MDF mc18', unidade: 'm2', preco: 100 });
    await opSet('projetos', 'q18', { clienteId: 'c1', nome: 'Cenário q18 antigo', valor: 900, status: 'orcamento', custo: { itens: [{ desc: 'Lateral mc18', origem: 'ocl', tipo: 'chapa', materialId: 'mc18', qtd: 2, base: { area: 2 } }], perda: 0, folga: 0, mult: 2.2, total: 180 } });
    await abrir('q18'); await abrePainel();
    const painel = await txt('#custo-fechar');
    ok('M4 projeto antigo: "Custo salvo: R$ 180,00 → com os preços de hoje: R$ 200,00 (+R$ 20,00)" e a nota de custo antigo, sem "Custo na tela"', /Custo salvo:\s*R\$\s?180,00\s*→\s*com os preços de hoje:\s*R\$\s?200,00\s*\(\+R\$\s?20,00\)/.test(painel) && /Este custo foi salvo antes de o sistema guardar os preços\./.test(painel) && !/Custo na tela/.test(painel), painel.slice(0, 300));
  });

  // C19 (M3): ao abrir o painel, a tela vai até ele; um aviso novo sobe até o aviso, com role="alert"
  await cenario('C19', async () => {
    await mkProj('q19', 'mc19', 100, 2);
    await abrir('q19');
    await page.evaluate(() => document.querySelector('#custo-fechar-btn').scrollIntoView({ block: 'end' }));
    await clica('#custo-fechar-btn');
    await page.waitForSelector('#custo-fechar', { timeout: 10000 });
    await sleep(200);
    const topo = await page.evaluate(() => Math.round(document.querySelector('#custo-fechar').getBoundingClientRect().top));
    const tela = await page.evaluate(() => window.innerHeight);
    ok('M3 ao abrir o painel de fechar, a tela vai até ele (o topo fica na tela)', topo >= 0 && topo < tela, 'topo ' + topo + ', tela ' + tela);
    await page.route('**/api/custo/fechar', (rota) => rota.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ erro: 'teste', mensagem: 'Aviso de teste no alto do painel.' }) }));
    await page.evaluate(() => document.querySelector('#custo-fechar-sim').scrollIntoView({ block: 'end' }));
    await limpaToast(); await clica('#custo-fechar-sim');
    await esperaTxt('#custo-fechar-aviso', /Aviso de teste no alto do painel\./);
    const av = await page.evaluate(() => { const a = document.querySelector('#custo-fechar-aviso'); return { role: a ? a.getAttribute('role') : null, topo: a ? Math.round(a.getBoundingClientRect().top) : null, tela: window.innerHeight }; });
    ok('M3 aviso novo: role="alert" e a tela vai até ele', av.role === 'alert' && av.topo !== null && av.topo >= 0 && av.topo < av.tela, JSON.stringify(av));
    await page.unroute('**/api/custo/fechar');
  });

  // C20 (M5): com o salvar do custo ainda na fila, Fechar não envia e avisa; depois de enviado, fecha
  await cenario('C20', async () => {
    await mkProj('q20', 'mc20', 100, 2);
    await abrir('q20'); await setQtd('3');
    let libera20; const preso20 = new Promise((res) => { libera20 = res; });
    await page.route('**/api/op', async (rota) => { await preso20; await rota.continue(); });
    await page.click('#custo-form button[type=submit]');
    await sleep(300);
    await abrir('q20');
    const enviados20 = fechamentosEnviados;
    await limpaToast(); await clica('#custo-fechar-btn');
    await esperaToast('Aguarde: ainda há alterações deste projeto sendo enviadas.');
    ok('M5 com o salvar do custo na fila: Fechar não envia e avisa', fechamentosEnviados === enviados20 && !(await page.$('#custo-fechar')), 'envios ' + (fechamentosEnviados - enviados20));
    libera20();
    await sleep(1500);
    await page.unroute('**/api/op');
    await abrir('q20'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 300,00.');
    await fechaJanela();
    const p = await previstos('q20');
    ok('M5 depois que o salvar foi enviado: Fechar grava o previsto de R$ 300,00', p.length === 1 && p[0].total === 300, JSON.stringify(p).slice(0, 200));
  });

  // C21 (B2): outra pessoa fecha o previsto com o painel aberto aqui: a decisão sai com o projeto e os previstos já atualizados, sem esperar 8 s
  // (o fechar grava projetos.custo no servidor, então o custo mudou e a tela pede "Abrir de novo")
  await cenario('C21', async () => {
    await mkProj('q21', 'mc21', 100, 2);
    await abrir('q21'); await abrePainel();
    const outra = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await outra.goto('http://127.0.0.1:' + PORTA + '/');
      await outra.waitForSelector('#tab-projetos', { timeout: 15000 });
      await outra.click('#tab-projetos');
      await outra.waitForSelector('[data-action="custo"][data-id="q21"]', { state: 'attached', timeout: 15000 });
      await outra.evaluate(() => document.querySelector('[data-action="custo"][data-id="q21"]').click());
      await outra.waitForSelector('#custo-fechar-btn', { timeout: 10000 });
      await outra.evaluate(() => document.querySelector('#custo-fechar-btn').click());
      await outra.waitForSelector('#custo-fechar-sim', { timeout: 10000 });
      await outra.evaluate(() => document.querySelector('#custo-fechar-sim').click());
      await outra.waitForFunction(() => /Custo previsto fechado/.test((document.querySelector('#toast') || {}).textContent || ''), null, { timeout: 10000 });
    } finally { await outra.close().catch(() => {}); }
    const t0 = Date.now();
    await limpaToast(); await confirma();
    let aviso21 = '';
    for (let i = 0; i < 36 && !/O custo deste projeto mudou no servidor|Não consegui atualizar/.test(aviso21); i++) { await sleep(250); aviso21 = await txt('#custo-fechar-aviso'); }
    const dt = Date.now() - t0;
    const b21 = await page.evaluate(() => ({ abrir: !!document.querySelector('#custo-fechar [data-action="custo"]'), fechar: !!document.querySelector('#custo-fechar-sim') }));
    ok('B2 outra pessoa fechou o previsto com o painel aberto: "Abrir de novo" antes de 8 s, sem o botão Fechar', /O custo deste projeto mudou no servidor/.test(aviso21) && dt < 8000 && b21.abrir && !b21.fechar, 'espera de ' + dt + ' ms, aviso: ' + aviso21.slice(0, 80) + ', ' + JSON.stringify(b21));
    const p = await previstos('q21');
    ok('B2 só o previsto da outra pessoa foi gravado (um, de R$ 200,00)', p.length === 1 && p[0].total === 200, JSON.stringify(p).slice(0, 200));
  });

  // C22: o motivo digitado sobrevive a um 409 de números (o campo segue com o texto e o aviso aparece)
  await cenario('C22', async () => {
    await mkProj('q22', 'mc22', 100, 2);
    await abrir('q22'); await abrePainel(); await limpaToast(); await confirma();
    await esperaToast('Custo previsto fechado: R$ 200,00.');
    await fechaJanela();
    await abrir('q22');
    await esperaTxt('#custo-previsto', /Previsto fechado em/);
    await setQtd('3');
    await esperaTxt('#custo-previsto', /Há alterações não fechadas: R\$\s?300,00/);
    await abrePainel();
    await page.waitForSelector('#cs-motivo', { timeout: 10000 });
    await page.fill('#cs-motivo', 'Motivo digitado antes do 409');
    await opSet('materiais', 'mc22', { nome: 'MDF mc22', unidade: 'm2', preco: 120 });
    await limpaToast(); await confirma();
    await esperaTxt('#custo-fechar-aviso', /Os números mudaram enquanto você olhava/);
    const motivo = await page.evaluate(() => { const m = document.querySelector('#cs-motivo'); return m ? m.value : null; });
    ok('motivo digitado preservado depois de um 409: o campo segue com o texto', motivo === 'Motivo digitado antes do 409', 'campo: ' + motivo);
  });

  // C23: o projeto muda em outro campo com a janela do custo aberta; a sincronização chega; Fechar grava na primeira confirmação, sem 409
  await cenario('C23', async () => {
    await mkProj('q23', 'mc23', 100, 2);
    await abrir('q23');
    const respostas = [];
    const ouve = (rs) => { if (new URL(rs.url()).pathname === '/api/custo/fechar') respostas.push(rs.status()); };
    page.on('response', ouve);
    try {
      await opUpd('projetos', 'q23', { nome: 'Cenário q23 renomeado' });
      // o shim busca /api/changes a cada 3 s e a página não expõe o projeto: a segunda busca depois da mudança é a que já trouxe a versão nova
      for (let i = 0; i < 2; i++) await page.waitForResponse((r) => new URL(r.url()).pathname === '/api/changes', { timeout: 10000 });
      await sleep(300);
      await abrePainel();
      await limpaToast(); await confirma();
      await esperaToast('Custo previsto fechado: R$ 200,00.');
      await fechaJanela();
    } finally { page.off('response', ouve); }
    const p = await previstos('q23');
    ok('C23 projeto muda em outro campo com a janela aberta: Fechar grava na primeira confirmação, sem 409', JSON.stringify(respostas) === '[200]' && p.length === 1 && p[0].total === 200, 'respostas ' + JSON.stringify(respostas) + ', previstos ' + p.length);
  });

  await arruma();

  ok('sem erros de JavaScript na página', erros.length === 0, erros.join(' | '));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.\n' + log.slice(-800) : 'Tela do custo: tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
