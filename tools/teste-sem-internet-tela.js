// Tela normal na nuvem sem internet (contrato M2b), num Chromium de verdade (Playwright).
// Servidor no modo nuvem atrás de um repassador HTTP deste teste em http://localhost:<porta>, que põe host, origin e
// x-forwarded-proto https (o Chromium trata localhost como seguro, então o service worker registra).
// O teste não lê variáveis internas da tela (S): confere o que aparece na página, o banco do navegador (kv/estado e
// kv/tela) e o /api/sessao do servidor para cada usuário.
// Passos: 1) entra, o service worker controla a página e o projeto aparece (aba Projetos clicada);
// 2) corta a rede e recarrega: a tela abre, o projeto aparece, sem janela de login, com as mesmas abas visíveis (pelo id),
//    captura em 390 px; 3) sem rede muda o telefone de um cliente pela tela, recarrega sem rede (o telefone está na ficha
//    e em kv/estado), religa e o servidor recebe uma gravação com ele e a fila esvazia; 4) escritório (sem fin.ver) com e
//    sem rede, e um segundo usuário (financeiro) no mesmo navegador depois de o primeiro sair: kv/tela.sessao guarda as
//    permissões de cada um, iguais às do /api/sessao; 5) sair e recarregar sem rede: nenhum nome de projeto ou cliente na
//    página, kv/estado sem documento nem fila e kv/tela sem sessão; 5b) sair sem rede e religar sem recarregar: nenhum
//    dado volta à tela, a marca de sair é cumprida antes de qualquer dado e aparece a janela de entrar.
// Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Navegador: KL_CHROME=/caminho/do/chrome se o Playwright não trouxer o seu. Captura: KL_PRINTS=<pasta> (senão, /tmp).
// Uso: node tools/teste-sem-internet-tela.js [pasta-do-servidor]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const DOM = 'klistocch.teste.app';
const USUARIO = 'felipe', SENHA = 'senha-forte-123';
const ESCRITORIO = 'esc.teste', FINANCEIRO = 'fin.teste';
const NOME_PROJETO = 'Projeto Sem Rede';
const NOME_CLIENTE = 'Cliente Sem Rede';
const CLIENTE_ID = 'clisemrede01';
const TEL_NOVO = '(11) 91234-5678';
const CAPTURAS = process.env.KL_PRINTS || os.tmpdir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x !== undefined ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
const dialogos = [];
let browser = null;

// pedido direto ao servidor (com o nome do domínio, como a nuvem vê)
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
// repassador: quando "cortado", derruba a conexão (é a rede caindo para o servidor). Conta os POST de /api/op que
// de fato chegam ao servidor (ctl.ops, com o corpo) e guarda, em ordem, cada pedido que chegou e o status da resposta
// (ctl.rotas, "MÉTODO /caminho STATUS"); pedido derrubado não entra nas duas listas.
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
async function espera(cond, ms) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    // a página pode estar recarregando: a condição que falha ao ser lida conta como "ainda não"
    try { if (await cond()) return true; } catch (e) { /* ainda carregando */ }
    await sleep(150);
  }
  return false;
}
async function encerra(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* já fechado */ }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  setTimeout(() => process.exit(codigo), 400);
}
async function novaPagina(ctx) {
  const p = await ctx.newPage();
  p.on('dialog', (d) => { dialogos.push(d.message()); d.dismiss(); });
  return p;
}

