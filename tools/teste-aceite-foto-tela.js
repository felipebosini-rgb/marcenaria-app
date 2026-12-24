// Foto da conversa e pessoas do pedido na tela (contrato PR 4, Parte U): a janela "Registrar resposta" (bloco "Foto da
// conversa"), a janela "Pedir aprovação" (quem mais pode responder), a confirmação, "Enviar ao cliente", o histórico e a
// caixa "Antes de iniciar a produção" (frase de quem respondeu fora da lista). Num Chromium sem janela (Playwright).
// Sobe o servidor do computador na porta fixa 21410; a 21411 é só conferida livre (nenhum caso desta parte usa a nuvem).
// Se alguma das portas já estiver ocupada, falha com aviso. Os casos rodam em 3 grupos paralelos no mesmo servidor:
// cada caso tem o seu contexto de navegador e os seus projetos.
// Precisa do Playwright (não entra no CI): sem ele ou sem Chromium, diz NÃO EXECUTADO e sai com 0; com falha, sai com 1.
// Uso: NODE_PATH=$(npm root -g) node tools/teste-aceite-foto-tela.js
'use strict';
const { spawn } = require('child_process');
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }

const RAIZ = path.join(__dirname, '..');
const PORTA = 21410, PORTA_NUVEM = 21411;
const URL_LOCAL = 'http://127.0.0.1:' + PORTA + '/';
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
const GRUPOS = 3;
// PNG de 1 pixel: a foto de teste (o servidor só guarda os bytes e confere a extensão)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const erros = [];
const contextos = [];
const pilha = new AsyncLocalStorage(); // a saída de cada caso fica guardada e sai em ordem no fim
const casosReg = [];
const procs = [];
const pastas = [];
let browser = null;

const ok = (nome, cond, detalhe) => {
  if (cond) passou++; else falhas++;
  const linha = (cond ? 'PASSOU ' : 'FALHOU ') + nome + (!cond && detalhe !== undefined ? ' → ' + String(detalhe).slice(0, 400) : '');
  const st = pilha.getStore();
  if (st) st.lin.push(linha); else console.log(linha);
};
// registra um caso; os casos rodam depois, em grupos paralelos
function caso(nome, fn) { casosReg.push({ nome, fn }); }
// roda um caso isolado: uma exceção vira falha desse caso e os outros continuam
async function rodaCaso(c) {
  const st = { lin: [] };
  const t0 = Date.now();
  await pilha.run(st, async () => {
    try { await c.fn(); } catch (e) { ok(c.nome.split(' ')[0] + ' (execução)', false, e && e.message ? e.message.split('\n')[0] : e); }
  });
  st.lin.push('  tempo do caso ' + c.nome.split(' ')[0] + ': ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  return st.lin;
}
const chave = () => 'op' + crypto.randomBytes(12).toString('hex');
const pad2 = (n) => String(n).padStart(2, '0');

// ---------- textos e datas, como a tela escreve (contrato PR 3) ----------
const TXT = {
  nenhum: 'Não há aprovação do cliente registrada.',
  igual: (dmAprov, n) => '✓ Aprovado pelo cliente em ' + dmAprov + ', pedido nº ' + n + '. O desenho é o mesmo.',
};
const SELO = { igual: 'Aprovado pelo cliente' };
const FORA = 'Quem respondeu não estava na lista do pedido.';
const dm = (iso) => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1); };

// ---------- servidor e API ----------
function portaLivre(porta) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(porta, '127.0.0.1');
  });
}
// pedido HTTP ao servidor do computador (corpo JSON, o resto como veio)
function redeP(porta, metodo, caminho, corpo, cabecalhos) {
  return new Promise((res) => {
    const h = Object.assign({}, cabecalhos || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; if (!h['content-type']) h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const c = []; rs.on('data', (d) => c.push(d));
      rs.on('end', () => { const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } res({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => res({ s: 0, j: null, t: e.message, h: {} }));
    rq.end(b || undefined);
  });
}
const rede = (metodo, caminho, corpo) => redeP(PORTA, metodo, caminho, corpo, {});
const tudo = async () => (await rede('GET', '/api/all')).j || {};
const colDe = async (col, id) => (((await tudo()).cols || {})[col] || {})[id] || null;
// os pedidos do projeto, na ordem do número (a chave da coleção vira id)
async function pedidosDe(pid) {
  const cols = (await tudo()).cols || {};
  return Object.entries(cols.aceitesCliente || {})
    .map(([id, d]) => (d ? Object.assign({ id }, d) : d))
    .filter((d) => d && d.projetoId === pid)
    .sort((a, b) => a.n - b.n);
}
const ultimo = async (pid) => { const L = await pedidosDe(pid); return L[L.length - 1] || null; };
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
// cria o projeto com as imagens e o desenho do Axiordos (versão atual)
async function criaProjeto(pid, clienteId, nomes, valor) {
  const arqs = [];
  for (const n of nomes) arqs.push(await enviaArquivo(n));
  const r = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: 'Projeto ' + pid, clienteId, valor: valor === undefined ? 18500 : valor, status: 'orcamento', arquivos: arqs } });
  if (r.s !== 200) throw new Error('projeto ' + pid + ': ' + r.s + ' ' + r.t);
  const v = await rede('POST', '/api/axiordos/versao?projetoId=' + encodeURIComponent(pid) + '&base=', fs.readFileSync(FIXTURE));
  if (v.s !== 200) throw new Error('desenho ' + pid + ': ' + v.s + ' ' + v.t);
  await atualDoDesenho(pid);
  return arqs;
}
// fecha um pedido novo pela API, com as pessoas dadas (o cliente entra sozinho, como o servidor faz)
async function fecha(pid, pessoas) {
  const pr = await colDe('projetos', pid);
  const ult = await ultimo(pid);
  const ax = await atualDoDesenho(pid, 5);
  const r = await rede('POST', '/api/aceite/fechar', { chave: chave(), projetoId: pid, arquivos: (pr.arquivos || []).map((a) => a.id), versao: ax, semDesenho: !ax,
    mostraValor: true, pessoas: pessoas || [], observacao: '', ultimoVisto: ult ? { id: ult.id, estado: ult.estado } : null, atualVista: ax, valorVisto: pr.valor });
  if (r.s !== 200) throw new Error('pedido ' + pid + ': ' + r.s + ' ' + r.t);
  return r;
}
// muda campos do projeto pela API (o resto do projeto fica como está)
async function mudaProjeto(pid, campos) {
  const pr = await colDe('projetos', pid);
  return rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, campos) });
}
// resposta do pedido de maior número, pela API: pessoa 'outra' (fora da lista) ou o índice de doc.pessoas
async function respondeComo(pid, pessoa) {
  const d = await ultimo(pid);
  if (!d) throw new Error('sem pedido em ' + pid);
  const corpo = { chave: chave(), id: d.id, v: d.v, tipo: 'aprovado', pessoa, canal: 'whatsapp', respondeuEm: new Date(Date.now() - 60000).toISOString(),
    textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true, semComprovante: 'Mandou por áudio' };
  if (pessoa === 'outra') { corpo.quem = 'Bruno Souza'; corpo.vinculo = 'conjuge'; }
  return rede('POST', '/api/aceite/resposta', corpo);
}

