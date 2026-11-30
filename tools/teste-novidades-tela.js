// Tela da caixa "Novidades do sistema" num Chromium sem janela (Playwright).
// No computador: a caixa abre ao entrar com as 4 mais novas e "Ver mais", "Ver depois" fecha e ela volta na próxima
// entrada, erro ao gravar mantém a caixa aberta com o aviso, "Entendi" grava e ela não volta, 390 px sem rolagem de lado.
// No celular do marceneiro (nuvem, entra pela chave): a caixa traz as do celular e o "Entendi" fica guardado no aparelho.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Fotos: KL_PRINTS=<pasta> node tools/teste-novidades-tela.js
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
let browser = null;

const LISTA = [
  { id: 1, data: '2026-11-10', para: 'admin', titulo: 'A sua marca no sistema', texto: 'Em Configurações → Empresa você cadastra os dados da marcenaria e coloca a sua logo.' },
  { id: 2, data: '2026-11-16', para: 'escritorio', titulo: 'Compromissos na agenda', texto: 'Agora dá para marcar visitas, medições, reuniões e feriados direto na agenda.' },
  { id: 3, data: '2026-11-24', para: 'todos', titulo: 'Celular mais firme', texto: 'No celular a página não escorrega mais para o lado.' },
  { id: 4, data: '2026-11-27', para: 'campo', titulo: 'Só do celular', texto: 'Esta aparece só no celular do marceneiro.' },
  { id: 5, data: '2026-11-30', para: 'todos', titulo: 'Agenda em calendário do mês', texto: 'A agenda agora mostra o mês inteiro, com pontinhos coloridos nos dias que têm produção, instalação ou compromisso.' },
  { id: 6, data: '2026-11-30', para: 'todos', titulo: 'Novidades do sistema', texto: 'Toda melhoria ou correção nova vai aparecer nesta caixa, uma vez, quando você entrar.' },
];

function liga(env) {
  const p = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1' }, env) });
  let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  procs.push(p); p.log = () => log;
  return p;
}
function pedido(porta, method, p, body, headers) {
  return new Promise((res) => {
    const h = Object.assign({ 'content-type': 'application/json' }, headers || {});
    const b = body === undefined ? null : Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, path: p, method, headers: h }, (rs) => {
      const parts = []; rs.on('data', (c) => parts.push(c)); rs.on('end', () => { const buf = Buffer.concat(parts), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t, buf, h: rs.headers }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); rq.end(b || undefined);
  });
}
async function fim(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  setTimeout(() => process.exit(codigo), 400);
}
const largura = (page) => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
const caixaAberta = (page) => page.evaluate(() => !!document.querySelector('#modal .nov-caixa'));
async function esperaCaixa(page, ms) { try { await page.waitForSelector('#modal .nov-caixa', { timeout: ms || 8000 }); return true; } catch (e) { return false; } }

