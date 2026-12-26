'use strict';
// Política de conteúdo (Content-Security-Policy) da tela principal (web/index.html).
// Se um texto malicioso entrar na tela (um nome de cliente com <img onerror=...>, por exemplo), o navegador não roda
// script que não seja o nosso: só os <script> da própria página, reconhecidos pelo hash do texto, e arquivos da mesma origem.
// Estilo fica com 'unsafe-inline' porque a tela usa muito style="" nos elementos. Script nunca leva 'unsafe-inline' nem 'unsafe-eval'.
const crypto = require('crypto');
const fs = require('fs');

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

// guarda a política por arquivo; se o arquivo mudou (tamanho ou data), recalcula
const guardadas = new Map();
function politicaDoArquivo(arq) {
  // a data e o tamanho são lidos antes do conteúdo: se o arquivo mudar depois, a próxima chamada vê a diferença
  const st = fs.statSync(arq);
  const antes = guardadas.get(arq);
  if (antes && antes.mtimeMs === st.mtimeMs && antes.size === st.size) return antes.politica;
  const pol = politica(fs.readFileSync(arq, 'utf8'));
  guardadas.set(arq, { mtimeMs: st.mtimeMs, size: st.size, politica: pol });
  return pol;
}

module.exports = { hashes, politica, politicaDoArquivo };
