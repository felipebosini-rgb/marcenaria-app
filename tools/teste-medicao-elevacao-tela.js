// Testes de tela das "Paredes de frente" da ficha de medição (contrato F1c, sobre o F1b). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23460 a 23499, repassador 23500 a 23539. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-elevacao-tela.js   (SO=E1,E2 roda só esses blocos; E12 repete E1, E2 e E5 em 375 x 667)
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require('./apoio-medicao-tela.js');

const ESPERA = 15000;
const TOL = 2; // px: tolerância da posição do círculo na tela (E1 e E4)

// ----- dados -----
// quatro paredes (A 3520, B 2610, C 3520, D 2600) e altura 2600; `extra` entra por cima
const base = (extra) => Object.assign({
  i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
  i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
  i_parede_c: { t: 'parede', rot: 'C', comp: 3520 },
  i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
  i_altu0001: { t: 'altura', comp: 2600 },
}, extra || {});
const semAltura = () => { const x = base(); delete x.i_altu0001; return x; };

// ----- aparelho e leituras da tela -----
// aparelho com a tela pedida (402 x 714 por padrão; o último bloco usa 375 x 667)
async function aparelhoTela(larg, alt) {
  const l = larg || 402, h = alt || 714;
  const ana = await A.aparelho(A.USUARIO, { largura: l });
  await ana.page.setViewportSize({ width: l, height: h });
  return ana;
}
const semErro = (ana, nome) => A.ok(nome + ': sem erro de página', ana.erros.length === 0, ana.erros.join(' | '));
// moldura da parede de frente (o retângulo que mede a largura da parede na tela)
const molduraDe = (page) => page.evaluate(() => {
  const r = document.querySelector('#med-frente-svg rect.med-f-parede');
  if (!r) return null;
  const b = r.getBoundingClientRect();
  return { left: b.left, right: b.right, width: b.width };
});
// centro, na tela, do círculo de um ponto (null se o item não está no desenho)
const centroCirculo = (page, id) => page.evaluate((i) => {
  const c = document.querySelector('#med-frente-svg g[data-frente-item="' + i + '"] circle');
  if (!c) return null;
  const b = c.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}, id);
// centro, na tela, do grupo de um item (vão, ponto ou obstáculo)
const centroItem = (page, id) => page.evaluate((i) => {
  const g = document.querySelector('#med-frente-svg g[data-frente-item="' + i + '"]');
  if (!g) return null;
  const b = g.getBoundingClientRect();
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
}, id);
// posição na tela de um ponto a `mm` do canto esquerdo de uma parede de `comp` mm
const xDeMm = (m, mm, comp) => m.left + (mm / comp) * m.width;
const esperaCirculoX = (page, id, mm, comp) => A.espera(async () => {
  const m = await molduraDe(page), c = await centroCirculo(page, id);
  return !!m && !!c && Math.abs(c.x - xDeMm(m, mm, comp)) <= TOL;
}, ESPERA);
const cartaoAberto = (page) => page.evaluate(() => !!document.getElementById('med-frente-cartao'));
const textoFrente = (page) => page.evaluate(() => { const e = document.getElementById('med-frente'); return e ? e.textContent : ''; });
const abas = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#med-frente .med-aba')).map((b) => b.textContent.trim()));
const abaAtiva = (page) => page.evaluate(() => { const b = document.querySelector('#med-frente .med-aba[aria-pressed="true"]'); return b ? b.dataset.letra : null; });
// toque no item do desenho, como o dedo faz (rola o desenho para a vista antes)
async function tocaItem(page, id) {
  await page.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const c = await centroItem(page, id);
  if (!c) return false;
  await page.touchscreen.tap(c.x, c.y);
  return true;
}
// Remover: dois toques no cartão deste item
async function removeItem(page, id) {
  const b = page.locator('#ficha-med [data-action="med-remover"][data-item="' + id + '"]');
  await b.click({ timeout: 8000 });
  await b.click({ timeout: 8000 });
}
// digita e sai com a tecla (Enter grava no campo; Tab sai do campo)
async function digita(page, sel, valor, tecla) {
  await page.fill(sel, valor);
  await page.press(sel, tecla || 'Enter');
}

