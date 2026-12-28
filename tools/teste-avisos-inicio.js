// Avisos do Início que dependem do servidor (backup, certificado digital, Receita), e a trava que pega função repetida.
// Duas partes: a tela de verdade (as funções de web/index.html carregadas numa janela vm, com respostas simuladas) e
// servidores de verdade (computador e nuvem, pelo HTTP, com a tela pedindo por eles).
// Uso: node tools/teste-avisos-inicio.js servidor
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');

if (process.argv[2] !== 'servidor') { console.log('Uso: node tools/teste-avisos-inicio.js servidor'); process.exit(1); }

const RAIZ = path.join(__dirname, '..');
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const erros = [];
process.on('unhandledRejection', (e) => erros.push(String((e && e.message) || e)));
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const temporarias = [];
function temporaria(prefixo) { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefixo)); temporarias.push(d); return d; }
const procs = [];
let porta = 23100 + Math.floor(Math.random() * 80);
const proximaPorta = () => porta++;

const pad = (n) => String(n).padStart(2, '0');
const isoDe = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hojeReal = () => isoDe(new Date());
const diaReal = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return isoDe(d); };
const brData = (iso) => { const p = iso.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; };

const MSG_BK_NAO = 'O backup fora do computador não está configurado. Escolha um pendrive ou pasta do Google Drive em Configurações.';
const MSG_RECEITA = 'A busca de notas na Receita deu erro: Falha de teste.';
const MSG_VENCIDO = (nome, dia) => 'Certificado digital "' + nome + '" venceu em ' + dia + '. Renove com a certificadora. Se já renovou, remova o vencido em Configurações.';

