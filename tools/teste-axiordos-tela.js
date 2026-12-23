// Quadro "Projeto do Axiordos" em Arquivos do projeto (contrato M1-B e correções da rodada 1) num Chromium sem janela (Playwright):
// base da versão baixada, envio com o seletor aberto, choque (inclusive Ana e Bruno e três versões), "Usar esta", outro desenho,
// versões antigas, mudança pela API com a janela aberta, cache de antes da atualização, nome com HTML, 390 e 1280 px e erros de JavaScript.
// Precisa do Playwright (não entra no CI): sem ele ou sem Chromium, diz NÃO EXECUTADO e sai com 0; com falha, sai com 1.
// Uso: node tools/teste-axiordos-tela.js  (AX_CAPTURAS=pasta grava capturas)
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
const PORTA = 18811;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-axiordos-tela-'));
const ARQS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-axiordos-arqs-'));
const CAPT = process.env.AX_CAPTURAS || '';
if (CAPT) fs.mkdirSync(CAPT, { recursive: true });
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (!c) falhas++; else passou++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }) });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
function pedido(method, p, body) {
  return new Promise((res) => {
    const rq = http.request({ host: '127.0.0.1', port: PORTA, path: p, method, headers: { 'content-type': 'application/json' } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
// envio direto pela API (outra pessoa, ou o próprio escritório fora da tela)
function envia(pid, base, bytes, substituir) {
  return new Promise((res) => {
    const q = '/api/axiordos/versao?projetoId=' + encodeURIComponent(pid) + '&base=' + encodeURIComponent(base || '') + (substituir ? '&substituir=1' : '');
    const rq = http.request({ host: '127.0.0.1', port: PORTA, path: q, method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': bytes.length } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* não é JSON */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, j: null, t: e.message })); rq.end(bytes);
  });
}
function get(caminho) {
  return new Promise((res) => {
    http.get({ host: '127.0.0.1', port: PORTA, path: caminho }, (rs) => {
      const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => res(Buffer.concat(c)));
    }).on('error', () => res(null));
  });
}
const tudo = async () => { const r = await pedido('GET', '/api/all'); return r.j || {}; };
const doc = async (pid) => { const j = await tudo(); return (j.cols && j.cols.axiordosProjetos && j.cols.axiordosProjetos[pid]) || null; };
const uuidDe = (hex) => '00000000-0000-0000-0000-' + hex.padStart(12, '0');
const idDe = (d, hex) => { const v = d && d.versoes.find((x) => x.idGravacao === uuidDe(hex)); return v ? v.id : null; };

// ---------- montador de ZIP (só para o teste; mesma estrutura de tools/teste-axiordos-versoes.js) ----------
function montaZip(entradas) {
  const locais = [], centrais = []; let pos = 0;
  for (const e of entradas) {
    const nome = Buffer.from('manifesto.json', 'utf8');
    const bruto = Buffer.from(e.conteudo, 'utf8');
    const comp = zlib.deflateRawSync(bruto);
    const crc = zlib.crc32(bruto);
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(8, 8);
    loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(comp.length, 18); loc.writeUInt32LE(bruto.length, 22); loc.writeUInt16LE(nome.length, 26);
    const bloco = Buffer.concat([loc, nome, comp]); locais.push(bloco);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(bruto.length, 24); cen.writeUInt16LE(nome.length, 28); cen.writeUInt32LE(pos, 42);
    centrais.push(Buffer.concat([cen, nome])); pos += bloco.length;
  }
  const cd = Buffer.concat(centrais);
  const reg = Buffer.alloc(22);
  reg.writeUInt32LE(0x06054b50, 0); reg.writeUInt16LE(0, 4); reg.writeUInt16LE(0, 6);
  reg.writeUInt16LE(entradas.length, 8); reg.writeUInt16LE(entradas.length, 10);
  reg.writeUInt32LE(cd.length, 12); reg.writeUInt32LE(pos, 16); reg.writeUInt16LE(0, 20);
  return Buffer.concat(locais.concat([cd, reg]));
}
// um .axarq com o manifesto dado (o servidor só lê o manifesto): desenho (proj) e gravação (grav) em hex
function arq(nome, proj, grav) {
  const bytes = montaZip([{ conteudo: JSON.stringify({ formato: 'axiordos-arq-projeto', versao_formato: 24, versao_programa: '0.1.0', criado_em: '2026-12-20T10:00:00Z', gravado_em: '2026-12-23T12:00:00Z', id_projeto: uuidDe(proj), id_gravacao: uuidDe(grav) }) }]);
  const f = path.join(ARQS, nome); fs.writeFileSync(f, bytes);
  return { f, bytes };
}
const V1 = arq('v1.axarq', 'a1', 'b1'), V2 = arq('v2.axarq', 'a1', 'b2'), V3 = arq('v3.axarq', 'a1', 'b3'), V4 = arq('v4.axarq', 'a1', 'b4'), V5 = arq('v5.axarq', 'a1', 'b5');
const OUTRO = arq('outro.axarq', 'd4', 'b6'), P2 = arq('p2.axarq', 'a1', 'b7');
const ANA1 = arq('ana1.axarq', 'c3', 'ca1'), BRU2 = arq('bru2.axarq', 'c3', 'cb2'), ANA2 = arq('ana2.axarq', 'c3', 'ca2'), BRU3 = arq('bru3.axarq', 'c3', 'cb3');
const X = arq('x.axarq', 'c4', 'e1'), Y = arq('y.axarq', 'c4', 'e2'), Z = arq('z.axarq', 'c4', 'e3'), Q = arq('q.axarq', 'c4', 'e4');
const G1 = arq('g1.axarq', 'f5', 'ea1'), G2 = arq('g2.axarq', 'f5', 'ea2'), G3 = arq('g3.axarq', 'f5', 'ea3'), G4 = arq('g4.axarq', 'f5', 'ea4'), G5 = arq('g5.axarq', 'f5', 'ea5'), G8 = arq('g8.axarq', 'f5', 'ea8');
const ZIP = path.join(ARQS, 'errado.zip'); fs.writeFileSync(ZIP, Buffer.from('PK nao e um projeto do Axiordos'));
const PDF = path.join(ARQS, 'planta-teste.pdf'); fs.writeFileSync(PDF, '%PDF-1.4\n% teste\n%%EOF\n'); // PDF pequeno do passo 15 (envio de arquivo que segura a janela)

let browser = null;
async function fim(codigo) {
  try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
  try { srv.kill(); } catch (e) { /* já saiu */ }
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); fs.rmSync(ARQS, { recursive: true, force: true }); } catch (e) { /* o sistema limpa */ } process.exit(codigo); }, 400);
}

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  await pedido('POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Cliente Teste' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p1', data: { clienteId: 'c1', nome: 'Cozinha Ana', valor: 1000, status: 'orcamento' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p2', data: { clienteId: 'c1', nome: '<b>Teste "X"</b>', valor: 500, status: 'orcamento' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p3', data: { clienteId: 'c1', nome: 'Sala Bruno', valor: 800, status: 'orcamento' } });
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p4', data: { clienteId: 'c1', nome: 'Quarto Carla', valor: 600, status: 'orcamento' } });
  // p3 e p4 começam com uma versão enviada pela API (outra pessoa), como no caso de Ana e Bruno
  await pedido('POST', '/api/op', { op: 'set', coll: 'projetos', id: 'p5', data: { clienteId: 'c1', nome: 'Sobrado Lia', valor: 900, status: 'orcamento' } });
  // p5 (passo 18) começa com a G1 enviada pela API: esta pessoa nunca a baixa nem envia
  const pre3 = await envia('p3', '', ANA1.bytes, false);
  const pre4 = await envia('p4', '', X.bytes, false);
  const pre5 = await envia('p5', '', G1.bytes, false);
  if (pre3.s !== 200 || pre4.s !== 200 || pre5.s !== 200) { console.log('FALHOU preparo: ' + pre3.t + ' ' + pre4.t + ' ' + pre5.t); return fim(1); }

  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); return fim(0); }
  // uma sessão só (mesmo IndexedDB); a aba pode ser trocada no passo 16, por isso é let
  const sessao = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let page = await sessao.newPage();
  const erros = [];
  let pedidosAx = 0, ultimaUrlAx = '';
  const ligaPagina = (p) => {
    p.on('pageerror', (e) => erros.push(e.message));
    p.on('request', (rq) => { if (rq.url().indexOf('/api/axiordos/versao') >= 0) { pedidosAx++; ultimaUrlAx = rq.url(); } });
  };
  ligaPagina(page);
  const baseDaUltima = () => (ultimaUrlAx ? new URL(ultimaUrlAx).searchParams.get('base') : null);
  const baixadas = () => page.evaluate(() => { try { return JSON.parse(localStorage.getItem('kl_ax_baixadas') || 'null') || {}; } catch (e) { return {}; } });

  // ---------- auxiliares de tela ----------
  const txt = () => page.evaluate(() => { const q = document.querySelector('#ax-quadro'); return q ? q.textContent : ''; });
  const esperaTxt = (t) => page.waitForFunction((x) => { const e = document.querySelector('#ax-quadro'); return !!e && e.textContent.indexOf(x) >= 0; }, t, { timeout: 15000 });
  const esperaToast = (t) => page.waitForFunction((x) => { const e = document.querySelector('#toast'); return !!e && !e.hidden && e.textContent.indexOf(x) >= 0; }, t, { timeout: 15000 });
  // espera o que a tela recebeu: o estado guardado no IndexedDB (o quadro não redesenha com o seletor aberto, então não dá para esperar o texto)
  const docsTela = () => page.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok({});
    r.onsuccess = () => {
      const db = r.result, g = db.transaction('kv').objectStore('kv').get('estado');
      g.onsuccess = () => { db.close(); const e = g.result; ok((e && e.cache && e.cache.axiordosProjetos) || {}); };
      g.onerror = () => { db.close(); ok({}); };
    };
  }));
  const esperaTela = async (cond, msg) => { for (let i = 0; i < 160; i++) { if (cond(await docsTela())) return; await sleep(200); } throw new Error(msg); };
  const esperaAtualTela = (pid, versao) => esperaTela((c) => !!c[pid] && c[pid].atual === versao, 'a tela não recebeu a versão ' + versao);
  const esperaVersoesTela = (pid, n) => esperaTela((c) => !!c[pid] && c[pid].versoes.length === n, 'a tela não recebeu ' + n + ' versões');
  const salva = async (nome) => { if (!CAPT) return; const q = await page.$('#ax-quadro'); if (q) await q.screenshot({ path: path.join(CAPT, nome + '.png') }); };
  const abre = async (pid) => {
    const sel = '[data-action="arquivos"][data-id="' + pid + '"]';
    await page.waitForSelector(sel, { state: 'attached', timeout: 15000 });
    await page.evaluate((s) => document.querySelector(s).click(), sel);
    await page.waitForSelector('#ax-quadro[data-p="' + pid + '"]', { timeout: 10000 });
  };
  const fecha = async () => { await page.evaluate(() => { const b = document.querySelector('#modal [data-action="close-modal"]'); if (b) b.click(); }); await sleep(300); };
  const sobra = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && (!document.querySelector('#ax-quadro') || document.querySelector('#ax-quadro').getBoundingClientRect().right <= window.innerWidth + 1));
  // gesto real: clica no botão de enviar e devolve o seletor de arquivo aberto
  const abreEscolha = async () => { const fc = page.waitForEvent('filechooser', { timeout: 10000 }); await page.click('#ax-quadro label.btn'); return fc; };
  const escolhe = async (arquivo) => { const fc = await abreEscolha(); await fc.setFiles(arquivo); return fc; };
  const baixa = async (versao) => {
    const dl = page.waitForEvent('download', { timeout: 10000 });
    await page.click('#ax-quadro a[data-ax-baixar="' + versao + '"]');
    const d = await dl;
    return { nome: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
  };
  const hrefAtualTela = () => page.evaluate(() => { const a = document.querySelector('#ax-quadro a[download]'); return a ? a.getAttribute('href') : ''; });

  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');

  // 1. quadro vazio
  await abre('p1');
  let t = await txt();
  ok('quadro vazio: "Nenhum projeto do Axiordos guardado." e o campo de envio', t.indexOf('Nenhum projeto do Axiordos guardado.') >= 0 && t.indexOf('Enviar projeto do Axiordos') >= 0 && (await page.$('#ax-in')) !== null);
  ok('quadro vazio: título "Projeto do Axiordos" e campo com base vazia', t.indexOf('Projeto do Axiordos') >= 0 && (await page.getAttribute('#ax-in', 'data-base')) === '');
  await salva('vazio');
  ok('390 px: sem rolagem horizontal no quadro vazio', await sobra());

  // 2. primeiro envio (sem nada baixado, a base é a da tela: vazia)
  await escolhe(V1.f);
  await esperaTxt('Versão atual');
  let d = await doc('p1');
  const idB1 = idDe(d, 'b1');
  ok('primeiro envio: vira a versão atual', !!d && d.atual === idB1 && d.versoes.length === 1, JSON.stringify(d && d.atual));
  ok('primeiro envio: a janela reabre com o campo de versão nova', (await page.getAttribute('#ax-in', 'data-base')) === idB1);
  await salva('uma-versao');

  // 3. versão nova: a base é a versão da tela
  await escolhe(V2.f);
  await esperaTxt('Versões guardadas (1)');
  d = await doc('p1');
  const idB2 = idDe(d, 'b2');
  ok('versão nova: a outra fica em "Versões guardadas" e a base foi a da tela', d.atual === idB2 && d.versoes.length === 2 && (await txt()).indexOf('Versões guardadas (1)') >= 0 && baseDaUltima() === idB1);

  // 4. baixar traz os mesmos bytes, o nome certo, e grava a versão baixada deste projeto
  const b4 = await baixa(idB2);
  ok('baixar: mesmos bytes da versão e nome "Cozinha Ana.axarq"', b4.nome === 'Cozinha Ana.axarq' && b4.bytes.equals(V2.bytes), b4.nome);
  ok('baixar: kl_ax_baixadas guarda a lista do projeto, com a versão baixada no fim', JSON.stringify((await baixadas()).p1) === JSON.stringify([idB1, idB2]), JSON.stringify(await baixadas()));

  // 5. outra extensão recusada sem pedido ao servidor, e o aviso de erro fica na tela
  const antes = pedidosAx;
  await escolhe(ZIP);
  await esperaToast('Escolha o arquivo do Axiordos (termina em .axarq).');
  await sleep(4300);
  ok('arquivo de outra extensão: recusado sem pedido ao servidor', pedidosAx === antes);
  ok('aviso de erro é fixo: continua na tela depois de alguns segundos', await page.evaluate(() => !document.querySelector('#toast').hidden));

  // 6. choque: a pessoa clica no campo (base = versão baixada, a 2); outra versão chega pela API; depois ela escolhe o arquivo
  const c6 = await abreEscolha();
  const e3 = await envia('p1', idB2, V3.bytes, false);
  ok('choque: a outra versão entra pela API como atual', e3.s === 200 && !!e3.j && e3.j.situacao === 'guardada', e3.t);
  const idB3 = e3.j && e3.j.versao;
  await esperaAtualTela('p1', idB3);
  await c6.setFiles(V4.f);
  await esperaToast('Outra versão chegou antes');
  await esperaTxt('Duas versões ao mesmo tempo');
  ok('choque: o envio saiu com a base baixada (a versão 2) mesmo com a versão 3 já na tela', baseDaUltima() === idB2, baseDaUltima());
  d = await doc('p1');
  const paralelas = d.versoes.filter((v) => v.paralela === true);
  const idB4 = idDe(d, 'b4');
  ok('choque: o aviso aparece e as duas versões ficam guardadas', paralelas.length === 1 && d.atual === idB3 && paralelas[0].id === idB4);
  t = await txt();
  ok('choque: o quadro mostra a versão atual e a outra versão', t.indexOf('Versão atual') >= 0 && t.indexOf('Outra versão') >= 0 && t.indexOf('Usar esta') >= 0);
  await salva('choque');

  // 7. "Usar esta" resolve, com o texto novo da confirmação
  let msgUsar = '';
  page.once('dialog', (dl) => { msgUsar = dl.message(); dl.accept(); });
  await page.click('#ax-quadro button[data-action="ax-usar"][data-versao="' + idB4 + '"]');
  await esperaToast('Pronto: esta é a versão atual.');
  d = await doc('p1');
  ok('"Usar esta" resolve: a escolhida vale e não sobra versão paralela', d.atual === idB4 && d.versoes.every((v) => v.paralela !== true));
  ok('"Usar esta": a confirmação diz que as outras ficam em Versões guardadas (as 10 últimas)', msgUsar === 'Usar esta versão? As outras ficam em Versões guardadas (as 10 últimas).', msgUsar);
  await esperaTxt('Versão atual');
  ok('depois de escolher, o aviso de choque some', (await txt()).indexOf('Duas versões ao mesmo tempo') < 0);

  // 8. outro desenho: "não" não muda nada; "sim" substitui com a mesma base
  page.once('dialog', (dl) => dl.dismiss());
  await escolhe(OUTRO.f);
  await esperaToast('Nada foi guardado.');
  d = await doc('p1');
  ok('outro desenho, "não": nada muda', d.atual === idB4 && d.idProjeto === uuidDe('a1') && d.versoes.length === 4);
  page.once('dialog', (dl) => dl.accept());
  await escolhe(OUTRO.f);
  await esperaToast('Versão guardada.');
  d = await doc('p1');
  ok('outro desenho, "sim": substitui o desenho e as versões anteriores continuam', d.idProjeto === uuidDe('d4') && d.atual === idDe(d, 'b6') && d.versoes.length === 5);
  await esperaTxt('outro desenho');

  // 9. versão antiga em "Versões guardadas" volta com "Usar esta"
  await page.click('#ax-quadro details summary');
  await sleep(200);
  t = await txt();
  ok('versões guardadas: contagem e a mais nova primeiro', t.indexOf('Versões guardadas (4)') >= 0 && (await page.getAttribute('#ax-quadro details button[data-action="ax-usar"]', 'data-versao')) === idDe(d, 'b4'));
  await salva('versoes-abertas');
  const id2 = idDe(d, 'b2');
  page.once('dialog', (dl) => dl.accept());
  await page.click('#ax-quadro details button[data-action="ax-usar"][data-versao="' + id2 + '"]');
  await esperaToast('Pronto: esta é a versão atual.');
  d = await doc('p1');
  ok('versão antiga volta a valer com "Usar esta"', d.atual === id2);
  await esperaTxt('Versão atual');
  const hrefAtual = await hrefAtualTela();
  ok('a versão antiga volta a ser o que se baixa', !!hrefAtual && hrefAtual.indexOf(id2) >= 0);

  // 10. mudança pela API com a janela aberta: o quadro atualiza sozinho
  const e5 = await envia('p1', (await doc('p1')).atual, V5.bytes, false);
  ok('API com a janela aberta: versão nova guardada', e5.s === 200 && !!e5.j && e5.j.situacao === 'guardada', e5.t);
  const id5 = e5.j && e5.j.versao;
  await page.waitForFunction((x) => { const a = document.querySelector('#ax-quadro a[download]'); return !!a && a.getAttribute('href').indexOf(x) >= 0; }, id5, { timeout: 20000 }).then(() => ok('mudança pela API: o quadro atualiza sozinho', true), (err) => ok('mudança pela API: o quadro atualiza sozinho', false, err.message));

  // 11. nome com <b> e aspas não vira HTML; desenho igual ao de outro projeto
  await fecha();
  const e7 = await envia('p2', '', P2.bytes, false);
  ok('p2: primeiro envio pela API', e7.s === 200, e7.t);
  await sleep(2500);
  await abre('p2');
  await esperaTxt('Versão atual');
  const h = await page.evaluate(() => ({ lead: document.querySelector('#modal .lead').textContent, negritos: document.querySelectorAll('#modal .lead b').length, dl: document.querySelector('#ax-quadro a[download]').getAttribute('download'), quadro: document.querySelector('#ax-quadro').textContent }));
  ok('nome com <b> e aspas aparece como texto, sem virar HTML', h.lead.indexOf('<b>Teste "X"</b>') >= 0 && h.negritos === 0 && h.dl === 'bTeste Xb.axarq', JSON.stringify(h.dl));
  ok('desenho igual ao de outro projeto: aviso com o nome do outro', h.quadro.indexOf('Este desenho parece cópia do projeto «Cozinha Ana».') >= 0);
  ok('390 px: sem rolagem horizontal com nome longo e aviso', await sobra());

  // 12. Ana e Bruno (p3): Ana baixa a v1, Bruno envia a v2 pela API, Ana envia a dela: base = v1 e o choque com as duas
  await fecha();
  await abre('p3');
  await esperaTxt('Versão atual');
  const idAna1 = idDe(await doc('p3'), 'ca1');
  const b12 = await baixa(idAna1);
  ok('Ana e Bruno: Ana baixa a v1 pela tela e ela vira a base', b12.bytes.equals(ANA1.bytes) && JSON.stringify((await baixadas()).p3) === JSON.stringify([idAna1]));
  const e12 = await envia('p3', idAna1, BRU2.bytes, false);
  ok('Ana e Bruno: Bruno envia a v2 pela API sobre a v1', e12.s === 200 && !!e12.j && e12.j.situacao === 'guardada', e12.t);
  const idBru2 = e12.j && e12.j.versao;
  await page.waitForFunction((x) => { const a = document.querySelector('#ax-quadro a[download]'); return !!a && a.getAttribute('href').indexOf(x) >= 0; }, idBru2, { timeout: 20000 }).then(() => ok('Ana e Bruno: o quadro de Ana mostra a v2', true), (err) => ok('Ana e Bruno: o quadro de Ana mostra a v2', false, err.message));
  await escolhe(ANA2.f);
  await esperaToast('Outra versão chegou antes');
  await esperaTxt('Duas versões ao mesmo tempo');
  ok('Ana e Bruno: a tela envia com base = v1 (a baixada) na URL', baseDaUltima() === idAna1, baseDaUltima());
  d = await doc('p3');
  ok('Ana e Bruno: as duas ficam guardadas, a atual é a v2 e a de Ana é a outra', d.atual === idBru2 && d.versoes.some((v) => v.paralela === true && v.id === idDe(d, 'ca2')));
  await salva('ana-bruno');

  // 13. três versões ao mesmo tempo: a v3 de Bruno também sai da v1
  const e13 = await envia('p3', idAna1, BRU3.bytes, false);
  ok('três versões: outra envio da mesma base entra como versão paralela', e13.s === 200 && !!e13.j && e13.j.situacao === 'conflito', e13.t);
  await esperaTxt('Há 3 versões ao mesmo tempo');
  ok('três versões ao mesmo tempo: o aviso diz "Há 3 versões ao mesmo tempo"', (await txt()).indexOf('Há 3 versões ao mesmo tempo') >= 0);
  await salva('tres-versoes');

  // 14. sem baixar nada (p4): a base é a da tela; depois de enviar, a base seguinte é a enviada
  await fecha();
  await abre('p4');
  await esperaTxt('Versão atual');
  const idX = idDe(await doc('p4'), 'e1');
  ok('p4: sem baixar nada, a base é a versão da tela', (await baixadas()).p4 === undefined && (await page.getAttribute('#ax-in', 'data-base')) === idX);
  await escolhe(Y.f);
  await esperaVersoesTela('p4', 2);
  d = await doc('p4');
  const idY = idDe(d, 'e2');
  ok('sem baixar: a base do envio é a da tela e não há choque', baseDaUltima() === idX && d.atual === idY && d.versoes.every((v) => v.paralela !== true), baseDaUltima());
  await escolhe(Z.f);
  await esperaVersoesTela('p4', 3);
  d = await doc('p4');
  const idZ = idDe(d, 'e3');
  ok('depois de enviar, a base seguinte é a enviada (sem choque falso)', baseDaUltima() === idY && d.atual === idZ && d.versoes.every((v) => v.paralela !== true), baseDaUltima());

  // 15. a janela é recriada com o seletor aberto (ex.: termina o envio de um PDF): o envio sai mesmo assim.
  // O PDF pequeno segura a resposta de /api/arquivo. Com ele pendente, o seletor do quadro é aberto por gesto real.
  // Ao liberar o PDF, a janela é redesenhada: o campo antigo sai da página, e o envio tem de sair pelo campo antigo.
  let pdfSegurado = null;
  await page.route('**/api/arquivo?nome=*', (rota) => {
    if (pdfSegurado || rota.request().url().indexOf('planta-teste.pdf') < 0) return rota.continue();
    pdfSegurado = rota;
  });
  await page.setInputFiles('#arq-in', PDF);
  for (let i = 0; i < 100 && !pdfSegurado; i++) await sleep(100);
  ok('PDF pequeno pendente: a resposta de /api/arquivo está segurada', !!pdfSegurado);
  await page.evaluate(() => { window.axAntigo = document.querySelector('#ax-in'); });
  const pedidosAntes15 = pedidosAx;
  const c15 = await abreEscolha();
  await pdfSegurado.continue();
  await page.waitForFunction(() => Array.prototype.some.call(document.querySelectorAll('#modal .pl b'), (b) => b.textContent === 'planta-teste.pdf'), null, { timeout: 15000 });
  ok('janela recriada: o PDF aparece na lista e o campo antigo saiu da página', await page.evaluate(() => !window.axAntigo.isConnected));
  await c15.setFiles(Q.f);
  await esperaVersoesTela('p4', 4);
  d = await doc('p4');
  ok('janela recriada com o seletor aberto: o pedido sai com a base da tela e a versão fica guardada', pedidosAx === pedidosAntes15 + 1 && baseDaUltima() === idZ && d.atual === idDe(d, 'e4'), baseDaUltima());

  // 16. cache de antes da atualização: estado guardado sem axiordosProjetos e com seq em dia; a versão tem de aparecer.
  // A tela regrava o estado a cada ciclo (com o documento na memória), então a aba fecha antes de o cache antigo ser escrito;
  // o cache é escrito por outra aba da mesma sessão, que não roda o programa.
  await fecha();
  // o documento tem de existir no servidor antes de o cache ser gravado com o seq do servidor; senão a prova não vale nada
  const dServ = await doc('p1');
  ok('cache antigo: p1 já tem versão atual no servidor antes de gravar o cache', !!dServ && !!dServ.atual && dServ.versoes.length >= 2);
  const seqAtual = (await tudo()).seq;
  await sleep(800); // a gravação de 250 ms da tela termina antes de a aba fechar
  await page.close();
  page = await sessao.newPage();
  ligaPagina(page);
  await page.goto('http://127.0.0.1:' + PORTA + '/api/ping');
  await page.evaluate((seq) => new Promise((ok, no) => {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => no(r.error);
    r.onsuccess = () => {
      const db = r.result, tx = db.transaction('kv', 'readwrite'), os = tx.objectStore('kv');
      const g = os.get('estado');
      g.onsuccess = () => { const e = g.result || {}; const cache = Object.assign({}, e.cache || {}); delete cache.axiordosProjetos; os.put(Object.assign({}, e, { cache: cache, seq: seq }), 'estado'); };
      tx.oncomplete = () => { db.close(); ok(true); };
      tx.onerror = () => no(tx.error);
    };
  }), seqAtual);
  await sleep(600);
  const cacheAntigo = await page.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('klistocch', 1);
    r.onerror = () => ok(null);
    r.onsuccess = () => {
      const db = r.result, g = db.transaction('kv').objectStore('kv').get('estado');
      g.onsuccess = () => { db.close(); const e = g.result || {}; ok({ semColecao: !(e.cache && Object.prototype.hasOwnProperty.call(e.cache, 'axiordosProjetos')), seq: e.seq }); };
      g.onerror = () => { db.close(); ok(null); };
    };
  }));
  ok('cache antigo gravado e mantido: sem axiordosProjetos e com o seq do servidor', !!cacheAntigo && cacheAntigo.semColecao && cacheAntigo.seq === seqAtual, JSON.stringify(cacheAntigo));
  await page.goto('http://127.0.0.1:' + PORTA + '/');
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await page.click('#tab-projetos');
  await abre('p1');
  await esperaTxt('Versão atual').catch(() => { /* sem a versão: a linha abaixo marca a falha e o teste segue */ });
  ok('cache de antes da atualização: a versão aparece mesmo com seq em dia', (await txt()).indexOf('Versão atual') >= 0);

  // 17. 1280 px: o mesmo quadro na tela de computador
  await page.setViewportSize({ width: 1280, height: 800 });
  await fecha();
  await abre('p1');
  await esperaTxt('Versão atual');
  ok('1280 px: quadro com a versão atual e sem rolagem horizontal', (await txt()).indexOf('Versão atual') >= 0 && await sobra());
  await salva('desktop');

  // 18. kl_ax_baixadas em lista (choque falso): a base é a última versão que esta pessoa baixou ou enviou
  await fecha();
  await page.evaluate(() => localStorage.setItem('kl_ax_baixadas', JSON.stringify({ p5: 'formato-antigo' })));
  await abre('p5');
  await esperaTxt('Versão atual');
  const idG1 = idDe(await doc('p5'), 'ea1');
  // formato antigo (um texto por projeto) é ignorado: o primeiro envio sai com a base da tela
  await escolhe(G2.f);
  await esperaVersoesTela('p5', 2);
  let d5 = await doc('p5');
  const idG2 = idDe(d5, 'ea2');
  ok('formato antigo ignorado: a base do envio é a versão da tela, e a G2 vira a lista', baseDaUltima() === idG1 && JSON.stringify((await baixadas()).p5) === JSON.stringify([idG2]), baseDaUltima());
  // (a) outra pessoa envia a G3 sobre a G2; esta pessoa baixa a G3, usa a G2 (a sua) e envia a G4: base G2, sem choque
  const e18 = await envia('p5', idG2, G3.bytes, false);
  ok('(a) outra pessoa envia a G3 sobre a G2: guardada', e18.s === 200 && !!e18.j && e18.j.situacao === 'guardada', e18.t);
  const idG3 = e18.j && e18.j.versao;
  await page.waitForSelector('#ax-quadro a[data-ax-baixar="' + idG3 + '"]', { timeout: 20000 });
  await baixa(idG3);
  ok('(a) baixar a G3 põe a G3 no fim da lista', JSON.stringify((await baixadas()).p5) === JSON.stringify([idG2, idG3]), JSON.stringify(await baixadas()));
  await page.evaluate(() => { document.querySelector('#ax-quadro details').open = true; });
  page.once('dialog', (dl) => dl.accept());
  await page.click('#ax-quadro details button[data-action="ax-usar"][data-versao="' + idG2 + '"]');
  await esperaToast('Pronto: esta é a versão atual.');
  d5 = await doc('p5');
  ok('(a) "Usar esta" na G2 vale e põe a G2 no fim da lista', d5.atual === idG2 && JSON.stringify((await baixadas()).p5) === JSON.stringify([idG3, idG2]));
  await escolhe(G4.f);
  await esperaVersoesTela('p5', 4);
  d5 = await doc('p5');
  const idG4 = idDe(d5, 'ea4');
  ok('(a) o envio seguinte sai com a base G2 (a escolhida) e fica guardada, sem choque', baseDaUltima() === idG2 && d5.atual === idG4 && d5.versoes.every((v) => v.paralela !== true), baseDaUltima());
  // (b) reenvia a G2 (já guardada): ja_guardada não vira base; depois a G5 sai da base G4 e fica guardada
  await escolhe(G2.f);
  await esperaToast('Este arquivo já estava guardado.');
  ok('(b) reenvio de arquivo antigo (ja_guardada): a base continua G4 e a lista não muda', baseDaUltima() === idG4 && JSON.stringify((await baixadas()).p5) === JSON.stringify([idG3, idG2, idG4]), baseDaUltima());
  await escolhe(G5.f);
  await esperaToast('Versão guardada.');
  d5 = await doc('p5');
  const idG5 = idDe(d5, 'ea5');
  ok('(b) a G5 sai da base G4 e fica guardada, sem choque', baseDaUltima() === idG4 && d5.atual === idG5 && d5.versoes.every((v) => v.paralela !== true), baseDaUltima());
  // (c) "Usar esta" numa versão que esta pessoa nunca baixou nem enviou (a G1): a lista não muda, a base segue G5 e o envio seguinte dá choque
  await page.evaluate(() => { document.querySelector('#ax-quadro details').open = true; });
  page.once('dialog', (dl) => dl.accept());
  await page.click('#ax-quadro details button[data-action="ax-usar"][data-versao="' + idG1 + '"]');
  await esperaToast('Pronto: esta é a versão atual.');
  d5 = await doc('p5');
  ok('(c) "Usar esta" na G1 vale e a lista não muda', d5.atual === idG1 && JSON.stringify((await baixadas()).p5) === JSON.stringify([idG3, idG2, idG4, idG5]));
  await escolhe(G8.f);
  await esperaToast('Outra versão chegou antes');
  await esperaTxt('Duas versões ao mesmo tempo');
  d5 = await doc('p5');
  ok('(c) o envio seguinte sai com a base G5 e dá choque: as duas ficam guardadas', baseDaUltima() === idG5 && d5.atual === idG1 && d5.versoes.some((v) => v.paralela === true && v.id === idDe(d5, 'ea8')), baseDaUltima());
  await salva('c-escolha-antiga');

  ok('sem erros de JavaScript na página', erros.length === 0, erros.join(' | '));
  if (falhas) console.log(falhas + ' falha(s) de ' + (falhas + passou) + '.\n' + log.slice(-800));
  else console.log('Projeto do Axiordos na tela: tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
