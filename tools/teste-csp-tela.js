// Política de conteúdo (CSP) na tela de verdade: liga o servidor (modo nuvem, localhost) e usa a tela no navegador.
//  - entra com usuário e senha; a tela abre sem violação de CSP e sem erro de página;
//  - passa por todas as abas do menu;
//  - abre "Novo cliente", escolhe uma foto por input file (pré-visualização blob:) e volta;
//  - injeta <img onerror=...> e um <script> com texto: o código não roda (window.__furo continua indefinido) e a violação é registrada;
//  - em 390 px de largura (celular), a tela abre sem violação.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-csp-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const esp = (ms) => new Promise((r) => setTimeout(r, ms));
const SENHA = 'senha-forte-123';
// um PNG de 1 x 1 pixel, só para o input de arquivo ter o que escolher
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function saude(porta) {
  return new Promise((r) => {
    const q = http.get({ host: '127.0.0.1', port: porta, path: '/api/saude', headers: { host: 'localhost' } }, (res) => { res.resume(); r(res.statusCode); });
    q.on('error', () => r(0));
  });
}

// prepara a página: ouve as violações de CSP desde antes da tela carregar, e os erros de página
async function preparar(ctx) {
  const page = await ctx.newPage();
  const erros = [], violacoes = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  // a função fica ligada à página e sobrevive às recargas (entrar recarrega a tela)
  await page.exposeFunction('cspViolou', (d) => violacoes.push(d));
  await ctx.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      if (window.cspViolou) window.cspViolou(e.violatedDirective + ' ' + e.blockedURI + ' ' + e.sample);
    });
  });
  return { page, erros, violacoes };
}

async function entrar(page, URL) {
  await page.goto(URL);
  await page.waitForSelector('#kl-login', { timeout: 15000 });
  await page.waitForLoadState('networkidle');
  for (let i = 0; i < 3; i++) {
    await page.fill('#kl-u', 'felipe'); await page.fill('#kl-s', SENHA); await esp(400);
    if (await page.$eval('#kl-s', (c) => c.value) === SENHA) break;
  }
  await page.focus('#kl-s');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#kl-login', { state: 'detached', timeout: 15000 });
  await page.waitForSelector('[data-action="tab"][data-tab="config"]', { timeout: 15000 });
  await esp(500);
}

(async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-csptela-'));
  const porta = 19990 + Math.floor(Math.random() * 40);
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
    env: Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: 'localhost', KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres',
      KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: SENHA,
      KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: dados + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1',
      KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_PORTA: String(porta),
    }),
  });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  const browser = await playwright.chromium.launch();
  try {
    let no = 0; for (let i = 0; i < 100 && no !== 200; i++) { await esp(100); no = await saude(porta); }
    if (no !== 200) throw new Error('o servidor não ligou: ' + log);
    const URL = 'http://localhost:' + porta + '/';

    // ---------- computador (1280 px) ----------
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const { page, erros, violacoes } = await preparar(ctx);
    await entrar(page, URL);
    ok('a tela abre depois de entrar', await page.$('[data-action="tab"][data-tab="config"]') !== null);

    const abas = await page.$$eval('[data-action="tab"][data-tab]', (els) => [...new Set(els.map((e) => e.dataset.tab))]);
    ok('o menu tem abas para percorrer', abas.length >= 5, abas.join(','));
    for (const aba of abas) {
      const antes = violacoes.length;
      await page.$eval('[data-action="tab"][data-tab="' + aba + '"]', (b) => b.click());
      await esp(400);
      ok('aba ' + aba + ' sem violação de CSP', violacoes.length === antes, violacoes.slice(antes).join(' | '));
    }

    // cliente novo: abre o cadastro e fecha
    await page.$eval('[data-action="tab"][data-tab="clientes"]', (b) => b.click());
    await esp(300);
    await page.locator('[data-action="novo-cliente"]:visible').first().click();
    await page.waitForSelector('#modal form[data-form="cliente"]', { timeout: 10000 });
    ok('cliente novo abre sem violação', violacoes.length === 0, violacoes.join(' | '));
    await page.$eval('#modal [data-action="close-modal"]', (b) => b.click());
    await esp(300);

    // foto por input file: o mesmo campo da janela de concluir projeto (#f-fotos e #prev), montado na janela aberta
    await page.evaluate(() => {
      document.getElementById('modal').innerHTML = '<div class="modal-wrap"><div class="modal" role="dialog" aria-modal="true">' +
        '<h2>Teste de foto</h2><input id="f-fotos" type="file" accept="image/*" multiple><div class="prev" id="prev"></div>' +
        '<div class="actions"><button type="button" class="btn" data-action="close-modal">Cancelar</button></div></div></div>';
    });
    await page.setInputFiles('#f-fotos', [{ name: 'foto.png', mimeType: 'image/png', buffer: PNG }]);
    await page.waitForSelector('#prev img[src^="blob:"]', { timeout: 10000 }).catch(() => null);
    ok('pré-visualização da foto (blob:) aparece', (await page.$$('#prev img[src^="blob:"]')).length >= 1);
    ok('escolher a foto não gera violação de CSP', violacoes.length === 0, violacoes.join(' | '));
    await page.$eval('#modal [data-action="close-modal"]', (b) => b.click());
    await esp(300);
    ok('volta à tela sem violação de CSP', violacoes.length === 0, violacoes.join(' | '));
    ok('sem erro de página (computador)', erros.length === 0, erros.join(' | '));

    // injeção: o código do texto malicioso não pode rodar; a violação tem de ser registrada
    const antesInj = violacoes.length;
    await page.evaluate(() => {
      const d = document.createElement('div');
      d.innerHTML = '<img src=x onerror="window.__furo=1">';
      document.body.appendChild(d);
      const s = document.createElement('script');
      s.textContent = 'window.__furo=2';
      document.body.appendChild(s);
    });
    await esp(500);
    const furo = await page.evaluate(() => window.__furo);
    ok('texto malicioso não roda (window.__furo continua indefinido)', furo === undefined, furo);
    ok('a violação do texto malicioso foi registrada', violacoes.length > antesInj, 'nenhuma violação registrada: a sonda pode não estar ouvindo');
    await ctx.close();

    // ---------- celular (390 px) ----------
    const cel = await browser.newContext({ viewport: { width: 390, height: 740 }, isMobile: true, hasTouch: true });
    const pc = await preparar(cel);
    await entrar(pc.page, URL);
    await pc.page.$eval('[data-action="tab"][data-tab="clientes"]', (b) => b.click());
    await esp(400);
    ok('celular (390 px) abre sem violação de CSP', pc.violacoes.length === 0, pc.violacoes.join(' | '));
    ok('sem erro de página (celular)', pc.erros.length === 0, pc.erros.join(' | '));
    await cel.close();
  } finally {
    await browser.close();
    proc.kill('SIGTERM');
    await esp(300);
    fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(dados + '-bk', { recursive: true, force: true });
  }
  console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo.');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU: ' + (e && e.stack || e)); process.exit(1); });
