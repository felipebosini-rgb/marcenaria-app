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
      A.M.ctl.cortado = true;
      try {
        await p.click(seletorAcao('manter', 'i_parede_c', 'comp'));
        await A.sleep(2000);
      } finally { A.M.ctl.cortado = false; }
      await p.reload();
      await A.aguardaTabs(p);
      await A.abreComodo(p, 'Conflito K8');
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
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