// ---------- a tela de verdade ----------
// as declarações de coluna 1 destes nomes, na ordem do arquivo (se um nome repete, leva as duas)
const NOMES = ['pad', 'toISO', 'parseISO', 'fmtDate', 'diasEntre', 'avisosInicio', 'avisosServidor', 'avisosDoServidor', 'avisosToast', 'toastJunta', 'viewInicio'];
function codigoDaTela() {
  const html = require('../servidor/tela').ler(path.join(RAIZ, 'web', 'index.html'));
  const m = html.match(/<script>\n([\s\S]*?)<\/script>/);
  if (!m) throw new Error('script principal não encontrado');
  const linhas = m[1].split('\n');
  const pecas = [];
  for (let i = 0; i < linhas.length; i++) {
    const f = linhas[i].match(/^function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (!((f && NOMES.includes(f[1])) || /^var esc=/.test(linhas[i]))) continue;
    let peca = null;
    for (let j = i; j < linhas.length && peca === null; j++) {
      const t = linhas.slice(i, j + 1).join('\n');
      try { new vm.Script(t); peca = t; } catch (e) { /* a função ainda não fechou */ }
    }
    if (peca === null) throw new Error('não achei o fim da função que começa na linha ' + (i + 1));
    pecas.push(peca);
  }
  return pecas.join('\n');
}
let SCRIPT_TELA = null;

const resp = (status, json) => ({ status, json });
const des = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
// textos dos avisos da lista do Início (já sem escape)
const avisosNaTela = (html) => [...html.matchAll(/class="ini-res[^"]*"[^>]*><span>([^<]*)<\/span>/g)].map((x) => des(x[1]));
const iguais = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rotasCom = (b, n) => ({ '/api/backup': b, '/api/nfe/config': n });
const bk = (extra) => resp(200, Object.assign({ pasta: 'E:\\', erro: '' }, extra));
const nfe = (extra) => resp(200, Object.assign({ ligado: false, certificados: [] }, extra));
const nuvem = (extra) => resp(200, Object.assign({ nuvem: true, destino: 'pasta', erro: '', atrasado: false, rodando: false, ultimo: { em: '2026-12-24T12:00:00.000Z' } }, extra));

// uma tela nova a cada caso: estado zerado, respostas simuladas (o objeto de cada rota é dela e só dela)
// rota: {status,json} responde; função devolve a promessa; qualquer outra coisa (sem internet) rejeita
function mundo(o) {
  o = o || {};
  const chamadas = [];
  const rotas = o.rotas || {};
  const el = { hidden: true, textContent: '' };
  const toasts = [];
  const api = (metodo, caminho) => {
    chamadas.push(caminho);
    if (o.api) return o.api(metodo, caminho);
    const r = rotas[caminho];
    if (typeof r === 'function') return r();
    if (r && typeof r === 'object') return Promise.resolve(r);
    if (r === undefined && caminho === '/api/avisos') return Promise.resolve(resp(200, { avisos: [] }));
    return Promise.reject(new Error('sem internet'));
  };
  const N = { renders: 0, html: '' };
  const sb = {
    S: { tab: 'inicio', projetos: [], notasFiscais: [], contasPagar: [], buscaI: '', avSrv: null, avSrvEm: 0 },
    window: { KL_CAMPO: !!o.campo, KlNet: { api } },
    mods: Object.assign({}, o.mods),
    $: () => el,
    tt: null,
    clearTimeout,
    toast: (x) => { toasts.push(x); el.textContent = x; el.hidden = false; },
    renderContent: () => { N.renders++; if (N.renders > 50) throw new Error('laço: a tela pediu para desenhar mais de 50 vezes'); N.html = sb.viewInicio(); },
    todayISO: () => o.hoje || '2026-12-24',
    tilesInicio: () => [],
    buscaInicio: () => '',
    modOn: (k) => sb.mods[k] === true,
  };
  vm.createContext(sb);
  SCRIPT_TELA.runInContext(sb);
  return { sb, N, chamadas, rotas, el, toasts };
}
// abre o Início e espera as respostas que ainda vierem (as simuladas chegam em microtarefas)
async function abre(m, ms) { m.sb.renderContent(); await esp(ms === undefined ? 40 : ms); return m.N.html; }
// abre e espera até a tela mostrar o esperado (servidor de verdade responde devagar)
async function abreAte(m, pronto) {
  m.sb.renderContent();
  const t0 = Date.now();
  while (Date.now() - t0 < 5000 && !pronto(m.N.html)) await esp(100);
  await esp(100);
  return m.N.html;
}

async function testesTela() {
  // 1) tudo em dia
  let m = mundo({ rotas: rotasCom(bk({}), nfe({})) });
  let h = await abre(m);
  confere('tela: tudo em dia não mostra aviso e diz "Tudo em dia."', avisosNaTela(h).length === 0 && h.includes('Tudo em dia.'), avisosNaTela(h).join(' | '));
  confere('tela: pede backup, nota e avisos; o fiscal, desligado, não é pedido', ['/api/backup', '/api/nfe/config', '/api/avisos'].every((c) => m.chamadas.includes(c)) && !m.chamadas.includes('/api/fiscal/config'), m.chamadas.join(','));

  // 2) computador
  m = mundo({ rotas: rotasCom(bk({ pasta: '' }), nfe({})) });
  h = await abre(m);
  confere('computador sem pasta: avisa que o backup fora do computador não está configurado', iguais(avisosNaTela(h), [MSG_BK_NAO]), avisosNaTela(h).join(' | '));
  m = mundo({ rotas: rotasCom(bk({ erro: 'A pasta de backup não foi encontrada. O pendrive ou HD está conectado?' }), nfe({})) });
  h = await abre(m);
  confere('computador com erro: "O último backup falhou: …"', iguais(avisosNaTela(h), ['O último backup falhou: A pasta de backup não foi encontrada. O pendrive ou HD está conectado?']), avisosNaTela(h).join(' | '));
  m = mundo({ rotas: rotasCom(bk({ ultimo: '' }), nfe({})) });
  h = await abre(m);
  confere('computador com pasta e sem erro: nenhum aviso', avisosNaTela(h).length === 0, avisosNaTela(h).join(' | '));

  // 3) nuvem
  const casosNuvem = [
    ['nuvem em dia: nenhum aviso', {}, []],
    ['nuvem com destino "nenhum": avisa que o backup está desligado', { destino: 'nenhum' }, ['O backup está desligado na nuvem. Peça a quem cuida da instalação para ligar.']],
    ['nuvem com erro: "O último backup falhou: x"', { erro: 'x' }, ['O último backup falhou: x']],
    ['nuvem atrasada com último backup: diz a data', { atrasado: true, ultimo: { em: '2026-12-20T12:00:00.000Z' } }, ['O backup está atrasado: o último foi em 20/12/2026.']],
    ['nuvem atrasada sem nenhum backup: primeiro backup', { atrasado: true, ultimo: null }, ['O sistema ainda não fez o primeiro backup.']],
    ['nuvem atrasada e rodando agora: nenhum aviso', { atrasado: true, rodando: true, ultimo: null }, []],
  ];
  for (const [nome, extra, esperado] of casosNuvem) {
    m = mundo({ rotas: rotasCom(nuvem(extra), nfe({})) });
    h = await abre(m);
    confere(nome, iguais(avisosNaTela(h), esperado), avisosNaTela(h).join(' | '));
  }

  // 4) certificados: -1, 0, 1, 30 e 31 dias, e sem data
  m = mundo({ rotas: rotasCom(bk({}), nfe({ certificados: [
    { nome: 'A', validade: '2026-12-23' }, { nome: 'B', validade: '2026-12-24' }, { nome: 'C', validade: '2026-12-25' },
    { nome: 'D', validade: '2027-01-23' }, { nome: 'E', validade: '2027-01-24' }, { nome: 'F', validade: '' },
  ] })) });
  h = await abre(m);
  confere('certificados: vencido, vence hoje, em 1 dia e em 30 dias avisam; 31 dias e sem data não', iguais(avisosNaTela(h), [
    MSG_VENCIDO('A', '23/12/2026'),
    'Certificado digital "B" vence hoje. Renove com a certificadora. Se já renovou, remova o antigo em Configurações.',
    'Certificado digital "C" vence em 1 dia. Renove com a certificadora. Se já renovou, remova o antigo em Configurações.',
    'Certificado digital "D" vence em 30 dias. Renove com a certificadora. Se já renovou, remova o antigo em Configurações.',
  ]), avisosNaTela(h).join(' | '));

  // 5) Receita
  m = mundo({ rotas: rotasCom(bk({}), nfe({ ligado: true, ultimaRodada: { erro: 'Falha de teste.' } })) });
  h = await abre(m);
  confere('Receita com erro na última busca avisa', iguais(avisosNaTela(h), [MSG_RECEITA]), avisosNaTela(h).join(' | '));
  m = mundo({ rotas: rotasCom(bk({}), nfe({ ligado: false, ultimaRodada: { erro: 'Falha de teste.' } })) });
  h = await abre(m);
  confere('Receita desligada não avisa, mesmo com erro guardado', avisosNaTela(h).length === 0, avisosNaTela(h).join(' | '));
  m = mundo({ rotas: rotasCom(bk({}), nfe({ ligado: true, ultimaRodada: null })) });
  h = await abre(m);
  confere('Receita sem nenhuma busca (ultimaRodada null) não quebra', avisosNaTela(h).length === 0 && h.includes('Tudo em dia.'), avisosNaTela(h).join(' | '));

  // 6) NF-e puladas, com o fiscal ligado
  m = mundo({ mods: { fiscal: true }, rotas: { '/api/backup': bk({}), '/api/nfe/config': nfe({}), '/api/fiscal/config': resp(200, { certificados: [], pulados: [7, 9] }) } });
  h = await abre(m);
  confere('NF-e puladas aparecem com o fiscal ligado', iguais(avisosNaTela(h), ['NF-e sem uso para inutilizar: nº 7, 9.']) && m.chamadas.includes('/api/fiscal/config'), avisosNaTela(h).join(' | '));

  // 7) sem internet, 500 e 401: os avisos da tela continuam
  m = mundo({ mods: { fiscal: true }, rotas: { '/api/backup': bk({ pasta: '' }), '/api/nfe/config': nfe({ certificados: [{ nome: 'A', validade: '2026-12-23' }] }), '/api/fiscal/config': resp(200, { certificados: [], pulados: [] }) } });
  h = await abre(m);
  const antes = avisosNaTela(h);
  confere('antes da queda: há dois avisos (backup e certificado)', antes.length === 2, antes.join(' | '));
  for (const [nome, r] of [['sem internet', 'x'], ['status 500', resp(500, {})], ['status 401', resp(401, {})]]) {
    m.rotas['/api/backup'] = r; m.rotas['/api/nfe/config'] = r; m.rotas['/api/fiscal/config'] = r; m.sb.S.avSrvEm = 0;
    h = await abre(m);
    confere('falha (' + nome + ') em todas as rotas: os avisos que já estavam na tela continuam', iguais(avisosNaTela(h), antes), avisosNaTela(h).join(' | '));
  }
  m = mundo({ mods: { fiscal: true } });
  h = await abre(m);
  confere('sem internet já na primeira abertura: não quebra e diz "Tudo em dia."', avisosNaTela(h).length === 0 && h.includes('Tudo em dia.'), avisosNaTela(h).join(' | '));

  // 8) 403 não é alarme; 503 só no fiscal não tira os certificados da Receita
  m = mundo({ rotas: rotasCom(resp(403, {}), resp(403, {})) });
  h = await abre(m);
  confere('403 em backup e nota (este perfil não cuida disso) não mostra aviso', avisosNaTela(h).length === 0 && h.includes('Tudo em dia.'), avisosNaTela(h).join(' | '));
  m = mundo({ mods: { fiscal: true }, rotas: { '/api/backup': resp(403, {}), '/api/nfe/config': nfe({ certificados: [{ nome: 'A', validade: '2026-12-23' }] }), '/api/fiscal/config': resp(503, {}) } });
  h = await abre(m);
  confere('503 em /api/fiscal/config com /api/nfe/config em 200: os certificados aparecem', iguais(avisosNaTela(h), [MSG_VENCIDO('A', '23/12/2026')]), avisosNaTela(h).join(' | '));

  // 9) não pergunta de novo a cada abertura; mudou o fiscal, pergunta na hora
  m = mundo({ rotas: rotasCom(bk({}), nfe({})) });
  await abre(m); await abre(m); await abre(m);
  confere('três aberturas seguidas: uma consulta só a /api/backup', m.chamadas.filter((c) => c === '/api/backup').length === 1, m.chamadas.join(','));
  m.sb.mods.fiscal = true;
  await abre(m);
  confere('o fiscal ligado entre duas aberturas: consulta de novo na hora, com /api/fiscal/config', m.chamadas.includes('/api/fiscal/config'), m.chamadas.join(','));

  // 10) resposta velha: a consulta mais nova vale
  m = mundo({ rotas: { '/api/backup': () => new Promise((ok) => setTimeout(() => ok(bk({ pasta: '' })), 150)), '/api/nfe/config': nfe({}) } });
  m.sb.renderContent();
  m.rotas['/api/backup'] = bk({});
  m.sb.S.avSrvEm = 0;
  await abre(m, 60);
  await esp(250);
  confere('resposta velha não vale: a consulta mais nova é a que fica (sem aviso)', avisosNaTela(m.N.html).length === 0 && (m.sb.S.avSrv || {}).backup === '', JSON.stringify(m.sb.S.avSrv));

  // 11) celular do marceneiro: não pede nada disso
  m = mundo({ campo: true, mods: { fiscal: true }, rotas: rotasCom(bk({ pasta: '' }), nfe({})) });
  await abre(m);
  confere('celular (campo): não pede backup, Receita nem fiscal', !m.chamadas.some((c) => ['/api/backup', '/api/nfe/config', '/api/fiscal/config'].includes(c)), m.chamadas.join(','));

  // 12) aviso do servidor no toast, sem repetir na lista
  m = mundo({ rotas: rotasCom(bk({ pasta: '' }), nfe({})) });
  m.rotas['/api/avisos'] = resp(200, { avisos: [{ texto: 'Aviso de teste.' }] });
  h = await abre(m, 60);
  confere('toast: só "Atenção: Aviso de teste." e a lista do Início só o do backup', m.el.textContent === 'Atenção: Aviso de teste.' && iguais(avisosNaTela(h), [MSG_BK_NAO]), m.el.textContent + ' | ' + avisosNaTela(h).join(' | '));

  // 13) texto com marcação sai escapado uma vez
  m = mundo({ rotas: rotasCom(bk({}), nfe({ certificados: [{ nome: '<b>x</b>', validade: '2026-12-24' }] })) });
  h = await abre(m);
  confere('nome de certificado com marcação sai escapado uma vez', h.includes('&lt;b&gt;x&lt;/b&gt;') && !h.includes('&amp;lt;') && !h.includes('<b>x</b>'));
}

// 14) a trava: função de coluna 1 repetida derruba o checar-tela; dentro de funções diferentes, não
function testeTrava() {
  const dir = temporaria('kl-avisos-trava-');
  const roda = (nome, html) => { const p = path.join(dir, nome); fs.writeFileSync(p, html); return spawnSync(process.execPath, [path.join(RAIZ, 'tools', 'checar-tela.js'), p], { encoding: 'utf8' }); };
  const dup = roda('dup.html', '<script>\nfunction a(){}\nfunction a(){}\n</script>');
  confere('trava: função de coluna 1 repetida faz sair com 1 e cita o nome', dup.status === 1 && /vez: a\b/.test(dup.stderr), dup.stderr);
  const dentro = roda('dentro.html', '<script>\nfunction x(){\n  function b(){}\n}\nfunction y(){\n  function b(){}\n}\n</script>');
  confere('trava: mesmo nome dentro de duas funções diferentes passa', dentro.status === 0, dentro.stderr || dentro.stdout);
  const real = spawnSync(process.execPath, [path.join(RAIZ, 'tools', 'checar-tela.js'), path.join(RAIZ, 'web', 'index.html')], { encoding: 'utf8' });
  confere('trava: web/index.html de verdade passa (nenhum nome repetido)', real.status === 0, real.stderr || real.stdout);
  // a volta de Configurações zera a consulta: o aviso que mudou lá aparece no Início sem esperar o minuto
  const html = require('../servidor/tela').ler(path.join(RAIZ, 'web', 'index.html'));
  confere('voltar de Configurações relê os avisos', /function viewConfig\(\)\{\s*S\.avSrvEm=0;/.test(html));
}

// ---------- servidores de verdade ----------
// o api da tela pelo HTTP: {status,json}; sem resposta (conexão recusada) rejeita, como o da tela
function apiHttp(p, headers) {
  return (metodo, caminho) => pedido(p, metodo, caminho, undefined, headers).then((r) => { if (!r.s) throw new Error(r.t); return { status: r.s, json: r.j }; });
}
function pedido(p, metodo, caminho, corpo, headers) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    const b = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo));
    if (b) { h['content-type'] = 'application/json'; h['content-length'] = b.length; }
    const rq = http.request({ host: '127.0.0.1', port: p, method: metodo, path: caminho, headers: h }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { j = null; } ok({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    rq.end(b || undefined);
  });
}
async function liga(env, p, caminho, headers) {
  const proc = spawn(process.execPath, [path.join(RAIZ, 'servidor', 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_SEM_NAVEGADOR: '1' }, env) });
  procs.push(proc);
  let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
  for (let i = 0; i < 100; i++) {
    await esp(100);
    const r = await pedido(p, 'GET', caminho, undefined, headers);
    if (r.s === 200) return;
  }
  throw new Error('o servidor não ligou: ' + log.slice(-600));
}
const configDe = (p) => ({
  porta: p, chave: '123456', chaveCampo: '654321',
  certificados: { velho: { nome: 'velho', validade: diaReal(-1), arquivo: '/nao/existe.pfx', senha: '' } },
  nfe: { ligado: true, cnpj: '11222333000181', uf: 'PR', certificado: 'velho', estado: { ultimaRodada: { em: '2026-12-24T10:00:00.000Z', erro: 'Falha de teste.' } } },
});

