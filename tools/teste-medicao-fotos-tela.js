// Testes das fotos da medição (seção T das correções 3 do M3, em /mnt/project-files/integracao-marceneiro-app/medicao/correcoes3-m3.md).
// Caso de nuvem: servidor de verdade, repassador que conta e segura pedidos, dois aparelhos em dois contextos (T17 é na demonstração).
// Cada T abre os seus contextos, registra a própria falha e fecha tudo ao sair, para o próximo começar limpo.
// Usa vários projetos porque cada um aceita só 20 cômodos. Portas próprias: servidor 19740 a 19779, repassador 22780 a 22859.
// Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Navegador: KL_CHROME=/caminho/do/chrome se o Playwright não trouxer o seu.
// Uso: node tools/teste-medicao-fotos-tela.js   (SO=T3,T8 roda só esses T, para conserto)
'use strict';
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const inicioExecucao = Date.now();
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x !== undefined ? ' → ' + String(x).slice(0, 400) : '')); };
async function espera(cond, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    try { if (await cond()) return true; } catch (e) { /* ainda carregando */ }
    await sleep(150);
  }
  return false;
}

// ---------- fotos: PNG de 1 x 1 com cor própria (bytes diferentes, para o servidor não reaproveitar uma foto pela outra) ----------
let contadorPng = 0;
function novaPng() {
  contadorPng++;
  const r = contadorPng % 256, g = (contadorPng * 37) % 256, b = (contadorPng * 91 + 7) % 256;
  const bloco = (tipo, dados) => {
    const t = Buffer.from(tipo, 'ascii');
    const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, dados])) >>> 0, 0);
    return Buffer.concat([tam, t, dados, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr),
    bloco('IDAT', zlib.deflateSync(Buffer.from([0, r, g, b]))), bloco('IEND', Buffer.alloc(0))]);
}
const fotoArq = (nome, buf) => ({ name: nome, mimeType: 'image/png', buffer: buf || novaPng() });

// ---------- estado da nuvem e dos projetos ----------
const DOM = 'klistocch.teste.app';
const USUARIO = 'felipe', SENHA = 'senha-forte-123', ESCRITORIO = 'esc.fotos';
const CLIENTE = 'clifotos01';
const PROJETOS = ['fotos01', 'fotos02', 'fotos03'];
const M = { PSERV: 0, cookie: '', ctl: null, url: '', browser: null, procs: [], abertos: [], projetoDe: {} };
let vez = 0;
function projetoDaVez() { return PROJETOS[(vez++) % PROJETOS.length]; }

// ---------- pedidos ao servidor (com a sessão do administrador, como a tela de cima) ----------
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
// bytes crus de um arquivo do servidor (/blob)
function pedidoBin(porta, cookie, caminho) {
  return new Promise((res, rej) => {
    const h = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', cookie: cookie };
    const q = http.request({ host: '127.0.0.1', port: porta, method: 'GET', path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (d) => partes.push(d));
      rs.on('end', () => res({ s: rs.statusCode, b: Buffer.concat(partes) }));
    });
    q.on('error', rej); q.end();
  });
}
// envia a foto crua ao servidor, com a sessão; j.id é o nome que o servidor deu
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

