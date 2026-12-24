// Aviso ao aprovar sem custo previsto fechado (contrato PR 6b, parte A), na tela de verdade, num Chromium sem janela (Playwright),
// com dois servidores: o do computador (porta sorteada entre 20800 e 20899, com projetos de cada caso) e o da nuvem (a porta ao lado,
// com um usuário do perfil Escritório, que não tem proj.custo). Cobre: os três textos e o caso sem linha do custo na janela de
// aprovar (a linha da aprovação continua na caixa, data-aviso="aceite");
// "Iniciar produção" com o aviso à vista (grava 'producao' em /api/all); o aviso no formulário do projeto (aparece ao escolher
// Produção e some ao voltar a Orçamento; nunca em projeto já em produção ou novo); "Abrir o Custo" sem pergunta quando nada mudou
// e com pergunta quando há alteração não salva (recusar mantém a janela e o valor digitado); <b> como texto; 390 px sem rolagem
// de lado; e, na nuvem, nenhuma linha do custo para quem não tem proj.custo (a da aprovação fica), e essa pessoa consegue aprovar.
// Precisa do Playwright (não entra no CI): sem ele, diz NÃO EXECUTADO e sai com 0. Uso: NODE_PATH=$(npm root -g) node tools/teste-aviso-producao-tela.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const { calcular, sanear, montar } = require('../servidor/custo-previsto');

const RAIZ = path.join(__dirname, '..');
const PORTA = 20800 + Math.floor(Math.random() * 98), PORTA_NUVEM = PORTA + 1, DOM = 'gestao.teste.com.br';
const HOJE = '2026-12-23', AGORA = '2026-12-23T12:00:00.000Z';
const URL_LOCAL = 'http://127.0.0.1:' + PORTA + '/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (c) passou++; else falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
const procs = [];
const pastas = [];
const novaPasta = (nome) => { const p = fs.mkdtempSync(path.join(os.tmpdir(), nome)); pastas.push(p); return p; };

// os textos da caixa, como o contrato os fixa
const T1 = 'Este projeto ainda não tem custo lançado, então não haverá lista de compras.';
const T2 = 'O custo previsto ainda não foi fechado. Sem ele, o projeto fica sem lista de compras.';
const T3 = 'O custo mudou depois do último previsto fechado. A lista de compras ainda usa o previsto antigo.';

