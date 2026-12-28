// Testes de tela das "Paredes de frente" da ficha de medição (contrato F1c, sobre o F1b). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23460 a 23499, repassador 23500 a 23539. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-elevacao-tela.js   (SO=E1,E2 roda só esses blocos; E12 repete E1, E2, E5 e E21 em 375 x 667)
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
// toca numa aba da frente e espera ela ficar ativa (o desenho e a conferência são os da aba)
async function vaiAba(page, letra) {
  await page.tap('#med-frente .med-aba[data-letra="' + letra + '"]');
  await A.espera(async () => (await abaAtiva(page)) === letra, ESPERA);
}
// a letra da parede do desenho na tela (o aria-label do SVG começa com "Parede X de frente")
const paredeDoSvg = (page) => page.evaluate(() => { const s = document.getElementById('med-frente-svg'); const m = /^Parede ([A-H]) /.exec(s ? s.getAttribute('aria-label') || '' : ''); return m ? m[1] : null; });
// escrita normal do Beto, com a revisão que o servidor tem agora do item (como no E6): não é escrita sem versão
async function escreveBeto(cid, id, dados) {
  const antes = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const rev = antes && antes[id] ? (antes[id].rev || 0) : 0;
  const r = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({}, dados, { revVista: rev }) } }, { cookie: A.M.cookieBeto, 'x-op': A.chaveOp() });
  if (r.s !== 200) throw new Error('escrita do Beto recusada: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 300));
}
// a memória da página (S) marca o item como apagado; null se a página não expõe S
// a tela já não desenha o item (um item apagado não aparece no desenho da parede)
const apagadoNaTela = (page, cid, id) => page.evaluate((i) => document.querySelectorAll('#med-frente-svg g[data-frente-item="' + i + '"]').length === 0, id);
// a mensagem de erro do campo de distância de um item ('' se não há)
const campoErro = (page, id) => page.evaluate((i) => { const c = document.getElementById('med-' + i + '-dist'); const cc = c && c.closest('.med-campo'); const e = cc && cc.querySelector('.med-erro'); return e ? e.textContent.trim() : ''; }, id);
const focoEm = (page) => page.evaluate(() => (document.activeElement ? document.activeElement.id : ''));
const valorDe = (page, id) => page.evaluate((s) => { const e = document.getElementById(s); return e ? e.value : null; }, id);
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
    ['i_janel001', 'largura?', 'A'], ['i_janel002', 'peitoril?', 'B'], ['i_porta001', 'altura?', 'C'],
    ['i_viga0001', 'altura do piso?', 'D'], ['i_pont0001', 'altura?', 'A'], ['i_pont0002', 'distância?', 'D'],
  ];
  for (const [id, texto, letra] of casos) {
    await vaiAba(p, letra);
    const r = await p.evaluate((i) => {
      const s = document.querySelector('[data-frente-sigla="' + i + '"]');
      const g = document.querySelector('#med-frente-svg g[data-frente-item="' + i + '"]');
      return { sigla: s ? s.textContent.trim() : null, falta: g ? g.querySelectorAll('.falta').length : 0 };
    }, id);
    A.ok('E3' + tag + ' ' + id + ': sigla traz "' + texto + '" e o item tem .falta', !!r.sigla && r.sigla.indexOf(texto) >= 0 && r.falta > 0, JSON.stringify(r));
  }
  await vaiAba(p, 'B'); // o i_janel003 está na parede B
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
    // semente: um ponto com parede A no primeiro cômodo da demonstração, só na memória desta página (web/ não muda)
    await fechaFichaDemo(p);
    const nomeSemente = await p.evaluate(() => {
      const S = window.__estado();
      const c = (S.medicoes || []).find((x) => x && typeof x === 'object' && !x.excluido);
      if (!c) return null;
      if (!Object.keys(c).some((k) => c[k] && c[k].t === 'parede' && c[k].rot === 'A')) c.i_parede_a = { t: 'parede', rot: 'A', comp: 3000 };
      c.i_semente1 = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300 };
      return c.nome || '';
    });
    if (nomeSemente !== null) {
      await abreFichaDemoQualquer(p);
      await p.locator('#ficha-med .med-comodo', { hasText: nomeSemente }).first().tap({ timeout: ESPERA });
      await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
      const idsSemente = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg [data-frente-item]')).map((g) => g.dataset.frenteItem));
      console.log('   E10 semente: itens no desenho depois da semente: ' + JSON.stringify(idsSemente));
      if (idsSemente.indexOf('i_semente1') >= 0) achou = 'i_semente1';
    }
  }
  if (!achou) {
    A.ok('E10 demonstração sem item em parede e sem semente: cartão só de leitura NÃO conferido', false, 'desenhos: ' + desenhos + ' de ' + n + ' cômodos');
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

// ----- E13: o toque vale para o que se vê -----
const E13 = (tag, larg, alt) => async () => {
  const nome = 'E13 Toque' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_aporta01:{ t: 'vao', tipo: 'porta', parede: 'A', dist: 1000, largura: 800, altura: 2100 },
    i_viga0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 0, largura: 3000 },
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 2000, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // (a) a viga (sem altura do piso, 3000 de largura) vem antes da porta no SVG: a porta fica por cima
  const ordem = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg g[data-frente-item]')).map((g) => g.dataset.frenteItem));
  A.ok('E13' + tag + ' a) a viga vem antes da porta no SVG', ordem.indexOf('i_viga0001') >= 0 && ordem.indexOf('i_viga0001') < ordem.indexOf('i_aporta01'), JSON.stringify(ordem));
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  // ponto de toque: centro da largura da porta, a 1/4 da altura dela (de cima), e fora da sigla
  const alvo = await p.evaluate(() => {
    const r = document.querySelector('#med-frente-svg g[data-frente-item="i_aporta01"] rect.med-f-ret');
    if (!r) return null;
    const b = r.getBoundingClientRect();
    const x = b.left + b.width / 2, y = b.top + b.height / 4;
    const dentroSigla = Array.from(document.querySelectorAll('#med-frente-svg [data-frente-sigla]')).some((t) => { const s = t.getBoundingClientRect(); return x >= s.left && x <= s.right && y >= s.top && y <= s.bottom; });
    return { x: x, y: y, dentroSigla: dentroSigla };
  });
  const preparo = !!alvo && !alvo.dentroSigla;
  if (alvo) await p.touchscreen.tap(alvo.x, alvo.y);
  const abriu = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_aporta01-largura')), ESPERA);
  const deViga = await p.evaluate(() => !!document.querySelector('#med-frente-cartao [id^="med-i_viga0001-"]'));
  A.ok('E13' + tag + ' a) toque no corpo da porta (1/4 da altura, fora da sigla) abre a porta, não a viga', preparo && abriu && !deViga, JSON.stringify({ alvo, abriu, deViga }));
  // (b) cancela o cartão, põe 900 na largura da porta sem Enter e toca o ponto: abre o ponto e grava os 900
  await p.tap('[data-action="med-frente-fechar"]');
  await A.espera(async () => !(await cartaoAberto(p)), ESPERA);
  await p.fill('#med-i_aporta01-largura', '900');
  const focoB = await focoEm(p);
  await tocaItem(p, 'i_agua0001');
  const abriuB = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-dist')), ESPERA);
  const gravouB = await A.doc(cid, (x) => !!x.i_aporta01 && x.i_aporta01.largura === 900);
  A.ok('E13' + tag + ' b) campo da lista com 900 não gravado: o toque no desenho abre o ponto e grava 900', focoB === 'med-i_aporta01-largura' && abriuB && !!gravouB, JSON.stringify({ focoB, abriuB, gravou: !!gravouB }));
  semErro(ana, 'E13' + tag);
};

