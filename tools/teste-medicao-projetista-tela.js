// Testes da ficha inteira, impressão, tolerância e conferência do projetista na tela (M5, rodadas E4 a E6). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23380 a 23419, repassador 23420 a 23459. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-projetista-tela.js   (SO=P0 roda só esse bloco)
// Q22 e Q23 conferem o texto do PDF com pdftotext: sem ele, essa conferência sai NÃO EXECUTADO (nunca PASSOU). O bloco F7 (capturas) só roda com F7_SAIDA definida.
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
// ----- E5a: impressão da ficha (contrato M5, E5a) -----
const zlib = require('zlib');
// foto de teste diferente a cada n (um tEXt a mais antes do IEND): cada uma ganha outro id no servidor
const pngDiferente = (n) => {
  const txt = Buffer.from('Comment\0' + n);
  const len = Buffer.alloc(4); len.writeUInt32BE(txt.length, 0);
  const tipo = Buffer.from('tEXt'); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([tipo, txt])), 0);
  return Buffer.concat([PNG.subarray(0, PNG.length - 12), len, tipo, txt, crc, PNG.subarray(PNG.length - 12)]);
};
const subeFotoDe = (buf) => new Promise((res, rej) => {
  const h = { host: A.DOM, origin: 'https://' + A.DOM, 'x-forwarded-proto': 'https', cookie: A.M.cookie, 'content-type': 'image/png', 'content-length': buf.length };
  const q = http.request({ host: '127.0.0.1', port: A.M.PSERV, method: 'POST', path: '/api/foto', headers: h }, (rs) => {
    const partes = []; rs.on('data', (d) => partes.push(d));
    rs.on('end', () => {
      let j = null; try { j = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (e) { j = null; }
      if (rs.statusCode !== 200 || !j || !j.id) rej(new Error('foto de teste recusada: ' + rs.statusCode)); else res(j.id);
    });
  });
  q.on('error', rej); q.end(buf);
});
// fotos devagar: cada imagem chega `ms` depois da anterior, uma de cada vez (instala antes de abrir a ficha)
const fotosDevagar = async (page, ms) => {
  let fila = Promise.resolve();
  await page.route('**/*', (r) => {
    if (r.request().resourceType() !== 'image') return r.continue().catch(() => {});
    fila = fila.then(() => A.sleep(ms)).then(() => r.continue()).catch(() => {});
    return undefined;
  });
};
// fotos presas: chegam só quando a função devolvida é chamada (instala antes de abrir a ficha)
const fotosPresas = async (page) => {
  const presas = [];
  await page.route('**/*', (r) => {
    if (r.request().resourceType() !== 'image') return r.continue().catch(() => {});
    presas.push(r);
    return undefined;
  });
  return () => presas.splice(0).forEach((r) => r.continue().catch(() => {}));
};
// fotos que dão 404 (instala antes de abrir a ficha)
const fotosNaoAbrem = (page) => page.route('**/*', (r) => {
  if (r.request().resourceType() === 'image') return r.fulfill({ status: 404, body: '' }).catch(() => {});
  return r.continue().catch(() => {});
});
// registra window.print: cada chamada guarda o que a folha tinha naquele instante
const registraImpressao = (page) => page.evaluate(() => {
  window.__impr = [];
  window.print = function () {
    const f = document.getElementById('folha-lista');
    const imgs = f ? Array.from(f.querySelectorAll('img')) : [];
    window.__impr.push({
      folha: !!f,
      h1: f && f.querySelector('h1') ? f.querySelector('h1').textContent : '',
      texto: f ? f.textContent : '',
      temBotao: f ? f.querySelectorAll('button').length : -1,
      temLink: f ? f.querySelectorAll('a').length : -1,
      temLazy: f ? f.querySelectorAll('img[loading]').length : -1,
      imgs: imgs.length,
      imgsOk: imgs.every((i) => i.complete && i.naturalWidth > 0),
      secs: f ? Array.from(f.querySelectorAll('.med-ficha-c')).map((s) => ({
        nome: s.querySelector('h3') ? s.querySelector('h3').textContent : '',
        selo: s.querySelector('.badge') ? s.querySelector('.badge').textContent.trim() : '',
        texto: s.textContent,
        imgs: s.querySelectorAll('img').length,
        imgsOk: Array.from(s.querySelectorAll('img')).every((i) => i.complete && i.naturalWidth > 0),
        lis: Array.from(s.querySelectorAll('li')).map((l) => l.textContent),
        tr: Array.from(s.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.textContent)),
      })) : [],
    });
  };
});
const impressoes = (page) => page.evaluate(() => window.__impr || []);
const esperaImpressao = (page, n, ms) => A.espera(async () => (await impressoes(page)).length >= n, ms);
const secao = (reg, nome) => reg.secs.find((s) => s.nome === nome) || null;
const BOTAO_IMPRIME = '[data-action="med-imprimir"]:not([data-sem="1"])';
const BOTAO_SEM = '[data-action="med-imprimir"][data-sem="1"]';
// os botões de imprimir da janela da ficha: ligados e com o texto normal depois da impressão (correção D1, item 4)
const botoesMed = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#modal [data-action="med-imprimir"]')).map((b) => ({ disabled: b.disabled, texto: b.textContent.trim(), sem: b.dataset.sem === '1' })));

// abre a ficha do projeto e a janela de leitura "Ver ficha completa"
const abreVista = async (page, pid) => {
  await A.abreFichaNuvem(page, pid);
  await page.click('[data-action="med-vista"]', { timeout: 15000 });
  await page.waitForSelector('#med-vista', { timeout: 15000 });
};

// ----- E6: tolerância em Configurações (contrato M5, E6) -----
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));
const cfgTol = (v) => A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'config', id: 'geral', data: { medicaoTolerancia: v } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
const vaiConfig = async (p) => { await p.click('#tab-config', { timeout: 15000 }); await p.waitForSelector('#f-medtol', { timeout: 15000 }); };
// corpos das escritas que a página manda ao servidor (para ver o tipo gravado)
const escritas = (p) => { const lista = []; p.on('request', (r) => { if (r.method() === 'POST' && /\/api\//.test(r.url())) lista.push(r.postData() || ''); }); return lista; };
const enviaTol = (p) => p.click('form[data-form="med-tol"] button[type="submit"]', { timeout: 15000 });
// a conferência pela rota, com a versão de agora (sem a janela)
const confere = async (cid, ressalvas) => { const doc = await A.lerDoc(A.M.PSERV, A.M.cookie, cid); return A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: doc.v, ressalvas: ressalvas || [] }, { cookie: A.M.cookie }); };
// cômodo com a parede A de 3520 e uma janela cuja soma dos trechos dá 3528 (8 mm a mais)
const COZINHA_JANELA_8MM = () => Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 }, i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 }, i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1478, altura: 1100 } });

