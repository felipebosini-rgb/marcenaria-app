// Botão de olho nos campos de senha: a pessoa escolhe ver o que digitou.
// Liga o servidor de verdade no modo nuvem (endereço localhost, sem https) e usa a tela real no navegador:
//  - janela "Entrar": o olho alterna o campo entre oculto e visível (type, aria-pressed, rótulo), não envia o formulário,
//    não tira o foco do campo (no computador; no celular o Playwright não reproduz o teclado), e o login funciona com a
//    senha visível, que volta a ficar oculta no envio;
//  - Configurações: "Senha inicial", "Senha atual", "Senha nova" e "Senha do certificado" têm o olho;
//  - celular (320 e 375 px): nada passa da largura, campo com 16 px e botão com pelo menos 44 px de largura.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-ver-senha-tela.js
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
const CAMPOS = ['ac-s', 'ac-atual', 'ac-nova', 'c-senha'];

function saude(porta) {
  return new Promise((r) => {
    const q = http.get({ host: '127.0.0.1', port: porta, path: '/api/saude', headers: { host: 'localhost' } }, (res) => { res.resume(); r(res.statusCode); });
    q.on('error', () => r(0));
  });
}

// o que passa da largura da tela, campo com letra < 16 px e botão de olho estreito
function conferir() {
  const W = document.documentElement.clientWidth, R = [];
  for (const el of document.querySelectorAll('body *')) {
    const rc = el.getBoundingClientRect();
    if (!rc.width || rc.right <= W + 1) continue;
    let a = el.parentElement, preso = false;
    while (a && a !== document.body) { if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX)) { preso = true; break; } a = a.parentElement; }
    if (!preso) R.push('largo: ' + el.tagName + (el.id ? '#' + el.id : ''));
  }
  for (const c of document.querySelectorAll('input[type=password],input[type=text]')) if (c.offsetParent && parseFloat(getComputedStyle(c).fontSize) < 16) R.push('letra: #' + c.id);
  for (const b of document.querySelectorAll('[aria-controls][aria-pressed]')) {
    if (!b.offsetParent) continue;
    const rb = b.getBoundingClientRect(), ri = document.getElementById(b.getAttribute('aria-controls')).getBoundingClientRect();
    if (rb.width < 44) R.push('olho estreito: ' + b.getAttribute('aria-controls'));
    if (rb.right > ri.right + 1 || rb.left < ri.left) R.push('olho fora do campo: ' + b.getAttribute('aria-controls'));
  }
  return R.slice(0, 8);
}