// ----- E1: lugar e siglas -----
const E1 = (tag, larg, alt) => async () => {
  const nome = 'E1 Agua' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100 },
    i_agua0003: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 900, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  await A.abreComodo(ana.page, nome);
  await ana.page.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const m = await molduraDe(ana.page);
  const c1 = await centroCirculo(ana.page, 'i_agua0001');
  const tres = await ana.page.locator('#med-frente-svg circle.med-f-ponto').count();
  A.ok('E1' + tag + ' três círculos de água fria', tres === 3, tres);
  A.ok('E1' + tag + ' centro do primeiro a 600/3520 da largura da parede (tolerância 2 px)', !!m && !!c1 && Math.abs(c1.x - xDeMm(m, 600, 3520)) <= TOL, JSON.stringify({ m, c1, esperado: m ? xDeMm(m, 600, 3520) : null }));
  const siglas = await ana.page.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg [data-frente-sigla]')).map((t) => {
    const b = t.getBoundingClientRect();
    return { id: t.dataset.frenteSigla, texto: t.textContent.trim(), l: b.left, r: b.right, t: b.top, b: b.bottom, vis: b.width > 0 && b.height > 0 };
  }));
  const porId = {};
  siglas.forEach((s) => { porId[s.id] = s; });
  const certas = [['i_agua0001', 'AF1'], ['i_agua0002', 'AF2'], ['i_agua0003', 'AF3']].every(([id, t]) => porId[id] && porId[id].texto === t && porId[id].vis);
  A.ok('E1' + tag + ' siglas AF1, AF2 e AF3 visíveis', certas, JSON.stringify(siglas));
  const sobrepoe = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  let pares = 0;
  for (let i = 0; i < siglas.length; i++) for (let j = i + 1; j < siglas.length; j++) if (sobrepoe(siglas[i], siglas[j])) pares++;
  A.ok('E1' + tag + ' retângulos das três siglas não se sobrepõem', siglas.length === 3 && pares === 0, pares);
  const riscos = await ana.page.locator('#med-frente-svg .med-f-risco').count();
  A.ok('E1' + tag + ' três riscos', riscos === 3, riscos);
  semErro(ana, 'E1' + tag);
};