// repassador: "cortado" derruba a conexão; "segurar" prende cada POST /api/foto até soltaPresas; ctl guarda o que passou
function repassador(portaServ, ctl) {
  return http.createServer((q, s) => {
    if (q.method === 'POST' && q.url.indexOf('/api/foto') === 0) ctl.fotoPosts++; // todo envio de foto, com ou sem resposta (b4)
    if (ctl.cortado) { q.socket.destroy(); return; }
    const partes = [];
    q.on('data', (d) => partes.push(d));
    q.on('end', () => {
      const corpo = Buffer.concat(partes);
      if (q.method === 'POST' && q.url.indexOf('/api/op') === 0) ctl.ops.push(corpo.toString('utf8'));
      const encaminha = () => {
        const h = Object.assign({}, q.headers, { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https' });
        const r = http.request({ host: '127.0.0.1', port: portaServ, method: q.method, path: q.url, headers: h }, (rs) => {
          ctl.rotas.push(q.method + ' ' + q.url.split('?')[0] + ' ' + rs.statusCode);
          if (q.method === 'POST' && q.url.indexOf('/api/foto') === 0) {
            const t = [];
            rs.on('data', (d) => t.push(d));
            rs.on('end', () => { try { const j = JSON.parse(Buffer.concat(t).toString('utf8')); if (j && j.id) ctl.idsFoto.push(j.id); } catch (e) { /* sem id */ } });
          }
          s.writeHead(rs.statusCode, rs.headers); rs.pipe(s);
        });
        r.on('error', () => s.destroy());
        r.end(corpo);
      };
      if (ctl.segurar && q.method === 'POST' && q.url.indexOf('/api/foto') === 0) { ctl.presas.push(encaminha); return; }
      encaminha();
    });
  });
}
function soltaPresas(ctl) { const f = ctl.presas.splice(0); f.forEach((g) => g()); return f.length; }
function medOps(ctl) {
  return ctl.ops.map((s) => { try { return JSON.parse(s); } catch (e) { return null; } }).filter((o) => o && o.coll === 'medicoes');
}
const contaRota = (ctl, texto) => ctl.rotas.filter((r) => r === texto).length;
async function lerDoc(porta, cookie, id) {
  const r = await pedido(porta, 'GET', '/api/all', undefined, { cookie });
  return ((r.j && r.j.cols && r.j.cols.medicoes) || {})[id] || null;
}
// devolve o documento só se a condição chegou ao servidor; se não chegou, diz o último que foi lido e devolve null
async function esperaDoc(porta, cookie, id, teste, ms) {
  let d = null;
  const chegou = await espera(async () => { d = await lerDoc(porta, cookie, id); return !!d && teste(d); }, ms || 8000);
  if (!chegou) { console.log('   condição não chegou ao servidor: ' + JSON.stringify(d ?? null).slice(0, 400)); return null; }
  return d;
}
const doc = (id, teste, ms) => esperaDoc(M.PSERV, M.cookie, id, teste, ms || 10000);
// fotos vivas de um cômodo (item t 'foto' que não foi apagado)
const fotosDoc = (d) => Object.keys(d || {}).filter((k) => k.indexOf('i_') === 0 && d[k] && d[k].t === 'foto' && d[k].apagado !== true);

// ---------- aparelhos (um contexto por pessoa; tudo o que abre aqui fecha ao fim do T) ----------
async function entra(page, usuario, senha) {
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
  // entrar recarrega a página: a marca some com a página antiga, e aguardaTabs só aceita a nova
  await page.evaluate(() => { window.__paginaAntiga = true; }); await page.click('#kl-ok');
}
async function aguardaTabs(page) {
  await page.waitForFunction(() => !window.__paginaAntiga && !document.getElementById('splash') && document.querySelectorAll('button.tab[role="tab"]').length > 0, null, { timeout: 20000 });
}
async function aparelho(usuario, opcoes) {
  const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  M.abertos.push(ctx);
  if (opcoes && opcoes.initScript) await ctx.addInitScript(opcoes.initScript);
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  // a câmera ou a galeria aberta fica aberta até o teste decidir (sem isto, o navegador a fecha e dispara "cancel")
  page.on('filechooser', () => { /* não responde: a entrada de arquivo continua aberta */ });
  await page.goto(M.url, { waitUntil: 'load' });
  await entra(page, usuario, SENHA);
  await aguardaTabs(page);
  return { ctx, page, erros };
}

// ---------- a ficha pela nuvem (cômodos criados pela janela, como a pessoa faria) ----------
async function abreFichaNuvem(page, pid) {
  if ((await page.locator('#ficha-med .med-ov').count()) > 0) await fechaFicha(page); // a ficha aberta cobre a barra de abas
  await page.click('#tab-projetos', { timeout: 15000 });
  await page.waitForSelector('[data-action="medicao"][data-id="' + pid + '"]', { timeout: 15000 });
  await page.click('[data-action="medicao"][data-id="' + pid + '"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 8000 });
}
async function fechaFicha(page) {
  await page.click('#ficha-med [data-action="med-fechar"]', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll('#ficha-med .med-ov').length === 0, null, { timeout: 8000 });
}
// cria o cômodo pela janela sem esperar o servidor (para o caso sem rede)
async function criaComodoSemRede(page, nome, pid) {
  const p = pid || projetoDaVez();
  M.projetoDe[nome] = p;
  await abreFichaNuvem(page, p);
  await page.click('[data-action="med-novo"]');
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await page.fill('#med-nome', nome);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="acabado"]');
  await page.check('input[name="forma"][value="quatro"]');
  await fechaToastFixo(page); // o toast fixo (aviso ou falha) cobre "Criar cômodo": a pessoa toca nele antes (B3)
  await page.click('#modal button[type=submit]');
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
}
// cria o cômodo e devolve o id que o servidor recebeu
async function criaComodo(page, nome, pid) {
  await criaComodoSemRede(page, nome, pid);
  await espera(() => medOps(M.ctl).some((o) => o.op === 'set' && o.data && o.data.nome === nome), 8000);
  const o = medOps(M.ctl).find((x) => x.op === 'set' && x.data && x.data.nome === nome);
  return o ? o.id : null;
}
// abre um cômodo que já existe (pela lista do projeto dele)
async function abreComodo(page, nome) {
  await abreFichaNuvem(page, M.projetoDe[nome] || PROJETOS[0]);
  await page.locator('#ficha-med .med-comodo', { hasText: nome }).first().click({ timeout: 15000 });
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
}
// ids do cômodo com esse nome no servidor (conta quantos chegaram)
async function idsPorNome(nome) {
  const r = await pedido(M.PSERV, 'GET', '/api/all', undefined, { cookie: M.cookie });
  const todos = (r.j && r.j.cols && r.j.cols.medicoes) || {};
  return Object.keys(todos).filter((k) => todos[k] && todos[k].nome === nome);
}

// ---------- leitura da tela (só o que a pessoa vê) ----------
const nImgs = (page) => page.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length);
const imgsIds = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#ficha-med img[data-med-foto]')).map((i) => i.dataset.medFoto));
const faixa = (page) => page.evaluate(() => { const f = document.getElementById('med-faixa'); return f ? f.textContent : ''; });
const toastDe = (page) => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
const temTexto = (page, texto, ms) => espera(() => page.evaluate((x) => document.body.innerText.indexOf(x) >= 0, texto), ms || 15000);
// o toast fixo cobre botões: a pessoa toca nele e ele fecha (A2 das correções 4)
async function fechaToastFixo(page) {
  const t = page.locator('#toast.toast-fixo:not([hidden])');
  if ((await t.count()) > 0) {
    await t.first().click({ timeout: 5000 });
    await espera(() => page.evaluate(() => { const x = document.getElementById('toast'); return !x || x.hidden; }), 5000);
  }
}
// adiciona fotos pelo botão Escolher fotos (a ficha já aberta)
async function escolheFotos(page, arquivos) {
  await page.click('#ficha-med [data-action="med-foto-add"]');
  await page.setInputFiles('#med-add', arquivos);
}
// segura a preparação: cada foto fica em "preparo" até soltar; a conversão rejeitada cai no caminho do arquivo aceito
async function segura(page) {
  await page.evaluate(() => {
    window.__presas = [];
    window.createImageBitmap = function () { return new Promise(function (res, rej) { window.__presas.push(rej); }); };
    window.__solta = function () { var f = window.__presas.splice(0); f.forEach(function (r) { r(new Error('solta pelo teste')); }); return f.length; };
  });
}
const presas = (page) => page.evaluate(() => (window.__presas || []).length);
const solta = (page) => page.evaluate(() => (window.__solta ? window.__solta() : 0));

// ---------- cada T: limpa o que a nuvem guardou, roda, registra a própria falha e fecha os seus contextos ----------
async function limpaT() {
  M.ctl.cortado = false; M.ctl.segurar = false;
  soltaPresas(M.ctl);
  for (const c of M.abertos.splice(0)) { try { await c.close(); } catch (e) { /* já fechado */ } }
}
// SO=T3,T8 roda só esses T; sem a variável, roda todos
const SO = process.env.SO ? new Set(process.env.SO.split(',').map((s) => s.trim()).filter(Boolean)) : null;
let rodados = 0;
async function bloco(nome, fn) {
  if (SO && !SO.has(nome.split(' ')[0])) return;
  rodados++;
  const t0 = Date.now();
  await limpaT();
  try { await fn(); } catch (e) { falhas++; console.log('FALHOU ' + nome + ' (execução): ' + String(e.message).slice(0, 400)); }
  finally { await limpaT(); }
  console.log('   ' + nome.split(' ')[0] + ' levou ' + Math.round((Date.now() - t0) / 1000) + ' s');
}

// ---------- T1 a T6 ----------
// T1: a foto tirada num cômodo, voltando e abrindo outro, vai para o primeiro (F6 na ordem certa)
async function T1() {
  const a = await aparelho(USUARIO), p = a.page;
  const id1 = await criaComodo(p, 'Ordem Um');
  await p.click('#ficha-med [data-action="med-foto-cam"]');
  await p.click('#ficha-med [data-action="med-voltar"]');
  await fechaFicha(p);
  const id2 = await criaComodo(p, 'Ordem Dois');
  await p.setInputFiles('#med-cam', [fotoArq('camera.png')]);
  const d1 = id1 ? await doc(id1, (d) => fotosDoc(d).length === 1) : null;
  const d2 = id2 ? await lerDoc(M.PSERV, M.cookie, id2) : null;
  ok('T1 a foto tirada em "Ordem Um" vai para ele, e "Ordem Dois" não ganha foto', !!d1 && fotosDoc(d1).length === 1 && !!d2 && fotosDoc(d2).length === 0,
    'um=' + (d1 ? fotosDoc(d1).length : 'nulo') + ' dois=' + (d2 ? fotosDoc(d2).length : 'nulo'));
}

// T2: duas fotos diferentes sem rede; cada uma guarda os próprios bytes e a legenda; recarregar sem rede mostra as duas
async function T2() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Dois Pngs');
  const bufVerm = novaPng(), bufAzul = novaPng();
  const base = contaRota(M.ctl, 'POST /api/foto 200');
  M.ctl.cortado = true; await a.ctx.setOffline(true);
  await escolheFotos(p, [fotoArq('parede.png', bufVerm), fotoArq('vista.png', bufAzul)]);
  const duas = await espera(async () => (await nImgs(p)) === 2, 15000);
  await p.locator('#ficha-med input[data-campo="legenda"]').first().fill('Parede A');
  await p.locator('#ficha-med input[data-campo="legenda"]').first().press('Enter');
  await sleep(500);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Dois Pngs');
  const vistas = await espera(() => p.evaluate(() => { const im = Array.from(document.querySelectorAll('#ficha-med img[data-med-foto]')); return im.length === 2 && im.every((i) => i.complete && i.naturalWidth > 0); }), 15000);
  const legs = await p.locator('#ficha-med input[data-campo="legenda"]').evaluateAll((els) => els.map((e) => e.value));
  ok('T2 sem rede, recarregado: as duas fotos abrem (naturalWidth>0) e a legenda "Parede A" está', !!duas && vistas && legs.indexOf('Parede A') >= 0, JSON.stringify({ duas, vistas, legs }));
  M.ctl.cortado = false; await a.ctx.setOffline(false);
  const tudo = await espera(() => faixa(p).then((t) => /Tudo salvo no servidor/.test(t)), 30000);
  const d = id ? await doc(id, (x) => fotosDoc(x).length === 2, 20000) : null;
  let bytesOk = false, detalhe = '';
  if (d) {
    const ks = fotosDoc(d), pa = ks.find((k) => d[k].legenda === 'Parede A'), outra = ks.find((k) => k !== pa);
    const bA = pa ? await pedidoBin(M.PSERV, M.cookie, '/blob/' + encodeURIComponent(d[pa].foto)) : { b: null };
    const bB = outra ? await pedidoBin(M.PSERV, M.cookie, '/blob/' + encodeURIComponent(d[outra].foto)) : { b: null };
    bytesOk = !!bA.b && bA.b.equals(bufVerm) && !!bB.b && bB.b.equals(bufAzul);
    detalhe = 'legendas=' + JSON.stringify(ks.map((k) => d[k].legenda));
  }
  ok('T2 religa: cada /blob tem os bytes da própria foto, com a legenda certa', tudo && bytesOk, detalhe + ' tudo=' + tudo);
  ok('T2 um POST /api/foto por foto (duas no total)', contaRota(M.ctl, 'POST /api/foto 200') - base === 2, contaRota(M.ctl, 'POST /api/foto 200') - base);
}