// ----- E13 (a2): em outro cômodo, a viga incompleta vem antes da janela completa no SVG -----
const E13a2 = (tag, larg, alt) => async () => {
  const nome = 'E13 Ordem' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_viga0001: { t: 'obstaculo', desc: 'Viga', parede: 'A', dist: 1500, largura: 200 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1000, largura: 2000, peitoril: 500, altura: 1500 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // a viga sem altura do piso falta medida: vai por baixo, então o g dela vem antes do g da janela completa
  const ordem = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-svg g[data-frente-item]')).map((g) => g.dataset.frenteItem));
  A.ok('E13' + tag + ' a2) viga incompleta vem antes da janela completa no SVG', ordem.indexOf('i_viga0001') >= 0 && ordem.indexOf('i_viga0001') < ordem.indexOf('i_janel001'), JSON.stringify(ordem));
  semErro(ana, 'E13' + tag + ' a2');
};

// ----- E13 (c): campo com "3,52" (inválido) em foco acima do desenho não desloca o toque -----
const E13c = (tag, larg, alt) => async () => {
  const nome = 'E13 Campo' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1760, altura: 1100 },
    i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 1360, largura: 800, peitoril: 1300, altura: 900 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // sem a âncora de rolagem do Chrome (o Safari do iPhone não a usa): com ela o desenho não sai do lugar e o caso não prova nada
  await p.addStyleTag({ content: '*{overflow-anchor:none!important}' });
  // a altura do cômodo fica com "3,52" em foco, sem Enter nem saída: a mensagem de erro empurra o desenho para baixo
  await p.fill('#med-i_altu0001-comp', '3,52');
  // rola o desenho para a vista (não tira o foco) e toca o centro do círculo, onde ele está agora
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const foco0 = await focoEm(p);
  const c = await centroCirculo(p, 'i_agua0001');
  const preparo = foco0 === 'med-i_altu0001-comp' && !!c;
  if (c) await p.touchscreen.tap(c.x, c.y);
  const abriu = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-dist')), ESPERA);
  A.ok('E13' + tag + ' c) com "3,52" em foco acima do desenho, o toque no círculo abre o ponto', preparo && abriu, JSON.stringify({ foco0, c, abriu }));
  semErro(ana, 'E13' + tag + ' c');
};