// ----- E2: abas e cantos -----
const E2 = (tag, larg, alt) => async () => {
  const pid = A.projetoDaVez();
  const quatro = 'E2 Quatro' + tag, outra = 'E2 Outra' + tag, croqui = 'E2 Croqui' + tag, vazia = 'E2 Sem parede' + tag;
  await A.semeiaComodo(quatro, pid, {}, base());
  await A.semeiaComodo(outra, pid, { forma: 'outra' }, {
    i_parede_a: { t: 'parede', rot: 'A', comp: 3520 },
    i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
    i_parede_c: { t: 'parede', rot: 'C', comp: 3520 },
    i_tomad001: { t: 'ponto', tipo: 'tomada', parede: 'F', dist: 500, altura: 300 },
  });
  await A.semeiaComodo(croqui, pid, { forma: 'outra', paredes: 'croqui' }, {});
  await A.semeiaComodo(vazia, pid, { forma: 'outra' }, {});
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;

  // quatro paredes: abas, cantos da A e os cantos da D depois do toque
  await A.abreComodo(p, quatro);
  await p.waitForSelector('#med-frente .med-aba', { timeout: ESPERA });
  const ab = await abas(p);
  A.ok('E2' + tag + ' quatro paredes: abas A, B, C e D', JSON.stringify(ab) === '["A","B","C","D"]', JSON.stringify(ab));
  const tA = await textoFrente(p);
  A.ok('E2' + tag + ' parede A: "À esquerda: canto 1, parede D. À direita: canto 2, parede B."', tA.indexOf('À esquerda: canto 1, parede D. À direita: canto 2, parede B.') >= 0, tA.slice(0, 300));
  await p.tap('#med-frente .med-aba[data-letra="D"]');
  const viuD = await A.espera(async () => { const x = await textoFrente(p); return x.indexOf('canto 4, parede C') >= 0 && x.indexOf('canto 1, parede A') >= 0; }, ESPERA);
  A.ok('E2' + tag + ' toque em D: "canto 4, parede C" e "canto 1, parede A"', viuD, (await textoFrente(p)).slice(0, 300));
  semErro(ana, 'E2' + tag + ' quatro');

  // outra forma com A, B, C e um ponto na F: abas A, B, C, F; em nenhuma há "À esquerda" nem esquema
  await A.abreComodo(p, outra);
  await A.espera(async () => (await abas(p)).length > 0, ESPERA);
  const abO = await abas(p);
  A.ok('E2' + tag + ' outra forma com A, B, C e ponto na F: abas A, B, C, F', JSON.stringify(abO) === '["A","B","C","F"]', JSON.stringify(abO));
  const ruins = [];
  for (const l of ['A', 'B', 'C', 'F']) {
    await p.tap('#med-frente .med-aba[data-letra="' + l + '"]');
    await A.espera(async () => (await abaAtiva(p)) === l, ESPERA);
    const x = await textoFrente(p);
    const mini = await p.locator('#med-frente .med-mini-svg').count();
    if (x.indexOf('À esquerda') >= 0 || mini > 0) ruins.push(l);
  }
  A.ok('E2' + tag + ' outra forma: em nenhuma aba há "À esquerda" nem .med-mini-svg', ruins.length === 0, ruins.join(','));

  // croqui de outra forma: A a H
  await A.abreComodo(p, croqui);
  await A.espera(async () => (await abas(p)).length > 0, ESPERA);
  const abC = await abas(p);
  A.ok('E2' + tag + ' croqui de outra forma: abas A a H', JSON.stringify(abC) === JSON.stringify(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']), JSON.stringify(abC));

  // outra forma sem parede
  await A.abreComodo(p, vazia);
  const tv = await A.espera(async () => (await textoFrente(p)).indexOf('Acrescente uma parede para ver o desenho.') >= 0, ESPERA);
  A.ok('E2' + tag + ' outra forma sem parede: "Acrescente uma parede para ver o desenho."', tv, (await textoFrente(p)).slice(0, 200));
  semErro(ana, 'E2' + tag);
};

// ----- E3: itens incompletos -----
const E3 = (tag, larg, alt) => async () => {
  const nome = 'E3 Faltas' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 100, altura: 1100, peitoril: 1000 },
    i_janel002: { t: 'vao', tipo: 'janela', parede: 'B', dist: 100, largura: 800, altura: 1100 },
    i_porta001: { t: 'vao', tipo: 'porta', parede: 'C', dist: 100, largura: 800 },
    i_viga0001: { t: 'obstaculo', desc: 'Viga', parede: 'D', dist: 100, largura: 200, altura: 300 },
    i_pont0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 2000 },
    i_pont0002: { t: 'ponto', tipo: 'tomada', parede: 'D', altura: 300 },
    i_janel003: { t: 'vao', tipo: 'janela', parede: 'B', resto: 1000, largura: 800 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const desenhados = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg g[data-frente-item]')).map((g) => g.dataset.frenteItem));
  console.log('   E3 evidência: itens desenhados no SVG: ' + JSON.stringify(desenhados) + '; sem medida: ' + JSON.stringify(await p.evaluate(() => { const e = document.querySelector('#med-frente .med-frente-sem'); return e ? e.textContent : null; })));
  const casos = [
    ['i_janel001', 'largura?'], ['i_janel002', 'peitoril?'], ['i_porta001', 'altura?'],
    ['i_viga0001', 'altura do piso?'], ['i_pont0001', 'altura?'], ['i_pont0002', 'distância?'],
  ];
  for (const [id, texto] of casos) {
    const r = await p.evaluate((i) => {
      const s = document.querySelector('[data-frente-sigla="' + i + '"]');
      const g = document.querySelector('#med-frente-svg g[data-frente-item="' + i + '"]');
      return { sigla: s ? s.textContent.trim() : null, falta: g ? g.querySelectorAll('.falta').length : 0 };
    }, id);
    A.ok('E3' + tag + ' ' + id + ': sigla traz "' + texto + '" e o item tem .falta', !!r.sigla && r.sigla.indexOf(texto) >= 0 && r.falta > 0, JSON.stringify(r));
  }
  const sem = await p.evaluate(() => { const e = document.querySelector('#med-frente .med-frente-sem'); return e ? e.textContent : ''; });
  const noDesenho = await p.locator('#med-frente-svg g[data-frente-item="i_janel003"]').count();
  A.ok('E3' + tag + ' vão só com resto e largura: em "Sem medida: ..." e fora do SVG', sem.indexOf('Sem medida:') >= 0 && /Janela/.test(sem) && noDesenho === 0, JSON.stringify({ sem, noDesenho }));
  semErro(ana, 'E3' + tag);
};

// ----- E4: atualização sem reabrir o cômodo -----
const E4 = (tag, larg, alt) => async () => {
  const nome = 'E4 Atualiza' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'B', dist: 300, largura: 800, altura: 1000, peitoril: 900 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await p.evaluate(() => { window.__f1c = 1; });
  // Ana digita 1000 na distância (lista) e sai do campo: o círculo anda, sem reabrir o cômodo
  await digita(p, '#med-i_agua0001-dist', '1000', 'Tab');
  const andou = await esperaCirculoX(p, 'i_agua0001', 1000, 3520);
  const gravou = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.dist === 1000);
  const marca = await p.evaluate(() => window.__f1c === 1);
  A.ok('E4' + tag + ' digitar 1000 e sair: o círculo vai a 1000 sem reabrir o cômodo', andou && !!gravou && marca, JSON.stringify({ andou, gravou: !!gravou, marca }));
  // outro aparelho (Beto) grava 1500 sem ver a última revisão: em até 15 s o círculo vai para 1500
  await A.escreveSemVer(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1500, altura: 1100 }, A.M.cookieBeto);
  const chegou = await esperaCirculoX(p, 'i_agua0001', 1500, 3520);
  A.ok('E4' + tag + ' Beto grava 1500: o círculo vai a 1500 em até 15 s', chegou, JSON.stringify(await centroCirculo(p, 'i_agua0001')));
  // com o foco num campo de outro item e um texto não gravado, a gravação do Beto não tira o foco nem o texto
  await p.fill('#med-i_janel001-altura', 'abc');
  await A.escreveSemVer(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1200, altura: 1100 }, A.M.cookieBeto);
  const moveu = await esperaCirculoX(p, 'i_agua0001', 1200, 3520);
  const foco = await p.evaluate(() => ({ id: document.activeElement ? document.activeElement.id : '', valor: (document.getElementById('med-i_janel001-altura') || {}).value }));
  A.ok('E4' + tag + ' com campo em foco e texto não gravado, a gravação do Beto não tira o foco nem o texto', moveu && foco.id === 'med-i_janel001-altura' && foco.valor === 'abc', JSON.stringify({ moveu, foco }));
  semErro(ana, 'E4' + tag);
};

