// Testes da ficha inteira, impressão, tolerância e conferência do projetista na tela (M5, rodadas E4 a E6). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23380 a 23419, repassador 23420 a 23459. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-projetista-tela.js   (SO=P0 roda só esse bloco)
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const A = require('./apoio-medicao-tela.js');

// foto de teste: PNG de 1 x 1; devolve o id que o servidor guardou (a mesma forma do teste de fotos)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const subeFoto = () => new Promise((res, rej) => {
  const h = { host: A.DOM, origin: 'https://' + A.DOM, 'x-forwarded-proto': 'https', cookie: A.M.cookie, 'content-type': 'image/png', 'content-length': PNG.length };
  const q = http.request({ host: '127.0.0.1', port: A.M.PSERV, method: 'POST', path: '/api/foto', headers: h }, (rs) => {
    const partes = []; rs.on('data', (d) => partes.push(d));
    rs.on('end', () => {
      let j = null; try { j = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (e) { j = null; }
      if (rs.statusCode !== 200 || !j || !j.id) rej(new Error('foto de teste recusada: ' + rs.statusCode)); else res(j.id);
    });
  });
  q.on('error', rej); q.end(PNG);
});

// linhas das tabelas da ficha de um cômodo (pelo título), como listas de textos
const linhasDe = (page, nome) => page.evaluate((n) => {
  const s = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === n);
  return s ? Array.from(s.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.textContent)) : null;
}, nome);
// texto inteiro da ficha de um cômodo
const textoDe = (page, nome) => page.evaluate((n) => {
  const s = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === n);
  return s ? s.textContent : null;
}, nome);
// abre a ficha do projeto e a janela de leitura "Ver ficha completa"
const abreVista = async (page, pid) => {
  await A.abreFichaNuvem(page, pid);
  await page.click('[data-action="med-vista"]', { timeout: 15000 });
  await page.waitForSelector('#med-vista', { timeout: 15000 });
};

