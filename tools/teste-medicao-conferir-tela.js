// Testes da conferência e dos dois valores na tela (M5, rodadas E1 a E3). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23300 a 23339, repassador 23340 a 23379. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0
// (o F0, dos ganchos do repassador, roda antes e não precisa dele).
// Uso: node tools/teste-medicao-conferir-tela.js   (SO=F1 roda só esse bloco)
'use strict';
const A = require('./apoio-medicao-tela.js');
const fs = require('fs'), os = require('os'), path = require('path');

// ---------- E1a: dois valores (contrato M5, E1; K1 a K5, K10, K11, K14) ----------
// parede C: Ana grava `antes`; Beto grava `depois` sem ver a revisão, então `antes` vai para "antes" e o atual é o de Beto
async function cenarioC(nome, antes, depois) {
  const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, { i_parede_c: { t: 'parede', rot: 'C', comp: antes } });
  if (depois !== undefined) await A.escreveSemVer(cid, 'i_parede_c', { comp: depois }, A.M.cookieBeto);
  const p = (await A.aparelho(A.USUARIO)).page;
  await A.abreComodo(p, nome);
  return { cid, p };
}
// "acao:valor" de cada botão do item, na ordem da tela
const botoes = (p, item) => p.evaluate((i) => Array.from(document.querySelectorAll('#med-contas [data-action="med-resolve"][data-item="' + i + '"]')).map((b) => b.dataset.acao + ':' + b.dataset.v), item);
const esperaTexto = (p, t) => A.espera(async () => (await A.contasTexto(p)).indexOf(t) >= 0, 15000);
const temComp = (x, v) => !!x.i_parede_c && x.i_parede_c.comp === v && !(x.i_parede_c.antes || []).some((l) => l && l.campo === 'comp');
// vão de porta de 800 por 2100 (como a demonstração); E1b: outro celular o remove ou esvazia sem ver as medidas
const VAO = { t: 'vao', tipo: 'porta', parede: 'B', dist: 300, largura: 800, altura: 2100 };
// seletor do botão de escolha (med-resolve) de um item, com o campo quando há
const seletorAcao = (acao, item, campo) => '#med-contas [data-action="med-resolve"][data-acao="' + acao + '"][data-item="' + item + '"]' + (campo ? '[data-campo="' + campo + '"]' : '');
const temBotao = (p, acao, item, campo) => p.evaluate((s) => !!document.querySelector(s), seletorAcao(acao, item, campo));

// ---------- E2a: conferir (contrato M5, E2a; V1 a V5, V11, V12; K2 e K3 com a conferência) ----------
const DIAGONAIS = { i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 } };
// cozinha completa (com altura); sem diagonais a não ser que o extra as traga
const ITENS_SEM_DIAG = (extra) => Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 } }, extra || {});
const ITENS_COZINHA = (extra) => Object.assign({}, ITENS_SEM_DIAG(), DIAGONAIS, extra || {});
const abreConferir = async (p) => { await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 }); await p.waitForSelector('#modal #med-conf-form, #modal h2', { timeout: 15000 }); };
// abre a janela de conferir; se a sessão ainda não disse quem entrou, a tela avisa e não abre: toca de novo (rodada G, item 1)
const abreConferirJa = async (p) => { for (let i = 0; i < 10; i++) { await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 }); if (await A.espera(async () => p.evaluate(() => !!document.querySelector('#modal #med-conf-form textarea[data-conta]')), 3000)) return true; await A.sleep(1500); } return false; };
// espera as abas (como aguardaTabs), sem falhar se a sessão ainda não chegou
const tabsProntas = (p) => A.espera(async () => p.evaluate(() => !document.getElementById('splash') && document.querySelectorAll('button.tab[role="tab"]').length > 0), 20000);
const textosDaJanela = (p) => p.evaluate(() => Array.from(document.querySelectorAll('#med-conf-form textarea[data-conta]')).map((t) => t.dataset.conta));
const textoDaSecao = (p) => p.evaluate(() => (document.getElementById('med-conferir') || {}).textContent || '');
// a conferência pela rota (sem a janela), com a versão de agora: para pôr a ficha conferida antes de outro passo
async function conferePorRota(cid, ressalvas) {
  const doc = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
  const r = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: doc.v, ressalvas }, { cookie: A.M.cookie });
  if (r.s !== 200) throw new Error('conferir pela rota recusado: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 200));
  return r.j;
}