// ----- E5: cartão pelo desenho -----
const E5 = (tag, larg, alt) => async () => {
  const nome = 'E5 Cartao' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 2000, altura: 1100 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 300, largura: 1200, altura: 1100, peitoril: 1000 },
    i_tomad001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  const abriu = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-dist')), ESPERA);
  const dentro = await p.evaluate(() => {
    const c = document.getElementById('med-frente-cartao'), s = document.getElementById('med-frente-svg');
    return !!c && !!s && c.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1;
  });
  const unico = await p.evaluate(() => document.querySelectorAll('#med-i_agua0001-dist').length);
  const lista = await p.evaluate(() => { const f = document.getElementById('ficha-med'); return !!f && f.textContent.indexOf('Água fria 1: aberto no desenho da parede A.') >= 0; });
  A.ok('E5' + tag + ' toque no círculo abre o cartão embaixo do desenho; um só #med-<id>-dist; a lista diz "aberto no desenho da parede A."', abriu && dentro && unico === 1 && lista, JSON.stringify({ abriu, dentro, unico, lista }));
  // mudar a altura no cartão grava no servidor e move o círculo
  const yAntes = (await centroCirculo(p, 'i_agua0001')).y;
  await digita(p, '#med-i_agua0001-altura', '1800', 'Enter');
  const gravou = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.altura === 1800);
  const subiu = await A.espera(async () => { const c = await centroCirculo(p, 'i_agua0001'); return !!c && c.y < yAntes - 5; }, ESPERA);
  A.ok('E5' + tag + ' mudar a altura no cartão grava e move o círculo', !!gravou && subiu, JSON.stringify({ gravou: !!gravou, yAntes, subiu }));
  // "Fechar e voltar para a lista" devolve o cartão à lista
  await p.tap('[data-action="med-frente-fechar"]');
  const fechou = await A.espera(async () => !(await cartaoAberto(p)), ESPERA);
  const naLista = await p.evaluate(() => ({ campo: document.querySelectorAll('#med-i_agua0001-dist').length, aviso: document.querySelectorAll('.med-no-desenho').length }));
  A.ok('E5' + tag + ' Fechar e voltar para a lista: o cartão volta à lista', fechou && naLista.campo === 1 && naLista.aviso === 0, JSON.stringify({ fechou, naLista }));
  // tomada sobre a janela: abre a tomada, não a janela
  await tocaItem(p, 'i_tomad001');
  const tomada = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_tomad001-dist')), ESPERA);
  const janela = await p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_janel001-largura'));
  A.ok('E5' + tag + ' tomada sobre a janela: abre a tomada, não a janela', tomada && !janela, JSON.stringify({ tomada, janela }));
  semErro(ana, 'E5' + tag);
};

