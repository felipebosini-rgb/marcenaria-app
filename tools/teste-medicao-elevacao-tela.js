// Testes de tela das "Paredes de frente" da ficha de medição (contrato F1c, sobre o F1b). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23460 a 23499, repassador 23500 a 23539. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-elevacao-tela.js   (SO=E1,E2 roda só esses blocos; E12 repete E1, E2, E5, E21 e E22 em 375 x 667)
// Blocos E22 a E28 (F3a e F3c): E22 marcar ponto no lugar vazio; E23 cancelar; E24 lista curta; E25 sem internet; E26 limite de 200 itens;
// E27 o servidor recusa o ponto novo (aviso, linha que fica na ficha); E28 320 px com a escolha e a lista abertas.
// E29 sessão vencida com a escolha aberta: nada se grava, nenhum ponto no servidor, a tela pede para entrar de novo.
// Blocos F5b (tubulação no cartão do ponto): E30 um toque em Cima, Baixo e desligar (e 320 px); E31 a marcação do colega não some;
// E32 antes de a cópia chegar (conflito com Opção 1 e 2); E33 três valores (Opção 1, 2 e 3); E34 caminho com curva gravado (polyline, falta, passa);
// E35 sem faixa (fora da parede, sem altura, sem parede); E36 quem só lê (demonstração); E37 sem internet; E38 colega apagou o cano; E39 dois toques seguidos.
// Blocos F5d (revisão do F5): E42 faixa por cima de pilar e janela; E43 rótulo nos cantos, dentro do desenho; E44 toque duplo no Cima;
// E45 desligar com a cópia antiga; E46 foco no botão da tubulação; E47 a janela de conferir mostra o que mudou na tubulação.
// Blocos F5c (rótulos e dedo): E40 os rótulos "curva: medida?" e "passa da parede?" não se cobrem (402 e 320 px); E41 dedo parado no botão Esquerda.
// E12 repete E1, E2, E5, E21, E22, E30 e E31 em 375 x 667. Uso com três processos: SO=E30,E32 ; SO=E33,E37 ; SO=E34,E35,E36,E38.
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
// escolha aberta (lista curta ou escolha de tipo), o cartão de um item e a ordem dos itens da lista curta (F3a, D4)
const escolhaAberta = (page) => page.evaluate(() => !!document.getElementById('med-frente-escolha'));
const cartaoDoItem = (page, id) => page.evaluate((i) => !!document.querySelector('#med-frente-cartao [id^="med-' + i + '-"]'), id);
const ordemLista = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#med-frente-escolha [data-action="med-frente-abre"]')).map((b) => b.dataset.item));
// toque no desenho sem escolher: espera o que ele abriu (cartão ou lista) e diz a ordem da lista e o id do cartão
async function tocaSemEscolher(page, x, y) {
  await page.touchscreen.tap(x, y);
  const abriu = await A.espera(async () => (await escolhaAberta(page)) || (await page.evaluate(() => !!document.getElementById('med-frente-cartao'))), ESPERA);
  if (!abriu) return { abriu: false, lista: null, cartao: null };
  const lista = (await escolhaAberta(page)) ? await ordemLista(page) : null;
  const cartao = await page.evaluate(() => { const c = document.getElementById('med-frente-cartao'); const i = c ? c.querySelector('[id^="med-i_"]') : null; return i ? i.id : null; });
  return { abriu: true, lista, cartao };
}
// toque no item do desenho, como o dedo faz (rola o desenho para a vista antes). Se o toque pegou mais de um item,
// abre a lista curta e escolhe este item nela (F3a: o toque que pega dois ou mais abre a lista, não o primeiro)
async function tocaItem(page, id) {
  await page.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const c = await centroItem(page, id);
  if (!c) return false;
  await page.touchscreen.tap(c.x, c.y);
  const abriu = await A.espera(async () => (await escolhaAberta(page)) || (await cartaoDoItem(page, id)), ESPERA);
  if (!abriu) throw new Error('o toque em ' + id + ' não abriu cartão nem lista');
  if (await escolhaAberta(page)) {
    const b = page.locator('#med-frente-escolha [data-action="med-frente-abre"][data-item="' + id + '"]');
    if ((await b.count()) === 0) throw new Error('o toque em ' + id + ' abriu a lista, mas o item não está nela');
    await A.sleep(450); // mesma espera do tocaBotao
    await b.click({ timeout: 8000 });
    await A.espera(() => cartaoDoItem(page, id), ESPERA);
  }
  return true;
}
// lugar vazio: um ponto dentro da moldura a mais de 30 px (medido na tela) de qualquer item e sem item debaixo do dedo
async function lugarVazio(page) {
  await page.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  return page.evaluate(() => {
    const r = document.querySelector('#med-frente-svg rect.med-f-parede');
    const svg = document.getElementById('med-frente-svg');
    if (!r || !svg) return null;
    const m = r.getBoundingClientRect();
    // só o trecho da moldura que está na tela (elementFromPoint não acha o que está fora dela)
    const b = { top: Math.max(m.top, 0), bottom: Math.min(m.bottom, window.innerHeight), left: Math.max(m.left, 0), right: Math.min(m.right, window.innerWidth) };
    const itens = Array.from(svg.querySelectorAll('g[data-frente-item]')).map((g) => g.getBoundingClientRect());
    for (let y = b.top + 4; y <= b.bottom - 4; y += 4) {
      for (let x = b.left + 4; x <= b.right - 4; x += 4) {
        if (itens.some((q) => x >= q.left - 30 && x <= q.right + 30 && y >= q.top - 30 && y <= q.bottom + 30)) continue;
        const e = document.elementFromPoint(x, y);
        if (!e || !svg.contains(e) || e.closest('[data-frente-item],[data-frente-sigla],.med-f-cota')) continue;
        return { x: x, y: y };
      }
    }
    return null;
  });
}
// a marca cinza (só da tela): o centro dela, e se está na tela
const marcaCentro = (page) => page.evaluate(() => { const g = document.querySelector('#med-frente-svg g.med-f-marca'); if (!g) return null; const b = g.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
const svgPos = (page) => page.evaluate(() => { const s = document.getElementById('med-frente-svg').getBoundingClientRect(); return { x: s.left, y: s.top }; });
const marcaAberta = (page) => page.evaluate(() => !!document.querySelector('#med-frente-svg g.med-f-marca'));
// o texto "do canto direito" de um ponto, e o id do cartão aberto (o campo de distância tem o id do item)
const textoCanto = (page, id) => page.evaluate((i) => { const e = document.querySelector('.med-canto-dir[data-item="' + i + '"]'); return e ? e.textContent.trim() : null; }, id);
const idDoCartaoNovo = (page) => page.evaluate(() => { const i = document.querySelector('#med-frente-cartao input[id$="-dist"]'); return i ? i.id.slice(4, -5) : null; });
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

// botão da escolha, do cartão e da lista (tipo, novo, abre, cancela, fechar): a tela ignora o toque nos 400 ms depois de a escolha ou o cartão abrir
// (toque duplo). O teste espera 450 ms antes de tocar, para não contar como toque duplo.
async function tocaBotao(page, sel) {
  await A.sleep(450);
  return page.tap(sel);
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
  await tocaBotao(p, '[data-action="med-frente-fechar"]');
  const fechou = await A.espera(async () => !(await cartaoAberto(p)), ESPERA);
  const naLista = await p.evaluate(() => ({ campo: document.querySelectorAll('#med-i_agua0001-dist').length, aviso: document.querySelectorAll('.med-no-desenho').length }));
  A.ok('E5' + tag + ' Fechar e voltar para a lista: o cartão volta à lista', fechou && naLista.campo === 1 && naLista.aviso === 0, JSON.stringify({ fechou, naLista }));
  // tomada sobre a janela: a lista mostra a tomada antes da janela; escolher a tomada abre a tomada, não a janela
  const cTomada = await centroItem(p, 'i_tomad001');
  const rTomada = await tocaSemEscolher(p, cTomada.x, cTomada.y);
  const ordemTomada = !!rTomada.lista && rTomada.lista.indexOf('i_tomad001') === 0 && rTomada.lista.indexOf('i_janel001') > 0;
  if (rTomada.lista) { await A.sleep(450); await p.locator('#med-frente-escolha [data-action="med-frente-abre"][data-item="i_tomad001"]').click({ timeout: 8000 }); }
  const tomada = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_tomad001-dist')), ESPERA);
  const janela = await p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_janel001-largura'));
  A.ok('E5' + tag + ' tomada sobre a janela: a lista mostra a tomada antes da janela; escolher a tomada abre a tomada, não a janela', ordemTomada && tomada && !janela, JSON.stringify({ lista: rTomada.lista, tomada, janela }));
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
  await tocaBotao(p, '[data-action="med-frente-fechar"]');
  const fechou = await A.espera(async () => !(await cartaoAberto(p)), 5000);
  // evidência, sem mudar o critério: se o primeiro toque não fechou, um segundo mostra se o botão responde depois do erro
  let segundoToque = null;
  if (!fechou) {
    await tocaBotao(p, '[data-action="med-frente-fechar"]').catch(() => {});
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
  const r = alvo ? await tocaSemEscolher(p, alvo.x, alvo.y) : { lista: null, cartao: null };
  // porta e viga pegam no mesmo toque: a lista mostra a porta e depois a viga; escolhida a porta, abre a porta
  const ordemOk = !!r.lista && JSON.stringify(r.lista) === JSON.stringify(['i_aporta01', 'i_viga0001']);
  if (r.lista) { await A.sleep(450); await p.locator('#med-frente-escolha [data-action="med-frente-abre"][data-item="i_aporta01"]').click({ timeout: 8000 }); }
  const abriu = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_aporta01-largura')), ESPERA);
  const deViga = await p.evaluate(() => !!document.querySelector('#med-frente-cartao [id^="med-i_viga0001-"]'));
  A.ok('E13' + tag + ' a) toque no corpo da porta (1/4 da altura, fora da sigla) mostra a lista com porta e viga, nessa ordem, e a porta abre, não a viga', preparo && ordemOk && abriu && !deViga, JSON.stringify({ alvo, lista: r.lista, cartao: r.cartao, abriu, deViga }));
  // (b) cancela o cartão, põe 900 na largura da porta sem Enter e toca o ponto: abre o ponto e grava os 900
  await tocaBotao(p, '[data-action="med-frente-fechar"]');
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
  const r = c ? await tocaSemEscolher(p, c.x, c.y) : { lista: null, cartao: null };
  // a janela de cima pode pegar no mesmo toque: se abriu a lista, o ponto tem de ser o primeiro; se abriu cartão, tem de ser o do ponto
  const pontoPrimeiro = r.lista ? r.lista[0] === 'i_agua0001' : (r.cartao || '').indexOf('med-i_agua0001-') === 0;
  if (r.lista) { await A.sleep(450); await p.locator('#med-frente-escolha [data-action="med-frente-abre"][data-item="i_agua0001"]').click({ timeout: 8000 }); }
  const abriu = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao #med-i_agua0001-dist')), ESPERA);
  A.ok('E13' + tag + ' c) com "3,52" em foco acima do desenho, o toque no círculo deixa o ponto primeiro (lista ou cartão) e abre o ponto', preparo && pontoPrimeiro && abriu, JSON.stringify({ foco0, c, lista: r.lista, cartao: r.cartao, abriu }));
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

// ----- E22: marcar um ponto tocando num lugar vazio do desenho (F3a, D4 e D8) -----
const TIPOS_ORDEM = ['agua_fria', 'agua_quente', 'registro_agua', 'esgoto', 'tomada', 'interruptor', 'gas', 'registro_gas', 'ar_condicionado', 'luz', 'outro']; // MED_TIPOS_PONTO em web/partes/medicao-ficha.js
const E22 = (tag, larg, alt) => async () => {
  const nome = 'E22 Marcar' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const frase = await A.espera(async () => (await textoFrente(p)).indexOf('Toque no desenho para marcar um ponto.') >= 0, ESPERA);
  A.ok('E22' + tag + ' cômodo sem itens: "Toque no desenho para marcar um ponto."', frase, (await textoFrente(p)).slice(0, 300));
  // antes do caso atual: toque a 70% da largura e 30% da altura da moldura, com o ponto dentro da janela; a marca cai no lugar tocado (até 3 px, dentro do quadro); cancela
  const marcaNoLugar70 = async (rotulo) => {
    await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
    const q = await p.evaluate(() => { const r = document.querySelector('#med-frente-svg rect.med-f-parede').getBoundingClientRect(); const x = r.left + r.width * 0.7, y = r.top + r.height * 0.3; return { x: x, y: y, dentro: x >= 0 && x <= window.innerWidth && y >= 0 && y <= window.innerHeight }; });
    const antes = await svgPos(p);
    await p.touchscreen.tap(q.x, q.y);
    const ab = await A.espera(() => escolhaAberta(p), ESPERA);
    const mc = await marcaCentro(p);
    const depois = await svgPos(p);
    const perto = !!mc && Math.abs((mc.x - depois.x) - (q.x - antes.x)) <= 3 && Math.abs((mc.y - depois.y) - (q.y - antes.y)) <= 3;
    await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-cancela"]');
    const fechou = await A.espera(async () => !(await escolhaAberta(p)), ESPERA);
    A.ok('E22' + tag + ' ' + rotulo + ': toque a 70% x 30% do quadro, marca a até 3 px do toque; cancelar', ab && q.dentro && perto && fechou, JSON.stringify({ q, ab, mc, perto, fechou }));
  };
  await marcaNoLugar70('toque 70% x 30%');
  // repete com "3,52" em foco acima do desenho, imitando o E13c (sem âncora de rolagem do Chrome)
  await p.addStyleTag({ content: '*{overflow-anchor:none!important}' });
  await p.fill('#med-i_altu0001-comp', '3,52');
  await marcaNoLugar70('toque 70% x 30% com "3,52" em foco');
  await p.fill('#med-i_altu0001-comp', '2600');
  await p.press('#med-i_altu0001-comp', 'Enter');
  const v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho de cômodo sem itens');
  const n0 = A.medOps(A.M.ctl).length;
  const svgAntes = await svgPos(p);
  await p.touchscreen.tap(v.x, v.y);
  const abriu = await A.espera(() => escolhaAberta(p), ESPERA);
  const tipos = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-escolha [data-action="med-frente-tipo"]')).map((b) => b.dataset.tipo));
  const mc = await marcaCentro(p);
  // a tela rola para o desenho ao abrir a escolha: a posição se compara dentro do quadro do desenho
  const svgDepois = await svgPos(p);
  const perto = !!mc && Math.abs((mc.x - svgDepois.x) - (v.x - svgAntes.x)) <= 3 && Math.abs((mc.y - svgDepois.y) - (v.y - svgAntes.y)) <= 3;
  A.ok('E22' + tag + ' toque em lugar vazio: escolha com os 11 tipos na ordem de MED_TIPOS_PONTO, e a marca a até 3 px do toque', abriu && JSON.stringify(tipos) === JSON.stringify(TIPOS_ORDEM) && perto, JSON.stringify({ v, abriu, tipos, marca: mc }));
  // Água fria: uma gravação só, com t, tipo e parede A, sem dist nem altura; o cartão abre
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]');
  const cartao = await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao input[id$="-dist"]')), ESPERA);
  await A.espera(() => A.medOps(A.M.ctl).length > n0, 8000);
  await A.sleep(500);
  const novas = A.medOps(A.M.ctl).slice(n0);
  const nova = novas.length === 1 && novas[0].op === 'update' ? novas[0].data : null;
  const id = nova ? Object.keys(nova)[0] : null;
  const reg = id ? nova[id] : null;
  const limpo = !!reg && reg.t === 'ponto' && reg.tipo === 'agua_fria' && reg.parede === 'A' && !('dist' in reg) && !('altura' in reg);
  A.ok('E22' + tag + ' Água fria: uma gravação só, com t, tipo e parede A, sem dist nem altura; o cartão abre', !!id && cartao && limpo, JSON.stringify({ gravacoes: novas.length, nova, cartao }));
  // o ponto novo está em "Sem medida" e a marca continua
  const sem = await p.evaluate(() => { const e = document.querySelector('#med-frente .med-frente-sem'); return e ? e.textContent : ''; });
  const marcaSegue = await marcaAberta(p);
  A.ok('E22' + tag + ' o ponto novo está em "Sem medida:" e a marca continua', !!id && sem.indexOf('Sem medida:') >= 0 && sem.indexOf('Água fria') >= 0 && marcaSegue, JSON.stringify({ sem, marcaSegue }));
  // fechar sem digitar: o servidor tem o ponto só com tipo e parede; a tira "Sem medida:" mostra o botão dele; tocar nele abre o cartão com dist habilitado
  await tocaBotao(p, '[data-action="med-frente-fechar"]');
  const soServidor = await A.doc(cid, (x) => !!x[id] && x[id].t === 'ponto' && x[id].tipo === 'agua_fria' && x[id].parede === 'A' && !('dist' in x[id]) && !('altura' in x[id]));
  const botaoSem = await A.espera(() => p.evaluate((i) => !!document.querySelector('#med-frente .med-frente-sem [data-action="med-frente-abre"][data-item="' + i + '"]'), id), ESPERA);
  await tocaBotao(p, '#med-frente .med-frente-sem [data-action="med-frente-abre"][data-item="' + id + '"]');
  const cartaoSem = await A.espera(() => p.evaluate((i) => { const d = document.querySelector('#med-frente-cartao #med-' + i + '-dist'); return !!d && !d.readOnly; }, id), ESPERA);
  A.ok('E22' + tag + ' fechar sem digitar: servidor com o ponto sem dist nem altura; "Sem medida:" tem o botão dele; tocar abre o cartão com dist habilitado', !!soServidor && botaoSem && cartaoSem, JSON.stringify({ soServidor: !!soServidor, botaoSem, cartaoSem }));
  // 600 e 1100: o servidor tem os dois, o círculo vai a 600/3520 e o cartão diz "= 2920 mm do canto direito"
  await digita(p, '#med-' + id + '-dist', '600');
  await digita(p, '#med-' + id + '-altura', '1100');
  const gravou = await A.doc(cid, (x) => !!x[id] && x[id].dist === 600 && x[id].altura === 1100);
  const circ = await esperaCirculoX(p, id, 600, 3520);
  const canto = await A.espera(async () => ((await textoCanto(p, id)) || '').indexOf('= 2920 mm do canto direito') >= 0, ESPERA);
  const unico = await p.evaluate((i) => document.querySelectorAll('#med-' + i + '-dist').length, id);
  A.ok('E22' + tag + ' 600 e 1100: servidor com 600 e 1100, círculo a 600/3520, "= 2920 mm do canto direito"; um só #med-<id>-dist', !!gravou && circ && canto && unico === 1, JSON.stringify({ gravou: !!gravou, circ, canto: await textoCanto(p, id), unico }));
  // rascunho: com 600 gravado, 3,6 é recusado e o canto fica vazio (não a conta do 600)
  await digita(p, '#med-' + id + '-dist', '3,6');
  const cantoVazio = await A.espera(async () => (await textoCanto(p, id)) === '', ESPERA);
  A.ok('E22' + tag + ' rascunho: 3,6 recusado com 600 gravado deixa o canto vazio', cantoVazio, JSON.stringify(await textoCanto(p, id)));
  // 3600 passa da parede de 3520
  await digita(p, '#med-' + id + '-dist', '3600');
  const passa = await A.espera(async () => ((await textoCanto(p, id)) || '').indexOf('Passa da parede: confira.') >= 0, ESPERA);
  A.ok('E22' + tag + ' 3600 na parede de 3520: "Passa da parede: confira."', passa, JSON.stringify(await textoCanto(p, id)));
  // fechar: a marca some
  await tocaBotao(p, '[data-action="med-frente-fechar"]');
  const someMarca = await A.espera(async () => !(await marcaAberta(p)), ESPERA);
  A.ok('E22' + tag + ' fechar o cartão: a marca some', someMarca, JSON.stringify({ someMarca }));
  semErro(ana, 'E22' + tag);
};

// ----- E23: cancelar, toque duplo e trocar de aba com a escolha aberta (F3a, D4) -----
const E23 = (tag, larg, alt) => async () => {
  const nome = 'E23 Cancela' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const pontosNoServidor = async (tipo) => { const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid); return d ? Object.keys(d).filter((k) => d[k] && d[k].t === 'ponto' && (!tipo || d[k].tipo === tipo)).length : -1; };
  // (a) cancelar: não grava nada e tira a escolha e a marca
  let v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho');
  await p.touchscreen.tap(v.x, v.y);
  await A.espera(() => escolhaAberta(p), ESPERA);
  const n0 = A.medOps(A.M.ctl).length;
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-cancela"]');
  const sumiu = await A.espera(async () => !(await escolhaAberta(p)) && !(await marcaAberta(p)), ESPERA);
  await A.sleep(800);
  const gravCancel = A.medOps(A.M.ctl).length - n0;
  const pontosCancel = await pontosNoServidor();
  A.ok('E23' + tag + ' cancelar: nenhuma gravação, nenhum ponto, escolha e marca somem', sumiu && gravCancel === 0 && pontosCancel === 0, JSON.stringify({ sumiu, gravCancel, pontosCancel }));
  // abre a escolha tocando num lugar vazio (de novo, a cada caso)
  const abrirEscolha = async () => {
    const q = await lugarVazio(p);
    if (!q) throw new Error('sem lugar vazio no desenho');
    await p.touchscreen.tap(q.x, q.y);
    await A.espera(() => escolhaAberta(p), ESPERA);
  };
  // cancela só se a escolha estiver aberta (o caso pode ter fechado sozinho)
  const cancelaSeAberta = async () => {
    if (await escolhaAberta(p)) await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-cancela"]');
    await A.espera(async () => !(await escolhaAberta(p)), ESPERA);
  };
  // (b1) toque duplo de verdade em parede vazia: o segundo toque cai num botão de tipo que a escolha acabou de mostrar.
  // Mede o "Tomada" com a escolha aberta, cancela, e acha uma rolagem do painel em que um ponto dentro da moldura (6 px de folga, na janela) cai nesse botão.
  // A janela é a mesma na medida e no toque. Sem rolagem que sirva com 714 px, tenta 900 px; se nem assim, o caso falha e não prova a tela.
  let T = null, botaoAntes = null;
  for (const alt of [714, 900]) {
    if (alt !== 714) await p.setViewportSize({ width: 402, height: alt });
    await abrirEscolha();
    const tom = await p.evaluate(() => { const b = document.querySelector('#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="tomada"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await cancelaSeAberta();
    if (!tom) continue;
    const achou = await p.evaluate((q) => {
      const s = document.getElementById('med-frente-svg'), pa = s && s.closest('.panel'), mol = document.querySelector('#med-frente-svg rect.med-f-parede');
      if (!pa || !mol || !(q.x >= 0 && q.x <= window.innerWidth && q.y >= 0 && q.y <= window.innerHeight)) return false;
      for (let y = 0; y <= pa.scrollHeight; y += 4) {
        pa.scrollTop = y;
        const r = mol.getBoundingClientRect();
        if (!(q.x >= r.left + 6 && q.x <= r.right - 6 && q.y >= r.top + 6 && q.y <= r.bottom - 6)) continue;
        const e = document.elementFromPoint(q.x, q.y);
        if (e && s.contains(e) && !e.closest('[data-frente-item],[data-frente-sigla],.med-f-cota')) return true;
      }
      return false;
    }, tom);
    if (achou) { T = tom; botaoAntes = tom; break; }
  }
  if (!T) throw new Error('(b1) nenhuma rolagem põe um ponto dentro da moldura no botão "Tomada", nem com janela de 900 px: PARE e relate');
  const n1 = A.medOps(A.M.ctl).length;
  await p.touchscreen.tap(T.x, T.y);
  // sob o dedo, logo depois do 1º toque (sem espera)
  const diagSob = await p.evaluate((q) => { const e = document.elementFromPoint(q.x, q.y); const a = e ? e.closest('[data-action]') : null; const t = e ? e.closest('[data-action="med-frente-tipo"]') : null; return { tag: e ? e.tagName : null, classe: e ? String(e.getAttribute('class') || '') : null, acao: a ? a.getAttribute('data-action') : null, tipo: t ? t.dataset.tipo : null }; }, T);
  const sob = diagSob.tipo;
  if (sob === null) {
    const depois = await p.evaluate(() => { const b = document.querySelector('#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="tomada"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    console.log('   E23 (b1) diagnóstico sob o dedo: ' + JSON.stringify({ diagSob, T, botaoAntes, botaoDepois: depois }));
  }
  await p.touchscreen.tap(T.x, T.y);
  await A.sleep(1500);
  const abertaB1 = await escolhaAberta(p);
  const gravouB1 = A.medOps(A.M.ctl).length - n1;
  A.ok('E23' + tag + ' (b1) parede vazia: entre os toques o dedo está num botão de tipo (' + sob + '); depois do segundo, nada é gravado em 1,5 s e a escolha continua aberta', sob !== null && abertaB1 && gravouB1 === 0, JSON.stringify({ T, diagSob, abertaB1, gravouB1 }));
  // (b4) teclado no mesmo estado do b1 (toque duplo, escolha aberta), 1,2 s depois: foco em "Cancelar" pelo DOM e Enter fecham a escolha.
  // Com o limite de 1 s no medFrenteCedo, o pointerdown do segundo toque não barra mais o Enter.
  await A.sleep(1200);
  const abertaB4 = await escolhaAberta(p);
  await p.evaluate(() => { const b = document.querySelector('#med-frente-escolha [data-action="med-frente-cancela"]'); if (b) b.focus(); });
  await p.keyboard.press('Enter');
  const fechouB4 = await A.espera(async () => !(await escolhaAberta(p)), ESPERA);
  A.ok('E23' + tag + ' (b4) toque duplo e, 1,2 s depois, teclado: foco em "Cancelar" e Enter fecham a escolha', abertaB4 && fechouB4, JSON.stringify({ abertaB4, fechouB4 }));
  await cancelaSeAberta();
  // (b2) dois toques seguidos em "Água fria", no mesmo lugar: uma gravação só, um ponto só, cartão aberto no fim
  await abrirEscolha();
  // o primeiro toque é de um dedo novo: vem depois dos 400 ms da abertura da escolha; os dois toques seguintes, sem espera
  await A.sleep(450);
  const agua = await p.evaluate(() => { const b = document.querySelector('#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const n2 = A.medOps(A.M.ctl).length;
  await p.touchscreen.tap(agua.x, agua.y);
  await p.touchscreen.tap(agua.x, agua.y);
  await A.espera(() => cartaoAberto(p), ESPERA);
  await A.espera(() => A.medOps(A.M.ctl).length > n2, 8000);
  await A.sleep(1500);
  const duplo = A.medOps(A.M.ctl).slice(n2);
  const aguaNoServidor = await pontosNoServidor('agua_fria');
  const cartaoFim = await cartaoAberto(p);
  A.ok('E23' + tag + ' (b2) dois toques em "Água fria": uma gravação só, um ponto só no servidor, cartão aberto no fim', duplo.length === 1 && aguaNoServidor === 1 && cartaoFim, JSON.stringify({ gravacoes: duplo.length, aguaNoServidor, cartaoFim }));
  // (b3) teclado: com a escolha aberta, foco em "Cancelar" e Enter logo em seguida (sem espera): a escolha fecha
  await abrirEscolha();
  await p.evaluate(() => document.querySelector('#med-frente-escolha [data-action="med-frente-cancela"]').focus());
  await p.keyboard.press('Enter');
  const fechouB3 = await A.espera(async () => !(await escolhaAberta(p)), ESPERA);
  A.ok('E23' + tag + ' (b3) teclado: Enter em "Cancelar" fecha a escolha logo depois de focar', fechouB3, JSON.stringify({ fechouB3 }));
  // (c) trocar de aba com a escolha aberta: a escolha e a marca somem
  v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho (c)');
  await p.touchscreen.tap(v.x, v.y);
  await A.espera(() => escolhaAberta(p), ESPERA);
  await vaiAba(p, 'B');
  const somemAba = await A.espera(async () => !(await escolhaAberta(p)) && !(await marcaAberta(p)), ESPERA);
  A.ok('E23' + tag + ' trocar de aba com a escolha aberta: a escolha e a marca somem', somemAba, JSON.stringify({ somemAba }));
  semErro(ana, 'E23' + tag);
};

// ----- E24: lista curta quando o toque pega mais de um item (F3a, D4) -----
const E24 = (tag, larg, alt) => async () => {
  const nome = 'E24 Lista' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 700, altura: 1100 },
    i_agua0003: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 800, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // toque no do meio (700): a lista com os três, "Marcar ponto novo" e "Cancelar"
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const c = await centroCirculo(p, 'i_agua0002');
  if (!c) throw new Error('ponto do meio não está no desenho');
  const r = await tocaSemEscolher(p, c.x, c.y);
  const titulos = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-escolha [data-action="med-frente-abre"]')).map((b) => ({ item: b.dataset.item, t: b.textContent.trim() })));
  const tresOk = ['i_agua0001', 'i_agua0002', 'i_agua0003'].every((i) => titulos.some((t) => t.item === i && t.t.indexOf('Água fria') >= 0));
  const botoes = await p.evaluate(() => ({ novo: !!document.querySelector('#med-frente-escolha [data-action="med-frente-novo"]'), cancela: !!document.querySelector('#med-frente-escolha [data-action="med-frente-cancela"]') }));
  A.ok('E24' + tag + ' toque no do meio: lista com os três títulos, "Marcar ponto novo" e "Cancelar"', !!r.lista && tresOk && botoes.novo && botoes.cancela, JSON.stringify({ toque: { x: c.x, y: c.y }, abriu: r.abriu, lista: r.lista, cartao: r.cartao, titulos, botoes }));
  // "Marcar ponto novo": escolha de tipo com a mesma marca; o ponto nasce na parede A
  const m1 = await marcaCentro(p);
  const n0 = A.medOps(A.M.ctl).length;
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-novo"]');
  const modoTipo = await A.espera(() => p.evaluate(() => document.querySelectorAll('#med-frente-escolha [data-action="med-frente-tipo"]').length === 11), ESPERA);
  const m2 = await marcaCentro(p);
  const mesma = !!m1 && !!m2 && Math.abs(m1.x - m2.x) <= 3 && Math.abs(m1.y - m2.y) <= 3;
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]');
  await A.espera(() => A.medOps(A.M.ctl).length > n0, ESPERA);
  const novas = A.medOps(A.M.ctl).slice(n0);
  const nasceA = novas.some((o) => o.data && Object.keys(o.data).some((k) => o.data[k] && o.data[k].t === 'ponto' && o.data[k].tipo === 'agua_fria' && o.data[k].parede === 'A'));
  A.ok('E24' + tag + ' "Marcar ponto novo": escolha de tipo com a mesma marca; o ponto nasce na parede A', modoTipo && mesma && nasceA, JSON.stringify({ modoTipo, m1, m2, nasceA }));
  // com a lista aberta, o Beto apaga o de 600: o item some da lista (ou tocar nele não abre cartão vazio), sem erro de página
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const c2 = await centroCirculo(p, 'i_agua0002');
  if (!c2) throw new Error('ponto do meio sumiu do desenho');
  const r2 = await tocaSemEscolher(p, c2.x, c2.y);
  await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, apagado: true });
  const removeu = await A.espera(() => apagadoNaTela(p, cid, 'i_agua0001'), ESPERA);
  await A.sleep(800);
  // a lista é lida antes do toque no botão apagado (o toque pode fechar a lista)
  const listaApagado = await p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-escolha [data-action="med-frente-abre"]')).map((b) => b.dataset.item));
  const botaoAinda = await p.evaluate(() => !!document.querySelector('#med-frente-escolha [data-action="med-frente-abre"][data-item="i_agua0001"]'));
  if (botaoAinda) await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-abre"][data-item="i_agua0001"]').catch(() => {});
  await A.sleep(800);
  const depois = await p.evaluate(() => ({ lista: Array.from(document.querySelectorAll('#med-frente-escolha [data-action="med-frente-abre"]')).map((b) => b.dataset.item), cartao: !!document.querySelector('#med-frente-cartao [id^="med-i_agua0001-"]'), toast: (() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : null; })() }));
  const listaOk = JSON.stringify(listaApagado.slice().sort()) === JSON.stringify(['i_agua0002', 'i_agua0003']);
  A.ok('E24' + tag + ' Beto apaga o de 600 com a lista aberta: a lista fica com i_agua0002 e i_agua0003, e o toque nele não abre cartão vazio', !!r2.lista && removeu && listaOk && !depois.cartao && depois.lista.indexOf('i_agua0001') < 0, JSON.stringify({ lista0: r2.lista, removeu, listaApagado, botaoAinda, depois }));
  semErro(ana, 'E24' + tag);
};

// ----- E29: sessão vencida com a escolha aberta (F3, revisão): nada se grava, nenhum ponto no servidor, a tela pede para entrar de novo -----
// Sessão vencida aqui: a tela cobre o cômodo com a caixa de entrar e a faixa #med-faixa passa a dizer "Entre de novo". Testa-se um dos dois (o diagnóstico diz qual).
const E29 = (tag, larg, alt) => async () => {
  const nome = 'E29 Sessao' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho');
  await p.touchscreen.tap(v.x, v.y);
  await A.espera(() => escolhaAberta(p), ESPERA);
  const n0 = A.medOps(A.M.ctl).length;
  // vence a sessão como o V22 (conferir): cookies limpos e /api/sessao responde que a sessão acabou
  await ana.ctx.clearCookies();
  await p.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
  const ler = () => p.evaluate(() => {
    const f = document.getElementById('med-faixa');
    const pw = Array.from(document.querySelectorAll('input[type=password]')).filter((i) => i.offsetParent !== null).length;
    const t = document.getElementById('toast');
    return { faixa: f ? f.textContent : null, caixaVisivel: pw > 0, toast: t && !t.hidden ? t.textContent : null, escolha: !!document.getElementById('med-frente-escolha') };
  });
  const percebeu = await A.espera(async () => { const d = await ler(); return (!!d.faixa && d.faixa.indexOf('Entre de novo') >= 0) || d.caixaVisivel; }, 15000);
  const diag = await ler();
  console.log('   E29 diagnóstico: ' + JSON.stringify(diag));
  const faixaOk = !!diag.faixa && diag.faixa.indexOf('Entre de novo') >= 0;
  // aciona o botão do tipo pelo DOM: a caixa de entrar pode cobrir o botão
  await p.evaluate(() => { const b = document.querySelector('#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]'); if (b) b.click(); });
  await A.sleep(1500);
  const gravou = A.medOps(A.M.ctl).length - n0;
  const pontos = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const nPontos = pontos ? Object.keys(pontos).filter((k) => pontos[k] && pontos[k].t === 'ponto').length : -1;
  A.ok('E29' + tag + ' sessão vencida com a escolha aberta: a tela pede para entrar de novo (' + (faixaOk ? '#med-faixa' : 'caixa de entrar') + '), nenhuma gravação nova, nenhum ponto no servidor', percebeu && (faixaOk || diag.caixaVisivel) && gravou === 0 && nPontos === 0, JSON.stringify({ percebeu, faixaOk, caixaVisivel: diag.caixaVisivel, gravou, nPontos }));
  semErro(ana, 'E29' + tag);
};

// ----- E25: sem internet, marcar e digitar; ao religar, o servidor recebe tudo em até 60 s (F3a) -----
const E25 = (tag, larg, alt) => async () => {
  const nome = 'E25 Sem internet' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  A.M.ctl.cortado = true;
  try {
    const v = await lugarVazio(p);
    if (!v) throw new Error('sem lugar vazio no desenho');
    await p.touchscreen.tap(v.x, v.y);
    await A.espera(() => escolhaAberta(p), ESPERA);
    await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]');
    await A.espera(() => p.evaluate(() => !!document.querySelector('#med-frente-cartao input[id$="-dist"]')), ESPERA);
    const id = await idDoCartaoNovo(p);
    await digita(p, '#med-' + id + '-dist', '600');
    await digita(p, '#med-' + id + '-altura', '1100');
    const desenhou = await esperaCirculoX(p, id, 600, 3520);
    const antesDoReligar = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
    const servidorSem = !(antesDoReligar && antesDoReligar[id] && antesDoReligar[id].dist === 600);
    A.ok('E25' + tag + ' sem internet: o desenho mostra o ponto em 600/3520 e o servidor ainda não tem o 600', !!id && desenhou && servidorSem, JSON.stringify({ id, desenhou, servidorSem }));
    A.M.ctl.cortado = false;
    const chegou = await A.doc(cid, (x) => !!x[id] && x[id].t === 'ponto' && x[id].tipo === 'agua_fria' && x[id].parede === 'A' && x[id].dist === 600 && x[id].altura === 1100, 60000);
    A.ok('E25' + tag + ' religar: o servidor recebe tipo, parede A, 600 e 1100 em até 60 s', !!chegou, JSON.stringify(chegou && chegou[id] ? chegou[id] : null));
  } finally {
    A.M.ctl.cortado = false;
  }
  semErro(ana, 'E25' + tag);
};

// ----- E26: 200 itens (aviso, sem escolha) e demonstração só leitura (F3a) -----
const E26 = (tag, larg, alt) => async () => {
  const nome = 'E26 Limite' + tag;
  const pid = A.projetoDaVez();
  const comp = { A: 3520, B: 2610, C: 3520, D: 2600 };
  const itens = base();
  const pontos = 200 - Object.keys(itens).length; // mesmo montagem do E19: 200 itens
  for (let k = 0; k < pontos; k++) {
    const letra = 'ABCD'[k % 4];
    itens['i_agua' + String(k).padStart(4, '0')] = { t: 'ponto', tipo: 'agua_fria', parede: letra, dist: 100 + ((k * 37) % (comp[letra] - 200)), altura: 1100 };
  }
  await A.semeiaComodo(nome, pid, {}, itens);
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio com 200 itens');
  const n0 = A.medOps(A.M.ctl).length;
  await p.touchscreen.tap(v.x, v.y);
  const aviso = await A.espera(() => p.evaluate(() => { const t = document.getElementById('toast'); return !!t && !t.hidden && t.textContent.indexOf('Este cômodo chegou a 200 itens. Crie outro cômodo para continuar.') >= 0; }), ESPERA);
  await A.sleep(400);
  const escolha = await escolhaAberta(p);
  const marca = await marcaAberta(p);
  const gravou = A.medOps(A.M.ctl).length - n0;
  A.ok('E26' + tag + ' 200 itens: toque em lugar vazio mostra o aviso e não abre escolha nem marca', aviso && !escolha && !marca && gravou === 0, JSON.stringify({ aviso, escolha, marca, gravou }));
  semErro(ana, 'E26' + tag + ' com 200 itens');
  // demonstração só leitura: semeia dois pontos juntos e um sem medida no primeiro cômodo (como o E10)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-f3b-'));
  const pagina = A.preparaPagina(tmp, true);
  const pd = await A.abreDemo(pagina);
  const erros = [];
  pd.on('pageerror', (e) => erros.push(e.message));
  await abreFichaDemoQualquer(pd);
  await fechaFichaDemo(pd);
  const nomeDemo = await pd.evaluate(() => {
    const S = window.__estado();
    const c = (S.medicoes || []).find((x) => x && typeof x === 'object' && !x.excluido);
    if (!c) return null;
    if (!Object.keys(c).some((k) => c[k] && c[k].t === 'parede' && c[k].rot === 'A')) c.i_parede_a = { t: 'parede', rot: 'A', comp: 3000 };
    c.i_dup0001 = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300 };
    c.i_dup0002 = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 510, altura: 300 };
    c.i_sem0001 = { t: 'ponto', tipo: 'tomada', parede: 'A' };
    return c.nome || '';
  });
  if (nomeDemo === null) throw new Error('demonstração sem cômodo para semear');
  await abreFichaDemoQualquer(pd);
  await pd.locator('#ficha-med .med-comodo', { hasText: nomeDemo }).first().tap({ timeout: ESPERA });
  await pd.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const v2 = await lugarVazio(pd);
  if (!v2) throw new Error('sem lugar vazio na demonstração');
  await pd.touchscreen.tap(v2.x, v2.y);
  await A.sleep(1000);
  const nada = !(await escolhaAberta(pd)) && !(await marcaAberta(pd)) && !(await pd.evaluate(() => !!document.getElementById('med-frente-cartao')));
  const cd = await centroCirculo(pd, 'i_dup0001');
  if (!cd) throw new Error('i_dup0001 não está no desenho da demonstração');
  const rd = await tocaSemEscolher(pd, cd.x, cd.y);
  const listaSemNovo = !!rd.lista && rd.lista.length >= 2 && !(await pd.evaluate(() => !!document.querySelector('#med-frente-escolha [data-action="med-frente-novo"]')));
  A.ok('E26' + tag + ' só leitura: toque em lugar vazio não faz nada; a lista curta de dois itens não tem "Marcar ponto novo"', nada && listaSemNovo, JSON.stringify({ nada, lista: rd.lista }));
  await tocaBotao(pd, '#med-frente-escolha [data-action="med-frente-cancela"]');
  await tocaBotao(pd, '#med-frente .med-frente-sem [data-action="med-frente-abre"][data-item="i_sem0001"]');
  const travado = await A.espera(() => pd.evaluate(() => !!document.getElementById('med-frente-cartao')), ESPERA);
  const ro = await pd.evaluate(() => { const c = document.getElementById('med-frente-cartao'); if (!c) return null; const campos = Array.from(c.querySelectorAll('input,select,textarea')); return { campos: campos.length, travados: campos.every((e) => e.readOnly || e.disabled), remover: c.querySelectorAll('[data-action="med-remover"]').length }; });
  A.ok('E26' + tag + ' só leitura: a tira "Sem medida" abre o cartão travado, sem Remover', travado && !!ro && ro.campos > 0 && ro.travados && ro.remover === 0, JSON.stringify(ro));
  A.ok('E26' + tag + ' sem erro de página na demonstração', erros.length === 0, erros.join(' | '));
};

// ----- E27: o servidor recusa o ponto novo (422): aviso, o ponto some da lista e do cartão, sem erro de página (F3a) -----
const E27 = (tag, larg, alt) => async () => {
  const nome = 'E27 Recusa' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base());
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  let recusas = 0, tentativas = 0;
  await p.route(/\/api\/op/, async (rota) => {
    let o = null;
    try { o = JSON.parse(rota.request().postData() || 'null'); } catch (e) { o = null; }
    const d = o && o.data ? Object.values(o.data)[0] : null;
    if (d && d.t === 'ponto' && d.tipo === 'agua_fria' && d.parede === 'A' && !('dist' in d)) tentativas++;
    if (recusas === 0 && d && d.t === 'ponto' && d.tipo === 'agua_fria' && d.parede === 'A' && !('dist' in d)) {
      recusas++;
      return rota.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ erro: 'recusado pelo servidor (teste)' }) });
    }
    return rota.continue();
  });
  const v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho');
  await p.touchscreen.tap(v.x, v.y);
  await A.espera(() => escolhaAberta(p), ESPERA);
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-tipo"][data-tipo="agua_fria"]');
  // o aviso sai logo depois do toque no tipo: o #toast visível ou outro role="status", sempre com o texto da recusa (avisoTela, em web/shim.js)
  const avisoRecusa = () => p.evaluate(() => {
    const t = document.getElementById('toast');
    const s = Array.from(document.querySelectorAll('[role="status"]')).filter((e) => e !== t).concat(t && !t.hidden ? [t] : []).map((e) => e.textContent.trim()).find((x) => x.indexOf('Medida não gravada: recusado pelo servidor (teste)') >= 0);
    return s || null;
  });
  const aviso = await A.espera(async () => !!(await avisoRecusa()), 8000);
  const txtAviso = await avisoRecusa();
  const recusou = await A.espera(() => recusas === 1, ESPERA);
  await A.sleep(6000);
  const h4s = await p.evaluate(() => Array.from(document.querySelectorAll('#ficha-med .med-parede h4')).map((h) => h.textContent));
  const faixa = await p.evaluate(() => { const f = document.getElementById('med-faixa'); return f ? f.textContent : ''; });
  const faixaOk = faixa.indexOf('O servidor não aceitou 1 alteração') >= 0;
  const noServidor = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const aguaNoServidor = noServidor ? Object.keys(noServidor).filter((k) => noServidor[k] && noServidor[k].t === 'ponto' && noServidor[k].tipo === 'agua_fria').length : -1;
  const estado = await p.evaluate(() => ({
    cartao: !!document.getElementById('med-frente-cartao'),
    naFicha: Array.from(document.querySelectorAll('#ficha-med .med-parede h4')).some((h) => h.textContent.indexOf('Água fria') >= 0),
    naTira: (() => { const e = document.querySelector('#med-frente .med-frente-sem'); return !!e && e.textContent.indexOf('Água fria') >= 0; })(),
  }));
  // a linha "Água fria" da ficha (a que nunca foi gravada) recebe 600 no campo dist: uma gravação, e a rota só recusou a primeira
  const idLinha = await p.evaluate(() => {
    const campo = Array.from(document.querySelectorAll('#ficha-med [data-campo="dist"][data-item]')).find((x) => {
      const h = x.closest('.med-parede');
      const t = h ? h.querySelector('h4') : null;
      return !!t && t.textContent.indexOf('Água fria') >= 0;
    });
    return campo ? campo.dataset.item : null;
  });
  if (idLinha) await digita(p, '#ficha-med [data-campo="dist"][data-item="' + idLinha + '"]', '600', 'Tab');
  const dist600 = async () => {
    const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
    return d ? Object.keys(d).filter((k) => d[k] && d[k].t === 'ponto' && d[k].tipo === 'agua_fria' && d[k].dist === 600) : [];
  };
  const gravou = await A.espera(async () => (await dist600()).length === 1, ESPERA);
  const depois = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const aguaDepois = depois ? Object.keys(depois).filter((k) => depois[k] && depois[k].t === 'ponto' && depois[k].tipo === 'agua_fria').length : -1;
  console.log('   E27 evidência: tentativas = ' + tentativas + '; aviso = ' + JSON.stringify(txtAviso) + '; faixa = ' + JSON.stringify(faixa) + '; títulos na ficha = ' + JSON.stringify(h4s) + '; pontos de água no servidor antes = ' + aguaNoServidor + ', depois de digitar 600 = ' + aguaDepois + '; linha = ' + idLinha);
  A.ok('E27' + tag + ' recusa do servidor: avisa, fecha o cartão e a linha fica na ficha para tentar de novo', recusou && tentativas === 1 && aviso && faixaOk && !estado.cartao && !estado.naTira && estado.naFicha && aguaNoServidor === 0 && !!idLinha && gravou && aguaDepois === 1, JSON.stringify({ recusas, tentativas, txtAviso, faixaOk, estado, aguaNoServidor, idLinha, gravou, aguaDepois }));
  semErro(ana, 'E27' + tag);
};