// ----- E14: aparência das abas, dos pontos e das siglas -----
const E14 = (tag, larg, alt) => async () => {
  const nome = 'E14 Aparencia' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1000, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3600, altura: 1100 },
    i_agua0003: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 300 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente .med-aba', { timeout: ESPERA });
  // (a) cada aba com 44 px ou mais de largura e de altura
  const tamanhos = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente .med-aba')).map((b) => { const r = b.getBoundingClientRect(); return { l: b.dataset.letra, w: r.width, h: r.height }; }));
  A.ok('E14' + tag + ' a) cada aba tem 44 px ou mais de largura e de altura', tamanhos.length === 4 && tamanhos.every((t) => t.w >= 44 && t.h >= 44), JSON.stringify(tamanhos));
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // (b) ponto a 3600 numa parede de 3520: cor diferente da do ponto dentro e igual à da sigla dele
  const cor = (sel) => p.evaluate((s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).fill : null; }, sel);
  const dentro = await cor('#med-frente-svg g[data-frente-item="i_agua0001"] circle');
  const fora = await cor('#med-frente-svg g[data-frente-item="i_agua0002"] circle');
  const siglaFora = await cor('[data-frente-sigla="i_agua0002"]');
  A.ok('E14' + tag + ' b) ponto a 3600 (passa da parede): cor diferente do ponto dentro e igual à cor da sigla dele', !!dentro && !!fora && !!siglaFora && fora !== dentro && fora === siglaFora, JSON.stringify({ dentro, fora, siglaFora }));
  // (c) ponto a 300 sem altura: a sigla não cruza nenhuma cota
  const sigla = await p.evaluate(() => {
    const s = document.querySelector('[data-frente-sigla="i_agua0003"]');
    if (!s) return null;
    const a = s.getBoundingClientRect();
    const cotas = Array.from(document.querySelectorAll('#med-frente-svg .med-f-cota'));
    const cruz = cotas.filter((c) => { const b = c.getBoundingClientRect(); return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }).length;
    return { cotas: cotas.length, cruz: cruz };
  });
  A.ok('E14' + tag + ' c) ponto a 300 sem altura: a sigla não cruza nenhum .med-f-cota', !!sigla && sigla.cotas > 0 && sigla.cruz === 0, JSON.stringify(sigla));
  semErro(ana, 'E14' + tag);
};