// ---------- navegador ----------
// falhas de rede provocadas pelo próprio teste (caso sem conexão) e fonts.css ficam de fora
function ignorado(m) {
  const u = (m.location() && m.location().url) || '';
  const t = m.text();
  if (u.indexOf('fonts.css') >= 0 || t.indexOf('fonts.css') >= 0) return true;
  if (/net::ERR_INTERNET_DISCONNECTED/.test(t)) return true;
  // respostas de erro que os casos provocam de propósito (409, 422, 404 e 500 nas rotas da foto)
  if (/Failed to load resource/.test(t) && /\/api\/aceite\/|\/api\/arquivo|\/arquivo\//.test(u)) return true;
  return false;
}
// uma página do computador; as perguntas do navegador são aceitas e guardadas em page.__dialogos
async function novaPagina(vp) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  contextos.push(ctx);
  const page = await ctx.newPage();
  page.__dialogos = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !ignorado(m)) erros.push('console: ' + m.text()); });
  page.on('dialog', (d) => { page.__dialogos.push(d.message()); d.accept(); });
  await page.goto(URL_LOCAL);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
  return { ctx, page };
}
// registra as chamadas de escrita ao servidor (POST, PUT, DELETE) na ordem em que saíram da página, e as leituras de
// /api/changes (page.__sinc): cada resposta guarda o texto (t), o número da leitura (n) e quantas leituras já tinham
// começado quando ela chegou (ate). Ligar antes de abrir a janela.
function gravaRede(page) {
  page.__req = [];
  page.__sinc = [];
  page.__leituras = 0;
  page.on('request', (r) => {
    let p = '';
    try { p = new URL(r.url()).pathname; } catch (e) { return; }
    if (p === '/api/changes') r.__n = ++page.__leituras;
    if (r.method() === 'GET' || p.indexOf('/api/') !== 0) return;
    let corpo = '';
    try { corpo = r.postData() || ''; } catch (e) { corpo = ''; }
    page.__req.push({ m: r.method(), p: p, body: corpo });
  });
  page.on('response', async (r) => {
    let p = '';
    try { p = new URL(r.url()).pathname; } catch (e) { return; }
    if (p !== '/api/changes') return;
    const e = { t: null, n: r.request().__n, ate: page.__leituras };
    page.__sinc.push(e); // a entrada entra já na ordem de chegada; o texto vem em seguida
    try { e.t = await r.text(); } catch (err) { e.t = ''; }
  });
}
const reqs = (page, m, p) => page.__req.filter((x) => x.m === m && x.p === p);
const uploads = (page) => reqs(page, 'POST', '/api/arquivo');
const respostas = (page) => reqs(page, 'POST', '/api/aceite/resposta');
const apagados = (page) => page.__req.filter((x) => x.m === 'DELETE' && x.p.indexOf('/api/arquivo/') === 0);
const idDoApagado = (x) => x.p.split('/').pop();
const corpoDe = (x) => { try { return JSON.parse(x.body || 'null') || {}; } catch (e) { return {}; } };
const indiceDe = (page, m, p) => page.__req.findIndex((x) => x.m === m && x.p === p);
async function clica(page, sel) {
  await page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('sem ' + s); el.click(); }, sel);
}
async function fechaModal(page) {
  await clica(page, '#modal [data-action="close-modal"]');
  try { await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }); return true; } catch (e) { return false; }
}
async function abreProjetos(page) { await clica(page, '#tab-projetos'); }
async function esperaCartao(page, pid) {
  await page.waitForFunction((p) => Array.from(document.querySelectorAll('.pcard')).some((c) => c.querySelector('[data-id="' + p + '"]')), pid, { timeout: 15000 });
}
async function abreArquivos(page, pid) {
  await abreProjetos(page);
  const sel = '[data-action="arquivos"][data-id="' + pid + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await page.waitForSelector('#aceite-quadro[data-p="' + pid + '"]', { timeout: 15000 });
}
// formulário do projeto com a etapa em Produção (a caixa aparece no formulário)
async function abreProducao(page, pid) {
  await abreProjetos(page);
  const sel = '[data-action="editar-projeto"][data-id="' + pid + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await page.waitForFunction(() => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === 'Editar projeto'; }, null, { timeout: 10000 });
  await page.selectOption('#f-st', 'producao');
  await page.waitForSelector('#w-avisos #avisos-produzir', { timeout: 15000 });
}
// a caixa como a tela a mostra: as linhas (id e texto sem os botões)
const caixaDe = (page) => page.evaluate(() => {
  const b = document.getElementById('avisos-produzir');
  if (!b) return null;
  return {
    linhas: Array.from(b.querySelectorAll('[data-aviso]')).map((p) => {
      const c = p.cloneNode(true);
      c.querySelectorAll('button').forEach((x) => x.remove());
      return { id: p.getAttribute('data-aviso'), txt: c.textContent.replace(/\s+/g, ' ').trim() };
    }),
  };
});
// espera a linha com este id ter este trecho de texto na caixa
async function esperaLinha(page, id, trecho, tempo) {
  try {
    await page.waitForFunction(([i, t]) => {
      const b = document.getElementById('avisos-produzir');
      const p = b && b.querySelector('[data-aviso="' + i + '"]');
      return !!p && p.textContent.replace(/\s+/g, ' ').indexOf(t) >= 0;
    }, [id, trecho], { timeout: tempo || 10000 });
    return true;
  } catch (e) { return false; }
}
// o selo do cartão do projeto (texto)
async function esperaSelo(page, pid, txt, tempo) {
  try {
    await page.waitForFunction(([p, t]) => {
      const c = Array.from(document.querySelectorAll('.pcard')).find((x) => x.querySelector('[data-id="' + p + '"]'));
      if (!c) return false;
      const s = c.matches('[data-aceite-selo]') ? c : c.querySelector('[data-aceite-selo]');
      return !!s && s.textContent.replace(/\s+/g, ' ').trim() === t;
    }, [pid, txt], { timeout: tempo || 10000 });
    return true;
  } catch (e) { return false; }
}
// texto normalizado de um elemento ('' se não existe)
const textoDe = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }, sel);
const existe = (page, sel) => page.evaluate((s) => !!document.querySelector(s), sel);
const desabilitado = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.disabled; }, sel);
const valorDe = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e ? e.value : null; }, sel);
// espera (até o tempo) a condição da página (texto dentro de um elemento)
async function esperaTexto(page, sel, trecho, tempo) {
  try {
    await page.waitForFunction(([s, t]) => { const e = document.querySelector(s); return !!e && e.textContent.replace(/\s+/g, ' ').indexOf(t) >= 0; }, [sel, trecho], { timeout: tempo || 10000 });
    return true;
  } catch (e) { return false; }
}
async function esperaHabilitado(page, sel, tempo) {
  try {
    await page.waitForFunction((s) => { const e = document.querySelector(s); return !!e && !e.disabled; }, sel, { timeout: tempo || 15000 });
    return true;
  } catch (e) { return false; }
}
// espera (até o tempo) que fn, assíncrona, devolva true; confere a cada 100 ms, sem tempo fixo
async function esperaCond(fn, tempo) {
  for (let i = 0; i < Math.ceil((tempo || 10000) / 100); i++) { if (await fn()) return true; await sleep(100); }
  return false;
}
// a página não rola de lado, e o elemento não passa da largura da tela ou da caixa dele
const cabeNaTela = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const semRolagemDe = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return !!e && e.scrollWidth <= e.clientWidth + 1; }, sel);
const cabeNaTelaEl = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= window.innerWidth + 1; }, sel);

// ---------- janela Registrar resposta (Parte T) ----------
// abre a janela pelo botão "Registrar resposta" do quadro de Arquivos do pedido aberto
async function abreResponder(page, pid) {
  await abreArquivos(page, pid);
  const d = await ultimo(pid);
  const sel = '[data-action="aceite-responder"][data-id="' + d.id + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await page.waitForSelector('#aceite-resposta [data-passo=resposta]', { timeout: 15000 });
}
// o básico de uma resposta: aprovou, quem respondeu (padrão: outra pessoa), canal, texto e as duas confirmações
async function preencheBase(page, o) {
  o = o || {};
  await page.check('input[name="ar-tipo"][value="aprovado"]');
  if (o.pessoa === undefined || o.pessoa === 'outra') {
    await page.check('input[name="ar-pessoa"][value="outra"]');
    await page.fill('#ar-quem', 'Bruno Souza');
    await page.selectOption('#ar-vinc', 'conjuge');
  }
  await page.selectOption('#ar-canal', o.canal || 'whatsapp');
  await page.fill('#ar-texto', o.texto === undefined ? 'Pode seguir' : o.texto);
  await page.check('#ar-c1');
  await page.check('#ar-c2');
}
const fotoPng = (nome) => ({ name: nome || 'conversa.png', mimeType: 'image/png', buffer: PNG });
// escolhe a foto pelo campo (a foto só sobe no Registrar; aqui só fica na janela)
async function anexaFoto(page, nome) {
  await page.setInputFiles('#ar-foto', fotoPng(nome));
  await page.waitForSelector('#aceite-foto-tirar', { timeout: 10000 });
}
// o título do bloco da foto (o h3 que começa com "Foto da conversa")
const tituloFoto = (page) => page.evaluate(() => {
  const h = Array.from(document.querySelectorAll('#aceite-resposta h3')).find((x) => x.textContent.indexOf('Foto da conversa') === 0);
  return h ? h.textContent.trim() : null;
});