(async () => {
  try {
    if (!A.temPlaywright()) await A.termina(true);

    await A.sobeNuvem({ pserv: 23380 + Math.floor(Math.random() * 40), pproxy: 23420 + Math.floor(Math.random() * 40) });
    // P0: fumaça da tela: semeia a cozinha, abre a ficha e confere o título
    await A.bloco('P0 fumaça: cozinha semeada, ficha aberta, título confere', async () => {
      A.ok('P0 Beto tem sessão de escritório (cookie de Beto criado)', !!A.M.cookieBeto, A.M.cookieBeto);
      await A.semeiaComodo('Cozinha', A.PROJETOS[0], {}, A.COZINHA);
      const ana = await A.aparelho(A.USUARIO);
      await A.abreComodo(ana.page, 'Cozinha');
      const titulo = await ana.page.textContent('#ficha-med .med-titulo h2');
      A.ok('P0 o título da ficha é Cozinha', titulo.trim() === 'Cozinha', titulo);
    });

    // P1: títulos iguais aos dos cartões, em cada cômodo do projeto (Janela 1, Janela 2, Porta 1)
    await A.bloco('P1 títulos: Janela 1, Janela 2 e Porta 1 em dois cômodos', async () => {
      const pid = A.projetoDaVez();
      const vaos = {
        i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 300, largura: 1200, altura: 1100 },
        i_janel002: { t: 'vao', tipo: 'janela', parede: 'C', dist: 200, largura: 900, altura: 1100 },
        i_vaopor01: { t: 'vao', tipo: 'porta', parede: 'B', dist: 300, largura: 800, altura: 2100 },
      };
      await A.semeiaComodo('Cozinha P1', pid, {}, vaos);
      await A.semeiaComodo('Sala P1', pid, {}, vaos);
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      for (const nome of ['Cozinha P1', 'Sala P1']) {
        const itens = ((await linhasDe(ana.page, nome)) || []).map((l) => l[0]);
        A.ok('P1 ' + nome + ': Janela 1, Janela 2 e Porta 1', JSON.stringify(itens) === JSON.stringify(['Janela 1', 'Janela 2', 'Porta 1']), JSON.stringify(itens));
      }
    });

    // P2: vão mínimo (o menor dos três, em negrito) e altura mínima quando há mais de uma
    await A.bloco('P2 vão mínimo em negrito e altura mínima', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P2', pid, {}, {
        i_parede_b: { t: 'parede', comp: 2610, compBaixo: 2612, compAlto: 2598 },
        i_altu0001: { t: 'altura', comp: 2600 },
        i_altu0002: { t: 'altura', comp: 2595 },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const b = ((await linhasDe(ana.page, 'Cozinha P2')) || []).find((l) => l[0] === 'B');
      const txt = (await textoDe(ana.page, 'Cozinha P2')) || '';
      A.ok('P2 parede B: vão mínimo 2598, e altura mínima 2595 mm', !!b && b[4] === '2598' && txt.indexOf('Altura mínima: 2595 mm.') >= 0, JSON.stringify({ b, txt: txt.slice(0, 200) }));
    });

    // P3: zero sai 0; vazio sai —
    await A.bloco('P3 zero sai 0 e vazio sai —', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P3', pid, {}, { i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 0, largura: 1200, altura: 1100 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const l = ((await linhasDe(ana.page, 'Cozinha P3')) || [])[0];
      // colunas: Item, Parede, Do canto esquerdo, Largura, Até o canto direito, Altura, Peitoril, Guarnição, Abre para
      A.ok('P3 distância 0 sai 0 e peitoril e guarnição vazios saem —', !!l && l[2] === '0' && l[6] === '—' && l[7] === '—', JSON.stringify(l));
    });

    // P4: croqui sem a tabela de paredes, com a frase do desenho; pontos e alturas continuam
    await A.bloco('P4 croqui: sem tabela de paredes, com a frase do desenho e com pontos', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha P4', pid, { paredes: 'croqui' }, {
        i_foto0001: { t: 'foto', foto: fid, legenda: 'Vista da janela', parede: 'A' },
        i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300 },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const txt = (await textoDe(ana.page, 'Cozinha P4')) || '';
      A.ok('P4 croqui: frase do desenho, sem Vão mínimo, com Tomada 1', txt.indexOf('As medidas das paredes deste cômodo estão no desenho do Axiordos.') >= 0 && txt.indexOf('Vão mínimo') < 0 && txt.indexOf('Tomada 1') >= 0, txt.slice(0, 200));
      const nFotos = await ana.page.evaluate(() => document.querySelectorAll('#med-vista .med-foto-cartao img[data-med-foto]').length);
      A.ok('P4 croqui: a foto aparece com "Parede A · Vista da janela"', nFotos >= 1 && txt.indexOf('Parede A · Vista da janela') >= 0, JSON.stringify({ nFotos, txt: txt.slice(0, 200) }));
    });

    // P5: dois celulares discordam: a ficha mostra os dois valores e quem anotou, sem botões de escolha
    await A.bloco('P5 conflito na ficha: os dois valores e quem anotou, sem botões', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P5', pid, {}, { i_parede_c: { t: 'parede', rot: 'C', comp: 3520 } });
      await A.escreveSemVer(cid, 'i_parede_c', { comp: 3250 }, A.M.cookieBeto);
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const txt = (await textoDe(ana.page, 'Cozinha P5')) || '';
      const botoes = await ana.page.evaluate(() => document.querySelectorAll('#med-vista [data-action="med-resolve"]').length);
      A.ok('P5 ficha: 3250 e 3520 com "Beto Teste", sem botões', txt.indexOf('3250') >= 0 && txt.indexOf('3520') >= 0 && txt.indexOf('Beto Teste') >= 0 && botoes === 0, JSON.stringify({ botoes, txt: txt.slice(0, 300) }));
    });

    // P6: Beto muda uma medida com a ficha aberta: a janela mostra a mudança e a rolagem da caixa fica
    await A.bloco('P6 Beto muda uma medida: a janela atualiza e a rolagem fica', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P6', pid, {}, A.itensTodos());
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const d = await A.doc(cid, (x) => !!x.i_parede_a);
      await ana.page.evaluate(() => { document.querySelector('#modal .modal').scrollTop = 200; });
      const antes = await ana.page.evaluate(() => document.querySelector('#modal .modal').scrollTop);
      const rev = d && d.i_parede_a ? d.i_parede_a.rev || 0 : 0;
      await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { i_parede_a: { t: 'parede', rot: 'A', comp: 3610, revVista: rev } } }, { cookie: A.M.cookieBeto, 'x-op': A.chaveOp() });
      const chegou = await A.espera(async () => ((await textoDe(ana.page, 'Cozinha P6')) || '').indexOf('3610') >= 0, 20000);
      const depois = await ana.page.evaluate(() => document.querySelector('#modal .modal').scrollTop);
      A.ok('P6 a ficha mostra 3610 e a rolagem da janela continua', !!chegou && antes > 0 && Math.abs(depois - antes) <= 2, JSON.stringify({ chegou, antes, depois }));
    });

    // P7: "Abrir cômodo" abre o cômodo da linha, e a janela fecha
    await A.bloco('P7 Abrir cômodo abre o cômodo certo', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P7', pid, {}, { i_altu0001: { t: 'altura', comp: 2600 } });
      const sala = await A.semeiaComodo('Sala P7', pid, {}, { i_altu0001: { t: 'altura', comp: 2650 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await ana.page.click('#med-vista [data-action="med-vista-comodo"][data-id="' + sala + '"]', { timeout: 15000 });
      await ana.page.waitForFunction(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return !!h && h.textContent.trim() === 'Sala P7'; }, null, { timeout: 15000 });
      const fechou = (await ana.page.locator('#med-vista').count()) === 0;
      A.ok('P7 Abrir cômodo: a ficha abre em Sala P7 e a janela fecha', fechou, fechou ? '' : 'a janela continuou aberta');
    });

    // P8: texto com <b> sai como texto (observação, "onde", "o que é", anotação e legenda da foto)
    await A.bloco('P8 <b> sai como texto na ficha, na legenda e nas anotações', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha P8', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520, obs: '<b>obsneg</b>' },
        i_altu0001: { t: 'altura', comp: 2600, onde: '<b>ondeneg</b>' },
        i_viga0001: { t: 'obstaculo', desc: '<b>viganeg</b>', parede: 'D', dist: 100, largura: 200, alturaPiso: 2300, altura: 300, sai: 150 },
        i_nota0001: { t: 'nota', texto: '<b>notaneg</b>' },
        i_foto0001: { t: 'foto', foto: fid, legenda: '<b>legneg</b>', parede: 'A' },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const txt = (await textoDe(ana.page, 'Cozinha P8')) || '';
      const negritoReal = await ana.page.evaluate(() => Array.from(document.querySelectorAll('#med-vista b')).some((b) => b.textContent.indexOf('neg') >= 0));
      const literal = ['<b>obsneg</b>', '<b>ondeneg</b>', '<b>viganeg</b>', '<b>notaneg</b>', '<b>legneg</b>'].every((t) => txt.indexOf(t) >= 0);
      A.ok('P8 <b> em observação, onde, o que é, anotação e legenda sai como texto', literal && !negritoReal, JSON.stringify({ literal, negritoReal, txt: txt.slice(0, 200) }));
    });

    // P9: 390 px: a janela não rola de lado; só as tabelas rolam
    await A.bloco('P9 390 px: a janela não rola de lado, só as tabelas', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P9', pid, {}, A.itensTodos());
      const ana = await A.aparelho(A.USUARIO, { largura: 390 });
      await abreVista(ana.page, pid);
      const r = await ana.page.evaluate(() => {
        const m = document.querySelector('#modal .modal');
        const wraps = Array.from(document.querySelectorAll('#med-vista .tbl-wrap'));
        return { folga: m.scrollWidth - m.clientWidth, tabelas: wraps.length, rolam: wraps.every((w) => /auto|scroll/.test(getComputedStyle(w).overflowX)) };
      });
      A.ok('P9 390 px: a caixa não rola de lado e as tabelas têm rolagem própria', r.folga <= 1 && r.tabelas > 0 && r.rolam, JSON.stringify(r));
    });

    // P10: selo na ficha: "Não conferida" e "Conferida" (o cômodo completo é conferido pela rota)
    await A.bloco('P10 selo: não conferida e conferida na ficha', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P10', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
      const sala = await A.semeiaComodo('Sala P10', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
        i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
        i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
        i_altu0001: { t: 'altura', comp: 2600 },
      });
      const d = await A.doc(sala, (x) => !!x.i_altu0001);
      const c = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: sala, v: d ? d.v : 0, ressalvas: [] }, { cookie: A.M.cookie });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const badge = (nome) => ana.page.evaluate((n) => {
        const s = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === n);
        const b = s && s.querySelector('.badge'); return b ? b.textContent.trim() : null;
      }, nome);
      await A.espera(async () => (await badge('Sala P10')) === 'Conferida', 15000);
      const b1 = await badge('Cozinha P10'), b2 = await badge('Sala P10');
      A.ok('P10 selos: "Não conferida" e "Conferida"', c.s === 200 && b1 === 'Não conferida' && b2 === 'Conferida', JSON.stringify({ conferir: c.s, b1, b2 }));
    });

    // P11: cômodo excluído não aparece na ficha; o vivo aparece
    await A.bloco('P11 cômodo excluído não aparece na ficha', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P11', pid, {}, { i_altu0001: { t: 'altura', comp: 2600 } });
      await A.semeiaComodo('Sala P11', pid, {}, { i_altu0001: { t: 'altura', comp: 2650 } });
      const ex = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const chegou = await A.espera(async () => (await textoDe(ana.page, 'Sala P11')) !== null, 15000);
      const excluido = await textoDe(ana.page, 'Cozinha P11');
      A.ok('P11 excluir cômodo gravou; a ficha não mostra o excluído e mostra o vivo', ex.s === 200 && chegou && excluido === null, JSON.stringify({ gravou: ex.s, chegou, excluido }));
    });

    // P12: capturas da ficha a 390 e 1280 px, claro e escuro (só com MEDICAO_CAPTURAS=pasta)
    await A.bloco('P12 capturas da ficha: 390 e 1280 px, claro e escuro', async () => {
      const dir = process.env.MEDICAO_CAPTURAS;
      if (!dir) { console.log('P12 não executado: defina MEDICAO_CAPTURAS=pasta para gravar as capturas'); return; }
      fs.mkdirSync(dir, { recursive: true });
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P12', pid, {}, A.itensTodos());
      for (const largura of [390, 1280]) {
        for (const tema of ['light', 'dark']) {
          const ana = await A.aparelho(A.USUARIO, { largura, tema });
          await abreVista(ana.page, pid);
          await ana.page.screenshot({ path: path.join(dir, 'ficha-' + largura + '-' + tema + '.png'), fullPage: true });
          await A.limpaT();
        }
      }
      A.ok('P12 quatro capturas gravadas', fs.readdirSync(dir).filter((f) => /^ficha-.*\.png$/.test(f)).length >= 4, dir);
    });

    // P14: foto que não abre (404 e sem rede): aviso no cartão e a legenda continua
    await A.bloco('P14 foto que não abre: aviso com 404 e sem rede, legenda continua', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha P14', pid, {}, { i_foto0001: { t: 'foto', foto: fid, legenda: 'Parede do fogão', parede: 'B' } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const aviso = () => ana.page.evaluate(() => { const av = document.querySelector('#med-vista .med-foto-aviso'); return av ? av.textContent : null; });
      const legenda = (await textoDe(ana.page, 'Cozinha P14')) || '';
      await ana.page.evaluate(() => document.querySelector('#med-vista img[data-med-foto]').setAttribute('src', '/nao-existe-foto.png'));
      const com404 = await A.espera(async () => (await aviso()) === 'Não consegui abrir.', 15000);
      await ana.ctx.setOffline(true);
      await ana.page.evaluate(() => document.querySelector('#med-vista img[data-med-foto]').setAttribute('src', '/nao-existe-foto-2.png'));
      const semRede = await A.espera(async () => (await aviso()) === 'Sem internet para mostrar.', 15000);
      await ana.ctx.setOffline(false);
      A.ok('P14 aviso com 404 e sem rede; a legenda "Parede B · Parede do fogão" continua', com404 && semRede && legenda.indexOf('Parede B · Parede do fogão') >= 0, JSON.stringify({ com404, semRede, legenda: legenda.slice(0, 120) }));
    });

    // P13 (os textos da conferência na ficha do cômodo) fica com o teste-medicao-contas-tela, rodado no aceite da E4b
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
