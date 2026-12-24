// Tela de medição (contrato M3a, rodadas M3a1 a M3a3): casos 1 e 10 e os da M3a3 na demonstração (tools/demo.js), num celular com toque.
// Caso 1: botão Medição no cartão do projeto em orçamento; criar cômodo; perguntas obrigatórias; clique duplo cria um só.
// Caso 10: sem erro de JavaScript; 360 px sem rolagem para o lado; nome de cômodo com <b> aparece como texto.
// Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Navegador: KL_CHROME=/caminho/do/chrome se o Playwright não trouxer o seu.
// Uso: node tools/teste-medicao-tela.js
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x !== undefined ? ' → ' + String(x).slice(0, 400) : '')); };

// fotos (contrato M3b): PNG de 1 x 1 pixel, e uma função que monta o arquivo para setInputFiles
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const fotoArq = (nome, tipo, buf) => ({ name: nome, mimeType: tipo || 'image/png', buffer: buf || PNG1 });

// a demonstração (tools/demo.js) com a meta viewport da tela, como nos outros testes de celular
// só leitura: a demonstração responde que o usuário não pode escrever (o programa lê data.write ao abrir)
function trocaPermissao(html, somenteLeitura) {
  if (!somenteLeitura) return html;
  const antes = 'user: { can: function () { return Promise.resolve(true); } }';
  if (html.indexOf(antes) < 0) throw new Error('trecho de permissão não achado na demonstração');
  return html.replace(antes, 'user: { can: function () { return Promise.resolve(false); } }');
}
// ganchos só da cópia de teste (não da tela): o estado (S) e o redesenho da ficha, que a página não expõe
function ganchos(html) {
  const de = 'var S={';
  if (html.split(de).length !== 2) throw new Error('trecho do estado não achado na demonstração');
  return html.replace(de, 'window.__estado=function(){return S};window.__medRele=function(){return medRele()};window.__toast=function(m,s){return toast(m,s)};' + de);
}
function preparaPagina(tmp, somenteLeitura) {
  const demo = path.join(tmp, 'demo.html');
  execFileSync(process.execPath, [path.join(RAIZ, 'tools/demo.js'), demo], { stdio: 'ignore' });
  const pagina = path.join(tmp, 'medicao.html');
  fs.writeFileSync(pagina, '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + ganchos(trocaPermissao(fs.readFileSync(demo, 'utf8'), somenteLeitura)) + '</body></html>');
  return pagina;
}

async function abreContexto(browser, pagina, largura, altura) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: altura }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto('file://' + pagina);
  await page.waitForSelector('#tab-inicio');
  await sleep(800);
  return { ctx, page, erros };
}

// vai aos projetos e abre a ficha de medição do projeto em orçamento (p4 da demonstração)
async function abreFicha(page) {
  await page.click('#tab-projetos');
  await page.waitForSelector('[data-action="medicao"][data-id="p4"]', { timeout: 8000 });
  await page.click('[data-action="medicao"][data-id="p4"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
}

// janela de novo cômodo: responde as três perguntas e envia (clique duplo quando dblclick é true)
async function preencheJanela(page, nome, dblclick) {
  await page.fill('#med-nome', nome);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="falta"]');
  await page.check('input[name="forma"][value="quatro"]');
  if (dblclick) await page.dblclick('#modal button[type=submit]');
  else await page.click('#modal button[type=submit]');
  await page.waitForFunction(() => document.querySelector('#modal').innerHTML === '', null, { timeout: 5000 });
  await page.waitForSelector('#ficha-med .med-titulo h2', { timeout: 5000 });
}

// quanto a página passa da largura da tela (0 ou menos: sem rolagem para o lado)
const folgaLateral = (page) => page.evaluate(() => { const p = document.querySelector('#ficha-med .panel'); return p ? p.scrollWidth - p.clientWidth : 1; });

async function caso1(browser, pagina) {
  const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
  try {
    await page.click('#tab-projetos');
    await page.waitForSelector('[data-action="medicao"][data-id="p4"]', { timeout: 8000 });
    const botao = (await page.textContent('[data-action="medicao"][data-id="p4"]')).trim();
    ok('1. botão Medição no cartão do projeto em orçamento', botao === 'Medição', botao);
    await page.click('[data-action="medicao"][data-id="p4"]');
    await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
    await page.click('[data-action="med-novo"]');
    await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 5000 });
    await page.click('#modal button[type=submit]');
    await sleep(300);
    const avisos = await page.locator('#modal .med-erro').count();
    const aberta = await page.locator('#modal form[data-form="med-comodo"]').count();
    ok('1. nome e as três perguntas são obrigatórios: quatro avisos e a janela continua aberta', avisos === 4 && aberta === 1, avisos);
    await page.click('[data-action="med-sugestao"][data-nome="Sala"]');
    ok('1. sugestão preenche o nome', (await page.inputValue('#med-nome')) === 'Sala');
    await preencheJanela(page, 'Sala', true);
    ok('1. cômodo criado e aberto', (await page.textContent('#ficha-med .med-titulo h2')).trim() === 'Sala');
    await page.click('[data-action="med-voltar"]');
    const linhas = await page.locator('#ficha-med .med-comodo').count();
    ok('1. clique duplo: um só cômodo na lista', linhas === 1, linhas);
    const linha = await page.textContent('#ficha-med .med-comodo');
    ok('1. selo "Não conferida" e resumo "Sem medidas ainda"', /Não conferida/.test(linha) && /Sem medidas ainda/.test(linha), linha);
    await page.click('[data-action="med-fechar"]');
    ok('1. fechar a ficha esvazia a camada', (await page.locator('#ficha-med .med-ov').count()) === 0);
    const cartao = await page.textContent('[data-action="medicao"][data-id="p4"]');
    ok('1. cartão mostra "Medição (1)"', /Medição \(1\)/.test(cartao), cartao);
    ok('1. sem erro de JavaScript', erros.length === 0, erros.join(' | '));
  } finally { await ctx.close(); }
}

async function caso10(browser, pagina) {
  const { ctx, page, erros } = await abreContexto(browser, pagina, 360, 740);
  try {
    await abreFicha(page);
    const folga1 = await folgaLateral(page);
    ok('10. 360 px: lista de cômodos sem rolagem para o lado', folga1 <= 0, folga1);
    await page.click('[data-action="med-novo"]');
    await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 5000 });
    await preencheJanela(page, '<b>Teste</b>', false);
    await page.click('#ficha-med [data-action="med-mais"]');
    const negrito = await page.locator('#ficha-med b').count();
    const titulo = (await page.textContent('#ficha-med .med-titulo h2')).trim();
    ok('10. nome com <b> aparece como texto, sem negrito', negrito === 0 && titulo === '<b>Teste</b>', titulo + ' / negrito: ' + negrito);
    const folga2 = await folgaLateral(page);
    ok('10. 360 px: cômodo sem rolagem para o lado', folga2 <= 0, folga2);
    ok('10. sem erro de JavaScript', erros.length === 0, erros.join(' | '));
  } finally { await ctx.close(); }
}


// ---------- helpers da parte da nuvem (copiados do molde tools/teste-sem-internet-tela.js) ----------
const { spawn } = require('child_process');
const http = require('http');
let browser = null;
const procs = [];
async function espera(cond, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    try { if (await cond()) return true; } catch (e) { /* ainda carregando */ }
    await sleep(150);
  }
  return false;
}
const novaPagina = (ctx) => ctx.newPage();
async function entra(page, usuario, senha) {
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
  // entrar recarrega a página: a marca some com a página antiga, e aguardaTabs só aceita a nova
  await page.evaluate(() => { window.__paginaAntiga = true; }); await page.click('#kl-ok');
}
async function aguardaTabs(page) {
  await page.waitForFunction(() => !window.__paginaAntiga && !document.getElementById('splash') && document.querySelectorAll('button.tab[role="tab"]').length > 0, null, { timeout: 20000 });
}

// ---------- nuvem: servidor de verdade, repassador que conta e corta pedidos, duas pessoas em dois contextos ----------
// Casos 2 a 5, 7 a 9 e 12 a 16 da rodada M3a2 (o que vale só no servidor). Porta própria: 19700 e 22700.
const DOM = 'klistocch.teste.app';
const USUARIO = 'felipe', SENHA = 'senha-forte-123', ESCRITORIO = 'esc.medicao';
const CLIENTE = 'climedicao01', PROJETO = 'promedicao01', NOME_PROJETO = 'Projeto Medição Teste', NOME_CLIENTE = 'Cliente Medição Teste';
const PROJETO2 = 'promedicao02'; // segundo projeto: o F7 cria o cômodo nele, porque o primeiro já chega ao limite de 20 (correções 3, D1)
const LETRAS = ['a', 'b', 'c', 'd'];