// ----- E28: 320 px, com a escolha de tipo e com a lista curta abertas: sem rolagem lateral e botões com 44 px ou mais (F3a) -----
const E28 = () => async () => {
  const pid = A.projetoDaVez();
  const vazio = 'E28 Vazio', lista = 'E28 Lista';
  await A.semeiaComodo(vazio, pid, {}, base());
  await A.semeiaComodo(lista, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 700, altura: 1100 },
  }));
  const ana = await aparelhoTela(320, 714);
  const p = ana.page;
  const botoes = () => p.evaluate(() => Array.from(document.querySelectorAll('#med-frente-escolha button')).map((b) => ({ txt: b.textContent.trim(), h: b.getBoundingClientRect().height })));
  // (a) escolha de tipo
  await A.abreComodo(p, vazio);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  const v = await lugarVazio(p);
  if (!v) throw new Error('sem lugar vazio no desenho de 320 px');
  await p.touchscreen.tap(v.x, v.y);
  await A.espera(() => escolhaAberta(p), ESPERA);
  const lay1 = await A.layout(p);
  const bt1 = await botoes();
  A.ok('E28 320 px, escolha de tipo: folga lateral 0 e todos os botões com 44 px ou mais', lay1.folga <= 0 && bt1.length === 12 && bt1.every((b) => b.h >= 44), JSON.stringify({ folga: lay1.folga, n: bt1.length, menores: bt1.filter((b) => b.h < 44) }));
  await tocaBotao(p, '#med-frente-escolha [data-action="med-frente-cancela"]');
  // (b) lista curta: toque entre os dois (600 e 700)
  await A.abreComodo(p, lista);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await p.locator('#med-frente-svg').scrollIntoViewIfNeeded();
  const c1 = await centroCirculo(p, 'i_agua0001'), c2 = await centroCirculo(p, 'i_agua0002');
  if (!c1 || !c2) throw new Error('pontos da lista não estão no desenho de 320 px');
  const r = await tocaSemEscolher(p, (c1.x + c2.x) / 2, c1.y);
  const lay2 = await A.layout(p);
  const bt2 = await botoes();
  A.ok('E28 320 px, lista curta: folga lateral 0 e todos os botões com 44 px ou mais', !!r.lista && lay2.folga <= 0 && bt2.length > 0 && bt2.every((b) => b.h >= 44), JSON.stringify({ lista: r.lista, folga: lay2.folga, n: bt2.length, menores: bt2.filter((b) => b.h < 44) }));
  semErro(ana, 'E28');
};