// T3: remover foto na fila (sem POST nem item) e remover com a foto já em envio (o arquivo sai do servidor)
async function T3() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Remove Fila');
  const base = M.ctl.fotoPosts;
  M.ctl.cortado = true; await a.ctx.setOffline(true);
  await escolheFotos(p, [fotoArq('fila.png')]);
  await espera(async () => (await nImgs(p)) === 1, 15000);
  const bot = '#ficha-med [data-action="med-foto-remover"]';
  await p.locator(bot).first().click(); await p.locator(bot).first().click();
  const sumiu = await espera(async () => (await nImgs(p)) === 0, 8000);
  // a remoção na fila grava depois do estado: espera a fila zerar antes de religar (B1)
  const filaZero = await espera(() => p.evaluate(() => !!window.KlNet && KlNet.naFila() === 0), 15000);
  M.ctl.cortado = false; await a.ctx.setOffline(false);
  const tudo = await espera(() => faixa(p).then((t) => /Tudo salvo no servidor/.test(t)), 30000);
  await sleep(1000);
  const d = id ? await lerDoc(M.PSERV, M.cookie, id) : null;
  ok('T3 remover na fila: a foto sai da tela, nenhum POST /api/foto e nenhum item no servidor',
    sumiu && filaZero && tudo && M.ctl.fotoPosts - base === 0 && !!d && fotosDoc(d).length === 0,
    'sumiu=' + sumiu + ' filaZero=' + filaZero + ' tudo=' + tudo + ' posts=' + (M.ctl.fotoPosts - base));
  // com a foto em envio: o envio fica preso no repassador; remover; soltar; o arquivo tem de sair do servidor
  M.ctl.idsFoto = [];
  M.ctl.segurar = true;
  await escolheFotos(p, [fotoArq('em-envio.png')]);
  const preso = await espera(() => M.ctl.presas.length === 1, 15000);
  await p.locator(bot).first().click(); await p.locator(bot).first().click();
  M.ctl.segurar = false; soltaPresas(M.ctl);
  const chegou = await espera(() => M.ctl.idsFoto.length === 1, 20000);
  const nome = M.ctl.idsFoto[0];
  const sai = nome ? await espera(async () => (await pedidoBin(M.PSERV, M.cookie, '/blob/' + encodeURIComponent(nome))).s === 404, 20000) : false;
  ok('T3 remover com a foto em envio: o arquivo sai do servidor (/blob 404)', preso && chegou && sai, 'preso=' + preso + ' chegou=' + chegou + ' nome=' + String(nome));
}

// T4: segurar com a fila vazia, a sessão cai, soltar: as duas vão para a fila; entrar de novo: as duas chegam
async function T4() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Segura Sair');
  await segura(p);
  await escolheFotos(p, [fotoArq('um.png'), fotoArq('dois.png')]);
  const umaPresa = await espera(async () => (await presas(p)) === 1, 15000);
  await a.ctx.clearCookies();
  const login = await espera(async () => (await p.locator('#kl-u').count()) > 0, 15000);
  await solta(p); // a primeira foto segue; a remessa prepara a segunda, que volta a ficar presa
  const segundaPresa = await espera(async () => (await presas(p)) === 1, 15000);
  const doisPresas = umaPresa && segundaPresa;
  await solta(p);
  // duas fotos são quatro itens na fila: cada foto e o item dela (B2)
  const naFila = await espera(() => p.evaluate(() => !!window.KlNet && KlNet.naFila() === 4), 10000);
  const valorFila = await p.evaluate(() => (window.KlNet && KlNet.naFila ? KlNet.naFila() : null));
  ok('T4 soltar sem sessão: as duas fotos ficam na fila (naFila()===4: foto e item de cada uma)', doisPresas && login && naFila, 'presas=' + doisPresas + ' login=' + login + ' naFila=' + valorFila);
  await entra(p, USUARIO, SENHA); await aguardaTabs(p);
  const d = id ? await doc(id, (x) => fotosDoc(x).length === 2, 25000) : null;
  ok('T4 entrar de novo: as duas fotos estão no servidor', !!d && fotosDoc(d).length === 2, d ? fotosDoc(d).length : 'sem cômodo');
}

// T5: cômodo excluído por outra pessoa com a foto segura: solta, e nenhuma foto vai ao servidor; o aviso certo sai
async function T5() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Excluido Segura');
  await segura(p);
  await escolheFotos(p, [fotoArq('segura.png')]);
  const presa = await espera(async () => (await presas(p)) === 1, 15000);
  const base = M.ctl.fotoPosts;
  const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: id, data: { excluido: true } }, { cookie: M.cookie, 'x-op': 'op-t5-' + Date.now() });
  const avisou = await temTexto(p, 'Este cômodo foi excluído por outra pessoa.', 20000);
  await solta(p);
  const msg = await espera(() => p.evaluate(() => /O cômodo foi excluído; a foto não foi guardada\./.test((document.getElementById('toast') || {}).textContent || '')), 15000);
  await sleep(1500); // janela para um POST tardio aparecer no repassador
  const posts = M.ctl.fotoPosts - base;
  ok('T5 cômodo excluído com a foto segura: nenhum POST /api/foto e o aviso certo',
    r.s === 200 && presa && avisou && msg && posts === 0, 'op=' + r.s + ' presa=' + presa + ' avisou=' + avisou + ' msg=' + msg + ' posts=' + posts);
}

