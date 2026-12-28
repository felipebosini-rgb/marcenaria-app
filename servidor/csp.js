'use strict';
// Política de conteúdo (Content-Security-Policy) da tela principal (web/index.html).
// Se um texto malicioso entrar na tela (um nome de cliente com <img onerror=...>, por exemplo), o navegador não roda
// script que não seja o nosso: só os <script> da própria página, reconhecidos pelo hash do texto, e arquivos da mesma origem.
// Estilo fica com 'unsafe-inline' porque a tela usa muito style="" nos elementos. Script nunca leva 'unsafe-inline' nem 'unsafe-eval'.
const crypto = require('crypto');
const fs = require('fs');
const tela = require('./tela');

// hash de cada <script> sem src da página, no formato que a CSP pede ('sha256-<base64>')
function hashes(html) {
  // o navegador troca \r\n e \r por \n ao ler a página: o hash tem de ser calculado do mesmo jeito
  const texto = String(html).replace(/\r\n?/g, '\n');
  const achados = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi;
  let m;
  while ((m = re.exec(texto))) {
    if (/(^|\s)src\s*=/i.test(m[1])) continue; // com src é arquivo da mesma origem: 'self' já cobre
    const h = 'sha256-' + crypto.createHash('sha256').update(m[2], 'utf8').digest('base64');
    if (!achados.includes(h)) achados.push(h);
  }
  return achados;
}

// a política, na ordem fixa que a tela espera
function politica(html) {
  const scripts = ["'self'"].concat(hashes(html).map((h) => "'" + h + "'"));
  return [
    "default-src 'self'",
    'script-src ' + scripts.join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self' blob: https://viacep.com.br",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

// a cópia guardada vale enquanto o arquivo e todas as partes dele tiverem a mesma data e o mesmo tamanho
function igual(a) {
  try { const st = fs.statSync(a.arq); return st.mtimeMs === a.mtimeMs && st.size === a.size; } catch (e) { return false; } // sumiu: monta de novo
}

// a página montada (tela.js) e a política dela, sempre do mesmo texto: hash de um texto com página de outro bloquearia o script
const guardadas = new Map();
function paginaDoArquivo(arq) {
  const antes = guardadas.get(arq);
  if (antes && antes.arquivos.every(igual)) return antes.pagina;
  guardadas.delete(arq); // se a montagem falhar agora, a cópia velha não volta depois
  const { texto, arquivos } = tela.montar(arq);
  const pagina = { corpo: Buffer.from(texto, 'utf8'), politica: politica(texto) };
  guardadas.set(arq, { arquivos, pagina });
  return pagina;
}
function politicaDoArquivo(arq) { return paginaDoArquivo(arq).politica; }

module.exports = { hashes, politica, paginaDoArquivo, politicaDoArquivo };
