// Apoio dos testes de tela da ficha de medição (M5, rodada R3). Não roda sozinho: os esqueletos
// tools/teste-medicao-conferir-tela.js e tools/teste-medicao-projetista-tela.js fazem require deste arquivo.
// Auxiliares, em grupos (o que está aqui é o mesmo do teste de contas, salvo o que se diz):
//   pedido, lerDoc, esperaDoc, doc, medOps, opsDoItem: pedidos ao servidor e leitura do documento de `medicoes`.
//   repassador(portaServ, ctl): encaminha ao servidor, anota ctl.ops e ctl.rotas e tem os ganchos abaixo.
//   sobeNuvem({pserv, pproxy}): sobe o servidor, cria ana (administradora, em M.cookie), beto (escritório, em M.cookieBeto),
//     o cliente e os Projeto Teste 1 a 5, e o repassador; abre o navegador. Sem Playwright, não sobe a tela.
//   entra, aguardaTabs, aparelho(usuario, op): um contexto de navegador por pessoa (op: largura, tema, escala).
//   abreFichaNuvem, fechaFicha, fechaToastFixo, criaComodo, abreComodo: a ficha pela tela.
//   revDe, esperaRevNova, esperaCampo, esperaNasceu, esperaValor, textoDe, tituloDe, focado: leituras da tela e esperas.
//   sel, digita, novoObstaculo, novoVao, novoPonto, abreMais, remove: ações pela tela.
//   chaveOp, semeiaComodo(nome, pid, opcoes, itens): cômodo direto no servidor; opcoes: forma, paredes, acabamento.
//   escreveSemVer(cid, id, dados, cookie): escrita de outro aparelho sem ver a última revisão; cookie padrão: ana.
//   itensTodos, layout(page), capturaFicha(page, arquivo), COZINHA, contasTexto, topoDe, cartaoDe: dados e medidas da tela.
//   trocaPermissao, ganchos, preparaPagina, abreDemo, abreFichaDemo(page, pid): demonstração só leitura (I14); pid padrão p4.
//   bloco(nome, fn): roda um caso (SO=A1,B2 escolhe pelo primeiro nome); falhaExecucao(msg); ok(nome, condição, detalhe).
//   fumacaGanchos(): prova os três ganchos abaixo contra um servidor de mentira, sem navegador.
//   termina(naoExecutado): fecha navegador e processos, imprime o total e sai com 1 se houve falha.
// Ganchos do repassador (campos de M.ctl; sobeNuvem cria M.ctl com tudo desligado):
//   ctl.cortado = true: derruba toda conexão (sem rede).
//   ctl.segura = /regex/: pedido cujo caminho casa é derrubado sem chegar ao servidor; ctl.segura = null solta.
//   ctl.perde = /regex/: o pedido chega ao servidor e a resposta é derrubada, uma vez só; depois vira null.
//   ctl.antes = {re, fn}: na primeira vez que o caminho casa, roda fn() (espera) e só depois encaminha; depois vira null.
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { playwright = null; /* sem Playwright o esqueleto diz NÃO EXECUTADO (termina) */ }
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

// ---------- estado da nuvem e dos projetos ----------
const DOM = 'klistocch.teste.app';
const USUARIO = 'ana', BETO = 'beto', SENHA = 'senha-forte-123'; // ana é a administradora; beto é do escritório
const CLIENTE = 'cliteste01';
const PROJETOS = ['protest01', 'protest02', 'protest03', 'protest04', 'protest05']; // Projeto Teste 1 a 5: o servidor aceita até 40 cômodos por projeto
const M = { PSERV: 0, cookie: '', cookieBeto: '', ctl: null, url: '', browser: null, procs: [], abertos: [], projetoDe: {} };
let vez = 0;
function projetoDaVez() { return PROJETOS[(vez++) % PROJETOS.length]; }

// ---------- pedidos ao servidor (com a sessão do administrador) ----------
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

