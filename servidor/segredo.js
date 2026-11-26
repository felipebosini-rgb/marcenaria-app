'use strict';
/*
 * Senhas e chaves guardadas no config.json.
 * No Windows ficam cifradas com a proteção de dados do próprio Windows (DPAPI, usuário atual):
 * só a conta do Windows que liga o servidor consegue abrir. Copiar o config.json para outro
 * computador não revela as senhas.
 * Na nuvem (ou com KLISTOCCH_CHAVE_MESTRA definida) ficam cifradas com AES-256-GCM, chave derivada da chave
 * mestra da implantação (HMAC, uma chave por finalidade): o config.json e os backups sozinhos não revelam nada.
 * Sem Windows e sem chave mestra (testes) ficam como estão.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const amb = require('./ambiente');

const PREFIXO = 'dpapi:';
const PREFIXO_AES = 'aes1:';
const cache = new Map();
// chave de uma finalidade ('segredos', 'backup'…) derivada da chave mestra; null sem chave mestra
function chaveDe(finalidade) {
  return amb.CHAVE_MESTRA ? crypto.createHmac('sha256', amb.CHAVE_MESTRA).update('klistocch|' + finalidade).digest() : null;
}
const CHAVE = chaveDe('segredos');
function cifrarAes(texto, chave) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const ct = Buffer.concat([c.update(Buffer.from(texto, 'utf8')), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function abrirAes(b64, chave) {
  const b = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, b.subarray(0, 12));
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
  return typeof v === 'string' && (v.startsWith(PREFIXO) || v.startsWith(PREFIXO_AES));
}

// texto → valor para gravar no config.json
function proteger(texto) {
  const t = String(texto || '');
  if (!t || !disponivel() || protegido(t)) return t;
  if (CHAVE) { const v = PREFIXO_AES + cifrarAes(t, CHAVE); cache.set(v, t); return v; }
  const b64 = Buffer.from(t, 'utf8').toString('base64');
  const v = PREFIXO + powershell(SCRIPT('Protect'), b64);
  cache.set(v, t);
  return v;
}

// valor do config.json → texto. Se não conseguir abrir, devolve '' (o banco avisa "credenciais não configuradas").
function abrir(v) {
  if (!protegido(v)) return v == null ? '' : String(v);
  if (cache.has(v)) return cache.get(v);
  if (v.startsWith(PREFIXO_AES)) {
    try { const t = abrirAes(v.slice(PREFIXO_AES.length), CHAVE); cache.set(v, t); return t; }
    catch (e) { console.error('Não consegui abrir uma senha guardada (a chave mestra mudou?). Cadastre de novo em Configurações.'); return ''; }
  }
  if (process.platform !== 'win32') { console.error('Senha cifrada pelo Windows (DPAPI) não abre fora daquele computador. Cadastre de novo em Configurações.'); return ''; }
  try {
    const t = Buffer.from(powershell(SCRIPT('Unprotect'), v.slice(PREFIXO.length)), 'base64').toString('utf8');
    cache.set(v, t);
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
function ler(o, cam) { for (const k of cam) { if (o == null) return undefined; o = o[k]; } return o; }
function escrever(o, cam, v) { for (let i = 0; i < cam.length - 1; i++) { if (o[cam[i]] == null) return; o = o[cam[i]]; } o[cam[cam.length - 1]] = v; }

// cifra as senhas que ainda estão em texto. Devolve true se mudou algo (para gravar o config.json).
function protegerTudo(cfg) {
  if (!disponivel()) return false;
  let mudou = false;
  for (const cam of caminhos(cfg)) {
    const v = ler(cfg, cam);
    if (typeof v === 'string' && v && !protegido(v)) {
      try { escrever(cfg, cam, proteger(v)); mudou = true; } catch (e) { console.error(e.message); }
    }
  }
  return mudou;
}

// cópia do config com as senhas abertas, só para uso em memória
function aberto(cfg) {
  const c = JSON.parse(JSON.stringify(cfg));
  for (const cam of caminhos(c)) {
    const v = ler(c, cam);
    if (typeof v === 'string') escrever(c, cam, abrir(v));
  }
  return c;
}

module.exports = { proteger, abrir, protegerTudo, aberto, protegido, disponivel, chaveDe, cifrarAes, abrirAes };
