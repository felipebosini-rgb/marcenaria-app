'use strict';
/*
 * Senhas e chaves guardadas no config.json.
 * No Windows ficam cifradas com a proteção de dados do próprio Windows (DPAPI, usuário atual):
 * só a conta do Windows que liga o servidor consegue abrir. Copiar o config.json para outro
 * computador não revela as senhas.
 * Fora do Windows (testes) ficam como estão.
 */
const { spawnSync } = require('child_process');

const PREFIXO = 'dpapi:';
const cache = new Map();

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
  return process.platform === 'win32';
}

function protegido(v) {
  return typeof v === 'string' && v.startsWith(PREFIXO);
}

// texto → valor para gravar no config.json
function proteger(texto) {
  const t = String(texto || '');
  if (!t || !disponivel() || protegido(t)) return t;
  const b64 = Buffer.from(t, 'utf8').toString('base64');
  const v = PREFIXO + powershell(SCRIPT('Protect'), b64);
  cache.set(v, t);
  return v;
}

// valor do config.json → texto. Se não conseguir abrir, devolve '' (o banco avisa "credenciais não configuradas").
function abrir(v) {
  if (!protegido(v)) return v == null ? '' : String(v);
  if (cache.has(v)) return cache.get(v);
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

module.exports = { proteger, abrir, protegerTudo, aberto, protegido, disponivel };