async function testesServidor() {
  const hoje = hojeReal();
  const ontem = diaReal(-1);

  // B1) computador
  const dadosPc = temporaria('kl-avisos-pc-');
  const portaPc = proximaPorta();
  fs.writeFileSync(path.join(dadosPc, 'config.json'), JSON.stringify(configDe(portaPc)));
  await liga({ KLISTOCCH_DADOS: dadosPc }, portaPc, '/api/ping');
  const mPc = mundo({ api: apiHttp(portaPc, {}), hoje });
  let h = await abreAte(mPc, (x) => avisosNaTela(x).length === 3);
  let l = avisosNaTela(h);
  confere('computador: três avisos (backup sem pasta, certificado vencido, Receita)', iguais(l, [MSG_BK_NAO, MSG_VENCIDO('velho', brData(ontem)), MSG_RECEITA]), l.join(' | '));
  const pastaBk = temporaria('kl-avisos-bk-');
  const pr = await pedido(portaPc, 'POST', '/api/backup', { pasta: pastaBk });
  confere('computador: escolher a pasta do backup responde 200', pr.s === 200, pr.s + ' ' + pr.t);
  mPc.sb.S.avSrvEm = 0;
  h = await abreAte(mPc, (x) => avisosNaTela(x).length === 2);
  l = avisosNaTela(h);
  confere('computador: depois da pasta, o do backup sai e os outros dois ficam', iguais(l, [MSG_VENCIDO('velho', brData(ontem)), MSG_RECEITA]), l.join(' | '));

  // B2) nuvem, administrador
  const DOM = 'gestao.teste.com.br';
  const BASE = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
  const dadosNv = temporaria('kl-avisos-nv-');
  const backupNv = temporaria('kl-avisos-nvbk-');
  const portaNv = proximaPorta();
  fs.writeFileSync(path.join(dadosNv, 'config.json'), JSON.stringify(configDe(portaNv)));
  await liga({
    KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dadosNv,
    KLISTOCCH_CONFIAR_PROXY: '1', KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_ADMIN_NOME: 'Felipe Baptista',
    KLISTOCCH_BACKUP_DESTINO: 'pasta', KLISTOCCH_BACKUP_DIR: backupNv, KLISTOCCH_PORTA: String(portaNv),
  }, portaNv, '/api/saude', BASE);
  async function entra(u, s) {
    const r = await pedido(portaNv, 'POST', '/api/login', { usuario: u, senha: s }, BASE);
    if (r.s !== 200) throw new Error('não entrou ' + u + ': ' + r.t);
    return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  }
  const adm = await entra('felipe', 'senha-forte-123');
  const mNv = mundo({ api: apiHttp(portaNv, Object.assign({}, BASE, { cookie: adm })), hoje });
  h = await abreAte(mNv, (x) => avisosNaTela(x).length === 3);
  l = avisosNaTela(h);
  confere('nuvem, administrador: "primeiro backup", certificado e Receita', iguais(l, ['O sistema ainda não fez o primeiro backup.', MSG_VENCIDO('velho', brData(ontem)), MSG_RECEITA]), l.join(' | '));
  const pa = await pedido(portaNv, 'POST', '/api/backup/agora', undefined, Object.assign({}, BASE, { cookie: adm }));
  confere('nuvem: fazer o backup agora responde 200', pa.s === 200, pa.s + ' ' + pa.t);
  mNv.sb.S.avSrvEm = 0;
  h = await abreAte(mNv, (x) => avisosNaTela(x).length === 2);
  l = avisosNaTela(h);
  confere('nuvem: depois do backup, o do backup sai e os outros dois ficam', iguais(l, [MSG_VENCIDO('velho', brData(ontem)), MSG_RECEITA]), l.join(' | '));

  // B3) nuvem, Ana (escritório): sem o fiscal, nada; com o fiscal, só o certificado
  const cri = await pedido(portaNv, 'POST', '/api/usuarios', { nome: 'Ana Lima', usuario: 'ana', senha: 'ana-senha-boa-1', perfil: 'escritorio' }, Object.assign({}, BASE, { cookie: adm }));
  confere('nuvem: cria a Ana (escritório)', cri.s === 200, cri.s + ' ' + cri.t);
  const ana = await entra('ana', 'ana-senha-boa-1');
  const mAna = mundo({ api: apiHttp(portaNv, Object.assign({}, BASE, { cookie: ana })), hoje, mods: {} });
  h = await abreAte(mAna, () => mAna.sb.S.avSrv !== null);
  confere('nuvem, Ana com o fiscal desligado: nenhum aviso', avisosNaTela(h).length === 0, avisosNaTela(h).join(' | '));
  mAna.sb.mods.fiscal = true;
  h = await abreAte(mAna, (x) => avisosNaTela(x).length === 1);
  l = avisosNaTela(h);
  confere('nuvem, Ana com o fiscal ligado: só o do certificado', iguais(l, [MSG_VENCIDO('velho', brData(ontem))]), l.join(' | '));
}

(async () => {
  try {
    SCRIPT_TELA = new vm.Script(codigoDaTela());
    await testesTela();
    testeTrava();
    await testesServidor();
  } catch (e) { confere('sem erro inesperado', false, (e && e.stack) || e); }
  for (const p of procs) { try { p.kill(); } catch (e) { /* já saiu */ } }
  for (const d of temporarias) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* já sumiu */ } }
  confere('nenhum erro de script nem promessa sem tratamento', erros.length === 0, erros.join(' | '));
  console.log(falhas.length ? '\n' + falhas.length + ' conferência(s) falharam.' : '\nTodas as conferências passaram.');
  process.exit(falhas.length ? 1 : 0);
})();
