/*
 * Service worker do Klistocch Campo (marceneiro pelo link, no navegador do celular).
 * Guarda só a tela (index.html, shim.js, manifesto, ícones e fontes) para abrir sem internet.
 * Os dados e as fotos NUNCA passam por aqui: /api/*, /blob/*, /arquivo/* e /webhooks/* seguem direto para o servidor,
 * e a fila de alterações sem internet continua sendo a do shim.js (IndexedDB).
 * Estratégia: rede primeiro; se a rede falhar, a cópia guardada.
 */
'use strict';
var CACHE = 'klistocch-campo-v1';
var TELA = ['/index.html', '/shim.js', '/manifest.webmanifest', '/icone-192.png', '/icone-512.png'];

// caminhos que o service worker nunca toca (dados, fotos, arquivos, avisos de pagamento)
function proibido(p) { return /^\/(api|blob|arquivo|webhooks)(\/|$)/.test(p); }
// o que pode ser guardado: a tela e os arquivos dela
// /marca é a logo da empresa (pública, sem dados): guardada para o menu não ficar sem ela na obra sem internet
function guardavel(p) { return p === '/' || p === '/marca' || TELA.indexOf(p) >= 0 || /^\/fonts\/[\w.-]+$/.test(p); }

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // um arquivo que falhe não impede a instalação (as fontes, por exemplo, podem não existir)
    return Promise.all(TELA.map(function (u) { return c.add(new Request(u, { cache: 'no-cache' })).catch(function () { }); }));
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
  if (!pagina && !guardavel(u.pathname)) return;
  // a página é guardada sempre com a mesma chave (/?campo, /index.html e / são a mesma tela)
  var chave = pagina || u.pathname === '/' ? '/index.html' : u.pathname;
  e.respondWith(fetch(req).then(function (r) {
    if (r && r.ok && r.type === 'basic' && (pagina ? guardavel(u.pathname) : true)) {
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
