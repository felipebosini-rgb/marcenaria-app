// Tela da ficha por operação (F5) num Chromium sem janela (Playwright), em 390 px de largura: pastas, sinal, abas ICMS,
// PIS/COFINS e IBS/CBS, "Copiar para esta operação", "Duplicar operação", "Marcar como padrão" e o que é gravado ao salvar.
// Confere também que a página não ganha rolagem horizontal. Precisa do Playwright instalado (não entra no CI, que não tem
// navegador): sem ele, diz NÃO EXECUTADO e sai com 0. Uso: node tools/teste-ficha-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PORTA = 18798;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-ficha-tela-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (!c) falhas++; else passou++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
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

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  await pedido('POST', '/api/op', { op: 'set', coll: 'config', id: 'geral', data: { mod: { fiscal: true, financeiro: true } } });
  // segunda operação já gravada (primeira gravação da tabela), sem regra própria
  const cfg = (await pedido('GET', '/api/fiscal/config')).j;
  const mont = { id: 'montagem', nome: 'Venda com montagem', naturezaOperacao: 'Venda de moveis com montagem', cfopInterna: '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: false };
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [cfg.operacoes[0], mont], linhas: cfg.linhas });
  ok('preparo: duas operações gravadas', r.s === 200, r.t);

  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return fim(0); }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-config', { timeout: 15000 });
  await page.click('#tab-config');
  await page.waitForSelector('details.fc-pasta', { timeout: 15000 });
  const largura = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, vw: window.innerWidth }));
  let w = await largura();
  ok('390 px: sem rolagem horizontal com a pasta padrão aberta', w.doc <= w.vw && w.body <= w.vw, JSON.stringify(w));
  ok('duas pastas, a padrão aberta com o sinal verde', await page.evaluate(() => {
    const p = document.querySelectorAll('details.fc-pasta');
    return p.length === 2 && p[0].open && !!p[0].querySelector('.fc-sinal.s-verde') && !!p[1].querySelector('.fc-sinal.s-verde');
  }));
  // pasta da montagem: herdada listada com os dois botões; abas
  await page.click('details.fc-pasta[data-op="montagem"] > summary');
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-aba"][data-aba="pis"]');
  ok('aba PIS/COFINS aparece e a ICMS some', await page.evaluate(() => { const d = document.querySelector('details.fc-pasta[data-op="montagem"]'); return !d.querySelector('.fc-aba[data-aba="pis"]').hidden && d.querySelector('.fc-aba[data-aba="icms"]').hidden; }));
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-aba"][data-aba="ibs"]');
  ok('aba IBS/CBS: só texto informativo (2027)', await page.evaluate(() => /2027/.test(document.querySelector('details.fc-pasta[data-op="montagem"] .fc-aba[data-aba="ibs"]').textContent)));
  ok('herdada listada com "Copiar para esta operação" e "Copiar todas"', await page.evaluate(() => { const d = document.querySelector('details.fc-pasta[data-op="montagem"]'); return !!d.querySelector('[data-action="fc-copiar"]') && !!d.querySelector('[data-action="fc-copiar-todas"]'); }));
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-copiar"]');
  ok('copiada: a regra aparece dentro da pasta (aba ICMS) e "Remover operação" some', await page.evaluate(() => { const d = document.querySelector('details.fc-pasta[data-op="montagem"]'); return d.querySelectorAll('.fc-aba[data-aba="icms"] .fc-regra').length === 1 && !d.querySelector('[data-action="fc-op-del"]'); }));
  w = await largura();
  ok('390 px: sem rolagem horizontal com a regra aberta', w.doc <= w.vw && w.body <= w.vw, JSON.stringify(w));
  // observação, nova regra 101 sem alíquota fica para o servidor recusar; aqui só duplicar e marcar padrão
  await page.fill('details.fc-pasta[data-op="montagem"] .fc-o-obs', 'Montagem inclusa no preço; conferir com o contador.');
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-op-dup"]');
  ok('duplicar: terceira pasta com a regra própria copiada', await page.evaluate(() => { const p = document.querySelectorAll('details.fc-pasta'); return p.length === 3 && p[2].querySelectorAll('.fc-aba[data-aba="icms"] .fc-regra').length === 1 && /cópia/.test(p[2].querySelector('.fc-o-nome').value); }));
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-op-pad"]');
  await page.click('[data-action="fiscal-salvar"]');
  await page.waitForTimeout(800);
  r = await pedido('GET', '/api/fiscal/config');
  const j = r.j, mo = j.operacoes.find((o) => o.id === 'montagem'), dup = j.operacoes.find((o) => o.id !== 'venda' && o.id !== 'montagem');
  const prop = (id) => j.linhas.filter((l) => l.operacaoId === id);
  ok('salvo: montagem padrão, com observação e a regra própria copiada da herdada', mo && mo.padrao && /Montagem inclusa/.test(mo.observacao) && prop('montagem').length === 1 && prop('montagem')[0].csosn === '102' && j.operacoes.filter((o) => o.padrao).length === 1, JSON.stringify(j.operacoes));
  ok('salvo: a duplicada tem a mesma regra (id novo) e a herdada continua', dup && prop(dup.id).length === 1 && prop(dup.id)[0].id !== prop('montagem')[0].id && j.linhas.some((l) => l.operacaoId === '*'), JSON.stringify(j.linhas));
  ok('fichas depois de salvar: as três verdes', ['venda', 'montagem', dup && dup.id].every((id) => j.fichas[id] && j.fichas[id].sinal === 'verde'), JSON.stringify(j.fichas));
  await page.waitForSelector('details.fc-pasta');
  w = await largura();
  ok('390 px: sem rolagem horizontal depois de salvar (três pastas)', w.doc <= w.vw && w.body <= w.vw, JSON.stringify(w));
  ok('sem erro de script na página', !erros.length, erros.join(' | '));
  if (falhas) console.log(log.slice(-1200));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Tela da ficha por operação: tudo certo (' + passou + ' testes).');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
