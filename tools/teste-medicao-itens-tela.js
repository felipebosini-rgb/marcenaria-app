// Testes dos itens da medição, rodadas M4a1, M4a2 e M4a3 (contrato M4a e ajustes, em /mnt/project-files/integracao-marceneiro-app/medicao/):
// diagonais, obstáculos (vigas, pilares e outros), portas, janelas e vãos livres, pontos, escolhas de parede e de tipo,
// zero, gravação, sem rede, sessão vencida, só leitura, acabamento (Enter, resumo, 390 e 320 px, 200 itens, outra forma).
// Capturas: MEDICAO_CAPTURAS=pasta (só o bloco I13 as tira, em escala 2).
// Caso de nuvem: servidor de verdade, repassador que anota as operações, dois aparelhos em dois contextos.
// Cada teste cria os seus cômodos e fecha os seus contextos ao sair. Portas próprias: servidor 19780 a 19819, repassador 22860 a 22939.
// Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Navegador: KL_CHROME=/caminho/do/chrome se o Playwright não trouxer o seu.
// Uso: node tools/teste-medicao-itens-tela.js   (SO=I3,I5 roda só esses, para conserto)
// Para mais casos: uma função async, uma linha em bloco() no fim; use aparelho(), criaComodo(), abreComodo(), digita() e doc().
// Onde o teste espera um instante sem condição (só para provar que nada foi gravado), o comentário diz por quê.
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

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

// ---------- estado da nuvem e dos projetos ----------
const DOM = 'klistocch.teste.app';
const USUARIO = 'felipe', SENHA = 'senha-forte-123';
const CLIENTE = 'clitens01';
const PROJETOS = ['itens01', 'itens02', 'itens03'];
const M = { PSERV: 0, cookie: '', ctl: null, url: '', browser: null, procs: [], abertos: [], projetoDe: {} };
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
  const ctx = await M.browser.newContext({ viewport: { width: o.largura, height: 844 }, isMobile: true, hasTouch: true, colorScheme: o.tema, deviceScaleFactor: o.escala });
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
  const set = await pedido(M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'medicoes', id: cid, data: { projetoId: pid, nome, ordem: 1, paredes: o.paredes, forma: o.forma, acabamento: { paredes: 'acabadas', piso: 'acabado' } } }, { cookie: M.cookie, 'x-op': chaveOp() });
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

// ---------- I1: janela com parede A, 850, 1200, 1470, altura 1100 e peitoril 1000: seis pedidos, tipo só no primeiro ----------
async function I1() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Janela Um');
  const id = await novoVao(p, 'janela');
  await p.selectOption(sel(id, 'parede'), 'A');
  await esperaNasceu(p, id); // o item já está na cópia: os pedidos seguintes não levam o tipo
  await digita(p, sel(id, 'dist'), '850');
  await digita(p, sel(id, 'largura'), '1200');
  await digita(p, sel(id, 'resto'), '1470');
  await digita(p, sel(id, 'altura'), '1100');
  await digita(p, sel(id, 'peitoril'), '1000');
  const d = cid ? await doc(cid, (x) => x[id] && x[id].peitoril === 1000) : null;
  const ops = opsDoItem(id);
  ok('I1 janela gravada com parede A e as medidas 850, 1200, 1470, 1100 e 1000', !!d && d[id].t === 'vao' && d[id].tipo === 'janela' && d[id].parede === 'A' && d[id].dist === 850 && d[id].largura === 1200 && d[id].resto === 1470 && d[id].altura === 1100 && d[id].peitoril === 1000 && d[id].apagado !== true, JSON.stringify(d && d[id]));
  ok('I1 seis pedidos, um por campo', ops.length === 6, ops.length + ' ' + JSON.stringify(ops).slice(0, 300));
  ok('I1 tipo só no primeiro pedido', ops.length === 6 && ops[0].tipo === 'janela' && ops.slice(1).every((o) => !('tipo' in o)), JSON.stringify(ops).slice(0, 400));
  // o título leva a parede: a tela o redesenha quando o campo da parede perde o foco (ciclo da ficha), então espera a condição
  await espera(async () => (await tituloDe(p, id)) === 'Janela 1 · Parede A', 8000);
  const titulo = await tituloDe(p, id);
  ok('I1 o cartão diz "Janela 1 · Parede A"', titulo === 'Janela 1 · Parede A', titulo);
  const nome = await p.evaluate((s) => document.querySelector(s).dataset.nome, sel(id, 'largura'));
  ok('I1 a mensagem usa o nome "Janela 1, largura"', nome === 'Janela 1, largura', nome);
}

// ---------- I2: porta com dist 0: o zero é gravado, Enter leva a Largura, "Do fim" vazio não vira zero ----------
async function I2() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Zero Porta');
  const id = await novoVao(p, 'porta');
  await digita(p, sel(id, 'dist'), '0');
  const foco = await focado(p);
  const d = cid ? await doc(cid, (x) => x[id] && x[id].dist === 0) : null;
  ok('I2 zero em "Do canto esquerdo" é gravado e Enter leva ao campo Largura', !!d && foco === 'med-' + id + '-largura', 'foco=' + foco + ' ' + JSON.stringify(d && d[id]));
  ok('I2 "Do fim" vazio não vira zero no servidor', !!d && (d[id].resto === null || d[id].resto === undefined), JSON.stringify(d && d[id]));
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Zero Porta');
  await esperaCampo(p, sel(id, 'dist'));
  const volta = await p.inputValue(sel(id, 'dist'));
  const resto = await p.inputValue(sel(id, 'resto'));
  ok('I2 o zero aparece depois de recarregar, e "Do fim" fica vazio', volta === '0' && resto === '', 'dist=' + volta + ' resto=' + resto);
  ok('I2 porta não mostra o peitoril', (await p.locator(sel(id, 'peitoril')).count()) === 0);
}

// ---------- I3: diagonais com de/ate; esvaziar apaga; medir de novo volta ----------
async function I3() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Diagonais Um');
  await digita(p, sel('i_diagonal_1_3', 'comp'), '4410');
  const d1 = cid ? await doc(cid, (d) => d.i_diagonal_1_3 && d.i_diagonal_1_3.comp === 4410) : null;
  ok('I3 diagonal 1-3 gravada com t diagonal, de 1 e ate 3', !!d1 && d1.i_diagonal_1_3.t === 'diagonal' && d1.i_diagonal_1_3.de === 1 && d1.i_diagonal_1_3.ate === 3,
    JSON.stringify(d1 && d1.i_diagonal_1_3));
  await digita(p, sel('i_diagonal_1_3', 'comp'), '');
  const d2 = cid ? await doc(cid, (d) => d.i_diagonal_1_3 && d.i_diagonal_1_3.apagado === true) : null;
  ok('I3 esvaziar a diagonal grava comp null e apagado true', !!d2 && d2.i_diagonal_1_3.comp == null && d2.i_diagonal_1_3.apagado === true && d2.i_diagonal_1_3.de === 1,
    JSON.stringify(d2 && d2.i_diagonal_1_3));
  await digita(p, sel('i_diagonal_1_3', 'comp'), '4400');
  const d3 = cid ? await doc(cid, (d) => d.i_diagonal_1_3 && d.i_diagonal_1_3.comp === 4400 && d.i_diagonal_1_3.apagado !== true) : null;
  ok('I3 medir de novo a diagonal volta', !!d3, JSON.stringify(d3 && d3.i_diagonal_1_3));
  const sec = await p.locator('#med-sec-diagonais').count();
  ok('I3 a seção Diagonais aparece no cômodo de quatro paredes', sec === 1, sec);
}

