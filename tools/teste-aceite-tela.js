// Aprovação do cliente na tela (contrato 1b): o quadro "Aprovação do cliente" em Arquivos do projeto e as janelas
// "Pedir aprovação", "Registrar resposta", cancelar e anular, num Chromium sem janela (Playwright). Sobe um servidor próprio
// na porta fixa 21110 (se ela já estiver ocupada, falha com aviso, para não testar um servidor velho).
// Os casos rodam em 3 grupos paralelos no mesmo servidor: cada caso tem o seu contexto de navegador e os seus projetos.
// Precisa do Playwright (não entra no CI): sem ele ou sem Chromium, diz NÃO EXECUTADO e sai com 0; com falha, sai com 1.
// Uso: node tools/teste-aceite-tela.js   (ACEITE_CAPTURAS=pasta grava as janelas e o quadro em 390 e 1280 px)
'use strict';
const { spawn } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }

const RAIZ = path.join(__dirname, '..');
const PORTA = 21110;
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
const CAPT = process.env.ACEITE_CAPTURAS || '';
const GRUPOS = 3;
const SEM_CONEXAO = 'Sem conexão com o servidor. Isto só funciona com conexão.';
const SEM_RESPOSTA = 'Sem resposta do servidor. Clique de novo: não fecha duas vezes.'; // Pedir aprovação
const SEM_RESPOSTA_GRAVA = 'Sem resposta do servidor. Clique de novo: não grava duas vezes.'; // resposta, cancelar e anular
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const erros = [];
const contextos = [];
const atual = new AsyncLocalStorage(); // a saída de cada caso fica guardada e sai em ordem no fim
const casosReg = [];
let browser = null;

const ok = (nome, cond, detalhe) => {
  if (cond) passou++; else falhas++;
  const linha = (cond ? 'PASSOU ' : 'FALHOU ') + nome + (!cond && detalhe !== undefined ? ' → ' + String(detalhe).slice(0, 400) : '');
  const st = atual.getStore();
  if (st) st.lin.push(linha); else console.log(linha);
};
// registra um caso; os casos rodam depois, em grupos paralelos
function caso(nome, fn) { casosReg.push({ nome, fn }); }
// roda um caso isolado: uma exceção vira falha desse caso e os outros continuam
async function rodaCaso(c) {
  const st = { lin: [] };
  const t0 = Date.now();
  await atual.run(st, async () => {
    try { await c.fn(); } catch (e) { ok(c.nome + ' (execução)', false, e && e.message ? e.message.split('\n')[0] : e); }
  });
  st.lin.push('  tempo do caso ' + c.nome.split(' ')[0] + ': ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  return st.lin;
}
const chave = () => 'op' + crypto.randomBytes(12).toString('hex');

// ---------- servidor e API ----------
function portaLivre() {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(PORTA, '127.0.0.1');
  });
}
function rede(metodo, caminho, corpo) {
  return new Promise((res) => {
    let b = null; const h = {};
    if (Buffer.isBuffer(corpo)) { b = corpo; h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: PORTA, method: metodo, path: caminho, headers: h }, (rs) => {
      const c = []; rs.on('data', (d) => c.push(d));
      rs.on('end', () => { const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, j: null, t: e.message })); rq.end(b || undefined);
  });
}
const tudo = async () => (await rede('GET', '/api/all')).j || {};
const colDe = async (col, id) => (((await tudo()).cols || {})[col] || {})[id] || null;
// os pedidos do projeto, com o id (a chave da coleção) e a versão (v), na ordem do número
async function pedidosDe(pid) {
  const cols = (await tudo()).cols || {};
  return Object.entries(cols.aceitesCliente || {})
    .map(([id, d]) => (d ? Object.assign({ id }, d) : d))
    .filter((d) => d && d.projetoId === pid)
    .sort((a, b) => a.n - b.n);
}
// id da versão atual do desenho (espera a gravação; '' se o projeto não tem desenho)
async function atualDoDesenho(pid, tentativas) {
  for (let i = 0; i < (tentativas || 25); i++) {
    const ax = await colDe('axiordosProjetos', pid);
    if (ax && ax.atual) return ax.atual;
    await sleep(200);
  }
  return '';
}
async function criaCliente(id, nome, telefone) {
  const r = await rede('POST', '/api/op', { coll: 'clientes', id, op: 'set', data: telefone ? { nome, telefone } : { nome } });
  if (r.s !== 200) throw new Error('cliente ' + id + ': ' + r.s + ' ' + r.t);
}
async function enviaArquivo(nome) {
  const r = await rede('POST', '/api/arquivo?nome=' + encodeURIComponent(nome), crypto.randomBytes(300));
  if (r.s !== 200 || !r.j) throw new Error('arquivo ' + nome + ': ' + r.s + ' ' + r.t);
  return r.j;
}
// cria o projeto com as imagens e, se for o caso, o desenho do Axiordos (versão atual)
async function criaProjeto(pid, clienteId, nomes, valor, comDesenho) {
  const arqs = [];
  for (const n of nomes) arqs.push(await enviaArquivo(n));
  const r = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: 'Projeto ' + pid, clienteId, valor: valor === undefined ? 18500 : valor, status: 'orcamento', arquivos: arqs } });
  if (r.s !== 200) throw new Error('projeto ' + pid + ': ' + r.s + ' ' + r.t);
  if (comDesenho !== false) {
    const v = await rede('POST', '/api/axiordos/versao?projetoId=' + encodeURIComponent(pid) + '&base=', fs.readFileSync(FIXTURE));
    if (v.s !== 200) throw new Error('desenho ' + pid + ': ' + v.s + ' ' + v.t);
    await atualDoDesenho(pid);
  }
  return arqs;
}
// versão nova do desenho: o servidor só lê o manifesto do .axarq (mesmo projeto, outra gravação); o mesmo conteúdo volta "ja_guardada"
const UUID = (hex) => '00000000-0000-0000-0000-' + hex.padStart(12, '0');
function montaZipManifesto(conteudo) {
  const nome = Buffer.from('manifesto.json', 'utf8');
  const bruto = Buffer.from(conteudo, 'utf8');
  const comp = zlib.deflateRawSync(bruto);
  const crc = zlib.crc32(bruto);
  const loc = Buffer.alloc(30);
  loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(8, 8);
  loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(bruto.length, 22); loc.writeUInt16LE(nome.length, 26);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(bruto.length, 24); cen.writeUInt16LE(nome.length, 28); cen.writeUInt32LE(0, 42);
  const bloco = Buffer.concat([loc, nome, comp]);
  const cd = Buffer.concat([cen, nome]);
  const reg = Buffer.alloc(22);
  reg.writeUInt32LE(0x06054b50, 0); reg.writeUInt16LE(1, 8); reg.writeUInt16LE(1, 10);
  reg.writeUInt32LE(cd.length, 12); reg.writeUInt32LE(bloco.length, 16);
  return Buffer.concat([bloco, cd, reg]);
}
// versão nova: mesmo projeto do desenho de exemplo (id_projeto a1), outra gravação (hex)
function versaoNova(hex) {
  return montaZipManifesto(JSON.stringify({ formato: 'axiordos-arq-projeto', versao_formato: 24, versao_programa: '0.1.0', criado_em: '2026-11-30T00:53:20Z',
    gravado_em: '2026-12-24T12:00:00Z', id_projeto: UUID('a1'), id_gravacao: UUID(hex) }));
}
// fechar pela API (outra pessoa, ou o próprio escritório fora da tela)
async function fechaAPI(pid, arqIds, ultimoVisto) {
  const pr = await colDe('projetos', pid);
  const ax = await atualDoDesenho(pid, 5);
  return rede('POST', '/api/aceite/fechar', { chave: chave(), projetoId: pid, arquivos: arqIds, versao: ax, semDesenho: !ax, mostraValor: true,
    pessoas: [], observacao: '', ultimoVisto, atualVista: ax, valorVisto: pr ? pr.valor : null });
}
// resposta pela API (cliente aprovou, pessoa de fora da lista)
function respondeAPI(d, tipo) {
  return rede('POST', '/api/aceite/resposta', { chave: chave(), id: d.id, v: d.v, tipo: tipo || 'aprovado', pessoa: 'outra', quem: 'Bruno Souza', vinculo: 'conjuge',
    canal: 'whatsapp', respondeuEm: new Date(Date.now() - 60000).toISOString(), textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true });
}

