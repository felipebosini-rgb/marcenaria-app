'use strict';
/*
 * Porteiro da nuvem: a porta que a internet alcança (só o Caddy fala com ela). Olha o endereço do pedido (Host), acha a
 * empresa dona desse endereço e repassa o pedido para a porta (ou socket) dela. Nunca mistura empresas: sem empresa, a
 * resposta é sempre a mesma de "endereço não encontrado", para qualquer endereço, caminho e método.
 *  - Não lê dados nem sabe de login: limita tamanho e tempo (limites.js), conta senhas e chaves erradas e devolve a
 *    resposta da empresa.
 *  - O pedido nunca é repetido sozinho (repetir pode gravar duas vezes). Erro de ligação: 503 se a empresa não recebeu
 *    (porta fechada, socket inexistente, ou abrir que demora mais de tempos.abrir); 502 se ela recebeu e não respondeu
 *    como deve. Empresa que para de ler o corpo: 504 depois de tempos.empresaParada.
 *  - Cabeçalhos de fora que mexem em endereço, IP ou empresa (X-Forwarded-*, Forwarded, X-Real-IP, X-Klistocch-*) não
 *    chegam à empresa: o porteiro põe os seus. Host, Origin, Cookie e x-chave chegam como vieram.
 *  - Resposta antes do fim do corpo: nunca sai com Connection: close (isso manda reset e o cliente perde a resposta).
 *    O corpo que ainda chega é lido e descartado; se 1 s depois da resposta ele não acabou, a conexão é fechada.
 *  - fimLogin e fimChave são chamados uma vez por pedido contado, em todo caminho (resposta, erro, desistência, 413, 408).
 *  - Interno (só rede interna, nunca publicado): /saude e /tls-permitido, para o Caddy perguntar antes de emitir certificado.
 */
const http = require('http');
const net = require('net');
const { maxCorpo } = require('./limites');

const TEMPOS_PADRAO = { corpoParado: 60000, respostaParada: 600000, empresaParada: 60000, abrir: 30000, encerrar: 25000 };
const SEM_REPASSAR_PEDIDO = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailer', 'upgrade', 'expect', 'forwarded', 'x-real-ip']);
const PREFIXOS_SEM_REPASSAR = ['x-klistocch-', 'x-forwarded-'];
// nunca saem por causa do Connection do cliente (o cookie e a chave precisam chegar à empresa)
const NUNCA_TIRA_POR_CONEXAO = new Set(['host', 'content-length', 'transfer-encoding', 'cookie', 'origin', 'x-chave']);
const SEM_REPASSAR_RESPOSTA = new Set(['connection', 'keep-alive', 'te', 'trailer', 'upgrade', 'transfer-encoding']);
// a x-chave só é conferida (e só conta) nestes caminhos; nos outros ela é só repassada
const PREFIXOS_CHAVE_CERTA = ['/api/', '/blob/', '/arquivo/'];
const SEM_CONTA_CHAVE = new Set(['/api/marca', '/api/ping', '/api/login', '/api/sair']);
const SEM_EMPRESA = { erro: 'empresa_indisponivel', mensagem: 'O sistema está reiniciando. Tente de novo em instantes.' };
const AVISO_SEM_IP = 'Pedido sem X-Real-IP: confira o Caddy. Sem ele, todos contam como o mesmo endereço.';

const HTML_NAO_ACHOU = '<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n'
  + '<title>Endereço não encontrado</title>\n</head>\n<body>\n<h1>Endereço não encontrado</h1>\n'
  + '<p>Confira o endereço digitado.</p>\n</body>\n</html>\n';
const CABECALHOS_NAO_ACHOU = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Length': Buffer.byteLength(HTML_NAO_ACHOU),
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

// o corpo do pedido ainda não foi lido até o fim
function temCorpoNaoLido(req) {
  return !req.readableEnded && (req.headers['content-length'] !== undefined || req.headers['transfer-encoding'] !== undefined);
}