async function computador(listaArq) {
  const PORTA = 18920 + Math.floor(Math.random() * 50);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-tela-'));
  fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
  const srv = liga({ KLISTOCCH_DADOS: DADOS, KLISTOCCH_NOVIDADES: listaArq });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido(PORTA, 'GET', '/api/ping'); }
  if (r.s !== 200) throw new Error('servidor não ligou: ' + srv.log());
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  ok('a caixa abre ao entrar', await esperaCaixa(page));
  const c = await page.evaluate(() => ({ tit: document.querySelector('#nov-tit').textContent, lead: document.querySelector('.nov-caixa .lead').textContent, vis: [...document.querySelectorAll('.nov-lista li b')].filter((b) => b.offsetParent).map((b) => b.textContent), mais: (document.querySelector('[data-action="nov-mais"]') || {}).textContent }));
  ok('título, "Estas 5 melhorias", as 4 mais novas primeiro e "Ver mais 1 novidade" (sem a do celular)', c.tit === 'Novidades do sistema' && /^Estas 5 melhorias chegaram ao sistema e você ainda não viu:$/.test(c.lead) && c.vis.join('|') === 'Novidades do sistema|Agenda em calendário do mês|Celular mais firme|Compromissos na agenda' && c.mais === 'Ver mais 1 novidade', JSON.stringify(c));
  ok('"Entendi" vem com o foco', await page.evaluate(() => document.activeElement && document.activeElement.dataset.action === 'nov-ok'));
  await page.screenshot({ path: path.join(PRINTS, 'novidades-computador.png') });
  await page.click('[data-action="nov-mais"]');
  ok('"Ver mais" mostra a que faltava', await page.evaluate(() => [...document.querySelectorAll('.nov-lista li b')].filter((b) => b.offsetParent).map((b) => b.textContent).includes('A sua marca no sistema') && !document.querySelector('[data-action="nov-mais"]')));
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(200);
  const w = await largura(page);
  ok('390 px: caixa sem rolagem de lado', w.doc <= w.vw, JSON.stringify(w));
  await page.screenshot({ path: path.join(PRINTS, 'novidades-390.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('[data-action="nov-depois"]');
  await sleep(200);
  ok('"Ver depois" fecha a caixa', !(await caixaAberta(page)));
  await page.reload();
  ok('"Ver depois": a caixa volta na próxima entrada', await esperaCaixa(page));
  // falha ao gravar: a caixa continua aberta, com o aviso, e os botões voltam
  await page.route('**/api/novidades-sistema/vistas', (route) => route.abort());
  await page.click('[data-action="nov-ok"]');
  await page.waitForSelector('.nov-erro:not([hidden])', { timeout: 8000 }).catch(() => null);
  ok('erro ao gravar: caixa aberta, aviso "Tente de novo" e botões de volta', await caixaAberta(page) && await page.evaluate(() => /Tente de novo/.test(document.querySelector('.nov-erro').textContent) && !document.querySelector('[data-action="nov-ok"]').disabled && document.querySelector('[data-action="nov-ok"]').textContent === 'Entendi'));
  await page.unroute('**/api/novidades-sistema/vistas');
  await page.click('[data-action="nov-ok"]');
  await sleep(600);
  ok('"Entendi" fecha a caixa', !(await caixaAberta(page)));
  const vistas = (await pedido(PORTA, 'GET', '/api/novidades-sistema')).j;
  ok('"Entendi" gravou no servidor (nada mais a mostrar)', vistas && vistas.novidades.length === 0, JSON.stringify(vistas));
  await page.reload();
  ok('depois do "Entendi" a caixa não volta', !(await esperaCaixa(page, 3500)));
  ok('sem erro de JavaScript na página (computador)', !erros.length, erros.join(' | '));
  await page.close();
}

// ---------- celular do marceneiro (nuvem, pela chave) ----------
const DOM = 'gestao.teste.com.br';
async function celular(listaArq) {
  const PORTA = 18980 + Math.floor(Math.random() * 50);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-cel-'));
  const srv = liga({
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: DADOS, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(PORTA), KLISTOCCH_NOVIDADES: listaArq,
  });
  const base = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido(PORTA, 'GET', '/api/saude', undefined, base); }
  if (r.s !== 200) throw new Error('servidor (nuvem) não ligou: ' + srv.log());
  const lg = await pedido(PORTA, 'POST', '/api/login', { usuario: 'felipe', senha: 'senha-forte-123' }, base);
  const adm = String((lg.h['set-cookie'] || [''])[0]).split(';')[0];
  const chave = (await pedido(PORTA, 'GET', '/api/info', undefined, Object.assign({}, base, { cookie: adm }))).j.chaveCampo;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((k) => { try { localStorage.setItem('kl_chave', k); } catch (e) { /* sem armazenamento */ } }, chave);
  await ctx.route('**/*', async (route) => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.hostname !== DOM) return route.abort();
    const h = Object.assign({}, base);
    for (const k of ['content-type', 'x-chave', 'x-op', 'x-versao']) if (rq.headers()[k]) h[k] = rq.headers()[k];
    const x = await pedido(PORTA, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
    const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
    await route.fulfill({ status: x.s || 502, headers: hh, body: x.buf || Buffer.alloc(0) });
  });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('http://' + DOM + '/?campo');
  ok('celular: a caixa abre com as do celular (sem as do escritório)', await esperaCaixa(page, 15000) && await page.evaluate(() => [...document.querySelectorAll('.nov-lista li b')].map((b) => b.textContent).join('|') === 'Novidades do sistema|Agenda em calendário do mês|Só do celular|Celular mais firme'));
  await page.screenshot({ path: path.join(PRINTS, 'novidades-celular-marceneiro.png') });
  await page.click('[data-action="nov-ok"]');
  await sleep(300);
  ok('celular: "Entendi" fecha e guarda no aparelho', !(await caixaAberta(page)) && await page.evaluate(() => localStorage.getItem('kl_novidades_vistas')) === '6');
  await page.reload();
  ok('celular: depois do "Entendi" a caixa não volta', !(await esperaCaixa(page, 3500)));
  ok('sem erro de JavaScript na página (celular)', !erros.length, erros.join(' | '));
  await ctx.close();
}

(async () => {
  try {
    browser = await playwright.chromium.launch();
    const arq = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nov-lista-')), 'lista.json');
    fs.writeFileSync(arq, JSON.stringify(LISTA));
    await computador(arq);
    await celular(arq);
  } catch (e) { ok('sem erro inesperado', false, e.stack || e); }
  console.log(falhas ? '\n' + falhas + ' teste(s) falharam.' : '\nTodos os testes passaram.');
  await fim(falhas ? 1 : 0);
})();