// ----- E6: Remover -----
const E6 = (tag, larg, alt) => async () => {
  const nome = 'E6 Remover' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-dist')), ESPERA);
  await removeItem(p, 'i_agua0001');
  const sumiu = await A.espera(async () => !(await cartaoAberto(p)) && !(await centroItem(p, 'i_agua0001')), ESPERA);
  const naLista = await p.evaluate(() => document.querySelectorAll('#med-i_agua0001-dist').length);
  const apagado = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.apagado === true);
  A.ok('E6' + tag + ' Remover com o cartão no desenho: some o cartão, o círculo e a linha da lista; servidor com apagado', sumiu && naLista === 0 && !!apagado, JSON.stringify({ sumiu, naLista, apagado: !!apagado }));
  // Beto remove o item com o cartão aberto na tela de Ana: o cartão some, sem erro de página
  await tocaItem(p, 'i_agua0002');
  await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0002-dist')), ESPERA);
  // Beto remove com a revisão que o servidor tem agora (uma remoção normal, não uma escrita sem versão)
  const antesBeto = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const revBeto = antesBeto && antesBeto.i_agua0002 ? (antesBeto.i_agua0002.rev || 0) : 0;
  const remBeto = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100, apagado: true, revVista: revBeto } } }, { cookie: A.M.cookieBeto, 'x-op': A.chaveOp() });
  if (remBeto.s !== 200) throw new Error('remoção do Beto recusada: ' + remBeto.s + ' ' + JSON.stringify(remBeto.j).slice(0, 300));
  const apagadoBeto = await A.doc(cid, (x) => !!x.i_agua0002 && x.i_agua0002.apagado === true);
  const someBeto = await A.espera(async () => !(await cartaoAberto(p)), ESPERA);
  const sobra = await p.evaluate(() => ({ cartao: !!document.getElementById('med-frente-cartao'), noDesenho: document.querySelectorAll('#med-frente-svg g[data-frente-item="i_agua0002"]').length }));
  const docBeto = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  console.log('   E6 evidência: i_agua0002 no servidor depois do Beto: ' + JSON.stringify(docBeto && docBeto.i_agua0002 ? { apagado: docBeto.i_agua0002.apagado, dist: docBeto.i_agua0002.dist, rev: docBeto.i_agua0002.rev } : null));
  A.ok('E6' + tag + ' Beto remove com o cartão aberto em Ana: servidor com apagado, o cartão some e o desenho perde o item', !!apagadoBeto && someBeto && sobra.noDesenho === 0, JSON.stringify({ apagadoBeto: !!apagadoBeto, someBeto, sobra }));
  semErro(ana, 'E6' + tag);
};