function pedido(porta, metodo, caminho, corpo, extra) {
  return new Promise((res, rej) => {
    const h = Object.assign({ host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https' }, extra || {});
    let b = null;
    if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const q = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (d) => partes.push(d));
      rs.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } res({ s: rs.statusCode, j, h: rs.headers }); });
    });
    q.on('error', rej); q.end(b || undefined);
  });
}
// repassador: "cortado" derruba a conexão; ctl.ops guarda o corpo de cada POST /api/op que chegou ao servidor
function repassador(portaServ, ctl) {
  return http.createServer((q, s) => {
    if (ctl.cortado) { q.socket.destroy(); return; }
    const partes = [];
    q.on('data', (d) => partes.push(d));
    q.on('end', () => {
      const corpo = Buffer.concat(partes);
      if (q.method === 'POST' && q.url.indexOf('/api/op') === 0) ctl.ops.push(corpo.toString('utf8'));
      const h = Object.assign({}, q.headers, { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https' });
      const r = http.request({ host: '127.0.0.1', port: portaServ, method: q.method, path: q.url, headers: h }, (rs) => {
        ctl.rotas.push(q.method + ' ' + q.url.split('?')[0] + ' ' + rs.statusCode);
        s.writeHead(rs.statusCode, rs.headers); rs.pipe(s);
      });
      r.on('error', () => s.destroy());
      r.end(corpo);
    });
  });
}
// pedidos de medição que chegaram ao servidor, em ordem
function medOps(ctl) {
  return ctl.ops.map((s) => { try { return JSON.parse(s); } catch (e) { return null; } }).filter((o) => o && o.coll === 'medicoes');
}
const esperaOps = (ctl, n) => espera(() => medOps(ctl).length >= n, 8000);
// o documento do cômodo no servidor (lido pela conta do administrador, como a tela de cima lê)
async function lerDoc(porta, cookie, id) {
  const r = await pedido(porta, 'GET', '/api/all', undefined, { cookie });
  return ((r.j && r.j.cols && r.j.cols.medicoes) || {})[id] || null;
}
// devolve o documento só se a condição chegou ao servidor; se não chegou, diz o último que foi lido e devolve null
async function esperaDoc(porta, cookie, id, teste, ms) {
  let doc = null;
  const chegou = await espera(async () => { doc = await lerDoc(porta, cookie, id); return !!doc && teste(doc); }, ms || 8000);
  if (!chegou) { console.log('   condição não chegou ao servidor: ' + JSON.stringify(doc ?? null).slice(0, 400)); return null; }
  return doc;
}
const leitura = (page, id) => page.evaluate((i) => { const c = document.getElementById(i); const cartao = c && c.closest('.med-campo'); const l = cartao && cartao.querySelector('.med-leitura'); return l ? l.textContent : null; }, id);
const erroDo = (page, id) => page.evaluate((i) => { const c = document.getElementById(i); const cartao = c && c.closest('.med-campo'); const e = cartao && cartao.querySelector('.med-erro'); return e ? e.textContent : ''; }, id);
const campo = (paredeLetra, f) => 'med-i_parede_' + paredeLetra.toLowerCase() + '-' + (f || 'comp');
async function abreFichaNuvem(page, pid) {
  const p = pid || PROJETO;
  await page.click('#tab-projetos', { timeout: 15000 });
  await page.waitForSelector('[data-action="medicao"][data-id="' + p + '"]', { timeout: 15000 });
  await page.click('[data-action="medicao"][data-id="' + p + '"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 8000 });
}
async function fechaFicha(page) {
  await page.click('#ficha-med [data-action="med-fechar"]', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll('#ficha-med .med-ov').length === 0, null, { timeout: 8000 });
}
// cria um cômodo pela janela (quatro paredes, acabado) e devolve o id que o servidor recebeu
async function criaComodo(page, ctl, nome, pid, forma) {
  await abreFichaNuvem(page, pid);
  await page.click('[data-action="med-novo"]');
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await page.fill('#med-nome', nome);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="acabado"]');
  await page.check('input[name="forma"][value="' + (forma || 'quatro') + '"]');
  await page.click('#modal button[type=submit]');
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
  const ok2 = await espera(() => medOps(ctl).some((o) => o.op === 'set' && o.data && o.data.nome === nome), 8000);
  const o = medOps(ctl).find((x) => x.op === 'set' && x.data && x.data.nome === nome);
  return ok2 && o ? o.id : null;
}
// abre um cômodo que já existe (a outra pessoa entra pela lista)
async function abreComodo(page, nome) {
  await abreFichaNuvem(page);
  await page.locator('#ficha-med .med-comodo', { hasText: nome }).first().click({ timeout: 15000 });
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
}
// estado do aparelho no banco local (o mesmo leitor do molde): a fila tem de estar guardada antes de recarregar sem rede
async function kvLer(page) {
  const s = await page.evaluate(() => new Promise((res) => {
    let semBanco = false;
    const r = indexedDB.open('klistocch');
    r.onupgradeneeded = function () { semBanco = true; r.transaction.abort(); };
    r.onerror = function () { res(semBanco ? JSON.stringify({ estado: null, tela: null }) : 'ERRO'); };
    r.onsuccess = function () {
      const db = r.result;
      if (!db.objectStoreNames.contains('kv')) { db.close(); res(JSON.stringify({ estado: null, tela: null })); return; }
      const tx = db.transaction('kv', 'readonly');
      const st = tx.objectStore('kv');
      const a = st.get('estado'), b = st.get('tela');
      tx.oncomplete = function () { db.close(); res(JSON.stringify({ estado: a.result === undefined ? null : a.result, tela: b.result === undefined ? null : b.result })); };
      tx.onerror = function () { db.close(); res('ERRO'); };
    };
  }));
  if (s === 'ERRO') throw new Error('não consegui ler kv/estado e kv/tela no navegador');
  return JSON.parse(s);
}
// envia a foto crua ao servidor, com a sessão; devolve a resposta (j.id é o nome que o servidor deu)
function pedidoFoto(porta, cookie, buf) {
  return new Promise((res, rej) => {
    const h = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', cookie: cookie, 'content-type': 'image/png', 'content-length': buf.length };
    const q = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: '/api/foto', headers: h }, (rs) => {
      const partes = []; rs.on('data', (d) => partes.push(d));
      rs.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (e) { j = null; } res({ s: rs.statusCode, j: j }); });
    });
    q.on('error', rej); q.end(buf);
  });
}
async function nuvemCasos() {
  const PSERV = 19700 + Math.floor(Math.random() * 40);
  const PPROXY = 22700 + Math.floor(Math.random() * 80);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-nuvem-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: DADOS,
    KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: USUARIO, KLISTOCCH_ADMIN_SENHA: SENHA, KLISTOCCH_BACKUP_DESTINO: 'pasta',
    KLISTOCCH_BACKUP_DIR: DADOS + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_PORTA: String(PSERV), KLISTOCCH_TRAVA_ESPERA_S: '3',
    KLISTOCCH_NOVIDADES: path.join(RAIZ, 'tools', 'novidades-sistema-vazia.json'),
  });
  const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  procs.push(srv);
  let subiu = false;
  for (let i = 0; i < 100 && !subiu; i++) { await sleep(100); try { subiu = (await pedido(PSERV, 'GET', '/api/saude')).s === 200; } catch (e) { /* ligando */ } }
  if (!subiu) throw new Error('o servidor não ligou');
  const login = await pedido(PSERV, 'POST', '/api/login', { usuario: USUARIO, senha: SENHA });
  const cookie = String((login.h['set-cookie'] || [])[0] || '').split(';')[0];
  const cli = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: CLIENTE, data: { nome: NOME_CLIENTE } }, { cookie, 'x-op': 'op-med-cli' });
  const pro = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: PROJETO, data: { nome: NOME_PROJETO, clienteId: CLIENTE, status: 'orcamento' } }, { cookie, 'x-op': 'op-med-pro' });
  const usu = await pedido(PSERV, 'POST', '/api/usuarios', { usuario: ESCRITORIO, senha: SENHA, nome: 'Escritório Medição', perfil: 'escritorio' }, { cookie });
  const pro2 = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: PROJETO2, data: { nome: NOME_PROJETO + ' Dois', clienteId: CLIENTE, status: 'orcamento' } }, { cookie, 'x-op': 'op-med-pro2' });
  if (cli.s !== 200 || pro.s !== 200 || pro2.s !== 200 || usu.s !== 200) throw new Error('não criou os dados de teste: ' + cli.s + ' ' + pro.s + ' ' + pro2.s + ' ' + usu.s);
  const ctl = { cortado: false, ops: [], rotas: [] };
  const proxy = repassador(PSERV, ctl);
  await new Promise((ok2) => proxy.listen(PPROXY, '127.0.0.1', ok2));
  procs.push({ kill: () => proxy.close() });
  const url = 'http://localhost:' + PPROXY + '/';
  browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const A = await novaPagina(ctxA), B = await novaPagina(ctxB);
  await A.goto(url, { waitUntil: 'load' }); await entra(A, USUARIO, SENHA); await aguardaTabs(A);
  await B.goto(url, { waitUntil: 'load' }); await entra(B, ESCRITORIO, SENHA); await aguardaTabs(B);
  const reg = (nome, c, ms) => ok(nome, c, ms);
  const doc = (id, t) => esperaDoc(PSERV, cookie, id, t, 8000);
  const quantos = () => medOps(ctl).length;

  // caso 2 (paredes): quatro paredes com Enter, na ordem, e a leitura em mm e em m
  const id2 = await criaComodo(A, ctl, 'Cozinha Dois');
  const n2 = quantos();
  const medidas2 = ['3520', '2610', '3520', '2600'];
  for (let i = 0; i < 4; i++) { await A.fill('#' + campo(LETRAS[i].toUpperCase()), medidas2[i]); await A.press('#' + campo(LETRAS[i].toUpperCase()), 'Enter'); }
  await esperaOps(ctl, n2 + 4);
  const d2 = id2 ? await doc(id2, (d) => d.i_parede_d && d.i_parede_d.comp === 2600) : null;
  reg('2. quatro paredes gravadas, uma por pedido, com t e rot certos', !!d2 && quantos() === n2 + 4 && LETRAS.every((l, i) => d2['i_parede_' + l] && d2['i_parede_' + l].comp === Number(medidas2[i]) && d2['i_parede_' + l].t === 'parede' && d2['i_parede_' + l].rot === l.toUpperCase()), JSON.stringify(d2));
  reg('2. "3520 mm = 3,52 m" na tela', (await leitura(A, campo('A'))) === '3520 mm = 3,52 m', await leitura(A, campo('A')));
  // caso 2 (altura): a linha em branco da altura recebe 2598 com Enter; o item leva t 'altura' e o número certo
  const altCompA = '#ficha-med input[data-t="altura"][data-campo="comp"]';
  await A.fill(altCompA, '2598'); await A.press(altCompA, 'Enter');
  const altId2 = await A.evaluate(() => { const i = document.querySelector('#ficha-med input[data-t="altura"][data-campo="comp"]'); return i ? i.dataset.item : null; });
  const d2b = id2 && altId2 ? await doc(id2, (d) => d[altId2] && d[altId2].comp === 2598) : null;
  reg('2. altura 2598 gravada no mesmo cômodo, com t altura', !!d2b && d2b[altId2].t === 'altura', JSON.stringify(d2b && d2b[altId2]));
  await fechaFicha(A);

  // caso 3: vírgula, letra, zero, acima de 100000 não gravam e ficam no campo; 3.520 grava 3520
  const id3 = await criaComodo(A, ctl, 'Sala Tres');
  const n3 = quantos();
  const tentativas = [['3,52', 'Digite em milímetros'], ['abc', 'Digite em milímetros'], ['0', 'A medida vai de 1 a 100000 mm.'], ['100001', 'A medida vai de 1 a 100000 mm.']];
  for (const [t, msg] of tentativas) {
    await A.fill('#' + campo('A'), t); await A.press('#' + campo('A'), 'Enter'); await sleep(500);
    const txt = await A.inputValue('#' + campo('A'));
    const erro = await erroDo(A, campo('A'));
    reg('3. "' + t + '" não grava, fica no campo e mostra a mensagem', quantos() === n3 && txt === t && erro.indexOf(msg) === 0, 'ops=' + (quantos() - n3) + ' campo=' + txt + ' msg=' + erro);
  }
  await A.fill('#' + campo('A'), '3.520'); await A.press('#' + campo('A'), 'Enter');
  const d3 = id3 ? await doc(id3, (d) => d.i_parede_a && d.i_parede_a.comp === 3520) : null;
  reg('3. "3.520" grava 3520', !!d3 && quantos() === n3 + 1, JSON.stringify(d3 && d3.i_parede_a));
  await fechaFicha(A);

  // caso 4: aviso de parede fora do comum (menor que 1000 ou maior que 20000 mm). 352 e 252 mostram o aviso (ajuste do diretor, 24/12).
  const id4 = await criaComodo(A, ctl, 'Lavabo Quatro');
  const n4 = quantos();
  const avisoDe = (txt) => espera(() => A.evaluate((t) => { const a = document.querySelector('#ficha-med .med-aviso'); return !!a && a.textContent.indexOf(t) >= 0; }, txt), 4000);
  await A.fill('#' + campo('A'), '352'); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, n4 + 1);
  reg('4. 352 grava e mostra "352 mm são 35 cm. É isso mesmo?"', await avisoDe('352 mm são 35 cm. É isso mesmo?'), 'sem o aviso de parede menor que 1000 mm');
  await A.fill('#' + campo('A'), '252'); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, n4 + 2);
  const mostrou252 = await avisoDe('252 mm são 25 cm. É isso mesmo?');
  reg('4. 252 grava e mostra o aviso da regra (menor que 1000)', mostrou252 && !!id4);
  if (mostrou252) await A.click('#ficha-med .med-aviso button');
  const sumiu = await A.evaluate(() => document.querySelectorAll('#ficha-med .med-aviso').length === 0);
  reg('4. "Está certo" esconde o aviso', sumiu);
  await fechaFicha(A);

  // caso 5: apagar grava null e apagado; medir de novo manda null nos campos que sobraram do tipo
  const id5 = await criaComodo(A, ctl, 'Corredor Cinco');
  await A.fill('#' + campo('A'), '3520'); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, quantos() + 1);
  await A.click('#ficha-med [data-chave="i_parede_a"]');
  await A.fill('#med-i_parede_a-compBaixo', '1800'); await A.press('#med-i_parede_a-compBaixo', 'Enter');
  const baixo5 = await doc(id5, (d) => d.i_parede_a && d.i_parede_a.compBaixo === 1800);
  reg('5. "junto ao piso" de 1800 gravado antes de apagar a parede', !!baixo5, JSON.stringify(baixo5 && baixo5.i_parede_a));
  await A.fill('#med-i_parede_a-compBaixo', ''); await A.press('#med-i_parede_a-compBaixo', 'Enter');
  await doc(id5, (d) => d.i_parede_a && d.i_parede_a.compBaixo == null);
  await A.fill('#' + campo('A'), ''); const n5 = quantos(); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, n5 + 1);
  const corpo5 = medOps(ctl)[n5] || {};
  const pa5 = corpo5.data && corpo5.data.i_parede_a;
  reg('5. campo limpo manda null e apagado:true', !!pa5 && pa5.comp === null && pa5.apagado === true, JSON.stringify(pa5));
  const d5 = id5 ? await doc(id5, (d) => d.i_parede_a && d.i_parede_a.apagado === true) : null;
  reg('5. no servidor a parede A fica apagada, sem comp', !!d5 && d5.i_parede_a.comp == null, JSON.stringify(d5 && d5.i_parede_a));
  await A.fill('#' + campo('A'), '2000'); const n5b = quantos(); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, n5b + 1);
  await sleep(400);
  const voltou5 = await A.inputValue('#med-i_parede_a-compBaixo');
  reg('5. o "junto ao piso" de 1800 não volta na tela ao medir de novo', voltou5 === '', 'campo=' + voltou5);
  const pa5b = (medOps(ctl)[n5b] || {}).data;
  reg('5. medir de novo manda null em compBaixo, compAlto e obs', !!pa5b && !!pa5b.i_parede_a && pa5b.i_parede_a.compBaixo === null && pa5b.i_parede_a.compAlto === null && pa5b.i_parede_a.obs === null && pa5b.i_parede_a.comp === 2000, JSON.stringify(pa5b));
  await fechaFicha(A);

  // correções 5, a4 (caso 5 "outra forma" pela tela, na nuvem): + Parede, comp 2000, junto ao piso 1800, Remover em dois toques, + Parede e medir 2000.
  // O pedido que sai da tela tem de levar compBaixo null, e o servidor fica com comp 2000, sem apagado e sem junto ao piso.
  const id5c = await criaComodo(A, ctl, 'Corredor Nulo', PROJETO2, 'outra');
  await A.click('[data-action="med-parede-mais"]');
  await A.fill('#' + campo('A'), '2000'); await A.press('#' + campo('A'), 'Enter');
  await doc(id5c, (d) => d.i_parede_a && d.i_parede_a.comp === 2000);
  await A.click('#ficha-med [data-action="med-mais"][data-chave="i_parede_a"]');
  await A.fill('#med-i_parede_a-compBaixo', '1800'); await A.press('#med-i_parede_a-compBaixo', 'Enter');
  const baixo5c = await doc(id5c, (d) => d.i_parede_a && d.i_parede_a.compBaixo === 1800);
  reg('correções 5 (a4). "junto ao piso" 1800 chega ao servidor antes de remover', !!baixo5c, JSON.stringify(baixo5c && baixo5c.i_parede_a));
  const rem5c = '#ficha-med [data-action="med-remover"][data-rot="A"]';
  await A.click(rem5c); await A.click(rem5c);
  const apagou5c = await doc(id5c, (d) => d.i_parede_a && d.i_parede_a.apagado === true);
  reg('correções 5 (a4). Remover em dois toques grava apagado no servidor', !!apagou5c, JSON.stringify(apagou5c && apagou5c.i_parede_a));
  await A.click('[data-action="med-parede-mais"]');
  const n5c = quantos();
  await A.fill('#' + campo('A'), '2000'); await A.press('#' + campo('A'), 'Enter');
  await esperaOps(ctl, n5c + 1);
  const pa5c = (medOps(ctl)[n5c] || {}).data;
  reg('correções 5 (a4). o pedido que sai da tela manda compBaixo null ao medir de novo', !!pa5c && !!pa5c.i_parede_a && pa5c.i_parede_a.compBaixo === null, JSON.stringify(pa5c && pa5c.i_parede_a));
  const doc5c = await doc(id5c, (d) => d.i_parede_a && d.i_parede_a.comp === 2000 && d.i_parede_a.apagado !== true && d.i_parede_a.compBaixo == null);
  reg('correções 5 (a4). servidor com comp 2000, sem apagado e sem "junto ao piso"', !!doc5c, JSON.stringify(doc5c && doc5c.i_parede_a));
  await fechaFicha(A);

  // caso 7: duas pessoas; B digita na parede C enquanto A grava a parede A
  const id7 = await criaComodo(A, ctl, 'Dois Contextos');
  await abreComodo(B, 'Dois Contextos');
  await A.fill('#' + campo('A'), '3520');
  await B.fill('#' + campo('C'), '2000');
  await A.press('#' + campo('A'), 'Enter');
  const viu7 = await espera(() => B.evaluate(() => document.getElementById('med-i_parede_a-comp').value === '3520'), 8000);
  const focoB = await B.evaluate(() => document.activeElement && document.activeElement.id);
  const valB = await B.inputValue('#' + campo('C'));
  reg('7. B mantém o foco e o texto na parede C enquanto A grava a A (B viu a gravação de A)', focoB === campo('C') && valB === '2000' && viu7, focoB + ' / ' + valB + ' / viu=' + viu7);
  await B.press('#' + campo('C'), 'Enter');
  const d7 = id7 ? await doc(id7, (d) => d.i_parede_a && d.i_parede_c && d.i_parede_a.comp === 3520 && d.i_parede_c.comp === 2000) : null;
  reg('7. os dois valores estão no servidor', !!d7, JSON.stringify(d7));
  await fechaFicha(B); await fechaFicha(A);

  // caso 8: A tem o campo B aberto; B grava B; A grava com a rev de antes: o servidor guarda o valor do outro em antes
  const id8 = await criaComodo(A, ctl, 'Conflito Oito');
  await A.fill('#' + campo('B'), '2600'); await A.press('#' + campo('B'), 'Enter');
  await abreComodo(B, 'Conflito Oito');
  await A.click('#' + campo('B'));
  await B.fill('#' + campo('B'), '2700'); await B.press('#' + campo('B'), 'Enter');
  await doc(id8, (d) => d.i_parede_b && d.i_parede_b.comp === 2700);
  // sentinela na tela de A: a parede D (que A não toca) mostra 1111 quando A já recebeu a gravação de B
  await B.fill('#' + campo('D'), '1111'); await B.press('#' + campo('D'), 'Enter');
  const sent8 = await espera(() => A.evaluate(() => document.getElementById('med-i_parede_d-comp').value === '1111'), 8000);
  await A.fill('#' + campo('B'), '2650'); await A.press('#' + campo('B'), 'Enter');
  const d8 = id8 ? await doc(id8, (d) => d.i_parede_b && d.i_parede_b.comp === 2650 && Array.isArray(d.i_parede_b.antes) && d.i_parede_b.antes.some((l) => l.valor === 2700)) : null;
  reg('8. no servidor, antes guarda o valor 2700 que B gravou (A viu a sentinela da parede D)', !!d8 && sent8, JSON.stringify(d8 && d8.i_parede_b) + ' sentinela=' + sent8);
  await fechaFicha(A); await fechaFicha(B);

  // caso 9: página escondida com texto não salvo grava
  const id9 = await criaComodo(A, ctl, 'Escondida Nove');
  const n9 = quantos();
  await A.fill('#' + campo('A'), '1234');
  await A.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  const d9 = id9 ? await doc(id9, (d) => d.i_parede_a && d.i_parede_a.comp === 1234) : null;
  reg('9. página escondida grava o texto não salvo', !!d9 && quantos() === n9 + 1, quantos() - n9);
  await A.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); });
  await fechaFicha(A);

  // caso 12: texto inválido sobrevive a outro redesenho; "‹ Cômodos" não sai no primeiro toque
  const id12 = await criaComodo(A, ctl, 'Rascunho Doze');
  await A.fill('#' + campo('A'), '3,52');
  await A.click('#ficha-med [data-chave="i_parede_a"]');
  const v12 = await A.inputValue('#' + campo('A'));
  const e12 = await erroDo(A, campo('A'));
  reg('12. "3,52" sobrevive ao "Mais medidas" com a mensagem', v12 === '3,52' && e12.indexOf('Digite em milímetros') === 0, v12 + ' / ' + e12);
  await A.click('#ficha-med [data-action="med-voltar"]');
  const ficou = await A.evaluate(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); const f = document.getElementById('med-faixa'); return !!h && !!f && f.textContent.indexOf('Falta salvar: Parede A') === 0; });
  reg('12. "‹ Cômodos" não sai no primeiro toque e a faixa diz o que falta', ficou);
  await A.click('#ficha-med [data-action="med-voltar"]');
  const saiu12 = await espera(() => A.evaluate(() => !!document.querySelector('#ficha-med .med-lista') || !!document.querySelector('#ficha-med .med-vazio')), 4000);
  reg('12. o segundo toque sai e descarta o rascunho', saiu12);
  await fechaFicha(A);

  // caso 13: campo em foco e o botão Fechar acionado por script: o valor chega ao servidor
  const id13 = await criaComodo(A, ctl, 'Fechar Treze');
  await A.fill('#' + campo('A'), '3520');
  await A.evaluate(() => document.querySelector('#ficha-med [data-action="med-fechar"]').click());
  const d13 = id13 ? await doc(id13, (d) => d.i_parede_a && d.i_parede_a.comp === 3520) : null;
  reg('13. Fechar com o campo em foco grava o valor', !!d13);

  // caso 14: parede que ninguém tinha medido: B grava, A (que entrou antes) grava depois e antes guarda o de B
  const id14 = await criaComodo(A, ctl, 'Antes Quatorze');
  await A.click('#' + campo('D'));
  await abreComodo(B, 'Antes Quatorze');
  await B.fill('#' + campo('D'), '2000'); await B.press('#' + campo('D'), 'Enter');
  await doc(id14, (d) => d.i_parede_d && d.i_parede_d.comp === 2000);
  // sentinela na tela de A: a parede C (que A não toca) mostra 1111 quando A já recebeu a gravação de B
  await B.fill('#' + campo('C'), '1111'); await B.press('#' + campo('C'), 'Enter');
  const sent14 = await espera(() => A.evaluate(() => document.getElementById('med-i_parede_c-comp').value === '1111'), 8000);
  await A.fill('#' + campo('D'), '2100'); await A.press('#' + campo('D'), 'Enter');
  const d14 = id14 ? await doc(id14, (d) => d.i_parede_d && d.i_parede_d.comp === 2100 && Array.isArray(d.i_parede_d.antes) && d.i_parede_d.antes.some((l) => l.valor === 2000)) : null;
  reg('14. parede nunca medida: antes guarda o 2000 de B (A viu a sentinela da parede C)', !!d14 && sent14, JSON.stringify(d14 && d14.i_parede_d) + ' sentinela=' + sent14);
  await fechaFicha(A); await fechaFicha(B);

  // caso 15: A entra e sai do campo sem digitar; B muda o valor no meio: nada sai de A e A passa a mostrar o valor de B
  const id15 = await criaComodo(A, ctl, 'Sem Digitar Quinze');
  await abreComodo(B, 'Sem Digitar Quinze');
  await A.click('#' + campo('C'));
  await B.fill('#' + campo('C'), '2000'); await B.press('#' + campo('C'), 'Enter');
  // sentinela: a parede D (que A não toca) mostra 1111 só quando A já recebeu também a mudança de C
  await B.fill('#' + campo('D'), '1111'); await B.press('#' + campo('D'), 'Enter');
  await espera(() => A.evaluate(() => document.getElementById('med-i_parede_d-comp').value === '1111'), 10000);
  const n15 = quantos();
  await A.click('#ficha-med #med-faixa');
  await sleep(2000);
  const mostra15 = await espera(() => A.evaluate(() => document.getElementById('med-i_parede_c-comp').value === '2000'), 8000);
  reg('15. sem digitar, nada sai do campo e ele mostra o valor de B', quantos() === n15 && mostra15, quantos() - n15);
  await fechaFicha(A); await fechaFicha(B);

  // caso 16: com a ficha aberta, klAlteracaoPendente é verdadeiro; o Esc com janela aberta fecha só a janela
  const id16 = await criaComodo(A, ctl, 'Esc Dezesseis');
  const pend1 = await A.evaluate(() => window.klAlteracaoPendente());
  await A.click('[data-action="med-editar"]');
  await A.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 5000 });
  await A.keyboard.press('Escape');
  await sleep(300);
  const fica16 = await A.evaluate(() => document.getElementById('modal').innerHTML === '' && document.querySelectorAll('#ficha-med .med-ov').length === 1);
  reg('16. Esc com janela aberta fecha só a janela', fica16);
  await A.keyboard.press('Escape');
  await A.waitForFunction(() => document.querySelectorAll('#ficha-med .med-ov').length === 0, null, { timeout: 5000 }).catch(() => null);
  const pend2 = await A.evaluate(() => window.klAlteracaoPendente());
  reg('16. klAlteracaoPendente verdadeiro com a ficha aberta e falso depois de fechar', pend1 === true && pend2 === false, pend1 + ' / ' + pend2);
  // caso 6: sem rede, cômodo criado e medido; recarrega sem rede e tudo está lá; religa: tudo chega uma vez
  ctl.cortado = true; await ctxA.setOffline(true);
  await abreFichaNuvem(A);
  await A.click('[data-action="med-novo"]');
  await A.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await A.fill('#med-nome', 'Offline Seis');
  await A.check('input[name="ac_paredes"][value="acabadas"]');
  await A.check('input[name="ac_piso"][value="acabado"]');
  await A.check('input[name="forma"][value="quatro"]');
  await A.click('#modal button[type=submit]');
  await A.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Offline Seis'; }, null, { timeout: 15000 });
  await A.fill('#' + campo('A'), '1717'); await A.press('#' + campo('A'), 'Enter');
  await A.fill('#ficha-med input[data-t="altura"][data-campo="comp"]', '2727');
  await A.press('#ficha-med input[data-t="altura"][data-campo="comp"]', 'Enter');
  const guardouOff = await espera(() => A.evaluate(() => /guardados neste aparelho/.test((document.getElementById('med-faixa') || {}).textContent || '')), 8000);
  const bateN6 = await espera(() => A.evaluate(() => { const n = KlNet.naFila(), tx = (document.getElementById('med-faixa') || {}).textContent || ''; return n > 0 && tx.indexOf(n + (n === 1 ? ' item guardado' : ' itens guardados')) === 0; }), 8000);
  const nFila6 = await A.evaluate(() => KlNet.naFila());
  reg('6. sem rede, a faixa conta os itens guardados neste aparelho, e o número é o da fila', guardouOff && bateN6, 'fila=' + nFila6 + ' faixa=' + await A.evaluate(() => (document.getElementById('med-faixa') || {}).textContent));
  const guardou6 = await espera(async () => JSON.stringify(await kvLer(A)).indexOf('2727') >= 0, 10000);
  reg('6. a fila sem rede está guardada no aparelho antes do recarregar', guardou6);
  await A.reload({ waitUntil: 'load' });
  await aguardaTabs(A);
  await abreFichaNuvem(A);
  await A.locator('#ficha-med .med-comodo', { hasText: 'Offline Seis' }).first().click({ timeout: 15000 });
  await A.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Offline Seis'; }, null, { timeout: 15000 });
  const vA6 = await A.inputValue('#' + campo('A')), vAlt6 = await A.inputValue('#ficha-med input[data-t="altura"][data-campo="comp"]');
  reg('6. recarregada sem rede: a parede A e a altura estão lá', vA6 === '1717' && vAlt6 === '2727', vA6 + ' / ' + vAlt6);
  ctl.cortado = false; await ctxA.setOffline(false);
  const tudo6 = await espera(() => A.evaluate(() => /Tudo salvo no servidor/.test((document.getElementById('med-faixa') || {}).textContent || '')), 25000);
  await sleep(1500);
  const setN6 = medOps(ctl).filter((o) => o.op === 'set' && o.data && o.data.nome === 'Offline Seis').length;
  const cid6 = (medOps(ctl).find((o) => o.op === 'set' && o.data && o.data.nome === 'Offline Seis') || {}).id;
  const ops6 = (p) => medOps(ctl).filter((o) => o.id === cid6 && JSON.stringify(o).indexOf(p) >= 0).length;
  reg('6. religa: o cômodo chega uma vez ao servidor', setN6 === 1, setN6);
  reg('6. religa: cada medida chega uma vez', ops6('"comp":1717') === 1 && ops6('"comp":2727') === 1, ops6('"comp":1717') + ' / ' + ops6('"comp":2727') + ' || ' + medOps(ctl).filter((o) => JSON.stringify(o).indexOf('"comp":1717') >= 0 || JSON.stringify(o).indexOf('"comp":2727') >= 0).map((o) => JSON.stringify(o).slice(0, 260)).join(' || '));
  reg('6. religa: a faixa diz "Tudo salvo no servidor."', tudo6);
  await fechaFicha(A);

  // correções 2, ponto 1 (teste 3): sessão vencida com texto digitado; o aviso sobrevive ao login, aparece uma vez e não volta na segunda recarga
  await criaComodo(A, ctl, 'Sessao Perdida Nuvem');
  await espera(() => A.evaluate(() => !window.KlNet || !KlNet.naFila || KlNet.naFila() === 0), 8000);
  await A.fill('#' + campo('A'), '1600');
  await ctxA.clearCookies();
  await A.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
  await A.waitForSelector('#kl-u', { timeout: 15000 });
  await entra(A, USUARIO, SENHA);
  await aguardaTabs(A);
  const avisou1 = await espera(() => A.evaluate(() => { const t = document.getElementById('toast'); return !!t && /A sessão tinha vencido/.test(t.textContent) && /1600/.test(t.textContent); }), 15000);
  const guardado1 = await A.evaluate(() => sessionStorage.getItem('kl_med_perdido'));
  await A.reload({ waitUntil: 'load' }); await aguardaTabs(A); await sleep(2000);
  const avisou2 = await A.evaluate(() => { const t = document.getElementById('toast'); return !!t && /A sessão tinha vencido/.test(t.textContent); });
  reg('correções 2 (1). depois do login o aviso aparece, sai do armazenamento da aba e não volta na segunda recarga', avisou1 && guardado1 === null && !avisou2, 'aviso=' + avisou1 + ' guardado=' + guardado1 + ' segunda=' + avisou2);

  // caso 11: perfil Escritório mede: B grava a parede A de um cômodo que A criou (o campo não está travado)
  const id11 = await criaComodo(A, ctl, 'Escritorio Onze');
  await abreComodo(B, 'Escritorio Onze');
  const trav11 = await B.getAttribute('#' + campo('A'), 'readonly');
  await B.fill('#' + campo('A'), '1400'); await B.press('#' + campo('A'), 'Enter');
  const d11 = id11 ? await doc(id11, (d) => d.i_parede_a && d.i_parede_a.comp === 1400) : null;
  reg('11. perfil Escritório mede: campo livre e parede A no servidor', trav11 === null && !!d11, 'readonly=' + trav11 + ' ' + JSON.stringify(d11 && d11.i_parede_a));
  await fechaFicha(B); await fechaFicha(A);

  // caso 17: altura: "onde" antes da medida; esvaziar e preencher de novo usa o mesmo item; remover
  const id17 = await criaComodo(A, ctl, 'Altura Dezessete');
  const altSel = (c) => '#ficha-med input[data-t="altura"][data-campo="' + c + '"]';
  const altItem = () => A.evaluate(() => { const i = document.querySelector('#ficha-med input[data-t="altura"]'); return i ? i.dataset.item : null; });
  await A.fill(altSel('onde'), 'Atrás da porta'); await A.press(altSel('onde'), 'Enter');
  const item17 = await altItem();
  const d17a = id17 && item17 ? await doc(id17, (d) => d[item17] && d[item17].onde === 'Atrás da porta' && d[item17].comp == null) : null;
  reg('17. "onde" antes da medida cria o item, sem medida', !!d17a && d17a[item17].t === 'altura', JSON.stringify(item17 && d17a && d17a[item17]));
  await A.fill(altSel('comp'), '2598'); await A.press(altSel('comp'), 'Enter');
  const d17b = id17 && item17 ? await doc(id17, (d) => d[item17] && d[item17].comp === 2598 && d[item17].onde === 'Atrás da porta') : null;
  reg('17. medida depois do "onde" usa o mesmo item', !!d17b && (await altItem()) === item17 && (await A.locator(altSel('comp')).count()) === 1, JSON.stringify(d17b && d17b[item17]));
  await A.fill(altSel('comp'), ''); await A.press(altSel('comp'), 'Enter');
  await A.fill(altSel('onde'), ''); await A.press(altSel('onde'), 'Enter');
  const d17c = id17 ? await doc(id17, (d) => d[item17] && d[item17].apagado === true) : null;
  reg('17. esvaziar medida e "onde" apaga o item, e a linha fica em branco com o mesmo id', !!d17c && (await altItem()) === item17, JSON.stringify(d17c && d17c[item17]));
  await A.fill(altSel('comp'), '2600'); await A.press(altSel('comp'), 'Enter');
  const d17d = id17 ? await doc(id17, (d) => d[item17] && d[item17].comp === 2600 && d[item17].apagado !== true) : null;
  reg('17. preencher de novo usa o mesmo item', !!d17d && (await altItem()) === item17, JSON.stringify(d17d && d17d[item17]));
  const rem17 = '#ficha-med [data-action="med-remover"][data-t="altura"]';
  await A.click(rem17);
  const rot17 = (await A.textContent(rem17)).trim();
  reg('17. Remover: o primeiro toque pede confirmação', rot17 === 'Remover?', rot17);
  await A.click(rem17);
  const d17e = id17 ? await doc(id17, (d) => d[item17] && d[item17].apagado === true) : null;
  reg('17. Remover: o segundo toque grava o item como apagado', !!d17e, JSON.stringify(d17e && d17e[item17]));
  reg('17. Remover: a linha sai da tela', (await A.locator(altSel('comp')).count()) === 0);
  await fechaFicha(A);
  // ---------- fotos (contrato M3b), pelo servidor de verdade ----------
  const fotoDoc = (d) => Object.keys(d).filter((k) => k.indexOf('i_') === 0 && d[k] && d[k].t === 'foto' && d[k].apagado !== true);
  // F1: duas fotos sem rede, uma com legenda digitada e outra com a sugestão "Parede A"; recarrega sem rede; religa
  const idF = await criaComodo(A, ctl, 'Fotos Sem Rede');
  ctl.cortado = true; await ctxA.setOffline(true);
  await A.click('#ficha-med [data-action="med-foto-add"]');
  await A.setInputFiles('#med-add', [fotoArq('foto-um.png'), fotoArq('foto-dois.png')]);
  const doisNaTela = await espera(() => A.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 2), 20000);
  reg('F1 sem rede: as duas fotos aparecem na ficha', doisNaTela);
  const legIds = await A.evaluate(() => Array.from(document.querySelectorAll('#ficha-med input[data-campo="legenda"]')).map((i) => i.id));
  await A.fill('#' + legIds[0], 'Vista geral'); await A.press('#' + legIds[0], 'Enter');
  await A.locator('#ficha-med .med-foto-cartao').nth(1).locator('select[data-foto-item]').selectOption('Parede A');
  await sleep(500);
  await A.reload({ waitUntil: 'load' }); await aguardaTabs(A);
  await abreComodo(A, 'Fotos Sem Rede');
  const duasDeNovo = await espera(() => A.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 2), 15000);
  const legDeNovo = await A.evaluate(() => Array.from(document.querySelectorAll('#ficha-med input[data-campo="legenda"]')).map((i) => i.value));
  const srcsF = await A.evaluate(() => Array.from(document.querySelectorAll('#ficha-med img[data-med-foto]')).map((i) => i.getAttribute('src') || ''));
  reg('F1 recarregada sem rede: duas fotos e a legenda digitada', duasDeNovo && legDeNovo.indexOf('Vista geral') >= 0, JSON.stringify({ legDeNovo, srcsF }));
  const idsFotosF = await A.evaluate(() => Array.from(document.querySelectorAll('#ficha-med img[data-med-foto]')).map((i) => i.dataset.medFoto));
  ctl.cortado = false; await ctxA.setOffline(false);
  const tudoF = await espera(() => A.evaluate(() => /Tudo salvo no servidor/.test((document.getElementById('med-faixa') || {}).textContent || '')), 30000);
  const dF = idF ? await doc(idF, (d) => fotoDoc(d).length === 2 && fotoDoc(d).every((k) => /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/.test(d[k].foto))) : null;
  const legF = dF ? fotoDoc(dF).map((k) => dF[k].legenda).sort() : [];
  reg('F1 religa: duas fotos no servidor, com nome do servidor (nenhum tmp-) e as legendas certas', tudoF && !!dF && JSON.stringify(legF) === JSON.stringify(['Parede A', 'Vista geral']), JSON.stringify(dF && fotoDoc(dF).map((k) => dF[k])));
  const paredeF = dF ? fotoDoc(dF).find((k) => dF[k].legenda === 'Parede A') : null;
  reg('F1 "Parede A" grava também a parede A', !!paredeF && dF[paredeF].parede === 'A', JSON.stringify(paredeF && dF[paredeF]));
  const opParede = medOps(ctl).map((o) => o.data && Object.values(o.data).find((x) => x && x.legenda === 'Parede A')).find((x) => !!x);
  reg('F1 a gravação da legenda "Parede A" não manda foto', !!opParede && !('foto' in opParede), JSON.stringify(opParede));
  const blobsF = dF ? await Promise.all(fotoDoc(dF).map((k) => pedido(PSERV, 'GET', '/blob/' + encodeURIComponent(dF[k].foto), undefined, { cookie }))) : [];
  reg('F1 os dois arquivos abrem no servidor (200)', blobsF.length === 2 && blobsF.every((r) => r.s === 200), blobsF.map((r) => r.s).join(','));
  // F3: remover (dois toques): o item fica apagado e a foto sai de /blob
  const remF = idsFotosF[0];
  const fotoRem = dF && dF[remF] ? dF[remF].foto : null;
  const botRem = '#ficha-med [data-action="med-foto-remover"][data-item="' + remF + '"]';
  await A.click(botRem);
  const rotRem = (await A.textContent(botRem)).trim();
  reg('F3 remover foto: o primeiro toque pede confirmação', rotRem === 'Remover?', rotRem);
  await A.click(botRem);
  const dRem = idF ? await doc(idF, (d) => d[remF] && d[remF].apagado === true) : null;
  reg('F3 remover foto: o segundo toque grava o item como apagado', !!dRem, JSON.stringify(dRem && dRem[remF]));
  const sumiuF = fotoRem ? await espera(async () => (await pedido(PSERV, 'GET', '/blob/' + encodeURIComponent(fotoRem), undefined, { cookie })).s === 404, 20000) : false;
  reg('F3 remover foto: a foto sai de /blob (404) depois', sumiuF);
  await fechaFicha(A);

  // F4: 41 fotos: 39 pela API num lote só; a tela recebe a 40ª e a 41ª, entra uma e diz que uma ficou de fora
  const idL = await criaComodo(A, ctl, 'Limite Fotos');
  const fApi = await pedidoFoto(PSERV, cookie, PNG1);
  const nomeApi = fApi.j && fApi.j.id;
  const loteF4 = {};
  for (let i = 0; i < 39; i++) loteF4['i_f' + String(i).padStart(7, '0')] = { t: 'foto', foto: nomeApi, legenda: null };
  const lotF4 = await pedido(PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: idL, data: loteF4 }, { cookie, 'x-op': 'op-med-lote-fotos' });
  reg('F4 39 fotos pela API num lote só', lotF4.s === 200 && !!nomeApi, lotF4.s + ' ' + String(nomeApi));
  await A.reload({ waitUntil: 'load' }); await aguardaTabs(A); await abreComodo(A, 'Limite Fotos');
  const trintaNove = await espera(() => A.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 39), 15000);
  await A.click('#ficha-med [data-action="med-foto-add"]');
  await A.setInputFiles('#med-add', [fotoArq('quarenta.png'), fotoArq('quarenta-e-uma.png')]);
  const deFora = await espera(() => A.evaluate(() => /ficou de fora/.test(document.body.innerText)), 20000);
  const quarenta = idL ? await doc(idL, (d) => fotoDoc(d).length === 40) : null;
  reg('F4 41 fotos: entra uma só e a tela diz que uma ficou de fora', trintaNove && deFora && !!quarenta, 'tela39=' + trintaNove + ' de fora=' + deFora + ' servidor40=' + !!quarenta);
  await fechaFicha(A);

  // F5: 200 itens: 199 anotações por uma gravação pela API; a 200ª pela tela; a tela para e avisa
  const idD = await criaComodo(A, ctl, 'Duzentos Itens');
  const lote200 = {};
  for (let i = 0; i < 199; i++) lote200['i_n' + String(i).padStart(7, '0')] = { t: 'nota', texto: 'nota ' + i };
  const lot200 = await pedido(PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: idD, data: lote200 }, { cookie, 'x-op': 'op-med-lote-199' });
  await A.reload({ waitUntil: 'load' }); await aguardaTabs(A); await abreComodo(A, 'Duzentos Itens');
  const n199 = await espera(() => A.evaluate(() => document.querySelectorAll('#ficha-med textarea[data-t="nota"]').length === 199), 15000);
  reg('F5 199 anotações pela API aparecem e ainda há + Anotação', lot200.s === 200 && n199 && (await A.locator('#ficha-med [data-action="med-nota-mais"]').count()) === 1, lot200.s);
  await A.click('#ficha-med [data-action="med-nota-mais"]');
  await A.keyboard.type('a ducentésima');
  await A.locator('#ficha-med textarea[data-t="nota"]').last().blur();
  const parou200 = await espera(() => A.evaluate(() => /chegou a 200 itens/.test(document.body.innerText) && !document.querySelector('#ficha-med [data-action="med-nota-mais"]')), 15000);
  reg('F5 com 200 itens: + Anotação some e a tela avisa', parou200);
  await fechaFicha(A);

  // F6: trocar de cômodo com a câmera aberta: a foto que chega vai para o cômodo em que a pessoa estava
  const idCam = await criaComodo(A, ctl, 'Camera Seis');
  await A.click('#ficha-med [data-action="med-foto-cam"]');
  await A.setInputFiles('#med-cam', [fotoArq('camera.png')]);
  await A.click('#ficha-med [data-action="med-voltar"]');
  await A.locator('#ficha-med .med-comodo', { hasText: 'Fotos Sem Rede' }).first().click({ timeout: 8000 });
  const cam6 = idCam ? await doc(idCam, (d) => fotoDoc(d).length === 1) : null;
  reg('F6 trocar de cômodo com a câmera aberta: a foto vai para o cômodo de origem', !!cam6, JSON.stringify(cam6 && fotoDoc(cam6)));
  await fechaFicha(A);

  // F7: arquivo que não é imagem: a mensagem diz qual foi e a outra entra
  // F7 vai ao segundo projeto: o primeiro já tem 20 cômodos (limite da tela) desde o bloco F1 (correções 3, D1)
  const idTxt = await criaComodo(A, ctl, 'Arquivo Texto', PROJETO2);
  await A.click('#ficha-med [data-action="med-foto-add"]');
  await A.setInputFiles('#med-add', [fotoArq('nota.txt', 'text/plain', Buffer.from('isto nao e foto')), fotoArq('ok.png')]);
  const msgT = await espera(() => A.evaluate(() => document.body.innerText.indexOf('Foto 1 de 2: Formato de foto') >= 0), 15000);
  const entrouT = await espera(() => A.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 1), 15000);
  const dTxt = idTxt ? await doc(idTxt, (d) => fotoDoc(d).length === 1) : null;
  reg('F7 arquivo que não é imagem: a mensagem diz qual foi e a outra entra', msgT && entrouT && !!dTxt, 'mensagem=' + msgT + ' tela=' + entrouT + ' servidor=' + !!dTxt);
  await fechaFicha(A);
  void id16;
  await ctxA.close(); await ctxB.close();
}