// ----- F5b: tubulação no cartão do ponto (painel "A tubulação passa por", faixas no desenho, conflito numerado) -----
// painel do cano de um ponto: revisão e valor mostrados, e os quatro botões (lado, ligado, altura em px)
const canoDoPainel = (page, id) => page.evaluate((i) => {
  const c = document.querySelector('.med-cano[data-item="' + i + '"]');
  if (!c) return null;
  const bts = Array.from(c.querySelectorAll('[data-action="med-cano-lado"]')).map((b) => ({ lado: b.dataset.lado, on: b.getAttribute('aria-pressed') === 'true', h: b.getBoundingClientRect().height }));
  return { rev: c.dataset.rev, valor: c.dataset.valor, bts, texto: c.textContent };
}, id);
// faixas do desenho: quantas há e a distância (px) da ponta mais alta da faixa até o topo da moldura
const faixasDoDesenho = (page) => page.evaluate(() => {
  const svg = document.getElementById('med-frente-svg');
  if (!svg) return null;
  const mol = svg.querySelector('rect.med-f-parede');
  const f = Array.from(svg.querySelectorAll('polyline.med-f-cano, line.med-f-cano'));
  const topo = mol ? mol.getBoundingClientRect().top : null;
  return { n: f.length, distTopo: f.length && topo !== null ? Math.min.apply(null, f.map((x) => x.getBoundingClientRect().top)) - topo : null };
});
// ops de cano que o aparelho mandou para um item de um cômodo (uma linha por envio)
const opsCano = (cid, id) => A.medOps(A.M.ctl).filter((o) => o.id === cid && o.data && o.data[id] && Object.prototype.hasOwnProperty.call(o.data[id], 'cano')).map((o) => o.data[id]);
// devolve o painel lido quando a condição chega à tela (null se não chegou em ESPERA ms)
const esperaPainel = async (page, id, teste) => {
  let c = null;
  const chegou = await A.espera(async () => { c = await canoDoPainel(page, id); return !!c && !!teste(c); }, ESPERA);
  return chegou ? c : null;
};
const btCano = (id, lado) => '.med-cano[data-item="' + id + '"] [data-lado="' + lado + '"]';
const legendaCano = (page) => page.evaluate(() => { const e = document.getElementById('med-frente'); return !!e && e.textContent.indexOf('Sem faixa não quer dizer que está livre') >= 0; });
// o conflito do campo cano aparece na página inteira (fora de #med-frente): procura o texto no corpo da página
const conflitoCano = (page) => page.evaluate(() => (document.body.innerText || '').indexOf('dois celulares anotaram') >= 0);

// ----- E30: um toque em Cima; Baixo; desligar Cima e Baixo -----
const E30 = (tag, larg, alt) => async () => {
  const nome = 'E30 Cano um toque' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  const antes = await canoDoPainel(p, 'i_agua0001');
  // Cima: uma gravação, cano 'cima', revVista igual ao data-rev lido antes do toque
  await tocaBotao(p, btCano('i_agua0001', 'cima'));
  const g1 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima', 15000);
  const o1 = opsCano(cid, 'i_agua0001');
  A.ok('E30' + tag + ' Cima: uma gravação só, cano "cima", revVista igual ao data-rev do painel antes do toque', !!g1 && o1.length === 1 && o1[0].cano === 'cima' && o1[0].revVista === Number(antes.rev),
    JSON.stringify({ ops: o1, revPainel: antes.rev }));
  const painel1 = await esperaPainel(p, 'i_agua0001', (c) => c.bts.find((b) => b.lado === 'cima' && b.on));
  const f1 = await faixasDoDesenho(p);
  A.ok('E30' + tag + ' Cima: botão com aria-pressed true, faixa do ponto ao teto (até 2 px), linha "Cima: sobe até o teto" e legenda', !!painel1 && f1.n === 1 && f1.distTopo !== null && Math.abs(f1.distTopo) <= 2 && painel1.texto.indexOf('Cima: sobe até o teto') >= 0 && (await legendaCano(p)),
    JSON.stringify({ f1, texto: painel1 ? painel1.texto : null }));
  A.ok('E30' + tag + ' botões de Cima, Baixo, Esquerda e Direita com 44 px ou mais', !!painel1 && painel1.bts.length === 4 && painel1.bts.every((b) => b.h >= 44), JSON.stringify(painel1 ? painel1.bts : null));
  // Baixo: cima+baixo, duas faixas
  await tocaBotao(p, btCano('i_agua0001', 'baixo'));
  const g2 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo', 15000);
  await esperaPainel(p, 'i_agua0001', (c) => c.bts.find((b) => b.lado === 'baixo' && b.on));
  const f2 = await faixasDoDesenho(p);
  A.ok('E30' + tag + ' Baixo: servidor "cima+baixo" e duas faixas no desenho', !!g2 && f2.n === 2, JSON.stringify({ g2: !!g2, f2 }));
  // desligar Cima: sobra baixo
  await tocaBotao(p, btCano('i_agua0001', 'cima'));
  const g3 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'baixo', 15000);
  A.ok('E30' + tag + ' desligar Cima: servidor "baixo"', !!g3, JSON.stringify(g3 && g3.i_agua0001 ? g3.i_agua0001.cano : null));
  // desligar Baixo: sem cano, "Não informado", sem legenda
  await tocaBotao(p, btCano('i_agua0001', 'baixo'));
  const g4 = await A.doc(cid, (d) => d.i_agua0001 && !d.i_agua0001.cano, 15000);
  const painel4 = await esperaPainel(p, 'i_agua0001', (c) => c.texto.indexOf('Não informado') >= 0);
  A.ok('E30' + tag + ' desligar Baixo: servidor sem cano, painel "Não informado", legenda some', !!g4 && !!painel4 && !(await legendaCano(p)),
    JSON.stringify({ semCano: !!g4, texto: painel4 ? painel4.texto : null }));
  const lay = await A.layout(p);
  A.ok('E30' + tag + ' sem rolagem lateral na página em ' + larg + ' px', lay.folga <= 0, JSON.stringify(lay));
  semErro(ana, 'E30' + tag);
};

// ----- E31: a marcação do colega não some; Esquerda depois dela não tem conflito -----
const E31 = (tag, larg, alt) => async () => {
  const nome = 'E31 Marcacao do colega' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  // Beto grava cima+baixo com a revisão atual; Ana não toca em nada
  await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima+baixo' });
  const sincroniza = await esperaPainel(p, 'i_agua0001', (c) => c.bts.find((b) => b.lado === 'baixo' && b.on) && c.bts.find((b) => b.lado === 'cima' && b.on));
  const f1 = await faixasDoDesenho(p);
  A.ok('E31' + tag + ' sem toque, o painel mostra Cima e Baixo ligados e o desenho tem duas faixas', !!sincroniza && f1.n === 2, JSON.stringify({ f1, bts: sincroniza ? sincroniza.bts : null }));
  // Ana liga Esquerda: cima+baixo+esquerda, sem conflito
  await tocaBotao(p, btCano('i_agua0001', 'esquerda'));
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo+esquerda', 15000);
  const f2 = await faixasDoDesenho(p);
  // a tela se atualiza a cada 2 s: espera a gravação chegar antes de dizer que não há conflito
  await A.sleep(2500);
  A.ok('E31' + tag + ' Esquerda: servidor "cima+baixo+esquerda", três faixas e nenhum conflito', !!g && f2.n === 3 && !(await conflitoCano(p)), JSON.stringify({ g: !!g, f2, conflito: await conflitoCano(p) }));
  semErro(ana, 'E31' + tag);
};

