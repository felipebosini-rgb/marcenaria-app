/*
 * Service worker do Klistocch: o Campo (marceneiro pelo link, no celular) e a tela normal do sistema na nuvem.
 * Guarda só a tela (index.html, shim.js, manifesto, ícones e fontes) para abrir sem internet.
 * Os dados e as fotos NUNCA passam por aqui: /api/*, /blob/*, /arquivo/* e /webhooks/* seguem direto para o servidor,
 * e a fila de alterações sem internet continua sendo a do shim.js (IndexedDB).
 * Estratégia: rede primeiro; se a rede falhar, a cópia guardada. Para a página e os arquivos da tela, 502, 503 e 504 do servidor
 * também usam a cópia. Outra navegação (/marca, /shim.js, qualquer endereço) passa direto e nunca troca a página guardada.
 */
'use strict';
var CACHE = 'klistocch-campo-v2';
var TELA = ['/index.html', '/shim.js', '/manifest.webmanifest', '/icone-192.png', '/icone-512.png'];

// caminhos que o service worker nunca toca (dados, fotos, arquivos, avisos de pagamento)
function proibido(p) { return /^\/(api|blob|arquivo|webhooks)(\/|$)/.test(p); }
// o que pode ser guardado: a tela e os arquivos dela
// /marca é a logo da empresa (pública, sem dados): guardada para o menu não ficar sem ela na obra sem internet
function guardavel(p) { return p === '/' || p === '/marca' || TELA.indexOf(p) >= 0 || /^\/fonts\/[\w.-]+$/.test(p); }
// a página da tela é só / e /index.html (o mesmo arquivo); outra navegação não é a tela
function ehPagina(p) { return p === '/' || p === '/index.html'; }

// a página e o shim: se um deles não baixa, a instalação rejeita e o service worker antigo segue com a cópia dele (ponto 3)
var ESSENCIAIS = ['/index.html', '/shim.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // os outros arquivos (ícones, fontes) podem não existir: a instalação segue sem eles
    return Promise.all(TELA.map(function (u) {
      var pedido = c.add(new Request(u, { cache: 'no-cache' }));
      return ESSENCIAIS.indexOf(u) >= 0 ? pedido : pedido.catch(function () { });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('klistocch-campo-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var u = new URL(req.url);
  if (u.origin !== self.location.origin || proibido(u.pathname)) return;
  var pagina = req.mode === 'navigate';
  // outra navegação (/marca, /shim.js, qualquer endereço) passa direto: não grava a logo por cima da tela
  if (pagina && !ehPagina(u.pathname)) return;
  if (!pagina && !guardavel(u.pathname)) return;
  // a página é guardada sempre com a mesma chave (/?campo, /index.html e / são a mesma tela)
  var chave = ehPagina(u.pathname) ? '/index.html' : u.pathname;
  var tela = ehPagina(u.pathname) || TELA.indexOf(u.pathname) >= 0;
  e.respondWith(fetch(req).then(function (r) {
    // erro do servidor na tela (502, 503 ou 504): usa a cópia guardada, se houver; sem limite de tempo
    if (tela && r && (r.status === 502 || r.status === 503 || r.status === 504)) {
      return caches.match(chave).then(function (c) { return c || r; }, function () { return r; });
    }
    if (r && r.ok && r.type === 'basic') {
      var copia = r.clone();
      caches.open(CACHE).then(function (c) { return c.put(chave, copia); }).catch(function () { });
    }
    return r;
  }).catch(function () {
    return caches.match(chave).then(function (r) {
      return r || new Response('Sem conexão e sem cópia guardada da tela. Abra uma vez com internet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    });
  }));
});