// ---------- M3a3 na demonstração: + Parede, saída com rascunho, erro de gravação, só leitura, altura, anotação, capturas ----------
// cria um cômodo pela janela (forma 'quatro' ou 'outra') e espera o título dele na ficha
async function criaComodoDemo(page, nome, forma) {
  await page.click('[data-action="med-novo"]');
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 5000 });
  await page.fill('#med-nome', nome);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="acabado"]');
  await page.check('input[name="forma"][value="' + (forma || 'quatro') + '"]');
  await page.click('#modal button[type=submit]');
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 5000 });
}
async function casosExtras(browser, pagina, tmp) {
  // A. + Parede: foco no campo novo; Enter no último campo medido tira o foco; Remover só na parede acrescentada
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await abreFicha(page);
      await criaComodoDemo(page, 'Outra Forma', 'outra');
      await page.click('[data-action="med-parede-mais"]');
      const foco1 = await page.evaluate(() => document.activeElement && document.activeElement.id);
      ok('M3a2. + Parede põe o foco no campo da parede A', foco1 === 'med-i_parede_a-comp', foco1);
      await page.fill('#med-i_parede_a-comp', '2000');
      await page.press('#med-i_parede_a-comp', 'Enter');
      const foco2 = await page.evaluate(() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.t);
      ok('M3a2. Enter na parede A leva o foco à próxima medida visível (a linha de altura em branco)', foco2 === 'altura', foco2);
      await page.keyboard.press('Enter');
      const foco2b = await page.evaluate(() => document.activeElement && document.activeElement.tagName);
      ok('M3a2. Enter no último campo de medida tira o foco', foco2b === 'BODY', foco2b);
      await page.click('[data-action="med-parede-mais"]');
      const foco3 = await page.evaluate(() => document.activeElement && document.activeElement.id);
      ok('M3a2. segundo + Parede põe o foco na parede B', foco3 === 'med-i_parede_b-comp', foco3);
      await page.click('[data-action="med-remover"][data-rot="B"]');
      const rot1 = (await page.textContent('[data-action="med-remover"][data-rot="B"]')).trim();
      ok('M3a3. Remover da parede extra pede confirmação no primeiro toque', rot1 === 'Remover?', rot1);
      await page.click('[data-action="med-remover"][data-rot="B"]');
      ok('M3a3. o segundo toque tira a parede extra da tela', (await page.locator('#med-i_parede_b-comp').count()) === 0);
      ok('M3a3. a parede A continua com o valor 2000', (await page.inputValue('#med-i_parede_a-comp')) === '2000');
      ok('M3a3. sem erro de JavaScript (+ Parede e Remover)', erros.length === 0, erros.join(' | '));
    } finally { await ctx.close(); }
  }

  // B. saída com rascunho: o primeiro toque em "‹ Cômodos" mostra "Sair sem salvar"; o segundo descarta e sai
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await abreFicha(page);
      await criaComodoDemo(page, 'Sair Sem Salvar', 'quatro');
      await page.fill('#med-i_parede_a-comp', '3,52');
      await page.click('#ficha-med [data-action="med-voltar"]');
      const rotulo = (await page.textContent('#ficha-med [data-action="med-voltar"]')).trim();
      const faixa = (await page.textContent('#med-faixa')).trim();
      ok('M3a2. primeiro toque: o botão vira "Sair sem salvar"', rotulo === 'Sair sem salvar', rotulo);
      ok('M3a2. primeiro toque: a faixa diz o que falta', faixa.indexOf('Falta salvar: Parede A') === 0, faixa);
      await page.click('#ficha-med [data-action="med-voltar"]');
      const saiu = await espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-lista') || !!document.querySelector('#ficha-med .med-vazio')), 4000);
      ok('M3a2. segundo toque sai da tela do cômodo', saiu);
      await page.click('#ficha-med .med-comodo');
      await page.waitForSelector('#med-i_parede_a-comp', { timeout: 5000 });
      ok('M3a2. o valor inválido foi descartado (campo vazio ao reabrir)', (await page.inputValue('#med-i_parede_a-comp')) === '');
      ok('M3a2. sem erro de JavaScript (saída com rascunho)', erros.length === 0, erros.join(' | '));
    } finally { await ctx.close(); }
  }

  // C. erro de gravação: o campo guarda o texto e mostra a mensagem; quando a gravação volta, a mensagem some
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await abreFicha(page);
      await criaComodoDemo(page, 'Erro Gravacao', 'quatro');
      await page.evaluate(() => window.KL_CAPS.use('db').then(function (d) {
        var col = d.collection;
        window.__falhaMed = false;
        d.collection = function (n) {
          var c = col.call(d, n);
          if (n !== 'medicoes') return c;
          return { doc: function (id) {
            var x = c.doc(id);
            return { id: x.id,
              set: function () { return x.set.apply(x, arguments); },
              update: function (o) { return window.__falhaMed ? Promise.reject(new Error('Falha de teste na gravação')) : x.update(o); } };
          } };
        };
      }));
      await page.evaluate(() => { window.__falhaMed = true; });
      await page.fill('#med-i_parede_a-comp', '1500');
      await page.press('#med-i_parede_a-comp', 'Enter');
      await sleep(700);
      const v = await page.inputValue('#med-i_parede_a-comp');
      const msg = await page.evaluate(() => { const c = document.getElementById('med-i_parede_a-comp'); const e = c && c.closest('.med-campo').querySelector('.med-erro'); return e ? e.textContent : ''; });
      const faixa = (await page.textContent('#med-faixa')).trim();
      ok('M3a3. erro de gravação: o campo guarda 1500 e mostra a mensagem', v === '1500' && msg.length > 0, v + ' / ' + msg);
      ok('M3a3. erro de gravação: a faixa diz "Falta salvar: Parede A"', faixa.indexOf('Falta salvar: Parede A') === 0, faixa);
      await page.evaluate(() => { window.__falhaMed = false; });
      await page.click('#med-i_parede_a-comp');
      await page.press('#med-i_parede_a-comp', 'Enter');
      const limpou = await espera(() => page.evaluate(() => { const c = document.getElementById('med-i_parede_a-comp'); const e = c && c.closest('.med-campo').querySelector('.med-erro'); return !!c && !(e && e.textContent); }), 5000);
      ok('M3a3. gravação de novo: a mensagem some e o valor fica', limpou && (await page.inputValue('#med-i_parede_a-comp')) === '1500');
      ok('M3a3. sem erro de JavaScript (erro de gravação)', erros.length === 0, erros.join(' | '));
    } finally { await ctx.close(); }
  }

  // D. só leitura (a demonstração diz que o usuário não pode escrever): campos travados, sem botão de acrescentar ou remover
  {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-leitura-'));
    const { ctx, page, erros } = await abreContexto(browser, preparaPagina(tmp2, true), 390, 844);
    try {
      await page.click('#tab-projetos');
      const cartao = page.locator('[data-action="medicao"]').filter({ hasText: 'Medição (' }).first();
      await cartao.click({ timeout: 8000 });
      await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
      await page.locator('#ficha-med .med-comodo').first().click({ timeout: 5000 });
      await page.waitForSelector('#ficha-med input[data-item]', { timeout: 5000 });
      const campos = await page.locator('#ficha-med input[data-item]').count();
      const editaveis = await page.locator('#ficha-med input[data-item]:not([readonly])').count();
      ok('M3a3. só leitura: há campos e todos estão travados', campos > 0 && editaveis === 0, campos + ' campos, ' + editaveis + ' editáveis');
      const botoes = await page.locator('#ficha-med [data-action="med-novo"],#ficha-med [data-action="med-altura-mais"],#ficha-med [data-action="med-nota-mais"],#ficha-med [data-action="med-parede-mais"],#ficha-med [data-action="med-remover"],#ficha-med [data-action="med-editar"]').count();
      ok('M3a3. só leitura: nenhum botão de acrescentar, remover ou editar', botoes === 0, botoes);
      ok('M3a3. sem erro de JavaScript (só leitura)', erros.length === 0, erros.join(' | '));
    } finally { await ctx.close(); fs.rmSync(tmp2, { recursive: true, force: true }); }
  }

  // E. alturas e anotações: + Altura até 3 linhas (o botão some); anotação com Enter pula linha; Remover de linha em branco
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await abreFicha(page);
      await criaComodoDemo(page, 'Alturas e Notas', 'quatro');
      ok('M3a3. sem altura, uma linha em branco já aparece', (await page.locator('#ficha-med input[data-t="altura"][data-campo="comp"]').count()) === 1);
      await page.click('#ficha-med [data-action="med-altura-mais"]');
      await page.click('#ficha-med [data-action="med-altura-mais"]');
      ok('M3a3. três linhas de altura: o botão + Altura some', (await page.locator('#ficha-med input[data-t="altura"][data-campo="comp"]').count()) === 3 && (await page.locator('#ficha-med [data-action="med-altura-mais"]').count()) === 0);
      await page.click('#ficha-med [data-action="med-nota-mais"]');
      const foco = await page.evaluate(() => document.activeElement && document.activeElement.tagName);
      ok('M3a3. + Anotação põe o foco no campo novo', foco === 'TEXTAREA', foco);
      await page.keyboard.type('linha 1');
      await page.keyboard.press('Enter');
      await page.keyboard.type('linha 2');
      await page.locator('#ficha-med textarea[data-t="nota"]').first().blur();
      const nota = await page.locator('#ficha-med textarea[data-t="nota"]').first().inputValue();
      ok('M3a3. anotação: Enter pula linha e o texto fica nas duas linhas', nota === 'linha 1\nlinha 2', JSON.stringify(nota));
      await page.click('#ficha-med [data-action="med-remover"][data-t="altura"]');
      await page.click('#ficha-med [data-action="med-remover"][data-t="altura"]');
      ok('M3a3. Remover em linha em branco tira a linha (duas linhas de altura restam)', (await page.locator('#ficha-med input[data-t="altura"][data-campo="comp"]').count()) === 2);
      ok('M3a3. sem erro de JavaScript (alturas e anotações)', erros.length === 0, erros.join(' | '));
    } finally { await ctx.close(); }
  }
}