// T6: a marca de câmera aberta. (a) soltar com a câmera aberta mantém a marca e a recarga avisa; (b) cancelar com foto em preparo mantém;
// (c) cancelar sem nada em preparo não deixa marca; (d) aviso do servidor e medida perdida saem juntos; (e) sessão vencida avisa depois do login
async function T6() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Marca Um');
  await segura(p);
  await escolheFotos(p, [fotoArq('um.png')]);
  await espera(async () => (await presas(p)) === 1, 15000);
  await p.click('#ficha-med [data-action="med-foto-cam"]');
  await solta(p);
  await espera(async () => (await nImgs(p)) === 1, 15000);
  const marcaA = await p.evaluate(() => localStorage.getItem('kl_med_foto'));
  ok('T6a soltar com a câmera aberta: a marca continua', marcaA !== null, marcaA);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  const avisoA = await temTexto(p, 'A tela recarregou enquanto a câmera ou a galeria estava aberta.', 15000);
  ok('T6a recarregar avisa da câmera aberta', avisoA);

  await criaComodo(p, 'Marca Dois');
  await segura(p);
  await escolheFotos(p, [fotoArq('dois.png')]);
  await espera(async () => (await presas(p)) === 1, 15000);
  await p.evaluate(() => document.getElementById('med-add').dispatchEvent(new Event('cancel')));
  const marcaB1 = await p.evaluate(() => localStorage.getItem('kl_med_foto'));
  await solta(p);
  const sumiuB = await espera(() => p.evaluate(() => localStorage.getItem('kl_med_foto') === null), 10000);
  ok('T6b cancelar com a foto 1 em preparo: a marca continua até a foto sair', marcaB1 !== null && sumiuB, 'marca_depois_do_cancel=' + marcaB1 + ' saiu=' + sumiuB);

  await criaComodo(p, 'Marca Tres');
  await p.click('#ficha-med [data-action="med-foto-cam"]');
  await p.evaluate(() => document.getElementById('med-cam').dispatchEvent(new Event('cancel')));
  const marcaC = await espera(() => p.evaluate(() => localStorage.getItem('kl_med_foto') === null), 8000);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await sleep(1500); // o aviso sairia logo no início; a espera curta deixa a tela montar antes de olhar
  const semAviso = await p.evaluate(() => document.body.innerText.indexOf('A tela recarregou') < 0);
  ok('T6c cancelar sem nada em preparo: a marca some e a recarga não avisa', marcaC && semAviso, 'marcaSumiu=' + marcaC + ' semAviso=' + semAviso);

  await p.route('**/api/avisos', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ avisos: [{ texto: 'Aviso de teste do servidor.' }] }) }));
  await p.evaluate(() => sessionStorage.setItem('kl_med_perdido', 'Medida de teste perdida.'));
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  const dois = await espera(() => p.evaluate(() => { const t = document.getElementById('toast'); const x = t && !t.hidden ? t.textContent : ''; return x.indexOf('Aviso de teste do servidor.') >= 0 && x.indexOf('Medida de teste perdida.') >= 0; }), 15000);
  await p.unroute('**/api/avisos');
  ok('T6d aviso do servidor e medida perdida aparecem juntos', dois);

  await criaComodo(p, 'Marca Quatro');
  await p.click('#ficha-med [data-action="med-foto-cam"]');
  await a.ctx.clearCookies();
  const logou = await espera(async () => (await p.locator('#kl-u').count()) > 0, 15000);
  await entra(p, USUARIO, SENHA); await aguardaTabs(p);
  const depois = await temTexto(p, 'A tela recarregou enquanto a câmera ou a galeria estava aberta.', 20000);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await sleep(1500);
  const segunda = await p.evaluate(() => document.body.innerText.indexOf('A tela recarregou') < 0);
  ok('T6e sessão vencida com câmera aberta: avisa depois do login e não na segunda recarga', logou && depois && segunda, 'login=' + logou + ' depois=' + depois + ' segunda_sem=' + segunda);
}

// T7: nota.txt sozinho não mostra "Enviando"; o erro fica na ficha até "Entendi"; a falha da remessa 1 segue visível com a 2 em preparo
async function T7() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Nota Texto');
  const txt = () => ({ name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('isto nao e foto') });
  await escolheFotos(p, [txt()]);
  const msg = await temTexto(p, 'Foto 1 de 1: Formato de foto', 15000);
  // a caixa de erro entra no próximo redesenho (até 2 s): espera por ela com condição (B4)
  const caixa = await espera(() => p.evaluate(() => { const x = document.querySelector('#ficha-med .med-aviso'); return !!x && /Formato de foto/.test(x.textContent); }), 6000);
  const semEnviando = await p.evaluate(() => !/Enviando foto/.test((document.getElementById('toast') || {}).textContent || ''));
  const aviso = await p.evaluate(() => { const x = document.querySelector('#ficha-med .med-aviso'); return x ? x.textContent : ''; });
  ok('T7 nota.txt sozinho: sem "Enviando" no toast e o erro na ficha', msg && caixa && semEnviando && /Formato de foto/.test(aviso), 'msg=' + msg + ' caixa=' + caixa + ' semEnviando=' + semEnviando + ' aviso=' + aviso.slice(0, 120));
  const ateEntendi = await p.evaluate(() => !!document.querySelector('#ficha-med .med-aviso'));
  await p.click('#ficha-med [data-action="med-foto-ciente"]');
  const saiu = await espera(() => p.evaluate(() => !document.querySelector('#ficha-med .med-aviso')), 8000);
  ok('T7 o erro fica na ficha até "Entendi"', ateEntendi && saiu, 'antes=' + ateEntendi + ' saiu=' + saiu);
  await escolheFotos(p, [txt()]);
  await temTexto(p, 'Foto 1 de 1: Formato de foto', 15000);
  await segura(p);
  await escolheFotos(p, [fotoArq('segunda.png')]);
  const presa = await espera(async () => (await presas(p)) === 1, 15000);
  const visivel = await espera(() => p.evaluate(() => { const x = document.querySelector('#ficha-med .med-aviso'); return !!x && /Formato de foto/.test(x.textContent); }), 6000);
  await solta(p);
  const chegou = await espera(async () => (await nImgs(p)) === 1, 15000);
  ok('T7 a falha da remessa 1 segue visível com a remessa 2 em preparo', presa && visivel && chegou, 'presa=' + presa + ' visivel=' + visivel + ' chegou=' + chegou);
}