// ----- E39: "Cima" e "Baixo" com dois toques seguidos, sem espera -----
const E39 = (tag, larg, alt) => async () => {
  const nome = 'E39 Toques rapidos' + tag;
  const pid = A.projetoDaVez();
  const cid = await A.semeiaComodo(nome, pid, {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  // a tela ignora toque nos 400 ms depois de o cartão abrir (toque duplo, medFrenteCedo): espera 450 ms, como o tocaBotao
  await A.sleep(450);
  // os botões podem estar abaixo da dobra: rola até eles antes de medir (boundingBox dá posição fora da tela sem isso)
  await p.locator(btCano('i_agua0001', 'cima')).scrollIntoViewIfNeeded();
  await p.locator(btCano('i_agua0001', 'baixo')).scrollIntoViewIfNeeded();
  const bCima = await p.locator(btCano('i_agua0001', 'cima')).boundingBox();
  const bBaixo = await p.locator(btCano('i_agua0001', 'baixo')).boundingBox();
  await p.touchscreen.tap(bCima.x + bCima.width / 2, bCima.y + bCima.height / 2);
  await p.touchscreen.tap(bBaixo.x + bBaixo.width / 2, bBaixo.y + bBaixo.height / 2);
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo', 20000);
  const ops = opsCano(cid, 'i_agua0001');
  // a tela se atualiza a cada 2 s: espera a gravação chegar antes de dizer que não há conflito
  await A.sleep(2500);
  A.ok('E39' + tag + ' Cima e Baixo sem espera: servidor "cima+baixo", sem conflito', !!g && !(await conflitoCano(p)), JSON.stringify({ final: g ? g.i_agua0001.cano : null, ops, conflito: await conflitoCano(p) }));
  semErro(ana, 'E39' + tag);
};

// ----- F5b (cont.): E32 a E38 -----
const textoTodo = (page) => page.evaluate(() => document.body.innerText || '');
const botoesTodos = (page) => page.evaluate(() => Array.from(document.querySelectorAll('button')).map((b) => b.textContent.trim()).filter((t) => t));
const esperaTexto = (page, txt, ms) => A.espera(async () => (await textoTodo(page)).indexOf(txt) >= 0, ms || ESPERA);
// valores de cano que o servidor guardou em `antes` (linhas de conflito do campo cano)
const antesCano = async (cid, id) => {
  const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const it = d && d[id];
  return it && Array.isArray(it.antes) ? it.antes.filter((l) => l && l.campo === 'cano').map((l) => l.valor) : [];
};
// o cano no servidor: a string, null (apagado) ou undefined (campo ausente)
const canoServidor = async (cid, id) => { const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid); return d && d[id] ? d[id].cano : null; };
// corta só as leituras da tela (a cópia de Ana fica antiga); a escrita do Beto vai direto ao servidor
const cortaLeitura = (on) => { A.M.ctl.segura = on ? /^\/api\/(?!op)/ : null; };
// formas dos canos no desenho: polyline (com a contagem de pontos e a caixa), linha falta/passa e os textos
const formaCanos = (page) => page.evaluate(() => {
  const svg = document.getElementById('med-frente-svg');
  if (!svg) return null;
  const mol = svg.querySelector('rect.med-f-parede');
  const m = mol ? mol.getBoundingClientRect() : null;
  const pl = Array.from(svg.querySelectorAll('polyline.med-f-cano')).map((x) => { const b = x.getBoundingClientRect(); return { pontos: x.getAttribute('points').trim().split(/\s+/).length, left: b.left, right: b.right, top: b.top }; });
  const ls = Array.from(svg.querySelectorAll('line.med-f-cano')).map((x) => ({ falta: x.classList.contains('falta'), passa: x.classList.contains('passa') }));
  const txt = Array.from(svg.querySelectorAll('.med-f-cano-txt')).map((x) => x.textContent.trim());
  return { mol: m ? { left: m.left, right: m.right, top: m.top } : null, pl, ls, txt };
});

// ----- E32: Ana com a cópia antiga (leitura cortada); Beto grava cima+baixo; Ana liga Esquerda -----
const E32 = (tag, larg, alt) => async () => {
  const nome = 'E32 Antes da copia' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  cortaLeitura(true);
  try {
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima+baixo' });
    await A.sleep(800);
    await tocaBotao(p, btCano('i_agua0001', 'esquerda'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+esquerda', 15000);
    const antes = await antesCano(cid, 'i_agua0001');
    A.ok('E32' + tag + ' com a cópia antiga, Esquerda manda "cima+esquerda": servidor com cima+esquerda e uma linha de antes com cima+baixo, nunca cima+baixo+esquerda',
      !!g && g.i_agua0001.cano === 'cima+esquerda' && antes.indexOf('cima+baixo') >= 0 && !(await canoServidor(cid, 'i_agua0001') === 'cima+baixo+esquerda'),
      JSON.stringify({ cano: g ? g.i_agua0001.cano : null, antes }));
    cortaLeitura(false);
    const chegou = await esperaTexto(p, 'dois celulares anotaram');
    const txt = await textoTodo(p);
    const bts = await botoesTodos(p);
    A.ok('E32' + tag + ' conflito: "Opção 1 (a que ficou): sobe até o teto; vai para a esquerda até o canto esquerdo" e "Opção 2: sobe até o teto; desce até o piso"',
      chegou && txt.indexOf('Opção 1 (a que ficou): sobe até o teto') >= 0 && txt.indexOf('vai para a esquerda até o canto esquerdo') >= 0 && txt.indexOf('Opção 2: sobe até o teto; desce até o piso') >= 0,
      JSON.stringify({ chegou, trecho: txt.slice(txt.indexOf('dois celulares') - 20, txt.indexOf('dois celulares') + 260) }));
    // A6: quem anotou cada opção; os nomes são os logins do apoio (A.USUARIO e A.BETO)
    A.ok('E32' + tag + ' A6 quem anotou: "Opção 1: ' + A.USUARIO + '" e "Opção 2: Beto Teste" no texto do conflito', txt.indexOf('Opção 1: ' + A.USUARIO) >= 0 && txt.indexOf('Opção 2: Beto Teste') >= 0,
      JSON.stringify(txt.slice(txt.indexOf('dois celulares') - 5, txt.indexOf('dois celulares') + 300)));
    A.ok('E32' + tag + ' conflito: botões "Manter a opção 1" e "Voltar para a opção 2"', bts.indexOf('Manter a opção 1') >= 0 && bts.indexOf('Voltar para a opção 2') >= 0, JSON.stringify(bts));
    await tocaBotao(p, 'button:text-is("Voltar para a opção 2")');
    const volta = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo', 15000);
    const fechou = await A.espera(async () => (await textoTodo(p)).indexOf('dois celulares anotaram') < 0, ESPERA);
    A.ok('E32' + tag + ' "Voltar para a opção 2" grava cima+baixo e fecha o conflito', !!volta && fechou, JSON.stringify({ volta: !!volta, fechou }));
  } finally {
    cortaLeitura(false);
  }
  semErro(ana, 'E32' + tag);
};

// ----- E33: três valores (atual e dois de outros celulares): Opção 1, 2 e 3 e três botões -----
const E33 = (tag, larg, alt) => async () => {
  const nome = 'E33 Tres valores' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  await A.escreveSemVer(cid, 'i_agua0001', { cano: 'cima+baixo' }, A.M.cookieBeto);
  await A.escreveSemVer(cid, 'i_agua0001', { cano: 'cima+direita' }, A.M.cookieBeto);
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  const chegou = await esperaTexto(p, 'dois celulares anotaram');
  const txt = await textoTodo(p);
  const bts = await botoesTodos(p);
  const frase = ['Opção 1 (a que ficou)', 'Opção 2', 'Opção 3'].every((s) => txt.indexOf(s) >= 0);
  const botoes = bts.indexOf('Manter a opção 1') >= 0 && bts.indexOf('Voltar para a opção 2') >= 0 && bts.indexOf('Voltar para a opção 3') >= 0;
  const semTexto = !bts.some((b) => b.indexOf('o texto atual') >= 0 || b.indexOf('o outro texto') >= 0);
  A.ok('E33' + tag + ' três valores: frase com Opção 1, 2 e 3; botões Manter a opção 1, Voltar para a opção 2 e 3; nenhum "o texto atual" nem "o outro texto"',
    chegou && frase && botoes && semTexto, JSON.stringify({ chegou, frase, botoes, semTexto, bts }));
  // o texto da Opção 3 na frase, e o valor que ele quer dizer: o canoPorExtenso da própria tela dá o texto de cada um dos três valores
  // textos esperados (fixos no teste): cima = "sobe até o teto" e cima+baixo = "sobe até o teto; desce até o piso" (como em E32);
  // cima+direita é o valor da Opção 1 (a que ficou), conferido pela própria frase
  const extensoDe = { 'cima+direita': 'sobe até o teto; vai para a direita até o canto direito', 'cima+baixo': 'sobe até o teto; desce até o piso', 'cima': 'sobe até o teto' };
  const candidatos = Object.keys(extensoDe);
  // A6: textos exatos da Opção 2 e da Opção 3 (com o ponto final da frase, para não casar com a linha de quem anotou)
  A.ok('E33' + tag + ' A6 textos exatos: "Opção 2: sobe até o teto." e "Opção 3: sobe até o teto; desce até o piso."',
    txt.indexOf('Opção 2: sobe até o teto.') >= 0 && txt.indexOf('Opção 3: sobe até o teto; desce até o piso.') >= 0, JSON.stringify(txt.slice(txt.indexOf('dois celulares') - 5, txt.indexOf('dois celulares') + 260)));
  // A6: quem anotou a Opção 3 é o Beto, e a Opção 2 não
  A.ok('E33' + tag + ' A6 quem anotou: "Opção 3: Beto Teste" e nenhum "Opção 2: Beto Teste"', txt.indexOf('Opção 3: Beto Teste') >= 0 && txt.indexOf('Opção 2: Beto Teste') < 0, JSON.stringify(txt.slice(txt.indexOf('dois celulares') - 5, txt.indexOf('dois celulares') + 400)));
  const seg1 = /Opção 1 \(a que ficou\): ([^.]+)/.exec(txt);
  const seg3 = /Opção 3: ([^.]+)/.exec(txt);
  const esperado = seg3 ? candidatos[candidatos.map((k) => extensoDe[k]).indexOf(seg3[1].trim())] : undefined;
  A.ok('E33' + tag + ' textos: Opção 1 é "' + extensoDe['cima+direita'] + '" e a Opção 3 é o de um dos três valores', !!seg1 && seg1[1].trim() === extensoDe['cima+direita'] && esperado !== undefined,
    JSON.stringify({ opcao1: seg1 ? seg1[1] : null, opcao3: seg3 ? seg3[1] : null, esperado }));
  await tocaBotao(p, 'button:text-is("Voltar para a opção 3")');
  const g = await A.doc(cid, (d) => d.i_agua0001 && esperado !== undefined && d.i_agua0001.cano === esperado, 15000);
  A.ok('E33' + tag + ' "Voltar para a opção 3" grava exatamente o valor da Opção 3 (' + esperado + ')', !!g, JSON.stringify({ esperado, cano: await canoServidor(cid, 'i_agua0001') }));
  semErro(ana, 'E33' + tag);
};

// ----- E34: caminho com curva gravado: polyline com dobras, linha escrita, sem "Faz curva" -----
const E34 = (tag, larg, alt) => async () => {
  const casos = [
    { k: 'curva', cano: 'cima:500>direita:800>cima', frase: 'sobe 500, vai 800 para a direita, sobe até o teto' },
    { k: 'falta', cano: 'cima:?>direita', frase: 'curva: medida?' },
    { k: 'passa', cano: 'cima:2000>direita', frase: 'passa da parede?' },
  ];
  for (const c of casos) {
    const nome = 'E34 Curva ' + c.k + tag;
    const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
      i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: c.cano },
    }));
    const ana = await aparelhoTela(larg, alt);
    const p = ana.page;
    await A.abreComodo(p, nome);
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await tocaItem(p, 'i_agua0001');
    // a frase da curva está no painel; a de falta e passa está na faixa (conferida abaixo), então aqui só se espera o painel
    const painel = await esperaPainel(p, 'i_agua0001', (x) => c.k !== 'curva' || x.texto.indexOf(c.frase) >= 0);
    const bts = await botoesTodos(p);
    const forma = await formaCanos(p);
    const m = await molduraDe(p);
    let ok = false;
    if (c.k === 'curva') {
      // os quatro vértices da polyline (atributo points, convertidos para tela pelo CTM do elemento) contra os mm da moldura:
      // x = left + mm/3520 * largura; y = base da moldura (piso) - mm/2600 * altura. O círculo do ponto (600/1100) prova a escala vertical.
      const vert = await p.evaluate(() => {
        const el = document.querySelector('#med-frente-svg polyline.med-f-cano');
        if (!el) return null;
        const ctm = el.getScreenCTM();
        return el.getAttribute('points').trim().split(/\s+/).map((par) => { const [x, y] = par.split(',').map(Number); const q = new DOMPoint(x, y).matrixTransform(ctm); return { x: q.x, y: q.y }; });
      });
      const mb = await p.evaluate(() => { const r = document.querySelector('#med-frente-svg rect.med-f-parede').getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; });
      const mm = [[600, 1100], [600, 1600], [1400, 1600], [1400, 2600]];
      const esperados = mm.map(([x, y]) => ({ x: mb.left + (x / 3520) * mb.width, y: mb.bottom - (y / 2600) * mb.height }));
      const cc = await centroCirculo(p, 'i_agua0001');
      const circuloOk = !!cc && Math.abs(cc.x - esperados[0].x) <= TOL && Math.abs(cc.y - esperados[0].y) <= TOL;
      console.log('   E34 vértices (px): ' + JSON.stringify(vert) + ' esperados: ' + JSON.stringify(esperados) + ' círculo: ' + JSON.stringify(cc));
      ok = !!painel && !!forma && forma.pl.length === 1 && !!vert && vert.length === 4 && circuloOk &&
        vert.every((v, i) => Math.abs(v.x - esperados[i].x) <= TOL && Math.abs(v.y - esperados[i].y) <= TOL);
    } else if (c.k === 'falta') {
      ok = !!painel && !!forma && forma.ls.length === 1 && forma.ls[0].falta && forma.txt.indexOf('curva: medida?') >= 0;
    } else {
      ok = !!painel && !!forma && forma.ls.length === 1 && forma.ls[0].passa && forma.txt.indexOf('passa da parede?') >= 0;
    }
    A.ok('E34' + tag + ' ' + c.k + ' (' + c.cano + '): linha escrita "' + c.frase + '", faixa certa e com botão "Faz curva"', ok && bts.indexOf('Faz curva') >= 0,
      JSON.stringify({ painel: painel ? painel.texto.slice(0, 200) : null, forma, mol: m, faz: bts.indexOf('Faz curva') >= 0 }));
    semErro(ana, 'E34' + tag + ' ' + c.k);
    await ana.ctx.close();
  }
};

// ----- E35: sem faixa, mas com painel e texto (ponto fora da parede, sem altura, sem parede) -----
const E35 = (tag, larg, alt) => async () => {
  const casos = [
    { k: 'fora', item: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3600, altura: 1100, cano: 'cima' }, frase: 'O ponto passa da parede: a tubulação não foi desenhada.', peloDesenho: true },
    { k: 'sem altura', item: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: null, cano: 'cima' }, frase: 'Cima: sobe até o teto', peloDesenho: true },
    { k: 'sem parede com cano', item: { t: 'ponto', tipo: 'agua_fria', parede: null, dist: 600, altura: 1100, cano: 'cima' }, frase: 'Escolha a parede para mudar.', peloDesenho: false },
    { k: 'sem parede e sem cano', item: { t: 'ponto', tipo: 'agua_fria', parede: null, dist: 600, altura: 1100 }, frase: '', peloDesenho: false },
  ];
  for (const c of casos) {
    const nome = 'E35 Sem faixa ' + c.k + tag;
    const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({ i_agua0001: c.item }));
    const ana = await aparelhoTela(larg, alt);
    const p = ana.page;
    await A.abreComodo(p, nome);
    if (c.peloDesenho) {
      await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
      await tocaItem(p, 'i_agua0001');
    } else {
      await A.sleep(1500); // sem parede não há desenho para tocar: o painel vem da lista da ficha
    }
    const painel = await esperaPainel(p, 'i_agua0001', (x) => !c.frase || x.texto.indexOf(c.frase) >= 0);
    const bts = painel ? painel.bts.length : -1;
    const forma = await formaCanos(p);
    const faixas = forma ? forma.pl.length + forma.ls.length : 0;
    const legenda = await legendaCano(p);
    let ok = !!painel && faixas === 0 && !legenda;
    if (c.k === 'fora') ok = ok && painel.texto.indexOf('O ponto passa da parede: a tubulação não foi desenhada.') >= 0 && painel.texto.indexOf('Cima: sobe até o teto') >= 0;
    if (c.k === 'sem altura') ok = ok && painel.texto.indexOf('Cima: sobe até o teto') >= 0;
    if (c.k === 'sem parede com cano') ok = ok && bts === 0;
    if (c.k === 'sem parede e sem cano') ok = !!painel && painel.texto.trim() === '' && bts === 0 && faixas === 0;
    A.ok('E35' + tag + ' ' + c.k + ': ' + (c.frase || 'painel vazio') + ', sem faixa' + (c.k === 'sem parede com cano' ? ' e sem botão' : ''), ok,
      JSON.stringify({ texto: painel ? painel.texto.slice(0, 200) : null, bts, faixas, legenda }));
    semErro(ana, 'E35' + tag + ' ' + c.k);
    await ana.ctx.close();
  }
};

// ----- E36: quem só lê (demonstração, como o E26): linhas escritas e nenhum botão med-cano-lado -----
const E36 = (tag, larg, alt) => async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-f5b-'));
  const pagina = A.preparaPagina(tmp, true);
  const pd = await A.abreDemo(pagina);
  const erros = [];
  pd.on('pageerror', (e) => erros.push(e.message));
  await abreFichaDemoQualquer(pd);
  await fechaFichaDemo(pd);
  const nomeDemo = await pd.evaluate(() => {
    const S = window.__estado();
    const c = (S.medicoes || []).find((x) => x && typeof x === 'object' && !x.excluido);
    if (!c) return null;
    if (!Object.keys(c).some((k) => c[k] && c[k].t === 'parede' && c[k].rot === 'A')) c.i_parede_a = { t: 'parede', rot: 'A', comp: 3000 };
    c.i_dup0001 = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300, cano: 'cima' };
    return c.nome || '';
  });
  if (nomeDemo === null) throw new Error('demonstração sem cômodo para semear');
  await abreFichaDemoQualquer(pd);
  await pd.locator('#ficha-med .med-comodo', { hasText: nomeDemo }).first().tap({ timeout: ESPERA });
  await pd.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(pd, 'i_dup0001');
  const painel = await esperaPainel(pd, 'i_dup0001', (x) => x.texto.indexOf('Cima: sobe até o teto') >= 0);
  const botoes = await pd.evaluate(() => document.querySelectorAll('[data-action="med-cano-lado"]').length);
  A.ok('E36' + tag + ' só leitura: linha "Cima: sobe até o teto" escrita e nenhum botão med-cano-lado', !!painel && botoes === 0, JSON.stringify({ texto: painel ? painel.texto.slice(0, 200) : null, botoes }));
  A.ok('E36' + tag + ' sem erro de página na demonstração', erros.length === 0, erros.join(' | '));
  await pd.context().close();
};

// ----- E37: sem internet: Cima e Direita ficam na fila e sobem ao religar (como o E25) -----
const E37 = (tag, larg, alt) => async () => {
  const nome = 'E37 Sem internet cima direita' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  A.M.ctl.cortado = true;
  try {
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    await esperaPainel(p, 'i_agua0001', (c) => c.bts.find((b) => b.lado === 'cima' && b.on));
    await tocaBotao(p, btCano('i_agua0001', 'direita'));
    const local = await esperaPainel(p, 'i_agua0001', (c) => c.bts.find((b) => b.lado === 'direita' && b.on) && c.bts.find((b) => b.lado === 'cima' && b.on));
    const semNoServidor = !(await canoServidor(cid, 'i_agua0001') === 'cima+direita');
    A.ok('E37' + tag + ' sem internet: Cima e Direita ligados no painel, e o servidor ainda sem cima+direita', !!local && semNoServidor, JSON.stringify({ local: !!local, semNoServidor }));
  } finally {
    A.M.ctl.cortado = false;
  }
  const chegou = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+direita', 60000);
  A.ok('E37' + tag + ' religar: o servidor recebe "cima+direita" em até 60 s', !!chegou, JSON.stringify(chegou && chegou.i_agua0001 ? chegou.i_agua0001.cano : null));
  semErro(ana, 'E37' + tag);
};

// ----- E38: colega apagou o cano; Ana, com a cópia antiga, liga Baixo: vale o caminho, sem conflito -----
const E38 = (tag, larg, alt) => async () => {
  const nome = 'E38 Colega apagou' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:500>direita' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'baixo'), { timeout: ESPERA });
  cortaLeitura(true);
  try {
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: null });
    await A.sleep(800);
    await tocaBotao(p, btCano('i_agua0001', 'baixo'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita+baixo', 15000);
    const antes = await antesCano(cid, 'i_agua0001');
    A.ok('E38' + tag + ' colega apagou, Ana liga Baixo: servidor "cima:500>direita+baixo" e nenhuma linha de conflito em antes para cano',
      !!g && antes.length === 0, JSON.stringify({ cano: g ? g.i_agua0001.cano : null, antes }));
  } finally {
    cortaLeitura(false);
  }
  semErro(ana, 'E38' + tag);
};

// ----- F5c: os rótulos da tubulação não se cobrem (E40) e o dedo parado no botão Esquerda (E41) -----
// caixas (na tela) dos textos do cano e das siglas do desenho, com o nome do que é
const caixasRotulos = (page) => page.evaluate(() => {
  const svg = document.getElementById('med-frente-svg');
  if (!svg) return null;
  const sv = svg.getBoundingClientRect();
  const txt = Array.from(svg.querySelectorAll('.med-f-cano-txt, .med-f-sigla')).map((x) => {
    const b = x.getBoundingClientRect();
    return { tipo: x.classList.contains('med-f-cano-txt') ? 'cano' : 'sigla', texto: x.textContent.trim(), l: b.left, r: b.right, t: b.top, b: b.bottom };
  });
  return { sv: { l: sv.left, r: sv.right, t: sv.top, b: sv.bottom }, txt };
});
const E40 = (tag, larg, alt) => async () => {
  const nome = 'E40 Rotulos' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 300, altura: 1100, cano: 'cima:500>direita:800>cima' },
    i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1600, altura: 1100, cano: 'cima:?>direita' },
    i_agua0003: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 2700, altura: 1100, cano: 'cima:2000>direita' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  // sem abrir nenhum item: os rótulos do desenho da parede A
  const achou = await A.espera(async () => {
    const x = await caixasRotulos(p);
    return !!x && x.txt.some((t) => t.texto === 'curva: medida?') && x.txt.some((t) => t.texto === 'passa da parede?');
  }, ESPERA);
  const r = await caixasRotulos(p);
  // encolhe cada caixa 1 px de cada lado; cobrir é sobreposição de área (um lado tocando o outro não conta)
  const enc = (t) => ({ l: t.l + 1, r: t.r - 1, t: t.t + 1, b: t.b - 1 });
  const pares = [];
  if (r) for (let i = 0; i < r.txt.length; i++) for (let j = i + 1; j < r.txt.length; j++) {
    const a = enc(r.txt[i]), b = enc(r.txt[j]);
    if (a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b) pares.push(r.txt[i].texto + ' | ' + r.txt[j].texto);
  }
  const dentro = !!r && r.txt.every((t) => t.l >= r.sv.l && t.r <= r.sv.r && t.t >= r.sv.t && t.b <= r.sv.b);
  A.ok('E40' + tag + ' há "curva: medida?" e "passa da parede?" no desenho', achou, JSON.stringify(r ? r.txt.map((t) => t.texto) : null));
  A.ok('E40' + tag + ' nenhum par de rótulos ou siglas se cobre (1 px de folga de cada lado)', !!r && pares.length === 0, JSON.stringify(pares));
  A.ok('E40' + tag + ' todos os rótulos e siglas ficam dentro do retângulo do desenho', dentro, JSON.stringify(r));
  semErro(ana, 'E40' + tag);
  await ana.ctx.close();
};