// ---------- I4: ponto. Nada antes do tipo; o tipo grava uma vez e o foco fica nele; trocas de tipo e parede;
// duas trocas seguidas não criam antes; colega remove com o meu select em foco; colega grava C e eu escolho D ----------
async function I4() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Ponto Quatro');
  await abreComodo(B.page, 'Ponto Quatro');
  const id = await novoPonto(A.page);
  const foco0 = await focado(A.page);
  await sleep(2500); // espera o relógio da ficha passar: se o ponto gravasse antes do tipo, aparecia aqui
  const antes = cid ? await lerDoc(M.PSERV, M.cookie, cid) : null;
  ok('I4 antes do tipo nada é gravado e o foco está no tipo', foco0 === 'med-' + id + '-tipo' && !(antes && antes[id]), 'foco=' + foco0 + ' ' + JSON.stringify(antes && antes[id]));
  await A.page.selectOption(sel(id, 'tipo'), 'tomada');
  const d1 = cid ? await doc(cid, (x) => x[id] && x[id].tipo === 'tomada') : null;
  ok('I4 o tipo grava o ponto uma vez, com t ponto', !!d1 && d1[id].t === 'ponto' && opsDoItem(id).length === 1, JSON.stringify(d1 && d1[id]) + ' pedidos=' + opsDoItem(id).length);
  const foco1 = await focado(A.page);
  ok('I4 o foco volta ao mesmo select de tipo (não pula para Parede)', foco1 === 'med-' + id + '-tipo', foco1);
  await esperaCampo(A.page, sel(id, 'parede'));
  await A.page.selectOption(sel(id, 'parede'), 'B');
  const d2 = cid ? await doc(cid, (x) => x[id] && x[id].parede === 'B') : null;
  await A.page.selectOption(sel(id, 'tipo'), 'luz');
  const d3 = cid ? await doc(cid, (x) => x[id] && x[id].tipo === 'luz' && x[id].parede === 'B' && x[id].apagado !== true) : null;
  ok('I4 trocar parede e depois tipo: cada um chega ao servidor', !!d2 && !!d3, JSON.stringify(d3 && d3[id]));
  await A.page.selectOption(sel(id, 'tipo'), 'esgoto');
  await A.page.selectOption(sel(id, 'tipo'), 'gas');
  const d4 = cid ? await doc(cid, (x) => x[id] && x[id].tipo === 'gas') : null;
  ok('I4 duas trocas seguidas no mesmo select não criam antes', !!d4 && !(d4[id].antes || []).some((l) => l.campo === 'tipo'), JSON.stringify(d4 && d4[id]));
  // colega remove o ponto com o meu select de tipo em foco; eu escolho outro tipo: ele volta com o tipo novo
  await A.page.focus(sel(id, 'tipo'));
  await esperaCampo(B.page, sel(id, 'tipo'));
  const rev1 = await revDe(A.page, sel(id, 'dist'));
  // B só toca em Remover quando a ficha dele mostra o último valor de A (gás, parede B): se a troca ainda chega, a ficha se redesenha e o segundo toque se perde
  await espera(async () => (await tituloDe(B.page, id)) === 'Gás 1 · Parede B', 15000);
  await remove(B.page, id);
  const rem = cid ? await doc(cid, (x) => x[id] && x[id].apagado === true) : null;
  ok('I4 o colega removeu o ponto', !!rem, JSON.stringify(rem && rem[id]));
  if (!rem) return; // sem a remoção, as frases seguintes não dizem nada (a falha acima já foi contada)
  await esperaRevNova(A.page, sel(id, 'dist'), rev1); // a tela de A recebeu a remoção
  await A.page.selectOption(sel(id, 'tipo'), 'interruptor');
  const d5 = cid ? await doc(cid, (x) => x[id] && x[id].tipo === 'interruptor' && x[id].apagado !== true) : null;
  ok('I4 colega removeu, eu escolho outro tipo: o ponto volta com o tipo novo', !!d5, JSON.stringify(d5 && d5[id]));
  // escolho parede B; o colega grava C e chega ao select dele; eu escolho D: vale D e antes tem C
  await A.page.focus(sel(id, 'parede'));
  await A.page.selectOption(sel(id, 'parede'), 'B');
  await doc(cid, (x) => x[id] && x[id].parede === 'B');
  await esperaCampo(B.page, sel(id, 'parede'));
  const rev2 = await revDe(A.page, sel(id, 'dist'));
  await B.page.selectOption(sel(id, 'parede'), 'C');
  await doc(cid, (x) => x[id] && x[id].parede === 'C');
  await esperaRevNova(A.page, sel(id, 'dist'), rev2); // a tela de A recebeu o C do colega
  await A.page.selectOption(sel(id, 'parede'), 'D');
  const d6 = cid ? await doc(cid, (x) => x[id] && x[id].parede === 'D' && (x[id].antes || []).some((l) => l.campo === 'parede' && l.valor === 'C')) : null;
  ok('I4 o colega grava C, eu escolho D: vale D e antes tem C', !!d6, JSON.stringify(d6 && d6[id]));
}

// ---------- I5: obstáculo com sugestão; grava uma vez; a sugestão some ----------
async function I5() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Sugestao Obst');
  const id = await novoObstaculo(p);
  await p.click('#ficha-med [data-action="med-desc"][data-texto="Viga"]');
  const d = cid ? await doc(cid, (x) => x[id] && x[id].desc === 'Viga') : null;
  ok('I5 a sugestão Viga preenche e grava "O que é"', !!d && d[id].t === 'obstaculo' && d[id].desc === 'Viga', JSON.stringify(d && d[id]));
  const gravacoes = medOps(M.ctl).filter((o) => JSON.stringify(o).indexOf('"desc":"Viga"') >= 0).length;
  ok('I5 a sugestão grava uma vez só', gravacoes === 1, gravacoes);
  const escondida = await p.locator('#med-' + id + '-sugdesc').isHidden();
  ok('I5 com "O que é" preenchido, as sugestões somem', escondida);
}

