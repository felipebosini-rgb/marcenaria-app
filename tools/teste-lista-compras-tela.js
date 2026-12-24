// Lista de compras, parte B (contrato PR 5) na tela de verdade, num Chromium sem janela (Playwright), com dois servidores:
// o do computador (porta 18812, com os previstos no db.json, montados por calcular + montar de servidor/custo-previsto.js) e
// o da nuvem (porta 18813, com um usuário do perfil Escritório, que não tem proj.custo). Cobre: o cartão (com e sem
// previsto), a faixa do Custo (e a pergunta com alteração não salva, em que recusar mantém o rascunho), a janela (grupos
// por fornecedor e por tipo, caixa de preços, texto por trecho, link do WhatsApp, lista grande), a impressão (a folha de
// verdade no CSS de impressão, uma linha por item, quadradinho, a folha some depois), <b> como texto, a janela em 390 px
// e, na nuvem, nenhum preço para quem não tem proj.custo. Precisa do Playwright (não entra no CI): sem ele, diz
// NÃO EXECUTADO e sai com 0. Uso: NODE_PATH=$(npm root -g) node tools/teste-lista-compras-tela.js
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const { calcular, sanear, montar } = require('../servidor/custo-previsto');

const RAIZ = path.join(__dirname, '..');
const PORTA = 18812, PORTA_NUVEM = 18813, DOM = 'gestao.teste.com.br';
const HOJE = '2026-12-23', AGORA = '2026-12-23T12:00:00.000Z';
const URL_LOCAL = 'http://127.0.0.1:' + PORTA + '/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (c) passou++; else falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
const pastas = [];
const novaPasta = (nome) => { const p = fs.mkdtempSync(path.join(os.tmpdir(), nome)); pastas.push(p); return p; };

// ---------- dados: matérias-primas, projetos e previstos (a conta é a do servidor) ----------
const MATS = {
  mdf: { id: 'mdf', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850, precoOrigem: 'manual', precoEm: '2026-11-02', fornecedor: 'Madeireira X', historico: [] },
  mneg: { id: 'mneg', nome: '<b>MDF</b> Negro', unidade: 'chapa', preco: 200, comprimentoChapa: 2750, larguraChapa: 1850, precoOrigem: 'manual', precoEm: '2026-11-02', fornecedor: '<b>Fornecedor</b> Negro', historico: [] },
  fita: { id: 'fita', nome: 'Fita de borda', unidade: 'm', preco: 0.84, precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] },
  dob: { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 8.9, fornecedor: '  ferragens  SUL ', precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] },
  par: { id: 'par', nome: 'Puxador Inox', unidade: 'un', preco: 12.5, fornecedor: 'Ferragens Sul', precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] },
  // fitaun: fita cadastrada em "un" (a fita do desenho vem em metros: quantidade 0 e unidade a conferir)
  fitaun: { id: 'fitaun', nome: 'Fita de borda em rolo', unidade: 'un', preco: 15, fornecedor: 'Madeireira X', precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] },
};
// pa: duas peças de MDF (somam numa linha só), fita, duas ferragens, um item à mão (fora da lista)
const ITENS_PA = [
  { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 25.5, metros: 0, pecas: 20 } },
  { desc: 'Porta alta', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 4, metros: 0, pecas: 2 } },
  { desc: 'Fita: Fita de borda', origem: 'ocl', tipo: 'fita', materialId: 'fita', base: { area: 0, metros: 109.1, pecas: 0 } },
  { desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 40 } },
  { desc: 'Puxador', origem: 'ocl', tipo: 'ferragem', materialId: 'par', base: { area: 0, metros: 0, pecas: 6 } },
  { desc: 'Frete', origem: 'manual', qtd: 1, precoManual: 150 },
];
const RASCUNHOS = {
  pa: { perda: 15, folga: 10, mult: 2.2, horas: { producao: 20, montagem: 0, valorHora: 45 }, itens: ITENS_PA },
  pc: { perda: 15, folga: 10, mult: 2.2, horas: { producao: 3, montagem: 0, valorHora: 45 }, itens: [] },
  pd: { perda: 0, folga: 0, mult: 2.2, horas: { producao: 0, montagem: 0, valorHora: 45 }, itens: [{ desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'mneg', base: { area: 4, metros: 0, pecas: 2 } }] },
  pe: { perda: 15, folga: 10, mult: 2.2, horas: { producao: 0, montagem: 0, valorHora: 45 }, itens: [{ desc: 'Lateral', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 2, metros: 0, pecas: 1 } }] },
};
const copia = (x) => JSON.parse(JSON.stringify(x));
// o documento do previsto: o mesmo caminho do servidor (calcular + montar), sem disco
function previstoDe(pid) {
  const calc = calcular(sanear(copia(RASCUNHOS[pid])), MATS, 45, HOJE);
  return montar({ calc, projeto: { valor: 5000 }, projetoId: pid, atual: null, id: 'cp-' + pid, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null }).ops[0].data;
}
// pb não tem previsto; pe tem horas no cadastro diferentes do previsto (o aviso "O custo mudou" aparece)
const PROJETOS = {
  pa: { clienteId: 'c1', nome: 'Cozinha Ana', valor: 5000, status: 'producao', v: 1, custo: copia(RASCUNHOS.pa) },
  pb: { clienteId: 'c1', nome: 'Sala sem previsto', valor: 900, status: 'orcamento', v: 1 },
  pc: { clienteId: 'c1', nome: 'Só mão de obra', valor: 900, status: 'producao', v: 1, custo: copia(RASCUNHOS.pc) },
  pd: { clienteId: 'c2', nome: 'Armário <b>Teste</b>', valor: 900, status: 'producao', v: 1 },
  pe: { clienteId: 'c1', nome: 'Banheiro divergente', valor: 900, status: 'producao', v: 1, custo: Object.assign(copia(RASCUNHOS.pe), { horas: { producao: 5, montagem: 0, valorHora: 45 } }) },
};
// pg: 80 peças, cada uma com a sua ferragem (uma linha por item), para a folha de duas páginas
for (let i = 1; i <= 80; i++) MATS['g' + i] = { id: 'g' + i, nome: 'Ferragem de teste ' + i, unidade: 'un', preco: 1, fornecedor: 'Teste', precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] };
RASCUNHOS.pg = { perda: 15, folga: 10, mult: 2.2, horas: { producao: 0, montagem: 0, valorHora: 45 }, itens: Array.from({ length: 80 }, (_, i) => ({ desc: 'Peça ' + (i + 1), origem: 'ocl', tipo: 'ferragem', materialId: 'g' + (i + 1), base: { area: 0, metros: 0, pecas: 1 } })) };
PROJETOS.pg = { clienteId: 'c1', nome: 'Projeto de 80 linhas', valor: 900, status: 'producao', v: 1, custo: copia(RASCUNHOS.pg) };
// pf: a fita do desenho ligada a "fitaun" (quantidade 0, unidade a conferir) e o MDF guardado com um preço antigo (o Custo oferece "Atualizar preços")
RASCUNHOS.pf = { perda: 15, folga: 10, mult: 2.2, horas: { producao: 0, montagem: 0, valorHora: 45 }, itens: [
  { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 10, metros: 0, pecas: 4 } },
  { desc: 'Fita: Fita de borda em rolo', origem: 'ocl', tipo: 'fita', materialId: 'fitaun', base: { area: 0, metros: 120, pecas: 0 } },
] };
const custoPf = copia(RASCUNHOS.pf);
custoPf.itens[0].precoSalvo = { materialId: 'mdf', nome: 'MDF Branco TX', preco: 300, unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, em: '2026-10-01' };
PROJETOS.pf = { clienteId: 'c1', nome: 'Cozinha com fita em rolo', valor: 900, status: 'producao', v: 1, custo: custoPf };
function dbJson() {
  const cp = {};
  for (const pid of Object.keys(RASCUNHOS)) { const d = previstoDe(pid); cp[d ? 'cp-' + pid : 'x'] = d; }
  return { seq: 0, cols: { clientes: { c1: { nome: 'Maria Souza' }, c2: { nome: '<b>Cliente</b> Negrito' } }, materiais: MATS, projetos: PROJETOS, custosPrevistos: cp } };
}
// o rascunho de um projeto com as dobradiças em n peças (o que a pessoa muda no Custo antes de fechar um previsto novo)
const rascunhoDob = (pid, n) => { const r = copia(RASCUNHOS[pid]); r.itens.find((i) => i.materialId === 'dob').base.pecas = n; return r; };
// fecha um previsto novo pela rota, como a tela faz: chave, versão do projeto, previsto visto, números vistos e o custo
async function fechaPrevisto(porta, cabecalhos, pid, rasc) {
  const cols = (await rede(porta, 'GET', '/api/all', undefined, cabecalhos)).j.cols;
  const cps = cols.custosPrevistos || {};
  const atual = Object.keys(cps).find((k) => cps[k].projetoId === pid && cps[k].substituidoPor == null) || '';
  const calc = calcular(sanear(copia(rasc)), MATS, 45, HOJE);
  const corpo = { projetoId: pid, chave: 'op' + crypto.randomBytes(12).toString('hex'), v: Number(cols.projetos[pid].v) || 0, previstoVisto: atual, motivo: 'teste', visto: { total: calc.total, itens: calc.itens.map((i) => ({ qtd: i.qtd, preco: i.preco })) }, custo: copia(rasc) };
  return rede(porta, 'POST', '/api/custo/fechar', corpo, cabecalhos);
}