// ---------- casos ----------
// a tela só sabe da mudança depois que a leitura de /api/changes chega e é aplicada. As funções da tela não são globais,
// então a sincronia se observa pela rede (page.__sinc, ligado por gravaRede): docs da coleção no JSON da resposta
// (ops, ou o recorte inteiro em cols)
function docsNaResposta(t, coll, id) {
  let j = null;
  try { j = JSON.parse(t); } catch (e) { return []; }
  const out = [];
  if (j && Array.isArray(j.ops)) for (const o of j.ops) if (o && o.coll === coll && o.id === id && o.doc) out.push(o.doc);
  if (j && j.cols && j.cols[coll] && j.cols[coll][id]) out.push(j.cols[coll][id]);
  return out;
}
// marcas de esperaSincronia: a resposta traz o pedido com este id e este "v" (o texto tem o id, e o JSON confere a versão)
const pedidoNaSincronia = (id, v) => (t) => t.indexOf(id) >= 0 && docsNaResposta(t, 'aceitesCliente', id).some((d) => Number(d.v) === Number(v));
const projetoNaSincronia = (id) => (t) => t.indexOf(id) >= 0 && docsNaResposta(t, 'projetos', id).length > 0;
// pede a sincronização (KlNet.agora) até uma resposta de /api/changes trazer a marca; depois espera MAIS UMA leitura que
// começou depois de essa resposta chegar: só então a tela já aplicou a mudança. Sem as duas, devolve false.
async function esperaSincronia(page, marca) {
  return esperaCond(async () => {
    await page.evaluate(() => window.KlNet.agora());
    const ach = page.__sinc.find((e) => e.t && marca(e.t));
    return !!ach && page.__sinc.some((f) => f.t && f.n > ach.ate);
  }, 20000);
}
async function casos() {
  await criaCliente('c1', 'Ana Souza', '(11) 99999-0000');

  caso('1 WhatsApp: foto ou motivo obrigatório (Registrar desligado, frase do aviso, motivo de espaços não vale, motivo de 201 letras: a tela barra e não envia); pessoalmente sem os dois registra (200) e o rótulo diz (opcional)', async () => {
    const pid = 'f1';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    ok('1 WhatsApp sem foto: o título diz "Foto da conversa" (sem "opcional")', (await tituloFoto(page)) === 'Foto da conversa', await tituloFoto(page));
    await page.click('#ar-enviar');
    ok('1 WhatsApp sem foto e sem motivo: Registrar não grava, só mostra a frase', respostas(page).length === 0);
    ok('1 WhatsApp sem foto e sem motivo: a frase de falta aparece', await esperaTexto(page, '#ar-falta', 'Anexe a foto da conversa ou escreva por que não tem.'));
    await page.fill('#ar-semfoto', '   ');
    await page.click('#ar-enviar');
    ok('1 motivo só com espaços: Registrar não grava e mostra a frase', respostas(page).length === 0 && (await esperaTexto(page, '#ar-falta', 'Anexe a foto da conversa ou escreva por que não tem.')));
    await page.fill('#ar-semfoto', 'a'.repeat(201));
    ok('1 o campo do motivo corta em 200 letras ao digitar', (await valorDe(page, '#ar-semfoto')).length === 200);
    // 201 letras só entram forçando o valor pelo DOM (o campo corta ao digitar): a tela barra antes de subir nada
    await page.evaluate(() => { const c = document.querySelector('#ar-semfoto'); c.value = 'a'.repeat(201); c.dispatchEvent(new Event('input', { bubbles: true })); });
    ok('1 motivo de 201 letras: a tela mostra a frase de limite', await esperaTexto(page, '#ar-falta', 'O motivo de não ter comprovante leva até 200 letras.'));
    await page.click('#ar-enviar');
    ok('1 motivo de 201 letras: a janela segue com a frase, sem envio', await esperaTexto(page, '#ar-erro', 'O motivo de não ter comprovante leva até 200 letras.'));
    ok('1 motivo de 201 letras: nada subiu nem foi gravado', uploads(page).length === 0 && respostas(page).length === 0 && (await ultimo(pid)).estado === 'aberto', JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    await page.fill('#ar-semfoto', 'Cliente não mandou print');
    await esperaHabilitado(page, '#ar-enviar');
    await page.selectOption('#ar-canal', 'pessoalmente');
    ok('1 pessoalmente: o título diz "(opcional)"', (await tituloFoto(page)) === 'Foto da conversa (opcional)', await tituloFoto(page));
    await page.fill('#ar-semfoto', '');
    ok('1 pessoalmente sem foto e sem motivo: Registrar ligado', await esperaHabilitado(page, '#ar-enviar'));
    await page.click('#ar-enviar');
    const gravou = await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000);
    ok('1 pessoalmente sem foto e sem motivo: registra (200)', gravou);
    const b = corpoDe(respostas(page)[0] || {});
    ok('1 pessoalmente: a única resposta enviada é esta (o de 201 letras não saiu)', respostas(page).length === 1);
    ok('1 pessoalmente: o corpo não leva comprovante nem motivo', b.canal === 'pessoalmente' && b.comprovante === undefined && b.semComprovante === undefined, JSON.stringify(b));
    await ctx.close();
  });

  caso('2 foto só sobe no Registrar (nenhum POST antes); registra com o comprovante; histórico mostra "Ver" e o arquivo abre', async () => {
    const pid = 'f2';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'conversa.png');
    ok('2 a foto aparece na janela com o nome e o Tirar', (await textoDe(page, '#aceite-resposta')).indexOf('conversa.png') >= 0 && (await existe(page, '#aceite-foto-tirar')));
    ok('2 antes de Registrar nenhum POST ao servidor', page.__req.length === 0, JSON.stringify(page.__req));
    await page.click('#ar-enviar');
    ok('2 Registrar: o pedido fica aprovado', await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000));
    ok('2 a foto sobe antes da resposta (uma vez)', uploads(page).length === 1 && respostas(page).length === 1 && indiceDe(page, 'POST', '/api/arquivo') < indiceDe(page, 'POST', '/api/aceite/resposta'));
    const b = corpoDe(respostas(page)[0]);
    const d = await ultimo(pid);
    ok('2 a resposta leva o id da foto, e o pedido guarda o mesmo id', !!b.comprovante && !!d.resposta && !!d.resposta.comprovante && d.resposta.comprovante.id === b.comprovante, JSON.stringify([b.comprovante, d.resposta && d.resposta.comprovante]));
    await page.waitForSelector('#aceite-quadro[data-p="' + pid + '"]', { timeout: 15000 });
    await page.waitForSelector('#aceite-quadro details summary', { timeout: 15000 });
    await clica(page, '#aceite-quadro details summary');
    await page.waitForSelector('#aceite-quadro a[href*="foto-da-conversa"]', { timeout: 10000 });
    ok('2 histórico: "Foto da conversa" com o link "Ver" (nova aba, noopener)', await page.evaluate(() => {
      const a = document.querySelector('#aceite-quadro a[href*="foto-da-conversa"]');
      return !!a && a.textContent.trim() === 'Ver' && a.getAttribute('target') === '_blank' && /noopener/.test(a.getAttribute('rel') || '');
    }));
    ok('2 o link "Ver" termina com a extensão da foto (.png, vinda do id)', await page.evaluate(() => {
      const a = document.querySelector('#aceite-quadro a[href*="foto-da-conversa"]');
      return !!a && /nome=foto-da-conversa\.png(&|$)/.test(decodeURIComponent(a.getAttribute('href') || ''));
    }));
    ok('2 histórico: o texto "Foto da conversa" aparece no quadro', (await textoDe(page, '#aceite-quadro')).indexOf('Foto da conversa') >= 0);
    const abre = await page.evaluate(async () => {
      const a = document.querySelector('#aceite-quadro a[href*="foto-da-conversa"]');
      const r = await fetch(a.getAttribute('href'));
      const bytes = await r.arrayBuffer();
      return { s: r.status, n: bytes.byteLength };
    });
    ok('2 o link "Ver" abre o arquivo (200, o mesmo tamanho da foto)', abre.s === 200 && abre.n === PNG.length, JSON.stringify(abre));
    await ctx.close();
  });

  caso('3 409 da resposta: o arquivo recusado é apagado (DELETE visto e GET 404); a nova tentativa sobe a foto de novo e registra', async () => {
    const pid = 'f3';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let recusas = 0;
    await page.route('**/api/aceite/resposta', (rota) => {
      if (recusas === 0) {
        recusas++;
        return rota.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ erro: 'estado', mensagem: 'Este pedido mudou enquanto você olhava. Confira e tente de novo.' }) });
      }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'recusada.png');
    await page.click('#ar-enviar');
    const apagou = await esperaCond(() => apagados(page).length >= 1, 10000);
    ok('3 409: a foto recusada é apagada (DELETE visto)', apagou, JSON.stringify(page.__req));
    const id = apagou ? idDoApagado(apagados(page)[0]) : '';
    ok('3 409: o DELETE leva o id da foto que foi ao pedido', !!id && id === corpoDe(respostas(page)[0]).comprovante, id);
    const st = await page.evaluate(async (i) => (await fetch('/arquivo/' + encodeURIComponent(i))).status, id);
    ok('3 409: a foto apagada responde 404', st === 404, String(st));
    ok('3 409: a janela mostra o aviso e a foto segue escolhida', (await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou enquanto você olhava.')) && (await existe(page, '#aceite-foto-tirar')));
    ok('3 409: Registrar volta a ligar depois da espera', await esperaHabilitado(page, '#ar-enviar', 20000));
    await page.click('#ar-enviar');
    const reg = await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000);
    ok('3 a nova tentativa sobe outra foto e registra', reg && uploads(page).length === 2 && respostas(page).length === 2, JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    const b2 = corpoDe(respostas(page)[1] || {});
    ok('3 a resposta que deu certo leva o id da foto nova, não o da recusada', !!b2.comprovante && b2.comprovante !== id, JSON.stringify(b2.comprovante));
    await ctx.close();
  });

  caso('4 sem resposta (rede) e 500: a foto não é apagada, o id e a chave ficam; a nova tentativa não sobe outra foto nem grava duas vezes', async () => {
    const pid = 'f4';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let n = 0;
    await page.route('**/api/aceite/resposta', (rota) => {
      n++;
      if (n === 1) return rota.abort('internetdisconnected');
      if (n === 2) return rota.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'falha', mensagem: 'Falha no servidor.' }) });
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'sem-resposta.png');
    await page.click('#ar-enviar');
    ok('4 sem resposta: a janela diz que não gravou duas vezes', (await esperaCond(() => respostas(page).length === 1, 10000)) && (await esperaTexto(page, '#aceite-resposta', 'Sem resposta do servidor. Clique de novo: não grava duas vezes.')));
    ok('4 sem resposta: nenhuma foto apagada', apagados(page).length === 0, JSON.stringify(apagados(page)));
    ok('4 sem resposta: a foto segue na janela', await existe(page, '#aceite-foto-tirar'));
    await esperaHabilitado(page, '#ar-enviar');
    await page.click('#ar-enviar');
    await esperaCond(() => respostas(page).length === 2, 10000);
    ok('4 erro 500: a janela mostra o aviso de que não gravou duas vezes', await esperaTexto(page, '#aceite-resposta', 'Sem resposta do servidor. Clique de novo: não grava duas vezes.'));
    ok('4 erro 500: nenhuma foto apagada', apagados(page).length === 0);
    await esperaHabilitado(page, '#ar-enviar');
    await page.click('#ar-enviar');
    ok('4 terceira tentativa: o pedido fica aprovado', await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000));
    const bodies = respostas(page).map(corpoDe);
    ok('4 as três tentativas levam a mesma chave', bodies.length === 3 && bodies.every((b) => !!b.chave && b.chave === bodies[0].chave), JSON.stringify(bodies.map((b) => b.chave)));
    ok('4 as três tentativas levam o mesmo comprovante', bodies.length === 3 && !!bodies[0].comprovante && bodies.every((b) => b.comprovante === bodies[0].comprovante));
    ok('4 só uma foto subiu', uploads(page).length === 1, uploads(page).length);
    ok('4 nenhuma foto foi apagada (ficou presa ao pedido)', apagados(page).length === 0);
    await ctx.close();
  });

  caso('5 subida com erro não registra (500 com a mensagem do servidor; sem conexão); arquivo de outro tipo é recusado e não fica guardado', async () => {
    const pid = 'f5';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let n = 0;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() !== 'POST') return rota.continue();
      n++;
      if (n === 1) return rota.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'falha', mensagem: 'O servidor não recebeu a foto.' }) });
      if (n === 2) return rota.abort('internetdisconnected');
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await page.setInputFiles('#ar-foto', { name: 'conversa.txt', mimeType: 'text/plain', buffer: Buffer.from('oi') });
    ok('5 tipo recusado: "Use uma foto (JPG, PNG ou WebP) ou um PDF."', await esperaTexto(page, '#aceite-resposta', 'Use uma foto (JPG, PNG ou WebP) ou um PDF.'));
    ok('5 tipo recusado: nada fica guardado (o campo de anexar continua)', (await existe(page, '#ar-foto')) && !(await existe(page, '#aceite-foto-tirar')));
    ok('5 tipo recusado: nenhum envio', uploads(page).length === 0);
    await anexaFoto(page, 'conversa.png');
    await page.click('#ar-enviar');
    ok('5 500 na foto: a mensagem do servidor aparece', await esperaTexto(page, '#aceite-resposta', 'O servidor não recebeu a foto.'));
    ok('5 500 na foto: nada registrado', respostas(page).length === 0);
    ok('5 500 na foto: a foto segue escolhida e Registrar volta a ligar', (await existe(page, '#aceite-foto-tirar')) && (await esperaHabilitado(page, '#ar-enviar')));
    await page.click('#ar-enviar');
    ok('5 falha sem resposta com a rede no ar: a frase nova, no banner', await esperaTexto(page, '#ar-erro .banner', 'Não foi possível enviar a foto. Tente de novo ou escolha o arquivo outra vez.'));
    ok('5 falha da foto com a rede no ar: nada registrado', respostas(page).length === 0);
    await esperaHabilitado(page, '#ar-enviar');
    await page.click('#ar-enviar');
    ok('5 com a rede de volta: sobe a foto e registra', await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000) && respostas(page).length === 1);
    ok('5 a foto subiu três vezes no total (uma recusada no servidor, uma sem rede, uma certa)', uploads(page).length === 3, uploads(page).length);
    await ctx.close();
  });

  caso('6 janela fechada no meio da subida: a foto que acabou de subir é apagada e nada é registrado', async () => {
    const pid = 'f6';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'fechada.png');
    await page.click('#ar-enviar');
    ok('6 a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    ok('6 a janela fechou no meio da subida', await fechaModal(page));
    await segurada.continue();
    ok('6 a foto que subiu com a janela fechada é apagada (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('6 nada registrado: nenhum POST da resposta', respostas(page).length === 0);
    ok('6 o pedido continua aberto', (await ultimo(pid)).estado === 'aberto');
    ok('6 toast: "A resposta do pedido nº 1 não foi registrada: a janela foi fechada antes de a foto terminar de subir."', await esperaTexto(page, '#toast', 'A resposta do pedido nº 1 não foi registrada: a janela foi fechada antes de a foto terminar de subir.'), await textoDe(page, '#toast'));
    const id = apagados(page).length ? idDoApagado(apagados(page)[0]) : '';
    const st = await page.evaluate(async (i) => (await fetch('/arquivo/' + encodeURIComponent(i))).status, id);
    ok('6 a foto apagada responde 404', st === 404, String(st));
    await ctx.close();
  });

  caso('7 Tirar: sem envio não apaga nada; com a foto já subida (rede caiu na resposta), Tirar apaga o arquivo e a foto nova sobe no lugar', async () => {
    const pid = 'f7';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let n = 0;
    await page.route('**/api/aceite/resposta', (rota) => {
      n++;
      if (n === 1) return rota.abort('internetdisconnected');
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'primeira.png');
    await page.click('#aceite-foto-tirar');
    ok('7 Tirar antes do envio: o campo de anexar volta', await existe(page, '#ar-foto') && !(await existe(page, '#aceite-foto-tirar')));
    ok('7 Tirar antes do envio: nada enviado nem apagado', uploads(page).length === 0 && apagados(page).length === 0);
    await anexaFoto(page, 'segunda.png');
    await page.click('#ar-enviar');
    ok('7 a resposta caiu na rede: a janela mostra o aviso', await esperaTexto(page, '#aceite-resposta', 'Sem resposta do servidor'));
    await page.click('#aceite-foto-tirar');
    const apagou = await esperaCond(() => apagados(page).length >= 1, 10000);
    const idPreso = corpoDe(respostas(page)[0]).comprovante;
    ok('7 Tirar com a foto já subida apaga o arquivo antigo (DELETE do id que foi na resposta)', apagou && apagados(page).length === 1 && idDoApagado(apagados(page)[0]) === idPreso, JSON.stringify(apagados(page).map((x) => x.p)));
    await anexaFoto(page, 'terceira.png');
    await page.click('#ar-enviar');
    ok('7 a foto nova sobe e registra', await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000));
    ok('7 a resposta certa leva outro id; a apagada segue apagada (um DELETE só)', uploads(page).length === 2 && apagados(page).length === 1 && !!corpoDe(respostas(page)[1]).comprovante && corpoDe(respostas(page)[1]).comprovante !== idPreso);
    await ctx.close();
  });

  caso('8 redesenho da janela (canal, áudio) não perde a foto escolhida; digitar não manda nada ao servidor', async () => {
    const pid = 'f8';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'sala-conversa.png');
    await page.selectOption('#ar-canal', 'pessoalmente');
    ok('8 trocar o canal redesenha e a foto continua na janela', (await tituloFoto(page)) === 'Foto da conversa (opcional)' && (await textoDe(page, '#aceite-resposta')).indexOf('sala-conversa.png') >= 0 && (await existe(page, '#aceite-foto-tirar')));
    await page.check('#ar-audio');
    ok('8 marcar áudio redesenha e a foto continua', (await textoDe(page, '#aceite-resposta')).indexOf('sala-conversa.png') >= 0 && (await existe(page, '#aceite-foto-tirar')));
    await page.uncheck('#ar-audio');
    await page.fill('#ar-texto', 'Frase digitada que não pode sumir');
    ok('8 digitar não redesenha e o texto fica', (await valorDe(page, '#ar-texto')) === 'Frase digitada que não pode sumir' && (await existe(page, '#aceite-foto-tirar')));
    ok('8 nada foi ao servidor (sem POST)', page.__req.length === 0, JSON.stringify(page.__req));
    await ctx.close();
  });

  caso('9 pessoas do pedido: incluir 3, tirar, sem nome, sem vínculo, telefone incompleto (mensagem do servidor, nada perdido); confirmação; Enviar ao cliente; Registrar', async () => {
    const pid = 'f9';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreArquivos(page, pid);
    await page.waitForSelector('[data-action="aceite-pedir"][data-p="' + pid + '"]', { state: 'attached', timeout: 15000 });
    await clica(page, '[data-action="aceite-pedir"][data-p="' + pid + '"]');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    await page.check('#aceite-janela input[name="aceite-arq"]');
    for (let i = 0; i < 3; i++) {
      await page.click('#aceite-pessoa-incluir');
      await page.waitForSelector('#aceite-pes-nome-' + i, { timeout: 10000 });
    }
    ok('9 incluir: três linhas e o botão Incluir some no limite', (await page.locator('#aceite-janela [id^="aceite-pes-nome-"]').count()) === 3 && !(await existe(page, '#aceite-pessoa-incluir')));
    await page.fill('#aceite-pes-nome-0', 'Maria Lima');
    await page.selectOption('#aceite-pes-vinc-0', 'conjuge');
    await page.fill('#aceite-pes-nome-1', 'Paulo Reis');
    await page.selectOption('#aceite-pes-vinc-1', 'arquiteto');
    await page.fill('#aceite-pes-tel-1', '(11) 9888');
    await page.fill('#aceite-pes-nome-2', 'Dora');
    await page.selectOption('#aceite-pes-vinc-2', 'outro');
    await clica(page, '[data-action="aceite-pessoa-tira"][data-i="2"]');
    await page.waitForFunction(() => document.querySelectorAll('#aceite-janela [id^="aceite-pes-nome-"]').length === 2, null, { timeout: 10000 });
    ok('9 tirar: sai a linha e as outras ficam com o que foi digitado', (await valorDe(page, '#aceite-pes-nome-0')) === 'Maria Lima' && (await valorDe(page, '#aceite-pes-tel-1')) === '(11) 9888');
    await page.click('#aceite-pessoa-incluir');
    await page.waitForSelector('#aceite-pes-nome-2', { timeout: 10000 });
    await page.fill('#aceite-pes-nome-2', 'Dora');
    ok('9 linha sem vínculo (digitado, sem change): "Escolha o vínculo de cada pessoa do pedido."', await esperaTexto(page, '#aceite-erro', 'Escolha o vínculo de cada pessoa do pedido.'));
    ok('9 linha sem vínculo: Fechar o pedido desligado', await desabilitado(page, '#aceite-fechar'));
    await page.fill('#aceite-pes-nome-2', '');
    ok('9 linha sem nome (digitado, sem change): "Escreva o nome de cada pessoa do pedido, ou tire a linha."', await esperaTexto(page, '#aceite-erro', 'Escreva o nome de cada pessoa do pedido, ou tire a linha.'));
    ok('9 linha sem nome: Fechar o pedido desligado', await desabilitado(page, '#aceite-fechar'));
    await page.selectOption('#aceite-pes-vinc-2', 'outro');
    await page.fill('#aceite-pes-nome-2', 'Dora');
    ok('9 linha completa, com o nome digitado por último: Fechar o pedido liga de novo', await esperaHabilitado(page, '#aceite-fechar'));
    await clica(page, '#aceite-fechar');
    await page.waitForSelector('#aceite-janela [data-passo=confirmar]', { timeout: 10000 });
    const conf = await textoDe(page, '#aceite-janela');
    ok('9 confirmação: "Também podem responder" com nome, vínculo e telefone', conf.indexOf('Também podem responder: Maria Lima (Cônjuge)') >= 0 && conf.indexOf('Paulo Reis (Arquiteto, (11) 9888)') >= 0 && conf.indexOf('Dora (Outro)') >= 0, conf.slice(0, 400));
    await clica(page, '#aceite-confirmar');
    ok('9 telefone incompleto: a mensagem do servidor aparece e a janela volta a montar', await esperaTexto(page, '#aceite-janela', 'O telefone de "Paulo Reis" está incompleto. Confira o DDD e o número.'));
    ok('9 telefone incompleto: nada perdido (nomes, vínculos e telefone)',
      (await valorDe(page, '#aceite-pes-nome-0')) === 'Maria Lima' && (await valorDe(page, '#aceite-pes-vinc-0')) === 'conjuge' &&
      (await valorDe(page, '#aceite-pes-nome-1')) === 'Paulo Reis' && (await valorDe(page, '#aceite-pes-tel-1')) === '(11) 9888' &&
      (await valorDe(page, '#aceite-pes-nome-2')) === 'Dora' && (await valorDe(page, '#aceite-pes-vinc-2')) === 'outro');
    ok('9 o pedido não foi gravado com o telefone errado', (await pedidosDe(pid)).length === 0);
    await page.fill('#aceite-pes-tel-1', '(11) 98888-1111');
    await page.dispatchEvent('#aceite-pes-tel-1', 'change');
    await clica(page, '#aceite-fechar');
    await page.waitForSelector('#aceite-janela [data-passo=confirmar]', { timeout: 10000 });
    await clica(page, '#aceite-confirmar');
    const gravou = await esperaCond(async () => (await pedidosDe(pid)).length === 1, 15000);
    ok('9 com o telefone certo: o pedido é fechado', gravou);
    const d = await ultimo(pid);
    ok('9 o pedido guarda o cliente e as três pessoas, na ordem', !!d && (d.pessoas || []).map((q) => q.nome).join('|') === 'Ana Souza|Maria Lima|Paulo Reis|Dora', JSON.stringify(d && d.pessoas));
    ok('9 o telefone de Paulo Reis vai ao pedido', !!d && !!d.pessoas && !!d.pessoas[2] && d.pessoas[2].telefone !== '');
    const fechar = corpoDe(page.__req.filter((x) => x.p === '/api/aceite/fechar').slice(-1)[0] || {});
    ok('9 o corpo do fechamento leva as três pessoas e o telefone só onde foi escrito', Array.isArray(fechar.pessoas) && fechar.pessoas.length === 3 && fechar.pessoas[2].telefone === undefined && fechar.pessoas[1].telefone !== undefined, JSON.stringify(fechar.pessoas));
    await abreArquivos(page, pid);
    await page.waitForSelector('[data-action="aceite-enviar"][data-id="' + d.id + '"]', { state: 'attached', timeout: 15000 });
    await clica(page, '[data-action="aceite-enviar"][data-id="' + d.id + '"]');
    await page.waitForSelector('#aceite-envio', { timeout: 15000 });
    ok('9 Enviar ao cliente: aparecem as pessoas do pedido', (await esperaTexto(page, '#aceite-envio', 'Paulo Reis')) && (await textoDe(page, '#aceite-envio')).indexOf('Maria Lima') >= 0 && (await textoDe(page, '#aceite-envio')).indexOf('Dora') >= 0, (await textoDe(page, '#aceite-envio')).slice(0, 300));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 });
    await abreResponder(page, pid);
    const opcoes = await page.evaluate(() => Array.from(document.querySelectorAll('#aceite-resposta input[name="ar-pessoa"]')).map((i) => (i.closest('label') || {}).textContent || '').map((t) => t.replace(/\s+/g, ' ').trim()));
    ok('9 Registrar resposta: o cliente, as três pessoas e "Outra pessoa" aparecem como opção', opcoes.length === 5 && opcoes[0].indexOf('Ana Souza') >= 0 && opcoes[1].indexOf('Maria Lima') >= 0 && opcoes[2].indexOf('Paulo Reis') >= 0 && opcoes[3].indexOf('Dora') >= 0 && opcoes[4].indexOf('Outra pessoa') >= 0, JSON.stringify(opcoes));
    await ctx.close();
  });

  caso('10 foraDaLista na caixa: quem respondeu fora da lista acrescenta a frase à linha verde; quem está na lista não ganha a frase', async () => {
    const pidA = 'f10a', pidB = 'f10b';
    const pessoas = [{ nome: 'Maria Lima', vinculo: 'conjuge', telefone: '' }];
    await criaProjeto(pidA, 'c1', ['sala.png']);
    await fecha(pidA, pessoas);
    const rA = await respondeComo(pidA, 'outra');
    ok('10 resposta de quem está fora da lista, pela API', rA.s === 200, rA.t);
    await criaProjeto(pidB, 'c1', ['sala.png']);
    await fecha(pidB, pessoas);
    const rB = await respondeComo(pidB, 1);
    ok('10 resposta de Maria Lima (na lista), pela API', rB.s === 200, rB.t);
    const dA = await ultimo(pidA), dB = await ultimo(pidB);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pidA);
    const txtA = TXT.igual(dm((dA.resposta || {}).respondeuEm), 1);
    ok('10 fora da lista: a linha verde termina com a frase', await esperaLinha(page, 'aceite', txtA + ' ' + FORA), JSON.stringify(await caixaDe(page)));
    const selo = await esperaSelo(page, pidA, SELO.igual);
    ok('10 fora da lista: o selo não muda (Aprovado pelo cliente, sem conferir)', selo);
    await fechaModal(page);
    await abreProducao(page, pidB);
    const txtB = TXT.igual(dm((dB.resposta || {}).respondeuEm), 1);
    ok('10 na lista: a linha verde é a de sempre, sem a frase', await esperaLinha(page, 'aceite', txtB), JSON.stringify(await caixaDe(page)));
    const c = await caixaDe(page);
    const l = c && c.linhas.find((x) => x.id === 'aceite');
    ok('10 na lista: o texto é exato e não tem a frase', !!l && l.txt === txtB, JSON.stringify(l));
    await ctx.close();
  });

  caso('11 390 px: a janela de registrar com foto e nome de arquivo comprido cabe, sem rolagem de lado', async () => {
    const pid = 'f11';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina({ width: 390, height: 844 });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'Captura-de-tela-da-conversa-com-o-cliente-' + 'x'.repeat(80) + '.png');
    ok('11 390 px: a página não rola de lado', await cabeNaTela(page));
    ok('11 390 px: a janela não rola de lado', await semRolagemDe(page, '#aceite-resposta'));
    ok('11 390 px: o botão Tirar e o Registrar cabem na tela', (await cabeNaTelaEl(page, '#aceite-foto-tirar')) && (await cabeNaTelaEl(page, '#ar-enviar')));
    ok('11 390 px: o nome comprido aparece por inteiro', (await textoDe(page, '#aceite-resposta')).indexOf('x'.repeat(80)) >= 0);
    await ctx.close();
  });

  caso('13 o pedido é cancelado enquanto a foto sobe: a foto que subiu é apagada, nada é registrado e a janela mostra o aviso', async () => {
    const pid = 'f13';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'mudou.png');
    await page.click('#ar-enviar');
    ok('13 a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    const d = await ultimo(pid);
    const rc = await rede('POST', '/api/aceite/cancelar', { chave: chave(), id: d.id, v: d.v, motivo: 'Cliente desistiu do projeto' });
    ok('13 o pedido foi cancelado pela API', rc.s === 200, rc.t);
    const dc = await ultimo(pid);
    ok('13 a janela recebe o cancelamento (sincronização) antes de a foto terminar de subir; ela não redesenha nesse meio tempo', await esperaSincronia(page, pedidoNaSincronia(dc.id, dc.v)));
    await segurada.continue();
    ok('13 a foto que subiu é apagada (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('13 nada registrado: nenhum POST da resposta', respostas(page).length === 0, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('13 o pedido segue cancelado (a resposta não entrou)', (await ultimo(pid)).estado === 'cancelado', (await ultimo(pid)).estado);
    ok('13 a janela segue com o aviso e Registrar desligado', (await esperaTexto(page, '#aceite-resposta', 'Este pedido foi cancelado.')) && !(await page.isEnabled('#ar-enviar')));
    await ctx.close();
  });

  caso('14 histórico: "Sem foto da conversa: motivo." sai com um ponto só (motivo que já termina em ponto ou não)', async () => {
    const a = 'f14a', b = 'f14b';
    await criaProjeto(a, 'c1', ['sala.png']);
    await fecha(a, []);
    const ra = await respondeComo(a, 'outra');
    ok('14 resposta do pedido A (motivo sem ponto), pela API', ra.s === 200, ra.t);
    await criaProjeto(b, 'c1', ['sala.png']);
    await fecha(b, []);
    const db = await ultimo(b);
    const rb = await rede('POST', '/api/aceite/resposta', { chave: chave(), id: db.id, v: db.v, tipo: 'aprovado', pessoa: 'outra', quem: 'Bruno Souza', vinculo: 'conjuge',
      canal: 'whatsapp', respondeuEm: new Date(Date.now() - 60000).toISOString(), textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true,
      semComprovante: 'Cliente mandou o print por e-mail.' });
    ok('14 resposta do pedido B (motivo com ponto), pela API', rb.s === 200, rb.t);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, a);
    await clica(page, '#aceite-quadro details summary');
    ok('14 pedido A: "Sem foto da conversa: Mandou por áudio." com um ponto só', (await textoDe(page, '#aceite-quadro')).indexOf('Sem foto da conversa: Mandou por áudio.') >= 0);
    await fechaModal(page);
    await abreArquivos(page, b);
    await clica(page, '#aceite-quadro details summary');
    const txtB = await textoDe(page, '#aceite-quadro');
    ok('14 pedido B: "Sem foto da conversa: Cliente mandou o print por e-mail." sem ponto duplo', txtB.indexOf('Sem foto da conversa: Cliente mandou o print por e-mail.') >= 0 && txtB.indexOf('e-mail..') < 0, txtB.slice(0, 300));
    await ctx.close();
  });
  caso('15 (correção 1) a resposta mudou enquanto a foto subia (registrada e anulada pela API): nada é registrado, a foto é apagada, a frase aparece e o novo clique registra', async () => {
    const pid = 'f15';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'muda-registro.png');
    await page.click('#ar-enviar');
    ok('15 a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    const v0 = (await ultimo(pid)).v;
    const reg = await respondeComo(pid, 'outra');
    ok('15 a resposta foi registrada pela API, enquanto a foto sobe', reg.s === 200, reg.t);
    const d1 = await ultimo(pid);
    const an = await rede('POST', '/api/aceite/anular', { chave: chave(), id: d1.id, v: d1.v, motivo: 'Resposta lançada no pedido errado' });
    ok('15 a resposta foi anulada pela API', an.s === 200, an.t);
    const dA = await ultimo(pid);
    ok('15 a janela recebe a anulação (sincronização) antes de a foto terminar de subir', await esperaSincronia(page, pedidoNaSincronia(dA.id, dA.v)));
    const v2 = (await ultimo(pid)).v;
    ok('15 a versão do pedido mudou pela API (pré-condição)', Number(v2) !== Number(v0), JSON.stringify([v0, v2]));
    await segurada.continue();
    ok('15 a foto que subiu é apagada (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('15 nenhum POST da resposta antes do novo clique', respostas(page).length === 0, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('15 a janela mostra a frase de que o pedido mudou', await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou enquanto a foto subia. Confira e registre de novo.'));
    ok('15 o novo clique liga Registrar', await esperaHabilitado(page, '#ar-enviar'));
    await page.click('#ar-enviar');
    const gravou = await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000);
    ok('15 o novo clique registra (uma resposta; a foto sobe de novo)', gravou && respostas(page).length === 1 && uploads(page).length === 2, JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    await ctx.close();
  });

  caso('15b (correção 1) envio marcado enquanto a foto subia (pela API): a versão muda, a foto é apagada, a frase aparece e nada é registrado sem novo clique', async () => {
    const pid = 'f15b';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'muda-envio.png');
    await page.click('#ar-enviar');
    ok('15b a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    const d0 = await ultimo(pid);
    const env = await rede('POST', '/api/aceite/enviado', { chave: chave(), id: d0.id, v: d0.v, pessoa: 0 });
    ok('15b envio marcado pela API, enquanto a foto sobe', env.s === 200, env.t);
    const dE = await ultimo(pid);
    ok('15b a janela recebe o envio (sincronização) antes de a foto terminar de subir', await esperaSincronia(page, pedidoNaSincronia(dE.id, dE.v)));
    const v1 = (await ultimo(pid)).v;
    ok('15b a versão do pedido mudou pela API (pré-condição)', Number(v1) !== Number(d0.v), JSON.stringify([d0.v, v1]));
    await segurada.continue();
    ok('15b a foto que subiu é apagada (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('15b nenhum POST da resposta antes do novo clique', respostas(page).length === 0, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('15b a janela mostra a frase de que o pedido mudou', await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou enquanto a foto subia. Confira e registre de novo.'));
    ok('15b o pedido segue aberto (nada registrado)', (await ultimo(pid)).estado === 'aberto');
    ok('15b o novo clique liga Registrar', await esperaHabilitado(page, '#ar-enviar'));
    await page.click('#ar-enviar');
    const gravou = await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000);
    ok('15b o novo clique registra', gravou && respostas(page).length === 1);
    await ctx.close();
  });

  caso('16 (correção 2) com a foto subindo, todo campo da janela Registrar fica desligado; depois da falha, volta ligado com o que foi digitado', async () => {
    const pid = 'f16';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp', texto: 'Texto digitado antes da subida' });
    await anexaFoto(page, 'campos.png');
    await page.click('#ar-enviar');
    ok('16 a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    const campos = () => page.evaluate(() => Array.from(document.querySelectorAll('#aceite-resposta input, #aceite-resposta select, #aceite-resposta textarea')).map((e) => ({ id: e.id || e.name || e.type, off: e.disabled })));
    const enquanto = await campos();
    ok('16 com a foto subindo, todo input, select e textarea da janela está desligado', enquanto.length > 0 && enquanto.every((c) => c.off), JSON.stringify(enquanto));
    segurada.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'falha', mensagem: 'O servidor não recebeu a foto.' }) });
    ok('16 depois da falha, a mensagem do servidor aparece', await esperaTexto(page, '#aceite-resposta', 'O servidor não recebeu a foto.'));
    const depois = await campos();
    ok('16 depois da falha, os campos voltam ligados', depois.length > 0 && depois.every((c) => !c.off), JSON.stringify(depois));
    ok('16 o texto digitado antes da subida não se perdeu', (await valorDe(page, '#ar-texto')) === 'Texto digitado antes da subida', await valorDe(page, '#ar-texto'));
    const marcados = await page.evaluate(() => ({
      tipo: (document.querySelector('input[name="ar-tipo"]:checked') || {}).value || '',
      pessoa: (document.querySelector('input[name="ar-pessoa"]:checked') || {}).value || '',
      quem: (document.querySelector('#ar-quem') || {}).value || '',
      vinculo: (document.querySelector('#ar-vinc') || {}).value || '',
      canal: (document.querySelector('#ar-canal') || {}).value || '',
      c1: !!(document.querySelector('#ar-c1') || {}).checked,
      c2: !!(document.querySelector('#ar-c2') || {}).checked,
    }));
    ok('16 depois da falha: tipo, pessoa, quem, vínculo, canal e as duas confirmações continuam como foram marcados', marcados.tipo === 'aprovado' && marcados.pessoa === 'outra' && marcados.quem === 'Bruno Souza' && marcados.vinculo === 'conjuge' && marcados.canal === 'whatsapp' && marcados.c1 && marcados.c2, JSON.stringify(marcados));
    ok('16 nada registrado e nenhum POST da resposta', respostas(page).length === 0);
    await ctx.close();
  });

  caso('17 (correção 4b) resposta sem retorno com a foto presa; o pedido é cancelado pela API: a foto é apagada e nada é registrado', async () => {
    const pid = 'f17';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await page.route('**/api/aceite/resposta', (rota) => rota.abort('internetdisconnected'));
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'presa.png');
    await page.click('#ar-enviar');
    ok('17 sem resposta: a janela diz que não gravou duas vezes', await esperaTexto(page, '#aceite-resposta', 'Sem resposta do servidor. Clique de novo: não grava duas vezes.'));
    ok('17 sem resposta: nenhuma foto apagada ainda (a foto segue presa)', apagados(page).length === 0, JSON.stringify(apagados(page)));
    const d = await ultimo(pid);
    const rc = await rede('POST', '/api/aceite/cancelar', { chave: chave(), id: d.id, v: d.v, motivo: 'Cliente desistiu do projeto' });
    ok('17 o pedido foi cancelado pela API', rc.s === 200, rc.t);
    ok('17 cancelado: a foto presa é apagada pela janela (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 15000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('17 a janela mostra o aviso de cancelado e Registrar fica desligado', (await esperaTexto(page, '#aceite-resposta', 'Este pedido foi cancelado.')) && (await desabilitado(page, '#ar-enviar')));
    ok('17 nada registrado pela resposta (o pedido segue cancelado)', (await ultimo(pid)).estado === 'cancelado', (await ultimo(pid)).estado);
    await ctx.close();
  });

  caso('18 (correção 6) histórico: o telefone das pessoas do pedido sai formatado, com +55 (DDD) e o número', async () => {
    const pid = 'f18';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, [{ nome: 'Maria Lima', vinculo: 'conjuge', telefone: '5511988881111' }]);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await clica(page, '#aceite-quadro details summary');
    const txt = await textoDe(page, '#aceite-quadro');
    ok('18 histórico: o telefone da pessoa sai formatado (+55 (11) 98888-1111)', txt.indexOf('+55 (11) 98888-1111') >= 0, txt.slice(0, 400));
    ok('18 histórico: o telefone só com dígitos não aparece', txt.indexOf('5511988881111') < 0);
    await ctx.close();
  });

  caso('19 (correção 7) foto sem extensão, com tipo image/jpeg: é aceita e sobe como .jpg', async () => {
    const pid = 'f19';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await page.setInputFiles('#ar-foto', { name: 'conversa', mimeType: 'image/jpeg', buffer: PNG });
    const aceitou = await page.waitForSelector('#aceite-foto-tirar', { timeout: 10000 }).then(() => true, () => false);
    ok('19 a foto sem extensão é aceita (aparece com o Tirar, sem a mensagem de tipo)', aceitou && (await textoDe(page, '#aceite-resposta')).indexOf('Use uma foto') < 0);
    ok('19 o nome guardado é conversa.jpg', aceitou && (await textoDe(page, '#aceite-resposta')).indexOf('conversa.jpg') >= 0);
    await page.click('#ar-enviar');
    ok('19 o pedido fica aprovado', await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000));
    const b = corpoDe(respostas(page)[0] || {});
    ok('19 a foto subiu com a extensão .jpg (o id da foto termina em .jpg)', /\.jpg$/.test(String(b.comprovante || '')), JSON.stringify(b.comprovante));
    await ctx.close();
  });

  caso('20 (correção 8) falha da foto sem resposta sem a rede: a frase de sem conexão (a frase nova, com a rede no ar, fica no caso 5)', async () => {
    const pid = 'f20';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let segurada = null;
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() === 'POST' && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'sem-rede.png');
    await page.click('#ar-enviar');
    ok('20 a subida ficou no servidor (segurada)', await esperaCond(() => !!segurada, 10000));
    await ctx.setOffline(true);
    const caiu = await esperaCond(async () => !(await page.evaluate(() => window.KlNet.online())), 20000);
    ok('20 o app percebeu a falta de conexão', caiu);
    segurada.abort('internetdisconnected');
    ok('20 sem a rede: a frase de sem conexão, no banner', await esperaTexto(page, '#ar-erro .banner', 'Sem conexão com o servidor. Isto só funciona com conexão.'));
    await ctx.setOffline(false);
    await ctx.close();
  });

  caso('21 (correção 9) janela Pedir com o seletor de vínculo em foco: dado novo de outro projeto não troca o nó nem tira o foco; a mudança do próprio pedido redesenha (o caso não é vazio)', async () => {
    const pid = 'f21a', outro = 'f21b';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreArquivos(page, pid);
    await page.waitForSelector('[data-action="aceite-pedir"][data-p="' + pid + '"]', { state: 'attached', timeout: 15000 });
    await clica(page, '[data-action="aceite-pedir"][data-p="' + pid + '"]');
    await page.waitForSelector('#aceite-janela [data-passo=montar]', { timeout: 15000 });
    await page.check('#aceite-janela input[name="aceite-arq"]');
    await clica(page, '#aceite-pessoa-incluir');
    await page.waitForSelector('#aceite-pes-vinc-0', { timeout: 10000 });
    await page.focus('#aceite-pes-vinc-0');
    await page.evaluate(() => { window.__vincEl = document.getElementById('aceite-pes-vinc-0'); });
    await criaProjeto(outro, 'c1', ['sala.png']);
    ok('21 o app recebeu o projeto novo (f21b) pela sincronização (/api/changes)', await esperaSincronia(page, projetoNaSincronia(outro)));
    ok('21 o seletor de vínculo segue no mesmo nó (isConnected)', await page.evaluate(() => !!window.__vincEl && window.__vincEl.isConnected));
    ok('21 o seletor de vínculo segue com o foco', await page.evaluate(() => document.activeElement === window.__vincEl));
    // prova de que o caso não é vazio: o próprio pedido muda de nome pela API e a janela tem que redesenhar
    const nome = 'Projeto ' + pid + ' mudou';
    const m = await mudaProjeto(pid, { nome });
    ok('21 o próprio projeto mudou de nome pela API (pré-condição)', m.s === 200, m.t);
    ok('21 a janela Pedir mostra o nome novo', await esperaTexto(page, '#aceite-janela', nome));
    ok('21 a janela redesenhou: o nó antigo do seletor saiu da tela (desconectado)', await page.evaluate(() => !!window.__vincEl && !window.__vincEl.isConnected));
    ok('21 o foco voltou ao seletor de vínculo (nó novo, mesmo id)', await page.evaluate(() => !!document.activeElement && document.activeElement.id === 'aceite-pes-vinc-0'), await page.evaluate(() => { const a = document.activeElement; return a ? a.tagName + ' ' + a.id : 'nenhum'; }));
    await ctx.close();
  });

  caso('22 (correção 1 da 4b) o 409 abre a espera de 8 s; o segundo clique dentro dela sobe a foto com a espera desligada; o pedido muda durante a subida: nenhum segundo POST da resposta e a frase aparece', async () => {
    const pid = 'f22';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    let recusas = 0, t409 = 0, subidas = 0, segurada = null;
    await page.route('**/api/aceite/resposta', (rota) => {
      if (recusas === 0) {
        recusas++;
        t409 = Date.now();
        return rota.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ erro: 'estado', mensagem: 'Este pedido mudou enquanto você olhava. Confira e tente de novo.' }) });
      }
      return rota.continue();
    });
    // só a segunda subida (a do segundo clique) fica segurada, até passar o prazo da espera
    await page.route('**/api/arquivo**', (rota) => {
      if (rota.request().method() !== 'POST') return rota.continue();
      subidas++;
      if (subidas === 2 && !segurada) { segurada = rota; return; }
      return rota.continue();
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'espera.png');
    await page.click('#ar-enviar');
    ok('22 o 409 chegou: a janela pede para conferir', await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou enquanto você olhava.'));
    ok('22 o 409 apagou a foto recusada (DELETE visto)', await esperaCond(() => apagados(page).length >= 1, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    const apagadosAntes = apagados(page).length;
    const d0 = await ultimo(pid);
    const env = await rede('POST', '/api/aceite/enviado', { chave: chave(), id: d0.id, v: d0.v, pessoa: 0 });
    ok('22 a versão muda de verdade pela API (envio), depois do 409', env.s === 200, env.t);
    const d1 = await ultimo(pid);
    ok('22 a janela recebe a mudança (sincronização)', await esperaSincronia(page, pedidoNaSincronia(d1.id, d1.v)));
    ok('22 Registrar liga de novo para o segundo clique', await esperaHabilitado(page, '#ar-enviar', 5000));
    ok('22 o segundo clique cai dentro dos 8 s da espera (pré-condição)', Date.now() - t409 < 8000, String(Date.now() - t409));
    await page.click('#ar-enviar');
    ok('22 o segundo clique sobe a foto (segurada)', await esperaCond(() => !!segurada, 10000));
    const env2 = await rede('POST', '/api/aceite/enviado', { chave: chave(), id: d1.id, v: d1.v, pessoa: 0 });
    ok('22 outro envio pela API, com a subida segurada', env2.s === 200, env2.t);
    const d2 = await ultimo(pid);
    ok('22 a janela recebe o segundo envio (sincronização) enquanto a foto sobe', await esperaSincronia(page, pedidoNaSincronia(d2.id, d2.v)));
    const falta = t409 + 9000 - Date.now();
    if (falta > 0) await sleep(falta); // o prazo da espera (8 s, contados do 409) passa com a subida ainda segurada
    await segurada.continue();
    ok('22 a foto que subiu com o pedido mudado é apagada (mais um DELETE)', await esperaCond(() => apagados(page).length > apagadosAntes, 10000), JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    ok('22 a janela mostra a frase de que o pedido mudou enquanto a foto subia', await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou enquanto a foto subia. Confira e registre de novo.'));
    ok('22 nenhum segundo POST da resposta (só o do 409)', respostas(page).length === 1, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('22 o pedido segue aberto (nada registrado)', (await ultimo(pid)).estado === 'aberto');
    await ctx.close();
  });

  caso('23 (correção 2 da 4b) o pedido muda antes do clique, com a foto só escolhida: nenhuma subida e a frase; o segundo clique registra com uma subida', async () => {
    const pid = 'f23';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'antes-clique.png');
    const d0 = await ultimo(pid);
    const env = await rede('POST', '/api/aceite/enviado', { chave: chave(), id: d0.id, v: d0.v, pessoa: 0 });
    ok('23 envio marcado pela API com a janela aberta e a foto só escolhida', env.s === 200, env.t);
    const d1 = await ultimo(pid);
    ok('23 a janela recebe o envio (sincronização)', await esperaSincronia(page, pedidoNaSincronia(d1.id, d1.v)));
    ok('23 antes do clique nenhum POST ao servidor', page.__req.length === 0, JSON.stringify(page.__req));
    await page.click('#ar-enviar');
    ok('23 o clique com o pedido mudado mostra a frase', await esperaTexto(page, '#aceite-resposta', 'Este pedido mudou. Confira e registre de novo.'));
    ok('23 zero subidas: a foto não sobe com o pedido mudado', uploads(page).length === 0, uploads(page).length);
    ok('23 nenhum POST da resposta', respostas(page).length === 0, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('23 a foto segue escolhida (Tirar)', await existe(page, '#aceite-foto-tirar'));
    ok('23 Registrar liga de novo para o segundo clique', await esperaHabilitado(page, '#ar-enviar'));
    await page.click('#ar-enviar');
    const gravou = await esperaCond(async () => (await ultimo(pid)).estado === 'aprovado', 15000);
    ok('23 o segundo clique registra com uma subida só', gravou && uploads(page).length === 1 && respostas(page).length === 1, JSON.stringify(page.__req.map((x) => x.m + ' ' + x.p)));
    await ctx.close();
  });

  caso('24 (correção 4b) a resposta chega ao servidor e se perde na volta, com a foto presa: a sincronia traz "aprovado"; o DELETE, se sair, recebe 409 e a foto segue abrindo (200)', async () => {
    const pid = 'f24';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await fecha(pid, []);
    const { ctx, page } = await novaPagina();
    gravaRede(page);
    const apagamentos = [];
    page.on('response', (r) => { if (r.request().method() === 'DELETE' && r.url().indexOf('/api/arquivo/') >= 0) apagamentos.push(r.status()); });
    // o servidor grava a resposta (com a foto); a volta se perde, então a janela vê falha de rede
    await page.route('**/api/aceite/resposta', async (rota) => {
      await rota.fetch();
      return rota.abort('internetdisconnected');
    });
    await abreResponder(page, pid);
    await preencheBase(page, { canal: 'whatsapp' });
    await anexaFoto(page, 'presa-resposta.png');
    await page.click('#ar-enviar');
    ok('24 a resposta saiu uma vez e a janela diz que não gravou duas vezes', (await esperaCond(() => respostas(page).length === 1, 10000)) && (await esperaTexto(page, '#aceite-resposta', 'Sem resposta do servidor. Clique de novo: não grava duas vezes.')));
    const id = corpoDe(respostas(page)[0] || {}).comprovante || '';
    ok('24 a resposta levou o id da foto que subiu antes', !!id && uploads(page).length === 1, JSON.stringify([id, uploads(page).length]));
    const d = await ultimo(pid);
    ok('24 o servidor gravou a resposta (o pedido está aprovado, com a volta perdida)', d.estado === 'aprovado', d.estado);
    ok('24 a sincronia traz "aprovado" para a janela', await esperaSincronia(page, (t) => t.indexOf(d.id) >= 0 && docsNaResposta(t, 'aceitesCliente', d.id).some((x) => x.estado === 'aprovado')));
    await sleep(1500); // tempo para a janela tentar apagar a foto presa
    ok('24 nenhum segundo POST da resposta', respostas(page).length === 1, JSON.stringify(respostas(page).map((x) => x.body)));
    ok('24 se o DELETE saiu, o servidor recusou (409)', apagamentos.every((s) => s === 409), JSON.stringify(apagamentos));
    const st = await page.evaluate(async (i) => (await fetch('/arquivo/' + encodeURIComponent(i))).status, id);
    ok('24 a foto continua abrindo (200)', st === 200, String(st));
    await ctx.close();
  });
}

// ---------- servidores ----------
function sobe(env) {
  const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  srv.log = () => log;
  procs.push(srv);
  return srv;
}
function novaPasta(nome) { const p = fs.mkdtempSync(path.join(os.tmpdir(), nome)); pastas.push(p); return p; }

// ---------- execução ----------
async function principal() {
  let srv = null;
  try {
    try { browser = await playwright.chromium.launch(); }
    catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return 0; }
    if (!(await portaLivre(PORTA))) {
      ok('porta ' + PORTA + ' livre', false, 'a porta ' + PORTA + ' já está em uso: feche o servidor que está nela (pode ser de outra execução deste teste) e rode de novo');
      return 1;
    }
    if (!(await portaLivre(PORTA_NUVEM))) {
      ok('porta ' + PORTA_NUVEM + ' livre', false, 'a porta ' + PORTA_NUVEM + ' já está em uso: feche o processo que está nela e rode de novo');
      return 1;
    }
    const dados = novaPasta('kl-aceite-foto-');
    fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
    srv = sobe({ KLISTOCCH_DADOS: dados });
    let pronto = false;
    for (let i = 0; i < 100 && !pronto && srv.exitCode === null; i++) { await sleep(200); pronto = (await redeP(PORTA, 'GET', '/api/all', undefined, {})).s === 200; }
    if (!pronto) throw new Error('servidor não subiu na porta ' + PORTA + ': ' + srv.log().slice(0, 300));
    await casos();
    const lotes = Array.from({ length: GRUPOS }, () => []);
    casosReg.forEach((c, i) => lotes[i % GRUPOS].push(i));
    const resultados = new Array(casosReg.length);
    await Promise.all(lotes.map(async (lote) => { for (const i of lote) resultados[i] = await rodaCaso(casosReg[i]); }));
    console.log('saída dos casos (em ordem, grupos em paralelo: ' + lotes.map((l) => l.length).join('/') + ' casos)');
    for (const lin of resultados) for (const l of lin) console.log(l);
    ok('12 zero erro de JavaScript (e de rede fora dos provocados)', erros.length === 0, erros.slice(0, 8).join(' | '));
  } catch (e) {
    ok('execução do teste', false, e && e.stack ? e.stack : e);
  } finally {
    for (const c of contextos) await c.close().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    for (const p of procs) {
      try { p.kill(); } catch (e) { /* já saiu */ }
      await new Promise((r) => { if (p.exitCode !== null) return r(); p.once('exit', r); setTimeout(r, 3000); });
    }
    for (const p of pastas) fs.rmSync(p, { recursive: true, force: true });
  }
  console.log('resumo: ' + passou + ' passou, ' + falhas + ' falhou');
  return falhas ? 1 : 0;
}

principal().then((c) => process.exit(c));