// ---------- navegador ----------
// falhas de rede e 409 provocados pelo próprio teste não contam como erro de console; fonts.css fica de fora
function ignorado(m) {
  const u = (m.location() && m.location().url) || '';
  const t = m.text();
  if (u.indexOf('fonts.css') >= 0 || t.indexOf('fonts.css') >= 0) return true;
  if (/net::ERR_INTERNET_DISCONNECTED/.test(t)) return true; // caso 15: sem conexão provocada
  if (u.indexOf('/api/aceite/') >= 0 && /status of 409|net::ERR_FAILED/.test(t)) return true; // 409 e resposta cortada provocados
  return false;
}
// preparo (opcional) roda antes de a página abrir: rotas que valem desde o primeiro carregamento
async function novaPagina(vp, dsf, preparo) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, deviceScaleFactor: dsf || 1 });
  contextos.push(ctx);
  const page = await ctx.newPage();
  page.__reqs = [];   // URLs pedidas
  page.__resp = [];   // [URL, status] de cada resposta
  page.__provocados = 0; // erros 500 de /api/aceite/ que o próprio teste provocou (cada um é descontado uma vez)
  page.on('request', (r) => { page.__reqs.push(r.url()); });
  page.on('response', (r) => { page.__resp.push([r.url(), r.status()]); });
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error' || ignorado(m)) return;
    const u = (m.location() && m.location().url) || '';
    if (page.__provocados > 0 && /status of 500/.test(m.text()) && u.indexOf('/api/aceite/') >= 0) { page.__provocados--; return; }
    erros.push('console: ' + m.text());
  });
  if (preparo) await preparo(page);
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
  return { ctx, page };
}
// página como se fosse a nuvem: /api/ping avisa nuvem e /api/sessao diz quem é (só a tela; o servidor é o local)
async function novaPaginaNuvem(admin) {
  return novaPagina(null, 1, async (page) => {
    await page.route('**/api/ping', async (route) => {
      const r = await route.fetch();
      const j = await r.json().catch(() => ({}));
      await route.fulfill({ status: 200, contentType: 'application/json', json: Object.assign({}, j, { nuvem: true }) });
    });
    await page.route('**/api/sessao', (route) => route.fulfill({ status: 200, contentType: 'application/json', json: { usuario: admin ? 'admin' : 'comum',
      nome: admin ? 'Administradora' : 'Usuário comum', papel: 'editor', admin, perfil: '', perfilNome: '', perms: [], ajustado: false, modulos: [] } }));
  });
}
const reqsAceite = (page, rota) => page.__reqs.filter((u) => u.indexOf('/api/aceite/' + rota) >= 0).length;
const quadro = (page) => page.locator('#aceite-quadro');
const botaoQuadro = (page, nome) => quadro(page).getByRole('button', { name: nome, exact: true });
const textoDe = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent : ''; }, sel);
async function esperaTexto(page, sel, t, tempo) {
  await page.waitForFunction(([s, x]) => { const e = document.querySelector(s); return !!e && e.textContent.indexOf(x) >= 0; }, [sel, t], { timeout: tempo || 15000 });
}
async function tem(page, sel, t, tempo) {
  try { await esperaTexto(page, sel, t, tempo || 4000); return true; } catch (e) { return false; }
}
async function esperaToast(page, t) {
  try {
    await page.waitForFunction((x) => { const e = document.querySelector('#toast'); return !!e && !e.hidden && e.textContent.indexOf(x) >= 0; }, t, { timeout: 15000 });
  } catch (e) {
    const est = await page.evaluate(() => ({ toast: (document.querySelector('#toast') || {}).textContent || '', erro: (document.querySelector('#aceite-erro') || {}).textContent || '' }));
    throw new Error('não apareceu "' + t + '" (toast: "' + est.toast + '"; erro da janela: "' + est.erro + '")');
  }
}
// espera a página pedir uma URL (o que a tela pede ao servidor, mesmo que a resposta venha depois)
async function esperaReq(page, trecho) {
  for (let i = 0; i < 80; i++) { if (page.__reqs.some((u) => u.indexOf(trecho) >= 0)) return true; await sleep(100); }
  return false;
}
// o foco do teclado está dentro do elemento (espera um pouco, a tela pode focar depois do desenho)
async function focoDentro(page, sel) {
  try {
    await page.waitForFunction((s) => { const e = document.querySelector(s); return !!e && !!document.activeElement && e.contains(document.activeElement); }, sel, { timeout: 3000 });
    return true;
  } catch (e) { return false; }
}
// o foco do teclado está no elemento com este id (espera um pouco, como focoDentro)
async function focoNo(page, id) {
  try {
    await page.waitForFunction((x) => !!document.activeElement && document.activeElement.id === x, id, { timeout: 3000 });
    return true;
  } catch (e) { return false; }
}
async function abreArquivos(page, pid) {
  await page.click('#tab-projetos');
  const sel = `[data-action="arquivos"][data-id="${pid}"]`;
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await page.evaluate((s) => document.querySelector(s).click(), sel);
  await page.waitForSelector(`#aceite-quadro[data-p="${pid}"]`, { timeout: 15000 });
}
async function fechaJanela(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => { const m = document.querySelector('#modal'); return !m || m.innerHTML === ''; }, null, { timeout: 5000 });
}
async function abrePedir(page) {
  await page.locator('[data-action="aceite-pedir"]').click();
  await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
}
async function marca(page, id) { await page.check(`input[name=aceite-arq][value="${id}"]`); }
// janela "Registrar resposta" já aberta: preenche e registra (pessoa 'outra', tipo e canal dados)
async function registraOutra(page, o) {
  await page.check(`input[name=ar-tipo][value=${o.tipo || 'aprovado'}]`);
  await page.check('input[name=ar-pessoa][value=outra]');
  await page.waitForSelector('#ar-quem');
  await page.fill('#ar-quem', o.quem || 'Bruno Souza');
  await page.selectOption('#ar-vinc', o.vinculo || 'conjuge');
  await page.selectOption('#ar-canal', o.canal || 'whatsapp');
  if (o.texto !== undefined) await page.fill('#ar-texto', o.texto); else await page.fill('#ar-texto', 'Pode seguir, aprovado.');
  await page.check('#ar-c1'); await page.check('#ar-c2');
  await page.click('#ar-enviar');
}
async function captura(locator, nome) { if (CAPT) await locator.screenshot({ path: path.join(CAPT, nome) }); }
// sem rolagem lateral na página e no elemento da janela
async function semRolagem(page, sel) {
  return page.evaluate((s) => {
    const d = document.documentElement;
    const e = document.querySelector(s);
    return d.scrollWidth <= d.clientWidth + 1 && (!e || e.scrollWidth <= e.clientWidth + 1);
  }, sel);
}

// portão: uma rota segura a resposta até o teste soltar (no lugar de espera fixa); solta() é chamada uma vez
function portao() {
  let solta = null;
  const promessa = new Promise((r) => { solta = r; });
  return { promessa, solta };
}

