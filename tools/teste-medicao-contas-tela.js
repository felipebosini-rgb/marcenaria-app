// Testes da conferência das medidas na tela, rodadas M4b1 e M4b2 (contrato M4b e ajustes, pontos 15 a 20, em /mnt/project-files/integracao-marceneiro-app/medicao/):
// contas da ficha (cópia do servidor), bloco "Conferência das medidas", avisos nos cartões e nas diagonais, botão do topo, conflito entre celulares e config.
// Caso de nuvem: servidor de verdade, repassador, aparelhos em contextos próprios. Portas: servidor 19820 a 19859, repassador 22940 a 22979.
// Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0. Navegador: KL_CHROME=/caminho/do/chrome se preciso.
// Uso: node tools/teste-medicao-contas-tela.js   (SO=C3,C4 roda só esses)
'use strict';
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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

async function sobeNuvem() {
  const PSERV = 19820 + Math.floor(Math.random() * 40);
  const PPROXY = 22940 + Math.floor(Math.random() * 40);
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
async function escreveSemVer(cid, id, dados) {
  const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({ revVista: 0 }, dados) } }, { cookie: M.cookie, 'x-op': chaveOp() });
  if (r.s !== 200) throw new Error('escrita de teste recusada: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 300));
}

// C3: com 4410 e 4348 a prova fecha e a fresta é de 8 mm; 4400 faz o aviso aparecer na hora, sem tirar o foco; 4410 de volta: some
async function C3() {
  const pid = projetoDaVez();
  await semeiaComodo('Cozinha Tres', pid, {}, Object.assign({}, COZINHA, {
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 } }));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Cozinha Tres');
  await esperaCampo(p, sel('i_diagonal_2_4', 'comp'));
  const fecha = await espera(() => p.evaluate(() => /deveria medir 4348 e mediu 4348/.test(document.getElementById('med-contas').textContent)), 15000);
  const fresta = await p.evaluate(() => /a fresta no canto 3 é de 10 mm/.test(document.getElementById('med-contas').textContent));
  ok('C3 com 4410 e 4348: "deveria medir 4348 e mediu 4348" e a fresta de 10 mm no canto 3 (o de maior desvio)', fecha && fresta, await contasTexto(p));
  // o campo seguinte (diagonal 2-4) fica com o foco quando o aviso chega
  await p.fill(sel('i_diagonal_1_3', 'comp'), '4400');
  await p.press(sel('i_diagonal_1_3', 'comp'), 'Enter');
  const foco0 = await focado(p);
  await p.evaluate(() => { window.__campo = document.activeElement; });
  const aviso = await espera(() => p.evaluate(() => /foi anotada 4348/.test(document.getElementById('med-contas').textContent)), 15000);
  const mesmo = await p.evaluate(() => document.activeElement === window.__campo && window.__campo.isConnected);
  const sumiuFresta = await p.evaluate(() => !/fresta/.test(document.getElementById('med-contas').textContent) && !/fecham|mediu 4348 e mediu/.test(document.getElementById('med-contas').textContent));
  const topo4400 = await topoDe(p);
  ok('C3 com 4400: o aviso da diagonal aparece, a fresta e a prova somem, o topo conta 1 aviso',
    foco0 === 'med-i_diagonal_2_4-comp' && aviso && sumiuFresta && topo4400.txt === '1 aviso de conferência' && topo4400.vis === 'visible', JSON.stringify({ foco0, topo4400, texto: await contasTexto(p) }));
  ok('C3 o campo com foco é o mesmo nó antes e depois do aviso', mesmo, await focado(p));
  await p.fill(sel('i_diagonal_1_3', 'comp'), '4410');
  await p.press(sel('i_diagonal_1_3', 'comp'), 'Enter');
  const volta = await espera(() => p.evaluate(() => /deveria medir 4348 e mediu 4348/.test(document.getElementById('med-contas').textContent)), 15000);
  const topo4410 = await topoDe(p);
  ok('C3 corrigido para 4410: o aviso some e o botão do topo some junto', volta && topo4410.vis === 'hidden', JSON.stringify(topo4410));
}