// ---------- I7: sem rede, dois aparelhos: campos diferentes ficam os dois; o mesmo campo, um vale e o outro vai para antes ----------
async function I7() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Sem Rede Janela');
  await abreComodo(B.page, 'Sem Rede Janela');
  const id = await novoVao(A.page, 'janela');
  await A.page.selectOption(sel(id, 'parede'), 'A');
  await esperaNasceu(A.page, id);
  await digita(A.page, sel(id, 'largura'), '1200');
  await digita(A.page, sel(id, 'altura'), '1100');
  await doc(cid, (x) => x[id] && x[id].altura === 1100 && x[id].largura === 1200);
  await esperaCampo(B.page, sel(id, 'altura'));
  // primeira rodada: A muda a largura e B muda a altura, os dois sem rede
  M.ctl.cortado = true; await A.ctx.setOffline(true); await B.ctx.setOffline(true);
  await digita(A.page, sel(id, 'largura'), '1000');
  await digita(B.page, sel(id, 'altura'), '1300');
  await espera(() => A.page.evaluate(() => !!window.KlNet && KlNet.naFila && KlNet.naFila() >= 1), 15000);
  await espera(() => B.page.evaluate(() => !!window.KlNet && KlNet.naFila && KlNet.naFila() >= 1), 15000);
  M.ctl.cortado = false; await A.ctx.setOffline(false); await B.ctx.setOffline(false);
  const d1 = await doc(cid, (x) => x[id] && x[id].largura === 1000 && x[id].altura === 1300, 30000);
  ok('I7 sem rede, campos diferentes: ficam os dois, sem antes', !!d1 && !(d1[id].antes || []).length, JSON.stringify(d1 && d1[id]));
  // segunda rodada: os dois mudam a largura sem rede; um vale e o outro vai para antes
  M.ctl.cortado = true; await A.ctx.setOffline(true); await B.ctx.setOffline(true);
  await digita(A.page, sel(id, 'largura'), '900');
  await digita(B.page, sel(id, 'largura'), '950');
  await espera(() => A.page.evaluate(() => !!window.KlNet && KlNet.naFila && KlNet.naFila() >= 1), 15000);
  await espera(() => B.page.evaluate(() => !!window.KlNet && KlNet.naFila && KlNet.naFila() >= 1), 15000);
  M.ctl.cortado = false; await A.ctx.setOffline(false); await B.ctx.setOffline(false);
  // espera as DUAS gravações: entre uma e outra, o antes só tem o 1000 da primeira rodada
  const temAntes = (x, v) => (x[id].antes || []).some((l) => l.campo === 'largura' && l.valor === v);
  const d2 = await doc(cid, (x) => x[id] && ((x[id].largura === 900 && temAntes(x, 950)) || (x[id].largura === 950 && temAntes(x, 900))), 30000);
  const vale = d2 ? d2[id].largura : null, outro = d2 ? (d2[id].antes || []).filter((l) => l.campo === 'largura').map((l) => l.valor) : [];
  ok('I7 os dois mudam a largura sem rede: um vale e o outro vai para antes', !!d2 && outro.length >= 1 && ((vale === 900 && outro.indexOf(950) >= 0) || (vale === 950 && outro.indexOf(900) >= 0)), JSON.stringify(d2 && d2[id]));
}

// ---------- I8: colega troca o tipo do vão enquanto eu digito a largura: o tipo dele fica ----------
async function I8() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Tipo Enquanto Digito');
  await abreComodo(B.page, 'Tipo Enquanto Digito');
  const id = await novoVao(A.page, 'janela');
  await A.page.selectOption(sel(id, 'parede'), 'A');
  await esperaNasceu(A.page, id);
  await A.page.focus(sel(id, 'largura'));
  await A.page.fill(sel(id, 'largura'), '1200');
  await esperaCampo(B.page, sel(id, 'largura'));
  await abreMais(B.page, id);
  await B.page.selectOption(sel(id, 'tipo'), 'porta');
  await doc(cid, (x) => x[id] && x[id].tipo === 'porta');
  await A.page.press(sel(id, 'largura'), 'Enter');
  const d = cid ? await doc(cid, (x) => x[id] && x[id].largura === 1200 && x[id].tipo === 'porta') : null;
  ok('I8 o tipo que o colega escolheu fica, e a minha largura chega', !!d, JSON.stringify(d && d[id]));
}

// ---------- I9: Remover gravado e não gravado; esvaziar tudo não apaga ----------
async function I9() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Remover Obst');
  const A = await novoObstaculo(p);
  await digita(p, sel(A, 'desc'), 'Pilar');
  await doc(cid, (x) => x[A] && x[A].desc === 'Pilar');
  await remove(p, A);
  const dA = await doc(cid, (x) => x[A] && x[A].apagado === true);
  ok('I9 Remover um obstáculo gravado o apaga no servidor', !!dA, JSON.stringify(dA && dA[A]));
  const B = await novoObstaculo(p);
  await remove(p, B);
  await espera(async () => (await p.locator('#med-' + B + '-desc').count()) === 0, 8000);
  const nunca = await lerDoc(M.PSERV, M.cookie, cid);
  ok('I9 Remover um obstáculo nunca gravado só o tira da tela', (await p.locator('#med-' + B + '-desc').count()) === 0 && !(nunca && nunca[B]), JSON.stringify(nunca && nunca[B]));
  const C = await novoObstaculo(p);
  await digita(p, sel(C, 'largura'), '300');
  await doc(cid, (x) => x[C] && x[C].largura === 300);
  await digita(p, sel(C, 'largura'), '');
  const dC = await doc(cid, (x) => x[C] && x[C].largura == null);
  ok('I9 esvaziar o campo de um obstáculo não o apaga no servidor', !!dC && dC[C].apagado !== true, JSON.stringify(dC && dC[C]));
  await digita(p, sel(C, 'desc'), 'Viga');
  await doc(cid, (x) => x[C] && x[C].desc === 'Viga');
  await digita(p, sel(C, 'desc'), '');
  const dT = await doc(cid, (x) => x[C] && x[C].desc == null && x[C].largura == null && x[C].apagado !== true);
  const cartao = await p.locator('#med-' + C + '-desc').count();
  ok('I9 esvaziar todos os campos não apaga: o cartão fica na tela e no servidor', !!dT && cartao === 1, JSON.stringify(dT && dT[C]) + ' cartões=' + cartao);
}

