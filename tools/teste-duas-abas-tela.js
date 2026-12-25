// Duas abas no mesmo aparelho, em navegador de verdade (S2b, seção 8b do contrato-s2.md, Opus 25/12/2026).
// Usa o apoio tools/apoio-medicao-tela.js (sobe o servidor de verdade e um Chromium). Só dado inventado.
// Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: cd <raiz do repositório> && NODE_PATH=$(npm root -g) node tools/teste-duas-abas-tela.js   (SO=1,3 roda só esses casos; portas 23700 a 23779)
'use strict';
const A = require('./apoio-medicao-tela.js');
const { M } = A;

const PAREDE = 'i_parede_a';
const dialogos = [];
let aceitar = false;

// duas abas no mesmo contexto (mesmo navegador e mesmo armazenamento); a pergunta do navegador fica sob controle do teste
async function novaAba(ctx) {
  const page = await ctx.newPage();
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  page.on('dialog', (d) => { dialogos.push(d.message()); if (aceitar) d.accept(); else d.dismiss(); });
  return page;
}
// cada POST /api/op que o navegador tenta mandar (com a chave x-op), mesmo quando a rede está cortada
function contaEnvios(ctx, lista) {
  ctx.on('request', (r) => {
    if (r.method() === 'POST' && r.url().indexOf('/api/op') >= 0) lista.push({ x: r.headers()['x-op'] || '', corpo: r.postData() || '' });
  });
}
// chaves da loja 'kv' do IndexedDB 'klistocch' (o mesmo acesso que kvLer usa)
async function chavesKv(page) {
  return page.evaluate(() => new Promise((res) => {
    let semBanco = false;
    const r = indexedDB.open('klistocch');
    r.onupgradeneeded = function () { semBanco = true; r.transaction.abort(); };
    r.onerror = function () { res(semBanco ? [] : ['ERRO']); };
    r.onsuccess = function () {
      const db = r.result;
      if (!db.objectStoreNames.contains('kv')) { db.close(); res([]); return; }
      const tx = db.transaction('kv', 'readonly');
      const q = tx.objectStore('kv').getAllKeys();
      tx.oncomplete = function () { db.close(); res(q.result); };
      tx.onerror = function () { db.close(); res(['ERRO']); };
    };
  }));
}
// as filas 'fila:<aba>' que estão no disco agora
async function filasNoDisco(page) { return (await chavesKv(page)).filter((k) => String(k).indexOf('fila:') === 0); }
// envios que o servidor recebeu (repassador) para um cômodo com um valor no corpo
const recebidas = (cid, valor) => A.medOps(M.ctl).filter((o) => o.id === cid && JSON.stringify(o.data || {}).indexOf(String(valor)) >= 0).length;
// envios que o navegador tentou (inclui os que a rede derrubou), com quantos x-op distintos
function tentativas(lista, cid, valor) {
  const xs = lista.filter((e) => e.corpo.indexOf(cid) >= 0 && e.corpo.indexOf(String(valor)) >= 0).map((e) => e.x);
  return { total: xs.length, distintos: new Set(xs).size };
}