// C4: janela da 2.4: 1470 fecha; 1740 avisa no cartão, no bloco e no topo; o topo rola até o bloco
async function C4() {
  const pid = projetoDaVez();
  await semeiaComodo('Janela Quatro', pid, {}, Object.assign({}, COZINHA, {
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 } }));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Janela Quatro');
  await esperaCampo(p, sel('i_janel001', 'resto'));
  await espera(() => p.evaluate(() => /Esquadro não medido/.test(document.getElementById('med-contas').textContent)), 15000);
  const t0 = await topoDe(p);
  ok('C4 janela 850, 1200, 1470 fecha a parede A de 3520: nenhum aviso de trecho e o topo escondido', !/soma dos trechos/.test(await contasTexto(p)) && t0.vis === 'hidden', JSON.stringify(t0));
  await digita(p, sel('i_janel001', 'resto'), '1740');
  const noCartao = await espera(async () => /A soma dos trechos da parede A dá 3790 e a parede mede 3520\. Confira\./.test(await cartaoDe(p, 'i_janel001')), 15000);
  const noBloco = /Janela 1: A soma dos trechos da parede A dá 3790/.test(await contasTexto(p));
  const t1 = await topoDe(p);
  ok('C4 com 1740: o aviso está no cartão e no bloco, com "Janela 1: "', noCartao && noBloco, JSON.stringify({ cartao: await cartaoDe(p, 'i_janel001'), t1 }));
  ok('C4 o topo mostra "1 aviso de conferência" e está visível', t1.vis === 'visible' && t1.txt === '1 aviso de conferência', JSON.stringify(t1));
  const medePos = () => p.evaluate(() => {
    const s = document.getElementById('med-sec-contas'), pn = document.querySelector('#ficha-med .panel');
    return s && pn ? s.getBoundingClientRect().top - pn.getBoundingClientRect().top : 9999;
  });
  const pos0 = await medePos();
  await p.click('#ficha-med [data-action="med-contas"]');
  const pos = await medePos();
  const altura = await p.evaluate(() => document.querySelector('#ficha-med .panel').clientHeight);
  // o cômodo é curto: o painel pode não chegar a rolar o bloco até o topo, então vale o bloco visível e uma rolagem para ele
  ok('C4 o topo rola até o bloco da conferência (fica visível no painel)', pos >= 0 && pos < altura && pos < pos0, JSON.stringify({ pos0, pos, altura }));
  await digita(p, sel('i_janel001', 'resto'), '1470');
  const sumiu = await espera(async () => !/soma dos trechos/.test(await cartaoDe(p, 'i_janel001')) && !/soma dos trechos/.test(await contasTexto(p)), 15000);
  const t2 = await topoDe(p);
  ok('C4 corrigido para 1470: o aviso some do cartão e do bloco, e o topo some', sumiu && t2.vis === 'hidden', JSON.stringify(t2));
}

// C5: vão mínimo com as medidas que variam; altura mínima; sem medidas; croqui sem altura
async function C5() {
  const pid = projetoDaVez();
  await semeiaComodo('Medidas Cinco', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2612, compBaixo: 2598 },
    i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
    i_altu0001: { t: 'altura', comp: 2595 }, i_altu0002: { t: 'altura', comp: 2700 } });
  await semeiaComodo('Vazio Cinco', pid, {}, {});
  await semeiaComodo('Croqui Cinco', pid, { paredes: 'croqui' }, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Medidas Cinco');
  const chegou = await espera(() => p.evaluate(() => /Altura mínima/.test(document.getElementById('med-contas').textContent)), 15000);
  const txt = await contasTexto(p);
  ok('C5 "Parede B: vão mínimo 2598 mm (as medidas variam 14 mm)."', chegou && txt.indexOf('Parede B: vão mínimo 2598 mm (as medidas variam 14 mm).') >= 0, txt);
  ok('C5 "Altura mínima: 2595 mm."', txt.indexOf('Altura mínima: 2595 mm.') >= 0, txt);
  await abreComodo(p, 'Vazio Cinco');
  await espera(() => p.evaluate(() => !!document.getElementById('med-contas')), 15000);
  ok('C5 sem medidas: "As contas aparecem quando as paredes estiverem medidas."', (await contasTexto(p)).indexOf('As contas aparecem quando as paredes estiverem medidas.') >= 0, await contasTexto(p));
  await abreComodo(p, 'Croqui Cinco');
  const croqui = await espera(async () => (await contasTexto(p)).indexOf('As medidas das paredes estão no desenho do Axiordos.') >= 0, 15000);
  ok('C5 croqui sem altura: "As medidas das paredes estão no desenho do Axiordos."', croqui, await contasTexto(p));
}

