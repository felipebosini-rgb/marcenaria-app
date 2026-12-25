// Avisos da medição fora da ficha (M6): a linha "A medição..." na caixa "Antes de iniciar a produção", o aviso no pedido
// de aprovação e o botão "Abrir a medição" no compromisso da agenda. Só avisa: nada é bloqueado.
// Usa o apoio tools/apoio-medicao-tela.js (sobe o servidor de verdade e um Chromium). Só dado inventado.
// Precisa do Playwright: sem ele, diz NÃO EXECUTADO e sai com 0.
// Uso: NODE_PATH=$(npm root -g) node tools/teste-medicao-avisos-tela.js   (SO=A1,A9 roda só esses casos; portas 23600 a 23679)
'use strict';
const crypto = require('crypto');
const http = require('http');
const A = require('./apoio-medicao-tela.js');
const { M } = A;
// cozinha com altura e diagonais (a conferência pede altura); sem diagonais o servidor põe a ressalva do esquadro
const ITENS_OK = Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 }, i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 } });
const ITENS_SEM_DIAG = Object.assign({}, A.COZINHA, { i_altu0001: { t: 'altura', comp: 2600 } });

const dialogos = [];
let aceitar = false;

// aparelho com a pergunta do navegador controlada: o teste decide se aceita (aceitar) e guarda o texto em dialogos
async function aparelhoDeTeste(usuario, op) {
  const r = await A.aparelho(usuario, op);
  r.page.removeAllListeners('dialog');
  r.page.on('dialog', (d) => { dialogos.push(d.message()); if (aceitar) d.accept(); else d.dismiss(); });
  return r;
}
// cada caso começa sem falha de rede simulada e sem pergunta aceita
function zera() { M.ctl.cortado = false; M.ctl.segura = null; aceitar = false; dialogos.length = 0; }

// POST de arquivo (bytes) ao servidor com a sessão do administrador
function binario(caminho, buf) {
  return new Promise((res, rej) => {
    const h = { host: A.DOM, origin: 'https://' + A.DOM, 'x-forwarded-proto': 'https', cookie: M.cookie, 'content-type': 'application/octet-stream', 'content-length': buf.length };
    const q = http.request({ host: '127.0.0.1', port: M.PSERV, method: 'POST', path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (d) => partes.push(d));
      rs.on('end', () => {
        let j = null; try { j = JSON.parse(Buffer.concat(partes).toString('utf8')); } catch (e) { j = null; }
        if (rs.statusCode !== 200 || !j) rej(new Error('arquivo de teste recusado: ' + rs.statusCode)); else res(j);
      });
    });
    q.on('error', rej); q.end(buf);
  });
}

