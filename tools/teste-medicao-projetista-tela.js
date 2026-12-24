// Testes da ficha inteira, impressão, tolerância e conferência do projetista na tela (M5, rodadas E4 a E6). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23380 a 23419, repassador 23420 a 23459. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: node tools/teste-medicao-projetista-tela.js   (SO=P0 roda só esse bloco)
'use strict';
const A = require('./apoio-medicao-tela.js');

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
    // os casos da ficha inteira entram aqui, nas rodadas E4 a E6
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