(async () => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-versenha-'));
  const porta = 19950 + Math.floor(Math.random() * 40);
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], {
    env: Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: 'localhost', KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres',
      KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: SENHA,
      KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: dados + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_PORTA: String(porta),
    }),
  });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  const browser = await playwright.chromium.launch();
  try {
    let no = 0; for (let i = 0; i < 100 && no !== 200; i++) { await esp(100); no = await saude(porta); }
    if (no !== 200) throw new Error('o servidor não ligou: ' + log);
    const URL = 'http://localhost:' + porta + '/';

    for (const largura of [320, 375, 1280]) {
      const cel = largura < 900;
      const ctx = await browser.newContext(cel ? { viewport: { width: largura, height: 740 }, isMobile: true, hasTouch: true } : { viewport: { width: largura, height: 900 } });
      const page = await ctx.newPage();
      const erros = []; page.on('pageerror', (e) => erros.push(e.message));
      page.on('dialog', (d) => d.dismiss());
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await page.goto(URL);
      await page.waitForSelector('#kl-login', { timeout: 15000 });
      // logo na primeira visita a janela pode ser montada de novo (já era assim antes do olho): digita e confere, até 3 vezes
      await page.waitForLoadState('networkidle');
      for (let i = 0; i < 3; i++) {
        await page.fill('#kl-u', 'felipe'); await page.fill('#kl-s', SENHA); await esp(400);
        if (await page.$eval('#kl-s', (c) => c.value) === SENHA) break;
      }
      const n = largura + ' px';

      // ---------- janela Entrar ----------
      const antes = await page.$eval('#kl-ver', (b) => ({ t: document.getElementById('kl-s').type, p: b.getAttribute('aria-pressed'), l: b.getAttribute('aria-label'), tipo: b.type }));
      ok(n + ' entrar: começa oculta, botão "Mostrar senha" (type=button)', antes.t === 'password' && antes.p === 'false' && antes.l === 'Mostrar senha' && antes.tipo === 'button', JSON.stringify(antes));
      await page.focus('#kl-s');
      if (cel) await page.tap('#kl-ver'); else await page.click('#kl-ver');
      const depois = await page.$eval('#kl-ver', (b) => ({ t: document.getElementById('kl-s').type, p: b.getAttribute('aria-pressed'), l: b.getAttribute('aria-label'), v: document.getElementById('kl-s').value, foco: document.activeElement && document.activeElement.id, aberto: !!document.getElementById('kl-login') }));
      ok(n + ' entrar: o olho mostra a senha e muda o rótulo para "Ocultar senha"', depois.t === 'text' && depois.p === 'true' && depois.l === 'Ocultar senha' && depois.v === SENHA, JSON.stringify(depois));
      ok(n + ' entrar: o olho não envia o formulário nem tira o foco do campo', depois.aberto && depois.foco === 'kl-s', JSON.stringify(depois));
      const r1 = await page.evaluate(conferir);
      ok(n + ' entrar: nada passa da largura, 16 px, olho com 44 px dentro do campo', !cel || r1.length === 0, r1.join('; '));
      // entrar recarrega a página; depois dela, a janela não volta e a sessão vale
      let tipoNoEnvio = null;
      await page.route('**/api/login', async (r) => { tipoNoEnvio = await page.$eval('#kl-s', (c) => c.type).catch(() => 'sem campo'); await r.continue(); });
      const recarga = page.waitForEvent('load', { timeout: 15000 }).catch(() => null);
      await page.keyboard.press('Enter');
      await recarga;
      await page.waitForLoadState('networkidle'); await esp(500);
      const entrou = await page.evaluate(() => !document.getElementById('kl-login') && !!document.querySelector('[data-action="tab"][data-tab="config"]'));
      ok(n + ' entrar: o login funciona com a senha visível', entrou);
      ok(n + ' entrar: ao enviar, o campo volta a ficar oculto', tipoNoEnvio === 'password', tipoNoEnvio);
      await page.unroute('**/api/login');

      // ---------- Configurações ----------
      await page.waitForSelector('[data-action="tab"][data-tab="config"]', { timeout: 15000 });
      await page.$eval('[data-action="tab"][data-tab="config"]', (b) => b.click());
      await page.waitForSelector('#ac-atual', { timeout: 15000 });
      await page.waitForSelector('#c-senha', { timeout: 15000 });
      for (const id of CAMPOS) {
        const b = '[data-action="ver-senha"][aria-controls="' + id + '"]';
        const tem = await page.$(b);
        ok(n + ' config: #' + id + ' tem o olho', !!tem);
        if (!tem) continue;
        await page.fill('#' + id, 'abc12345678');
        await page.$eval(b, (x) => x.scrollIntoView({ block: 'center' }));
        await page.focus('#' + id);
        if (cel) await page.tap(b); else await page.click(b);
        const e1 = await page.$eval(b, (x, id) => ({ t: document.getElementById(id).type, p: x.getAttribute('aria-pressed'), l: x.getAttribute('aria-label'), foco: document.activeElement.id }), id);
        if (cel) await page.tap(b); else await page.click(b);
        const e2 = await page.$eval(b, (x, id) => ({ t: document.getElementById(id).type, p: x.getAttribute('aria-pressed'), l: x.getAttribute('aria-label') }), id);
        ok(n + ' config: #' + id + ' alterna mostrar/ocultar sem tirar o foco', e1.t === 'text' && e1.p === 'true' && e1.l === 'Ocultar senha' && e1.foco === id && e2.t === 'password' && e2.p === 'false' && e2.l === 'Mostrar senha', JSON.stringify([e1, e2]));
      }
      // enviar o formulário volta a ocultar (aqui a senha atual está errada: o servidor recusa, o campo continua na tela)
      const bn = '[data-action="ver-senha"][aria-controls="ac-nova"]';
      if (await page.$(bn)) {
        if (cel) await page.tap(bn); else await page.click(bn);
        await page.$eval('form[data-form="ac-senha"] button[type=submit]', (x) => x.click());
        await esp(300);
        const e3 = await page.$eval(bn, (x) => ({ t: document.getElementById('ac-nova').type, p: x.getAttribute('aria-pressed') }));
        ok(n + ' config: enviar o formulário volta a ocultar a senha', e3.t === 'password' && e3.p === 'false', JSON.stringify(e3));
      }
      // "Adicionar usuário" (sem nome: o servidor recusa) e "Guardar certificado" (sem nome: a tela avisa) também voltam a ocultar
      for (const [id, enviar] of [['ac-s', 'form[data-form="ac-novo"] button[type=submit]'], ['c-senha', '[data-action="cert-enviar"]']]) {
        const b = '[data-action="ver-senha"][aria-controls="' + id + '"]';
        if (!(await page.$(b))) continue;
        await page.$eval(b, (x) => x.scrollIntoView({ block: 'center' }));
        if (cel) await page.tap(b); else await page.click(b);
        await page.$eval(enviar, (x) => x.click());
        await esp(300);
        const e4 = await page.$eval(b, (x, id) => ({ t: document.getElementById(id).type, p: x.getAttribute('aria-pressed') }), id);
        ok(n + ' config: enviar #' + id + ' volta a ocultar a senha', e4.t === 'password' && e4.p === 'false', JSON.stringify(e4));
      }
      const r2 = await page.evaluate(conferir);
      ok(n + ' config: nada passa da largura, 16 px, olho com 44 px dentro do campo', !cel || r2.length === 0, r2.join('; '));
      ok(n + ' sem erro de script', erros.length === 0, erros.join(' | '));
      await ctx.close();
    }
  } finally {
    await browser.close();
    proc.kill('SIGTERM');
    await esp(300);
    fs.rmSync(dados, { recursive: true, force: true }); fs.rmSync(dados + '-bk', { recursive: true, force: true });
  }
  console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo.');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU: ' + (e && e.stack || e)); process.exit(1); });