// C6: o aviso chega com o campo seguinte em foco: o mesmo nó, antes e depois
async function C6() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Foco Seis', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 1100 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Foco Seis');
  await esperaCampo(p, sel('i_janel001', 'resto'));
  await p.fill(sel('i_janel001', 'resto'), '1740');
  await p.press(sel('i_janel001', 'resto'), 'Enter');
  const alvo = sel('i_janel001', 'altura').replace('#', '');
  const foco0 = await focado(p);
  await p.evaluate(() => { window.__foco = document.activeElement; });
  const aviso = await espera(async () => /soma dos trechos/.test(await cartaoDe(p, 'i_janel001')), 15000);
  const mesmo = await p.evaluate(() => document.activeElement === window.__foco && window.__foco.isConnected);
  ok('C6 o campo seguinte (altura do vão) ganha o foco depois do Enter', foco0 === alvo, foco0);
  ok('C6 com o aviso na tela, o nó em foco é o mesmo de antes', aviso && mesmo, JSON.stringify({ aviso, mesmo, foco: await focado(p) }));
  void cid;
}

// conflito: o valor do outro celular vira texto da conta; digitar o meu valor faz o aviso sumir
async function conflito() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Conflito Largura', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 2100 } });
  await escreveSemVer(cid, 'i_janel001', { altura: 1100 });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Conflito Largura');
  const esperado = 'Janela 1, altura: ficou 1100 mm, e outro celular tinha anotado 2100 mm. Confira no local e escolha qual vale.';
  const chegou = await espera(() => p.evaluate((t) => document.getElementById('med-contas').textContent.indexOf(t) >= 0, esperado), 15000);
  const topo = await topoDe(p);
  // conflito é texto comum: a frase aparece e o botão do topo NÃO conta (contrato M4b, ajustes, ponto 16)
  ok('conflito: "Janela 1, altura: ficou 1100 mm, e outro celular tinha anotado 2100 mm..." aparece e o topo não conta', chegou && topo.vis === 'hidden', JSON.stringify({ topo, texto: await contasTexto(p) }));
  await digita(p, sel('i_janel001', 'altura'), '2100');
  const sumiu = await espera(async () => (await contasTexto(p)).indexOf('tinha anotado 2100') < 0, 15000);
  const t2 = await topoDe(p);
  const txtFinal = await contasTexto(p);
  const campoTela = await p.evaluate(() => document.getElementById('med-i_janel001-altura').value);
  ok('conflito: digitar 2100 faz o aviso sumir e o topo some', sumiu && t2.vis === 'hidden', JSON.stringify({ t2, campoTela, txtFinal, rotas: M.ctl.rotas.slice(-4), ops: medOps(M.ctl).slice(-2).map((o) => o.data) }));
}

// X1: texto de item com <b> aparece como texto (o esc da tela), não como negrito
async function textoComB() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Texto Be', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_obst0001: { t: 'obstaculo', desc: '<b>Viga</b>', parede: 'A' } });
  await escreveSemVer(cid, 'i_obst0001', { desc: 'Pilar', parede: 'B' });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Texto Be');
  const chegou = await espera(async () => (await contasTexto(p)).indexOf('<b>Viga</b>') >= 0, 15000);
  const negrito = await p.evaluate(() => document.querySelectorAll('#med-contas b').length);
  ok('X1 o texto <b>Viga</b> aparece como texto na conta, sem negrito', chegou && negrito === 0, JSON.stringify({ negrito, texto: await contasTexto(p) }));
  // campo de digitar manda digitar; campo de lista manda escolher
  const frases = await contasTexto(p);
  ok('X1 texto livre e lista mostram os dois valores e mandam escolher', frases.indexOf('ficou Pilar, e outro celular tinha anotado <b>Viga</b>. Confira no local e escolha qual vale.') >= 0 && frases.indexOf('Obstáculo 1, parede: ficou B, e outro celular tinha anotado A. Confira no local e escolha qual vale.') >= 0, frases);
}