// ---------- I9b: obstáculo apagado pelo colega com o meu campo em foco: gravar volta só com o que medi, sem o desc antigo ----------
async function obstaculoVoltaDoColega() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Volta Obst');
  await abreComodo(B.page, 'Volta Obst');
  const id = await novoObstaculo(A.page);
  await digita(A.page, sel(id, 'desc'), 'Pilar');
  await digita(A.page, sel(id, 'largura'), '300');
  await doc(cid, (x) => x[id] && x[id].largura === 300);
  await esperaCampo(B.page, sel(id, 'desc'));
  // eu sigo com o campo Largura em foco (o cartão não some da tela enquanto o campo tem foco)
  await A.page.focus(sel(id, 'largura'));
  const rev0 = await revDe(A.page, sel(id, 'desc'));
  await esperaValor(B.page, sel(id, 'largura'), '300'); // B mostra o último valor de A antes do Remover
  await remove(B.page, id);
  await doc(cid, (x) => x[id] && x[id].apagado === true);
  // a tela de A recebe a remoção antes de eu gravar: sem isso o envio não leva os nulos dos outros campos
  await esperaRevNova(A.page, sel(id, 'desc'), rev0);
  await digita(A.page, sel(id, 'largura'), '350');
  const d = await doc(cid, (x) => x[id] && x[id].apagado !== true && x[id].largura === 350);
  ok('I9b o obstáculo volta com a medida que eu digitei, sem o desc antigo', !!d && !d[id].desc && d[id].t === 'obstaculo', JSON.stringify(d && d[id]));
}

// ---------- I10: vão apagado pelo colega com o meu campo em foco: gravar volta só com o que medi, mais o tipo ----------
async function I10() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Vao Volta');
  await abreComodo(B.page, 'Vao Volta');
  const id = await novoVao(A.page, 'janela');
  await A.page.selectOption(sel(id, 'parede'), 'A');
  await esperaNasceu(A.page, id);
  await digita(A.page, sel(id, 'dist'), '850');
  await digita(A.page, sel(id, 'largura'), '1200');
  await doc(cid, (x) => x[id] && x[id].largura === 1200 && x[id].dist === 850);
  await esperaCampo(B.page, sel(id, 'largura'));
  await A.page.focus(sel(id, 'largura'));
  const rev0 = await revDe(A.page, sel(id, 'dist'));
  await esperaValor(B.page, sel(id, 'dist'), '850'); // B mostra o último valor de A antes do Remover
  await esperaValor(B.page, sel(id, 'largura'), '1200');
  await remove(B.page, id);
  await doc(cid, (x) => x[id] && x[id].apagado === true);
  await esperaRevNova(A.page, sel(id, 'dist'), rev0);
  await digita(A.page, sel(id, 'largura'), '1500');
  const d = await doc(cid, (x) => x[id] && x[id].largura === 1500 && x[id].apagado !== true);
  ok('I10 a janela volta com a medida que medi e com o tipo, sem as outras medidas antigas', !!d && d[id].tipo === 'janela' && d[id].dist == null && d[id].parede == null && d[id].apagado !== true, JSON.stringify(d && d[id]));
}

// ---------- I11: sessão vencida com a escolha de parede do ponto: a escolha fica na fila e chega depois do login ----------
async function I11() {
  const A = await aparelho(USUARIO), p = A.page;
  const cid = await criaComodo(p, 'Sessao Itens');
  const id = await novoPonto(p);
  await p.selectOption(sel(id, 'tipo'), 'tomada');
  await doc(cid, (x) => x[id] && x[id].tipo === 'tomada');
  await esperaCampo(p, sel(id, 'parede'));
  await A.ctx.clearCookies();
  await p.selectOption(sel(id, 'parede'), 'B');
  // sem sessão, o aparelho guarda a escolha na fila e a faixa diz isso (o servidor recusa, e a fila segura o envio)
  const guardada = await espera(() => p.evaluate(() => {
    const f = document.getElementById('med-faixa');
    return (!!f && /guardado neste aparelho/.test(f.textContent)) || (!!window.KlNet && KlNet.naFila && KlNet.naFila() >= 1);
  }), 15000);
  const faixa = await p.evaluate(() => { const f = document.getElementById('med-faixa'); return f ? f.textContent : ''; });
  ok('I11 sem sessão, a escolha de parede não se perde: fica guardada neste aparelho', guardada, faixa);
  // entra de novo: a escolha chega ao servidor
  await espera(async () => (await p.locator('#kl-u').count()) > 0, 15000);
  if ((await p.locator('#kl-u').count()) > 0) { await entra(p, USUARIO, SENHA); await aguardaTabs(p); }
  const d = await doc(cid, (x) => x[id] && x[id].parede === 'B', 30000);
  ok('I11 depois do login, a escolha de parede chega ao servidor', !!d, JSON.stringify(d && d[id]));
}

// ---------- I11c: sessão vencida com o primeiro tipo de ponto e com a sugestão de obstáculo: o select não some e o aviso cita o que não foi gravado ----------
async function I11c() {
  const A = await aparelho(USUARIO), p = A.page;
  await semeiaComodo('Sessao Largura', projetoDaVez(), {}, { i_obst0001: { t: 'obstaculo', largura: 600 } });
  await abreComodo(p, 'Sessao Largura');
  await esperaCampo(p, sel('i_obst0001', 'largura'));
  const salvo = await espera(() => p.evaluate(() => /Tudo salvo/.test((document.getElementById('med-faixa') || {}).textContent || '')), 30000);
  ok('I11c antes da sessão vencida: "Tudo salvo" com o obstáculo de largura', salvo);
  const idP = await novoPonto(p);
  await A.ctx.clearCookies();
  await espera(async () => (await p.locator('#kl-u').count()) > 0, 15000);
  // (a) primeiro tipo do ponto sem sessão: a tela não redesenha, o select continua e o aviso cita o tipo
  // guarda o nó do select: se a ficha for redesenhada, o nó muda e o campo deixa de ser o mesmo
  await p.evaluate((s) => { window.__tipoPonto = document.querySelector(s); }, sel(idP, 'tipo'));
  await p.selectOption(sel(idP, 'tipo'), 'tomada');
  await sleep(400);
  const ficou = await p.evaluate((s) => !!window.__tipoPonto && window.__tipoPonto.isConnected && document.querySelector(s) === window.__tipoPonto, sel(idP, 'tipo'));
  ok('I11c (a) sem sessão, o select de tipo do ponto continua na tela (o mesmo campo, sem redesenhar a ficha)', ficou);
  const perdeuA = await espera(() => p.evaluate(() => (sessionStorage.getItem('kl_med_perdido') || '').indexOf('Ponto novo, tipo: "Tomada" não foi gravado') >= 0), 15000);
  ok('I11c (a) kl_med_perdido tem "Ponto novo, tipo: "Tomada" não foi gravado"', perdeuA, await p.evaluate(() => sessionStorage.getItem('kl_med_perdido')));
  // (b) sugestão "Viga" do obstáculo sem sessão (o clique é por dispatchEvent, como no celular com a tela presa)
  await p.locator('#ficha-med [data-action="med-desc"][data-item="i_obst0001"][data-texto="Viga"]').dispatchEvent('click');
  const perdeuB = await espera(() => p.evaluate(() => (sessionStorage.getItem('kl_med_perdido') || '').indexOf('Obstáculo 1, o que é: "Viga"') >= 0), 15000);
  ok('I11c (b) kl_med_perdido tem "Obstáculo 1, o que é: "Viga""', perdeuB, await p.evaluate(() => sessionStorage.getItem('kl_med_perdido')));
}