// ---------- pedido HTTP ----------
function rede(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok2) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (corpo !== undefined) { b = Buffer.isBuffer(corpo) ? corpo : Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok2({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok2({ s: 0, j: null, t: String(e.message), h: {} }));
    rq.end(b || undefined);
  });
}
function esperaSaude(porta, cabecalhos, srv) {
  return (async () => {
    let r = { s: 0 };
    for (let i = 0; i < 80 && r.s !== 200; i++) { await sleep(250); r = await rede(porta, 'GET', '/api/saude', undefined, cabecalhos); }
    if (r.s !== 200) throw new Error('servidor não ligou: ' + srv.log());
  })();
}
function sobe(env) {
  const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  srv.log = () => log; procs.push(srv);
  return srv;
}

// ---------- ações e leituras na tela (as mesmas nos dois servidores) ----------
const txtModal = (p) => p.evaluate(() => { const m = document.querySelector('#modal'); return m ? m.textContent.replace(/\s+/g, ' ') : ''; });
const tituloModal = (p) => p.evaluate(() => { const h = document.querySelector('#modal h2'); return h ? h.textContent.trim() : ''; });
const clica = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('sem ' + s); el.click(); }, sel);
async function abreLista(p, pid) {
  const sel = '[data-action="lista-compras"][data-id="' + pid + '"]';
  await p.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(p, sel);
  await p.waitForFunction(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Lista de compras'; }, null, { timeout: 10000 });
}
async function abreCusto(p, pid) {
  const sel = '[data-action="custo"][data-id="' + pid + '"]';
  await p.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(p, sel);
  await p.waitForSelector('#custo-previsto', { timeout: 10000 });
}
const fechaModal = (p) => clica(p, '#modal [data-action="close-modal"]').then(() => p.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }));
const titulosGrupos = (p) => p.evaluate(() => [...document.querySelectorAll('#modal h3.cs-h')].map((h) => h.textContent.trim()).filter((x) => x !== 'Texto para mandar'));
const comPrecos = (p) => p.evaluate(() => { const c = document.getElementById('lista-precos'); return c ? c.checked : 'ausente'; });
const alternaPrecos = (p) => p.evaluate(() => document.getElementById('lista-precos').click());
const esperaPrecos = (p, marcada) => p.waitForFunction((m) => { const c = document.getElementById('lista-precos'); return !!c && c.checked === m; }, marcada, { timeout: 10000 });
const linhasTabela = (p) => p.evaluate(() => document.querySelectorAll('#modal tbody tr').length);
const cabeNaTela = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

