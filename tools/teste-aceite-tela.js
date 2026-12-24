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
const MOTIVO_SEM_FOTO = 'Cliente respondeu em outro aparelho'; // WhatsApp exige foto da conversa ou este motivo (PR 4)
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
async function fechaAPI(pid, arqIds, ultimoVisto, pessoas) {
  const pr = await colDe('projetos', pid);
  const ax = await atualDoDesenho(pid, 5);
  return rede('POST', '/api/aceite/fechar', { chave: chave(), projetoId: pid, arquivos: arqIds, versao: ax, semDesenho: !ax, mostraValor: true,
    pessoas: pessoas || [], observacao: '', ultimoVisto, atualVista: ax, valorVisto: pr ? pr.valor : null });
}
// resposta pela API (cliente aprovou, pessoa de fora da lista)
function respondeAPI(d, tipo) {
  return rede('POST', '/api/aceite/resposta', { chave: chave(), id: d.id, v: d.v, tipo: tipo || 'aprovado', pessoa: 'outra', quem: 'Bruno Souza', vinculo: 'conjuge',
    canal: 'whatsapp', semComprovante: MOTIVO_SEM_FOTO, respondeuEm: new Date(Date.now() - 60000).toISOString(), textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true });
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
  page.__provocados = 0; // erros 401 e 500 de /api/aceite/ que o próprio teste provocou (cada um é descontado uma vez)
  page.__provocArq = 0; // erros 404 e 500 de /arquivo/ que o teste provoca na busca de compartilhamento (caso 43)
  page.on('request', (r) => { page.__reqs.push(r.url()); });
  page.on('response', (r) => { page.__resp.push([r.url(), r.status()]); });
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error' || ignorado(m)) return;
    const u = (m.location() && m.location().url) || '';
    if (page.__provocados > 0 && /status of (401|500)/.test(m.text()) && u.indexOf('/api/aceite/') >= 0) { page.__provocados--; return; }
    if (page.__provocArq > 0 && /status of (404|500)/.test(m.text()) && u.indexOf('/arquivo/') >= 0) { page.__provocArq--; return; }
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
  if ((o.canal || 'whatsapp') === 'whatsapp') await page.fill('#ar-semfoto', MOTIVO_SEM_FOTO); // sem foto, o WhatsApp pede o motivo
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

// ---------- janela Enviar ao cliente (contrato 2, casos 40 a 49; correções do PR 2, casos 50 a 61 e 48b) ----------
const pad2 = (n) => String(n).padStart(2, '0');
const dmy = (iso) => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); };
const dm = (iso) => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1); };
const hm = (iso) => { const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
// telefone como a tela mostra (fmtTel da tela, igual a formatar() do servidor)
function fmtFone(n) { const d = String(n || '').replace(/\D/g, ''); const m = /^55([1-9]{2})(9?\d{4})(\d{4})$/.exec(d); return m ? '+55 (' + m[1] + ') ' + m[2] + '-' + m[3] : (d ? '+' + d : ''); }
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const porNome = (x, y) => (x.nome < y.nome ? -1 : x.nome > y.nome ? 1 : 0);
// quantas linhas "Enviado a ..." há no texto (uma por envio)
const linhasEnvio = (t) => t.split('Enviado a ').length - 1;
// navigator.canShare e navigator.share simulados (o Chromium do Linux pode não ter). canShare aceita os arquivos se 'pode';
// share segue window.__modo ('ok', 'abort' ou 'erro') e guarda o que recebeu e se veio de um clique
function mockCompartilhar(pode) {
  return (page) => page.addInitScript((p) => {
    window.__modo = 'ok'; window.__share = []; window.__shareFim = 0; window.__podeChamadas = 0;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: function (d) {
      window.__podeChamadas++;
      return !!p && !!d && Array.isArray(d.files) && d.files.length > 0;
    } });
    Object.defineProperty(navigator, 'share', { configurable: true, value: function (d) {
      const files = (d && d.files) || [];
      window.__share.push({ clique: !!window.event && window.event.type === 'click', arquivos: files.map((f) => ({ nome: f.name, tipo: f.type, tamanho: f.size })) });
      return new Promise((res, rej) => setTimeout(() => {
        if (window.__modo === 'ok') res();
        else if (window.__modo === 'abort') rej(new DOMException('cancelado pela pessoa', 'AbortError'));
        else rej(new Error('falhou'));
        window.__shareFim++;
      }, 0));
    } });
  }, pode);
}
// sem Compartilhar: o navegador do teste não tem os recursos; a área de transferência fica liberada para o Copiar
async function semCompartilhar(page) {
  await page.addInitScript(() => {
    try { delete Navigator.prototype.canShare; } catch (e) { /* já não existe */ }
    try { delete Navigator.prototype.share; } catch (e) { /* já não existe */ }
  });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:' + PORTA });
}
async function abreEnviar(page) {
  await page.locator('#aceite-quadro [data-action="aceite-enviar"]').click();
  await page.waitForSelector('#aceite-envio #av-titulo', { timeout: 15000 });
}
// os links de Baixar da janela: href e o atributo download de cada um
const linksArq = (page) => page.evaluate(() => Array.from(document.querySelectorAll('#av-arquivos a[download]')).map((a) => ({ href: a.getAttribute('href') || '', download: a.getAttribute('download') })));
// desligado: desabilitado, aria-disabled ou link sem endereço
const desligado = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; return !!e.disabled || e.getAttribute('aria-disabled') === 'true' || (e.tagName === 'A' && !e.getAttribute('href')); }, sel);
// espera o servidor ter pelo menos n envios no primeiro pedido do projeto
async function esperaEnvios(pid, n) {
  for (let i = 0; i < 100; i++) { const d = (await pedidosDe(pid))[0] || {}; if ((d.envios || []).length >= n) return d; await sleep(100); }
  return (await pedidosDe(pid))[0] || {};
}
// espera o botão ficar ligado (a pausa depois do 200 e o desligado do envio em curso passam)
async function esperaLiga(page, sel) {
  await page.waitForFunction((s) => { const e = document.querySelector(s); return !!e && !e.disabled && e.getAttribute('aria-disabled') !== 'true'; }, sel, { timeout: 8000 });
}
// espera a área de transferência trazer o texto (tenta por um tempo curto; null se não chegar)
async function esperaArea(page, texto) {
  for (let i = 0; i < 50; i++) {
    const t = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
    if (t === texto) return t;
    await sleep(100);
  }
  return null;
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
    await page.fill('#ar-semfoto', MOTIVO_SEM_FOTO);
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
    await page.fill('#ar-semfoto', MOTIVO_SEM_FOTO);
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

  caso('40 sem navigator.canShare: não há Compartilhar; Baixar por arquivo; Copiar e Abrir WhatsApp com telefone e texto exatos', async () => {
    const pid = 'p40';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina(null, 1, semCompartilhar);
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const d = (await pedidosDe(pid))[0] || {};
    ok('40 sem canShare: não há Compartilhar', (await page.locator('#av-compartilhar').count()) === 0);
    const links = await linksArq(page);
    ok('40 um Baixar por arquivo', links.length === 2, links.length);
    for (const a of arqs) {
      const l = links.find((x) => x.download === a.nome);
      const u = l ? new URL(l.href, 'http://127.0.0.1:' + PORTA) : null;
      ok('40 Baixar de ' + a.nome + ': arquivo certo, baixar=1 e nome certo', !!u && u.pathname === '/arquivo/' + a.id && u.searchParams.get('baixar') === '1' && u.searchParams.get('nome') === a.nome, l && l.href);
    }
    const tel = '5511999990000';
    const pessoa0 = (d.pessoas || [])[0] || {};
    ok('40 telefone do cliente no pedido: 55, DDD e número', pessoa0.telefone === tel, pessoa0.telefone);
    const wa = await page.evaluate(() => { const e = document.querySelector('#av-wa'); return e ? { href: e.getAttribute('href') || '', target: e.getAttribute('target') || '', rel: e.getAttribute('rel') || '' } : null; });
    ok('40 Abrir WhatsApp: wa.me com o telefone do pedido', !!wa && wa.href.indexOf('https://wa.me/' + tel + '?text=') === 0, wa && wa.href.slice(0, 60));
    const textoWa = wa && wa.href.indexOf('?text=') >= 0 ? decodeURIComponent(wa.href.slice(wa.href.indexOf('?text=') + 6)) : null;
    ok('40 Abrir WhatsApp: texto igual ao pedido.texto do servidor', !!d.texto && textoWa === d.texto, textoWa);
    ok('40 Abrir WhatsApp: outra aba e noopener', !!wa && wa.target === '_blank' && wa.rel.indexOf('noopener') >= 0, wa && wa.target + ' ' + wa.rel);
    const area = await page.evaluate(() => { const t = document.querySelector('#av-texto'); return t && t.tagName === 'TEXTAREA' ? { ro: t.readOnly, v: t.value } : null; });
    ok('40 texto em textarea somente leitura, igual ao servidor', !!area && area.ro === true && area.v === d.texto);
    await page.click('#av-copiar');
    const copiado = await esperaArea(page, d.texto);
    ok('40 Copiar: a área de transferência recebe o texto do servidor', !!d.texto && copiado === d.texto, copiado);
    await fechaJanela(page);
    await ctx.close();
  });

  caso('41 com canShare e share simulados: share recebe os arquivos certos no clique; AbortError é silêncio; outro erro mostra o aviso', async () => {
    const pid = 'p41';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina(null, 1, mockCompartilhar(true));
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    // a busca dos arquivos fica segurada até o teste soltar: enquanto isso, o botão está desligado com "Preparando os arquivos…"
    const segura = portao();
    await page.route(/\/arquivo\//, async (route) => { await segura.promessa; await route.continue(); });
    await abreEnviar(page);
    ok('41 enquanto prepara: Compartilhar desligado com "Preparando os arquivos…"', (await page.locator('#av-compartilhar').count()) === 1 && (await desligado(page, '#av-compartilhar')) && (await textoDe(page, '#aceite-envio')).indexOf('Preparando os arquivos…') >= 0);
    segura.solta();
    await page.waitForFunction(() => { const b = document.querySelector('#av-compartilhar'); return !!b && !b.disabled; }, null, { timeout: 15000 });
    const antes = await page.evaluate(() => window.__share.length);
    await page.click('#av-compartilhar');
    await page.waitForFunction((n) => window.__share.length > n, antes, { timeout: 10000 });
    const s = await page.evaluate(() => window.__share);
    ok('41 share chamado uma vez, no clique', s.length === 1 && s[0].clique === true, JSON.stringify(s).slice(0, 200));
    const recebido = ((s[0] || {}).arquivos || []).slice().sort(porNome);
    const esperado = arqs.map((a) => ({ nome: a.nome, tipo: 'image/png', tamanho: a.tamanho })).sort(porNome);
    ok('41 share recebe os dois arquivos: nome, tipo e tamanho em bytes', JSON.stringify(recebido) === JSON.stringify(esperado), JSON.stringify(recebido));
    // AbortError: a pessoa desistiu da janela de compartilhar; nada de erro na tela
    await page.evaluate(() => { window.__modo = 'abort'; });
    const fimAntes = await page.evaluate(() => window.__shareFim);
    await page.click('#av-compartilhar');
    await page.waitForFunction((n) => window.__shareFim > n, fimAntes, { timeout: 10000 });
    ok('41 AbortError: sem mensagem na janela', (await textoDe(page, '#av-erro')).trim() === '', await textoDe(page, '#av-erro'));
    ok('41 AbortError: sem toast de erro', (await textoDe(page, '#toast')).indexOf('Não deu para compartilhar') < 0);
    // outro erro: toast com o caminho de baixar e anexar
    await page.evaluate(() => { window.__modo = 'erro'; });
    await page.click('#av-compartilhar');
    await esperaToast(page, 'Não deu para compartilhar. Baixe os arquivos e anexe na conversa.');
    ok('41 outro erro: a janela segue aberta', (await page.locator('#aceite-envio').count()) === 1);
    await fechaJanela(page);
    await ctx.close();
  });

  caso('42 canShare recusa os arquivos: sem Compartilhar; Baixar continua', async () => {
    const pid = 'p42';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina(null, 1, mockCompartilhar(false));
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    // a janela só decide depois de ler os arquivos: espera o canShare ser perguntado
    await page.waitForFunction(() => window.__podeChamadas >= 1, null, { timeout: 15000 });
    ok('42 canShare recusou: sem Compartilhar', (await page.locator('#av-compartilhar').count()) === 0);
    ok('42 Baixar continua nos dois arquivos', (await linksArq(page)).length === 2);
    ok('42 sem a frase de falha da busca', (await textoDe(page, '#aceite-envio')).indexOf('Não deu para preparar o compartilhamento') < 0);
    await fechaJanela(page);
    await ctx.close();
  });

  caso('43 busca do arquivo falha (404 ou 500): sem Compartilhar e com a frase; Baixar continua', async () => {
    const frase = 'Não deu para preparar o compartilhamento. Baixe os arquivos.';
    const { ctx, page } = await novaPagina(null, 1, mockCompartilhar(true));
    page.__provocArq = 2; // um 404 e um 500 que o teste provoca, um em cada projeto
    for (const [pid, status] of [['p43a', 404], ['p43b', 500]]) {
      const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
      await fechaAPI(pid, arqs.map((a) => a.id), null);
      await page.route(new RegExp('/arquivo/' + escRe(arqs[0].id) + '(\\?|$)'), (route) => route.fulfill({ status, body: 'sem arquivo' }));
      await abreArquivos(page, pid);
      await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
      await abreEnviar(page);
      ok('43 resposta ' + status + ': a frase aparece e não há Compartilhar', (await tem(page, '#aceite-envio', frase, 15000)) && (await page.locator('#av-compartilhar').count()) === 0);
      ok('43 resposta ' + status + ': Baixar continua nos dois arquivos', (await linksArq(page)).length === 2);
      await fechaJanela(page);
    }
    await ctx.close();
  });

  caso('44 marcar como enviado: o servidor grava autor, número e nome; linha e histórico mudam; o segundo envio vira segundo registro', async () => {
    const pid = 'p44';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    const r = await fechaAPI(pid, arqs.map((a) => a.id), null, [{ nome: 'Bruno Souza', vinculo: 'conjuge', telefone: '(11) 98888-7777' }]);
    ok('44 pedido com duas pessoas fechado', r.s === 200, r.t);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    ok('44 antes de marcar, a linha diz "Ainda não foi marcado como enviado."', await tem(page, '#aceite-quadro', 'Ainda não foi marcado como enviado.'));
    await abreEnviar(page);
    ok('44 duas pessoas: uma bolinha por pessoa', (await page.locator('input[name=av-pessoa]').count()) === 2);
    await page.check('input[name=av-pessoa][value="0"]');
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    let d = await esperaEnvios(pid, 1);
    const e1 = (d.envios || [])[0] || {};
    const cliente = (d.pessoas || [])[0] || {};
    ok('44 servidor: um envio, com autor, canal, número e nome', (d.envios || []).length === 1 && e1.por === 'Computador do sistema' && e1.canal === 'comum' && e1.numero === '5511999990000' && e1.nome === cliente.nome, JSON.stringify(d.envios));
    ok('44 a janela continua aberta', (await page.locator('#aceite-envio').count()) === 1);
    const esperado1 = 'Enviado a ' + cliente.nome + ' em ' + dmy(e1.em) + ' às ' + hm(e1.em) + ', por Computador do sistema, para ' + fmtFone(e1.numero);
    ok('44 janela: histórico do envio com nome, data, hora, autor e telefone', (await textoDe(page, '#av-envios')).indexOf(esperado1) >= 0, await textoDe(page, '#av-envios'));
    // a janela cobre a lista de arquivos, onde fica o quadro: o quadro só se lê com a janela fechada e a lista reaberta
    await fechaJanela(page);
    await abreArquivos(page, pid);
    const linhaQuadro1 = 'Pedido nº 1 enviado em ' + dm(e1.em) + ' às ' + hm(e1.em) + ', aguardando resposta.';
    ok('44 quadro: "Pedido nº 1 enviado em DD/MM às HH:MM, aguardando resposta."', await tem(page, '#aceite-quadro', linhaQuadro1), await textoDe(page, '#aceite-quadro'));
    ok('44 quadro: o histórico traz o envio', await tem(page, '#aceite-quadro', esperado1), await textoDe(page, '#aceite-quadro'));
    await abreEnviar(page);
    ok('44 depois do envio, o botão diz "Marcar outro envio"', (await textoDe(page, '#av-marcar')).indexOf('Marcar outro envio') >= 0, await textoDe(page, '#av-marcar'));
    await page.check('input[name=av-pessoa][value="1"]');
    await page.click('#av-marcar');
    d = await esperaEnvios(pid, 2);
    const e2 = (d.envios || [])[1] || {};
    ok('44 segundo envio: segundo registro para Bruno, com o telefone', (d.envios || []).length === 2 && e2.numero === '5511988887777' && e2.nome === 'Bruno Souza' && e2.canal === 'comum' && e2.por === 'Computador do sistema', JSON.stringify(d.envios));
    const esperado2 = 'Enviado a Bruno Souza em ' + dmy(e2.em) + ' às ' + hm(e2.em) + ', por Computador do sistema, para ' + fmtFone(e2.numero);
    await esperaTexto(page, '#av-envios', esperado2, 10000); // a janela redesenha depois do 200
    ok('44 janela: uma linha por envio', linhasEnvio(await textoDe(page, '#av-envios')) === 2, linhasEnvio(await textoDe(page, '#av-envios')));
    ok('44 janela: mostra o segundo envio', (await textoDe(page, '#av-envios')).indexOf(esperado2) >= 0);
    const linhaQuadro2 = 'Pedido nº 1 enviado em ' + dm(e2.em) + ' às ' + hm(e2.em) + ', aguardando resposta.';
    await fechaJanela(page);
    await abreArquivos(page, pid);
    ok('44 quadro: a linha usa o envio mais recente', await tem(page, '#aceite-quadro', linhaQuadro2), await textoDe(page, '#aceite-quadro'));
    ok('44 quadro: o histórico traz os dois envios', (await tem(page, '#aceite-quadro', esperado1)) && (await tem(page, '#aceite-quadro', esperado2)), await textoDe(page, '#aceite-quadro'));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('45 resposta perdida ao marcar: o clique seguinte manda a mesma chave e o servidor não grava duas vezes', async () => {
    const pid = 'p45';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    // o primeiro envio chega ao servidor, mas a resposta se perde no caminho
    const chaves = [];
    let perdas = 1;
    await page.route('**/api/aceite/enviado', async (route) => {
      chaves.push(route.request().postDataJSON().chave);
      if (perdas > 0) { perdas--; await route.fetch(); return route.abort('failed'); }
      return route.continue();
    });
    await page.click('#av-marcar');
    ok('45 sem resposta: aviso "não grava duas vezes"', await tem(page, '#av-erro', SEM_RESPOSTA_GRAVA, 10000), await textoDe(page, '#av-erro'));
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    const d = await esperaEnvios(pid, 1);
    ok('45 mesma chave nos dois cliques', chaves.length === 2 && chaves[0] === chaves[1], JSON.stringify(chaves));
    ok('45 um envio só no servidor', (d.envios || []).length === 1, JSON.stringify(d.envios));
    ok('45 janela: uma linha de envio', linhasEnvio(await textoDe(page, '#av-envios')) === 1, linhasEnvio(await textoDe(page, '#av-envios')));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('46 pedido cancelado ou respondido por outra pessoa com a janela aberta: aviso no alto e botões desligados', async () => {
    const { ctx, page } = await novaPagina(null, 1, mockCompartilhar(true));
    for (const [pid, acao, rotulo] of [['p46a', 'cancelar', 'cancelado'], ['p46b', 'responder', 'o cliente aprovou']]) {
      const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
      await fechaAPI(pid, arqs.map((a) => a.id), null);
      await abreArquivos(page, pid);
      await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
      await page.evaluate(() => { window.__podeChamadas = 0; }); // esta janela precisa perguntar o canShare por conta própria
      await abreEnviar(page);
      await page.waitForFunction(() => window.__podeChamadas >= 1, null, { timeout: 15000 });
      const d = (await pedidosDe(pid))[0] || {};
      // a outra pessoa age pela API, com a janela aberta
      const rr = acao === 'cancelar'
        ? await rede('POST', '/api/aceite/cancelar', { chave: chave(), id: d.id, v: d.v, motivo: 'Cliente desistiu do projeto' })
        : await respondeAPI(d, 'aprovado');
      ok('46 ' + rotulo + ': a outra pessoa agiu pela API', rr.s === 200, rr.t);
      ok('46 ' + rotulo + ': aviso no alto da janela', await tem(page, '#av-aviso', rotulo, 15000), await textoDe(page, '#av-aviso'));
      ok('46 ' + rotulo + ': Compartilhar desligado', (await page.locator('#av-compartilhar').count()) === 1 && (await desligado(page, '#av-compartilhar')));
      ok('46 ' + rotulo + ': Abrir WhatsApp desligado', await desligado(page, '#av-wa'));
      ok('46 ' + rotulo + ': Marcar como enviado desligado', await desligado(page, '#av-marcar'));
      await fechaJanela(page);
    }
    await ctx.close();
  });

  caso('47 cliente sem telefone: aviso, WhatsApp sem número e Marcar funciona; o histórico diz sem telefone', async () => {
    const pid = 'p47';
    const arqs = await criaProjeto(pid, 'c2', ['sala.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina(null, 1, semCompartilhar);
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const d = (await pedidosDe(pid))[0] || {};
    ok('47 aviso: sem telefone no pedido', await tem(page, '#aceite-envio', 'Sem telefone no pedido. O WhatsApp abre e você escolhe o contato.'));
    const wa = await page.evaluate(() => { const e = document.querySelector('#av-wa'); return e ? e.getAttribute('href') || '' : null; });
    ok('47 Abrir WhatsApp sem número: wa.me/?text=', wa !== null && wa.indexOf('https://wa.me/?text=') === 0, wa && wa.slice(0, 60));
    const textoWa = wa && wa.indexOf('?text=') >= 0 ? decodeURIComponent(wa.slice(wa.indexOf('?text=') + 6)) : null;
    ok('47 texto do WhatsApp igual ao pedido.texto do servidor', !!d.texto && textoWa === d.texto);
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    const e1 = ((await esperaEnvios(pid, 1)).envios || [])[0] || {};
    const cliente = ((d.pessoas || [])[0]) || {};
    ok('47 servidor: envio sem número, com o nome do cliente', e1.numero === '' && e1.nome === cliente.nome, JSON.stringify(e1));
    const hist = await textoDe(page, '#av-envios');
    ok('47 histórico: "Enviado a ..." com "sem telefone"', hist.indexOf('Enviado a ' + cliente.nome + ' em ') >= 0 && hist.indexOf('sem telefone') >= 0, hist);
    await fechaJanela(page);
    await ctx.close();
  });

  caso('48 390 e 1280 px sem rolagem lateral; foco dentro da janela; nome do projeto com HTML aparece como texto', async () => {
    const NOME = '<i>Sala</i> & <img src=x> Cia';
    for (const largura of [390, 1280]) {
      let ctx = null;
      try {
        const pid = 'p48' + largura;
        const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
        const gravado = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: NOME, clienteId: 'c1', valor: 18500, status: 'orcamento', arquivos: arqs } });
        ok(largura + ' px: projeto com HTML no nome gravado', gravado.s === 200, gravado.t);
        await fechaAPI(pid, arqs.map((a) => a.id), null);
        const pag = await novaPagina({ width: largura, height: 844 }, CAPT ? 2 : 1, semCompartilhar);
        ctx = pag.ctx;
        const page = pag.page;
        await abreArquivos(page, pid);
        await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
        await abreEnviar(page);
        ok(largura + ' px: janela sem rolagem lateral', await semRolagem(page, '#aceite-envio'));
        await captura(page.locator('#aceite-envio'), 'enviar-' + largura + '.png');
        ok(largura + ' px: foco dentro da janela ao abrir', await focoDentro(page, '#aceite-envio'));
        const txt = await textoDe(page, '#aceite-envio');
        ok(largura + ' px: o nome do projeto aparece como texto, sem virar elemento', txt.indexOf('<i>Sala</i>') >= 0 && txt.indexOf('<img src=x>') >= 0, txt.slice(0, 200));
        ok(largura + ' px: sem travessão na janela', txt.indexOf('—') < 0 && txt.indexOf('–') < 0);
      } catch (e) {
        ok(largura + ' px (execução)', false, e && e.message ? e.message.split('\n')[0] : e);
      } finally {
        if (ctx) await ctx.close().catch(() => {});
      }
    }
  });

  caso('49 sem conexão: Marcar desligado com a frase de sempre; Copiar continua; volta e religa', async () => {
    const pid = 'p49';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await ctx.setOffline(true);
    await page.waitForFunction(() => window.KlNet.online() === false, null, { timeout: 10000 });
    ok('49 frase de sem conexão na janela', await tem(page, '#aceite-envio', SEM_CONEXAO, 8000));
    ok('49 Marcar como enviado desligado', await desligado(page, '#av-marcar'));
    ok('49 Copiar continua ligado', !(await desligado(page, '#av-copiar')));
    await ctx.setOffline(false);
    await page.waitForFunction(() => window.KlNet.online() === true, null, { timeout: 10000 });
    await page.waitForFunction(() => { const e = document.querySelector('#aceite-envio'); return !!e && e.textContent.indexOf('Sem conexão com o servidor') < 0; }, null, { timeout: 10000 });
    ok('49 volta: Marcar como enviado ligado de novo', !(await desligado(page, '#av-marcar')));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('50 dblclick em Marcar: 1 envio no servidor; um clique logo depois do 200 não grava outro', async () => {
    const pid = 'p50';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await page.dblclick('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    ok('50 logo depois do 200, Marcar fica desligado (pausa)', await desligado(page, '#av-marcar'));
    // um clique a mais depois do 200: com a pausa o botão não responde (botão desligado não dispara o clique)
    await page.evaluate(() => { const b = document.querySelector('#av-marcar'); if (b) b.click(); });
    await esperaLiga(page, '#av-marcar');
    const d = await esperaEnvios(pid, 1);
    ok('50 servidor: 1 envio só', (d.envios || []).length === 1, JSON.stringify(d.envios).slice(0, 200));
    ok('50 a tela mandou 1 pedido só', reqsAceite(page, 'enviado') === 1, reqsAceite(page, 'enviado'));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('51 item 2 inteiro: resposta perdida, sincroniza, clica: "já estava anotado", 1 envio; clica de novo: 2 envios', async () => {
    const pid = 'p51';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    const chaves = [];
    let perdas = 1;
    await page.route('**/api/aceite/enviado', async (route) => {
      chaves.push(route.request().postDataJSON().chave);
      if (perdas > 0) { perdas--; await route.fetch(); return route.abort('failed'); } // o servidor grava, a resposta se perde
      return route.continue();
    });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await page.click('#av-marcar');
    ok('51 resposta perdida: aviso "não grava duas vezes"', await tem(page, '#av-erro', SEM_RESPOSTA_GRAVA, 10000), await textoDe(page, '#av-erro'));
    // a sincronização traz o envio que o servidor gravou
    ok('51 a sincronização mostra o envio', await tem(page, '#av-envios', 'Enviado a ', 15000), await textoDe(page, '#av-envios'));
    ok('51 com o envio visto, o erro vira "Há um envio novo na lista. Confira se é o seu."', await tem(page, '#av-erro', 'Há um envio novo na lista. Confira se é o seu.', 10000), await textoDe(page, '#av-erro'));
    // clique com a chave velha: o servidor devolve a resposta guardada, nada novo é gravado e a tela não diz "Envio anotado."
    await page.click('#av-marcar');
    await esperaToast(page, 'Este envio já estava anotado. Se mandou de novo, marque outra vez.');
    ok('51 a chave é a mesma da resposta perdida', chaves.length === 2 && chaves[0] === chaves[1], JSON.stringify(chaves));
    const L1 = await pedidosDe(pid);
    ok('51 um envio só no servidor', ((L1[0] || {}).envios || []).length === 1, JSON.stringify((L1[0] || {}).envios).slice(0, 200));
    ok('51 o clique do "já estava anotado" não diz "Envio anotado."', (await textoDe(page, '#toast')).indexOf('Envio anotado.') < 0, await textoDe(page, '#toast'));
    // a chave foi zerada: o clique seguinte é um envio novo
    await esperaLiga(page, '#av-marcar');
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    const L2 = await esperaEnvios(pid, 2);
    ok('51 clica de novo: 2 envios', (L2.envios || []).length === 2, JSON.stringify(L2.envios).slice(0, 200));
    ok('51 o clique de novo usa chave nova', chaves.length === 3 && chaves[2] !== chaves[1], JSON.stringify(chaves));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('52 klAlteracaoPendente(): verdadeiro durante o envio e depois de resposta perdida; falso com a janela parada', async () => {
    const pid = 'p52';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const pendente = () => page.evaluate(() => window.klAlteracaoPendente());
    ok('52 janela parada: falso', (await pendente()) === false);
    // a primeira tentativa fica presa e depois se perde (o servidor não recebe); a segunda passa
    const segura = portao();
    let n = 0;
    await page.route('**/api/aceite/enviado', async (route) => {
      if (n++ === 0) { await segura.promessa; return route.abort('failed'); }
      return route.continue();
    });
    await page.click('#av-marcar');
    ok('52 com o envio em curso: verdadeiro', (await esperaReq(page, '/api/aceite/enviado')) && (await pendente()) === true);
    segura.solta();
    ok('52 depois da resposta perdida: verdadeiro', (await tem(page, '#av-erro', SEM_RESPOSTA_GRAVA, 10000)) && (await pendente()) === true, await textoDe(page, '#av-erro'));
    await esperaLiga(page, '#av-marcar');
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    ok('52 depois do envio confirmado: falso', (await pendente()) === false);
    const L = await pedidosDe(pid);
    ok('52 uma gravação só', ((L[0] || {}).envios || []).length === 1, JSON.stringify((L[0] || {}).envios).slice(0, 200));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('53 409 real: segura /api/changes, cancela pela API, clica Marcar: mensagem e botão desligado', async () => {
    const pid = 'p53';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    // a sincronização fica presa: a tela não sabe que o pedido foi cancelado
    const segura = portao();
    await page.route('**/api/changes**', async (route) => { await segura.promessa; await route.continue(); });
    const d = (await pedidosDe(pid))[0] || {};
    const rc = await rede('POST', '/api/aceite/cancelar', { chave: chave(), id: d.id, v: d.v, motivo: 'Cliente desistiu do projeto' });
    ok('53 cancelado pela API', rc.s === 200, rc.t);
    await page.click('#av-marcar');
    ok('53 409: a mensagem do servidor aparece na janela', await tem(page, '#av-erro', 'Este pedido não está mais aberto.', 10000), await textoDe(page, '#av-erro'));
    ok('53 409: Marcar fica desligado', await desligado(page, '#av-marcar'));
    ok('53 a resposta do envio teve status 409', page.__resp.some(([u, s]) => u.indexOf('/api/aceite/enviado') >= 0 && s === 409), JSON.stringify(page.__resp.filter(([u]) => u.indexOf('/api/aceite/enviado') >= 0)));
    const L = await pedidosDe(pid);
    ok('53 uma tentativa só e nada gravado', reqsAceite(page, 'enviado') === 1 && ((L[0] || {}).envios || []).length === 0, reqsAceite(page, 'enviado'));
    segura.solta();
    ok('53 a sincronização traz o cancelamento', await tem(page, '#av-aviso', 'cancelado', 15000), await textoDe(page, '#av-aviso'));
    ok('53 Marcar segue desligado depois do cancelamento', await desligado(page, '#av-marcar'));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('54 envio preso, Esc, abrir a janela de outro pedido, soltar: a nova continua viva e com os dados dela', async () => {
    const pa = 'p54a', pb = 'p54b';
    const arqsA = await criaProjeto(pa, 'c1', ['sala.png']);
    await fechaAPI(pa, arqsA.map((a) => a.id), null);
    const arqsB = await criaProjeto(pb, 'c2', ['cozinha.png']);
    await fechaAPI(pb, arqsB.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pa);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    // o envio do pedido A fica preso até o teste soltar
    const preso = portao();
    await page.route('**/api/aceite/enviado', async (route) => { await preso.promessa; await route.continue(); });
    await page.click('#av-marcar');
    ok('54 envio do pedido A em curso', await esperaReq(page, '/api/aceite/enviado'));
    await fechaJanela(page);
    ok('54 Esc fechou a janela de A com o envio preso', (await page.locator('#aceite-envio').count()) === 0);
    await abreArquivos(page, pb);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    ok('54 janela de B: arquivos de B', (await linksArq(page)).map((x) => x.download).join(',') === 'cozinha.png', JSON.stringify(await linksArq(page)));
    ok('54 janela de B: sem envio de A', (await textoDe(page, '#av-envios')).indexOf('Nenhum envio anotado ainda.') >= 0, await textoDe(page, '#av-envios'));
    preso.solta();
    const dA = await esperaEnvios(pa, 1);
    ok('54 A gravou o envio', (dA.envios || []).length === 1, JSON.stringify(dA.envios).slice(0, 200));
    await esperaToast(page, 'Envio anotado.');
    ok('54 a janela de B segue aberta', (await page.locator('#aceite-envio').count()) === 1);
    ok('54 B segue com o nome do projeto dela', (await textoDe(page, '#aceite-envio')).indexOf('Projeto p54b') >= 0);
    const dB = (await pedidosDe(pb))[0] || {};
    const texB = await page.evaluate(() => { const t = document.querySelector('#av-texto'); return t ? t.value : null; });
    ok('54 a mensagem da janela é a do pedido de B', !!dB.texto && texB === dB.texto, String(texB).slice(0, 120));
    ok('54 Marcar de B segue ligado', !(await desligado(page, '#av-marcar')));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('55 texto acima de LISTA_LINK_MAX: não navega, copia e avisa', async () => {
    const pid = 'p55';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    // o servidor não guarda um texto tão grande (a observação tem até 300 letras): a tela recebe o pedido com um texto longo
    const GRANDE = 'Mensagem longa de teste. '.repeat(200);
    const trocaTexto = (j) => {
      const c = (j.cols || {}).aceitesCliente || {};
      Object.keys(c).forEach((k) => { if (c[k]) c[k].texto = GRANDE; });
      (j.ops || []).forEach((o) => { if (o && o.coll === 'aceitesCliente' && o.doc) o.doc.texto = GRANDE; });
      return j;
    };
    const comTextoGrande = async (route) => {
      const r = await route.fetch();
      const j = await r.json().catch(() => null);
      if (!j) return route.fulfill({ response: r });
      return route.fulfill({ status: r.status(), contentType: 'application/json', json: trocaTexto(j) });
    };
    const preparo = async (page) => {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:' + PORTA });
      await page.route('**/api/all', comTextoGrande);
      await page.route('**/api/changes**', comTextoGrande);
    };
    const { ctx, page } = await novaPagina(null, 1, preparo);
    const abertas = [];
    ctx.on('page', (p) => abertas.push(p));
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const texto = await page.evaluate(() => { const t = document.querySelector('#av-texto'); return t ? t.value : null; });
    ok('55 a janela recebeu o texto longo', texto === GRANDE, String(texto).length);
    await page.click('#av-wa');
    await esperaToast(page, 'A mensagem é grande demais para o link. Foi copiada: cole na conversa.');
    ok('55 não abriu outra aba do WhatsApp', abertas.length === 0, abertas.length);
    const copiado = await esperaArea(page, GRANDE);
    ok('55 a área de transferência recebeu o texto inteiro', copiado === GRANDE, copiado ? copiado.length : copiado);
    ok('55 a janela segue aberta', (await page.locator('#aceite-envio').count()) === 1);
    await fechaJanela(page);
    await ctx.close();
  });

  caso('56 segundo toque em Compartilhar com o primeiro aberto: share chamado uma vez, sem toast', async () => {
    const pid = 'p56';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    // o share fica pendente até o teste soltar (para o segundo toque cair com o primeiro ainda aberto)
    const preparo = async (pg) => {
      await mockCompartilhar(true)(pg);
      await pg.addInitScript(() => {
        Object.defineProperty(navigator, 'share', { configurable: true, value: function (d) {
          window.__share.push({ clique: !!window.event && window.event.type === 'click', arquivos: ((d && d.files) || []).map((f) => ({ nome: f.name })) });
          return new Promise((res) => { window.__soltaShare = () => { res(); window.__shareFim++; }; });
        } });
      });
    };
    const { ctx, page } = await novaPagina(null, 1, preparo);
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await page.waitForFunction(() => { const b = document.querySelector('#av-compartilhar'); return !!b && !b.disabled; }, null, { timeout: 15000 });
    await page.click('#av-compartilhar');
    await page.waitForFunction(() => window.__share.length >= 1, null, { timeout: 10000 });
    // segundo toque: o botão pode estar desligado; o clique por script só chega se estiver ligado
    await page.evaluate(() => { const b = document.querySelector('#av-compartilhar'); if (b) b.click(); });
    const n = await page.evaluate(() => window.__share.length);
    ok('56 share chamado uma vez, com o primeiro toque ainda aberto', n === 1, n);
    ok('56 segundo toque sem toast de erro', (await textoDe(page, '#toast')).indexOf('Não deu para compartilhar') < 0, await textoDe(page, '#toast'));
    // o primeiro termina: a trava solta e o botão volta a compartilhar
    await page.evaluate(() => window.__soltaShare());
    await page.waitForFunction(() => window.__shareFim >= 1, null, { timeout: 10000 });
    await esperaLiga(page, '#av-compartilhar');
    await page.click('#av-compartilhar');
    await page.waitForFunction(() => window.__share.length >= 2, null, { timeout: 10000 });
    ok('56 depois de soltar, o botão compartilha de novo', (await page.evaluate(() => window.__share.length)) === 2);
    await page.evaluate(() => window.__soltaShare());
    await fechaJanela(page);
    await ctx.close();
  });

  caso('57 401 na segunda tentativa mantém a chave: a terceira manda a mesma', async () => {
    const pid = 'p57';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    const chaves = [];
    await page.route('**/api/aceite/enviado', async (route) => {
      chaves.push(route.request().postDataJSON().chave);
      const n = chaves.length;
      if (n === 1) return route.abort('failed'); // a primeira não chega ao servidor
      if (n === 2) { page.__provocados = 1; return route.fulfill({ status: 401, contentType: 'application/json', json: { erro: 'chave' } }); } // 401 provocado pelo teste
      return route.continue();
    });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await page.click('#av-marcar');
    ok('57 primeira tentativa perdida: aviso "não grava duas vezes"', await tem(page, '#av-erro', SEM_RESPOSTA_GRAVA, 10000), await textoDe(page, '#av-erro'));
    const r401 = page.waitForResponse((r) => r.url().indexOf('/api/aceite/enviado') >= 0 && r.status() === 401, { timeout: 15000 });
    await page.click('#av-marcar');
    await r401;
    await esperaLiga(page, '#av-marcar');
    ok('57 401: a janela segue aberta com uma mensagem', (await page.locator('#aceite-envio').count()) === 1 && (await textoDe(page, '#av-erro')).trim() !== '', await textoDe(page, '#av-erro'));
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    ok('57 as três tentativas usam a mesma chave', chaves.length === 3 && chaves[0] === chaves[1] && chaves[1] === chaves[2], JSON.stringify(chaves));
    const L = await pedidosDe(pid);
    ok('57 servidor: um envio só', ((L[0] || {}).envios || []).length === 1, JSON.stringify((L[0] || {}).envios).slice(0, 200));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('58 Voltar aos arquivos mostra o quadro; Esc continua fechando a janela Enviar', async () => {
    const pid = 'p58';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const volta = page.locator('#aceite-envio').getByRole('button', { name: 'Voltar aos arquivos', exact: true });
    ok('58 janela Enviar: botão "Voltar aos arquivos"', (await volta.count()) === 1);
    ok('58 janela Enviar: sem o "Fechar" antigo', (await page.locator('#aceite-envio [data-action="close-modal"]').count()) === 0);
    await volta.click();
    await page.waitForSelector(`#aceite-quadro[data-p="${pid}"]`, { timeout: 15000 });
    ok('58 voltou: o quadro do projeto aparece', await tem(page, '#aceite-quadro', 'Pedido nº 1 aguardando'), await textoDe(page, '#aceite-quadro'));
    ok('58 voltou: a janela Enviar saiu', (await page.locator('#aceite-envio').count()) === 0);
    await abreEnviar(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#aceite-envio'), null, { timeout: 5000 });
    ok('58 Esc continua fechando a janela Enviar', (await page.locator('#aceite-envio').count()) === 0);
    await ctx.close();
  });

  caso('48b 390 px: nome de 100 caracteres com "_" e duas pessoas: as janelas não passam da tela', async () => {
    const NOME = Array.from({ length: 100 }, (_, i) => (i % 5 === 4 ? '_' : 'M')).join('');
    // arquivo com nome de 100 letras, com "_", mais .png (o servidor aceita até 120 caracteres)
    const NOME_ARQ = Array.from({ length: 100 }, (_, i) => (i % 5 === 4 ? '_' : 'A')).join('') + '.png';
    const pid = 'p48b';
    // a janela inteira (#modal .modal) tem de existir e não ter rolagem lateral; a etapa também não pode ter
    const janelaSemRolagem = async (page, sel) => (await page.evaluate(() => !!document.querySelector('#modal .modal'))) && (await semRolagem(page, sel)) && (await semRolagem(page, '#modal .modal'));
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png', NOME_ARQ]);
    const gravado = await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: { nome: NOME, clienteId: 'c1', valor: 18500, status: 'orcamento', arquivos: arqs } });
    ok('48b projeto com o nome de 100 caracteres gravado', gravado.s === 200, gravado.t);
    // duas pessoas na janela: o cliente e uma pessoa extra (o servidor põe o cliente sozinho)
    const fechou = await fechaAPI(pid, arqs.map((a) => a.id), null, [{ nome: 'Bruno Souza', vinculo: 'conjuge', telefone: '(11) 98888-7777' }]);
    ok('48b pedido com duas pessoas fechado', fechou.s === 200, fechou.t);
    const { ctx, page } = await novaPagina({ width: 390, height: 844 }, 1, semCompartilhar);
    try {
      await abreArquivos(page, pid);
      await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
      ok('48b quadro sem rolagem lateral (janela inteira inclusive)', await janelaSemRolagem(page, '#aceite-quadro'));
      await abrePedir(page);
      ok('48b janela Pedir sem rolagem lateral (janela inteira inclusive)', await janelaSemRolagem(page, '#aceite-janela'));
      ok('48b janela Pedir: o arquivo de nome longo aparece na lista', (await textoDe(page, '#aceite-janela')).indexOf(NOME_ARQ) >= 0);
      await fechaJanela(page);
      await abreArquivos(page, pid);
      await botaoQuadro(page, 'Registrar resposta').click();
      await page.waitForSelector('#aceite-resposta [data-passo=resposta]');
      ok('48b janela Registrar resposta sem rolagem lateral (janela inteira inclusive)', await janelaSemRolagem(page, '#aceite-resposta'));
      await fechaJanela(page);
      await abreArquivos(page, pid);
      await botaoQuadro(page, 'Cancelar pedido').click();
      await page.waitForSelector('#aceite-motivo [data-passo=motivo]');
      ok('48b janela Cancelar sem rolagem lateral (janela inteira inclusive)', await janelaSemRolagem(page, '#aceite-motivo'));
      await fechaJanela(page);
      await abreArquivos(page, pid);
      await abreEnviar(page);
      ok('48b janela Enviar sem rolagem lateral (janela inteira inclusive)', await janelaSemRolagem(page, '#aceite-envio'));
      ok('48b janela Enviar: uma bolinha por pessoa', (await page.locator('input[name=av-pessoa]').count()) === 2);
      ok('48b janela Enviar: o nome inteiro, como texto', (await textoDe(page, '#aceite-envio')).indexOf(NOME) >= 0);
      ok('48b janela Enviar: o arquivo de nome longo aparece na lista', (await textoDe(page, '#aceite-envio')).indexOf(NOME_ARQ) >= 0);
      await captura(page.locator('#aceite-envio'), 'enviar-nome-longo.png');
      await fechaJanela(page);
    } catch (e) {
      ok('48b (execução)', false, e && e.message ? e.message.split('\n')[0] : e);
    } finally {
      await ctx.close().catch(() => {});
    }
  });

  caso('59 390 x 640: com a janela rolada até o fim, Marcar não volta ao alto e o envio aparece; 409 real mostra o aviso na parte de baixo', async () => {
    const vp = { width: 390, height: 640 };
    // a posição de rolagem da janela inteira (#modal .modal); naJanela: o elemento cruza a área visível dela
    const rolagem = (page) => page.evaluate(() => { const m = document.querySelector('#modal .modal'); return m ? m.scrollTop : -1; });
    const rolaFim = (page) => page.evaluate(() => { const m = document.querySelector('#modal .modal'); if (m) m.scrollTop = m.scrollHeight; return m ? m.scrollTop : -1; });
    const naJanela = (page, sel) => page.evaluate((s) => {
      const e = document.querySelector(s), m = document.querySelector('#modal .modal');
      if (!e || !m) return false;
      const a = e.getBoundingClientRect(), b = m.getBoundingClientRect();
      return a.height > 0 && a.bottom > b.top && a.top < b.bottom;
    }, sel);
    // parte A: Marcar com 200, com a janela rolada até o fim
    const pid = 'p59a';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina(vp, 1, semCompartilhar);
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    ok('59 a janela de 640 px tem o que rolar', await page.evaluate(() => { const m = document.querySelector('#modal .modal'); return !!m && m.scrollHeight > m.clientHeight + 40; }));
    await rolaFim(page);
    const antes = await rolagem(page);
    await page.click('#av-marcar');
    await esperaToast(page, 'Envio anotado.');
    const d = await esperaEnvios(pid, 1);
    ok('59 um envio no servidor', (d.envios || []).length === 1, JSON.stringify(d.envios).slice(0, 200));
    const depois = await rolagem(page);
    ok('59 a rolagem não volta ao alto depois do 200', depois > 0 && depois >= antes - 4, antes + ' → ' + depois);
    ok('59 #av-envios com o envio, visível na janela depois do 200', (await tem(page, '#av-envios', 'Enviado a ', 10000)) && (await naJanela(page, '#av-envios')), await textoDe(page, '#av-envios'));
    await fechaJanela(page);
    // parte B: pedido cancelado pela API com a sincronização presa: Marcar dá 409 real, com a janela rolada até o fim
    const pid2 = 'p59b';
    const arqs2 = await criaProjeto(pid2, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid2, arqs2.map((a) => a.id), null);
    await abreArquivos(page, pid2);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    const segura = portao();
    await page.route('**/api/changes**', async (route) => { await segura.promessa; await route.continue().catch(() => {}); });
    const d2 = (await pedidosDe(pid2))[0] || {};
    const rc = await rede('POST', '/api/aceite/cancelar', { chave: chave(), id: d2.id, v: d2.v, motivo: 'Cliente desistiu do projeto' });
    ok('59 cancelado pela API', rc.s === 200, rc.t);
    await rolaFim(page);
    await page.click('#av-marcar');
    ok('59 409: o aviso do servidor aparece e fica visível na parte de baixo', (await tem(page, '#av-erro', 'Este pedido não está mais aberto.', 10000)) && (await naJanela(page, '#av-erro')), await textoDe(page, '#av-erro'));
    ok('59 409: a resposta do envio teve status 409', page.__resp.some(([u, s]) => u.indexOf('/api/aceite/enviado') >= 0 && s === 409));
    segura.solta();
    await fechaJanela(page);
    await ctx.close();
  });

  caso('60 resposta cortada depois de a sincronização trazer o envio: "Há um envio novo na lista", sem "Sem resposta"; o clique seguinte não grava de novo', async () => {
    const pid = 'p60';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    const { ctx, page } = await novaPagina();
    // o envio do pedido deste teste aparece na sincronização (/api/changes); o teste só conta esse, não os de outros casos
    const sincronizou = portao();
    const temEnvioDoPedido = (j) => {
      const envioDo = (dd) => !!dd && dd.projetoId === pid && (dd.envios || []).length > 0;
      return !!j && ((j.ops || []).some((o) => !!o && o.coll === 'aceitesCliente' && envioDo(o.doc)) || Object.values((j.cols || {}).aceitesCliente || {}).some(envioDo));
    };
    let viu = false;
    await page.route('**/api/changes**', async (route) => {
      const r = await route.fetch();
      const corpo = await r.body();
      let j = null; try { j = JSON.parse(corpo.toString('utf8')); } catch (e) { j = null; }
      await route.fulfill({ response: r, body: corpo });
      if (!viu && temEnvioDoPedido(j)) { viu = true; sincronizou.solta(); }
    });
    // a primeira resposta é cortada só depois de a página ter recebido o envio gravado pelo servidor
    const chaves = [];
    let perdas = 1;
    await page.route('**/api/aceite/enviado', async (route) => {
      chaves.push(route.request().postDataJSON().chave);
      if (perdas > 0) {
        perdas--;
        await route.fetch(); // o servidor grava
        await Promise.race([sincronizou.promessa, sleep(15000)]);
        return route.abort('failed');
      }
      return route.continue();
    });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    await page.click('#av-marcar');
    ok('60 aviso "Há um envio novo na lista. Confira se é o seu."', await tem(page, '#av-erro', 'Há um envio novo na lista. Confira se é o seu.', 15000), await textoDe(page, '#av-erro'));
    ok('60 a sincronização trouxe o envio antes de a resposta cair', viu);
    ok('60 sem "Sem resposta do servidor"', (await textoDe(page, '#av-erro')).indexOf('Sem resposta do servidor') < 0, await textoDe(page, '#av-erro'));
    ok('60 o envio aparece na lista', await tem(page, '#av-envios', 'Enviado a ', 5000), await textoDe(page, '#av-envios'));
    // clique seguinte: a mesma chave, o servidor devolve o que já gravou e não grava outro
    await esperaLiga(page, '#av-marcar');
    await page.click('#av-marcar');
    await esperaToast(page, 'Este envio já estava anotado. Se mandou de novo, marque outra vez.');
    ok('60 mesma chave nos dois cliques', chaves.length === 2 && chaves[0] === chaves[1], JSON.stringify(chaves));
    const L = await pedidosDe(pid);
    ok('60 um envio só no servidor', ((L[0] || {}).envios || []).length === 1, JSON.stringify((L[0] || {}).envios).slice(0, 200));
    await fechaJanela(page);
    await ctx.close();
  });

  caso('61 Esc com a busca dos arquivos em curso: a busca é cancelada (requestfailed em /arquivo/) e a janela fecha', async () => {
    const pid = 'p61';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png', 'cozinha.png']);
    await fechaAPI(pid, arqs.map((a) => a.id), null);
    // a busca dos arquivos fica presa até o fim do teste
    const segura = portao();
    const { ctx, page } = await novaPagina({ width: 390, height: 844 }, 1, async (p) => {
      await mockCompartilhar(true)(p);
      await p.route('**/arquivo/**', async (route) => { await segura.promessa; await route.continue().catch(() => {}); });
    });
    const cancelados = [];
    page.on('requestfailed', (r) => { if (r.url().indexOf('/arquivo/') >= 0) cancelados.push(r.failure() ? r.failure().errorText : 'sem motivo'); });
    await abreArquivos(page, pid);
    await esperaTexto(page, '#aceite-quadro', 'Pedido nº 1 aguardando');
    await abreEnviar(page);
    ok('61 a busca dos arquivos começou', await esperaReq(page, '/arquivo/'));
    ok('61 enquanto a busca corre, Compartilhar fica desligado', await desligado(page, '#av-compartilhar'));
    await fechaJanela(page);
    for (let i = 0; i < 50 && cancelados.length === 0; i++) await sleep(100);
    ok('61 Esc cancelou a busca: requestfailed em /arquivo/', cancelados.length > 0, JSON.stringify(cancelados));
    ok('61 a janela Enviar fechou', await page.evaluate(() => { const m = document.querySelector('#modal'); return !m || m.innerHTML === ''; }));
    segura.solta();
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