// continua lendo e descartando o corpo que ainda chega depois da resposta. Se 1 s depois do fim da resposta ele não
// acabou, fecha a conexão; se acabar (ou a conexão fechar) antes, o tempo é cancelado e a conexão segue normal.
// forcar (encerramento): a conexão fecha 1 s depois da resposta mesmo que o corpo acabe antes
function descartarEntrada(req, res, forcar) {
  req.resume();
  if (req.readableEnded) return;
  res.once('finish', () => {
    if (req.destroyed || (!forcar && req.readableEnded)) return;
    const t = setTimeout(() => req.destroy(), 1000);
    t.unref();
    if (forcar) return;
    const parar = () => clearTimeout(t);
    req.once('end', parar);
    req.once('close', parar);
  });
}

function jsonSimples(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texto),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(texto);
}

// a x-chave conta neste caminho? (só os de dados, fora login, sair, marca e ping)
function contaChave(caminho) {
  return PREFIXOS_CHAVE_CERTA.some((p) => caminho.startsWith(p)) && !SEM_CONTA_CHAVE.has(caminho);
}

// 'certa' / 'errada' / 'nada' para a chave. 401 e 429 (empresa com a chave bloqueada) contam como errada.
function resultadoChave(status) {
  if (status === 401 || status === 429) return 'errada';
  if (status === null || status === 403) return 'nada';
  const aceita = (status >= 200 && status < 400) || [404, 409, 413, 422, 423].includes(status);
  return aceita ? 'certa' : 'nada';
}

// IP que o Caddy mandou em X-Real-IP; null se faltar ou não for um IP
function ipRepassado(req) {
  const x = String(req.headers['x-real-ip'] || '').trim();
  return x !== '' && net.isIP(x) ? x : null;
}