const permsTexto = (lista) => (Array.isArray(lista) ? lista.slice().sort().join(',') : null);
const textoPagina = (page) => page.evaluate(() => document.body.innerText || '');
const temProjeto = (page) => page.evaluate((n) => { const c = document.querySelector('#content'); return !!c && c.textContent.indexOf(n) >= 0; }, NOME_PROJETO);
// abas visíveis (não hidden), pelo id do botão (sem o contador)
const abas = (page) => page.evaluate(() => Array.from(document.querySelectorAll('button.tab[role="tab"]')).filter((b) => !b.hidden).map((b) => b.id).join(','));
// só devolve a lista depois de três leituras iguais seguidas; senão devolve null
async function abasEstaveis(page) {
  let ult = null, iguais = 0;
  for (let i = 0; i < 60 && iguais < 3; i++) {
    const a = await abas(page);
    if (a === ult) iguais++; else { iguais = 0; ult = a; }
    await sleep(250);
  }
  return iguais >= 3 ? ult : null;
}
const financeiro = (page) => page.evaluate(() => { const b = document.getElementById('tab-financeiro'); return !!b && !b.hidden; });
const pilula = (page) => page.evaluate(() => {
  const b = Array.from(document.querySelectorAll('body > button')).find((x) => /Conectado|Sem conexão|Entrar|Informe a chave|Conectar ao servidor/.test(x.textContent));
  return b ? b.textContent : '';
});
// abre a aba Projetos (a tela volta para Início depois de recarregar; só Compras e Agenda são lembradas)
async function abreProjetos(page) {
  await page.waitForFunction(() => !window.__paginaAntiga && !document.getElementById('splash') && !!document.getElementById('tab-projetos'), null, { timeout: 20000 });
  // a ficha de um cliente aberta fica por cima das abas: fecha antes de clicar
  const fecha = page.locator('[data-action="fechar-painel"]').first();
  if (await fecha.isVisible()) await fecha.click({ timeout: 10000 });
  await page.click('#tab-projetos', { timeout: 10000 });
  return espera(() => temProjeto(page), 15000);
}
const semLogin = (page) => page.locator('#kl-login').count().then((n) => n === 0);
const semSplash = (page) => espera(() => page.evaluate(() => !document.getElementById('splash')), 20000);
// tela pronta: o splash saiu e as abas existem (o clique antes disso cai no splash)
const aguardaTabs = (page) => page.waitForFunction(() => !document.getElementById('splash') && document.querySelectorAll('button.tab[role="tab"]').length > 0, null, { timeout: 20000 });
// fila do aparelho vazia e conexão de volta (a pílula diz Conectado, sem pendentes)
async function conectado(page) {
  return espera(async () => { const t = await pilula(page); return t.indexOf('Conectado') === 0 && t.indexOf('pendente') < 0; }, 25000);
}
async function entra(page, usuario, senha) {
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
  // entrar recarrega a página: a marca some com a página antiga, e aguardaTabs só aceita a nova
  await page.evaluate(() => { window.__paginaAntiga = true; }); await page.click('#kl-ok');
}
// sair pela pílula de conexão, como o usuário faz: botão "Sair deste computador"
async function sair(page) {
  await page.locator('body > button').filter({ hasText: /Conectado|Sem conexão|pendente/ }).first().click({ timeout: 10000 });
  await page.waitForSelector('#kl-sair', { timeout: 10000 });
  await page.click('#kl-sair', { timeout: 10000 });
  await page.waitForSelector('#kl-u', { timeout: 15000 });
}
// sair sem rede: chama window.KlNet.sair(), a mesma função que o botão "Sair deste computador" chama. O botão da pílula
// não aparece sem rede (o painel só o monta depois de GET /api/info, que falha sem rede); a página recarrega sozinha.
async function saiSemRede(page) {
  await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), page.evaluate(() => { window.KlNet.sair(); })]);
}
// edita o telefone do cliente pela tela (aba Clientes, linha, Editar cliente, Salvar)
async function editaTelefone(page) {
  await page.waitForFunction(() => !document.getElementById('splash'), null, { timeout: 20000 });
  await page.click('#tab-clientes', { timeout: 10000 });
  await page.locator('button.row[data-action="abrir-cliente"][data-id="' + CLIENTE_ID + '"]').first().click({ timeout: 10000 });
  await page.locator('[data-action="editar-cliente"][data-id="' + CLIENTE_ID + '"]').first().click({ timeout: 10000 });
  await page.fill('#f-tel', TEL_NOVO, { timeout: 10000 });
  await page.click('#modal button[type="submit"]', { timeout: 10000 });
}
// abre a ficha do cliente pela aba Clientes e espera o nome aparecer na página
async function abreCliente(page) {
  await page.click('#tab-clientes', { timeout: 10000 });
  await page.locator('button.row[data-action="abrir-cliente"][data-id="' + CLIENTE_ID + '"]').first().click({ timeout: 10000 });
  return espera(() => page.evaluate((n) => (document.body.innerText || '').indexOf(n) >= 0, NOME_CLIENTE), 10000);
}
// o telefone que aparece na ficha do cliente (lido na página, não em S)
async function telefoneNaTela(page) {
  if (!(await abreCliente(page))) return false;
  return espera(() => page.evaluate((t) => (document.body.innerText || '').indexOf(t) >= 0, TEL_NOVO), 10000);
}