// ---------- casos ----------
async function casos() {
  await criaCliente('c1', 'Ana Souza', '(11) 99999-0000');
  await criaCliente('c2', 'Carlos Lima');

  caso('1 fechar pela tela com dois arquivos, versão atual e valor', async () => {
    const pid = 'p1';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const atual = await atualDoDesenho(pid);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    ok('1 nenhum arquivo marcado de início', (await page.locator('input[name=aceite-arq]:checked').count()) === 0);
    ok('1 valor desmarcado de início', !(await page.isChecked('#aceite-valor')));
    ok('1 contador diz 0 de 10', (await textoDe(page, '#aceite-contador')).trim() === '0 de 10');
    ok('1 versão atual já escolhida', await page.isChecked(`input[name=aceite-ver][value="${atual}"]`));
    for (const a of arqs) await marca(page, a.id);
    await page.check('#aceite-valor');
    await page.fill('#aceite-obs', 'Pode enviar o orçamento junto.');
    ok('1 contador diz 2 de 10', (await textoDe(page, '#aceite-contador')).trim() === '2 de 10');
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    ok('1 linha: Pedido nº 1 aguardando', await tem(page, '#aceite-quadro', 'Pedido nº 1 aguardando resposta'));
    const L = await pedidosDe(pid);
    const d = L[0] || {};
    ok('1 servidor: um pedido, aberto', L.length === 1 && d.estado === 'aberto', JSON.stringify(L).slice(0, 200));
    ok('1 servidor: os dois arquivos', JSON.stringify((d.arquivos || []).map((a) => a.id).sort()) === JSON.stringify(arqs.map((a) => a.id).sort()), JSON.stringify(d.arquivos));
    ok('1 servidor: desenho da versão atual', !!d.desenho && d.desenho.versao === atual, JSON.stringify(d.desenho));
    ok('1 servidor: valor mostrado', d.valor === 18500, d.valor);
    ok('1 servidor: observação', d.observacao === 'Pode enviar o orçamento junto.', d.observacao);
    await ctx.close();
  });

  caso('2 registrar aprovado pela pessoa do pedido (índice 0)', async () => {
    const pid = 'p2';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await page.check('input[name=ar-tipo][value=aprovado]');
    await page.check('input[name=ar-pessoa][value="0"]');
    await page.selectOption('#ar-canal', 'whatsapp');
    await page.fill('#ar-texto', 'Pode seguir, aprovado.');
    await page.check('#ar-c1'); await page.check('#ar-c2');
    await page.click('#ar-enviar');
    await esperaToast(page, 'Resposta registrada.');
    await esperaTexto(page, '#aceite-quadro', 'Aprovado pelo cliente em');
    const d = (await pedidosDe(pid))[0] || {};
    ok('2 o pedido fica aprovado', d.estado === 'aprovado', d.estado);
    ok('2 quem respondeu é a pessoa do pedido', !!(d.resposta && d.resposta.quem), JSON.stringify(d.resposta));
    ok('2 linha: Aprovado pelo cliente, pedido nº 1', await tem(page, '#aceite-quadro', 'Aprovado pelo cliente em', 2000) && (await textoDe(page, '#aceite-quadro')).indexOf('pedido nº 1.') >= 0);
    await page.locator('#aceite-quadro summary').click();
    ok('2 histórico mostra o texto da resposta', await tem(page, '#aceite-quadro', 'Pode seguir, aprovado.'));
    await ctx.close();
  });

  caso('3 validações da resposta e resposta curta', async () => {
    const pid = 'p3';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    const antes = reqsAceite(page, 'resposta');
    // sem o tipo
    await page.check('input[name=ar-pessoa][value="0"]');
    await page.selectOption('#ar-canal', 'whatsapp');
    await page.fill('#ar-texto', 'Pode seguir, aprovado.');
    await page.check('#ar-c1'); await page.check('#ar-c2');
    await page.click('#ar-enviar');
    ok('3 sem o tipo: aviso e nada enviado', await tem(page, '#ar-erro', 'Marque se o cliente aprovou ou pediu mudança.'));
    // WhatsApp sem texto
    await page.check('input[name=ar-tipo][value=aprovado]');
    await page.fill('#ar-texto', '');
    await page.click('#ar-enviar');
    ok('3 WhatsApp sem texto: aviso e nada enviado', await tem(page, '#ar-erro', 'Escreva o que o cliente respondeu.'));
    await page.fill('#ar-texto', 'Pode seguir, aprovado.');
    // sem as confirmações
    await page.uncheck('#ar-c1');
    await page.click('#ar-enviar');
    ok('3 sem as confirmações: aviso e nada enviado', await tem(page, '#ar-erro', 'Marque as duas confirmações antes de registrar.'));
    ok('3 nenhuma requisição nas três validações', reqsAceite(page, 'resposta') === antes, reqsAceite(page, 'resposta') - antes);
    // resposta curta: só avisa e não impede
    await page.fill('#ar-texto', 'Sim, ok.');
    ok('3 resposta curta: aviso', await tem(page, '#ar-aviso', 'Resposta curta.'));
    ok('3 resposta curta não impede o botão', !(await page.isDisabled('#ar-enviar')));
    await page.check('#ar-c1');
    await page.click('#ar-enviar');
    await esperaToast(page, 'Resposta registrada.');
    ok('3 resposta curta registrada: pedido aprovado', ((await pedidosDe(pid))[0] || {}).estado === 'aprovado');
    await ctx.close();
  });

  caso('4 outra pessoa fecha pela API com a janela em confirmação', async () => {
    const pid = 'p4';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.fill('#aceite-obs', 'Obs preservada');
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const r = await fechaAPI(pid, [arqs[1].id], null);
    ok('4 a outra pessoa fechou pela API', r.s === 200, r.t);
    await page.click('#aceite-confirmar');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('4 409: aviso na janela', await page.locator('#aceite-erro [role=alert]').count() === 1);
    // a tela só tem o pedido nº 1 quando a sincronização chega: o aviso "será cancelado" é o sinal de que a releitura já é a nova
    await esperaTexto(page, '#aceite-janela', 'será cancelado', 10000);
    ok('4 409: o arquivo marcado continua marcado', await page.isChecked(`input[name=aceite-arq][value="${arqs[0].id}"]`));
    ok('4 409: a observação continua', (await page.inputValue('#aceite-obs')) === 'Obs preservada', await page.inputValue('#aceite-obs'));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 2 fechado.');
    const L = await pedidosDe(pid);
    ok('4 segundo envio: nº 2 aberto e nº 1 cancelado', L.length === 2 && L[1].estado === 'aberto' && L[0].estado === 'cancelado', L.map((x) => x.n + ':' + x.estado).join(' '));
    await ctx.close();
  });

  caso('5 versão nova do desenho com a janela aberta', async () => {
    const pid = 'p5';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const v1 = await atualDoDesenho(pid);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.fill('#aceite-obs', 'Obs versão');
    const nova = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=' + encodeURIComponent(v1), versaoNova('d5'));
    ok('5 versão nova gravada pela API', nova.s === 200, nova.t);
    let atual2 = v1;
    for (let i = 0; i < 50 && atual2 === v1; i++) { await sleep(200); atual2 = (await colDe('axiordosProjetos', pid) || {}).atual || v1; }
    ok('5 o servidor tem outra versão atual', atual2 !== v1);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('5 409: aviso na janela', await page.locator('#aceite-erro [role=alert]').count() === 1);
    ok('5 409: o arquivo marcado continua marcado', await page.isChecked(`input[name=aceite-arq][value="${arqs[0].id}"]`));
    ok('5 409: a observação continua', (await page.inputValue('#aceite-obs')) === 'Obs versão');
    ok('5 409: a lista mostra as duas versões', (await page.locator('input[name=aceite-ver]').count()) === 2);
    await ctx.close();
  });

  caso('6 valor muda com a janela aberta e o valor marcado', async () => {
    const pid = 'p6';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.check('#aceite-valor');
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const pr = await colDe('projetos', pid);
    const r = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, { valor: 19000 }) });
    ok('6 valor trocado pela API', r.s === 200, r.t);
    await esperaTexto(page, '#aceite-janela', '19.000,00', 15000);
    await page.click('#aceite-confirmar');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('6 409: aviso de valor mudou', await tem(page, '#aceite-erro', 'O valor do projeto mudou enquanto você olhava.'));
    ok('6 409: o valor continua marcado', await page.isChecked('#aceite-valor'));
    ok('6 servidor não gravou pedido com o valor antigo', (await pedidosDe(pid)).length === 0, JSON.stringify(await pedidosDe(pid)).slice(0, 200));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    const L = await pedidosDe(pid);
    ok('6 segundo envio grava com o valor novo', L.length === 1 && L[0].valor === 19000, L.length ? L[0].valor : 'sem pedido');
    await ctx.close();
  });

  caso('7 resposta perdida: um pedido e um registro só', async () => {
    const pid = 'p7';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    let fechos = 0, respostas = 0;
    // a primeira chamada chega ao servidor, que processa, mas a tela não recebe a resposta
    await page.route('**/api/aceite/fechar', async (route) => {
      if (fechos++ === 0) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    await page.route('**/api/aceite/resposta', async (route) => {
      if (respostas++ === 0) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    await abreArquivos(page, pid);
    // a sincronização fica segurada até o segundo clique de Registrar, para o dado novo não mudar a janela antes dele
    const segura = portao();
    await page.route(/\/api\/changes/, async (route) => { await segura.promessa; await route.continue(); });
    await abrePedir(page);
    for (const a of arqs) await marca(page, a.id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    ok('7 fechar: sem resposta, a tela diz', await tem(page, '#aceite-erro', SEM_RESPOSTA));
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    ok('7 fechar: um pedido só no servidor', (await pedidosDe(pid)).length === 1, (await pedidosDe(pid)).length);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await page.check('input[name=ar-tipo][value=aprovado]');
    await page.check('input[name=ar-pessoa][value="0"]');
    await page.selectOption('#ar-canal', 'telefone');
    await page.check('#ar-c1'); await page.check('#ar-c2');
    await page.click('#ar-enviar');
    ok('7 resposta: sem resposta, a tela diz', await tem(page, '#ar-erro', SEM_RESPOSTA_GRAVA));
    await page.click('#ar-enviar');
    segura.solta();
    await esperaToast(page, 'Resposta registrada.');
    const L = await pedidosDe(pid);
    ok('7 resposta: uma só, o pedido ficou aprovado', L.length === 1 && L[0].estado === 'aprovado', L.map((x) => x.estado).join(','));
    await esperaTexto(page, '#aceite-quadro', 'Aprovado pelo cliente em');
    ok('7 a tela termina aprovada', await tem(page, '#aceite-quadro', 'Aprovado pelo cliente em', 2000));
    await ctx.close();
  });

  caso('7b (item 3) resposta perdida e a sincronização chega antes do segundo clique: só "já tem resposta"', async () => {
    const pid = 'p7b';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    let respostas = 0;
    // a primeira resposta chega ao servidor, que grava, mas a tela não recebe a resposta
    await page.route('**/api/aceite/resposta', async (route) => {
      if (respostas++ === 0) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    // a sincronização fica segurada até a conferência "sem resposta" passar
    const segura = portao();
    await page.route(/\/api\/changes/, async (route) => { await segura.promessa; await route.continue(); });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await registraOutra(page, { tipo: 'aprovado', quem: 'Bruno Souza', vinculo: 'conjuge', texto: 'Pode seguir, aprovado.' });
    ok('7b resposta perdida: a tela diz sem resposta', await tem(page, '#ar-erro', SEM_RESPOSTA_GRAVA));
    // depois da conferência, a sincronização traz o pedido aprovado; o aviso aparece sem digitar
    segura.solta();
    ok('7b o aviso "já tem resposta" aparece sem digitar', await tem(page, '#aceite-resposta', 'já tem resposta', 15000));
    ok('7b sem "Sem resposta do servidor" na janela', !(await textoDe(page, '#aceite-resposta')).includes('Sem resposta do servidor'));
    ok('7b botão Registrar desligado', await page.locator('#ar-enviar').isDisabled());
    ok('7b servidor: uma resposta só, pedido aprovado', (await pedidosDe(pid)).length === 1 && (await pedidosDe(pid))[0].estado === 'aprovado');
    await ctx.close();
  });

  caso('8 registrar errado, anular, registrar a certa, cancelar com motivo', async () => {
    const pid = 'p8';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const f1 = await fechaAPI(pid, arqs.map((a) => a.id), null);
    const P1 = f1.j && f1.j.id;
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await registraOutra(page, { tipo: 'aprovado', quem: 'Bruno Souza', vinculo: 'conjuge', texto: 'Pode seguir, aprovado.' });
    await esperaToast(page, 'Resposta registrada.');
    await esperaTexto(page, '#aceite-quadro', 'Aprovado pelo cliente em');
    await botaoQuadro(page, 'Anular resposta').click();
    await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
    ok('8 janela de anular explica o histórico', await tem(page, '#aceite-motivo', 'A resposta errada fica no histórico. Depois você registra a certa neste mesmo pedido.', 2000));
    await page.click('#am-enviar');
    ok('8 anular sem motivo: aviso e nada enviado', await tem(page, '#am-erro', 'Escreva o motivo.'));
    await page.fill('#am-motivo', 'Resposta lançada no pedido errado');
    await page.click('#am-enviar');
    await esperaToast(page, 'Resposta anulada.');
    await esperaTexto(page, '#aceite-quadro', 'Registrar a resposta certa');
    ok('8 anulado: o botão de registrar a certa aparece', await botaoQuadro(page, 'Registrar a resposta certa').count() === 1);
    await botaoQuadro(page, 'Registrar a resposta certa').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    ok('8 título: Registrar a resposta certa', (await textoDe(page, '#aceite-resposta h2')) === 'Registrar a resposta certa');
    await registraOutra(page, { tipo: 'mudanca', quem: 'Ana Souza', vinculo: 'cliente', canal: 'telefone', texto: '' });
    await esperaToast(page, 'Resposta registrada.');
    const L1 = await pedidosDe(pid);
    ok('8 a certa: o pedido fica com mudança', L1.length === 1 && L1[0].estado === 'mudanca', L1.map((x) => x.estado).join(','));
    const f2 = await fechaAPI(pid, arqs.map((a) => a.id), { id: P1, estado: 'mudanca' });
    ok('8 segundo pedido fechado (API)', f2.s === 200, f2.t);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 2 aguardando');
    await botaoQuadro(page, 'Cancelar pedido').click();
    await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
    await page.fill('#am-motivo', 'Cliente desistiu do pedido');
    await page.click('#am-enviar');
    await esperaToast(page, 'Pedido nº 2 cancelado.');
    const L2 = await pedidosDe(pid);
    ok('8 cancelar: o pedido nº 2 fica cancelado', L2.length === 2 && L2[1].estado === 'cancelado', L2.map((x) => x.estado).join(','));
    await ctx.close();
  });

  caso('9 anexo preso num pedido sem "×"; anexo solto com "×"', async () => {
    const pid = 'p9';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, [arqs[0].id], null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    ok('9 anexo no pedido: sem "×"', (await page.locator(`[data-action="arq-del"][data-id="${arqs[0].id}"]`).count()) === 0);
    ok('9 anexo no pedido: "No pedido nº 1"', await tem(page, '#modal', 'No pedido nº 1', 4000));
    ok('9 anexo solto: continua com "×"', (await page.locator(`[data-action="arq-del"][data-id="${arqs[1].id}"]`).count()) === 1);
    await ctx.close();
  });

  caso('10 versões em paralelo: aviso e botão desligado', async () => {
    const pid = 'p10';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const envio = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=', versaoNova('d10'));
    ok('10 segundo envio sem a base: choque (conflito)', envio.s === 200 && !!envio.j && envio.j.situacao === 'conflito', envio.t);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    ok('10 aviso: Escolha antes qual versão vale.', await tem(page, '#aceite-erro', 'Escolha antes qual versão vale.'));
    ok('10 botão Fechar o pedido desligado', await page.isDisabled('#aceite-fechar'));
    await ctx.close();
  });

  caso('11 projeto sem desenho: caixa obrigatória', async () => {
    const pid = 'p11';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png'], undefined, false);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    ok('11 caixa sem desenho aparece', await page.isVisible('#aceite-sem-desenho'));
    ok('11 texto da caixa', (await textoDe(page, '#aceite-janela')).indexOf('Fechar sem desenho. O sistema não vai avisar se o desenho mudar.') >= 0);
    ok('11 sem a caixa, Fechar o pedido desligado', await page.isDisabled('#aceite-fechar'));
    await page.check('#aceite-sem-desenho');
    ok('11 com a caixa, Fechar o pedido ligado', !(await page.isDisabled('#aceite-fechar')));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    ok('11 confirmação diz sem desenho', await tem(page, '#aceite-janela', 'Sem desenho: o sistema não vai avisar se o desenho mudar.', 2000));
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    const d = (await pedidosDe(pid))[0] || {};
    ok('11 servidor: pedido sem desenho', d.estado === 'aberto' && !d.desenho, JSON.stringify(d.desenho));
    await ctx.close();
  });

  caso('12 cliente sem telefone: aviso e dá para fechar', async () => {
    const pid = 'p12';
    const arqs = await criaProjeto(pid, 'c2', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    ok('12 aviso: cliente sem telefone', await tem(page, '#aceite-janela', 'O cliente está sem telefone no cadastro.', 2000));
    await marca(page, arqs[0].id);
    ok('12 Fechar o pedido ligado mesmo sem telefone', !(await page.isDisabled('#aceite-fechar')));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    ok('12 pedido fechado', (await pedidosDe(pid)).length === 1);
    await ctx.close();
  });

  caso('13 alerta de data: anexo mais antigo que o desenho', async () => {
    const pid = 'p13';
    await criaProjeto(pid, 'c1', []);
    const velho = await enviaArquivo('velha.png');
    const novo = await enviaArquivo('nova.png');
    velho.enviadoEm = new Date(Date.now() - 5 * 86400000).toISOString();
    novo.enviadoEm = new Date().toISOString();
    const r = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: 'Projeto ' + pid, clienteId: 'c1', valor: 18500, status: 'orcamento', arquivos: [velho, novo] } });
    ok('13 projeto gravado com datas de teste', r.s === 200, r.t);
    await atualDoDesenho(pid);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, velho.id);
    ok('13 alerta para o anexo de dias atrás', await tem(page, '#aceite-alertas', 'Esta imagem é mais antiga que o desenho. Confira se é da versão certa.'));
    await page.uncheck(`input[name=aceite-arq][value="${velho.id}"]`);
    await marca(page, novo.id);
    ok('13 anexo do mesmo dia: sem alerta', (await textoDe(page, '#aceite-alertas')).trim() === '');
    await ctx.close();
  });

  caso('14 nome, cliente e observação com HTML aparecem como texto', async () => {
    const XSS = '<img src=x onerror=window.__xss=1>';
    await criaCliente('c14', XSS + 'Família Ramos');
    const pid = 'p14';
    const arqs = await criaProjeto(pid, 'c14', [XSS + 'planta.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.fill('#aceite-obs', XSS);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const jan = await textoDe(page, '#aceite-janela');
    ok('14 janela: observação e cliente como texto', jan.indexOf(XSS) >= 0 && jan.indexOf(XSS + 'Família Ramos') >= 0);
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await page.locator('#aceite-quadro summary').click();
    ok('14 quadro e histórico: nome do arquivo como texto', await tem(page, '#aceite-quadro', arqs[0].nome, 2000), 'nome guardado: ' + arqs[0].nome);
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await registraOutra(page, { tipo: 'aprovado', quem: XSS + 'Bruno', vinculo: 'conjuge', texto: 'Pode seguir, aprovado.' });
    await esperaToast(page, 'Resposta registrada.');
    await page.locator('#aceite-quadro summary').click();
    ok('14 histórico: quem respondeu como texto', await tem(page, '#aceite-quadro', XSS + 'Bruno', 4000));
    ok('14 window.__xss não existe', await page.evaluate(() => typeof window.__xss === 'undefined'));
    ok('14 nenhuma imagem injetada na tela', (await page.locator('#modal img').count()) === 0);
    await ctx.close();
  });

  caso('15 sem conexão: botões desligados e aviso; volta e religa', async () => {
    const pid = 'p15';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await ctx.setOffline(true);
    await page.waitForFunction(() => window.KlNet.online() === false, null, { timeout: 10000 });
    ok('15 aviso de sem conexão no quadro', await tem(page, '#aceite-quadro', SEM_CONEXAO, 8000));
    ok('15 Pedir aprovação desligado', await page.locator('[data-action="aceite-pedir"]').isDisabled());
    ok('15 Registrar resposta desligado', await botaoQuadro(page, 'Registrar resposta').isDisabled());
    ok('15 Cancelar pedido desligado', await botaoQuadro(page, 'Cancelar pedido').isDisabled());
    await ctx.setOffline(false);
    await page.waitForFunction(() => window.KlNet.online() === true, null, { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('#aceite-quadro') || document.querySelector('#aceite-quadro').textContent.indexOf('Sem conexão com o servidor') < 0, null, { timeout: 10000 });
    ok('15 volta: aviso sumiu e Registrar resposta ligado', !(await botaoQuadro(page, 'Registrar resposta').isDisabled()));
    await ctx.close();
  });

  caso('16 excluir projeto e excluir cliente avisam', async () => {
    await criaCliente('c16', 'Bruna Alves', '(11) 97777-0000');
    const pid = 'p16';
    const arqs = await criaProjeto(pid, 'c16', ['sala.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await page.click('#tab-projetos');
    await page.evaluate((s) => document.querySelector(s).click(), `[data-action="editar-projeto"][data-id="${pid}"]`);
    await page.waitForSelector('#modal [data-action="del"][data-kind="projeto"]', { timeout: 10000 });
    await page.click('#modal [data-action="del"][data-kind="projeto"]');
    await page.waitForSelector('#modal [data-aceite-excl]', { timeout: 5000 });
    ok('16 excluir projeto avisa', (await textoDe(page, '#modal [data-aceite-excl]')) === 'Este projeto tem aprovação do cliente registrada. Excluir apaga o registro.');
    await fechaJanela(page);
    ok('16 excluir projeto: nada apagado sem confirmar', !!(await colDe('projetos', pid)));
    await page.click('#tab-clientes');
    await page.waitForSelector('[data-action="abrir-cliente"][data-id="c16"]', { state: 'attached', timeout: 15000 });
    await page.evaluate(() => document.querySelector('[data-action="abrir-cliente"][data-id="c16"]').click());
    await page.waitForSelector('[data-action="editar-cliente"][data-id="c16"]', { state: 'attached', timeout: 15000 });
    await page.evaluate(() => document.querySelector('[data-action="editar-cliente"][data-id="c16"]').click());
    await page.waitForSelector('#modal [data-action="del"][data-kind="cliente"]', { timeout: 10000 });
    await page.click('#modal [data-action="del"][data-kind="cliente"]');
    await page.waitForSelector('#modal [data-aceite-excl]', { timeout: 5000 });
    ok('16 excluir cliente avisa', (await textoDe(page, '#modal [data-aceite-excl]')) === 'Um projeto deste cliente tem aprovação registrada. Excluir apaga o registro.');
    await fechaJanela(page);
    ok('16 excluir cliente: nada apagado sem confirmar', !!(await colDe('clientes', 'c16')));
    await ctx.close();
  });

  caso('17 digitar enquanto chega dado novo: texto e foco continuam', async () => {
    const pid = 'p17';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.click('#aceite-obs');
    await page.keyboard.type('Anotação ');
    const r = await fechaAPI(pid, [arqs[0].id], null);
    ok('17 pedido gravado pela API enquanto se digita', r.s === 200, r.t);
    await esperaTexto(page, '#aceite-janela', 'será cancelado', 10000);
    await page.keyboard.type('depois');
    ok('17 texto digitado continua', (await page.inputValue('#aceite-obs')) === 'Anotação depois', await page.inputValue('#aceite-obs'));
    ok('17 foco continua na observação', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'aceite-obs');
    await ctx.close();
  });

  caso('18 390 e 1280 px sem rolagem lateral nas quatro janelas', async () => {
    // cada largura roda por conta própria: uma falha em 390 não impede a medida em 1280
    for (const largura of [390, 1280]) {
      let ctx = null;
      try {
        const pid = 'p18' + largura;
        const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
        await fechaAPI(pid, arqs.map((a) => a.id), null);
        const pag = await novaPagina({ width: largura, height: 844 }, CAPT ? 2 : 1);
        ctx = pag.ctx;
        const page = pag.page;
        await abreArquivos(page, pid);
        await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
        ok(largura + ' px: quadro sem rolagem lateral', await semRolagem(page, '#aceite-quadro'));
        await captura(quadro(page), 'quadro-' + largura + '.png');
        await abrePedir(page);
        ok(largura + ' px: janela Pedir sem rolagem lateral', await semRolagem(page, '#aceite-janela'));
        await captura(page.locator('#aceite-janela'), 'pedir-' + largura + '.png');
        await fechaJanela(page);
        await abreArquivos(page, pid);
        await botaoQuadro(page, 'Registrar resposta').click();
        await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
        ok(largura + ' px: janela Registrar resposta sem rolagem lateral', await semRolagem(page, '#aceite-resposta'));
        await captura(page.locator('#aceite-resposta'), 'resposta-' + largura + '.png');
        await fechaJanela(page);
        await abreArquivos(page, pid);
        await botaoQuadro(page, 'Cancelar pedido').click();
        await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
        ok(largura + ' px: janela Cancelar sem rolagem lateral', await semRolagem(page, '#aceite-motivo'));
        await captura(page.locator('#aceite-motivo'), 'cancelar-' + largura + '.png');
        await fechaJanela(page);
        const f = await pedidosDe(pid);
        const rs = await respondeAPI(f[0], 'aprovado');
        ok(largura + ' px: resposta aprovada pela API', rs.s === 200, rs.t + ' | pedido: ' + JSON.stringify(f[0]).slice(0, 300));
        await abreArquivos(page, pid);
        await esperaTexto(page, '#aceite-quadro', 'Aprovado pelo cliente em');
        await botaoQuadro(page, 'Anular resposta').click();
        await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
        ok(largura + ' px: janela Anular sem rolagem lateral', await semRolagem(page, '#aceite-motivo'));
        await captura(page.locator('#aceite-motivo'), 'anular-' + largura + '.png');
        await fechaJanela(page);
      } catch (e) {
        ok(largura + ' px: execução', false, e && e.message ? e.message.split('\n')[0] : e);
      } finally {
        if (ctx) await ctx.close().catch(() => {});
      }
    }
  });

  caso('20 (B1) resposta perdida ao fechar; depois de trocar o arquivo, não volta o pedido antigo', async () => {
    const pid = 'p20';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png', 'quarto.png']);
    const [A, B, C] = arqs;
    const { ctx, page } = await novaPagina();
    let fechos = 0;
    // a primeira chamada chega ao servidor, que grava, mas a tela não recebe a resposta
    await page.route('**/api/aceite/fechar', async (route) => {
      if (fechos++ === 0) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, A.id); await marca(page, B.id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    ok('20 resposta perdida: a tela diz sem resposta', await tem(page, '#aceite-erro', SEM_RESPOSTA));
    ok('20 o servidor gravou o nº 1 mesmo sem resposta', (await pedidosDe(pid)).length === 1);
    await page.click('[data-action="aceite-voltar"]');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    await page.uncheck(`input[name=aceite-arq][value="${B.id}"]`);
    await marca(page, C.id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    ok('20 troca de arquivo: erro 409 na janela', await tem(page, '#aceite-erro', 'Outra pessoa mexeu neste projeto', 10000));
    ok('20 troca de arquivo: sem toast de Pedido nº 1 fechado', !(await textoDe(page, '#toast')).includes('Pedido nº 1 fechado.'));
    ok('20 depois do 409 continua um pedido só', (await pedidosDe(pid)).length === 1);
    await esperaTexto(page, '#aceite-janela', 'será cancelado', 10000);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 2 fechado.');
    const L = await pedidosDe(pid);
    ok('20 nº 2 com A e C', L.length === 2 && L[1].estado === 'aberto' && JSON.stringify(L[1].arquivos.map((a) => a.id).sort()) === JSON.stringify([A.id, C.id].sort()),
      L.map((x) => x.n + ':' + x.estado + ':' + (x.arquivos || []).length).join(' '));
    ok('20 nº 1 cancelado', !!L[0] && L[0].estado === 'cancelado', L[0] && L[0].estado);
    await ctx.close();
  });

  caso('21 (D1) resposta atrasada de janela fechada não mexe na janela nova', async () => {
    const pa = 'p21a', pb = 'p21b';
    const arqA = await criaProjeto(pa, 'c1', ['sala.png']);
    const arqB = await criaProjeto(pb, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    let fechos = 0;
    // a primeira confirmação só chega ao servidor quando o teste soltar (com a janela de pb já aberta)
    const segura = portao();
    await page.route('**/api/aceite/fechar', async (route) => {
      if (fechos++ === 0) await segura.promessa;
      await route.continue();
    });
    await abreArquivos(page, pa);
    await abrePedir(page);
    await marca(page, arqA[0].id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await page.waitForFunction(() => /Enviando/.test((document.querySelector('#aceite-janela') || {}).textContent || ''), null, { timeout: 5000 });
    await fechaJanela(page); // Esc com a resposta ainda a caminho
    await abreArquivos(page, pb);
    await abrePedir(page);
    segura.solta(); // a resposta de pa chega agora, com a janela de pb aberta
    await marca(page, arqB[0].id);
    await esperaToast(page, 'Pedido nº 1 fechado.'); // o da primeira janela, que chegou agora
    ok('21 a janela de pb continua viva quando a resposta de pa chega', (await page.locator('#aceite-janela [data-passo=montar]').count()) === 1);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    // ao fechar com sucesso a janela sai e a lista de arquivos volta: o que importa é a janela de pb sair
    await page.waitForSelector('#aceite-janela', { state: 'detached', timeout: 15000 });
    ok('21 pb: o pedido fecha pela própria janela', (await pedidosDe(pb)).length === 1, (await pedidosDe(pb)).length);
    ok('21 pa: um pedido só', (await pedidosDe(pa)).length === 1, (await pedidosDe(pa)).length);
    await ctx.close();
  });

  caso('21b (D1) 409 atrasado de Registrar resposta, Esc, Cancelar em outro pedido funciona', async () => {
    const pc = 'p21c', pd = 'p21d';
    const arqC = await criaProjeto(pc, 'c1', ['sala.png', 'cozinha.png']);
    const arqD = await criaProjeto(pd, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pc, arqC.map((a) => a.id), null);
    await fechaAPI(pd, arqD.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    let entregue409 = false, respostas = 0;
    // a resposta de pc volta 409 dois segundos depois (outra pessoa mexeu no pedido)
    await page.route('**/api/aceite/resposta', async (route) => {
      if (respostas++ === 0) {
        await sleep(2000);
        await route.fulfill({ status: 409, contentType: 'application/json', json: { erro: 'mudou', mensagem: 'Este pedido mudou enquanto você olhava. Confira e tente de novo.' } });
        entregue409 = true;
      } else await route.continue();
    });
    await abreArquivos(page, pc);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await registraOutra(page, { tipo: 'aprovado', quem: 'Bruno Souza', vinculo: 'conjuge', texto: 'Pode seguir, aprovado.' });
    await fechaJanela(page); // Esc com a resposta ainda a caminho
    await abreArquivos(page, pd);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Cancelar pedido').click();
    await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
    for (let i = 0; i < 60 && !entregue409; i++) await sleep(100);
    ok('21b o 409 atrasado chegou com a janela de cancelar aberta', entregue409);
    // depois do 409 passa ACEITE_ESPERA_MS (8 s) mais 0,5 s; só então a pessoa clica em Cancelar, e tem de funcionar
    await sleep(8500);
    await page.fill('#am-motivo', 'Cliente desistiu');
    await page.click('#am-enviar');
    await esperaToast(page, 'Pedido nº 1 cancelado.');
    const L = await pedidosDe(pd);
    ok('21b o botão Cancelar funciona depois do 409 atrasado', L.length === 1 && L[0].estado === 'cancelado', L.map((x) => x.estado).join(','));
    ok('21b pc continua aberto (o 409 não gravou nada)', ((await pedidosDe(pc))[0] || {}).estado === 'aberto');
    await ctx.close();
  });

  caso('22 (D2) 409 por pedido fechado por outra pessoa: o segundo clique passa sem novo 409', async () => {
    const pid = 'p22';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    ok('22 projeto com desenho', !!(await atualDoDesenho(pid)));
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    // a sincronização fica segurada: sem o dado novo, o botão segue desligado com "Atualizando…"
    const segura = portao();
    await page.route(/\/api\/changes/, async (route) => { await segura.promessa; await route.continue(); });
    const r = await fechaAPI(pid, [arqs[0].id], null);
    ok('22 a outra pessoa fechou', r.s === 200, r.t);
    await page.click('#aceite-confirmar');
    await esperaTexto(page, '#aceite-erro', 'Outra pessoa mexeu', 10000);
    ok('22 sem o dado novo: botão desligado', await page.locator('#aceite-fechar').isDisabled());
    ok('22 sem o dado novo: botão com "Atualizando…"', (await textoDe(page, '#aceite-fechar')).trim() === 'Atualizando…', await textoDe(page, '#aceite-fechar'));
    segura.solta();
    // o botão liga quando o dado novo chega (a janela mostra "será cancelado" com o pedido nº 1 já conhecido)
    await page.waitForFunction(() => { const b = document.querySelector('#aceite-fechar'); return !!b && !b.disabled; }, null, { timeout: 5000 });
    await esperaTexto(page, '#aceite-janela', 'será cancelado', 10000);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 2 fechado.');
    const n409 = page.__resp.filter(([u, s]) => u.indexOf('/api/aceite/fechar') >= 0 && s === 409).length;
    ok('22 um 409 só, o segundo clique passa', n409 === 1, n409);
    const L = await pedidosDe(pid);
    ok('22 servidor: nº 2 aberto e nº 1 cancelado', L.length === 2 && L[1].estado === 'aberto' && L[0].estado === 'cancelado', L.map((x) => x.estado).join(','));
    await ctx.close();
  });

  caso('23 (D3) sem desenho: caixa marcada e chega o primeiro .axarq pela API', async () => {
    const pid = 'p23';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png'], undefined, false);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.check('#aceite-sem-desenho');
    const v = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=', fs.readFileSync(FIXTURE));
    ok('23 primeiro .axarq enviado pela API', v.s === 200, v.t);
    const atualId = await atualDoDesenho(pid);
    ok('23 o desenho chegou ao servidor', !!atualId);
    await page.waitForSelector('input[name=aceite-ver]', { timeout: 15000 });
    await page.check(`input[name=aceite-ver][value="${atualId}"]`);
    ok('23 Fechar o pedido ligado com a versão escolhida', !(await page.isDisabled('#aceite-fechar')));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    // a janela foi aberta sem desenho: a versão chegou depois, então a primeira confirmação pode dar 409 ("outra pessoa mexeu");
    // o que não pode é dar 400 (sem desenho e com versão ao mesmo tempo). Depois do 409, a segunda confirmação passa.
    await page.waitForFunction(() => { const e = document.querySelector('#aceite-erro'); return !document.querySelector('#aceite-janela') || (!!e && e.textContent.indexOf('Outra pessoa mexeu') >= 0); }, null, { timeout: 15000 });
    const n400 = page.__resp.filter(([u, s]) => u.indexOf('/api/aceite/fechar') >= 0 && s === 400).length;
    ok('23 nenhuma resposta 400 (sem desenho e versão juntos)', n400 === 0, n400);
    if (await page.locator('#aceite-janela').count()) {
      await page.waitForFunction(() => { const b = document.querySelector('#aceite-fechar'); return !!b && !b.disabled; }, null, { timeout: 15000 });
      await page.click('#aceite-fechar');
      await page.waitForSelector('#aceite-confirmar');
      await page.click('#aceite-confirmar');
    }
    await esperaToast(page, 'Pedido nº 1 fechado.');
    const d = (await pedidosDe(pid))[0] || {};
    ok('23 pedido com desenho (não nulo) na versão escolhida', !!d.desenho && d.desenho.versao === atualId, JSON.stringify(d.desenho));
    await ctx.close();
  });

  caso('24 (D4) klAlteracaoPendente: falso ao abrir, verdadeiro na confirmação e durante o envio', async () => {
    const pid = 'p24';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    ok('24 janela recém-aberta: sem alteração pendente', (await page.evaluate(() => window.klAlteracaoPendente() === false)));
    await marca(page, arqs[0].id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    ok('24 confirmação: alteração pendente', (await page.evaluate(() => window.klAlteracaoPendente() === true)));
    // o envio só termina quando o teste soltar, então dá para olhar o estado "durante o envio"
    const segura = portao();
    await page.route('**/api/aceite/fechar', async (route) => { await segura.promessa; await route.continue(); });
    await page.click('#aceite-confirmar');
    await page.waitForFunction(() => /Enviando/.test((document.querySelector('#aceite-janela') || {}).textContent || ''), null, { timeout: 5000 });
    ok('24 durante o envio: alteração pendente', (await page.evaluate(() => window.klAlteracaoPendente() === true)));
    segura.solta();
    await esperaToast(page, 'Pedido nº 1 fechado.');
    await ctx.close();
  });

  caso('25 (D5) foco dentro da janela ao abrir, ao confirmar e ao voltar', async () => {
    const pid = 'p25';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abrePedir(page);
    ok('25 Pedir: foco dentro da janela', await focoDentro(page, '#aceite-janela'));
    ok('25 Pedir: foco no título da janela', await focoNo(page, 'aceite-titulo'));
    await fechaJanela(page);
    await abreArquivos(page, pid);
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    ok('25 Registrar resposta: foco dentro da janela', await focoDentro(page, '#aceite-resposta'));
    await fechaJanela(page);
    await abreArquivos(page, pid);
    await botaoQuadro(page, 'Cancelar pedido').click();
    await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
    ok('25 Cancelar: foco dentro da janela', await focoDentro(page, '#aceite-motivo'));
    await fechaJanela(page);
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    ok('25 confirmação: foco dentro da janela', await focoDentro(page, '#aceite-janela'));
    ok('25 confirmação: foco no título da janela', await focoNo(page, 'aceite-titulo'));
    await page.click('[data-action="aceite-voltar"]');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('25 depois de Voltar: foco dentro da janela', await focoDentro(page, '#aceite-janela'));
    ok('25 depois de Voltar: foco no título da janela', await focoNo(page, 'aceite-titulo'));
    await ctx.close();
    // tela baixa (390x500): a confirmação passa da altura da janela; a sincronização de outro projeto não pode mexer na rolagem
    const baixa = await novaPagina({ width: 390, height: 500 });
    const pg = baixa.page;
    await abreArquivos(pg, pid);
    await abrePedir(pg);
    await marca(pg, arqs[0].id);
    await pg.click('#aceite-fechar');
    await pg.waitForSelector('#aceite-confirmar');
    const rolou = await pg.evaluate(() => { const m = document.querySelector('#modal .modal'); m.scrollTop = m.scrollHeight; return m.scrollTop; });
    ok('25 390x500: a confirmação passa da janela (a rolagem foi para baixo)', rolou > 0, rolou);
    const outro = 'p25b';
    const sincronizou = pg.waitForResponse(async (r) => {
      if (r.url().indexOf('/api/changes') < 0) return false;
      const corpo = await r.text().catch(() => '');
      return corpo.indexOf('"' + outro + '"') >= 0;
    }, { timeout: 15000 });
    await criaProjeto(outro, 'c2', [], undefined, false);
    await sincronizou;
    await pg.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    const depois = await pg.evaluate(() => { const m = document.querySelector('#modal .modal'); return m ? m.scrollTop : -1; });
    ok('25 390x500: a sincronização de outro projeto não mexe na rolagem', depois === rolou, depois + ' (era ' + rolou + ')');
    ok('25 390x500: a confirmação segue na tela', await pg.locator('#aceite-confirmar').count() === 1);
    await baixa.ctx.close();
  });

  caso('26 (D6) aviso de arquivo que saiu continua visível depois de 2 s', async () => {
    // a versão escolhida não dá para sumir pela API (só com o projeto inteiro); usa-se o arquivo marcado que sai do projeto,
    // que é o mesmo mecanismo do aviso (J.aviso)
    const pid = 'p26';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const [sala, cozinha] = arqs;
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, sala.id); await marca(page, cozinha.id);
    await fechaAPI(pid, [sala.id], null); // outra pessoa fecha antes: a resposta do servidor vai ser 409
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    let confirmou = 0;
    await page.route('**/api/aceite/fechar', async (route) => {
      if (confirmou++ === 0) {
        const r = await route.fetch(); // o servidor responde 409 (o pedido nº 1 é de outra pessoa)
        // o arquivo marcado sai do projeto antes de a tela receber a resposta
        const pr = await colDe('projetos', pid);
        await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, { arquivos: pr.arquivos.filter((a) => a.id !== cozinha.id) }) });
        await route.fulfill({ response: r });
      } else await route.continue();
    });
    await page.click('#aceite-confirmar');
    ok('26 409: a janela mostra o aviso de arquivo que saiu', await tem(page, '#aceite-erro', 'saiu da lista', 10000));
    await sleep(2200);
    ok('26 depois de 2 s o aviso continua visível', await tem(page, '#aceite-erro', 'saiu da lista', 1000));
    await ctx.close();
  });

  caso('27 (D7, D8) 390 px: caixa e nome na mesma linha; sem arquivo elegível, botão Fechar', async () => {
    const pid = 'p27';
    await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina({ width: 390, height: 844 });
    await abreArquivos(page, pid);
    await abrePedir(page);
    const m = await page.evaluate(() => {
      const i = document.querySelector('input[name=aceite-arq]');
      if (!i) return null;
      const lab = i.closest('label');
      const nome = lab && lab.querySelector('b');
      const data = lab && lab.querySelector('.muted');
      const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };
      return { input: r(i), nome: r(nome), data: r(data), label: r(lab) };
    });
    const cy = (b) => b.y + b.h / 2;
    ok('27 390 px: caixa e nome na mesma linha', !!m && !!m.nome && Math.abs(cy(m.input) - cy(m.nome)) < 24, JSON.stringify(m));
    ok('27 390 px: a caixa fica à esquerda do nome', !!m && !!m.nome && m.input.x < m.nome.x, JSON.stringify(m));
    ok('27 390 px: a caixa não estica', !!m && m.input.w < 60, JSON.stringify(m));
    ok('27 390 px: alvo de toque de 40 px de altura ou mais', !!m && m.label.h >= 40, JSON.stringify(m));
    ok('27 390 px: a data fica embaixo do nome', !!m && !!m.data && !!m.nome && m.data.y >= m.nome.y + m.nome.h - 2, JSON.stringify(m));
    await fechaJanela(page);
    // projeto sem arquivo elegível: a janela tem o botão Fechar
    const pid2 = 'p27b';
    await criaProjeto(pid2, 'c1', []);
    await abreArquivos(page, pid2);
    await abrePedir(page);
    ok('27 sem arquivo elegível: botão Fechar', (await page.locator('#aceite-janela [data-action="close-modal"]').count()) === 1);
    await page.click('#aceite-janela [data-action="close-modal"]');
    await sleep(300);
    ok('27 o botão Fechar fecha a janela', (await page.locator('#aceite-janela').count()) === 0);
    await ctx.close();
  });

  caso('28 (D9) envio de arquivo que termina com a janela Pedir aberta não a fecha', async () => {
    const pid = 'p28';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    let envios = 0;
    // o envio só termina quando o teste soltar: a janela Pedir abre enquanto o arquivo ainda sobe
    const segura = portao();
    await page.route(/\/api\/arquivo\?/, async (route) => {
      if (route.request().method() === 'POST' && envios++ === 0) await segura.promessa;
      await route.continue();
    });
    await abreArquivos(page, pid);
    await page.setInputFiles('#arq-in', { name: 'nova.png', mimeType: 'image/png', buffer: crypto.randomBytes(300) });
    await abrePedir(page);
    segura.solta();
    await esperaToast(page, 'arquivo enviado.');
    await sleep(500);
    ok('28 a janela Pedir continua aberta depois do envio', (await page.locator('#aceite-janela [data-passo=montar]').count()) === 1);
    ok('28 a lista de arquivos não substituiu a janela', !(await textoDe(page, '#modal')).includes('Arquivos do projeto'));
    await ctx.close();
  });

  caso('29 resposta 500 uma vez: o clique seguinte manda a MESMA chave', async () => {
    const pid = 'p29';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    const chaves = [];
    let respostas = 0;
    await page.route('**/api/aceite/resposta', async (route) => {
      chaves.push(route.request().postDataJSON().chave);
      if (respostas++ === 0) {
        page.__provocados = 1; // o 500 é provocado pelo teste: não é erro de console
        await route.fulfill({ status: 500, contentType: 'application/json', json: { erro: 'interno', mensagem: 'Erro no servidor.' } });
      } else await route.continue();
    });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await botaoQuadro(page, 'Registrar resposta').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    await registraOutra(page, { tipo: 'aprovado', quem: 'Bruno Souza', vinculo: 'conjuge', texto: 'Pode seguir, aprovado.' });
    ok('29 500: a tela diz sem resposta, sem gravar duas vezes', await tem(page, '#ar-erro', SEM_RESPOSTA_GRAVA));
    await page.click('#ar-enviar');
    await esperaToast(page, 'Resposta registrada.');
    ok('29 duas chamadas à rota', chaves.length === 2, chaves.length);
    ok('29 o clique seguinte manda a mesma chave', chaves.length === 2 && chaves[0] === chaves[1]);
    const L = await pedidosDe(pid);
    ok('29 uma resposta só, pedido aprovado', L.length === 1 && L[0].estado === 'aprovado', L.map((x) => x.estado).join(','));
    await ctx.close();
  });

  caso('30 "Anular": usuário comum na nuvem não vê, administrador vê', async () => {
    const pid = 'p30';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const d = (await pedidosDe(pid))[0];
    const rs = await respondeAPI(d, 'aprovado');
    ok('30 resposta aprovada pela API', rs.s === 200, rs.t);
    for (const admin of [false, true]) {
      const quem = admin ? 'administrador' : 'usuário comum';
      const { ctx, page } = await novaPaginaNuvem(admin);
      await abreArquivos(page, pid);
      await esperaTexto(page, '#aceite-quadro', 'Aprovado pelo cliente em');
      ok('30 ' + quem + ': perfil da nuvem lido', await esperaReq(page, '/api/sessao'));
      if (admin) {
        ok('30 administrador: vê Anular resposta', await page.waitForSelector('#aceite-quadro button[data-action="aceite-anular"]', { timeout: 5000 }).then(() => true, () => false));
      } else {
        await sleep(400);
        ok('30 usuário comum: não vê Anular resposta', (await botaoQuadro(page, 'Anular resposta').count()) === 0);
      }
      await ctx.close();
    }
  });

  caso('31 (S1) anexo que entrou num pedido com a lista aberta: o × velho não o tira do projeto', async () => {
    const pid = 'p31';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    page.on('dialog', (d) => d.accept()); // se o sistema perguntar, a confirmação "sim" não pode apagar o anexo
    await abreArquivos(page, pid);
    ok('31 antes do pedido: × no anexo sala', (await page.locator(`[data-action="arq-del"][data-id="${arqs[0].id}"]`).count()) === 1);
    await fechaAPI(pid, [arqs[0].id], null);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await page.evaluate((s) => document.querySelector(s).click(), `[data-action="arq-del"][data-id="${arqs[0].id}"]`);
    await esperaToast(page, 'não pode ser apagado');
    const pr = await colDe('projetos', pid);
    ok('31 o anexo do pedido continua no projeto', (pr.arquivos || []).some((a) => a.id === arqs[0].id) && (pr.arquivos || []).length === 2, (pr.arquivos || []).length);
    ok('31 a lista reabre', await tem(page, '#modal', 'Arquivos do projeto', 3000));
    await ctx.close();
  });

  caso('32 (item 1) nº 1 anulado, janela Registrar a resposta certa aberta, outra pessoa fecha o nº 2: aviso sem digitar e botão desligado', async () => {
    const pid = 'p32';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const d1 = (await pedidosDe(pid))[0] || {};
    const rs = await respondeAPI(d1, 'aprovado');
    ok('32 nº 1 aprovado pela API', rs.s === 200, rs.t);
    const d1a = (await pedidosDe(pid))[0] || {}; // a resposta muda a versão (v) do pedido: anula com a atual
    const an = await rede('POST', '/api/aceite/anular', { chave: chave(), id: d1a.id, v: d1a.v, motivo: 'Resposta lançada no pedido errado' });
    ok('32 nº 1 anulado pela API', an.s === 200, an.t);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Registrar a resposta certa');
    await botaoQuadro(page, 'Registrar a resposta certa').click();
    await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
    ok('32 janela aberta sem aviso de pedido mais novo', !(await tem(page, '#aceite-resposta', 'já existe um pedido mais novo', 500)));
    const f2 = await fechaAPI(pid, arqs.map((a) => a.id), { id: d1.id, estado: 'anulado' });
    ok('32 outra pessoa fechou o nº 2 pela API', f2.s === 200, f2.t);
    ok('32 aviso "já existe um pedido mais novo" sem digitar', await tem(page, '#aceite-resposta', 'já existe um pedido mais novo', 10000));
    ok('32 botão Registrar desligado', await page.locator('#ar-enviar').isDisabled());
    await ctx.close();
  });

  caso('33 (item 2) valor zerado com a confirmação aberta: volta para montar com o aviso; nada gravado', async () => {
    const pid = 'p33';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.check('#aceite-valor');
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const pr = await colDe('projetos', pid);
    const r = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, { valor: 0 }) });
    ok('33 valor zerado pela API', r.s === 200, r.t);
    await esperaTexto(page, '#aceite-erro', 'O projeto está sem valor. O valor não será mostrado. Confira.', 10000);
    ok('33 volta para montar', (await page.locator('#aceite-janela [data-passo=montar]').count()) === 1);
    ok('33 não está mais na confirmação', (await page.locator('#aceite-janela [data-passo=confirmar]').count()) === 0);
    ok('33 valor desmarcado', !(await page.isChecked('#aceite-valor')));
    ok('33 nada gravado', (await pedidosDe(pid)).length === 0, (await pedidosDe(pid)).length);
    await ctx.close();
  });

  caso('34 (S4) resposta perdida ao fechar; a sincronização traz o nº 1; Voltar não mostra "será cancelado"; reenviar dá um pedido só', async () => {
    const pid = 'p34';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    let fechos = 0;
    // a primeira chamada chega ao servidor, que grava, mas a tela não recebe a resposta
    await page.route('**/api/aceite/fechar', async (route) => {
      if (fechos++ === 0) { await route.fetch(); await route.abort(); } else await route.continue();
    });
    await abreArquivos(page, pid);
    await abrePedir(page);
    for (const a of arqs) await marca(page, a.id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    // a sincronização (/api/changes) que traz o nº 1 para a tela: registrada antes do clique, para não perder a resposta
    const sincronizou = page.waitForResponse(async (r) => {
      if (r.url().indexOf('/api/changes') < 0) return false;
      const corpo = await r.text().catch(() => '');
      return corpo.indexOf('aceitesCliente') >= 0 && corpo.indexOf('"projetoId":"' + pid + '"') >= 0;
    }, { timeout: 15000 });
    await page.click('#aceite-confirmar');
    ok('34 resposta perdida: a tela diz sem resposta', await tem(page, '#aceite-erro', SEM_RESPOSTA));
    ok('34 o servidor gravou o nº 1', (await pedidosDe(pid)).length === 1, (await pedidosDe(pid)).length);
    // a sincronização traz o nº 1 para a tela; depois dela, um instante para a tela aplicar o dado
    await sincronizou;
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    await page.click('[data-action="aceite-voltar"]');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('34 Voltar: "será cancelado" não aparece', !(await textoDe(page, '#aceite-janela')).includes('será cancelado'));
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    await page.click('#aceite-confirmar');
    await esperaToast(page, 'Pedido nº 1 fechado.');
    const L = await pedidosDe(pid);
    ok('34 reenviar: só existe um pedido, o nº 1 aberto', L.length === 1 && L[0].n === 1 && L[0].estado === 'aberto', L.map((x) => x.n + ':' + x.estado).join(' '));
    await ctx.close();
  });

  caso('35 (item 4) resposta presa com o servidor já gravado: a sincronização traz o nº 1, a janela segue "Enviando…" sem "será cancelado"; ao liberar, fecha', async () => {
    const pid = 'p35';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    // o servidor grava o nº 1, mas a resposta fica presa numa promessa até o teste soltar
    const preso = portao();
    await page.route('**/api/aceite/fechar', async (route) => {
      const resp = await route.fetch();
      await preso.promessa;
      await route.fulfill({ response: resp });
    });
    await abreArquivos(page, pid);
    await abrePedir(page);
    for (const a of arqs) await marca(page, a.id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    // a sincronização (/api/changes) que traz o nº 1 para a tela: registrada antes do clique
    const sincronizou = page.waitForResponse(async (r) => {
      if (r.url().indexOf('/api/changes') < 0) return false;
      const corpo = await r.text().catch(() => '');
      return corpo.indexOf('aceitesCliente') >= 0 && corpo.indexOf('"projetoId":"' + pid + '"') >= 0;
    }, { timeout: 15000 });
    await page.click('#aceite-confirmar');
    ok('35 enquanto a resposta está presa, o botão diz "Enviando…"', await tem(page, '#aceite-confirmar', 'Enviando…'));
    await sincronizou;
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    ok('35 o servidor gravou o nº 1', (await pedidosDe(pid)).length === 1, (await pedidosDe(pid)).length);
    const txt = await textoDe(page, '#aceite-janela');
    ok('35 a sincronização chegou e a janela segue "Enviando…"', txt.includes('Enviando…'), txt.slice(0, 200));
    ok('35 sem "será cancelado" durante o envio', !txt.includes('será cancelado'));
    ok('35 botão desligado durante o envio', await page.locator('#aceite-confirmar').isDisabled());
    preso.solta();
    await esperaToast(page, 'Pedido nº 1 fechado.');
    const L = await pedidosDe(pid);
    ok('35 liberada: um pedido só, o nº 1 aberto', L.length === 1 && L[0].n === 1 && L[0].estado === 'aberto', L.map((x) => x.n + ':' + x.estado).join(' '));
    await ctx.close();
  });

  caso('36 (espera encerrada) 409 com o dado novo a tempo, confirmação dentro dos 8 s; outra pessoa fecha o nº 2: confirmar dá 409 de novo e o nº 2 não é cancelado', async () => {
    const pid = 'p36';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    // a sincronização fica segurada: o dado novo só chega quando o teste soltar, depois do 409
    const segura = portao();
    await page.route(/\/api\/changes/, async (route) => { await segura.promessa; await route.continue(); });
    await abrePedir(page);
    await marca(page, arqs[0].id);
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const r = await fechaAPI(pid, [arqs[0].id], null);
    ok('36 a outra pessoa fechou o nº 1', r.s === 200, r.t);
    const d409 = page.waitForResponse((x) => x.url().indexOf('/api/aceite/fechar') >= 0 && x.status() === 409, { timeout: 15000 });
    await page.click('#aceite-confirmar');
    await d409;
    const t409 = Date.now();
    await esperaTexto(page, '#aceite-erro', 'Outra pessoa mexeu', 10000);
    ok('36 409: espera com o botão desligado ("Atualizando…")', (await textoDe(page, '#aceite-fechar')).trim() === 'Atualizando…', await textoDe(page, '#aceite-fechar'));
    segura.solta();
    // o dado novo (nº 1) chega e o botão liga; a pessoa segue para a confirmação dentro dos 8 s da espera
    await page.waitForFunction(() => { const b = document.querySelector('#aceite-fechar'); return !!b && !b.disabled; }, null, { timeout: 5000 });
    await page.click('#aceite-fechar');
    await page.waitForSelector('#aceite-confirmar');
    const ms = Date.now() - t409;
    ok('36 foi à confirmação dentro dos 8 s', ms < 8000, ms + ' ms');
    ok('36 confirmação mostra o nº 1 que será cancelado', await tem(page, '#aceite-janela', 'O pedido nº 1', 4000));
    // outra pessoa fecha o nº 2 pela API (com o nº 1 como visto); a sincronização traz o nº 2 para a confirmação
    const L1 = await pedidosDe(pid);
    ok('36 antes do nº 2 há só o nº 1 aberto', L1.length === 1 && L1[0].estado === 'aberto', L1.map((x) => x.n + ':' + x.estado).join(' '));
    const r2 = await fechaAPI(pid, [arqs[1].id], { id: L1[0].id, estado: 'aberto' });
    ok('36 a outra pessoa fechou o nº 2', r2.s === 200, r2.t);
    await esperaTexto(page, '#aceite-janela', 'O pedido nº 2', 15000);
    ok('36 a confirmação segue aberta depois da sincronização', await page.locator('#aceite-confirmar').count() === 1);
    // confirmar com a releitura do nº 1 não pode fechar por cima do nº 2 que a pessoa não confirmou
    await page.click('#aceite-confirmar');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    ok('36 confirmar de novo dá 409: a mensagem vai à janela', (await textoDe(page, '#aceite-erro')).includes('Outra pessoa mexeu'), await textoDe(page, '#aceite-erro'));
    const n409 = page.__resp.filter(([u, s]) => u.indexOf('/api/aceite/fechar') >= 0 && s === 409).length;
    ok('36 dois 409 ao todo, um por confirmação', n409 === 2, n409);
    const L = await pedidosDe(pid);
    ok('36 servidor: nº 2 segue aberto, nº 1 cancelado pela outra pessoa, nenhum pedido a mais', L.length === 2 && L[1].n === 2 && L[1].estado === 'aberto' && L[0].estado === 'cancelado', L.map((x) => x.n + ':' + x.estado).join(' '));
    await ctx.close();
  });
}

// ---------- execução ----------
async function principal() {
  let srv = null, dados = null;
  try {
    try { browser = await playwright.chromium.launch(); }
    catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return 0; }
    if (!(await portaLivre())) {
      ok('porta ' + PORTA + ' livre', false, 'a porta ' + PORTA + ' já está em uso: feche o servidor que está nela (pode ser de outra execução deste teste) e rode de novo');
      return 1;
    }
    if (CAPT) fs.mkdirSync(CAPT, { recursive: true });
    dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-aceite-tela-'));
    fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
    srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }) });
    let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
    let pronto = false;
    for (let i = 0; i < 100 && !pronto && srv.exitCode === null; i++) { await sleep(200); pronto = (await rede('GET', '/api/all')).s === 200; }
    if (!pronto) throw new Error('servidor não subiu na porta ' + PORTA + ': ' + log.slice(0, 300));
    await casos();
    // casos em 3 grupos: cada grupo roda os seus casos em sequência; os grupos rodam juntos, no mesmo servidor
    const lotes = Array.from({ length: GRUPOS }, () => []);
    casosReg.forEach((c, i) => lotes[i % GRUPOS].push(i));
    const resultados = new Array(casosReg.length);
    await Promise.all(lotes.map(async (lote) => { for (const i of lote) resultados[i] = await rodaCaso(casosReg[i]); }));
    console.log('saída dos casos (em ordem, grupos em paralelo: ' + lotes.map((l) => l.length).join('/') + ' casos)');
    for (const lin of resultados) for (const l of lin) console.log(l);
    ok('19 zero erro de JavaScript (e de rede fora dos provocados)', erros.length === 0, erros.slice(0, 8).join(' | '));
  } catch (e) {
    ok('execução do teste', false, e && e.stack ? e.stack : e);
  } finally {
    for (const c of contextos) await c.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (srv) {
      srv.kill();
      await new Promise((r) => { if (srv.exitCode !== null) return r(); srv.once('exit', r); setTimeout(r, 3000); });
    }
    if (dados) fs.rmSync(dados, { recursive: true, force: true });
  }
  console.log('resumo: ' + passou + ' passou, ' + falhas + ' falhou');
  return falhas ? 1 : 0;
}

principal().then((c) => process.exit(c));