function cabecalhosDoPedido(req, ip, token) {
  const listados = new Set(String(req.headers.connection || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
  const h = {};
  for (const nome of Object.keys(req.headers)) {
    if (SEM_REPASSAR_PEDIDO.has(nome)) continue;
    if (PREFIXOS_SEM_REPASSAR.some((p) => nome.startsWith(p))) continue;
    if (listados.has(nome) && !NUNCA_TIRA_POR_CONEXAO.has(nome)) continue;
    h[nome] = req.headers[nome];
  }
  h['x-real-ip'] = ip;
  h['x-forwarded-proto'] = 'https';
  h['x-klistocch-porteiro'] = token;
  // keep-alive: se a empresa responde sem ler o corpo, ela lê o resto em vez de fechar com o corpo ainda chegando.
  // Fechar assim manda reset e o porteiro perde a resposta (o cliente veria 502 no lugar do 401).
  h.connection = 'keep-alive';
  return h;
}

function cabecalhosDaResposta(h) {
  const r = {};
  for (const nome of Object.keys(h)) {
    if (SEM_REPASSAR_RESPOSTA.has(nome) || nome.startsWith('proxy-') || nome.startsWith('x-klistocch-')) continue;
    r[nome] = h[nome];
  }
  return r;
}

function destinoOk(d) {
  return !!d && typeof d.token === 'string' && (typeof d.socketPath === 'string' || Number.isInteger(d.porta));
}

// abrir() com prazo: se a empresa demorar mais que ms, quem chamou recebe erro; se abrir terminar depois, é ignorado
function comPrazo(promessa, ms) {
  let tmr = null;
  const prazo = new Promise((_, falha) => { tmr = setTimeout(() => falha(new Error('demorou')), ms); });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(tmr));
}

function criar(opcoes) {
  const o = opcoes || {};
  if (!o.registro || !o.tentativas || typeof o.abrir !== 'function') {
    throw new Error('porteiro: faltam registro, tentativas ou abrir');
  }
  const registro = o.registro, tentativas = o.tentativas, abrir = o.abrir;
  const avisar = o.avisar || ((t) => console.error('AVISO: ' + t));
  const tempos = Object.assign({}, TEMPOS_PADRAO, o.tempos || {});
  let avisouSemIp = false; // o aviso de X-Real-IP sai uma vez por partida
  let encerrando = false;  // ligado por encerrar(): resposta sem corpo por ler sai com Connection: close
  let promessaEncerrar = null;

  function naoAchou(req, res) {
    const corpoPorLer = temCorpoNaoLido(req);
    const h = Object.assign({}, CABECALHOS_NAO_ACHOU);
    if (encerrando && !corpoPorLer) h.Connection = 'close';
    res.writeHead(404, h);
    res.end(req.method === 'HEAD' ? undefined : HTML_NAO_ACHOU);
    if (corpoPorLer) descartarEntrada(req, res, encerrando);
  }

  async function atender(req, res) {
    const conta = { ip: '', login: false, chave: null, feito: false, cancelado: false };
    let caminho = '';
    let pedido = null, respondeu = false, saiuCorpo = false, bytes = 0;
    let tmrParado = null, tmrResposta = null, tmrDrain = null, entradaSolta = false, encerradoPorNos = false;

    // fecha a contagem deste pedido uma única vez. status: o da empresa, ou null (o porteiro respondeu sozinho)
    function concluir(status) {
      pararDrain();
      if (conta.feito) return;
      conta.feito = true;
      const st = typeof status === 'number' ? status : null;
      if (conta.login) tentativas.fimLogin(conta.ip, st === 401);
      if (conta.chave) {
        tentativas.fimChave(conta.ip, conta.chave.empresaId, conta.chave.valor, conta.chave.contada, resultadoChave(st));
      }
    }

    // resposta do próprio porteiro, em JSON, antes de qualquer cabeçalho
    function enviar(status, corpo, extra) {
      concluir(null);
      const texto = JSON.stringify(corpo);
      const corpoPorLer = temCorpoNaoLido(req);
      const h = Object.assign({
        'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texto),
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      }, extra || {});
      if (encerrando && !corpoPorLer) h.Connection = 'close';
      res.writeHead(status, h);
      res.end(texto);
      if (corpoPorLer) soltarEntrada();
    }

    // para de repassar o corpo do pedido e o descarta até o fim (ou até 1 s depois da resposta)
    function soltarEntrada() {
      if (entradaSolta) return;
      entradaSolta = true;
      req.removeListener('data', aoDados);
      descartarEntrada(req, res, encerrando);
    }

    function encerrarPedido() {
      if (pedido && !encerradoPorNos) { encerradoPorNos = true; pedido.destroy(); }
    }

    function pararParado() { if (tmrParado) { clearTimeout(tmrParado); tmrParado = null; } }
    function pararDrain() { if (tmrDrain) { clearTimeout(tmrDrain); tmrDrain = null; } }

    // o tempo de corpo parado só corre enquanto falta corpo e o porteiro está lendo
    function armarParado() {
      pararParado();
      if (saiuCorpo || respondeu || conta.cancelado) return;
      tmrParado = setTimeout(() => {
        tmrParado = null;
        if (saiuCorpo || respondeu || conta.cancelado || res.headersSent) return;
        encerrarPedido();
        soltarEntrada();
        enviar(408, { erro: 'parado' });
      }, tempos.corpoParado);
    }

    // o tempo de resposta conta depois do corpo todo enviado (ou de a empresa já ter respondido)
    function armarResposta() {
      if (tmrResposta) clearTimeout(tmrResposta);
      tmrResposta = setTimeout(() => {
        tmrResposta = null;
        if (conta.cancelado) return;
        encerrarPedido();
        if (!res.headersSent) {
          soltarEntrada();
          enviar(504, { erro: 'demorou' });
        } else {
          res.destroy();
        }
      }, tempos.respostaParada);
    }

    function limparTempos() {
      pararParado();
      if (tmrResposta) { clearTimeout(tmrResposta); tmrResposta = null; }
    }

    // cliente desistiu (ou a conexão caiu) antes da resposta acabar
    function cancelar() {
      if (conta.cancelado) return;
      conta.cancelado = true;
      concluir(null);
      limparTempos();
      encerrarPedido();
      soltarEntrada();
    }

    function aoDados(parte) {
      if (conta.cancelado || conta.feito) return;
      pararParado();
      bytes += parte.length;
      if (bytes > maxCorpo(caminho)) {
        encerrarPedido();
        enviar(413, { erro: 'grande' });
        return;
      }
      armarParado();
      if (!pedido.write(parte)) {
        req.pause();
        pararParado();
        // a empresa parou de ler: se o envio não voltar em empresaParada, o pedido é cortado com 504
        pararDrain();
        tmrDrain = setTimeout(() => {
          tmrDrain = null;
          if (conta.feito || conta.cancelado || respondeu || saiuCorpo) return;
          encerrarPedido();
          soltarEntrada();
          enviar(504, { erro: 'demorou' });
        }, tempos.empresaParada);
        pedido.once('drain', () => {
          pararDrain();
          if (conta.feito || conta.cancelado || respondeu || saiuCorpo) return;
          req.resume();
          armarParado();
        });
      }
    }

    function aoFimCorpo() {
      // o porteiro já respondeu sozinho (conta.feito): não há mais pedido a terminar, não arma tempo nenhum
      if (conta.feito || respondeu || saiuCorpo || conta.cancelado) return;
      saiuCorpo = true;
      pararParado();
      pedido.end();
      armarResposta();
    }

    function aoResponder(resp) {
      if (conta.cancelado) { resp.resume(); return; }
      respondeu = true;
      concluir(resp.statusCode);
      pararParado();
      // a empresa respondeu antes do fim do corpo: o que ainda chega é só lido e descartado
      const cedo = !saiuCorpo;
      if (cedo) soltarEntrada();
      const cab = cabecalhosDaResposta(resp.headers);
      if (encerrando && !temCorpoNaoLido(req)) cab.connection = 'close';
      res.writeHead(resp.statusCode, resp.statusMessage, cab);
      armarResposta();
      // o tempo é de parada: cada pedaço da empresa rearma o tempo (um arquivo grande que anda não é cortado)
      resp.on('data', () => armarResposta());
      resp.on('error', () => res.destroy());
      resp.on('close', () => { if (!resp.complete) res.destroy(); }); // a empresa cortou no meio: não termina como completa
      resp.on('end', () => { limparTempos(); if (cedo) encerrarPedido(); });
      resp.pipe(res);
    }

    function aoErroPedido(e) {
      if (encerradoPorNos || conta.cancelado) return;
      limparTempos();
      if (res.headersSent) {
        concluir(null);
        res.destroy();
        return;
      }
      concluir(null);
      soltarEntrada();
      if (e && (e.code === 'ECONNREFUSED' || e.code === 'ENOENT')) return enviar(503, SEM_EMPRESA, { 'Retry-After': '5' });
      return enviar(502, SEM_EMPRESA);
    }

    res.on('close', () => { if (!res.writableFinished) cancelar(); });
    req.on('error', () => {});
    res.on('finish', () => { if (encerrando) publico.closeIdleConnections(); });

    try {
      if (typeof req.url !== 'string' || !req.url.startsWith('/')) return enviar(400, { erro: 'url' });
      try { caminho = new URL(req.url, 'http://x').pathname; } catch (e) { return enviar(400, { erro: 'url' }); }

      const empresa = registro.doEndereco(req.headers.host);
      if (!empresa || caminho === '/api/saude') return naoAchou(req, res);

      const repassado = ipRepassado(req);
      if (repassado === null && !avisouSemIp) {
        avisouSemIp = true;
        avisar(AVISO_SEM_IP);
      }
      const ip = repassado || (req.socket.remoteAddress || '');
      conta.ip = ip;
      if (req.headers['content-length'] !== undefined && Number(req.headers['content-length']) > maxCorpo(caminho)) {
        return enviar(413, { erro: 'grande' });
      }

      if (req.method === 'POST' && caminho === '/api/login') {
        if (!tentativas.podeLogin(ip)) {
          return enviar(429, { erro: 'tentativas', mensagem: 'Muitas senhas erradas deste endereço. Espere uma hora.' });
        }
        conta.login = true;
      }
      const chave = req.headers['x-chave'];
      if (typeof chave === 'string' && chave !== '' && contaChave(caminho)) {
        const r = tentativas.podeChave(ip, empresa.id, chave);
        if (!r.pode) return enviar(429, { erro: 'tentativas', mensagem: 'Muitas chaves erradas deste endereço. Espere uma hora.' });
        conta.chave = { empresaId: empresa.id, valor: chave, contada: r.contada };
      }

      let destino = null, erroAbrir = null;
      try {
        destino = await comPrazo(Promise.resolve().then(() => abrir(empresa)), tempos.abrir);
      } catch (e) { erroAbrir = e; }
      if (conta.cancelado) return;
      if (erroAbrir || !destinoOk(destino)) {
        avisar('Empresa ' + empresa.slug + ' indisponível: ' + (erroAbrir ? erroAbrir.message : 'destino inválido'));
        return enviar(503, SEM_EMPRESA, { 'Retry-After': '5' });
      }

      const alvo = typeof destino.socketPath === 'string'
        ? { socketPath: destino.socketPath } : { host: '127.0.0.1', port: destino.porta };
      const temCorpo = req.headers['content-length'] !== undefined || req.headers['transfer-encoding'] !== undefined;
      pedido = http.request(Object.assign(alvo, {
        method: req.method, path: req.url, headers: cabecalhosDoPedido(req, ip, destino.token), agent: false,
      }));
      pedido.on('error', aoErroPedido);
      pedido.on('response', aoResponder);

      if (!temCorpo) {
        saiuCorpo = true;
        pedido.end();
        armarResposta();
      } else {
        req.on('data', aoDados);
        req.on('end', aoFimCorpo);
        armarParado();
      }
    } catch (e) {
      avisar('Erro inesperado no porteiro (' + ((e && e.name) || 'erro') + ') em ' + (caminho || '?'));
      concluir(null);
      try {
        if (!res.headersSent) enviar(500, { erro: 'erro' });
        else res.destroy();
      } catch (e2) { res.destroy(); }
    }
  }

  function atenderInterno(req, res) {
    let caminho = '', consulta = null;
    try { const u = new URL(req.url, 'http://x'); caminho = u.pathname; consulta = u.searchParams; } catch (e) { caminho = ''; }
    if (req.method === 'GET' && caminho === '/saude') return jsonSimples(res, 200, { ok: true });
    if (req.method === 'GET' && caminho === '/tls-permitido') {
      res.writeHead(registro.tlsPermitido(consulta ? consulta.get('domain') : null) ? 200 : 404);
      return res.end();
    }
    res.writeHead(404);
    res.end();
  }

  const publico = http.createServer((req, res) => { atender(req, res); });
  publico.headersTimeout = 30000;
  publico.requestTimeout = 1800000;
  // o Caddy guarda a conexão parada por 2 min: o porteiro não pode fechá-la antes
  publico.keepAliveTimeout = 150000;
  const interno = http.createServer(atenderInterno);

  for (const s of [publico, interno]) {
    s.on('upgrade', (req, socket) => socket.destroy());
    s.on('connect', (req, socket) => socket.destroy());
  }

  // fecha os dois servidores; quem ainda estiver ligado depois de tempos.encerrar é cortado. Só então grava as travas.
  // Chamar de novo devolve a mesma promessa.
  function encerrar() {
    if (promessaEncerrar) return promessaEncerrar;
    encerrando = true;
    const fechar = (s) => new Promise((ok) => { s.close(() => ok()); s.closeIdleConnections(); });
    const prazo = setTimeout(() => { publico.closeAllConnections(); interno.closeAllConnections(); }, tempos.encerrar);
    prazo.unref();
    promessaEncerrar = Promise.all([fechar(publico), fechar(interno)]).then(() => {
      clearTimeout(prazo);
      tentativas.encerrar();
    });
    return promessaEncerrar;
  }

  return { publico, interno, encerrar };
}

module.exports = { criar };