// T8: legenda do colega aparece no meu cartão; select focado antes de ela chegar: a escolha depois leva o valor do colega em "antes";
// foco sem escolha, legenda do colega chega, escolha depois: "antes" vazio
async function T8() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Colega Legenda');
  const b = await aparelho(ESCRITORIO), q = b.page;
  await abreComodo(q, 'Colega Legenda');
  await escolheFotos(p, [fotoArq('a1.png'), fotoArq('a2.png')]);
  await espera(async () => (await nImgs(p)) === 2, 20000);
  await espera(async () => (await nImgs(q)) === 2, 20000);
  const ids = await imgsIds(p);
  const f1 = ids[0], f2 = ids[1];
  await p.locator('#ficha-med select[data-foto-item]').nth(0).focus();
  await q.locator('#ficha-med input[data-campo="legenda"]').nth(0).fill('Parede do colega');
  await q.locator('#ficha-med input[data-campo="legenda"]').nth(0).press('Enter');
  const chegou1 = await doc(id, (d) => d[f1] && d[f1].legenda === 'Parede do colega', 15000);
  const colegaNaTela = await espera(() => p.evaluate(() => { const i = document.querySelectorAll('#ficha-med input[data-campo="legenda"]')[0]; return !!i && i.value === 'Parede do colega'; }), 15000);
  await p.locator('#ficha-med select[data-foto-item]').nth(0).selectOption('Porta');
  const d1 = await doc(id, (d) => d[f1] && d[f1].legenda === 'Porta', 15000);
  // "antes" é uma lista de linhas {campo, valor, rev}: a legenda do colega está lá como linha de campo 'legenda' (B5)
  const antes1 = d1 && d1[f1] && Array.isArray(d1[f1].antes) ? d1[f1].antes : [];
  ok('T8 legenda do colega chega; a escolha depois do foco grava "Porta" e "antes" tem a legenda do colega',
    !!chegou1 && colegaNaTela && !!d1 && antes1.some((l) => l.campo === 'legenda' && l.valor === 'Parede do colega'), d1 ? JSON.stringify(d1[f1]) : 'sem cômodo');
  await p.locator('#ficha-med select[data-foto-item]').nth(1).focus();
  await p.locator('#ficha-med select[data-foto-item]').nth(1).evaluate((s) => s.blur());
  await q.locator('#ficha-med input[data-campo="legenda"]').nth(1).fill('Janela');
  await q.locator('#ficha-med input[data-campo="legenda"]').nth(1).press('Enter');
  const chegou2 = await doc(id, (d) => d[f2] && d[f2].legenda === 'Janela', 15000);
  // a escolha só depois de "Janela" aparecer na tela de A (B5)
  const janelaNaTela = await espera(() => p.evaluate(() => Array.from(document.querySelectorAll('#ficha-med input[data-campo="legenda"]')).some((i) => i.value === 'Janela')), 15000);
  await p.locator('#ficha-med select[data-foto-item]').nth(1).selectOption('Porta');
  const d2 = await doc(id, (d) => d[f2] && d[f2].legenda === 'Porta', 15000);
  const antes2 = d2 && d2[f2] && Array.isArray(d2[f2].antes) ? d2[f2].antes : [];
  ok('T8 foco sem escolha, "Janela" do colega na tela, depois "Porta": "antes" sem linha de legenda', !!chegou2 && janelaNaTela && !!d2 && !antes2.some((l) => l.campo === 'legenda'), d2 ? JSON.stringify(d2[f2]) : 'sem cômodo');
}

// T9: "Vista geral" (sem parede) e duas sugestões de parede no mesmo envio de três fotos, na ordem da tela
async function T9() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Tres Envio');
  const base = contaRota(M.ctl, 'POST /api/foto 200');
  const bufs = [novaPng(), novaPng(), novaPng()];
  await escolheFotos(p, [fotoArq('x1.png', bufs[0]), fotoArq('x2.png', bufs[1]), fotoArq('x3.png', bufs[2])]);
  const tres = await espera(async () => (await nImgs(p)) === 3, 30000);
  await p.locator('#ficha-med select[data-foto-item]').nth(0).selectOption('Vista geral');
  await p.locator('#ficha-med select[data-foto-item]').nth(1).selectOption('Parede B');
  const ids = await imgsIds(p);
  const d = await doc(id, (x) => fotosDoc(x).length === 3 && fotosDoc(x).some((k) => x[k].legenda === 'Parede B' && x[k].parede === 'B'), 20000);
  const vista = d ? fotosDoc(d).find((k) => d[k].legenda === 'Vista geral') : null;
  // a ordem prova-se pelos bytes: a 1ª, a 2ª e a 3ª imagens da tela são x1, x2 e x3 (B6)
  const bytesNaTela = [];
  if (d) for (const i of ids) { const f = d[i] ? d[i].foto : null; bytesNaTela.push(f ? (await pedidoBin(M.PSERV, M.cookie, '/blob/' + encodeURIComponent(f))).b : null); }
  const ordenada = ids.length === 3 && bytesNaTela.length === 3 && bytesNaTela.every((b, i) => !!b && b.equals(bufs[i]));
  const mesmaLista = !!d && ids.slice().sort().join() === fotosDoc(d).slice().sort().join();
  ok('T9 três fotos num envio: "Vista geral" sem parede, "Parede B" com a letra, na ordem da tela',
    tres && !!d && !!vista && d[vista].parede == null && ordenada && mesmaLista && contaRota(M.ctl, 'POST /api/foto 200') - base === 3,
    'tres=' + tres + ' vista=' + (vista ? JSON.stringify(d[vista]) : 'nenhuma') + ' ordenada=' + ordenada + ' mesmaLista=' + mesmaLista);
}

// T10: com foto em preparo, a ficha não diz "Tudo salvo" e o aviso de sair fica ligado; soltar desliga
async function T10() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Preparo Pendente');
  await segura(p);
  await escolheFotos(p, [fotoArq('p.png')]);
  const presa = await espera(async () => (await presas(p)) === 1, 15000);
  const f1 = await faixa(p);
  ok('T10 com foto em preparo a faixa não diz "Tudo salvo no servidor"', presa && !/Tudo salvo no servidor/.test(f1), f1.slice(0, 120));
  await fechaFicha(p);
  const ligado = await p.evaluate(() => typeof window.klAlteracaoPendente === 'function' && !!window.klAlteracaoPendente());
  await solta(p);
  const desligou = await espera(() => p.evaluate(() => !window.klAlteracaoPendente()), 20000);
  ok('T10 com foto em preparo klAlteracaoPendente é verdadeiro; soltar desliga', ligado && desligou, 'ligado=' + ligado + ' desligou=' + desligou);
}

// T11: corte de verdade (sem rede e cortado) com a foto já no servidor: a ficha diz "Sem internet para mostrar."; religar dispara kl-conexao, a imagem volta e o aviso some (B7)
async function T11() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Imagem Falha');
  await escolheFotos(p, [fotoArq('imagem.png')]);
  await espera(async () => (await nImgs(p)) === 1, 15000);
  await espera(() => faixa(p).then((t) => /Tudo salvo no servidor/.test(t)), 30000); // a foto tem de estar no servidor antes do corte
  M.ctl.cortado = true; await a.ctx.setOffline(true);
  // recarrega sem rede: a imagem sai da memória do navegador e a ficha tem de buscar /blob/ de novo (a foto é do servidor)
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Imagem Falha');
  const falhou = await espera(() => p.evaluate(() => !!document.querySelector('#ficha-med img.med-foto-falhou')), 15000);
  const aviso = await p.evaluate(() => { const x = document.querySelector('#ficha-med .med-foto-aviso'); return x ? x.textContent : ''; });
  await p.evaluate(() => { window.__kc = 0; window.addEventListener('kl-conexao', function () { window.__kc++; }); });
  M.ctl.cortado = false; await a.ctx.setOffline(false);
  const religou = await espera(() => p.evaluate(() => window.__kc > 0), 20000);
  const volta = await espera(() => p.evaluate(() => { const i = document.querySelector('#ficha-med img[data-med-foto]'); return !!i && !i.classList.contains('med-foto-falhou') && i.naturalWidth > 0; }), 20000);
  const semAviso = await p.evaluate(() => { const x = document.querySelector('#ficha-med .med-foto-aviso'); return !x || x.textContent === ''; });
  ok('T11 sem rede a imagem falha e a ficha diz "Sem internet para mostrar."; ao religar, imagem de volta e aviso vazio',
    falhou && aviso.indexOf('Sem internet para mostrar.') >= 0 && religou && volta && semAviso,
    'falhou=' + falhou + ' aviso=' + aviso + ' religou=' + religou + ' volta=' + volta + ' semAviso=' + semAviso);
}