// C9: tolerância 10 na configuração some o aviso do trecho de 8 mm, sem reabrir a ficha (até 3 s)
async function C9() {
  const pid = projetoDaVez();
  await semeiaComodo('Tolerancia Nove', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1478, altura: 1100 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Tolerancia Nove');
  const com = await espera(async () => /soma dos trechos da parede A dá 3528/.test(await contasTexto(p)), 15000);
  const r = await pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'config', id: 'geral', data: { medicaoTolerancia: 10 } }, { cookie: M.cookie, 'x-op': chaveOp() });
  const sumiu = await espera(async () => !/soma dos trechos/.test(await contasTexto(p)), 3000);
  ok('C9 com 8 mm e tolerância 5: aviso; com tolerância 10 (config) ele some em até 3 s, sem reabrir', com && r.s === 200 && sumiu, JSON.stringify({ com, s: r.s, texto: await contasTexto(p) }));
}

// ---------- M4b2: esquema, croqui e capturas (contrato M4b, pontos 18 a 20 e 19; C7, C8, C10, C11) ----------
// C7: croqui: os campos de parede e as diagonais saem, a medida fica guardada e volta; medida por salvar trava a troca;
// o colega troca para croqui com o meu rascunho aberto: o rascunho continua na tela
async function trocaParedes(page, valor) {
  await page.click('#ficha-med [data-action="med-editar"]', { timeout: 8000 });
  await page.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  await page.check('#modal input[name="paredes_onde"][value="' + valor + '"]', { timeout: 5000 });
  await page.click('#modal button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('#modal form[data-form="med-comodo"]'), null, { timeout: 15000 });
}
async function C7() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Croqui Sete', pid, { paredes: 'croqui' }, Object.assign({}, COZINHA));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Croqui Sete');
  const semCampos = () => p.evaluate(() => document.querySelectorAll('#ficha-med input[data-item^="i_parede_"], #ficha-med input[data-item^="i_diagonal_"], #med-sec-diagonais').length);
  const aviso = await espera(() => p.evaluate(() => /desenho do Axiordos/.test((document.getElementById('med-sec-paredes') || {}).textContent || '')), 15000);
  ok('C7 croqui: a seção Paredes diz que as medidas estão no desenho, sem campos de parede nem diagonais', aviso && (await semCampos()) === 0, await semCampos());

  await trocaParedes(p, 'ficha');
  const voltou = await esperaValor(p, sel('i_parede_a', 'comp'), '3520');
  ok('C7 dono "Nesta ficha": a parede A volta com a medida 3520', voltou, await p.evaluate(() => { const e = document.getElementById('med-i_parede_a-comp'); return e ? e.value : null; }));

  await trocaParedes(p, 'croqui');
  const saiu = await espera(async () => (await semCampos()) === 0, 15000);
  const guardado = await doc(cid, (d) => d.paredes === 'croqui' && !!d.i_parede_a && d.i_parede_a.comp === 3520);
  ok('C7 volta ao croqui: os campos saem e a medida 3520 continua guardada no servidor', saiu && !!guardado, await semCampos());

  await trocaParedes(p, 'ficha');
  await esperaValor(p, sel('i_parede_b', 'comp'), '2610');
  await p.fill(sel('i_parede_b', 'comp'), 'abc');
  await p.press(sel('i_parede_b', 'comp'), 'Enter');
  await p.evaluate(() => { const e = document.activeElement; if (e && e.blur) e.blur(); });
  const erro = await espera(() => p.evaluate(() => { const e = document.getElementById('med-i_parede_b-comp'); const c = e && e.closest('.med-campo'); return !!c && /Digite em milímetros/.test(c.textContent); }), 8000);
  await p.click('#ficha-med [data-action="med-editar"]');
  await p.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
  const travado = await p.evaluate(() => { const r = document.querySelector('#modal input[name="paredes_onde"][value="croqui"]'); const f = document.querySelector('#modal form[data-form="med-comodo"]'); return !!r && r.disabled && /por salvar/.test(f.textContent); });
  await p.locator('#modal [data-action="close-modal"]').first().click();
  ok('C7 com medida de parede por salvar, a troca de dono fica travada e a janela diz por quê', erro && travado, JSON.stringify({ erro, travado }));

  const b = (await aparelho(USUARIO)).page;
  await abreComodo(b, 'Croqui Sete');
  await trocaParedes(b, 'croqui');
  const viu = await espera(() => p.evaluate(() => /desenho do Axiordos/.test((document.getElementById('med-sec-paredes') || {}).textContent || '')), 20000);
  const continua = await p.evaluate(() => { const e = document.getElementById('med-i_parede_b-comp'); return !!e && e.value === 'abc'; });
  ok('C7 o colega troca para croqui: o meu rascunho continua na tela, com a mensagem do croqui', viu && continua, JSON.stringify({ viu, continua }));
}