// ---------- teste no computador ----------
async function computador(browser) {
  const dados = novaPasta('kl-lista-tela-');
  // a empresa tem <b> no nome: entra no texto e na folha (B6)
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321', empresa: { nome: '<b>Marcenaria</b> Teste' } }));
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify(dbJson()));
  const srv = sobe({ KLISTOCCH_DADOS: dados });
  await esperaSaude(PORTA, {}, srv);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  const dialogos = []; let aceitar = false;
  page.on('dialog', (d) => { dialogos.push(d.message()); if (aceitar) d.accept(); else d.dismiss(); });
  const janelas = []; page.on('popup', (q) => { janelas.push(q); q.close().catch(() => {}); });
  await page.goto(URL_LOCAL);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');

  // ----- cartão -----
  await page.waitForSelector('[data-action="lista-compras"][data-id="pa"]', { state: 'attached', timeout: 15000 });
  ok('cartão com previsto fechado: botão "Lista de compras"', await page.evaluate(() => { const b = document.querySelector('[data-action="lista-compras"][data-id="pa"]'); return !!b && b.textContent.trim() === 'Lista de compras'; }));
  ok('cartão sem previsto: nenhum botão "Lista de compras"', await page.evaluate(() => !document.querySelector('[data-action="lista-compras"][data-id="pb"]')));

  // ----- B7: quem só lê (o host nega data.write) vê "Lista de compras" e não vê "custo". Num contexto próprio: S é local ao script da tela -----
  const ctxL = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // o shim.js define window.claude depois deste script: a atribuição passa por um setter que nega data.write ao usuário
  await ctxL.addInitScript(() => {
    let real = null;
    Object.defineProperty(window, 'claude', { configurable: true, get() { return real; }, set(v) {
      real = { use: (n) => v.use(n).then((x) => (n === 'user' && x ? Object.assign({}, x, { can: async (p) => (p === 'data.write' ? false : x.can(p)) }) : x)) };
    } });
  });
  const pl = await ctxL.newPage();
  pl.on('dialog', (d) => d.dismiss());
  await pl.goto(URL_LOCAL);
  await pl.waitForSelector('#tab-projetos', { timeout: 15000 });
  await clica(pl, '#tab-projetos');
  await pl.waitForSelector('[data-action="lista-compras"][data-id="pa"]', { state: 'attached', timeout: 15000 }).catch(() => null);
  const b7 = await pl.evaluate(() => ({ lista: !!document.querySelector('[data-action="lista-compras"][data-id="pa"]'), custo: !!document.querySelector('[data-action="custo"][data-id="pa"]'), leitura: /modo leitura/.test(document.body.textContent) }));
  ok('B7: quem só lê vê "Lista de compras" no cartão e não vê "custo"', b7.lista === true && b7.custo === false && b7.leitura === true, JSON.stringify(b7));
  await ctxL.close();

  // ----- janela: abre pelo cartão, valores iniciais -----
  await abreLista(page, 'pa');
  let t = await txtModal(page);
  ok('janela: projeto e cliente no cabeçalho', /Cozinha Ana · Maria Souza/.test(t), t.slice(0, 200));
  ok('janela: "Do previsto fechado em ... por Ana."', /Do previsto fechado em \d.* por Ana\./.test(t), t.slice(0, 300));
  ok('janela: caixa "Mostrar preços" existe e começa desmarcada', (await comPrecos(page)) === false);
  ok('janela: sem R$ com a caixa desmarcada', !/R\$/.test(t) && !/R\$/.test(await page.inputValue('#lista-texto')));
  ok('janela: agrupar por começa em Fornecedor', (await page.inputValue('#lista-modo')) === 'fornecedor');
  ok('janela: nota de fora da lista (1 item à mão e a mão de obra)', /Fora da lista: 1 item à mão \(como frete\) e a mão de obra\./.test(t), t.slice(-300));
  ok('janela: as duas peças de MDF somam numa linha, com a marca de chapa', /soma de 2 nomes do desenho: pode sobrar uma chapa/.test(t), t.slice(0, 600));
  ok('janela: quantidade em chapas', /\d+ chapas/.test(t), t.slice(0, 400));

  // ----- agrupamento -----
  let gs = (await titulosGrupos(page));
  ok('agrupar por fornecedor: Ferragens Sul, Madeireira X e "Sem fornecedor conhecido" por último', gs.length === 3 && /^ferragens sul$/i.test(gs[0]) && gs[1] === 'Madeireira X' && gs[2] === 'Sem fornecedor conhecido', JSON.stringify(gs));
  await page.selectOption('#lista-modo', 'tipo');
  await page.waitForFunction(() => { const h = document.querySelector('#modal h3.cs-h'); return !!h && h.textContent.trim() === 'Chapas e madeiras'; }, null, { timeout: 10000 });
  gs = await titulosGrupos(page);
  ok('agrupar por tipo: Chapas e madeiras, Fitas de borda, Ferragens, nesta ordem', JSON.stringify(gs) === '["Chapas e madeiras","Fitas de borda","Ferragens"]', JSON.stringify(gs));
  ok('agrupar por tipo: a escolha fica no select', (await page.inputValue('#lista-modo')) === 'tipo');

  // ----- caixa de preços -----
  await alternaPrecos(page);
  await esperaPrecos(page, true);
  t = await txtModal(page);
  // o que se vê: "Preço e total" só existe na tela estreita (.lf-tv), por isso innerText (só o visível)
  const cabecas = await page.evaluate(() => [...document.querySelectorAll('#modal thead th')].map((x) => x.innerText.trim().toLowerCase()));
  ok('caixa marcada: colunas Preço e Total na tabela', cabecas.indexOf('preço') >= 0 && cabecas.indexOf('total') >= 0, JSON.stringify(cabecas));
  ok('caixa marcada: "Total do grupo" em cada grupo', /Total do grupo: R\$/.test(t), t.slice(-400));
  ok('caixa marcada: total geral "Total: R$"', /Total: R\$ [\d.]+,\d\d/.test(t));
  ok('caixa marcada: o texto para mandar também leva o preço e o total', /R\$/.test(await page.inputValue('#lista-texto')));
  await alternaPrecos(page);
  await esperaPrecos(page, false);
  ok('caixa desmarcada de novo: o texto volta sem R$', !/R\$/.test(await page.inputValue('#lista-texto')));
  await page.selectOption('#lista-modo', 'fornecedor');
  await page.waitForFunction(() => { const h = document.querySelector('#modal h3.cs-h'); return !!h && h.textContent.trim() !== 'Chapas e madeiras'; }, null, { timeout: 10000 });

  // ----- texto por trecho, link e edição -----
  const tudo = await page.inputValue('#lista-texto');
  ok('texto "Tudo": começa com "Lista de compras: Cozinha Ana" e traz os três grupos em maiúsculas', tudo.indexOf('Lista de compras: Cozinha Ana') === 0 && /FERRAGENS SUL/i.test(tudo) && /MADEIREIRA X/.test(tudo) && /SEM FORNECEDOR CONHECIDO/.test(tudo), tudo.slice(0, 300));
  ok('texto "Tudo" sem preço nem "sem preço" com a caixa desmarcada', !/R\$/.test(tudo) && !/sem preço/.test(tudo));
  // agrupado por fornecedor: o grupo 0 é Ferragens Sul (o trecho leva só ele)
  await page.selectOption('#lista-grupo', '0');
  await page.waitForFunction(() => !/MADEIREIRA X/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 });
  const trecho = await page.inputValue('#lista-texto');
  ok('texto por trecho: só o grupo escolhido (Ferragens Sul), sem Madeireira X nem Sem fornecedor', /FERRAGENS SUL/i.test(trecho) && !/MADEIREIRA X/.test(trecho) && !/SEM FORNECEDOR/.test(trecho), trecho.slice(0, 300));
  const link = async () => ({ href: await page.getAttribute('#lista-wa', 'href'), alvo: await page.getAttribute('#lista-wa', 'target'), rel: await page.getAttribute('#lista-wa', 'rel') });
  let L = await link();
  ok('link do WhatsApp leva o texto do trecho, abre em nova aba com noopener', L.href.indexOf('https://wa.me/?text=') === 0 && decodeURIComponent(L.href.slice('https://wa.me/?text='.length)) === trecho && L.alvo === '_blank' && /noopener/.test(L.rel || ''), JSON.stringify(L).slice(0, 200));
  await page.fill('#lista-texto', 'Pedido editado: 2 dobradiças');
  L = await link();
  ok('editar o texto atualiza o link', decodeURIComponent(L.href.slice('https://wa.me/?text='.length)) === 'Pedido editado: 2 dobradiças', L.href);
  // texto editado à mão: voltar a Tudo pergunta antes de refazer; aqui aceita
  aceitar = true; dialogos.length = 0;
  await page.selectOption('#lista-grupo', '');
  await page.waitForFunction(() => /Lista de compras/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 });
  ok('texto editado e depois trecho Tudo: a pergunta aparece antes de refazer', dialogos.length === 1 && dialogos[0] === 'O texto que você editou será refeito. Continuar?', dialogos.join('|'));
  aceitar = false;
  ok('trecho "Tudo" de volta: texto com a lista inteira', /MADEIREIRA X/.test(await page.inputValue('#lista-texto')));

  // ----- lista grande: copia e avisa, sem abrir o WhatsApp -----
  await page.fill('#lista-texto', 'x'.repeat(4100));
  const antesJan = janelas.length;
  await page.click('#lista-wa');
  await page.waitForFunction(() => { const x = document.querySelector('#toast'); return !!x && /grande demais para o link/.test(x.textContent); }, null, { timeout: 10000 }).catch(() => null);
  const aviso = await page.evaluate(() => (document.querySelector('#toast') || {}).textContent || '');
  ok('lista grande: avisa que é grande demais e que o texto foi copiado', /grande demais para o link\. O texto foi copiado: cole na conversa\./.test(aviso), aviso);
  ok('lista grande: não abre janela do WhatsApp', janelas.length === antesJan, 'janelas: ' + (janelas.length - antesJan));
  const copiado = await page.evaluate(() => navigator.clipboard.readText().catch(() => 'erro'));
  ok('lista grande: a área de transferência tem o texto', copiado === 'x'.repeat(4100), String(copiado).slice(0, 40));
  await page.fill('#lista-texto', 'Curto');
  L = await link();
  ok('texto curto: o link segue no texto (sem aviso de lista grande)', decodeURIComponent(L.href.slice('https://wa.me/?text='.length)) === 'Curto');

  // ----- impressão: a folha de verdade, no CSS de impressão -----
  await fechaModal(page);
  await abreLista(page, 'pa');
  await page.evaluate(() => {
    window.__impr = [];
    window.print = function () {
      const f = document.getElementById('folha-lista');
      window.__impr.push({ classe: document.body.classList.contains('imprimindo-lista'), folha: !!f, linhas: f ? f.querySelectorAll('tbody tr').length : -1, quads: f ? f.querySelectorAll('.lf-quad').length : -1, titulo: f && f.querySelector('h1') ? f.querySelector('h1').textContent : '', temPreco: f ? /R\$/.test(f.textContent) : null });
    };
  });
  const linhasTela = await linhasTabela(page);
  await clica(page, '[data-action="lista-imprimir"]');
  let imp = await page.evaluate(() => window.__impr);
  ok('imprimir: monta a folha e liga a classe antes da impressão, com o título', imp.length === 1 && imp[0].classe && imp[0].folha && imp[0].titulo === 'Lista de compras', JSON.stringify(imp));
  ok('folha: uma linha por item da tela, com um quadradinho por linha', imp.length === 1 && imp[0].linhas === linhasTela && imp[0].quads === linhasTela && linhasTela > 0, JSON.stringify(imp) + ' tela ' + linhasTela);
  ok('folha sem preço com a caixa desmarcada', imp.length === 1 && imp[0].temPreco === false, JSON.stringify(imp));
  await page.emulateMedia({ media: 'print' });
  const visiveis = await page.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.id || e.tagName));
  ok('impressão: só a folha aparece (o resto da tela fica oculto)', JSON.stringify(visiveis) === '["folha-lista"]', JSON.stringify(visiveis));
  const folhaCaixa = await page.evaluate(() => { const f = document.getElementById('folha-lista'); return f ? { disp: getComputedStyle(f).display, h: f.getBoundingClientRect().height } : null; });
  ok('impressão: a folha ocupa a página (display block, com altura)', !!folhaCaixa && folhaCaixa.disp === 'block' && folhaCaixa.h > 0, JSON.stringify(folhaCaixa));
  // afterprint pode vir cedo (iPad, Android): não tira a folha; o primeiro toque depois dele tira
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  const depois = await page.evaluate(() => ({ folha: !!document.getElementById('folha-lista'), classe: document.body.classList.contains('imprimindo-lista') }));
  ok('afterprint logo depois de print: a folha e a classe ficam', depois.folha === true && depois.classe === true, JSON.stringify(depois));
  await page.emulateMedia({ media: 'screen' });
  await clica(page, '#lista-texto');
  const saiu = await page.evaluate(() => ({ folha: !!document.getElementById('folha-lista'), classe: document.body.classList.contains('imprimindo-lista') || document.documentElement.classList.contains('imprimindo-lista') }));
  ok('o primeiro toque depois do afterprint tira a folha e a classe', saiu.folha === false && saiu.classe === false, JSON.stringify(saiu));

  // com a caixa marcada, a folha leva preço e total
  await alternaPrecos(page);
  await esperaPrecos(page, true);
  await page.evaluate(() => { window.__impr = []; });
  await clica(page, '[data-action="lista-imprimir"]');
  imp = await page.evaluate(() => window.__impr);
  ok('imprimir com a caixa marcada: a folha leva preço e total', imp.length === 1 && imp[0].temPreco === true, JSON.stringify(imp));
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await alternaPrecos(page);
  await esperaPrecos(page, false);

  // duas impressões seguidas: uma folha só; impressão que falha: limpa na hora e avisa
  await clica(page, '[data-action="lista-imprimir"]');
  await clica(page, '[data-action="lista-imprimir"]');
  ok('duas impressões seguidas: uma folha só', (await page.$$('#folha-lista')).length === 1);
  await clica(page, '#lista-texto');
  await page.evaluate(() => { window.print = () => { throw new Error('sem impressora'); }; });
  await clica(page, '[data-action="lista-imprimir"]');
  const falhou = await page.evaluate(() => ({ folha: !!document.getElementById('folha-lista'), classe: document.body.classList.contains('imprimindo-lista') || document.documentElement.classList.contains('imprimindo-lista'), aviso: (document.getElementById('toast') || {}).textContent || '' }));
  ok('impressão que falha: sem folha, sem classe, com aviso', falhou.folha === false && falhou.classe === false && /Não consegui abrir a impressão\./.test(falhou.aviso), JSON.stringify(falhou));
  await page.evaluate(() => { window.print = function () { window.__impr.push({ classe: document.body.classList.contains('imprimindo-lista'), folha: !!document.getElementById('folha-lista') }); }; });

  // ----- <b> em nome vira texto -----
  await fechaModal(page);
  await abreLista(page, 'pd');
  const bs = await page.evaluate(() => {
    const m = document.querySelector('#modal');
    return { lead: m.querySelector('.lead').textContent, leadNegrito: m.querySelectorAll('.lead b').length, celulas: [...m.querySelectorAll('td b')].map((x) => x.textContent), texto: document.getElementById('lista-texto').value };
  });
  ok('<b> no nome do projeto e no material aparece como texto', bs.lead.indexOf('Armário <b>Teste</b>') >= 0 && bs.leadNegrito === 0, JSON.stringify(bs).slice(0, 300));
  ok('<b> no nome da matéria-prima aparece como texto, na tabela e no texto', bs.celulas.indexOf('<b>MDF</b> Negro') >= 0 && bs.texto.indexOf('<b>MDF</b> Negro') >= 0, JSON.stringify(bs).slice(0, 300));
  // B6: <b> em fornecedor, cliente e empresa: texto literal na janela e na folha (nenhum elemento b injetado)
  const b6 = await page.evaluate(() => {
    const m = document.querySelector('#modal');
    return {
      empresa: document.getElementById('lista-texto').value.indexOf('<b>Marcenaria</b> Teste') >= 0,
      cliente: m.querySelector('.lead').textContent.indexOf('<b>Cliente</b> Negrito') >= 0,
      fornecedor: [...m.querySelectorAll('h3.cs-h')].some((h) => h.textContent.trim() === '<b>Fornecedor</b> Negro'),
      negritos: m.querySelectorAll('.lead b, h2 b, h3 b').length,
    };
  });
  ok('B6: <b> em fornecedor, cliente e empresa aparece como texto na janela', b6.empresa && b6.cliente && b6.fornecedor && b6.negritos === 0, JSON.stringify(b6));
  await clica(page, '[data-action="lista-imprimir"]');
  const folhaB6 = await page.evaluate(() => {
    const f = document.getElementById('folha-lista');
    if (!f) return null;
    const t = f.textContent;
    return { literal: t.indexOf('<b>Marcenaria</b> Teste') >= 0 && t.indexOf('<b>Cliente</b> Negrito') >= 0 && t.indexOf('<b>Fornecedor</b> Negro') >= 0, negritos: f.querySelectorAll('h1 b, h2 b').length };
  });
  ok('B6: a folha impressa mostra <b> como texto, em fornecedor, cliente e empresa', !!folhaB6 && folhaB6.literal && folhaB6.negritos === 0, JSON.stringify(folhaB6));
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await clica(page, '#lista-texto'); // o primeiro toque depois do afterprint tira a folha

  // ----- lista vazia -----
  await fechaModal(page);
  await abreLista(page, 'pc');
  t = await txtModal(page);
  ok('sem material para comprar: aviso e sem tabela', /Não há material para comprar neste previsto\./.test(t) && (await page.$('#lista-modo')) === null, t.slice(0, 200));

  // ----- aviso de custo mudado (o cadastro tem horas que o previsto não tem) -----
  await fechaModal(page);
  await abreLista(page, 'pe');
  ok('o custo mudou depois do previsto: aviso na janela', /O custo mudou depois deste previsto\. A lista não mostra essas mudanças\./.test(await txtModal(page)));
  await fechaModal(page);
  await abreLista(page, 'pa');
  ok('controle: sem mudança depois do previsto, sem aviso', !/O custo mudou/.test(await txtModal(page)));
  await fechaModal(page);

  // ----- faixa do Custo e a pergunta com alteração não salva -----
  await abreCusto(page, 'pb');
  ok('faixa do Custo sem previsto: texto "Feche o custo previsto para gerar a lista de compras." e sem botão', await page.evaluate(() => { const f = document.getElementById('custo-previsto'); return !!f && /Feche o custo previsto para gerar a lista de compras\./.test(f.textContent) && !f.querySelector('[data-action="lista-compras"]'); }));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await page.waitForFunction(() => !document.querySelector('#custo-form'), null, { timeout: 10000 });
  await abreCusto(page, 'pa');
  ok('faixa do Custo com previsto: o mesmo botão "Lista de compras"', await page.evaluate(() => !!document.querySelector('#custo-previsto [data-action="lista-compras"][data-id="pa"]')));
  // sem nenhuma edição, a lista tem de abrir direto. Aceita a pergunta, se ela aparecer, para o teste seguir e registrar a falha.
  dialogos.length = 0; aceitar = true;
  await clica(page, '#custo-previsto [data-action="lista-compras"]');
  await page.waitForFunction(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Lista de compras'; }, null, { timeout: 10000 }).catch(() => null);
  ok('sem nenhuma edição no custo, a lista abre direto (sem pergunta de "não salvou")', dialogos.length === 0, 'pergunta indevida: ' + dialogos.join('|') + ' · klAlteracaoPendente = true logo ao abrir o custo (web/index.html: openModal grava S.modalFoto antes de custoDesenha, linhas 1066 e 4232)');
  aceitar = false;
  await fechaModal(page);
  await abreCusto(page, 'pa');
  await page.fill('#cs-perda', '20');
  await page.dispatchEvent('#cs-perda', 'change');
  await sleep(300);
  dialogos.length = 0; aceitar = false;
  await clica(page, '#custo-previsto [data-action="lista-compras"]');
  await sleep(600);
  ok('alteração não salva: a pergunta aparece ao abrir a lista', dialogos.length === 1 && dialogos[0] === 'O que você mudou no custo e não salvou será perdido. Abrir a lista?', dialogos.join('|'));
  ok('recusar: a janela do custo continua com o rascunho (perda 20) e a lista não abre', await page.evaluate(() => { const c = document.getElementById('cs-perda'); return !!c && c.value === '20' && !!document.getElementById('custo-previsto') && !document.getElementById('lista-texto'); }));
  aceitar = true;
  await clica(page, '#custo-previsto [data-action="lista-compras"]');
  await page.waitForFunction(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Lista de compras'; }, null, { timeout: 10000 });
  ok('aceitar a pergunta: a lista abre (a pergunta foi feita uma vez por clique)', dialogos.length === 2, dialogos.join('|'));
  aceitar = false;
  await fechaModal(page);

  // ----- B8: "Atualizar preços" sem salvar conta como alteração; a lista pergunta; a linha a conferir mostra "—" -----
  await abreCusto(page, 'pf');
  ok('B8: o custo de pf oferece "Atualizar preços" (o preço guardado do MDF é antigo)', (await page.$('#custo-form [data-action="custo-precos"]')) !== null);
  await clica(page, '#custo-form [data-action="custo-precos"]');
  await sleep(300);
  dialogos.length = 0; aceitar = false;
  await clica(page, '#custo-previsto [data-action="lista-compras"]');
  await sleep(600);
  ok('B8: "Atualizar preços" sem salvar: abrir a lista pergunta (recusar mantém o custo e a lista não abre)', dialogos.length === 1 && dialogos[0] === 'O que você mudou no custo e não salvou será perdido. Abrir a lista?' && !!(await page.$('#custo-form')) && !(await page.$('#lista-texto')), dialogos.join('|'));
  aceitar = true; dialogos.length = 0;
  await clica(page, '#custo-previsto [data-action="lista-compras"]');
  await page.waitForFunction(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Lista de compras'; }, null, { timeout: 10000 }).catch(() => null);
  aceitar = false;
  await alternaPrecos(page);
  await esperaPrecos(page, true);
  const b8 = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#modal tbody tr')].find((x) => /Fita de borda em rolo/.test(x.textContent));
    const t = document.querySelector('#modal').textContent.replace(/\s+/g, ' ');
    return { total: tr && tr.querySelector('td.l-tot') ? tr.querySelector('td.l-tot').textContent.trim() : null, incompleto: /Total: R\$ [\d.]+,\d\d \(incompleto: 1 com unidade a conferir\)/.test(t) };
  });
  ok('B8: a linha a conferir mostra "—" no total e o total diz "incompleto"', b8.total === '—' && b8.incompleto, JSON.stringify(b8));
  await fechaModal(page);

  // ----- texto editado à mão: trocar agrupamento, preços ou trecho pergunta; recusar mantém o texto e a escolha -----
  await abreLista(page, 'pa');
  const EDITADO = 'Meu pedido à mão';
  await page.fill('#lista-texto', EDITADO);
  dialogos.length = 0; aceitar = false;
  await page.selectOption('#lista-modo', 'tipo');
  await sleep(300);
  ok('texto editado: trocar o agrupamento pergunta', dialogos.length === 1 && dialogos[0] === 'O texto que você editou será refeito. Continuar?', dialogos.join('|'));
  ok('texto editado: recusar volta o agrupamento e mantém o texto', (await page.inputValue('#lista-modo')) === 'fornecedor' && (await page.inputValue('#lista-texto')) === EDITADO, await page.inputValue('#lista-modo'));
  await alternaPrecos(page);
  await sleep(300);
  ok('texto editado: marcar preços pergunta; recusar deixa a caixa desmarcada e o texto', dialogos.length === 2 && (await comPrecos(page)) === false && (await page.inputValue('#lista-texto')) === EDITADO, dialogos.length + ' perguntas');
  await page.selectOption('#lista-grupo', '0');
  await sleep(300);
  ok('texto editado: trocar o trecho pergunta; recusar volta a Tudo e mantém o texto', dialogos.length === 3 && (await page.inputValue('#lista-grupo')) === '' && (await page.inputValue('#lista-texto')) === EDITADO, dialogos.length + ' perguntas');
  aceitar = true;
  await page.selectOption('#lista-grupo', '0');
  await page.waitForFunction(() => !/MADEIREIRA X/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 }).catch(() => null);
  ok('texto editado: aceitar refaz o texto com o trecho escolhido', /FERRAGENS SUL/i.test(await page.inputValue('#lista-texto')) && dialogos.length === 4, dialogos.length + ' perguntas');
  await page.selectOption('#lista-grupo', '');
  await page.waitForFunction(() => /MADEIREIRA X/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 }).catch(() => null);
  ok('texto sem edição: trocar o trecho de volta não pergunta', dialogos.length === 4);
  aceitar = false;
  await fechaModal(page);

  // ----- B4: trocar o agrupamento com texto editado: uma pergunta, o seletor vai para tipo e o texto é refeito -----
  await abreLista(page, 'pa');
  await page.fill('#lista-texto', 'Texto B4');
  dialogos.length = 0; aceitar = true;
  await page.selectOption('#lista-modo', 'tipo');
  await page.waitForFunction(() => /CHAPAS E MADEIRAS/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 }).catch(() => null);
  aceitar = false;
  ok('B4: trocar o agrupamento com texto editado pergunta uma vez, seleciona tipo e refaz o texto', dialogos.length === 1 && dialogos[0] === 'O texto que você editou será refeito. Continuar?' && (await page.inputValue('#lista-modo')) === 'tipo' && /CHAPAS E MADEIRAS/.test(await page.inputValue('#lista-texto')), dialogos.join('|') + ' · modo ' + (await page.inputValue('#lista-modo')));
  await fechaModal(page);

  // ----- render com a janela aberta não fecha a lista -----
  await abreLista(page, 'pa');
  // a aba já ativa refaz a tela (setTab chama render): a janela da lista não pode fechar
  await clica(page, '#tab-projetos');
  await sleep(400);
  ok('render com a janela aberta: a lista continua aberta', (await tituloModal(page)) === 'Lista de compras');
  await fechaModal(page);

  // ----- tema escuro: a folha sai em preto no branco (pré-condição: o tema escuro está ativo na tela) -----
  const escuroCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  const pe = await escuroCtx.newPage();
  pe.on('dialog', (d) => d.dismiss());
  await pe.goto(URL_LOCAL);
  await pe.waitForSelector('#tab-projetos', { timeout: 15000 });
  await clica(pe, '#tab-projetos');
  await pe.waitForSelector('[data-action="lista-compras"][data-id="pa"]', { state: 'attached', timeout: 15000 });
  await abreLista(pe, 'pa');
  await pe.evaluate(() => { window.print = () => {}; });
  const fundoEscuro = await pe.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok('tema escuro ativo na tela (pré-condição)', fundoEscuro !== 'rgb(255, 255, 255)', fundoEscuro);
  await clica(pe, '[data-action="lista-imprimir"]');
  await pe.emulateMedia({ media: 'print' });
  const cores = await pe.evaluate(() => { const f = document.getElementById('folha-lista'); if (!f) return null; return [f, f.querySelector('h1'), f.querySelector('th'), f.querySelector('td'), f.querySelector('p')].filter(Boolean).map((e) => ({ cor: getComputedStyle(e).color, fundo: getComputedStyle(e).backgroundColor })); });
  ok('tema escuro: a folha impressa tem texto preto e fundo branco (ou transparente sobre a folha)', !!cores && cores.every((c) => c.cor === 'rgb(0, 0, 0)' && (c.fundo === 'rgb(255, 255, 255)' || c.fundo === 'rgba(0, 0, 0, 0)')), JSON.stringify(cores));
  await pe.emulateMedia({ media: 'screen' });
  await fechaModal(pe);
  await escuroCtx.close();

  // ----- folha com 80 linhas (projeto pg): duas páginas ou mais, nenhuma em branco (page.pdf; pdfinfo e pdftotext) -----
  await abreLista(page, 'pg');
  const linhas80 = await page.evaluate(() => document.querySelectorAll('#modal tbody tr').length);
  ok('projeto de 80 linhas: a janela mostra as 80 linhas', linhas80 === 80, linhas80);
  await clica(page, '[data-action="lista-imprimir"]');
  const arqPdf = path.join(novaPasta('kl-lista-pdf-'), 'folha-80.pdf');
  await page.emulateMedia({ media: null }); // sem isto, o 'screen' de um cenário anterior faria o PDF sair com a tela, não com a folha
  await page.pdf({ path: arqPdf, format: 'A4' });
  await fechaModal(page);
  const paginasPdf = (fs.readFileSync(arqPdf).toString('latin1').match(/\/Type\s*\/Page(?!s)/g) || []).length;
  const info = spawnSync('pdfinfo', [arqPdf], { encoding: 'utf8' });
  const nPags = info.error ? paginasPdf : Number(((info.stdout || '').match(/^Pages:\s+(\d+)/m) || [])[1] || 0);
  ok('80 linhas: a folha ocupa duas páginas ou mais', nPags >= 2 && paginasPdf >= 2, 'páginas: ' + nPags + ' (/Type /Page: ' + paginasPdf + ')');
  if (info.error) console.log('NÃO EXECUTADO: pdfinfo ausente: a página em branco não foi conferida.');
  else {
    const brancas = [];
    for (let i = 1; i <= nPags; i++) { const t = spawnSync('pdftotext', ['-f', String(i), '-l', String(i), arqPdf, '-'], { encoding: 'utf8' }); if (!t.stdout || !t.stdout.trim()) brancas.push(i); }
    ok('80 linhas: nenhuma página em branco (pdftotext)', nPags >= 2 && brancas.length === 0, 'em branco: ' + brancas.join(', '));
    const todo = spawnSync('pdftotext', [arqPdf, '-'], { encoding: 'utf8' });
    ok('80 linhas: a última linha sai no PDF', /Ferragem de teste 80/.test(todo.stdout || ''), 'contagem: ' + ((todo.stdout || '').match(/Ferragem de teste/g) || []).length + ' · fim: ' + (todo.stdout || '').slice(-160));
    // B3: os 80 nomes distintos (Ferragem de teste 1 a 80) estão no texto do PDF; espaços quebrados contam como um
    const nomesPdf = new Set(((todo.stdout || '').replace(/\s+/g, ' ').match(/Ferragem de teste \d+/g)) || []);
    ok('80 linhas: 80 nomes distintos no texto do PDF (Set.size===80)', nomesPdf.size === 80, 'distintos: ' + nomesPdf.size);
  }

  // ----- 390 px: sem rolagem de página, com e sem preço -----
  const movel = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pm = await movel.newPage();
  const errosM = []; pm.on('pageerror', (e) => errosM.push(e.message));
  pm.on('dialog', (d) => d.dismiss());
  await pm.goto(URL_LOCAL);
  await pm.waitForSelector('#tab-projetos', { timeout: 15000 });
  await clica(pm, '#tab-projetos');
  await abreLista(pm, 'pa');
  ok('390 px: a janela cabe na largura (sem rolagem de lado)', await cabeNaTela(pm));
  await alternaPrecos(pm);
  await esperaPrecos(pm, true);
  ok('390 px, com preços: a janela ainda cabe (a tabela rola dentro dela)', await cabeNaTela(pm));
  const totalVisivel = await pm.evaluate(() => {
    const p = [...document.querySelectorAll('#modal .modal p')].filter((x) => /^Total: R\$/.test(x.textContent.trim())).pop();
    const w = document.querySelector('#modal .tbl-wrap');
    if (!p || !w) return null;
    const wr = w.getBoundingClientRect();
    const naTabela = [...document.querySelectorAll('#modal .lf-tv')].filter((e) => getComputedStyle(e).display !== 'none').every((e) => { const q = e.getBoundingClientRect(); return q.left >= wr.left - 0.5 && q.right <= wr.right + 0.5; });
    const r = p.getBoundingClientRect();
    return { texto: p.textContent.trim(), dentroDaTela: r.left >= 0 && r.right <= window.innerWidth, totaisNaTabela: naTabela };
  });
  ok('390 px, com preços: o Total geral cabe na tela, sem rolar de lado, e os totais de linha ficam na tabela', !!totalVisivel && totalVisivel.dentroDaTela && totalVisivel.totaisNaTabela, JSON.stringify(totalVisivel));
  // B5: em cada linha com preço, o total embaixo do preço (.lf-tv) aparece e a coluna de total some
  const estreita = await pm.evaluate(() => {
    const visivel = (e) => !!e && getComputedStyle(e).display !== 'none';
    const comPreco = [...document.querySelectorAll('#modal tbody tr')].filter((tr) => { const tv = tr.querySelector('.lf-tv'); return !!tv && /R\$/.test(tv.textContent); });
    return {
      linhas: comPreco.length,
      tvVisivel: comPreco.every((tr) => visivel(tr.querySelector('.lf-tv'))),
      totalOculto: [...document.querySelectorAll('#modal .l-tot')].every((e) => getComputedStyle(e).display === 'none'),
    };
  });
  ok('B5 390 px, com preços: em cada linha com preço, o .lf-tv aparece e a coluna de total some', estreita.linhas > 0 && estreita.tvVisivel && estreita.totalOculto, JSON.stringify(estreita));
  ok('390 px: sem erros de JavaScript', errosM.length === 0, errosM.join(' | '));
  await movel.close();

  // ----- B1: previsto novo com a janela aberta: o aviso aparece e nada muda sozinho; recusar mantém, aceitar traz o novo -----
  dialogos.length = 0; aceitar = false;
  await abreLista(page, 'pa');
  await page.fill('#lista-texto', 'Texto editado B1');
  const qtdDobradica = () => page.evaluate(() => { const tr = [...document.querySelectorAll('#modal tbody tr')].find((x) => /Dobradiça 35 mm/.test(x.textContent)); return tr ? tr.children[1].textContent.trim() : ''; });
  ok('B1: antes do previsto novo, a tabela tem 40 dobradiças', /^40\b/.test(await qtdDobradica()), await qtdDobradica());
  const fechaB1 = await fechaPrevisto(PORTA, {}, 'pa', rascunhoDob('pa', 50));
  ok('B1: o previsto novo fecha pela rota (200)', fechaB1.s === 200, fechaB1.t.slice(0, 200));
  const avisoB1 = await page.waitForSelector('#lista-novo', { timeout: 12000 }).then(() => true, () => false);
  ok('B1: #lista-novo aparece com a janela aberta', avisoB1 && /Há um previsto mais novo\./.test(await page.textContent('#lista-novo')));
  ok('B1: sem mexer, o texto editado e a tabela (40) ficam como estavam', (await page.inputValue('#lista-texto')) === 'Texto editado B1' && /^40\b/.test(await qtdDobradica()), await qtdDobradica());
  dialogos.length = 0; aceitar = false;
  await clica(page, '#lista-novo [data-action="lista-atualizar"]');
  await sleep(500);
  ok('B1: recusar mantém o texto, a tabela (40) e o aviso', dialogos.length === 1 && dialogos[0] === 'O texto que você editou será refeito. Continuar?' && (await page.inputValue('#lista-texto')) === 'Texto editado B1' && /^40\b/.test(await qtdDobradica()) && !!(await page.$('#lista-novo')), dialogos.join('|'));
  dialogos.length = 0; aceitar = true;
  await clica(page, '#lista-novo [data-action="lista-atualizar"]');
  await sleep(500);
  aceitar = false;
  const depoisB1 = await page.evaluate(() => ({ aviso: !!document.getElementById('lista-novo'), texto: document.getElementById('lista-texto').value }));
  ok('B1: aceitar mostra 50 na tabela e no texto, e tira o aviso', /^50\b/.test(await qtdDobradica()) && /- 50 [^:]*: Dobradiça 35 mm/.test(depoisB1.texto) && !depoisB1.aviso && dialogos.length === 1, JSON.stringify(depoisB1).slice(0, 200) + ' · ' + await qtdDobradica());
  await fechaModal(page);

  // ----- lista vazia que ganha material (pc): o previsto novo fecha pela rota, como no B1; o aviso aparece e "Atualizar lista" põe a linha -----
  await abreLista(page, 'pc');
  ok('lista vazia (pc): sem aviso de previsto novo antes de fechar', (await page.$('#lista-novo')) === null);
  const rascPc = copia(RASCUNHOS.pc);
  rascPc.itens.push({ desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 4 } });
  const fechaPc = await fechaPrevisto(PORTA, {}, 'pc', rascPc);
  ok('lista vazia: o previsto novo de pc fecha pela rota (200)', fechaPc.s === 200, fechaPc.t.slice(0, 200));
  const avisoPc = await page.waitForSelector('#lista-novo', { timeout: 12000 }).then(() => true, () => false);
  ok('lista vazia: #lista-novo aparece com a janela aberta', avisoPc);
  if (avisoPc) await clica(page, '#lista-novo [data-action="lista-atualizar"]');
  await page.waitForFunction(() => !document.getElementById('lista-novo'), null, { timeout: 10000 }).catch(() => null);
  const linhaPc = await page.evaluate(() => { const tr = [...document.querySelectorAll('#modal tbody tr')].find((x) => /Dobradiça 35 mm/.test(x.textContent)); return tr ? tr.children[1].textContent.trim() : null; });
  ok('lista vazia: "Atualizar lista" põe a linha (4 unidades) e tira o aviso', linhaPc === '4 unidades' && (await page.$('#lista-novo')) === null && (await page.$('#lista-modo')) !== null, 'linha: ' + linhaPc);
  await fechaModal(page);

  // ----- B (PR 6b): o projeto é excluído com a lista aberta: o cartão some, a janela não muda sozinha, e trocar o agrupamento ou imprimir avisa, sem folha -----
  await abreLista(page, 'pa');
  const antesB = await page.evaluate(() => ({ modo: document.getElementById('lista-modo').value, corpo: document.querySelector('#modal tbody').innerHTML }));
  const excluiu = await rede(PORTA, 'POST', '/api/op', { op: 'delete', coll: 'projetos', id: 'pa' }, { 'x-op': 'op' + crypto.randomBytes(12).toString('hex') });
  ok('B: o projeto pa é excluído pela API (200)', excluiu.s === 200, excluiu.t.slice(0, 200));
  const cartaoSumiu = await page.waitForSelector('[data-action="lista-compras"][data-id="pa"]', { state: 'detached', timeout: 15000 }).then(() => true, () => false);
  ok('B: a tela sincroniza e o cartão de pa some', cartaoSumiu);
  ok('B: a janela da lista continua aberta depois da exclusão', (await tituloModal(page)) === 'Lista de compras', await tituloModal(page));
  await page.selectOption('#lista-modo', 'tipo');
  await page.waitForFunction(() => /Este previsto não está mais disponível/.test((document.getElementById('toast') || {}).textContent || ''), null, { timeout: 10000 }).catch(() => null);
  await sleep(300);
  const depoisB = await page.evaluate(() => ({ modo: document.getElementById('lista-modo').value, corpo: document.querySelector('#modal tbody').innerHTML, toast: (document.getElementById('toast') || {}).textContent || '' }));
  ok('B: trocar o agrupamento volta ao valor anterior (fornecedor)', depoisB.modo === antesB.modo && depoisB.modo === 'fornecedor', depoisB.modo);
  ok('B: a tabela não muda com o previsto sumido', depoisB.corpo === antesB.corpo, depoisB.corpo.slice(0, 200));
  ok('B: aparece o toast "Este previsto não está mais disponível. Feche a janela e abra de novo."', /Este previsto não está mais disponível\. Feche a janela e abra de novo\./.test(depoisB.toast), depoisB.toast);
  const imprAntes = await page.evaluate(() => (window.__impr || []).length);
  const botaoImprimir = (await page.$('[data-action="lista-imprimir"]')) !== null;
  ok('B: o botão Imprimir continua na janela', botaoImprimir);
  if (botaoImprimir) await clica(page, '[data-action="lista-imprimir"]');
  await sleep(300);
  const imprDepois = await page.evaluate(() => ({ folha: !!document.getElementById('folha-lista'), n: (window.__impr || []).length }));
  ok('B: Imprimir com o previsto sumido não cria #folha-lista nem chama a impressão', !imprDepois.folha && imprDepois.n === imprAntes, JSON.stringify(imprDepois));

  ok('sem erros de JavaScript na tela (1280 px)', erros.length === 0, erros.join(' | '));
  await ctx.close();
}