(async () => {
  try {
    if (!A.temPlaywright()) await A.termina(true);

    await A.sobeNuvem({ pserv: 23380 + Math.floor(Math.random() * 40), pproxy: 23420 + Math.floor(Math.random() * 40) });
    // ----- E5b: quadro do Axiordos e selo no cartão (contrato M5, E5b). Rodam antes dos outros blocos; cada um usa projetos seus -----
    // retângulo 3520 x 2610 com as duas diagonais de 4382: sem diagonais o servidor põe ressalva automática de esquadro (medicao.js, conferir)
const quatroParedes = { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2610 }, i_altu0001: { t: 'altura', comp: 2600 }, i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4382 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4382 } };
    const abreQuadro = async (page, pid) => {
      await page.click('#tab-projetos', { timeout: 15000 });
      const sel = '[data-action="arquivos"][data-id="' + pid + '"]';
      await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
      await page.evaluate((s) => document.querySelector(s).click(), sel);
      await page.waitForSelector('#ax-quadro[data-p="' + pid + '"]', { timeout: 10000 });
    };
    const linhaAx = (page) => page.evaluate(() => { const e = document.getElementById('ax-med'); return e ? e.textContent : null; });
    const seloCartao = (page, pid) => page.evaluate((p) => { const b = document.querySelector('[data-action="medicao"][data-id="' + p + '"]'); if (!b) return null; const s = b.nextElementSibling; return { botao: b.textContent.trim(), selo: s && s.classList.contains('badge') ? s.textContent.trim() : null }; }, pid);
    const cartaoDo = async (page, pid) => { await page.click('#tab-projetos', { timeout: 15000 }); await page.waitForSelector('[data-action="medicao"][data-id="' + pid + '"]', { timeout: 15000 }); return seloCartao(page, pid); };
    const confereBeto = async (cid, ressalvas) => { const d = await A.doc(cid, (x) => !!x.i_altu0001); return A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: d ? d.v : 0, ressalvas: ressalvas || [] }, { cookie: A.M.cookieBeto }); };

    // Q8 (E5b): quadro com as frases; a linha muda quando Beto confere, sem fechar o quadro; Abrir ficha abre
    await A.bloco('Q8 quadro do Axiordos: frases da medição, linha muda quando Beto confere, Abrir ficha abre', async () => {
      const pid = A.PROJETOS[0];
      const cozinha = await A.semeiaComodo('Cozinha Q8', pid, { acabamento: { paredes: 'falta' } }, quatroParedes);
      const sala = await A.semeiaComodo('Sala Q8', pid, {}, quatroParedes);
      const ana = await A.aparelho(A.USUARIO);
      await abreQuadro(ana.page, pid);
      const frase = (t) => A.espera(async () => ((await linhaAx(ana.page)) || '').indexOf(t) >= 0, 15000);
      const f1 = await frase('Medição: 2 cômodos, 2 não conferidos');
      const cartaoAntes = await seloCartao(ana.page, pid);
      const c1 = await confereBeto(sala, []);
      const f2 = await frase('Medição: 2 cômodos, 1 não conferido');
      const c2 = await confereBeto(cozinha, [{ conta: 'paredes_acabadas', texto: 'Ressalva Q8' }]);
      const f3 = await frase('Medição: 2 cômodos, 1 com ressalva');
      const aberto = await ana.page.evaluate(() => !!document.getElementById('ax-quadro'));
      await ana.page.click('#ax-med [data-action="med-vista"]', { timeout: 10000 });
      const abriu = await A.espera(async () => ana.page.evaluate(() => !!document.getElementById('med-vista')), 15000);
      const nomeNaVista = await ana.page.evaluate(() => { const v = document.getElementById('med-vista'); return !!v && v.textContent.indexOf('Cozinha Q8') >= 0; });
      A.ok('Q8 quadro: frases, linha muda com a conferência de Beto sem fechar o quadro, Abrir ficha abre', f1 && !!cartaoAntes && cartaoAntes.selo === '2 não conferidos' && c1.s === 200 && f2 && c2.s === 200 && f3 && aberto && abriu && nomeNaVista, JSON.stringify({ f1, cartaoAntes, c1: c1.s, f2, c2: c2.s, f3, aberto, abriu, nomeNaVista }));
    });

    // Q9 (E5b): selo no cartão: "com ressalva" e "conferida"
    await A.bloco('Q9 cartão do projeto: "com ressalva" e "conferida" conforme a conferência', async () => {
      const ana = await A.aparelho(A.USUARIO);
      const pid1 = A.PROJETOS[1];
      const cz = await A.semeiaComodo('Cozinha Q9', pid1, {}, quatroParedes);
      const sl = await A.semeiaComodo('Sala Q9', pid1, {}, quatroParedes);
      const k1 = await confereBeto(cz, []);
      const k2 = await confereBeto(sl, []);
      await cartaoDo(ana.page, pid1);
      const conferida = await A.espera(async () => ((await seloCartao(ana.page, pid1)) || {}).selo === 'conferida', 15000);
      const comRessalva = await A.espera(async () => ((await seloCartao(ana.page, A.PROJETOS[0])) || {}).selo === 'com ressalva', 15000);
      A.ok('Q9 cartão: "conferida" quando tudo confere, "com ressalva" quando há ressalva', k1.s === 200 && k2.s === 200 && conferida && comRessalva, JSON.stringify({ k1: k1.s, k2: k2.s, conferida, comRessalva, s1: await seloCartao(ana.page, pid1), s0: await seloCartao(ana.page, A.PROJETOS[0]) }));
    });

    // Q10 (E5b): projeto sem medição: cartão só com "Medição" e quadro sem linha
    await A.bloco('Q10 projeto sem medição: cartão só com "Medição" e quadro sem linha', async () => {
      const pid = A.PROJETOS[2];
      const ana = await A.aparelho(A.USUARIO);
      const cartao = await cartaoDo(ana.page, pid);
      await abreQuadro(ana.page, pid);
      const linha = await linhaAx(ana.page);
      A.ok('Q10 projeto sem medição: cartão "Medição" sem selo e quadro sem linha', !!cartao && cartao.botao === 'Medição' && cartao.selo === null && linha === '', JSON.stringify({ cartao, linha }));
    });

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
        const itens = ((await linhasDe(ana.page, nome)) || []).map((l) => l[0]).filter((v) => ['A', 'B', 'C', 'D'].indexOf(v) < 0);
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
      const l = ((await linhasDe(ana.page, 'Cozinha P3')) || []).find((x) => x[0] === 'Janela 1');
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
      await fotosNaoAbrem(ana.page); // as fotos dão 404 de verdade (B2); nada é trocado à mão
      await abreVista(ana.page, pid);
      const aviso = () => ana.page.evaluate(() => { const av = document.querySelector('#med-vista .med-foto-aviso'); return av ? av.textContent : null; });
      const legenda = (await textoDe(ana.page, 'Cozinha P14')) || '';
      const com404 = await A.espera(async () => (await aviso()) === 'Não consegui abrir.', 15000);
      await ana.ctx.setOffline(true);
      await ana.page.evaluate(() => window.dispatchEvent(new Event('kl-conexao'))); // a própria tela tenta de novo as fotos que falharam (medTentaFotos)
      const semRede = await A.espera(async () => (await aviso()) === 'Sem internet para mostrar.', 15000);
      await ana.ctx.setOffline(false);
      A.ok('P14 aviso com 404 e sem rede; a legenda "Parede B · Parede do fogão" continua', com404 && semRede && legenda.indexOf('Parede B · Parede do fogão') >= 0, JSON.stringify({ com404, semRede, legenda: legenda.slice(0, 120) }));
    });

    // P15 (B1, B4): quatro paredes mostram A a D mesmo sem medida; vão mínimo sem número é "—"; o croqui tem o esquema das letras
    await A.bloco('P15 ficha: quatro paredes de A a D, vão mínimo "—", esquema no croqui', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P15', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_e: { t: 'parede', rot: 'E', comp: 1200 } });
      await A.semeiaComodo('Outra P15', pid, { forma: 'outra' }, { i_parede_b: { t: 'parede', rot: 'B', obs: 'Tem tomada' } });
      await A.semeiaComodo('Croqui P15', pid, { paredes: 'croqui' }, { i_altu0001: { t: 'altura', comp: 2600 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const chegou = await A.espera(async () => (await textoDe(ana.page, 'Croqui P15')) !== null, 15000);
      const r = await ana.page.evaluate(() => {
        const sec = (n) => Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === n);
        const linhas = (n) => { const s = sec(n); return s ? Array.from(s.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.children).map((td) => td.textContent)).filter((l) => l.length === 6 && /^[A-H]$/.test(l[0])) : []; };
        const cz = linhas('Cozinha P15'), ou = linhas('Outra P15'), cr = sec('Croqui P15');
        return {
          letrasQuatro: cz.map((l) => l[0]).join(''), vaoA: cz[0] ? cz[0][4] : null, vaoB: cz[1] ? cz[1][4] : null, vaoE: cz[4] ? cz[4][4] : null,
          letrasOutra: ou.map((l) => l[0]).join(''), vaoOutra: ou[0] ? ou[0][4] : null, obsOutra: ou[0] ? ou[0][5] : null,
          esquemaCroqui: !!cr && !!cr.querySelector('.med-esq-svg'), textoCroqui: !!cr && cr.textContent.indexOf('As medidas das paredes deste cômodo estão no desenho do Axiordos') >= 0,
        };
      });
      A.ok('P15 quatro paredes A a D, vão mínimo "—" sem número, obs-só na outra forma, esquema no croqui', chegou && r.letrasQuatro === 'ABCDE' && r.vaoA === '3520' && r.vaoB === '—' && r.vaoE === '1200' && r.letrasOutra === 'B' && r.vaoOutra === '—' && r.obsOutra === 'Tem tomada' && r.esquemaCroqui && r.textoCroqui, JSON.stringify({ chegou, ...r }));
      // a folha impressa traz a mesma linha da parede E (correção E, item 8)
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME, { timeout: 15000 });
      const impP15 = await esperaImpressao(ana.page, 1, 25000);
      const regP15 = impP15 ? (await impressoes(ana.page))[0] : null;
      const folhaP15 = regP15 ? secao(regP15, 'Cozinha P15') : null;
      const lf = folhaP15 ? folhaP15.tr.filter((l) => l.length === 6 && /^[A-H]$/.test(l[0])) : [];
      A.ok('P15 na folha impressa: as paredes A a E, a E com vão 1200', !!impP15 && lf.map((l) => l[0]).join('') === 'ABCDE' && !!lf[4] && lf[4][4] === '1200', JSON.stringify({ impP15: !!impP15, letras: lf.map((l) => l[0]).join('') }));
    });

    // P16 (B2): a rolagem lateral de uma tabela e a foto de um cômodo sobrevivem quando outro cômodo muda
    await A.bloco('P16 ficha: outro cômodo mudar não refaz a rolagem nem as fotos de quem não mudou', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      const cozinha = await A.semeiaComodo('Cozinha P16', pid, {}, Object.assign({ i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda P16', parede: 'A' } }, A.itensTodos()));
      const sala = await A.semeiaComodo('Sala P16', pid, {}, { i_altu0001: { t: 'altura', comp: 2650 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await A.espera(async () => (await textoDe(ana.page, 'Sala P16')) !== null, 15000);
      const antes = await ana.page.evaluate((cid) => {
        const s = document.querySelector('#med-vista section[data-c="' + cid + '"]');
        const w = s && Array.from(s.querySelectorAll('.tbl-wrap')).find((x) => x.scrollWidth > x.clientWidth);
        if (!w) return { rolagem: false, img: false };
        w.scrollLeft = 40; window.__w16 = w; window.__img16 = document.querySelector('#med-vista img[data-med-foto]');
        return { rolagem: w.scrollLeft === 40, img: !!window.__img16 };
      }, cozinha);
      await A.escreveSemVer(sala, 'i_altu0001', { t: 'altura', comp: 2700 }, A.M.cookieBeto);
      const mudou = await A.espera(async () => ((await textoDe(ana.page, 'Sala P16')) || '').indexOf('2700') >= 0, 15000);
      const depois = await ana.page.evaluate(() => ({
        rolagem: !!window.__w16 && window.__w16.isConnected && window.__w16.scrollLeft === 40,
        mesmaImg: !!window.__img16 && window.__img16 === document.querySelector('#med-vista img[data-med-foto]'),
      }));
      A.ok('P16 rolagem lateral e foto de Cozinha P16 sobrevivem à mudança de Sala P16', antes.rolagem && antes.img && mudou && depois.rolagem && depois.mesmaImg, JSON.stringify({ antes, mudou, depois }));
    });

    // ----- E5a: impressão da ficha (contrato M5, E5a) -----
    await A.bloco('Q1 imprimir: uma chamada, com folha, selo, medidas, legendas e fotos carregadas', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q1', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q1 A', parede: 'A' }, i_foto0002: { t: 'foto', foto: fid, legenda: 'Legenda Q1 B', parede: 'B' } });
      await A.semeiaComodo('Sala Q1', pid, {}, { i_altu0001: { t: 'altura', comp: 2650 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      const chegou = await esperaImpressao(ana.page, 1, 20000);
      const r = await impressoes(ana.page);
      const cz = r.length ? secao(r[0], 'Cozinha Q1') : null;
      const sl = r.length ? secao(r[0], 'Sala Q1') : null;
      A.ok('Q1 imprimir: uma chamada, com folha, selo, medidas, legendas e fotos carregadas', chegou && r.length === 1 && r[0].folha && r[0].h1 === 'Ficha de medição' && !!cz && cz.selo === 'Não conferida' && cz.texto.indexOf('3520') >= 0 && cz.texto.indexOf('Legenda Q1 A') >= 0 && cz.texto.indexOf('Legenda Q1 B') >= 0 && cz.imgs === 2 && cz.imgsOk && !!sl && sl.texto.indexOf('2650') >= 0, JSON.stringify({ n: r.length, cz: cz && { selo: cz.selo, imgs: cz.imgs, imgsOk: cz.imgsOk }, sl: !!sl }));
      const botoesQ1 = await A.espera(async () => { const bs = await botoesMed(ana.page); return bs.length === 2 && bs.every((b) => !b.disabled && b.texto === (b.sem ? 'Imprimir sem fotos' : 'Imprimir')); }, 15000);
      A.ok('Q1 depois de imprimir: os dois botões ligados e com o texto normal', botoesQ1, JSON.stringify(await botoesMed(ana.page)));
    });

    await A.bloco('Q2 impressão: só a folha aparece no papel', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q2', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      await esperaImpressao(ana.page, 1, 20000);
      await ana.page.emulateMedia({ media: 'print' });
      const visiveis = await ana.page.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.id || e.tagName));
      await ana.page.emulateMedia({ media: 'screen' });
      A.ok('Q2 impressão: só a folha aparece (o resto da tela fica oculto)', JSON.stringify(visiveis) === '["folha-lista"]', JSON.stringify(visiveis));
    });

    // um projeto novo, só deste teste: os Projeto Teste 1 a 5 já têm cômodos de outros blocos no mesmo processo
    const novoProjeto = async (nome) => {
      const id = 'pj' + Math.random().toString(36).slice(2, 10);
      const r = await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id, data: { nome, clienteId: A.CLIENTE, status: 'orcamento' } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      if (r.s !== 200) throw new Error('projeto de teste recusado: ' + r.s);
      return id;
    };

    await A.bloco('Q3 foto que não abre: a folha sai com "Foto não abriu." e a legenda', async () => {
      const pid = await novoProjeto('Projeto Q3');
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q3', pid, {}, { i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q3', parede: 'B' } });
      const ana = await A.aparelho(A.USUARIO);
      await fotosNaoAbrem(ana.page);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      const chegou = await esperaImpressao(ana.page, 1, 25000);
      const r = await impressoes(ana.page);
      const cz = r.length ? secao(r[0], 'Cozinha Q3') : null;
      A.ok('Q3 foto que dá 404: a folha sai com "Foto não abriu." e a legenda', chegou && r.length === 1 && !!cz && cz.imgs === 0 && cz.texto.indexOf('Foto não abriu.') >= 0 && cz.texto.indexOf('Legenda Q3') >= 0, JSON.stringify({ n: r.length, cz: cz && { imgs: cz.imgs, texto: cz.texto.slice(0, 120) } }));
      const avisoQ3 = await A.espera(async () => ana.page.evaluate(() => { const x = document.getElementById('toast'); return !!x && x.textContent.indexOf('foto não abriu e saiu só com a legenda') >= 0; }), 5000);
      A.ok('Q3 aviso depois da impressão: "1 foto não abriu e saiu só com a legenda."', avisoQ3, '');
      // Q3 (correção E, item 7): fecha o aviso e dispara afterprint (o cenário não tem previsto fechado); o aviso não volta
      await ana.page.evaluate(() => { const x = document.getElementById('toast'); if (x) x.textContent = ''; });
      await ana.page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      await A.sleep(2500);
      const voltouQ3 = await ana.page.evaluate(() => { const x = document.getElementById('toast'); return !!x && x.textContent.indexOf('foto não abriu') >= 0; });
      A.ok('Q3 depois de fechar o aviso e disparar afterprint: o aviso não volta', avisoQ3 && !voltouQ3, JSON.stringify({ avisoQ3, voltouQ3 }));
    });

    await A.bloco('Q4 fechar a janela durante a espera: não imprime e não deixa folha', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q4', pid, {}, { i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q4', parede: 'A' } });
      const ana = await A.aparelho(A.USUARIO);
      const solta = await fotosPresas(ana.page);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      await A.sleep(1500);
      const preso = await ana.page.evaluate(() => !!document.getElementById('folha-lista'));
      await ana.page.click('#modal [data-action="close-modal"]');
      await A.sleep(1000);
      const sobrou = await ana.page.evaluate(() => !!document.getElementById('folha-lista'));
      solta();
      await A.sleep(2500);
      const r = await impressoes(ana.page);
      A.ok('Q4 fechar durante a espera: não imprime e não deixa folha', preso && !sobrou && r.length === 0, JSON.stringify({ preso, sobrou, impressoes: r.length }));
    });

    await A.bloco('Q5 tema escuro: texto preto e fundo branco na folha', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q5', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_altu0001: { t: 'altura', comp: 2600 }, i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q5', parede: 'A' } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await ana.page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      await esperaImpressao(ana.page, 1, 20000);
      await ana.page.emulateMedia({ media: 'print' });
      const cores = await ana.page.evaluate(() => {
        const f = document.getElementById('folha-lista');
        if (!f) return null;
        const comTexto = Array.from(f.querySelectorAll('*')).filter((e) => Array.from(e.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim()));
        const t = f.querySelector('.med-esq-svg text');
        return { textos: comTexto.length, todasPretas: comTexto.every((e) => getComputedStyle(e).color === 'rgb(0, 0, 0)'), fundo: getComputedStyle(f).backgroundColor, svg: t ? getComputedStyle(t).fill : null };
      });
      await ana.page.emulateMedia({ media: 'screen' });
      A.ok('Q5 tema escuro: texto preto e fundo branco na folha', !!cores && cores.textos > 0 && cores.todasPretas && cores.fundo === 'rgb(255, 255, 255)' && (cores.svg === null || cores.svg === 'rgb(0, 0, 0)'), JSON.stringify(cores));
    });

    await A.bloco('Q6 clique duplo: uma impressão só', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q6', pid, {}, { i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q6', parede: 'A' } });
      const ana = await A.aparelho(A.USUARIO);
      await fotosDevagar(ana.page, 800);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.dblclick(BOTAO_IMPRIME);
      await esperaImpressao(ana.page, 1, 20000);
      await A.sleep(1500);
      const r = await impressoes(ana.page);
      A.ok('Q6 clique duplo: uma impressão só', r.length === 1, JSON.stringify({ n: r.length }));
    });

    await A.bloco('Q7 quarenta fotos: o PDF termina e o cômodo seguinte começa em outra página', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      const itens = {};
      for (let n = 1; n <= 40; n++) itens['i_foto' + String(n).padStart(4, '0')] = { t: 'foto', foto: fid, legenda: 'Legenda Q7 ' + n, parede: 'A' };
      await A.semeiaComodo('Cozinha Q7', pid, {}, itens);
      await A.semeiaComodo('Sala Q7', pid, {}, { i_altu0001: { t: 'altura', comp: 2650 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      await esperaImpressao(ana.page, 1, 60000);
      const r = await impressoes(ana.page);
      await ana.page.emulateMedia({ media: 'print' });
      const quebras = await ana.page.evaluate(() => {
        const d = {};
        Array.from(document.querySelectorAll('#folha-lista .med-ficha-c')).forEach((s) => { d[s.querySelector('h3').textContent] = getComputedStyle(s).breakBefore; });
        return d;
      });
      await ana.page.emulateMedia({ media: null });
      const pdf = await ana.page.pdf({ format: 'A4', printBackground: true });
      const paginas = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
      const cz = r.length ? secao(r[0], 'Cozinha Q7') : null;
      A.ok('Q7 quarenta fotos: o PDF termina e a Sala Q7 começa em outra página', r.length === 1 && !!cz && cz.imgs === 40 && ['page', 'always'].indexOf(quebras['Sala Q7']) >= 0 && paginas >= 3, JSON.stringify({ n: r.length, imgs: cz && cz.imgs, sala: quebras['Sala Q7'], paginas }));
    });

    await A.bloco('Q11 vinte fotos que chegam devagar: todas saem (espera conta da última que chegou)', async () => {
      const pid = A.projetoDaVez();
      const itens = {};
      for (let n = 1; n <= 20; n++) itens['i_foto' + String(n).padStart(4, '0')] = { t: 'foto', foto: await subeFotoDe(pngDiferente(n)), legenda: 'Legenda Q11 ' + n, parede: 'A' };
      await A.semeiaComodo('Cozinha Q11', pid, {}, itens);
      const ana = await A.aparelho(A.USUARIO);
      await fotosDevagar(ana.page, 500);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_IMPRIME);
      const chegou = await esperaImpressao(ana.page, 1, 60000);
      const r = await impressoes(ana.page);
      const cz = r.length ? secao(r[0], 'Cozinha Q11') : null;
      A.ok('Q11 vinte fotos devagar: todas saem na folha', chegou && r.length === 1 && !!cz && cz.imgs === 20 && cz.imgsOk && cz.texto.indexOf('Foto não abriu.') < 0, JSON.stringify({ n: r.length, imgs: cz && cz.imgs, ok: cz && cz.imgsOk }));
      const botoesQ11 = await A.espera(async () => { const bs = await botoesMed(ana.page); return bs.length === 2 && bs.every((b) => !b.disabled && b.texto === (b.sem ? 'Imprimir sem fotos' : 'Imprimir')); }, 15000);
      A.ok('Q11 depois de imprimir: os dois botões ligados e com o texto normal', botoesQ11, JSON.stringify(await botoesMed(ana.page)));
    });

    await A.bloco('Q12 imprimir sem fotos: sai na hora, sem imagem, com as legendas em lista', async () => {
      const pid = A.projetoDaVez();
      const fid = await subeFoto();
      await A.semeiaComodo('Cozinha Q12', pid, {}, { i_foto0001: { t: 'foto', foto: fid, legenda: 'Legenda Q12 A', parede: 'A' }, i_foto0002: { t: 'foto', foto: fid, legenda: 'Legenda Q12 B', parede: 'C' } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await registraImpressao(ana.page);
      await ana.page.click(BOTAO_SEM);
      const chegou = await esperaImpressao(ana.page, 1, 2000);
      const r = await impressoes(ana.page);
      const cz = r.length ? secao(r[0], 'Cozinha Q12') : null;
      A.ok('Q12 imprimir sem fotos: sai na hora, sem imagem, com as legendas em lista', chegou && r.length === 1 && !!cz && cz.imgs === 0 && r[0].temLink === 0 && cz.lis.indexOf('Parede A · Legenda Q12 A') >= 0 && cz.lis.indexOf('Parede C · Legenda Q12 B') >= 0, JSON.stringify({ n: r.length, imgs: cz && cz.imgs, lis: cz && cz.lis }));
    });

    // ----- F7: desenho de cada parede na ficha completa e na impressão, e a coluna Tubulação (contrato F7) -----
    // paredes A a D; janela e ponto com caminho na A; pilar na C; ponto sem parede; nada em B e D
    const itensF7 = () => ({
      i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
      i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2610 },
      i_altu0001: { t: 'altura', comp: 2600 },
      i_janel001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 },
      i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:500>direita:800>cima' },
      i_pilar001: { t: 'obstaculo', desc: 'Pilar', parede: 'C', dist: 100, largura: 300, alturaPiso: 0, altura: 2600, sai: 100 },
      i_pont0002: { t: 'ponto', tipo: 'tomada', dist: 1000, altura: 1000, cano: 'cima' },
    });
    // saídas do F7: F7_SAIDA ou a pasta temporária; o PDF e o texto dele (pdftotext, se a máquina tiver)
    const SAIDA_F7 = process.env.F7_SAIDA || require('os').tmpdir();
    const salvaPdf = (pdf, nome) => { const f = path.join(SAIDA_F7, nome); fs.writeFileSync(f, pdf); return f; };
    const textoDoPdf = (pdf, nome, pag) => { try { const a = pag ? ['-f', String(pag), '-l', String(pag)] : []; return require('child_process').execFileSync('pdftotext', a.concat([salvaPdf(pdf, nome), '-']), { encoding: 'utf8' }).replace(/\s+/g, ' '); } catch (e) { return null; } };
    const paginasDoPdf = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    // window.print substituído: registra e deixa a folha na tela (sem afterprint, ela fica para o page.pdf())
    const instalaImpressao = (page) => page.evaluate(() => { window.__imp = []; window.print = function () { window.__imp.push(!!document.getElementById('folha-lista')); }; });
    // células da coluna Tubulação da tabela de pontos do cômodo (quebra de linha vira "|")
    const celsTubulacao = () => (nome) => {
      const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c, #folha-lista .med-ficha-c')).find((s) => s.querySelector('h3') && s.querySelector('h3').textContent === nome);
      if (!sec) return null;
      const tab = Array.from(sec.querySelectorAll('table')).find((t) => Array.from(t.querySelectorAll('th')).some((th) => th.textContent === 'Tubulação'));
      if (!tab) return null;
      const idx = Array.from(tab.querySelectorAll('th')).findIndex((th) => th.textContent === 'Tubulação');
      return Array.from(tab.querySelectorAll('tbody tr')).map((tr) => tr.children[idx].innerHTML.replace(/<br>/g, '|'));
    };

    await A.bloco('Q20 ficha completa: um desenho por parede com item, antes da primeira tabela; faixa; coluna Tubulação; tocar não muda nada', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q20', pid, { acabamento: { paredes: 'falta' } }, itensF7());
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const info = await ana.page.evaluate((nome) => {
        const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((s) => s.querySelector('h3') && s.querySelector('h3').textContent === nome);
        if (!sec) return null;
        const blocos = Array.from(sec.querySelectorAll('.med-ficha-frente'));
        const h4f = Array.from(sec.querySelectorAll('h4')).find((h) => h.textContent === 'Paredes de frente');
        const primeiraTab = sec.querySelector('table');
        const ids = Array.from(document.querySelectorAll('[id]')).map((e) => e.id);
        return {
          letras: blocos.map((b) => b.querySelector('.med-ficha-frente-t b').textContent),
          antes: !!h4f && !!primeiraTab && !!(h4f.compareDocumentPosition(primeiraTab) & Node.DOCUMENT_POSITION_FOLLOWING),
          vertices: blocos.map((b) => Array.from(b.querySelectorAll('polyline.med-f-cano')).map((p) => p.getAttribute('points').trim().split(/\s+/).length)),
          faixa: blocos.map((b) => b.textContent.indexOf('Faixa tracejada') >= 0),
          semId: blocos.length === 2 && blocos.every((b) => { const s = b.querySelector('svg'); return !!s && !s.hasAttribute('id') && !s.hasAttribute('data-action') && !s.querySelector('[data-frente-item]') && s.classList.contains('med-frente-parado'); }),
          repetidos: ids.length - new Set(ids).size,
          siglas: blocos.map((b) => Array.from(b.querySelectorAll('text.med-f-sigla')).map((t) => t.textContent).sort()),
        };
      }, 'Cozinha Q20');
      A.ok('Q20 ficha completa: desenho só das paredes A e C, antes da primeira tabela; a legenda da faixa só no desenho da A', !!info && info.letras.join(', ') === 'Parede A, Parede C' && info.antes && info.faixa.join() === 'true,false', JSON.stringify(info));
      A.ok('Q20 ficha completa: a faixa da A tem 4 vértices; o desenho da C não tem faixa', !!info && info.vertices.join('|') === '4|', JSON.stringify(info && info.vertices));
      A.ok('Q20 ficha completa: sem id repetido e sem id de desenho de tela (#med-frente-svg), nem botão no desenho', !!info && info.repetidos === 0 && info.semId, JSON.stringify(info));
      A.ok('Q20 siglas do desenho com o número: AF1 e J1 na parede A, OB1 na C', !!info && JSON.stringify(info.siglas) === '[["AF1","J1"],["OB1"]]', JSON.stringify(info && info.siglas));
      const cels = await ana.page.evaluate(celsTubulacao(), 'Cozinha Q20').catch(() => null);
      A.ok('Q20 coluna Tubulação: o texto exato do ponto com duas curvas, e o ponto sem parede com só o caminho', !!cels && cels.indexOf('Sobe 500, vai 800 para a direita, sobe até o teto. Curvas: a 1600 do piso e a 1400 do canto esquerdo.') >= 0 && cels.indexOf('Sobe até o teto.') >= 0, JSON.stringify(cels));
      const antesToque = await ana.page.evaluate(() => document.getElementById('med-vista').innerHTML);
      await ana.page.click('#med-vista .med-ficha-frente svg', { timeout: 10000 });
      await pausa(600);
      const depoisToque = await ana.page.evaluate(() => document.getElementById('med-vista').innerHTML);
      A.ok('Q20 tocar no desenho da ficha completa não muda nada', antesToque === depoisToque, 'a ficha mudou ao tocar');
    });

    await A.bloco('Q21 coluna Tubulação: texto de cada caminho, curvas, duas linhas, sem cano, sem altura, fora da parede', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q21', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
        i_pont0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 700, altura: 1100, cano: 'cima:?>direita' },
        i_pont0003: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 800, altura: 1100, cano: 'cima:2000>direita' },
        i_pont0004: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 900, altura: 1100, cano: 'cima+baixo' },
        i_pont0005: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 1000, altura: 300 },
        i_pont0006: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 1100, cano: 'cima:500>direita' },
        i_pont0007: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 3600, altura: 1100, cano: 'cima:500>direita' },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const cels = await ana.page.evaluate(celsTubulacao(), 'Cozinha Q21').catch(() => null);
      const esperado = ['Sobe até o teto.', 'Sobe (medida?), vai para a direita até o canto direito.', 'Sobe 2000, vai para a direita até o canto direito. Confira: passa da parede.', 'Sobe até o teto.|Desce até o piso.', '—', 'Sobe 500, vai para a direita até o canto direito.', 'Sobe 500, vai para a direita até o canto direito. O ponto passa da parede: a tubulação não foi desenhada.'];
      const certo = !!cels && cels.length === esperado.length && esperado.slice().sort().every((t, i) => cels.slice().sort()[i] === t);
      A.ok('Q21 coluna Tubulação: texto exato de cada ponto (sem cano, sem altura e fora da parede inclusos)', certo, JSON.stringify(cels));
    });

    await A.bloco('Q22 impressão: a folha tem os desenhos e a coluna, com estilos de impressão, e gera PDF A4; sem fotos também', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q22', pid, { acabamento: { paredes: 'falta' } }, itensF7());
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await ana.page.emulateMedia({ media: 'print' });
      await ana.page.evaluate(() => {
        window.__imp22 = [];
        window.print = function () {
          const f = document.getElementById('folha-lista');
          const q = (s) => (f ? Array.from(f.querySelectorAll(s)) : []);
          const cs = (el, p) => (el ? getComputedStyle(el).getPropertyValue(p) : null);
          const cano = q('.med-ficha-frente .med-f-cano')[0];
          const parede = q('.med-ficha-frente .med-f-parede')[0];
          const bloco = q('.med-ficha-frente')[0];
          const svg = q('.med-ficha-frente svg')[0];
          const textos = q('.med-ficha-frente .med-f-cota, .med-ficha-frente .med-f-cano-txt, .med-ficha-frente .med-f-sigla');
          window.__imp22.push({
            folha: !!f,
            blocos: q('.med-ficha-frente').length,
            faixa: cano ? { stroke: cs(cano, 'stroke'), dash: cs(cano, 'stroke-dasharray') } : null,
            parede: cs(parede, 'fill'),
            textos: textos.map((t) => cs(t, 'fill')),
            quebra: cs(bloco, 'break-inside'),
            svgLargura: svg ? svg.getBoundingClientRect().width : null,
            cels: q('.med-ficha-c td').map((td) => td.innerHTML.replace(/<br>/g, '|')),
          });
        };
      });
      await ana.page.click(BOTAO_SEM, { timeout: 15000 });
      const chegou = await A.espera(async () => ((await ana.page.evaluate(() => window.__imp22.length)) >= 1), 20000);
      const r = await ana.page.evaluate(() => window.__imp22 || []);
      const b = r[0] || {};
      A.ok('Q22 impressão sem fotos: a folha tem os dois desenhos, com faixa preta e tracejada, parede branca e textos pretos', chegou && b.folha && b.blocos === 2 && !!b.faixa && b.faixa.stroke === 'rgb(0, 0, 0)' && b.faixa.dash !== 'none' && b.parede === 'rgb(255, 255, 255)' && b.textos.length > 0 && b.textos.every((x) => x === 'rgb(0, 0, 0)'), JSON.stringify(b));
      A.ok('Q22 impressão: cada bloco de desenho não quebra no meio (break-inside avoid) e a largura do desenho cabe em 120 mm', b.quebra === 'avoid' && b.svgLargura !== null && b.svgLargura <= 454, JSON.stringify({ quebra: b.quebra, largura: b.svgLargura }));
      A.ok('Q22 impressão: a coluna Tubulação da folha traz o texto do ponto com curvas', (b.cels || []).indexOf('Sobe 500, vai 800 para a direita, sobe até o teto. Curvas: a 1600 do piso e a 1400 do canto esquerdo.') >= 0, JSON.stringify(b.cels));
      const pdf = await ana.page.pdf({ format: 'A4', printBackground: true }).catch((e) => String(e));
      const pdfOk = Buffer.isBuffer(pdf) && pdf.slice(0, 4).toString() === '%PDF';
      A.ok('Q22 PDF A4 da ficha impressa gera sem erro', pdfOk, typeof pdf === 'string' ? pdf.slice(0, 200) : '');
      const txt22 = pdfOk ? textoDoPdf(pdf, 'f7-q22.pdf') : null;
      if (pdfOk && txt22 === null) console.log('NÃO EXECUTADO Q22 PDF texto: pdftotext ausente');
      else A.ok('Q22 PDF: o texto da página traz "Paredes de frente", as duas paredes e a coluna Tubulação', !!txt22 && txt22.indexOf('Paredes de frente') >= 0 && txt22.indexOf('Parede A, de quem olha de dentro') >= 0 && txt22.indexOf('Parede C, de quem olha de dentro') >= 0 && txt22.toLowerCase().indexOf('tubulação') >= 0 && txt22.indexOf('Sobe 500, vai 800 para a direita') >= 0, txt22 ? txt22.slice(0, 300) : 'sem texto');
    });

    await A.bloco('Q23 impressão: quatro paredes com item e 12 pontos; cada bloco inteiro dentro de uma página e nenhuma parede partida', async () => {
      const pid = A.projetoDaVez();
      const comp = { A: 3520, B: 2610, C: 3520, D: 2610 };
      const itens = Object.assign({ i_altu0001: { t: 'altura', comp: 2600 } });
      for (const l of 'ABCD') itens[l === 'A' ? 'i_parede_a' : 'i_parede_' + l.toLowerCase()] = { t: 'parede', rot: l, comp: comp[l] };
      for (const l of 'ABCD') itens['i_jan' + l.toLowerCase() + '0001'] = { t: 'vao', tipo: 'janela', parede: l, dist: 100, largura: 600, resto: comp[l] - 700, altura: 1000, peitoril: 900 };
      for (let i = 1; i <= 12; i++) {
        const l = 'ABCD'[(i - 1) % 4], k = Math.floor((i - 1) / 4);
        itens['i_pont' + String(i).padStart(4, '0')] = { t: 'ponto', tipo: 'agua_fria', parede: l, dist: 300 + 600 * k, altura: 800 + 100 * i, cano: 'cima:' + (200 + 10 * i) + '>direita:400>cima' };
      }
      await A.semeiaComodo('Cozinha Q23', pid, { acabamento: { paredes: 'falta' } }, itens);
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      await ana.page.setViewportSize({ width: 794, height: 1123 });
      await ana.page.emulateMedia({ media: 'print' });
      await instalaImpressao(ana.page);
      await ana.page.click(BOTAO_SEM, { timeout: 15000 });
      await A.espera(async () => ((await ana.page.evaluate(() => window.__imp.length)) >= 1), 20000);
      // só a seção deste cômodo: os outros cômodos do projeto (de outros testes) saem da folha medida e do PDF
      await ana.page.evaluate((nome) => { document.querySelectorAll('#folha-lista .med-ficha-c').forEach((s) => { const h = s.querySelector('h3'); if (!h || h.textContent !== nome) s.remove(); }); }, 'Cozinha Q23');
      const med = await ana.page.evaluate(() => {
        const f = document.getElementById('folha-lista');
        const bl = f ? Array.from(f.querySelectorAll('.med-ficha-frente')) : [];
        const tab = f ? Array.from(f.querySelectorAll('table')).find((t) => Array.from(t.querySelectorAll('th')).some((th) => th.textContent === 'Tubulação')) : null;
        const linhas = tab ? Array.from(tab.querySelectorAll('tbody tr')).map((tr) => ({ item: tr.children[0].textContent, parede: tr.children[1].textContent })) : [];
        const porLetra = bl.map((b) => { const L = b.querySelector('.med-ficha-frente-t b').textContent.replace('Parede ', ''); return { letra: L, siglas: Array.from(b.querySelectorAll('text.med-f-sigla')).map((t) => t.textContent).filter((x) => /^AF\d+$/.test(x)).sort(), esperadas: linhas.filter((r) => r.parede === L).map((r) => 'AF' + (r.item.match(/(\d+)$/) || [])[1]).sort() }; });
        return { n: bl.length, alturas: bl.map((b) => Math.round(b.getBoundingClientRect().height)), quebra: bl.map((b) => getComputedStyle(b).getPropertyValue('break-inside')), pontos: f ? f.querySelectorAll('.med-f-ponto').length : -1, porLetra: porLetra };
      });
      const pdf = await ana.page.pdf({ format: 'A4', printBackground: true });
      salvaPdf(pdf, 'f7-q23.pdf');
      const n = paginasDoPdf(pdf);
      // cada página: quantos títulos de bloco e quantas legendas da faixa; um bloco partido teria título e legenda em páginas diferentes
      const pag = [];
      for (let i = 1; i <= n; i++) { const t = textoDoPdf(pdf, 'f7-q23.pdf', i); pag.push(t === null ? null : [t.split('de quem olha de dentro.').length - 1, t.split('Faixa tracejada:').length - 1]); }
      const alinhado = pag.length > 0 && pag.every((x) => x !== null && x[0] === x[1]) && pag.reduce((a, x) => a + (x ? x[0] : 0), 0) === 4;
      A.ok('Q23 impressão: 4 blocos, 12 pontos, cada bloco com break-inside avoid e menos de uma página de altura (A4 a 96 dpi: 1123 px)', med.n === 4 && med.pontos === 12 && med.quebra.every((q) => q === 'avoid') && med.alturas.every((h) => h > 0 && h < 1000), JSON.stringify(med));
      if (pag.some((x) => x === null)) console.log('NÃO EXECUTADO Q23 PDF por página: pdftotext ausente');
      else A.ok('Q23 PDF: título e legenda de cada bloco na mesma página (' + n + ' páginas)', alinhado, JSON.stringify(pag));
      const todas = med.porLetra.reduce((a, x) => a.concat(x.siglas), []).sort();
      const doze = Array.from({ length: 12 }, (_, i) => 'AF' + (i + 1)).sort();
      A.ok('Q23 siglas: AF1 a AF12, e as de cada parede são as das linhas da tabela com a mesma letra', JSON.stringify(todas) === JSON.stringify(doze) && med.porLetra.every((x) => JSON.stringify(x.siglas) === JSON.stringify(x.esperadas)), JSON.stringify(med.porLetra));
    });

    await A.bloco('Q24 ficha completa aberta: outro aparelho grava outro cano e o desenho e a célula mudam sem fechar a ficha', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha Q24', pid, { acabamento: { paredes: 'falta' } }, itensF7());
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const antes = await ana.page.evaluate(() => { const s = document.querySelector('#med-vista .med-ficha-frente polyline.med-f-cano'); return s ? s.getAttribute('points') : null; });
      await A.escreveSemVer(cid, 'i_pont0001', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:500>direita:700>cima' }, A.M.cookieBeto);
      const trocou = 'Sobe 500, vai 700 para a direita, sobe até o teto. Curvas: a 1600 do piso e a 1300 do canto esquerdo.';
      const mudou = await A.espera(async () => { const c = await ana.page.evaluate(celsTubulacao(), 'Cozinha Q24'); return !!c && c.indexOf(trocou) >= 0; }, 15000);
      const depois = await ana.page.evaluate(() => { const s = document.querySelector('#med-vista .med-ficha-frente polyline.med-f-cano'); return s ? s.getAttribute('points') : null; });
      A.ok('Q24 a célula Tubulação e o desenho da faixa mudam sem fechar a ficha', mudou && !!antes && !!depois && antes !== depois, JSON.stringify({ antes, depois, mudou }));
    });

    await A.bloco('Q25 320 px: ficha completa sem rolagem lateral da janela; a tabela rola dentro do seu bloco', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q25', pid, { acabamento: { paredes: 'falta' } }, itensF7());
      const ana = await A.aparelho(A.USUARIO, { largura: 320 });
      await abreVista(ana.page, pid);
      const m = await ana.page.evaluate(() => {
        const de = document.documentElement, mod = document.querySelector('#modal .modal') || de;
        const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q25') || document.body;
        const svgs = Array.from(sec.querySelectorAll('.med-ficha-frente svg')).map((s) => s.getBoundingClientRect().width);
        const cont = Array.from(sec.querySelectorAll('.med-ficha-frente')).map((b) => b.getBoundingClientRect().width);
        return { janela: de.scrollWidth - de.clientWidth, caixa: mod.scrollWidth - mod.clientWidth, svgs: svgs, cont: cont, tabelas: Array.from(sec.querySelectorAll('.tbl-wrap')).filter((w) => w.scrollWidth > w.clientWidth).length };
      });
      A.ok('Q25 320 px: a janela e a caixa da ficha não têm rolagem lateral; os dois desenhos cabem no bloco', m.janela <= 0 && m.caixa <= 0 && m.svgs.length === 2 && m.svgs.every((w, i) => w <= m.cont[i] + 1), JSON.stringify(m));
      A.ok('Q25 320 px: a tabela de pontos rola dentro do próprio .tbl-wrap', m.tabelas >= 1, JSON.stringify(m));
    });

    // capturas do F7: só rodam com F7_SAIDA definida (a pasta onde gravar); ficha completa a 390 px, escala 2, e a folha impressa com a largura do A4
    await A.bloco('F7 capturas: ficha completa a 390 px (escala 2) e folha impressa na largura do A4', async () => {
      if (!process.env.F7_SAIDA) { console.log('F7 capturas: defina F7_SAIDA=pasta para gravar'); return; }
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha F7', pid, { acabamento: { paredes: 'falta' } }, itensF7());
      const ana = await A.aparelho(A.USUARIO, { largura: 390, escala: 2 });
      await abreVista(ana.page, pid);
      await ana.page.addStyleTag({ content: '#modal .modal{max-height:none!important;height:auto!important;overflow:visible!important}' });
      await ana.page.screenshot({ path: path.join(SAIDA_F7, 'f7-ficha.png'), fullPage: true });
      await ana.page.setViewportSize({ width: 794, height: 1123 });
      await ana.page.emulateMedia({ media: 'print' });
      await instalaImpressao(ana.page);
      await ana.page.evaluate(() => document.querySelector('#modal [data-action="med-imprimir"][data-sem="1"]').click());
      await A.espera(async () => ((await ana.page.evaluate(() => window.__imp.length)) >= 1), 20000);
      await ana.page.screenshot({ path: path.join(SAIDA_F7, 'f7-impressa.png'), fullPage: true });
      A.ok('F7 capturas gravadas', fs.existsSync(path.join(SAIDA_F7, 'f7-ficha.png')) && fs.existsSync(path.join(SAIDA_F7, 'f7-impressa.png')), SAIDA_F7);
    });

    await A.bloco('Q26 sem medida: "Sem medida:" traz os títulos da tabela; nenhum id interno na ficha nem na folha', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q26', pid, { acabamento: { paredes: 'falta' } }, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2610 },
        i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 },
        i_jan00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 },
        i_pont0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A' },
        i_jan00002: { t: 'vao', tipo: 'janela', parede: 'A' },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const info = await ana.page.evaluate(() => {
        const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q26');
        const sem = sec && sec.querySelector('.med-ficha-frente .med-frente-sem');
        return { sem: sem ? sem.textContent : null, id: /i_[a-z0-9]{8}/.test(document.getElementById('med-vista').textContent) };
      });
      const nomes = info.sem && info.sem.indexOf('Sem medida: ') === 0 ? info.sem.slice('Sem medida: '.length).split(', ').sort() : [];
      A.ok('Q26 ficha: "Sem medida:" traz Água fria 2 e Janela 2 (títulos da tabela), sem id interno', JSON.stringify(nomes) === JSON.stringify(['Água fria 2', 'Janela 2'].sort()) && !info.id, JSON.stringify(info));
      await instalaImpressao(ana.page);
      await ana.page.evaluate(() => document.querySelector('#modal [data-action="med-imprimir"][data-sem="1"]').click());
      await A.espera(async () => ((await ana.page.evaluate(() => window.__imp.length)) >= 1), 20000);
      const folha = await ana.page.evaluate(() => { const f = document.getElementById('folha-lista'); return f ? f.textContent : ''; });
      const achou = /Sem medida: (Água fria 2, Janela 2|Janela 2, Água fria 2)/.test(folha);
      A.ok('Q26 folha: o "Sem medida:" com os títulos e nenhum id interno', achou && !/i_[a-z0-9]{8}/.test(folha), JSON.stringify({ achou: achou, id: /i_[a-z0-9]{8}/.test(folha) }));
    });

    await A.bloco('Q27 "Sem faixa": só na parede com ponto sem faixa; a legenda da faixa vem uma vez; parede só com janela não ganha nada; o cômodo não mostra a frase no lugar do ponto sem cano', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q27', pid, { acabamento: { paredes: 'falta' } }, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2610 },
        i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' },
        i_pont0002: { t: 'ponto', tipo: 'tomada', parede: 'B', dist: 600, altura: 1100 },
        i_jan00001: { t: 'vao', tipo: 'janela', parede: 'C', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const frase = 'Sem faixa não quer dizer que está livre.';
      const info = await ana.page.evaluate((fr) => {
        const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q27');
        return Array.from(sec.querySelectorAll('.med-ficha-frente')).map((b) => ({ letra: b.querySelector('.med-ficha-frente-t b').textContent, frase: b.textContent.split(fr).length - 1, legenda: b.textContent.split('Faixa tracejada:').length - 1 }));
      }, frase);
      const certo = info.length === 3 && info[0].letra === 'Parede A' && info[0].frase === 1 && info[0].legenda === 1 && info[1].letra === 'Parede B' && info[1].frase === 1 && info[1].legenda === 0 && info[2].letra === 'Parede C' && info[2].frase === 0 && info[2].legenda === 0;
      A.ok('Q27 ficha: A (faixa) com a legenda uma vez; B (ponto sem faixa) com o aviso uma vez; C (só janela) sem nada', certo, JSON.stringify(info));
      const ana2 = await A.aparelho(A.USUARIO);
      await A.abreComodo(ana2.page, 'Cozinha Q27');
      await ana2.page.click('#med-frente .med-aba[data-letra="B"]', { timeout: 15000 });
      await pausa(400);
      const naCozinha = await ana2.page.evaluate((fr) => { const d = document.getElementById('med-frente-desenho'); return d ? d.textContent.indexOf(fr) : -2; }, frase);
      A.ok('Q27 cômodo: a parede B (ponto sem cano) não mostra a frase no desenho', naCozinha === -1, 'índice ' + naCozinha);
    });

    await A.bloco('Q28 lacunas da ficha e da folha: croqui, outra forma sem medida, sem altura, janela sem altura, curva medida e passa da parede', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q28a', pid, { paredes: 'croqui', acabamento: { paredes: 'falta' } }, {
        i_altu0001: { t: 'altura', comp: 2600 }, i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima' } });
      await A.semeiaComodo('Cozinha Q28b', pid, { forma: 'outra' }, {
        i_parede_f: { t: 'parede', rot: 'F' }, i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'F' } });
      await A.semeiaComodo('Cozinha Q28c', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100 } });
      await A.semeiaComodo('Cozinha Q28d', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_altu0001: { t: 'altura', comp: 2600 }, i_jan00001: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, peitoril: 1000 } });
      await A.semeiaComodo('Cozinha Q28e', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:?>direita' },
        i_pont0002: { t: 'ponto', tipo: 'agua_fria', parede: 'C', dist: 600, altura: 1100, cano: 'cima:2000>direita' } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const blocos = (nome) => ana.page.evaluate((n) => {
        const sec = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === n);
        return sec ? Array.from(sec.querySelectorAll('.med-ficha-frente')).map((b) => ({ letra: b.querySelector('.med-ficha-frente-t b').textContent, texto: b.textContent, svgTextos: Array.from(b.querySelectorAll('text')).map((t) => t.textContent), cotasRetas: Array.from(b.querySelectorAll('.med-f-cota')).filter((t) => !t.getAttribute('transform')).length })) : null;
      }, nome);
      const a = await blocos('Cozinha Q28a'), b = await blocos('Cozinha Q28b'), c = await blocos('Cozinha Q28c'), d = await blocos('Cozinha Q28d'), e = await blocos('Cozinha Q28e');
      A.ok('Q28a ficha (croqui): a frase do Axiordos e o desenho sem número de largura', !!a && a.length === 1 && a[0].texto.indexOf('As medidas desta parede estão no desenho do Axiordos') >= 0 && a[0].cotasRetas === 0, JSON.stringify(a));
      A.ok('Q28b ficha (outra forma): o bloco F aparece e não cita canto nem parede vizinha', !!b && b.length === 1 && b[0].letra === 'Parede F' && b[0].texto.indexOf('canto') < 0 && b[0].texto.indexOf('À esquerda') < 0, JSON.stringify(b));
      A.ok('Q28c ficha (sem altura): "Altura ainda não medida."', !!c && c[0].texto.indexOf('Altura ainda não medida.') >= 0, JSON.stringify(c));
      A.ok('Q28d ficha (janela sem altura): "Tracejado é medida que falta."', !!d && d[0].texto.indexOf('Tracejado é medida que falta.') >= 0, JSON.stringify(d));
      A.ok('Q28e ficha: "curva: medida?" no desenho da A e "passa da parede?" no da C', !!e && e[0].svgTextos.indexOf('curva: medida?') >= 0 && e[1].svgTextos.indexOf('passa da parede?') >= 0, JSON.stringify(e && e.map((x) => x.svgTextos)));
      await ana.page.emulateMedia({ media: 'print' });
      await instalaImpressao(ana.page);
      await ana.page.evaluate(() => document.querySelector('#modal [data-action="med-imprimir"]:not([data-sem="1"])').click());
      await A.espera(async () => ((await ana.page.evaluate(() => window.__imp.length)) >= 1), 20000);
      const impressa = await ana.page.evaluate(() => {
        const sec = Array.from(document.querySelectorAll('#folha-lista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q28e');
        const passa = sec ? sec.querySelector('.med-ficha-frente .med-f-cano.passa') : null;
        const fa = Array.from(document.querySelectorAll('#folha-lista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q28a');
        const b = Array.from(document.querySelectorAll('#folha-lista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha Q28b');
        return { opacidade: passa ? getComputedStyle(passa).getPropertyValue('opacity') : null, croqui: !!fa && fa.textContent.indexOf('As medidas desta parede estão no desenho do Axiordos') >= 0, outraSemCanto: !!b && !!b.querySelector('.med-ficha-frente') && b.querySelector('.med-ficha-frente').textContent.indexOf('canto') < 0 && b.querySelector('.med-ficha-frente').textContent.indexOf('À esquerda') < 0, passa: passa ? passa.getAttribute('class') : null };
      });
      A.ok('Q28 folha: a faixa .passa sai com opacidade .6, o croqui traz a frase e a outra forma não cita canto', impressa.opacidade === '0.6' && impressa.croqui && impressa.outraSemCanto, JSON.stringify(impressa));
    });

    await A.bloco('Q29 coluna Tubulação: caminho com três curvas por extenso; cano que não se lê', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha Q29', pid, {}, {
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: 'cima:100>direita:100>cima:100>direita' },
        i_pont0002: { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 900, altura: 1100, cano: 'cima:100' } });
      const cid = await A.semeiaComodo('Cozinha Q29b', pid, {}, { i_altu0001: { t: 'altura', comp: 2600 } });
      let ilegivel = 'gravado';
      try { await A.escreveSemVer(cid, 'i_pont0003', { t: 'ponto', tipo: 'agua_fria', parede: 'A', dist: 600, altura: 1100, cano: '?? ilegível' }, A.M.cookie); }
      catch (err) { ilegivel = 'recusado: ' + String(err.message).slice(0, 120); }
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const cels = await ana.page.evaluate(celsTubulacao(), 'Cozinha Q29').catch(() => null);
      const esperado = 'Sobe 100, vai 100 para a direita, sobe 100, vai para a direita até o canto direito. Curvas: a 1200 do piso, a 700 do canto esquerdo e a 1300 do piso.';
      A.ok('Q29 coluna: o caminho de três curvas por extenso, com "a 1200 do piso, a 700 do canto esquerdo e a 1300 do piso"', !!cels && cels.indexOf(esperado) >= 0, JSON.stringify(cels));
      // o servidor apaga o cano ilegível ao gravar (exceção ao 422, docs/MEDICAO.md): a célula da gravação sai "—"
      const celsB = await ana.page.evaluate(celsTubulacao(), 'Cozinha Q29b').catch(() => null);
      A.ok('Q29 gravação de cano ilegível: o servidor não guarda, a célula sai "—"', !!celsB && celsB.length === 1 && celsB[0] === '—', JSON.stringify({ celsB: celsB, gravacao: ilegivel }));
      // o texto que não se lê chega à célula só pela função da coluna (sem gravação): "não foi possível ler"
      // o ramo "não foi possível ler" não tem rota: o servidor não guarda cano ilegível e a função não é global na página; não conferido aqui (relatado)
      console.log('NÃO CONFERIDO Q29: ramo "não foi possível ler" sem rota de teste (cano ilegível não é guardado)');
    });

    // P8b (E5a): <b> sai como texto na ressalva e no motivo do desfazer; a ficha mostra as ressalvas
    await A.bloco('P8b <b> sai como texto na ressalva e no motivo do desfazer', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P8b', pid, { acabamento: { paredes: 'falta' } }, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 }, i_altu0001: { t: 'altura', comp: 2600 } });
      const d = await A.doc(cid, (x) => !!x.i_parede_a);
      const c = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: d ? d.v : 0, ressalvas: [{ conta: 'paredes_acabadas', texto: '<b>negrito</b> na ressalva' }] }, { cookie: A.M.cookie });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const txt = async () => (await textoDe(ana.page, 'Cozinha P8b')) || '';
      const ressalvaOk = await A.espera(async () => (await txt()).indexOf('<b>negrito</b> na ressalva') >= 0, 15000);
      const negritoRessalva = await ana.page.evaluate(() => Array.from(document.querySelectorAll('#med-vista b')).some((b) => b.textContent.indexOf('negrito') >= 0));
      const d2 = await A.doc(cid, (x) => x.estado === 'conferida');
      const des = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/desfazer', { chave: A.chaveOp(), id: cid, v: d2 ? d2.v : 0, motivo: '<b>motivo</b> neg' }, { cookie: A.M.cookie });
      const motivoOk = await A.espera(async () => (await txt()).indexOf('<b>motivo</b> neg') >= 0, 15000);
      const negritoMotivo = await ana.page.evaluate(() => Array.from(document.querySelectorAll('#med-vista b')).some((b) => b.textContent.indexOf('motivo') >= 0));
      A.ok('P8b <b> em ressalva e motivo do desfazer sai como texto', c.s === 200 && des.s === 200 && ressalvaOk && !negritoRessalva && motivoOk && !negritoMotivo, JSON.stringify({ conferir: c.s, desfazer: des.s, ressalvaOk, negritoRessalva, motivoOk, negritoMotivo }));
    });

    // P10b (E5a): selo "Conferida com ressalva" na ficha
    await A.bloco('P10b selo: Conferida com ressalva na ficha', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P10b', pid, { acabamento: { paredes: 'falta' } }, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 }, i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 }, i_altu0001: { t: 'altura', comp: 2600 } });
      const d = await A.doc(cid, (x) => !!x.i_parede_a);
      const c = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: d ? d.v : 0, ressalvas: [{ conta: 'paredes_acabadas', texto: 'Ressalva do P10b' }] }, { cookie: A.M.cookie });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const selo = () => ana.page.evaluate(() => { const s = Array.from(document.querySelectorAll('#med-vista .med-ficha-c')).find((x) => x.querySelector('h3') && x.querySelector('h3').textContent === 'Cozinha P10b'); const b = s && s.querySelector('.badge'); return b ? b.textContent.trim() : null; });
      const ok1 = await A.espera(async () => (await selo()) === 'Conferida com ressalva', 15000);
      A.ok('P10b selo: Conferida com ressalva na ficha', c.s === 200 && ok1, JSON.stringify({ conferir: c.s, selo: await selo() }));
    });

    // ----- E6: tolerância em Configurações (contrato M5, E6): T1 a T6 -----
    await A.bloco('T1 tolerância inválida (vazio, 0, 31, 2,5, -1 e abc): aviso e nenhum pedido', async () => {
      const p = (await A.aparelho(A.USUARIO)).page;
      await vaiConfig(p);
      const pedidos = escritas(p);
      let avisos = 0;
      for (const v of ['', '0', '31', '2,5', '-1', 'abc']) {
        await p.fill('#f-medtol', v);
        await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.textContent = ''; });
        await enviaTol(p);
        if (await A.espera(async () => ((await p.textContent('#toast')) || '').indexOf('A tolerância vai de 1 a 30 mm.') >= 0, 4000)) avisos++;
      }
      await pausa(800);
      A.ok('T1 seis valores inválidos: seis avisos e nenhum pedido ao servidor', avisos === 6 && pedidos.length === 0, JSON.stringify({ avisos, pedidos: pedidos.length }));
    });

    await A.bloco('T2 tolerância 10 vai como número e, recarregando, a tela mostra 10', async () => {
      const p = (await A.aparelho(A.USUARIO)).page;
      await vaiConfig(p);
      const pedidos = escritas(p);
      await p.fill('#f-medtol', '10');
      await enviaTol(p);
      const numero = await A.espera(async () => pedidos.some((c) => /"medicaoTolerancia":10[,}]/.test(c)), 8000);
      const texto = pedidos.some((c) => /"medicaoTolerancia":"/.test(c));
      await p.reload({ waitUntil: 'load' });
      await vaiConfig(p);
      const mostra = await A.espera(async () => (await p.inputValue('#f-medtol')) === '10', 8000);
      A.ok('T2 10 gravado como número (não texto) e a tela mostra 10 depois de recarregar', numero && !texto && mostra, JSON.stringify({ numero, texto, mostra }));
      // salvar com Enter, e de novo o mesmo valor: nos dois o botão volta a Salvar tolerância, ligado (correção D1, item 6)
      const botaoTol = (q) => q.evaluate(() => { const b = document.querySelector('form[data-form="med-tol"] button[type="submit"]'); return b ? { texto: b.textContent.trim(), ligado: !b.disabled } : null; });
      const botaoVolta = async () => A.espera(async () => { const x = await botaoTol(p); return !!x && x.texto === 'Salvar tolerância' && x.ligado; }, 8000);
      await p.fill('#f-medtol', '11');
      await p.press('#f-medtol', 'Enter');
      const enterGrava = await A.espera(async () => pedidos.some((c) => /"medicaoTolerancia":11[,}]/.test(c)), 8000);
      const enterVolta = await botaoVolta();
      await p.fill('#f-medtol', '11');
      await enviaTol(p);
      const mesmoVolta = await botaoVolta();
      A.ok('T2 salvar com Enter e de novo o mesmo valor: o botão volta a Salvar tolerância, ligado', enterGrava && enterVolta && mesmoVolta, JSON.stringify({ enterGrava, enterVolta, mesmoVolta }));
      await cfgTol(5);
    });

    await A.bloco('T3 janela com 8 mm a mais: com 5 avisa e a conferência pede ressalva; com 10 não, na tela e na rota', async () => {
      const cid = await A.semeiaComodo('Cozinha T3', A.projetoDaVez(), {}, COZINHA_JANELA_8MM());
      const p = (await A.aparelho(A.USUARIO)).page;
      try {
        await cfgTol(5);
        await A.abreComodo(p, 'Cozinha T3');
        const com5 = await A.espera(async () => /soma dos trechos/.test(await A.contasTexto(p)), 8000);
        const r5 = await confere(cid, []);
        await cfgTol(10);
        const sem10 = await A.espera(async () => !/soma dos trechos/.test(await A.contasTexto(p)), 8000);
        const r10 = await confere(cid, []);
        A.ok('T3 com 5 avisa e a rota recusa sem ressalva; com 10 não avisa e a rota confere', com5 && r5.s !== 200 && sem10 && r10.s === 200, JSON.stringify({ com5, r5: r5.s, sem10, r10: r10.s }));
      } finally { await cfgTol(5); }
    });

    await A.bloco('T4 tolerância gravada como texto: a tela mostra 5', async () => {
      const p = (await A.aparelho(A.USUARIO)).page;
      await vaiConfig(p);
      await cfgTol(7);
      const sete = await A.espera(async () => (await p.inputValue('#f-medtol')) === '7', 8000);
      await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'config', id: 'geral', data: { medicaoTolerancia: 'abc' } }, { cookie: A.M.cookie, 'x-op': A.chaveOp() });
      const cinco = await A.espera(async () => (await p.inputValue('#f-medtol')) === '5', 8000);
      A.ok('T4 valor "abc" gravado: a tela mostra 5', sete && cinco, JSON.stringify({ sete, cinco }));
      await cfgTol(5);
    });

    await A.bloco('T5 gravar a tolerância não muda módulos nem mensagens', async () => {
      const p = (await A.aparelho(A.USUARIO)).page;
      await vaiConfig(p);
      const estado = () => p.evaluate(() => JSON.stringify([Array.from(document.querySelectorAll('[data-mod]')).map((i) => [i.dataset.mod, i.checked]), Array.from(document.querySelectorAll('#content textarea')).map((t) => t.value)]));
      const antes = await estado();
      const pedidos = escritas(p);
      await p.fill('#f-medtol', '12');
      await enviaTol(p);
      const gravou = await A.espera(async () => pedidos.some((c) => /"medicaoTolerancia":12[,}]/.test(c)), 8000);
      await pausa(800);
      const depois = await estado();
      A.ok('T5 gravar 12 não muda módulos nem mensagens', gravou && antes === depois, JSON.stringify({ gravou, iguais: antes === depois }));
      await cfgTol(5);
    });

    await A.bloco('T6 ficha conferida com 10 continua conferida depois de voltar para 5', async () => {
      const cid = await A.semeiaComodo('Cozinha T6', A.projetoDaVez(), {}, COZINHA_JANELA_8MM());
      const p = (await A.aparelho(A.USUARIO)).page;
      try {
        await cfgTol(10);
        const c = await confere(cid, []);
        await cfgTol(5);
        await A.abreComodo(p, 'Cozinha T6');
        const selo = await A.espera(async () => (await p.textContent('#med-conferir .badge')) === 'Conferida', 15000);
        A.ok('T6 conferida com 10 segue conferida com 5', c.s === 200 && selo, JSON.stringify({ conferir: c.s, selo }));
      } finally { await cfgTol(5); }
    });

    // Q8b (correção E, item 6): as frases "conferido" do quadro, com um cômodo e com dois (projeto novo, deste teste)
    await A.bloco('Q8b quadro do Axiordos: "1 cômodo, conferido" e depois "2 cômodos, conferidos"', async () => {
      const pid = await novoProjeto('Projeto Q8b');
      const cz = await A.semeiaComodo('Cozinha Q8b', pid, {}, quatroParedes);
      const ana = await A.aparelho(A.USUARIO);
      await abreQuadro(ana.page, pid);
      const frase = (t) => A.espera(async () => ((await linhaAx(ana.page)) || '').indexOf(t) >= 0, 15000);
      const f1 = await frase('Medição: 1 cômodo, 1 não conferido');
      const c1 = await confereBeto(cz, []);
      const f2 = await frase('Medição: 1 cômodo, conferido');
      const sa = await A.semeiaComodo('Sala Q8b', pid, {}, quatroParedes);
      const f3 = await frase('Medição: 2 cômodos, 1 não conferido');
      const c2 = await confereBeto(sa, []);
      const f4 = await frase('Medição: 2 cômodos, conferidos');
      A.ok('Q8b quadro: "1 cômodo, conferido" com um cômodo e "2 cômodos, conferidos" com dois', f1 && c1.s === 200 && f2 && f3 && c2.s === 200 && f4, JSON.stringify({ f1, c1: c1.s, f2, f3, c2: c2.s, f4 }));
    });

    // Q13 (correção E, item 5): ficha conferida; sem rede, uma medida muda; o cartão e o quadro dizem "não conferido"
    await A.bloco('Q13 ficha conferida, sem internet, medida muda: cartão e quadro dizem "1 não conferido"', async () => {
      const pid = await novoProjeto('Projeto Q13');
      const cid = await A.semeiaComodo('Cozinha Q13', pid, {}, quatroParedes);
      const c0 = await confereBeto(cid, []);
      const bAp = await A.aparelho(A.BETO), b = bAp.page;
      await A.abreComodo(b, 'Cozinha Q13');
      await bAp.ctx.setOffline(true);
      await b.fill(A.sel('i_parede_a', 'comp'), '3600');
      await b.press(A.sel('i_parede_a', 'comp'), 'Enter');
      await A.sleep(1000);
      await A.fechaFicha(b);
      const selo = await cartaoDo(b, pid);
      await abreQuadro(b, pid);
      const linha = await linhaAx(b);
      await bAp.ctx.setOffline(false);
      A.ok('Q13 ficha conferida, sem rede, medida muda: cartão "1 não conferido" e quadro "Medição: 1 cômodo, 1 não conferido"', c0.s === 200 && !!selo && selo.selo === '1 não conferido' && (linha || '').indexOf('Medição: 1 cômodo, 1 não conferido') >= 0, JSON.stringify({ c0: c0.s, selo, linha }));
    });

    // P17 (correção E, item 4; B2): um toque em curso segura a troca da seção; soltar aplica; sem soltar, aplica sozinha em até 10 s; botão direito não segura
    await A.bloco('P17 toque segura a troca da seção: segurar espera, soltar aplica; sem soltar aplica; botão direito não segura', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P17', pid, {}, { i_parede_a: { t: 'parede', rot: 'A', comp: 3520 } });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const inicial = await A.espera(async () => ((await textoDe(ana.page, 'Cozinha P17')) || '').indexOf('3520') >= 0, 15000);
      const textoP17 = async () => (await textoDe(ana.page, 'Cozinha P17')) || '';
      // a resposta de /api/changes que traz o valor, lida pela própria página (sem tempo fixo)
      const chegou = (valor) => new Promise((res) => {
        const h = async (r) => {
          if (r.url().indexOf('/api/changes') < 0) return;
          try { const t = await r.text(); if (t.indexOf(valor) >= 0) { ana.page.off('response', h); res(Date.now()); } } catch (e) { /* sem corpo: espera a próxima */ }
        };
        ana.page.on('response', h);
        setTimeout(() => { ana.page.off('response', h); res(null); }, 20000);
      });
      // (a) toque repetido a cada 1 s, dentro da página: a seção não troca enquanto o dedo está
      await ana.page.evaluate(() => { const v = document.getElementById('med-vista'); window.__pulso = setInterval(() => { if (v) v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); }, 1000); if (v) v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); });
      const recebeA = chegou('3610');
      await A.escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3610 }, A.M.cookieBeto);
      const recebidoA = await recebeA;
      await A.sleep(1000);
      const tA = await textoP17();
      const segurou = tA.indexOf('3520') >= 0 && tA.indexOf('3610') < 0;
      // (b) soltar: em até 2 s a seção mostra 3610
      await ana.page.evaluate(() => { clearInterval(window.__pulso); const v = document.getElementById('med-vista'); if (v) v.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })); });
      const aplicouB = await A.espera(async () => (await textoP17()).indexOf('3610') >= 0, 2000);
      // (c) um só pointerdown, sem soltar: a outra gravação aparece sozinha em até 10 s (o auto-soltar é de 4 s)
      await ana.page.evaluate(() => { const v = document.getElementById('med-vista'); if (v) v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); });
      await A.escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3620 }, A.M.cookieBeto);
      const aplicouC = await A.espera(async () => (await textoP17()).indexOf('3620') >= 0, 10000);
      // (d) botão direito não segura: com um pointerdown de button 2 e o dado chegando logo, 3630 aparece até 500 ms depois de chegar (o auto-soltar seria 4 s)
      await ana.page.evaluate(() => { const v = document.getElementById('med-vista'); if (v) v.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2 })); });
      const recebeD = chegou('3630');
      await A.escreveSemVer(cid, 'i_parede_a', { t: 'parede', rot: 'A', comp: 3630 }, A.M.cookieBeto);
      const tRecebeuD = await recebeD;
      const aplicouD = await A.espera(async () => (await textoP17()).indexOf('3630') >= 0, 10000);
      const tAplicouD = Date.now();
      await ana.page.evaluate(() => clearInterval(window.__pulso));
      A.ok('P17 (a) segurando, a seção fica em 3520 um segundo depois que o dado chega', inicial && recebidoA && segurou, JSON.stringify({ inicial, recebidoA, tA }));
      A.ok('P17 (b) soltar aplica: em até 2 s a seção mostra 3610', aplicouB, '');
      A.ok('P17 (c) um pointerdown sem soltar: 3620 aparece sozinho em até 10 s', aplicouC, '');
      A.ok('P17 (d) botão direito não segura: 3630 aparece até 500 ms depois de chegar', !!tRecebeuD && aplicouD && tAplicouD - tRecebeuD < 500, JSON.stringify({ tRecebeuD, tAplicouD, aplicouD }));
    });

    // P18 (correção D1, item 12): a seção que mudou mantém a rolagem lateral da sua tabela (390 px)
    await A.bloco('P18 390 px: a seção que mudou mantém a rolagem lateral da sua tabela', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P18', pid, {}, A.itensTodos());
      const ana = await A.aparelho(A.USUARIO, { largura: 390 });
      await abreVista(ana.page, pid);
      const pegaW = 'Array.from(document.querySelectorAll("#med-vista .med-ficha-c")).find((x) => x.querySelector("h3") && x.querySelector("h3").textContent === "Cozinha P18")';
      await ana.page.evaluate(new Function('return function(){var w=' + pegaW + '.querySelector(".tbl-wrap");if(w)w.scrollLeft=40}')());
      const sec = () => ana.page.evaluate(new Function('return function(){var s=' + pegaW + ';var w=s&&s.querySelector(".tbl-wrap");return w?{ol:w.scrollLeft,max:w.scrollWidth-w.clientWidth}:null}')());
      const antes = await sec();
      const d = await A.doc(cid, (x) => !!x.i_parede_a);
      const rev = d && d.i_parede_a ? d.i_parede_a.rev || 0 : 0;
      await A.pedido(A.M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { i_parede_a: { t: 'parede', rot: 'A', comp: 3610, revVista: rev } } }, { cookie: A.M.cookieBeto, 'x-op': A.chaveOp() });
      const chegou = await A.espera(async () => ((await textoDe(ana.page, 'Cozinha P18')) || '').indexOf('3610') >= 0, 20000);
      const depois = await sec();
      A.ok('P18 390 px: a seção que mudou mantém a rolagem lateral da sua tabela', chegou && !!antes && antes.max > 40 && !!depois && Math.abs(depois.ol - 40) <= 2, JSON.stringify({ chegou, antes, depois }));
    });

    // P19 (correção D1, item 12): ressalva de paredes por acabar sai com o nome da conta
    await A.bloco('P19 ressalva de paredes por acabar sai como "Ressalva (Paredes por acabar): ..."', async () => {
      const pid = A.projetoDaVez();
      const cid = await A.semeiaComodo('Cozinha P19', pid, { acabamento: { paredes: 'falta' } }, quatroParedes);
      const d = await A.doc(cid, (x) => !!x.i_parede_a);
      const c = await A.pedido(A.M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: d ? d.v : 0, ressalvas: [{ conta: 'paredes_acabadas', texto: 'Ressalva do P19' }] }, { cookie: A.M.cookie });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const com = await A.espera(async () => ((await textoDe(ana.page, 'Cozinha P19')) || '').indexOf('Ressalva (Paredes por acabar): Ressalva do P19') >= 0, 15000);
      A.ok('P19 ressalva de paredes por acabar sai como "Ressalva (Paredes por acabar): ..."', c.s === 200 && com, JSON.stringify({ conferir: c.s, com }));
    });

    // P20 (rodada G, item 3): em 390x844, a janela rolada até o fim deixa o botão de fechar livre; o botão de conexão, por cima, não o cobre
    const abreConferirP20 = async (page) => { for (let i = 0; i < 10; i++) { await page.click('#med-conferir [data-action="med-conferir"]', { timeout: 15000 }); if (await A.espera(async () => page.evaluate(() => !!document.querySelector('#modal #med-conf-form textarea[data-conta]')), 3000)) return true; await A.sleep(1500); } return false; };
    const fimDaJanela = (page, seletor) => page.evaluate((s) => {
      const m = document.querySelector('#modal .modal');
      if (!m) return { janela: false };
      m.scrollTop = m.scrollHeight;
      const b = document.querySelector('#modal ' + s);
      if (!b) return { janela: true, botao: false };
      const r = b.getBoundingClientRect();
      // o centro e os quatro cantos (8 px para dentro): o botão de conexão cobre um canto, não o centro
      const pontos = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 8, r.top + 8], [r.right - 8, r.top + 8], [r.left + 8, r.bottom - 8], [r.right - 8, r.bottom - 8]];
      const els = pontos.map((q) => document.elementFromPoint(q[0], q[1]));
      const outro = els.filter((e) => e !== b)[0];
      return { janela: true, botao: true, rola: m.scrollHeight > m.clientHeight, ao: !outro, cobre: outro ? String(outro.id || outro.className || outro.tagName) : null };
    }, seletor);
    await A.bloco('P20 390x844: ficha inteira e janela de conferir, rolada até o fim: o centro do botão de fechar é o próprio botão', async () => {
      const pid = A.projetoDaVez();
      await A.semeiaComodo('Cozinha P20', pid, {}, A.itensTodos());
      const ana = await A.aparelho(A.USUARIO, { largura: 390 });
      await abreVista(ana.page, pid);
      const ficha = await fimDaJanela(ana.page, '[data-action="close-modal"]');
      // tablet deitado: a ficha inteira (janela larga) também termina acima do botão de conexão
      const tablet = await A.aparelho(A.USUARIO, { largura: 1024 });
      await tablet.page.setViewportSize({ width: 1024, height: 768 });
      await abreVista(tablet.page, pid);
      const larga = await fimDaJanela(tablet.page, '[data-action="close-modal"]');
      A.ok('P20 1024x768: a ficha inteira rola até o fim e o Fechar inteiro fica livre', larga.janela && larga.botao && larga.rola && larga.ao, JSON.stringify(larga));
      const cid = await A.semeiaComodo('Cozinha P20b', pid, { acabamento: { paredes: 'falta' } }, quatroParedes);
      for (const id of ['i_parede_a', 'i_parede_b', 'i_parede_c', 'i_parede_d']) await A.escreveSemVer(cid, id, { comp: 3520 }, A.M.cookieBeto);
      const ana2 = await A.aparelho(A.USUARIO, { largura: 390 });
      await A.abreComodo(ana2.page, 'Cozinha P20b');
      const abriu = await abreConferirP20(ana2.page);
      const janela = await fimDaJanela(ana2.page, '[data-action="close-modal"]');
      // o último botão da linha (Conferir com ressalva) é o que o botão de conexão cobre sem o recuo de 64 px
      const ultimo = await fimDaJanela(ana2.page, 'button[type="submit"]');
      A.ok('P20 390x844: ficha e janela de conferir rolam até o fim; o centro do Fechar e do Cancelar, e o último botão da conferência, são eles mesmos', ficha.janela && ficha.botao && ficha.rola && ficha.ao && abriu && janela.botao && janela.rola && janela.ao && ultimo.botao && ultimo.rola && ultimo.ao, JSON.stringify({ ficha, abriu, janela, ultimo }));
    });

    // P13 (os textos da conferência na ficha do cômodo) fica com o teste-medicao-contas-tela, rodado no aceite da E4b
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
