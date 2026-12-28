// Tela de abertura (esquadro, lápis, nome e a logo da Axiordos) num Chromium sem janela (Playwright).
// No computador: a abertura aparece ao carregar, sem ser lida por leitor de tela, e sai sozinha quando a tela tem o que
// mostrar, depois de no mínimo 1,5 s; com movimento reduzido nada se mexe; se a tela travar, sai em 8 s; 390 px sem
// rolagem de lado. Na nuvem sem sessão: a janela "Entrar" não fica escondida atrás da abertura.
// Onde houver a logo padrão (Marceneiro.App): o menu mostra a logo padrão sem logo da empresa e a da empresa quando houver.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Prints: KL_PRINTS=<pasta> node tools/teste-abertura-tela.js   Vídeo: KL_VIDEO=<pasta> (grava a abertura no computador e no celular)
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PRINTS = process.env.KL_PRINTS || '';
const VIDEO = process.env.KL_VIDEO || '';
const TEM_LOGO_PADRAO = require('../servidor/tela').ler(path.join(RAIZ, 'web/index.html')).includes('LOGO_PADRAO');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
let browser = null;
const foto = (page, nome) => (PRINTS ? page.screenshot({ path: path.join(PRINTS, nome) }) : null);

function liga(env) {
  const p = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
  let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  procs.push(p); p.log = () => log;
  return p;
}
function status(porta, p) {
  return new Promise((r) => { const q = http.get({ host: '127.0.0.1', port: porta, path: p, headers: { host: 'localhost' } }, (rs) => { rs.resume(); r(rs.statusCode); }); q.on('error', () => r(0)); });
}
async function espera(porta, p) { let s = 0; for (let i = 0; i < 80 && s !== 200; i++) { await sleep(150); s = await status(porta, p); } return s === 200; }
async function fim(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  setTimeout(() => process.exit(codigo), 400);
}
// quando a abertura começa a sair (ganha a classe "out": some e deixa de pegar cliques)
async function inicioSaida(page, limite) { try { await page.waitForSelector('#splash.out', { state: 'attached', timeout: limite }); return true; } catch (e) { return false; } }
// quanto tempo até a abertura sair da página (é retirada 0,6 s depois de começar a sair)
async function saida(page, limite) {
  const t0 = Date.now();
  try { await page.waitForSelector('#splash', { state: 'detached', timeout: limite }); } catch (e) { return -1; }
  return Date.now() - t0;
}

