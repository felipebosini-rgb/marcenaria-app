// Permissões ajustadas por usuário, por cima do perfil (servidor na nuvem e tela).
// Servidor: dar e tirar permissão de uma pessoa sem mexer no perfil, 403 na hora, mudança no perfil continua chegando,
// "voltar ao perfil", troca de perfil mantém só o ajuste que ainda faz diferença, administrador sem ajuste, só o
// administrador ajusta. Tela (se o Playwright estiver instalado): botão Permissões, janela com as marcas, aba Financeiro
// some para quem não tem permissão do financeiro.
// Uso: node tools/teste-permissoes-usuario.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const DOM = 'gestao.teste.com.br';
const BASE = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
const procs = [];

function pedido(porta, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    const b = corpo === undefined ? null : Buffer.isBuffer(corpo) ? corpo : Buffer.from(JSON.stringify(corpo));
    if (b) { if (!h['content-type']) h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const buf = Buffer.concat(partes), t = buf.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, buf, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}
async function ligaNuvem() {
  const porta = 19860 + Math.floor(Math.random() * 120);
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-perms-'));
  const env = Object.assign({}, process.env, {
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
    KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_NOVIDADES: path.join(__dirname, 'novidades-sistema-vazia.json'), KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(porta),
  });
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  let saiu = null; proc.on('exit', (c) => { saiu = c; });
  for (let i = 0; i < 100; i++) {
    await esp(100);
    if (saiu !== null) throw new Error('o servidor (nuvem) fechou: ' + log);
    const r = await pedido(porta, 'GET', '/api/saude', undefined, BASE);
    if (r.s === 200) return { porta, dados, log: () => log };
  }
  throw new Error('o servidor (nuvem) não ligou: ' + log);
}
const nv = (s, metodo, caminho, corpo, cookie) => pedido(s.porta, metodo, caminho, corpo, Object.assign({}, BASE, cookie ? { cookie } : {}));
async function entra(s, usuario, senha) {
  const r = await nv(s, 'POST', '/api/login', { usuario, senha });
  if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
  return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
}
const us = (r, u) => ((r.j && r.j.usuarios) || []).find((x) => x.usuario === u) || {};
const conta = (id) => ({ op: 'set', coll: 'contasPagar', id, data: { descricao: 'MDF', valor: 10, vence: '2026-12-01' } });
const comp = (id) => ({ op: 'set', coll: 'compromissos', id, data: { titulo: 'Visita', data: '2026-11-25' } });

async function testesServidor() {
  const s = await ligaNuvem();
  const adm = await entra(s, 'felipe', 'senha-forte-123');
  await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
  await nv(s, 'POST', '/api/usuarios', { nome: 'Davi', usuario: 'davi', senha: 'davi-senha-boa-1' }, adm);
  const ana = await entra(s, 'ana', 'ana-senha-boa-1');
  const davi = await entra(s, 'davi', 'davi-senha-boa-1');

  let r = await nv(s, 'POST', '/api/op', conta('x1'), ana);
  confere('Escritório sem ajuste não lança conta a pagar', r.s === 403, r.t);

  // dar fin.pagar e fin.ver só para a Ana, tirar agenda.editar
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['fin.receber', 'fin.pagar', 'fin.ver'] }, adm);
  const a = us(r, 'ana');
  confere('ajuste guardado como diferença do perfil (mais fin.ver e fin.pagar, menos agenda.editar)',
    r.s === 200 && JSON.stringify(a.permsMais) === '["fin.ver","fin.pagar"]' && JSON.stringify(a.permsMenos) === '["agenda.editar"]' && JSON.stringify(a.permsPerfil) === '["agenda.editar","fin.receber"]', r.t);
  confere('lista mostra as permissões valendo', JSON.stringify(a.perms) === '["fin.receber","fin.ver","fin.pagar"]' && a.permsNomes.length === 3, JSON.stringify(a));
  const usuariosJson = JSON.parse(fs.readFileSync(path.join(s.dados, 'usuarios.json'), 'utf8')).usuarios;
  confere('usuarios.json guarda permsMais e permsMenos', JSON.stringify(usuariosJson.ana.permsMais) === '["fin.ver","fin.pagar"]' && JSON.stringify(usuariosJson.ana.permsMenos) === '["agenda.editar"]' && !('permsMais' in usuariosJson.davi), JSON.stringify(usuariosJson.ana));
  r = await nv(s, 'GET', '/api/sessao', undefined, ana);
  confere('a sessão da Ana continua e já traz as permissões novas', r.s === 200 && r.j.ajustado === true && JSON.stringify(r.j.perms) === '["fin.receber","fin.ver","fin.pagar"]', r.t);
  r = await nv(s, 'POST', '/api/op', conta('x1'), ana);
  confere('Ana lança conta a pagar na hora', r.s === 200, r.t);
  r = await nv(s, 'GET', '/api/all', undefined, ana);
  confere('Ana passa a ver as contas a pagar', r.s === 200 && r.j.cols.contasPagar && r.j.cols.contasPagar.x1, Object.keys((r.j && r.j.cols) || {}).join(','));
  r = await nv(s, 'POST', '/api/op', comp('k1'), ana);
  confere('Ana sem agenda.editar: o servidor recusa o compromisso (403)', r.s === 403, r.t);
  r = await nv(s, 'POST', '/api/op', conta('x2'), davi);
  confere('Davi, do mesmo perfil, continua sem lançar conta', r.s === 403, r.t);
  r = await nv(s, 'GET', '/api/all', undefined, davi);
  confere('Davi continua sem ver contas a pagar', r.s === 200 && !r.j.cols.contasPagar, Object.keys((r.j && r.j.cols) || {}).join(','));
  r = await nv(s, 'POST', '/api/op', comp('k2'), davi);
  confere('Davi continua criando compromisso', r.s === 200, r.t);

  // mudança no perfil continua chegando, menos no que foi ajustado
  r = await nv(s, 'PATCH', '/api/perfis/escritorio', { perms: ['agenda.editar', 'fin.receber', 'proj.custo'] }, adm);
  r = await nv(s, 'GET', '/api/sessao', undefined, ana);
  confere('perfil ganhou proj.custo: chega na Ana, e agenda.editar continua tirada', JSON.stringify(r.j.perms) === '["fin.receber","fin.ver","fin.pagar","proj.custo"]', r.t);
  await nv(s, 'PATCH', '/api/perfis/escritorio', { padrao: true }, adm);

  // validação e quem pode
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['fin.ver', 'nao.existe'] }, adm);
  confere('permissão desconhecida dá 422 e nada muda', r.s === 422 && JSON.stringify(us(await nv(s, 'GET', '/api/usuarios', undefined, adm), 'ana').perms) === '["fin.receber","fin.ver","fin.pagar"]', r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: 'fin.ver' }, adm);
  confere('lista que não é lista dá 422', r.s === 422, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perms: PERMS_TODAS() }, ana);
  confere('quem não é administrador não ajusta permissões (403)', r.s === 403, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/felipe', { perms: [] }, adm);
  confere('administrador não recebe ajuste (409)', r.s === 409, r.t);

  // trocar o perfil mantém só o ajuste que ainda faz diferença
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perfil: 'financeiro' }, adm);
  const af = us(r, 'ana');
  confere('trocar para Financeiro: fin.ver e fin.pagar viram do perfil, agenda.editar segue tirada',
    r.s === 200 && !af.permsMais.length && JSON.stringify(af.permsMenos) === '["agenda.editar"]' && !af.perms.includes('agenda.editar') && af.perms.includes('fin.estornar'), r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perfil: 'admin' }, adm);
  const aa = us(r, 'ana');
  confere('virar administrador limpa o ajuste e dá tudo', r.s === 200 && !aa.permsMais.length && !aa.permsMenos.length && aa.perms.length === PERMS_TODAS().length, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perfil: 'escritorio' }, adm);
  confere('de volta ao Escritório, sem ajuste antigo', r.s === 200 && JSON.stringify(us(r, 'ana').perms) === '["agenda.editar","fin.receber"]', r.t);

  // perfil e permissões no mesmo pedido: a diferença é contra o perfil novo
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perfil: 'financeiro', perms: ['fin.ver'] }, adm);
  const d = us(r, 'davi');
  confere('perfil e permissões juntos: diferença contra o perfil novo', r.s === 200 && d.perfil === 'financeiro' && JSON.stringify(d.perms) === '["fin.ver"]' && !d.permsMais.length && d.permsMenos.length === 6, r.t);

  // voltar ao perfil
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perms: null }, adm);
  const d2 = us(r, 'davi');
  confere('voltar ao perfil limpa o ajuste', r.s === 200 && !d2.permsMais.length && !d2.permsMenos.length && JSON.stringify(d2.perms) === JSON.stringify(d2.permsPerfil), r.t);
  const uj = JSON.parse(fs.readFileSync(path.join(s.dados, 'usuarios.json'), 'utf8')).usuarios;
  confere('sem ajuste, os campos somem do usuarios.json', !('permsMais' in uj.davi) && !('permsMenos' in uj.davi), JSON.stringify(uj.davi));

  // marcar exatamente o perfil = sem ajuste
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['fin.receber', 'agenda.editar'] }, adm);
  confere('marcar o mesmo que o perfil não cria ajuste', r.s === 200 && !us(r, 'ana').permsMais.length && !us(r, 'ana').permsMenos.length, r.t);

  // ajuste que deixou de fazer diferença some quando o perfil muda (não volta escondido depois)
  const ana2 = await entra(s, 'ana', 'ana-senha-boa-1'); // trocar o perfil (acima) derrubou a sessão dela
  r = await nv(s, 'PATCH', '/api/usuarios/ana', { perms: ['agenda.editar', 'fin.receber', 'fin.ver'] }, adm);
  confere('Ana ganha fin.ver a mais', JSON.stringify(us(r, 'ana').permsMais) === '["fin.ver"]', r.t);
  await nv(s, 'PATCH', '/api/perfis/escritorio', { perms: ['agenda.editar', 'fin.receber', 'fin.ver'] }, adm);
  await nv(s, 'PATCH', '/api/perfis/escritorio', { padrao: true }, adm);
  r = await nv(s, 'GET', '/api/sessao', undefined, ana2);
  confere('perfil ganhou e depois perdeu fin.ver: a Ana perde junto (o ajuste tinha virado igual ao perfil)', r.s === 200 && !r.j.perms.includes('fin.ver') && r.j.ajustado === false, r.t);

  // outros casos
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perms: [] }, adm);
  confere('lista vazia: usuário sem nenhuma permissão', r.s === 200 && us(r, 'davi').perms.length === 0, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perms: null }, ana2);
  confere('não-administrador não volta ao perfil (403)', r.s === 403, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/felipe', { perfil: 'escritorio', perms: ['fin.ver'] }, adm);
  confere('rebaixar o último administrador junto com permissões dá 409', r.s === 409 && /administrador/.test(r.j.mensagem), r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/davi', { perms: ['fin.ver', null] }, adm);
  confere('item de tipo errado na lista dá 422', r.s === 422, r.t);
  r = await nv(s, 'PATCH', '/api/usuarios/davi', null, adm);
  confere('corpo null não derruba o servidor', r.s === 200, r.t);
  r = await nv(s, 'GET', '/api/usuarios', undefined, ana2);
  confere('quem não é administrador não recebe o detalhe dos ajustes', r.s === 200 && r.j.usuarios.every((x) => !('permsMais' in x) && !('permsMenos' in x)), r.t);
  await nv(s, 'PATCH', '/api/usuarios/davi', { perms: null }, adm);
  return s;
}
const PERMS_TODAS = () => require(path.join(RAIZ, 'servidor', 'acesso.js')).PERMISSOES.slice();

// ---------- tela ----------
async function testesTela(s) {
  let playwright = null;
  try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO (tela): Playwright não instalado.'); return; }
  let browser;
  try { browser = await playwright.chromium.launch(); } catch (e) { console.log('NÃO EXECUTADO (tela): Chromium não abriu.'); return; }
  try {
    async function contexto() {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      let cookie = '';
      await ctx.route('**/*', async (route) => {
        const rq = route.request(), u = new URL(rq.url());
        if (u.hostname !== DOM) return route.abort();
        const h = Object.assign({}, BASE, cookie ? { cookie } : {});
        const ct = rq.headers()['content-type']; if (ct) h['content-type'] = ct;
        for (const k of ['x-op', 'x-versao']) if (rq.headers()[k]) h[k] = rq.headers()[k];
        const x = await pedido(s.porta, rq.method(), u.pathname + u.search, rq.postDataBuffer() || undefined, h);
        const sc = x.h && x.h['set-cookie']; if (sc) { const c = String([].concat(sc)[0]).split(';')[0]; cookie = /=$/.test(c) ? '' : c; }
        const hh = {}; for (const [k, v] of Object.entries(x.h || {})) if (!/^(set-cookie|content-length|transfer-encoding|connection|strict-transport-security|content-encoding)$/i.test(k)) hh[k] = Array.isArray(v) ? v.join(', ') : String(v);
        await route.fulfill({ status: x.s || 502, headers: hh, body: x.buf || Buffer.alloc(0) });
      });
      const page = await ctx.newPage();
      page.on('dialog', (dl) => dl.accept());
      return { ctx, page };
    }
    async function entraTela(page, u, senha) {
      await page.goto('http://' + DOM + '/');
      await page.waitForSelector('#kl-u', { timeout: 15000 });
      await page.fill('#kl-u', u); await page.fill('#kl-s', senha);
      await page.click('#kl-login button[type=submit]');
      await page.waitForSelector('#tab-config', { timeout: 15000 });
      await esp(800);
    }
    const erros = [];
    const B = await contexto(); B.page.on('pageerror', (e) => erros.push(e.message));
    // Davi (Financeiro, sem ajuste depois do teste do servidor) volta ao Escritório e tira fin.receber: sem nada do financeiro
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    await nv(s, 'PATCH', '/api/usuarios/davi', { perfil: 'escritorio' }, adm);
    await nv(s, 'PATCH', '/api/usuarios/davi', { perms: ['agenda.editar'] }, adm);
    await entraTela(B.page, 'davi', 'davi-senha-boa-1');
    await B.page.waitForFunction(() => document.querySelector('#tab-financeiro').hidden, null, { timeout: 8000 }).catch(() => null);
    confere('tela: aba Financeiro some para quem não tem permissão do financeiro', await B.page.evaluate(() => document.querySelector('#tab-financeiro').hidden));

    const A = await contexto(); A.page.on('pageerror', (e) => erros.push(e.message));
    await entraTela(A.page, 'felipe', 'senha-forte-123');
    confere('tela: administrador vê a aba Financeiro', await A.page.evaluate(() => !document.querySelector('#tab-financeiro').hidden));
    // clique pelo próprio botão: logo depois de entrar, um aviso pode ficar por cima por um instante
    await A.page.evaluate(() => document.querySelector('#tab-config').click());
    await A.page.waitForSelector('[data-action="ac-perms"][data-u="davi"]', { timeout: 15000 });
    confere('tela: lista mostra "Escritório + 1 ajuste" e não há botão Permissões no administrador',
      await A.page.evaluate(() => [...document.querySelectorAll('#ac-box .row')].some((r) => /davi/.test(r.textContent) && /Escritório \+ 1 ajuste/.test(r.textContent)) && !document.querySelector('[data-action="ac-perms"][data-u="felipe"]')));
    await A.page.click('[data-action="ac-perms"][data-u="davi"]');
    await A.page.waitForSelector('form[data-form="ac-perms"]');
    confere('tela: janela marca o que vem do perfil e o que foi tirado, com "Voltar ao perfil"', await A.page.evaluate(() => {
      const f = document.querySelector('form[data-form="ac-perms"]'), t = f.textContent;
      const rec = f.querySelector('input[value="fin.receber"]'), ag = f.querySelector('input[value="agenda.editar"]');
      return rec && !rec.checked && ag && ag.checked && /tirada desta pessoa/.test(t) && /do perfil/.test(t) && !!f.querySelector('[data-action="ac-perms-perfil"]') && f.querySelectorAll('input[type=checkbox][name=perm]').length === 10; // sem o módulo da atendente, a de aprovar fica escondida
    }));
    await A.page.screenshot({ path: path.join(process.env.KL_PRINTS || os.tmpdir(), 'permissoes-usuario.png') });
    await A.page.check('form[data-form="ac-perms"] input[value="fin.receber"]');
    await A.page.check('form[data-form="ac-perms"] input[value="fin.ver"]');
    await A.page.click('form[data-form="ac-perms"] button[type=submit]');
    await esp(800);
    const r = await nv(s, 'GET', '/api/usuarios', undefined, adm);
    confere('tela: salvar grava fin.ver a mais e tira o ajuste de fin.receber', JSON.stringify(us(r, 'davi').permsMais) === '["fin.ver"]' && !us(r, 'davi').permsMenos.length, r.t);
    await A.page.waitForFunction(() => /Escritório \+ 1 ajuste/.test(document.querySelector('#ac-box').textContent) && /Ver todo o financeiro/.test(document.querySelector('#ac-box').textContent), null, { timeout: 5000 }).catch(() => null);
    confere('tela: lista mostra as permissões valendo depois de salvar', await A.page.evaluate(() => [...document.querySelectorAll('#ac-box .row')].some((x) => /davi/.test(x.textContent) && /Ver todo o financeiro/.test(x.textContent))));
    await B.page.waitForFunction(() => !document.querySelector('#tab-financeiro').hidden, null, { timeout: 12000 }).catch(() => null);
    confere('tela: Davi passa a ver a aba Financeiro sem entrar de novo', await B.page.evaluate(() => !document.querySelector('#tab-financeiro').hidden));
    await A.page.click('[data-action="ac-perms"][data-u="davi"]');
    await A.page.waitForSelector('[data-action="ac-perms-perfil"]');
    await A.page.click('[data-action="ac-perms-perfil"]');
    await esp(800);
    const r2 = await nv(s, 'GET', '/api/usuarios', undefined, adm);
    confere('tela: "Voltar ao perfil" limpa o ajuste e fecha a janela', !us(r2, 'davi').permsMais.length && !us(r2, 'davi').permsMenos.length && !(await A.page.$('form[data-form="ac-perms"]')), r2.t);
    // 390 px sem rolagem horizontal na janela
    await A.page.setViewportSize({ width: 390, height: 800 });
    await A.page.click('[data-action="ac-perms"][data-u="davi"]');
    await A.page.waitForSelector('form[data-form="ac-perms"]');
    confere('tela: janela em 390 px sem rolagem horizontal', await A.page.evaluate(() => document.documentElement.scrollWidth <= 390));
    confere('tela: sem erro de JavaScript', !erros.length, erros.join(' | '));
  } finally { await browser.close(); }
}

(async () => {
  let s = null;
  try { s = await testesServidor(); await testesTela(s); } catch (e) { falhas.push('exceção'); console.error('FALHOU: ' + (e.stack || e)); }
  for (const p of procs) { try { p.kill('SIGTERM'); } catch (e) { /* já saiu */ } }
  if (falhas.length) { console.error('\n' + falhas.length + ' teste(s) falharam.'); process.exit(1); }
  console.log('\nPermissões por usuário OK.');
  process.exit(0);
})();