// E41: o dedo parado no botão Esquerda; o Beto grava cima+baixo e a tela segura o painel (sem cortar a leitura) até soltar
const E41 = (tag, larg, alt) => async () => {
  const nome = 'E41 Dedo no botao' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'esquerda'), { timeout: ESPERA });
  // o mouse não rola a página (o tap rola): o botão pode estar abaixo da dobra; rola até o centro dele antes de ler a posição
  await p.evaluate((sel) => { const b = document.querySelector(sel); if (b) b.scrollIntoView({ block: 'center' }); }, btCano('i_agua0001', 'esquerda'));
  await A.sleep(450);
  const alvo = await p.evaluate((sel) => { const b = document.querySelector(sel); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, btCano('i_agua0001', 'esquerda'));
  // confere que o ponto do dedo é mesmo o botão Esquerda deste ponto (nada cobre por cima, como a etiqueta "Conectado")
  const sobBotao = await p.evaluate((q) => { const e = q ? document.elementFromPoint(q.x, q.y) : null; return !!e && !!e.closest('[data-action="med-cano-lado"][data-lado="esquerda"]') && !!e.closest('.med-cano[data-item="i_agua0001"]'); }, alvo);
  A.ok('E41' + tag + ' o centro do botão Esquerda é o ponto onde o dedo para (elementFromPoint)', sobBotao, JSON.stringify(alvo));
  await p.mouse.move(alvo.x, alvo.y);
  await p.mouse.down();
  let painelParado = null, escreveu = false;
  try {
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima+baixo' });
    escreveu = true;
    // a leitura nova chega à página enquanto o dedo está parado: espera-se o mínimo de 4 s
    await A.sleep(4000);
    painelParado = await canoDoPainel(p, 'i_agua0001');
  } finally {
    await p.mouse.up();
  }
  const soCima = !!painelParado && painelParado.bts.some((b) => b.lado === 'cima' && b.on) && !painelParado.bts.some((b) => b.lado !== 'cima' && b.on);
  A.ok('E41' + tag + ' dedo parado: Beto grava cima+baixo e o painel segue com só Cima ligado', escreveu && soCima, JSON.stringify({ escreveu, bts: painelParado ? painelParado.bts : null }));
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+esquerda', 15000);
  const antes = await antesCano(cid, 'i_agua0001');
  const cano = await canoServidor(cid, 'i_agua0001');
  A.ok('E41' + tag + ' ao soltar: servidor "cima+esquerda", antes com "cima+baixo", nunca "cima+baixo+esquerda"',
    !!g && cano === 'cima+esquerda' && antes.indexOf('cima+baixo') >= 0 && cano !== 'cima+baixo+esquerda', JSON.stringify({ cano, antes }));
  // o ajudante conflitoCano enxerga o conflito na página inteira (o mesmo texto que o E32 procura)
  const conflito = await A.espera(async () => conflitoCano(p), ESPERA);
  A.ok('E41' + tag + ' a tela mostra o conflito (dois celulares anotaram)', conflito, '');
  semErro(ana, 'E41' + tag);
};

// ----- F5d: testes da revisão do F5 (E42 a E47) -----
// ordem no SVG: as faixas da tubulação (.med-f-cano) vêm depois do último retângulo e antes do primeiro ponto; os textos vêm depois dos círculos
const ordemSvg = (page) => page.evaluate(() => {
  const svg = document.getElementById('med-frente-svg');
  if (!svg) return null;
  const rets = Array.from(svg.querySelectorAll('rect.med-f-ret'));
  const canos = Array.from(svg.querySelectorAll('.med-f-cano'));
  const pontos = Array.from(svg.querySelectorAll('circle.med-f-ponto'));
  const circulos = Array.from(svg.querySelectorAll('circle'));
  const txts = Array.from(svg.querySelectorAll('.med-f-cano-txt'));
  const depois = (a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const ultimoRet = rets.length ? rets[rets.length - 1] : null;
  const primeiroPonto = pontos.length ? pontos[0] : null;
  return {
    rets: rets.length, n: canos.length, pontos: pontos.length, txts: txts.length,
    canosDepoisRet: canos.every((c) => !ultimoRet || depois(ultimoRet, c)),
    canosAntesPonto: canos.every((c) => !primeiroPonto || depois(c, primeiroPonto)),
    txtDepoisCirc: txts.every((t) => circulos.every((c) => depois(c, t))),
  };
});
// caixas (na tela) do texto de cano e das cotas e siglas do desenho
const caixasDesenho = (page) => page.evaluate(() => {
  const svg = document.getElementById('med-frente-svg');
  if (!svg) return null;
  const sv = svg.getBoundingClientRect();
  const caixa = (el) => { const b = el.getBoundingClientRect(); return { texto: el.textContent.trim(), l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  return { sv: { l: sv.left, r: sv.right, t: sv.top, b: sv.bottom }, cano: Array.from(svg.querySelectorAll('.med-f-cano-txt')).map(caixa), outros: Array.from(svg.querySelectorAll('.med-f-cota, .med-f-sigla')).map(caixa) };
});

// E42: a faixa da tubulação sai por cima do pilar e da janela (ordem no SVG)
const E42 = (tag, larg, alt) => async () => {
  const casos = [
    { k: 'pilar', itens: {
      i_pilar001: { t: 'obstaculo', desc: 'Pilar', parede: 'A', dist: 400, largura: 600, altura: 2600 },
      i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' } } },
    { k: 'janela', itens: {
      i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 500, largura: 1800, peitoril: 1000, altura: 1100 },
      i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 900, altura: 600, cano: 'cima:?>direita' } } },
  ];
  for (const c of casos) {
    const nome = 'E42 Faixa por cima ' + c.k + tag;
    await A.semeiaComodo(nome, A.projetoDaVez(), {}, base(c.itens));
    const ana = await aparelhoTela(larg, alt);
    const p = ana.page;
    await A.abreComodo(p, nome);
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await A.sleep(300);
    const o = await ordemSvg(p);
    A.ok('E42' + tag + ' ' + c.k + ': faixa depois dos retângulos e antes dos pontos; textos depois de todos os círculos', !!o && o.rets >= 1 && o.n >= 1 && o.txts >= (c.k === 'janela' ? 1 : 0) && o.canosDepoisRet && o.canosAntesPonto && o.txtDepoisCirc, JSON.stringify(o));
    semErro(ana, 'E42' + tag + ' ' + c.k);
    await ana.ctx.close();
  }
};

// E43: o texto da curva ou da passagem, no canto, fica dentro do desenho e não cobre cota nem sigla
const E43 = (tag, larg, alt) => async () => {
  const casos = [
    { k: 'passa no canto direito', texto: 'passa da parede?', item: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3420, altura: 1100, cano: 'direita:500>cima' } },
    { k: 'curva no canto esquerdo', texto: 'curva: medida?', item: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 100, altura: 1300, cano: 'esquerda:?>cima' } },
  ];
  for (const c of casos) {
    const nome = 'E43 Rotulo no canto ' + c.k + tag;
    await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({ i_agua0001: c.item }));
    const ana = await aparelhoTela(larg, alt);
    const p = ana.page;
    await A.abreComodo(p, nome);
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    const achou = await A.espera(async () => { const x = await caixasDesenho(p); return !!x && x.cano.some((t) => t.texto === c.texto); }, ESPERA);
    const r = await caixasDesenho(p);
    const t = r ? r.cano.find((x) => x.texto === c.texto) : null;
    const enc = (q) => ({ l: q.l + 1, r: q.r - 1, t: q.t + 1, b: q.b - 1 });
    const cobre = t && r ? r.outros.filter((o) => { const a = enc(t), b = enc(o); return a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b; }).map((o) => o.texto) : null;
    const dentro = !!t && !!r && t.l >= r.sv.l - 1 && t.r <= r.sv.r + 1 && t.t >= r.sv.t - 1 && t.b <= r.sv.b + 1;
    A.ok('E43' + tag + ' ' + c.k + ': "' + c.texto + '" inteiro dentro do desenho (1 px)', achou && dentro, JSON.stringify({ t, sv: r ? r.sv : null }));
    A.ok('E43' + tag + ' ' + c.k + ': "' + c.texto + '" não cobre cota nem sigla (1 px de folga)', achou && !!cobre && cobre.length === 0, JSON.stringify(cobre));
    semErro(ana, 'E43' + tag + ' ' + c.k);
    await ana.ctx.close();
  }
};

// E44: um toque duplo no Cima (pointerdown, pointerup e click sintéticos logo que o botão aparece) não desliga o cano
const E44 = (tag, larg, alt) => async () => {
  const nome = 'E44 Toque duplo no Cima' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await p.evaluate((sel) => {
    window.__dupCima = null;
    const tick = () => {
      const b = document.querySelector(sel);
      if (b) {
        window.__dupCima = { t: Date.now(), dentro: !!b.closest('#med-frente-cartao') };
        const o = { bubbles: true, cancelable: true };
        b.dispatchEvent(new PointerEvent('pointerdown', o));
        b.dispatchEvent(new PointerEvent('pointerup', o));
        b.dispatchEvent(new MouseEvent('click', Object.assign({ detail: 1 }, o)));
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, '#med-frente-cartao ' + btCano('i_agua0001', 'cima'));
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  await A.sleep(2500);
  // o laço só procura o Cima dentro do cartão aberto: a lista da ficha também tem um painel deste ponto
  const dup = await p.evaluate(() => window.__dupCima);
  const disparou = !!dup && dup.dentro === true;
  const servidor = await canoServidor(cid, 'i_agua0001');
  const painel = await canoDoPainel(p, 'i_agua0001');
  const cimaLigado = !!painel && painel.bts.some((b) => b.lado === 'cima' && b.on);
  A.ok('E44' + tag + ' toque duplo no Cima: depois de 2,5 s o servidor segue com "cima" e o botão Cima ligado', disparou && servidor === 'cima' && cimaLigado, JSON.stringify({ disparou, servidor, cimaLigado }));
  await tocaBotao(p, btCano('i_agua0001', 'baixo'));
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo', 15000);
  A.ok('E44' + tag + ' depois, Baixo grava "cima+baixo"', !!g, JSON.stringify(g && g.i_agua0001 ? g.i_agua0001.cano : null));
  semErro(ana, 'E44' + tag);
};

// E45: Ana desliga Cima com a cópia antiga; o conflito mostra "não informado" como Opção 1, e "Voltar para a opção 2" resolve
const E45 = (tag, larg, alt) => async () => {
  const nome = 'E45 Desligar com copia antiga' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  cortaLeitura(true);
  try {
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima+baixo' });
    await A.sleep(800);
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && !d.i_agua0001.cano, 15000);
    const antes = await antesCano(cid, 'i_agua0001');
    A.ok('E45' + tag + ' Ana desliga Cima com a cópia antiga: servidor sem cano e "antes" com cima+baixo', !!g && antes.indexOf('cima+baixo') >= 0, JSON.stringify({ cano: await canoServidor(cid, 'i_agua0001'), antes }));
  } finally {
    cortaLeitura(false);
  }
  const chegou = await esperaTexto(p, 'dois celulares anotaram');
  const txt = await textoTodo(p);
  A.ok('E45' + tag + ' conflito: "Opção 1 (a que ficou): não informado" e "Opção 2: sobe até o teto; desce até o piso"', chegou && txt.indexOf('Opção 1 (a que ficou): não informado.') >= 0 && txt.indexOf('Opção 2: sobe até o teto; desce até o piso.') >= 0,
    JSON.stringify({ chegou }));
  await tocaBotao(p, 'button:text-is("Voltar para a opção 2")');
  const volta = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo', 15000);
  const fechou = await A.espera(async () => (await textoTodo(p)).indexOf('dois celulares anotaram') < 0, ESPERA);
  A.ok('E45' + tag + ' "Voltar para a opção 2" grava cima+baixo e o conflito some', !!volta && fechou, JSON.stringify({ volta: !!volta, fechou }));
  semErro(ana, 'E45' + tag);
};

// E46: o foco no botão Esquerda fica nele quando o painel muda sozinho, e Enter com o foco nele grava e mantém o foco
const E46 = (tag, larg, alt) => async () => {
  const nome = 'E46 Foco no botao' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'esquerda'), { timeout: ESPERA });
  await A.sleep(450);
  const focoEsq = () => p.evaluate((sel) => { const a = document.activeElement; return !!a && a.matches(sel); }, btCano('i_agua0001', 'esquerda'));
  await p.evaluate((sel) => document.querySelector(sel).focus(), btCano('i_agua0001', 'esquerda'));
  await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima+baixo' });
  const painel = await esperaPainel(p, 'i_agua0001', (c) => c.bts.some((b) => b.lado === 'baixo' && b.on));
  const focoA = await focoEsq();
  A.ok('E46' + tag + ' (a) painel mudou sozinho e o foco continua no botão Esquerda', !!painel && focoA, JSON.stringify({ painel: !!painel, focoA }));
  await p.keyboard.press('Enter');
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima+baixo+esquerda', 15000);
  await A.sleep(1000);
  const focoB = await focoEsq();
  A.ok('E46' + tag + ' (b) Enter com o foco no Esquerda grava "cima+baixo+esquerda" e o foco continua nele', !!g && focoB, JSON.stringify({ grava: !!g, focoB }));
  semErro(ana, 'E46' + tag);
};

// E47: a janela de conferir mostra o que mudou quando o cano sai de vazio (copia o jeito do V18 de teste-medicao-conferir-tela.js)
const E47 = (tag, larg, alt) => async () => {
  const nome = 'E47 Janela mudou cano' + tag;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({
    i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
  }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 });
  await p.waitForSelector('#modal #med-conf-form, #modal h2', { timeout: 15000 });
  await A.escreveSemVer(cid, 'i_agua0001', { cano: 'cima' }, A.M.cookieBeto);
  const formTexto = () => p.evaluate(() => { const f = document.querySelector('#modal #med-conf-form'); return f ? f.textContent : ''; });
  const mostrou = await A.espera(async () => (await formTexto()).indexOf('tubulação: não informado virou sobe até o teto') >= 0, 15000);
  const txt = await formTexto();
  A.ok('E47' + tag + ' a janela de conferir diz "tubulação: não informado virou sobe até o teto"', mostrou, JSON.stringify(txt.slice(0, 300)));
  semErro(ana, 'E47' + tag);
};

// ----- F6b: "Faz curva" (E50 a E55; contrato f6b.md) -----
// seletores do painel da tubulação (F6, medCanoCamHTML): Faz curva, Tirar curva e os lados da escolha "vira para"
const btCurva = (id, lado) => '.med-cano[data-item="' + id + '"] [data-action="med-cano-curva"][data-lado="' + lado + '"]';
const btTira = (id, lado) => '.med-cano[data-item="' + id + '"] [data-action="med-cano-tira"][data-lado="' + lado + '"]';
const btVira = (id, lado, vira) => '.med-cano[data-item="' + id + '"] [data-action="med-cano-vira"][data-lado="' + lado + '"][data-vira="' + vira + '"]';
// o campo de medida de um trecho (id do campo: med-<item>-cano-<lado>-<i>)
const campoSel = (id, lado, i) => '#med-' + id + '-cano-' + lado + '-' + i;
// textos dos botões "vira para" abertos neste ponto ([] se a escolha está fechada)
const viraAbertos = (page, id) => page.evaluate((i) => Array.from(document.querySelectorAll('.med-cano[data-item="' + i + '"] [data-action="med-cano-vira"]')).map((b) => b.textContent.trim()), id);
// valor que o painel guarda (data-valor) e valor mostrado num campo de trecho
const valorDoPainel = (page, id) => page.evaluate((i) => { const c = document.querySelector('.med-cano[data-item="' + i + '"]'); return c ? c.dataset.valor : null; }, id);
const campoValor = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.value : null; }, sel);
// mensagem ao lado de um campo de trecho ('' se não há)
const erroDoCampo = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); const t = e && e.closest('.med-cano-trecho'); const m = t && t.querySelector('.med-erro'); return m ? m.textContent.trim() : ''; }, sel);
const faltaSalvar = (page) => page.evaluate(() => (document.body.innerText || '').indexOf('Falta salvar') >= 0);
const sairSemSalvar = async (page) => (await botoesTodos(page)).indexOf('Sair sem salvar') >= 0;
// monta um cômodo com um ponto de água fria (parede A, 600/1100) e a tubulação dada (null: sem tubulação), e abre o cartão pelo desenho
async function abreCano(nome, cano, larg, alt) {
  const item = { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 };
  if (cano) item.cano = cano;
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, base({ i_agua0001: item }));
  const ana = await aparelhoTela(larg, alt);
  const p = ana.page;
  await A.abreComodo(p, nome);
  await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
  await tocaItem(p, 'i_agua0001');
  await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
  return { cid, ana, p };
}

// ----- E50: cinco toques e dois números (Cima, Faz curva, Direita, 500, Faz curva, Cima, 800 + Enter) -----
const E50 = (tag, larg, alt) => async () => {
  const nome = 'E50 Cinco toques' + tag;
  const { cid, ana, p } = await abreCano(nome, null, larg, alt);
  // conta só os toques do dedo; preencher o campo e o Enter não são toques
  const cont = { n: 0 };
  const toca = async (sel) => { cont.n++; return tocaBotao(p, sel); };
  await toca(btCano('i_agua0001', 'cima'));                    // 1: Cima
  await toca(btCurva('i_agua0001', 'cima'));                   // 2: Faz curva
  await toca(btVira('i_agua0001', 'cima', 'direita'));         // 3: Direita
  await p.waitForSelector(campoSel('i_agua0001', 'cima', 0), { timeout: ESPERA });
  await p.fill(campoSel('i_agua0001', 'cima', 0), '500');      // sem toque: o foco já está no campo
  await toca(btCurva('i_agua0001', 'cima'));                   // 4: Faz curva (grava o 500 e abre a escolha)
  await toca(btVira('i_agua0001', 'cima', 'cima'));            // 5: Cima
  await p.waitForSelector(campoSel('i_agua0001', 'cima', 1), { timeout: ESPERA });
  await p.fill(campoSel('i_agua0001', 'cima', 1), '800');
  await p.press(campoSel('i_agua0001', 'cima', 1), 'Enter');   // tira o foco com Enter (não é toque)
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita:800>cima', 20000);
  const painel = await esperaPainel(p, 'i_agua0001', (c) => c.texto.indexOf('curva a 1600 mm do piso') >= 0 && c.texto.indexOf('curva a 1400 mm do canto esquerdo') >= 0);
  await A.sleep(2500);
  const f = await formaCanos(p);
  const lay = await A.layout(p);
  const ops50 = opsCano(cid, 'i_agua0001').map((x) => x.cano);
  A.ok('E50' + tag + ' gravações do cano, em ordem, nem a mais nem a menos', JSON.stringify(ops50) === JSON.stringify(['cima', 'cima:?>direita', 'cima:500>direita', 'cima:500>direita:?>cima', 'cima:500>direita:800>cima']), JSON.stringify(ops50));
  A.ok('E50' + tag + ' exatamente 5 toques e o servidor recebe cima:500>direita:800>cima', cont.n === 5 && !!g, JSON.stringify({ toques: cont.n, servidor: g ? g.i_agua0001.cano : null }));
  A.ok('E50' + tag + ' painel com "curva a 1600 mm do piso" e "curva a 1400 mm do canto esquerdo"', !!painel, JSON.stringify(painel ? painel.texto.slice(0, 400) : null));
  const rotulos = await p.evaluate((i) => Array.from(document.querySelectorAll('.med-cano[data-item="' + i + '"] .med-cano-trecho label')).map((l) => l.textContent.trim()), 'i_agua0001');
  A.ok('E50' + tag + ' rótulos pelo trecho: "Sobe (mm)" e "Vai para a direita (mm)", nessa ordem', JSON.stringify(rotulos) === JSON.stringify(['Sobe (mm)', 'Vai para a direita (mm)']), JSON.stringify(rotulos));
  // F6f, 1: os botões não encostam (8 px ou mais), e o grupo "vira para" aberto também não
  await tocaBotao(p, btCurva('i_agua0001', 'cima'));
  await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
  const espacos = await p.evaluate((i) => {
    const gap = (a, b) => Math.max(b.left - a.right, b.top - a.bottom);
    const pa = document.querySelector('.med-cano[data-item="' + i + '"]');
    const acoes = Array.from(pa.querySelectorAll('.med-cano-acoes .btn'));
    const curva = pa.querySelector('[data-action="med-cano-curva"]').getBoundingClientRect();
    const vira = pa.querySelector('.med-cano-vira');
    return { entre: acoes.length > 1 ? gap(acoes[0].getBoundingClientRect(), acoes[1].getBoundingClientRect()) : null, vira: vira ? gap(curva, vira.getBoundingClientRect()) : null };
  }, 'i_agua0001');
  await tocaBotao(p, btCurva('i_agua0001', 'cima'));
  A.ok('E50' + tag + ' "Faz curva" e "Tirar curva" a 8 px ou mais, e "vira para" aberto a 8 px ou mais de "Faz curva"', espacos.entre !== null && espacos.entre >= 8 && espacos.vira !== null && espacos.vira >= 8, JSON.stringify(espacos));
  A.ok('E50' + tag + ' desenho com uma tubulação de 4 vértices', !!f && f.pl.length === 1 && f.pl[0].pontos === 4, JSON.stringify(f ? f.pl : null));
  A.ok('E50' + tag + ' sem rolagem lateral em ' + larg + ' px', lay.folga <= 0, JSON.stringify(lay));
  semErro(ana, 'E50' + tag);
  await ana.ctx.close();
};