// ---------- M3b na demonstração: fotos (entram, legenda por sugestão, ampliar, remover, arquivo que não é imagem) e o layout das paredes ----------
async function casosFotosDemo(browser, pagina) {
  const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
  try {
    await abreFicha(page);
    await criaComodoDemo(page, 'Tres Paredes', 'quatro');
    // meta (contrato M3b, ponto 17 das correções): com o topo da seção Paredes no topo do painel, as três primeiras paredes
    // inteiras cabem na tela menos a barra fixa (os 96 px que o painel reserva embaixo)
    const fundos = await page.evaluate(() => { const p = document.querySelector('#ficha-med .panel'), sec = document.getElementById('med-sec-paredes'); p.scrollTop += sec.getBoundingClientRect().top - p.getBoundingClientRect().top; const topo = p.getBoundingClientRect().top; return Array.from(document.querySelectorAll('#ficha-med .med-parede')).slice(0, 3).map((x) => Math.round(x.getBoundingClientRect().bottom - topo)); });
    const barraFixa = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#ficha-med .panel')).paddingBottom) || 0);
    console.log('M3b. medida: fundo das três primeiras paredes com a seção Paredes no topo, barra fixa ' + barraFixa + ' px: ' + JSON.stringify(fundos));
    ok('M3b. as três primeiras paredes inteiras cabem em 390x844, menos a barra fixa', fundos.length === 3 && fundos.every((b) => b <= 844 - barraFixa), JSON.stringify(fundos));
    ok('M3b. "Mais medidas" fica na linha do título de cada parede', (await page.locator('#ficha-med .med-parede .med-cab button[data-action="med-mais"]').count()) === 4);
    await page.fill('#med-i_parede_a-comp', '3520');
    await page.press('#med-i_parede_a-comp', 'Enter');
    const leitura = await page.evaluate(() => { const c = document.getElementById('med-i_parede_a-comp'); const l = c.closest('.med-campo').querySelector('.med-rotulo .med-leitura'); return l ? l.textContent : null; });
    ok('M3b. "3520 mm = 3,52 m" fica na linha do rótulo', leitura === '3520 mm = 3,52 m', leitura);
    const vazia = await page.evaluate(() => Array.from(document.querySelectorAll('#ficha-med .med-leitura')).filter((s) => s.textContent === '').every((s) => getComputedStyle(s).display === 'none'));
    ok('M3b. leitura vazia não ocupa linha', vazia);
    await page.click('#ficha-med [data-action="med-voltar"]');
    const margem = await page.evaluate(() => { const l = document.querySelector('#ficha-med .med-lista'); return l ? getComputedStyle(l).marginTop : null; });
    ok('M3b. 12 px entre + Cômodo e a lista', margem === '12px', margem);
    await page.click('#ficha-med .med-comodo');
    await page.waitForSelector('#med-i_parede_a-comp', { timeout: 5000 });
    await page.click('#ficha-med [data-action="med-foto-add"]');
    await page.setInputFiles('#med-add', [fotoArq('a.png'), fotoArq('b.png')]);
    const duas = await espera(() => page.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 2), 8000);
    ok('M3b. duas fotos entram na seção Fotos (demonstração)', duas);
    await page.locator('#ficha-med .med-foto-cartao').nth(1).locator('select[data-foto-item]').selectOption('Parede B');
    const legB = await page.locator('#ficha-med .med-foto-cartao').nth(1).locator('input[data-campo="legenda"]').inputValue();
    ok('M3b. sugestão "Parede B" preenche a legenda', legB === 'Parede B', legB);
    await page.locator('#ficha-med .med-foto-cartao').nth(0).locator('select[data-foto-item]').selectOption('Vista geral');
    const legA = await page.locator('#ficha-med .med-foto-cartao').nth(0).locator('input[data-campo="legenda"]').inputValue();
    ok('M3b. sugestão "Vista geral" preenche a legenda', legA === 'Vista geral', legA);
    await page.locator('#ficha-med .med-foto-ver').first().click();
    const amp = await espera(() => page.evaluate(() => !!document.querySelector('.lightbox img') && document.querySelectorAll('.lightbox button').length === 1), 5000);
    ok('M3b. tocar numa foto abre a ampliada, com só o botão Fechar', amp);
    await page.keyboard.press('Escape');
    const fechou = await espera(() => page.evaluate(() => document.getElementById('modal').innerHTML === ''), 3000);
    ok('M3b. Esc fecha a ampliada e a ficha continua aberta', fechou && (await page.locator('#ficha-med .med-ov').count()) === 1);
    const botRem = page.locator('#ficha-med .med-foto-cartao').nth(1).locator('[data-action="med-foto-remover"]');
    await botRem.click();
    await botRem.click();
    const sumiu = await espera(() => page.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 1), 5000);
    ok('M3b. remover (dois toques): a foto some da tela', sumiu);
    await page.click('#ficha-med [data-action="med-foto-add"]');
    await page.setInputFiles('#med-add', [fotoArq('nota.txt', 'text/plain', Buffer.from('x')), fotoArq('c.png')]);
    const msgT = await espera(() => page.evaluate(() => document.body.innerText.indexOf('Foto 1 de 2: Formato de foto') >= 0), 8000);
    const entrouC = await espera(() => page.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 2), 8000);
    ok('M3b. arquivo que não é imagem: a mensagem diz qual foi e a outra entra', msgT && entrouC);
    ok('M3b. sem erro de JavaScript (fotos e medidas da demonstração)', erros.length === 0, erros.join(' | '));
  } finally { await ctx.close(); }
}
// capturas (MEDICAO_CAPTURAS=pasta): lista e cômodo em 390 e 1280 px, tema claro e escuro
async function capturas(browser, pagina) {
  const dir = process.env.MEDICAO_CAPTURAS;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  for (const largura of [390, 1280]) {
    for (const tema of ['light', 'dark']) {
      const nomeTema = tema === 'light' ? 'claro' : 'escuro';
      const ctx = await browser.newContext({ viewport: { width: largura, height: 844 }, colorScheme: tema, isMobile: largura < 800, hasTouch: largura < 800 });
      const page = await ctx.newPage();
      page.on('dialog', (d) => d.dismiss());
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      try {
        await page.goto('file://' + pagina);
        await page.waitForSelector('#tab-inicio');
        await sleep(800);
        // a Cozinha do projeto p1 da demonstração, com as medidas e as fotos de exemplo dela (correções 3, C5)
        await page.click('#tab-projetos');
        await page.waitForSelector('[data-action="medicao"][data-id="p1"]', { timeout: 8000 });
        await page.click('[data-action="medicao"][data-id="p1"]');
        await page.waitForSelector('#ficha-med .med-comodo', { timeout: 5000 });
        await page.screenshot({ path: path.join(dir, 'lista-' + largura + '-' + nomeTema + '.png') });
        await page.locator('#ficha-med .med-comodo', { hasText: 'Cozinha' }).first().click({ timeout: 5000 });
        await espera(() => page.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length === 2), 8000);
        // as fotos visíveis têm de estar carregadas (naturalWidth > 0), não só no HTML (correções 4, A8)
        if (!(await espera(() => page.evaluate(() => { const v = Array.prototype.filter.call(document.querySelectorAll('#ficha-med img[data-med-foto]'), (i) => i.offsetParent !== null); return v.length > 0 && v.every((i) => i.complete && i.naturalWidth > 0); }), 8000))) { falhas++; console.log('FALHOU captura: alguma foto visível não carregou'); }
        await page.screenshot({ path: path.join(dir, 'comodo-' + largura + '-' + nomeTema + '.png') });
        console.log('captura: lista e cômodo, ' + largura + ' px, ' + nomeTema);
      } finally { await ctx.close(); }
    }
  }
}