// T12: limite de 40 fotos (39 pela API e duas numa remessa) e de 200 itens (199 anotações e duas fotos): a segunda fica de fora e a mensagem diz qual limite
async function T12() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Limite Quarenta');
  const ap = await pedidoFoto(M.PSERV, M.cookie, novaPng());
  const nome = ap.j && ap.j.id;
  const lote = {};
  for (let i = 0; i < 39; i++) lote['i_f' + String(i).padStart(7, '0')] = { t: 'foto', foto: nome, legenda: null };
  const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: id, data: lote }, { cookie: M.cookie, 'x-op': 'op-t12-lote40-' + Date.now() });
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Limite Quarenta');
  const trinta = await espera(async () => (await nImgs(p)) === 39, 15000);
  await segura(p);
  await escolheFotos(p, [fotoArq('q1.png'), fotoArq('q2.png')]);
  const presa = await espera(async () => (await presas(p)) === 1, 15000);
  await solta(p);
  const msg40 = await temTexto(p, 'Este cômodo chegou a 40 fotos. 1 foto ficou de fora.', 20000);
  const d40 = await doc(id, (x) => fotosDoc(x).length === 40, 15000);
  ok('T12 limite de 40: a segunda foto fica de fora e a mensagem diz o limite de fotos', r.s === 200 && trinta && presa && msg40 && !!d40, 'lote=' + r.s + ' trinta=' + trinta + ' msg=' + msg40 + ' servidor40=' + !!d40);
  await criaComodo(p, 'Limite Duzentos');
  const id2 = M.ctl ? (await idsPorNome('Limite Duzentos'))[0] : null;
  const lote200 = {};
  for (let i = 0; i < 199; i++) lote200['i_n' + String(i).padStart(7, '0')] = { t: 'nota', texto: 'nota ' + i };
  const r2 = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: id2, data: lote200 }, { cookie: M.cookie, 'x-op': 'op-t12-lote200-' + Date.now() });
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Limite Duzentos');
  const n199 = await espera(() => p.evaluate(() => document.querySelectorAll('#ficha-med textarea[data-t="nota"]').length === 199), 15000);
  await segura(p);
  await escolheFotos(p, [fotoArq('h1.png'), fotoArq('h2.png')]);
  const presa2 = await espera(async () => (await presas(p)) === 1, 15000);
  await solta(p);
  const msg200 = await temTexto(p, 'Este cômodo chegou a 200 itens. 1 foto ficou de fora.', 20000);
  const d200 = id2 ? await doc(id2, (x) => fotosDoc(x).length === 1, 15000) : null;
  ok('T12 limite de 200 itens: a segunda foto fica de fora e a mensagem diz o limite de itens', r2.s === 200 && n199 && presa2 && msg200 && !!d200, 'lote=' + r2.s + ' n199=' + n199 + ' msg=' + msg200 + ' servidor1=' + !!d200);
}

// T13: medida recusada pelo servidor aparece na faixa do cômodo; cômodo inteiro criado sem rede e recusado ao religar aparece na faixa da lista
async function T13() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Medida Recusada');
  const recusa = (r) => { if (r.request().method() === 'POST' && (r.request().postData() || '').indexOf('"medicoes"') >= 0) return r.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ erro: 'teste', mensagem: 'Medida recusada no teste.' }) }); return r.continue(); };
  await p.route('**/api/op**', recusa);
  await p.fill('#med-i_parede_a-comp', '3520'); await p.press('#med-i_parede_a-comp', 'Enter');
  const naFaixa = await temTexto(p, 'O servidor não aceitou 1 alteração desta medição.', 20000);
  await p.unroute('**/api/op**');
  await a.ctx.setOffline(true);
  await p.click('#ficha-med [data-action="med-voltar"]');
  await fechaFicha(p);
  await criaComodoSemRede(p, 'Comodo Recusado');
  await p.route('**/api/op**', recusa);
  await a.ctx.setOffline(false);
  // sem clicar em "‹ Cômodos": a tela volta sozinha à lista (lista = sem .med-titulo, que só existe dentro de um cômodo) e mostra a faixa dela (B8)
  const naLista = await espera(() => p.evaluate(() => { const f = document.getElementById('med-faixa'); return !!f && !document.querySelector('#ficha-med .med-titulo') && /O servidor não aceitou/.test(f.textContent); }), 25000);
  await p.unroute('**/api/op**');
  ok('T13 medida recusada: a faixa do cômodo diz que o servidor não aceitou', naFaixa, 'faixa=' + (await faixa(p)).slice(0, 160));
  ok('T13 cômodo criado sem rede e recusado: a faixa da lista diz que o servidor não aceitou', naLista);
}

// T14: digitar a legenda esconde o select; esvaziar mostra; a faixa de fotos rola para o lado e a página não
async function T14() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Legenda Sai');
  await escolheFotos(p, [fotoArq('l1.png'), fotoArq('l2.png'), fotoArq('l3.png')]);
  const tres = await espera(async () => (await nImgs(p)) === 3, 30000);
  const leg = p.locator('#ficha-med input[data-campo="legenda"]').nth(0);
  const sel = '#ficha-med select[data-foto-item]';
  await leg.fill('Texto que não é sugestão');
  await leg.press('Tab');
  const escondeu = await p.evaluate((s) => { const x = document.querySelector(s); return !!x && x.hidden === true; }, sel);
  await leg.fill('');
  await leg.press('Tab');
  const mostrou = await p.evaluate((s) => { const x = document.querySelector(s); return !!x && x.hidden === false; }, sel);
  ok('T14 legenda digitada esconde o select e esvaziada o mostra', tres && escondeu && mostrou, 'escondeu=' + escondeu + ' mostrou=' + mostrou);
  const rolagem = await p.evaluate(() => {
    const f = document.querySelector('#ficha-med .med-fotos');
    if (!f) return { achou: false };
    const passa = f.scrollWidth > f.clientWidth;
    const paginaAntes = window.scrollX, painelAntes = (document.querySelector('#ficha-med .panel') || {}).scrollTop;
    f.scrollLeft = 120;
    return { achou: true, passa: passa, rolou: f.scrollLeft > 0, paginaX: window.scrollX - paginaAntes, painelY: ((document.querySelector('#ficha-med .panel') || {}).scrollTop || 0) - (painelAntes || 0) };
  });
  ok('T14 a faixa de fotos rola para o lado e a página não se mexe', rolagem.achou && rolagem.passa && rolagem.rolou && rolagem.paginaX === 0, JSON.stringify(rolagem));
}