// ----- E15: a página não pula quando o desenho muda de altura -----
const E15 = (tag, larg, alt, semAncora) => async () => {
  const nome = 'E15 Pagina' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, Object.assign(A.itensTodos(), {
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // o Chrome compensa sozinho a mudança de altura do desenho (âncora de rolagem, overflow-anchor); o Safari do iPhone não.
  // Para medir a compensação do próprio código (pn.scrollTop), desliga a âncora do Chrome nesta página.
  if (!semAncora) await p.addStyleTag({ content: '*{overflow-anchor:none!important}' });
  // foco num campo da lista de Pontos (abaixo do desenho), com texto digitado sem Enter
  await p.fill('#med-i_agua0001-dist', '65');
  const medir = () => p.evaluate(() => {
    const c = document.getElementById('med-i_agua0001-dist');
    const d = document.getElementById('med-frente-desenho');
    const rc = c ? c.getBoundingClientRect() : null, rd = d ? d.getBoundingClientRect() : null;
    return { top: rc ? rc.top : null, altDesenho: rd ? rd.height : null, abaixoDoDesenho: !!rc && !!rd ? rc.top - rd.bottom : null, foco: document.activeElement ? document.activeElement.id : '', valor: c ? c.value : null };
  });
  const antes = await medir();
  const fraseAntes = await p.evaluate(() => { const d = document.getElementById('med-frente-desenho'); return !!d && d.textContent.indexOf('Tracejado é medida que falta.') >= 0; });
  // o Beto tira a altura do ponto (primeiro ponto sem altura): nasce a frase "Tracejado é medida que falta."
  // o servidor mescla campo a campo: para tirar a altura, manda altura: null (campo limpo)
  await A.escreveSemVer(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: null }, A.M.cookieBeto);
  const docE15 = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.dist === 600 && x.i_agua0001.altura == null, 8000);
  console.log('   E15 evidência: i_agua0001 no servidor depois do Beto: ' + JSON.stringify(docE15 && docE15.i_agua0001 ? { dist: docE15.i_agua0001.dist, altura: docE15.i_agua0001.altura, rev: docE15.i_agua0001.rev } : null));
  const apareceu = await A.espera(async () => (await textoFrente(p)).indexOf('Tracejado é medida que falta.') >= 0, ESPERA);
  await A.sleep(300);
  const depois = await medir();
  const movimento = antes.top !== null && depois.top !== null ? Math.abs(depois.top - antes.top) : null;
  A.ok('E15' + tag + ' o campo parado não sai do lugar (até 2 px) quando o desenho muda de altura; foco e texto continuam', !fraseAntes && apareceu && antes.abaixoDoDesenho > 100 && movimento !== null && movimento <= 2 && depois.altDesenho !== antes.altDesenho && depois.foco === 'med-i_agua0001-dist' && depois.valor === '65', JSON.stringify({ fraseAntes, apareceu, antes, depois, movimento }));
  semErro(ana, 'E15' + tag);
};

// ----- E16: aba, desenho e cartão da mesma parede -----
const E16 = (tag, larg, alt) => async () => {
  const nome = 'E16 Mesma' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // (a) o select da parede no cartão: de A para B, a aba e o desenho vão para B; o foco fica no select
  await tocaItem(p, 'i_agua0001');
  await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-parede')), ESPERA);
  await p.selectOption('#med-i_agua0001-parede', 'B');
  const trocouA = await A.espera(async () => (await abaAtiva(p)) === 'B' && (await paredeDoSvg(p)) === 'B', ESPERA);
  const focoA = await p.evaluate(() => { const a = document.activeElement; return { id: a ? a.id : '', noCartao: !!a && !!a.closest('#med-frente-cartao') }; });
  A.ok('E16' + tag + ' a) select do cartão de A para B: aba e desenho em B, foco no select dentro do cartão', trocouA && focoA.id === 'med-i_agua0001-parede' && focoA.noCartao, JSON.stringify({ trocouA, focoA, aba: await abaAtiva(p), desenho: await paredeDoSvg(p) }));
  // (b) cartão aberto, campo em foco com texto; o Beto leva o item para C: aba e desenho vão para C juntos
  await p.fill('#med-i_agua0001-dist', '65');
  // corrida de teste: a troca de parede da Ana (B) precisa chegar ao servidor antes da escrita do Beto (C); senão a da Ana vence
  await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.parede === 'B', 10000);
  await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'C', dist: 600, altura: 1100 });
  const docB = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.parede === 'C', 8000);
  console.log('   E16 evidência b: i_agua0001 no servidor depois do Beto: ' + JSON.stringify(docB && docB.i_agua0001 ? { parede: docB.i_agua0001.parede, rev: docB.i_agua0001.rev, antes: docB.i_agua0001.antes ? docB.i_agua0001.antes.length : 0 } : null));
  const trocouB = await A.espera(async () => (await abaAtiva(p)) === 'C' && (await paredeDoSvg(p)) === 'C', ESPERA);
  const campoB = await p.evaluate(() => { const c = document.getElementById('med-i_agua0001-dist'); return { foco: document.activeElement ? document.activeElement.id : '', valor: c ? c.value : null }; });
  A.ok('E16' + tag + ' b) Beto leva o item a C com campo em foco: aba e desenho em C, foco e texto continuam', trocouB && campoB.foco === 'med-i_agua0001-dist' && campoB.valor === '65', JSON.stringify({ trocouB, campoB, aba: await abaAtiva(p), desenho: await paredeDoSvg(p) }));
  // (c) cartão de i_agua0002 aberto, campo em foco com texto; o Beto remove o item; depois do Tab a tela segue
  await vaiAba(p, 'A');
  await tocaItem(p, 'i_agua0002');
  await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0002-dist')), ESPERA);
  await p.fill('#med-i_agua0002-dist', '65');
  await escreveBeto(cid, 'i_agua0002', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100, apagado: true });
  const docC = await A.doc(cid, (x) => !!x.i_agua0002 && x.i_agua0002.apagado === true, 8000);
  console.log('   E16 evidência c: i_agua0002 no servidor depois do Beto: ' + JSON.stringify(docC && docC.i_agua0002 ? { apagado: docC.i_agua0002.apagado, rev: docC.i_agua0002.rev } : null));
  const removeuC = await A.espera(() => apagadoNaTela(p, cid, 'i_agua0002'), ESPERA);
  await A.sleep(800);
  const focoC = await p.evaluate(() => { const a = document.activeElement; const c = document.getElementById('med-i_agua0002-dist'); return { foco: a ? a.id : '', valor: c ? c.value : null }; });
  await p.keyboard.press('Tab');
  await A.sleep(500);
  const fichaC = await p.evaluate(() => !!document.querySelector('#ficha-med .med-ov'));
  A.ok('E16' + tag + ' c) Beto remove com campo do cartão em foco: o texto fica; depois do Tab a ficha segue aberta', !!removeuC && focoC.foco === 'med-i_agua0002-dist' && focoC.valor === '65' && fichaC, JSON.stringify({ removeuC, focoC, fichaC }));
  // onde o texto ficou depois do Tab: na lista, com 65, ou no servidor com dist 65 (conferência exata)
  const campoTab = await p.evaluate(() => { const c = document.getElementById('med-i_agua0002-dist'); return c ? c.value : null; });
  const servTab = await A.doc(cid, (x) => !!x.i_agua0002 && x.i_agua0002.dist === 65, 3000);
  console.log('   E16 evidência c, depois do Tab: campo na lista = ' + JSON.stringify(campoTab) + '; servidor com dist 65 = ' + !!servTab);
  A.ok('E16' + tag + ' c) depois do Tab o 65 está no campo da lista e no servidor (dist 65)', campoTab === '65' && !!servTab, JSON.stringify({ campoTab, servidor: !!servTab }));
  semErro(ana, 'E16' + tag);
};