// o banco do navegador (IndexedDB klistocch, loja kv): lê kv/estado e kv/tela (null = ausente). Não cria o banco.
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
// o banco parado: duas leituras iguais seguidas (a tela pode gravar logo depois de carregar); devolve a última
async function kvEstavel(page) {
  let ult = null, iguais = 0;
  for (let i = 0; i < 60 && iguais < 3; i++) {
    const s = JSON.stringify(await kvLer(page));
    if (s === ult) iguais++; else { iguais = 0; ult = s; }
    await sleep(250);
  }
  if (iguais < 3) throw new Error('kv/estado e kv/tela não pararam de mudar');
  return JSON.parse(ult);
}
const telefoneNoBanco = (kv) => { const c = kv.estado && kv.estado.cache && kv.estado.cache.clientes && kv.estado.cache.clientes[CLIENTE_ID]; return c ? c.telefone : null; };
// kv/estado sem nenhum documento e sem fila (ou ausente)
function estadoVazio(e) {
  if (e === null) return true;
  const c = e.cache || {};
  return Object.keys(c).every((k) => Object.keys(c[k] || {}).length === 0) && (e.queue || []).length === 0;
}
// kv/tela sem sessão (ou ausente)
const telaSemSessao = (t) => t === null || !t.sessao;
// a sessão guardada em kv/tela, quando é do usuário pedido (a tela grava depois de pedir /api/sessao)
async function sessaoDaTela(page, usuario) {
  const ok2 = await espera(async () => { const kv = await kvLer(page); return !!(kv.tela && kv.tela.sessao && kv.tela.sessao.usuario === usuario); }, 15000);
  if (!ok2) return null;
  return (await kvLer(page)).tela.sessao;
}