// repassador: "cortado" derruba a conexão (sem rede no servidor); anota as operações de medição e encaminha tudo ao servidor de verdade
function repassador(portaServ, ctl) {
  return http.createServer((q, s) => {
    if (ctl.cortado) { q.socket.destroy(); return; }
    // gancho segura: o pedido que casa é derrubado sem chegar ao servidor (regex sem a flag g)
    if (ctl.segura && ctl.segura.test(q.url)) { q.socket.destroy(); return; }
    const partes = [];
    q.on('data', (d) => partes.push(d));
    q.on('end', () => {
      const corpo = Buffer.concat(partes);
      if (q.method === 'POST' && q.url.indexOf('/api/op') === 0) ctl.ops.push(corpo.toString('utf8'));
      if (q.url.indexOf('/api/medicao/') === 0 && ctl.corpos) ctl.corpos.push({ url: q.url, corpo: corpo.toString('utf8') });
      // gancho antes: na primeira vez que casa, espera fn() e só então encaminha
      const antes = ctl.antes && ctl.antes.re.test(q.url) ? ctl.antes : null;
      if (antes) ctl.antes = null;
      Promise.resolve(antes ? antes.fn() : null).then(() => {
        const h = Object.assign({}, q.headers, { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https' });
        // gancho perde: na primeira vez que casa, o servidor recebe, mas a resposta não chega ao cliente
        let perde = false;
        if (ctl.perde && ctl.perde.test(q.url)) { perde = true; ctl.perde = null; }
        const r = http.request({ host: '127.0.0.1', port: portaServ, method: q.method, path: q.url, headers: h }, (rs) => {
          ctl.rotas.push(q.method + ' ' + q.url.split('?')[0] + ' ' + rs.statusCode);
          // a resposta é cortada no meio: o Chrome não repete o POST, e o cliente recebe erro
          if (perde) { rs.resume(); s.writeHead(200, { 'content-type': 'application/json', 'content-length': '1000' }); s.write('{'); setTimeout(() => q.socket.destroy(), 50); return; }
          s.writeHead(rs.statusCode, rs.headers); rs.pipe(s);
        });
        r.on('error', () => s.destroy());
        r.end(corpo);
      }, () => { s.writeHead(500); s.end(); });
    });
  });
}
function medOps(ctl) {
  return ctl.ops.map((s) => { try { return JSON.parse(s); } catch (e) { return null; } }).filter((o) => o && o.coll === 'medicoes');
}
// o que foi enviado para um item (cada envio de campo é um pedido com data[item])
function opsDoItem(id) { return medOps(M.ctl).filter((o) => o.data && o.data[id]).map((o) => o.data[id]); }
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

// ---------- aparelhos (um contexto por pessoa; tudo o que abre aqui fecha ao fim do teste) ----------
async function entra(page, usuario, senha) {
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
  // entrar recarrega a página: a marca some com a página antiga, e aguardaTabs só aceita a nova
  await page.evaluate(() => { window.__paginaAntiga = true; }); await page.click('#kl-ok');
}
async function aguardaTabs(page) {
  await page.waitForFunction(() => !window.__paginaAntiga && !document.getElementById('splash') && document.querySelectorAll('button.tab[role="tab"]').length > 0, null, { timeout: 20000 });
}
// opções: largura (390 por padrão), tema (light ou dark) e escala (1, ou 2 nas capturas)
async function aparelho(usuario, op) {
  const o = Object.assign({ largura: 390, tema: 'light', escala: 1 }, op || {});
  // celular (toque) só abaixo de 800 px: o 1280 das capturas é tela de computador (os 390 px não mudam)
  const ctx = await M.browser.newContext({ viewport: { width: o.largura, height: 844 }, isMobile: o.largura < 800, hasTouch: o.largura < 800, colorScheme: o.tema, deviceScaleFactor: o.escala });
  M.abertos.push(ctx);
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(M.url, { waitUntil: 'load' });
  await entra(page, usuario, SENHA);
  await aguardaTabs(page);
  return { ctx, page, erros };
}

// ---------- a ficha pela nuvem (cômodos criados pela janela, como a pessoa faria) ----------
async function abreFichaNuvem(page, pid) {
  if ((await page.locator('#ficha-med .med-ov').count()) > 0) await fechaFicha(page);
  await page.click('#tab-projetos', { timeout: 15000 });
  await page.waitForSelector('[data-action="medicao"][data-id="' + pid + '"]', { timeout: 15000 });
  await page.click('[data-action="medicao"][data-id="' + pid + '"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 8000 });
}
async function fechaFicha(page) {
  await page.click('#ficha-med [data-action="med-fechar"]', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelectorAll('#ficha-med .med-ov').length === 0, null, { timeout: 8000 });
}
// toque no toast fixo, quando ele cobre um botão (como nos testes de fotos)
async function fechaToastFixo(page) {
  const t = page.locator('#toast.toast-fixo:not([hidden])');
  if ((await t.count()) > 0) {
    await t.first().click({ timeout: 5000 });
    await espera(() => page.evaluate(() => { const x = document.getElementById('toast'); return !x || x.hidden; }), 5000);
  }
}
async function criaComodo(page, nome, pid, forma) {
  const p = pid || projetoDaVez();
  M.projetoDe[nome] = p;
  await abreFichaNuvem(page, p);
  await page.click('[data-action="med-novo"]');
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await page.fill('#med-nome', nome);
  await page.check('input[name="ac_paredes"][value="acabadas"]');
  await page.check('input[name="ac_piso"][value="acabado"]');
  await page.check('input[name="forma"][value="' + (forma || 'quatro') + '"]');
  await fechaToastFixo(page);
  await page.click('#modal button[type=submit]');
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
  await espera(() => medOps(M.ctl).some((o) => o.op === 'set' && o.data && o.data.nome === nome), 8000);
  const o = medOps(M.ctl).find((x) => x.op === 'set' && x.data && x.data.nome === nome);
  return o ? o.id : null;
}
async function abreComodo(page, nome) {
  await abreFichaNuvem(page, M.projetoDe[nome] || PROJETOS[0]);
  await page.locator('#ficha-med .med-comodo', { hasText: nome }).first().click({ timeout: 15000 });
  await page.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
}
// a revisão que a tela de um aparelho mostra num campo parado (o relógio da ficha a atualiza; o campo em foco não muda).
// Quando o colega grava no item, a revisão sobe: é assim que a tela de A mostra que a cópia recebeu a mudança
const revDe = (page, s) => page.evaluate((x) => { const e = document.querySelector(x); return e ? Number(e.dataset.rev) : -1; }, s);
const esperaRevNova = (page, s, antes) => espera(() => page.evaluate(([x, a]) => { const e = document.querySelector(x); return !!e && Number(e.dataset.rev) > a; }, [s, antes]), 15000);

// ---------- ações pela tela (só o que a pessoa faz) ----------
const sel = (id, campo) => '#med-' + id + '-' + campo;
// digita num campo e sai com Enter: o focusout grava e o foco vai ao próximo campo de medida
async function digita(page, seletor, valor) { await page.fill(seletor, valor); await page.press(seletor, 'Enter'); }
// obstáculo novo: toca em + Obstáculo; o foco vai a "O que é", e o id é o do campo em foco
async function novoObstaculo(page) {
  await page.click('#ficha-med [data-action="med-obstaculo-mais"]');
  return page.evaluate(() => document.activeElement.dataset.item);
}
// vão novo (+ Porta, + Janela, + Vão livre): o foco vai a Parede
async function novoVao(page, tipo) {
  await page.click('#ficha-med [data-action="med-vao-mais"][data-tipo="' + tipo + '"]');
  return page.evaluate(() => document.activeElement.dataset.item);
}
// ponto novo (+ Ponto): o foco vai ao tipo
async function novoPonto(page) {
  await page.click('#ficha-med [data-action="med-ponto-mais"]');
  return page.evaluate(() => document.activeElement.dataset.item);
}
// "Mais medidas" de um vão (o tipo e a guarnição ficam lá)
async function abreMais(page, id) { await page.click('#ficha-med [data-action="med-mais"][data-chave="' + id + '"]'); }
// Remover: dois toques (o segundo em até 4 s), no cartão deste item
async function remove(page, id) {
  const b = page.locator('#ficha-med [data-action="med-remover"][data-item="' + id + '"]');
  await b.click({ timeout: 8000 }); await b.click({ timeout: 8000 });
}
const focado = (page) => page.evaluate(() => document.activeElement && document.activeElement.id);
// espera o campo do item existir na tela deste aparelho
const esperaCampo = (page, seletor) => espera(() => page.evaluate((s) => !!document.querySelector(s), seletor), 15000);
// o título do cartão (h4) de um item
const tituloDe = (page, id) => page.evaluate((i) => { const e = document.getElementById('med-' + i + '-parede') || document.getElementById('med-' + i + '-tipo') || document.getElementById('med-' + i + '-desc') || document.getElementById('med-' + i + '-dist'); const c = e && e.closest('.med-parede'); const h = c && c.querySelector('h4'); return h ? h.textContent : null; }, id);
// espera o servidor e a cópia do aparelho terem o campo do vão com a revisão do servidor (o item já nasceu na cópia)
const esperaNasceu = (page, id) => espera(() => page.evaluate((s) => { const e = document.querySelector(s); return !!e && Number(e.dataset.rev) > 0; }, sel(id, 'largura')), 15000);
const textoDe = (page, seletor) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent : null; }, seletor);
// espera o campo mostrar o valor (o aparelho recebe o valor que outro gravou, quando o campo está parado)
const esperaValor = (page, seletor, valor) => espera(() => page.evaluate(([s, v]) => { const e = document.querySelector(s); return !!e && e.value === v; }, [seletor, valor]), 15000);

// ---------- ajudantes de dados e de layout (M4a3) ----------
// chave de operação no formato do servidor (op + 24 hex); uma por pedido
const chaveOp = () => 'op' + crypto.randomBytes(12).toString('hex');
// monta um cômodo direto no servidor (como a janela do cômodo faz) e grava os itens, um pedido por item, como o aparelho manda
async function semeiaComodo(nome, pid, opcoes, itens) {
  const o = Object.assign({ forma: 'quatro', paredes: 'ficha' }, opcoes || {});
  const cid = 's' + crypto.randomBytes(5).toString('hex').slice(0, 9); // o servidor só cria cômodo com 10 letras ou números
  const set = await pedido(M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: cid, data: { projetoId: pid, nome, ordem: 1, paredes: o.paredes, forma: o.forma, acabamento: o.acabamento || { paredes: 'acabadas', piso: 'acabado' } } }, { cookie: M.cookie, 'x-op': chaveOp() });
  if (set.s !== 200) throw new Error('cômodo de teste recusado: ' + set.s + ' ' + JSON.stringify(set.j).slice(0, 300));
  for (const [id, it] of Object.entries(itens || {})) {
    const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({ revVista: 0 }, it) } }, { cookie: M.cookie, 'x-op': chaveOp() });
    if (r.s !== 200) throw new Error('item de teste recusado (' + id + '): ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 300));
  }
  M.projetoDe[nome] = pid;
  return cid;
}
// a ficha inteira com todos os tipos de item (a mesma para 390 px, 320 px e as capturas)
function itensTodos() {
  return {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520, obs: 'Parede da porta de entrada' },
    i_parede_b: { t: 'parede', rot: 'B', comp: 4410 },
    i_parede_c: { t: 'parede', rot: 'C', comp: 3480 },
    i_parede_d: { t: 'parede', rot: 'D', comp: 4400 },
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 },
    i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
    i_alt00001: { t: 'altura', comp: 2700, onde: 'Atrás da porta' },
    i_porta001: { t: 'vao', tipo: 'porta', parede: 'A', dist: 0, largura: 800, resto: 2000, altura: 2100, abre: 'esquerda', guarnicao: 50 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'B', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 },
    i_tomada01: { t: 'ponto', tipo: 'tomada', parede: 'C', dist: 500, altura: 300, obs: 'Ao lado do armário' },
    i_viga0001: { t: 'obstaculo', desc: 'Viga', parede: 'D', dist: 100, largura: 200, alturaPiso: 2300, altura: 300, sai: 150 },
    i_nota0001: { t: 'nota', texto: 'Conferir o rodapé antes do piso.' },
  };
}
// medidas da tela da ficha: quantas linhas tem cada rótulo, e se algo passa da largura do painel (rolagem lateral)
const layout = (page) => page.evaluate(() => {
  const painel = document.querySelector('#ficha-med .panel');
  const pr = painel.getBoundingClientRect();
  const folga = painel.scrollWidth - painel.clientWidth;
  const fora = Array.prototype.filter.call(painel.querySelectorAll('*'), (e) => {
    if (e.getClientRects().length === 0) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && (r.right > pr.right + 1 || r.left < pr.left - 1);
  });
  const linhas = Array.prototype.filter.call(document.querySelectorAll('#ficha-med .med-rotulo label'), (l) => l.getClientRects().length > 0).map((l) => {
    const cs = getComputedStyle(l);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
    return Math.round(l.getBoundingClientRect().height / lh);
  });
  return { folga, fora: fora.length, nomesFora: fora.slice(0, 3).map((e) => e.id || e.className || e.tagName).join(' | '), maxLinhas: linhas.length ? Math.max.apply(null, linhas) : 0, rotulos: linhas.length };
});
// captura da ficha inteira: o painel cresce até o fim (sem rolagem interna) para a foto sair completa
async function capturaFicha(page, arquivo) {
  await page.addStyleTag({ content: '#ficha-med .med-ov{position:absolute!important;top:0!important;left:0!important;right:0!important;bottom:auto!important;height:auto!important}#ficha-med .panel{height:auto!important;max-height:none!important;overflow:visible!important}' });
  await page.screenshot({ path: arquivo, fullPage: true });
}

