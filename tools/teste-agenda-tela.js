// Tela da agenda (compromissos manuais) e da seção Perfis num Chromium sem janela (Playwright).
// No computador: calendário do mês (pontinhos, nomes no dia, painel do dia tocado, lista dos próximos 30 dias, troca de
// mês), Novo compromisso pela barra e pelo painel do dia, chip na lista e no "Hoje", editar, excluir com
// confirmação, 390 px sem rolagem horizontal. Na nuvem: o administrador cria o perfil "Montador" pela tela, o usuário
// do perfil cria compromisso e não vê o botão quando a permissão é tirada.
// Precisa do Playwright instalado (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-agenda-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
// a lista de permissões vem do próprio servidor: permissão nova num grupo que já existe entra na conferência sozinha
const { PERMISSOES, GRUPO_PERMISSAO } = require(path.join(RAIZ, 'servidor', 'acesso.js'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
let browser = null;
function liga(env) {
  const p = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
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
const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

async function computador() {
  const PORTA = 18820 + Math.floor(Math.random() * 50);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-agenda-tela-'));
  fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
  const srv = liga({ KLISTOCCH_DADOS: DADOS });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido(PORTA, 'GET', '/api/ping'); }
  if (r.s !== 200) throw new Error('servidor não ligou: ' + srv.log());
  await pedido(PORTA, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Maria Souza', endereco: 'Rua das Araucárias, 100' } });
  await pedido(PORTA, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { nome: 'Cozinha', clienteId: 'c1', status: 'producao' } });

  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-agenda', { timeout: 15000 });
  await page.click('#tab-agenda');
  await page.waitForSelector('[data-action="comp-novo"]', { timeout: 10000 });
  ok('barra da agenda tem "Novo compromisso" e a visão Mês vem ligada', await page.evaluate(() => !!document.querySelector('.agbar [data-action="comp-novo"]') && document.querySelector('[data-action="ag-view"][data-v="mes"]').getAttribute('aria-pressed') === 'true'));
  const grade = await page.evaluate(() => { const d = [...document.querySelectorAll('.cal-dia')]; return { n: d.length, prim: d[0].dataset.d, hoje: document.querySelectorAll('.cal-dia.hoje').length, tit: document.querySelector('.ag-range').textContent }; });
  const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  ok('calendário do mês: semanas inteiras começando na segunda, hoje marcado, título do mês', grade.n % 7 === 0 && grade.n >= 28 && grade.n <= 42 && new Date(grade.prim + 'T12:00:00').getDay() === 1 && grade.hoje === 1 && grade.tit === meses[new Date().getMonth()] + ' de ' + new Date().getFullYear(), JSON.stringify(grade));
  ok('legenda mostra Compromisso', await page.evaluate(() => /Compromisso/.test(document.querySelector('.legend').textContent)));

  const hoje = iso(new Date());
  await page.click('.agbar [data-action="comp-novo"]');
  await page.waitForSelector('form[data-form="compromisso"]');
  ok('formulário abre com a data de hoje', await page.inputValue('#f-kd') === hoje);
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await sleep(200);
  ok('sem título não salva (fica aberto)', !!(await page.$('form[data-form="compromisso"]')));
  await page.fill('#f-kt', 'Medição da cozinha');
  await page.fill('#f-kh', '09:00');
  await page.fill('#f-kf', '08:00');
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await sleep(200);
  ok('fim antes do início não salva', !!(await page.$('form[data-form="compromisso"]')) && /depois do início/.test(await page.textContent('#toast')));
  await page.fill('#f-kf', '10:30');
  await page.selectOption('#f-kc', 'c1');
  ok('escolher o cliente traz o endereço e os projetos dele', await page.inputValue('#f-ke') === 'Rua das Araucárias, 100' && await page.evaluate(() => [...document.querySelectorAll('#f-kp option')].some((o) => o.value === 'p1')));
  await page.selectOption('#f-kp', 'p1');
  await page.fill('#f-ko', 'Levar trena');
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await page.waitForSelector('.lc .ev.k-comp', { timeout: 5000 }).catch(() => null);
  ok('compromisso aparece na lista dos próximos 30 dias, em "hoje", com horário e cliente', await page.evaluate(() => { const e = document.querySelector('.lc-dia.hoje .ev.k-comp'); return !!e && /hoje/.test(document.querySelector('.lc-dia.hoje .lc-rot').textContent) && /09:00–10:30/.test(e.textContent) && /Medição da cozinha/.test(e.textContent) && /Maria Souza/.test(e.textContent); }));
  ok('o dia de hoje no calendário ganha o pontinho e o nome do compromisso', await page.evaluate(() => { const d = document.querySelector('.cal-dia.hoje'); return !!d.querySelector('.pt.c-comp') && /09:00 Medição da cozinha/.test(d.querySelector('.cal-tit').textContent); }));
  let srvCols = (await pedido(PORTA, 'GET', '/api/all')).j;
  for (let i = 0; i < 20 && !Object.keys(srvCols.cols.compromissos).length; i++) { await sleep(150); srvCols = (await pedido(PORTA, 'GET', '/api/all')).j; }
  const k = Object.values(srvCols.cols.compromissos)[0] || {};
  ok('gravado no servidor com os campos do formulário', k.titulo === 'Medição da cozinha' && k.data === hoje && k.hora === '09:00' && k.horaFim === '10:30' && k.clienteId === 'c1' && k.projetoId === 'p1' && k.endereco === 'Rua das Araucárias, 100' && k.obs === 'Levar trena' && k.dias === 1, JSON.stringify(k));

  // painel do dia tocado, Novo compromisso de outro dia, vários dias
  const amanha = iso(new Date(Date.now() + 864e5));
  await page.click('.cal-dia[data-d="' + amanha + '"]');
  await page.waitForSelector('#ag-dia');
  ok('tocar num dia abre o painel do dia', await page.evaluate((d) => document.querySelector('.cal-dia[data-d="' + d + '"]').classList.contains('sel') && /Nada neste dia/.test(document.querySelector('#ag-dia').textContent), amanha));
  ok('o foco do teclado fica no dia tocado', await page.evaluate((d) => document.activeElement && document.activeElement.dataset.d === d, amanha));
  await page.click('#ag-dia [data-action="comp-novo"]');
  await page.waitForSelector('form[data-form="compromisso"]');
  ok('"Novo compromisso" do painel abre com a data daquele dia', await page.inputValue('#f-kd') === amanha);
  await page.fill('#f-kt', 'Feriado');
  await page.fill('#f-kn', '3');
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await sleep(500);
  const fimFer = iso(new Date(Date.now() + 3 * 864e5));
  ok('compromisso de 3 dias aparece no painel do dia com o período', await page.evaluate(() => /Feriado/.test(document.querySelector('#ag-dia').textContent) && /de \d+ \w+ a \d+ \w+/.test(document.querySelector('#ag-dia .ev-per').textContent)));
  ok('e aparece uma vez só na lista, com "até"', await page.evaluate(() => { const l = [...document.querySelectorAll('.lc .ev')].filter((e) => /Feriado/.test(e.textContent)); return l.length === 1 && /até/.test(l[0].textContent); }));
  ok('pontinho nos 3 dias do compromisso', await page.evaluate((ds) => ds.every((d) => { const c = document.querySelector('.cal-dia[data-d="' + d + '"]'); return !c || !!c.querySelector('.pt.c-comp'); }), [amanha, iso(new Date(Date.now() + 2 * 864e5)), fimFer]));
  await page.click('[data-action="ag-dia-fechar"]');
  await sleep(150);
  ok('"Fechar" esconde o painel do dia', !(await page.$('#ag-dia')));
  await page.click('[data-action="ag-hoje"]');
  await sleep(150);
  await page.click('[data-action="ag-next"]');
  await sleep(200);
  const prox = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1);
  const tituloProx = await page.evaluate(() => document.querySelector('.ag-range').textContent + ' / ' + document.querySelector('.p-sec h3').textContent);
  ok('Próximo vai para o mês seguinte e a lista vira "Tudo de" o mês', tituloProx.startsWith(meses[prox.getMonth()] + ' de ' + prox.getFullYear() + ' / Tudo de'), tituloProx);
  await page.click('.cal-dia.fora');
  await sleep(200);
  ok('tocar num dia do mês vizinho leva àquele mês', await page.evaluate(() => !!document.querySelector('#ag-dia')) && await page.evaluate((t) => document.querySelector('.ag-range').textContent !== t, meses[prox.getMonth()] + ' de ' + prox.getFullYear()));
  await page.click('[data-action="ag-hoje"]');
  await sleep(200);

  // início: "Hoje"
  await page.click('#tab-inicio');
  await sleep(200);
  ok('"Hoje" da tela inicial mostra o compromisso', await page.evaluate(() => /Medição da cozinha/.test(document.querySelector('.ini-hoje') ? document.querySelector('.ini-hoje').textContent : '')));
  // editar pelo chip
  await page.click('.ini-hoje .ev.k-comp');
  await page.waitForSelector('form[data-form="compromisso"]');
  ok('clicar no compromisso abre para editar com os dados', await page.inputValue('#f-kt') === 'Medição da cozinha' && await page.inputValue('#f-kp') === 'p1');
  await page.fill('#f-kt', 'Medição da cozinha (remarcada)');
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await sleep(400);
  ok('edição aparece na tela', await page.evaluate(() => /remarcada/.test(document.querySelector('.ini-hoje').textContent)));
  // excluir: dois cliques
  await page.click('.ini-hoje .ev.k-comp');
  await page.waitForSelector('form[data-form="compromisso"] [data-kind="compromisso"]');
  await page.click('form[data-form="compromisso"] [data-kind="compromisso"]');
  ok('primeiro clique em Excluir pede confirmação', await page.textContent('form[data-form="compromisso"] [data-kind="compromisso"]') === 'Confirmar exclusão');
  await page.click('form[data-form="compromisso"] [data-kind="compromisso"]');
  await sleep(500);
  ok('excluído some do "Hoje"', await page.evaluate(() => !/remarcada/.test(document.body.textContent)));

  // visita técnica (bloco D da atendente): cor própria, desmarcada riscada, tipo e responsável no formulário
  await pedido(PORTA, 'POST', '/api/op', { op: 'set', coll: 'compromissos', id: 'kVis', data: { titulo: 'Visita técnica: Maria Souza', data: hoje, hora: '16:00', dias: 1, clienteId: 'c1', tipo: 'visita_tecnica', responsavel: 'ana', origem: 'whatsapp', clienteConfirmou: true, criadoPor: 'atendente', criadoEm: hoje } });
  await pedido(PORTA, 'POST', '/api/op', { op: 'set', coll: 'compromissos', id: 'kVisC', data: { titulo: 'Visita técnica: Elza', data: hoje, hora: '17:00', dias: 1, tipo: 'visita_tecnica', cancelado: true, canceladoPor: 'ana', criadoPor: 'atendente' } });
  for (let i = 0; i < 30 && !(await page.$('.ini-hoje .ev.k-vis')); i++) await sleep(200);
  ok('visita técnica aparece com a cor própria e o rótulo', await page.evaluate(() => [...document.querySelectorAll('.ini-hoje .ev.k-vis')].some((e) => /Visita técnica · 16:00/.test(e.textContent))));
  ok('visita desmarcada aparece riscada', await page.evaluate(() => [...document.querySelectorAll('.ini-hoje .ev.k-vis.cancelado')].some((e) => /Desmarcada/.test(e.textContent) && getComputedStyle(e.querySelector('span')).textDecorationLine === 'line-through')));
  await page.click('.ini-hoje .ev.k-vis:not(.cancelado)');
  await page.waitForSelector('#f-ky');
  const txtForm = await page.textContent('form[data-form="compromisso"]');
  ok('formulário mostra o tipo e o responsável', await page.inputValue('#f-ky') === 'visita_tecnica' && /Responsável: ana/.test(txtForm), await page.inputValue('#f-ky') + ' | ' + txtForm.slice(0, 300));
  await page.selectOption('#f-ky', 'assistencia');
  await page.click('form[data-form="compromisso"] button[type=submit]');
  await sleep(500);
  let kv = (await pedido(PORTA, 'GET', '/api/all')).j.cols.compromissos.kVis || {};
  ok('trocar o tipo grava e mantém o responsável; campos da atendente não vêm da tela', kv.tipo === 'assistencia' && kv.responsavel === 'ana' && kv.clienteConfirmou === undefined && kv.origem === undefined, JSON.stringify(kv));
  ok('assistência com a cor própria', await page.evaluate(() => [...document.querySelectorAll('.ini-hoje .ev.k-assist')].some((e) => /Assistência · 16:00/.test(e.textContent))));
  await pedido(PORTA, 'POST', '/api/op', { op: 'delete', coll: 'compromissos', id: 'kVis' });
  await pedido(PORTA, 'POST', '/api/op', { op: 'delete', coll: 'compromissos', id: 'kVisC' });

  // celular (390 px)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#tab-agenda');
  await sleep(300);
  const w = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  ok('390 px: agenda sem rolagem horizontal', w.doc <= w.vw, JSON.stringify(w));
  ok('390 px: no calendário só os pontinhos, sem os nomes', await page.evaluate(() => { const d = document.querySelector('.cal-dia.tem'); return !!d && getComputedStyle(d.querySelector('.pts')).display === 'flex' && getComputedStyle(d.querySelector('.cal-tit')).display === 'none'; }));
  await page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'agenda-mes-390.png'), fullPage: true });
  await page.click('.agbar [data-action="comp-novo"]');
  await page.waitForSelector('form[data-form="compromisso"]');
  const w2 = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  ok('390 px: formulário sem rolagem horizontal', w2.doc <= w2.vw, JSON.stringify(w2));
  await page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'agenda-form-390.png') });
  await page.click('[data-action="close-modal"]');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('.cal-dia.hoje');
  await sleep(200);
  await page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'agenda-mes.png'), fullPage: true });
  ok('sem erro de JavaScript na página (computador)', !erros.length, erros.join(' | '));
  await page.close();
}