// ----- E17: rascunho com valor inválido não some ao trocar de aba ou de item -----
const E17 = (tag, larg, alt) => async () => {
  const nome = 'E17 Rascunho' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 750, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const cartao = (id) => A.espera(() => p.evaluate((i) => !!document.querySelector('#med-frente-cartao #med-' + i + '-dist'), id), ESPERA);
  await tocaItem(p, 'i_agua0001');
  await cartao('i_agua0001');
  await digita(p, '#med-i_agua0001-dist', 'abc', 'Tab');
  const erro0 = await A.espera(async () => (await campoErro(p, 'i_agua0001')).length > 0, 5000);
  // outra aba, volta e reabre o item
  await vaiAba(p, 'B');
  await vaiAba(p, 'A');
  await tocaItem(p, 'i_agua0001');
  await cartao('i_agua0001');
  const v1 = await valorDe(p, 'med-i_agua0001-dist');
  const e1 = await campoErro(p, 'i_agua0001');
  // outro item pelo desenho, depois volta ao primeiro
  await tocaItem(p, 'i_agua0002');
  await cartao('i_agua0002');
  await tocaItem(p, 'i_agua0001');
  await cartao('i_agua0001');
  const v2 = await valorDe(p, 'med-i_agua0001-dist');
  const e2 = await campoErro(p, 'i_agua0001');
  // nada foi mandado ao servidor com o abc
  const enviado = A.M.ctl.ops.some((s) => { try { const o = JSON.parse(s); return o.id === cid && !!o.data && Object.keys(o.data).some((k) => !!o.data[k] && o.data[k].dist === 'abc'); } catch (e) { return false; } });
  const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const noServidor = d && d.i_agua0001 ? d.i_agua0001.dist : null;
  A.ok('E17' + tag + ' abc com erro: sobrevive a outra aba e a outro item, e nada vai ao servidor', !!erro0 && v1 === 'abc' && e1.length > 0 && v2 === 'abc' && e2.length > 0 && !enviado && noServidor === 600, JSON.stringify({ erro0, v1, e1, v2, e2, enviado, noServidor }));
  semErro(ana, 'E17' + tag);
};