// ---------- I11b: cômodo excluído por outro aparelho com a medida nova em foco: o aviso fala do cômodo e a medida não some ----------
async function I11b() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Excluido Itens');
  await abreComodo(B.page, 'Excluido Itens');
  const id = await novoVao(A.page, 'janela');
  await A.page.selectOption(sel(id, 'parede'), 'A');
  await esperaNasceu(A.page, id);
  await A.page.focus(sel(id, 'largura'));
  await A.page.fill(sel(id, 'largura'), '1500');
  // outro aparelho exclui o cômodo (operação do servidor, com a sessão do administrador)
  await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: M.cookie, 'x-op': 'op-itens-excl-' + cid });
  const avisou = await espera(() => A.page.evaluate(() => { const t = document.getElementById('toast'); return !!t && /foi excluído por outra pessoa/.test(t.textContent); }), 15000);
  const txt = await A.page.evaluate(() => { const t = document.getElementById('toast'); return t ? t.textContent : ''; });
  const salvo = await doc(cid, (x) => x[id] && x[id].largura === 1500, 8000);
  ok('I11 cômodo excluído com medida em foco: avisa e a medida não some (gravada ou citada)', avisou && (!!salvo || /Janela 1, largura: "1500" não foi gravado/.test(txt)), txt + ' | gravada=' + !!salvo);
}

// ---------- I12: escolha de parede em foco não muda sozinha; colega grava C; eu escolho D: vale D e antes tem C ----------
async function escolhaParedeEmFoco() {
  const A = await aparelho(USUARIO), B = await aparelho(USUARIO);
  const cid = await criaComodo(A.page, 'Parede Escolha');
  await abreComodo(B.page, 'Parede Escolha');
  const id = await novoObstaculo(A.page);
  await digita(A.page, sel(id, 'desc'), 'Pilar');
  await A.page.selectOption(sel(id, 'parede'), 'B');
  const d1 = await doc(cid, (x) => x[id] && x[id].parede === 'B');
  ok('escolha de parede grava no change, com B', !!d1, JSON.stringify(d1 && d1[id]));
  await A.page.focus(sel(id, 'parede'));
  await B.page.waitForSelector(sel(id, 'parede'), { timeout: 15000 });
  await B.page.selectOption(sel(id, 'parede'), 'C');
  await doc(cid, (x) => x[id] && x[id].parede === 'C');
  await sleep(2500); // o relógio da ficha passa duas vezes com o select em foco
  const valor = await A.page.inputValue(sel(id, 'parede'));
  const foco = await A.page.evaluate((s) => document.activeElement && document.activeElement.id === s, sel(id, 'parede').slice(1));
  ok('I12 select em foco não é trocado pelo relógio nem pelo dado do colega', valor === 'B' && foco, 'valor=' + valor + ' foco=' + foco);
  await A.page.selectOption(sel(id, 'parede'), 'D');
  const d2 = await doc(cid, (x) => x[id] && x[id].parede === 'D' && (x[id].antes || []).some((l) => l.campo === 'parede' && l.valor === 'C'));
  ok('I12 eu escolho D: vale D e antes tem C', !!d2, JSON.stringify(d2 && d2[id]));
}

// ---------- I14: só leitura (a demonstração com a permissão de leitura): os itens criados na página que grava aparecem travados ----------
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
async function abreFichaDemo(page) {
  await page.click('#tab-projetos');
  await page.waitForSelector('[data-action="medicao"][data-id="p4"]', { timeout: 8000 });
  await page.click('[data-action="medicao"][data-id="p4"]');
  await page.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
}
async function I14() {
  const tmpRW = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-m4a2-rw-')), tmpRO = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-m4a2-ro-'));
  const rw = await abreDemo(preparaPagina(tmpRW, false));
  await abreFichaDemo(rw);
  await rw.click('[data-action="med-novo"]');
  await rw.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await rw.fill('#med-nome', 'So Leitura');
  await rw.check('input[name="ac_paredes"][value="acabadas"]');
  await rw.check('input[name="ac_piso"][value="acabado"]');
  await rw.check('input[name="forma"][value="quatro"]');
  await rw.click('#modal button[type=submit]');
  await rw.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'So Leitura'; }, null, { timeout: 15000 });
  const porta = await novoVao(rw, 'porta');
  await digita(rw, sel(porta, 'dist'), '100');
  const ponto = await novoPonto(rw);
  await rw.selectOption(sel(ponto, 'tipo'), 'tomada');
  await esperaCampo(rw, sel(ponto, 'parede'));
  await rw.selectOption(sel(ponto, 'parede'), 'B');
  const obst = await novoObstaculo(rw);
  await digita(rw, sel(obst, 'desc'), 'Viga');
  const copia = await rw.evaluate(() => { const c = __estado().medicoes.find((x) => x.nome === 'So Leitura'); return c ? JSON.parse(JSON.stringify(c)) : null; });
  ok('I14 a página que grava guardou porta, ponto e obstáculo', !!copia && copia[porta] && copia[ponto] && copia[obst] && copia[porta].tipo === 'porta' && copia[ponto].tipo === 'tomada' && copia[obst].desc === 'Viga', JSON.stringify(copia && [copia[porta], copia[ponto], copia[obst]]));
  if (!copia) return;
  const ro = await abreDemo(preparaPagina(tmpRO, true));
  await ro.evaluate((c) => { __estado().medicoes = (__estado().medicoes || []).concat([c]); }, copia);
  await abreFichaDemo(ro);
  await ro.locator('#ficha-med .med-comodo', { hasText: 'So Leitura' }).first().click({ timeout: 15000 });
  await ro.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'So Leitura'; }, null, { timeout: 15000 });
  await esperaCampo(ro, sel(porta, 'dist'));
  const dis = await ro.evaluate(([a, b, c]) => [a, b, c].map((s) => { const e = document.querySelector(s); return e ? e.disabled : null; }), [sel(porta, 'parede'), sel(ponto, 'tipo'), sel(obst, 'parede')]);
  ok('I14 só leitura: os selects de parede e tipo ficam desligados', dis.every((x) => x === true), JSON.stringify(dis));
  const botoes = await ro.evaluate(() => ['med-vao-mais', 'med-ponto-mais', 'med-obstaculo-mais', 'med-remover', 'med-parede-mais'].map((a) => document.querySelectorAll('#ficha-med [data-action="' + a + '"]').length));
  ok('I14 só leitura: nenhum botão de + nem de Remover', botoes.every((n) => n === 0), JSON.stringify(botoes));
  // a porta não recebeu parede nesta história: o cartão diz só "Porta 1"
  const titulo = await tituloDe(ro, porta);
  ok('I14 só leitura: o cartão do vão aparece com o nome dele', titulo === 'Porta 1', titulo);
}