(async () => {
  try {
    // F0: os três ganchos do repassador (segura, perde e antes), contra um servidor de mentira, sem navegador
    await A.bloco('F0 ganchos do repassador: segura, perde e antes', A.fumacaGanchos);
    if (!A.temPlaywright()) await A.termina(true);

    await A.sobeNuvem({ pserv: 23300 + Math.floor(Math.random() * 40), pproxy: 23340 + Math.floor(Math.random() * 40) });
    // F1: fumaça da tela: semeia a cozinha, abre a ficha e confere o título
    await A.bloco('F1 fumaça: cozinha semeada, ficha aberta, título confere', async () => {
      A.ok('F1 Beto tem sessão de escritório (cookie de Beto criado)', !!A.M.cookieBeto, A.M.cookieBeto);
      await A.semeiaComodo('Cozinha', A.PROJETOS[0], {}, A.COZINHA);
      const ana = await A.aparelho(A.USUARIO);
      await A.abreComodo(ana.page, 'Cozinha');
      const titulo = await ana.page.textContent('#ficha-med .med-titulo h2');
      A.ok('F1 o título da ficha é Cozinha', titulo.trim() === 'Cozinha', titulo);
    });
    // K1 a K5, K10, K11, K14: dois valores na tela (E1a)
    await A.bloco('K1 parede C: dois valores; a tela mostra os dois, com quem e quando, e os dois botões', async () => {
      const { p } = await cenarioC('Conflito K1', 3250, 3520);
      const chegou = await esperaTexto(p, 'tinha anotado 3250 mm');
      const txt = await A.contasTexto(p);
      A.ok('K1 a tela mostra 3520 e 3250, com Ana, Beto e data e hora', chegou && txt.indexOf('3520 mm') >= 0 && /\bBeto\b/.test(txt) && /\b[Aa]na\b/.test(txt) && /\d{2}\/\d{2}\/\d{4} às \d{2}h\d{2}/.test(txt), txt);
      const bts = await botoes(p, 'i_parede_c');
      A.ok('K1 dois botões: manter o que a tela mostra e voltar para o outro valor', JSON.stringify(bts) === JSON.stringify(['manter:3520', 'voltar:3250']), JSON.stringify(bts));
    });
    await A.bloco('K2 manter: um pedido só, com o valor e resolvido; o servidor guarda 3520 e tira o antes de comp', async () => {
      const { cid, p } = await cenarioC('Conflito K2', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const antes = A.opsDoItem('i_parede_c').length;
      await p.click('#med-contas [data-action="med-resolve"][data-acao="manter"][data-item="i_parede_c"]');
      await A.espera(() => A.opsDoItem('i_parede_c').length > antes, 15000);
      await A.sleep(1500);
      const ops = A.opsDoItem('i_parede_c');
      const ultimo = ops[ops.length - 1] || {};
      const d = await A.doc(cid, (x) => temComp(x, 3520));
      A.ok('K2 um pedido só, com comp 3520 e resolvido comp', ops.length === antes + 1 && ultimo.comp === 3520 && JSON.stringify(ultimo.resolvido) === '["comp"]', JSON.stringify({ antes, todos: ops }));
      A.ok('K2 o servidor guarda 3520 e sem antes de comp', !!d, JSON.stringify(d && d.i_parede_c));
    });
    await A.bloco('K3 voltar: comp 3250 no servidor, sem antes, e o campo mostra 3250', async () => {
      const { cid, p } = await cenarioC('Conflito K3', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await p.click('#med-contas [data-action="med-resolve"][data-acao="voltar"][data-item="i_parede_c"]');
      const d = await A.doc(cid, (x) => temComp(x, 3250));
      const campo = await A.esperaValor(p, A.sel('i_parede_c', 'comp'), '3250');
      A.ok('K3 voltar: comp 3250 sem antes, e o campo mostra 3250', !!d && campo, JSON.stringify(d && d.i_parede_c));
    });
    await A.bloco('K4 dedo no botão: Beto grava 3600 antes do toque acabar; vale 3250 e 3600 fica em antes', async () => {
      const { cid, p } = await cenarioC('Conflito K4', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const rev0 = await A.revDe(p, A.sel('i_parede_c', 'comp'));
      await p.locator('#med-contas button[data-acao="voltar"][data-item="i_parede_c"]').scrollIntoViewIfNeeded();
      const bb = await p.locator('#med-contas button[data-acao="voltar"][data-item="i_parede_c"]').boundingBox();
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
      await p.mouse.down();
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3600 }, A.M.cookieBeto);
      const chegou = await A.esperaRevNova(p, A.sel('i_parede_c', 'comp'), rev0);
      await p.mouse.up();
      const d = await A.doc(cid, (x) => !!x.i_parede_c && x.i_parede_c.comp === 3250 && (x.i_parede_c.antes || []).some((l) => l && l.campo === 'comp' && l.valor === 3600));
      await A.sleep(1500);
      A.ok('K4 vale 3250 no servidor e 3600 fica em antes', chegou && !!d, JSON.stringify({ d: d && d.i_parede_c, rotas: A.M.ctl.rotas.slice(-3), ops: A.opsDoItem('i_parede_c').length }));
      A.ok('K4 a tela mostra 3600 como o outro valor', await esperaTexto(p, '3600 mm'), await A.contasTexto(p));
    });
    await A.bloco('K5 esvaziado por outro celular: Deixar vazio apaga o item sem sobrar aviso; Voltar para 3250 vale 3250', async () => {
      const a1 = await cenarioC('Conflito K5a', 3250, null);
      await esperaTexto(a1.p, 'ficou vazio');
      await a1.p.click('#med-contas [data-action="med-resolve"][data-acao="manter"][data-item="i_parede_c"]');
      const d1 = await A.doc(a1.cid, (x) => !!x.i_parede_c && x.i_parede_c.apagado === true);
      const sumiu = await A.espera(async () => (await A.contasTexto(a1.p)).indexOf('tinha anotado') < 0, 5000);
      A.ok('K5 Deixar vazio: o item sai (apagado) e nenhum aviso de conflito sobra', !!d1 && sumiu, JSON.stringify({ d1: d1 && d1.i_parede_c, texto: await A.contasTexto(a1.p), ops: A.opsDoItem('i_parede_c').slice(-2) }));
      const a2 = await cenarioC('Conflito K5b', 3250, null);
      await esperaTexto(a2.p, 'ficou vazio');
      await a2.p.click('#med-contas [data-action="med-resolve"][data-acao="voltar"][data-item="i_parede_c"]');
      const d2 = await A.doc(a2.cid, (x) => temComp(x, 3250) && x.i_parede_c.apagado !== true);
      A.ok('K5 Voltar para 3250 vale 3250', !!d2, JSON.stringify(d2 && d2.i_parede_c));
    });
    await A.bloco('K10 o valor que ficou foi digitado antes do outro: a tela avisa "Atenção"', async () => {
      const cid = await A.semeiaComodo('Conflito K10', A.projetoDaVez(), {}, { i_parede_c: { t: 'parede', rot: 'C', comp: 3520, medidoEm: '2026-12-24T10:00:00.000Z' } });
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3250, medidoEm: '2026-12-24T09:00:00.000Z' }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K10');
      A.ok('K10 o aviso começa com "Atenção: o valor que ficou foi digitado antes."', await esperaTexto(p, 'Atenção: o valor que ficou foi digitado antes.'), await A.contasTexto(p));
    });
    await A.bloco('K11 texto com <b> sai como texto; texto de 200 letras ganha o rótulo curto', async () => {
      const cid = await A.semeiaComodo('Conflito K11', A.projetoDaVez(), {}, { i_nota0001: { t: 'nota', texto: '<b>Viga</b> antiga' } });
      await A.escreveSemVer(cid, 'i_nota0001', { texto: 'Viga nova' }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K11');
      const chegou = await esperaTexto(p, '<b>Viga</b> antiga');
      const negrito = await p.evaluate(() => document.querySelectorAll('#med-contas b').length);
      A.ok('K11 <b>Viga</b> aparece como texto, sem negrito', chegou && negrito === 0, JSON.stringify({ negrito, texto: await A.contasTexto(p) }));
      const longo = 'a'.repeat(200);
      const c2 = await A.semeiaComodo('Conflito K11b', A.projetoDaVez(), {}, { i_nota0001: { t: 'nota', texto: longo } });
      await A.escreveSemVer(c2, 'i_nota0001', { texto: 'Curto' }, A.M.cookieBeto);
      const p2 = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p2, 'Conflito K11b');
      await esperaTexto(p2, 'Curto');
      await A.espera(async () => (await botoes(p2, 'i_nota0001')).length >= 2, 15000);
      const rotulos = await p2.evaluate(() => Array.from(document.querySelectorAll('#med-contas [data-action="med-resolve"][data-item="i_nota0001"]')).map((b) => b.textContent.trim()));
      A.ok('K11 texto de 200 letras: rótulos "Manter Curto" e "Voltar para o outro texto"', JSON.stringify(rotulos) === JSON.stringify(['Manter Curto', 'Voltar para o outro texto']), JSON.stringify(rotulos));
    });
    await A.bloco('K14 duplo toque em Voltar: o valor fica 3250 e não há segunda troca', async () => {
      const { cid, p } = await cenarioC('Conflito K14', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const antes = A.opsDoItem('i_parede_c').length;
      await p.dblclick('#med-contas [data-acao="voltar"][data-item="i_parede_c"]');
      await A.sleep(3000);
      const d = await A.doc(cid, (x) => temComp(x, 3250));
      A.ok('K14 duplo toque: comp fica 3250 e sem antes', !!d, JSON.stringify({ pedidos: A.opsDoItem('i_parede_c').length - antes, d: d && d.i_parede_c }));
    });
    // K6: vão removido por outro celular sem ver as medidas (remoção atrasada)
    await A.bloco('K6 vão removido por outro celular: Manter deixa o vão com as medidas', async () => {
      const cid = await A.semeiaComodo('Vao K6a', A.projetoDaVez(), {}, { i_vaopor06: Object.assign({}, VAO) });
      await A.escreveSemVer(cid, 'i_vaopor06', { t: 'vao', apagado: true }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Vao K6a');
      const chegou = await esperaTexto(p, 'outra pessoa removeu');
      await p.click(seletorAcao('manter', 'i_vaopor06', 'apagado'));
      const d = await A.doc(cid, (x) => !!x.i_vaopor06 && x.i_vaopor06.apagado !== true && x.i_vaopor06.largura === 800);
      A.ok('K6 Manter: o vão volta, sem apagado e com largura 800', chegou && !!d, JSON.stringify({ chegou, d: d && d.i_vaopor06 }));
    });
    await A.bloco('K6 vão removido por outro celular: Remover em dois toques tira o vão', async () => {
      const cid = await A.semeiaComodo('Vao K6b', A.projetoDaVez(), {}, { i_vaopor07: Object.assign({}, VAO) });
      await A.escreveSemVer(cid, 'i_vaopor07', { t: 'vao', apagado: true }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Vao K6b');
      await esperaTexto(p, 'outra pessoa removeu');
      await p.click(seletorAcao('remover', 'i_vaopor07'));
      await p.click(seletorAcao('remover', 'i_vaopor07'));
      const d = await A.doc(cid, (x) => !!x.i_vaopor07 && x.i_vaopor07.apagado === true);
      A.ok('K6 Remover em dois toques: o vão fica apagado no servidor', !!d, JSON.stringify(d && d.i_vaopor07));
    });
    // K7: o colega remove o vão e este aparelho, sem ver, troca o tipo: o vão volta com o tipo novo e a tela pergunta
    await A.bloco('K7 tipo trocado sem ver a remoção do colega: o vão volta e a tela pergunta Manter ou Remover', async () => {
      const cid = await A.semeiaComodo('Vao K7', A.projetoDaVez(), {}, { i_pont0007: { t: 'ponto', tipo: 'tomada', parede: 'C', dist: 500, altura: 300 } });
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Vao K7');
      await A.esperaCampo(p, A.sel('i_pont0007', 'tipo'));
      A.M.ctl.segura = /\/api\/changes/;
      try {
        await A.escreveSemVer(cid, 'i_pont0007', { t: 'ponto', apagado: true }, A.M.cookieBeto);
        await p.selectOption(A.sel('i_pont0007', 'tipo'), 'luz');
      } finally { A.M.ctl.segura = null; }
      const chegou = await esperaTexto(p, 'outra pessoa removeu');
      const d = await A.doc(cid, (x) => !!x.i_pont0007 && x.i_pont0007.tipo === 'luz' && x.i_pont0007.apagado !== true);
      const perguntas = (await temBotao(p, 'manter', 'i_pont0007', 'apagado')) && (await temBotao(p, 'remover', 'i_pont0007'));
      A.ok('K7 tipo trocado: o ponto volta como luz e a tela pergunta Manter ou Remover', chegou && !!d && perguntas, JSON.stringify({ chegou, d: d && d.i_pont0007, perguntas }));
    });
    // K8: sem rede, Manter; recarrega e religa: o pedido chega uma vez, com o valor e resolvido
    await A.bloco('K8 sem rede: Manter vai uma vez, mesmo com recarregar e religar', async () => {
      const { cid, p } = await cenarioC('Conflito K8', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const antes = A.opsDoItem('i_parede_c').length;
      // T2 (E2a): a recarga é SEM rede, com o pedido na fila; depois, a tela tem de mostrar 3520 e nenhum botão
      let sem = null, erroRecarga = '';
      A.M.ctl.cortado = true;
      try {
        await p.click(seletorAcao('manter', 'i_parede_c', 'comp'));
        await A.sleep(2000);
        try {
          await p.reload({ timeout: 20000, waitUntil: 'load' });
          await A.aguardaTabs(p);
          await A.abreComodo(p, 'Conflito K8');
          sem = await p.evaluate(() => ({ vals: Array.from(document.querySelectorAll('#med-paredes input')).map((i) => i.value), texto: (document.getElementById('med-contas') || {}).textContent || '', botoes: document.querySelectorAll('#med-contas [data-action="med-resolve"]').length }));
        } catch (e) { erroRecarga = String(e.message).slice(0, 200); }
      } finally { A.M.ctl.cortado = false; }
      A.ok('K8 (T2) recarga sem rede: 3520 na tela, sem botões de escolha', !!sem && sem.botoes === 0 && sem.vals.indexOf('3520') >= 0 && sem.texto.indexOf('tinha anotado') < 0, JSON.stringify({ sem: sem && { botoes: sem.botoes, txt: sem.texto.slice(0, 120) }, erroRecarga }));
      await A.sleep(6000);
      const ops = A.opsDoItem('i_parede_c');
      const ult = ops[ops.length - 1] || {};
      const d = await A.doc(cid, (x) => temComp(x, 3520));
      A.ok('K8 Manter sem rede: chega um pedido, com comp 3520 e resolvido', ops.length - antes === 1 && ult.comp === 3520 && JSON.stringify(ult.resolvido) === '["comp"]' && !!d, JSON.stringify({ pedidos: ops.length - antes, ult, d: d && d.i_parede_c }));
    });
    // K9: três valores (3250, 3520 e o atual 3600): dois botões Voltar
    await A.bloco('K9 três valores: dois botões Voltar, um para cada valor de outro celular', async () => {
      const cid = await A.semeiaComodo('Conflito K9', A.projetoDaVez(), {}, { i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } });
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3600 }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K9');
      const chegou = await esperaTexto(p, 'tinha anotado');
      const bts = await botoes(p, 'i_parede_c');
      const voltar = bts.filter((b) => b.indexOf('voltar:') === 0);
      A.ok('K9 três valores: Voltar 3250 e Voltar 3520, e Manter 3600', chegou && voltar.length === 2 && voltar.indexOf('voltar:3250') >= 0 && voltar.indexOf('voltar:3520') >= 0 && bts.indexOf('manter:3600') >= 0, JSON.stringify(bts));
    });
    // K12: 390 px: sem rolagem lateral e botões de 44 px ou mais
    await A.bloco('K12 390 px: o conflito cabe na tela, sem rolagem lateral, com botões de 44 px', async () => {
      const { p } = await cenarioC('Conflito K12', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const medidas = await p.evaluate(() => {
        const r = document.documentElement;
        const bs = Array.from(document.querySelectorAll('#med-contas .med-conflito button')).map((x) => x.getBoundingClientRect());
        return { rolagem: r.scrollWidth > r.clientWidth + 1, n: bs.length, menorAltura: bs.length ? Math.min.apply(null, bs.map((x) => x.height)) : 0, maiorDireita: bs.length ? Math.max.apply(null, bs.map((x) => x.right)) : 0, largura: r.clientWidth };
      });
      A.ok('K12 390 px: sem rolagem lateral, botões de 44 px e dentro da largura', !medidas.rolagem && medidas.n >= 2 && medidas.menorAltura >= 44 && medidas.maiorDireita <= medidas.largura, JSON.stringify(medidas));
    });
    // K13: demonstração só leitura: o conflito de altura da porta da Cozinha mostra texto e autores, sem botões
    await A.bloco('K13 demonstração só leitura: o conflito da porta da Cozinha tem texto e autores, sem botões', async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-m5-k13-'));
      const page = await A.abreDemo(A.preparaPagina(tmp, true));
      await A.abreFichaDemo(page, 'p1');
      await page.locator('#ficha-med .med-comodo', { hasText: 'Cozinha' }).first().click({ timeout: 15000 });
      await page.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Cozinha'; }, null, { timeout: 15000 });
      const chegou = await A.espera(async () => (await A.contasTexto(page)).indexOf('2050 mm') >= 0, 15000);
      const txt = await A.contasTexto(page);
      const botoes = await page.evaluate(() => document.querySelectorAll('#med-contas [data-action="med-resolve"]').length);
      A.ok('K13 demo só leitura: 2100 e 2050 com nomes, sem botões', chegou && txt.indexOf('2100 mm') >= 0 && /João|Maria/.test(txt) && botoes === 0, JSON.stringify({ botoes, txt: txt.slice(0, 400) }));
    });
    // K15: remover em dois toques: o primeiro não grava nada e, passados 4 s, o botão volta a dizer Remover
    await A.bloco('K15 remover em dois toques: o primeiro não grava e, em 4 s, o botão volta a Remover', async () => {
      const cid = await A.semeiaComodo('Vao K15', A.projetoDaVez(), {}, { i_vaopor11: Object.assign({}, VAO) });
      await A.escreveSemVer(cid, 'i_vaopor11', { t: 'vao', apagado: true }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Vao K15');
      await esperaTexto(p, 'outra pessoa removeu');
      const s = seletorAcao('remover', 'i_vaopor11');
      const antes = A.opsDoItem('i_vaopor11').length;
      await p.click(s);
      await A.sleep(1500);
      const pedidos = A.opsDoItem('i_vaopor11').length - antes;
      const meio = (await p.textContent(s)).trim();
      await A.sleep(4500);
      const volta = (await p.textContent(s)).trim();
      A.ok('K15 primeiro toque sem pedido; o botão diz Remover? e, em 4 s, volta a Remover', pedidos === 0 && meio === 'Remover?' && volta === 'Remover', JSON.stringify({ pedidos, meio, volta }));
    });
    // K5, casos c e d (B3): esvaziamento com apagado; e vão com largura e altura esvaziadas
    await A.bloco('K5 caso c: esvaziamento com apagado; Deixar vazio aqui e Voltar em outro cômodo', async () => {
      const a1 = await A.semeiaComodo('Conflito K5c1', A.projetoDaVez(), {}, { i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } });
      await A.escreveSemVer(a1, 'i_parede_c', { comp: null, apagado: true }, A.M.cookieBeto);
      const p1 = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p1, 'Conflito K5c1');
      await esperaTexto(p1, 'ficou vazio');
      await p1.click(seletorAcao('manter', 'i_parede_c', 'comp'));
      const d1 = await A.doc(a1, (x) => !!x.i_parede_c && x.i_parede_c.apagado === true);
      const a2 = await A.semeiaComodo('Conflito K5c2', A.projetoDaVez(), {}, { i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } });
      await A.escreveSemVer(a2, 'i_parede_c', { comp: null, apagado: true }, A.M.cookieBeto);
      const p2 = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p2, 'Conflito K5c2');
      await esperaTexto(p2, 'ficou vazio');
      await p2.click(seletorAcao('voltar', 'i_parede_c', 'comp'));
      const d2 = await A.doc(a2, (x) => temComp(x, 3250) && x.i_parede_c.apagado !== true);
      A.ok('K5 caso c: Deixar vazio apaga o item; Voltar vale 3250', !!d1 && !!d2, JSON.stringify({ d1: d1 && d1.i_parede_c, d2: d2 && d2.i_parede_c }));
      // T1 (E2a): depois de Voltar, a remoção não volta: sem linha apagado em antes, sem aviso e sem botão da parede C
      const semRemocao = !!d2 && !(d2.i_parede_c.antes || []).some((l) => l && l.campo === 'apagado');
      await A.sleep(5000);
      const txtT1 = await A.contasTexto(p2);
      const botaoT1 = await p2.evaluate(() => !!document.querySelector('#med-contas [data-action="med-resolve"][data-item="i_parede_c"]'));
      A.ok('K5 caso c (T1): depois de Voltar, sem remoção em antes, sem aviso e sem botão', semRemocao && txtT1.indexOf('outra pessoa removeu') < 0 && !botaoT1, JSON.stringify({ semRemocao, botaoT1, txt: txtT1.slice(0, 120) }));
    });
    await A.bloco('K5 caso d: vão sem largura e altura; Deixar vazio na largura mantém a altura e o vão', async () => {
      const cid = await A.semeiaComodo('Conflito K5d', A.projetoDaVez(), {}, { i_vaopor10: Object.assign({}, VAO) });
      await A.escreveSemVer(cid, 'i_vaopor10', { t: 'vao', tipo: 'porta', largura: null, altura: null }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K5d');
      await esperaTexto(p, 'ficou vazio');
      await p.click(seletorAcao('manter', 'i_vaopor10', 'largura'));
      await A.sleep(2500);
      const pergunta = await temBotao(p, 'manter', 'i_vaopor10', 'altura');
      const d = await A.doc(cid, (x) => !!x.i_vaopor10 && x.i_vaopor10.apagado !== true && x.i_vaopor10.tipo === 'porta' && (x.i_vaopor10.largura === null || x.i_vaopor10.largura === undefined));
      const atual = d ? null : await A.lerDoc(A.M.PSERV, A.M.cookie, cid).catch(() => null);
      A.ok('K5 caso d: Deixar vazio na largura mantém a pergunta da altura e não apaga o vão', pergunta && !!d, JSON.stringify({ pergunta, d: d && d.i_vaopor10, atual: atual && atual.i_vaopor10 }));
    });
    // K5, caso e (A14): obstáculo sem tipo, desc e largura esvaziados por outro celular; o caminho "outros" (largura antiga ainda anotada) não apaga o obstáculo
    await A.bloco('K5 caso e: obstáculo sem tipo com dois campos esvaziados; Deixar vazio na descrição mantém a pergunta da largura e o obstáculo não some', async () => {
      const cid = await A.semeiaComodo('Conflito K5e', A.projetoDaVez(), {}, { i_obst0001: { t: 'obstaculo', desc: 'Pilar', largura: 400 } });
      await A.escreveSemVer(cid, 'i_obst0001', { t: 'obstaculo', desc: null, largura: null }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K5e');
      await esperaTexto(p, 'ficou vazio');
      await p.click(seletorAcao('manter', 'i_obst0001', 'desc'));
      await A.sleep(2500);
      const pergunta = await temBotao(p, 'manter', 'i_obst0001', 'largura');
      const d = await A.doc(cid, (x) => !!x.i_obst0001 && x.i_obst0001.apagado !== true && x.i_obst0001.t === 'obstaculo');
      A.ok('K5 caso e: Deixar vazio na descrição mantém a pergunta da largura e o obstáculo não é apagado', pergunta && !!d, JSON.stringify({ pergunta, d: d && d.i_obst0001 }));
    });
    // V1: cozinha acabada, com altura e diagonais: confere sem ressalva; a tela e o servidor mostram quem e quando
    await A.bloco('V1 cozinha acabada com altura e diagonais: confere sem ressalva', async () => {
      const cid = await A.semeiaComodo('Cozinha V1', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V1');
      await abreConferir(p);
      const campos = await textosDaJanela(p);
      await p.click('#med-conf-form button[type="submit"]');
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      const chegou = await A.espera(async () => (await textoDaSecao(p)).indexOf('Conferida por') >= 0, 10000);
      const sel = await textoDaSecao(p);
      A.ok('V1 a janela não pede ressalva e o servidor confere sem ressalvas', campos.length === 0 && !!d && !(d.conferencia.ressalvas || []).length, JSON.stringify({ campos, conf: d && d.conferencia }));
      A.ok('V1 a tela mostra "Conferida por" com nome e hora', chegou && /Conferida por .+ em \d{2}\/\d{2}\/\d{4} às \d{2}h\d{2}/.test(sel), sel.slice(0, 200));
    });
    // V2: sem diagonais: a conferência sai com a ressalva do esquadro, que a tela já mostra
    await A.bloco('V2 sem diagonais: conferida com ressalva do esquadro, selo amarelo', async () => {
      const cid = await A.semeiaComodo('Cozinha V2', A.projetoDaVez(), {}, ITENS_SEM_DIAG());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V2');
      await A.espera(async () => (await A.contasTexto(p)).indexOf('Esquadro não medido') >= 0, 15000);
      await abreConferir(p);
      await p.click('#med-conf-form button[type="submit"]');
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      const chegou = await A.espera(async () => (await textoDaSecao(p)).indexOf('Conferida com ressalva') >= 0, 10000);
      A.ok('V2 o servidor guarda a ressalva do esquadro', !!d && (d.conferencia.ressalvas || []).some((r) => r.conta === 'esquadro'), JSON.stringify(d && d.conferencia));
      A.ok('V2 a tela mostra "Conferida com ressalva" e o esquadro não medido', chegou && (await A.contasTexto(p)).indexOf('Esquadro não medido') >= 0, (await textoDaSecao(p)).slice(0, 200));
    });
    // V4: conflito aberto pede ressalva; depois de Manter, a janela não pede mais
    await A.bloco('V4 conflito aberto pede ressalva; depois de Manter a janela não pede', async () => {
      const cid = await A.semeiaComodo('Cozinha V4', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V4');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      const antes = await textosDaJanela(p);
      await p.click('#med-conf-form [data-action="close-modal"]');
      await p.click(seletorAcao('manter', 'i_parede_c', 'comp'));
      await A.doc(cid, (x) => temComp(x, 3520));
      await A.espera(async () => (await A.contasTexto(p)).indexOf('tinha anotado') < 0, 15000);
      await abreConferir(p);
      const depois = await textosDaJanela(p);
      const rotulo = await p.evaluate(() => (document.querySelector('#med-conf-form button[type="submit"]') || {}).textContent || '');
      A.ok('V4 antes de Manter: a janela pede ressalva do conflito', antes.indexOf('conflito:i_parede_c') >= 0, JSON.stringify(antes));
      A.ok('V4 depois de Manter: sem ressalva, botão "Conferir"', depois.length === 0 && rotulo === 'Conferir', JSON.stringify({ depois, rotulo }));
    });
    // V5: a janela diz a mesma falta que o servidor responde (sem altura)
    await A.bloco('V5 sem altura: a janela diz a falta que o servidor também responde (422)', async () => {
      const cid = await A.semeiaComodo('Cozinha V5', A.projetoDaVez(), {}, Object.assign({}, A.COZINHA));
      const doc = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: doc.v, ressalvas: [] }, { cookie: A.M.cookie });
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V5');
      await abreConferir(p);
      const janela = await p.evaluate(() => (document.getElementById('modal') || {}).textContent || '');
      A.ok('V5 o servidor responde 422 incompleta com a mensagem da falta', r.s === 422 && r.j && r.j.erro === 'incompleta' && r.j.mensagem === 'Falta medir: pelo menos uma altura.', JSON.stringify({ s: r.s, j: r.j }));
      A.ok('V5 a janela mostra a mesma falta e não tem o formulário', janela.indexOf('Falta medir: pelo menos uma altura.') >= 0 && !(await p.$('#med-conf-form')), janela.slice(0, 200));
    });
    // V11: sem rede, o botão fica desligado com o motivo; religar liga de novo
    await A.bloco('V11 sem rede: botão desligado com o motivo; religar liga', async () => {
      await A.semeiaComodo('Cozinha V11', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V11');
      const botaoDesligado = () => p.evaluate(() => { const b = document.querySelector('#med-conferir [data-action="med-conferir"]'); return !!b && b.disabled; });
      let desligado = false, motivo = '';
      A.M.ctl.cortado = true;
      try {
        desligado = await A.espera(botaoDesligado, 30000);
        motivo = await textoDaSecao(p);
      } finally { A.M.ctl.cortado = false; }
      const ligou = await A.espera(async () => !(await botaoDesligado()), 60000);
      A.ok('V11 sem rede: botão desligado e o motivo "Para conferir é preciso internet."', desligado && motivo.indexOf('Para conferir é preciso internet.') >= 0, JSON.stringify({ desligado, motivo: motivo.slice(0, 160) }));
      A.ok('V11 religou: o botão volta a ligar', ligou);
    });
    // V12: clique duplo em Conferir: um pedido só
    await A.bloco('V12 clique duplo em Conferir: um pedido e uma linha conferiu', async () => {
      const cid = await A.semeiaComodo('Cozinha V12', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V12');
      await abreConferir(p);
      const conta = () => A.M.ctl.rotas.filter((x) => x.indexOf('/api/medicao/conferir') >= 0).length;
      const antes = conta();
      await p.dblclick('#med-conf-form button[type="submit"]');
      await A.espera(async () => !!(await A.doc(cid, (x) => x.estado === 'conferida')), 15000);
      await A.sleep(2000);
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      const linhas = d && Array.isArray(d.historico) ? d.historico.filter((h) => h && h.o === 'conferiu').length : -1;
      A.ok('V12 duplo clique: um pedido ao servidor e uma linha conferiu', conta() - antes === 1 && linhas === 1, JSON.stringify({ pedidos: conta() - antes, linhas }));
    });
    // K2 e K3 com a conferência: a ficha conferida continua conferida depois de Manter e volta a não conferida depois de Voltar
    await A.bloco('K2 ficha conferida continua conferida depois de Manter', async () => {
      const cid = await A.semeiaComodo('Conflito K2c', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      await conferePorRota(cid, [{ conta: 'conflito:i_parede_c', texto: 'Vou medir de novo na visita.' }]);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K2c');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await p.click(seletorAcao('manter', 'i_parede_c', 'comp'));
      const d = await A.doc(cid, (x) => temComp(x, 3520));
      await A.sleep(2000);
      const d2 = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      A.ok('K2 Manter: comp 3520 e a ficha segue conferida', !!d && !!d2 && d2.estado === 'conferida', JSON.stringify({ estado: d2 && d2.estado, comp: d2 && d2.i_parede_c }));
    });
    await A.bloco('K3 ficha conferida volta a não conferida depois de Voltar', async () => {
      const cid = await A.semeiaComodo('Conflito K3c', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      await conferePorRota(cid, [{ conta: 'conflito:i_parede_c', texto: 'Vou medir de novo na visita.' }]);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Conflito K3c');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await p.click(seletorAcao('voltar', 'i_parede_c', 'comp'));
      const d = await A.doc(cid, (x) => temComp(x, 3250) && x.estado === 'nao_conferida');
      A.ok('K3 Voltar: comp 3250 e a ficha volta a não conferida', !!d, JSON.stringify(d && { estado: d.estado, comp: d.i_parede_c }));
    });
    // ---------- E2b: desfazer, histórico e a janela que acompanha a ficha (contrato M5, E2b; V3, V5, V6 a V10, V13, V16, V17) ----------
    const enviaConf = (p) => p.click('#med-conf-ok', { timeout: 15000 });
    const preenche = async (p, txt) => { for (const t of await p.$$('#med-conf-form textarea[data-conta]')) await t.fill(txt); };
    const pedidosConferir = () => A.M.ctl.rotas.filter((r) => r.indexOf('POST /api/medicao/conferir') === 0).length;
    const historicoDe = async (cid) => ((await A.lerDoc(A.M.PSERV, A.M.cookie, cid)).historico || []).map((h) => h.o);
    const msgDaJanela = (p) => p.evaluate(() => (document.getElementById('med-conf-msg') || {}).textContent || '');
    const faltaJanela = async (nome, opcoes, itens) => {
      const cid = await A.semeiaComodo(nome, A.projetoDaVez(), opcoes, itens);
      const doc = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: doc.v, ressalvas: [] }, { cookie: A.M.cookie });
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, nome);
      await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 });
      await p.waitForSelector('#modal h2', { timeout: 15000 });
      return { r, janela: await p.evaluate(() => (document.getElementById('modal') || {}).textContent || '') };
    };

    await A.bloco('V3 três campos: 9 letras não envia; com 10 confere e o servidor guarda as três ressalvas', async () => {
      const cid = await A.semeiaComodo('Cozinha V3', A.projetoDaVez(), { acabamento: { paredes: 'falta', piso: 'acabado' } }, Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 }, i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4400 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 }, i_vaojan01: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1740, altura: 1100, peitoril: 1000 } }));
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V3');
      await abreConferir(p);
      const n = (await textosDaJanela(p)).length;
      const antes = pedidosConferir();
      await preenche(p, 'abcdefghi');
      await enviaConf(p);
      await p.waitForTimeout(800);
      A.ok('V3 a janela tem três campos e 9 letras não envia', n === 3 && pedidosConferir() === antes && !!(await p.$('#med-conf-form')), JSON.stringify({ n, pedidos: pedidosConferir() - antes }));
      await preenche(p, 'abcdefghij');
      await enviaConf(p);
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      A.ok('V3 com 10 letras o servidor guarda as três ressalvas', !!d && (d.conferencia.ressalvas || []).length === 3, JSON.stringify(d && d.conferencia));
    });
    await A.bloco('V5 quatro paredes sem B e D: a janela mostra a falta que o servidor responde (422)', async () => {
      const r = await faltaJanela('Cozinha V5b', {}, { i_altu0001: { t: 'altura', comp: 2600 }, i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_c: { t: 'parede', rot: 'C', comp: 2600 } });
      const m = r.r.j && r.r.j.mensagem;
      A.ok('V5 quatro paredes: o servidor responde 422 com "as paredes B, D"', r.r.s === 422 && m === 'Falta medir: as paredes B, D.', JSON.stringify({ s: r.r.s, m }));
      A.ok('V5 quatro paredes: a janela mostra a mesma falta', r.janela.indexOf(m) >= 0, r.janela.slice(0, 200));
    });
    await A.bloco('V5 croqui sem altura: a janela mostra a mesma falta que o servidor responde', async () => {
      const r = await faltaJanela('Cozinha V5c', { paredes: 'croqui' }, {});
      const m = r.r.j && r.r.j.mensagem;
      A.ok('V5 croqui: 422 com "pelo menos uma altura"', r.r.s === 422 && m === 'Falta medir: pelo menos uma altura.', JSON.stringify({ s: r.r.s, m }));
      A.ok('V5 croqui: a janela mostra a mesma falta', r.janela.indexOf(m) >= 0, r.janela.slice(0, 200));
    });
    await A.bloco('V5 outra forma sem parede: a janela mostra a mesma falta que o servidor responde', async () => {
      const r = await faltaJanela('Cozinha V5d', { forma: 'outra' }, {});
      const m = r.r.j && r.r.j.mensagem;
      A.ok('V5 outra forma: 422 com altura e parede', r.r.s === 422 && m === 'Falta medir: pelo menos uma altura; pelo menos uma parede.', JSON.stringify({ s: r.r.s, m }));
      A.ok('V5 outra forma: a janela mostra a mesma falta', r.janela.indexOf(m) >= 0, r.janela.slice(0, 200));
    });
    await A.bloco('V6 colega muda uma parede com a janela aberta: aparece a mensagem, a caixa em foco é a mesma e o texto fica', async () => {
      const cid = await A.semeiaComodo('Cozinha V6', A.projetoDaVez(), { acabamento: { paredes: 'falta', piso: 'acabado' } }, ITENS_SEM_DIAG());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V6');
      await abreConferir(p);
      await preenche(p, 'Medi com trena e confirmei');
      await p.evaluate(() => { window.__caixa = document.querySelector('#med-conf-form textarea'); window.__caixa.focus(); });
      await A.escreveSemVer(cid, 'i_parede_a', { comp: 3600 }, A.M.cookieBeto);
      const msg = await A.espera(async () => (await p.evaluate(() => { const f = document.getElementById('med-conf-form'); return f ? f.innerText : ''; })).indexOf('A ficha mudou enquanto a janela estava aberta') >= 0, 15000);
      const mesma = await p.evaluate(() => document.querySelector('#med-conf-form textarea') === window.__caixa);
      const texto = await p.evaluate(() => (document.querySelector('#med-conf-form textarea') || {}).value || '');
      A.ok('V6 mensagem, mesmo nó na caixa em foco e texto mantido', msg && mesma && texto.indexOf('Medi com trena') === 0, JSON.stringify({ msg, mesma, texto: texto.slice(0, 30) }));
      await p.click('#med-conf-vi', { timeout: 15000 });
      await preenche(p, 'Confirmei de novo com o cliente');
      await enviaConf(p);
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      A.ok('V6 conferir de novo passa', !!d, JSON.stringify(d && d.estado));
    });
    await A.bloco('V7 o servidor muda antes do conferir: 409 com mensagem e textos mantidos; com a cópia chegando, enviar de novo passa', async () => {
      const cid = await A.semeiaComodo('Cozinha V7', A.projetoDaVez(), { acabamento: { paredes: 'falta', piso: 'acabado' } }, ITENS_SEM_DIAG());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V7');
      await abreConferir(p);
      await preenche(p, 'Texto que fica depois do 409');
      A.M.ctl.segura = /\/api\/changes/;
      A.M.ctl.antes = { re: /medicao\/conferir/, fn: () => A.escreveSemVer(cid, 'i_parede_a', { comp: 3600 }, A.M.cookieBeto) };
      try {
        await enviaConf(p);
        const m409 = await A.espera(async () => (await msgDaJanela(p)).indexOf('A ficha mudou') >= 0, 15000);
        const texto = await p.evaluate(() => (document.querySelector('#med-conf-form textarea') || {}).value || '');
        A.ok('V7 409: a mensagem aparece e o texto continua', m409 && texto.indexOf('Texto que fica') === 0, JSON.stringify({ m409, texto: texto.slice(0, 30) }));
        A.M.ctl.segura = null;
        const chegou = await A.espera(async () => (await p.evaluate(() => { const f = document.getElementById('med-conf-form'); return f ? f.innerText : ''; })).indexOf('enquanto a janela estava aberta') >= 0, 15000);
        await p.click('#med-conf-vi', { timeout: 15000 });
        await preenche(p, 'Confirmei com a cópia nova');
        await enviaConf(p);
        const d = await A.doc(cid, (x) => x.estado === 'conferida');
        A.ok('V7 com a cópia chegando, enviar de novo passa', chegou && !!d, JSON.stringify({ chegou, estado: d && d.estado }));
      } finally { A.M.ctl.segura = null; A.M.ctl.antes = null; }
    });
    await A.bloco('V8 a resposta se perde: a janela fica aberta com a mensagem; tocar de novo manda a mesma chave, fecha e há uma linha conferiu', async () => {
      const cid = await A.semeiaComodo('Cozinha V8', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V8');
      await abreConferir(p);
      A.M.ctl.corpos = [];
      A.M.ctl.segura = /\/api\/changes/;
      A.M.ctl.perde = /medicao\/conferir/;
      try {
        await enviaConf(p);
        const falhou = await A.espera(async () => (await p.evaluate(() => document.body.innerText)).indexOf('Não consegui falar com o servidor. Tente de novo.') >= 0, 15000);
        const aberta = !!(await p.$('#med-conf-form'));
        await enviaConf(p);
        A.M.ctl.segura = null; // o sincronismo volta depois do segundo toque: a cópia vê a conferência e fecha a janela
        const fechou = await A.espera(async () => !(await p.$('#med-conf-form')), 15000);
        const hist = await historicoDe(cid);
        A.ok('V8 a resposta se perde: a janela fica aberta com a mensagem', falhou && aberta, JSON.stringify({ falhou, aberta }));
        const conf = A.M.ctl.corpos.filter((c) => c.url.indexOf('/api/medicao/conferir') === 0).map((c) => JSON.parse(c.corpo));
        A.ok('V8 tocar de novo: a janela fecha, há uma linha conferiu e exatamente 2 pedidos com a mesma chave', fechou && hist.filter((o) => o === 'conferiu').length === 1 && conf.length === 2 && conf[0].chave === conf[1].chave, JSON.stringify({ fechou, hist, pedidos: conf.length, chaves: conf.map((c) => c.chave) }));
      } finally { A.M.ctl.segura = null; A.M.ctl.perde = null; }
    });
    await A.bloco('V8 sem segurar a sincronização: a janela fecha sozinha com Medição conferida e há uma linha conferiu', async () => {
      const cid = await A.semeiaComodo('Cozinha V8b', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V8b');
      await abreConferir(p);
      A.M.ctl.perde = /medicao\/conferir/;
      try {
        await enviaConf(p);
        const fechou = await A.espera(async () => !(await p.$('#med-conf-form')), 20000);
        const hist = await historicoDe(cid);
        A.ok('V8b a janela fecha sozinha e há uma linha conferiu', fechou && hist.filter((o) => o === 'conferiu').length === 1, JSON.stringify({ fechou, hist }));
      } finally { A.M.ctl.perde = null; }
    });
    await A.bloco('V9 conferida, muda a parede A: a ficha volta sozinha para não conferida, com quem mudou', async () => {
      const cid = await A.semeiaComodo('Cozinha V9', A.projetoDaVez(), {}, ITENS_COZINHA());
      await conferePorRota(cid, []);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V9');
      await A.escreveSemVer(cid, 'i_parede_a', { comp: 3600 }, A.M.cookieBeto);
      const d = await A.doc(cid, (x) => x.estado === 'nao_conferida');
      const ult = d && Array.isArray(d.historico) && d.historico.length ? d.historico[d.historico.length - 1] : null;
      A.ok('V9 o servidor volta para não conferida com a linha voltou', !!d && !!ult && ult.o === 'voltou', JSON.stringify({ ult }));
      const tela = await A.espera(async () => (await textoDaSecao(p)).indexOf('Voltou para não conferida') >= 0, 15000);
      A.ok('V9 a tela mostra a volta e quem mudou', tela && (await textoDaSecao(p)).indexOf('Beto') >= 0, (await textoDaSecao(p)).slice(0, 200));
    });
    await A.bloco('V10 desfazer: sem motivo o servidor recusa com a mensagem; com motivo, volta para não conferida e fica no histórico', async () => {
      const cid = await A.semeiaComodo('Cozinha V10', A.projetoDaVez(), {}, ITENS_COZINHA());
      await conferePorRota(cid, []);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V10');
      await p.click('#med-conferir [data-action="med-desfazer"]', { timeout: 15000 });
      await p.waitForSelector('#med-conf-form[data-form="med-desfazer"]', { timeout: 15000 });
      await p.click('#med-conf-form button[type="submit"]');
      const msg = await A.espera(async () => (await msgDaJanela(p)).indexOf('Diga o motivo para desfazer a conferência.') >= 0, 15000);
      const aberta = !!(await p.$('#med-conf-form'));
      await p.fill('#med-conf-form textarea[name="motivo"]', 'Medida da parede A estava errada');
      await p.click('#med-conf-form button[type="submit"]');
      const d = await A.doc(cid, (x) => x.estado === 'nao_conferida');
      const ult = d && Array.isArray(d.historico) && d.historico.length ? d.historico[d.historico.length - 1] : null;
      A.ok('V10 sem motivo: a janela fica aberta com a mensagem do servidor', msg && aberta, JSON.stringify({ msg, aberta }));
      A.ok('V10 com motivo: não conferida e a linha desfez com o motivo', !!d && !!ult && ult.o === 'desfez' && ult.motivo === 'Medida da parede A estava errada', JSON.stringify(ult));
      const tela = await A.espera(async () => (await textoDaSecao(p)).indexOf('A conferência foi desfeita por') >= 0, 15000);
      A.ok('V10 a tela mostra a conferência desfeita', tela, (await textoDaSecao(p)).slice(0, 200));
    });
    await A.bloco('V13 390 px: a janela de conferir com três campos cabe, sem rolagem lateral', async () => {
      const cid13 = await A.semeiaComodo('Cozinha V13', A.projetoDaVez(), { acabamento: { paredes: 'falta', piso: 'acabado' } }, Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 }, i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4400 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 }, i_vaojan01: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1740, altura: 1100, peitoril: 1000 } }));
      const p = (await A.aparelho(A.USUARIO)).page;
      await p.setViewportSize({ width: 390, height: 844 });
      try {
        await A.abreComodo(p, 'Cozinha V13');
        await abreConferir(p);
        const n = (await textosDaJanela(p)).length;
        const rol = await p.evaluate(() => { const m = document.getElementById('modal'); return { rolagem: document.documentElement.scrollWidth > window.innerWidth + 1, modal: m ? m.scrollWidth > m.clientWidth + 1 : false }; });
        A.ok('V13 390 px: a janela tem três campos e sem rolagem lateral', n === 3 && !rol.rolagem && !rol.modal, JSON.stringify({ n, rol }));
        await conferePorRota(cid13, ['diagonal', 'trechos:i_vaojan01', 'paredes_acabadas'].map((conta) => ({ conta, texto: 'Medi no local e confirmei a medida.' })));
        const temHist = await A.espera(async () => !!(await p.$('#med-conferir details.med-hist')), 15000);
        await p.evaluate(() => { const d = document.querySelector('#med-conferir details.med-hist'); if (d) d.open = true; });
        const rolH = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        A.ok('V13 390 px: o histórico abre sem rolagem lateral', temHist && !rolH, JSON.stringify({ temHist, rolH }));
      } finally { await p.setViewportSize({ width: 1280, height: 800 }); }
    });
    await A.bloco('V16 Beto confere com a janela de Ana aberta: a janela de Ana fecha e há uma linha conferiu', async () => {
      const cid = await A.semeiaComodo('Cozinha V16', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V16');
      await abreConferir(p);
      const doc = await A.lerDoc(A.M.PSERV, A.M.cookieBeto, cid);
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: doc.v, ressalvas: [] }, { cookie: A.M.cookieBeto });
      const fechou = await A.espera(async () => !(await p.$('#med-conf-form')), 15000);
      const hist = await historicoDe(cid);
      A.ok('V16 Beto confere: a janela de Ana fecha sozinha e há uma linha conferiu', r.s === 200 && fechou && hist.filter((o) => o === 'conferiu').length === 1, JSON.stringify({ s: r.s, fechou, hist }));
    });
    await A.bloco('V17 403, 401 e 409 nao_conferida: a janela mostra a mensagem da tabela (o servidor é trocado por resposta falsa)', async () => {
      const cid = await A.semeiaComodo('Cozinha V17', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V17');
      await abreConferir(p);
      const casos = [
        { s: 403, corpo: { erro: 'permissao', mensagem: 'Sem permissão para conferir esta medição.' }, texto: 'Sem permissão para conferir esta medição.', aberta: true },
        { s: 401, corpo: { erro: 'sessao', mensagem: 'Sessão vencida.' }, texto: 'Sua sessão terminou. Entre de novo.', aberta: true },
        { s: 409, corpo: { erro: 'nao_conferida', mensagem: 'A ficha não está conferida.' }, texto: 'A ficha não está conferida.', aberta: false },
      ];
      for (const c of casos) {
        await p.route('**/api/medicao/conferir', (rota) => rota.fulfill({ status: c.s, contentType: 'application/json', body: JSON.stringify(c.corpo) }));
        try {
          await enviaConf(p);
          const viu = await A.espera(async () => (await p.evaluate(() => document.body.innerText)).indexOf(c.texto) >= 0, 15000);
          const aberta = !!(await p.$('#med-conf-form'));
          A.ok('V17 ' + c.s + ': a tela mostra a mensagem e a janela ' + (c.aberta ? 'fica aberta' : 'fecha'), viu && aberta === c.aberta, JSON.stringify({ viu, aberta }));
        } finally { await p.unroute('**/api/medicao/conferir'); }
      }
    });

    // ---------- E3: V14, V15 (contrato M5, E2b, ponto 1) ----------
    await A.bloco('V14 demonstração só leitura: a seção mostra o selo e não tem botão de conferir nem de desfazer', async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-m5-v14-'));
      const page = await A.abreDemo(A.preparaPagina(tmp, true));
      await A.abreFichaDemo(page, 'p1');
      await page.locator('#ficha-med .med-comodo', { hasText: 'Cozinha' }).first().click({ timeout: 15000 });
      await page.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Cozinha'; }, null, { timeout: 15000 });
      const selo = await A.espera(async () => !!(await page.$('#med-conferir .badge')), 15000);
      const botoes = await page.evaluate(() => document.querySelectorAll('#med-conferir [data-action="med-conferir"], #med-conferir [data-action="med-desfazer"]').length);
      A.ok('V14 demo só leitura: a seção tem o selo e nenhum botão de conferir ou desfazer', selo && botoes === 0, JSON.stringify({ selo, botoes }));
    });
    await A.bloco('V15 tolerância: com 10 o trecho de 8 mm some; com a janela aberta, 5 põe o campo trechos e o texto deixa conferir', async () => {
      const cid = await A.semeiaComodo('Cozinha V15', A.projetoDaVez(), {}, ITENS_COZINHA({ i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1478, altura: 1100 } }));
      const cfg = (v) => A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'config', id: 'geral', data: { medicaoTolerancia: v } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      const p = (await A.aparelho(A.USUARIO)).page;
      try {
        await cfg(10);
        await A.abreComodo(p, 'Cozinha V15');
        const sumiu = await A.espera(async () => !/soma dos trechos/.test(await A.contasTexto(p)), 8000);
        await abreConferir(p);
        const semTrecho = (await textosDaJanela(p)).every((c) => c.indexOf('trechos:') !== 0);
        await cfg(5);
        const campo = await A.espera(async () => (await textosDaJanela(p)).some((c) => c.indexOf('trechos:') === 0), 8000);
        await preenche(p, 'Medi com trena, folga de 8 mm no trecho.');
        await enviaConf(p);
        const d = await A.doc(cid, (x) => x.estado === 'conferida');
        A.ok('V15 com 10 não há campo; com 5 o campo trechos aparece na janela aberta, e o texto deixa conferir', semTrecho && sumiu && campo && !!d, JSON.stringify({ sumiu, semTrecho, campo, conferida: !!d }));
      } finally { await cfg(5); }
    });

    // ---------- E3: excluir e restaurar cômodo (contrato M5, E3; X1 a X8) ----------
    const excluiPelaTela = async (p) => {
      await p.click('#ficha-med [data-action="med-editar"]', { timeout: 8000 });
      await p.waitForSelector('#modal form[data-form="med-comodo"]', { timeout: 8000 });
      await p.click('#modal [data-action="med-excluir"]', { timeout: 8000 });
      await p.click('#modal [data-action="med-excluir"]', { timeout: 8000 });
    };
    const abreExcluidos = (p) => p.evaluate(() => { const d = document.querySelector('.med-excluidos'); if (d) d.open = true; });
    const restauraPelaTela = async (p, cid) => {
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(p);
      await p.click('[data-action="med-restaurar"][data-id="' + cid + '"]', { timeout: 8000 });
    };
    const naListaDe = (p, nome) => p.evaluate((n) => Array.from(document.querySelectorAll('.med-comodo')).some((b) => b.textContent.indexOf(n) >= 0), nome);
    const textoDe = (p) => p.evaluate(() => document.body.innerText); // o visível: textContent pega também o código dos scripts

    await A.bloco('X1 excluir: o cômodo sai da lista, vai para excluídos com nome e hora, e nada diz que foi outra pessoa', async () => {
      const cid = await A.semeiaComodo('Cozinha X1', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha X1');
      await excluiPelaTela(p);
      const d = await A.doc(cid, (x) => x.excluido === true);
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      const ex = await p.evaluate(() => (document.querySelector('.med-excluidos') || {}).textContent || '');
      const naLista = await naListaDe(p, 'Cozinha X1');
      const outra = (await textoDe(p)).indexOf('excluído por outra pessoa') >= 0;
      const pedidos = A.medOps(A.M.ctl).filter((o) => o.id === cid && o.data && o.data.excluido === true).length;
      const tt1 = (await textoDe(p)).replace(/\s+/g, ' '); const at1 = tt1.indexOf('outra pessoa');
      const ctxOutra = at1 >= 0 ? tt1.slice(Math.max(0, at1 - 160), at1 + 40) : '';
      A.ok('X1 excluir: some da lista, vai para excluídos com nome e hora, sem aviso de outra pessoa, um pedido só', !!d && !naLista && ex.indexOf('Cozinha X1') >= 0 && /Excluído (por|neste)/.test(ex) && !outra && pedidos === 1, JSON.stringify({ naLista, outra, pedidos, ex: ex.slice(0, 200), ctx: ctxOutra }));
    });
    await A.bloco('X2 restaurar: volta com as medidas do servidor, e a ficha conferida continua conferida', async () => {
      const cid = await A.semeiaComodo('Cozinha X2', A.projetoDaVez(), {}, ITENS_COZINHA());
      await conferePorRota(cid, []);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha X2');
      await excluiPelaTela(p);
      await restauraPelaTela(p, cid);
      const d = await A.doc(cid, (x) => x.excluido === false && x.estado === 'conferida');
      A.ok('X2 restaurar: volta com altura e diagonais no servidor, e continua conferida', !!d && !!d.i_altu0001 && d.i_altu0001.comp === 2600 && !!d.i_diagonal_1_3 && d.i_diagonal_1_3.comp === 4410, JSON.stringify({ achou: !!d }));
    });
    await A.bloco('X3 medida que chega depois de excluído: a lista avisa, a seção abre, e restaurar leva a medida nova', async () => {
      const cid = await A.semeiaComodo('Cozinha X3', A.projetoDaVez(), {}, ITENS_COZINHA());
      // C7: Beto mede de verdade, sem rede; Ana exclui; Beto volta e a medida chega depois de excluído
      const bAp = await A.aparelho(A.BETO), b = bAp.page;
      await A.abreComodo(b, 'Cozinha X3');
      await bAp.ctx.setOffline(true);
      await b.fill(A.sel('i_altu0001', 'comp'), '2700');
      await b.press(A.sel('i_altu0001', 'comp'), 'Enter');
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha X3');
      await excluiPelaTela(p);
      await bAp.ctx.setOffline(false);
      await A.espera(async () => { const s = await A.kvLer(b); return !!s.estado && Array.isArray(s.estado.queue) && s.estado.queue.length === 0; }, 20000);
      const d = await A.doc(cid, (x) => x.chegouDepois === true);
      const aviso = await A.espera(async () => (await p.evaluate(() => (document.querySelector('.med-excluidos') || {}).textContent || '')).indexOf('Chegaram medidas depois de excluído') >= 0, 15000);
      await restauraPelaTela(p, cid);
      const d2 = await A.doc(cid, (x) => x.excluido === false && !!x.i_altu0001 && x.i_altu0001.comp === 2700, 15000);
      A.ok('X3 medida que chega depois: aviso na lista, e restaurar mantém a medida nova', !!d && aviso && !!d2, JSON.stringify({ chegou: !!d, aviso, restaurou: !!d2 }));
    });
    await A.bloco('X4 excluir sem rede: a exclusão espera, recarregar não a perde; religar grava uma vez', async () => {
      const cid = await A.semeiaComodo('Cozinha X4', A.projetoDaVez(), {}, ITENS_COZINHA());
      // C2: a exclusão tem de estar na fila do aparelho antes de recarregar; sem rede de verdade (ctl.cortado e setOffline)
      const ap4 = await A.aparelho(A.USUARIO), p = ap4.page;
      await A.abreComodo(p, 'Cozinha X4');
      A.M.ctl.cortado = true;
      await ap4.ctx.setOffline(true);
      try {
        await excluiPelaTela(p);
        await A.espera(async () => { const s = await A.kvLer(p); return !!s.estado && Array.isArray(s.estado.queue) && s.estado.queue.length >= 1; }, 15000);
        await p.reload();
        await p.waitForTimeout(1500);
      } finally { A.M.ctl.cortado = false; await ap4.ctx.setOffline(false); }
      const d = await A.doc(cid, (x) => x.excluido === true, 20000);
      const n = A.medOps(A.M.ctl).filter((o) => o.id === cid && o.data && o.data.excluido === true).length;
      A.ok('X4 excluir sem rede: após religar, excluído no servidor e um pedido só', !!d && n === 1, JSON.stringify({ achou: !!d, n }));
    });
    await A.bloco('X5 rascunho impede: com medida por salvar, excluir não sai e avisa', async () => {
      const cid = await A.semeiaComodo('Cozinha X5', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha X5');
      await p.fill(A.sel('i_altu0001', 'comp'), 'abc'); // C3: valor inválido fica como rascunho
      await excluiPelaTela(p);
      const avisou = await A.espera(async () => (await textoDe(p)).indexOf('Há medida por salvar. Corrija ou apague antes de excluir.') >= 0, 15000);
      const d = await A.doc(cid, (x) => x.excluido === true, 2000);
      A.ok('X5 rascunho: avisa e o cômodo não é excluído', avisou && !d, JSON.stringify({ avisou, excluiu: !!d }));
    });
    await A.bloco('X6 20 vivos impedem restaurar: o aviso aparece e o cômodo continua excluído', async () => {
      const pid = A.projetoDaVez();
      for (let i = 0; i < 20; i++) await A.semeiaComodo('Vivo X6 ' + (i + 1), pid, {}, {});
      const cid = await A.semeiaComodo('Excluido X6', pid, {}, {});
      await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreFichaNuvem(p, pid);
      await restauraPelaTela(p, cid);
      const avisou = await A.espera(async () => (await textoDe(p)).indexOf('Este projeto já tem 20 cômodos.') >= 0, 15000);
      const d = await A.doc(cid, (x) => x.excluido === true, 3000);
      A.ok('X6 20 vivos: restaurar recusado com o aviso, e o cômodo segue excluído', avisou && !!d, JSON.stringify({ avisou, excluido: !!d }));
    });
    await A.bloco('X7 a tela de Beto aberta no cômodo: quando Ana exclui, volta à lista com a mensagem de hoje', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha X7', pid, {}, ITENS_COZINHA());
      const b = (await A.aparelho(A.BETO)).page;
      await A.abreComodo(b, 'Cozinha X7');
      await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      const voltou = await A.espera(async () => !(await b.$('#ficha-med .med-titulo h2')), 20000);
      const msg = await A.espera(async () => (await textoDe(b)).indexOf('Este cômodo foi excluído por outra pessoa.') >= 0, 15000);
      A.ok('X7 Beto: volta à lista com a mensagem de excluído por outra pessoa', voltou && msg, JSON.stringify({ voltou, msg }));
    });
    await A.bloco('X8 demonstração só leitura: a lista mostra a Despensa excluída por Maria, sem restaurar nem excluir', async () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-m5-x8-'));
      const page = await A.abreDemo(A.preparaPagina(tmp, true));
      await A.abreFichaDemo(page, 'p1');
      await page.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(page);
      const r = await page.evaluate(() => { const d = document.querySelector('.med-excluidos'); return { txt: d ? d.textContent : '', restaura: document.querySelectorAll('[data-action="med-restaurar"]').length, excluir: document.querySelectorAll('[data-action="med-excluir"]').length }; });
      A.ok('X8 demo só leitura: Despensa e Maria na lista de excluídos, sem botões', /Despensa/.test(r.txt) && /Maria/.test(r.txt) && r.restaura === 0 && r.excluir === 0, JSON.stringify(r));
    });

    // ---------- E7: apagar de vez (contrato M5, E7; G1 a G7) ----------
    const excluidaPelaAna = async (nome, pid) => {
      const cid = await A.semeiaComodo(nome, pid, {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, nome);
      await excluiPelaTela(p);
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(p);
      return { cid, p };
    };
    const abreJanelaApagar = async (p, cid) => {
      await abreExcluidos(p); // a lista pode ter fechado com um redesenho
      await p.click('[data-action="med-apagar"][data-id="' + cid + '"]', { timeout: 8000 });
      await p.waitForSelector('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
    };
    const semDoc = (cid) => A.espera(async () => (await A.lerDoc(A.M.PSERV, A.M.cookie, cid)) === null, 15000);
    const textoDaJanela = (p) => p.evaluate(() => { const f = document.getElementById('med-conf-form'); return f ? f.innerText : ''; });
    const temToast = (p, txt) => A.espera(async () => (await p.evaluate(() => document.body.innerText)).indexOf(txt) >= 0, 15000);

    // ---------- E7t (contrato M5, E7; rodada E4b): helpers de foto de verdade e de projeto explícito ----------
    const zlib = require('zlib');
    let contadorPng = 0;
    // PNG de 1 x 1 com cor própria (como o teste de fotos): bytes diferentes para o servidor não reaproveitar uma foto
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
    // nomes (blob) das fotos vivas do cômodo
    const fotosVivas = async (cid) => {
      const d = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      return Object.keys(d || {}).filter((k) => k.indexOf('i_') === 0 && d[k] && d[k].t === 'foto' && d[k].apagado !== true).map((k) => d[k].foto);
    };
    // ficha do projeto dado e cômodo pelo nome (não depende de M.projetoDe)
    const abreComodoDe = async (p, pid, nome) => {
      await A.abreFichaNuvem(p, pid);
      await p.locator('#ficha-med .med-comodo', { hasText: nome }).first().click({ timeout: 15000 });
      await p.waitForFunction((n) => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === n; }, nome, { timeout: 15000 });
    };
    // sobe n fotos pelo botão Escolher fotos, como a tela (#med-add); true quando o servidor tem as n
    const sobeFotos = async (p, cid, n) => {
      await p.click('#ficha-med [data-action="med-foto-add"]', { timeout: 8000 });
      const arqs = [];
      for (let i = 0; i < n; i++) arqs.push({ name: 'foto' + i + '.png', mimeType: 'image/png', buffer: novaPng() });
      await p.setInputFiles('#med-add', arqs);
      return A.espera(async () => (await fotosVivas(cid)).length >= n, 20000);
    };
    // cômodo com n fotos, excluído pela tela de Ana, com a lista de excluídos aberta
    const excluidaComFotos = async (nome, pid, n) => {
      const cid = await A.semeiaComodo(nome, pid, {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await abreComodoDe(p, pid, nome);
      if (n > 0 && !(await sobeFotos(p, cid, n))) throw new Error('as fotos não chegaram ao servidor: ' + nome);
      await excluiPelaTela(p);
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(p);
      return { cid, p };
    };

    await A.bloco('G1 administrador apaga com foto de verdade: toast, cômodo fora do servidor e foto fora do /blob', async () => {
      const pid = A.projetoDaVez();
      const { cid, p } = await excluidaComFotos('Cozinha G1', pid, 1);
      const nomes = await fotosVivas(cid);
      await abreJanelaApagar(p, cid);
      await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
      const toast = await temToast(p, 'Cômodo apagado.');
      const sumiu = await semDoc(cid);
      const blob = await A.espera(async () => (await A.pedido(A.M.PSERV, 'GET', '/blob/' + encodeURIComponent(nomes[0]), undefined, { cookie: A.M.cookie })).s === 404, 15000);
      const rota = await A.pedido(A.M.PSERV, 'GET', '/api/foto/' + encodeURIComponent(nomes[0]), undefined, { cookie: A.M.cookie });
      A.ok('G1 administrador apaga: toast, cômodo fora do servidor e foto fora do /blob', toast && sumiu && blob, JSON.stringify({ toast, sumiu, blob, fotos: nomes.length, apiFotoGet: rota.s }));
    });

    await A.bloco('G2 escritório: sem botão, e a rota responde 403 com a mensagem', async () => {
      const pid = A.projetoDaVez();
      const { cid, p } = await excluidaPelaAna('Cozinha G2', pid);
      const b = (await A.aparelho(A.BETO)).page;
      await A.abreFichaNuvem(b, pid);
      await b.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(b);
      const botoes = await b.evaluate(() => document.querySelectorAll('[data-action="med-apagar"]').length);
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/apagar', { chave: A.chaveOp(), id: cid, v: 1 }, { cookie: A.M.cookieBeto });
      A.ok('G2 escritório: sem botão, e rota 403 com a mensagem', botoes === 0 && r.s === 403 && /administrador/.test(String((r.j && r.j.mensagem) || '')), JSON.stringify({ botoes, s: r.s, msg: r.j && r.j.mensagem }));
    });
    await A.bloco('G3 versão mudou antes do pedido: 409, a janela fecha com o toast fixo', async () => {
      const { cid, p } = await excluidaPelaAna('Cozinha G3', A.projetoDaVez());
      await abreJanelaApagar(p, cid);
      A.M.ctl.antes = { re: /\/api\/medicao\/apagar/, fn: async () => { await A.escreveSemVer(cid, 'i_altu0001', { comp: 2800 }, A.M.cookieBeto); } };
      await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
      const aviso = await temToast(p, 'O cômodo mudou. Veja a lista e abra de novo para apagar.');
      const fica = await p.evaluate(() => !!document.getElementById('med-conf-form'));
      const d = await A.doc(cid, (x) => x.excluido === true, 3000);
      A.ok('G3 versão mudou: 409, janela fecha com o toast, cômodo segue', aviso && !fica && !!d, JSON.stringify({ aviso, fica, excluido: !!d }));
    });
    await A.bloco('G4 resposta perdida: a nova tentativa com a mesma chave apaga uma vez', async () => {
      const { cid, p } = await excluidaPelaAna('Cozinha G4', A.projetoDaVez());
      await abreJanelaApagar(p, cid);
      A.M.ctl.perde = /\/api\/medicao\/apagar/;
      await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
      const falhou = await temToast(p, 'Não consegui falar com o servidor. Tente de novo.');
      await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
      const sumiu = await semDoc(cid);
      const toast = await temToast(p, 'Cômodo apagado.');
      A.ok('G4 resposta perdida: aviso, nova tentativa, cômodo apagado', falhou && sumiu && toast, JSON.stringify({ falhou, sumiu, toast }));
    });
    await A.bloco('G5 medida atrasada de outro celular: a fila de Beto guarda a altura, Ana exclui, Beto vê o aviso e o cômodo não renasce', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha G5', pid, {}, ITENS_COZINHA());
      const bAp = await A.aparelho(A.BETO), b = bAp.page;
      await abreComodoDe(b, pid, 'Cozinha G5');
      await bAp.ctx.setOffline(true);
      await b.fill(A.sel('i_altu0001', 'comp'), '2700');
      await b.press(A.sel('i_altu0001', 'comp'), 'Enter');
      const naFila = await A.espera(async () => (await b.evaluate(() => KlNet.naFila())) >= 1, 15000);
      const p = (await A.aparelho(A.USUARIO)).page;
      await abreComodoDe(p, pid, 'Cozinha G5');
      await excluiPelaTela(p);
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(p);
      await abreJanelaApagar(p, cid);
      await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
      const sumiu = await semDoc(cid);
      await bAp.ctx.setOffline(false);
      const aviso = await A.espera(async () => (await b.evaluate(() => document.body.innerText)).indexOf('não aceit') >= 0, 20000);
      const renasceu = (await A.lerDoc(A.M.PSERV, A.M.cookie, cid)) !== null;
      A.ok('G5 medida atrasada: fila com a altura, aviso ao Beto, cômodo não renasce', naFila && sumiu && aviso && !renasceu, JSON.stringify({ naFila, sumiu, aviso, renasceu }));
    });

    await A.bloco('G6 medida chega com a janela de apagar aberta: a janela fecha com aviso e, ao reabrir, diz que chegou depois', async () => {
      const { cid, p } = await excluidaPelaAna('Cozinha G6', A.projetoDaVez());
      await abreJanelaApagar(p, cid);
      await A.escreveSemVer(cid, 'i_altu0001', { comp: 2750 }, A.M.cookieBeto);
      const fechou = await temToast(p, 'O cômodo mudou. Veja a lista e abra de novo para apagar.');
      await abreJanelaApagar(p, cid);
      const aviso = await A.espera(async () => (await textoDaJanela(p)).indexOf('Chegaram medidas depois de excluído.') >= 0, 15000);
      A.ok('G6 medida que chega: janela fecha com aviso e, ao reabrir, diz que chegou depois', fechou && aviso, JSON.stringify({ fechou, aviso }));
    });

    await A.bloco('G7 aviso ao excluir projeto: diz quantas fotos a medição tem (2, 1 e nenhuma)', async () => {
      const [pA, pB, pC] = A.PROJETOS;
      const pg = (await A.aparelho(A.USUARIO)).page;
      const cA = await A.semeiaComodo('Cozinha G7a', pA, {}, ITENS_COZINHA());
      await abreComodoDe(pg, pA, 'Cozinha G7a');
      const subiu2 = await sobeFotos(pg, cA, 2);
      const cB = await A.semeiaComodo('Cozinha G7b', pB, {}, ITENS_COZINHA());
      await abreComodoDe(pg, pB, 'Cozinha G7b');
      const subiu1 = await sobeFotos(pg, cB, 1);
      await A.semeiaComodo('Cozinha G7c', pC, {}, ITENS_COZINHA());
      // cada projeto numa aba nova: a janela de um não atrapalha o outro
      const avisoDe = async (pid) => {
        const q = (await A.aparelho(A.USUARIO)).page;
        await q.click('#tab-projetos', { timeout: 15000 });
        await q.click('[data-action="editar-projeto"][data-id="' + pid + '"]', { timeout: 15000 });
        await q.waitForSelector('form[data-form="projeto"] [data-action="del"]', { timeout: 15000 });
        await q.click('form[data-form="projeto"] [data-action="del"]', { timeout: 8000 });
        await A.espera(async () => (await q.locator('[data-aceite-excl]').count()) > 0, 8000);
        return q.evaluate(() => Array.from(document.querySelectorAll('[data-aceite-excl]')).map((n) => n.textContent).join(' | '));
      };
      const t2 = await avisoDe(pA), t1 = await avisoDe(pB), t0 = await avisoDe(pC);
      A.ok('G7 projeto com 2 fotos: aviso com 2 fotos', subiu2 && t2.indexOf('Este projeto tem medição com 2 fotos. Excluir apaga tudo.') >= 0, JSON.stringify({ subiu2, t2 }));
      A.ok('G7 projeto com 1 foto: aviso com 1 foto', subiu1 && t1.indexOf('Este projeto tem medição com 1 foto. Excluir apaga tudo.') >= 0, JSON.stringify({ subiu1, t1 }));
      A.ok('G7 projeto com medição sem foto: aviso sem contagem', t0.indexOf('Este projeto tem medição. Excluir apaga tudo.') >= 0, JSON.stringify({ t0 }));
    });
    await A.bloco('G8 Enter com a janela de apagar aberta não apaga: foco inicial em Cancelar e nenhum pedido', async () => {
      const { cid, p } = await excluidaComFotos('Cozinha G8', A.projetoDaVez(), 0);
      await abreJanelaApagar(p, cid);
      const foco = await p.evaluate(() => { const a = document.activeElement; return a ? String(a.dataset.action || '') : ''; });
      const contaApagar = () => A.M.ctl.rotas.filter((r) => r.indexOf('/api/medicao/apagar') >= 0).length;
      const antes = contaApagar();
      await p.keyboard.press('Enter');
      await A.sleep(2000);
      const pedidos = contaApagar() - antes;
      const ainda = await A.doc(cid, (x) => x.excluido === true, 3000);
      A.ok('G8 foco em Cancelar, Enter sem pedido e o cômodo segue', foco === 'close-modal' && pedidos === 0 && !!ainda, JSON.stringify({ foco, pedidos, ainda: !!ainda }));
    });
    await A.bloco('G9 lista aberta: um colega muda outro cômodo e a lista de excluídos continua aberta', async () => {
      const pid = A.projetoDaVez();
      const outro = await A.semeiaComodo('Quarto G9', pid, {}, ITENS_COZINHA());
      const { p } = await excluidaComFotos('Cozinha G9', pid, 0);
      await A.escreveSemVer(outro, 'i_altu0001', { comp: 2650 }, A.M.cookieBeto);
      const gravou = await A.doc(outro, (x) => !!x.i_altu0001 && x.i_altu0001.comp === 2650, 10000);
      await A.sleep(3000);
      const aberta = await p.evaluate(() => { const d = document.querySelector('details.med-excluidos'); return !!d && d.open === true; });
      A.ok('G9 colega muda outro cômodo: a lista de excluídos segue aberta', !!gravou && aberta, JSON.stringify({ gravou: !!gravou, aberta }));
    });
    await A.bloco('G10 sem rede com a lista aberta: Apagar de vez desliga com o motivo; volta e liga', async () => {
      const pid = A.projetoDaVez();
      const cidG10 = await A.semeiaComodo('Cozinha G10', pid, {}, ITENS_COZINHA());
      const ap = await A.aparelho(A.USUARIO), p = ap.page;
      await abreComodoDe(p, pid, 'Cozinha G10');
      await excluiPelaTela(p);
      await p.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(p);
      // G10 (correção A13): a exclusão chega ao servidor e a fila zera antes de cortar a rede
      await A.doc(cidG10, (x) => x.excluido === true);
      await A.espera(async () => (await p.evaluate(() => KlNet.naFila())) === 0, 20000);
      await ap.ctx.setOffline(true);
      const motivo = await A.espera(async () => (await p.evaluate(() => (document.querySelector('.med-excluidos') || {}).textContent || '')).indexOf('Para apagar é preciso internet.') >= 0, 15000);
      const desligado = await p.evaluate(() => { const b = document.querySelector('[data-action="med-apagar"]'); return !!b && b.disabled === true; });
      await ap.ctx.setOffline(false);
      const liga = await A.espera(async () => p.evaluate(() => { const b = document.querySelector('[data-action="med-apagar"]'); return !!b && b.disabled === false; }), 20000);
      A.ok('G10 sem rede: desligado com o motivo; com a rede, liga', motivo && desligado && liga, JSON.stringify({ motivo, desligado, liga }));
    });
    await A.bloco('G11 administradora abre a ficha logo depois de entrar: o botão aparece em até 5 s, com a lista aberta', async () => {
      const pid = A.projetoDaVez();
      await excluidaComFotos('Cozinha G11', pid, 0);
      const q = (await A.aparelho(A.USUARIO)).page;
      await A.abreFichaNuvem(q, pid);
      await q.waitForSelector('.med-excluidos', { timeout: 15000 });
      await abreExcluidos(q);
      const apareceu = await A.espera(async () => (await q.locator('[data-action="med-apagar"]').count()) > 0, 5000);
      A.ok('G11 botão Apagar de vez aparece em até 5 s, com a lista aberta', apareceu, JSON.stringify({ apareceu }));
    });
    await A.bloco('G12 resposta de apagar segurada: Ana cancela, abre outro cômodo e escreve a ressalva; chega o 200 e a janela e o texto continuam', async () => {
      const pid = A.projetoDaVez();
      const { cid, p } = await excluidaPelaAna('Cozinha G12', pid);
      await abreJanelaApagar(p, cid);
      let liberaApagar = () => {};
      // a resposta de apagar fica segurada no repassador (gancho antes) até a liberação
      A.M.ctl.antes = { re: /\/api\/medicao\/apagar/, fn: () => new Promise((r) => { liberaApagar = r; }) };
      try {
        await p.click('#med-conf-form [data-action="med-apagar-ok"]', { timeout: 8000 });
        await A.sleep(1000);
        await p.click('#med-conf-form [data-action="close-modal"]', { timeout: 8000 });
        await A.semeiaComodo('Cozinha G12b', pid, { acabamento: { paredes: 'falta', piso: 'acabado' } }, ITENS_SEM_DIAG());
        await abreComodoDe(p, pid, 'Cozinha G12b');
        await abreConferir(p);
        await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
        await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva escrita com a janela aberta');
        liberaApagar();
        const apagou = await semDoc(cid);
        await A.sleep(1500);
        const janela = await p.evaluate(() => { const f = document.querySelector('#modal #med-conf-form'); const t = f && f.querySelector('textarea[data-conta]'); return { janela: !!f, tipo: f ? f.dataset.form : '', texto: t ? t.value : null }; });
        A.ok('G12 o 200 chega, e a janela de conferir e o texto continuam', apagou && janela.janela && janela.tipo === 'med-conferir' && janela.texto === 'Ressalva escrita com a janela aberta', JSON.stringify({ apagou, janela }));
      } finally { liberaApagar(); A.M.ctl.antes = null; }
    });
    await A.bloco('K16 redesenho por dado novo com o foco num botão de escolha: nada é gravado (0 pedidos)', async () => {
      const { cid, p } = await cenarioC('Conflito K16', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await p.focus(seletorAcao('manter', 'i_parede_c', 'comp'));
      const antes = A.opsDoItem('i_parede_c').length;
      await A.escreveSemVer(cid, 'i_altu0001', { t: 'altura', comp: 2650 }, A.M.cookieBeto);
      await A.sleep(4000);
      const depois = A.opsDoItem('i_parede_c').length;
      const foco = await p.evaluate(() => (document.activeElement && document.activeElement.dataset.acao) || '');
      const naFila = await p.evaluate(() => KlNet.naFila());
      A.ok('K16 redesenho por dado novo: nenhum pedido de escolha, fila vazia', depois === antes && naFila === 0, JSON.stringify({ antes, depois, foco, naFila }));
    });

    // ---------- Rodada At (correcoes2-m5, A que faltou): janelas de conferir (V18 a V23), K4 com Manter, K8 com Voltar, K14 em dois conflitos, K17 ----------
    const formTexto = (p) => p.evaluate(() => { const f = document.querySelector('#modal #med-conf-form'); return f ? f.textContent : ''; });
    const contaConferir = () => A.M.ctl.rotas.filter((x) => x.indexOf('/api/medicao/conferir') >= 0).length;
    const botaoOk = (p) => p.evaluate(() => { const b = document.getElementById('med-conf-ok'); return !!b && !b.disabled && b.style.display !== 'none'; });
    await A.bloco('V18 Beto muda a parede A com a janela aberta: aparece o que mudou, tocar onde estava Conferir não envia, e Conferir depois grava a versão nova', async () => {
      const cid = await A.semeiaComodo('Cozinha V18', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } }));
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V18');
      await abreConferir(p);
      const antes = contaConferir();
      // L6 (correção E, item 1): o observador lê o Vi a mudança no instante em que ele aparece, sem depender de tempo
      await p.evaluate(() => {
        window.__viL6 = null;
        new MutationObserver(() => {
          const v = document.getElementById('med-conf-vi');
          if (window.__viL6 === null && v && v.style.display !== 'none') window.__viL6 = { desligadoNaHora: v.disabled };
        }).observe(document.body, { subtree: true, childList: true, attributes: true });
      });
      await A.escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3600 }, A.M.cookieBeto);
      const mostrou = await A.espera(async () => (await formTexto(p)).indexOf('3520 mm virou 3600 mm, por Beto') >= 0, 15000);
      const viNoLugar = await p.evaluate(() => { const v = document.getElementById('med-conf-vi'), o = document.getElementById('med-conf-ok'); return !!v && v.style.display !== 'none' && !!o && o.style.display === 'none'; });
      const l6 = await p.evaluate(() => window.__viL6);
      const liga6 = await A.espera(async () => p.evaluate(() => { const v = document.getElementById('med-conf-vi'); return !!v && !v.disabled; }), 2000);
      A.ok('V18 L6: o Vi a mudança aparece desligado e liga em até 2 s', !!l6 && l6.desligadoNaHora === true && liga6, JSON.stringify({ l6, liga6 }));
      await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; const o = document.getElementById('med-conf-ok'); if (o) o.click(); });
      await A.sleep(2000);
      const toast = await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '');
      A.ok('V18 a janela diz "3520 mm virou 3600 mm, por Beto" e troca o botão Conferir por Vi a mudança', mostrou && viNoLugar, JSON.stringify({ mostrou, viNoLugar, janela: (await formTexto(p)).slice(0, 300) }));
      A.ok('V18 tocar onde estava Conferir: 0 pedidos e o aviso "Toque em Vi a mudança"', contaConferir() === antes && toast.indexOf('Toque em Vi a mudança') >= 0, JSON.stringify({ pedidos: contaConferir() - antes, toast }));
      await p.click('#med-conf-vi');
      const liga = await A.espera(() => botaoOk(p), 5000);
      const caixas = await textosDaJanela(p);
      A.ok('V18 depois de Vi a mudança, a janela pede ressalva (há caixa data-conta)', caixas.length >= 1, JSON.stringify({ caixas }));
      await preenche(p, 'Medi no local e confirmei a medida.');
      await p.click('#med-conf-ok');
      const d = await A.doc(cid, (x) => x.estado === 'conferida' && !!x.i_parede_a && x.i_parede_a.comp === 3600);
      const rota = A.M.ctl.rotas.filter((x) => x.indexOf('/api/medicao/conferir') >= 0).slice(-1)[0] || '';
      A.ok('V18 depois de Vi a mudança, Conferir grava a versão nova (comp 3600) em um pedido com 200', liga && !!d && contaConferir() - antes === 1 && / 200$/.test(rota), JSON.stringify({ liga, caixas: caixas.length, pedidos: contaConferir() - antes, rota, estado: d && d.estado, comp: d && d.i_parede_a && d.i_parede_a.comp }));
    });
    await A.bloco('V19 Beto só acrescenta anotação: nenhuma mensagem de mudança, e Conferir passa', async () => {
      const cid = await A.semeiaComodo('Cozinha V19', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V19');
      await abreConferir(p);
      await A.escreveSemVer(cid, 'i_nota0001', { t: 'nota', texto: 'Anotação de teste V19' }, A.M.cookieBeto);
      const chegou = await A.doc(cid, (x) => !!x.i_nota0001 && x.i_nota0001.texto === 'Anotação de teste V19');
      await A.sleep(3000);
      const txt = await formTexto(p);
      const ok1 = await botaoOk(p);
      A.ok('V19 anotação de Beto: a janela não diz que a ficha mudou e Conferir segue ligado', !!chegou && txt.indexOf('A ficha mudou') < 0 && ok1, JSON.stringify({ chegou: !!chegou, ok1, txt: txt.slice(0, 200) }));
      await p.click('#med-conf-ok');
      const d = await A.doc(cid, (x) => x.estado === 'conferida');
      A.ok('V19 Conferir passa e grava a ficha conferida', !!d, JSON.stringify({ conferida: !!d }));
    });
    await A.bloco('V20 com o foco num campo, Beto acrescenta uma janela: Marcar como conferida mostra o aviso e a janela nova; o segundo toque abre', async () => {
      const cid = await A.semeiaComodo('Cozinha V20', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V20');
      await A.esperaCampo(p, A.sel('i_altu0001', 'comp'));
      await p.focus(A.sel('i_altu0001', 'comp'));
      await A.escreveSemVer(cid, 'i_vaojan01', { t: 'vao', tipo: 'janela', parede: 'A', dist: 300, largura: 1200, altura: 1100 }, A.M.cookieBeto);
      await A.doc(cid, (x) => !!x.i_vaojan01);
      await A.sleep(2500);
      const foco = await A.focado(p);
      await p.click('#med-conferir [data-action="med-conferir"]');
      const aviso = await A.espera(async () => (await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '')).indexOf('A ficha mudou. Olhe de novo antes de conferir.') >= 0, 10000);
      const abriu1 = await p.evaluate(() => !!document.querySelector('#modal #med-conf-form'));
      const janelaNova = await A.esperaCampo(p, A.sel('i_vaojan01', 'largura'));
      A.ok('V20 primeiro toque: aviso, janela não abre e a janela nova aparece', aviso && !abriu1 && janelaNova, JSON.stringify({ foco, aviso, abriu1, janelaNova }));
      await p.click('#med-conferir [data-action="med-conferir"]');
      const abriu2 = await A.espera(() => p.evaluate(() => !!document.querySelector('#modal #med-conf-form')), 15000);
      A.ok('V20 segundo toque abre a janela de conferir', abriu2, JSON.stringify({ abriu2 }));
    });
    // V20b (D2): o mesmo que o V20, com el.click() (o toque do iPhone), sem tirar o foco do campo; num segundo cômodo
    const clicaConferir = (p, jeito) => (jeito === 'el'
      ? p.evaluate(() => { const b = document.querySelector('#med-conferir [data-action="med-conferir"]'); if (b) b.click(); })
      : p.click('#med-conferir [data-action="med-conferir"]'));
    await A.bloco('V20b com el.click, sem tirar o foco, Beto acrescenta uma janela: aviso e janela nova; o segundo toque abre', async () => {
      const cid = await A.semeiaComodo('Cozinha V20b', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V20b');
      await A.esperaCampo(p, A.sel('i_altu0001', 'comp'));
      await p.focus(A.sel('i_altu0001', 'comp'));
      await A.escreveSemVer(cid, 'i_vaojan01', { t: 'vao', tipo: 'janela', parede: 'A', dist: 300, largura: 1200, altura: 1100 }, A.M.cookieBeto);
      await A.doc(cid, (x) => !!x.i_vaojan01);
      await A.sleep(2500);
      const foco = await A.focado(p);
      await clicaConferir(p, 'el');
      const aviso = await A.espera(async () => (await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '')).indexOf('A ficha mudou. Olhe de novo antes de conferir.') >= 0, 10000);
      const abriu1 = await p.evaluate(() => !!document.querySelector('#modal #med-conf-form'));
      const janelaNova = await A.esperaCampo(p, A.sel('i_vaojan01', 'largura'));
      const focoDepois = await A.focado(p);
      A.ok('V20b o campo estava com o foco no momento do toque (el.click)', foco === 'med-i_altu0001-comp', JSON.stringify({ foco }));
      console.log('   observação V20b: foco depois do toque e da janela nova = "' + focoDepois + '" (não é critério do contrato)');
      A.ok('V20b primeiro toque: aviso, janela não abre e a janela nova aparece', aviso && !abriu1 && janelaNova, JSON.stringify({ foco, aviso, abriu1, janelaNova }));
      await clicaConferir(p, 'el');
      const abriu2 = await A.espera(() => p.evaluate(() => !!document.querySelector('#modal #med-conf-form')), 15000);
      A.ok('V20b segundo toque abre a janela de conferir', abriu2, JSON.stringify({ abriu2 }));
    });
    await A.bloco('V21 com /api/changes segurado, conferir muda o selo na hora', async () => {
      const cid = await A.semeiaComodo('Cozinha V21', A.projetoDaVez(), {}, ITENS_COZINHA());
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V21');
      await abreConferir(p);
      const selo = () => p.evaluate(() => (document.getElementById('med-selo') || {}).textContent || '');
      const antes = await selo();
      await A.espera(() => botaoOk(p), 5000);
      A.M.ctl.segura = /\/api\/changes/;
      let feito = false, depois = '';
      try {
        await p.click('#med-conf-ok');
        feito = await A.espera(async () => (await selo()).trim() === 'Conferida', 8000);
        depois = await selo();
      } finally { A.M.ctl.segura = null; }
      await A.sleep(2000);
      const dd = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      A.ok('V21 com /api/changes segurado, o selo vai de "Não conferida" a "Conferida" na hora', antes.trim() === 'Não conferida' && feito, JSON.stringify({ antes, depois, estadoNoServidor: dd && dd.estado }));
    });
    await A.bloco('V22 sessão vencida com a janela aberta: a janela e a ressalva continuam, "Sua sessão terminou" aparece, entrar de novo traz a ressalva de volta, e Cancelar deixa vazia', async () => {
      // conflito aberto (como o V4) pede ressalva com texto; a sessão vence com a janela aberta
      const cid = await A.semeiaComodo('Cozinha V22', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const ap = await A.aparelho(A.USUARIO), p = ap.page;
      await A.abreComodo(p, 'Cozinha V22');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva teste V22');
      await ap.ctx.clearCookies();
      await p.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
      await A.sleep(4000);
      const ainda = await p.evaluate(() => { const f = document.querySelector('#modal #med-conf-form'); const t = f && f.querySelector('textarea[data-conta]'); return { janela: !!f, texto: t ? t.value : null }; });
      A.ok('V22 sessão vencida: a janela continua e a ressalva escrita está lá', ainda.janela && ainda.texto === 'Ressalva teste V22', JSON.stringify(ainda));
      const avisou = await A.espera(async () => (await p.evaluate(() => { const t = document.getElementById('toast'); const m = document.querySelector('#modal'); return (t ? t.textContent : '') + ' ' + (m ? m.textContent : ''); })).indexOf('Sua sessão terminou') >= 0, 15000);
      A.ok('V22 a mensagem "Sua sessão terminou" aparece na janela ou no aviso', avisou);
      // entra de novo pela tela: a caixa de entrar cobre a janela; ao entrar, a tela recarrega sozinha (web/shim.js, location.reload no fim do login). A ressalva fica no sessionStorage da aba.
      // Sem recarregar, a janela vencida fica aberta e não se pode fechá-la, porque fechar apagaria a ressalva.
      await Promise.all([p.waitForEvent('load', { timeout: 30000 }), A.entra(p, A.USUARIO, A.SENHA)]);
      await A.aguardaTabs(p);
      await A.abreComodo(p, 'Cozinha V22');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      const voltou = await A.espera(async () => (await formTexto(p)).indexOf('O texto escrito antes voltou.') >= 0, 15000);
      const valor = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return t ? t.value : null; });
      A.ok('V22 entrou de novo: a ressalva escrita voltou, com "O texto escrito antes voltou."', voltou && valor === 'Ressalva teste V22', JSON.stringify({ voltou, valor, janela: (await formTexto(p)).slice(0, 200) }));
      // Cancelar outra janela não apaga: a página recarrega (a ressalva fica na aba); abre e cancela a conferência de outra cozinha; a ressalva da Cozinha ainda volta
      await p.reload({ waitUntil: 'load', timeout: 30000 });
      await A.aguardaTabs(p);
      await A.semeiaComodo('Cozinha V22b', A.projetoDaVez(), {}, ITENS_COZINHA());
      await A.abreComodo(p, 'Cozinha V22b');
      await abreConferir(p);
      await p.click('#modal button[data-action="close-modal"]');
      await A.sleep(1000);
      await A.abreComodo(p, 'Cozinha V22');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      const voltouDepois = await A.espera(async () => (await formTexto(p)).indexOf('O texto escrito antes voltou.') >= 0, 15000);
      const valorDepois = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return t ? t.value : null; });
      A.ok('V22 a janela de outra cozinha foi cancelada e a ressalva da Cozinha voltou de novo', voltouDepois && valorDepois === 'Ressalva teste V22', JSON.stringify({ voltouDepois, valorDepois }));
      await p.click('#modal button[data-action="close-modal"]');
      await A.sleep(1000);
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      const vazia = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return !!t && t.value === ''; });
      const semMsg = (await formTexto(p)).indexOf('O texto escrito antes voltou.') < 0;
      A.ok('V22 Cancelar e abrir de novo: ressalva vazia', vazia && semMsg, JSON.stringify({ vazia, semMsg }));
    });
    await A.bloco('V26 sessão vencida e entra o Beto no lugar da Ana: a janela abre com a caixa vazia e sem "O texto escrito antes voltou." (a ressalva é de quem a escreveu)', async () => {
      // como o V22: o conflito pede ressalva; a Ana escreve, a sessão vence, e o Beto entra pela caixa
      const cid = await A.semeiaComodo('Cozinha V26', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const ap = await A.aparelho(A.USUARIO), p = ap.page;
      await A.abreComodo(p, 'Cozinha V26');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva teste V26');
      await ap.ctx.clearCookies();
      await p.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
      await A.sleep(4000);
      const avisou = await A.espera(async () => (await p.evaluate(() => { const t = document.getElementById('toast'); const m = document.querySelector('#modal'); return (t ? t.textContent : '') + ' ' + (m ? m.textContent : ''); })).indexOf('Sua sessão terminou') >= 0, 15000);
      A.ok('V26 a mensagem "Sua sessão terminou" aparece na janela ou no aviso', avisou);
      await Promise.all([p.waitForEvent('load', { timeout: 30000 }), A.entra(p, A.BETO, A.SENHA)]);
      await A.aguardaTabs(p);
      await A.abreComodo(p, 'Cozinha V26');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      const valor = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return t ? t.value : null; });
      const semMsg = (await formTexto(p)).indexOf('O texto escrito antes voltou.') < 0;
      A.ok('V26 entrou o Beto: a caixa abre vazia e sem "O texto escrito antes voltou."', valor === '' && semMsg, JSON.stringify({ valor, semMsg }));
    });
    await A.bloco('V27 sessão vencida e volta com /api/sessao segurado: conferir dá o aviso e não abre; soltar e tocar de novo traz a ressalva', async () => {
      // como o V22: conflito com ressalva escrita; a sessão vence; entra de novo, mas a resposta de /api/sessao fica segurada até soltar
      const cid = await A.semeiaComodo('Cozinha V27', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const ap = await A.aparelho(A.USUARIO), p = ap.page;
      await A.abreComodo(p, 'Cozinha V27');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva teste V27');
      await ap.ctx.clearCookies();
      await p.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
      await A.sleep(4000);
      let soltar;
      const segurado = new Promise((r) => { soltar = r; });
      A.M.ctl.antes = { re: /\/api\/sessao/, fn: () => segurado };
      await Promise.all([p.waitForEvent('load', { timeout: 30000 }), A.entra(p, A.USUARIO, A.SENHA)]);
      await tabsProntas(p);
      await A.abreComodo(p, 'Cozinha V27');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await p.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 });
      const aviso = await A.espera(async () => (await p.evaluate(() => { const t = document.getElementById('toast'); return t ? t.textContent : ''; })).indexOf('Ainda estou confirmando quem entrou') >= 0, 10000);
      const naoAbriu = await p.evaluate(() => !document.querySelector('#modal #med-conf-form'));
      soltar();
      A.M.ctl.antes = null;
      await A.sleep(3000);
      const abriu = await abreConferirJa(p);
      const valor = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return t ? t.value : null; });
      const voltou = (await formTexto(p)).indexOf('O texto escrito antes voltou.') >= 0;
      A.ok('V27 com /api/sessao segurado: conferir dá o aviso e não abre; soltar e tocar de novo traz a ressalva', aviso && naoAbriu && abriu && valor === 'Ressalva teste V27' && voltou, JSON.stringify({ aviso, naoAbriu, abriu, valor, voltou }));
    });
    await A.bloco('V28 Beto entra na aba da Ana, abre a mesma janela e cancela: a chave kl_med_ress continua com o usuário da Ana', async () => {
      const cid = await A.semeiaComodo('Cozinha V28', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const ap = await A.aparelho(A.USUARIO), p = ap.page;
      await A.abreComodo(p, 'Cozinha V28');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva teste V28');
      await ap.ctx.clearCookies();
      await p.evaluate(() => { if (window.KlNet && KlNet.api) KlNet.api('GET', '/api/sessao'); });
      await A.sleep(4000);
      await Promise.all([p.waitForEvent('load', { timeout: 30000 }), A.entra(p, A.BETO, A.SENHA)]);
      await A.aguardaTabs(p);
      await A.abreComodo(p, 'Cozinha V28');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const abriu = await abreConferirJa(p);
      await p.click('#modal button[data-action="close-modal"]');
      await A.sleep(1000);
      const guardada = await p.evaluate(() => sessionStorage.getItem('kl_med_ress'));
      let r = null;
      try { r = JSON.parse(guardada); } catch (e) { r = null; }
      const comTexto = !!r && typeof r.textos === 'object' && Object.keys(r.textos).some((k) => r.textos[k] === 'Ressalva teste V28');
      A.ok('V28 Beto cancela a janela da Ana: kl_med_ress continua, com o usuário da Ana e a ressalva', abriu && !!r && r.usuario === A.USUARIO && r.cid === cid && comTexto, JSON.stringify({ abriu, usuario: r && r.usuario, cid: r && r.cid, comTexto }));
    });
    await A.bloco('V23 toque duplo em Vi a mudança: nenhum pedido de conferir e a ficha segue não conferida', async () => {
      const cid = await A.semeiaComodo('Cozinha V23', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } }));
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V23');
      await abreConferir(p);
      const antes = contaConferir();
      await A.escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3600 }, A.M.cookieBeto);
      await A.espera(async () => (await formTexto(p)).indexOf('3520 mm virou 3600 mm') >= 0, 15000);
      await p.dblclick('#med-conf-vi');
      await A.sleep(3000);
      const doc = await A.lerDoc(A.M.PSERV, A.M.cookie, cid);
      A.ok('V23 duplo toque em Vi a mudança: 0 pedidos de conferir e a ficha segue não conferida', contaConferir() - antes === 0 && !!doc && doc.estado !== 'conferida', JSON.stringify({ pedidos: contaConferir() - antes, estado: doc && doc.estado }));
    });
    await A.bloco('K4m dedo no botão Manter: Beto grava 3600 antes do toque acabar; vale 3520 e 3600 fica em antes', async () => {
      const { cid, p } = await cenarioC('Conflito K4m', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const rev0 = await A.revDe(p, A.sel('i_parede_c', 'comp'));
      const seletor = '#med-contas button[data-acao="manter"][data-item="i_parede_c"]';
      await p.locator(seletor).scrollIntoViewIfNeeded();
      const bb = await p.locator(seletor).boundingBox();
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
      await p.mouse.down();
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3600 }, A.M.cookieBeto);
      const chegou = await A.esperaRevNova(p, A.sel('i_parede_c', 'comp'), rev0);
      await p.mouse.up();
      const d = await A.doc(cid, (x) => !!x.i_parede_c && x.i_parede_c.comp === 3520 && (x.i_parede_c.antes || []).some((l) => l && l.campo === 'comp' && l.valor === 3600));
      await A.sleep(1500);
      A.ok('K4m vale 3520 no servidor e 3600 fica em antes', chegou && !!d, JSON.stringify({ d: d && d.i_parede_c, rotas: A.M.ctl.rotas.slice(-3), ops: A.opsDoItem('i_parede_c').length }));
      A.ok('K4m a tela mostra 3600 como o outro valor', await esperaTexto(p, '3600 mm'), await A.contasTexto(p));
    });
    await A.bloco('K8v sem rede: Voltar vai uma vez, mesmo com recarregar e religar', async () => {
      const { cid, p } = await cenarioC('Conflito K8v', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const antes = A.opsDoItem('i_parede_c').length;
      let sem = null, erroRecarga = '';
      A.M.ctl.cortado = true;
      try {
        await p.click(seletorAcao('voltar', 'i_parede_c', 'comp'));
        await A.sleep(2000);
        try {
          await p.reload({ timeout: 20000, waitUntil: 'load' });
          await A.aguardaTabs(p);
          await A.abreComodo(p, 'Conflito K8v');
          sem = await p.evaluate(() => ({ vals: Array.from(document.querySelectorAll('#med-paredes input')).map((i) => i.value), texto: (document.getElementById('med-contas') || {}).textContent || '', botoes: document.querySelectorAll('#med-contas [data-action="med-resolve"]').length }));
        } catch (e) { erroRecarga = String(e.message).slice(0, 200); }
      } finally { A.M.ctl.cortado = false; }
      A.ok('K8v (T2) recarga sem rede: 3250 na tela, sem botões de escolha', !!sem && sem.botoes === 0 && sem.vals.indexOf('3250') >= 0 && sem.texto.indexOf('tinha anotado') < 0, JSON.stringify({ sem: sem && { botoes: sem.botoes, txt: sem.texto.slice(0, 120) }, erroRecarga }));
      await A.sleep(6000);
      const ops = A.opsDoItem('i_parede_c');
      const ult = ops[ops.length - 1] || {};
      const d = await A.doc(cid, (x) => temComp(x, 3250));
      A.ok('K8v Voltar sem rede: chega um pedido, com comp 3250 e resolvido', ops.length - antes === 1 && ult.comp === 3250 && JSON.stringify(ult.resolvido) === '["comp"]' && !!d, JSON.stringify({ pedidos: ops.length - antes, ult, d: d && d.i_parede_c }));
    });
    await A.bloco('K14b dois conflitos seguidos: cada escolha vai uma vez, e o valor final é o da última escolha', async () => {
      const { cid, p } = await cenarioC('Conflito K14b', 3250, 3520);
      await esperaTexto(p, 'tinha anotado 3250 mm');
      const antes = A.opsDoItem('i_parede_c').length;
      await p.dblclick(seletorAcao('voltar', 'i_parede_c', 'comp'));
      await A.doc(cid, (x) => temComp(x, 3250));
      await A.sleep(1000);
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3600 }, A.M.cookieBeto);
      const segundo = await A.espera(async () => (await botoes(p, 'i_parede_c')).some((s) => s.indexOf('voltar:') === 0), 15000);
      const bt = await botoes(p, 'i_parede_c');
      const volta = bt.filter((s) => s.indexOf('voltar:') === 0)[0] || '';
      if (segundo) await p.dblclick(seletorAcao('voltar', 'i_parede_c', 'comp'));
      await A.sleep(3000);
      const pedidos = A.opsDoItem('i_parede_c').length - antes;
      const d = await A.doc(cid, (x) => !!x.i_parede_c && String(x.i_parede_c.comp) === volta.split(':')[1]);
      A.ok('K14b dois conflitos: duas escolhas, um pedido cada, e o valor é o da última escolha', segundo && pedidos === 2 && !!d, JSON.stringify({ segundo, pedidos, volta, bt, pedidosDoItem: A.opsDoItem('i_parede_c').slice(antes), d: d && d.i_parede_c }));
    });
    await A.bloco('K17 legenda "Parede K" voltada: não dá 422 e a parede fica nula', async () => {
      const cid = await A.semeiaComodo('Cozinha K17', A.projetoDaVez(), {}, ITENS_COZINHA());
      const ana = await A.aparelho(A.USUARIO), p = ana.page;
      await A.abreComodo(p, 'Cozinha K17');
      const subiu = await sobeFotos(p, cid, 1);
      const foto0 = await A.doc(cid, (x) => Object.keys(x).some((k) => k.indexOf('i_') === 0 && !!x[k] && x[k].t === 'foto' && !!x[k].foto));
      const idF = foto0 ? Object.keys(foto0).filter((k) => k.indexOf('i_') === 0 && !!foto0[k] && foto0[k].t === 'foto' && !!foto0[k].foto)[0] : null;
      if (!subiu || !idF) throw new Error('a foto de teste não chegou ao servidor');
      const nomeF = foto0[idF].foto;
      await A.escreveSemVer(cid, idF, { t: 'foto', foto: nomeF, legenda: 'Parede K' }, A.M.cookie);
      const doc0 = await A.doc(cid, (x) => !!x[idF] && x[idF].legenda === 'Parede K');
      await A.escreveSemVer(cid, idF, { t: 'foto', foto: nomeF, legenda: 'Parede B' }, A.M.cookieBeto);
      const apareceu = await A.espera(async () => (await botoes(p, idF)).some((s) => s.indexOf('voltar:"Parede K"') >= 0), 15000);
      const r0 = A.M.ctl.rotas.length;
      if (apareceu) await p.click(seletorAcao('voltar', idF, 'legenda'));
      await A.sleep(3000);
      const erro422 = A.M.ctl.rotas.slice(r0).some((x) => / 422$/.test(x));
      const d = await A.doc(cid, (x) => !!x[idF] && x[idF].legenda === 'Parede K');
      A.ok('K17 legenda "Parede K" voltada: sem 422, legenda no servidor e parede nula', !!doc0 && apareceu && !erro422 && !!d && d[idF].parede == null, JSON.stringify({ apareceu, erro422, legenda: d && d[idF] && d[idF].legenda, parede: d && d[idF] && d[idF].parede, chaveParede: !!d && 'parede' in d[idF], rotas: A.M.ctl.rotas.slice(r0) }));
    });
    // V24 (D2, M2): Ana com o foco na parede A (mostra 3520); Beto grava 3600 vendo a rev atual; o campo muda e o toque dá "Olhe de novo"
    const escreveComRev = async (cid, id, dados, cookie, rev) => {
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({ revVista: rev }, dados) } }, { cookie: cookie, 'x-op': A.chaveOp() });
      if (r.s !== 200) throw new Error('escrita de teste recusada: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 300));
    };
    const cenarioV24 = async (nome, jeito) => {
      const cid = await A.semeiaComodo(nome, A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } }));
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, nome);
      const campo = A.sel('i_parede_a', 'comp');
      const mostra = await A.esperaValor(p, campo, '3520');
      await p.focus(campo);
      const rev = await A.revDe(p, campo);
      await escreveComRev(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3600 }, A.M.cookieBeto, rev);
      // a revisão do campo em foco não muda na tela (apoio, abaixo de revDe): espera o servidor e 2,5 s para a cópia, como o V20
      const chegou = await A.doc(cid, (x) => !!x.i_parede_a && x.i_parede_a.comp === 3600);
      await A.sleep(2500);
      const foco = await A.focado(p);
      await clicaConferir(p, jeito);
      const aviso = await A.espera(async () => (await p.evaluate(() => (document.getElementById('toast') || {}).textContent || '')).indexOf('Olhe de novo') >= 0, 10000);
      const abriu1 = await p.evaluate(() => !!document.querySelector('#modal #med-conf-form'));
      await clicaConferir(p, jeito);
      const abriu2 = await A.espera(() => p.evaluate(() => !!document.querySelector('#modal #med-conf-form')), 15000);
      const mudou = await A.esperaValor(p, campo, '3600');
      return { mostra, rev, chegou, mudou, foco, aviso, abriu1, abriu2 };
    };
    await A.bloco('V24a M2 com el.click e foco na parede A: 3520 vira 3600, o toque dá "Olhe de novo" e não abre; o segundo abre', async () => {
      const r = await cenarioV24('Cozinha V24a', 'el');
      A.ok('V24a el.click: o foco continuou no campo da parede A', r.foco === 'med-i_parede_a-comp', JSON.stringify(r));
      A.ok('V24a primeiro toque: aviso "Olhe de novo", janela não abre; o segundo abre', r.mostra && r.chegou && r.aviso && !r.abriu1 && r.abriu2 && r.mudou, JSON.stringify(r));
    });
    await A.bloco('V24b M2 com p.click (tira o foco antes) e foco na parede A: o mesmo resultado', async () => {
      const r = await cenarioV24('Cozinha V24b', 'p');
      A.ok('V24b p.click: primeiro toque dá "Olhe de novo" e não abre; o segundo abre', r.mostra && r.chegou && r.aviso && !r.abriu1 && r.abriu2 && r.mudou, JSON.stringify(r));
    });
    // V25 (D2, M3): parede C com conflito 3520/3250, janela aberta e ressalva escrita; um pedido atrasado remove a parede C sem ter visto a rev atual
    await A.bloco('V25 M3 pedido atrasado remove a parede C com conflito e janela aberta: a janela diz que os valores diferem, pede Vi a mudança e guarda o texto', async () => {
      // cômodo completo (como o V22): com só uma parede a conferência mostra a lista de faltas, sem o formulário
      const cid = await A.semeiaComodo('Cozinha V25', A.projetoDaVez(), {}, ITENS_COZINHA({ i_parede_c: { t: 'parede', rot: 'C', comp: 3250 } }));
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3520 }, A.M.cookieBeto);
      const p = (await A.aparelho(A.USUARIO)).page;
      await A.abreComodo(p, 'Cozinha V25');
      await esperaTexto(p, 'tinha anotado 3250 mm');
      await abreConferir(p);
      await p.waitForSelector('#med-conf-form textarea[data-conta]', { timeout: 15000 });
      await p.fill('#med-conf-form textarea[data-conta]', 'Ressalva teste V25');
      await escreveComRev(cid, 'i_parede_c', { t: 'parede', rot: 'C', apagado: true }, A.M.cookieBeto, 0);
      const mostrou = await A.espera(async () => (await formTexto(p)).indexOf('Parede C: valores diferentes de dois celulares.') >= 0, 15000);
      const viNoLugar = await p.evaluate(() => { const v = document.getElementById('med-conf-vi'); return !!v && v.style.display !== 'none'; });
      A.ok('V25 a janela diz "Parede C: valores diferentes de dois celulares." e pede Vi a mudança', mostrou && viNoLugar, JSON.stringify({ mostrou, viNoLugar, janela: (await formTexto(p)).slice(0, 300) }));
      const guardou = await p.evaluate(() => { const t = document.querySelector('#modal #med-conf-form textarea[data-conta]'); return !!t && t.value === 'Ressalva teste V25'; });
      A.ok('V25 o texto da ressalva escrita continua na janela', guardou, JSON.stringify({ guardou }));
    });
    // K18 e K18b saíram: "" vira remoção no servidor, e rot não diverge do nome; o caso não se monta pela tela.
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