// ---------- nuvem: um usuário do perfil Escritório (sem proj.custo) ----------
async function nuvem(browser) {
  const dados = novaPasta('kl-lista-nuvem-');
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify(dbJson()));
  const srv = sobe({
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(PORTA_NUVEM),
  });
  const base = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  await esperaSaude(PORTA_NUVEM, base, srv);
  const entra = async (usuario, senha) => {
    const r = await rede(PORTA_NUVEM, 'POST', '/api/login', { usuario, senha }, base);
    if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
    return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  };
  const adm = await entra('felipe', 'senha-forte-123');
  const cria = await rede(PORTA_NUVEM, 'POST', '/api/usuarios', { nome: 'Davi', usuario: 'davi', senha: 'davi-senha-boa-1' }, Object.assign({ cookie: adm }, base));
  const perfil = await rede(PORTA_NUVEM, 'PATCH', '/api/usuarios/davi', { perfil: 'escritorio' }, Object.assign({ cookie: adm }, base));
  ok('nuvem: usuário Davi criado no perfil Escritório', cria.s === 200 && perfil.s === 200, cria.t.slice(0, 120) + ' ' + perfil.t.slice(0, 120));

  // o navegador fala com http://gestao.teste.com.br/; cada pedido vai ao servidor com os cabeçalhos do proxy (https)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let cookie = '';
  await ctx.route('**/*', async (route) => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.hostname !== DOM) return route.abort();
    const h = Object.assign({}, base, cookie ? { cookie } : {});
    const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
    const x = await rede(PORTA_NUVEM, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
    const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
    const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
    await route.fulfill({ status: x.s || 502, headers: hh, body: Buffer.from(x.t, 'utf8') });
  });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.goto('http://' + DOM + '/');
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', 'davi'); await page.fill('#kl-s', 'davi-senha-boa-1');
  await page.click('#kl-login button[type=submit]');
  // a aba já existe atrás da janela de entrar: espera ela sair e os dados chegarem antes de clicar
  await page.waitForSelector('#kl-u', { state: 'detached', timeout: 15000 });
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await sleep(1500);
  await clica(page, '#tab-projetos');
  await page.waitForSelector('[data-action="lista-compras"][data-id="pa"]', { state: 'attached', timeout: 15000 });

  ok('nuvem (sem proj.custo): cartão com "Lista de compras"', (await page.$('[data-action="lista-compras"][data-id="pa"]')) !== null);
  ok('nuvem (sem proj.custo): cartão sem botão de custo', (await page.$('[data-action="custo"][data-id="pa"]')) === null);
  ok('nuvem: projeto sem previsto, sem o botão', (await page.$('[data-action="lista-compras"][data-id="pb"]')) === null);
  await abreLista(page, 'pa');
  const tN = await txtModal(page);
  ok('nuvem: sem caixa "Mostrar preços"', (await page.$('#lista-precos')) === null);
  ok('nuvem: a janela não tem R$, total nem "sem preço"', !/R\$/.test(tN) && !/Total/.test(tN) && !/sem preço/.test(tN), tN.slice(0, 300));
  ok('nuvem: o texto para mandar não tem R$', !/R\$/.test(await page.inputValue('#lista-texto')));
  ok('nuvem: a lista traz os itens, com as chapas', /MDF Branco TX/.test(tN) && /\d+ chapas/.test(tN), tN.slice(0, 300));
  await page.evaluate(() => { window.print = () => {}; });
  await clica(page, '[data-action="lista-imprimir"]');
  const folhaN = await page.evaluate(() => { const f = document.getElementById('folha-lista'); return f ? f.textContent : ''; });
  ok('nuvem: a folha impressa também não tem R$', folhaN.length > 100 && !/R\$/.test(folhaN), folhaN.slice(0, 120));
  await fechaModal(page);
  await abreLista(page, 'pe');
  ok('nuvem: sem aviso de custo mudado (o cadastro sem custo não sai)', !/O custo mudou/.test(await txtModal(page)));
  await fechaModal(page);
  // ----- B2: o admin fecha um previsto novo pela API com a lista do Davi aberta (Davi não tem proj.custo) -----
  await abreLista(page, 'pa');
  const fechaB2 = await fechaPrevisto(PORTA_NUVEM, Object.assign({ cookie: adm }, base), 'pa', rascunhoDob('pa', 50));
  ok('B2: o admin fecha o previsto novo pela rota (200)', fechaB2.s === 200, fechaB2.t.slice(0, 200));
  const avisoB2 = await page.waitForSelector('#lista-novo', { timeout: 12000 }).then(() => true, () => false);
  ok('B2: #lista-novo aparece para o Davi', avisoB2);
  await page.selectOption('#lista-grupo', '0');
  await page.waitForFunction(() => !/MADEIREIRA X/.test(document.getElementById('lista-texto').value), null, { timeout: 10000 }).catch(() => null);
  const trechoB2 = await page.inputValue('#lista-texto');
  const linkB2 = decodeURIComponent(String(await page.getAttribute('#lista-wa', 'href')).slice('https://wa.me/?text='.length));
  ok('B2: trocar o trecho muda o texto e o link para só esse grupo, do previsto antigo (40)', /FERRAGENS SUL/i.test(trechoB2) && !/MADEIREIRA X/.test(trechoB2) && /- 40 [^:]*: Dobradiça 35 mm/.test(trechoB2) && linkB2 === trechoB2, trechoB2.slice(0, 200));
  ok('B2: sem R$ no texto nem no link decodificado (trecho)', !/R\$/.test(trechoB2) && !/R\$/.test(linkB2));
  await clica(page, '#lista-novo [data-action="lista-atualizar"]');
  await page.waitForFunction(() => !document.getElementById('lista-novo'), null, { timeout: 10000 }).catch(() => null);
  const tudoB2 = await page.inputValue('#lista-texto');
  const linkB2b = decodeURIComponent(String(await page.getAttribute('#lista-wa', 'href')).slice('https://wa.me/?text='.length));
  ok('B2: "Atualizar lista" traz a quantidade nova (50), o texto Tudo e tira o aviso', /- 50 [^:]*: Dobradiça 35 mm/.test(tudoB2) && /MADEIREIRA X/.test(tudoB2) && !(await page.$('#lista-novo')) && linkB2b === tudoB2, tudoB2.slice(0, 200));
  ok('B2: sem R$ no texto nem no link depois de atualizar', !/R\$/.test(tudoB2) && !/R\$/.test(linkB2b));
  await fechaModal(page);
  ok('nuvem: sem erros de JavaScript', erros.length === 0, erros.join(' | '));
  await ctx.close();
}

// ---------- execução ----------
(async () => {
  let browser = null;
  const fim = async (codigo) => {
    try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
    for (const p of procs) { try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
    setTimeout(() => {
      for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa */ } }
      process.exit(codigo);
    }, 400);
  };
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); process.exitCode = 0; return fim(0); }
  try {
    await computador(browser);
    await nuvem(browser);
  } catch (e) {
    falhas++;
    console.log('FALHOU (execução) → ' + String((e && e.stack) || e).slice(0, 600));
  }
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Lista de compras (tela): tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})();