// ----- E51: um toque só: o 500 em foco é gravado e a escolha abre no mesmo toque -----
const E51 = (tag, larg, alt) => async () => {
  const nome = 'E51 Um toque so' + tag;
  const { cid, ana, p } = await abreCano(nome, 'cima:?>direita', larg, alt);
  await A.sleep(450); // o cartão abriu; a trava do toque duplo (400 ms) passa antes de digitar
  await p.waitForSelector(campoSel('i_agua0001', 'cima', 0), { timeout: ESPERA });
  const nOps51 = opsCano(cid, 'i_agua0001').length;
  await p.fill(campoSel('i_agua0001', 'cima', 0), '500');      // 500 em foco, ainda não gravado
  await p.tap(btCurva('i_agua0001', 'cima'));                  // UM toque em Faz curva
  await A.sleep(700);
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita', 15000);
  const aberta = await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
  const vira = await viraAbertos(p, 'i_agua0001');
  const ops51 = opsCano(cid, 'i_agua0001').slice(nOps51).map((x) => x.cano);
  A.ok('E51' + tag + ' uma gravação só, do 500: ' + JSON.stringify(ops51), JSON.stringify(ops51) === JSON.stringify(['cima:500>direita']), JSON.stringify(ops51));
  A.ok('E51' + tag + ' um toque: servidor "cima:500>direita" e a escolha aberta com só Cima e Baixo', !!g && aberta && JSON.stringify(vira) === JSON.stringify(['Cima', 'Baixo']),
    JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, vira }));
  semErro(ana, 'E51' + tag);
  await ana.ctx.close();
};

// ----- E52: nada antes do lado: Faz curva abre só Esquerda e Direita; sem gravação; tocar de novo fecha -----
const E52 = (tag, larg, alt) => async () => {
  const nome = 'E52 Nada antes do lado' + tag;
  const { cid, ana, p } = await abreCano(nome, 'cima', larg, alt);
  const n0 = opsCano(cid, 'i_agua0001').length;
  await tocaBotao(p, btCurva('i_agua0001', 'cima'));
  const abriu = await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
  const vira = await viraAbertos(p, 'i_agua0001');
  await A.sleep(2500);
  const n1 = opsCano(cid, 'i_agua0001').length;
  const srv1 = await canoServidor(cid, 'i_agua0001');
  A.ok('E52' + tag + ' Faz curva: só Esquerda e Direita, e 2,5 s sem gravação nova', abriu && JSON.stringify(vira) === JSON.stringify(['Esquerda', 'Direita']) && n1 === n0 && srv1 === 'cima',
    JSON.stringify({ vira, gravacoesAntes: n0, gravacoesDepois: n1, servidor: srv1 }));
  // tocar de novo em Faz curva fecha a escolha
  await tocaBotao(p, btCurva('i_agua0001', 'cima'));
  const fechou = await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 0, ESPERA);
  A.ok('E52' + tag + ' tocar de novo em Faz curva fecha a escolha', fechou, JSON.stringify(await viraAbertos(p, 'i_agua0001')));
  // escolher Direita sem digitar: cima:?>direita e "curva: medida?" no desenho
  await tocaBotao(p, btCurva('i_agua0001', 'cima'));
  await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
  await tocaBotao(p, btVira('i_agua0001', 'cima', 'direita'));
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:?>direita', 15000);
  const falta = await A.espera(async () => { const f = await formaCanos(p); return !!f && f.txt.indexOf('curva: medida?') >= 0; }, ESPERA);
  A.ok('E52' + tag + ' Direita sem digitar: servidor "cima:?>direita" e "curva: medida?" no desenho', !!g && falta, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, falta }));
  semErro(ana, 'E52' + tag);
  await ana.ctx.close();
};

// a ficha de medição está fechada quando o elemento sumiu ou ficou vazio/escondido
const fichaFechada = (page) => page.evaluate(() => { const f = document.getElementById('ficha-med'); return !f || !f.innerHTML.trim() || f.hidden || getComputedStyle(f).display === 'none'; });