// ---------- correções da revisão do M3a (achados 1 a 7, 9, 12 e 13), cada bloco na demonstração; o número é o do achado ----------
async function bloco(browser, pagina, fn, largura = 390, altura = 844) {
  const { ctx, page, erros } = await abreContexto(browser, pagina, largura, altura);
  try { await abreFicha(page); await fn(page, erros); } catch (e) { falhas++; console.log('FALHOU execução do bloco: ' + String(e.message).slice(0, 300)); } finally { await ctx.close(); }
}
async function casosCorrecoes(browser, pagina) {
  // achado 1: item removido não mostra a medida velha; redigitar o mesmo número grava de novo
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Remove Readd', 'outra');
    await page.click('[data-action="med-parede-mais"]');
    await page.fill('#med-i_parede_a-comp', '2000'); await page.press('#med-i_parede_a-comp', 'Enter');
    await page.click('[data-action="med-parede-mais"]');
    await page.fill('#med-i_parede_b-comp', '2100'); await page.press('#med-i_parede_b-comp', 'Enter');
    await sleep(400);
    const remove = '[data-action="med-remover"][data-rot="B"]';
    await page.click(remove); await page.click(remove);
    ok('M3a-rev 1. remover a parede B tira a linha da tela', await espera(() => page.evaluate(() => document.getElementById('med-i_parede_b-comp') === null), 4000));
    await page.click('[data-action="med-parede-mais"]');
    const vazio = await page.inputValue('#med-i_parede_b-comp');
    ok('M3a-rev 1. a parede B acrescentada de novo não mostra a medida velha', vazio === '', 'campo=' + vazio);
    await page.fill('#med-i_parede_b-comp', '2100'); await page.press('#med-i_parede_b-comp', 'Enter');
    const gravou = await espera(() => page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); const b = c && c.i_parede_b; return !!b && b.comp === 2100 && b.apagado !== true; }), 4000);
    ok('M3a-rev 1. redigitar o mesmo número grava: a parede B volta viva na cópia', gravou);
    ok('M3a-rev 1. sem erro de JavaScript (remover e readicionar)', erros.length === 0, erros.join(' | '));
  });

  // achado 2: Esc com texto inválido não descarta sem aviso; o primeiro Esc só avisa
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Esc Virgula', 'quatro');
    await page.fill('#med-i_parede_a-comp', '3,52');
    await page.press('#med-i_parede_a-comp', 'Escape');
    await sleep(400);
    const aberta = await page.locator('#ficha-med .med-ov').count();
    const faixa = await page.evaluate(() => ((document.getElementById('med-faixa') || {}).textContent || '').trim());
    ok('M3a-rev 2. Esc com "3,52" não fecha a ficha e diz o que falta', aberta === 1 && faixa.indexOf('Falta salvar: Parede A') === 0, aberta + ' / ' + faixa);
    await page.press('#med-i_parede_a-comp', 'Escape');
    await sleep(400);
    ok('M3a-rev 2. o segundo Esc fecha a ficha e descarta o texto inválido', (await page.locator('#ficha-med .med-ov').count()) === 0);
    ok('M3a-rev 2. sem erro de JavaScript (Esc)', erros.length === 0, erros.join(' | '));
  });

  // achado 3: sessão vencida com campo em foco: o texto não some calado
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Sessao Vencida', 'quatro');
    await page.fill('#med-i_parede_a-comp', '1500');
    await page.evaluate(() => { __estado().lida.medicoes = false; __estado().medicoes = []; __medRele(); });
    const faixa = await page.evaluate(() => ((document.getElementById('med-faixa') || {}).textContent || '').trim());
    ok('M3a-rev 3. sem sessão, a faixa pede para entrar de novo', faixa === 'Entre de novo para continuar. O que digitar agora não será gravado.', faixa);
    await page.fill('#med-i_parede_a-comp', '1600');
    await page.press('#med-i_parede_a-comp', 'Tab');
    const aviso = await espera(() => page.evaluate(() => { const t = document.getElementById('toast'); return !!t && !t.hidden && /não foi gravado\. Entre de novo/.test(t.textContent); }), 4000);
    ok('M3a-rev 3. medida digitada sem sessão: a tela avisa que não foi gravada', aviso);
    ok('M3a-rev 3. o texto digitado continua no campo', (await page.evaluate(() => (document.getElementById('med-i_parede_a-comp') || {}).value)) === '1600');
    ok('M3a-rev 3. sem erro de JavaScript (sessão vencida)', erros.length === 0, erros.join(' | '));
  });

  // achado 4: cômodo excluído por outra pessoa com campo em foco: volta à lista, sem formulário morto
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Excluido Campo', 'quatro');
    await page.fill('#med-i_parede_a-comp', '3,52');
    // o cômodo é excluído pelo banco da demonstração (não só na cópia S): o caminho real de chegada de dados
    await page.evaluate(() => window.KL_CAPS.use('db').then((d) => d.collection('medicoes').doc(__estado().med.comodoId).update({ excluido: true })));
    await espera(() => page.evaluate(() => /foi excluído por outra pessoa/.test(document.getElementById('toast').textContent)), 8000);
    await sleep(400);
    const lista = await page.evaluate(() => !document.querySelector('#ficha-med .med-titulo h2') && (!!document.querySelector('#ficha-med .med-lista') || !!document.querySelector('#ficha-med .med-vazio')));
    ok('M3a-rev 4. cômodo excluído com campo em foco: volta à lista, sem formulário morto', lista);
    ok('M3a-rev 4. avisa que o cômodo foi excluído por outra pessoa', await page.evaluate(() => /foi excluído por outra pessoa/.test(document.getElementById('toast').textContent)));
    ok('M3a-rev 4. o aviso cita o "3,52" que não foi gravado (texto inválido)', await page.evaluate(() => /Parede A: "3,52" não foi gravado\./.test(document.getElementById('toast').textContent)));
    ok('M3a-rev 4. sem erro de JavaScript (cômodo excluído)', erros.length === 0, erros.join(' | '));
  });

  // achado 5: anotação escrita pelo colega aparece com a ficha aberta
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Anotacao Colega', 'quatro');
    await page.click('#ficha-med [data-action="med-nota-mais"]');
    await page.keyboard.type('minha nota');
    const nid = await page.evaluate(() => document.activeElement.dataset.item);
    await page.locator('#ficha-med textarea[data-t="nota"]').first().blur();
    await sleep(500);
    await page.evaluate((i) => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); c[i] = Object.assign({}, c[i], { texto: 'texto do colega' }); __medRele(); }, nid);
    const valor = await page.evaluate((i) => document.querySelector('#ficha-med textarea[data-item="' + i + '"]').value, nid);
    ok('M3a-rev 5. anotação do colega aparece com a ficha aberta', valor === 'texto do colega', valor);
    ok('M3a-rev 5. sem erro de JavaScript (anotação do colega)', erros.length === 0, erros.join(' | '));
  });

  // achado 6: a rolagem se mantém quando chega uma linha nova do colega
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Rolagem', 'quatro');
    const antes = await page.evaluate(() => { const p = document.querySelector('#ficha-med .panel'); const alto = p.scrollHeight > p.clientHeight; p.scrollTop = 150; return { alto: alto, pos: p.scrollTop }; });
    await page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); c.i_colega01 = { t: 'altura', comp: 2500, onde: 'do colega' }; __medRele(); });
    await sleep(700);
    const depois = await page.evaluate(() => { const p = document.querySelector('#ficha-med .panel'); return { pos: p ? p.scrollTop : -1, linha: document.querySelectorAll('#ficha-med input[data-item="i_colega01"][data-campo="comp"]').length }; });
    ok('M3a-rev 6. rolagem mantida quando chega uma linha nova do colega', antes.alto && depois.linha === 1 && depois.pos === antes.pos, JSON.stringify({ antes: antes, depois: depois }));
    ok('M3a-rev 6. sem erro de JavaScript (rolagem)', erros.length === 0, erros.join(' | '));
  });

  // achado 7: medida do colega em "junto ao piso" abre a parede e aparece
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Colega Parede', 'quatro');
    await page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); c.i_parede_c = { t: 'parede', rot: 'C', comp: 2000, compBaixo: 1500 }; __medRele(); });
    const abriu = await espera(() => page.evaluate(() => !!document.getElementById('med-i_parede_c-compBaixo')), 4000);
    const v = abriu ? await page.inputValue('#med-i_parede_c-compBaixo') : null;
    ok('M3a-rev 7. medida do colega em "junto ao piso" abre a parede C e aparece', abriu && v === '1500', abriu + ' ' + v);
    ok('M3a-rev 7. sem erro de JavaScript (medida do colega)', erros.length === 0, erros.join(' | '));
  });

  // achado 9: rascunho em "mais medidas" segue visível mesmo depois de "Menos medidas"
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Rascunho Oculto', 'quatro');
    await page.click('#ficha-med [data-chave="i_parede_a"]');
    await page.fill('#med-i_parede_a-compBaixo', '3,52'); await page.press('#med-i_parede_a-compBaixo', 'Enter');
    await page.click('#ficha-med [data-chave="i_parede_a"]');
    await sleep(300);
    const campo9 = await page.locator('#med-i_parede_a-compBaixo').count();
    const txt9 = campo9 ? await page.inputValue('#med-i_parede_a-compBaixo') : null;
    ok('M3a-rev 9. rascunho em "junto ao piso" segue visível com "Menos medidas"', campo9 === 1 && txt9 === '3,52', campo9 + ' / ' + txt9);
    ok('M3a-rev 9. sem erro de JavaScript (rascunho oculto)', erros.length === 0, erros.join(' | '));
  });

  // achado 12: "Fechar" logo depois de "‹ Cômodos" não confirma a saída armada pelo outro botão
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Armado', 'quatro');
    await page.fill('#med-i_parede_a-comp', '3,52');
    await page.click('#ficha-med [data-action="med-voltar"]');
    await page.click('#ficha-med [data-action="med-fechar"]');
    await sleep(400);
    ok('M3a-rev 12. "Fechar" logo depois de "‹ Cômodos" não confirma a saída', (await page.locator('#ficha-med .med-ov').count()) === 1);
    ok('M3a-rev 12. sem erro de JavaScript (ação armada)', erros.length === 0, erros.join(' | '));
  });

  // correções 2, ponto 2: o aviso de "Está certo" é o mesmo nó depois do redesenho, e o toque real nele funciona com B em foco
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Aviso Estavel', 'quatro');
    await page.fill('#med-i_parede_a-comp', '352'); await page.press('#med-i_parede_a-comp', 'Enter');
    await espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-aviso')), 5000);
    await page.evaluate(() => { window.__avisoA = document.querySelector('#ficha-med .med-aviso'); });
    await page.fill('#med-i_parede_b-comp', '2610');
    await sleep(2300);
    const mesmo = await page.evaluate(() => document.querySelector('#ficha-med .med-aviso') === window.__avisoA);
    ok('correções 2 (2). o aviso de "Está certo" é o mesmo nó depois do redesenho com B em foco', mesmo);
    await page.click('#ficha-med .med-aviso [data-action="med-certo"]');
    const sumiu2 = await espera(() => page.evaluate(() => document.querySelectorAll('#ficha-med .med-aviso').length === 0), 4000);
    const gravouB = await espera(() => page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); return !!c && !!c.i_parede_b && c.i_parede_b.comp === 2610; }), 6000);
    ok('correções 2 (2). toque real em "Está certo" com B em foco: aviso some e B gravou', sumiu2 && gravouB, sumiu2 + ' / ' + gravouB);
    ok('correções 2 (2). sem erro de JavaScript ("Está certo" com redesenho)', erros.length === 0, erros.join(' | '));
  });

  // correções 2, ponto 5: cômodo excluído cita o rascunho que não está em foco
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Rascunho Fora', 'quatro');
    await page.fill('#med-i_parede_b-comp', '3,52'); await page.click('#ficha-med .med-titulo h2');
    await sleep(300);
    await page.evaluate(() => window.KL_CAPS.use('db').then((d) => d.collection('medicoes').doc(__estado().med.comodoId).update({ excluido: true })));
    const citou = await espera(() => page.evaluate(() => /Parede B: "3,52" não foi gravado\./.test(document.getElementById('toast').textContent)), 8000);
    ok('correções 2 (5). cômodo excluído cita o rascunho da parede B, que não está em foco', citou);
    ok('correções 2 (5). sem erro de JavaScript (rascunho fora de foco)', erros.length === 0, erros.join(' | '));
  });

  // correções 2, ponto 11 (caso 5): "outra forma", parede com junto ao piso, Remover e medir de novo
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Outra Cinco', 'outra');
    await page.click('[data-action="med-parede-mais"]');
    await page.fill('#med-i_parede_a-comp', '2000'); await page.press('#med-i_parede_a-comp', 'Enter');
    await page.click('#ficha-med [data-chave="i_parede_a"]');
    await page.fill('#med-i_parede_a-compBaixo', '1800'); await page.press('#med-i_parede_a-compBaixo', 'Enter');
    await sleep(300);
    const remove = '[data-action="med-remover"][data-rot="A"]';
    await page.click(remove); await page.click(remove);
    await sleep(400);
    await page.click('[data-action="med-parede-mais"]');
    await page.fill('#med-i_parede_a-comp', '2000'); await page.press('#med-i_parede_a-comp', 'Enter');
    await sleep(400);
    const baixoTela = await page.evaluate(() => { const i = document.getElementById('med-i_parede_a-compBaixo'); return i ? i.value : 'sem campo'; });
    ok('correções 2 (11, caso 5). "junto ao piso" de 1800 não volta na tela com "Mais medidas" aberto', baixoTela === '', baixoTela);
    const baixoCopia = await page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); return c.i_parede_a.compBaixo === undefined ? 'undefined' : c.i_parede_a.compBaixo; });
    ok('correções 2 (11, caso 5). na cópia, compBaixo não tem o 1800 velho', baixoCopia === null || baixoCopia === 'undefined', baixoCopia);
    ok('correções 2 (11, caso 5). sem erro de JavaScript (Remover e medir de novo)', erros.length === 0, erros.join(' | '));
  });

  // achado 13: "Está certo" de 352 não vale para 300 que chegou depois
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Certo Valor', 'quatro');
    await page.fill('#med-i_parede_a-comp', '352'); await page.press('#med-i_parede_a-comp', 'Enter');
    await espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-aviso')), 5000);
    // mudar o valor e tocar em "Está certo" no mesmo passo: o aviso de 352 sai antes de qualquer redesenho
    await page.evaluate(() => { const c = __estado().medicoes.find((x) => x.id === __estado().med.comodoId); c.i_parede_a.comp = 300; document.querySelector('#ficha-med [data-action="med-certo"]').click(); });
    await page.evaluate(() => __medRele());
    const aviso300 = await espera(() => page.evaluate(() => { const a = document.querySelector('#ficha-med .med-aviso'); return !!a && a.textContent.indexOf('300 mm são 30 cm') >= 0; }), 4000);
    ok('M3a-rev 13. "Está certo" de 352 não vale para o 300 que chegou depois', aviso300);
    ok('M3a-rev 13. sem erro de JavaScript ("Está certo")', erros.length === 0, erros.join(' | '));
  });
}