// C8: esquema só com quatro paredes: letras A em cima, B à direita, C embaixo, D à esquerda; cantos 1 a 4; diagonais tracejadas
async function C8() {
  const pid = projetoDaVez();
  await semeiaComodo('Esquema Oito', pid, {}, Object.assign({}, COZINHA));
  await semeiaComodo('Outra Oito', pid, { forma: 'outra' }, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
  await semeiaComodo('Croqui Oito', pid, { paredes: 'croqui' }, Object.assign({}, COZINHA));
  const a = await aparelho(USUARIO), p = a.page;
  const esquema = () => p.evaluate(() => {
    const s = document.querySelector('#med-sec-paredes .med-esq-svg');
    if (!s) return null;
    const txt = Array.from(s.querySelectorAll('text')).map((t) => ({ t: t.textContent, x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')) }));
    const L = {}, C = {};
    txt.forEach((t) => {
      if (/^[A-D]$/.test(t.t)) L[t.t] = t.y < 50 ? 'cima' : t.x > 90 ? 'direita' : t.y > 90 ? 'baixo' : t.x < 30 ? 'esquerda' : '?';
      if (/^[1-4]$/.test(t.t)) C[t.t] = (t.x < 60 ? 'esquerda' : 'direita') + ' ' + (t.y < 60 ? 'cima' : 'baixo');
    });
    return {
      role: s.getAttribute('role'), label: s.getAttribute('aria-label') || '', L, C,
      tracejadas: Array.from(s.querySelectorAll('line.med-esq-diag')).filter((l) => getComputedStyle(l).strokeDasharray !== 'none').length,
      altura: Math.round(s.getBoundingClientRect().height),
    };
  });
  await abreComodo(p, 'Esquema Oito');
  const tem = await espera(async () => (await esquema()) !== null, 15000);
  const e = await esquema();
  const lay = await layout(p);
  const letrasOk = !!e && e.L.A === 'cima' && e.L.B === 'direita' && e.L.C === 'baixo' && e.L.D === 'esquerda';
  const cantosOk = !!e && e.C['1'] === 'esquerda cima' && e.C['2'] === 'direita cima' && e.C['3'] === 'direita baixo' && e.C['4'] === 'esquerda baixo';
  ok('C8 quatro paredes: A em cima, B à direita, C embaixo, D à esquerda', tem && letrasOk, JSON.stringify(e));
  ok('C8 quatro paredes: cantos 1 a 4 nos lugares certos, duas diagonais tracejadas, role img com descrição, até 130 px',
    cantosOk && e.tracejadas === 2 && e.role === 'img' && /Esquema do cômodo/.test(e.label) && e.altura <= 130, JSON.stringify(e));
  ok('C8 com o esquema ao lado do texto, sem rolagem lateral em 390 px (folga ' + lay.folga + ' px)', lay.folga === 0 && lay.fora === 0, lay.nomesFora);

  await abreComodo(p, 'Outra Oito');
  const semEsq = await espera(() => p.evaluate(() => { const s = document.getElementById('med-sec-paredes'); return !!s && /Desenhe o contorno num papel/.test(s.textContent) && !s.querySelector('.med-esq-svg'); }), 15000);
  ok('C8 outra forma: sem esquema, com "Desenhe o contorno num papel, fotografe..."', semEsq);

  await abreComodo(p, 'Croqui Oito');
  const croqui = await espera(async () => (await esquema()) !== null && await p.evaluate(() => /desenho do Axiordos/.test(document.getElementById('med-sec-paredes').textContent)), 15000);
  ok('C8 croqui de quatro paredes: o esquema continua, com a mensagem do desenho do Axiordos', croqui);
}

// C10: capturas da ficha inteira com MEDICAO_CAPTURAS=pasta: 390 claro, 390 escuro e 1280 claro, escala 2, com duas fotos
function pngCor(cor) {
  const bloco = (tipo, dados) => {
    const t = Buffer.from(tipo, 'ascii');
    const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, dados])) >>> 0, 0);
    return Buffer.concat([tam, t, dados, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr),
    bloco('IDAT', zlib.deflateSync(Buffer.from([0, cor[0], cor[1], cor[2]]))), bloco('IEND', Buffer.alloc(0))]);
}
async function C10() {
  const dir = process.env.MEDICAO_CAPTURAS;
  if (!dir) { console.log('C10 sem MEDICAO_CAPTURAS: nenhuma captura tirada'); return; }
  fs.mkdirSync(dir, { recursive: true });
  const pid = projetoDaVez();
  await semeiaComodo('Captura Dez', pid, {}, itensTodos());
  const jogos = [['ficha-390-claro.png', 390, 'light'], ['ficha-390-escuro.png', 390, 'dark'], ['ficha-1280-claro.png', 1280, 'light']];
  for (let n = 0; n < jogos.length; n++) {
    const [nome, largura, tema] = jogos[n];
    const a = await aparelho(USUARIO, { largura, tema, escala: 2 }), p = a.page;
    await abreComodo(p, 'Captura Dez');
    await esperaCampo(p, sel('i_janel001', 'dist'));
    if (n === 0) {
      // as fotos entram uma vez; os outros aparelhos as recebem do servidor
      await p.click('#ficha-med [data-action="med-foto-add"]');
      await p.setInputFiles('#med-add', [{ name: 'vista.png', mimeType: 'image/png', buffer: pngCor([40, 90, 160]) }, { name: 'parede.png', mimeType: 'image/png', buffer: pngCor([200, 120, 60]) }]);
    }
    const fotos = await espera(() => p.evaluate(() => document.querySelectorAll('#med-sec-fotos .med-foto-cartao').length >= 2), 30000);
    ok('C10 ' + nome + ': duas fotos na ficha antes da captura', fotos);
    await capturaFicha(p, path.join(dir, nome));
    ok('C10 captura gravada: ' + nome, fs.existsSync(path.join(dir, nome)) && fs.statSync(path.join(dir, nome)).size > 5000);
  }
}