// ---------- zero: "0 mm = 0 m" gravado com Enter, Enter leva ao próximo campo; 100001 vira erro com a faixa de 0 a 100000 ----------
async function zeroComEnter() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Zero Obst');
  const id = await novoObstaculo(p);
  await digita(p, sel(id, 'dist'), '0');
  const foco = await p.evaluate(() => document.activeElement.id);
  const d = await doc(cid, (x) => x[id] && x[id].dist === 0);
  ok('zero em "Do canto esquerdo" grava 0 e Enter leva ao campo seguinte', !!d && foco === 'med-' + id + '-largura', 'foco=' + foco + ' ' + JSON.stringify(d && d[id]));
  const leitura = await p.evaluate((s) => { const c = document.querySelector(s); return c ? c.closest('.med-campo').querySelector('.med-leitura').textContent : null; }, sel(id, 'dist'));
  ok('zero mostra "0 mm = 0 m"', leitura === '0 mm = 0 m', leitura);
  await p.fill(sel(id, 'dist'), '100001');
  await p.press(sel(id, 'dist'), 'Enter');
  const erro = await p.evaluate((s) => { const c = document.querySelector(s); return c ? c.closest('.med-campo').querySelector('.med-erro').textContent : null; }, sel(id, 'dist'));
  ok('100001 mm mostra o erro com a faixa de 0 a 100000', erro === 'A medida vai de 0 a 100000 mm.', erro);
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Zero Obst');
  await p.waitForSelector(sel(id, 'dist'), { timeout: 15000 });
  const volta = await p.inputValue(sel(id, 'dist'));
  ok('o zero aparece depois de recarregar', volta === '0', volta);
}

// estado do aparelho no banco local (o mesmo leitor de teste-medicao-tela.js, copiado): a fila tem de estar guardada antes de recarregar
const filaNoDisco = (page) => page.evaluate(() => new Promise((ok) => {
  // (S2) a fila de cada aba fica em fila:<aba>; a sobra de versão antiga fica em estado.queue: soma as duas
  try {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(-1);
    r.onsuccess = () => {
      const db = r.result, cur = db.transaction('kv').objectStore('kv').openCursor();
      let n = 0;
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) { db.close(); return ok(n); }
        const v = c.value || {};
        if (String(c.key).indexOf('fila:') === 0 || c.key === 'estado') n += Array.isArray(v.queue) ? v.queue.length : 0;
        c.continue();
      };
      cur.onerror = () => { db.close(); ok(-1); };
    };
  } catch (e) { ok(-1); }
}));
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

// ---------- I6: sem rede, um aparelho: diagonal, vão, ponto e obstáculo; recarrega sem rede; religa: cada item chega uma vez, com tudo ----------
async function I6() {
  const a = await aparelho(USUARIO), p = a.page;
  const cid = await criaComodo(p, 'Sem Rede Tudo');
  M.ctl.cortado = true; await a.ctx.setOffline(true);
  const obst = await novoObstaculo(p);
  await digita(p, sel(obst, 'desc'), 'Pilar');
  await digita(p, sel(obst, 'largura'), '300');
  const vao = await novoVao(p, 'janela');
  await p.selectOption(sel(vao, 'parede'), 'A');
  await digita(p, sel(vao, 'dist'), '850');
  await digita(p, sel(vao, 'largura'), '1200');
  await digita(p, sel('i_diagonal_1_3', 'comp'), '4410');
  const ponto = await novoPonto(p);
  await p.selectOption(sel(ponto, 'tipo'), 'tomada');
  await esperaCampo(p, sel(ponto, 'parede'));
  await p.selectOption(sel(ponto, 'parede'), 'B');
  await digita(p, sel(ponto, 'dist'), '500');
  // nove gravações (obstáculo 2, vão 3, diagonal 1, ponto 3): esperam na fila deste aparelho
  const naFila = await espera(() => p.evaluate(() => !!window.KlNet && KlNet.naFila() >= 9), 15000);
  ok('I6 sem rede: as nove gravações ficam na fila deste aparelho', naFila, await p.evaluate(() => (window.KlNet && KlNet.naFila()) || 0));
  // KlNet.naFila() conta na memória: antes de recarregar, a fila tem de estar guardada no banco local (ajuste M4b, I6)
  const guardouFila = await espera(async () => { return (await filaNoDisco(p)) >= 9; }, 15000);
  const kvs = await kvLer(p);
  ok('I6 sem rede: as nove operações estão guardadas no banco local antes de recarregar', guardouFila, JSON.stringify({ chaves: kvs.estado ? Object.keys(kvs.estado) : null, fila: await filaNoDisco(p), naFila: await p.evaluate(() => KlNet.naFila()) }));
  await p.reload({ waitUntil: 'load' }); await aguardaTabs(p);
  await abreComodo(p, 'Sem Rede Tudo');
  await esperaCampo(p, sel(ponto, 'dist'));
  const vistos = await p.evaluate((ids) => ids.map((s) => { const e = document.querySelector(s); return e ? e.value : null; }),
    [sel(obst, 'desc'), sel(obst, 'largura'), sel(vao, 'dist'), sel(vao, 'largura'), sel('i_diagonal_1_3', 'comp'), sel(ponto, 'dist')]);
  ok('I6 sem rede, recarregado: as medidas aparecem na tela', vistos.join('|') === 'Pilar|300|850|1200|4410|500', JSON.stringify(vistos));
  M.ctl.cortado = false; await a.ctx.setOffline(false);
  const tudo = await espera(() => p.evaluate(() => /Tudo salvo/.test((document.getElementById('med-faixa') || {}).textContent || '')), 30000);
  const d = await doc(cid, (x) => x[obst] && x[vao] && x[ponto] && x.i_diagonal_1_3 && x.i_diagonal_1_3.comp === 4410 && x[ponto].dist === 500 && x[obst].largura === 300, 30000);
  const itens = d ? Object.keys(d).filter((k) => k.indexOf('i_') === 0 && d[k] && typeof d[k] === 'object' && !d[k].apagado) : [];
  const porTipo = (t) => itens.filter((k) => d[k].t === t).length;
  const semConflito = itens.every((k) => !(d[k].antes || []).length);
  ok('I6 religado: cada item chega uma vez (um de cada), com tudo, sem conflito',
    !!d && porTipo('obstaculo') === 1 && porTipo('vao') === 1 && porTipo('ponto') === 1 && porTipo('diagonal') === 1 && semConflito &&
    d[obst].desc === 'Pilar' && d[obst].largura === 300 && d[vao].tipo === 'janela' && d[vao].parede === 'A' && d[vao].dist === 850 && d[vao].largura === 1200 &&
    d[ponto].tipo === 'tomada' && d[ponto].parede === 'B' && d[ponto].dist === 500 && d.i_diagonal_1_3.de === 1 && d.i_diagonal_1_3.ate === 3,
    JSON.stringify({ itens: itens.map((k) => d[k].t), semConflito }));
  ok('I6 religado: a faixa diz que está tudo salvo', tudo);
}