async function nuvem() {
  const PSERV = 19600 + Math.floor(Math.random() * 50);
  const PPROXY = 22400 + Math.floor(Math.random() * 100);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-sem-internet-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: DADOS,
    KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: USUARIO, KLISTOCCH_ADMIN_SENHA: SENHA, KLISTOCCH_BACKUP_DESTINO: 'pasta',
    KLISTOCCH_BACKUP_DIR: DADOS + '-bk', KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_PORTA: String(PSERV), KLISTOCCH_TRAVA_ESPERA_S: '3',
    KLISTOCCH_NOVIDADES: path.join(RAIZ, 'tools', 'novidades-sistema-vazia.json'),
  });
  const srv = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
  procs.push(srv);
  let subiu = false;
  for (let i = 0; i < 100 && !subiu; i++) { await sleep(100); try { subiu = (await pedido(PSERV, 'GET', '/api/saude')).s === 200; } catch (e) { /* ligando */ } }
  if (!subiu) throw new Error('o servidor não ligou');
  // dados: um cliente e um projeto (com status válido), pela conta do administrador
  const login = await pedido(PSERV, 'POST', '/api/login', { usuario: USUARIO, senha: SENHA });
  const cookie = String((login.h['set-cookie'] || [])[0] || '').split(';')[0];
  const cli = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: CLIENTE_ID, data: { nome: NOME_CLIENTE } }, { cookie, 'x-op': 'op-semrede-cli' });
  const pro = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: 'prosemrede01', data: { nome: NOME_PROJETO, clienteId: CLIENTE_ID, status: 'orcamento' } }, { cookie, 'x-op': 'op-semrede-pro' });
  if (cli.s !== 200 || pro.s !== 200) throw new Error('não criou os dados de teste: ' + cli.s + ' ' + pro.s);
  // usuários de teste: escritório (sem fin.ver) e financeiro (com fin.ver)
  const u1 = await pedido(PSERV, 'POST', '/api/usuarios', { usuario: ESCRITORIO, senha: SENHA, nome: 'Escritório Teste', perfil: 'escritorio' }, { cookie });
  const u2 = await pedido(PSERV, 'POST', '/api/usuarios', { usuario: FINANCEIRO, senha: SENHA, nome: 'Financeiro Teste', perfil: 'financeiro' }, { cookie });
  if (u1.s !== 200 || u2.s !== 200) throw new Error('não criou os usuários de teste: ' + u1.s + ' ' + u2.s);
  // o que o /api/sessao do servidor devolve a cada usuário (a referência para as permissões guardadas)
  async function permsServidor(usuario) {
    const l = await pedido(PSERV, 'POST', '/api/login', { usuario, senha: SENHA });
    const ck = String((l.h['set-cookie'] || [])[0] || '').split(';')[0];
    const s = await pedido(PSERV, 'GET', '/api/sessao', undefined, { cookie: ck });
    if (s.s !== 200 || !s.j || !Array.isArray(s.j.perms)) throw new Error('/api/sessao de ' + usuario + ': ' + s.s);
    return { usuario: s.j.usuario, perms: permsTexto(s.j.perms) };
  }

  const ctl = { cortado: false, ops: [], rotas: [] };
  const proxy = repassador(PSERV, ctl);
  await new Promise((ok2) => proxy.listen(PPROXY, '127.0.0.1', ok2));
  procs.push({ kill: () => proxy.close() });
  const url = 'http://localhost:' + PPROXY + '/';

  browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await novaPagina(ctx);

  // correções 5, ponto 3: a caixa de entrar não tira o foco de quem já está digitando na senha (página nova, sem dados)
  const ctxF = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const pF = await novaPagina(ctxF);
  await pF.addInitScript(() => {
    new MutationObserver(() => { const s = document.getElementById('kl-s'); if (s && !window.__focoDado) { window.__focoDado = true; s.focus(); } }).observe(document, { childList: true, subtree: true });
  });
  await pF.goto(url, { waitUntil: 'load' });
  const caixaApareceu = await espera(() => pF.evaluate(() => !!document.getElementById('kl-s')), 15000);
  await sleep(200);
  const focoSenha = caixaApareceu ? await pF.evaluate(() => (document.activeElement && document.activeElement.id) || '') : 'sem caixa';
  ok('correções 5, ponto 3: a senha segue com o foco 200 ms depois de a caixa aparecer', caixaApareceu && focoSenha === 'kl-s', focoSenha);
  await ctxF.close();

  // 1) com rede: entra, o service worker controla a página, o projeto aparece (aba Projetos clicada)
  await page.goto(url, { waitUntil: 'load' });
  await entra(page, USUARIO, SENHA);
  await aguardaTabs(page);
  ok('1. entra com usuário e senha e o projeto aparece', await abreProjetos(page), 'projeto não apareceu');
  const controlada = await espera(() => page.evaluate(() => !!navigator.serviceWorker.controller), 10000) || await (async () => { await page.reload({ waitUntil: 'load' }); return espera(() => page.evaluate(() => !!navigator.serviceWorker.controller), 10000); })();
  ok('1. o service worker controla a página na nuvem', controlada, 'sem controle');
  const abasCom = await abasEstaveis(page);
  ok('1. lista de abas estável com rede', !!abasCom && abasCom.length > 0, abasCom);

  // 2) sem rede: recarrega; a tela abre com o projeto, sem janela de login, com as mesmas abas; captura em 390 px
  ctl.cortado = true; await ctx.setOffline(true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload({ waitUntil: 'load' });
  ok('2. sem rede, a tela abre e o projeto aparece (aba Projetos)', await abreProjetos(page), 'projeto não apareceu sem rede');
  ok('2. sem rede, sem janela de login', await semLogin(page), 'janela de login apareceu');
  const abasSem = await abasEstaveis(page);
  ok('2. sem rede, as mesmas abas visíveis (pelo id) que com rede', abasSem !== null && abasSem === abasCom, abasCom + ' | ' + abasSem);
  const captura = path.join(CAPTURAS, 'sem-internet-390.png');
  await page.screenshot({ path: captura });
  console.log('captura: ' + captura);

  // 3) sem rede: muda o telefone de um cliente pela tela; recarrega sem rede: a mudança está lá; religa: uma gravação
  await editaTelefone(page);
  ok('3. sem rede, a alteração entra na fila', await espera(async () => (await pilula(page)).indexOf('pendente') >= 0, 10000), await pilula(page));
  // o aparelho grava kv/estado depois de um pequeno atraso: espera o telefone novo aparecer lá (condição, não tempo)
  ok('3. sem rede, kv/estado guarda o telefone novo', await espera(async () => telefoneNoBanco(await kvLer(page)) === TEL_NOVO, 10000), telefoneNoBanco(await kvLer(page)));
  await page.reload({ waitUntil: 'load' });
  ok('3. recarrega sem rede: a mudança está na ficha do cliente', await telefoneNaTela(page), 'telefone novo não apareceu na ficha');
  ok('3. recarrega sem rede: kv/estado ainda tem o telefone novo', telefoneNoBanco(await kvLer(page)) === TEL_NOVO, telefoneNoBanco(await kvLer(page)));
  ok('3. sem rede, a fila continua com a alteração', (await pilula(page)).indexOf('pendente') >= 0, await pilula(page));
  ctl.cortado = false; await ctx.setOffline(false);
  ok('3. religa: a fila esvazia', await conectado(page), await pilula(page));
  await espera(() => ctl.ops.some((b) => b.indexOf(TEL_NOVO) >= 0), 15000);
  await sleep(2000); // ausência de envio repetido não tem condição para esperar: uma janela curta depois da fila vazia
  const gravados = ctl.ops.filter((b) => b.indexOf(TEL_NOVO) >= 0).length;
  ok('3. religa: o servidor recebe uma gravação com a mudança', gravados === 1, 'gravações com a mudança: ' + gravados);

  // 4) escritório (sem fin.ver), em contexto novo: com e sem rede; depois o financeiro no mesmo navegador
  const permEsc = await permsServidor(ESCRITORIO);
  ok('4. escritório sem fin.ver no /api/sessao do servidor', !!permEsc.perms && permEsc.perms.indexOf('fin.ver') < 0, permEsc.perms);
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p2 = await novaPagina(ctx2);
  await p2.goto(url, { waitUntil: 'load' });
  await entra(p2, ESCRITORIO, SENHA);
  await aguardaTabs(p2);
  ok('4. escritório entra e vê o projeto', await abreProjetos(p2), 'projeto não apareceu');
  const sessEsc = await sessaoDaTela(p2, ESCRITORIO);
  ok('4. com rede, kv/tela guarda as permissões do escritório (iguais ao servidor)', !!sessEsc && permsTexto(sessEsc.perms) === permEsc.perms, sessEsc ? permsTexto(sessEsc.perms) + ' | ' + permEsc.perms : 'sem sessão guardada');
  const abasEsc = await abasEstaveis(p2), finEsc = await financeiro(p2);
  ctl.cortado = true; await ctx2.setOffline(true);
  await p2.reload({ waitUntil: 'load' });
  ok('4. escritório sem rede: o projeto aparece', await abreProjetos(p2), 'projeto não apareceu sem rede');
  const abasEscSem = await abasEstaveis(p2), finEscSem = await financeiro(p2);
  ok('4. escritório: mesma lista de abas com e sem rede', abasEsc !== null && abasEsc === abasEscSem, abasEsc + ' | ' + abasEscSem);
  ok('4. escritório: Financeiro igual com e sem rede', finEsc === finEscSem, finEsc + ' | ' + finEscSem);
  const sessEscSem = await sessaoDaTela(p2, ESCRITORIO);
  ok('4. escritório sem rede: permissões guardadas são as dele', !!sessEscSem && permsTexto(sessEscSem.perms) === permEsc.perms, sessEscSem ? permsTexto(sessEscSem.perms) : 'sem sessão guardada');
  ctl.cortado = false; await ctx2.setOffline(false);
  ok('4. escritório: a conexão volta', await conectado(p2), await pilula(p2));
  // o escritório não tem o botão Sair: a Conexão pede /api/info, que a configuração lê (403 para ele). Usa a função do botão.
  await p2.evaluate(() => { window.KlNet.sair(); });
  await p2.waitForSelector('#kl-u', { timeout: 15000 });
  await entra(p2, FINANCEIRO, SENHA);
  await aguardaTabs(p2);
  ok('4. financeiro entra no mesmo navegador e vê o projeto', await abreProjetos(p2), 'projeto não apareceu');
  const permFin = await permsServidor(FINANCEIRO);
  const sessFin = await sessaoDaTela(p2, FINANCEIRO);
  ok('4. financeiro: kv/tela guarda as permissões dele (com fin.ver), não as do escritório', !!sessFin && permsTexto(sessFin.perms) === permFin.perms && permFin.perms.indexOf('fin.ver') >= 0 && permFin.perms !== permEsc.perms, sessFin ? permsTexto(sessFin.perms) : 'sem sessão guardada');
  const finFin = await financeiro(p2);
  ok('4. financeiro: Financeiro visível', finFin === true, finFin);
  ctl.cortado = true; await ctx2.setOffline(true);
  await p2.reload({ waitUntil: 'load' });
  ok('4. financeiro sem rede: o projeto aparece', await abreProjetos(p2), 'projeto não apareceu sem rede');
  const sessFinSem = await sessaoDaTela(p2, FINANCEIRO);
  ok('4. financeiro sem rede: as permissões continuam as dele', !!sessFinSem && permsTexto(sessFinSem.perms) === permFin.perms, sessFinSem ? permsTexto(sessFinSem.perms) : 'sem sessão guardada');
  ok('4. financeiro sem rede: Financeiro igual com rede', (await financeiro(p2)) === finFin, (await financeiro(p2)) + ' | ' + finFin);
  ctl.cortado = false; await ctx2.setOffline(false);
  await conectado(p2);
  await ctx2.close();

  // 5) com rede, o projeto na tela; sair; recarregar sem rede: nenhum dado de projeto ou cliente, e o banco vazio
  ok('5. o projeto está na tela antes de sair', await abreProjetos(page), 'projeto não estava na tela');
  await sair(page);
  ok('5. sair leva à tela de login', await semLogin(page) === false, 'a tela de login não apareceu');
  ctl.cortado = true; await ctx.setOffline(true);
  await page.reload({ waitUntil: 'load' });
  await semSplash(page);
  const kv5 = await kvEstavel(page);
  const texto5 = await textoPagina(page);
  ok('5. sair e recarregar sem rede: nenhum nome de projeto ou cliente na página', texto5.indexOf(NOME_PROJETO) < 0 && texto5.indexOf(NOME_CLIENTE) < 0, 'nome encontrado na página');
  ok('5. kv/estado, se existir, sem documento e sem fila', estadoVazio(kv5.estado), JSON.stringify(kv5.estado).slice(0, 300));
  ok('5. kv/tela, se existir, sem sessão', telaSemSessao(kv5.tela), JSON.stringify(kv5.tela).slice(0, 300));
  ok('5. nenhuma janela de confirmação apareceu no sair', dialogos.length === 0, dialogos.join(' | '));

  // 5b) sair sem rede e religar sem recarregar à mão: nenhum dado volta; a marca de sair é cumprida antes de tudo
  ctl.cortado = false; await ctx.setOffline(false);
  await page.close();
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const p3 = await novaPagina(ctx3);
  await p3.goto(url, { waitUntil: 'load' });
  await entra(p3, USUARIO, SENHA);
  await aguardaTabs(p3);
  ok('5b. entra de novo e o projeto aparece antes de sair sem rede', await abreProjetos(p3), 'projeto não apareceu');
  ok('5b. fila vazia antes de sair sem rede', await conectado(p3), await pilula(p3));
  ctl.cortado = true; await ctx3.setOffline(true);
  await saiSemRede(p3);
  const tela5b = await kvEstavel(p3);
  ok('5b. sair sem rede: kv/tela guarda a marca de sair e nenhuma sessão', !!tela5b.tela && tela5b.tela.sairPendente === true && telaSemSessao(tela5b.tela), JSON.stringify(tela5b.tela).slice(0, 300));
  ok('5b. sem rede depois de sair: nenhum nome de projeto ou cliente na página', (await textoPagina(p3)).indexOf(NOME_PROJETO) < 0 && (await textoPagina(p3)).indexOf(NOME_CLIENTE) < 0, 'nome encontrado na página');
  const n0 = ctl.rotas.length;
  ctl.cortado = false; await ctx3.setOffline(false);
  const janela = await espera(() => p3.evaluate(() => !!document.getElementById('kl-u')), 30000);
  const novas = ctl.rotas.slice(n0);
  console.log('5b. pedidos que chegaram ao servidor depois de religar: ' + novas.join(' | '));
  const dados = /^(GET \/api\/(changes|all)|POST \/api\/op)/;
  const iSair = novas.findIndex((r) => r.indexOf('POST /api/sair') === 0);
  const iDados = novas.findIndex((r) => dados.test(r));
  ok('5b. ao religar, o primeiro pedido de dados vem depois de /api/sair', iSair >= 0 && (iDados < 0 || iSair < iDados), novas.join(' | '));
  ok('5b. depois do sair, o servidor recusa os dados com 401 e aparece a janela de entrar', janela && novas.some((r) => /^GET \/api\/(changes|all) 401$/.test(r)), novas.join(' | '));
  const texto5b = await textoPagina(p3);
  ok('5b. ao religar, nenhum dado volta à tela', texto5b.indexOf(NOME_PROJETO) < 0 && texto5b.indexOf(NOME_CLIENTE) < 0, 'nome encontrado na página');
  const kv5b = await kvEstavel(p3);
  ok('5b. ao religar, kv/estado vazio e kv/tela sem sessão', estadoVazio(kv5b.estado) && telaSemSessao(kv5b.tela), JSON.stringify(kv5b).slice(0, 300));
  ok('5b. nenhuma janela de confirmação apareceu', dialogos.length === 0, dialogos.join(' | '));
  await ctx3.close();
  await encerra(falhas ? 1 : 0);
}

(async () => {
  try { await nuvem(); }
  catch (e) { falhas++; console.log('FALHOU: ' + (e && e.stack || e)); await encerra(1); }
})();