// ---------- correções 4 (M3, quarta rodada): A1 (aviso do servidor) e A2 (toast fixo) ----------
async function casosCorrecoes4(browser, pagina) {
  // A1: /api/avisos com um aviso; Início → Projetos → Início três vezes: "Atenção:" uma vez só, e o aviso da câmera continua
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await page.evaluate(() => {
        const original = KlNet.api;
        window.__avisos = [{ texto: 'Certificado digital de teste vence em 5 dias.' }];
        KlNet.api = function (m, p) { if (p === '/api/avisos') return Promise.resolve({ status: 200, json: { avisos: window.__avisos } }); return original.apply(this, arguments); };
        __toast('A tela recarregou enquanto a câmera ou a galeria estava aberta. Abra a Medição e confira.', true);
      });
      const volta = async () => { await page.click('#tab-projetos'); await sleep(300); await page.click('#tab-inicio'); await sleep(500); };
      for (let i = 0; i < 3; i++) await volta();
      const txt1 = await page.evaluate(() => document.getElementById('toast').textContent);
      ok('correções 4 (A1). três voltas a Início: "Atenção:" uma vez só', (txt1.match(/Atenção:/g) || []).length === 1, txt1);
      ok('correções 4 (A1). o aviso da câmera continua na tela depois das voltas', txt1.indexOf('A tela recarregou enquanto a câmera') >= 0, txt1);
      await page.evaluate(() => { window.__avisos = [{ texto: 'Janela nova do aviso.' }]; });
      await volta();
      const txt2 = await page.evaluate(() => document.getElementById('toast').textContent);
      ok('correções 4 (A1). lista nova: sai o aviso antigo, entra o novo, e a câmera continua', txt2.indexOf('Certificado digital') < 0 && txt2.indexOf('Janela nova do aviso.') >= 0 && (txt2.match(/Atenção:/g) || []).length === 1 && txt2.indexOf('A tela recarregou enquanto a câmera') >= 0, txt2);
      ok('correções 4 (A1). sem erro de JavaScript (avisos)', erros.length === 0, erros.join(' | '));
    } catch (e) { falhas++; console.log('FALHOU execução do bloco: ' + String(e.message).slice(0, 300)); } finally { await ctx.close(); }
  }

  // A2: toast fixo sobre a janela de novo cômodo: tocar nele fecha, e "Criar cômodo" funciona depois
  await bloco(browser, pagina, async (page, erros) => {
    await page.click('[data-action="med-novo"]');
    await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 5000 });
    const comum = await page.evaluate(() => { __toast('Aviso comum de teste.'); return getComputedStyle(document.getElementById('toast')).pointerEvents; });
    ok('correções 4 (A2). toast comum não engole toque (pointer-events none)', comum === 'none', comum);
    await page.evaluate(() => __toast('Aviso fixo de teste sobre a janela.', true));
    // mudança de propósito (M4b, contrato M4b, ponto 19): a janela ganhou a pergunta "Onde estão as medidas das paredes?", e o botão
    // "Criar cômodo" desceu para fora da faixa do toast. O teste rola a janela do cômodo (o elemento com rolagem de #modal) até o botão
    // ficar atrás do toast no lugar natural dele, sem mudar a posição do toast por CSS, e só então confere a sobreposição
    await page.evaluate(() => {
      const bt = document.querySelector('#modal button[type=submit]');
      let rol = bt.parentElement;
      while (rol && !(rol.scrollHeight > rol.clientHeight + 1)) rol = rol.parentElement;
      const t = document.getElementById('toast').getBoundingClientRect(), b = bt.getBoundingClientRect();
      if (rol) rol.scrollTop += (b.top + b.height / 2) - (t.top + t.height / 2);
    });
    await sleep(200);
    const cobre = await page.evaluate(() => { const t = document.getElementById('toast').getBoundingClientRect(); const b = document.querySelector('#modal button[type=submit]').getBoundingClientRect(); return t.left < b.right && t.right > b.left && t.top < b.bottom && t.bottom > b.top; });
    ok('correções 4 (A2). o toast fixo cobre o botão de criar (é o caso do defeito)', cobre);
    const cruz = await page.evaluate(() => [getComputedStyle(document.getElementById('toast'), '::after').content, document.getElementById('toast').textContent]);
    ok('correções 4 (A2). o ✕ vem por CSS e o texto do toast não muda', /2715|✕/.test(cruz[0]) && cruz[1] === 'Aviso fixo de teste sobre a janela.', JSON.stringify(cruz));
    await page.click('#toast');
    ok('correções 4 (A2). tocar no toast fixo o fecha', await page.evaluate(() => document.getElementById('toast').hidden === true));
    await page.fill('#med-nome', 'Cômodo Depois Do Toast');
    await page.check('input[name="ac_paredes"][value="acabadas"]');
    await page.check('input[name="ac_piso"][value="acabado"]');
    await page.check('input[name="forma"][value="quatro"]');
    await page.click('#modal button[type=submit]');
    const criou = await espera(() => page.evaluate(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Cômodo Depois Do Toast'; }), 5000);
    ok('correções 4 (A2). depois do toque, "Criar cômodo" funciona', criou);
    ok('correções 4 (A2). sem erro de JavaScript (toast fixo)', erros.length === 0, erros.join(' | '));
  }, 360, 640); // 360 x 640: o toast fixo cobre o botão (no 390 x 844 da demonstração não cobre)
}

