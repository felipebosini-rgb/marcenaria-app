// Avisos da aprovação antes da produção na tela (contrato PR 3, "Avisos antes da produção, versão nova e selo"): a caixa
// "Antes de iniciar a produção" com as linhas da aprovação (data-aviso), o botão "Abrir Arquivos", o banner do quadro
// "Projeto do Axiordos", o selo no cartão do projeto e a caixa nos dois caminhos (janela "Orçamento aprovado" e formulário),
// num Chromium sem janela (Playwright). Sobe o servidor do computador na porta fixa 21310 e o da nuvem na 21311 (com um
// usuário do perfil Escritório, que não tem proj.custo). Se alguma das portas já estiver ocupada, falha com aviso.
// Os casos rodam em 3 grupos paralelos no mesmo servidor: cada caso tem o seu contexto de navegador e os seus projetos.
// Precisa do Playwright (não entra no CI): sem ele ou sem Chromium, diz NÃO EXECUTADO e sai com 0; com falha, sai com 1.
// Uso: NODE_PATH=$(npm root -g) node tools/teste-aceite-avisos-tela.js   (ACEITE_CAPTURAS=pasta grava as janelas em 390 e 1280 px)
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
const { calcular, sanear } = require('../servidor/custo-previsto');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }

const RAIZ = path.join(__dirname, '..');
const PORTA = 21310, PORTA_NUVEM = 21311, DOM = 'gestao.teste.com.br';
const URL_LOCAL = 'http://127.0.0.1:' + PORTA + '/';
const FIXTURE = path.join(__dirname, 'fixtures', 'axiordos-projeto.axarq');
const CAPT = process.env.ACEITE_CAPTURAS || '';
const GRUPOS = 3;
const BASE_NUVEM = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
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
  aberto: (n) => 'O pedido nº ' + n + ' ainda não foi respondido.',
  aprovadoAntes: (k) => ' O último aprovado é o nº ' + k + '.',
  mudanca: (n) => 'O cliente pediu mudança no pedido nº ' + n + '.',
  semAprovado: ' Não há pedido aprovado.',
  igual: (dmAprov, n) => '✓ Aprovado pelo cliente em ' + dmAprov + ', pedido nº ' + n + '. O desenho é o mesmo.',
  semDesenho: (dmAprov, n) => 'Aprovado pelo cliente em ' + dmAprov + ', pedido nº ' + n + ', sem desenho do Axiordos. O sistema não consegue conferir a versão.',
  nova: (a, b) => 'O desenho foi salvo de novo depois da aprovação (aprovado: o de ' + a + '; atual: o de ' + b + '). Confira se algo que o cliente viu mudou.',
  antiga: (a, b) => 'O desenho que vale hoje é mais antigo que o aprovado (aprovado: o de ' + a + '; atual: o de ' + b + '). Confira qual vai para a produção.',
  valor: (a, b) => 'O cliente aprovou ' + brl(a) + ' e o projeto está em ' + brl(b) + '.',
  paralelas2: 'Há duas versões do desenho esperando escolha.',
  rodape: 'Você pode continuar mesmo assim.',
  titulo: 'Antes de iniciar a produção',
};
const SELO = { aberto: 'Aguardando cliente', mudanca: 'Cliente pediu mudança', igual: 'Aprovado pelo cliente', conferir: 'Aprovado pelo cliente: conferir' };
// R$ 18.500,00 a partir de um valor em reais (centavos inteiros, como o servidor)
function brl(v) {
  const c = Math.round(v * 100);
  return 'R$ ' + String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + pad2(c % 100);
}
const dm = (iso) => { const d = new Date(iso); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1); };
const hm = (iso) => { const d = new Date(iso); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); };
const diaLocal = (iso) => { const d = new Date(iso); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
// duas datas de desenho na mesma frase: dd/mm; se as duas caem no mesmo dia, dd/mm às hh:mm nas duas
function datasDesenho(a, b) {
  const mesmo = diaLocal(a) === diaLocal(b);
  const f = (x) => (mesmo ? dm(x) + ' às ' + hm(x) : dm(x));
  return [f(a), f(b)];
}

// ---------- servidor e API ----------
function portaLivre(porta) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(porta, '127.0.0.1');
  });
}
// pedido HTTP a um dos dois servidores (porta e cabeçalhos; corpo Buffer vai como octeto, o resto como JSON)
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
// os pedidos do projeto, com o id (a chave da coleção) e a versão (v), na ordem do número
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
// a versão atual do desenho com a data de envio (null se não há)
async function versaoAtual(pid) {
  const ax = await colDe('axiordosProjetos', pid);
  if (!ax || !ax.atual) return null;
  return (ax.versoes || []).find((v) => v && v.id === ax.atual) || null;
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
// versão nova do desenho: o servidor só lê o manifesto do .axarq (mesmo projeto, outra gravação)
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
// fecha um pedido novo pela API (a versão atual; o último pedido visto é o de maior número)
async function fechaPedido(pid, arqIds) {
  const ult = await ultimo(pid);
  const pr = await colDe('projetos', pid);
  const ax = await atualDoDesenho(pid, 5);
  return rede('POST', '/api/aceite/fechar', { chave: chave(), projetoId: pid, arquivos: arqIds, versao: ax, semDesenho: !ax, mostraValor: true,
    pessoas: [], observacao: '', ultimoVisto: ult ? { id: ult.id, estado: ult.estado } : null, atualVista: ax, valorVisto: pr ? pr.valor : null });
}
// resposta do pedido de maior número, pela API (o cliente da lista; com quem, alguém de fora); tipo 'aprovado' ou 'mudanca'
async function respondeUltimo(pid, tipo, quem) {
  const d = await ultimo(pid);
  if (!d) throw new Error('sem pedido em ' + pid);
  return rede('POST', '/api/aceite/resposta', { chave: chave(), id: d.id, v: d.v, tipo: tipo || 'aprovado', ...(quem ? { pessoa: 'outra', quem, vinculo: 'conjuge' } : { pessoa: 0 }),
    canal: 'whatsapp', respondeuEm: new Date(Date.now() - 60000).toISOString(), textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true, semComprovante: 'Cliente respondeu em outro aparelho' });
}
// muda um campo do projeto pela API, com o resto como está
async function mudaProjeto(pid, campos) {
  const pr = await colDe('projetos', pid);
  return rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, campos) });
}