// C11: a meta de altura do M3 continua valendo com o esquema: com a seção Paredes no topo, as três primeiras paredes inteiras cabem
async function C11() {
  const pid = projetoDaVez();
  await semeiaComodo('Meta Onze', pid, {}, Object.assign({}, COZINHA));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Meta Onze');
  await esperaCampo(p, sel('i_parede_c', 'comp'));
  const fundos = await p.evaluate(() => {
    const pn = document.querySelector('#ficha-med .panel'), sec = document.getElementById('med-sec-paredes');
    pn.scrollTop += sec.getBoundingClientRect().top - pn.getBoundingClientRect().top;
    const topo = pn.getBoundingClientRect().top;
    return Array.from(document.querySelectorAll('#ficha-med .med-parede')).slice(0, 3).map((x) => Math.round(x.getBoundingClientRect().bottom - topo));
  });
  const barra = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#ficha-med .panel')).paddingBottom) || 0);
  ok('C11 com o esquema: as três primeiras paredes inteiras cabem em 390x844, menos a barra fixa (' + barra + ' px)', fundos.length === 3 && fundos.every((b) => b <= 844 - barra), JSON.stringify({ fundos, barra }));
}

// ---------- correções 1 do M4, Parte A (contrato correcoes1-m4.md): testes de A1, A5 a A9 (escritos antes do código) ----------
// A1: com duas diagonais que não fecham (4400 e 4348), o "fora de esquadro" não aparece; com 4410 e 4348 aparece
async function A1() {
  const pid = projetoDaVez();
  await semeiaComodo('Esquadro Um', pid, {}, Object.assign({}, COZINHA, {
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4400 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 } }));
  await semeiaComodo('Esquadro Dois', pid, {}, Object.assign({}, COZINHA, {
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 } }));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Esquadro Um');
  await esperaCampo(p, sel('i_diagonal_2_4', 'comp'));
  await espera(() => p.evaluate(() => /foi anotada 4348/.test(document.getElementById('med-contas').textContent)), 15000);
  const t1 = await contasTexto(p);
  ok('A1 com 4400 e 4348: o aviso da diagonal aparece e o bloco NÃO tem "fora de esquadro"', /foi anotada 4348/.test(t1) && !/fora de esquadro/.test(t1), t1);
  await abreComodo(p, 'Esquadro Dois');
  const t2ok = await espera(async () => /fora de esquadro/.test(await contasTexto(p)), 15000);
  const t2 = await contasTexto(p);
  ok('A1 com 4410 e 4348: o bloco tem "fora de esquadro"', t2ok, t2);
}