// ---------- D2 (correções 3): testes que faltavam nos pontos das rodadas anteriores, na demonstração ----------
// a gravação de medicoes passa a falhar enquanto window.__falhaMed for verdadeiro (a mesma troca do caso de erro de gravação)
async function trocaFalhaMed(page) {
  await page.evaluate(() => window.KL_CAPS.use('db').then(function (d) {
    var col = d.collection;
    window.__falhaMed = false;
    d.collection = function (n) {
      var c = col.call(d, n);
      if (n !== 'medicoes') return c;
      return { doc: function (id) {
        var x = c.doc(id);
        return { id: x.id,
          set: function () { return x.set.apply(x, arguments); },
          update: function (o) { return window.__falhaMed ? Promise.reject(new Error('Falha de teste na gravação')) : x.update(o); } };
      } };
    };
  }));
}
async function casosD2(browser, pagina) {
  // D2.1: o cômodo sai da cópia com a limpeza de um campo em foco não gravada: avisa que foi apagado, cita a limpeza e volta à lista
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Apagado Um', 'quatro');
    await page.fill('#med-i_parede_a-comp', '3520');
    await page.press('#med-i_parede_a-comp', 'Enter');
    await sleep(400);
    await page.click('#med-i_parede_a-comp');
    await page.fill('#med-i_parede_a-comp', '');
    await page.evaluate(() => { const e = __estado(); e.medicoes = e.medicoes.filter((c) => c.id !== e.med.comodoId); __medRele(); });
    const aviso = await espera(() => page.evaluate(() => /Este cômodo foi apagado\./.test(document.getElementById('toast').textContent)), 4000);
    const txt = await page.evaluate(() => document.getElementById('toast').textContent);
    ok('D2. "Este cômodo foi apagado." quando o cômodo sai da cópia', aviso, txt);
    ok('D2. volta à lista de cômodos', await page.evaluate(() => !!document.querySelector('#ficha-med .med-lista') || !!document.querySelector('#ficha-med .med-vazio')));
    ok('D2. a limpeza do campo não gravada é citada no aviso', txt.indexOf('Parede A: a limpeza do campo não foi gravada.') >= 0, txt);
    ok('D2. sem erro de JavaScript (cômodo apagado)', erros.length === 0, erros.join(' | '));
  });

  // D2.2: Esc segurado (repetição) não conta como segundo Esc; com o texto inválido, a ficha continua aberta
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Esc Repetido', 'quatro');
    await page.fill('#med-i_parede_a-comp', '3,52');
    await page.keyboard.down('Escape');
    await sleep(300);
    const primeiro = await page.locator('#ficha-med .med-ov').count();
    await page.keyboard.down('Escape');
    await sleep(300);
    const repetido = await page.locator('#ficha-med .med-ov').count();
    await page.keyboard.up('Escape');
    ok('D2. Esc segurado (repetição) não fecha a ficha com texto inválido', primeiro === 1 && repetido === 1, primeiro + ' / ' + repetido);
    await page.keyboard.press('Escape');
    await sleep(300);
    ok('D2. o Esc seguinte, já solto, fecha a ficha', (await page.locator('#ficha-med .med-ov').count()) === 0);
    ok('D2. sem erro de JavaScript (Esc com repetição)', erros.length === 0, erros.join(' | '));
  });

  // D2.3: Remover que falha não põe a anotação duas vezes na tela
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Remover Falha', 'quatro');
    await page.click('#ficha-med [data-action="med-nota-mais"]');
    await page.keyboard.type('anotação para remover');
    await page.locator('#ficha-med textarea[data-t="nota"]').first().blur();
    await sleep(500);
    await trocaFalhaMed(page);
    await page.evaluate(() => { window.__falhaMed = true; });
    const rem = '#ficha-med [data-action="med-remover"][data-t="nota"]';
    await page.click(rem);
    await page.click(rem);
    await sleep(800);
    await page.evaluate(() => { window.__falhaMed = false; });
    const linhas = await page.locator('#ficha-med textarea[data-t="nota"]').count();
    const texto = await page.evaluate(() => { const t = document.querySelector('#ficha-med textarea[data-t="nota"]'); return t ? t.value : null; });
    ok('D2. Remover que falha: a anotação volta uma vez só, sem linha duplicada', linhas === 1 && texto === 'anotação para remover', linhas + ' / ' + texto);
    ok('D2. sem erro de JavaScript (remover que falha)', erros.length === 0, erros.join(' | '));
  });

  // D2.4: com recusa do servidor, a faixa diz que não aceitou e não diz "Tudo salvo"
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Recusa Faixa', 'quatro');
    await page.evaluate(() => { KlNet.recusadasDesde = function () { return 1; }; __medRele(); });
    const faixa = (await page.textContent('#med-faixa')).trim();
    ok('D2. com recusa do servidor, a faixa diz que não aceitou e não diz "Tudo salvo"', faixa.indexOf('O servidor não aceitou 1 alteração desta medição.') === 0 && faixa.indexOf('Tudo salvo') < 0, faixa);
    ok('D2. sem erro de JavaScript (recusa)', erros.length === 0, erros.join(' | '));
  });
}