// projeto novo do teste (id de 10 caracteres); extra: campos a mais
async function novoProjeto(nome, extra) {
  const pid = 'pm' + crypto.randomBytes(4).toString('hex');
  const r = await A.pedido(M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: pid, data: Object.assign({ nome, clienteId: A.CLIENTE, status: 'orcamento', valor: 1000 }, extra || {}) }, { cookie: M.cookie, 'x-op': A.chaveOp() });
  if (r.s !== 200) throw new Error('projeto de teste recusado: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 200));
  return pid;
}
// anexa um arquivo de imagem (bytes inventados) ao projeto, como a tela faz
async function anexa(pid, nome) {
  const arq = await binario('/api/arquivo?nome=' + encodeURIComponent(nome), crypto.randomBytes(300));
  const todos = await A.pedido(M.PSERV, 'GET', '/api/all', undefined, { cookie: M.cookie });
  const pr = ((todos.j && todos.j.cols && todos.j.cols.projetos) || {})[pid];
  const r = await A.pedido(M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'projetos', id: pid, data: Object.assign({}, pr, { arquivos: [arq] }) }, { cookie: M.cookie, 'x-op': A.chaveOp() });
  if (r.s !== 200) throw new Error('anexo de teste recusado: ' + r.s);
}
// conferência pela rota do servidor (a mesma que a tela usa), com a versão atual do cômodo
async function confere(cid, ressalvas) {
  const d = await A.lerDoc(M.PSERV, M.cookie, cid);
  const r = await A.pedido(M.PSERV, 'POST', '/api/medicao/conferir', { chave: A.chaveOp(), id: cid, v: d && d.v, ressalvas }, { cookie: M.cookie });
  if (r.s !== 200) throw new Error('conferência de teste recusada: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 200));
}
// cômodo com as medidas da cozinha do exemplo; conferir: 'sem' (conferido sem ressalva) ou 'ressalva' (com uma)
async function comodo(pid, nome, conferir) {
  const cid = await A.semeiaComodo(nome, pid, {}, conferir === 'ressalva' ? ITENS_SEM_DIAG : ITENS_OK);
  if (conferir) await confere(cid, []);
  return cid;
}
// cômodo com as paredes por acabar: a conta paredes_acabadas passa a exigir ressalva escrita (o servidor só guarda essa);
// quem chama confere com a ressalva em seguida
const comodoRessalva = (pid, nome) => A.semeiaComodo(nome, pid, { acabamento: { paredes: 'falta', piso: 'acabado' } }, ITENS_OK);
// compromisso de teste na agenda (data de hoje, no horário local)
async function compromisso(id, campos) {
  const d = new Date();
  const hoje = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const r = await A.pedido(M.PSERV, 'POST', '/api/op', { op: 'set', coll: 'compromissos', id, data: Object.assign({ titulo: 'Visita de teste ' + id, data: hoje, dias: 1, tipo: 'manual', clienteId: A.CLIENTE, criadoEm: hoje }, campos) }, { cookie: M.cookie, 'x-op': A.chaveOp() });
  if (r.s !== 200) throw new Error('compromisso de teste recusado: ' + r.s + ' ' + JSON.stringify(r.j).slice(0, 200));
  return id;
}

// as linhas da caixa "Antes de iniciar a produção" como id|texto (sem o botão); null se a caixa não existe
const linhasCaixa = (page) => page.evaluate(() => {
  const b = document.getElementById('avisos-produzir');
  if (!b) return null;
  return Array.from(b.querySelectorAll('[data-aviso]')).map((e) => e.dataset.aviso + '|' + Array.from(e.childNodes)
    .filter((n) => !(n.nodeType === 1 && n.tagName === 'BUTTON')).map((n) => n.textContent).join('').trim());
});
const linhaMed = (l) => (l || []).find((x) => x.indexOf('medicao|') === 0) || null;
const botaoMed = (page) => page.evaluate(() => !!document.querySelector('#avisos-produzir [data-aviso="medicao"] [data-action="aviso-medicao"]'));
// texto da ficha de medição do projeto aberta (lista os cômodos do projeto)
const fichaTxt = (page) => page.evaluate(() => { const e = document.querySelector('#ficha-med .med-ov'); return e ? e.textContent : ''; });
// quantas medições há na cópia guardada no aparelho (o aparelho guarda a lista de medições em kv/estado, em cache.medicoes); -1 se não deu para ler
const cacheMedicoes = (page) => page.evaluate(() => new Promise((ok) => {
  try {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(-1);
    r.onsuccess = () => {
      const db = r.result, q = db.transaction('kv').objectStore('kv').get('estado');
      q.onsuccess = () => { const e = q.result; const n = e && e.cache && e.cache.medicoes ? Object.keys(e.cache.medicoes).length : 0; db.close(); ok(n); };
      q.onerror = () => { db.close(); ok(-1); };
    };
  } catch (e) { ok(-1); }
}));
// quantos itens há na fila do aparelho (kv/estado, a mesma gravação que a tela faz); -1 se não deu para ler
const filaNoDisco = (page) => page.evaluate(() => new Promise((ok) => {
  // (S2) a fila de cada aba fica em fila:<aba>; a sobra de versão antiga fica em estado.queue: soma as duas
  try {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(-1);
    r.onsuccess = () => {
      const db = r.result, cur = db.transaction('kv').objectStore('kv').openCursor();
      let n = 0;
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) { db.close(); return ok(n); }
        const v = c.value || {};
        if (String(c.key).indexOf('fila:') === 0 || c.key === 'estado') n += Array.isArray(v.queue) ? v.queue.length : 0;
        c.continue();
      };
      cur.onerror = () => { db.close(); ok(-1); };
    };
  } catch (e) { ok(-1); }
}));
// tira a lista de medições da cópia guardada no aparelho (a página de teste em /api/ping, sem a tela)
const tiraCacheMedicoes = (page) => page.evaluate(() => new Promise((ok) => {
  try {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(false);
    r.onsuccess = () => {
      const db = r.result, t = db.transaction('kv', 'readwrite'), st = t.objectStore('kv'), q = st.get('estado');
      q.onsuccess = () => {
        const e = q.result;
        if (!e || !e.cache) { db.close(); return ok(false); }
        delete e.cache.medicoes;
        st.put(e, 'estado');
        t.oncomplete = () => { db.close(); ok(true); };
        t.onerror = () => { db.close(); ok(false); };
      };
    };
  } catch (e) { ok(false); }
}));
// abre o projeto pelo cartão e põe a etapa em produção, sem gravar: a caixa aparece em #w-avisos
async function abreFormProducao(page, pid) {
  await page.click('#tab-projetos', { timeout: 15000 });
  await page.click('[data-action="editar-projeto"][data-id="' + pid + '"]', { timeout: 15000 });
  await page.waitForSelector('#f-st', { timeout: 15000 });
  await page.selectOption('#f-st', 'producao');
  await A.espera(() => page.evaluate(() => !!document.querySelector('#w-avisos #avisos-produzir')), 8000);
}
// muda uma medida do cômodo pela API (como outro aparelho faria) e devolve a resposta
const altera = (cid, id, dados) => A.pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { [id]: Object.assign({ revVista: 0 }, dados) } }, { cookie: M.cookie, 'x-op': A.chaveOp() });
// marca o cômodo como excluído pela API
const excluiComodo = (cid) => A.pedido(M.PSERV, 'POST', '/api/op', { op: 'update', coll: 'medicoes', id: cid, data: { excluido: true } }, { cookie: M.cookie, 'x-op': A.chaveOp() });
const toastTxt = (page) => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : null; });
const fechaJanela = (page) => page.click('#modal [data-action="close-modal"]', { timeout: 8000 }).catch(() => {});
// selo do cartão do projeto: a badge logo depois do botão Medição (a mesma leitura de teste-medicao-projetista-tela.js)
const seloCartao = (page, pid) => page.evaluate((p) => { const b = document.querySelector('[data-action="medicao"][data-id="' + p + '"]'); if (!b) return null; const s = b.nextElementSibling; return s && s.classList.contains('badge') ? s.textContent.trim() : null; }, pid);