// ---------- dados: matérias-primas, projetos e previstos (a conta é a do servidor) ----------
const MATS = {
  mdf: { id: 'mdf', nome: 'MDF Branco TX', unidade: 'chapa', preco: 318, comprimentoChapa: 2750, larguraChapa: 1850, precoOrigem: 'manual', precoEm: '2026-11-02', fornecedor: 'Madeireira X', historico: [] },
  dob: { id: 'dob', nome: 'Dobradiça 35 mm', unidade: 'un', preco: 8.9, fornecedor: 'Ferragens Sul', precoOrigem: 'manual', precoEm: '2026-11-02', historico: [] },
};
const copia = (x) => JSON.parse(JSON.stringify(x));
// um rascunho de custo; horasProducao muda as horas (para fazer o custo divergir do previsto)
const RASC = (horasProducao) => ({
  perda: 15, folga: 10, mult: 2.2,
  horas: { producao: horasProducao == null ? 20 : horasProducao, montagem: 0, valorHora: 45 },
  itens: [
    { desc: 'MDF Branco TX · 18 mm', origem: 'ocl', tipo: 'chapa', materialId: 'mdf', base: { area: 10, metros: 0, pecas: 4 } },
    { desc: 'Dobradiça 35 mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { area: 0, metros: 0, pecas: 8 } },
  ],
});
// o documento do previsto: o mesmo caminho do servidor (calcular + montar), sem disco
function previstoDe(pid, rasc) {
  const calc = calcular(sanear(copia(rasc)), MATS, 45, HOJE);
  return montar({ calc, projeto: { valor: 5000 }, projetoId: pid, atual: null, id: 'cp-' + pid, motivo: '', agora: AGORA, por: 'Ana', desenho: null, arquivo: null }).ops[0].data;
}
// a1: sem custo lançado (texto 1; o nome leva <b> para o teste de texto)
// a2: custo sem previsto fechado (texto 2)
// a3: previsto antigo (20 h) e custo com 25 h (texto 3)
// a4: previsto igual ao custo (sem aviso)
// a5: já em produção (nunca avisa)
const PROJETOS = {
  a1: { clienteId: 'c1', nome: 'Armário <b>Teste</b>', valor: 900, status: 'orcamento', v: 1 },
  a2: { clienteId: 'c1', nome: 'Cozinha sem previsto', valor: 5000, status: 'orcamento', v: 1, custo: RASC() },
  a3: { clienteId: 'c1', nome: 'Sala com custo mudado', valor: 5000, status: 'orcamento', v: 1, custo: RASC(25) },
  a4: { clienteId: 'c1', nome: 'Quarto em dia', valor: 5000, status: 'orcamento', v: 1, custo: RASC() },
  a5: { clienteId: 'c1', nome: 'Banheiro já em produção', valor: 900, status: 'producao', v: 1 },
};
function dbJson() {
  return { seq: 0, cols: {
    clientes: { c1: { nome: 'Maria Souza' } },
    materiais: MATS,
    projetos: PROJETOS,
    custosPrevistos: { 'cp-a3': previstoDe('a3', RASC()), 'cp-a4': previstoDe('a4', RASC()) },
  } };
}

// ---------- pedido HTTP ----------
function rede(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok2) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (corpo !== undefined) { b = Buffer.isBuffer(corpo) ? corpo : Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok2({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok2({ s: 0, j: null, t: String(e.message), h: {} }));
    rq.end(b || undefined);
  });
}
function esperaSaude(porta, cabecalhos, srv) {
  return (async () => {
    let r = { s: 0 };
    for (let i = 0; i < 80 && r.s !== 200; i++) { await sleep(250); r = await rede(porta, 'GET', '/api/saude', undefined, cabecalhos); }
    if (r.s !== 200) throw new Error('servidor não ligou: ' + srv.log());
  })();
}
function sobe(env) {
  const srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json') }, env) });
  let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  srv.log = () => log; procs.push(srv);
  return srv;
}

// ---------- ações e leituras na tela (as mesmas nos dois servidores) ----------
const txtModal = (p) => p.evaluate(() => { const m = document.querySelector('#modal'); return m ? m.textContent.replace(/\s+/g, ' ') : ''; });
const tituloModal = (p) => p.evaluate(() => { const h = document.querySelector('#modal h2'); return h ? h.textContent.trim() : ''; });
const clica = (p, sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('sem ' + s); el.click(); }, sel);
const fechaModal = (p) => clica(p, '#modal [data-action="close-modal"]').then(() => p.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }));
const cabeNaTela = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
async function esperaH2(p, titulo) {
  await p.waitForFunction((t) => { const h = document.querySelector('#modal h2'); return !!h && h.textContent.trim() === t; }, titulo, { timeout: 10000 });
}
async function abreAprovar(p, pid) {
  const sel = '[data-action="avancar"][data-id="' + pid + '"]';
  await p.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(p, sel);
  await esperaH2(p, 'Orçamento aprovado');
}
async function abreEditar(p, pid) {
  const sel = '[data-action="editar-projeto"][data-id="' + pid + '"]';
  await p.waitForSelector(sel, { state: 'attached', timeout: 15000 });
  await clica(p, sel);
  await esperaH2(p, 'Editar projeto');
}
// a caixa de aviso como a tela a mostra (null se não há caixa)
const caixa = (p) => p.evaluate(() => {
  const b = document.getElementById('avisos-produzir');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return {
    texto: b.textContent.replace(/\s+/g, ' ').trim(),
    role: b.getAttribute('role'),
    classe: b.className,
    titulo: b.querySelector('b') ? b.querySelector('b').textContent.trim() : null,
    negritos: b.querySelectorAll('b').length,
    botoes: [...b.querySelectorAll('button')].map((x) => ({ acao: x.getAttribute('data-action'), id: x.getAttribute('data-id'), tipo: x.getAttribute('type'), classe: x.className, rotulo: x.textContent.trim() })),
    cabe: r.left >= -1 && r.right <= window.innerWidth + 1,
  };
});
// a caixa tem o texto certo, o título em <b>, um botão "Abrir o Custo" do projeto e o rodapé. Com a aprovação (contrato PR 3)
// a caixa tem exatamente um botão "Abrir Arquivos" (aviso-aceite) do projeto, type=button; o do custo continua conferido igual
const estruturaOk = (c, txt, pid) => !!c && c.texto.indexOf(txt) >= 0 && c.classe === 'banner warn' && c.role === 'status' &&
  c.titulo === 'Antes de iniciar a produção' && c.negritos === 1 && /Você pode continuar mesmo assim\.$/.test(c.texto) &&
  c.botoes.every((b) => b.acao === 'aviso-custo' || b.acao === 'aviso-aceite') &&
  c.botoes.filter((b) => b.acao === 'aviso-custo').length === 1 &&
  c.botoes.filter((b) => b.acao === 'aviso-custo').every((b) => b.id === pid && b.tipo === 'button' && /btn sm/.test(b.classe) && b.rotulo === 'Abrir o Custo') &&
  c.botoes.filter((b) => b.acao === 'aviso-aceite').length === 1 &&
  c.botoes.filter((b) => b.acao === 'aviso-aceite').every((b) => b.id === pid && b.tipo === 'button' && b.rotulo === 'Abrir Arquivos');