// ---------- navegador ----------
// falhas de rede provocadas pelo próprio teste (caso sem conexão) e fonts.css ficam de fora
function ignorado(m) {
  const u = (m.location() && m.location().url) || '';
  const t = m.text();
  if (u.indexOf('fonts.css') >= 0 || t.indexOf('fonts.css') >= 0) return true;
  if (/net::ERR_INTERNET_DISCONNECTED/.test(t)) return true;
  return false;
}
// uma página do computador; page.__dialogos guarda as perguntas e page.__aceitar diz se a próxima é aceita
async function novaPagina(vp) {
  const ctx = await browser.newContext({ viewport: vp || { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  contextos.push(ctx);
  const page = await ctx.newPage();
  page.__aceitar = false;
  page.__dialogos = [];
  page.on('pageerror', (e) => erros.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !ignorado(m)) erros.push('console: ' + m.text()); });
  page.on('dialog', (d) => { page.__dialogos.push(d.message()); if (page.__aceitar) d.accept(); else d.dismiss(); });
  await page.goto(URL_LOCAL);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
  return { ctx, page };
}
async function clica(page, sel) {
  await page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('sem ' + s); el.click(); }, sel);
}
async function esperaH2(page, titulo) {
  await page.waitForFunction((t) => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === t; }, titulo, { timeout: 10000 });
}
// fecha a janela aberta pelo botão; false se ela não saiu (por exemplo, pergunta recusada)
async function fechaModal(page) {
  await clica(page, '#modal [data-action="close-modal"]');
  try { await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }); return true; } catch (e) { return false; }
}
async function abreProjetos(page) { await clica(page, '#tab-projetos'); }
async function esperaCartao(page, pid) {
  await page.waitForFunction((p) => Array.from(document.querySelectorAll('.pcard')).some((c) => c.querySelector('[data-id="' + p + '"]')), pid, { timeout: 15000 });
}
// janela "Orçamento aprovado" (botão de avançar do cartão)
async function abreAprovar(page, pid) {
  await abreProjetos(page);
  const sel = '[data-action="avancar"][data-id="' + pid + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await esperaH2(page, 'Orçamento aprovado');
}
// formulário do projeto com a etapa em Produção (a caixa aparece no formulário)
async function abreProducao(page, pid) {
  await abreProjetos(page);
  const sel = '[data-action="editar-projeto"][data-id="' + pid + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await esperaH2(page, 'Editar projeto');
  await page.selectOption('#f-st', 'producao');
  await page.waitForSelector('#w-avisos #avisos-produzir', { timeout: 15000 });
}
async function abreArquivos(page, pid) {
  await abreProjetos(page);
  const sel = '[data-action="arquivos"][data-id="' + pid + '"]';
  await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(page, sel);
  await page.waitForSelector('#aceite-quadro[data-p="' + pid + '"]', { timeout: 15000 });
}
// a caixa como a tela a mostra: classe, título, negritos, linhas (id, texto sem o botão, botões) e se cabe na largura
const caixaDe = (page) => page.evaluate(() => {
  const b = document.getElementById('avisos-produzir');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  const t = b.querySelector('b');
  return {
    classe: b.className,
    role: b.getAttribute('role'),
    titulo: t ? t.textContent.trim() : null,
    negritos: b.querySelectorAll('b').length,
    texto: b.textContent.replace(/\s+/g, ' ').trim(),
    linhas: Array.from(b.querySelectorAll('[data-aviso]')).map((p) => {
      const botoes = Array.from(p.querySelectorAll('button')).map((x) => ({ acao: x.getAttribute('data-action'), id: x.getAttribute('data-id'), rotulo: x.textContent.trim() }));
      const c = p.cloneNode(true);
      c.querySelectorAll('button').forEach((x) => x.remove());
      return { id: p.getAttribute('data-aviso'), txt: c.textContent.replace(/\s+/g, ' ').trim(), botoes, classe: p.className };
    }),
    cabe: r.left >= -1 && r.right <= window.innerWidth + 1,
  };
});
const linha = (c, id) => (c && c.linhas ? c.linhas.find((l) => l.id === id) || null : null);
// quantos botões "Abrir Arquivos" a caixa tem (só um, na primeira linha da aprovação que não é verde)
const botoesAceite = (c) => (c && c.linhas ? c.linhas.reduce((n, l) => n + l.botoes.filter((b) => b.acao === 'aviso-aceite').length, 0) : -1);
// espera a linha com este id ter este trecho de texto (a caixa muda quando chega dado novo)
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
// o selo do cartão do projeto: texto e classe (null se não há selo; card false se o cartão não está na lista)
const seloDe = (page, pid) => page.evaluate((p) => {
  const c = Array.from(document.querySelectorAll('.pcard')).find((x) => x.querySelector('[data-id="' + p + '"]'));
  if (!c) return { card: false, selo: null };
  const s = c.matches('[data-aceite-selo]') ? c : c.querySelector('[data-aceite-selo]');
  if (!s) return { card: true, selo: null };
  const b = s.matches('.badge') ? s : (s.querySelector('.badge') || s);
  return { card: true, selo: { txt: s.textContent.replace(/\s+/g, ' ').trim(), classe: b.className } };
}, pid);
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
// o banner do quadro "Projeto do Axiordos" (null se não há)
const bannerDe = (page) => page.evaluate(() => {
  const e = document.querySelector('[data-aceite-desenho]');
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { txt: e.textContent.replace(/\s+/g, ' ').trim(), classe: e.className, cabe: r.left >= -1 && r.right <= window.innerWidth + 1 };
});
async function esperaBanner(page, trecho, tempo) {
  try {
    await page.waitForFunction((t) => { const e = document.querySelector('[data-aceite-desenho]'); return !!e && e.textContent.indexOf(t) >= 0; }, trecho, { timeout: tempo || 10000 });
    return true;
  } catch (e) { return false; }
}
// espera (até o tempo) que fn, assíncrona, devolva true; sem tempo fixo: confere o servidor a cada 200 ms
async function esperaServidor(fn, tempo) {
  for (let i = 0; i < Math.ceil((tempo || 10000) / 200); i++) { if (await fn()) return true; await sleep(200); }
  return false;
}
// a pergunta do navegador (confirm) chega até o tempo; a espera começa antes do clique
const esperaDialogo = (page, tempo) => page.waitForEvent('dialog', { timeout: tempo || 5000 }).then(() => true, () => false);
// espera a linha com este id sair da caixa (a caixa continua na tela)
async function esperaSemLinha(page, id, tempo) {
  try {
    await page.waitForFunction((i) => { const b = document.getElementById('avisos-produzir'); return !!b && !b.querySelector('[data-aviso="' + i + '"]'); }, id, { timeout: tempo || 10000 });
    return true;
  } catch (e) { return false; }
}
// quantos pedidos há no cache do aparelho (a mesma base que a tela lê ao abrir); -1 se não deu para ler
const cacheAceites = (page) => page.evaluate(() => new Promise((ok) => {
  try {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(-1);
    r.onsuccess = () => {
      const db = r.result;
      const q = db.transaction('kv').objectStore('kv').get('estado');
      q.onsuccess = () => { const e = q.result; db.close(); ok(e && e.cache && e.cache.aceitesCliente ? Object.keys(e.cache.aceitesCliente).length : 0); };
      q.onerror = () => { db.close(); ok(-1); };
    };
  } catch (e) { ok(-1); }
}));
// digita no valor do formulário e sai do campo (o change é que redesenha a caixa, como na tela)
async function digitaValor(page, v) {
  await page.fill('#f-val', v);
  await page.locator('#f-val').press('Tab');
}
// a página não rola de lado (a janela e a página)
const cabeNaTela = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
// a caixa e o quadro não rolam de lado: o elemento e a página cabem
const semRolagemDe = (page, sel) => page.evaluate((s) => {
  const e = document.querySelector(s);
  return !!e && e.scrollWidth <= e.clientWidth + 1;
}, sel);
// captura de tela, só com ACEITE_CAPTURAS
async function captura(locator, nome) { if (CAPT) await locator.screenshot({ path: path.join(CAPT, nome) }); }

// tira do cache do aparelho as coleções de aprovação (a página /api/ping é JSON, sem a tela); true se deu
async function tiraAceitesDoCache(ctx) {
  const p0 = await ctx.newPage();
  await p0.goto(URL_LOCAL + 'api/ping');
  const tirou = await p0.evaluate(() => new Promise((res) => {
    try {
      const r = indexedDB.open('klistocch', 1);
      r.onerror = () => res(false);
      r.onsuccess = () => {
        const db = r.result, t = db.transaction('kv', 'readwrite'), st = t.objectStore('kv'), q = st.get('estado');
        q.onsuccess = () => {
          const e = q.result;
          if (!e || !e.cache) { db.close(); return res(false); }
          delete e.cache.aceitesCliente; delete e.cache.axiordosProjetos;
          st.put(e, 'estado');
          t.oncomplete = () => { db.close(); res(true); };
          t.onerror = () => { db.close(); res(false); };
        };
      };
    } catch (e) { res(false); }
  }));
  await p0.close();
  return tirou === true;
}
// o previsto do projeto fechado pela rota do servidor, com um rascunho só de horas. O custo do projeto fica igual ao previsto:
// com o previsto fechado e em dia, a caixa não tem a linha do custo. O total vem do mesmo cálculo do servidor (custo-previsto.js).
const RASC_SO_HORAS = { perda: 15, folga: 10, mult: 2.2, horas: { producao: 20, montagem: 0, valorHora: 45 }, itens: [] };
async function fechaPrevistoEmDia(pid) {
  const pr = await colDe('projetos', pid);
  const copia = () => JSON.parse(JSON.stringify(RASC_SO_HORAS));
  const calc = calcular(sanear(copia()), {}, 45, diaLocal(new Date().toISOString()));
  return rede('POST', '/api/custo/fechar', { projetoId: pid, chave: chave(), v: Number(pr && pr.v) || 0, previstoVisto: '', motivo: '', custo: copia(), visto: { itens: [], total: calc.total } });
}