// ---------- cada teste: limpa o que sobrou, roda, registra a própria falha e fecha os seus contextos ----------
async function limpaT() {
  for (const c of M.abertos.splice(0)) { try { await c.close(); } catch (e) { /* já fechado */ } }
}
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

// sobe o servidor de verdade e o repassador nas portas dadas (cada esqueleto tem as suas: ver o cabeçalho de cada um)
async function sobeNuvem(portas) {
  const PSERV = portas.pserv, PPROXY = portas.pproxy;
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-tela-'));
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
  const cli = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: CLIENTE, data: { nome: 'Cliente Teste' } }, { cookie: M.cookie, 'x-op': 'op-teste-cli' });
  const pros = [];
  for (let i = 0; i < PROJETOS.length; i++) {
    pros.push(await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: PROJETOS[i], data: { nome: 'Projeto Teste ' + (i + 1), clienteId: CLIENTE, status: 'orcamento' } }, { cookie: M.cookie, 'x-op': 'op-teste-pro-' + i }));
  }
  if (cli.s !== 200 || pros.some((p) => p.s !== 200)) throw new Error('não criou os dados de teste: ' + cli.s + ' ' + pros.map((p) => p.s).join(','));
  const beto = await pedido(PSERV, 'POST', '/api/usuarios', { usuario: BETO, senha: SENHA, nome: 'Beto Teste', perfil: 'escritorio' }, { cookie: M.cookie });
  if (beto.s !== 200) throw new Error('não criou o usuário Beto: ' + beto.s);
  const loginBeto = await pedido(PSERV, 'POST', '/api/login', { usuario: BETO, senha: SENHA });
  M.cookieBeto = String((loginBeto.h['set-cookie'] || [])[0] || '').split(';')[0];
  M.ctl = { ops: [], rotas: [], corpos: [], cortado: false, segura: null, perde: null, antes: null };
  const proxy = repassador(PSERV, M.ctl);
  await new Promise((ok2) => proxy.listen(PPROXY, '127.0.0.1', ok2));
  M.procs.push({ kill: () => proxy.close() });
  M.url = 'http://localhost:' + PPROXY + '/';
  M.browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
}

