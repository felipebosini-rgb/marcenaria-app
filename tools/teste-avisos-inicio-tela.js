// Avisos do Início (backup, certificado digital e Receita) num Chromium sem janela (Playwright), com a tela de 390 px.
// No computador: os três avisos aparecem no Início e a tela não rola de lado; ao escolher a pasta do backup em
// Configurações e voltar ao Início, o aviso do backup some em até 5 s, sem esperar um minuto, e os outros dois ficam;
// com o Início aberto, o backup que falha (pasta apagada e backup pedido por HTTP, fora da tela) aparece sozinho em até 90 s;
// nenhum erro de JavaScript.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Prints: KL_PRINTS=<pasta> node tools/teste-avisos-inicio-tela.js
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
const temporarias = [];
let browser = null;
const foto = (page, nome) => (PRINTS ? page.screenshot({ path: path.join(PRINTS, nome) }) : null);
const AVISOS = '#content .ini-res[data-tab="config"]';

function liga(env) {
  const p = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
  let log = ''; p.stdout.on('data', (d) => { log += d; }); p.stderr.on('data', (d) => { log += d; });
  procs.push(p); p.log = () => log;
  return p;
}
function status(porta) {
  return new Promise((r) => { const q = http.get({ host: '127.0.0.1', port: porta, path: '/api/ping' }, (rs) => { rs.resume(); r(rs.statusCode); }); q.on('error', () => r(0)); });
}
async function espera(porta) { let s = 0; for (let i = 0; i < 80 && s !== 200; i++) { await sleep(150); s = await status(porta); } return s === 200; }
// o certificado vence daqui a 5 dias, na data local
function diaLocal(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// POST sem corpo, direto no servidor (fora da tela); devolve o código de resposta, ou 0 se a conexão falhou
function postar(porta, caminho) {
  return new Promise((ok) => {
    const q = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: caminho, headers: { 'content-length': 0 } }, (rs) => { rs.resume(); ok(rs.statusCode); });
    q.on('error', () => ok(0));
    q.end();
  });
}

async function computador() {
  const PORTA = 23200 + Math.floor(Math.random() * 80);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-avisos-tela-'));
  const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-avisos-tela-bk-'));
  temporarias.push(DADOS, PASTA);
  // config.json de B (sem pasta de backup), com o certificado "A1 <b>x</b>" que vence em 5 dias
  fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({
    porta: PORTA, chave: '123456', chaveCampo: '654321',
    certificados: { a1: { nome: 'A1 <b>x</b>', validade: diaLocal(5), arquivo: '/nao/existe.pfx', senha: '' } },
    nfe: { ligado: true, cnpj: '11222333000181', uf: 'PR', certificado: 'a1', estado: { ultimaRodada: { em: '2026-12-24T10:00:00.000Z', erro: 'Falha de teste.' } } },
  }));
  const srv = liga({ KLISTOCCH_DADOS: DADOS });
  if (!(await espera(PORTA))) throw new Error('servidor não ligou: ' + srv.log());

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#splash', { state: 'detached', timeout: 10000 }).catch(() => {});

  // 1) Início: três avisos, sem rolagem de lado
  const tres = await page.waitForFunction((s) => document.querySelectorAll(s).length === 3, AVISOS, { timeout: 10000 }).then(() => true, () => false);
  ok('Início mostra os três avisos (backup, certificado e Receita)', tres);
  const semRolagem = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  ok('390 px: a tela não rola de lado', semRolagem);
  await foto(page, 'avisos-inicio.png');
  const textos = await page.$$eval(AVISOS, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  ok('o certificado aparece com o nome escapado, sem marcação virar negrito', textos.some((t) => t.includes('Certificado digital "A1 <b>x</b>" vence em 5 dias')) && !(await page.$('#content .ini-res b')), textos.join(' | '));

  // 2) escolher a pasta do backup
  await page.locator(AVISOS).first().click();
  await page.waitForSelector('#bkp-pasta', { timeout: 8000 });
  await page.fill('#bkp-pasta', PASTA);
  await page.click('[data-action="backup-salvar"]');
  const salvou = await page.waitForFunction(() => /Pasta salva\./.test((document.querySelector('#toast') || {}).textContent || ''), null, { timeout: 8000 }).then(() => true, () => false);
  ok('Configurações: a pasta do backup é salva ("Pasta salva.")', salvou);

  // 3) voltar ao Início: o do backup some sem esperar um minuto; os outros dois ficam
  await page.click('#tab-inicio');
  const dois = await page.waitForFunction((s) => document.querySelectorAll(s).length === 2, AVISOS, { timeout: 5000 }).then(() => true, () => false);
  const restam = await page.$$eval(AVISOS, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  ok('Início: em até 5 s o aviso do backup some e os outros dois ficam', dois && restam.some((t) => t.includes('Certificado digital')) && restam.some((t) => t.includes('Receita')), restam.join(' | '));

  // 4) o backup falha com o Início aberto: o aviso aparece sozinho, sem tocar na página
  const falhouAntes = await page.$$eval(AVISOS, (els) => els.some((e) => e.textContent.includes('O último backup falhou')));
  ok('antes de falhar o backup, o aviso do backup não está no Início', !falhouAntes);
  fs.rmSync(PASTA, { recursive: true, force: true });
  const agora = await postar(PORTA, '/api/backup/agora');
  ok('o backup pedido por HTTP (com a pasta apagada) responde 200', agora === 200, agora);
  const falhou = await page.waitForFunction(() => [...document.querySelectorAll('#content .ini-res[data-tab="config"]')].some((e) => e.textContent.includes('O último backup falhou: A pasta de backup não foi encontrada')), null, { timeout: 90000, polling: 1000 }).then(() => true, () => false);
  const comFalha = await page.$$eval(AVISOS, (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  ok('sem tocar na página, em até 90 s aparece "O último backup falhou: A pasta de backup não foi encontrada"', falhou, comFalha.join(' | '));

  // 5) nenhum erro de JavaScript
  ok('sem erro de JavaScript', erros.length === 0, erros.join(' | '));
  await ctx.close();
}

(async () => {
  try {
    browser = await playwright.chromium.launch();
    await computador();
  } catch (e) { falhas++; console.log('FALHOU: ' + ((e && e.stack) || e)); }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  for (const d of temporarias) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* já sumiu */ } }
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo.');
  process.exit(falhas ? 1 : 0);
})();