// as linhas da caixa pelo data-aviso (custo, aceite, aceite-valor, aceite-paralelas); [] se não há caixa
const linhasAviso = (p) => p.evaluate(() => {
  const b = document.getElementById('avisos-produzir');
  return b ? Array.from(b.querySelectorAll('[data-aviso]')).map((x) => x.getAttribute('data-aviso')) : [];
});

// ---------- teste no computador ----------
async function computador(browser) {
  const dados = novaPasta('kl-aviso-producao-');
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321', empresa: { nome: 'Marcenaria Teste' } }));
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify(dbJson()));
  const srv = sobe({ KLISTOCCH_DADOS: dados });
  await esperaSaude(PORTA, {}, srv);

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  const dialogos = []; let aceitar = false;
  page.on('dialog', (d) => { dialogos.push(d.message()); if (aceitar) d.accept(); else d.dismiss(); });
  await page.goto(URL_LOCAL);
  await page.waitForSelector('#tab-projetos', { timeout: 15000 });
  await clica(page, '#tab-projetos');

  // ----- caminho 1: a janela de aprovar, um caso por projeto -----
  await abreAprovar(page, 'a1');
  let c = await caixa(page);
  ok('aprovar sem previsto e sem custo: texto 1, caixa de título em <b>, botão "Abrir o Custo" e o rodapé', estruturaOk(c, T1, 'a1'), JSON.stringify(c).slice(0, 400));
  ok('aprovar sem previsto e sem custo: a linha da aprovação está na caixa (data-aviso="aceite")', (await linhasAviso(page)).includes('aceite'));
  const lead = await page.evaluate(() => { const m = document.querySelector('#modal'); const l = m.querySelector('.lead'); return { txt: l ? l.textContent : '', negritos: l ? l.querySelectorAll('b').length : -1 }; });
  ok('<b> no nome do projeto aparece como texto na janela de aprovar', lead.txt.indexOf('Armário <b>Teste</b>') >= 0 && lead.negritos === 0, JSON.stringify(lead));
  await fechaModal(page);

  await abreAprovar(page, 'a2');
  c = await caixa(page);
  ok('aprovar com custo e sem previsto fechado: texto 2', estruturaOk(c, T2, 'a2'), JSON.stringify(c).slice(0, 400));
  await fechaModal(page);

  await abreAprovar(page, 'a3');
  c = await caixa(page);
  ok('aprovar com custo mudado depois do previsto: texto 3', estruturaOk(c, T3, 'a3'), JSON.stringify(c).slice(0, 400));
  await fechaModal(page);

  await abreAprovar(page, 'a4');
  c = await caixa(page);
  const linhas4 = await linhasAviso(page);
  ok('aprovar com previsto igual ao custo: nenhuma linha do custo (data-aviso="custo")', !linhas4.includes('custo'), JSON.stringify(linhas4));
  ok('aprovar com previsto igual ao custo: a linha da aprovação está na caixa (data-aviso="aceite")', linhas4.includes('aceite'), JSON.stringify(linhas4));
  await fechaModal(page);

  // ----- "Iniciar produção" com o aviso à vista: a produção vai em frente -----
  await abreAprovar(page, 'a2');
  ok('Iniciar produção com o aviso à vista: a caixa está na janela antes de gravar', (await caixa(page)) !== null);
  await clica(page, '#modal button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }).catch(() => null);
  await sleep(500);
  const cols1 = (await rede(PORTA, 'GET', '/api/all')).j.cols;
  ok('Iniciar produção com o aviso à vista: grava status producao (confere em /api/all)', !!cols1.projetos.a2 && cols1.projetos.a2.status === 'producao', JSON.stringify(cols1.projetos.a2 || null).slice(0, 200));

  // ----- caminho 2: o formulário do projeto -----
  await abreEditar(page, 'a1');
  await page.selectOption('#f-st', 'producao');
  const apareceu = await page.waitForSelector('#w-avisos #avisos-produzir', { timeout: 5000 }).then(() => true, () => false);
  c = await caixa(page);
  ok('formulário do projeto: ao escolher Produção, a caixa aparece com o texto 1', apareceu && estruturaOk(c, T1, 'a1'), JSON.stringify(c).slice(0, 300));
  ok('formulário do projeto: a linha da aprovação está na caixa (data-aviso="aceite")', (await linhasAviso(page)).includes('aceite'));
  await page.selectOption('#f-st', 'orcamento');
  const sumiu = await page.waitForFunction(() => { const w = document.getElementById('w-avisos'); return !!w && w.hidden && w.innerHTML === ''; }, null, { timeout: 5000 }).then(() => true, () => false);
  ok('formulário do projeto: ao voltar para Orçamento, a caixa some e o bloco fica escondido e vazio', sumiu);
  await fechaModal(page);

  await abreEditar(page, 'a5');
  await page.selectOption('#f-st', 'finalizado');
  await sleep(300);
  ok('projeto já em produção: trocar a etapa não mostra caixa', (await caixa(page)) === null);
  await fechaModal(page);

  await clica(page, '[data-action="novo-projeto"]');
  await esperaH2(page, 'Novo projeto');
  await page.selectOption('#f-st', 'producao');
  await sleep(300);
  ok('projeto novo: nunca mostra a caixa, nem ao escolher Produção', (await caixa(page)) === null);
  await fechaModal(page);

  // ----- "Abrir o Custo": sem alteração abre sem pergunta; com alteração não salva pergunta, e recusar mantém a janela -----
  dialogos.length = 0; aceitar = false;
  await abreAprovar(page, 'a3');
  await clica(page, '#avisos-produzir [data-action="aviso-custo"]');
  const abriuSemAlterar = await page.waitForSelector('#custo-previsto', { timeout: 10000 }).then(() => true, () => false);
  ok('"Abrir o Custo" sem alteração: abre a janela do Custo, sem pergunta', abriuSemAlterar && dialogos.length === 0, 'perguntas: ' + dialogos.join('|'));
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await page.waitForFunction(() => !document.querySelector('#custo-form'), null, { timeout: 10000 }).catch(() => null);

  await abreAprovar(page, 'a3');
  await page.fill('#f-fech', '2026-12-20');
  dialogos.length = 0; aceitar = false;
  await clica(page, '#avisos-produzir [data-action="aviso-custo"]');
  await sleep(500);
  ok('"Abrir o Custo" com alteração não salva: pergunta antes de abrir', dialogos.length === 1 && dialogos[0] === 'As alterações desta janela ainda não foram salvas e serão perdidas. Abrir o Custo?', dialogos.join('|'));
  ok('recusar: a janela de aprovar continua com a data digitada, e o Custo não abre', (await tituloModal(page)) === 'Orçamento aprovado' && (await page.inputValue('#f-fech')) === '2026-12-20' && (await page.$('#custo-previsto')) === null, await page.inputValue('#f-fech'));
  aceitar = true;
  await clica(page, '#avisos-produzir [data-action="aviso-custo"]');
  const abriuComAlteracao = await page.waitForSelector('#custo-previsto', { timeout: 10000 }).then(() => true, () => false);
  aceitar = false;
  ok('aceitar: o Custo abre (a pergunta foi feita uma vez por clique)', abriuComAlteracao && dialogos.length === 2, 'perguntas: ' + dialogos.length);
  await page.evaluate(() => document.querySelector('#custo-form [data-action="close-modal"]').click());
  await page.waitForFunction(() => !document.querySelector('#custo-form'), null, { timeout: 10000 }).catch(() => null);

  // ----- 390 px: a caixa cabe, na janela de aprovar e no formulário, sem rolagem de lado -----
  const movel = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pm = await movel.newPage();
  const errosM = []; pm.on('pageerror', (e) => errosM.push(e.message));
  pm.on('dialog', (d) => d.dismiss());
  await pm.goto(URL_LOCAL);
  await pm.waitForSelector('#tab-projetos', { timeout: 15000 });
  await clica(pm, '#tab-projetos');
  await abreAprovar(pm, 'a1');
  c = await caixa(pm);
  ok('390 px, aprovar: a caixa cabe na largura e a página não rola de lado', estruturaOk(c, T1, 'a1') && c.cabe && (await cabeNaTela(pm)), JSON.stringify(c).slice(0, 200));
  await fechaModal(pm);
  await abreEditar(pm, 'a1');
  await pm.selectOption('#f-st', 'producao');
  await pm.waitForSelector('#w-avisos #avisos-produzir', { timeout: 5000 }).catch(() => null);
  c = await caixa(pm);
  ok('390 px, formulário: a caixa cabe na largura e a página não rola de lado', !!c && c.cabe && (await cabeNaTela(pm)), JSON.stringify(c).slice(0, 200));
  ok('390 px: sem erros de JavaScript', errosM.length === 0, errosM.join(' | '));
  await movel.close();

  await fechaModal(page).catch(() => null);
  ok('sem erros de JavaScript na tela (1280 px)', erros.length === 0, erros.join(' | '));
  await ctx.close();
}