(async () => {
  try {
    if (!A.temPlaywright()) await A.termina(true);
    await A.sobeNuvem({ pserv: 23600 + Math.floor(Math.random() * 40), pproxy: 23640 + Math.floor(Math.random() * 40) });

    // A1: projeto sem medição: a caixa existe (com a aprovação), mas sem a linha da medição
    await A.bloco('A1 projeto sem medição: a caixa não tem a linha da medição', async () => {
      zera();
      const pid = await novoProjeto('Projeto A1');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = await linhasCaixa(page);
      A.ok('A1 caixa presente e sem linha data-aviso="medicao"', l !== null && !linhaMed(l), JSON.stringify(l));
      await fechaJanela(page);
    });

    // A2 a A5: as cinco situações da tabela (texto inteiro e botão)
    await A.bloco('A2 um cômodo não conferido: texto e botão', async () => {
      zera();
      const pid = await novoProjeto('Projeto A2');
      await comodo(pid, 'Cozinha A2');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A2 texto exato', l === 'medicao|A medição do cômodo ainda não foi conferida.', l);
      A.ok('A2 com o botão Abrir a medição', await botaoMed(page), '');
      await fechaJanela(page);
    });
    await A.bloco('A3 dois de três não conferidos: texto e botão', async () => {
      zera();
      const pid = await novoProjeto('Projeto A3');
      await comodo(pid, 'Cozinha A3a', 'sem');
      await comodo(pid, 'Cozinha A3b');
      await comodo(pid, 'Cozinha A3c');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A3 texto exato', l === 'medicao|2 de 3 cômodos ainda não tiveram a medição conferida.', l);
      A.ok('A3 com o botão', await botaoMed(page), '');
      await fechaJanela(page);
    });
    await A.bloco('A4 todos conferidos: linha com ✓ e sem botão', async () => {
      zera();
      const pid = await novoProjeto('Projeto A4');
      for (const n of ['Cozinha A4a', 'Cozinha A4b', 'Cozinha A4c']) await comodo(pid, n, 'sem');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A4 texto exato com ✓', l === 'medicao|✓ Medição conferida.', l);
      A.ok('A4 sem botão', !(await botaoMed(page)), '');
      await fechaJanela(page);
    });
    // A5: um conferido com ressalva: a ressalva sai escrita (cômodo e texto), com botão
    await A.bloco('A5 um conferido com ressalva: a ressalva aparece escrita, com botão', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5');
      const cid = await comodo(pid, 'Cozinha A5', 'ressalva');
      const d = await A.lerDoc(M.PSERV, M.cookie, cid);
      const t = String((((d && d.conferencia && d.conferencia.ressalvas) || [])[0] || {}).texto || '').trim();
      const pt = /[.!?…]$/.test(t) ? t : t + '.';
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5 texto exato com a ressalva escrita', l === 'medicao|Medição conferida, com ressalva em 1 cômodo. Cozinha A5: ' + pt, l);
      A.ok('A5 com o botão', await botaoMed(page), '');
      await fechaJanela(page);
    });
    // A5b a A5e: as ressalvas escritas (uma por cômodo; o servidor guarda só a conta paredes_acabadas, que exige ressalva)
    await A.bloco('A5b duas ressalvas em dois cômodos: as duas peças, por nome do cômodo', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5b');
      const c1 = await comodoRessalva(pid, 'Cozinha A5b');
      await confere(c1, [{ conta: 'paredes_acabadas', texto: 'Falta o azulejo da parede A' }]);
      const c2 = await comodoRessalva(pid, 'Quarto A5b');
      await confere(c2, [{ conta: 'paredes_acabadas', texto: 'Piso com desnível.' }]);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5b texto exato', l === 'medicao|Medição conferida, com ressalva em 2 cômodos. Cozinha A5b: Falta o azulejo da parede A. Quarto A5b: Piso com desnível.', l);
      await fechaJanela(page);
    });
    await A.bloco('A5c quatro ressalvas em quatro cômodos: três peças e "E mais 1."', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5c');
      const ressalvas = [['Banheiro A5c', 'Falta o azulejo da parede A'], ['Cozinha A5c', 'Falta o rodapé da parede B'], ['Quarto A5c', 'Falta a massa da parede C'], ['Sala A5c', 'Falta a pintura da parede D']];
      for (const [nome, texto] of ressalvas) {
        const c = await comodoRessalva(pid, nome);
        await confere(c, [{ conta: 'paredes_acabadas', texto }]);
      }
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5c texto exato com E mais 1.', l === 'medicao|Medição conferida, com ressalva em 4 cômodos. Banheiro A5c: Falta o azulejo da parede A. Cozinha A5c: Falta o rodapé da parede B. Quarto A5c: Falta a massa da parede C. E mais 1.', l);
      await fechaJanela(page);
    });
    await A.bloco('A5d mistura: um não conferido, um com ressalva e um conferido: "1 de 3" e a ressalva', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5d');
      const c1 = await comodoRessalva(pid, 'Cozinha A5d');
      await confere(c1, [{ conta: 'paredes_acabadas', texto: 'Falta o azulejo da parede A' }]);
      await comodo(pid, 'Quarto A5d');
      await comodo(pid, 'Sala A5d', 'sem');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5d texto exato', l === 'medicao|1 de 3 cômodos ainda não teve a medição conferida. Com ressalva em 1 cômodo. Cozinha A5d: Falta o azulejo da parede A.', l);
      await fechaJanela(page);
    });
    await A.bloco('A5e texto longo (154 letras): cortado em 120 caracteres com …', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5e');
      const c = await comodoRessalva(pid, 'Cozinha A5e');
      const longo = 'palavra '.repeat(22).trim();
      await confere(c, [{ conta: 'paredes_acabadas', texto: longo }]);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5e texto cortado em 120 com … e sem ponto final', l === 'medicao|Medição conferida, com ressalva em 1 cômodo. Cozinha A5e: ' + longo.slice(0, 119) + '…', l);
      await fechaJanela(page);
    });

    // A5f: ressalva longa com emoji: o corte é por caractere (não parte o emoji) e termina em …
    await A.bloco('A5f ressalva com emoji no corte de 120: 118 letras, o emoji e …, sem meio caractere', async () => {
      zera();
      const pid = await novoProjeto('Projeto A5f');
      const c = await comodoRessalva(pid, 'Cozinha A5f');
      const texto = 'a'.repeat(118) + '😀' + 'b'.repeat(20);
      await confere(c, [{ conta: 'paredes_acabadas', texto }]);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A5f corta em 118 letras, o emoji e …', l === 'medicao|Medição conferida, com ressalva em 1 cômodo. Cozinha A5f: ' + 'a'.repeat(118) + '😀…', l);
      A.ok('A5f sem meio caractere nem \uFFFD', !!l && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(l) && l.indexOf('\uFFFD') < 0, l);
      await fechaJanela(page);
    });

    // A6: uma caixa só, com custo, aprovação e medição nesta ordem (sem pedido fechado, a linha da aprovação diz "Não há aprovação do cliente registrada.")
    await A.bloco('A6 uma caixa só: custo, aprovação e medição, nesta ordem', async () => {
      zera();
      const pid = await novoProjeto('Projeto A6');
      await comodo(pid, 'Cozinha A6');
      await anexa(pid, 'sala-a6.png');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      if (await page.$('input[name="aceite-arq"]')) await page.check('input[name="aceite-arq"]');
      if (await page.$('#aceite-sem-desenho')) await page.check('#aceite-sem-desenho');
      await fechaJanela(page);
      await page.reload();
      await A.aguardaTabs(page);
      await abreFormProducao(page, pid);
      const l = await linhasCaixa(page);
      const ids = (l || []).map((x) => x.split('|')[0]);
      const caixas = await page.evaluate(() => document.querySelectorAll('#avisos-produzir').length);
      A.ok('A6 uma caixa só', caixas === 1, caixas);
      A.ok('A6 ordem custo, aprovação, medição', ids.length >= 3 && ids[0] === 'custo' && ids[1].indexOf('aceite') === 0 && ids[ids.length - 1] === 'medicao', JSON.stringify(l));
      await fechaJanela(page);
    });

    // A7: os três caminhos para "produção" mostram a linha: formulário, janela Orçamento aprovado pelo cartão e pelo painel do cliente
    await A.bloco('A7 três caminhos para produção mostram a linha da medição', async () => {
      zera();
      const pid = await novoProjeto('Projeto A7');
      await comodo(pid, 'Cozinha A7');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const l1 = linhaMed(await linhasCaixa(page));
      A.ok('A7 formulário do projeto: a linha da medição', l1 === 'medicao|A medição do cômodo ainda não foi conferida.', l1);
      await fechaJanela(page);
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="avancar"][data-id="' + pid + '"]', { timeout: 15000 });
      const janela = await A.espera(() => page.evaluate(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Orçamento aprovado'; }), 10000);
      const achou = await A.espera(async () => !!linhaMed(await linhasCaixa(page)), 10000);
      const l2 = linhaMed(await linhasCaixa(page));
      A.ok('A7 janela Orçamento aprovado (cartão): a linha da medição', janela && achou && l2 === 'medicao|A medição do cômodo ainda não foi conferida.', JSON.stringify({ janela, l2 }));
      await fechaJanela(page);
      // caminho 3: o botão avançar do painel do cliente (aba Clientes, "Orçamentos em aberto"); o projeto está em orçamento
      const pid3 = await novoProjeto('Projeto A7 painel');
      await comodo(pid3, 'Cozinha A7c');
      await page.click('#tab-clientes', { timeout: 15000 });
      await page.click('[data-action="abrir-cliente"][data-id="' + A.CLIENTE + '"]', { timeout: 15000 });
      await page.click('[data-action="avancar"][data-id="' + pid3 + '"]', { timeout: 15000 });
      const janela3 = await A.espera(() => page.evaluate(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Orçamento aprovado'; }), 10000);
      const achou3 = await A.espera(async () => !!linhaMed(await linhasCaixa(page)), 10000);
      const l3 = linhaMed(await linhasCaixa(page));
      A.ok('A7 painel do cliente (avançar): a linha da medição', janela3 && achou3 && l3 === 'medicao|A medição do cômodo ainda não foi conferida.', JSON.stringify({ janela3, l3 }));
      await fechaJanela(page);
    });

    // A8: o botão da caixa abre a ficha do projeto certo (a ficha lista o cômodo dele, não o do segundo projeto);
    // com o formulário alterado, a pergunta aparece e, recusada, a janela e o texto ficam
    await A.bloco('A8 Abrir a medição: pergunta com formulário alterado, recusada fica; aceita abre a ficha do projeto', async () => {
      zera();
      const pid = await novoProjeto('Projeto A8');
      await comodo(pid, 'Cozinha A8');
      const outro = await novoProjeto('Projeto A8 segundo');
      await comodo(outro, 'Quarto A8 segundo');
      const ao = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      const page = ao.page;
      await abreFormProducao(page, pid);
      aceitar = false;
      await page.click('#avisos-produzir [data-action="aviso-medicao"]');
      await A.sleep(800);
      const etapa = await page.evaluate(() => (document.getElementById('f-st') || {}).value);
      A.ok('A8 com o formulário alterado, a pergunta aparece', dialogos.length === 1, dialogos.join(' | '));
      A.ok('A8 recusada: a janela e a etapa Produção ficam', etapa === 'producao' && (await page.evaluate(() => !!document.getElementById('f-st'))), etapa);
      aceitar = true;
      await page.click('#avisos-produzir [data-action="aviso-medicao"]');
      const abriu = await A.espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-ov')), 10000);
      const txt = await fichaTxt(page);
      A.ok('A8 aceita: a ficha abre com o cômodo do projeto certo', abriu && txt.indexOf('Cozinha A8') >= 0 && txt.indexOf('Quarto A8 segundo') < 0, JSON.stringify({ txt: txt.slice(0, 160), toast: await toastTxt(page), erros: ao.erros.slice(-2) }));
      await fechaJanela(page);
    });

    // A9: lista de medições não lida (a cópia do aparelho não tem a coleção): sem a linha, e não diz que está conferida.
    // Depois a lista chega com a janela aberta e a linha ✓ aparece.
    await A.bloco('A9 lista de medições não lida: sem linha e sem dizer que está conferida', async () => {
      zera();
      const pid = await novoProjeto('Projeto A9');
      await comodo(pid, 'Cozinha A9', 'sem');
      const ao = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      const page = ao.page;
      await abreFormProducao(page, pid);
      const comRede = await A.espera(async () => linhaMed(await linhasCaixa(page)) === 'medicao|✓ Medição conferida.', 15000);
      A.ok('A9 pré-condição: com a lista, ✓ Medição conferida. aparece', comRede, JSON.stringify(await linhasCaixa(page)));
      const guardou = await A.espera(async () => (await cacheMedicoes(page)) > 0, 15000);
      A.ok('A9 a cópia do aparelho guardou a lista antes de tirá-la', guardou, '');
      await page.close();
      // a página de teste em /api/ping tira a lista de medições da cópia do aparelho
      const p0 = await ao.ctx.newPage();
      await p0.goto(new URL('api/ping', M.url).href, { waitUntil: 'load' });
      const tirou = await tiraCacheMedicoes(p0);
      A.ok('A9 cópia sem a coleção de medições (a lista não chegou ao aparelho)', tirou === true, String(tirou));
      await p0.close();
      // a tela abre com /api/changes segurado: a lista não chega
      const p2 = await ao.ctx.newPage();
      const segurados = [];
      await p2.route(/\/api\/changes/, (rota) => { segurados.push(rota); });
      await p2.goto(M.url, { waitUntil: 'load' });
      await p2.waitForSelector('#tab-projetos', { timeout: 15000 });
      await abreFormProducao(p2, pid);
      await A.sleep(1500);
      const l = await linhasCaixa(p2);
      A.ok('A9 /api/changes ficou segurada e a caixa não tem a linha da medição', segurados.length > 0 && l !== null && !linhaMed(l), JSON.stringify({ n: segurados.length, l }));
      A.ok('A9 não diz que a medição está conferida', !(l || []).some((x) => /conferida/.test(x)), JSON.stringify(l));
      // solta a lista com a janela aberta: a linha ✓ aparece
      for (const r of segurados.slice()) await r.continue().catch(() => null);
      const chegou = await A.espera(async () => linhaMed(await linhasCaixa(p2)) === 'medicao|✓ Medição conferida.', 15000);
      A.ok('A9 soltou a lista: a linha ✓ aparece com a janela aberta', chegou, JSON.stringify(await linhasCaixa(p2)));
      zera();
      await fechaJanela(p2);
    });
    // A9b: sem internet, com a cópia completa (a lista de medições guardada): a linha ✓ aparece
    await A.bloco('A9b sem internet com a lista guardada: ✓ Medição conferida. aparece', async () => {
      zera();
      const pid = await novoProjeto('Projeto A9b');
      await comodo(pid, 'Cozinha A9b', 'sem');
      const ao = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      const page = ao.page;
      await abreFormProducao(page, pid);
      const comRede = await A.espera(async () => linhaMed(await linhasCaixa(page)) === 'medicao|✓ Medição conferida.', 15000);
      A.ok('A9b pré-condição: com a lista, ✓ Medição conferida. aparece', comRede, JSON.stringify(await linhasCaixa(page)));
      await fechaJanela(page);
      await A.espera(async () => (await cacheMedicoes(page)) > 0, 15000);
      M.ctl.cortado = true;
      await ao.ctx.setOffline(true);
      await page.reload({ waitUntil: 'load' });
      await A.espera(() => page.evaluate(() => !!document.getElementById('tab-projetos')), 15000);
      await abreFormProducao(page, pid);
      await A.sleep(1500);
      const l = await linhasCaixa(page);
      A.ok('A9b sem internet, com a cópia completa: ✓ Medição conferida. aparece', linhaMed(l) === 'medicao|✓ Medição conferida.', JSON.stringify(l));
      zera();
      await ao.ctx.setOffline(false);
      await fechaJanela(page);
    });

    // A9c: a lista de medições chegou pela metade. O aparelho tem a fila (uma medida mudada na Cozinha), não tem a coleção
    // de medições e cria um cômodo novo sem internet: a tela veria 1 cômodo e não sabe dos outros. Só o ||!S.lida.medicoes
    // de medAvisos segura a linha aqui (no A9 a coleção some inteira e a tela fica muda sozinha).
    await A.bloco('A9c lista pela metade: um cômodo na cópia não ganha a linha da medição', async () => {
      zera();
      const pid = await novoProjeto('Projeto A9c');
      await comodo(pid, 'Cozinha A9c', 'sem');
      const ao = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      const page = ao.page;
      await A.abreComodo(page, 'Cozinha A9c');
      M.ctl.cortado = true;
      await A.digita(page, A.sel('i_parede_a', 'comp'), '3530');
      await A.fechaFicha(page).catch(() => {});
      const noDisco = await A.espera(async () => (await filaNoDisco(page)) >= 1 && (await cacheMedicoes(page)) > 0, 15000);
      A.ok('A9c pré-condição: a cópia e a fila foram para o disco', noDisco, '');
      await page.close();
      zera();
      // a página de teste em /api/ping tira a lista de medições da cópia; a fila fica como está
      const p0 = await ao.ctx.newPage();
      await p0.goto(new URL('api/ping', M.url).href, { waitUntil: 'load' });
      const tirou = await tiraCacheMedicoes(p0);
      const fila = await filaNoDisco(p0);
      A.ok('A9c cópia sem a coleção de medições, com a fila intacta', tirou === true && fila >= 1, String(tirou) + ' fila ' + fila);
      await p0.close();
      // página nova: /api/changes e /api/op segurados; sem a lista, o aparelho cria um cômodo novo (sem internet)
      const p2 = await ao.ctx.newPage();
      const segurados = [];
      await p2.route(/\/api\/changes/, (rota) => { segurados.push(rota); });
      await p2.route(/\/api\/op/, (rota) => { segurados.push(rota); });
      await p2.goto(M.url, { waitUntil: 'load' });
      await p2.waitForSelector('#tab-projetos', { timeout: 15000 });
      await A.criaComodo(p2, 'Quarto A9c', pid);
      // a ficha abre o cômodo criado; a lista do servidor ainda está segurada
      const aberto = await p2.evaluate(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return h ? h.textContent.trim() : null; });
      A.ok('A9c pré-condição: o cômodo criado sem internet, com a lista segurada', aberto === 'Quarto A9c' && segurados.length >= 1, JSON.stringify({ aberto, segurados: segurados.length }));
      await A.fechaFicha(p2).catch(() => {});
      await abreFormProducao(p2, pid);
      await A.sleep(1500);
      const l = await linhasCaixa(p2);
      A.ok('A9c com a lista pela metade: a caixa não tem a linha da medição', l !== null && !linhaMed(l), JSON.stringify(l));
      // solta as rotas: a lista chega e a linha diz 2 de 2 (a Cozinha mudou sem internet e o Quarto é novo)
      // tira as rotas antes de soltar: pedido refeito depois do prazo da rede não pode ficar segurado de novo
      await p2.unroute(/\/api\/changes/); await p2.unroute(/\/api\/op/);
      for (const r of segurados.slice()) await r.continue().catch(() => null);
      const chegou = await A.espera(async () => linhaMed(await linhasCaixa(p2)) === 'medicao|2 de 2 cômodos ainda não tiveram a medição conferida.', 20000);
      A.ok('A9c soltou a lista: a linha diz 2 de 2 cômodos ainda não tiveram a medição conferida.', chegou, JSON.stringify(await linhasCaixa(p2)));
      zera();
      await fechaJanela(p2);
    });

    // A10: ficha conferida e uma medida mudada sem internet: a linha diz que não está conferida
    await A.bloco('A10 conferida e medida mudada sem internet: a linha diz não conferida', async () => {
      zera();
      const pid = await novoProjeto('Projeto A10');
      await comodo(pid, 'Cozinha A10', 'sem');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await A.abreComodo(page, 'Cozinha A10');
      M.ctl.cortado = true;
      await A.digita(page, A.sel('i_parede_a', 'comp'), '3530');
      await A.fechaFicha(page).catch(() => {});
      await abreFormProducao(page, pid);
      const l = linhaMed(await linhasCaixa(page));
      A.ok('A10 diz que a medição não foi conferida', l === 'medicao|A medição do cômodo ainda não foi conferida.', l);
      zera();
      await fechaJanela(page);
    });

    // A11: o pedido de aprovação mostra o aviso (1280 e 390 px, sem rolagem lateral); conferido, some ao abrir de novo
    await A.bloco('A11 pedido de aprovação: aviso aparece e some depois de conferir', async () => {
      zera();
      const pid = await novoProjeto('Projeto A11');
      await anexa(pid, 'sala-a11.png');
      const cid = await comodo(pid, 'Cozinha A11');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      const aviso = await page.evaluate(() => { const e = document.querySelector('#aceite-medicao .banner'); return e ? e.textContent.trim() : null; });
      A.ok('A11 o pedido mostra o aviso da medição', aviso === 'A medição do cômodo ainda não foi conferida.', aviso);
      if (await page.$('input[name="aceite-arq"]')) await page.check('input[name="aceite-arq"]');
      if (await page.$('#aceite-sem-desenho')) await page.check('#aceite-sem-desenho');
      const fecharLigado = await page.evaluate(() => { const b = document.getElementById('aceite-fechar'); return !!b && !b.disabled; });
      A.ok('A11 Fechar o pedido continua ligado', fecharLigado, '');
      await fechaJanela(page);
      // 390 px: o aviso aparece e a janela não tem rolagem lateral; o nome do cômodo também cabe na ficha
      const celular = await aparelhoDeTeste(A.USUARIO, { largura: 390 });
      const pc = celular.page;
      await pc.click('#tab-projetos', { timeout: 15000 });
      await pc.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await pc.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await pc.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      const aviso390 = await pc.evaluate(() => { const e = document.querySelector('#aceite-medicao .banner'); return e ? e.textContent.trim() : null; });
      const rolagem390 = await pc.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      A.ok('A11 390 px: o aviso aparece', aviso390 === 'A medição do cômodo ainda não foi conferida.', aviso390);
      A.ok('A11 390 px: sem rolagem lateral com o aviso', rolagem390, '');
      await fechaJanela(pc);
      // 390 px com ressalva de 100 letras sem espaço (um link colado): a .modal do pedido não tem rolagem lateral
      const pidR = await novoProjeto('Projeto A11 ressalva');
      await anexa(pidR, 'sala-a11r.png');
      const cidR = await comodoRessalva(pidR, 'Cozinha A11 ressalva');
      await confere(cidR, [{ conta: 'paredes_acabadas', texto: 'a'.repeat(100) }]);
      await pc.reload();
      await A.aguardaTabs(pc);
      await pc.click('#tab-projetos', { timeout: 15000 });
      await pc.click('[data-action="arquivos"][data-id="' + pidR + '"]', { timeout: 15000 });
      await pc.click('[data-action="aceite-pedir"][data-p="' + pidR + '"]', { timeout: 15000 });
      await pc.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      const ressalvaR = await A.espera(() => pc.evaluate(() => { const e = document.querySelector('#aceite-medicao .banner'); return !!e && e.textContent.indexOf('a'.repeat(100)) >= 0; }), 15000);
      const modal390 = await pc.evaluate(() => { const e = document.querySelector('.modal'); return e ? e.scrollWidth <= e.clientWidth : null; });
      A.ok('A11 390 px: a ressalva de 100 letras aparece no pedido', ressalvaR, '');
      A.ok('A11 390 px: a .modal do pedido sem rolagem lateral com a ressalva sem espaço', modal390 === true, String(modal390));
      await fechaJanela(pc);
      await A.abreComodo(pc, 'Cozinha A11');
      const nome390 = await pc.evaluate(() => { const h = document.querySelector('#ficha-med .med-titulo h2'); return h ? h.textContent.trim() : null; });
      const rolagemFicha390 = await pc.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
      A.ok('A11 390 px: o nome do cômodo aparece na ficha', nome390 === 'Cozinha A11', nome390);
      A.ok('A11 390 px: sem rolagem lateral na ficha', rolagemFicha390, '');
      await fechaJanela(pc);
      await confere(cid, []);
      await page.reload();
      await A.aguardaTabs(page);
      await page.click('#tab-projetos', { timeout: 15000 });
      const selo = await A.espera(async () => (await seloCartao(page, pid)) === 'conferida', 15000);
      A.ok('A11 o selo conferida do cartão aparece antes do aviso ser olhado', selo, JSON.stringify(await seloCartao(page, pid)));
      await page.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      const depois = await A.espera(() => page.evaluate(() => !document.querySelector('#aceite-medicao .banner')), 15000);
      A.ok('A11 conferido, o aviso some ao abrir de novo', depois, '');
      await fechaJanela(page);
    });

    // A12: agenda: o botão só no compromisso com projeto, não desmarcado nem no novo; fora do fieldset; abre a ficha do projeto gravado
    await A.bloco('A12 agenda: Abrir a medição no compromisso com projeto, fora do fieldset; abre a ficha certa', async () => {
      zera();
      const pid = await novoProjeto('Projeto A12');
      await comodo(pid, 'Cozinha A12');
      const pid2 = await novoProjeto('Projeto A12 segundo');
      await comodo(pid2, 'Quarto A12 segundo');
      const com = 'c' + crypto.randomBytes(4).toString('hex') + 'a';
      const semProj = 'c' + crypto.randomBytes(4).toString('hex') + 'b';
      const cancel = 'c' + crypto.randomBytes(4).toString('hex') + 'c';
      await compromisso(com, { projetoId: pid });
      await compromisso(semProj, {});
      await compromisso(cancel, { projetoId: pid, cancelado: true });
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.evaluate(() => { const t = Array.from(document.querySelectorAll('button.tab[role="tab"]')).find((b) => /agenda/i.test(b.textContent)); if (t) t.click(); });
      const abreComp = async (id) => {
        await page.waitForSelector('[data-action="comp"][data-id="' + id + '"]', { timeout: 15000 });
        await page.click('[data-action="comp"][data-id="' + id + '"]');
        await page.waitForSelector('#modal form[data-form="compromisso"]', { timeout: 10000 });
        const r = await page.evaluate(() => { const b = document.querySelector('#modal [data-action="aviso-medicao"]'); return b ? { fora: !b.closest('fieldset'), pid: b.dataset.id } : null; });
        await fechaJanela(page);
        return r;
      };
      const r1 = await abreComp(com);
      A.ok('A12 compromisso com projeto: botão fora do fieldset, no projeto gravado', !!r1 && r1.fora && r1.pid === pid, JSON.stringify(r1));
      A.ok('A12 compromisso sem projeto: sem botão', (await abreComp(semProj)) === null, '');
      A.ok('A12 compromisso desmarcado: sem botão', (await abreComp(cancel)) === null, '');
      // compromisso novo: sem botão
      await page.click('[data-action="comp-novo"]', { timeout: 10000 });
      await page.waitForSelector('#modal form[data-form="compromisso"]', { timeout: 10000 });
      A.ok('A12 compromisso novo: sem botão', !(await page.evaluate(() => !!document.querySelector('#modal [data-action="aviso-medicao"]'))), '');
      await fechaJanela(page);
      // formulário alterado: troca o projeto da lista para o segundo; o botão abre o gravado (a pergunta é aceita)
      aceitar = true;
      await page.click('[data-action="comp"][data-id="' + com + '"]');
      await page.waitForSelector('#modal form[data-form="compromisso"]', { timeout: 10000 });
      await page.selectOption('#modal #f-kp', pid2);
      await page.click('#modal [data-action="aviso-medicao"]');
      const abriu = await A.espera(() => page.evaluate(() => !!document.querySelector('#ficha-med .med-ov')), 10000);
      const txt = await fichaTxt(page);
      A.ok('A12 com o formulário alterado, a pergunta aparece', dialogos.length >= 1, dialogos.join(' | '));
      A.ok('A12 o botão abre a ficha do projeto gravado, não o da lista', abriu && txt.indexOf('Cozinha A12') >= 0 && txt.indexOf('Quarto A12 segundo') < 0, JSON.stringify({ txt: txt.slice(0, 160), toast: await toastTxt(page) }));
      await fechaJanela(page);
      // perfil que não altera a agenda (financeiro, sem agenda.editar): campos travados, botão ligado e fora do fieldset
      aceitar = false;
      const pf = await A.pedido(M.PSERV, 'POST', '/api/perfis', { id: 'montador', nome: 'Montador', perms: ['proj.custo'] }, { cookie: M.cookie });
      const cl = await A.pedido(M.PSERV, 'POST', '/api/usuarios', { usuario: 'clara', senha: A.SENHA, nome: 'Clara Teste', perfil: 'montador' }, { cookie: M.cookie });
      A.ok('A12 perfil sem agenda.editar e usuário criados (pré-condição)', pf.s === 200 && cl.s === 200, pf.s + ' ' + cl.s + ' ' + String(JSON.stringify(pf.j) || '').slice(0, 150));
      const cla = await aparelhoDeTeste('clara', { largura: 1280 });
      const pc = cla.page;
      await pc.evaluate(() => { const t = Array.from(document.querySelectorAll('button.tab[role="tab"]')).find((b) => /agenda/i.test(b.textContent)); if (t) t.click(); });
      await pc.waitForSelector('[data-action="comp"][data-id="' + com + '"]', { timeout: 15000 });
      await pc.click('[data-action="comp"][data-id="' + com + '"]');
      await pc.waitForSelector('#modal form[data-form="compromisso"]', { timeout: 10000 });
      const perfil = await pc.evaluate(() => {
        const f = document.querySelector('form[data-form="compromisso"] fieldset');
        const b = document.querySelector('#modal [data-action="aviso-medicao"]');
        return { travado: !!f && f.disabled, achou: !!b, ligado: !!b && !b.disabled, fora: !!b && !b.closest('fieldset') };
      });
      A.ok('A12 perfil sem agenda: campos travados e botão ligado fora do fieldset', perfil.travado && perfil.achou && perfil.ligado && perfil.fora, JSON.stringify(perfil));
      await pc.click('#modal [data-action="aviso-medicao"]');
      const abriu2 = await A.espera(() => pc.evaluate(() => !!document.querySelector('#ficha-med .med-ov')), 10000);
      const txt2 = await fichaTxt(pc);
      A.ok('A12 perfil sem agenda: o botão abre a ficha do projeto', abriu2 && txt2.indexOf('Cozinha A12') >= 0, JSON.stringify({ txt: txt2.slice(0, 160) }));
      await fechaJanela(pc);
    });

    // A13: nome de cômodo com marcação sai como texto
    await A.bloco('A13 nome de projeto e de cômodo com <b> sai como texto, na caixa e no pedido de aprovação', async () => {
      zera();
      const pid = await novoProjeto('Projeto <b>x</b>');
      const cid = await comodoRessalva(pid, 'Sala <b>x</b>');
      await confere(cid, [{ conta: 'paredes_acabadas', texto: 'Falta <b>x</b> na parede' }]);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const caixa = await page.evaluate(() => { const e = document.querySelector('#avisos-produzir [data-aviso="medicao"]'); return e ? { txt: e.textContent.trim(), negrito: e.querySelectorAll('b').length } : null; });
      A.ok('A13 caixa: o texto sai literal, sem negrito', !!caixa && caixa.txt.indexOf('Sala <b>x</b>: Falta <b>x</b> na parede.') >= 0 && caixa.negrito === 0, JSON.stringify(caixa));
      await fechaJanela(page);
      await anexa(pid, 'sala-a13.png');
      await page.reload();
      await A.aguardaTabs(page);
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      const pedido = await A.espera(() => page.evaluate(() => { const e = document.querySelector('#aceite-medicao .banner'); return !!e && e.textContent.indexOf('Sala <b>x</b>: Falta <b>x</b> na parede.') >= 0; }), 15000);
      const negritoPedido = await page.evaluate(() => { const e = document.getElementById('aceite-medicao'); return e ? e.querySelectorAll('b').length : -1; });
      const nomeProjeto = await page.evaluate(() => { const l = document.querySelector('#modal .lead'); return l ? l.textContent : null; });
      A.ok('A13 pedido de aprovação: o texto sai literal, sem negrito', pedido && negritoPedido === 0, JSON.stringify({ pedido, negritoPedido }));
      A.ok('A13 pedido de aprovação: o nome do projeto sai como texto', !!nomeProjeto && nomeProjeto.indexOf('Projeto <b>x</b>') >= 0, nomeProjeto);
      await fechaJanela(page);
    });
    // A14: janela Orçamento aprovado com a caixa em ✓; a medição muda pela API: a linha vira não conferida; a data e o foco ficam
    await A.bloco('A14 Orçamento aprovado: a caixa muda com a medição; a data digitada e o foco ficam', async () => {
      zera();
      const pid = await novoProjeto('Projeto A14');
      const cid = await comodo(pid, 'Cozinha A14', 'sem');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="avancar"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#f-fech', { timeout: 10000 });
      const verde = await A.espera(async () => linhaMed(await linhasCaixa(page)) === 'medicao|✓ Medição conferida.', 15000);
      A.ok('A14 pré-condição: ✓ Medição conferida.', verde, JSON.stringify(await linhasCaixa(page)));
      await page.focus('#f-fech');
      await page.fill('#f-fech', '2026-12-20');
      const r = await altera(cid, 'i_parede_a', { comp: 3530 });
      A.ok('A14 a medição mudou pela API', r.s === 200, r.s);
      const virou = await A.espera(async () => linhaMed(await linhasCaixa(page)) === 'medicao|A medição do cômodo ainda não foi conferida.', 15000);
      A.ok('A14 a linha vira não conferida', virou, JSON.stringify(await linhasCaixa(page)));
      A.ok('A14 a data digitada continua', (await page.inputValue('#f-fech')) === '2026-12-20', '');
      A.ok('A14 o foco continua na data', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-fech', '');
      await fechaJanela(page);
    });
    // A15: pedido de aprovação com arquivo marcado e observação: o aviso aparece e eles ficam; aparece também em confirmar
    await A.bloco('A15 pedido de aprovação: aviso com arquivo marcado e observação; aparece em confirmar', async () => {
      zera();
      const pid = await novoProjeto('Projeto A15');
      await anexa(pid, 'sala-a15.png');
      const cid = await comodo(pid, 'Cozinha A15', 'sem');
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="arquivos"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.click('[data-action="aceite-pedir"][data-p="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#aceite-medicao', { timeout: 15000, state: 'attached' });
      await page.check('input[name="aceite-arq"]');
      await page.fill('#aceite-obs', 'Observação de teste A15');
      const r = await altera(cid, 'i_parede_a', { comp: 3530 });
      A.ok('A15 a medição mudou pela API', r.s === 200, r.s);
      const aviso = await A.espera(() => page.evaluate(() => { const e = document.querySelector('#aceite-medicao .banner'); return !!e && e.textContent.trim() === 'A medição do cômodo ainda não foi conferida.'; }), 15000);
      const marcado = await page.evaluate(() => { const i = document.querySelector('input[name="aceite-arq"]'); return !!i && i.checked; });
      const obs = await page.inputValue('#aceite-obs');
      A.ok('A15 o aviso aparece, com o arquivo marcado e a observação', aviso && marcado && obs === 'Observação de teste A15', JSON.stringify({ aviso, marcado, obs }));
      if (await page.$('#aceite-sem-desenho')) await page.check('#aceite-sem-desenho');
      await page.click('#aceite-fechar', { timeout: 15000 });
      const confirmar = await A.espera(() => page.evaluate(() => !!document.querySelector('[data-passo="confirmar"] #aceite-medicao .banner')), 15000);
      A.ok('A15 o aviso aparece também na etapa de confirmar', confirmar, '');
      await fechaJanela(page);
    });
    // A16: cômodo excluído não conta
    await A.bloco('A16 cômodo excluído não conta: um conferido e um excluído não conferido dá ✓', async () => {
      zera();
      const pid = await novoProjeto('Projeto A16');
      await comodo(pid, 'Cozinha A16', 'sem');
      const ex = await comodo(pid, 'Quarto A16 excluído');
      const e = await excluiComodo(ex);
      A.ok('A16 cômodo marcado como excluído (pré-condição)', e.s === 200, e.s);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await abreFormProducao(page, pid);
      const verde = await A.espera(async () => linhaMed(await linhasCaixa(page)) === 'medicao|✓ Medição conferida.', 15000);
      A.ok('A16 um conferido e um excluído não conferido dá ✓', verde, JSON.stringify(await linhasCaixa(page)));
      await fechaJanela(page);
    });
    await A.bloco('A16 só excluídos: sem linha da medição', async () => {
      zera();
      const pid = await novoProjeto('Projeto A16 só excluídos');
      const ex = await comodo(pid, 'Quarto A16 só excluído');
      const r = await excluiComodo(ex);
      A.ok('A16 só excluídos: a exclusão respondeu 200', r.s === 200, r.s);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="editar-projeto"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#f-st', { timeout: 15000 });
      await page.selectOption('#f-st', 'producao');
      await A.sleep(1500);
      const l = await linhasCaixa(page);
      A.ok('A16 só excluídos: sem linha da medição', l !== null && !linhaMed(l), JSON.stringify(l));
      await fechaJanela(page);
    });
    // A17: recusar a pergunta: a janela e o texto digitado ficam (agenda e Orçamento aprovado)
    await A.bloco('A17 recusar a pergunta: agenda e Orçamento aprovado mantêm a janela e o que foi digitado', async () => {
      zera();
      const pid = await novoProjeto('Projeto A17');
      await comodo(pid, 'Cozinha A17');
      const com = 'c' + crypto.randomBytes(4).toString('hex') + 'd';
      await compromisso(com, { projetoId: pid });
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 1280 });
      await page.evaluate(() => { const t = Array.from(document.querySelectorAll('button.tab[role="tab"]')).find((b) => /agenda/i.test(b.textContent)); if (t) t.click(); });
      await page.waitForSelector('[data-action="comp"][data-id="' + com + '"]', { timeout: 15000 });
      await page.click('[data-action="comp"][data-id="' + com + '"]');
      await page.waitForSelector('#modal form[data-form="compromisso"]', { timeout: 10000 });
      await page.fill('#f-ko', 'Observação digitada A17');
      aceitar = false;
      await page.click('#modal [data-action="aviso-medicao"]');
      await A.sleep(800);
      const fica = await page.evaluate(() => ({ form: !!document.querySelector('#modal form[data-form="compromisso"]'), obs: (document.getElementById('f-ko') || {}).value }));
      A.ok('A17 agenda: recusada, a janela e a observação ficam', fica.form && fica.obs === 'Observação digitada A17' && dialogos.length >= 1, JSON.stringify({ fica, dialogos }));
      await fechaJanela(page);
      const pid2 = await novoProjeto('Projeto A17 orçamento');
      await comodo(pid2, 'Cozinha A17b');
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="avancar"][data-id="' + pid2 + '"]', { timeout: 15000 });
      await page.waitForSelector('#f-fech', { timeout: 10000 });
      await page.fill('#f-fech', '2026-12-21');
      await page.click('#avisos-produzir [data-action="aviso-medicao"]');
      await A.sleep(800);
      const fica2 = await page.evaluate(() => ({ janela: ((document.querySelector('#modal h2') || {}).textContent || '').trim(), data: (document.getElementById('f-fech') || {}).value }));
      A.ok('A17 Orçamento aprovado: recusada, a janela e a data ficam', fica2.janela === 'Orçamento aprovado' && fica2.data === '2026-12-21', JSON.stringify(fica2));
      await fechaJanela(page);
    });
    // A18: 390 px, ressalva de 100 letras sem espaço (um link colado): a janela Orçamento aprovado não tem rolagem lateral
    await A.bloco('A18 390 px: ressalva de 100 letras sem espaço não estoura a janela Orçamento aprovado', async () => {
      zera();
      const pid = await novoProjeto('Projeto A18');
      const c = await comodoRessalva(pid, 'Cozinha A18');
      await confere(c, [{ conta: 'paredes_acabadas', texto: 'a'.repeat(100) }]);
      const { page } = await aparelhoDeTeste(A.USUARIO, { largura: 390 });
      await page.click('#tab-projetos', { timeout: 15000 });
      await page.click('[data-action="avancar"][data-id="' + pid + '"]', { timeout: 15000 });
      await page.waitForSelector('#f-fech', { timeout: 10000 });
      await A.espera(async () => linhaMed(await linhasCaixa(page)) !== null, 15000);
      const l = linhaMed(await linhasCaixa(page)) || '';
      A.ok('A18 a ressalva aparece na caixa', l.indexOf('a'.repeat(100)) >= 0, l.slice(0, 80));
      const cabe = await page.evaluate(() => { const e = document.querySelector('.modal'); return e ? e.scrollWidth <= e.clientWidth : null; });
      A.ok('A18 390 px: a .modal sem rolagem lateral com a ressalva sem espaço', cabe === true, String(cabe));
      await fechaJanela(page);
    });
  } catch (e) {
    A.falhaExecucao(e.message);
  } finally {
    zera();
    await A.termina(false);
  }
})();
