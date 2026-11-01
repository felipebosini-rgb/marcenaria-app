'use strict';
/*
 * Cliente mínimo de armazenamento compatível com S3 (Cloudflare R2, AWS S3, Backblaze B2, MinIO), sem dependências.
 * Assinatura AWS SigV4 (mesma conta do SGPC, conferida com o vetor "get-vanilla" da AWS no teste).
 * Envio em fluxo (não carrega arquivos grandes na memória): corpo com UNSIGNED-PAYLOAD, aceito por S3 e R2 em https.
 */
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');

const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const codifica = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// o: { metodo, url (URL), regiao, servico?, chave, segredo, hashCorpo, quando?, extra? } → cabeçalhos com Authorization
function assinar(o) {
  const amz = (o.quando || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const dia = amz.slice(0, 8), svc = o.servico || 's3';
  const cab = Object.assign({ host: o.url.host, 'x-amz-date': amz }, o.extra || {});
  if (svc === 's3') cab['x-amz-content-sha256'] = o.hashCorpo;
  const nomes = Object.keys(cab).sort();
  const canonica = [o.metodo, o.url.pathname.split('/').map((p) => codifica(decodeURIComponent(p))).join('/') || '/',
    [...o.url.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => codifica(k) + '=' + codifica(v)).join('&'),
    ...nomes.map((k) => k + ':' + String(cab[k]).trim()), '', nomes.join(';'), o.hashCorpo].join('\n');
  const escopo = dia + '/' + o.regiao + '/' + svc + '/aws4_request';
  const texto = ['AWS4-HMAC-SHA256', amz, escopo, sha(canonica)].join('\n');
  const k = hmac(hmac(hmac(hmac('AWS4' + o.segredo, dia), o.regiao), svc), 'aws4_request');
  return Object.assign({}, cab, { authorization: 'AWS4-HMAC-SHA256 Credential=' + o.chave + '/' + escopo + ', SignedHeaders=' + nomes.join(';') + ', Signature=' + hmac(k, texto).toString('hex') });
}

const chaveOk = (k) => { if (!/^[a-z0-9_-]+(\/[A-Za-z0-9_.-]+)+$/.test(k) || /(^|\/)\.\.?(\/|$)/.test(k)) throw new Error('nome de backup inválido: ' + k); return k; };

/*
 * c: { endpoint, balde, regiao, chave, segredo, agente? }
 * pedir(metodo, chave, { corpo?: Buffer | Readable, tamanho?, tipo? }) → { status, corpo (Buffer) }
 */
function cliente(c) {
  if (!c.endpoint || !c.balde || !c.chave || !c.segredo) throw new Error('S3: defina KLISTOCCH_S3_ENDPOINT, KLISTOCCH_S3_BALDE, KLISTOCCH_S3_CHAVE e KLISTOCCH_S3_SEGREDO');
  const base = c.endpoint.replace(/\/+$/, '') + '/' + c.balde + '/';
  function pedir(metodo, chave, o) {
    o = o || {};
    const u = new URL(base + chaveOk(chave));
    const fluxo = o.corpo && typeof o.corpo.pipe === 'function';
    const hashCorpo = fluxo ? 'UNSIGNED-PAYLOAD' : sha(o.corpo || '');
    const extra = {};
    if (o.tipo) extra['content-type'] = o.tipo;
    const h = assinar({ metodo, url: u, regiao: c.regiao || 'auto', chave: c.chave, segredo: c.segredo, hashCorpo, extra });
    delete h.host;
    if (o.corpo) h['content-length'] = String(fluxo ? o.tamanho : o.corpo.length);
    const mod = u.protocol === 'http:' ? http : https;
    return new Promise((ok, falha) => {
      const req = mod.request(u, { method: metodo, headers: h, agent: c.agente, timeout: 120000 }, (res) => {
        // download direto para um arquivo (arquivos grandes não passam pela memória)
        if (o.paraArquivo && res.statusCode === 200) {
          const out = fs.createWriteStream(o.paraArquivo);
          res.on('error', (e) => { out.destroy(); falha(e); });
          out.on('error', falha);
          out.on('finish', () => ok({ status: 200, corpo: Buffer.alloc(0), cabecalhos: res.headers }));
          res.pipe(out);
          return;
        }
        const partes = [];
        res.on('data', (d) => partes.push(d));
        res.on('end', () => {
          const corpo = Buffer.concat(partes);
          if (res.statusCode >= 300 && !(metodo === 'DELETE' && res.statusCode === 404) && !(metodo === 'HEAD' && res.statusCode === 404)) {
            return falha(Object.assign(new Error('S3 ' + metodo + ' ' + chave + ': ' + res.statusCode + ' ' + corpo.toString('utf8').replace(/\s+/g, ' ').slice(0, 300)), { status: res.statusCode }));
          }
          ok({ status: res.statusCode, corpo, cabecalhos: res.headers });
        });
        res.on('error', falha);
      });
      req.on('timeout', () => req.destroy(new Error('S3: sem resposta em 2 minutos')));
      req.on('error', falha);
      if (fluxo) { o.corpo.on('error', (e) => req.destroy(e)); o.corpo.pipe(req); }
      else req.end(o.corpo || undefined);
    });
  }
  return { pedir };
}

module.exports = { assinar, cliente, chaveOk };
