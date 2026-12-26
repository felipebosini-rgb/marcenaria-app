'use strict';
/*
 * Usuários e sessões do escritório (modo nuvem).
 *
 * Na nuvem ninguém é "este computador": quem usa o escritório entra com usuário e senha.
 *  - Senha guardada com scrypt (sal de 16 bytes, 32 bytes de saída), comparada em tempo constante. Usuário que não existe
 *    passa pela mesma conta (hash falso), para o tempo de resposta não revelar quem existe.
 *  - Sessão: 32 bytes aleatórios no cookie kl_sessao (HttpOnly, SameSite=Lax, Secure no https). No https o nome é
 *    __Host-kl_sessao (sem Domain), e o kl_sessao antigo é apagado no login e no sair. No disco fica só o sha256.
 *    Vale 30 dias desde o último uso, no máximo 90 dias. Trocar a senha derruba as outras sessões do usuário.
 *  - Força bruta: 12 senhas erradas por minuto por endereço (IPv6 conta pela faixa /64); 10 erros em 15 minutos travam o
 *    usuário por 15 minutos. Os contadores nunca são zerados de uma vez: quando passam do limite, saem os mais antigos
 *    que não estão travados (encher a tabela com nomes inventados não destrava ninguém). Os contadores ficam em disco
 *    (travas.js), então reiniciar o servidor não destrava ninguém.
 *  - O scrypt roda fora do laço do servidor (assíncrono), no máximo 2 de cada vez; fila longa responde "tente de novo".
 *  - Dois papéis (modelo do SGPC): 'admin' cuida das configurações (banco, certificado, nota fiscal, backup, usuários,
 *    importação) e 'escritorio' usa o sistema (clientes, projetos, notas, financeiro) sem mexer nas configurações.
 *    Precisa ficar sempre pelo menos um administrador. Quem já existia antes dos papéis é administrador.
 *  - Perfil (§6 e §13.6 do projeto do financeiro): diz o que cada um vê e faz no dinheiro. Prontos: 'admin' (tudo),
 *    'financeiro' e 'escritorio'; a empresa pode criar outros em cfg.perfis [{id, nome, perms}] (e mudar os dois prontos
 *    que não são de administrador). Perfil desconhecido fica sem nenhuma permissão, nunca "sem restrição". O papel segue
 *    o perfil: perfil 'admin' = papel 'admin'; qualquer outro = papel 'escritorio'. Mudar o perfil derruba as sessões.
 *  - Ajuste por usuário: o administrador dá (permsMais) ou tira (permsMenos) permissões de uma pessoa sem mexer no perfil.
 *    Vale = (perfil + mais) − menos. Guarda só a diferença: mudança futura no perfil continua chegando na pessoa, menos no
 *    que foi ajustado. Administrador não tem ajuste (sempre tudo). Ajustar não derruba a sessão: vale na próxima ação.
 *  - WhatsApp: cada pessoa pode ter um telefone (normalizado, um número por pessoa) e as áreas que aprova pela atendente
 *    (AREAS), e se é marceneiro (marceneiro: true; serviço do dia e agenda nas fases seguintes). Mudar o telefone, as
 *    áreas ou a marca de marceneiro não derruba a sessão.
 *  - O primeiro usuário vem só das variáveis KLISTOCCH_ADMIN_USUARIO/_SENHA, e só quando o arquivo de usuários nem existe.
 *    Arquivo danificado nunca vira "primeiro acesso": recupera da cópia (.bak) ou fica sem login até alguém restaurar.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gravarArquivoSeguro, lerJson, gravarJsonComCopia } = require('./arquivo');
const telefone = require('./telefone');

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DIA = 24 * 3600 * 1000;
const INATIVA = 30 * DIA, MAXIMA = 90 * DIA;
const COOKIE = 'kl_sessao';
// no https o cookie leva o prefixo __Host- (exige Secure, Path=/ e nada de Domain): outro subdomínio não planta sessão
const COOKIE_SEGURO = '__Host-kl_sessao';

// permissões (o servidor aplica: recorte de /api/all, /api/changes, /api/export e as rotas que gravam)
const PERMISSOES = ['agenda.editar', 'fin.receber', 'fin.ver', 'fin.pagar', 'fin.estornar', 'fin.aprovar', 'fin.config', 'proj.custo', 'whatsapp.atender', 'whatsapp.aprovar', 'whatsapp.config'];
const NOME_PERMISSAO = {
  'agenda.editar': 'Criar e alterar compromissos da agenda',
  'fin.receber': 'Plano de pagamento do projeto e receber parcelas',
  'fin.ver': 'Ver todo o financeiro (saldos, contas a pagar, extrato, relatórios)',
  'fin.pagar': 'Lançar e pagar contas',
  'fin.estornar': 'Estornar, cancelar e renegociar',
  'fin.aprovar': 'Aprovar pagamento acima do limite',
  'fin.config': 'Fechar e reabrir mês, contas bancárias, categorias e encargos',
  'proj.custo': 'Custo e margem do projeto (preço das notas de compra)',
  'whatsapp.atender': 'Ver e assumir as conversas do WhatsApp',
  'whatsapp.aprovar': 'Responder aos pedidos de aprovação da atendente',
  'whatsapp.config': 'Configurar o WhatsApp (número, chaves e atendente)',
};
// grupo de cada permissão, para a tela de perfis
const GRUPO_PERMISSAO = { 'agenda.editar': 'Agenda', 'fin.receber': 'Financeiro', 'fin.ver': 'Financeiro', 'fin.pagar': 'Financeiro', 'fin.estornar': 'Financeiro', 'fin.aprovar': 'Financeiro', 'fin.config': 'Financeiro', 'proj.custo': 'Projetos', 'whatsapp.atender': 'WhatsApp', 'whatsapp.aprovar': 'WhatsApp', 'whatsapp.config': 'WhatsApp' };
// áreas que um responsável aprova pelo WhatsApp (pedidos da atendente: visita, orçamento, financeiro, pós-venda)
const AREAS = ['agenda', 'orcamentos', 'financeiro', 'posvenda'];
const NOME_AREA = { agenda: 'Agenda e visitas', orcamentos: 'Orçamentos', financeiro: 'Financeiro', posvenda: 'Pós-venda' };
const PERFIS_PADRAO = {
  admin: { id: 'admin', nome: 'Administrador', perms: PERMISSOES.slice() },
  financeiro: { id: 'financeiro', nome: 'Financeiro', perms: ['agenda.editar', 'fin.receber', 'fin.ver', 'fin.pagar', 'fin.estornar', 'fin.config', 'proj.custo'] },
  escritorio: { id: 'escritorio', nome: 'Escritório', perms: ['agenda.editar', 'fin.receber'] },
};
const perfilIdOk = (id) => /^[a-z0-9_-]{2,40}$/.test(String(id || ''));
// perfis valendo: os prontos + os da empresa (cfg.perfis). O de administrador não muda.
function perfisDe(lista) {
  const r = { admin: PERFIS_PADRAO.admin, financeiro: PERFIS_PADRAO.financeiro, escritorio: PERFIS_PADRAO.escritorio };
  for (const p of Array.isArray(lista) ? lista : []) {
    if (!p || !perfilIdOk(p.id) || p.id === 'admin') continue;
    r[p.id] = { id: p.id, nome: String(p.nome || p.id).slice(0, 60), perms: (Array.isArray(p.perms) ? p.perms : []).filter((x) => PERMISSOES.includes(x)), personalizado: !PERFIS_PADRAO[p.id] };
  }
  return r;
}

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
// só espaço e tab são aparados: o trim() do JS tira também o espaço sem quebra (U+00A0), e um cookie de outro subdomínio
// com esse caractere no nome passaria como o nosso
// sem regex de propósito: a regex com "[ \t]+$" fica quadrática num cookie cheio de tabs
function apara(s) {
  let a = 0, b = s.length;
  while (a < b && (s[a] === ' ' || s[a] === '\t')) a++;
  while (b > a && (s[b - 1] === ' ' || s[b - 1] === '\t')) b--;
  return s.slice(a, b);
}
function cookies(req) {
  const o = {};
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0) o[apara(parte.slice(0, i))] = apara(parte.slice(i + 1));
  }
  return o;
}
function cabecalhoCookie(valor, seguro, maxAgeS) {
  return (seguro ? COOKIE_SEGURO : COOKIE) + '=' + valor + '; Path=/; HttpOnly; SameSite=Lax' + (seguro ? '; Secure' : '') + '; Max-Age=' + Math.max(0, Math.floor(maxAgeS));
}
// token da sessão: no https só o nome __Host-; no http só o kl_sessao. Nunca cai de um para o outro: aceitar o antigo
// no https deixaria outro subdomínio plantar uma sessão. Consequência aceita: quem estava logado entra de novo uma vez.
function tokenDe(req, seguro) { return cookies(req)[seguro ? COOKIE_SEGURO : COOKIE]; }
// Set-Cookie da sessão. No https manda também a limpeza do kl_sessao antigo (de antes do __Host-), para não sobrar outra sessão
function cabecalhosCookie(valor, seguro, maxAgeS) {
  const novo = cabecalhoCookie(valor, seguro, maxAgeS);
  return seguro ? [novo, COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0'] : novo;
}

function criar(dir, opcoes) {
  opcoes = opcoes || {};
  const avisar = opcoes.avisar || ((t) => console.error('AVISO: ' + t));
  const ARQ_U = path.join(dir, 'usuarios.json');
  const ARQ_S = path.join(dir, 'sessoes.json');
  let usuarios = {}; // usuario → { nome, papel ('admin' | 'escritorio'), perfil, hash, criadoEm, ultimoAcesso, senhaEm }
  const PAPEIS = ['admin', 'escritorio'];
  const papelDe = (reg) => (reg && reg.papel === 'escritorio' ? 'escritorio' : 'admin');
  const perfis = () => perfisDe(typeof opcoes.perfis === 'function' ? opcoes.perfis() : opcoes.perfis);
  // perfil do usuário: administrador é sempre 'admin'; escritório sem perfil (antes dos perfis) = 'escritorio'
  const perfilDe = (reg) => (papelDe(reg) === 'admin' ? 'admin' : (reg.perfil && reg.perfil !== 'admin' ? reg.perfil : 'escritorio'));
  const permsPerfil = (reg) => { const p = perfis()[perfilDe(reg)]; return p ? p.perms.slice() : []; };
  // ajuste da pessoa (só permissões que existem; administrador não tem ajuste)
  const ajusteDe = (reg) => {
    if (papelDe(reg) === 'admin') return { mais: [], menos: [] };
    const lim = (l) => (Array.isArray(l) ? PERMISSOES.filter((x) => l.includes(x)) : []);
    return { mais: lim(reg.permsMais), menos: lim(reg.permsMenos) };
  };
  // o ajuste que faz diferença hoje (dada que o perfil não tem; tirada que o perfil tem), para a tela mostrar
  const ajusteVale = (reg) => { const base = permsPerfil(reg), a = ajusteDe(reg); return { mais: a.mais.filter((x) => !base.includes(x)), menos: a.menos.filter((x) => base.includes(x)) }; };
  // permissões valendo: (perfil + mais) − menos, na ordem da lista
  const permsDe = (reg) => {
    const base = permsPerfil(reg), a = ajusteDe(reg);
    return PERMISSOES.filter((x) => (base.includes(x) || a.mais.includes(x)) && !a.menos.includes(x));
  };
  // grava o ajuste como diferença em relação ao perfil atual (o que ficou igual ao perfil sai); lista vazia some do registro
  function gravarAjuste(reg, mais, menos) {
    const base = permsPerfil(reg);
    mais = papelDe(reg) === 'admin' ? [] : PERMISSOES.filter((x) => mais.includes(x) && !base.includes(x));
    menos = papelDe(reg) === 'admin' ? [] : PERMISSOES.filter((x) => menos.includes(x) && base.includes(x));
    if (mais.length) reg.permsMais = mais; else delete reg.permsMais;
    if (menos.length) reg.permsMenos = menos; else delete reg.permsMenos;
  }
  const nomePerfil = (id) => { const p = perfis()[id]; return p ? p.nome : 'Perfil removido (sem permissões)'; };
  const admins = () => Object.values(usuarios).filter((r) => papelDe(r) === 'admin').length;
  const areasDe = (reg) => (Array.isArray(reg && reg.aprova) ? AREAS.filter((x) => reg.aprova.includes(x)) : []);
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
  // usuário de antes dos perfis ganha o perfil do papel (escritório → 'escritorio', administrador → 'admin')
  if (!problema) {
    let migrou = false;
    for (const reg of Object.values(usuarios)) if (reg && reg.perfil !== perfilDe(reg)) { reg.perfil = perfilDe(reg); migrou = true; }
    if (migrou) { try { gravarJsonComCopia(ARQ_U, { usuarios }); } catch (e) { avisar('Não consegui gravar os perfis dos usuários: ' + e.message); } }
  }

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
  // contadores em disco (travas.js) quando o servidor passa a trava; sem ela, só na memória (testes antigos)
  const travas = opcoes.travas || null;
  const porIp = travas ? travas.mapa('ip') : new Map(), porUsuario = travas ? travas.mapa('usuario') : new Map();
  // nome que não existe: conta só na memória (o que foi digitado no campo de usuário, até uma senha, não vai para o disco)
  const porDesconhecido = new Map();
  function contar(mapa, k, janela, limite, trava) {
    const agora = Date.now();
    let e = mapa.get(k);
    const estavaTravado = !!(e && e.ate > agora);
    if (!e || (agora - e.ini > janela && !(e.ate > agora))) e = { n: 0, ini: agora, ate: 0 };
    e.n += 1;
    if (e.n >= limite) e.ate = Math.max(e.ate || 0, agora + trava);
    mapa.delete(k); mapa.set(k, e); // vai para o fim (mais novo)
    podar(mapa, agora);
    // trava que acabou de ligar grava já; contagem comum grava daqui a pouco (travas.js). Nome inexistente não grava.
    if (travas && mapa !== porDesconhecido) travas.marcar(!estavaTravado && e.ate > agora);
  }
  const travado = (mapa, k) => { const e = mapa.get(k); return !!(e && e.ate > Date.now()); };

  // ---------- operações ----------
  async function login(usuario, senha, ip, agente) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    const u = nomeUsuario(usuario);
    const kip = chaveIp(ip);
    // nome que existe conta no disco (porUsuario); nome inexistente conta só na memória (porDesconhecido)
    const reg = Object.prototype.hasOwnProperty.call(usuarios, u) ? usuarios[u] : undefined;
    const mapaU = reg ? porUsuario : porDesconhecido;
    if (travado(porIp, kip)) throw new ErroAcesso('tentativas', 'Muitas tentativas deste endereço. Espere um minuto.', 429);
    if (travado(mapaU, u)) throw new ErroAcesso('tentativas', 'Muitas senhas erradas para este usuário. Espere 15 minutos.', 429);
    const ok = (await confere(String(senha || ''), reg ? reg.hash : HASH_FALSO)) && !!reg;
    // só os erros contam (um escritório inteiro entrando às 8h pelo mesmo endereço não é ataque)
    if (!ok) { contar(porIp, kip, 60000, 12, 60000); contar(mapaU, u, 15 * 60000, 10, 15 * 60000); throw new ErroAcesso('senha', 'Usuário ou senha incorretos.', 401); }
    if (porUsuario.delete(u) && travas) travas.marcar(false); // acertou: a contagem deste usuário sai do disco também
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
    const reg = usuarios[s.u];
    return { usuario: s.u, nome: reg.nome, papel: papelDe(reg), admin: papelDe(reg) === 'admin', perfil: perfilDe(reg), perfilNome: nomePerfil(perfilDe(reg)), perms: permsDe(reg), ajustado: (() => { const a = ajusteVale(reg); return a.mais.length + a.menos.length > 0; })() };
  }
  function exigeAdmin(quem) { if (!usuarios[quem] || papelDe(usuarios[quem]) !== 'admin') throw new ErroAcesso('so_admin', 'Só um administrador pode mexer nos usuários.', 403); }
  function sair(token) { if (token && sessoes[sha(token)]) { delete sessoes[sha(token)]; gravarSessoes(); } }
  function lista() {
    return Object.keys(usuarios).sort().map((u) => { const a = ajusteVale(usuarios[u]); return { usuario: u, nome: usuarios[u].nome, papel: papelDe(usuarios[u]), perfil: perfilDe(usuarios[u]), perfilNome: nomePerfil(perfilDe(usuarios[u])), perms: permsDe(usuarios[u]), permsPerfil: permsPerfil(usuarios[u]), permsMais: a.mais, permsMenos: a.menos, permsNomes: permsDe(usuarios[u]).map((x) => NOME_PERMISSAO[x] || x), criadoEm: usuarios[u].criadoEm || '', ultimoAcesso: usuarios[u].ultimoAcesso || '', telefone: usuarios[u].telefone || '', aprova: areasDe(usuarios[u]), marceneiro: !!usuarios[u].marceneiro }; });
  }
  // perfis para a tela escolher, com as permissões em português
  function listaPerfis() {
    const uso = {};
    for (const reg of Object.values(usuarios)) { const id = perfilDe(reg); uso[id] = (uso[id] || 0) + 1; }
    const lista = cfgPerfis();
    return Object.values(perfis()).map((p) => ({ id: p.id, nome: p.nome, personalizado: !!p.personalizado, pronto: !!PERFIS_PADRAO[p.id], alterado: !!PERFIS_PADRAO[p.id] && p.id !== 'admin' && lista.some((x) => x && x.id === p.id), usuarios: uso[p.id] || 0, perms: p.perms.slice(), permsNomes: p.perms.map((x) => NOME_PERMISSAO[x] || x) }));
  }
  // permissões que existem, com nome e grupo, para a tela marcar
  function listaPermissoes() { return PERMISSOES.map((id) => ({ id, nome: NOME_PERMISSAO[id], grupo: GRUPO_PERMISSAO[id] || 'Outros' })); }
  // ---------- perfis (cfg.perfis) ----------
  // a lista gravada (só os personalizados e as mudanças nos prontos Financeiro/Escritório); o Administrador nunca entra
  const cfgPerfis = () => { const l = typeof opcoes.perfis === 'function' ? opcoes.perfis() : opcoes.perfis; return Array.isArray(l) ? l : []; };
  function gravarPerfis(lista) {
    if (typeof opcoes.gravarPerfis !== 'function') throw new ErroAcesso('sem_config', 'Os perfis não podem ser gravados nesta instalação.', 503);
    opcoes.gravarPerfis(lista);
    // o ajuste de cada pessoa continua sendo só a diferença do perfil (sem ajuste "escondido" que volte depois)
    let mudou = false;
    for (const reg of Object.values(usuarios)) {
      if (!reg || (!reg.permsMais && !reg.permsMenos)) continue;
      const a = ajusteDe(reg), antes = JSON.stringify([reg.permsMais, reg.permsMenos]);
      gravarAjuste(reg, a.mais, a.menos);
      if (JSON.stringify([reg.permsMais, reg.permsMenos]) !== antes) mudou = true;
    }
    if (mudou) { try { gravarUsuarios(); } catch (e) { avisar('Não consegui gravar os ajustes de permissão dos usuários: ' + e.message); } }
  }
  function permsValidas(perms) {
    if (!Array.isArray(perms)) throw new ErroAcesso('perms', 'Permissões inválidas.', 422);
    const desconhecida = perms.find((x) => !PERMISSOES.includes(x));
    if (desconhecida !== undefined) throw new ErroAcesso('perms', 'Permissão desconhecida: ' + String(desconhecida).slice(0, 40) + '.', 422);
    return PERMISSOES.filter((x) => perms.includes(x)); // sem repetição, na ordem da lista
  }
  function nomeValido(nome, ignorarId) {
    const n = String(nome == null ? '' : nome).trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!n) throw new ErroAcesso('nome', 'Informe o nome do perfil.', 422);
    const igual = Object.values(perfis()).find((p) => p.id !== ignorarId && p.nome.toLocaleLowerCase('pt-BR') === n.toLocaleLowerCase('pt-BR'));
    if (igual) throw new ErroAcesso('existe', 'Já existe o perfil ' + igual.nome + '.', 409);
    return n;
  }
  // id a partir do nome ("Montador de obra" → montador-de-obra), sem colidir com os que existem
  function idDoNome(nome) {
    let base = String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34);
    if (base.length < 2) base = 'perfil';
    const usados = perfis();
    let id = base, n = 2;
    while (usados[id] || id === 'admin') id = base + '-' + n++;
    return id;
  }
  function criarPerfil(m, quem) {
    exigeAdmin(quem);
    m = m || {};
    const nome = nomeValido(m.nome, null);
    const perms = permsValidas(m.perms || []);
    const id = idDoNome(nome);
    gravarPerfis(cfgPerfis().filter((x) => x && x.id !== id).concat([{ id, nome, perms }]));
    return listaPerfis();
  }
  function alterarPerfil(id, m, quem) {
    exigeAdmin(quem);
    id = String(id || '');
    m = m || {};
    if (id === 'admin') throw new ErroAcesso('admin', 'O perfil Administrador tem sempre todas as permissões e não muda.', 409);
    const atual = perfis()[id];
    if (!atual) throw new ErroAcesso('nao_encontrado', 'Perfil não encontrado.', 404);
    // pronto (Financeiro, Escritório) volta ao padrão: some da lista gravada
    if (m.padrao === true) {
      if (!PERFIS_PADRAO[id]) throw new ErroAcesso('padrao', 'Só os perfis prontos voltam ao padrão.', 422);
      gravarPerfis(cfgPerfis().filter((x) => !x || x.id !== id));
      return listaPerfis();
    }
    const nome = m.nome != null ? nomeValido(m.nome, id) : atual.nome;
    const perms = m.perms != null ? permsValidas(m.perms) : atual.perms.slice();
    const L = cfgPerfis().filter((x) => x && x.id !== id).concat([{ id, nome, perms }]);
    gravarPerfis(L);
    return listaPerfis();
  }
  function excluirPerfil(id, quem) {
    exigeAdmin(quem);
    id = String(id || '');
    const atual = perfis()[id];
    if (!atual) throw new ErroAcesso('nao_encontrado', 'Perfil não encontrado.', 404);
    if (PERFIS_PADRAO[id]) throw new ErroAcesso('pronto', 'Os perfis prontos não podem ser excluídos.', 409);
    const n = Object.values(usuarios).filter((reg) => perfilDe(reg) === id).length;
    if (n) throw new ErroAcesso('em_uso', 'O perfil ' + atual.nome + ' ainda é usado por ' + n + ' usuário(s). Troque o perfil deles antes de excluir.', 409);
    gravarPerfis(cfgPerfis().filter((x) => !x || x.id !== id));
    return listaPerfis();
  }
  // {perfil} ou, de telas antigas, {papel}: devolve {papel, perfil} já conferidos
  function papelPerfil(m, atual) {
    if (m.perfil != null) {
      const id = String(m.perfil);
      if (!perfis()[id]) throw new ErroAcesso('perfil', 'Perfil inválido.', 422);
      return { papel: id === 'admin' ? 'admin' : 'escritorio', perfil: id };
    }
    if (m.papel != null) {
      if (!PAPEIS.includes(m.papel)) throw new ErroAcesso('papel', 'Papel inválido: administrador ou escritório.', 422);
      if (m.papel === 'admin') return { papel: 'admin', perfil: 'admin' };
      return { papel: 'escritorio', perfil: atual && papelDe(atual) === 'escritorio' ? perfilDe(atual) : 'escritorio' };
    }
    return null;
  }
  function adicionar(m, quem) {
    if (problema) throw new ErroAcesso('usuarios_danificados', problema, 503);
    exigeAdmin(quem);
    const u = nomeUsuario(m.usuario);
    if (!usuarioOk(u)) throw new ErroAcesso('usuario', 'Usuário: de 3 a 60 letras minúsculas, números, ponto, @ ou traço.', 422);
    if (usuarios[u]) throw new ErroAcesso('existe', 'Já existe o usuário ' + u + '.', 409);
    const e = senhaOk(m.senha);
    if (e) throw new ErroAcesso('senha_fraca', e, 422);
    const pp = papelPerfil(m, null) || { papel: 'escritorio', perfil: 'escritorio' };
    usuarios[u] = { nome: String(m.nome || u).trim().slice(0, 60) || u, papel: pp.papel, perfil: pp.perfil, hash: hashSenha(m.senha), criadoEm: new Date().toISOString(), senhaEm: new Date().toISOString() };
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
    m = m && typeof m === 'object' && !Array.isArray(m) ? m : {};
    u = nomeUsuario(u);
    const reg = usuarios[u];
    if (!reg) throw new ErroAcesso('nao_encontrado', 'Usuário não encontrado.', 404);
    const pp = papelPerfil(m, reg);
    if (pp && papelDe(reg) === 'admin' && pp.papel !== 'admin' && admins() <= 1) throw new ErroAcesso('ultimo', 'Precisa ficar pelo menos um administrador.', 409);
    if (m.senha != null && m.senha !== '') { const e = senhaOk(m.senha); if (e) throw new ErroAcesso('senha_fraca', e, 422); }
    if (m.nome != null && !String(m.nome).trim()) throw new ErroAcesso('nome', 'Informe o nome.', 422);
    // telefone do WhatsApp ('' tira) e áreas que a pessoa aprova
    let tel = null;
    if (m.telefone != null) {
      tel = String(m.telefone).trim() === '' ? '' : telefone.normalizar(m.telefone);
      if (tel === '' && String(m.telefone).trim() !== '') throw new ErroAcesso('telefone', 'Telefone inválido. Use o DDD e o número, por exemplo (41) 99876-5432.', 422);
      const dono = tel ? Object.keys(usuarios).find((x) => x !== u && telefone.mesmo(usuarios[x].telefone, tel)) : null;
      if (dono) throw new ErroAcesso('telefone_em_uso', 'Este telefone já é de ' + (usuarios[dono].nome || dono) + '. Cada pessoa precisa de um número próprio.', 409);
    }
    if (m.aprova != null && (!Array.isArray(m.aprova) || m.aprova.some((x) => !AREAS.includes(x)))) throw new ErroAcesso('aprova', 'Área de aprovação inválida.', 422);
    // permissões da pessoa: lista final ({perms: [...]}) ou null (volta ao perfil); administrador não tem ajuste
    const ajustar = Object.prototype.hasOwnProperty.call(m, 'perms');
    const permsFinal = ajustar && m.perms !== null ? permsValidas(m.perms) : null;
    if (ajustar && permsFinal && (pp ? pp.papel === 'admin' : papelDe(reg) === 'admin')) throw new ErroAcesso('admin', 'O administrador tem sempre todas as permissões. Para ajustar, troque antes o perfil dele.', 409);
    // tudo conferido: aplica
    if (m.nome != null) reg.nome = String(m.nome).trim().slice(0, 60);
    if (tel !== null) { if (tel) reg.telefone = tel; else delete reg.telefone; }
    if (m.aprova != null) { const a = AREAS.filter((x) => m.aprova.includes(x)); if (a.length) reg.aprova = a; else delete reg.aprova; }
    if (m.marceneiro != null) { if (m.marceneiro === true) reg.marceneiro = true; else delete reg.marceneiro; }
    // mudou o perfil (ou o papel): as sessões dele caem e ele entra de novo com as permissões novas
    const mudouPerfil = !!pp && (pp.perfil !== perfilDe(reg) || pp.papel !== papelDe(reg));
    // ajuste atual em permissões finais, para recalcular a diferença depois da troca de perfil
    const antes = ajusteDe(reg);
    if (pp) { reg.papel = pp.papel; reg.perfil = pp.perfil; }
    if (ajustar && permsFinal) {
      // a lista final vira diferença em relação ao perfil (novo, se mudou junto)
      const base = permsPerfil(reg);
      gravarAjuste(reg, permsFinal.filter((x) => !base.includes(x)), base.filter((x) => !permsFinal.includes(x)));
    } else if (ajustar) gravarAjuste(reg, [], []);
    // trocou só o perfil: ficam os ajustes que ainda fazem diferença no perfil novo (os iguais ao perfil somem)
    else if (pp) gravarAjuste(reg, antes.mais, antes.menos);
    let derrubou = false;
    if (m.senha != null && m.senha !== '') {
      reg.hash = hashSenha(m.senha); reg.senhaEm = new Date().toISOString();
      for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k];
      derrubou = true;
      // redefinir a senha destrava o usuário (as senhas erradas de antes não valem mais para a nova)
      if (porUsuario.delete(u) && travas) travas.marcar(false);
    }
    if (mudouPerfil) { for (const [k, s] of Object.entries(sessoes)) if (s.u === u) delete sessoes[k]; derrubou = true; }
    gravarUsuarios(); if (derrubou) gravarSessoes();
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
  // quem da equipe usa este número (WhatsApp): usuário, nome, permissões e áreas que aprova; null se ninguém
  function porTelefone(numero) {
    const u = Object.keys(usuarios).find((x) => telefone.mesmo(usuarios[x].telefone, numero));
    if (!u) return null;
    const reg = usuarios[u];
    return { usuario: u, nome: reg.nome, admin: papelDe(reg) === 'admin', perms: permsDe(reg), aprova: areasDe(reg), marceneiro: !!reg.marceneiro, telefone: reg.telefone };
  }
  function encerrar() { clearInterval(tmrLimpa); if (tmrS) gravarSessoes(); }

  return {
    login, sessao, sair, lista, listaPerfis, listaPermissoes, criarPerfil, alterarPerfil, excluirPerfil, adicionar, remover, alterar, trocarSenha, encerrar, porTelefone,
    problema: () => problema, temUsuarios: () => Object.keys(usuarios).length > 0,
  };
}

module.exports = { criar, cookies, cabecalhoCookie, cabecalhosCookie, tokenDe, COOKIE, COOKIE_SEGURO, ErroAcesso, hashSenha, confere, senhaOk, chaveIp, podar, PERMISSOES, NOME_PERMISSAO, GRUPO_PERMISSAO, PERFIS_PADRAO, perfisDe, AREAS, NOME_AREA };
