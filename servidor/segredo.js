'use strict';
/*
 * Senhas e chaves guardadas no config.json.
 * No Windows ficam cifradas com a proteção de dados do próprio Windows (DPAPI, usuário atual):
 * só a conta do Windows que liga o servidor consegue abrir. Copiar o config.json para outro
 * computador não revela as senhas.
 * Na nuvem (ou com KLISTOCCH_CHAVE_MESTRA definida) ficam cifradas com AES-256-GCM, chave derivada da chave
 * mestra da implantação (HMAC, uma chave por finalidade): o config.json e os backups sozinhos não revelam nada.
 * O aes2 (atual) fica preso ao campo do config.json onde foi gravado ('asaas/apiKey'): copiado para outro campo, não abre.
 * O aes1 (versão anterior, sem o campo) continua abrindo e é convertido para aes2 ao ligar (converterAntigos).
 * Sem Windows e sem chave mestra (testes) ficam como estão.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const amb = require('./ambiente');

const PREFIXO = 'dpapi:';
const PREFIXO_AES = 'aes1:';
const PREFIXO_AES2 = 'aes2:';
const cache = new Map();
// o cache é por campo e valor: um aes2 aberto no campo certo não pode abrir pelo cache em outro campo
function chaveCache(campo, v) { return String(campo) + '\n' + v; }
// chave de uma finalidade ('segredos', 'backup'…) derivada da chave mestra; null sem chave mestra
function chaveDe(finalidade) {
  return amb.CHAVE_MESTRA ? crypto.createHmac('sha256', amb.CHAVE_MESTRA).update('klistocch|' + finalidade).digest() : null;
}
const CHAVE = chaveDe('segredos');
// dado: o campo do config.json (entra como dado associado do GCM). Sem ele, é o formato da versão anterior (aes1).
function cifrarAes(texto, chave, dado) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  if (dado !== undefined) c.setAAD(Buffer.from('klistocch|segredo|' + dado, 'utf8'));
  const ct = Buffer.concat([c.update(Buffer.from(texto, 'utf8')), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function abrirAes(b64, chave, dado) {
  const b = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12));
  if (dado !== undefined) d.setAAD(Buffer.from('klistocch|segredo|' + dado, 'utf8'));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

function powershell(script, entrada) {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    input: entrada,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20000,
  });
  if (r.status !== 0 || r.error) throw new Error('DPAPI: ' + ((r.stderr || '').trim() || (r.error && r.error.message) || 'falhou'));
  return String(r.stdout || '').trim();
}

const SCRIPT = (metodo) => [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Security',
  '$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
  "$o=[System.Security.Cryptography.ProtectedData]::" + metodo + "($b,$null,'CurrentUser')",
  '[Console]::Out.Write([Convert]::ToBase64String($o))',
].join(';');

function disponivel() {
  return !!CHAVE || process.platform === 'win32';
}

function protegido(v) {
  return typeof v === 'string' && (v.startsWith(PREFIXO) || v.startsWith(PREFIXO_AES) || v.startsWith(PREFIXO_AES2));
}

// texto → valor para gravar no config.json. campo = caminho da senha ('asaas/apiKey'); com a chave mestra é obrigatório
function proteger(texto, campo) {
  const t = String(texto || '');
  if (!t) return '';
  if (CHAVE && !campoConhecido(campo)) throw new Error('segredo: campo desconhecido ' + JSON.stringify(String(campo)) + ' (use um dos caminhos de caminhos() em servidor/segredo.js)');
  if (!disponivel() || protegido(t)) return t;
  if (CHAVE) { const v = PREFIXO_AES2 + cifrarAes(t, CHAVE, campo); cache.set(chaveCache(campo, v), t); return v; }
  const b64 = Buffer.from(t, 'utf8').toString('base64');
  const v = PREFIXO + powershell(SCRIPT('Protect'), b64);
  cache.set(chaveCache(campo, v), t);
  return v;
}

// aes2 → texto, sem cache e sem aviso; null se não abre (outro campo, outra chave ou texto adulterado)
function abrirAes2(v, campo) {
  try { return abrirAes(v.slice(PREFIXO_AES2.length), CHAVE, campo); } catch (e) { return null; }
}
// aes1 → texto, sem cache e sem aviso; null se não abre. Aes1 que embrulha um aes2 (a versão antiga cifrou de novo
// o que não reconhecia) devolve o texto de dentro, se abrir no campo.
function abrirAes1(v, campo) {
  try {
    const t = abrirAes(v.slice(PREFIXO_AES.length), CHAVE);
    if (!t.startsWith(PREFIXO_AES2)) return t;
    return abrirAes(t.slice(PREFIXO_AES2.length), CHAVE, campo);
  } catch (e) { return null; }
}

// valor do config.json → texto. campo = caminho da senha. Se não conseguir abrir, devolve '' (o banco avisa "credenciais não configuradas").
function abrir(v, campo) {
  if (!protegido(v)) return v == null ? '' : String(v);
  const k = chaveCache(campo, v);
  if (cache.has(k)) return cache.get(k);
  if (v.startsWith(PREFIXO_AES2) || v.startsWith(PREFIXO_AES)) {
    const t = v.startsWith(PREFIXO_AES2) ? abrirAes2(v, campo) : abrirAes1(v, campo);
    if (t === null) { console.error('Não consegui abrir uma senha guardada (a chave mestra mudou, ou a senha foi copiada de outro campo?). Cadastre de novo em Configurações.'); return ''; }
    cache.set(k, t); return t;
  }
  if (process.platform !== 'win32') { console.error('Senha cifrada pelo Windows (DPAPI) não abre fora daquele computador. Cadastre de novo em Configurações.'); return ''; }
  try {
    const t = Buffer.from(powershell(SCRIPT('Unprotect'), v.slice(PREFIXO.length)), 'base64').toString('utf8');
    cache.set(k, t);
    return t;
  } catch (e) {
    console.error('Não consegui abrir uma senha guardada (outra conta do Windows?):', e.message);
    return '';
  }
}

// caminhos das senhas dentro do config.json
function caminhos(cfg) {
  const r = [['asaas', 'apiKey'], ['asaas', 'webhookToken'], ['sicredi', 'apiKey'], ['sicredi', 'codigoAcesso']];
  for (const id of Object.keys(cfg.certificados || {})) r.push(['certificados', id, 'senha']);
  r.push(['fiscal', 'responsavelTecnico', 'csrtCodigo']);
  // credenciais do provedor de emissão (Focus NFe, Nuvem Fiscal)
  r.push(['fiscal', 'api', 'focus', 'tokenHomologacao'], ['fiscal', 'api', 'focus', 'tokenProducao'], ['fiscal', 'api', 'nuvemfiscal', 'clientSecret']);
  // segredo do aviso (webhook) da Focus NFe
  r.push(['fiscal', 'api', 'focus', 'webhookSegredo']);
  // WhatsApp oficial (Meta): token de acesso e segredo do app (confere a assinatura dos avisos)
  r.push(['whatsapp', 'token'], ['whatsapp', 'segredoApp']);
  return r;
}
const CAMPO_CERTIFICADO = /^certificados\/[^/]+\/senha$/;
// campo conhecido = um dos caminhos() fixos ou a senha de um certificado
function campoConhecido(campo) {
  if (typeof campo !== 'string') return false;
  if (CAMPO_CERTIFICADO.test(campo)) return true;
  return caminhos({}).some((cam) => cam.join('/') === campo);
}
function ler(o, cam) { for (const k of cam) { if (o == null) return undefined; o = o[k]; } return o; }
function escrever(o, cam, v) { for (let i = 0; i < cam.length - 1; i++) { if (o[cam[i]] == null) return; o = o[cam[i]]; } o[cam[cam.length - 1]] = v; }

// cifra as senhas que ainda estão em texto. Devolve true se mudou algo (para gravar o config.json).
function protegerTudo(cfg) {
  if (!disponivel()) return false;
  let mudou = false;
  for (const cam of caminhos(cfg)) {
    const v = ler(cfg, cam);
    if (typeof v === 'string' && v && !protegido(v)) {
      try { escrever(cfg, cam, proteger(v, cam.join('/'))); mudou = true; } catch (e) { console.error(e.message); }
    }
  }
  return mudou;
}

// cópia do config com as senhas abertas, só para uso em memória
function aberto(cfg) {
  const c = JSON.parse(JSON.stringify(cfg));
  for (const cam of caminhos(c)) {
    const v = ler(c, cam);
    if (typeof v === 'string') escrever(c, cam, abrir(v, cam.join('/')));
  }
  return c;
}

// campos com senha aes1 que ainda abre (texto não vazio). Sem chave mestra não há o que converter.
function antigos(cfg) {
  if (!CHAVE) return [];
  const r = [];
  for (const cam of caminhos(cfg)) {
    const campo = cam.join('/'), v = ler(cfg, cam);
    if (typeof v === 'string' && v.startsWith(PREFIXO_AES) && !!abrirAes1(v, campo)) r.push(campo);
  }
  return r;
}

// troca cada aes1 que abre por aes2 (preso ao campo). Confere abrindo o novo, sem cache: só troca se for igual ao original.
// O que não abre fica como está. Devolve quantas converteu.
function converterAntigos(cfg) {
  if (!CHAVE) return 0;
  let n = 0;
  for (const cam of caminhos(cfg)) {
    const campo = cam.join('/');
    const v = ler(cfg, cam);
    if (typeof v !== 'string' || !v.startsWith(PREFIXO_AES)) continue;
    const t = abrirAes1(v, campo);
    if (!t) continue;
    const novo = PREFIXO_AES2 + cifrarAes(t, CHAVE, campo);
    if (abrirAes2(novo, campo) !== t) continue;
    escrever(cfg, cam, novo); n++;
  }
  return n;
}

// o contrário de converterAntigos: aes2 vira aes1 (a versão anterior abre sem o campo), com a mesma conferência.
// aes1 que embrulha um aes2 (a versão antiga cifrou de novo o que não reconhecia) também volta, se abrir no campo.
// Devolve { voltou, falhou, campos }: falhou é a quantidade e campos os nomes (asaas/apiKey); o que não confere fica como está.
// aes1 simples e aes1 que nem abre não contam.
function voltarAntigo(cfg) {
  const r = { voltou: 0, falhou: 0, campos: [] };
  const falhou = (campo) => { r.falhou++; r.campos.push(campo); };
  for (const cam of caminhos(cfg)) {
    const campo = cam.join('/');
    const v = ler(cfg, cam);
    if (typeof v !== 'string') continue;
    let t = null;
    if (v.startsWith(PREFIXO_AES2)) {
      t = abrirAes2(v, campo);
      if (t === null) { falhou(campo); continue; }
    } else if (v.startsWith(PREFIXO_AES)) {
      let dentro = null;
      try { dentro = abrirAes(v.slice(PREFIXO_AES.length), CHAVE); } catch (e) { continue; } // aes1 que nem abre: fica como está
      if (!dentro.startsWith(PREFIXO_AES2)) continue; // aes1 simples: já está no formato antigo
      t = abrirAes2(dentro, campo);
      if (t === null) { falhou(campo); continue; }
    } else continue;
    const novo = PREFIXO_AES + cifrarAes(t, CHAVE);
    if (abrirAes(novo.slice(PREFIXO_AES.length), CHAVE) !== t) { falhou(campo); continue; }
    escrever(cfg, cam, novo); r.voltou++;
  }
  return r;
}

module.exports = { proteger, abrir, protegerTudo, aberto, protegido, disponivel, chaveDe, cifrarAes, abrirAes, campoConhecido, antigos, converterAntigos, voltarAntigo };