// ----- E7: mudar de parede -----
const E7 = (tag, larg, alt) => async () => {
  const nome = 'E7 Parede' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  const abriu = await A.espera(() => cartaoAberto(p), ESPERA);
  await p.selectOption('#med-i_agua0001-parede', 'B');
  const passou = await A.espera(async () => (await abaAtiva(p)) === 'B' && (await cartaoAberto(p)), ESPERA);
  A.ok('E7' + tag + ' trocar de A para B: a aba passa para B com o cartão ainda aberto', abriu && passou, JSON.stringify({ abriu, passou, aba: await abaAtiva(p) }));
  await p.selectOption('#med-i_agua0001-parede', { label: 'Não informada' });
  const fechou = await A.espera(async () => !(await cartaoAberto(p)), ESPERA);
  const aviso = await A.espera(async () => (await textoFrente(p)).indexOf('1 ponto sem parede: veja em Pontos.') >= 0, ESPERA);
  A.ok('E7' + tag + ' "Não informada": cartão fecha e a frase "1 ponto sem parede: veja em Pontos." aparece', fechou && aviso, JSON.stringify({ fechou, aviso }));
  semErro(ana, 'E7' + tag);
};

// ----- E8: rascunho com valor inválido -----
const E8 = (tag, larg, alt) => async () => {
  const nome = 'E8 Rascunho' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await A.espera(() => cartaoAberto(p), ESPERA);
  await p.fill('#med-i_agua0001-dist', 'abc');
  await p.tap('[data-action="med-frente-fechar"]');
  const fechou = await A.espera(async () => !(await cartaoAberto(p)), 5000);
  // evidência, sem mudar o critério: se o primeiro toque não fechou, um segundo mostra se o botão responde depois do erro
  let segundoToque = null;
  if (!fechou) {
    await p.tap('[data-action="med-frente-fechar"]').catch(() => {});
    segundoToque = await A.espera(async () => !(await cartaoAberto(p)), 5000);
  }
  const campo = await p.evaluate(() => {
    const c = document.getElementById('med-i_agua0001-dist');
    const cc = c && c.closest('.med-campo');
    const e = cc && cc.querySelector('.med-erro');
    return { valor: c ? c.value : null, erro: e ? e.textContent.trim() : '' };
  });
  const enviado = A.M.ctl.ops.some((s) => { try { const o = JSON.parse(s); return !!o.data && !!o.data.i_agua0001 && o.data.i_agua0001.dist === 'abc'; } catch (e) { return false; } });
  const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const noServidor = d && d.i_agua0001 ? d.i_agua0001.dist : null;
  A.ok('E8' + tag + ' "abc" no rascunho: a lista mostra abc com a mensagem de erro, e nada foi mandado ao servidor', fechou && campo.valor === 'abc' && campo.erro.length > 0 && !enviado && noServidor === 600, JSON.stringify({ fechou, segundoToque, campo, enviado, noServidor }));
  semErro(ana, 'E8' + tag);
};