// ---------- correções 5 (5a): a1 a a3 e a5 na demonstração ----------
async function casosCorrecoes5(browser, pagina) {
  // a1: cópia parcial (a lista não chegou e o cômodo não tem projeto): esvaziar a Parede A não gravada fica guardado para o login
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Copia Parcial', 'quatro');
    await page.fill('#med-i_parede_a-comp', '2000');
    await page.press('#med-i_parede_a-comp', 'Tab');
    await sleep(400);
    await page.evaluate(() => {
      sessionStorage.removeItem('kl_med_perdido');
      const e = __estado(), c = e.medicoes.find((x) => x.id === e.med.comodoId);
      delete c.projetoId; delete c.i_parede_a;
      e.lida.medicoes = false;
    });
    await page.fill('#med-i_parede_a-comp', '');
    await page.press('#med-i_parede_a-comp', 'Tab');
    await sleep(400);
    const guardado = await page.evaluate(() => sessionStorage.getItem('kl_med_perdido') || '');
    ok('correções 5 (a1). esvaziar a Parede A com cópia parcial: a limpeza não gravada fica guardada para o login', guardado.indexOf('a limpeza do campo não foi gravada.') >= 0, JSON.stringify(guardado));
    ok('correções 5 (a1). sem erro de JavaScript (cópia parcial)', erros.length === 0, erros.join(' | '));
  });
  // a1 com o vão (A4): cópia parcial e o select de tipo de uma janela que ainda não nasceu; a troca não gravada fica guardada para o login
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Copia Parcial Vao', 'quatro');
    await page.click('#ficha-med [data-action="med-vao-mais"][data-tipo="janela"]');
    const idV = await page.evaluate(() => document.activeElement.dataset.item);
    await page.click('#ficha-med [data-action="med-mais"][data-chave="' + idV + '"]'); // o tipo fica em "Mais medidas"
    await page.waitForSelector('#med-' + idV + '-tipo', { timeout: 5000 });
    await page.evaluate(() => {
      sessionStorage.removeItem('kl_med_perdido');
      const e = __estado(), c = e.medicoes.find((x) => x.id === e.med.comodoId);
      delete c.projetoId;
      e.lida.medicoes = false;
    });
    await page.selectOption('#med-' + idV + '-tipo', 'porta');
    await sleep(400);
    const guardado = await page.evaluate(() => sessionStorage.getItem('kl_med_perdido') || '');
    ok('correções 5 (a1, vão). trocar o tipo de uma janela com cópia parcial: "Janela 1, tipo" fica guardado para o login', guardado.indexOf('Janela 1, tipo') >= 0, JSON.stringify(guardado));
    ok('correções 5 (a1, vão). sem erro de JavaScript (cópia parcial, tipo do vão)', erros.length === 0, erros.join(' | '));
  });

  // a2: o aviso do servidor volta a Início depois que outro toast o trocou; fechado com um toque, não volta
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await page.evaluate(() => {
        const original = KlNet.api;
        window.__avisos2 = [{ texto: 'Aviso do servidor do teste a2.' }];
        KlNet.api = function (m, p) { if (p === '/api/avisos') return Promise.resolve({ status: 200, json: { avisos: window.__avisos2 } }); return original.apply(this, arguments); };
      });
      const volta = async () => { await page.click('#tab-projetos'); await sleep(300); await page.click('#tab-inicio'); await sleep(500); };
      const naTela = () => page.evaluate(() => { const t = document.getElementById('toast'); return !!t && !t.hidden && t.textContent.indexOf('Aviso do servidor do teste a2.') >= 0; });
      await volta();
      ok('correções 5 (a2). o aviso do servidor aparece na primeira ida a Início', await naTela());
      await page.evaluate(() => __toast('Outro toast troca o aviso.'));
      ok('correções 5 (a2). outro toast trocou o aviso (ele saiu da tela)', !(await naTela()));
      await volta();
      ok('correções 5 (a2). voltar a Início traz o aviso de novo', await naTela());
      await page.click('#toast');
      ok('correções 5 (a2). um toque fecha o aviso fixo', await page.evaluate(() => document.getElementById('toast').hidden === true));
      await volta();
      ok('correções 5 (a2). fechado com um toque, voltar a Início não traz o aviso', !(await naTela()));
      ok('correções 5 (a2). sem erro de JavaScript (aviso do servidor)', erros.length === 0, erros.join(' | '));
    } catch (e) { falhas++; console.log('FALHOU execução do bloco: ' + String(e.message).slice(0, 300)); } finally { await ctx.close(); }
  }

  // a3: a pessoa seleciona o texto do toast fixo e solta: o clique que termina a seleção não fecha o toast
  // celular com toque não arrasta o mouse: a seleção é feita por programa (todo o texto do toast) e o clique vem em seguida
  {
    const { ctx, page, erros } = await abreContexto(browser, pagina, 390, 844);
    try {
      await page.evaluate(() => __toast('Texto do toast fixo para selecionar com o dedo.', true));
      const r1 = await page.evaluate(() => {
        const t = document.getElementById('toast');
        const r = document.createRange(); r.selectNodeContents(t);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        const sel = String(getSelection());
        t.click();
        return { sel: sel, visivel: !t.hidden };
      });
      ok('correções 5 (a3). a seleção de texto aconteceu no toast', r1.sel.length > 0, JSON.stringify(r1.sel));
      ok('correções 5 (a3). o clique com a seleção feita não fecha o toast fixo', r1.visivel);
      const fechou = await page.evaluate(() => { getSelection().removeAllRanges(); document.getElementById('toast').click(); return document.getElementById('toast').hidden === true; });
      ok('correções 5 (a3). sem seleção, um toque fecha o toast fixo', fechou);
      ok('correções 5 (a3). sem erro de JavaScript (seleção no toast)', erros.length === 0, erros.join(' | '));
    } catch (e) { falhas++; console.log('FALHOU execução do bloco: ' + String(e.message).slice(0, 300)); } finally { await ctx.close(); }
  }

  // a5 (A3 da rodada 4): duas remessas de fotos, a primeira com o cômodo excluído; o toast final junta os dois textos e é fixo
  await bloco(browser, pagina, async (page, erros) => {
    await criaComodoDemo(page, 'Duas Remessas', 'quatro');
    // as duas remessas entram na fila no mesmo instante (o segundo change antes de a primeira terminar)
    await page.evaluate(() => {
      const e = __estado(), c = e.medicoes.find((x) => x.id === e.med.comodoId);
      c.excluido = true;
      e.medFotoAlvo = { projetoId: e.med.projetoId, comodoId: e.med.comodoId };
      const inp = document.getElementById('med-add');
      const envia = () => { const dt = new DataTransfer(); dt.items.add(new File(['x'], 'foto.png', { type: 'image/png' })); inp.files = dt.files; inp.dispatchEvent(new Event('change')); };
      envia(); envia();
    });
    const final = await espera(() => page.evaluate(() => { const t = document.getElementById('toast'); return !!t && !t.hidden && /O cômodo foi excluído; a foto não foi guardada\./.test(t.textContent); }), 8000);
    const txt = await page.evaluate(() => document.getElementById('toast').textContent);
    ok('correções 5 (a5). duas remessas com o cômodo excluído: o toast final tem o texto da primeira e o da segunda', final && txt.indexOf('Duas Remessas: O cômodo foi excluído; a foto não foi guardada.') >= 0 && (txt.match(/O cômodo foi excluído; a foto não foi guardada\./g) || []).length === 2, txt);
    ok('correções 5 (a5). o toast final é fixo', await page.evaluate(() => document.getElementById('toast').classList.contains('toast-fixo')));
    ok('correções 5 (a5). sem erro de JavaScript (duas remessas)', erros.length === 0, erros.join(' | '));
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-'));
  const pagina = preparaPagina(tmp);
  const demo = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
  try {
    await caso1(demo, pagina);
    await caso10(demo, pagina);
    await casosExtras(demo, pagina, tmp);
    await casosFotosDemo(demo, pagina);
    await casosCorrecoes(demo, pagina);
    await casosCorrecoes4(demo, pagina);
    await casosD2(demo, pagina);
    await casosCorrecoes5(demo, pagina);
    await capturas(demo, pagina);
  } catch (e) {
    falhas++;
    console.log('FALHOU execução: ' + String(e.message).slice(0, 400));
  } finally {
    await demo.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  try {
    await nuvemCasos();
  } catch (e) {
    falhas++;
    console.log('FALHOU execução (nuvem): ' + String(e.message).slice(0, 400));
  } finally {
    try { if (browser) await browser.close(); } catch (e) { /* já fechado */ }
    for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  }
  console.log(falhas ? falhas + ' falha(s)' : 'todos os casos desta rodada passaram');
  process.exit(falhas ? 1 : 0);
})();