async function computador() {
  const PORTA = 19400 + Math.floor(Math.random() * 50);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-abertura-'));
  fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
  const srv = liga({ KLISTOCCH_DADOS: DADOS });
  if (!(await espera(PORTA, '/api/ping'))) throw new Error('servidor não ligou: ' + srv.log());
  const URL = 'http://127.0.0.1:' + PORTA + '/';

  // 1) abertura normal
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 860 } }, VIDEO ? { recordVideo: { dir: VIDEO, size: { width: 1280, height: 860 } } } : {}));
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  const t0 = Date.now();
  await page.goto(URL, { waitUntil: 'commit' });
  await page.waitForSelector('#splash', { timeout: 5000 });
  const c = await page.evaluate(() => {
    const s = document.querySelector('#splash');
    return { oculto: s.getAttribute('aria-hidden'), nome: s.querySelector('.sp-n').textContent, sub: s.querySelector('.sp-s').textContent,
      axi: !!s.querySelector('.sp-a svg.axi'), assin: s.querySelector('.sp-a').textContent.replace(/\s+/g, ' ').trim(), cobre: getComputedStyle(s).position === 'fixed' && s.getBoundingClientRect().width >= innerWidth };
  });
  ok('a abertura cobre a tela ao carregar e fica fora do leitor de tela', c.oculto === 'true' && c.cobre, JSON.stringify(c));
  ok('nome, subtítulo, "Desenvolvido por", logo da Axiordos e "Sistemas de Gestão"', /^(Marceneiro\.App|Klistocch)$/.test(c.nome) && c.sub.length > 0 && c.axi && c.assin === 'Desenvolvido por Sistemas de Gestão', JSON.stringify(c));
  await sleep(450); await foto(page, 'abertura-meio.png');
  await sleep(900); await foto(page, 'abertura-computador.png');
  const saiu = await inicioSaida(page, 10000); const total = saiu ? Date.now() - t0 : -1;
  ok('sai sozinha quando a tela carrega, depois de no mínimo 1,5 s', total >= 1500 && total < 3500, total + ' ms');
  await saida(page, 3000);
  ok('depois dela a tela do sistema está à mostra', await page.evaluate(() => !!document.querySelector('#content') && !document.querySelector('#content .loading')));
  if (TEM_LOGO_PADRAO) {
    const l = await page.evaluate(() => { const a = document.querySelector('#marca-logo'); return { pad: !!a.querySelector('.logo-pad svg'), txt: a.textContent, img: !!a.querySelector('img') }; });
    ok('sem logo da empresa, o menu mostra a logo padrão do Marceneiro.App', l.pad && l.txt === 'Marceneiro.App' && !l.img, JSON.stringify(l));
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    // caminho real: a marca vem do servidor (aqui respondida pelo teste) e fica guardada neste navegador
    await page.evaluate((src) => { localStorage.setItem('kl_marca', JSON.stringify({ nome: 'Marcenaria Exemplo', site: '', rodape: '', logo: src })); }, PNG);
    await page.route('**/api/marca*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ nome: 'Marcenaria Exemplo', site: '', rodape: '', logo: PNG }) }));
    await page.reload(); await saida(page, 10000);
    const l3 = await page.evaluate(() => { const a = document.querySelector('#marca-logo'); return { pad: !!a.querySelector('.logo-pad'), img: (a.querySelector('img') || {}).alt || '' }; });
    ok('com a logo da empresa, ela toma o lugar da logo padrão', !l3.pad && l3.img === 'Marcenaria Exemplo', JSON.stringify(l3));
    await page.unroute('**/api/marca*');
    await page.evaluate(() => localStorage.removeItem('kl_marca'));
  }
  if (!TEM_LOGO_PADRAO) ok('menu lateral com a logo própria da empresa (sem a logo padrão)', await page.evaluate(() => !!document.querySelector('.side .logo img') && !document.querySelector('.logo-pad')));
  ok('sem erro de script', erros.length === 0, erros.join(' | '));
  await page.close(); await ctx.close();

  // 2) movimento reduzido: nada se mexe e sai mais cedo
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  const p2 = await ctx2.newPage();
  const t1 = Date.now();
  await p2.goto(URL, { waitUntil: 'commit' }); await p2.waitForSelector('#splash');
  const anim = await p2.evaluate(() => [...document.querySelectorAll('#splash *')].map((e) => getComputedStyle(e).animationName).filter((n) => n && n !== 'none'));
  ok('movimento reduzido: nenhuma animação na abertura', anim.length === 0, anim.join(','));
  const vis = await p2.evaluate(() => ({ linha: getComputedStyle(document.querySelector('#splash .sp-linha')).transform, nome: getComputedStyle(document.querySelector('#splash .sp-n')).opacity }));
  ok('movimento reduzido: aparece já no quadro final (linha riscada, nome à mostra)', vis.nome === '1' && !/matrix\(0,/.test(vis.linha), JSON.stringify(vis));
  await foto(p2, 'abertura-movimento-reduzido.png');
  await inicioSaida(p2, 10000); const dt = Date.now() - t1;
  ok('movimento reduzido: sai sem esperar a animação (entre 0,6 e 1,5 s)', dt >= 600 && dt < 1500, dt + ' ms');
  await saida(p2, 3000);
  await ctx2.close();

  // 3) tela travada (a tela nunca chega a pedir a saída): sai sozinha em 8 s
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx3.addInitScript(() => { Object.defineProperty(window, '__splashOut', { configurable: true, get() { return function () { }; }, set() { } }); });
  const p3 = await ctx3.newPage();
  const t2 = Date.now();
  await p3.goto(URL, { waitUntil: 'commit' }); await p3.waitForSelector('#splash');
  await sleep(3000);
  ok('tela travada: a abertura ainda está lá aos 3 s', await p3.evaluate(() => !!document.querySelector('#splash')));
  const ms3 = await saida(p3, 9000);
  ok('tela travada: sai sozinha por volta de 8 s', ms3 >= 0 && Date.now() - t2 >= 7900 && Date.now() - t2 < 10500, (Date.now() - t2) + ' ms');
  await ctx3.close();

  // 4) celular 390 px
  const ctx4 = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, VIDEO ? { recordVideo: { dir: VIDEO, size: { width: 390, height: 844 } } } : {}));
  const p4 = await ctx4.newPage();
  await p4.goto(URL, { waitUntil: 'commit' }); await p4.waitForSelector('#splash');
  await sleep(1300);
  const w = await p4.evaluate(() => { const r = document.querySelector('#splash .sp-in').getBoundingClientRect(); return { doc: document.documentElement.scrollWidth, vw: innerWidth, l: r.left, r: r.right }; });
  ok('390 px: a abertura cabe sem rolagem de lado', w.doc <= w.vw && w.l >= 0 && w.r <= w.vw, JSON.stringify(w));
  await foto(p4, 'abertura-celular.png');
  await saida(p4, 10000); await sleep(400);
  await foto(p4, 'depois-celular.png');
  await ctx4.close();
}

async function nuvemSemSessao() {
  const porta = 19500 + Math.floor(Math.random() * 40);
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-abertura-nuvem-'));
  liga({ KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: 'localhost', KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: dados + '-bk', KLISTOCCH_PORTA: String(porta) });
  if (!(await espera(porta, '/api/saude'))) throw new Error('servidor da nuvem não ligou');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto('http://localhost:' + porta + '/');
  await page.waitForSelector('#kl-login', { timeout: 15000 });
  await sleep(700);
  const r = await page.evaluate(() => { const s = document.querySelector('#splash'); const b = document.querySelector('#kl-login button[type=submit], #kl-login button'); const rc = b.getBoundingClientRect(); const topo = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2); return { splash: !!s, out: s ? s.classList.contains('out') : true, botaoNoTopo: !!(topo && b.contains(topo)) }; });
  ok('nuvem sem sessão: a janela "Entrar" fica à frente, a abertura sai na hora', (!r.splash || r.out) && r.botaoNoTopo, JSON.stringify(r));
  await ctx.close();
}

(async () => {
  try {
    browser = await playwright.chromium.launch();
    await computador();
    await nuvemSemSessao();
  } catch (e) { falhas++; console.log('FALHOU: ' + (e && e.stack || e)); }
  console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo.');
  fim(falhas ? 1 : 0);
})();