// ----- E53: rascunho de trecho (valor que não serve) não some; Tirar curva, desligar e Remover o limpam -----
// a conta da curva do campo de trecho: visível? e o texto (F6e, conta escondida com valor que não serve)
const contaDoTrecho = (page, sel) => page.evaluate((s) => { const c = document.querySelector(s); const t = c && c.closest('.med-cano-trecho'); const k = t && t.querySelector('.med-cano-conta'); return k ? { vis: k.getClientRects().length > 0, txt: k.textContent.trim() } : null; }, sel);
const E53 = (tag, larg, alt) => async () => {
  const campo = campoSel('i_agua0001', 'cima', 0);
  const FALTA = 'Falta salvar: Tubulação, trecho 1 (Cima)';
  // a) 0 e 100001 não gravam (mensagem e faixa); voltar a 500 limpa o rascunho (o valor é o de antes); apagar grava "?"; 500 grava
  {
    const { cid, ana, p } = await abreCano('E53 a Rascunho' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await digita(p, campo, '0', 'Enter');
    await A.sleep(2500);
    const contaZero = await contaDoTrecho(p, campo);
    A.ok('E53a 0 com Enter: a conta "curva a ..." não aparece enquanto o valor não serve', !!contaZero && contaZero.vis === false, JSON.stringify(contaZero));
    const falta0 = await esperaTexto(p, FALTA, 3000);
    const erro0 = await erroDoCampo(p, campo);
    await tocaBotao(p, '[data-action="med-fechar"]');
    await A.sleep(400);
    const aberta0 = await p.evaluate(() => !!document.querySelector('#ficha-med .med-cano-mm'));
    const sair0 = await sairSemSalvar(p);
    const srv0 = await canoServidor(cid, 'i_agua0001');
    A.ok('E53a 0: nada gravado (servidor "cima:500>direita"), mensagem ao lado, faixa "' + FALTA + '" e "Sair sem salvar"', srv0 === 'cima:500>direita' && falta0 && erro0 !== '' && aberta0 && sair0,
      JSON.stringify({ srv0, falta0, erro0, aberta0, sair0 }));
    await digita(p, campo, '100001', 'Enter');
    await A.sleep(2500);
    const erro1 = await erroDoCampo(p, campo);
    const srv1 = await canoServidor(cid, 'i_agua0001');
    A.ok('E53a 100001: nada gravado, com mensagem ao lado', srv1 === 'cima:500>direita' && erro1 !== '', JSON.stringify({ srv1, erro1 }));
    await digita(p, campo, '500', 'Enter');
    await A.sleep(2500);
    const contaVolta = await A.espera(async () => { const r = await contaDoTrecho(p, campo); return !!r && r.vis && r.txt.indexOf('curva a 1600 mm do piso') >= 0; }, 5000);
    A.ok('E53a voltar a 500 e sair: "curva a 1600 mm do piso" volta a aparecer', contaVolta, JSON.stringify(await contaDoTrecho(p, campo)));
    const falta2 = await faltaSalvar(p);
    const erro2 = await erroDoCampo(p, campo);
    const sair2 = await sairSemSalvar(p);
    const srv2 = await canoServidor(cid, 'i_agua0001');
    A.ok('E53a voltar a 500: rascunho limpo (sem "Falta salvar", sem mensagem, sem "Sair sem salvar") e servidor segue "cima:500>direita"', !falta2 && erro2 === '' && !sair2 && srv2 === 'cima:500>direita',
      JSON.stringify({ falta2, erro2, sair2, srv2 }));
    await digita(p, campo, '', 'Enter');
    const g0 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:?>direita', 15000);
    A.ok('E53a apagar o número grava "?": servidor "cima:?>direita"', !!g0, JSON.stringify(g0 && g0.i_agua0001 ? g0.i_agua0001.cano : null));
    await A.sleep(2500);
    await digita(p, campo, '500', 'Enter');
    const g1 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita', 15000);
    A.ok('E53a 500 depois de "?" grava: servidor "cima:500>direita"', !!g1, JSON.stringify(g1 && g1.i_agua0001 ? g1.i_agua0001.cano : null));
    if (await p.locator('#ficha-med [data-action="med-fechar"]').count()) await tocaBotao(p, '#ficha-med [data-action="med-fechar"]');
    A.ok('E53a Fechar depois de limpar o rascunho: a ficha fecha', await A.espera(() => fichaFechada(p), ESPERA), '');
    semErro(ana, 'E53a' + tag);
    await ana.ctx.close();
  }
  // b) Tirar curva com rascunho: o rascunho some e o servidor fica "cima"
  {
    const { cid, ana, p } = await abreCano('E53 b Tirar' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await digita(p, campo, '0', 'Enter');
    await esperaTexto(p, FALTA, 3000);
    await tocaBotao(p, btTira('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima', 15000);
    await A.sleep(2500);
    const falta = await faltaSalvar(p);
    const sair = await sairSemSalvar(p);
    A.ok('E53b Tirar curva com rascunho: servidor "cima", sem "Falta salvar" nem "Sair sem salvar"', !!g && !falta && !sair, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, falta, sair }));
    if (await p.locator('#ficha-med [data-action="med-fechar"]').count()) await tocaBotao(p, '#ficha-med [data-action="med-fechar"]');
    A.ok('E53b Fechar depois de limpar o rascunho: a ficha fecha', await A.espera(() => fichaFechada(p), ESPERA), '');
    semErro(ana, 'E53b' + tag);
    await ana.ctx.close();
  }
  // e) rascunho inválido e o colega grava: o painel espera; voltar ao valor de antes e sair mostra o do colega (F6c, 2)
  {
    const { cid, ana, p } = await abreCano('E53 e Colega' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await digita(p, campo, '0', 'Enter');
    await esperaTexto(p, FALTA, 3000);
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:900>esquerda' });
    await A.sleep(2500);
    const esperou = (await valorDoPainel(p, 'i_agua0001')) === 'cima:500>direita';
    await digita(p, campo, '500', 'Enter');
    const painel = await A.espera(async () => (await valorDoPainel(p, 'i_agua0001')) === 'cima:900>esquerda', ESPERA);
    await A.sleep(1500);
    const srv = await canoServidor(cid, 'i_agua0001');
    const erro = await erroDoCampo(p, '#med-i_agua0001-cano-cima-0');
    A.ok('E53e colega grava com rascunho: o painel espera ("cima:500>direita"); voltar a 500 e sair mostra o do colega ("cima:900>esquerda"), sem mensagem, e o servidor segue o do colega',
      esperou && painel && srv === 'cima:900>esquerda' && erro === '', JSON.stringify({ esperou, painel, srv, erro }));
    semErro(ana, 'E53e' + tag);
    await ana.ctx.close();
  }
  // c) desligar Cima com rascunho (confirmado): pergunta, tira o caminho e o rascunho some
  {
    const { cid, ana, p } = await abreCano('E53 c Desligar' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    const msgs = [];
    p.removeAllListeners('dialog'); p.on('dialog', (d) => { msgs.push(d.message()); try { d.accept(); } catch (e) { msgs.push('erro ao aceitar: ' + e.message); } });
    await digita(p, campo, '0', 'Enter');
    await esperaTexto(p, FALTA, 3000);
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && !d.i_agua0001.cano, 15000);
    await A.sleep(2500);
    const falta = await faltaSalvar(p);
    A.ok('E53c desligar Cima com rascunho (confirmado): pergunta "Tirar o caminho com 1 curva?", sem tubulação no servidor, sem "Falta salvar"', msgs[0] === 'Tirar o caminho com 1 curva?' && !!g && !falta,
      JSON.stringify({ msgs, servidor: g ? g.i_agua0001.cano : null, falta }));
    semErro(ana, 'E53c' + tag);
    await ana.ctx.close();
  }
  // d) Remover com rascunho: o ponto sai e a ficha fecha sem "Sair sem salvar"
  {
    const { cid, ana, p } = await abreCano('E53 d Remover' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await digita(p, campo, '0', 'Enter');
    await esperaTexto(p, FALTA, 3000);
    await removeItem(p, 'i_agua0001');
    const g = await A.doc(cid, (d) => !d.i_agua0001 || d.i_agua0001.apagado === true, 15000);
    await A.sleep(2500);
    const falta = await faltaSalvar(p);
    const sair = await sairSemSalvar(p);
    A.ok('E53d Remover com rascunho: o ponto sai do servidor, sem "Falta salvar" nem "Sair sem salvar"', !!g && !falta && !sair, JSON.stringify({ apagou: !!g, falta, sair }));
    if (await p.locator('#ficha-med [data-action="med-fechar"]').count()) await tocaBotao(p, '#ficha-med [data-action="med-fechar"]');
    A.ok('E53d Fechar depois de limpar o rascunho: a ficha fecha', await A.espera(() => fichaFechada(p), ESPERA), '');
    semErro(ana, 'E53d' + tag);
    await ana.ctx.close();
  }
};

// ----- E54: a curva do colega não some da tela enquanto alguém digita -----
const E54 = (tag, larg, alt) => async () => {
  const campo = campoSel('i_agua0001', 'cima', 0);
  const beto = { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:900>esquerda' };
  // a) ninguém digitando: o painel passa a mostrar 900 e "vai para a esquerda"
  {
    const { cid, ana, p } = await abreCano('E54 a Sem digitar' + tag, 'cima:500>direita', larg, alt);
    await escreveBeto(cid, 'i_agua0001', beto);
    const painel = await esperaPainel(p, 'i_agua0001', (c) => c.texto.indexOf('vai para a esquerda') >= 0 && c.texto.indexOf('900') >= 0);
    A.ok('E54a sem ninguém digitando: o painel passa a mostrar 900 e "vai para a esquerda"', !!painel, JSON.stringify(painel ? painel.texto.slice(0, 300) : null));
    semErro(ana, 'E54a' + tag);
    await ana.ctx.close();
  }
  // b) 500 em foco: o painel não muda por 4 s; corrigir para 600 e sair grava com a revisão antiga e abre o conflito
  {
    const { cid, ana, p } = await abreCano('E54 b Foco no 500' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await p.focus(campo);
    await escreveBeto(cid, 'i_agua0001', beto);
    await A.sleep(4000);
    const valor = await valorDoPainel(p, 'i_agua0001');
    const cp = await canoDoPainel(p, 'i_agua0001');
    const campoV = await campoValor(p, campo);
    const foco = await focoEm(p);
    A.ok('E54b com 500 em foco, por 4 s: o painel não muda e o campo segue com 500', valor === 'cima:500>direita' && !!cp && cp.texto.indexOf('vai para a esquerda') < 0 && campoV === '500' && foco === campo.slice(1),
      JSON.stringify({ valor, campo: campoV, foco }));
    await p.fill(campo, '600');
    await p.press(campo, 'Enter');
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:600>direita', 20000);
    const antes = await antesCano(cid, 'i_agua0001');
    const conf = await A.espera(() => conflitoCano(p), 10000);
    A.ok('E54b corrige para 600 e sai: servidor "cima:600>direita", "antes" com "cima:900>esquerda" e conflito na tela', !!g && antes.indexOf('cima:900>esquerda') >= 0 && conf,
      JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, antes, conflito: conf }));
    semErro(ana, 'E54b' + tag);
    await ana.ctx.close();
  }
  // c) rascunho inválido (0) e sem foco: o painel espera; o colega grava e a tela não troca
  {
    const { cid, ana, p } = await abreCano('E54 c Rascunho' + tag, 'cima:500>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await p.fill(campo, '0');
    await p.evaluate(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
    await A.sleep(1000);
    const erro = await erroDoCampo(p, campo);
    const foco0 = await focoEm(p);
    await escreveBeto(cid, 'i_agua0001', beto);
    await A.sleep(4000);
    const valor = await valorDoPainel(p, 'i_agua0001');
    const cp = await canoDoPainel(p, 'i_agua0001');
    const campoV = await campoValor(p, campo);
    const srv = await canoServidor(cid, 'i_agua0001');
    A.ok('E54c rascunho 0 sem foco: o painel espera (campo segue com 0, painel segue "cima:500>direita") e o servidor tem o do colega',
      erro !== '' && foco0 !== campo.slice(1) && valor === 'cima:500>direita' && !!cp && cp.texto.indexOf('vai para a esquerda') < 0 && campoV === '0' && srv === 'cima:900>esquerda',
      JSON.stringify({ erro, foco0, valor, campo: campoV, srv }));
    semErro(ana, 'E54c' + tag);
    await ana.ctx.close();
  }
};

// ----- E55: Tirar curva e desligar um caminho que tem curva (confirma antes) -----
const E55 = (tag, larg, alt) => async () => {
  // a) Tirar curva: uma de cada vez até o caminho reto; sem o botão quando não há curva
  {
    const { cid, ana, p } = await abreCano('E55 a Tirar' + tag, 'cima:500>direita:800>cima', larg, alt);
    await tocaBotao(p, btTira('i_agua0001', 'cima'));
    const g1 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita', 15000);
    await tocaBotao(p, btTira('i_agua0001', 'cima'));
    const g2 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima', 15000);
    const semBotao = await A.espera(async () => (await p.locator(btTira('i_agua0001', 'cima')).count()) === 0, ESPERA);
    A.ok('E55a Tirar curva: "cima:500>direita:800>cima" vira "cima:500>direita" e depois "cima"; sem o botão Tirar curva sem curva', !!g1 && !!g2 && semBotao,
      JSON.stringify({ depoisDe1: !!g1, depoisDe2: !!g2, semBotao }));
    semErro(ana, 'E55a' + tag);
    await ana.ctx.close();
  }
  // b) desligar Cima com 2 curvas: pergunta; recusar não muda nada; aceitar tira o caminho e deixa o Baixo
  {
    const { cid, ana, p } = await abreCano('E55 b Desligar 2' + tag, 'cima:500>direita:800>cima+baixo', larg, alt);
    const msgs = [];
    let aceita = false;
    p.removeAllListeners('dialog'); p.on('dialog', (d) => { msgs.push(d.message()); if (aceita) d.accept(); else d.dismiss(); });
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    await A.sleep(2500);
    const recusou = (await canoServidor(cid, 'i_agua0001')) === 'cima:500>direita:800>cima+baixo';
    aceita = true;
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'baixo', 15000);
    A.ok('E55b Cima com 2 curvas: pergunta "Tirar o caminho com 2 curvas?"; recusar não muda nada; aceitar deixa "baixo"',
      msgs[0] === 'Tirar o caminho com 2 curvas?' && recusou && !!g, JSON.stringify({ msgs, recusou, servidor: g ? g.i_agua0001.cano : null }));
    semErro(ana, 'E55b' + tag);
    await ana.ctx.close();
  }
  // c) desligar Cima com 1 curva: pergunta e, aceitando, o ponto fica sem tubulação
  {
    const { cid, ana, p } = await abreCano('E55 c Desligar 1' + tag, 'cima:500>direita', larg, alt);
    const msgs = [];
    p.removeAllListeners('dialog'); p.on('dialog', (d) => { msgs.push(d.message()); try { d.accept(); } catch (e) { msgs.push('erro ao aceitar: ' + e.message); } });
    await tocaBotao(p, btCano('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && !d.i_agua0001.cano, 15000);
    A.ok('E55c Cima com 1 curva: pergunta "Tirar o caminho com 1 curva?" e aceitar deixa sem tubulação', msgs[0] === 'Tirar o caminho com 1 curva?' && !!g,
      JSON.stringify({ msgs, servidor: g ? g.i_agua0001.cano : null }));
    semErro(ana, 'E55c' + tag);
    await ana.ctx.close();
  }
};

// ----- E56: passa da parede; mudar a distância do ponto move a faixa sem gravar o cano -----
const E56 = (tag, larg, alt) => async () => {
  const campo = campoSel('i_agua0001', 'cima', 0);
  // a) 2000 com o ponto a 1100 e teto de 2600: aceito, trecho em âmbar (classe passa) e a frase de passa
  {
    const { cid, ana, p } = await abreCano('E56 a Passa' + tag, 'cima:?>direita', larg, alt);
    await p.waitForSelector(campo, { timeout: ESPERA });
    await digita(p, campo, '2000', 'Enter');
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:2000>direita', 15000);
    const frase = 'A curva ficaria a 3100 mm do piso e a parede tem 2600 mm de altura. Confira.';
    const painel = await esperaPainel(p, 'i_agua0001', (c) => c.texto.indexOf(frase) >= 0);
    const f = await formaCanos(p);
    const desenho = !!f && f.ls.length === 1 && f.ls[0].passa && f.txt.indexOf('passa da parede?') >= 0;
    A.ok('E56a 2000: aceito (servidor "cima:2000>direita") e trecho em âmbar (classe passa) com "passa da parede?"', !!g && desenho, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, forma: f }));
    A.ok('E56a painel com "A curva ficaria a 3100 mm do piso e a parede tem 2600 mm de altura. Confira."', !!painel, JSON.stringify(painel ? painel.texto.slice(0, 400) : null));
    semErro(ana, 'E56a' + tag);
    await ana.ctx.close();
  }
  // b) distância do ponto 600 -> 1000 em "cima:500>direita:800>cima": a faixa anda 400 mm, o painel diz 1800 do canto esquerdo e nenhum cano é gravado
  {
    const { cid, ana, p } = await abreCano('E56 b Distancia' + tag, 'cima:500>direita:800>cima', larg, alt);
    await p.waitForSelector('#med-i_agua0001-dist', { timeout: ESPERA });
    const mol = await molduraDe(p);
    const f0 = await formaCanos(p);
    const n0 = opsCano(cid, 'i_agua0001').length;
    await digita(p, '#med-i_agua0001-dist', '1000', 'Enter');
    const d = await A.doc(cid, (x) => x.i_agua0001 && x.i_agua0001.dist === 1000, 15000);
    const painel = await esperaPainel(p, 'i_agua0001', (c) => c.texto.indexOf('curva a 1800 mm do canto esquerdo') >= 0);
    await A.sleep(2000);
    const f1 = await formaCanos(p);
    const n1 = opsCano(cid, 'i_agua0001').length;
    const srv = await canoServidor(cid, 'i_agua0001');
    const dx = f0 && f1 && f0.pl.length && f1.pl.length ? Math.min.apply(null, f1.pl.map((x) => x.left)) - Math.min.apply(null, f0.pl.map((x) => x.left)) : null;
    const esperadoDx = mol ? (400 / 3520) * mol.width : null;
    const anda = dx !== null && esperadoDx !== null && Math.abs(dx - esperadoDx) <= TOL;
    A.ok('E56b distância 600 -> 1000: servidor com dist 1000, painel "curva a 1800 mm do canto esquerdo" e faixa andou 400 mm', !!d && !!painel && anda,
      JSON.stringify({ dist: !!d, painel: !!painel, dx, esperadoDx }));
    A.ok('E56b sem gravar o cano: o cano do servidor segue "cima:500>direita:800>cima" e nenhuma gravação de cano nova', srv === 'cima:500>direita:800>cima' && n1 === n0,
      JSON.stringify({ srv, cano_antes: n0, cano_depois: n1 }));
    semErro(ana, 'E56b' + tag);
    await ana.ctx.close();
  }
};

// ----- E57: quatro curvas: sem Faz curva, com o limite; ids dos campos únicos e sem data-campo, data-item nem data-tipo -----
const E57 = (tag, larg, alt) => async () => {
  const { cid, ana, p } = await abreCano('E57 Limite' + tag, 'cima:100>direita:100>cima:100>direita:100>cima', larg, alt);
  const cur = await p.evaluate(() => document.querySelectorAll('[data-action="med-cano-curva"]').length);
  const texto = await p.evaluate(() => { const c = document.querySelector('.med-cano[data-item="i_agua0001"]'); return c ? c.textContent : ''; });
  const limite = texto.indexOf('Limite de 4 curvas: conte o resto na observação.') >= 0;
  const ids = await p.evaluate(() => { const els = Array.from(document.querySelectorAll('.med-cano-mm')); return { n: els.length, unicos: new Set(els.map((e) => e.id)).size, com: els.filter((e) => e.hasAttribute('data-campo') || e.hasAttribute('data-item') || e.hasAttribute('data-tipo')).length }; });
  A.ok('E57 4 curvas: sem "Faz curva" e com "Limite de 4 curvas: conte o resto na observação."', cur === 0 && limite, JSON.stringify({ faz: cur, limite }));
  A.ok('E57 cada campo de trecho tem id único na página (4 campos) e nenhum tem data-campo, data-item nem data-tipo', ids.n === 4 && ids.unicos === ids.n && ids.com === 0, JSON.stringify(ids));
  semErro(ana, 'E57' + tag);
  await ana.ctx.close();
};

// ----- E58: sem internet, os toques ficam na fila e chegam ao religar; demonstração só leitura, com as curvas escritas -----
const E58 = (tag, larg, alt) => async () => {
  const campo1 = campoSel('i_agua0001', 'cima', 1);
  // a) os toques do E50 com a internet cortada
  {
    const { cid, ana, p } = await abreCano('E58 a Sem internet' + tag, null, larg, alt);
    A.M.ctl.cortado = true;
    try {
      await tocaBotao(p, btCano('i_agua0001', 'cima'));
      await tocaBotao(p, btCurva('i_agua0001', 'cima'));
      await tocaBotao(p, btVira('i_agua0001', 'cima', 'direita'));
      await p.waitForSelector(campoSel('i_agua0001', 'cima', 0), { timeout: ESPERA });
      await p.fill(campoSel('i_agua0001', 'cima', 0), '500');
      await tocaBotao(p, btCurva('i_agua0001', 'cima'));
      await tocaBotao(p, btVira('i_agua0001', 'cima', 'cima'));
      await p.waitForSelector(campo1, { timeout: ESPERA });
      await p.fill(campo1, '800');
      await p.press(campo1, 'Enter');
      await A.sleep(2000);
      const sem = await canoServidor(cid, 'i_agua0001');
      const txtOff = await p.evaluate(() => { const c = document.querySelector('.med-cano[data-item="i_agua0001"]'); return c ? c.textContent : ''; });
      const formaOff = await formaCanos(p);
      A.ok('E58a sem internet: painel "sobe 500, vai 800 para a direita, sobe até o teto" e desenho com 4 vértices', txtOff.indexOf('sobe 500, vai 800 para a direita, sobe até o teto') >= 0 && !!formaOff && formaOff.pl.length === 1 && formaOff.pl[0].pontos === 4, JSON.stringify({ painel: txtOff.slice(0, 200), pl: formaOff ? formaOff.pl.map((x) => x.pontos) : null }));
      A.ok('E58a sem internet: a tela mostra o caminho e o servidor ainda não tem o valor final', sem !== 'cima:500>direita:800>cima', JSON.stringify({ servidor: sem }));
    } finally {
      A.M.ctl.cortado = false;
    }
    const chegou = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita:800>cima', 60000);
    A.ok('E58a religar: o servidor recebe "cima:500>direita:800>cima" (valor final) em até 60 s', !!chegou, JSON.stringify(chegou && chegou.i_agua0001 ? chegou.i_agua0001.cano : null));
    semErro(ana, 'E58a' + tag);
    await ana.ctx.close();
  }
  // b) demonstração: as curvas escritas aparecem, sem campo nem botão
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-f6b-'));
    const pagina = A.preparaPagina(tmp, true);
    const pd = await A.abreDemo(pagina);
    const erros = [];
    pd.on('pageerror', (e) => erros.push(e.message));
    await abreFichaDemoQualquer(pd);
    await fechaFichaDemo(pd);
    const nomeDemo = await pd.evaluate(() => {
      const S = window.__estado();
      const c = (S.medicoes || []).find((x) => x && typeof x === 'object' && !x.excluido);
      if (!c) return null;
      if (!Object.keys(c).some((k) => c[k] && c[k].t === 'parede' && c[k].rot === 'A')) c.i_parede_a = { t: 'parede', rot: 'A', comp: 3000 };
      c.i_dup0001 = { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300, cano: 'cima:500>direita:800>cima' };
      return c.nome || '';
    });
    if (nomeDemo === null) throw new Error('demonstração sem cômodo para semear');
    await abreFichaDemoQualquer(pd);
    await pd.locator('#ficha-med .med-comodo', { hasText: nomeDemo }).first().tap({ timeout: ESPERA });
    await pd.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await tocaItem(pd, 'i_dup0001');
    const painel = await esperaPainel(pd, 'i_dup0001', (x) => x.texto.indexOf('vai 800 para a direita') >= 0);
    const n = await pd.evaluate(() => ({ campos: document.querySelectorAll('.med-cano-mm').length, curva: document.querySelectorAll('[data-action="med-cano-curva"]').length, lado: document.querySelectorAll('[data-action="med-cano-lado"]').length }));
    A.ok('E58b demonstração: curvas escritas ("vai 800 para a direita") e sem campo nem botão', !!painel && n.campos === 0 && n.curva === 0 && n.lado === 0, JSON.stringify({ texto: painel ? painel.texto.slice(0, 200) : null, n }));
    A.ok('E58b sem erro de página na demonstração', erros.length === 0, erros.join(' | '));
    await pd.context().close();
  }
};

const toastTxt = (page) => page.evaluate(() => { const x = document.getElementById('toast'); return x ? x.textContent : ''; });
// ----- E60 (F6d, partes a a i): painel com rascunho segura o que mostrava; foco; Tab; clique sem foco -----
const btLado = (id, lado) => '.med-cano[data-item="' + id + '"] [data-action="med-cano-lado"][data-lado="' + lado + '"]';
const focoAtual = (page) => page.evaluate(() => { const a = document.activeElement; return a ? { id: a.id || '', tag: a.tagName, action: a.getAttribute('data-action') || '', vira: a.getAttribute('data-vira') || '', lado: a.getAttribute('data-lado') || '' } : null; });
const ariaLado = (page, id, lado) => page.evaluate((s) => { const b = document.querySelector(s); return b ? b.getAttribute('aria-pressed') : null; }, btLado(id, lado));
const seloTexto = (page) => page.evaluate(() => (document.getElementById('med-selo') || {}).textContent || '');
const E60 = (tag, larg, alt) => async () => {
  // a) ficha conferida; o colega grava; o painel segue o que mostrava; corrigir e sair mostra o conflito
  {
    const { cid, ana, p } = await abreCano('E60 a Conferida' + tag, 'cima:500>direita', larg, alt);
    // conferir: "Vi a mudança" só se a janela mostrar mudanças; depois "Marcar como conferida" (medConfMudouAtualiza)
    await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 });
    await p.waitForSelector('#modal #med-conf-form', { timeout: 15000 });
    await A.espera(async () => (await p.locator('#modal #med-conf-vi:not([disabled]), #modal #med-conf-ok:not([disabled])').count()) > 0, 15000);
    if ((await p.locator('#modal #med-conf-vi:visible:not([disabled])').count()) > 0) { await p.click('#modal #med-conf-vi'); await A.sleep(800); }
    await p.click('#modal #med-conf-ok', { timeout: 15000 });
    await A.espera(async () => (await seloTexto(p)).indexOf('Não conferida') < 0 && (await seloTexto(p)).indexOf('conferida') >= 0, 15000);
    await p.waitForSelector(campoSel('i_agua0001', 'cima', 0), { timeout: ESPERA });
    await p.fill(campoSel('i_agua0001', 'cima', 0), '60,5');
    await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await A.sleep(1000);
    await A.escreveSemVer(cid, 'i_agua0001', { cano: 'cima:900>esquerda' }, A.M.cookieBeto);
    const naoConf = await A.espera(async () => (await seloTexto(p)).indexOf('Não conferida') >= 0, 15000);
    await A.sleep(1500);
    const painel0 = await valorDoPainel(p, 'i_agua0001');
    const campo0 = await campoValor(p, campoSel('i_agua0001', 'cima', 0));
    A.ok('E60a Beto grava com rascunho: ficha "Não conferida", painel segue "cima:500>direita" e o campo segue "60,5"', naoConf && painel0 === 'cima:500>direita' && campo0 === '60,5', JSON.stringify({ naoConf, painel0, campo0 }));
    await p.fill(campoSel('i_agua0001', 'cima', 0), '600');
    await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:600>direita', 15000);
    const conf = await A.espera(() => conflitoCano(p), 15000);
    const dados = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
    const antes = (dados && dados.i_agua0001 && Array.isArray(dados.i_agua0001.antes) ? dados.i_agua0001.antes : []).filter((l) => l && l.campo === 'cano').map((l) => l.valor);
    A.ok('E60a corrigir para 600 e sair: servidor "cima:600>direita", "antes" com "cima:900>esquerda" e conflito na tela', !!g && antes.indexOf('cima:900>esquerda') >= 0 && !!conf,
      JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, antes, conf }));
    semErro(ana, 'E60a' + tag);
    await ana.ctx.close();
  }
  // b) sem tirar o foco (iPhone): o campo em foco grava com o clique no botão Baixo; o Faz curva também
  {
    const { cid, ana, p } = await abreCano('E60 b Sem foco' + tag, 'cima:500>direita', larg, alt);
    const nOpsB = opsCano(cid, 'i_agua0001').length;
    await p.fill(campoSel('i_agua0001', 'cima', 0), '600');
    await p.evaluate((s) => document.querySelector(s).click(), btLado('i_agua0001', 'baixo'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:600>direita+baixo', 15000);
    const pres = await A.espera(async () => (await ariaLado(p, 'i_agua0001', 'baixo')) === 'true', 1000);
    const opsB = opsCano(cid, 'i_agua0001').slice(nOpsB).map((x) => x.cano);
    A.ok('E60b uma gravação do 600 e uma do lado: ' + JSON.stringify(opsB), JSON.stringify(opsB) === JSON.stringify(['cima:600>direita', 'cima:600>direita+baixo']), JSON.stringify(opsB));
    A.ok('E60b clique em Baixo sem tirar o foco: servidor "cima:600>direita+baixo" e Baixo com aria-pressed true em 1 s', !!g && pres, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, pres }));
    semErro(ana, 'E60b' + tag);
    await ana.ctx.close();
  }
  {
    const { cid, ana, p } = await abreCano('E60 b2 Faz curva' + tag, 'cima:500>direita', larg, alt);
    await p.fill(campoSel('i_agua0001', 'cima', 0), '600');
    await p.evaluate((s) => document.querySelector(s).click(), btCurva('i_agua0001', 'cima'));
    const aberta = await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:600>direita', 15000);
    A.ok('E60b2 Faz curva com clique sem foco: a escolha abre e o servidor tem o 600', aberta && !!g, JSON.stringify({ aberta, servidor: g ? g.i_agua0001.cano : null }));
    semErro(ana, 'E60b2' + tag);
    await ana.ctx.close();
  }
  // c) rascunho em outro caminho: o "0" de Cima fica; o toque em Baixo tira só o Baixo
  {
    const { cid, ana, p } = await abreCano('E60 c Outro caminho' + tag, 'cima:500>direita+baixo', larg, alt);
    await p.fill(campoSel('i_agua0001', 'cima', 0), '0');
    await tocaBotao(p, btLado('i_agua0001', 'baixo'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita', 15000);
    const desligou = await A.espera(async () => (await ariaLado(p, 'i_agua0001', 'baixo')) === 'false' && (await p.locator('.med-cano[data-item="i_agua0001"] .med-cano-cam[data-lado="baixo"]').count()) === 0, ESPERA);
    const zero = await campoValor(p, campoSel('i_agua0001', 'cima', 0));
    A.ok('E60c rascunho em Cima e toque em Baixo: servidor "cima:500>direita", Baixo apagado e "0" ainda no campo de Cima', !!g && desligou && zero === '0', JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, desligou, zero }));
    semErro(ana, 'E60c' + tag);
    await ana.ctx.close();
  }
  // d) Enter e Tab: 600 no 1º trecho vai ao 2º campo; Tab do campo comum cai no botão Cima (nunca no body)
  {
    const { cid, ana, p } = await abreCano('E60 d Enter' + tag, 'cima:500>direita:800>cima', larg, alt);
    await A.sleep(450); // o cartão abriu; a trava do toque duplo passa antes de digitar (F6f, 8)
    await p.fill(campoSel('i_agua0001', 'cima', 0), '600');
    await p.press(campoSel('i_agua0001', 'cima', 0), 'Enter');
    await A.sleep(1200);
    const f1 = await focoAtual(p);
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:600>direita:800>cima', 15000);
    A.ok('E60d Enter: servidor "cima:600>direita:800>cima" e foco no campo cima-1', !!g && !!f1 && f1.id === 'med-i_agua0001-cano-cima-1', JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, f1 }));
    semErro(ana, 'E60d' + tag);
    await ana.ctx.close();
  }
  {
    const { cid, ana, p } = await abreCano('E60 d Tab' + tag, 'cima:500>direita:800>cima', larg, alt);
    await A.sleep(450); // o cartão abriu; a trava do toque duplo passa antes de digitar (F6f, 8)
    await p.fill(campoSel('i_agua0001', 'cima', 0), '600');
    await p.press(campoSel('i_agua0001', 'cima', 0), 'Tab');
    await A.sleep(1200);
    const f2 = await focoAtual(p);
    A.ok('E60d Tab: foco no campo cima-1', !!f2 && f2.id === 'med-i_agua0001-cano-cima-1', JSON.stringify(f2));
    semErro(ana, 'E60d Tab' + tag);
    await ana.ctx.close();
  }
  {
    const { cid, ana, p } = await abreCano('E60 d Altura' + tag, 'cima', larg, alt);
    await A.sleep(450); // o cartão abriu; a trava do toque duplo passa antes de digitar (F6f, 8)
    await p.fill('#med-i_agua0001-altura', '600');
    await p.press('#med-i_agua0001-altura', 'Tab');
    await A.sleep(1200);
    const f3 = await focoAtual(p);
    A.ok('E60d Tab da altura: foco no botão Cima (nunca no body)', !!f3 && f3.tag !== 'BODY' && f3.action === 'med-cano-lado' && f3.lado === 'cima', JSON.stringify(f3));
    semErro(ana, 'E60d Altura' + tag);
    await ana.ctx.close();
  }
  // e) escolha aberta com foco em Direita; a observação muda (a revisão sobe, o cano não); o foco segue em Direita
  {
    const { cid, ana, p } = await abreCano('E60 e Segundo lado' + tag, 'cima', larg, alt);
    await tocaBotao(p, btCurva('i_agua0001', 'cima'));
    await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
    await p.focus(btVira('i_agua0001', 'cima', 'direita'));
    await A.escreveSemVer(cid, 'i_agua0001', { obs: 'Teste do segundo lado' }, A.M.cookieBeto);
    await A.sleep(4000);
    const f = await focoAtual(p);
    const abertas = (await viraAbertos(p, 'i_agua0001')).length;
    A.ok('E60e observação do colega: foco segue em Direita e a escolha continua aberta', !!f && f.vira === 'direita' && abertas === 2, JSON.stringify({ f, abertas }));
    semErro(ana, 'E60e' + tag);
    await ana.ctx.close();
  }
  // g) rascunho "0" em Cima e a Parede some (Beto grava parede:null): o aviso cita o trecho e o 0; "Falta salvar" some; Fechar fecha
  {
    const nomeG = 'E60 g Sem parede' + tag;
    const { cid, ana, p } = await abreCano(nomeG, 'cima:500>direita', larg, alt);
    await p.fill(campoSel('i_agua0001', 'cima', 0), '0');
    await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await esperaTexto(p, 'Falta salvar: Tubulação, trecho 1 (Cima)', 3000);
    await A.escreveSemVer(cid, 'i_agua0001', { parede: null }, A.M.cookieBeto);
    const aviso = await A.espera(async () => (await toastTxt(p)).indexOf('Tubulação, trecho 1 (Cima): "0" não foi gravado.') >= 0, 8000);
    const semFalta = await A.espera(async () => !(await faltaSalvar(p)), 6000);
    await tocaBotao(p, '[data-action="med-fechar"]');
    const fechou = await A.espera(async () => (await p.evaluate(() => document.getElementById('ficha-med').innerHTML.length)) === 0, 6000);
    A.ok('E60g rascunho "0" e a Parede some: aviso "Tubulação, trecho 1 (Cima): \"0\" não foi gravado.", sem "Falta salvar" e Fechar fecha a ficha',
      aviso && semFalta && fechou, JSON.stringify({ aviso, semFalta, fechou }));
    semErro(ana, 'E60g' + tag);
    await ana.ctx.close();
  }
  // h) conflito no cano com rascunho: "Voltar para a opção 2" avisa o "0", o painel mostra a opção 2 e não sobra "0" no campo
  {
    const nomeH = 'E60 h Conflito' + tag;
    const { cid, ana, p } = await abreCano(nomeH, 'cima:500>direita:800>cima', larg, alt);
    cortaLeitura(true);
    try {
      await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:500>direita:900>cima' });
      await A.sleep(800);
      await p.fill(campoSel('i_agua0001', 'cima', 0), '0');
      await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
      await esperaTexto(p, 'Falta salvar: Tubulação, trecho 1 (Cima)', 3000);
      await p.fill(campoSel('i_agua0001', 'cima', 1), '700');
      await p.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
      await A.sleep(800);
      cortaLeitura(false); // a leitura volta: o conflito chega pela cópia (como no E32)
      const conf = await A.espera(() => conflitoCano(p), 15000);
      const opcao2 = await A.espera(async () => (await botoesTodos(p)).indexOf('Voltar para a opção 2') >= 0, 8000);
      await tocaBotao(p, 'button:has-text("Voltar para a opção 2")');
      const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita:900>cima', 15000);
      const aviso = await A.espera(async () => (await toastTxt(p)).indexOf('Tubulação, trecho 1 (Cima): "0" não foi gravado.') >= 0, 8000);
      await A.sleep(1000);
      const campo0 = await campoValor(p, campoSel('i_agua0001', 'cima', 0));
      const sobra = await faltaSalvar(p);
      A.ok('E60h conflito com rascunho: "Voltar para a opção 2" grava "cima:500>direita:900>cima", avisa o "0", o campo volta a 500 e some "Falta salvar"',
        !!conf && opcao2 && !!g && aviso && campo0 === '500' && !sobra, JSON.stringify({ conf, opcao2, servidor: g ? g.i_agua0001.cano : null, aviso, campo0, sobra }));
    } finally {
      cortaLeitura(false);
    }
    semErro(ana, 'E60h' + tag);
    await ana.ctx.close();
  }
  // f) cômodo apagado de vez com 800 digitado e em foco: o aviso cita o trecho e o 800 (como o D2 de teste-medicao-tela)
  {
    const nomeF = 'E60 f Apagado' + tag;
    const { cid, ana, p } = await abreCano(nomeF, 'cima:?>direita', larg, alt);
    await p.fill(campoSel('i_agua0001', 'cima', 0), '800');
    // o cômodo sai da cópia pelo servidor (o harness não expõe o estado da página fora da demonstração)
    cortaLeitura(true);
    let apagouDeVez = false;
    try {
      const rOp = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: A.M.cookieBeto, 'x-op': A.chaveOp() });
      if (rOp.s !== 200) throw new Error('marcar excluído recusado: ' + rOp.s + ' ' + JSON.stringify(rOp.j).slice(0, 200));
      // Ana apaga de vez pela mesma rota da tela (/api/medicao/apagar), com a versão que o servidor tem agora
      const docF = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      const rAp = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/apagar', { chave: A.chaveOp(), id: cid, v: docF ? docF.v : undefined }, { cookie: A.M.cookie });
      if (rAp.s !== 200) throw new Error('apagar de vez recusado: ' + rAp.s + ' ' + JSON.stringify(rAp.j).slice(0, 200));
      apagouDeVez = (await A.lerDoc(A.M.PSERV, A.M.cookie, cid)) === null;
    } finally {
      cortaLeitura(false);
    }
    A.ok('E60f o servidor apagou o cômodo de vez (lerDoc nulo)', apagouDeVez, '');
    const aviso = await A.espera(async () => { const x = await toastTxt(p); return /Este cômodo foi apagado\./.test(x) && x.indexOf('Tubulação, trecho 1 (Cima): "800" não foi gravado.') >= 0; }, 8000);
    A.ok('E60f cômodo apagado de vez com 800 em foco: "Este cômodo foi apagado." e o aviso cita "Tubulação, trecho 1 (Cima)" e "800"', aviso, JSON.stringify(await toastTxt(p)));
    // F6f, 2: sem cômodo na ficha não há "sessão vencida": nada guardado para o aviso de volta
    const perdido = await p.evaluate(() => { try { return sessionStorage.getItem('kl_med_perdido') || ''; } catch (e) { return ''; } });
    A.ok('E60f2 sem aviso de sessão vencida: sessionStorage kl_med_perdido vazio ou ausente', perdido === '', JSON.stringify(perdido));
    semErro(ana, 'E60f' + tag);
    await ana.ctx.close();
  }
  // i) Fechar e voltar para a lista com a escolha aberta; o mesmo ponto volta com a escolha fechada (F6d, 9)
  {
    const nomeI = 'E60 i Voltar' + tag;
    const { cid, ana, p } = await abreCano(nomeI, 'cima', larg, alt);
    await tocaBotao(p, btCurva('i_agua0001', 'cima'));
    await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
    await tocaBotao(p, '[data-action="med-frente-fechar"]');
    await A.sleep(800);
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await tocaItem(p, 'i_agua0001');
    await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
    const n = (await viraAbertos(p, 'i_agua0001')).length;
    A.ok('E60i fechar o desenho e reabrir o mesmo ponto: escolha fechada', n === 0, JSON.stringify({ n }));
    semErro(ana, 'E60i' + tag);
    await ana.ctx.close();
  }
  // F6f, 9: abre a escolha, abre outro ponto no desenho e volta: a escolha do primeiro está fechada
  {
    const nomeI2 = 'E60 i2 Outro ponto' + tag;
    const cid = await A.semeiaComodo(nomeI2, A.projetoDaVez(), {}, base({
      i_agua0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
      i_agua0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1500, altura: 1100 },
    }));
    const ana = await aparelhoTela(larg, alt);
    const p = ana.page;
    await A.abreComodo(p, nomeI2);
    await p.waitForSelector('#med-frente-svg', { timeout: ESPERA });
    await tocaItem(p, 'i_agua0001');
    await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
    await tocaBotao(p, btCurva('i_agua0001', 'cima'));
    await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
    await tocaItem(p, 'i_agua0002');
    await p.waitForSelector(btCano('i_agua0002', 'cima'), { timeout: ESPERA });
    await tocaItem(p, 'i_agua0001');
    await p.waitForSelector(btCano('i_agua0001', 'cima'), { timeout: ESPERA });
    const n2 = (await viraAbertos(p, 'i_agua0001')).length;
    A.ok('E60i2 outro ponto no desenho e volta ao primeiro: escolha fechada', n2 === 0, JSON.stringify({ n2 }));
    semErro(ana, 'E60i2' + tag);
    await ana.ctx.close();
  }
  // j) "Tirar curva" e desligar Cima com "0" ou 600 em foco, clique sem mover o foco (F6f, 3): sem "Falta salvar", e o botão seguinte responde
  for (const caso of [
    { k: 'Tirar 0', acao: 'tira', valor: '0' },
    { k: 'Tirar 600', acao: 'tira', valor: '600' },
    { k: 'Desligar 0', acao: 'desliga', valor: '0' },
    { k: 'Desligar 600', acao: 'desliga', valor: '600' },
  ]) {
    const nomeJ = 'E60 j ' + caso.k + tag;
    const { cid, ana, p } = await abreCano(nomeJ, 'cima:500>direita', larg, alt);
    await A.sleep(450);
    p.removeAllListeners('dialog');
    p.on('dialog', (d) => { try { d.accept(); } catch (e) { /* o confirm de desligar é aceito */ } });
    await p.fill(campoSel('i_agua0001', 'cima', 0), caso.valor);
    if (caso.acao === 'tira') {
      await p.evaluate((s) => document.querySelector(s).click(), btTira('i_agua0001', 'cima'));
      const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima', 15000);
      await A.sleep(1500);
      const falta = await faltaSalvar(p);
      await p.evaluate((s) => document.querySelector(s).click(), btCurva('i_agua0001', 'cima'));
      const responde = await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
      A.ok('E60j ' + caso.k + ': servidor "cima", sem "Falta salvar" e "Faz curva" responde', !!g && !falta && responde, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, falta, responde }));
    } else {
      await p.evaluate((s) => document.querySelector(s).click(), btLado('i_agua0001', 'cima'));
      const g = await A.doc(cid, (d) => d.i_agua0001 && !d.i_agua0001.cano, 15000);
      await A.sleep(1500);
      const falta = await faltaSalvar(p);
      await p.evaluate((s) => document.querySelector(s).click(), btLado('i_agua0001', 'cima'));
      const g2 = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima', 15000);
      A.ok('E60j ' + caso.k + ': servidor sem "cano", sem "Falta salvar" e ligar Cima responde', !!g && !falta && !!g2, JSON.stringify({ apagou: !!g, falta, ligou: !!g2 }));
    }
    semErro(ana, 'E60j ' + caso.k + tag);
    await ana.ctx.close();
  }
};