// A5: o conflito compara com o último valor que DIFERE do atual. Largura 1200 semeada; outro celular grava 1250 e depois 1300;
// a tela tem de mostrar "ficou 1300 mm" (revisão nova) antes de eu digitar 1250. Assim antes = [1200, 1250] e o servidor fica com 1250.
async function A5() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Conflito Cinco', pid, {}, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 2100 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Conflito Cinco');
  await esperaCampo(p, sel('i_janel001', 'largura'));
  await escreveSemVer(cid, 'i_janel001', { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1250, resto: 1470, altura: 2100 });
  await escreveSemVer(cid, 'i_janel001', { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1300, resto: 1470, altura: 2100 });
  const viu1300 = await espera(async () => /ficou 1300 mm/.test(await contasTexto(p)), 15000);
  ok('A5 a tela mostra "ficou 1300 mm" antes de eu digitar (a digitação sai com a revisão nova)', viu1300, await contasTexto(p));
  await digita(p, sel('i_janel001', 'largura'), '1250');
  const chegou = await espera(async () => /ficou 1250 mm, e outro celular tinha anotado 1200 mm/.test(await contasTexto(p)), 15000);
  ok('A5 digitei 1250 depois de outro celular gravar 1250: "ficou 1250 mm, e outro celular tinha anotado 1200 mm"', chegou, await contasTexto(p));
}

// A6: parede apagada por outro celular com a medida ainda guardada: "ficou vazio", nunca "foi mantida" nem "Remover"
async function A6() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Apagado Seis', pid, {}, Object.assign({}, COZINHA));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Apagado Seis');
  await esperaCampo(p, sel('i_parede_a', 'comp'));
  await escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: null, apagado: true });
  const vazio = await espera(async () => /ficou vazio/.test(await contasTexto(p)), 15000);
  const txt = await contasTexto(p);
  ok('A6 parede A apagada com 3520 guardado: o bloco tem "ficou vazio" e não tem "foi mantida"', vazio && !/foi mantida/.test(txt), txt);
  await digita(p, sel('i_parede_a', 'comp'), '3520');
  const removeu = await espera(async () => /outra pessoa removeu, mas a medida foi mantida/.test(await contasTexto(p)), 15000);
  const txt2 = await contasTexto(p);
  const botoes = await p.evaluate(() => ['manter', 'remover'].every((a) => !!document.querySelector('#med-contas [data-action="med-resolve"][data-acao="' + a + '"][data-campo="apagado"]')));
  ok('A6 digitei 3520: aparece "outra pessoa removeu, mas a medida foi mantida" com os botões Manter e Remover', removeu && botoes, txt2);
}

// A7: croqui com alturas 2602 e 2595 mostra a altura mínima; com uma parede acabada, sem nada a dizer, mostra a frase nova
async function A7() {
  const pid = projetoDaVez();
  await semeiaComodo('Croqui Alturas', pid, { paredes: 'croqui' }, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_altu0001: { t: 'altura', comp: 2602 }, i_altu0002: { t: 'altura', comp: 2595 } });
  await semeiaComodo('Uma Parede Sete', pid, { forma: 'outra' }, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Croqui Alturas');
  const alt = await espera(async () => /Altura mínima: 2595 mm\./.test(await contasTexto(p)), 15000);
  ok('A7 croqui com 2602 e 2595: "Altura mínima: 2595 mm."', alt, await contasTexto(p));
  await abreComodo(p, 'Uma Parede Sete');
  const frase = await espera(async () => /Nenhum aviso com as medidas anotadas até agora\./.test(await contasTexto(p)), 15000);
  ok('A7 uma parede, nada a conferir: "Nenhum aviso com as medidas anotadas até agora."', frase, await contasTexto(p));
}