// ---------- casos do computador (porta 21310) ----------
async function casos() {
  await criaCliente('c1', 'Ana Souza', '(11) 99999-0000');
  await criaCliente('c2', 'Carlos Lima');

  caso('1 nenhuma aprovação: a linha "Não há aprovação" com "Abrir Arquivos", caixa em alerta, sem selo', async () => {
    const pid = 'v1';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('1 linha da aprovação: "Não há aprovação do cliente registrada."', await esperaLinha(page, 'aceite', TXT.nenhum));
    const c = await caixaDe(page);
    const l = linha(c, 'aceite');
    ok('1 a linha da aprovação tem o texto certo', !!l && l.txt === TXT.nenhum, JSON.stringify(l));
    ok('1 o botão "Abrir Arquivos" está na linha da aprovação', !!l && l.botoes.length === 1 && l.botoes[0].acao === 'aviso-aceite' && l.botoes[0].rotulo === 'Abrir Arquivos', JSON.stringify(l && l.botoes));
    ok('1 a caixa tem a classe warn e o título em <b>', !!c && /\bwarn\b/.test(c.classe) && c.titulo === TXT.titulo, JSON.stringify(c && c.classe));
    const s = await seloDe(page, pid);
    ok('1 o cartão existe e não tem selo quando não há pedido', s.card && s.selo === null, JSON.stringify(s));
    await ctx.close();
  });

  caso('2 aberto: "ainda não foi respondido" e selo "Aguardando cliente"', async () => {
    const pid = 'v2';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('2 linha: "O pedido nº 1 ainda não foi respondido."', await esperaLinha(page, 'aceite', TXT.aberto(1)));
    ok('2 linha exata, sem "O último aprovado"', ((await linha(await caixaDe(page), 'aceite')) || {}).txt === TXT.aberto(1), JSON.stringify(await linha(await caixaDe(page), 'aceite')));
    await abreProjetos(page);
    await esperaCartao(page, pid);
    ok('2 selo "Aguardando cliente"', await esperaSelo(page, pid, SELO.aberto));
    await ctx.close();
  });

  caso('3 aberto com aprovado antes, mudança com aprovado antes, mudança sem aprovado', async () => {
    const pid = 'v3';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const r1 = await respondeUltimo(pid, 'aprovado');
    ok('3 nº 1 aprovado pela API', r1.s === 200, r1.t);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('3 aberto com aprovado antes: "O pedido nº 2 ainda não foi respondido. O último aprovado é o nº 1."', await esperaLinha(page, 'aceite', TXT.aberto(2) + TXT.aprovadoAntes(1)));
    const r2 = await respondeUltimo(pid, 'mudanca');
    ok('3 nº 2 com mudança pela API', r2.s === 200, r2.t);
    ok('3 mudança com aprovado antes: "O cliente pediu mudança no pedido nº 2. O último aprovado é o nº 1."', await esperaLinha(page, 'aceite', TXT.mudanca(2) + TXT.aprovadoAntes(1)));
    await abreProjetos(page);
    await esperaCartao(page, pid);
    ok('3 selo "Cliente pediu mudança"', await esperaSelo(page, pid, SELO.mudanca));
    await ctx.close();

    const pid3b = 'v3b';
    const arqs2 = await criaProjeto(pid3b, 'c1', ['sala.png']);
    await fechaPedido(pid3b, arqs2.map((a) => a.id));
    await respondeUltimo(pid3b, 'mudanca');
    const { ctx: ctx2, page: page2 } = await novaPagina();
    await abreProducao(page2, pid3b);
    ok('3b mudança sem aprovado: "O cliente pediu mudança no pedido nº 1. Não há pedido aprovado."', await esperaLinha(page2, 'aceite', TXT.mudanca(1) + TXT.semAprovado));
    await ctx2.close();
  });

  caso('4 aprovado igual: linha verde com "✓ ", sem botão, selo "Aprovado pelo cliente" sem alerta, sem banner', async () => {
    const pid = 'v4';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    const esperado = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    ok('4 linha verde: "✓ Aprovado pelo cliente em DD/MM, pedido nº 1. O desenho é o mesmo."', await esperaLinha(page, 'aceite', esperado), JSON.stringify(await linha(await caixaDe(page), 'aceite')));
    const c = await caixaDe(page);
    const l = linha(c, 'aceite');
    ok('4 o texto da linha verde é exato', !!l && l.txt === esperado, JSON.stringify(l && l.txt));
    ok('4 a linha verde não tem botão "Abrir Arquivos"', !!l && botoesAceite(c) === 0, JSON.stringify(l && l.botoes));
    await abreProjetos(page);
    await esperaCartao(page, pid);
    const s = await seloDe(page, pid);
    ok('4 selo "Aprovado pelo cliente"', await esperaSelo(page, pid, SELO.igual), JSON.stringify(s));
    ok('4 selo sem a classe warn', !!s.selo && !/\bwarn\b/.test(s.selo.classe), JSON.stringify(s));
    await clica(page, '#tab-projetos');
    await abreArquivos(page, pid);
    ok('4 sem banner no quadro quando o desenho é o mesmo', (await bannerDe(page)) === null);
    await ctx.close();
  });

  caso('5 desenho novo depois da aprovação: linha com as duas datas, um só botão, selo "conferir" e banner no quadro', async () => {
    const pid = 'v5';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const v1 = await atualDoDesenho(pid);
    const arqs = [await enviaArquivo('cozinha.png')];
    await fechaPedido(pid, [(await colDe('projetos', pid)).arquivos[0].id]);
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const nova = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=' + encodeURIComponent(v1), versaoNova('e5'));
    ok('5 versão nova gravada pela API', nova.s === 200, nova.t);
    let v2 = v1;
    for (let i = 0; i < 50 && v2 === v1; i++) { await sleep(200); v2 = (await colDe('axiordosProjetos', pid) || {}).atual || v1; }
    ok('5 o servidor tem outra versão atual', v2 !== v1);
    const va = await versaoAtual(pid);
    const [a, b] = datasDesenho(d.desenho.enviadoEm, va.enviadoEm);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    const esperado = TXT.nova(a, b);
    ok('5 linha: "O desenho foi salvo de novo depois da aprovação (aprovado: o de X; atual: o de Y)."', await esperaLinha(page, 'aceite', esperado), JSON.stringify(await linha(await caixaDe(page), 'aceite')));
    const c = await caixaDe(page);
    ok('5 um só botão "Abrir Arquivos" na caixa', botoesAceite(c) === 1, JSON.stringify(c && c.linhas));
    await abreProjetos(page);
    await esperaCartao(page, pid);
    ok('5 selo "Aprovado pelo cliente: conferir"', await esperaSelo(page, pid, SELO.conferir));
    const s = await seloDe(page, pid);
    ok('5 selo de conferir sem a classe ok', !!s.selo && !/\bok\b/.test(s.selo.classe), JSON.stringify(s));
    await clica(page, '#tab-projetos');
    await abreArquivos(page, pid);
    ok('5 banner no quadro com a mesma frase, classe warn', await esperaBanner(page, TXT.nova(a, b)) && /\bwarn\b/.test((await bannerDe(page)).classe), JSON.stringify(await bannerDe(page)));
    await ctx.close();
  });

  caso('6 desenho atual mais antigo que o aprovado (escolha de versão): linha e banner', async () => {
    const pid = 'v6';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const v1 = await atualDoDesenho(pid);
    const nova = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=' + encodeURIComponent(v1), versaoNova('e6'));
    ok('6 versão nova gravada pela API', nova.s === 200, nova.t);
    const v2 = await esperaVersaoAtualMudou(pid, v1);
    const arqs = (await colDe('projetos', pid)).arquivos || [];
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const esc = await rede('POST', '/api/axiordos/escolher', { projetoId: pid, versao: v1, atualVista: v2, paralelasVistas: [] });
    ok('6 escolhida a versão antiga pela API', esc.s === 200, esc.t);
    const va = await versaoAtual(pid);
    const [a, b] = datasDesenho(d.desenho.enviadoEm, va.enviadoEm);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('6 linha: "O desenho que vale hoje é mais antigo que o aprovado (...)"', await esperaLinha(page, 'aceite', TXT.antiga(a, b)), JSON.stringify(await linha(await caixaDe(page), 'aceite')));
    await clica(page, '#tab-projetos');
    await abreArquivos(page, pid);
    ok('6 banner no quadro com a mesma frase', await esperaBanner(page, TXT.antiga(a, b)));
    await ctx.close();
  });

  caso('7 aprovado sem desenho do Axiordos: "não consigo conferir a versão"', async () => {
    const pid = 'v7';
    await criaProjeto(pid, 'c1', ['sala.png'], undefined, false);
    const arqs = (await colDe('projetos', pid)).arquivos || [];
    const f = await fechaPedido(pid, arqs.map((a) => a.id));
    ok('7 pedido sem desenho fechado pela API', f.s === 200, f.t);
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('7 linha: "Aprovado pelo cliente em DD/MM, pedido nº 1, sem desenho do Axiordos. O sistema não consegue conferir a versão."',
      await esperaLinha(page, 'aceite', TXT.semDesenho(dm((d.resposta || {}).respondeuEm), 1)), JSON.stringify(await linha(await caixaDe(page), 'aceite')));
    await ctx.close();
  });

  caso('8 valor mudou depois da aprovação: a linha verde continua e a linha do valor aparece, um só botão', async () => {
    const pid = 'v8';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png'], 18500);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const r = await mudaProjeto(pid, { valor: 19200 });
    ok('8 valor trocado pela API', r.s === 200, r.t);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('8 linha do valor: "O cliente aprovou R$ 18.500,00 e o projeto está em R$ 19.200,00."', await esperaLinha(page, 'aceite-valor', TXT.valor(18500, 19200)), JSON.stringify(await caixaDe(page)));
    const c = await caixaDe(page);
    ok('8 a linha verde continua na caixa', !!linha(c, 'aceite') && linha(c, 'aceite').txt === TXT.igual(dm((d.resposta || {}).respondeuEm), 1), JSON.stringify(linha(c, 'aceite')));
    ok('8 um só botão "Abrir Arquivos" (na linha que não é verde)', botoesAceite(c) === 1, JSON.stringify(c && c.linhas));
    await ctx.close();
  });

  caso('9 versões em paralelo sem escolha: com e sem pedido, a linha "Há duas versões"', async () => {
    const pid = 'v9a';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const conf = await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=', versaoNova('f9'));
    ok('9 segundo envio sem a base: choque', conf.s === 200 && !!conf.j && conf.j.situacao === 'conflito', conf.t);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('9 sem pedido: linha "Há duas versões do desenho esperando escolha."', await esperaLinha(page, 'aceite-paralelas', TXT.paralelas2), JSON.stringify(await caixaDe(page)));
    ok('9 sem pedido: a linha "Não há aprovação" continua', await esperaLinha(page, 'aceite', TXT.nenhum));
    await ctx.close();

    const pid2 = 'v9b';
    const arqs = await criaProjeto(pid2, 'c1', ['sala.png']);
    await fechaPedido(pid2, arqs.map((a) => a.id));
    const conf2 = await rede('POST', '/api/axiordos/versao?projetoId=' + pid2 + '&base=', versaoNova('f9b'));
    ok('9 segundo envio (com pedido) sem a base: choque', conf2.s === 200 && !!conf2.j && conf2.j.situacao === 'conflito', conf2.t);
    const { ctx: ctx2, page: page2 } = await novaPagina();
    await abreProducao(page2, pid2);
    ok('9 com pedido: linha do pedido e linha das versões', await esperaLinha(page2, 'aceite-paralelas', TXT.paralelas2) && await esperaLinha(page2, 'aceite', TXT.aberto(1)), JSON.stringify(await caixaDe(page2)));
    await ctx2.close();
  });

  caso('10 os dois caminhos (janela Orçamento aprovado e formulário) mostram a mesma caixa', async () => {
    const pid = 'v10';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    ok('10 janela de aprovar: linha da aprovação', await esperaLinha(page, 'aceite', TXT.aberto(1)));
    const c1 = await caixaDe(page);
    await fechaModal(page);
    await abreProducao(page, pid);
    ok('10 formulário: linha da aprovação', await esperaLinha(page, 'aceite', TXT.aberto(1)));
    const c2 = await caixaDe(page);
    ok('10 as duas caixas têm as mesmas linhas, textos, botões e classe', !!c1 && !!c2 && JSON.stringify([c1.classe, c1.titulo, c1.linhas]) === JSON.stringify([c2.classe, c2.titulo, c2.linhas]),
      JSON.stringify([c1 && c1.linhas, c2 && c2.linhas]));
    await ctx.close();
  });

  caso('11 iniciar a produção com o aviso à vista: grava producao (confere em /api/all)', async () => {
    const pid = 'v11';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    ok('11 a caixa com a linha da aprovação está antes de gravar', await esperaLinha(page, 'aceite', TXT.aberto(1)));
    await clica(page, '#modal button[type="submit"]');
    await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }).catch(() => null);
    await esperaServidor(async () => { const x = await colDe('projetos', pid); return !!x && x.status === 'producao'; }, 10000);
    const pr = await colDe('projetos', pid);
    ok('11 o projeto foi para producao', !!pr && pr.status === 'producao', pr && pr.status);
    await ctx.close();
  });

  caso('12 "Abrir Arquivos": sem alteração abre sem pergunta; com alteração pergunta, recusar fica, aceitar abre', async () => {
    const pid = 'v12';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    await esperaLinha(page, 'aceite', TXT.aberto(1));
    await clica(page, '#avisos-produzir [data-action="aviso-aceite"]');
    const abriu = await page.waitForSelector('#aceite-quadro[data-p="' + pid + '"]', { timeout: 10000 }).then(() => true, () => false);
    ok('12 sem alteração: Abrir Arquivos abre o quadro', abriu);
    ok('12 sem alteração: nenhuma pergunta', page.__dialogos.length === 0, page.__dialogos.join('|'));
    await fechaModal(page);
    await abreAprovar(page, pid);
    await page.fill('#f-fech', '2026-12-20');
    page.__dialogos.length = 0; page.__aceitar = false;
    const perguntou = esperaDialogo(page);
    await clica(page, '#avisos-produzir [data-action="aviso-aceite"]');
    await perguntou;
    ok('12 com alteração não salva: pergunta antes de abrir', page.__dialogos.length === 1 && page.__dialogos[0].indexOf('As alterações desta janela ainda não foram salvas') === 0, page.__dialogos.join('|'));
    ok('12 recusar: a janela de aprovar continua com a data digitada', (await page.evaluate(() => { const h = document.querySelector('#modal h2'); return h ? h.textContent.trim() : ''; })) === 'Orçamento aprovado' && (await page.inputValue('#f-fech')) === '2026-12-20');
    page.__aceitar = true;
    await clica(page, '#avisos-produzir [data-action="aviso-aceite"]');
    const abriu2 = await page.waitForSelector('#aceite-quadro[data-p="' + pid + '"]', { timeout: 10000 }).then(() => true, () => false);
    ok('12 aceitar: o quadro de Arquivos abre', abriu2);
    await ctx.close();
  });

  caso('13 dado novo chega com a caixa na tela: a caixa muda e o campo digitado e o foco continuam', async () => {
    const pid = 'v13';
    await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('13 começa com "Não há aprovação"', await esperaLinha(page, 'aceite', TXT.nenhum));
    await page.focus('#f-prev');
    await page.fill('#f-prev', '2027-01-15');
    const arqs = (await colDe('projetos', pid)).arquivos || [];
    const f = await fechaPedido(pid, arqs.map((a) => a.id));
    ok('13 pedido gravado pela API enquanto o campo tem texto', f.s === 200, f.t);
    ok('13 a caixa mostra o pedido novo', await esperaLinha(page, 'aceite', TXT.aberto(1)));
    ok('13 o campo Entrega prevista continua com o digitado', (await page.inputValue('#f-prev')) === '2027-01-15', await page.inputValue('#f-prev'));
    ok('13 a etapa continua Produção', (await page.inputValue('#f-st')) === 'producao');
    ok('13 o foco continua no campo', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-prev');
    await ctx.close();
  });

  caso('14 selo em cada estado, em orçamento, produção e instalação; sem selo em finalizado', async () => {
    const { ctx, page } = await novaPagina();
    // a: nenhum pedido
    await criaProjeto('s14a', 'c1', ['sala.png']);
    // b: aberto
    const arqB = await criaProjeto('s14b', 'c1', ['sala.png']);
    await fechaPedido('s14b', arqB.map((a) => a.id));
    // c: mudança sem aprovado
    const arqC = await criaProjeto('s14c', 'c1', ['sala.png']);
    await fechaPedido('s14c', arqC.map((a) => a.id));
    await respondeUltimo('s14c', 'mudanca');
    // d: aprovado igual (depois vai para produção e instalação)
    const arqD = await criaProjeto('s14d', 'c1', ['sala.png']);
    await fechaPedido('s14d', arqD.map((a) => a.id));
    await respondeUltimo('s14d', 'aprovado');
    // e: aprovado e desenho novo
    const arqE = await criaProjeto('s14e', 'c1', ['sala.png']);
    const v1e = await atualDoDesenho('s14e');
    await fechaPedido('s14e', arqE.map((a) => a.id));
    await respondeUltimo('s14e', 'aprovado');
    await rede('POST', '/api/axiordos/versao?projetoId=s14e&base=' + encodeURIComponent(v1e), versaoNova('a14e'));
    // f: aprovado e valor outro
    const arqF = await criaProjeto('s14f', 'c1', ['sala.png'], 18500);
    await fechaPedido('s14f', arqF.map((a) => a.id));
    await respondeUltimo('s14f', 'aprovado');
    await mudaProjeto('s14f', { valor: 19200 });
    // g: aprovado e finalizado
    const arqG = await criaProjeto('s14g', 'c1', ['sala.png']);
    await fechaPedido('s14g', arqG.map((a) => a.id));
    await respondeUltimo('s14g', 'aprovado');
    await mudaProjeto('s14g', { status: 'finalizado' });
    await abreProjetos(page);
    await esperaCartao(page, 's14b');
    await esperaCartao(page, 's14g');
    const sa = await seloDe(page, 's14a');
    ok('14 nenhum pedido: o cartão existe e não tem selo', sa.card && sa.selo === null, JSON.stringify(sa));
    ok('14 aberto: "Aguardando cliente"', await esperaSelo(page, 's14b', SELO.aberto));
    ok('14 mudança: "Cliente pediu mudança"', await esperaSelo(page, 's14c', SELO.mudanca));
    ok('14 aprovado igual: "Aprovado pelo cliente"', await esperaSelo(page, 's14d', SELO.igual));
    ok('14 aprovado e desenho novo: "Aprovado pelo cliente: conferir"', await esperaSelo(page, 's14e', SELO.conferir));
    ok('14 aprovado e valor outro: "Aprovado pelo cliente: conferir"', await esperaSelo(page, 's14f', SELO.conferir));
    const sg = await seloDe(page, 's14g');
    ok('14 finalizado: o cartão existe e não tem selo', sg.card && sg.selo === null, JSON.stringify(sg));
    await mudaProjeto('s14d', { status: 'producao' });
    ok('14 em produção: o selo continua', await esperaSelo(page, 's14d', SELO.igual));
    await mudaProjeto('s14d', { status: 'instalacao' });
    ok('14 em instalação: o selo continua', await esperaSelo(page, 's14d', SELO.igual));
    await ctx.close();
  });

  caso('15 <b> no nome do projeto aparece como texto na janela de aprovar; a caixa só tem o título em negrito', async () => {
    const pid = 'v15';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const pr = await colDe('projetos', pid);
    await rede('POST', '/api/op', { coll: 'projetos', id: pid, op: 'set', data: Object.assign({}, pr, { nome: 'Armário <b>Teste</b>' }) });
    await fechaPedido(pid, arqs.map((a) => a.id));
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    await esperaLinha(page, 'aceite', TXT.aberto(1));
    const lead = await page.evaluate(() => { const m = document.querySelector('#modal'); const l = m.querySelector('.lead'); return { txt: l ? l.textContent : '', negritos: l ? l.querySelectorAll('b').length : -1 }; });
    ok('15 o nome com <b> aparece como texto na janela de aprovar', lead.txt.indexOf('Armário <b>Teste</b>') >= 0 && lead.negritos === 0, JSON.stringify(lead));
    const c = await caixaDe(page);
    ok('15 a caixa tem só o título em negrito', !!c && c.negritos === 1 && c.titulo === TXT.titulo, JSON.stringify(c && [c.negritos, c.titulo]));
    await fechaModal(page);
    await abreArquivos(page, pid);
    const negritoOk = await page.evaluate(() => Array.from(document.querySelectorAll('#aceite-quadro b')).every((b) => b.textContent.indexOf('<b>') < 0));
    ok('15 no quadro de Arquivos não sobra <b> ativo do nome', negritoOk);
    await ctx.close();
  });

  caso('16 390 px: a caixa e o banner cabem, sem rolagem de lado, na janela de aprovar, no formulário e no quadro', async () => {
    const pid = 'v16';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const v1 = await atualDoDesenho(pid);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=' + encodeURIComponent(v1), versaoNova('b16'));
    const { ctx, page } = await novaPagina({ width: 390, height: 844 });
    await abreAprovar(page, pid);
    await esperaLinha(page, 'aceite', 'O desenho foi salvo de novo');
    const c1 = await caixaDe(page);
    ok('16 390 px, aprovar: a caixa cabe na largura', !!c1 && c1.cabe, JSON.stringify(c1 && c1.cabe));
    ok('16 390 px, aprovar: a página não rola de lado', await cabeNaTela(page));
    await fechaModal(page);
    await abreProducao(page, pid);
    await esperaLinha(page, 'aceite', 'O desenho foi salvo de novo');
    const c2 = await caixaDe(page);
    ok('16 390 px, formulário: a caixa cabe na largura', !!c2 && c2.cabe);
    ok('16 390 px, formulário: a página não rola de lado', await cabeNaTela(page));
    await clica(page, '#modal [data-action="close-modal"]').catch(() => null);
    await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }).catch(() => null);
    await abreArquivos(page, pid);
    const bn = await bannerDe(page);
    ok('16 390 px, quadro: o banner cabe na largura', !!bn && bn.cabe, JSON.stringify(bn));
    ok('16 390 px, quadro: a página não rola de lado', await cabeNaTela(page));
    ok('16 390 px, quadro: o quadro de aceite não rola de lado', await semRolagemDe(page, '#aceite-quadro'));
    await ctx.close();
  });

  caso('17 modo campo (/?campo): sem selo, sem caixa e sem quadro de aceite', async () => {
    const pid = 'v17';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contextos.push(ctx);
    const page = await ctx.newPage();
    const errosC = [];
    page.on('pageerror', (e) => errosC.push(e.message));
    await page.goto(URL_LOCAL + '?campo');
    await page.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    ok('17 o modo campo está ligado', (await page.evaluate(() => window.KL_CAMPO === true)) === true);
    const sem = await page.evaluate(() => ({ selo: document.querySelectorAll('[data-aceite-selo]').length, caixa: !!document.getElementById('avisos-produzir'), quadro: !!document.getElementById('aceite-quadro') }));
    ok('17 sem selo, sem caixa e sem quadro de aceite', sem.selo === 0 && !sem.caixa && !sem.quadro, JSON.stringify(sem));
    ok('17 sem erros de JavaScript', errosC.length === 0, errosC.join(' | '));
    await ctx.close();
  });

  caso('19 ACEITE_CAPTURAS grava as janelas e o banner em 390 e 1280 px (só com a variável definida)', async () => {
    const st = pilha.getStore();
    if (!CAPT) { if (st) st.lin.push('  19 capturas: não gravadas (ACEITE_CAPTURAS vazio)'); return; }
    const pid = 'v19';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const v1 = await atualDoDesenho(pid);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    await rede('POST', '/api/axiordos/versao?projetoId=' + pid + '&base=' + encodeURIComponent(v1), versaoNova('c19'));
    const grande = await novaPagina();
    await abreProducao(grande.page, pid);
    await esperaLinha(grande.page, 'aceite', 'O desenho foi salvo de novo');
    await captura(grande.page.locator('#avisos-produzir'), '1280-caixa.png');
    await grande.ctx.close();
    const movel = await novaPagina({ width: 390, height: 844 });
    await abreProducao(movel.page, pid);
    await esperaLinha(movel.page, 'aceite', 'O desenho foi salvo de novo');
    await captura(movel.page.locator('#avisos-produzir'), '390-caixa.png');
    await movel.ctx.close();
    const quadro = await novaPagina({ width: 390, height: 844 });
    await abreArquivos(quadro.page, pid);
    await esperaBanner(quadro.page, 'O desenho foi salvo de novo');
    await captura(quadro.page.locator('#aceite-quadro'), '390-quadro.png');
    await quadro.ctx.close();
    const nomes = ['1280-caixa.png', '390-caixa.png', '390-quadro.png'];
    ok('19 as três capturas foram gravadas', nomes.every((n) => fs.existsSync(path.join(CAPT, n))), nomes.map((n) => n + '=' + fs.existsSync(path.join(CAPT, n))).join(' '));
  });

  caso('21 formulário: a caixa usa o valor digitado (aprovado por 18.500; digita 19.200: a linha do valor aparece; vazio, de novo 19.200 e 18.500: some, volta, some)', async () => {
    const pid = 'v21';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png'], 18500);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const igualTxt = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('21 começa sem a linha do valor (18.500 gravado e 18.500 na tela)', (await esperaLinha(page, 'aceite', igualTxt)) && !linha(await caixaDe(page), 'aceite-valor'), JSON.stringify(await caixaDe(page)));
    await digitaValor(page, '19200');
    ok('21 digitou 19.200 e saiu do campo: a linha do valor aparece', await esperaLinha(page, 'aceite-valor', TXT.valor(18500, 19200)), JSON.stringify(await caixaDe(page)));
    const c1 = await caixaDe(page);
    ok('21 com 19.200: caixa em alerta, linha verde continua e um só botão "Abrir Arquivos"', !!c1 && /\bwarn\b/.test(c1.classe) && !!linha(c1, 'aceite') && linha(c1, 'aceite').txt === igualTxt && botoesAceite(c1) === 1, JSON.stringify(c1 && c1.linhas));
    ok('21 o campo continua com 19200 depois do aviso', (await page.inputValue('#f-val')) === '19200', await page.inputValue('#f-val'));
    await digitaValor(page, '');
    ok('21 campo vazio: a linha do valor some (o subProjeto gravaria sem valor)', await esperaSemLinha(page, 'aceite-valor'), JSON.stringify(await caixaDe(page)));
    await digitaValor(page, '19200');
    ok('21 de novo 19.200: a linha volta', await esperaLinha(page, 'aceite-valor', TXT.valor(18500, 19200)), JSON.stringify(await caixaDe(page)));
    await digitaValor(page, '18500');
    ok('21 volta a 18.500: a linha do valor some', await esperaSemLinha(page, 'aceite-valor'), JSON.stringify(await caixaDe(page)));
    const c3 = await caixaDe(page);
    ok('21 volta a 18.500: linha verde fica e nenhum botão "Abrir Arquivos"', !!linha(c3, 'aceite') && linha(c3, 'aceite').txt === igualTxt && botoesAceite(c3) === 0, JSON.stringify(c3 && c3.linhas));
    await ctx.close();
  });

  caso('22 lista de aprovações não chegou (o cache do aparelho não tem a coleção): a caixa não diz "Não há aprovação"; com a lista chegando, a linha verde aparece', async () => {
    const pid = 'v22';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const igualTxt = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    contextos.push(ctx);
    const p1 = await ctx.newPage();
    await p1.goto(URL_LOCAL);
    await p1.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    await abreProjetos(p1);
    await esperaCartao(p1, pid);
    const gravou = await esperaServidor(async () => (await cacheAceites(p1)) > 0, 15000);
    ok('22 o cache do aparelho guardou o pedido antes de tirar a coleção', gravou);
    await p1.close();
    // a página de teste em /api/ping (JSON, mesma origem, sem a tela) tira do cache as coleções de aprovação
    const p0 = await ctx.newPage();
    await p0.goto(URL_LOCAL + 'api/ping');
    const tirou = await p0.evaluate(() => new Promise((ok) => {
      try {
        const r = indexedDB.open('klistocch', 1);
        r.onerror = () => ok(false);
        r.onsuccess = () => {
          const db = r.result, t = db.transaction('kv', 'readwrite'), st = t.objectStore('kv'), q = st.get('estado');
          q.onsuccess = () => {
            const e = q.result;
            if (!e || !e.cache) { db.close(); return ok(false); }
            delete e.cache.aceitesCliente; delete e.cache.axiordosProjetos;
            st.put(e, 'estado');
            t.oncomplete = () => { db.close(); ok(true); };
            t.onerror = () => { db.close(); ok(false); };
          };
        };
      } catch (e) { ok(false); }
    }));
    ok('22 cache sem as coleções de aprovação (a lista não chegou ao aparelho)', tirou === true);
    await p0.close();
    const p2 = await ctx.newPage();
    const segurados = [];
    await p2.route('**/api/changes**', (rota) => { segurados.push(rota); }); // a resposta do servidor fica segurada
    await p2.goto(URL_LOCAL);
    await p2.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    await p2.waitForSelector('#tab-projetos', { timeout: 15000 });
    await abreProducao(p2, pid);
    ok('22 a leitura de /api/changes ficou segurada (a lista não chegou)', segurados.length > 0, String(segurados.length));
    const c = await caixaDe(p2);
    ok('22 sem a lista, a caixa não tem a linha da aprovação nem "Não há aprovação"', !!c && !linha(c, 'aceite') && c.texto.indexOf(TXT.nenhum) < 0, JSON.stringify(c && c.linhas));
    for (const r of segurados.slice()) await r.continue().catch(() => null); // controle: a lista chega
    ok('22 controle: com a lista chegando, a linha verde aparece', await esperaLinha(p2, 'aceite', igualTxt), JSON.stringify(await caixaDe(p2)));
    await ctx.close();
  });

  caso('23 janela Orçamento aprovado: pedido novo redesenha a caixa e a data digitada e o foco ficam', async () => {
    const pid = 'v23';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    ok('23 começa com "Não há aprovação" na janela', await esperaLinha(page, 'aceite', TXT.nenhum), JSON.stringify(await caixaDe(page)));
    await page.focus('#f-fech');
    await page.fill('#f-fech', '2026-12-20');
    const f = await fechaPedido(pid, arqs.map((a) => a.id));
    ok('23 pedido gravado pela API enquanto a data está digitada', f.s === 200, f.t);
    ok('23 a caixa mostra o pedido novo', await esperaLinha(page, 'aceite', TXT.aberto(1)), JSON.stringify(await caixaDe(page)));
    ok('23 a data digitada continua', (await page.inputValue('#f-fech')) === '2026-12-20', await page.inputValue('#f-fech'));
    ok('23 o foco continua no campo da data', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-fech');
    ok('23 a janela continua "Orçamento aprovado"', (await page.evaluate(() => { const h = document.querySelector('#modal h2'); return h ? h.textContent.trim() : ''; })) === 'Orçamento aprovado');
    await ctx.close();
  });

  caso('24 modo campo (?campo): o projeto em produção aparece no celular, sem selo, caixa, quadro nem texto de aprovação', async () => {
    const pid = 'v24';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const m = await mudaProjeto(pid, { status: 'producao' });
    ok('24 projeto em produção gravado pela API', m.s === 200, m.t);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    contextos.push(ctx);
    const page = await ctx.newPage();
    const errosC = [];
    page.on('pageerror', (e) => errosC.push(e.message));
    await page.goto(URL_LOCAL + '?campo');
    await page.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    ok('24 o modo campo está ligado', (await page.evaluate(() => window.KL_CAMPO === true)) === true);
    const achou = await page.waitForFunction((n) => Array.from(document.querySelectorAll('.campo .t')).some((x) => x.textContent.trim() === n), 'Projeto ' + pid, { timeout: 15000 }).then(() => true, () => false);
    ok('24 o projeto aparece na tela do campo', achou);
    const sem = await page.evaluate(() => {
      const raiz = document.querySelector('.campo');
      const txt = raiz ? raiz.textContent : '';
      return {
        selo: document.querySelectorAll('[data-aceite-selo]').length,
        caixa: !!document.getElementById('avisos-produzir'),
        quadro: !!document.getElementById('aceite-quadro'),
        banner: !!document.querySelector('[data-aceite-desenho]'),
        texto: /Não há aprovação|Aprovado pelo cliente|Aguardando cliente|Antes de iniciar a produção|Pedido nº/.test(txt),
      };
    });
    ok('24 sem selo, caixa, quadro, banner nem texto de aprovação no campo', sem.selo === 0 && !sem.caixa && !sem.quadro && !sem.banner && !sem.texto, JSON.stringify(sem));
    ok('24 sem erros de JavaScript no campo', errosC.length === 0, errosC.join(' | '));
    await ctx.close();
  });

  caso('25 janela Orçamento aprovado, lista da aprovação ainda não chegou: a caixa começa ausente; quando chega, só a linha verde (previsto fechado e em dia, sem linha do custo)', async () => {
    const pid = 'v25';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png']);
    const f = await fechaPrevistoEmDia(pid);
    ok('25 previsto fechado pela API (o custo do projeto igual ao previsto)', f.s === 200, f.t);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const igualTxt = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    contextos.push(ctx);
    const p1 = await ctx.newPage();
    await p1.goto(URL_LOCAL);
    await p1.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    await abreProjetos(p1);
    await esperaCartao(p1, pid);
    ok('25 o cache do aparelho guardou o pedido antes de tirar a coleção', await esperaServidor(async () => (await cacheAceites(p1)) > 0, 15000));
    await p1.close();
    ok('25 cache sem as coleções de aprovação (a lista não chegou ao aparelho)', await tiraAceitesDoCache(ctx));
    const p2 = await ctx.newPage();
    const segurados = [];
    await p2.route('**/api/changes**', (rota) => { segurados.push(rota); }); // a resposta do servidor fica segurada
    await p2.goto(URL_LOCAL);
    await p2.waitForFunction(() => !!(window.KlNet && window.KlNet.agora), null, { timeout: 15000 });
    await p2.waitForSelector('#tab-projetos', { timeout: 15000 });
    await abreAprovar(p2, pid);
    ok('25 a leitura de /api/changes ficou segurada (a lista não chegou)', segurados.length > 0, String(segurados.length));
    const sem = await caixaDe(p2);
    ok('25 sem a lista, a caixa começa ausente (sem linha da aprovação e sem linha do custo)', sem === null, JSON.stringify(sem && sem.linhas));
    for (const r of segurados.slice()) await r.continue().catch(() => null); // a lista chega
    ok('25 com a lista chegando, a linha verde da aprovação aparece', await esperaLinha(p2, 'aceite', igualTxt), JSON.stringify(await caixaDe(p2)));
    const c = await caixaDe(p2);
    ok('25 com a lista: sem a linha do custo, sem "Abrir o Custo" e só a linha da aprovação', !!c && !linha(c, 'custo') && (await p2.$('[data-action="aviso-custo"]')) === null && c.linhas.map((l) => l.id).join() === 'aceite', JSON.stringify(c && c.linhas));
    ok('25 caixa verde: sem a classe warn e sem o rodapé "Você pode continuar mesmo assim."', !!c && !/\bwarn\b/.test(c.classe) && c.texto.indexOf(TXT.rodape) < 0, JSON.stringify(c && [c.classe, c.texto]));
    ok('25 a janela continua "Orçamento aprovado"', (await page2Titulo(p2)) === 'Orçamento aprovado');
    await ctx.close();
  });

  caso('26 formulário: digitar o valor e clicar em Salvar com o mouse, sem Tab, grava com um clique (a caixa cresce enquanto se digita)', async () => {
    const pid = 'v26';
    const arqs = await criaProjeto(pid, 'c1', ['sala.png'], 18500);
    await fechaPedido(pid, arqs.map((a) => a.id));
    await respondeUltimo(pid, 'aprovado');
    const d = await ultimo(pid);
    const igualTxt = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    const { ctx, page } = await novaPagina();
    await abreProducao(page, pid);
    ok('26 a linha verde da aprovação está na caixa antes de digitar', await esperaLinha(page, 'aceite', igualTxt), JSON.stringify(await caixaDe(page)));
    // a tela de abertura (#splash, fixa e por cima de tudo) sai sozinha; o clique só conta depois que ela sai
    ok('26 a tela de abertura saiu (o clique não cai nela)', await page.waitForFunction(() => { const s = document.getElementById('splash'); return !s || s.classList.contains('out'); }, null, { timeout: 15000 }).then(() => true, () => false));
    const salvar = '[data-form="projeto"] button[type="submit"]';
    await page.locator(salvar).scrollIntoViewIfNeeded();
    const antes = await page.locator(salvar).boundingBox();
    await page.fill('#f-val', '19200'); // sem Tab e sem clicar fora do campo: só a digitação
    ok('26 digitar 19.200 mostra a linha do valor sem sair do campo', await esperaLinha(page, 'aceite-valor', TXT.valor(18500, 19200)), JSON.stringify(await caixaDe(page)));
    await page.locator(salvar).scrollIntoViewIfNeeded();
    const depois = await page.locator(salvar).boundingBox();
    ok('26 o botão Salvar desceu enquanto se digitava (a caixa cresceu antes do clique)', !!antes && !!depois && depois.y > antes.y, JSON.stringify({ antes, depois }));
    ok('26 o foco continua no campo do valor', (await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'f-val', await page.evaluate(() => document.activeElement && document.activeElement.id));
    await page.mouse.click(depois.x + depois.width / 2, depois.y + depois.height / 2); // um clique, nas coordenadas atuais do botão
    const gravou = await esperaServidor(async () => { const pr = await colDe('projetos', pid); return !!pr && pr.valor === 19200; }, 10000);
    ok('26 um clique com o mouse em Salvar gravou o valor 19.200', gravou, JSON.stringify(await colDe('projetos', pid)));
    const saiu = await page.waitForFunction(() => !document.querySelector('[data-form="projeto"]'), null, { timeout: 10000 }).then(() => true, () => false);
    ok('26 a janela do projeto fechou depois do clique', saiu);
    await ctx.close();
  });

  caso('27 janela Orçamento aprovado: com o foco em "Abrir Arquivos" na caixa, outro projeto muda pela API; o foco e o botão ficam', async () => {
    const pid = 'v27', outro = 'v27b';
    await criaProjeto(pid, 'c1', ['sala.png']);
    await criaProjeto(outro, 'c2', ['sala.png']);
    const { ctx, page } = await novaPagina();
    await abreAprovar(page, pid);
    ok('27 começa com "Não há aprovação" e um botão "Abrir Arquivos" na caixa', (await esperaLinha(page, 'aceite', TXT.nenhum)) && botoesAceite(await caixaDe(page)) === 1, JSON.stringify(await caixaDe(page)));
    const botao = '#avisos-produzir [data-action="aviso-aceite"][data-id="' + pid + '"]';
    await page.focus(botao);
    await page.evaluate(() => { window.__botaoComFoco = document.activeElement; });
    const nome = 'Projeto ' + outro + ' mudou';
    const chegaram = [];
    page.on('response', async (r) => { if (r.url().indexOf('/api/changes') >= 0) { try { chegaram.push(await r.text()); } catch (e) { /* sem corpo */ } } });
    const m = await mudaProjeto(outro, { nome });
    ok('27 o outro projeto mudou pela API', m.s === 200, m.t);
    const chegou = await esperaServidor(async () => chegaram.some((t) => t.indexOf(outro) >= 0 && t.indexOf(nome) >= 0), 15000);
    ok('27 a mudança do outro projeto chegou à tela (/api/changes)', chegou, chegaram.length + ' respostas');
    const foco = await page.evaluate(() => {
      const b = window.__botaoComFoco, a = document.activeElement;
      return { mesmoNo: !!b && b.isConnected && a === b, ativo: a ? (a.tagName + ' ' + (a.getAttribute('data-action') || '') + ' ' + (a.id || '')).trim() : 'nenhum' };
    });
    ok('27 o foco continua no mesmo botão "Abrir Arquivos" da caixa', foco.mesmoNo, JSON.stringify(foco));
    ok('27 a caixa continua com "Não há aprovação"', await esperaLinha(page, 'aceite', TXT.nenhum, 1000), JSON.stringify(await caixaDe(page)));
    ok('27 a janela continua "Orçamento aprovado"', (await page2Titulo(page)) === 'Orçamento aprovado');
    await ctx.close();
  });
}

// o título da janela aberta (h2 do modal); '' se não há
const page2Titulo = (page) => page.evaluate(() => { const h = document.querySelector('#modal h2'); return h ? h.textContent.trim() : ''; });

// espera a versão atual do desenho mudar em relação a 'antes' (null se não mudou a tempo)
async function esperaVersaoAtualMudou(pid, antes) {
  for (let i = 0; i < 50; i++) {
    const ax = await colDe('axiordosProjetos', pid);
    if (ax && ax.atual && ax.atual !== antes) return ax.atual;
    await sleep(200);
  }
  return antes;
}

// ---------- nuvem: um usuário do perfil Escritório (sem proj.custo), porta 21311 ----------
async function entraNuvem(usuario, senha) {
  const r = await redeP(PORTA_NUVEM, 'POST', '/api/login', { usuario, senha }, BASE_NUVEM);
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.s + ' ' + r.t.slice(0, 120));
  return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
}
// projeto n1 com pedido aprovado e o desenho atual, feito pela API da nuvem com o cookie do administrador
async function semeiaNuvem(ck) {
  const R = (m, c, b) => redeP(PORTA_NUVEM, m, c, b, Object.assign({ cookie: ck }, BASE_NUVEM));
  const cli = await R('POST', '/api/op', { coll: 'clientes', id: 'c1', op: 'set', data: { nome: 'Ana Souza' } });
  if (cli.s !== 200) throw new Error('cliente na nuvem: ' + cli.s + ' ' + cli.t.slice(0, 120));
  const arq = await R('POST', '/api/arquivo?nome=sala.png', crypto.randomBytes(300));
  if (arq.s !== 200 || !arq.j) throw new Error('arquivo na nuvem: ' + arq.s);
  const pr = await R('POST', '/api/op', { coll: 'projetos', id: 'n1', op: 'set', data: { nome: 'Projeto n1', clienteId: 'c1', valor: 18500, status: 'orcamento', arquivos: [arq.j] } });
  if (pr.s !== 200) throw new Error('projeto na nuvem: ' + pr.s + ' ' + pr.t.slice(0, 120));
  const dv = await R('POST', '/api/axiordos/versao?projetoId=n1&base=', fs.readFileSync(FIXTURE));
  if (dv.s !== 200) throw new Error('desenho na nuvem: ' + dv.s + ' ' + dv.t.slice(0, 120));
  let doc = null;
  for (let i = 0; i < 25 && !(doc && doc.atual); i++) { await sleep(200); doc = ((await R('GET', '/api/all')).j.cols.axiordosProjetos || {}).n1; }
  const fe = await R('POST', '/api/aceite/fechar', { chave: chave(), projetoId: 'n1', arquivos: [arq.j.id], versao: doc.atual, semDesenho: false, mostraValor: true,
    pessoas: [], observacao: '', ultimoVisto: null, atualVista: doc.atual, valorVisto: 18500 });
  if (fe.s !== 200) throw new Error('pedido na nuvem: ' + fe.s + ' ' + fe.t.slice(0, 160));
  const cols = (await R('GET', '/api/all')).j.cols;
  const par = Object.entries(cols.aceitesCliente || {}).find(([, d]) => d && d.projetoId === 'n1');
  if (!par) throw new Error('pedido n1 não apareceu na nuvem');
  const quando = new Date(Date.now() - 60000).toISOString();
  const rs = await R('POST', '/api/aceite/resposta', { chave: chave(), id: par[0], v: par[1].v, tipo: 'aprovado', pessoa: 'outra', quem: 'Bruno Souza', vinculo: 'conjuge',
    canal: 'whatsapp', respondeuEm: quando, textoCliente: 'Pode seguir', depoisDoEnvio: true, citaPedido: true, semComprovante: 'Cliente respondeu em outro aparelho' });
  if (rs.s !== 200) throw new Error('resposta na nuvem: ' + rs.s + ' ' + rs.t.slice(0, 160));
  return { resposta: { respondeuEm: quando } };
}
// página da nuvem: o navegador fala com http://DOM/ e cada pedido vai ao servidor da nuvem com os cabeçalhos do proxy
async function abreNuvem(usuario, senha) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  contextos.push(ctx);
  let cookie = '';
  await ctx.route('**/*', async (route) => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.hostname !== DOM) return route.abort();
    const h = Object.assign({}, BASE_NUVEM, cookie ? { cookie } : {});
    const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
    const x = await redeP(PORTA_NUVEM, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
    const sc = x.h && x.h['set-cookie'];
    if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
    const hh = {};
    for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
    await route.fulfill({ status: x.s || 502, headers: hh, body: Buffer.from(x.t, 'utf8') });
  });
  const page = await ctx.newPage();
  page.__erros = [];
  page.on('pageerror', (e) => page.__erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.goto('http://' + DOM + '/');
  await page.waitForSelector('#kl-u', { timeout: 15000 });
  await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
  await page.click('#kl-login button[type=submit]');
  await page.waitForSelector('#kl-u', { state: 'detached', timeout: 15000 });
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await abreProjetos(page);
  await page.waitForSelector('[data-action="avancar"][data-id="n1"]', { state: 'attached', timeout: 15000 });
  return { ctx, page };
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
  let srv = null, srvN = null;
  try {
    try { browser = await playwright.chromium.launch(); }
    catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return 0; }
    if (!(await portaLivre(PORTA))) {
      ok('porta ' + PORTA + ' livre', false, 'a porta ' + PORTA + ' já está em uso: feche o servidor que está nela (pode ser de outra execução deste teste) e rode de novo');
      return 1;
    }
    if (!(await portaLivre(PORTA_NUVEM))) {
      ok('porta ' + PORTA_NUVEM + ' livre', false, 'a porta ' + PORTA_NUVEM + ' já está em uso: feche o servidor que está nela e rode de novo');
      return 1;
    }
    if (CAPT) fs.mkdirSync(CAPT, { recursive: true });
    const dados = novaPasta('kl-aceite-avisos-');
    fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
    srv = sobe({ KLISTOCCH_DADOS: dados });
    let pronto = false;
    for (let i = 0; i < 100 && !pronto && srv.exitCode === null; i++) { await sleep(200); pronto = (await redeP(PORTA, 'GET', '/api/all', undefined, {})).s === 200; }
    if (!pronto) throw new Error('servidor não subiu na porta ' + PORTA + ': ' + srv.log().slice(0, 300));
    const dadosN = novaPasta('kl-aceite-avisos-nuvem-');
    srvN = sobe({
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dadosN, KLISTOCCH_CONFIAR_PROXY: '1',
      KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(PORTA_NUVEM),
    });
    let pronta = false;
    for (let i = 0; i < 100 && !pronta && srvN.exitCode === null; i++) { await sleep(200); pronta = (await redeP(PORTA_NUVEM, 'GET', '/api/saude', undefined, BASE_NUVEM)).s === 200; }
    if (!pronta) throw new Error('servidor da nuvem não subiu na porta ' + PORTA_NUVEM + ': ' + srvN.log().slice(0, 300));
    await casos();
    casoNuvem();
    // casos em 3 grupos: cada grupo roda os seus casos em sequência; os grupos rodam juntos, no mesmo servidor
    const lotes = Array.from({ length: GRUPOS }, () => []);
    casosReg.forEach((c, i) => lotes[i % GRUPOS].push(i));
    const resultados = new Array(casosReg.length);
    await Promise.all(lotes.map(async (lote) => { for (const i of lote) resultados[i] = await rodaCaso(casosReg[i]); }));
    console.log('saída dos casos (em ordem, grupos em paralelo: ' + lotes.map((l) => l.length).join('/') + ' casos)');
    for (const lin of resultados) for (const l of lin) console.log(l);
    ok('20 zero erro de JavaScript (e de rede fora dos provocados)', erros.length === 0, erros.slice(0, 8).join(' | '));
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

// caso 18 (nuvem): o perfil sem proj.custo vê só a linha da aprovação, verde; sem a linha do custo e sem o rodapé de alerta
function casoNuvem() {
  caso('18 nuvem, perfil sem proj.custo: a caixa só tem a linha verde da aprovação, sem a linha do custo e sem o rodapé', async () => {
    const adm = await entraNuvem('felipe', 'senha-forte-123');
    const base = Object.assign({ cookie: adm }, BASE_NUVEM);
    const cria = await redeP(PORTA_NUVEM, 'POST', '/api/usuarios', { nome: 'Davi', usuario: 'davi', senha: 'davi-senha-boa-1' }, base);
    const perfil = await redeP(PORTA_NUVEM, 'PATCH', '/api/usuarios/davi', { perfil: 'escritorio' }, base);
    ok('18 nuvem: usuário Davi criado no perfil Escritório', cria.s === 200 && perfil.s === 200, cria.t.slice(0, 120) + ' ' + perfil.t.slice(0, 120));
    const d = await semeiaNuvem(adm);
    const { ctx, page } = await abreNuvem('davi', 'davi-senha-boa-1');
    await abreProducao(page, 'n1');
    const esperado = TXT.igual(dm((d.resposta || {}).respondeuEm), 1);
    ok('18 a linha verde da aprovação aparece para quem não tem proj.custo', await esperaLinha(page, 'aceite', esperado), JSON.stringify(await caixaDe(page)));
    const c = await caixaDe(page);
    ok('18 sem a linha do custo (data-aviso="custo") e sem "Abrir o Custo"', !!c && !linha(c, 'custo') && (await page.$('[data-action="aviso-custo"]')) === null, JSON.stringify(c && c.linhas));
    ok('18 caixa só verde: sem a classe warn e sem o rodapé "Você pode continuar mesmo assim."', !!c && !/\bwarn\b/.test(c.classe) && c.texto.indexOf(TXT.rodape) < 0, JSON.stringify(c && [c.classe, c.texto]));
    ok('18 sem erros de JavaScript na nuvem', page.__erros.length === 0, page.__erros.join(' | '));
    await ctx.close();
  });
}

principal().then((c) => process.exit(c));