// ----- E18: um id só na ficha, e o Enter fica no cartão -----
const E18 = (tag, larg, alt) => async () => {
  const nome = 'E18 Umid' + tag;
  const pid = A.projetoDaVez();
  await A.semeiaComodo(nome, pid, {}, A.itensTodos());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const casos = [['i_porta001', 'A'], ['i_viga0001', 'D'], ['i_tomada01', 'C']];
  for (const [id, letra] of casos) {
    await vaiAba(p, letra);
    await tocaItem(p, id);
    const abriu = await A.espera(() => p.evaluate((i) => !!document.querySelector('#med-frente-cartao [id^="med-' + i + '-"]'), id), ESPERA);
    const repetidos = await p.evaluate(() => { const cont = {}; Array.from(document.querySelectorAll('#ficha-med [id]')).forEach((e) => { cont[e.id] = (cont[e.id] || 0) + 1; }); return Object.keys(cont).filter((k) => cont[k] > 1); });
    // campos de medida do cartão, na ordem da tela (data-tipo="medida", sem readonly)
    const medidas = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-cartao input[data-tipo="medida"]:not([readonly])')).map((e) => e.id));
    const ultimo = medidas.length ? medidas[medidas.length - 1] : null;
    // antes do último, Enter vai ao próximo campo de medida (a viga tem mais de um)
    let proximo = null;
    if (medidas.length > 1 && id === 'i_viga0001') {
      await p.focus('#' + medidas[0]);
      await p.press('#' + medidas[0], 'Enter');
      await A.sleep(600);
      proximo = await focoEm(p);
    }
    // Enter no último campo: o foco não pode ficar num campo fora do cartão (pode ficar no body)
    let dentro = true, foco = '';
    if (ultimo) {
      await p.focus('#' + ultimo);
      await p.press('#' + ultimo, 'Enter');
      await A.sleep(600);
      const f = await p.evaluate(() => { const a = document.activeElement; const c = document.getElementById('med-frente-cartao'); const campo = !!a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName); return { id: a ? (a.id || a.tagName) : '', foraDoCampo: campo && !(!!c && c.contains(a)) }; });
      foco = f.id;
      dentro = !f.foraDoCampo;
    }
    const passouProximo = proximo === null || proximo === medidas[1];
    A.ok('E18' + tag + ' ' + id + ': abre pelo desenho, nenhum id repetido, Enter no campo de medida não leva o foco a campo fora do cartão', abriu && !!ultimo && repetidos.length === 0 && dentro && passouProximo, JSON.stringify({ abriu, ultimo, repetidos, foco, dentro, proximo, medidas }));
  }
  semErro(ana, 'E18' + tag);
};

// ----- E19: muitos itens (200, o limite da tela) espalhados nas quatro paredes -----
const E19 = (tag, larg, alt) => async () => {
  const nome = 'E19 Muitos' + tag;
  const pid = A.projetoDaVez();
  const comp = { A: 3520, B: 2610, C: 3520, D: 2600 };
  const itens = base();
  const pontos = 200 - Object.keys(itens).length; // 4 paredes e a altura somam 5: 195 pontos, 200 itens
  for (let k = 0; k < pontos; k++) {
    const letra = 'ABCD'[k % 4];
    itens['i_agua' + String(k).padStart(4, '0')] ={ t: 'ponto', tipo: 'agua_fria', parede: letra, dist: 100 + ((k * 37) % (comp[letra] - 200)), altura: 1100 };
  }
  const cid = await A.semeiaComodo(nome, pid, {}, itens);
  const d0 = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const contados = d0 ? Object.keys(d0).filter((k) => k.indexOf('i_') === 0).length : -1;
  const faltam = Object.keys(itens).filter((k) => !(d0 && d0[k]));
  console.log('   E19 evidência: chaves no servidor: ' + (d0 ? Object.keys(d0).length : -1) + '; itens enviados sem reflexo no servidor: ' + faltam.length + ' ' + JSON.stringify(faltam.slice(0, 5)));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const aviso = await p.evaluate(() => { const f = document.getElementById('ficha-med'); return !!f && f.textContent.indexOf('chegou a 200 itens') >= 0; });
  // toque em outra aba: o tempo de page.evaluate até o SVG novo da parede pedida aparecer
  const medidas = [];
  for (const letra of ['C', 'B', 'D']) {
    const ms = await p.evaluate((l) => new Promise((res) => {
      const alvo = document.querySelector('#med-frente .med-aba[data-letra="' + l + '"]');
      if (!alvo) { res(-1); return; }
      const antes = document.getElementById('med-frente-svg');
      const t0 = performance.now();
      alvo.click();
      const checa = () => {
        const s = document.getElementById('med-frente-svg');
        if (s && s !== antes && (s.getAttribute('aria-label') || '').indexOf('Parede ' + l + ' ') === 0) { res(performance.now() - t0); return; }
        if (performance.now() - t0 > 5000) { res(-1); return; }
        setTimeout(checa, 0);
      };
      checa();
    }), letra);
    medidas.push({ aba: letra, ms: Math.round(ms) });
    console.log('   E19 tempo medido, toque na aba ' + letra + ' até o SVG novo: ' + Math.round(ms) + ' ms');
  }
  A.ok('E19' + tag + ' 200 itens nas quatro paredes: ficha abre, aviso de 200 itens, e cada toque em outra aba leva menos de 1000 ms', contados === 200 && aviso && medidas.every((m) => m.ms >= 0 && m.ms < 1000), JSON.stringify({ contados, aviso, medidas }));
  semErro(ana, 'E19' + tag);
};

