'use strict';
/*
 * Usuários e sessões do escritório (modo nuvem).
 *
 * Na nuvem ninguém é "este computador": quem usa o escritório entra com usuário e senha.
 *  - Senha guardada com scrypt (sal de 16 bytes, 32 bytes de saída), comparada em tempo constante. Usuário que não existe
 *    passa pela mesma conta (hash falso), para o tempo de resposta não revelar quem existe.
 *  - Sessão: 32 bytes aleatórios no cookie kl_sessao (HttpOnly, SameSite=Lax, Secure no https). No disco fica só o sha256.
 *    Vale 30 dias desde o último uso, no máximo 90 dias. Trocar a senha derruba as outras sessões do usuário.
 *  - Força bruta: 12 tentativas por minuto por endereço; 10 erros em 15 minutos travam o usuário por 15 minutos.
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
function confere(senha, guardado) {
  const p = String(guardado || '').split('$');
  if (p.length !== 6 || p[0] !== 'scrypt') return false;
  const esperado = Buffer.from(p[5], 'base64');
  const h = crypto.scryptSync(String(senha), Buffer.from(p[4], 'base64'), esperado.length, { N: Number(p[1]), r: Number(p[2]), p: Number(p[3]), maxmem: SCRYPT.maxmem });
  return h.length === esperado.length && crypto.timingSafeEqual(h, esperado);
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
  let usuarios = {}; // usuario → { nome, hash, criadoEm, ultimoAcesso, senhaEm }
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
      usuarios[u] = { nome: String(opcoes.adminNome || u).slice(0, 60), hash: hashSenha(opcoes.adminSenha), criadoEm: new Date().toISOString(), senhaEm: new Date().toISOString() };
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
    if (!e || agora - e.ini > janela) e = { n: 0, ini: agora, ate: 0 };
    e.n += 1;
    if (e.n >= limite) e.ate = agora + trava;
    mapa.set(k, e);
    if (mapa.size > 5000) mapa.clear();
  }
  const travado = (mapa, k) => { const e = mapa.get(k); return !!(e && e.ate > Date.now()); };

  // ---------- operações ----------
  function login(usuario, senha, ip, agente) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    const u = nomeUsuario(usuario);
    if (travado(porIp, ip)) throw new ErroAcesso('tentativas', 'Muitas tentativas deste endereço. Espere um minuto.', 429);
    contar(porIp, ip, 60000, 12, 60000);
    if (travado(porUsuario, u)) throw new ErroAcesso('tentativas', 'Muitas senhas erradas para este usuário. Espere 15 minutos.', 429);
    const reg = usuarios[u];
    const ok = confere(String(senha || ''), reg ? reg.hash : HASH_FALSO) && !!reg;
    if (!ok) { contar(porUsuario, u, 15 * 60000, 10, 15 * 60000); throw new ErroAcesso('senha', 'Usuário ou senha incorretos.', 401); }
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
    return { usuario: s.u, nome: usuarios[s.u].nome };
  }
  function sair(token) { if (token && sessoes[sha(token)]) { delete sessoes[sha(token)]; gravarSessoes(); } }
  function lista() {
    return Object.keys(usuarios).sort().map((u) => ({ usuario: u, nome: usuarios[u].nome, criadoEm: usuarios[u].criadoEm || '', ultimoAcesso: usuarios[u].ultimoAcesso || '' }));
  }
  function adicionar(m) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    const u = nomeUsuario(m.usuario);
    if (!usuarioOk(u)) throw new ErroAcesso('usuario', 'Usuário: de 3 a 60 letras minúsculas, números, ponto, @ ou traço.', 422);
    if (usuarios[u]) throw new ErroAcesso('existe', 'Já existe o usuário ' + u + '.', 409);
    const e = senhaOk(m.senha);
    if (e) throw new ErroAcesso('senha_fraca', e, 422);
    usuarios[u] = { nome: String(m.nome || u).trim().slice(0, 60) || u, hash: hashSenha(m.senha), criadoEm: new Date().toISOString(), senhaEm: new Date().toISOString() };
    gravarUsuarios();
    return lista();
  }
  function remover(u, quem) {
    u = nomeUsuario(u);
    if (!usuarios[u]) throw new ErroAcesso('nao_encontrado', 'Usuário não encontrado.', 404);
    if (u === quem) throw new ErroAcesso('proprio', 'Você não pode remover o próprio usuário.', 409);
    if (Object.keys(usuarios).length <= 1) throw new ErroAcesso('ultimo', 'Precisa ficar pelo menos um usuário.', 409);
    delete usuarios[u];
    for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k];
    gravarUsuarios(); gravarSessoes();
    return lista();
  }
  // troca a própria senha: confere a atual e derruba as outras sessões
  function trocarSenha(u, atual, nova, tokenAtual) {
    const reg = usuarios[u];
    if (!reg || !confere(String(atual || ''), reg.hash)) throw new ErroAcesso('senha', 'A senha atual não confere.', 401);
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
    login, sessao, sair, lista, adicionar, remover, trocarSenha, encerrar,
    problema: () => problema, temUsuarios: () => Object.keys(usuarios).length > 0,
  };
}

module.exports = { criar, cookies, cabecalhoCookie, COOKIE, ErroAcesso, hashSenha, confere, senhaOk };