// demonstração (um arquivo, sem servidor): cria o cômodo pela janela e liga os ganchos da gravação e das exclusões de arquivo (T15 e T17)
async function abreDemoComodo(tmp, nomeComodo) {
  const demo = path.join(tmp, 'demo.html');
  execFileSync(process.execPath, [path.join(RAIZ, 'tools', 'demo.js'), demo], { stdio: 'ignore' });
  const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  M.abertos.push(ctx);
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.dismiss());
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto('file://' + demo);
  await page.waitForSelector('#tab-inicio');
  await sleep(800);
  await page.click('#tab-projetos');
  await page.waitForSelector('[data-action="medicao"][data-id="p4"]', { timeout: 8000 });
  await page.click('[data-action="medicao"][data-id="p4"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
  await page.click('[data-action="med-novo"]');
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await page.fill('#med-nome', nomeComodo);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="acabado"]');
  await page.check('input[name="forma"][value="quatro"]');
  await page.click('#modal button[type=submit]');
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nomeComodo, { timeout: 15000 });
  // ganchos só desta cópia de teste: conta as exclusões de arquivo e troca a gravação do item
  await page.evaluate(() => Promise.all([window.KL_CAPS.use('db'), window.KL_CAPS.use('assets')]).then(function (r) {
    var d = r[0], a = r[1];
    window.__modoUp = 'normal'; window.__dels = 0;
    var del = a.delete; a.delete = function () { window.__dels++; return del.apply(a, arguments); };
    var col = d.collection;
    d.collection = function (n) {
      var c = col.call(d, n);
      if (n !== 'medicoes') return c;
      return { doc: function (id) {
        var x = c.doc(id);
        return { id: x.id, set: function () { return x.set.apply(x, arguments); },
          update: function (o) {
            if (window.__modoUp === 'rejeita1s') return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('Falha de teste na gravação')); }, 1000); });
            if (window.__modoUp === 'rejeita') return Promise.reject(new Error('Falha de teste na gravação'));
            if (window.__modoUp === 'false') return Promise.resolve(false);
            return x.update(o).then(function (v) { window.__gravou = true; return v; }); } };
      } };
    };
  }));
  return page;
}

