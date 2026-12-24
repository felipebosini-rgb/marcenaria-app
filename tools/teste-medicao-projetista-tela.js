// Testes da ficha inteira, impressão, tolerância e conferência do projetista na tela (M5, rodadas E4 a E6). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23380 a 23419, repassador 23420 a 23459. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-projetista-tela.js   (SO=P0 roda só esse bloco)
'use strict';
const A = require('./apoio-medicao-tela.js');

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
      await A.semeiaComodo('Cozinha P4', pid, { paredes: 'croqui' }, {
        i_altu0001: { t: 'altura', comp: 2600 },
        i_pont0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 500, altura: 300 },
      });
      const ana = await A.aparelho(A.USUARIO);
      await abreVista(ana.page, pid);
      const txt = (await textoDe(ana.page, 'Cozinha P4')) || '';
      A.ok('P4 croqui: frase do desenho, sem Vão mínimo, com Tomada 1', txt.indexOf('As medidas das paredes deste cômodo estão no desenho do Axiordos.') >= 0 && txt.indexOf('Vão mínimo') < 0 && txt.indexOf('Tomada 1') >= 0, txt.slice(0, 200));
    });

    // P5 a P14 (fotos, "Abrir cômodo", legenda, celular, capturas, excluídos e teclado) ficam para a E4b e as seguintes
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