// ----- E21: registro de água e de gás (contrato f2) -----
const E21 = (tag, larg, alt) => async () => {
  const nome = 'E21 Registros' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_regagu01: { t: 'ponto', tipo: 'registro_agua', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  await A.abreComodo(ana.page, nome);
  await ana.page.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const m = await molduraDe(ana.page);
  const siglaDe = (id) => ana.page.evaluate((i) => {
    const t = document.querySelector('#med-frente-svg [data-frente-sigla="' + i + '"]');
    return t ? t.textContent.trim() : null;
  }, id);
  const titulo = (txt) => ana.page.locator('#ficha-med .med-parede h4', { hasText: txt }).count();
  A.ok('E21' + tag + ' registro de água semeado: título "Registro de água 1" e sigla RA1', (await titulo('Registro de água 1')) === 1 && (await siglaDe('i_regagu01')) === 'RA1',
    JSON.stringify({ sigla: await siglaDe('i_regagu01') }));
  // registro de gás novo pela tela: + Ponto, tipo, parede A, 600 e 1100
  const id = await A.novoPonto(ana.page);
  await ana.page.selectOption(A.sel(id, 'tipo'), 'registro_gas');
  await ana.page.selectOption(A.sel(id, 'parede'), 'A');
  await A.digita(ana.page, A.sel(id, 'dist'), '600');
  await A.digita(ana.page, A.sel(id, 'altura'), '1100');
  const gravou = await A.doc(cid, (d) => d[id] && d[id].tipo === 'registro_gas' && d[id].parede === 'A' && d[id].dist === 600 && d[id].altura === 1100);
  await ana.page.waitForFunction((i) => !!document.querySelector('#med-frente-svg [data-frente-sigla="' + i + '"]'), id, { timeout: 15000 }).catch(() => {});
  const c = await centroCirculo(ana.page, id);
  A.ok('E21' + tag + ' registro de gás novo: gravado no servidor com tipo, parede A, 600 e 1100', !!gravou, JSON.stringify(gravou));
  A.ok('E21' + tag + ' registro de gás: título "Registro de gás 1", sigla RG1 e círculo em 600/3520 da parede', (await titulo('Registro de gás 1')) === 1 &&
    (await siglaDe(id)) === 'RG1' && !!m && !!c && Math.abs(c.x - xDeMm(m, 600, 3520)) <= TOL, JSON.stringify({ sigla: await siglaDe(id), c }));
  semErro(ana, 'E21' + tag);
  // tela antiga: a página sem o registro de água na lista de tipos (tirado de MED_TIPOS_PONTO por rota do documento)
  await ana.page.route('**/*', async (rota) => {
    if (rota.request().resourceType() !== 'document') return rota.continue();
    const resp = await rota.fetch();
    const original = await resp.text();
    const corpo = original.replace("['registro_agua','Registro de água'],", '').replace("registro_agua: 'RA', ", '').replace("registro_gas: 'RG', ", '');
    A.ok('E21' + tag + ' tela antiga: a rota tirou o registro de água da lista e as siglas RA e RG de SIGLAS_PONTO',
      corpo !== original && corpo.indexOf("registro_agua: 'RA'") < 0 && corpo.indexOf("registro_gas: 'RG'") < 0);
    // o servidor manda Content-Security-Policy com o hash do script embutido; ao mudar o HTML o hash muda e o
    // navegador bloqueia o script (console: "Executing inline script violates ... Content Security Policy").
    // Por isso o cabeçalho de CSP sai da resposta desta rota, junto com os que não valem para o corpo novo.
    const cabecalhos = Object.assign({}, resp.headers());
    delete cabecalhos['content-security-policy'];
    delete cabecalhos['content-length'];
    delete cabecalhos['content-encoding'];
    return rota.fulfill({ status: resp.status(), headers: cabecalhos, body: corpo });
  });
  // o service worker guarda a página: sai dele para a rota do documento valer
  await ana.page.evaluate(() => navigator.serviceWorker.getRegistrations().then((rs) => Promise.all(rs.map((r) => r.unregister()))));
  await ana.page.reload({ waitUntil: 'networkidle' });
  await A.abreComodo(ana.page, nome);
  await ana.page.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  A.ok('E21' + tag + ' tela antiga: o registro sem tipo na lista aparece com o nome cru no título', (await titulo('registro_agua 1')) === 1,
    'título cru não achado');
  A.ok('E21' + tag + ' tela antiga: sem a sigla na lista, o desenho mostra ?1', (await siglaDe('i_regagu01')) === '?1', JSON.stringify({ sigla: await siglaDe('i_regagu01') }));
  await A.digita(ana.page, A.sel('i_regagu01', 'altura'), '1300');
  const salvou = await A.doc(cid, (d) => d.i_regagu01 && d.i_regagu01.tipo === 'registro_agua' && d.i_regagu01.altura === 1300);
  A.ok('E21' + tag + ' tela antiga: mudar só a altura grava com tipo registro_agua e altura 1300', !!salvou, JSON.stringify(salvou));
  semErro(ana, 'E21' + tag + ' antiga');
};

// ----- E20: o desenho não troca debaixo do dedo -----
// com o dedo parado no desenho, a conta espera o toque acabar: o Beto grava no ponto e o círculo fica onde estava até soltar
const E20 = (tag, larg, alt) => async () => {
  const nome = 'E20 Dedo' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  // parte vazia do desenho: 90% da largura e metade da altura do SVG (o ponto está a 600 do canto)
  const ponto = await p.evaluate(() => { const r = document.getElementById('med-frente-svg').getBoundingClientRect(); return { x: r.left + r.width * 0.9, y: r.top + r.height * 0.5 }; });
  const vazio = await p.evaluate((q) => { const e = document.elementFromPoint(q.x, q.y); return !!e && !e.closest('[data-frente-item]'); }, ponto);
  await p.mouse.move(ponto.x, ponto.y);
  await p.mouse.down();
  // o Beto grava 1500 no ponto enquanto o dedo está parado
  await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1500, altura: 1100 });
  const servidor = await A.doc(cid, (x) => !!x.i_agua0001 && x.i_agua0001.dist === 1500, 8000);
  await A.sleep(7000);
  const m = await molduraDe(p), c = await centroCirculo(p, 'i_agua0001');
  const preso = !!m && !!c && Math.abs(c.x - xDeMm(m, 600, 3520)) <= TOL;
  await p.mouse.up();
  const solto = await esperaCirculoX(p, 'i_agua0001', 1500, 3520);
  A.ok('E20' + tag + ' dedo parado: o círculo fica em 600 (até 2 px) com o 1500 do Beto no servidor, e vai a 1500 ao soltar', !!vazio && !!servidor && preso && solto, JSON.stringify({ vazio, servidor: !!servidor, preso, solto }));
  semErro(ana, 'E20' + tag);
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
    await A.bloco('E13 o toque vale para o que se vê', E13('', 402, 714));
    await A.bloco('E14 aparência das abas, dos pontos e das siglas', E14('', 402, 714));
    await A.bloco('E15 a página não pula quando o desenho muda', E15('', 402, 714));
    await A.bloco('E16 aba, desenho e cartão da mesma parede', E16('', 402, 714));
    await A.bloco('E17 rascunho com valor inválido não some', E17('', 402, 714));
    await A.bloco('E18 um id só na ficha', E18('', 402, 714));
    await A.bloco('E19 muitos itens nas quatro paredes', E19('', 402, 714));
    await A.bloco('E13 a2) viga incompleta antes da janela completa, em outro cômodo', E13a2('', 402, 714));
    await A.bloco('E13 c) campo com 3,52 em foco acima do desenho não desloca o toque', E13c('', 402, 714));
    await A.bloco('E15 a página não pula, sem a âncora do Chrome, em outro cômodo e aparelho', E15('-b', 375, 667, true));
    await A.bloco('E20 o desenho não troca debaixo do dedo', E20('', 402, 714));
    await A.bloco('E21 registros de água e de gás pela tela, e tela antiga', E21('', 402, 714));
    await A.bloco('E12 repete E1, E2, E5 e E21 em 375 x 667', async () => {
      await E1('-375', 375, 667)();
      await E2('-375', 375, 667)();
      await E5('-375', 375, 667)();
      await E21('-375', 375, 667)();
    });
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
