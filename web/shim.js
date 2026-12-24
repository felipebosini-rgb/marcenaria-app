/*
 * Camada de dados do Klistocch (PC e app Android).
 * Dá ao programa a mesma interface de banco/fotos que ele usa, mas gravando no servidor Klistocch.
 * Funciona "local primeiro": toda alteração e toda foto vai primeiro para uma fila guardada no aparelho
 * e segue para o servidor assim que houver conexão. Sem internet, nada se perde.
 */
(function () {
  'use strict';
  var APP = !!window.KlApp;                  // dentro do app Android
  // WhatsApp (só na nuvem; o servidor manda só o que o perfil vê): contatos, conversas, pedidos de orçamento e aprovações
  var COLS = ['clientes', 'projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'compromissos', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'axiordosProjetos', 'custosPrevistos', 'aceitesCliente', 'medicoes'];
  window.KL_CAMPO = APP || /[?&]campo\b/.test(location.search);

  var st = { cache: { clientes: {}, projetos: {}, ocorrencias: {}, config: {}, materiais: {}, notas: {}, notasFiscais: {}, contasPagar: {}, compromissos: {}, contatosWhatsapp: {}, conversas: {}, solicitacoes: {}, aprovacoes: {}, axiordosProjetos: {}, custosPrevistos: {}, aceitesCliente: {}, medicoes: {} }, queue: [], recusados: [], seq: 0, online: false, auth: false, pronto: false, tmp: {}, temCache: false };
  var subs = [];

  // ---------- armazenamento no aparelho (IndexedDB) ----------
  var idb = null;
  function abrirIdb() {
    return new Promise(function (ok) {
      try {
        var r = indexedDB.open('klistocch', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); r.result.createObjectStore('fotos'); };
        r.onsuccess = function () { idb = r.result; ok(); };
        r.onerror = function () { ok(); };
      } catch (e) { ok(); }
    });
  }
  function idbGet(store, k) {
    return new Promise(function (ok) {
      if (!idb) return ok(undefined);
      try { var q = idb.transaction(store).objectStore(store).get(k); q.onsuccess = function () { ok(q.result); }; q.onerror = function () { ok(undefined); }; } catch (e) { ok(undefined); }
    });
  }
  function idbPut(store, k, v) {
    return new Promise(function (ok) {
      if (!idb) return ok();
      try { var t = idb.transaction(store, 'readwrite'); t.objectStore(store).put(v, k); t.oncomplete = ok; t.onerror = ok; t.onabort = ok; } catch (e) { ok(); }
    });
  }
  function idbDel(store, k) {
    return new Promise(function (ok) {
      if (!idb) return ok();
      try { var t = idb.transaction(store, 'readwrite'); t.objectStore(store).delete(k); t.oncomplete = ok; t.onerror = ok; t.onabort = ok; } catch (e) { ok(); }
    });
  }
  function idbLimpar(store) {
    return new Promise(function (ok) {
      if (!idb) return ok();
      try { var t = idb.transaction(store, 'readwrite'); t.objectStore(store).clear(); t.oncomplete = ok; t.onerror = ok; t.onabort = ok; } catch (e) { ok(); }
    });
  }
  var tmrSalva = null;
  function estado() { return { cache: st.cache, queue: st.queue, recusados: st.recusados, seq: st.seq, recorte: st.recorte || '' }; }
  // agora=true: grava já (fila mudou: foto tirada, serviço concluído). Fechar o app logo depois não perde nada.
  function salvar(agora) {
    clearTimeout(tmrSalva);
    if (st.saindo) return Promise.resolve(); // saindo da sessão (nuvem): não grava mais nada neste navegador
    if (agora) return idbPut('kv', 'estado', estado());
    tmrSalva = setTimeout(function () { idbPut('kv', 'estado', estado()); }, 250);
    return Promise.resolve();
  }

  // ---------- comunicação com o servidor ----------
  var pend = {}, nPend = 0;
  window.KlNet = {
    done: function (id, status, texto) { var p = pend[id]; if (!p) return; delete pend[id]; clearTimeout(p.t); p.ok({ status: status, texto: texto || '' }); },
    achou: function (addr) { if (achouCb) { var f = achouCb; achouCb = null; f(addr); } },
    agora: function () { tick(true); },
    // a tela pergunta se há conexão com o servidor (e sessão) e pede uma chave de operação nova
    online: function () { return st.online && !st.auth; },
    novaChave: novaChave,
    // há alteração deste registro ainda na fila, sem resposta do servidor (o fechar do custo espera)
    pendente: function (c, id) { return temPendente(c, id); },
    // sair (nuvem): encerra a sessão e apaga a cópia dos dados guardada neste navegador
    sair: async function () {
      if (st.queue.length && !window.confirm(st.queue.length + ' alteração(ões) ainda não chegaram ao servidor e serão perdidas. Sair mesmo assim?')) return;
      st.saindo = true; clearTimeout(tmrSalva);
      try { await net('POST', '/api/sair', '{}', 'application/json', 10000); } catch (e) { }
      try { await idbDel('kv', 'estado'); await idbLimpar('fotos'); } catch (e) { }
      location.reload();
    },
    api: function (m, p, obj) { return net(m, p, obj == null ? undefined : JSON.stringify(obj), 'application/json', 60000); },
    // envia um arquivo do projeto (SketchUp, PDF, imagem) direto para o servidor
    enviar: function (arquivo) { return net('POST', '/api/arquivo?nome=' + encodeURIComponent(arquivo.name || 'arquivo'), arquivo, arquivo.type || 'application/octet-stream', 30 * 60000); },
    // envia o projeto do Axiordos (.axarq) como versão nova: o servidor guarda, confere a base e decide (contrato M1-B)
    enviarAxiordos: function (arquivo, projetoId, base, substituir) { return net('POST', '/api/axiordos/versao?projetoId=' + encodeURIComponent(projetoId) + '&base=' + encodeURIComponent(base || '') + (substituir ? '&substituir=1' : ''), arquivo, 'application/octet-stream', 30 * 60000); },
    texto: function (caminho, txt, tipo) { return net('POST', caminho, txt, tipo || 'text/plain', 60000); },
    // endereço de um GET do servidor aberto em outra aba (DANFE, XML): leva a chave do escritório quando não é o próprio servidor
    url: function (p) { var k = APP ? '' : chavePc(); return p + (k ? (p.indexOf('?') < 0 ? '?' : '&') + 'k=' + encodeURIComponent(k) : ''); },
    // o app avisa quando terminou de abrir um arquivo: 'ok', 'erro' (sem conexão) ou 'semapp'
    arquivo: function (id, estado) { try { document.dispatchEvent(new CustomEvent('kl-arquivo', { detail: { id: id, estado: estado } })); } catch (e) { } }
  };
  var achouCb = null;
  function b64(str) { return btoa(unescape(encodeURIComponent(str))); }
  function blobB64(blob) {
    return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = no; r.readAsDataURL(blob); });
  }
  function chavePc() { try { return localStorage.getItem('kl_chave') || ''; } catch (e) { return ''; } }
  // devolve {status, json} ou rejeita (sem conexão). extra: cabeçalhos a mais (o app Android não manda cabeçalhos próprios)
  async function net(method, caminho, corpo, tipo, ms, extra) {
    ms = ms || 15000;
    if (APP) {
      var bodyB64 = '';
      if (corpo != null) bodyB64 = (typeof corpo === 'string') ? b64(corpo) : await blobB64(corpo);
      return new Promise(function (ok, no) {
        var id = 'n' + (++nPend);
        pend[id] = { ok: ok, t: setTimeout(function () { delete pend[id]; no(new Error('tempo')); }, ms) };
        try { window.KlApp.req(id, method, caminho, tipo || '', bodyB64); } catch (e) { clearTimeout(pend[id].t); delete pend[id]; no(e); }
      }).then(function (r) {
        if (r.status === 0) throw new Error('sem conexão');
        var j = null; try { j = r.texto ? JSON.parse(r.texto) : null; } catch (e) { j = null; }
        return { status: r.status, json: j };
      });
    }
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, ms);
    try {
      var h = {}; var k = chavePc(); if (k) h['x-chave'] = k; if (tipo) h['content-type'] = tipo;
      if (extra) Object.keys(extra).forEach(function (n) { h[n] = extra[n]; });
      var r = await fetch(caminho, { method: method, headers: h, body: corpo == null ? undefined : corpo, signal: ctl.signal, cache: 'no-store' });
      var j = null; try { j = await r.json(); } catch (e) { j = null; }
      return { status: r.status, json: j };
    } finally { clearTimeout(t); }
  }

  // ---------- cache e notificação ----------
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function docsDe(c) { return Object.keys(st.cache[c]).map(function (id) { return mkDoc(c, id); }); }
  function mkDoc(c, id) {
    var v = st.cache[c][id];
    return { id: id, exists: v != null, data: function () { return clone(v); } };
  }
  function notificar(cols) {
    if (!st.pronto) return;
    subs.slice().forEach(function (s) {
      if (cols && cols.indexOf(s.c) < 0) return;
      try {
        if (s.id) s.cb(mkDoc(s.c, s.id));
        else s.cb({ docs: docsDe(s.c), metadata: { fromCache: !st.online, hasPendingWrites: st.queue.length > 0 } });
      } catch (e) { console.error(e); }
    });
  }
  function sub(c, id, cb) {
    var o = { c: c, id: id, cb: cb };
    subs.push(o);
    if (st.pronto) setTimeout(function () { if (subs.indexOf(o) >= 0) { try { o.id ? cb(mkDoc(c, id)) : cb({ docs: docsDe(c), metadata: {} }); } catch (e) { console.error(e); } } }, 0);
    return function () { var i = subs.indexOf(o); if (i >= 0) subs.splice(i, 1); };
  }
  function temPendente(c, id) { return st.queue.some(function (q) { return q.coll === c && q.id === id; }); }
  function novoId() { var a = new Uint8Array(10); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join(''); }
  // chave de operação (X-Op): gerada ao enfileirar e mandada em toda tentativa; o servidor não grava duas vezes
  function novaChave() { var a = new Uint8Array(12); crypto.getRandomValues(a); return 'op' + Array.prototype.map.call(a, function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }

  // fotosAdd / fotosRemove: acrescenta ou retira da lista (o servidor faz o mesmo)
  function mesclarFotos(atual, data) {
    if (!data || (data.fotosAdd === undefined && data.fotosRemove === undefined)) return data;
    var add = data.fotosAdd || [], rem = data.fotosRemove || [];
    var fotos = ((atual && atual.fotos) || []).filter(function (f) { return rem.indexOf(f) < 0; });
    add.forEach(function (f) { if (fotos.indexOf(f) < 0 && rem.indexOf(f) < 0) fotos.push(f); });
    var r = Object.assign({}, data, { fotos: fotos }); delete r.fotosAdd; delete r.fotosRemove;
    return r;
  }
  function escrever(op, c, id, data) {
    if (op === 'delete') delete st.cache[c][id];
    else if (op === 'set') st.cache[c][id] = clone(mesclarFotos({}, data));
    else st.cache[c][id] = Object.assign({}, st.cache[c][id] || {}, clone(mesclarFotos(st.cache[c][id], data)));
    st.queue.push({ op: op, coll: c, id: id, data: op === 'delete' ? null : clone(data), chave: novaChave() });
    var gravado = salvar(true); notificar([c]); pill(); setTimeout(function () { tick(true); }, 50);
    return gravado;
  }
  function ref(c, id) {
    return {
      id: id,
      set: function (d) { return escrever('set', c, id, d); },
      update: function (d) { return escrever('update', c, id, d); },
      delete: function () { return escrever('delete', c, id); },
      onSnapshot: function (cb) { return sub(c, id, cb); }
    };
  }
  var db = {
    collection: function (c) { return { onSnapshot: function (cb) { return sub(c, null, cb); }, doc: function (id) { return ref(c, id || novoId()); } }; },
    doc: function (path) { var p = String(path).split('/'); return ref(p[0], p[1]); }
  };

  // ---------- fotos ----------
  function trocaTmp(tmp, real) {
    st.queue = JSON.parse(JSON.stringify(st.queue).split(tmp).join(real));
    var tocadas = [];
    COLS.forEach(function (c) {
      Object.keys(st.cache[c]).forEach(function (id) {
        var js = JSON.stringify(st.cache[c][id]);
        if (js.indexOf(tmp) >= 0) { st.cache[c][id] = JSON.parse(js.split(tmp).join(real)); if (tocadas.indexOf(c) < 0) tocadas.push(c); }
      });
    });
    if (st.tmp[tmp]) { try { URL.revokeObjectURL(st.tmp[tmp]); } catch (e) { } delete st.tmp[tmp]; }
    // só apaga a foto guardada no aparelho depois que o estado com o id do servidor foi gravado
    return salvar(true).then(function () { notificar(tocadas); return idbDel('fotos', tmp); });
  }
  var assets = {
    upload: async function (blob, opts) {
      var tipo = (blob && blob.type) || (opts && opts.type) || 'image/jpeg';
      // a mesma chave vai em toda tentativa (envio direto e fila): se a resposta se perder, o servidor acha a foto que já gravou
      var chave = novaChave();
      if (st.online && !st.auth) {
        try {
          var r = await net('POST', APP ? '/api/foto?xop=' + chave : '/api/foto', blob, tipo, 25000, { 'x-op': chave });
          if (r.status === 200 && r.json && r.json.id) return { id: r.json.id };
        } catch (e) { st.online = false; pill(); }
      }
      var tmp = 'tmp-' + novoId();
      await idbPut('fotos', tmp, { blob: blob, type: tipo });
      st.tmp[tmp] = URL.createObjectURL(blob);
      st.queue.push({ op: 'foto', tmp: tmp, chave: chave });
      await salvar(true); pill();
      return { id: tmp };
    },
    delete: async function (id) {
      if (String(id).indexOf('tmp-') === 0) {
        st.queue = st.queue.filter(function (q) { return q.tmp !== id; });
        if (st.tmp[id]) { try { URL.revokeObjectURL(st.tmp[id]); } catch (e) { } delete st.tmp[id]; }
        await idbDel('fotos', id); salvar(); pill(); return;
      }
      st.queue.push({ op: 'fotodel', id: id }); salvar(true); setTimeout(function () { tick(true); }, 50);
    }
  };
  window.arquivoUrl = function (id, nome, baixar) {
    if (APP) return '/arquivo/' + encodeURIComponent(id);
    var k = chavePc();
    return '/arquivo/' + encodeURIComponent(id) + '?nome=' + encodeURIComponent(nome || id) + (baixar ? '&baixar=1' : '') + (k ? '&k=' + encodeURIComponent(k) : '');
  };
  window.blobUrl = function (id) {
    id = String(id || '');
    if (id.indexOf('tmp-') === 0) return st.tmp[id] || '';
    if (APP) return '/blob/' + encodeURIComponent(id);
    var k = chavePc();
    return '/blob/' + encodeURIComponent(id) + (k ? '?k=' + encodeURIComponent(k) : '');
  };

  // ---------- sincronização ----------
  var rodando = false, outra = false, pediuChave = false;
  // O servidor recusou de vez (sem permissão, serviço excluído, formato não aceito…): o item sai da fila
  // para não travar o que vem atrás, mas fica guardado no aparelho e aparece em "Conexão".
  // 401 (chave), 408/423/429 (aguardar: tempo, servidor ocupado ou em manutenção) e 5xx (servidor) continuam na fila e
  // tentam de novo. 409 de versão (outra pessoa gravou antes) é recusa definitiva, com aviso na tela.
  function esperarETentar(s) { return s === 401 || s === 408 || s === 423 || s === 429 || s >= 500 || s === 0; }
  function recusaDefinitiva(s) { return s >= 400 && s < 500 && !esperarETentar(s); }
  // aviso que aparece por cima da tela por alguns segundos (a fila não tem tela própria)
  function avisoTela(texto, ms) {
    try {
      if (typeof window.toast === 'function' && !window.KL_CAMPO) { window.toast(texto); return; }
      var d = document.createElement('div');
      d.setAttribute('role', 'status');
      d.setAttribute('style', 'position:fixed;left:16px;right:16px;bottom:72px;z-index:120;margin:0 auto;max-width:520px;background:#3b3026;color:#fff;border-radius:10px;padding:12px 14px;font:14px var(--font-body,system-ui);box-shadow:0 4px 16px rgba(0,0,0,.25)');
      d.textContent = texto;
      document.body.appendChild(d);
      setTimeout(function () { d.remove(); }, ms || 8000);
    } catch (e) { }
  }
  async function recusar(q, r) {
    var item = { em: new Date().toISOString(), status: r.status, motivo: (r.json && (r.json.mensagem || r.json.erro)) || '', op: q.op, coll: q.coll, id: q.id, data: q.data };
    if (q.op === 'foto') {
      item.foto = q.tmp; // a foto continua guardada no aparelho
      // os próximos itens não podem mandar ao servidor o id provisório desta foto
      st.queue.forEach(function (o) {
        if (!o.data) return;
        ['fotosAdd', 'fotos'].forEach(function (k) { if (Array.isArray(o.data[k])) o.data[k] = o.data[k].filter(function (x) { return x !== q.tmp; }); });
      });
    }
    st.recusados.push(item);
    if (st.recusados.length > 100) st.recusados.splice(0, st.recusados.length - 100);
    st.queue.shift();
    await salvar(true);
    if (r.status === 409 && r.json && r.json.erro === 'versao') {
      // a tela passa a mostrar o que está no servidor (se nada mais deste registro espera envio)
      if (q.coll && st.cache[q.coll] && !temPendente(q.coll, q.id)) { if (r.json.atual == null) delete st.cache[q.coll][q.id]; else st.cache[q.coll][q.id] = r.json.atual; await salvar(true); notificar([q.coll]); }
      avisoTela('Não gravado: ' + (r.json.mensagem || 'este registro mudou enquanto você editava.') + ' A tela foi atualizada com o que está no servidor.', 10000);
    } else if (q.coll === 'compromissos' && !(q.op === 'update' && q.data && Object.keys(q.data).length === 1 && 'gcal' in q.data)) {
      // compromisso recusado (sem permissão ou inválido): avisa e pede tudo de novo ao servidor (a tela volta ao que está lá)
      avisoTela('Não gravado: ' + ((r.json && r.json.mensagem) || 'o servidor recusou o compromisso.'), 10000);
      if (!temPendente(q.coll, q.id)) {
        try {
          var ra = await net('GET', '/api/all');
          var srv = ra.status === 200 && ra.json && ra.json.cols ? ra.json.cols.compromissos : null;
          if (srv) { if (srv[q.id]) st.cache.compromissos[q.id] = srv[q.id]; else delete st.cache.compromissos[q.id]; await salvar(true); notificar(['compromissos']); }
        } catch (e) { }
      }
    }
  }
  async function enviarFila() {
    while (st.queue.length) {
      var q = st.queue[0], r;
      try {
        if (q.op === 'foto') {
          var reg = await idbGet('fotos', q.tmp);
          if (!reg) { st.queue.shift(); await salvar(true); continue; }
          // item antigo sem chave ganha uma e guarda antes do envio; toda tentativa manda a mesma
          if (!q.chave) { q.chave = novaChave(); await salvar(true); }
          r = await net('POST', APP ? '/api/foto?xop=' + q.chave : '/api/foto', reg.blob, reg.type, 40000, { 'x-op': q.chave });
          if (r.status === 200 && r.json && r.json.id) { st.queue.shift(); await trocaTmp(q.tmp, r.json.id); continue; }
        } else if (q.op === 'fotodel') {
          r = await net('DELETE', '/api/foto/' + encodeURIComponent(q.id));
          if (!esperarETentar(r.status)) { st.queue.shift(); await salvar(true); continue; }
        } else {
          // fila de antes da chave de operação: ganha uma agora e guarda (as próximas tentativas mandam a mesma)
          if (!q.chave) { q.chave = novaChave(); await salvar(true); }
          var extra = q.versao != null ? { 'x-op': q.chave, 'x-versao': String(q.versao) } : { 'x-op': q.chave };
          r = await net('POST', APP ? '/api/op?xop=' + q.chave : '/api/op', JSON.stringify({ op: q.op, coll: q.coll, id: q.id, data: q.data }), 'application/json', undefined, extra);
          if (r.status === 200) { st.queue.shift(); await salvar(true); continue; }
        }
        if (r && r.status === 401) { st.auth = true; return false; }
        if (r && recusaDefinitiva(r.status)) { await recusar(q, r); pill(); continue; }
        return false;
      } catch (e) { return false; }
    }
    salvar();
    return true;
  }
  function aplicarOp(o) {
    if (!st.cache[o.coll] || temPendente(o.coll, o.id)) return; // coleção que esta tela não guarda
    if (o.doc == null) delete st.cache[o.coll][o.id]; else st.cache[o.coll][o.id] = o.doc;
  }
  async function buscar() {
    var r = await net('GET', '/api/changes?since=' + st.seq);
    if (r.status === 401) {
      // na nuvem a tela do escritório entra com usuário e senha; no computador, com a chave
      // o marceneiro pelo link (?campo) entra com a chave de 12 números, nunca com usuário e senha
      st.auth = true; st.online = false; st.login = !APP && !window.KL_CAMPO && !!(r.json && r.json.erro === 'login');
      // na nuvem, sem sessão a tela não mostra a cópia guardada neste navegador (se não há nada esperando envio, apaga)
      if (st.login && !st.queue.length && COLS.some(function (c) { return Object.keys(st.cache[c]).length; })) {
        COLS.forEach(function (c) { st.cache[c] = {}; }); st.seq = 0; st.temCache = false;
        idbDel('kv', 'estado'); notificar();
      }
      if (!pediuChave) { pediuChave = true; setTimeout(conexao, 300); }
      return;
    }
    if (r.status !== 200 || !r.json) throw new Error('resposta');
    st.auth = false;
    var j = r.json, tocadas = [];
    if (j.versao) versaoServidor(j.versao);
    // o perfil mudou (o servidor recorta de outro jeito): pega a lista inteira e larga o que não pode mais ver
    if (j.recorte && st.recorte && j.recorte !== st.recorte) { try { if (typeof window.klPermsMudaram === 'function') window.klPermsMudaram(); } catch (e) { } }
    if (j.recorte && st.recorte && j.recorte !== st.recorte && !j.full) {
      var ra = await net('GET', '/api/all');
      if (ra.status !== 200 || !ra.json) throw new Error('resposta');
      j = { seq: ra.json.seq, full: true, cols: ra.json.cols, recorte: ra.json.recorte, versao: ra.json.versao };
    }
    if (j.recorte) st.recorte = j.recorte;
    if (j.full) {
      COLS.forEach(function (c) {
        var novo = (j.cols && j.cols[c]) || {};
        Object.keys(st.cache[c]).forEach(function (id) { if (!(id in novo) && !temPendente(c, id)) { delete st.cache[c][id]; } });
        Object.keys(novo).forEach(function (id) { if (!temPendente(c, id)) st.cache[c][id] = novo[id]; });
        tocadas.push(c);
      });
    } else (j.ops || []).forEach(function (o) { aplicarOp(o); if (tocadas.indexOf(o.coll) < 0) tocadas.push(o.coll); });
    var mudou = st.seq !== j.seq || j.full;
    st.seq = j.seq;
    if (mudou) { salvar(); }
    st.online = true;
    if (tocadas.length) notificar(tocadas);
  }
  // ---------- versão do programa no servidor (§13.7) ----------
  // Guarda a versão da primeira resposta; quando o servidor é atualizado, a tela recarrega sozinha assim que a fila
  // estiver vazia (com alterações esperando envio, avisa e espera elas chegarem). No app Android a tela vem do próprio app.
  function versaoServidor(v) {
    if (!st.versao) { st.versao = v; return; }
    if (v === st.versao || APP || st.recarregar) return;
    st.versao = v; // uma recarga por versão nova (se o navegador não recarregar, não insiste a cada volta)
    st.recarregar = true;
    if (st.queue.length) avisoTela('O Klistocch foi atualizado no servidor. A tela vai recarregar assim que as alterações pendentes forem enviadas.', 5000);
    recarregarSePuder();
  }
  // A regra (pura, testada em tools/teste-fase1.js): com versão nova, recarrega só sem alteração na fila, sem estar saindo e
  // SEM formulário aberto com alteração não salva (a tela diz por window.klAlteracaoPendente()). Formulário sujo: adia e
  // mostra "Há uma versão nova; salve e clique para atualizar"; fechado ou salvo, recarrega na volta seguinte.
  function regraRecarga(e) {
    if (!e.recarregar) return 'nada';
    if (e.fila || e.saindo) return 'esperar_fila';
    if (e.formularioSujo) return 'adiar_formulario';
    return 'recarregar';
  }
  function formularioSujo() { try { return typeof window.klAlteracaoPendente === 'function' && !!window.klAlteracaoPendente(); } catch (e) { return false; } }
  function recarregarAgora() {
    st.recarregar = false;
    try { if (st.faixaVersao) { st.faixaVersao.remove(); st.faixaVersao = null; } } catch (e) { }
    salvar(true).then(function () { try { location.reload(); } catch (e) { } });
  }
  // faixa fixa (não some sozinha) com o botão; sem tela (testes) fica só o aviso
  function avisoVersaoAdiada() {
    var texto = 'Há uma versão nova; salve e clique para atualizar.';
    if (st.avisouAdiada) return;
    st.avisouAdiada = true;
    try {
      if (!document.body || !document.createElement) { avisoTela(texto, 10000); return; }
      var d = document.createElement('div');
      d.setAttribute('role', 'status');
      d.setAttribute('style', 'position:fixed;left:16px;right:16px;bottom:16px;z-index:121;margin:0 auto;max-width:520px;background:#3b3026;color:#fff;border-radius:10px;padding:10px 14px;font:14px var(--font-body,system-ui);box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center');
      var t = document.createElement('span'); t.textContent = texto; t.style.flex = '1';
      var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Atualizar';
      b.setAttribute('style', 'background:#fff;color:#3b3026;border:0;border-radius:8px;padding:6px 12px;font:inherit;font-weight:600;cursor:pointer');
      b.onclick = function () { if (st.queue.length) { avisoTela('Ainda há alterações sendo enviadas. Aguarde um instante e clique de novo.', 5000); return; } recarregarAgora(); };
      d.appendChild(t); d.appendChild(b); document.body.appendChild(d);
      st.faixaVersao = d;
    } catch (e) { avisoTela(texto, 10000); }
  }
  function recarregarSePuder() {
    var r = regraRecarga({ recarregar: st.recarregar, fila: st.queue.length, saindo: st.saindo, formularioSujo: st.recarregar && formularioSujo() });
    if (r === 'adiar_formulario') { avisoVersaoAdiada(); return; }
    if (r !== 'recarregar') return;
    recarregarAgora();
  }
  window.KlNet.versao = function () { return st.versao || ''; };
  window.KlNet.regraRecarga = regraRecarga;
  window.KlNet.atualizarAgora = function () { if (st.recarregar && !st.queue.length) recarregarAgora(); };

  async function tick(forcar) {
    if (rodando) { outra = true; return; }
    rodando = true;
    try {
      if (APP && !cfgApp().addr) { st.online = false; return; }
      var ok = await enviarFila();
      await buscar();
      if (!ok && st.online) { /* fila segue na próxima volta */ }
    } catch (e) { st.online = false; }
    finally {
      rodando = false;
      if (!st.pronto) { st.pronto = true; notificar(); }
      pill();
      recarregarSePuder();
      if (outra) { outra = false; setTimeout(function () { tick(); }, 100); }
    }
  }

  // ---------- indicador e tela de conexão ----------
  function cfgApp() { try { return JSON.parse(window.KlApp.cfg()); } catch (e) { return { addr: '', key: '' }; } }
  var btn = null, onlineAntes = null;
  function pill() {
    if (!document.body) return;
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('style', (window.KL_CAMPO ? 'position:fixed;right:12px;top:calc(12px + env(safe-area-inset-top,0px));' : 'position:fixed;right:16px;bottom:16px;') + 'z-index:90;border:1px solid var(--line,#ccc);background:var(--surface,#fff);color:var(--ink,#333);border-radius:999px;padding:' + (window.KL_CAMPO ? '6px 11px' : '8px 14px') + ';font:600 ' + (window.KL_CAMPO ? '12px' : '13px') + ' var(--font-body,system-ui);box-shadow:0 2px 8px rgba(0,0,0,.15);cursor:pointer;min-height:40px');
      btn.addEventListener('click', conexao);
      document.body.appendChild(btn);
    }
    var n = st.queue.length, cor = '#2e9d57', txt = 'Conectado';
    if (st.auth) { cor = '#c0392b'; txt = st.login ? 'Entrar' : 'Informe a chave'; }
    else if (APP && !cfgApp().addr) { cor = '#c0392b'; txt = 'Conectar ao servidor'; }
    else if (!st.online) { cor = '#d98a1c'; txt = 'Sem conexão'; }
    if (n) txt += ' · ' + n + (n === 1 ? ' pendente' : ' pendentes');
    if (st.recusados.length) { txt += ' · ' + st.recusados.length + ' não aceito' + (st.recusados.length === 1 ? '' : 's'); if (cor === '#2e9d57') cor = '#d98a1c'; }
    btn.innerHTML = '<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:' + cor + ';margin-right:8px"></span>' + txt;
    // a tela do custo religa o botão de fechar quando a conexão volta (sem redesenhar a tabela)
    var on = !!(st.online && !st.auth);
    if (on !== onlineAntes) { onlineAntes = on; try { window.dispatchEvent(new CustomEvent('kl-conexao')); } catch (e) { } }
  }
  var NOMES = { projetos: 'serviço', clientes: 'cliente', ocorrencias: 'ocorrência', materiais: 'matéria-prima', notas: 'nota', config: 'configuração' };
  function recusadosHtml() {
    if (!st.recusados.length) return '';
    return '<div style="font-size:13px;border-top:1px solid var(--line,#ddd);padding-top:8px"><b>Não aceitos pelo servidor (' + st.recusados.length + ')</b>' +
      '<div style="color:var(--ink-2,#666)">Ficaram guardados neste aparelho. Mostre ao escritório.</div>' +
      st.recusados.slice(-5).reverse().map(function (x) {
        var c = st.cache[x.coll] && st.cache[x.coll][x.id], nome = c && (c.nome || c.descricao) ? ' "' + esc(c.nome || c.descricao) + '"' : '';
        return '<div>' + esc(new Date(x.em).toLocaleString('pt-BR')) + ' · ' + (x.op === 'foto' ? 'foto' : (NOMES[x.coll] || x.coll || '') + nome) + ' · ' + esc(x.motivo || ('erro ' + x.status)) + '</div>';
      }).join('') + '</div>';
  }
  // ---------- marceneiro pelo link (?campo no navegador): instalar na tela inicial ----------
  var pedidoInstalar = null;
  function instalado() { try { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; } catch (e) { return false; } }
  function campoPwa() {
    if (APP || !window.KL_CAMPO) return;
    try {
      var cab = document.head || document.getElementsByTagName('head')[0];
      [['link', { rel: 'manifest', href: '/manifest.webmanifest' }], ['link', { rel: 'apple-touch-icon', href: '/icone-192.png' }],
        ['meta', { name: 'theme-color', content: '#7A6449' }], ['meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }],
        ['meta', { name: 'apple-mobile-web-app-title', content: 'Klistocch' }]].forEach(function (x) {
        var el = document.createElement(x[0]); Object.keys(x[1]).forEach(function (k) { el.setAttribute(k, x[1][k]); }); cab.appendChild(el);
      });
    } catch (e) { }
    window.addEventListener('beforeinstallprompt', function (e) { pedidoInstalar = e; });
    // o navegador só aceita service worker com https (ou no próprio computador, para testar)
    var seguro = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (seguro && 'serviceWorker' in navigator) {
      try { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () { }); } catch (e) { }
    }
  }
  function dicaTelaInicial() {
    if (APP || !window.KL_CAMPO || instalado()) return '';
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent || '');
    return '<div style="font-size:13px;border-top:1px solid var(--line,#ddd);padding-top:8px"><b>Deixe na tela inicial do celular</b>' +
      '<div style="color:var(--ink-2,#666)">' + (ios ? 'No Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".'
        : 'No Chrome, toque no menu (⋮) e depois em "Adicionar à tela inicial" ou "Instalar app".') +
      ' Assim o Klistocch abre como um aplicativo e funciona mesmo sem internet na obra.</div>' +
      (pedidoInstalar ? '<button type="button" id="kl-instalar" style="margin-top:8px;padding:10px 12px;border-radius:8px;border:1px solid var(--line,#ccc);background:var(--surface,#fff);color:inherit;font:600 14px var(--font-body,system-ui);min-height:44px;cursor:pointer">Adicionar à tela inicial</button>' : '') + '</div>';
  }
  function ligaInstalar(caixa) {
    var b = caixa.querySelector('#kl-instalar');
    if (b && pedidoInstalar) b.onclick = function () { var p = pedidoInstalar; pedidoInstalar = null; b.remove(); try { p.prompt(); } catch (e) { } };
  }
  // ícone do botão de mostrar/ocultar senha (olho aberto ou riscado)
  function olhoSvg(riscado) {
    return '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" style="pointer-events:none">' +
      (riscado ? '<path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>'
        : '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>') + '</svg>';
  }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  async function conexao() {
    // a janela de entrar ou de chave não fica escondida atrás da tela de abertura
    try { if (window.__splashOut) window.__splashOut(true); } catch (e) { }
    var fundo = document.createElement('div');
    fundo.setAttribute('style', 'position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px');
    var caixa = document.createElement('div');
    caixa.setAttribute('style', 'background:var(--surface,#fff);color:var(--ink,#333);border-radius:14px;padding:18px;max-width:440px;width:100%;font:15px var(--font-body,system-ui);display:grid;gap:10px;max-height:90vh;overflow:auto');
    fundo.appendChild(caixa);
    function fechar() { fundo.remove(); }
    // a janela de entrar (nuvem) não fecha clicando fora
    fundo.addEventListener('click', function (e) { if (e.target === fundo && !(st.login && !APP)) fechar(); });
    var inp = 'width:100%;box-sizing:border-box;padding:12px;border:1px solid var(--line,#ccc);border-radius:8px;font-size:16px;background:var(--bg,#fff);color:inherit';
    var bt = 'padding:12px 14px;border-radius:8px;border:1px solid var(--line,#ccc);background:var(--surface,#fff);color:inherit;font:600 15px var(--font-body,system-ui);min-height:46px;cursor:pointer';
    var btp = bt + ';background:var(--accent,#7A6449);color:#fff;border-color:transparent';
    if (APP) {
      var c = cfgApp();
      caixa.innerHTML = '<h2 style="margin:0;font-size:18px">Servidor da marcenaria</h2>' +
        '<p style="margin:0;color:var(--ink-2,#666);font-size:14px">Com o celular no Wi-Fi da marcenaria, toque em Procurar. Ou digite o endereço que aparece na janela do servidor. Na nuvem, digite o endereço https e a chave de 12 números que o escritório passar.</p>' +
        '<button type="button" id="kl-achar" style="' + btp + '">Procurar no Wi-Fi</button><div id="kl-msg" style="font-size:14px;min-height:20px"></div>' +
        '<label style="font-size:13px">Endereço do servidor<input id="kl-addr" style="' + inp + '" inputmode="url" autocapitalize="off" placeholder="192.168.0.10:8787 ou https://…" value="' + esc(c.addr) + '"></label>' +
        '<label style="font-size:13px">Chave de acesso<input id="kl-key" style="' + inp + '" inputmode="numeric" placeholder="6 números (na nuvem, 12)" value="' + esc(c.key) + '"></label>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="kl-x" style="' + bt + '">Fechar</button><button type="button" id="kl-ok" style="' + btp + '">Salvar e conectar</button></div>' +
        (st.queue.length ? '<div style="font-size:13px;color:var(--ink-2,#666)">' + st.queue.length + ' item(ns) guardado(s) no celular aguardando envio.</div>' : '') + recusadosHtml();
      document.body.appendChild(fundo);
      var msg = caixa.querySelector('#kl-msg');
      caixa.querySelector('#kl-x').onclick = fechar;
      caixa.querySelector('#kl-achar').onclick = function () {
        msg.textContent = 'Procurando no Wi-Fi…';
        achouCb = function (addr) {
          if (addr) { caixa.querySelector('#kl-addr').value = addr; msg.textContent = 'Servidor encontrado. Digite a chave e toque em Salvar.'; }
          else msg.textContent = 'Não encontrei. Confira se o servidor está ligado e se o celular está no mesmo Wi-Fi.';
        };
        try { window.KlApp.procurar(); } catch (e) { msg.textContent = 'Busca indisponível.'; }
      };
      caixa.querySelector('#kl-ok').onclick = function () {
        try { window.KlApp.salvarCfg(caixa.querySelector('#kl-addr').value.trim(), caixa.querySelector('#kl-key').value.trim()); } catch (e) { }
        st.auth = false; fechar(); pill(); tick(true);
      };
    } else if (st.login) {
      // ---------- entrar (nuvem) ----------
      caixa.innerHTML = '<h2 style="margin:0;font-size:18px">Entrar no Klistocch</h2>' +
        '<form id="kl-login" style="display:grid;gap:10px">' +
        '<label style="font-size:13px;display:grid;gap:6px">Usuário<input id="kl-u" name="username" style="' + inp + '" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>' +
        '<div style="font-size:13px;display:grid;gap:6px"><label for="kl-s">Senha</label><div style="position:relative;min-width:0">' +
        '<input id="kl-s" name="password" type="password" style="' + inp + ';padding-right:52px" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required>' +
        '<button type="button" id="kl-ver" aria-controls="kl-s" aria-label="Mostrar senha" aria-pressed="false" style="position:absolute;top:0;right:0;bottom:0;width:48px;display:flex;align-items:center;justify-content:center;padding:0;border:0;background:none;color:var(--ink-2,#666);cursor:pointer;border-radius:8px;-webkit-tap-highlight-color:transparent">' + olhoSvg(false) + '</button></div></div>' +
        '<div id="kl-msg" role="alert" style="font-size:14px;min-height:20px;color:#c0392b"></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="submit" id="kl-ok" style="' + btp + '">Entrar</button></div></form>';
      document.body.appendChild(fundo);
      var f = caixa.querySelector('#kl-login'), m = caixa.querySelector('#kl-msg');
      setTimeout(function () { try { caixa.querySelector('#kl-u').focus(); } catch (e) { } }, 50);
      caixa.querySelector('#kl-u').oninput = caixa.querySelector('#kl-s').oninput = function () { m.textContent = ''; };
      // olho da senha: a pessoa escolhe ver o que digitou; ao entrar, o campo volta a ficar oculto
      var ver = caixa.querySelector('#kl-ver'), cs = caixa.querySelector('#kl-s');
      function verSenha(mostrar) {
        var ini = null, fim = null; try { ini = cs.selectionStart; fim = cs.selectionEnd; } catch (e) { }
        cs.type = mostrar ? 'text' : 'password';
        ver.setAttribute('aria-pressed', mostrar ? 'true' : 'false'); ver.setAttribute('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha');
        ver.innerHTML = olhoSvg(mostrar);
        if (ini != null && document.activeElement === cs) try { cs.setSelectionRange(ini, fim); } catch (e) { }
      }
      ver.onmousedown = function (ev) { ev.preventDefault(); }; // não tira o foco do campo (no celular o teclado não fecha)
      ver.onclick = function () { verSenha(ver.getAttribute('aria-pressed') !== 'true'); };
      f.onsubmit = async function (ev) {
        ev.preventDefault();
        verSenha(false);
        var b = caixa.querySelector('#kl-ok'); b.disabled = true; m.textContent = '';
        try {
          var r = await net('POST', '/api/login', JSON.stringify({ usuario: caixa.querySelector('#kl-u').value.trim(), senha: caixa.querySelector('#kl-s').value }), 'application/json', 20000);
          if (r.status === 200) { st.auth = false; st.login = false; fechar(); location.reload(); return; }
          m.textContent = (r.json && r.json.mensagem) || 'Não foi possível entrar. Tente de novo.';
        } catch (e) { m.textContent = 'Sem conexão com o servidor. Confira a internet e tente de novo.'; }
        b.disabled = false;
      };
    } else {
      var info = null;
      try { var r = await net('GET', '/api/info'); if (r.status === 200) info = r.json; } catch (e) { }
      if (info && info.nuvem) {
        // ---------- conectado na nuvem: o que passar aos celulares e o botão Sair ----------
        caixa.innerHTML = '<h2 style="margin:0;font-size:18px">Conexão</h2>' +
          '<p style="margin:0">Nos celulares (app Klistocch Campo), use:</p><div>Endereço: <b style="font-size:16px">' + esc(info.endereco) + '</b></div><div>Chave: <b style="font-size:17px">' + esc(info.chaveCampo) + '</b></div>' +
          '<div style="font-size:13px;color:var(--ink-2,#666)">' + (st.online ? 'Conectado ao servidor.' : 'Sem conexão com o servidor.') + (st.queue.length ? ' ' + st.queue.length + ' item(ns) aguardando envio.' : '') + '</div>' +
          recusadosHtml() +
          '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="kl-sair" style="' + bt + '">Sair deste computador</button><button type="button" id="kl-x" style="' + btp + '">Fechar</button></div>';
        document.body.appendChild(fundo);
        caixa.querySelector('#kl-x').onclick = fechar;
        caixa.querySelector('#kl-sair').onclick = function () { window.KlNet.sair(); };
        return;
      }
      caixa.innerHTML = '<h2 style="margin:0;font-size:18px">Conexão</h2>' +
        (info ? '<p style="margin:0">Neste computador o acesso é automático. Nos celulares (app Klistocch Campo), use:</p><div style="font-size:17px;font-weight:700">' +
          (info.ips || []).map(function (ip) { return esc(ip + ':' + info.porta); }).join('<br>') + '</div><div>Chave: <b style="font-size:17px">' + esc(info.chave) + '</b></div>'
          : (window.KL_CAMPO ? '<p style="margin:0">Digite a chave dos celulares que o escritório passou (na nuvem são 12 números).</p>' : '<p style="margin:0">Informe a chave de acesso mostrada na janela do servidor.</p>') +
            '<input id="kl-key" style="' + inp + '" inputmode="numeric" autocomplete="off" placeholder="Chave" value="' + esc(chavePc()) + '">') +
        '<div style="font-size:13px;color:var(--ink-2,#666)">' + (st.online ? 'Conectado ao servidor.' : 'Sem conexão com o servidor.') + (st.queue.length ? ' ' + st.queue.length + ' item(ns) aguardando envio.' : '') + '</div>' +
        recusadosHtml() + dicaTelaInicial() +
        '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" id="kl-x" style="' + bt + '">Fechar</button>' + (info ? '' : '<button type="button" id="kl-ok" style="' + btp + '">Conectar</button>') + '</div>';
      document.body.appendChild(fundo);
      ligaInstalar(caixa);
      caixa.querySelector('#kl-x').onclick = fechar;
      var ok = caixa.querySelector('#kl-ok');
      if (ok) ok.onclick = function () { try { localStorage.setItem('kl_chave', caixa.querySelector('#kl-key').value.trim()); } catch (e) { } st.auth = false; fechar(); tick(true); setTimeout(function () { location.reload(); }, 600); };
    }
  }

  // ---------- capacidades entregues ao programa ----------
  var user = { can: function () { return Promise.resolve(true); } };
  var downloads = {
    save: function (req) {
      return new Promise(function (ok, no) {
        try {
          var blob = req.data instanceof Blob ? req.data : new Blob([req.data], { type: 'application/octet-stream' });
          var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = req.filename; document.body.appendChild(a); a.click();
          setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000); ok({ status: 'saved' });
        } catch (e) { no({ code: 'unavailable' }); }
      });
    }
  };
  var caps = { db: db, user: user, assets: assets, downloads: downloads };
  window.claude = { use: function (n) { return Promise.resolve(caps[n] || null); } };

  // ---------- partida ----------
  (async function () {
    campoPwa();
    await abrirIdb();
    var e = await idbGet('kv', 'estado');
    if (e && e.cache) {
      COLS.forEach(function (c) { st.cache[c] = e.cache[c] || {}; });
      // cache de antes da atualização (falta alguma coleção nova): pede a lista de novo, senão o servidor não manda o que falta
      var faltaColecao = COLS.some(function (c) { return !e.cache[c]; });
      st.queue = e.queue || []; st.recusados = e.recusados || []; st.seq = faltaColecao ? 0 : (e.seq || 0); st.recorte = e.recorte || ''; st.temCache = true;
      for (var i = 0; i < st.queue.length; i++) {
        var q = st.queue[i];
        if (q.op === 'foto') { var reg = await idbGet('fotos', q.tmp); if (reg && reg.blob) st.tmp[q.tmp] = URL.createObjectURL(reg.blob); }
      }
    }
    if (st.temCache) { st.pronto = true; notificar(); }
    // a tela precisa saber se o servidor está na nuvem (login, backup, textos)
    if (!APP) net('GET', '/api/ping').then(function (r) { if (r.json && r.json.nuvem && !window.KL_NUVEM) { window.KL_NUVEM = true; try { window.dispatchEvent(new Event('kl-nuvem')); } catch (e) { } } if (r.json && r.json.versao) versaoServidor(r.json.versao); }, function () { });
    function inicia() { pill(); tick(true); setInterval(function () { tick(); }, 3000); }
    if (document.body) inicia(); else document.addEventListener('DOMContentLoaded', inicia);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(true); });
    window.addEventListener('online', function () { tick(true); });
    // se o servidor não responder de primeira, libera a tela com o que há guardado
    setTimeout(function () { if (!st.pronto) { st.pronto = true; notificar(); } }, 4000);
  })();
})();