// ---------- I13: 390 e 320 px sem rolagem lateral com todos os tipos na tela; rótulo em até duas linhas em 390; capturas com MEDICAO_CAPTURAS ----------
async function I13() {
  const pid = projetoDaVez();
  await semeiaComodo('Tela Todos', pid, {}, itensTodos());
  const dir = process.env.MEDICAO_CAPTURAS;
  if (dir) fs.mkdirSync(dir, { recursive: true });
  for (const largura of [390, 320]) {
    const a = await aparelho(USUARIO, { largura, escala: dir && largura === 390 ? 2 : 1 });
    await abreComodo(a.page, 'Tela Todos');
    await esperaCampo(a.page, sel('i_janel001', 'dist'));
    const lay = await layout(a.page);
    const secoes = await a.page.evaluate(() => ['med-sec-fotos', 'med-sec-paredes', 'med-sec-diagonais', 'med-sec-alturas', 'med-sec-vaos', 'med-sec-pontos', 'med-sec-obstaculos', 'med-sec-notas'].every((s) => !!document.getElementById(s)));
    ok(largura + ' px: todos os tipos na tela, com as oito seções', secoes);
    ok(largura + ' px: sem rolagem lateral na ficha (folga ' + lay.folga + ' px)', lay.folga === 0 && lay.fora === 0, lay.nomesFora);
    if (largura === 390) {
      ok('390 px: rótulo em até duas linhas (' + lay.rotulos + ' rótulos, o maior tem ' + lay.maxLinhas + ' linhas)', lay.rotulos > 0 && lay.maxLinhas <= 2, lay.maxLinhas);
      if (dir) await capturaFicha(a.page, path.join(dir, 'ficha-390-claro.png'));
    }
    await a.ctx.close();
  }
  if (dir) {
    const b = await aparelho(USUARIO, { largura: 390, tema: 'dark', escala: 2 });
    await abreComodo(b.page, 'Tela Todos');
    await esperaCampo(b.page, sel('i_janel001', 'dist'));
    await capturaFicha(b.page, path.join(dir, 'ficha-390-escuro.png'));
    console.log('captura: ficha inteira, 390 px, claro e escuro, escala 2');
  }
}

// ---------- I15: 200 itens: nenhum botão + nas seções novas; o cômodo é montado direto no servidor ----------
async function I15() {
  const pid = projetoDaVez();
  const itens = {};
  for (let n = 0; n < 200; n++) itens['i_obs' + String(n).padStart(5, '0')] = { t: 'obstaculo', desc: 'Viga ' + (n + 1) };
  await semeiaComodo('Duzentos Tela', pid, {}, itens);
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Duzentos Tela');
  await esperaCampo(p, sel('i_obs00199', 'desc'));
  const botoes = await p.evaluate(() => ['med-vao-mais', 'med-ponto-mais', 'med-obstaculo-mais'].map((x) => document.querySelectorAll('#ficha-med [data-action="' + x + '"]').length));
  ok('I15 com 200 itens, nenhum botão + nas seções de portas, pontos e vigas', botoes.every((n) => n === 0), JSON.stringify(botoes));
  const aviso = await p.evaluate(() => Array.prototype.some.call(document.querySelectorAll('#ficha-med p.hint'), (x) => /200 itens/.test(x.textContent)));
  ok('I15 com 200 itens, o aviso do limite aparece', aviso);
  const na = await p.evaluate(() => document.querySelectorAll('#med-obstaculos .med-parede').length);
  ok('I15 os 200 obstáculos aparecem na seção', na === 200, na);
}

// ---------- I16: outra forma: sem Diagonais; + Parede acrescenta as paredes E a H, que aparecem na escolha da parede do vão ----------
async function I16() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Outra Forma', null, 'outra');
  ok('I16 outra forma: sem a seção Diagonais', (await p.locator('#med-sec-diagonais').count()) === 0);
  for (let n = 0; n < 8; n++) await p.click('#ficha-med [data-action="med-parede-mais"]');
  const vao = await novoVao(p, 'janela');
  const opcoes = await p.evaluate((s) => Array.prototype.map.call(document.querySelector(s).options, (o) => o.value), sel(vao, 'parede'));
  ok('I16 as paredes E, F, G e H, acrescentadas, aparecem na escolha (com A)', ['A', 'E', 'F', 'G', 'H'].every((l) => opcoes.indexOf(l) >= 0), JSON.stringify(opcoes));
}

// ---------- E1: Enter vai ao próximo campo de medida visível, atravessando cartões e seções; a escolha não prende o Enter ----------
async function enterAtravessa() {
  const a = await aparelho(USUARIO), p = a.page;
  await criaComodo(p, 'Enter Cartoes');
  const porta = await novoVao(p, 'porta');
  await p.selectOption(sel(porta, 'parede'), 'A');
  await digita(p, sel(porta, 'dist'), '100');
  ok('E1 Enter no campo de medida leva ao próximo do mesmo cartão', (await focado(p)) === 'med-' + porta + '-largura', await focado(p));
  const ponto = await novoPonto(p);
  await p.selectOption(sel(ponto, 'tipo'), 'tomada');
  await esperaCampo(p, sel(ponto, 'parede'));
  await p.selectOption(sel(ponto, 'parede'), 'B');
  await p.focus(sel(porta, 'altura'));
  await p.press(sel(porta, 'altura'), 'Enter');
  ok('E1 o último campo do vão atravessa para a medida do ponto (pula a escolha de tipo e parede)', (await focado(p)) === 'med-' + ponto + '-dist', await focado(p));
  await p.focus(sel(ponto, 'parede'));
  await p.press(sel(ponto, 'parede'), 'Enter');
  ok('E1 Enter na escolha de parede não prende: vai à medida seguinte', (await focado(p)) === 'med-' + ponto + '-dist', await focado(p));
  await p.focus(sel(ponto, 'tipo'));
  await p.press(sel(ponto, 'tipo'), 'Enter');
  ok('E1 Enter na escolha de tipo também vai à medida seguinte', (await focado(p)) === 'med-' + ponto + '-dist', await focado(p));
}