// ----- E59: Enter em "Faz curva" leva o foco ao primeiro lado; Enter no lado leva ao campo; o foco nunca vai ao body -----
const E59 = (tag, larg, alt) => async () => {
  const { cid, ana, p } = await abreCano('E59 Foco' + tag, 'cima', larg, alt);
  const alvo = () => p.evaluate(() => { const a = document.activeElement; return a ? { id: a.id || '', action: a.getAttribute('data-action') || '', vira: a.getAttribute('data-vira') || '', tag: a.tagName } : null; });
  const passos = [];
  await p.focus(btCurva('i_agua0001', 'cima'));
  await p.keyboard.press('Enter');
  await A.espera(async () => (await viraAbertos(p, 'i_agua0001')).length === 2, ESPERA);
  const a1 = await alvo();
  passos.push(a1);
  await p.keyboard.press('Enter');
  await A.sleep(1500);
  const a2 = await alvo();
  passos.push(a2);
  const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:?>esquerda', 15000);
  const nuncaBody = passos.every((a) => a && a.tag !== 'BODY');
  A.ok('E59 Enter em "Faz curva": foco vai ao primeiro lado da escolha (Esquerda)', !!a1 && a1.action === 'med-cano-vira' && a1.vira === 'esquerda', JSON.stringify(a1));
  A.ok('E59 Enter no lado: servidor "cima:?>esquerda" e foco no campo do trecho que ficou sem medida', !!g && !!a2 && a2.id === campoSel('i_agua0001', 'cima', 0).slice(1), JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, foco: a2 }));
  A.ok('E59 o foco nunca vai para o body', nuncaBody, JSON.stringify(passos));
  semErro(ana, 'E59' + tag);
  await ana.ctx.close();
};

// ----- E61: rascunhos em outros trechos (cima:500>direita:800>cima+baixo:300>esquerda; f6e, 6) -----
const E61 = (tag, larg, alt) => async () => {
  const CANO61 = 'cima:500>direita:800>cima+baixo:300>esquerda';
  const BETO61 = 'cima:900>direita:800>cima+baixo:300>esquerda';
  const c0 = campoSel('i_agua0001', 'cima', 0);
  const c1 = campoSel('i_agua0001', 'cima', 1);
  const b0 = campoSel('i_agua0001', 'baixo', 0);
  // a) rascunho no trecho 2 de Cima (índice 1); Beto muda o trecho 1: o painel espera e o texto segue no trecho 2; corrigir abre o conflito
  {
    const { cid, ana, p } = await abreCano('E61 a Trecho 2' + tag, CANO61, larg, alt);
    await p.waitForSelector(c1, { timeout: ESPERA });
    await digita(p, c1, '0', 'Enter');
    const faltaT2 = await esperaTexto(p, 'Falta salvar: Tubulação, trecho 2 (Cima)', 3000);
    await escreveBeto(cid, 'i_agua0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: BETO61 });
    await A.sleep(4000);
    const valor = await valorDoPainel(p, 'i_agua0001');
    const campoV = await campoValor(p, c1);
    const esperou = valor === CANO61 && campoV === '0';
    await p.fill(c1, '600');
    await p.press(c1, 'Enter');
    const conf = await A.espera(() => conflitoCano(p), 10000);
    const antes = await antesCano(cid, 'i_agua0001');
    A.ok('E61a rascunho no trecho 2 de Cima: "Falta salvar: Tubulação, trecho 2 (Cima)"; o painel espera (campo segue com 0); corrigir abre o conflito com o do colega',
      faltaT2 && esperou && conf && antes.indexOf(BETO61) >= 0, JSON.stringify({ faltaT2, valor, campo: campoV, conflito: conf, antes }));
    semErro(ana, 'E61a' + tag);
    await ana.ctx.close();
  }
  // b) rascunhos nos trechos 1 e 2 de Cima; Tirar curva em Cima tira a última curva: o trecho 2 perde o rascunho e o trecho 1 fica
  {
    const { cid, ana, p } = await abreCano('E61 b Tirar' + tag, CANO61, larg, alt);
    await p.waitForSelector(c0, { timeout: ESPERA });
    await digita(p, c0, '0', 'Enter');
    await digita(p, c1, '0', 'Enter');
    await esperaTexto(p, 'Tubulação, trecho 2 (Cima)', 3000);
    await tocaBotao(p, btTira('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita+baixo:300>esquerda', 15000);
    await A.sleep(2500);
    const v0 = await campoValor(p, c0);
    const e0 = await erroDoCampo(p, c0);
    const txt = await textoTodo(p);
    const existeC1 = await p.evaluate((s) => !!document.querySelector(s), c1);
    A.ok('E61b Tirar curva em Cima: servidor "cima:500>direita+baixo:300>esquerda"; o rascunho do trecho 1 fica e o do trecho 2 some',
      !!g && v0 === '0' && e0 !== '' && !existeC1 && txt.indexOf('Tubulação, trecho 1 (Cima)') >= 0 && txt.indexOf('Tubulação, trecho 2 (Cima)') < 0,
      JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, v0, e0, existeC1 }));
    semErro(ana, 'E61b' + tag);
    await ana.ctx.close();
  }
  // c) rascunho em Baixo não some ao tirar a curva de Cima
  {
    const { cid, ana, p } = await abreCano('E61 c Baixo' + tag, CANO61, larg, alt);
    await p.waitForSelector(b0, { timeout: ESPERA });
    await digita(p, b0, '0', 'Enter');
    await esperaTexto(p, 'Tubulação, trecho 1 (Baixo)', 3000);
    await tocaBotao(p, btTira('i_agua0001', 'cima'));
    const g = await A.doc(cid, (d) => d.i_agua0001 && d.i_agua0001.cano === 'cima:500>direita+baixo:300>esquerda', 15000);
    await A.sleep(2500);
    const vB = await campoValor(p, b0);
    const eB = await erroDoCampo(p, b0);
    const txt = await textoTodo(p);
    A.ok('E61c rascunho em Baixo não some ao tirar curva de Cima: servidor certo; o campo de Baixo segue com 0 e a faixa cita Baixo',
      !!g && vB === '0' && eB !== '' && txt.indexOf('Tubulação, trecho 1 (Baixo)') >= 0, JSON.stringify({ servidor: g ? g.i_agua0001.cano : null, vB, eB }));
    semErro(ana, 'E61c' + tag);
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
    await A.bloco('E22 marcar um ponto tocando no lugar vazio', E22('', 402, 714));
    await A.bloco('E23 cancelar, toque duplo e trocar de aba', E23('', 402, 714));
    await A.bloco('E24 lista curta quando o toque pega mais de um item', E24('', 402, 714));
    await A.bloco('E25 sem internet, e o servidor recebe ao religar', E25('', 402, 714));
    await A.bloco('E26 limite de 200 itens e demonstração só leitura', E26('', 402, 714));
    await A.bloco('E27 recusa do servidor ao ponto novo', E27('', 402, 714));
    await A.bloco('E28 largura de 320 px com escolha e lista', E28());
    await A.bloco('E29 sessão vencida com a escolha aberta', E29('', 402, 714));
    await A.bloco('E30 um toque em Cima, Baixo e desligar', E30('', 402, 714));
    await A.bloco('E31 a marcação do colega não some', E31('', 402, 714));
    await A.bloco('E39 Cima e Baixo com dois toques seguidos', E39('', 402, 714));
    await A.bloco('E30 em 320 px, sem rolagem lateral', E30('-320', 320, 640));
    await A.bloco('E32 antes de a cópia chegar', E32('', 402, 714));
    await A.bloco('E33 três valores de tubulação', E33('', 402, 714));
    await A.bloco('E34 caminho com curva gravado', E34('', 402, 714));
    await A.bloco('E35 sem faixa, com painel e texto', E35('', 402, 714));
    await A.bloco('E36 tubulação só leitura (demonstração)', E36('', 402, 714));
    await A.bloco('E37 sem internet, Cima e Direita', E37('', 402, 714));
    await A.bloco('E38 colega apagou o cano', E38('', 402, 714));
    await A.bloco('E40 rótulos não se cobrem', E40('', 402, 714));
    await A.bloco('E40 rótulos não se cobrem em 320 px', E40('-320', 320, 640));
    await A.bloco('E41 dedo parado no botão Esquerda', E41('', 402, 714));
    await A.bloco('E42 faixa por cima de pilar e janela', E42('', 402, 714));
    await A.bloco('E43 rótulo nos cantos, dentro do desenho', E43('', 402, 714));
    await A.bloco('E44 toque duplo no Cima não desliga', E44('', 402, 714));
    await A.bloco('E45 desligar com a cópia antiga', E45('', 402, 714));
    await A.bloco('E46 foco no botão da tubulação', E46('', 402, 714));
    await A.bloco('E47 janela de conferir mostra não informado virou sobe até o teto', E47('', 402, 714));
    await A.bloco('E50 cinco toques e dois números', E50('', 402, 714));
    await A.bloco('E50 em 320 px, sem rolagem lateral', E50('-320', 320, 640));
    await A.bloco('E51 um toque em Faz curva com o número ainda no campo', E51('', 402, 714));
    await A.bloco('E52 nada antes do lado', E52('', 402, 714));
    await A.bloco('E53 rascunho com valor inválido', E53('', 402, 714));
    await A.bloco('E54 a curva do colega não some', E54('', 402, 714));
    await A.bloco('E55 tirar curva e desligar caminho com curva', E55('', 402, 714));
    await A.bloco('E56 passa da parede e mudar a distância', E56('', 402, 714));
    await A.bloco('E57 limite de 4 curvas e ids', E57('', 402, 714));
    await A.bloco('E58 sem internet e demonstração só leitura', E58('', 402, 714));
    await A.bloco('E59 Enter em Faz curva e foco', E59('', 402, 714));
    await A.bloco('E60 revisão do Faz curva (a a i)', E60('', 402, 714));
    await A.bloco('E61 rascunhos em outros trechos', E61('', 402, 714));
    await A.bloco('E12 repete E1, E2, E5, E21, E22, E30 e E31 em 375 x 667', async () => {
      await E1('-375', 375, 667)();
      await E2('-375', 375, 667)();
      await E5('-375', 375, 667)();
      await E21('-375', 375, 667)();
      await E22('-375', 375, 667)();
      await E30('-375', 375, 667)();
      await E31('-375', 375, 667)();
      await E50('-375', 375, 667)();
      await E51('-375', 375, 667)();
    });
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