// A8: o rascunho de B some sozinho quando sai do croqui; o 2610 vai ao servidor e os campos de parede saem
async function A8() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Rascunho Oito', pid, { paredes: 'croqui' }, Object.assign({}, COZINHA));
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Rascunho Oito');
  await trocaParedes(p, 'ficha');
  await esperaValor(p, sel('i_parede_b', 'comp'), '2610');
  await p.fill(sel('i_parede_b', 'comp'), 'abc');
  await p.press(sel('i_parede_b', 'comp'), 'Enter');
  await p.evaluate(() => { const e = document.activeElement; if (e && e.blur) e.blur(); });
  await espera(() => p.evaluate(() => { const e = document.getElementById('med-i_parede_b-comp'); const c = e && e.closest('.med-campo'); return !!c && /Digite em milímetros/.test(c.textContent); }), 8000);
  const b = (await aparelho(USUARIO)).page;
  await abreComodo(b, 'Rascunho Oito');
  await trocaParedes(b, 'croqui');
  await espera(() => p.evaluate(() => /desenho do Axiordos/.test((document.getElementById('med-sec-paredes') || {}).textContent || '')), 20000);
  await p.fill(sel('i_parede_b', 'comp'), '2610');
  await p.press(sel('i_parede_b', 'comp'), 'Enter');
  await p.evaluate(() => { const e = document.activeElement; if (e && e.blur) e.blur(); });
  const saiu = await espera(() => p.evaluate(() => document.querySelectorAll('#ficha-med input[data-item^="i_parede_"]').length === 0), 15000);
  const guardado = await doc(cid, (d) => !!d.i_parede_b && d.i_parede_b.comp === 2610);
  ok('A8 depois do rascunho resolvido: os campos de parede saem da tela e i_parede_b.comp é 2610 no servidor', saiu && !!guardado, JSON.stringify({ saiu, guardado: !!guardado }));
}

// A9: conflito de diagonal num cômodo que não é de quatro paredes não mostra "Diagonal 1-3"; a parede A serve de controle
async function A9() {
  const pid = projetoDaVez();
  const cid = await semeiaComodo('Forma Nove', pid, { forma: 'outra' }, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 } });
  const a = await aparelho(USUARIO), p = a.page;
  await abreComodo(p, 'Forma Nove');
  await esperaCampo(p, sel('i_parede_a', 'comp'));
  await escreveSemVer(cid, 'i_diagonal_1_3', { t: 'diagonal', de: 1, ate: 3, comp: 4400 });
  await escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3500 });
  const controle = await espera(async () => /Parede A: ficou/.test(await contasTexto(p)), 15000);
  const txt = await contasTexto(p);
  ok('A9 controle: o conflito da parede A aparece no bloco', controle, txt);
  ok('A9 cômodo que não é de quatro paredes: o bloco não tem "Diagonal 1-3"', controle && !/Diagonal 1-3/.test(txt), txt);
}

(async () => {
  try {
    await sobeNuvem();
    await bloco('C3 diagonal trocada: aviso na hora, foco no campo seguinte; corrigir: some', C3);
    await bloco('C4 janela: 1470 fecha, 1740 avisa no cartão, no bloco e no topo; o topo rola até o bloco', C4);
    await bloco('C5 vão mínimo, altura mínima, sem medidas e croqui sem altura', C5);
    await bloco('C6 aviso com o campo seguinte em foco: o mesmo nó antes e depois', C6);
    await bloco('conflito o valor do outro celular; digitar o meu faz o aviso sumir', conflito);
    await bloco('X1 texto de item com <b> sai como texto', textoComB);
    await bloco('C9 tolerância 10 na configuração some o aviso sem reabrir a ficha', C9);
    await bloco('C7 croqui: campos saem e a medida volta; medida por salvar trava a troca; o colega troca com meu rascunho aberto', C7);
    await bloco('C8 esquema: quatro paredes, outra forma e croqui de quatro paredes', C8);
    await bloco('C10 capturas da ficha inteira (MEDICAO_CAPTURAS): 390 claro e escuro, 1280 claro', C10);
    await bloco('C11 meta de altura das três primeiras paredes com o esquema', C11);
    await bloco('A1 duas diagonais que não fecham: "fora de esquadro" só com 4410', A1);
    await bloco('A5 conflito compara com o último valor que difere do atual', A5);
    await bloco('A6 parede apagada com medida: "ficou vazio", nunca "foi mantida"', A6);
    await bloco('A7 altura mínima no croqui e a frase de nenhum aviso', A7);
    await bloco('A8 rascunho resolvido no croqui: campos saem e 2610 vai ao servidor', A8);
    await bloco('A9 conflito de diagonal fora de quatro paredes não mostra Diagonal 1-3', A9);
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