// ---------- R1: resumo da lista de cômodos (contrato M4a, ponto 11) ----------
async function resumoDaLista() {
  const pid = projetoDaVez();
  await semeiaComodo('Resumo Itens', pid, {}, Object.assign({}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 4410 },
    i_parede_c: { t: 'parede', rot: 'C', comp: 3480 }, i_parede_d: { t: 'parede', rot: 'D', comp: 4400 },
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
    i_alt00001: { t: 'altura', comp: 2700 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'B', dist: 850, largura: 1200 },
    i_porta001: { t: 'vao', tipo: 'porta' },
    i_pont0001: { t: 'ponto', tipo: 'tomada' }, i_pont0002: { t: 'ponto', tipo: 'luz' }, i_pont0003: { t: 'ponto', tipo: 'gas' },
    i_viga0001: { t: 'obstaculo', desc: 'Viga' },
    i_nota0001: { t: 'nota', texto: 'Conferir o rodapé' }, i_nota0002: { t: 'nota', texto: 'Tomada antiga' },
  }));
  await semeiaComodo('Resumo Dois', pid, {}, {
    i_janel002: { t: 'vao', tipo: 'janela', parede: 'A', dist: 0, largura: 900 }, i_porta002: { t: 'vao', tipo: 'porta', largura: 800 },
    i_pont0004: { t: 'ponto', tipo: 'tomada' },
  });
  await semeiaComodo('Resumo Croqui', pid, { paredes: 'croqui' }, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 4410 },
    i_janel003: { t: 'vao', tipo: 'janela', parede: 'A', largura: 900 },
  });
  const a = await aparelho(USUARIO), p = a.page;
  await abreFichaNuvem(p, pid);
  const lista = await p.evaluate(() => Array.prototype.map.call(document.querySelectorAll('#ficha-med .med-comodo'), (b) => [b.querySelector('.med-nome').textContent, b.querySelector('.small').textContent]));
  const resumo = Object.fromEntries(lista);
  ok('R1 os quatro tipos e a diagonal: "4 paredes, 1 altura, 1 porta ou janela, 3 pontos, 1 obstáculo, 2 anotações"',
    resumo['Resumo Itens'] === '4 paredes, 1 altura, 1 porta ou janela, 3 pontos, 1 obstáculo, 2 anotações', resumo['Resumo Itens']);
  ok('R1 duas portas ou janelas e um ponto: "2 portas e janelas, 1 ponto"', resumo['Resumo Dois'] === '2 portas e janelas, 1 ponto', resumo['Resumo Dois']);
  ok('R1 croqui: as paredes não contam', resumo['Resumo Croqui'] === '1 porta ou janela', resumo['Resumo Croqui']);
}

// ---------- arranque da nuvem ----------
async function sobeNuvem() {
  const PSERV = 19780 + Math.floor(Math.random() * 40);
  const PPROXY = 22860 + Math.floor(Math.random() * 80);
  const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-itens-'));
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
  const cli = await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'clientes', id: CLIENTE, data: { nome: 'Cliente Itens Teste' } }, { cookie: M.cookie, 'x-op': 'op-itens-cli' });
  const pros = [];
  for (let i = 0; i < PROJETOS.length; i++) {
    pros.push(await pedido(PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: PROJETOS[i], data: { nome: 'Projeto Itens ' + (i + 1), clienteId: CLIENTE, status: 'orcamento' } }, { cookie: M.cookie, 'x-op': 'op-itens-pro-' + i }));
  }
  if (cli.s !== 200 || pros.some((p) => p.s !== 200)) throw new Error('não criou os dados de teste: ' + cli.s + ' ' + pros.map((p) => p.s).join(','));
  M.ctl = { ops: [], rotas: [], cortado: false };
  const proxy = repassador(PSERV, M.ctl);
  await new Promise((ok2) => proxy.listen(PPROXY, '127.0.0.1', ok2));
  M.procs.push({ kill: () => proxy.close() });
  M.url = 'http://localhost:' + PPROXY + '/';
  M.browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
}

(async () => {
  try {
    await sobeNuvem();
    await bloco('I1 janela com medidas e seis pedidos', I1);
    await bloco('I2 porta com zero', I2);
    await bloco('I3 diagonais com de e ate', I3);
    await bloco('I4 ponto: tipo, trocas e colega', I4);
    await bloco('I5 obstáculo com sugestão', I5);
    await bloco('I7 sem rede, dois aparelhos', I7);
    await bloco('I8 colega troca o tipo enquanto eu digito', I8);
    await bloco('I9 remover e esvaziar obstáculo', I9);
    await bloco('I9b obstáculo apagado pelo colega', obstaculoVoltaDoColega);
    await bloco('I10 vão apagado pelo colega', I10);
    await bloco('I11 sessão vencida na escolha do ponto', I11);
    await bloco('I11c sessão vencida: primeiro tipo do ponto e sugestão do obstáculo', I11c);
    await bloco('I11b cômodo excluído com medida em foco', I11b);
    await bloco('I12 escolha de parede em foco com colega', escolhaParedeEmFoco);
    await bloco('I14 só leitura', I14);
    await bloco('Z1 zero com Enter e faixa', zeroComEnter);
    await bloco('I6 sem rede: os quatro tipos, recarregar e religar', I6);
    await bloco('I13 390 e 320 px sem rolagem lateral, rótulos e capturas', I13);
    await bloco('I15 duzentos itens', I15);
    await bloco('I16 outra forma e a parede E', I16);
    await bloco('E1 Enter atravessa cartões e escolhas', enterAtravessa);
    await bloco('R1 resumo da lista de cômodos', resumoDaLista);
  } catch (e) {
    falhas++;
    console.log('FALHOU execução: ' + String(e.message).slice(0, 400));
  } finally {
    await limpaT();
    try { if (M.browser) await M.browser.close(); } catch (e) { /* já fechado */ }
    for (const p of M.procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  }
  if (SO && rodados === 0) { falhas++; console.log('FALHOU SO=' + process.env.SO + ': nenhum bloco com esse nome'); }
  const seg = Math.round((Date.now() - inicioExecucao) / 1000);
  console.log((falhas ? falhas + ' falha(s)' : (SO ? 'blocos escolhidos passaram' : 'todos os casos passaram')) + ' em ' + seg + ' s');
  process.exit(falhas ? 1 : 0);
})();