// ----- E9: faltas do cômodo e ponto fora da parede -----
const E9 = (tag, larg, alt) => async () => {
  const pid = A.projetoDaVez();
  const semMed = 'E9 Sem medida' + tag, semAlt = 'E9 Sem altura' + tag, croqui = 'E9 Croqui' + tag, fora = 'E9 Fora' + tag;
  await A.semeiaComodo(semMed, pid, {}, base({ i_parede_a: { t: 'parede', rot: 'A' } }));
  await A.semeiaComodo(semAlt, pid, {}, semAltura());
  await A.semeiaComodo(croqui, pid, { paredes: 'croqui' }, base());
  await A.semeiaComodo(fora, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;

  await A.abreComodo(p, semMed);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const t1 = await textoFrente(p);
  A.ok('E9' + tag + ' parede sem medida: "Parede A ainda sem medida: o desenho mostra só o que foi marcado."', t1.indexOf('Parede A ainda sem medida: o desenho mostra só o que foi marcado.') >= 0, t1.slice(0, 300));

  await A.abreComodo(p, semAlt);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const t2 = await textoFrente(p);
  A.ok('E9' + tag + ' sem altura: "Altura ainda não medida."', t2.indexOf('Altura ainda não medida.') >= 0, t2.slice(0, 300));

  await A.abreComodo(p, croqui);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const t3 = await textoFrente(p);
  A.ok('E9' + tag + ' croqui: a frase do croqui, sem "ainda sem medida" e sem "3520 mm" mesmo com a medida guardada', t3.indexOf('As medidas desta parede estão no desenho do Axiordos.') >= 0 && t3.indexOf('ainda sem medida') < 0 && t3.indexOf('3520 mm') < 0, t3.slice(0, 300));

  await A.abreComodo(p, fora);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const sig = await p.evaluate(() => { const s = document.querySelector('[data-frente-sigla="i_agua0001"]'); return s ? s.textContent.trim() : null; });
  const m = await molduraDe(p);
  const c = await centroCirculo(p, 'i_agua0001');
  const naBorda = !!m && !!c && Math.abs(c.x - m.right) <= 3;
  A.ok('E9' + tag + ' ponto a 3600 numa parede de 3520: sigla "AF1 passa da parede?" e círculo na borda direita', !!sig && sig.indexOf('AF1') >= 0 && sig.indexOf('passa da parede?') >= 0 && naBorda, JSON.stringify({ sig, naBorda, dir: m ? m.right : null, cx: c ? c.x : null }));
  const contas = await A.contasTexto(p);
  const aviso = await A.cartaoDe(p, 'i_agua0001');
  A.ok('E9' + tag + ' o ponto que passa da parede não ganha aviso na conferência', contas.indexOf('passa') < 0 && aviso === '', JSON.stringify({ aviso }));
  semErro(ana, 'E9' + tag);
};

// ----- E10: só leitura na demonstração -----
// abre a ficha do primeiro projeto da demonstração com o botão Medição visível
async function abreFichaDemoQualquer(p) {
  await p.tap('#tab-projetos');
  const botao = p.locator('[data-action="medicao"]:visible').first();
  await botao.waitFor({ state: 'visible', timeout: 8000 });
  await botao.tap();
  await p.waitForSelector('#ficha-med .med-ov', { timeout: 5000 });
}
async function fechaFichaDemo(p) {
  await p.tap('#ficha-med [data-action="med-fechar"]');
  await p.waitForFunction(() => document.querySelectorAll('#ficha-med .med-ov').length === 0, null, { timeout: 8000 });
}
const E10 = async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-f1c-'));
  const pagina = A.preparaPagina(tmp, true);
  const p = await A.abreDemo(pagina);
  const erros = [];
  p.on('pageerror', (e) => erros.push(e.message));
  await abreFichaDemoQualquer(p);
  const n = await p.locator('#ficha-med .med-comodo').count();
  let achou = null, desenhos = 0;
  for (let i = 0; i < n && !achou; i++) {
    if (i > 0) { await fechaFichaDemo(p); await abreFichaDemoQualquer(p); }
    await p.locator('#ficha-med .med-comodo').nth(i).tap({ timeout: ESPERA });
    await p.waitForSelector('#ficha-med .med-titulo h2', { timeout: ESPERA });
    desenhos += await p.locator('#med-frente-svg').count();
    const ids = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg [data-frente-item]')).map((g) => g.dataset.frenteItem));
    if (ids.length) achou = ids[0];
  }
  if (!achou) {
    A.ok('E10 demonstração sem item em parede: desenho aparece (cartão só de leitura NÃO conferido)', desenhos > 0, 'desenhos: ' + desenhos + ' de ' + n + ' cômodos');
  } else {
    await tocaItem(p, achou);
    const aberto = await A.espera(() => cartaoAberto(p), ESPERA);
    const ro = await p.evaluate(() => {
      const c = document.getElementById('med-frente-cartao');
      if (!c) return null;
      const campos = Array.from(c.querySelectorAll('input,select,textarea'));
      return { campos: campos.length, travados: campos.every((e) => e.readOnly || e.disabled), remover: c.querySelectorAll('[data-action="med-remover"]').length };
    });
    A.ok('E10 só leitura: o cartão do item tem campos travados e sem Remover', aberto && !!ro && ro.campos > 0 && ro.travados && ro.remover === 0, JSON.stringify({ achou, ro }));
  }
  A.ok('E10 sem erro de página na demonstração', erros.length === 0, erros.join(' | '));
};