// ---------- nuvem: perfis pela tela ----------
const DOM = 'gestao.teste.com.br';
async function nuvem() {
  const PORTA = 18880 + Math.floor(Math.random() * 50);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-agenda-nuvem-'));
  const srv = liga({
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: DADOS, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(PORTA),
    // com o módulo atendente ligado a tela mostra todas as permissões (sem ele, whatsapp.aprovar some de propósito)
    KLISTOCCH_MODULOS: 'atendente',
  });
  const base = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido(PORTA, 'GET', '/api/saude', undefined, base); }
  if (r.s !== 200) throw new Error('servidor (nuvem) não ligou: ' + srv.log());
  // o navegador fala com http://gestao.teste.com.br/; cada pedido vai ao servidor com os cabeçalhos do proxy (https)
  async function contexto() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let cookie = '';
    await ctx.route('**/*', async (route) => {
      const rq = route.request(), u = new URL(rq.url());
      if (u.hostname !== DOM) return route.abort();
      const h = Object.assign({}, base, cookie ? { cookie } : {});
      const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
      for (const k of ['x-op', 'x-versao']) if (rq.headers()[k]) h[k] = rq.headers()[k];
      const body = rq.postDataBuffer();
      const x = await pedido(PORTA, rq.method(), u.pathname + u.search, body || undefined, h);
      const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
      const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
      await route.fulfill({ status: x.s || 502, headers: hh, body: x.buf || Buffer.alloc(0) });
    });
    const page = await ctx.newPage();
    page.on('dialog', (d) => d.accept());
    return { ctx, page };
  }
  async function entra(page, u, s) {
    await page.goto('http://' + DOM + '/');
    await page.waitForSelector('#kl-u', { timeout: 15000 });
    await page.fill('#kl-u', u); await page.fill('#kl-s', s);
    await page.click('#kl-login button[type=submit]');
    await page.waitForSelector('#tab-config', { timeout: 15000 });
    await sleep(800);
  }
  const A = await contexto();
  const erros = []; A.page.on('pageerror', (e) => erros.push(e.message));
  await entra(A.page, 'felipe', 'senha-forte-123');
  await A.page.click('#tab-config');
  await A.page.waitForSelector('[data-action="pf-novo"]', { timeout: 15000 });
  ok('administrador vê a seção Perfis com os três prontos', await A.page.evaluate(() => { const t = document.querySelector('#ac-box').textContent; return /Perfis/.test(t) && /Administrador/.test(t) && /Financeiro/.test(t) && /Escritório/.test(t); }));
  await A.page.click('[data-action="pf-novo"]');
  await A.page.waitForSelector('form[data-form="perfil"]');
  const caixasTela = await A.page.evaluate(() => [...document.querySelectorAll('form[data-form="perfil"] fieldset.pf-grupo')].map((f) => ({
    grupo: f.querySelector('legend').textContent,
    caixas: [...f.querySelectorAll('input[name=perm]')].map((i) => ({ id: i.value, marcada: i.checked })),
  })));
  const legendas = caixasTela.map((g) => g.grupo);
  const todas = caixasTela.flatMap((g) => g.caixas);
  const idsTela = todas.map((c) => c.id);
  ok('novo perfil: as legendas são Agenda, Financeiro, Projetos e WhatsApp, nesta ordem', legendas.join(',') === 'Agenda,Financeiro,Projetos,WhatsApp', legendas.join(','));
  ok('novo perfil: as caixas são exatamente as permissões do servidor (mesmo conjunto e quantidade)', idsTela.length === PERMISSOES.length && PERMISSOES.every((p) => idsTela.includes(p)) && new Set(idsTela).size === idsTela.length, idsTela.join(','));
  ok('novo perfil: cada caixa está no grupo certo (GRUPO_PERMISSAO)', caixasTela.every((g) => g.caixas.every((c) => GRUPO_PERMISSAO[c.id] === g.grupo)), JSON.stringify(caixasTela));
  ok('novo perfil: só "agenda.editar" vem marcada', todas.filter((c) => c.marcada).map((c) => c.id).join(',') === 'agenda.editar', JSON.stringify(todas.filter((c) => c.marcada)));
  await A.page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'perfil-novo.png') });
  await A.page.fill('#f-pfn', 'Montador');
  await A.page.click('form[data-form="perfil"] button[type=submit]');
  await A.page.waitForFunction(() => /Montador/.test(document.querySelector('#ac-box').textContent), null, { timeout: 5000 }).catch(() => null);
  ok('perfil Montador aparece na lista e na escolha do perfil do usuário novo', await A.page.evaluate(() => /Montador \(personalizado\)/.test(document.querySelector('#ac-box').textContent) && [...document.querySelectorAll('#ac-p option')].some((o) => o.value === 'montador')));
  await A.page.fill('#ac-nome', 'Caio'); await A.page.fill('#ac-u', 'caio'); await A.page.fill('#ac-s', 'caio-senha-boa-1');
  await A.page.selectOption('#ac-p', 'montador');
  await A.page.click('form[data-form="ac-novo"] button[type=submit]');
  await sleep(800);
  await A.page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'perfis-lista.png'), fullPage: true });

  const B = await contexto();
  B.page.on('pageerror', (e) => erros.push(e.message));
  await entra(B.page, 'caio', 'caio-senha-boa-1');
  await B.page.click('#tab-agenda');
  await B.page.waitForSelector('.agbar [data-action="comp-novo"]', { timeout: 8000 }).catch(() => null);
  ok('Montador vê "Novo compromisso"', !!(await B.page.$('.agbar [data-action="comp-novo"]')));
  await B.page.click('.agbar [data-action="comp-novo"]');
  await B.page.fill('#f-kt', 'Montagem no cliente');
  await B.page.click('form[data-form="compromisso"] button[type=submit]');
  await B.page.waitForSelector('.ev.k-comp', { timeout: 5000 }).catch(() => null);
  let todos = null;
  for (let i = 0; i < 20; i++) { await sleep(200); todos = await A.page.evaluate(() => window.KlNet.api('GET', '/api/all').then((r) => r.json.cols.compromissos)); if (Object.keys(todos || {}).length) break; }
  ok('compromisso do Montador chega ao servidor com quem criou', Object.values(todos || {}).some((k) => k.titulo === 'Montagem no cliente' && k.criadoPor === 'caio'), JSON.stringify(todos));

  // administrador tira a permissão: a tela do Montador some com os botões sozinha
  await A.page.click('[data-action="pf-edita"][data-p="montador"]');
  await A.page.waitForSelector('form[data-form="perfil"]');
  await A.page.uncheck('input[name=perm][value="agenda.editar"]');
  await A.page.click('form[data-form="perfil"] button[type=submit]');
  await sleep(500);
  ok('lista mostra o Montador sem permissões', await A.page.evaluate(() => [...document.querySelectorAll('#ac-box .row')].some((r) => /Montador/.test(r.textContent) && /Nenhuma permissão/.test(r.textContent))));
  await B.page.waitForFunction(() => !document.querySelector('.agbar [data-action="comp-novo"]'), null, { timeout: 12000 }).catch(() => null);
  ok('tela do Montador perde "Novo compromisso" sem precisar entrar de novo', !(await B.page.$('.agbar [data-action="comp-novo"]')));
  await B.page.click('.ev.k-comp');
  await B.page.waitForSelector('form[data-form="compromisso"]');
  ok('sem a permissão, o compromisso abre só para ver (campos travados, sem Excluir)', await B.page.evaluate(() => document.querySelector('form[data-form="compromisso"] fieldset').disabled && !document.querySelector('[data-kind="compromisso"]')));
  // perfil em uso não é excluído
  ok('Excluir do Montador avisa que está em uso', await A.page.evaluate(async () => { document.querySelector('[data-action="pf-apaga"][data-p="montador"]').click(); await new Promise((r) => setTimeout(r, 200)); return /Troque o perfil/.test(document.querySelector('#toast').textContent); }));
  ok('sem erro de JavaScript na página (nuvem)', !erros.length, erros.join(' | '));
}

(async () => {
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return fim(0); }
  try { await computador(); await nuvem(); } catch (e) { falhas++; console.log('FALHOU ' + (e.stack || e)); }
  console.log(falhas ? '\n' + falhas + ' teste(s) falharam.' : '\nTela da agenda e dos perfis OK.');
  return fim(falhas ? 1 : 0);
})();