// ---------- nuvem: um usuário do perfil Escritório (sem proj.custo) ----------
async function nuvem(browser) {
  const dados = novaPasta('kl-aviso-producao-nuvem-');
  fs.writeFileSync(path.join(dados, 'db.json'), JSON.stringify(dbJson()));
  const srv = sobe({
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(PORTA_NUVEM),
  });
  const base = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  await esperaSaude(PORTA_NUVEM, base, srv);
  const entra = async (usuario, senha) => {
    const r = await rede(PORTA_NUVEM, 'POST', '/api/login', { usuario, senha }, base);
    if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
    return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  };
  const adm = await entra('felipe', 'senha-forte-123');
  const cria = await rede(PORTA_NUVEM, 'POST', '/api/usuarios', { nome: 'Davi', usuario: 'davi', senha: 'davi-senha-boa-1' }, Object.assign({ cookie: adm }, base));
  const perfil = await rede(PORTA_NUVEM, 'PATCH', '/api/usuarios/davi', { perfil: 'escritorio' }, Object.assign({ cookie: adm }, base));
  ok('nuvem: usuário Davi criado no perfil Escritório', cria.s === 200 && perfil.s === 200, cria.t.slice(0, 120) + ' ' + perfil.t.slice(0, 120));

  // o navegador fala com http://gestao.teste.com.br/; cada pedido vai ao servidor com os cabeçalhos do proxy (https)
  const abre = async (usuario, senha) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let cookie = '';
    await ctx.route('**/*', async (route) => {
      const rq = route.request(), u = new URL(rq.url());
      if (u.hostname !== DOM) return route.abort();
      const h = Object.assign({}, base, cookie ? { cookie } : {});
      const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
      const x = await rede(PORTA_NUVEM, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
      const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
      const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
      await route.fulfill({ status: x.s || 502, headers: hh, body: Buffer.from(x.t, 'utf8') });
    });
    const page = await ctx.newPage();
    const erros = []; page.on('pageerror', (e) => erros.push(e.message));
    page.on('dialog', (d) => d.dismiss());
    await page.goto('http://' + DOM + '/');
    await page.waitForSelector('#kl-u', { timeout: 15000 });
    await page.fill('#kl-u', usuario); await page.fill('#kl-s', senha);
    await page.click('#kl-login button[type=submit]');
    // a aba já existe atrás da janela de entrar: espera ela sair e os dados chegarem antes de clicar
    await page.waitForSelector('#kl-u', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('#tab-projetos', { timeout: 15000 });
    await sleep(1500);
    await clica(page, '#tab-projetos');
    await page.waitForSelector('[data-action="avancar"][data-id="a2"]', { state: 'attached', timeout: 15000 });
    return { ctx, page, erros };
  };

  // o administrador vê a caixa: sem isto, um aviso que nunca aparecesse na nuvem passaria nos casos do Davi
  const A = await abre('felipe', 'senha-forte-123');
  await abreAprovar(A.page, 'a2');
  ok('nuvem: quem tem proj.custo vê a caixa na mesma janela (a2)', (await caixa(A.page)) !== null && (await A.page.$('[data-action="aviso-custo"]')) !== null);
  ok('nuvem (administrador): sem erros de JavaScript', A.erros.length === 0, A.erros.join(' | '));
  await A.ctx.close();

  const { ctx, page, erros } = await abre('davi', 'davi-senha-boa-1');
  ok('nuvem (sem proj.custo): o botão de aprovar aparece no orçamento', (await page.$('[data-action="avancar"][data-id="a2"]')) !== null);
  await abreAprovar(page, 'a2');
  const linhasDavi = await linhasAviso(page);
  ok('nuvem: a janela de aprovar não tem a linha do custo, nem "Abrir o Custo"; a linha da aprovação fica', !linhasDavi.includes('custo') && linhasDavi.includes('aceite') && (await page.$('[data-action="aviso-custo"]')) === null, JSON.stringify(linhasDavi) + ' ' + (await txtModal(page)).slice(0, 200));
  await fechaModal(page);

  await abreEditar(page, 'a1');
  await page.selectOption('#f-st', 'producao');
  await sleep(500);
  const linhasForm = await linhasAviso(page);
  ok('nuvem: no formulário do projeto, escolher Produção não mostra a linha do custo (a da aprovação fica)', !linhasForm.includes('custo') && linhasForm.includes('aceite'), JSON.stringify(linhasForm));
  await fechaModal(page);

  await abreAprovar(page, 'a2');
  await clica(page, '#modal button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('#modal .modal'), null, { timeout: 10000 }).catch(() => null);
  await sleep(500);
  const cols2 = (await rede(PORTA_NUVEM, 'GET', '/api/all', undefined, Object.assign({ cookie: adm }, base))).j.cols;
  ok('nuvem: quem não tem proj.custo consegue aprovar: a2 vai para producao (confere em /api/all)', !!cols2.projetos.a2 && cols2.projetos.a2.status === 'producao', JSON.stringify(cols2.projetos.a2 || null).slice(0, 200));

  ok('nuvem: sem erros de JavaScript', erros.length === 0, erros.join(' | '));
  await ctx.close();
}

// ---------- execução ----------
(async () => {
  let browser = null;
  const fim = async (codigo) => {
    try { if (browser) await browser.close(); } catch (e) { /* fechado */ }
    for (const p of procs) { try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
    setTimeout(() => {
      for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa */ } }
      process.exit(codigo);
    }, 400);
  };
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO: Chromium do Playwright não abriu (' + String(e.message).slice(0, 120) + ').'); process.exitCode = 0; return fim(0); }
  try {
    await computador(browser);
    await nuvem(browser);
  } catch (e) {
    falhas++;
    console.log('FALHOU (execução) → ' + String((e && e.stack) || e).slice(0, 600));
  }
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Aviso ao aprovar (tela): tudo certo (' + passou + ' testes).');
  return fim(falhas ? 1 : 0);
})();