// ---------- M4b: contas e avisos de conferência na tela (contrato M4b, pontos 15 a 17; ajustes, pontos 15 a 17) ----------
// Cozinha do exemplo da seção 2.3: paredes A 3520, B 2610, C 3520 e D 2600; diagonal 1-3 de 4410 prova a 2-4 de 4348
const COZINHA = {
  i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
  i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
};
const contasTexto = (page) => page.evaluate(() => { const e = document.getElementById('med-contas'); return e ? e.textContent : ''; });
// o botão do topo: visibilidade e o texto do aviso
const topoDe = (page) => page.evaluate(() => { const b = document.getElementById('med-contas-btn'), t = document.getElementById('med-contas-txt'); return b ? { vis: getComputedStyle(b).visibility, txt: t ? t.textContent : '' } : null; });
// o aviso que está no cartão de um item (o cartão tem data-conf com o id)
const cartaoDe = (page, id) => page.evaluate((i) => { const c = document.querySelector('.med-conf-cartao[data-conf="' + i + '"]'); return c ? c.textContent : ''; }, id);
// escrita de outro aparelho que ainda não viu a última revisão: o valor antigo vai para "antes" (conflito)
// cookie: a sessão de quem escreve (padrão: ana)
async function escreveSemVer(cid, id, dados, cookie) {
  const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({ revVista: 0 }, dados) } }, { cookie: cookie || M.cookie, 'x-op': chaveOp() });
  if (r.s !== 200) throw new Error('escrita de teste recusada: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 300));
}
// a demonstração (tools/demo.js) com a permissão trocada; o estado da página que grava é copiado para a de leitura
function trocaPermissao(html, somenteLeitura) {
  if (!somenteLeitura) return html;
  const antes = 'user: { can: function () { return Promise.resolve(true); } }';
  if (html.indexOf(antes) < 0) throw new Error('trecho de permissão não achado na demonstração');
  return html.replace(antes, 'user: { can: function () { return Promise.resolve(false); } }');
}
// ganchos só da cópia de teste: o estado (S), que a página não expõe
function ganchos(html) {
  const de = 'var S={';
  if (html.split(de).length !== 2) throw new Error('trecho do estado não achado na demonstração');
  return html.replace(de, 'window.__estado=function(){return S};' + de);
}
function preparaPagina(tmp, somenteLeitura) {
  const demo = path.join(tmp, 'demo.html');
  execFileSync(process.execPath, [path.join(RAIZ, 'tools/demo.js'), demo], { stdio: 'ignore' });
  const pagina = path.join(tmp, 'medicao.html');
  fs.writeFileSync(pagina, '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + ganchos(trocaPermissao(fs.readFileSync(demo, 'utf8'), somenteLeitura)) + '</body></html>');
  return pagina;
}
async function abreDemo(pagina) {
  const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  M.abertos.push(ctx);
  const page = await ctx.newPage();
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  page.on('dialog', (d) => d.dismiss());
  await page.goto('file://' + pagina);
  await page.waitForSelector('#tab-inicio');
  return page;
}
// abre a ficha de um projeto da demonstração (pid, padrão p4)
async function abreFichaDemo(page, pid) {
  const id = pid || 'p4';
  await page.click('#tab-projetos');
  await page.waitForSelector('[data-action="medicao"][data-id="' + id + '"]', { timeout: 8000 });
  await page.click('[data-action="medicao"][data-id="' + id + '"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
}

// ---------- controle da execução ----------
function falhaExecucao(msg) { falhas++; console.log('FALHOU execução: ' + String(msg).slice(0, 400)); }
// fecha o que abriu e sai: 0 se passou (ou se o Playwright falta, com NÃO EXECUTADO), 1 se houve falha
async function termina(naoExecutado) {
  await limpaT();
  try { if (M.browser) await M.browser.close(); } catch (e) { /* já fechado */ }
  for (const p of M.procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  if (naoExecutado) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(falhas ? 1 : 0); }
  if (SO && rodados === 0) { falhas++; console.log('FALHOU SO=' + process.env.SO + ': nenhum bloco com esse nome'); }
  const seg = Math.round((Date.now() - inicioExecucao) / 1000);
  console.log((falhas ? falhas + ' falha(s)' : (SO ? 'blocos escolhidos passaram' : 'todos os casos passaram')) + ' em ' + seg + ' s');
  process.exit(falhas ? 1 : 0);
}

// ---------- fumaça dos ganchos do repassador: sem navegador e sem o servidor de verdade (um servidor de mentira responde) ----------
async function fumacaGanchos() {
  const ctl = { ops: [], rotas: [], corpos: [], cortado: false, segura: null, perde: null, antes: null };
  const ordem = []; // o que o servidor de mentira recebeu e o que o `antes` fez, na ordem
  const fundo = http.createServer((q, s) => {
    ordem.push('servidor ' + q.url.split('?')[0]);
    s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"ok":true}');
  });
  await new Promise((r) => fundo.listen(0, '127.0.0.1', r));
  const rep = repassador(fundo.address().port, ctl);
  await new Promise((r) => rep.listen(0, '127.0.0.1', r));
  const porta = rep.address().port;
  const chama = (caminho) => new Promise((res) => {
    const q = http.request({ host: '127.0.0.1', port: porta, method: 'GET', path: caminho }, (rs) => { rs.resume(); rs.on('end', () => res({ s: rs.statusCode })); rs.on('error', () => res({ erro: true })); /* resposta cortada no meio: não há 'end' */ });
    q.on('error', () => res({ erro: true }));
    q.end();
  });
  // segura: o pedido derrubado não chega ao servidor; solto, passa
  ctl.segura = /\/api\/changes/;
  const a = await chama('/api/changes?since=0');
  ctl.segura = null;
  const b = await chama('/api/changes?since=0');
  const chegouChanges = ordem.filter((x) => x.indexOf('/api/changes') >= 0).length;
  ok('fumaça segura: derrubado sem chegar ao servidor, e passa quando solto', !!a.erro && chegouChanges === 1 && b.s === 200, JSON.stringify({ a, b, ordem }));
  // perde: o servidor recebe, a resposta se perde uma vez; o segundo pedido passa
  ctl.perde = /\/api\/op/;
  const c = await chama('/api/op');
  const perdeVirouNulo = ctl.perde === null;
  const d = await chama('/api/op');
  const chegouOp = ordem.filter((x) => x.indexOf('/api/op') >= 0).length;
  ok('fumaça perde: o servidor recebe, a resposta se perde uma vez, e o segundo passa', !!c.erro && perdeVirouNulo && d.s === 200 && chegouOp === 2, JSON.stringify({ c, d, ordem }));
  // antes: fn roda uma vez, antes de o pedido chegar ao servidor
  ctl.antes = { re: /\/api\/antes/, fn: async () => { ordem.push('antes'); } };
  const e = await chama('/api/antes');
  const f = await chama('/api/antes');
  const seq = ordem.filter((x) => x === 'antes' || x.indexOf('/api/antes') >= 0);
  ok('fumaça antes: roda fn uma vez, antes de encaminhar', e.s === 200 && f.s === 200 && ctl.antes === null && JSON.stringify(seq) === JSON.stringify(['antes', 'servidor /api/antes', 'servidor /api/antes']), JSON.stringify({ e, f, seq }));
  rep.closeAllConnections(); fundo.closeAllConnections(); rep.close(); fundo.close();
}

// (C2, E7) lê o estado da tela no IndexedDB: a fila, para saber se a gravação já foi guardada no aparelho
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

module.exports = {
  kvLer, pedido, repassador, medOps, opsDoItem, lerDoc, esperaDoc, doc, espera, sleep, entra, aguardaTabs, aparelho,
  abreFichaNuvem, fechaFicha, fechaToastFixo, criaComodo, abreComodo, revDe, esperaRevNova, sel, digita,
  novoObstaculo, novoVao, novoPonto, abreMais, remove, focado, esperaCampo, tituloDe, esperaNasceu, textoDe,
  esperaValor, chaveOp, semeiaComodo, itensTodos, layout, capturaFicha, limpaT, bloco, sobeNuvem, COZINHA,
  contasTexto, topoDe, cartaoDe, escreveSemVer, trocaPermissao, ganchos, preparaPagina, abreDemo, abreFichaDemo,
  projetoDaVez, falhaExecucao, termina, fumacaGanchos, ok, M, PROJETOS, CLIENTE, USUARIO, BETO, SENHA, DOM, RAIZ,
  temPlaywright: () => playwright !== null,
};
