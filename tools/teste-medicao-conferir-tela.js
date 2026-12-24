// Testes da conferência e dos dois valores na tela (M5, rodadas E1 a E3). Apoio: tools/apoio-medicao-tela.js.
// Portas: servidor 23300 a 23339, repassador 23340 a 23379. Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0
// (o F0, dos ganchos do repassador, roda antes e não precisa dele).
// Uso: node tools/teste-medicao-conferir-tela.js   (SO=F1 roda só esse bloco)
'use strict';
const A = require('./apoio-medicao-tela.js');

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
    // os casos de conferência entram aqui, nas rodadas E1 a E3
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    await A.termina(false);
  }
})();
