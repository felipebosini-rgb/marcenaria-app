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

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  await pedido('POST', '/api/op', { op: 'set', coll: 'config', id: 'geral', data: { mod: { fiscal: true, financeiro: true } } });
  // segunda operação já gravada (primeira gravação da tabela), sem regra própria
  const cfg = (await pedido('GET', '/api/fiscal/config')).j;
  const mont = { id: 'montagem', nome: 'Venda com montagem', naturezaOperacao: 'Venda de moveis com montagem', cfopInterna: '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: false };
  // mais duas herdadas (SC e RS), para "Copiar todas" copiar três de uma vez
  const hSc = Object.assign({}, cfg.linhas[0], { id: 'hsc', nome: 'Geral SC', uf: 'SC' }), hRs = Object.assign({}, cfg.linhas[0], { id: 'hrs', nome: 'Geral RS', uf: 'RS' });
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [cfg.operacoes[0], mont], linhas: cfg.linhas.concat([hSc, hRs]) });
  ok('preparo: duas operações gravadas (três herdadas)', r.s === 200, r.t);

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
    return p.length === 2 && p[0].open && !!p[0].querySelector('.fc-sinal.s-verde');
  }));
  // F6 · 3 (D32): a pasta não padrão só com as herdadas fica amarela e diz para conferir e copiar
  ok('F6 · D32: pasta não padrão só com herdadas → sinal amarelo, aviso e texto "usa as regras gerais" na aba ICMS', await page.evaluate(() => {
    const d = document.querySelector('details.fc-pasta[data-op="montagem"]'), v = document.querySelector('details.fc-pasta[data-op="venda"]');
    const t = 'Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta.';
    return !!d.querySelector('.fc-sinal.s-amarelo') && [...d.querySelectorAll('.fc-chk .fc-aviso')].some((li) => li.textContent === t) &&
      d.querySelector('.fc-aba[data-aba="icms"]').textContent.includes(t) && !v.textContent.includes(t) && !!v.querySelector('.fc-chk .fc-info');
  }));
  ok('F6 · regra geral (herdada): UF e cliente travados na tela', await page.evaluate(() => {
    const h = document.querySelector('#fc-herd .fc-regra[data-lid="hsc"]');
    return !!h && h.querySelector('.fc-l-uf').disabled && h.querySelector('.fc-l-dest').disabled && !h.querySelector('.fc-l-fim').disabled;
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
  ok('fichas depois de salvar: montagem (agora a padrão) e a duplicada verdes; a venda, que deixou de ser padrão e só tem herdadas, amarela (D32)',
    ['montagem', dup && dup.id].every((id) => j.fichas[id] && j.fichas[id].sinal === 'verde') && j.fichas.venda.sinal === 'amarelo' && j.fichas.venda.avisos.some((x) => /usa as regras gerais/.test(x)), JSON.stringify(j.fichas));
  await page.waitForSelector('details.fc-pasta');
  w = await largura();
  ok('390 px: sem rolagem horizontal depois de salvar (três pastas)', w.doc <= w.vw && w.body <= w.vw, JSON.stringify(w));
  // F6 · 4: "Copiar todas" no mesmo milissegundo (relógio e sorteio parados de propósito) → ids diferentes, e salva
  await page.evaluate(() => { window.__now = Date.now; window.__rnd = Math.random; const t = Date.now(); Date.now = () => t; Math.random = () => 0.5; });
  await page.click('details.fc-pasta[data-op="venda"] > summary').catch(() => {});
  await page.evaluate(() => { const d = document.querySelector('details.fc-pasta[data-op="venda"]'); d.open = true; });
  await page.click('details.fc-pasta[data-op="venda"] [data-action="fc-copiar-todas"]');
  await page.click('details.fc-pasta[data-op="montagem"] [data-action="fc-op-dup"]');
  const ids = await page.evaluate(() => [...document.querySelectorAll('.fc-regra[data-lid]')].map((e) => e.dataset.lid).concat([...document.querySelectorAll('details.fc-pasta')].map((e) => 'op:' + e.dataset.op)));
  await page.evaluate(() => { Date.now = window.__now; Math.random = window.__rnd; });
  ok('F6 · Copiar todas (3 herdadas) e Duplicar no mesmo milissegundo: nenhum id repetido', ids.length === new Set(ids).size && ids.length >= 10, JSON.stringify(ids));
  await page.click('[data-action="fiscal-salvar"]');
  await page.waitForTimeout(800);
  r = await pedido('GET', '/api/fiscal/config');
  ok('F6 · … e a tabela salva: três regras próprias novas na venda e quatro pastas', r.j.linhas.filter((l) => l.operacaoId === 'venda').length === 3 && r.j.operacoes.length === 4, JSON.stringify(r.j.linhas.map((l) => l.id + ':' + l.operacaoId)));
  // Simples de 2027: CST geral, código próprio da operação (com a fonte) e a liberação de produção, pela tela
  await page.waitForSelector('#fc-pc27');
  await page.selectOption('#fc-pc27', '49');
  await page.evaluate(() => { const d = document.querySelector('details.fc-pasta[data-op="montagem"]'); d.open = true; d.querySelector('[data-action="fc-aba"][data-aba="pis"]').click(); });
  await page.selectOption('details.fc-pasta[data-op="montagem"] .fc-o-p27', '99');
  await page.fill('details.fc-pasta[data-op="montagem"] .fc-o-p27f', 'Contador, e-mail de 10/12/2026');
  await page.fill('details.fc-pasta[data-op="montagem"] .fc-o-p27i', '2027-02-01');
  await page.check('#fc-s27-lib');
  await page.fill('#fc-s27-just', 'Contador confirmou o teste em homologação');
  await page.click('[data-action="fiscal-salvar"]');
  await page.waitForTimeout(800);
  r = await pedido('GET', '/api/fiscal/config');
  const mo27 = r.j.operacoes.find((o) => o.id === 'montagem');
  ok('2027 · salvo pela tela: CST geral 49, código 99 da montagem com fonte e início, liberação com quem e quando',
    r.j.pisCofinsCst2027 === '49' && mo27.pisCofinsCst2027 === '99' && /Contador/.test(mo27.pisCofinsCst2027Fonte) && mo27.pisCofinsCst2027Inicio === '2027-02-01' &&
    r.j.simples2027Liberacao && r.j.simples2027Liberacao.liberar === true && !!r.j.simples2027Liberacao.por && !!r.j.simples2027Liberacao.em, JSON.stringify([r.j.pisCofinsCst2027, mo27, r.j.simples2027Liberacao]));
  ok('2027 · a tela volta preenchida e diz quem liberou', await page.evaluate(() => document.querySelector('#fc-pc27').value === '49' && document.querySelector('#fc-s27-lib').checked && /^Liberada por /.test(document.querySelector('#fc-s27-st').textContent)));
  await page.uncheck('#fc-s27-lib');
  await page.click('[data-action="fiscal-salvar"]');
  await page.waitForTimeout(800);
  r = await pedido('GET', '/api/fiscal/config');
  ok('2027 · desmarcar a liberação apaga', r.j.simples2027Liberacao === null, JSON.stringify(r.j.simples2027Liberacao));
  w = await largura();
  ok('390 px: sem rolagem horizontal com o quadro de 2027', w.doc <= w.vw && w.body <= w.vw, JSON.stringify(w));
  ok('sem erro de script na página', !erros.length, erros.join(' | '));
  if (falhas) console.log(log.slice(-1200));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Tela da ficha por operação: tudo certo (' + passou + ' testes).');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