(async () => {
  if (!A.temPlaywright()) { await A.termina(true); return; }
  try {
    await A.sobeNuvem({ pserv: 23700 + Math.floor(Math.random() * 40), pproxy: 23740 + Math.floor(Math.random() * 40) });

    // 1: sem internet, A anota e B anota em outro cômodo; A fecha; B recarrega e mostra as duas; volta a internet: uma vez cada no servidor
    await A.bloco('1 sem internet: duas abas anotam, a outra recarrega e tudo sobe uma vez', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const pid = A.PROJETOS[0];
      const cozinha = await A.semeiaComodo('Cozinha S2b', pid, {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 3520 } });
      const sala = await A.semeiaComodo('Sala S2b', pid, {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 4100 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const envios = [];
      contaEnvios(ctx, envios);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);

      M.ctl.cortado = true; // sem internet nas duas abas
      await A.abreComodo(a, 'Cozinha S2b');
      await A.digita(a, A.sel(PAREDE, 'comp'), '3530');
      A.ok('1 pré: a medida de A foi para a fila no disco', await A.espera(async () => (await filasNoDisco(a)).length >= 1, 15000));
      await A.abreComodo(b, 'Sala S2b');
      await A.digita(b, A.sel(PAREDE, 'comp'), '4105');
      A.ok('1 pré: B tem a própria fila e a de A no disco', await A.espera(async () => (await filasNoDisco(b)).length >= 2, 15000), JSON.stringify(await filasNoDisco(b)));

      await a.close(); // A fecha
      await b.reload({ waitUntil: 'load' }); // B recarrega
      await A.aguardaTabs(b);
      await A.abreComodo(b, 'Cozinha S2b');
      A.ok('1 B mostra a medida de A (Cozinha 3530) sem internet', await A.esperaValor(b, A.sel(PAREDE, 'comp'), '3530'));
      await A.abreComodo(b, 'Sala S2b');
      A.ok('1 B mostra a própria medida (Sala 4105) sem internet', await A.esperaValor(b, A.sel(PAREDE, 'comp'), '4105'));

      const t0 = Date.now();
      M.ctl.cortado = false; // volta a internet
      const vazia = await A.espera(async () => (await filasNoDisco(b)).length === 0, 45000);
      A.ok('1 volta a internet: a fila da B esvazia', vazia, JSON.stringify(await filasNoDisco(b)));
      console.log('   1 tempo da volta a internet até a fila esvaziar: ' + Math.round((Date.now() - t0) / 1000) + ' s');

      const dC = await A.doc(cozinha, (d) => d[PAREDE] && d[PAREDE].comp === 3530, 20000);
      const dS = await A.doc(sala, (d) => d[PAREDE] && d[PAREDE].comp === 4105, 20000);
      A.ok('1 no servidor (API): Cozinha com 3530', !!dC, JSON.stringify(dC && dC[PAREDE]));
      A.ok('1 no servidor (API): Sala com 4105', !!dS, JSON.stringify(dS && dS[PAREDE]));
      const nC = recebidas(cozinha, 3530), nS = recebidas(sala, 4105);
      A.ok('1 uma vez cada: o servidor recebeu 1 envio de cada medida', nC === 1 && nS === 1, 'Cozinha ' + nC + ' envio(s), Sala ' + nS + ' envio(s)');
      console.log('   1 tentativas do navegador (inclui as que a rede derrubou): Cozinha ' + JSON.stringify(tentativas(envios, cozinha, 3530)) + ', Sala ' + JSON.stringify(tentativas(envios, sala, 4105)));
    });
    // 2: A anota e fecha; B, aberta e parada, adota a fila de A em até 45 s sem recarregar, e envia
    await A.bloco('2 B parada adota a fila de A fechada e envia, sem recarregar', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const quarto = await A.semeiaComodo('Quarto S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 2000 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const envios = [];
      contaEnvios(ctx, envios);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);
      await b.evaluate(() => { window.__viva = 1; });
      M.ctl.cortado = true;
      await A.abreComodo(a, 'Quarto S2b');
      await A.digita(a, A.sel(PAREDE, 'comp'), '2050');
      const filaA = await A.espera(async () => (await filasNoDisco(a)).length >= 1, 15000) ? (await filasNoDisco(a))[0] : null;
      A.ok('2 pré: a fila de A está no disco', !!filaA, JSON.stringify(await chavesKv(a)));
      await a.close();
      M.ctl.cortado = false; // a internet volta; a aba B adota no tick (no máximo a cada 30 s)
      const t0 = Date.now();
      const adotou = await A.espera(async () => !(await chavesKv(b)).includes(filaA), 45000);
      A.ok('2 B adota a fila de A em até 45 s, sem recarregar', adotou, JSON.stringify(await chavesKv(b)));
      console.log('   2 tempo até B adotar: ' + Math.round((Date.now() - t0) / 1000) + ' s');
      A.ok('2 B não recarregou (a marca continua)', (await b.evaluate(() => window.__viva)) === 1);
      const enviou = await A.espera(async () => (await filasNoDisco(b)).length === 0 && recebidas(quarto, 2050) === 1, 45000);
      A.ok('2 B envia: o servidor recebe a medida 2050 uma vez', enviou, 'envios recebidos ' + recebidas(quarto, 2050));
      A.ok('2 no servidor (API): Quarto com 2050', !!(await A.doc(quarto, (x) => x[PAREDE] && x[PAREDE].comp === 2050, 20000)));
      console.log('   2 tentativas do navegador: ' + JSON.stringify(tentativas(envios, quarto, 2050)));
    });

    // 3: A recarrega com B aberta e pendências nas duas: a de A aparece na hora; a de B continua dela
    await A.bloco('3 recarregar uma aba com a outra aberta: a pendência de cada uma continua nela', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const banheiro = await A.semeiaComodo('Banheiro S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 1000 } });
      const lavanderia = await A.semeiaComodo('Lavanderia S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 1200 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const envios = [];
      contaEnvios(ctx, envios);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);
      M.ctl.cortado = true;
      await A.abreComodo(a, 'Banheiro S2b');
      await A.digita(a, A.sel(PAREDE, 'comp'), '1111');
      await A.abreComodo(b, 'Lavanderia S2b');
      await A.digita(b, A.sel(PAREDE, 'comp'), '2222');
      A.ok('3 pré: as duas pendências estão no disco', await A.espera(async () => (await filasNoDisco(b)).length >= 2, 15000), JSON.stringify(await chavesKv(b)));
      const filasB = await filasNoDisco(b);
      await a.reload({ waitUntil: 'load' }); // A recarrega com B aberta
      const t0 = Date.now();
      await A.aguardaTabs(a);
      await A.abreComodo(a, 'Banheiro S2b');
      A.ok('3 A vê a própria pendência (1111) logo ao recarregar', await A.esperaValor(a, A.sel(PAREDE, 'comp'), '1111'));
      console.log('   3 tempo até A mostrar a própria pendência: ' + Math.round((Date.now() - t0) / 1000) + ' s');
      A.ok('3 B continua com a própria medida (2222), sem recarregar', (await b.evaluate((s) => { const e = document.querySelector(s); return e ? e.value : null; }, A.sel(PAREDE, 'comp'))) === '2222');
      const noDiscoDepois = await filasNoDisco(b);
      // a aba A recarregada adota a fila antiga dela (a chave antiga some); a de B tem de continuar, e só ela sobra da antiga
      A.ok('3 a fila de B continua no disco (a de A foi adotada pela aba nova)', filasB.filter((k) => noDiscoDepois.includes(k)).length === 1 && noDiscoDepois.length === 2, JSON.stringify({ antes: filasB, depois: noDiscoDepois }));
      M.ctl.cortado = false;
      const vazia = await A.espera(async () => (await filasNoDisco(b)).length === 0 && (await filasNoDisco(a)).length === 0, 45000);
      A.ok('3 volta a internet: as duas filas esvaziam', vazia, JSON.stringify(await chavesKv(b)));
      A.ok('3 no servidor (API): Banheiro com 1111, uma vez', !!(await A.doc(banheiro, (x) => x[PAREDE] && x[PAREDE].comp === 1111, 20000)) && recebidas(banheiro, 1111) === 1, 'envios ' + recebidas(banheiro, 1111));
      A.ok('3 no servidor (API): Lavanderia com 2222, uma vez', !!(await A.doc(lavanderia, (x) => x[PAREDE] && x[PAREDE].comp === 2222, 20000)) && recebidas(lavanderia, 2222) === 1, 'envios ' + recebidas(lavanderia, 2222));
    });

    // 5: mesmo campo nas duas abas, valores diferentes, sem internet; depois do envio, o servidor guarda o outro valor em antes
    await A.bloco('5 mesmo campo nas duas abas sem internet: depois do envio, o conflito aparece', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const cozinha5 = await A.semeiaComodo('Cozinha5 S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 3520 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);
      M.ctl.cortado = true;
      await A.abreComodo(a, 'Cozinha5 S2b');
      await A.digita(a, A.sel(PAREDE, 'comp'), '3300');
      await A.abreComodo(b, 'Cozinha5 S2b');
      await A.digita(b, A.sel(PAREDE, 'comp'), '3400');
      A.ok('5 pré: as duas medidas estão no disco', await A.espera(async () => (await filasNoDisco(b)).length >= 2, 15000), JSON.stringify(await chavesKv(b)));
      M.ctl.cortado = false;
      const vazia = await A.espera(async () => (await filasNoDisco(b)).length === 0, 45000);
      A.ok('5 volta a internet: as filas esvaziam', vazia, JSON.stringify(await chavesKv(b)));
      // o servidor guarda a medida que perdeu em antes: lista de {campo, valor, rev, ...}
      const conflito = (x) => !!x && !!x[PAREDE] && Array.isArray(x[PAREDE].antes) && x[PAREDE].antes.some((l) => l && l.campo === 'comp' && String(l.valor) === '3400') && String(x[PAREDE].comp) === '3300';
      const d5 = await A.doc(cozinha5, conflito, 8000);
      const itemFinal = (await A.lerDoc(M.PSERV, M.cookie, cozinha5)) || {};
      console.log('   5 item no servidor: ' + JSON.stringify(itemFinal[PAREDE]));
      console.log('   5 envios recebidos pelo servidor: 3300 x' + recebidas(cozinha5, 3300) + ', 3400 x' + recebidas(cozinha5, 3400));
      console.log('   5 respostas de /api/op: ' + M.ctl.rotas.filter((r) => r.indexOf('/api/op') >= 0).slice(-8).join(' | '));
      A.ok('5 no servidor: comp e antes são 3300 e 3400 (um do outro)', !!d5, JSON.stringify(itemFinal[PAREDE]));
      await A.abreComodo(b, 'Cozinha5 S2b');
      const txt = await b.evaluate(() => { const f = document.getElementById('ficha-med'); return f ? f.textContent : ''; });
      await A.espera(() => b.evaluate(() => document.querySelectorAll('#ficha-med .med-conflito').length > 0), 30000);
      const cartoes = await b.evaluate(() => document.querySelectorAll('#ficha-med .med-conflito').length);
      A.ok('5 na ficha: o cartão de conflito aparece (.med-conflito)', cartoes > 0, 'cartões ' + cartoes + ' | ' + txt.slice(0, 1500));
    });

    // 4: foto guardada sem internet em A, que fecha; B adota; volta a internet: a foto aparece na ficha e sobe uma vez
    await A.bloco('4 foto sem internet em A, que fecha: B adota e a foto sobe uma vez', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      await A.semeiaComodo('Foto S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 1500 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);
      M.ctl.cortado = true;
      await A.abreComodo(a, 'Foto S2b');
      await a.click('#ficha-med [data-action="med-foto-add"]');
      await a.setInputFiles('#med-add', [{ name: 'parede-s2b.png', mimeType: 'image/png', buffer: PNG }]);
      A.ok('4 pré: a foto de A foi para a fila no disco', await A.espera(async () => (await filasNoDisco(a)).length >= 1, 20000), JSON.stringify(await chavesKv(a)));
      await a.close();
      M.ctl.cortado = false;
      const fotos0 = M.ctl.rotas.filter((r) => r === 'POST /api/foto 200').length;
      const adotou = await A.espera(async () => (await filasNoDisco(b)).length === 0, 45000);
      A.ok('4 B adota e envia a fila (com a foto) em até 45 s', adotou, JSON.stringify(await chavesKv(b)));
      await A.abreComodo(b, 'Foto S2b');
      A.ok('4 a foto aparece na ficha de B', await A.espera(async () => (await b.evaluate(() => document.querySelectorAll('#ficha-med img[data-med-foto]').length)) >= 1, 20000));
      const subiu = M.ctl.rotas.filter((r) => r === 'POST /api/foto 200').length - fotos0;
      A.ok('4 no servidor: a foto subiu uma vez (POST /api/foto 200)', subiu === 1, 'subidas ' + subiu);
    });

    // 6: sair em A com pendência em B: a pergunta conta a de B; confirmado, não sobra fila nem estado com dados; B volta a entrar
    await A.bloco('6 sair em uma aba com pendência na outra: a pergunta conta, e a outra volta a entrar', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      const sairC = await A.semeiaComodo('Sair S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 900 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const a = await novaAba(ctx);
      const b = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      await b.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(b);
      M.ctl.cortado = true;
      await A.abreComodo(b, 'Sair S2b');
      await A.digita(b, A.sel(PAREDE, 'comp'), '915');
      A.ok('6 pré: a pendência de B está no disco', await A.espera(async () => (await filasNoDisco(b)).length >= 1, 15000));
      aceitar = true;
      // o sair sem rede só termina quando a rede volta (a tela repete o sair). Aqui a rede volta, mas o envio da B (/api/op) é derrubado:
      // a pendência de B segue no disco para a pergunta contar; o /api/sair passa
      M.ctl.cortado = false;
      M.ctl.segura = /\/api\/op/;
      await a.click('button[style*="z-index:90"]');
      await a.waitForSelector('#kl-sair', { timeout: 10000 });
      await a.click('#kl-sair');
      A.ok('6 a pergunta de sair conta a pendência de B', await A.espera(async () => dialogos.some((t) => /alteraç/.test(t)), 10000), JSON.stringify(dialogos));
      A.ok('6 A volta à tela de entrar', await A.espera(() => a.evaluate(() => !!document.getElementById('kl-u')), 30000));
      A.ok('6 B vai para a tela de entrar (recarregou no tick)', await A.espera(() => b.evaluate(() => !!document.getElementById('kl-u')), 45000));
      const kA = await chavesKv(a);
      A.ok('6 não sobra fila: no disco', !kA.some((k) => String(k).indexOf('fila:') === 0), JSON.stringify(kA));
      const kst = await A.kvLer(a).catch(() => null);
      A.ok('6 não sobra estado com fila dentro', !kst || !kst.estado || !(kst.estado.queue && kst.estado.queue.length), JSON.stringify(kst && kst.estado));
      const dS = await A.lerDoc(M.PSERV, M.cookie, sairC);
      A.ok('6 a pendência de B não chegou ao servidor (comp segue 900)', !!dS && !!dS[PAREDE] && dS[PAREDE].comp === 900 && recebidas(sairC, 915) === 0, JSON.stringify(dS && dS[PAREDE]));
    });

    // 7: medida com o campo em foco e a aba fechada direto (sem sair do campo): ao reabrir, a medida está lá
    await A.bloco('7 campo em foco e aba fechada direto: ao reabrir, a medida está lá', async () => {
      M.ctl.cortado = false; aceitar = false; dialogos.length = 0;
      M.ctl.segura = null; // o gancho do caso 6 não pode valer aqui
      const corredor = await A.semeiaComodo('Corredor S2b', A.PROJETOS[0], {}, { [PAREDE]: { t: 'parede', rot: 'A', comp: 800 } });
      const ctx = await M.browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      M.abertos.push(ctx);
      const a = await novaAba(ctx);
      await a.goto(M.url, { waitUntil: 'load' });
      await A.entra(a, A.USUARIO, A.SENHA);
      await A.aguardaTabs(a);
      M.ctl.cortado = true;
      await A.abreComodo(a, 'Corredor S2b');
      await a.fill(A.sel(PAREDE, 'comp'), '815'); // digita e não sai do campo
      A.ok('7 pré: o campo segue em foco com 815', (await A.focado(a)) === 'med-' + PAREDE + '-comp' && (await a.inputValue(A.sel(PAREDE, 'comp'))) === '815');
      await a.close({ runBeforeUnload: true }); // a aba fecha direto
      const c = await novaAba(ctx);
      await c.goto(M.url, { waitUntil: 'load' });
      await A.aguardaTabs(c);
      await A.abreComodo(c, 'Corredor S2b');
      A.ok('7 ao reabrir, a medida 815 está lá (sem internet)', await A.esperaValor(c, A.sel(PAREDE, 'comp'), '815'));
      M.ctl.cortado = false;
      A.ok('7 volta a internet: a fila esvazia', await A.espera(async () => (await filasNoDisco(c)).length === 0, 45000), JSON.stringify(await chavesKv(c)));
      A.ok('7 no servidor (API): Corredor com 815, uma vez', !!(await A.doc(corredor, (x) => x[PAREDE] && x[PAREDE].comp === 815, 20000)) && recebidas(corredor, 815) === 1, 'envios ' + recebidas(corredor, 815));
    });
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    M.ctl && (M.ctl.cortado = false);
    await A.termina(false);
  }
})();