// ----- E11: largura do painel -----
const E11 = () => async () => {
  const pid = A.projetoDaVez();
  await A.semeiaComodo('E11 Todos', pid, {}, A.itensTodos());
  const oito = {};
  'ABCDEFGH'.split('').forEach((l) => { oito['i_parede_' + l.toLowerCase()] = { t: 'parede', rot: l, comp: 3000 }; });
  await A.semeiaComodo('E11 Oito', pid, { forma: 'outra' }, oito);
  for (const larg of [320, 375, 402]) {
    const ana = await aparelhoTela(larg, 714);
    for (const nome of ['E11 Todos', 'E11 Oito']) {
      await A.abreComodo(ana.page, nome);
      await ana.page.waitForSelector('#med-frente .med-aba, #med-frente .med-vazio', { timeout: ESPERA });
      const lay = await A.layout(ana.page);
      A.ok('E11 ' + larg + ' px, ' + nome + ': o painel não rola de lado (folga 0)', lay.folga <= 0, JSON.stringify(lay));
    }
    semErro(ana, 'E11 ' + larg + ' px');
    await ana.ctx.close();
  }
};

(async () => {
  try {
    if (!A.temPlaywright()) await A.termina(true);
    await A.sobeNuvem({ pserv: 23460 + Math.floor(Math.random() * 40), pproxy: 23500 + Math.floor(Math.random() * 40) });
    await A.bloco('E1 lugar e siglas', E1('', 402, 714));
    await A.bloco('E2 abas e cantos', E2('', 402, 714));
    await A.bloco('E3 itens incompletos', E3('', 402, 714));
    await A.bloco('E4 atualização sem reabrir o cômodo', E4('', 402, 714));
    await A.bloco('E5 cartão pelo desenho', E5('', 402, 714));
    await A.bloco('E6 Remover pelo desenho e por outro aparelho', E6('', 402, 714));
    await A.bloco('E7 mudar de parede', E7('', 402, 714));
    await A.bloco('E8 rascunho com valor inválido', E8('', 402, 714));
    await A.bloco('E9 faltas do cômodo e ponto fora da parede', E9('', 402, 714));
    await A.bloco('E10 só leitura na demonstração', E10);
    await A.bloco('E11 largura do painel em 320, 375 e 402 px', E11());
    await A.bloco('E12 repete E1, E2 e E5 em 375 x 667', async () => {
      await E1('-375', 375, 667)();
      await E2('-375', 375, 667)();
      await E5('-375', 375, 667)();
    });
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
