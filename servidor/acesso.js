'use strict';
/*
 * Usuários e sessões do escritório (modo nuvem).
 *
 * Na nuvem ninguém é "este computador": quem usa o escritório entra com usuário e senha.
 *  - Senha guardada com scrypt (sal de 16 bytes, 32 bytes de saída), comparada em tempo constante. Usuário que não existe
 *    passa pela mesma conta (hash falso), para o tempo de resposta não revelar quem existe.
 *  - Sessão: 32 bytes aleatórios no cookie kl_sessao (HttpOnly, SameSite=Lax, Secure no https). No disco fica só o sha256.
 *    Vale 30 dias desde o último uso, no máximo 90 dias. Trocar a senha derruba as outras sessões do usuário.
 *  - Força bruta: 12 senhas erradas por minuto por endereço (IPv6 conta pela faixa /64); 10 erros em 15 minutos travam o
 *    usuário por 15 minutos. Os contadores nunca são zerados de uma vez: quando passam do limite, saem os mais antigos
 *    que não estão travados (encher a tabela com nomes inventados não destrava ninguém).
 *  - O scrypt roda fora do laço do servidor (assíncrono), no máximo 2 de cada vez; fila longa responde "tente de novo".
 *  - Dois papéis (modelo do SGPC): 'admin' cuida das configurações (banco, certificado, nota fiscal, backup, usuários,
 *    importação) e 'escritorio' usa o sistema (clientes, projetos, notas, financeiro) sem mexer nas configurações.
 *    Precisa ficar sempre pelo menos um administrador. Quem já existia antes dos papéis é administrador.
 *  - O primeiro usuário vem só das variáveis KLISTOCCH_ADMIN_USUARIO/_SENHA, e só quando o arquivo de usuários nem existe.
 *    Arquivo danificado nunca vira "primeiro acesso": recupera da cópia (.bak) ou fica sem login até alguém restaurar.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gravarArquivoSeguro, lerJson, gravarJsonComCopia } = require('./arquivo');

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DIA = 24 * 3600 * 1000;
const INATIVA = 30 * DIA, MAXIMA = 90 * DIA;
const COOKIE = 'kl_sessao';

class ErroAcesso extends Error {
  constructor(codigo, mensagem, status) { super(mensagem); this.codigo = codigo; this.status = status || 400; }
}

function hashSenha(senha) {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(senha), sal, 32, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, sal.toString('base64'), h.toString('base64')].join('$');
}
// scrypt assíncrono (não trava o servidor), no máximo 2 ao mesmo tempo
let rodando = 0;
const fila = [];
function scryptFila(senha, sal, n, op) {
  return new Promise((ok, falha) => {
    const vai = () => {
      rodando++;
      crypto.scrypt(senha, sal, n, op, (e, h) => {
        rodando--;
        if (fila.length) fila.shift()();
        if (e) falha(e); else ok(h);
      });
    };
    if (rodando < 2) vai();
    else if (fila.length >= 20) falha(new ErroAcesso('ocupado', 'Muitas entradas ao mesmo tempo. Tente de novo em alguns segundos.', 503));
    else fila.push(vai);
  });
}
async function confere(senha, guardado) {
  const p = String(guardado || '').split('$');
  if (p.length !== 6 || p[0] !== 'scrypt') return false;
  const esperado = Buffer.from(p[5], 'base64');
  const h = await scryptFila(String(senha), Buffer.from(p[4], 'base64'), esperado.length, { N: Number(p[1]), r: Number(p[2]), p: Number(p[3]), maxmem: SCRYPT.maxmem });
  return h.length === esperado.length && crypto.timingSafeEqual(h, esperado);
}
// contadores de tentativas: sai primeiro quem não está travado e é mais antigo; nunca zera tudo
function podar(mapa, agora) {
  if (mapa.size <= 5000) return;
  for (const [k, e] of mapa) { if (!(e.ate > agora)) mapa.delete(k); if (mapa.size <= 4000) return; }
  // sobraram só travados: ficam até 20 mil (os mais novos)
  for (const k of mapa.keys()) { if (mapa.size <= 20000) return; mapa.delete(k); }
}
// endereço para os contadores: IPv6 conta pela faixa /64 (um aparelho troca de endereço dentro dela à vontade)
function chaveIp(ip) {
  const a = String(ip || '').replace(/^::ffff:/, '');
  if (!a.includes(':')) return a;
  const partes = a.split('::');
  const esq = partes[0] ? partes[0].split(':') : [], dir = partes[1] ? partes[1].split(':') : [];
  const cheio = partes.length > 1 ? esq.concat(Array(Math.max(0, 8 - esq.length - dir.length)).fill('0'), dir) : esq;
  return cheio.slice(0, 4).map((x) => x.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
const HASH_FALSO = hashSenha(crypto.randomBytes(16).toString('hex'));
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

const nomeUsuario = (u) => String(u || '').trim().toLowerCase();
const usuarioOk = (u) => /^[a-z0-9._@-]{3,60}$/.test(u);
function senhaOk(s) {
  s = String(s || '');
  if (s.length < 10) return 'A senha precisa de pelo menos 10 caracteres.';
  if (s.length > 200) return 'Senha longa demais.';
  if (/^(.)\1+$/.test(s) || /^(0123456789|1234567890|senha12345|klistocch)/i.test(s)) return 'Escolha uma senha menos óbvia.';
  return '';
}

// cookies do pedido → objeto
function cookies(req) {
  const o = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) o[parte.slice(0, i).trim()] = parte.slice(i + 1).trim();
  }
  return o;
}
function cabecalhoCookie(valor, seguro, maxAgeS) {
  return COOKIE + '=' + valor + '; Path=/; HttpOnly; SameSite=Lax' + (seguro ? '; Secure' : '') + '; Max-Age=' + Math.max(0, Math.floor(maxAgeS));
}

function criar(dir, opcoes) {
  opcoes = opcoes || {};
  const avisar = opcoes.avisar || ((t) => console.error('AVISO: ' + t));
  const ARQ_U = path.join(dir, 'usuarios.json');
  const ARQ_S = path.join(dir, 'sessoes.json');
  let usuarios = {}; // usuario → { nome, papel ('admin' | 'escritorio'), hash, criadoEm, ultimoAcesso, senhaEm }
  const PAPEIS = ['admin', 'escritorio'];
  const papelDe = (reg) => (reg && reg.papel === 'escritorio' ? 'escritorio' : 'admin');
  const admins = () => Object.values(usuarios).filter((r) => papelDe(r) === 'admin').length;
  let sessoes = {};  // sha256(token) → { u, c, v, ip, ag }
  let problema = '';

  // ---------- carga ----------
  if (fs.existsSync(ARQ_U)) {
    try { usuarios = lerJson(ARQ_U).usuarios || {}; }
    catch (e) {
      const ruim = ARQ_U + '.danificado-' + Date.now();
      try { fs.copyFileSync(ARQ_U, ruim); } catch (e2) { /* segue */ }
      try { usuarios = lerJson(ARQ_U + '.bak').usuarios || {}; gravarJsonComCopia(ARQ_U, { usuarios }); avisar('O arquivo de usuários estava danificado e foi recuperado da última cópia. O danificado ficou em ' + ruim + '.'); }
      catch (e3) { usuarios = {}; problema = 'O arquivo de usuários (usuarios.json) está danificado e não há cópia. Restaure um backup dele na pasta dos dados. O danificado ficou em ' + ruim + '.'; avisar(problema); }
    }
  } else if (opcoes.adminUsuario || opcoes.adminSenha) {
    const u = nomeUsuario(opcoes.adminUsuario), erroSenha = senhaOk(opcoes.adminSenha);
    if (!usuarioOk(u)) avisar('KLISTOCCH_ADMIN_USUARIO inválido (use de 3 a 60 letras minúsculas, números, ponto, @ ou traço). Nenhum usuário criado.');
    else if (erroSenha) avisar('KLISTOCCH_ADMIN_SENHA: ' + erroSenha + ' Nenhum usuário criado.');
    else {
      usuarios[u] = { nome: String(opcoes.adminNome || u).slice(0, 60), papel: 'admin', hash: hashSenha(opcoes.adminSenha), criadoEm: new Date().toISOString(), senhaEm: new Date().toISOString() };
      gravarJsonComCopia(ARQ_U, { usuarios });
      console.log('Primeiro usuário do escritório criado: ' + u + '. Troque a senha no primeiro acesso e apague KLISTOCCH_ADMIN_SENHA do .env.');
    }
  }
  try { sessoes = fs.existsSync(ARQ_S) ? (lerJson(ARQ_S).sessoes || {}) : {}; } catch (e) { sessoes = {}; } // sessões perdidas: só pedem login de novo

  function gravarUsuarios() { gravarJsonComCopia(ARQ_U, { usuarios }); }
  let tmrS = null;
  function gravarSessoes() { clearTimeout(tmrS); tmrS = null; try { gravarArquivoSeguro(ARQ_S, JSON.stringify({ sessoes })); } catch (e) { console.error('Erro ao gravar as sessões:', e.message); } }
  function agendarSessoes() { if (!tmrS) tmrS = setTimeout(gravarSessoes, 2000); }
  function limpar() {
    const agora = Date.now();
    let mudou = false;
    for (const [k, s] of Object.entries(sessoes)) if (!usuarios[s.u] || agora - s.v > INATIVA || agora - s.c > MAXIMA) { delete sessoes[k]; mudou = true; }
    if (mudou) agendarSessoes();
  }
  limpar();
  const tmrLimpa = setInterval(limpar, 3600 * 1000); tmrLimpa.unref();

  // ---------- força bruta ----------
  const porIp = new Map(), porUsuario = new Map();
  function contar(mapa, k, janela, limite, trava) {
    const agora = Date.now();
    let e = mapa.get(k);
    if (!e || (agora - e.ini > janela && !(e.ate > agora))) e = { n: 0, ini: agora, ate: 0 };
    e.n += 1;
    if (e.n >= limite) e.ate = Math.max(e.ate || 0, agora + trava);
    mapa.delete(k); mapa.set(k, e); // vai para o fim (mais novo)
    podar(mapa, agora);
  }
  const travado = (mapa, k) => { const e = mapa.get(k); return !!(e && e.ate > Date.now()); };

  // ---------- operações ----------
  async function login(usuario, senha, ip, agente) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    const u = nomeUsuario(usuario);
    const kip = chaveIp(ip);
    if (travado(porIp, kip)) throw new ErroAcesso('tentativas', 'Muitas tentativas deste endereço. Espere um minuto.', 429);
    if (travado(porUsuario, u)) throw new ErroAcesso('tentativas', 'Muitas senhas erradas para este usuário. Espere 15 minutos.', 429);
    const reg = usuarios[u];
    const ok = (await confere(String(senha || ''), reg ? reg.hash : HASH_FALSO)) && !!reg;
    // só os erros contam (um escritório inteiro entrando às 8h pelo mesmo endereço não é ataque)
    if (!ok) { contar(porIp, kip, 60000, 12, 60000); contar(porUsuario, u, 15 * 60000, 10, 15 * 60000); throw new ErroAcesso('senha', 'Usuário ou senha incorretos.', 401); }
    porUsuario.delete(u);
    const token = crypto.randomBytes(32).toString('base64url');
    const agora = Date.now();
    sessoes[sha(token)] = { u, c: agora, v: agora, ip: String(ip || '').slice(0, 64), ag: String(agente || '').slice(0, 160) };
    reg.ultimoAcesso = new Date().toISOString();
    gravarUsuarios();
    gravarSessoes();
    return { token, usuario: u, nome: reg.nome, maxAgeS: INATIVA / 1000 };
  }
  function sessao(token) {
    if (!token || problema) return null;
    const k = sha(token), s = sessoes[k];
    if (!s) return null;
    const agora = Date.now();
    if (!usuarios[s.u] || agora - s.v > INATIVA || agora - s.c > MAXIMA) { delete sessoes[k]; agendarSessoes(); return null; }
    if (agora - s.v > 10 * 60000) { s.v = agora; agendarSessoes(); }
    return { usuario: s.u, nome: usuarios[s.u].nome, papel: papelDe(usuarios[s.u]), admin: papelDe(usuarios[s.u]) === 'admin' };
  }
  function exigeAdmin(quem) { if (!usuarios[quem] || papelDe(usuarios[quem]) !== 'admin') throw new ErroAcesso('so_admin', 'Só um administrador pode mexer nos usuários.', 403); }
  function sair(token) { if (token && sessoes[sha(token)]) { delete sessoes[sha(token)]; gravarSessoes(); } }
  function lista() {
    return Object.keys(usuarios).sort().map((u) => ({ usuario: u, nome: usuarios[u].nome, papel: papelDe(usuarios[u]), criadoEm: usuarios[u].criadoEm || '', ultimoAcesso: usuarios[u].ultimoAcesso || '' }));
  }
  function adicionar(m, quem) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    exigeAdmin(quem);
    const u = nomeUsuario(m.usuario);
    if (!usuarioOk(u)) throw new ErroAcesso('usuario', 'Usuário: de 3 a 60 letras minúsculas, números, ponto, @ ou traço.', 422);
    if (usuarios[u]) throw new ErroAcesso('existe', 'Já existe o usuário ' + u + '.', 409);
    const e = senhaOk(m.senha);
    if (e) throw new ErroAcesso('senha_fraca', e, 422);
    if (m.papel != null && !PAPEIS.includes(m.papel)) throw new ErroAcesso('papel', 'Papel inválido: administrador ou escritório.', 422);
    usuarios[u] = { nome: String(m.nome || u).trim().slice(0, 60) || u, papel: m.papel === 'admin' ? 'admin' : 'escritorio', hash: hashSenha(m.senha), criadoEm: new Date().toISOString(), senhaEm: new Date().toISOString() };
    gravarUsuarios();
    return lista();
  }
  function remover(u, quem) {
    exigeAdmin(quem);
    u = nomeUsuario(u);
    if (!usuarios[u]) throw new ErroAcesso('nao_encontrado', 'Usuário não encontrado.', 404);
    if (u === quem) throw new ErroAcesso('proprio', 'Você não pode remover o próprio usuário.', 409);
    if (papelDe(usuarios[u]) === 'admin' && admins() <= 1) throw new ErroAcesso('ultimo', 'Precisa ficar pelo menos um administrador.', 409);
    delete usuarios[u];
    for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k];
    gravarUsuarios(); gravarSessoes();
    return lista();
  }
  // administrador altera outro usuário: nome, papel e/ou redefine a senha (derruba as sessões dele)
  function alterar(u, m, quem) {
    exigeAdmin(quem);
    u = nomeUsuario(u);
    const reg = usuarios[u];
    if (!reg) throw new ErroAcesso('nao_encontrado', 'Usuário não encontrado.', 404);
    if (m.papel != null) {
      if (!PAPEIS.includes(m.papel)) throw new ErroAcesso('papel', 'Papel inválido: administrador ou escritório.', 422);
      if (papelDe(reg) === 'admin' && m.papel !== 'admin' && admins() <= 1) throw new ErroAcesso('ultimo', 'Precisa ficar pelo menos um administrador.', 409);
    }
    if (m.senha != null && m.senha !== '') { const e = senhaOk(m.senha); if (e) throw new ErroAcesso('senha_fraca', e, 422); }
    if (m.nome != null && !String(m.nome).trim()) throw new ErroAcesso('nome', 'Informe o nome.', 422);
    // tudo conferido: aplica
    if (m.nome != null) reg.nome = String(m.nome).trim().slice(0, 60);
    if (m.papel != null) reg.papel = m.papel;
    let derrubou = false;
    if (m.senha != null && m.senha !== '') {
      reg.hash = hashSenha(m.senha); reg.senhaEm = new Date().toISOString();
      for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k];
      derrubou = true;
    }
    if (m.papel != null && m.papel !== 'admin') for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k]; // deixa de ser admin: entra de novo com o papel novo
    gravarUsuarios(); if (derrubou || m.papel != null) gravarSessoes();
    return lista();
  }
  // troca a própria senha: confere a atual e derruba as outras sessões
  async function trocarSenha(u, atual, nova, tokenAtual) {
    const reg = usuarios[u];
    if (!reg || !(await confere(String(atual || ''), reg.hash))) throw new ErroAcesso('senha', 'A senha atual não confere.', 401);
    const e = senhaOk(nova);
    if (e) throw new ErroAcesso('senha_fraca', e, 422);
    reg.hash = hashSenha(nova); reg.senhaEm = new Date().toISOString();
    const manter = tokenAtual ? sha(tokenAtual) : '';
    for (const [k, s] of Object.entries(sessoes)) if (s.u === u && k !== manter) delete sessoes[k];
    gravarUsuarios(); gravarSessoes();
    return { ok: true };
  }
  function encerrar() { clearInterval(tmrLimpa); if (tmrS) gravarSessoes(); }

  return {
    login, sessao, sair, lista, adicionar, remover, alterar, trocarSenha, encerrar,
    problema: () => problema, temUsuarios: () => Object.keys(usuarios).length > 0,
  };
}

module.exports = { criar, cookies, cabecalhoCookie, COOKIE, ErroAcesso, hashSenha, confere, senhaOk, chaveIp, podar };