// T15 (demonstração): a gravação que rejeita um segundo depois, com a pessoa já fora do cômodo: o aviso sai com o nome e o texto (B9)
async function T15() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-fotos-falha-'));
  try {
    const page = await abreDemoComodo(tmp, 'Falha Sair');
    await page.evaluate(() => { window.__modoUp = 'rejeita1s'; });
    await page.fill('#med-i_parede_a-comp', '2000');
    await page.press('#med-i_parede_a-comp', 'Enter');
    await page.click('#ficha-med [data-action="med-voltar"]');
    await fechaFicha(page);
    const aviso = 'Parede A: "2000" não foi gravado.';
    const viu = await espera(() => page.evaluate((x) => document.body.innerText.indexOf(x) >= 0, aviso), 20000);
    const texto = viu ? '' : await page.evaluate(() => document.body.innerText.slice(0, 300));
    ok('T15 gravação que rejeita depois de sair do cômodo: aviso "' + aviso + '"', viu, texto.replace(/\s+/g, ' ').slice(0, 200));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// T16: a primeira remessa nunca responde; o prazo (KL_MED_PRAZO=500) libera a fila e a segunda entra; a primeira segue sem descartar nada
async function T16() {
  const init = "(function(){ window.KL_MED_PRAZO = 500; var orig = window.createImageBitmap; var primeira = false; window.createImageBitmap = function () { if (!primeira) { primeira = true; return new Promise(function () { }); } return orig.apply(this, arguments); }; })();";
  const a = await aparelho(USUARIO, { initScript: init }), p = a.page;
  const id = await criaComodo(p, 'Prazo Remessa');
  await escolheFotos(p, [fotoArq('nunca.png')]);
  await escolheFotos(p, [fotoArq('segunda.png')]);
  const d = id ? await doc(id, (x) => fotosDoc(x).length === 1, 15000) : null;
  const naTela = await espera(async () => (await nImgs(p)) === 1, 10000);
  ok('T16 remessa que nunca responde: a segunda foto entra depois do prazo', !!d && naTela, 'servidor=' + (d ? fotosDoc(d).length : 'sem cômodo') + ' tela=' + naTela);
}

// T17 (demonstração): a gravação rejeitada apaga o arquivo uma vez; devolver false não apaga; blobUrl que lança uma vez não apaga
async function T17() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-fotos-demo-'));
  try {
    const page = await abreDemoComodo(tmp, 'Demo Fotos');
    // a) gravação rejeitada: o aviso sai e o arquivo é apagado uma vez
    await page.evaluate(() => { window.__modoUp = 'rejeita'; window.__dels = 0; });
    await page.click('#ficha-med [data-action="med-foto-add"]');
    await page.setInputFiles('#med-add', [fotoArq('rejeitada.png')]);
    const avisou = await espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-aviso')), 20000);
    const dels1 = await page.evaluate(() => window.__dels);
    ok('T17 gravação rejeitada: o arquivo é apagado uma vez', avisou && dels1 === 1, 'aviso=' + avisou + ' apagados=' + dels1);
    await page.evaluate(() => { window.__modoUp = 'false'; window.__dels = 0; });
    await page.click('#ficha-med [data-action="med-foto-add"]');
    await page.setInputFiles('#med-add', [fotoArq('falso.png')]);
    const salvou = await espera(() => page.evaluate(() => /Foto salva\./.test((document.getElementById('toast') || {}).textContent || '')), 20000);
    const dels2 = await page.evaluate(() => window.__dels);
    ok('T17 gravação que devolve false: nenhum arquivo apagado', salvou && dels2 === 0, 'salvou=' + salvou + ' apagados=' + dels2);
    await page.evaluate(() => { window.__modoUp = 'normal'; window.__dels = 0; });
    const temBlob = await page.evaluate(() => typeof window.blobUrl === 'function');
    if (!temBlob) {
      ok('T17 blobUrl que lança uma vez não apaga arquivo', false, 'blobUrl não é global na demonstração: o teste não consegue trocá-la');
    } else {
      // só lança depois que a gravação da foto resolveu: é o trecho em que o A4 protege o arquivo (B10)
      await page.evaluate(() => { var bu = window.blobUrl, jaFalhou = false; window.__gravou = false; window.blobUrl = function () { if (window.__gravou && !jaFalhou) { jaFalhou = true; window.__naRemessa = /medFotoRemessa/.test(new Error().stack || ''); throw new Error('blobUrl de teste, depois da gravação'); } return bu.apply(this, arguments); }; });
      await page.click('#ficha-med [data-action="med-foto-add"]');
      await sleep(500); // o toque segura o redesenho por 350 ms (b2)
      await page.setInputFiles('#med-add', [fotoArq('blob.png')]);
      await sleep(3000);
      const dels3 = await page.evaluate(() => window.__dels);
      const naRemessa = await page.evaluate(() => window.__naRemessa);
      ok('T17 blobUrl que lança uma vez não apaga arquivo', naRemessa === true && dels3 === 0, 'naRemessa=' + naRemessa + ' apagados=' + dels3);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// T18: com o select em foco, a foto do colega chega; o select segue o mesmo nó e em foco; depois do blur a foto aparece
async function T18() {
  const a = await aparelho(USUARIO), p = a.page;
  const id = await criaComodo(p, 'Select Foco');
  await escolheFotos(p, [fotoArq('f1.png')]);
  await espera(async () => (await nImgs(p)) === 1, 15000);
  const b = await aparelho(ESCRITORIO), q = b.page;
  await abreComodo(q, 'Select Foco');
  await p.evaluate(() => { const s = document.querySelector('#ficha-med select[data-foto-item]'); if (s) { s.dataset.marca = 'mesmo-no'; s.focus(); } });
  await escolheFotos(q, [fotoArq('f2.png')]);
  const chegou = await doc(id, (x) => fotosDoc(x).length === 2, 20000);
  await sleep(5000); // o teste pede 5 s com o foco parado; não há condição a esperar aqui, o que se mede é que nada muda nesse intervalo
  const mesmo = await p.evaluate(() => { const s = document.querySelector('#ficha-med select[data-foto-item]'); return !!s && s.dataset.marca === 'mesmo-no' && document.activeElement === s; });
  ok('T18 com o select em foco, 5 s depois é o mesmo nó e segue em foco', !!chegou && mesmo, 'chegou=' + !!chegou + ' mesmo=' + mesmo);
  await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
  const apareceu = await espera(async () => (await nImgs(p)) === 2, 15000);
  ok('T18 depois do blur, a foto do colega aparece', apareceu, 'imagens=' + (await nImgs(p)));
}

// T19: cômodo e foto sem rede, recarregar, mais uma foto, religar: o cômodo chega uma vez e as duas fotos chegam
async function T19() {
  const a = await aparelho(USUARIO), p = a.page;
  const nome = 'Sem Rede Tudo';
  M.ctl.cortado = true; await a.ctx.setOffline(true);
  await criaComodoSemRede(p, nome);
  await escolheFotos(p, [fotoArq('um.png')]);
  await espera(async () => (await nImgs(p)) === 1, 15000);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, nome);
  await escolheFotos(p, [fotoArq('dois.png')]);
  await espera(async () => (await nImgs(p)) === 2, 15000);
  M.ctl.cortado = false; await a.ctx.setOffline(false);
  const tudo = await espera(() => faixa(p).then((t) => /Tudo salvo no servidor/.test(t)), 40000);
  const ids = await idsPorNome(nome);
  const criados = medOps(M.ctl).filter((o) => o.op === 'set' && o.data && o.data.nome === nome).length;
  const d = ids[0] ? await doc(ids[0], (x) => fotosDoc(x).length === 2, 20000) : null;
  ok('T19 sem rede: o cômodo chega uma vez e as duas fotos chegam', tudo && ids.length === 1 && criados === 1 && !!d && fotosDoc(d).length === 2,
    'tudo=' + tudo + ' cômodos=' + ids.length + ' criações=' + criados + ' fotos=' + (d ? fotosDoc(d).length : 'sem cômodo'));
}

// ---------- arranque da nuvem ----------
async function sobeNuvem() {
  const PSERV = 19740 + Math.floor(Math.random() * 40);
  const PPROXY = 22780 + Math.floor(Math.random() * 80);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-fotos-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: DADOS,
    KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: USUARIO, KLISTOCCH_ADMIN_SENHA: SENHA, KLISTOCCH_BACKUP_DESTINO: 'pasta',
    KLISTOCCH_BACKUP_DIR: DADOS + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_PORTA: String(PSERV), KLISTOCCH_TRAVA_ESPERA_S: '3',
    KLISTOCCH_NOVIDADES: path.join(RAIZ, 'tools', 'novidades-sistema-vazia.json'),
  });
  M.PSERV = PSERV;
  M.procs.push(spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env }));
  let subiu = false;
  for (let i = 0; i < 100 && !subiu; i++) { await sleep(100); try { subiu = (await pedido(PSERV, 'GET', '/api/saude')).s === 200; } catch (e) { /* ligando */ } }
  if (!subiu) throw new Error('o servidor não ligou');
  const login = await pedido(PSERV, 'POST', '/api/login', { usuario: USUARIO, senha: SENHA });
  M.cookie = String((login.h['set-cookie'] || [])[0] || '').split(';')[0];
  const cli = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: CLIENTE, data: { nome: 'Cliente Fotos Teste' } }, { cookie: M.cookie, 'x-op': 'op-fotos-cli' });
  const pros = [];
  for (let i = 0; i < PROJETOS.length; i++) {
    pros.push(await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: PROJETOS[i], data: { nome: 'Projeto Fotos ' + (i + 1), clienteId: CLIENTE, status: 'orcamento' } }, { cookie: M.cookie, 'x-op': 'op-fotos-pro-' + i }));
  }
  const usu = await pedido(PSERV, 'POST', '/api/usuarios', { usuario: ESCRITORIO, senha: SENHA, nome: 'Escritório Fotos', perfil: 'escritorio' }, { cookie: M.cookie });
  if (cli.s !== 200 || pros.some((p) => p.s !== 200) || usu.s !== 200) throw new Error('não criou os dados de teste: ' + cli.s + ' ' + pros.map((p) => p.s).join(',') + ' ' + usu.s);
  M.ctl = { cortado: false, segurar: false, presas: [], ops: [], rotas: [], idsFoto: [], fotoPosts: 0 };
  const proxy = repassador(PSERV, M.ctl);
  await new Promise((ok2) => proxy.listen(PPROXY, '127.0.0.1', ok2));
  M.procs.push({ kill: () => proxy.close() });
  M.url = 'http://localhost:' + PPROXY + '/';
  M.browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
}

(async () => {
  try {
    await sobeNuvem();
    await bloco('T1 foto tirada e cômodo trocado', T1);
    await bloco('T2 duas fotos sem rede', T2);
    await bloco('T3 remover na fila e em envio', T3);
    await bloco('T4 segurar e perder a sessão', T4);
    await bloco('T5 cômodo excluído com foto segura', T5);
    await bloco('T6 marca da câmera aberta', T6);
    await bloco('T7 arquivo que não é imagem', T7);
    await bloco('T8 legenda do colega', T8);
    await bloco('T9 três fotos num envio', T9);
    await bloco('T10 foto em preparo e alteração pendente', T10);
    await bloco('T11 imagem com erro e religar', T11);
    await bloco('T12 limites de 40 fotos e 200 itens', T12);
    await bloco('T13 medida recusada e cômodo recusado', T13);
    await bloco('T14 legenda, select e faixa de fotos', T14);
    await bloco('T15 gravação falha depois de sair', T15);
    await bloco('T16 remessa que nunca responde', T16);
    await bloco('T17 demonstração: exclusões do arquivo', T17);
    await bloco('T18 select em foco com foto do colega', T18);
    await bloco('T19 sem rede, recarregar e religar', T19);
  } catch (e) {
    falhas++;
    console.log('FALHOU execução: ' + String(e.message).slice(0, 400));
  } finally {
    await limpaT();
    try { if (M.browser) await M.browser.close(); } catch (e) { /* já fechado */ }
    for (const p of M.procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  }
  if (SO && rodados === 0) { falhas++; console.log('FALHOU SO=' + process.env.SO + ': nenhum T com esse nome'); }
  const seg = Math.round((Date.now() - inicioExecucao) / 1000);
  console.log((falhas ? falhas + ' falha(s)' : (SO ? 'T escolhidos passaram' : 'todos os T passaram')) + ' em ' + seg + ' s');
  process.exit(falhas ? 1 : 0);
})();
