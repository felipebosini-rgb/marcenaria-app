'use strict';
/*
 * Pedidos HTTPS aos provedores de NF-e (Focus NFe, Nuvem Fiscal), sem dependências, com os erros em português.
 *
 * Falha de rede: ErroCobranca('sem_conexao', 503). Em pedido que muda algo (POST, PUT, DELETE), talvezEnviado = true
 * quando o pedido saiu inteiro antes da falha (o provedor pode ter recebido e processado): quem chama consulta antes
 * de tentar de novo. Conexão recusada ou endereço inexistente: não chegou (talvezEnviado = false).
 */
const http = require('http');
const https = require('https');
const { ErroCobranca } = require('./cobranca-erro');

const NAO_CHEGOU = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'ERR_TLS_CERT_ALTNAME_INVALID'];

/*
 * o: { url, metodo, cabecalhos, corpo (objeto vira JSON; string ou Buffer vão como estão), tipo, tempoMs, nome }
 * → { status, json, texto, buffer, cabecalhos }
 */
function pedir(o) {
  return new Promise((ok, falha) => {
    const u = new URL(o.url);
    const mod = u.protocol === 'http:' ? http : https;
    const metodo = (o.metodo || 'GET').toUpperCase();
    const cab = Object.assign({ accept: 'application/json', 'user-agent': 'Klistocch/1.0' }, o.cabecalhos || {});
    let corpo = o.corpo;
    if (corpo != null && !Buffer.isBuffer(corpo) && typeof corpo !== 'string') { corpo = JSON.stringify(corpo); cab['content-type'] = 'application/json'; }
    else if (corpo != null && o.tipo) cab['content-type'] = o.tipo;
    if (corpo != null) cab['content-length'] = Buffer.byteLength(corpo);
    let saiuInteiro = false, terminou = false;
    const muda = !['GET', 'HEAD'].includes(metodo);
    const erroRede = (e) => {
      const codigo = String((e && e.code) || '');
      const talvez = muda && saiuInteiro && !NAO_CHEGOU.includes(codigo);
      return Object.assign(new ErroCobranca('sem_conexao', 'Sem conexão com ' + (o.nome || 'o provedor') + ' (' + (codigo || (e && e.message) || 'falha') + '). Tente de novo quando a internet voltar.', 503), { talvezEnviado: talvez, codigoRede: codigo });
    };
    const req = mod.request(u, { method: metodo, headers: cab, timeout: o.tempoMs || 60000 }, (res) => {
      const partes = [];
      res.on('data', (d) => partes.push(d));
      res.on('end', () => {
        terminou = true;
        const buffer = Buffer.concat(partes), texto = buffer.toString('utf8');
        let json = null; try { json = texto ? JSON.parse(texto) : null; } catch (e) { json = null; }
        ok({ status: res.statusCode, json, texto, buffer, cabecalhos: res.headers });
      });
      res.on('error', (e) => { if (!terminou) falha(erroRede(e)); });
    });
    req.on('finish', () => { saiuInteiro = true; });
    req.on('timeout', () => req.destroy(Object.assign(new Error('sem resposta'), { code: 'ETIMEDOUT' })));
    req.on('error', (e) => falha(erroRede(e)));
    req.end(corpo == null ? undefined : corpo);
  });
}

// resposta 5xx do provedor (fora do ar)
function indisponivel(nome, r) {
  return Object.assign(new ErroCobranca('indisponivel', nome + ' está fora do ar agora (erro ' + r.status + '). Tente de novo em alguns minutos.', 503), { talvezEnviado: true });
}

module.exports = { pedir, indisponivel };
