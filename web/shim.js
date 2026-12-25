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

  var st = { cache: { clientes: {}, projetos: {}, ocorrencias: {}, config: {}, materiais: {}, notas: {}, notasFiscais: {}, contasPagar: {}, compromissos: {}, contatosWhatsapp: {}, conversas: {}, solicitacoes: {}, aprovacoes: {}, axiordosProjetos: {}, custosPrevistos: {}, aceitesCliente: {}, medicoes: {} }, queue: [], recusados: [], seq: 0, online: false, auth: false, pronto: false, tmp: {}, temCache: false, incompleto: true, aparelho: '', rever: {}, trocadas: {}, semFoto: {}, avisouEspaco: false, semDisco: false, apagarFotos: [], falhasLeitura: {}, bancoCaiu: false, reverFalhas: 0, reverAte: 0, relerTudo: false, recusasReler: 0, recusaMotivo: '', relerFalhas: 0, relerAte: 0, aba: '', modo: '', geracao: 0, vistas: {}, filaNoDisco: false, adotaAte: 0, canal: undefined, perguntando: null, saindo: false, vivoAte: 0, adocaoFalhas: 0, adocaoSegura: false, chavesDadas: {}, fechando: false };
  var subs = [];
  // o que a tela normal lembra da nuvem (kv/tela, fora do estado()): nuvem e as permissões da última sessão
  var telaMem = { nuvem: false, sessao: null, sairPendente: false, versao: '' }; // versao: a última versão vista na nuvem, a que vai ao disco (ponto 6)
  var liberaTela = null; // a partida libera o GET /api/sessao depois de ler kv/tela
  var telaPronta = new Promise(function (ok) { liberaTela = ok; });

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
  // sem banco devolve undefined (não há foto). Erro de leitura rejeita: a fila espera e tenta de novo, não descarta.
  function idbGet(store, k) {
    return new Promise(function (ok, no) {
      if (!idb) return ok(undefined);
      try { var q = idb.transaction(store).objectStore(store).get(k); q.onsuccess = function () { ok(q.result); }; q.onerror = function () { no(new Error('leitura')); }; } catch (e) { no(e); }
    });
  }
  // devolve true só quando o banco confirmou a gravação; false em erro, abort ou sem banco
  function idbPut(store, k, v) {
    return new Promise(function (ok) {
      if (!idb) return ok(false);
      try { var t = idb.transaction(store, 'readwrite'); t.objectStore(store).put(v, k); t.oncomplete = function () { ok(true); }; t.onerror = function () { ok(false); }; t.onabort = function () { ok(false); }; } catch (e) { ok(false); }
    });
  }
  // lê o registro e grava o novo valor na mesma transação, para outra aba não gravar no meio. fn(atual) devolve o novo valor; undefined não grava.
  // true só quando o banco confirmou; false em erro, abort, sem banco ou fn que lança (a transação é desfeita)
  function idbMuda(store, k, fn) {
    return new Promise(function (ok) {
      if (!idb) return ok(false);
      try {
        var t = idb.transaction(store, 'readwrite'), loja = t.objectStore(store);
        t.oncomplete = function () { ok(true); }; t.onerror = function () { ok(false); }; t.onabort = function () { ok(false); };
        var q = loja.get(k);
        q.onerror = function () { ok(false); };
        q.onsuccess = function () {
          try { var novo = fn(q.result); if (novo !== undefined) loja.put(novo, k); }
          catch (e) { try { t.abort(); } catch (e2) { } ok(false); }
        };
      } catch (e) { ok(false); }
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
  // estado: só a cópia (o que está no servidor). A fila de cada aba vai em fila:<aba> (S2, seção 1)
  function estado() { return { cache: st.cache, seq: st.seq, recorte: st.recorte || '', aparelho: st.aparelho }; }
  function filaVazia() { return !st.queue.length && !st.recusados.length && !Object.keys(st.rever).length && !st.relerTudo; }
  // a fila desta aba; docs traz a cópia local de cada registro que a fila mexe (null = apagado), para a pendência aparecer ao reabrir
  function valorFila() {
    var docs = {};
    st.queue.forEach(function (q) {
      if (q.chave) st.vistas[q.chave] = true;
      if (!q.coll) return;
      var chaveDoc = q.coll + '/' + q.id;
      if (Object.prototype.hasOwnProperty.call(docs, chaveDoc)) return; // já copiado: não clona de novo
      var v = st.cache[q.coll] ? st.cache[q.coll][q.id] : undefined;
      docs[chaveDoc] = v === undefined ? null : clone(v);
    });
    // vivo: hora desta gravação; sem trava e sem canal, outra aba só adota a fila que não foi regravada há 120 s ou mais (S2, acerto 2; S2G, item 5). Aba fechando grava 0 (rodada E, item 3)
    return { modo: st.modo, geracao: st.geracao, queue: st.queue, recusados: st.recusados, rever: st.rever, relerTudo: st.relerTudo === true, docs: docs, vivo: st.fechando ? 0 : Date.now() };
  }
  // grava a fila desta aba e a cópia em duas transações criadas uma logo depois da outra (S2, seção 2)
  // true só quando as duas confirmaram; false em erro, sem banco, ou quando outra aba saiu (a página recarrega)
  function gravaEstado() {
    var sai = st.apagarFotos.slice(); // copia a lista antes: a foto que entrar durante a gravação não é apagada aqui
    return new Promise(function (resolver) {
      if (!idb) return resolver(false);
      var chaveFila = 'fila:' + st.aba, vazia = filaVazia(), okFila = false, okEst = false, n1 = false, n2 = false, feito = false;
      function ultima() { if (n1 && n2 && !feito) { feito = true; resolver(okFila && okEst); } }
      try {
        // T1: só a minha fila; a fila vai sozinha e primeiro
        var t1 = idb.transaction('kv', 'readwrite');
        if (vazia) t1.objectStore('kv').delete(chaveFila); else t1.objectStore('kv').put(valorFila(), chaveFila);
        t1.oncomplete = function () { if (!n1) { n1 = true; okFila = true; st.filaNoDisco = !vazia; ultima(); } };
        t1.onerror = t1.onabort = function () { if (!n1) { n1 = true; ultima(); } };
        if (t1.commit) { try { t1.commit(); } catch (e) { } }
        // T2: geração e cópia; criada logo depois da T1, roda depois dela
        var t2 = idb.transaction('kv', 'readwrite'), loja = t2.objectStore('kv');
        var gG = loja.get('geracao'), gE = loja.get('estado'), lidos = 0, saindoAqui = false;
        t2.oncomplete = function () { if (saindoAqui) { try { location.reload(); } catch (e) { } } else okEst = true; if (!n2) { n2 = true; ultima(); } };
        t2.onerror = t2.onabort = function () { if (!n2) { n2 = true; ultima(); } };
        var decide = function () {
          var dg = gG.result, dis = typeof dg === 'number' ? dg : 0;
          if (dis > st.geracao) { saindoAqui = true; st.saindo = true; loja.delete(chaveFila); return; }
          if (typeof dg !== 'number' || dis < st.geracao) loja.put(st.geracao, 'geracao');
          var e = estado(), atual = gE.result;
          if (isObjT(atual)) {
            // sobra de versão antiga (queue, recusados, rever, relerTudo): leva junto, para esta gravação não apagar o que não foi enviado
            if (Array.isArray(atual.queue) && atual.queue.length) e.queue = atual.queue;
            if (Array.isArray(atual.recusados) && atual.recusados.length) e.recusados = atual.recusados;
            if (isObjT(atual.rever) && Object.keys(atual.rever).length) e.rever = atual.rever;
            if (atual.relerTudo === true) e.relerTudo = true;
            if (typeof atual.aparelho === 'string' && RE_APARELHO_TELA.test(atual.aparelho)) e.aparelho = atual.aparelho;
          }
          loja.put(e, 'estado');
        };
        gG.onsuccess = function () { if (++lidos === 2) decide(); };
        gE.onsuccess = function () { if (++lidos === 2) decide(); };
      } catch (e) { resolver(false); }
    }).then(function (ok) {
      if (ok) sai.forEach(function (t) { var i = st.apagarFotos.indexOf(t); if (i >= 0) st.apagarFotos.splice(i, 1); idbDel('fotos', t); });
      return ok;
    });
  }
  function salvar(agora) {
    clearTimeout(tmrSalva);
    if (st.saindo) return Promise.resolve(); // saindo da sessão (nuvem): não grava mais nada neste navegador
    if (st.semDisco) return Promise.resolve(false); // o estado não foi lido nesta abertura: não grava por cima dele
    if (agora) return gravaEstado();
    tmrSalva = setTimeout(function () { gravaEstado(); }, 250);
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
    naFila: function () { return st.queue.length; },
    // quantas alterações deste documento o servidor recusou desde a data iso (a faixa da medição avisa); sessão vencida: 0
    recusadasDesde: function (colecao, id, iso) { if (st.esconde) return 0; return st.recusados.filter(function (r) { return r.coll === colecao && r.id === id && r.em >= iso; }).length; },
    // sair (nuvem): encerra a sessão e apaga a cópia dos dados guardada neste navegador
    sair: async function () {
      var pendSair = await contaPendencias();
      if (pendSair > 0 && !window.confirm(pendSair + ' alteração(ões) ainda não chegaram ao servidor e serão perdidas. Sair mesmo assim?')) return;
      if (st.semDisco && !window.confirm('Pode haver alterações guardadas neste aparelho que ainda não chegaram ao servidor. Sair apaga tudo. Sair mesmo assim?')) return;
      st.saindo = true; clearTimeout(tmrSalva);
      var saiu = false;
      try { var rs = await net('POST', '/api/sair', '{}', 'application/json', 10000); saiu = !!rs && rs.status === 200; } catch (e) { }
      try { await idbSair(); await idbLimpar('fotos'); } catch (e) { }
      // a ressalva de texto da janela de conferir não sobrevive a sair
      try { sessionStorage.removeItem('kl_med_ress'); } catch (e) { }
      // na tela normal, sem 200 do servidor a sessão pode continuar valendo: a marca faz a tela repetir o sair antes de buscar dados (contrato M2b, ponto 2)
      // na nuvem, sair com 200 deixa o registro sem sessão (ponto 8); sem 200, a marca faz a tela repetir o sair (ponto 2). Instalação local: sem registro
      if (telaNormal()) { try { if (!telaMem.nuvem) await idbDel('kv', 'tela'); else await idbPut('kv', 'tela', regTela(!saiu)); } catch (e) { } }
      location.reload();
    },
    api: function (m, p, obj) {
      // permissões na tela normal: a resposta da rede, ou a guardada quando não há rede (contrato M2b, ponto 3)
      // tela normal: todo pedido espera a leitura de kv/tela e a marca de sair (naTela, ponto 4). Campo e app: sem espera
      var corpo = obj == null ? undefined : JSON.stringify(obj);
      if (!telaNormal()) return net(m, p, corpo, 'application/json', 60000);
      return naTela(function () {
        if (m === 'GET' && p === '/api/sessao') return sessaoApi();
        return net(m, p, corpo, 'application/json', 60000);
      });
    },
    // envia um arquivo do projeto (SketchUp, PDF, imagem) direto para o servidor
    enviar: function (arquivo) { return naTela(function () { return net('POST', '/api/arquivo?nome=' + encodeURIComponent(arquivo.name || 'arquivo'), arquivo, arquivo.type || 'application/octet-stream', 30 * 60000); }); },
    // envia o projeto do Axiordos (.axarq) como versão nova: o servidor guarda, confere a base e decide (contrato M1-B)
    enviarAxiordos: function (arquivo, projetoId, base, substituir) { return naTela(function () { return net('POST', '/api/axiordos/versao?projetoId=' + encodeURIComponent(projetoId) + '&base=' + encodeURIComponent(base || '') + (substituir ? '&substituir=1' : ''), arquivo, 'application/octet-stream', 30 * 60000); }); },
    texto: function (caminho, txt, tipo) { return naTela(function () { return net('POST', caminho, txt, tipo || 'text/plain', 60000); }); },
    // endereço de um GET do servidor aberto em outra aba (DANFE, XML): leva a chave do escritório quando não é o próprio servidor
    url: function (p) { var k = APP ? '' : chavePc(); return p + (k ? (p.indexOf('?') < 0 ? '?' : '&') + 'k=' + encodeURIComponent(k) : ''); },
    // o app avisa quando terminou de abrir um arquivo: 'ok', 'erro' (sem conexão) ou 'semapp'
    arquivo: function (id, estado) { try { document.dispatchEvent(new CustomEvent('kl-arquivo', { detail: { id: id, estado: estado } })); } catch (e) { } }
  };
  var achouCb = null;
  // pedidos da tela normal esperam kv/tela e a marca de sair (contrato M2b, correções 4, pontos 4 e 6); campo e app não esperam
  function naTela(fazer) {
    if (!telaNormal()) return fazer();
    return telaPronta.then(function () {
      if (telaMem.sairPendente) throw new Error('sem conexão');
      return fazer();
    });
  }
  // gravação recusada por sessão vencida (correções 5, ponto 5): o aviso diz se falta internet ou se os dados ainda não chegaram
  function recusaSemDados() {
    var texto = (st.auth || (typeof navigator !== 'undefined' && navigator.onLine === false)) ? 'Entre com internet antes de alterar. Nada foi gravado.' : 'Os dados ainda não chegaram do servidor. Nada foi gravado; tente de novo em instantes.';
    avisoTela(texto, 8000);
    return new Error('sem sessão');
  }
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
  function docsDe(c) { if (st.esconde) return []; return Object.keys(st.cache[c]).map(function (id) { return mkDoc(c, id); }); }
  function mkDoc(c, id) {
    var v = st.esconde ? undefined : st.cache[c][id]; // sessão vencida (ponto 4): a cópia fica no aparelho, mas não aparece
    return { id: id, exists: v != null, data: function () { return clone(v); } };
  }
  function notificar(cols) {
    if (!st.pronto) return;
    subs.slice().forEach(function (s) {
      if (cols && cols.indexOf(s.c) < 0) return;
      try {
        if (s.id) s.cb(mkDoc(s.c, s.id));
        else s.cb({ docs: docsDe(s.c), metadata: { fromCache: !st.online, hasPendingWrites: st.queue.length > 0, incompleto: !!(st.incompleto || st.esconde) } });
      } catch (e) { console.error(e); }
    });
  }
  function sub(c, id, cb) {
    var o = { c: c, id: id, cb: cb };
    subs.push(o);
    if (st.pronto) setTimeout(function () { if (subs.indexOf(o) >= 0) { try { o.id ? cb(mkDoc(c, id)) : cb({ docs: docsDe(c), metadata: { incompleto: !!(st.incompleto || st.esconde) } }); } catch (e) { console.error(e); } } }, 0);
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
  // ---------- ficha de medição: a fila do aparelho (contrato M2a2) ----------
  // Só a coleção `medicoes`. A fila leva só o que mudou em relação à cópia do aparelho; o servidor (servidor/medicao.js)
  // confere tudo e decide o conflito por campo. As outras coleções não passam por aqui.
  var PRE_REVER = 'medicoes/';
  var RE_FOTO_SERVIDOR = /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/;
  var RE_APARELHO_TELA = /^[a-z0-9]{16}$/;
  // a tela pode mandar o item inteiro: estes nomes nunca contam como mudança e não vão para a fila nem para a cópia
  var MED_DA_TELA = ['rev', 'em', 'por', 'origem', 'antes'];
  // vão para a fila, não para a cópia
  var MED_SO_FILA = ['revVista', 'aparelho', 'resolvido', 'medidoEm', 'vistos'];
  // como o temConteudo do servidor: o que não é medida (o apagado também não conta)
  var MED_NAO_CONTA = ['t', 'rot', 'de', 'ate', 'tipo', 'apagado'];

  function sorteiaAparelho() {
    var a = new Uint8Array(16); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join('');
  }
  function isObjT(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function temChave(o, k) { return isObjT(o) && Object.prototype.hasOwnProperty.call(o, k); }
  function inteiroNaoNeg(v) { return typeof v === 'number' && v % 1 === 0 && v >= 0; }
  function campoDaTela(c) { return MED_DA_TELA.indexOf(c) < 0 && MED_SO_FILA.indexOf(c) < 0; }
  // null e (apagado) false valem "sem valor", como no servidor
  function valorMed(c, v) {
    if (v === null || v === undefined || v === '') return undefined; // texto vazio vale sem valor, como no servidor
    if (c === 'apagado' && v === false) return undefined;
    return v;
  }
  function igualMed(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    var ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every(function (k) { return Object.prototype.hasOwnProperty.call(b, k) && igualMed(a[k], b[k]); });
  }
  function muda(c, raw, base) { return !igualMed(valorMed(c, raw[c]), valorMed(c, base ? base[c] : undefined)); }
  function temConteudoTela(raw) {
    return Object.keys(raw).some(function (c) {
      return campoDaTela(c) && MED_NAO_CONTA.indexOf(c) < 0 && raw[c] !== null && raw[c] !== undefined;
    });
  }
  function acabamentoJunto(base, novo) {
    var out = clone(base) || {};
    Object.keys(novo).forEach(function (k) { if (novo[k] !== null && novo[k] !== undefined) out[k] = novo[k]; });
    return out;
  }
  function acabamentoMudou(atual, novo) { return !igualMed(acabamentoJunto(atual, novo), atual || {}); }
  // acabamento: só os subcampos que mudaram (o servidor junta por dentro). null não limpa, como acabamentoJunto
  function acabamentoMudadoDe(atual, novo) {
    var out = {};
    Object.keys(novo).forEach(function (k) {
      if (novo[k] !== null && novo[k] !== undefined && !igualMed(novo[k], (atual || {})[k])) out[k] = clone(novo[k]);
    });
    return out;
  }

  // um item da tela contra a cópia. Devolve { fila, copia }, ou null se o item não entra na fila
  function medItem(raw, at, aparelho, agora) {
    var t = raw.t !== undefined && raw.t !== null ? raw.t : (at ? at.t : undefined);
    if (!at && (t === undefined || (t === 'foto' && typeof raw.foto !== 'string'))) return null; // item sem t, ou foto sem foto, que não está na cópia: o servidor recusaria a gravação inteira
    var campos = Object.keys(raw).filter(campoDaTela);
    // volta: item apagado (que não é foto) recebe medida nova sem mandar o apagado: o apagado sai (como o servidor)
    var volta = !!at && at.apagado === true && t !== 'foto' && !temChave(raw, 'apagado') && temConteudoTela(raw);
    // item apagado ou novo manda tudo o que a tela mandou; item vivo manda só o que mudou
    var cheia = !at || at.apagado === true;
    var mud = campos.filter(function (c) { return c !== 't' && muda(c, raw, at); });
    var resolvido = Array.isArray(raw.resolvido) ? raw.resolvido : null;
    if (at && !mud.length && !resolvido && !volta) return null;
    // campo resolvido leva o valor escolhido mesmo igual ao da cópia: um colega pode ter gravado outro sem este aparelho saber (contrato M5)
    var vai = function (c) { return mud.indexOf(c) >= 0 || (!!resolvido && resolvido.indexOf(c) >= 0); };
    var envia = (cheia ? campos : campos.filter(vai)).filter(function (c) { return c !== 't'; });
    // vão e ponto: o tipo só vai se mudou, se foi resolvido ou se a cópia ainda não tem rev (senão desfaria a troca de um colega)
    if ((t === 'vao' || t === 'ponto') && !vai('tipo') && at && typeof at.rev === 'number') envia = envia.filter(function (c) { return c !== 'tipo'; });
    var fila = {};
    envia.forEach(function (c) { fila[c] = raw[c]; });
    // cópia sem rev (criada sem rede e ainda não gravada): o tipo vai sempre, o da tela ou o da cópia
    if ((t === 'vao' || t === 'ponto') && at && typeof at.rev !== 'number' && fila.tipo === undefined) {
      var tipoCop = raw.tipo !== undefined && raw.tipo !== null ? raw.tipo : at.tipo;
      if (tipoCop !== undefined) fila.tipo = tipoCop;
    }
    if (t !== undefined) fila.t = t;
    if (t === 'diagonal') {
      ['de', 'ate'].forEach(function (c) {
        var v = raw[c] !== undefined ? raw[c] : (at ? at[c] : undefined);
        if (v !== undefined && v !== null) fila[c] = v;
      });
    }
    fila.revVista = inteiroNaoNeg(raw.revVista) ? raw.revVista : (inteiroNaoNeg(raw.rev) ? raw.rev : (at && inteiroNaoNeg(at.rev) ? at.rev : 0));
    fila.aparelho = aparelho;
    fila.medidoEm = typeof raw.medidoEm === 'string' && raw.medidoEm !== (at ? at.medidoEm : undefined) ? raw.medidoEm : agora;
    if (resolvido) fila.resolvido = raw.resolvido;
    // cópia: junta o que a tela mandou; rev, origem, em, por e antes ficam como estão
    var copia = clone(at) || {};
    campos.forEach(function (c) {
      var v = valorMed(c, raw[c]);
      if (v === undefined) delete copia[c]; else copia[c] = clone(raw[c]);
    });
    if (t !== undefined) copia.t = t;
    if (volta) delete copia.apagado;
    if (resolvido && Array.isArray(copia.antes)) {
      // só as linhas que a tela já viu (rev menor ou igual à revVista), como o servidor (rev que não é inteiro vale 0)
      copia.antes = copia.antes.filter(function (l) { return !(l && resolvido.indexOf(l.campo) >= 0 && (inteiroNaoNeg(l.rev) ? l.rev : 0) <= fila.revVista); });
      if (!copia.antes.length) delete copia.antes;
    }
    return { fila: fila, copia: copia };
  }

  // gravação da ficha (coleção medicoes): a fila leva o que mudou; a cópia do aparelho recebe o que a tela mandou
  function escreverMedicao(op, id, dados) {
    if (!st.aparelho) st.aparelho = sorteiaAparelho();
    var d = clone(dados);
    if (!isObjT(d)) d = {};
    var agora = new Date().toISOString();
    var doc = clone(st.cache.medicoes[id]) || {};
    var camposComodo = Object.keys(d).filter(function (c) { return c.indexOf('i_') !== 0 && campoDaTela(c); });
    // cômodo ainda não confirmado (cópia sem v): vão todos os campos como a tela mandou; senão, só os que mudaram
    var semV = doc.v === undefined;
    var mudaComodo = semV ? camposComodo : camposComodo.filter(function (c) {
      if (c === 'acabamento' && isObjT(d.acabamento)) return acabamentoMudou(doc.acabamento, d.acabamento);
      return muda(c, d, doc);
    });
    var fila = {};
    var copiaItens = {};
    var nItens = 0;
    Object.keys(d).forEach(function (k) {
      if (k.indexOf('i_') !== 0) return;
      var raw = d[k];
      if (!isObjT(raw)) { fila[k] = raw; nItens++; return; }
      if (typeof raw.foto === 'string' && raw.foto.indexOf('tmp-') === 0 && st.trocadas[raw.foto] !== undefined) {
        // a foto já subiu (nome do servidor) ou não vai subir (o item não entra)
        if (st.trocadas[raw.foto] === '') { if (st.semFoto[raw.foto]) avisoTela(st.semFoto[raw.foto], 8000); return; }
        raw.foto = st.trocadas[raw.foto];
      }
      var r = medItem(raw, isObjT(doc[k]) ? doc[k] : undefined, st.aparelho, agora);
      if (!r) return;
      fila[k] = r.fila; copiaItens[k] = r.copia; nItens++;
    });
    if (!mudaComodo.length && !nItens) return Promise.resolve();
    var vistos = null;
    if (d.excluido === true) {
      vistos = {};
      Object.keys(doc).forEach(function (k) { if (k.indexOf('i_') === 0 && isObjT(doc[k]) && inteiroNaoNeg(doc[k].rev)) vistos[k] = doc[k].rev; });
    }
    var dados2 = {};
    mudaComodo.forEach(function (c) {
      // acabamento: só os subcampos que mudaram; cômodo sem v, vai como a tela mandou
      dados2[c] = (c === 'acabamento' && isObjT(d.acabamento) && !semV) ? acabamentoMudadoDe(doc.acabamento, d.acabamento) : d[c];
    });
    Object.keys(fila).forEach(function (k) { dados2[k] = fila[k]; });
    if (vistos) { dados2.aparelho = st.aparelho; dados2.vistos = vistos; }
    camposComodo.forEach(function (c) {
      if (c === 'acabamento' && isObjT(d.acabamento)) { doc.acabamento = acabamentoJunto(doc.acabamento, d.acabamento); return; }
      var v = valorMed(c, d[c]);
      if (v === undefined) delete doc[c]; else doc[c] = clone(d[c]);
    });
    Object.keys(copiaItens).forEach(function (k) { doc[k] = copiaItens[k]; });
    st.queue.push({ op: op, coll: 'medicoes', id: id, data: dados2, chave: novaChave(), em: new Date().toISOString() });
    st.cache.medicoes[id] = doc;
    var gravado = salvar(true).then(function (ok) { if (ok === false) avisoEspaco(); return ok; });
    notificar(['medicoes']); pill(); setTimeout(function () { tick(true); }, 50);
    return gravado;
  }

  // a foto não vai subir (recusada, sumida ou apagada antes de subir). Tira o item dela da cópia e de toda gravação de
  // medição da fila (o que sobra vazio sai da fila), e tira o nome de fotosAdd e fotos. Nunca recria item da fila.
  // aviso '' não avisa; com item de medição afetado, avisa uma vez.
  function esquecerFoto(tmp, aviso) {
    st.trocadas[tmp] = '';
    st.semFoto[tmp] = aviso || '';
    st.queue.forEach(function (o) {
      if (!isObjT(o.data)) return;
      ['fotosAdd', 'fotos'].forEach(function (k) { if (Array.isArray(o.data[k])) o.data[k] = o.data[k].filter(function (x) { return x !== tmp; }); });
    });
    var marcados = {};
    var marca = function (cid, k) { marcados[cid] = marcados[cid] || {}; marcados[cid][k] = true; };
    var docs = st.cache.medicoes;
    Object.keys(docs).forEach(function (cid) {
      var doc = docs[cid];
      if (!isObjT(doc)) return;
      Object.keys(doc).forEach(function (k) { if (k.indexOf('i_') === 0 && isObjT(doc[k]) && doc[k].foto === tmp) marca(cid, k); });
    });
    st.queue.forEach(function (o) {
      if (o.coll !== 'medicoes' || !isObjT(o.data)) return;
      Object.keys(o.data).forEach(function (k) { if (k.indexOf('i_') === 0 && isObjT(o.data[k]) && o.data[k].foto === tmp) marca(o.id, k); });
    });
    var teve = false;
    Object.keys(marcados).forEach(function (cid) {
      var chaves = Object.keys(marcados[cid]);
      teve = true;
      chaves.forEach(function (k) { if (isObjT(docs[cid])) delete docs[cid][k]; });
      st.queue.forEach(function (o) {
        if (o.coll === 'medicoes' && o.id === cid && isObjT(o.data)) chaves.forEach(function (k) { delete o.data[k]; });
      });
    });
    for (var i = st.queue.length - 1; i >= 0; i--) {
      var o2 = st.queue[i];
      if (o2.coll === 'medicoes' && isObjT(o2.data) && !Object.keys(o2.data).some(function (k) { return k !== 'aparelho' && k !== 'vistos'; })) st.queue.splice(i, 1);
    }
    if (teve && aviso) avisoTela(aviso, 8000);
    if (teve) notificar(['medicoes']); // a tela vê a ficha sem o item
    return teve;
  }

  // tira da fila esta gravação (por identidade). false se ela já não estava (apagada durante o envio)
  function tirar(q) {
    var i = st.queue.indexOf(q);
    if (i < 0) return false;
    if (q.chave) st.vistas[q.chave] = true;
    st.queue.splice(i, 1);
    return true;
  }
  function temMedicaoNaFila() { return st.queue.some(function (o) { return o.coll === 'medicoes'; }); }
  function pedirRever(id) { st.rever[PRE_REVER + id] = 1; }
  // cômodo com medida de outro aparelho que esta tela pulou: pede o documento de volta ao servidor, uma vez
  // depois de falha, espera 30 s, 1 min e 5 min (teto) antes de pedir de novo; sucesso zera. window.KL_REVER_ESPERA (ms) só para teste
  var ESPERA_REVER = [30000, 60000, 300000];
  async function buscarRever() {
    var chaves = Object.keys(st.rever).filter(function (k) { return k.indexOf(PRE_REVER) === 0 && !temPendente('medicoes', k.slice(PRE_REVER.length)); });
    if (!chaves.length) return;
    if (Date.now() < st.reverAte) return; // ainda na espera depois de falha
    var ra = null;
    try { ra = await net('GET', '/api/all', undefined, undefined, 60000); } catch (e) { ra = null; }
    if (!ra || ra.status !== 200 || !ra.json || !ra.json.cols) { // falhou: fica para a próxima volta, depois de uma espera
      var esperas = window.KL_REVER_ESPERA || ESPERA_REVER;
      st.reverFalhas++;
      st.reverAte = Date.now() + esperas[Math.min(st.reverFalhas, esperas.length) - 1];
      return;
    }
    st.reverFalhas = 0; st.reverAte = 0;
    var srv = ra.json.cols.medicoes;
    if (!isObjT(srv)) srv = {}; // resposta sem medicoes: as cópias desses cômodos saem abaixo
    chaves.forEach(function (k) {
      var id = k.slice(PRE_REVER.length);
      if (temPendente('medicoes', id)) return; // digitada durante o pedido: a cópia fica, a chave continua em rever
      if (temChave(srv, id)) st.cache.medicoes[id] = srv[id]; else delete st.cache.medicoes[id];
      delete st.rever[k];
    });
    await salvar(true);
    notificar(['medicoes']);
  }
  // lista inteira: cômodo com gravação na fila fica em rever; o que não tem gravação já veio do servidor
  function revisaRever(novo) {
    var ids = Object.keys(st.cache.medicoes).concat(Object.keys(novo), Object.keys(st.rever).map(function (k) { return k.slice(PRE_REVER.length); }));
    ids.forEach(function (id) { if (temPendente('medicoes', id)) pedirRever(id); else delete st.rever[PRE_REVER + id]; });
  }

  function escrever(op, c, id, data) {
    // sessão vencida (ponto 1): a cópia está escondida; sem esta guarda, a tela acharia que o registro não existe e gravaria por cima dele
    if (st.esconde) return Promise.reject(recusaSemDados());
    if (c === 'medicoes' && op !== 'delete') return escreverMedicao(op, id, data);
    if (op === 'delete') delete st.cache[c][id];
    else if (op === 'set') st.cache[c][id] = clone(mesclarFotos({}, data));
    else st.cache[c][id] = Object.assign({}, st.cache[c][id] || {}, clone(mesclarFotos(st.cache[c][id], data)));
    st.queue.push({ op: op, coll: c, id: id, data: op === 'delete' ? null : clone(data), chave: novaChave(), em: new Date().toISOString() });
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
  // aviso de espaço: uma vez por abertura da tela. Sem banco nenhum, o aviso é outro. Sem leitura do disco nesta abertura,
  // o que se faz agora não fica guardado: o aviso manda fechar e abrir a tela de novo
  function avisoEspaco() {
    if (st.saindo) return;
    if (st.avisouEspaco) return;
    st.avisouEspaco = true;
    if (st.semDisco) { avisoTela('O que você fizer agora não fica guardado neste aparelho. Feche e abra a tela de novo.', 10000); return; }
    avisoTela(idb ? 'Este aparelho está sem espaço. Não feche a tela até tudo ser enviado.' : 'Este navegador não guarda dados. Não feche a tela até tudo ser enviado.', 10000);
  }
  async function trocaTmp(tmp, real) {
    st.trocadas[tmp] = real;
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
    var gravou = await salvar(true);
    notificar(tocadas);
    if (gravou) return idbDel('fotos', tmp);
    // o estado não gravou: a foto fica no aparelho e sai na próxima gravação do estado que der certo
    st.apagarFotos.push(tmp);
    if (temMedicaoNaFila()) avisoEspaco();
  }
  var assets = {
    upload: async function (blob, opts) {
      if (st.esconde) throw recusaSemDados(); // sessão vencida (ponto 1)
      var tipo = (blob && blob.type) || (opts && opts.type) || 'image/jpeg';
      // a mesma chave vai em toda tentativa (envio direto e fila): se a resposta se perder, o servidor acha a foto que já gravou
      var chave = novaChave();
      // primeiroNoAparelho (ficha de medição): não tenta o envio direto; a foto vai para o aparelho e para a fila
      var primeiro = !!(opts && opts.primeiroNoAparelho);
      if (!primeiro && st.online && !st.auth) {
        try {
          var r = await net('POST', APP ? '/api/foto?xop=' + chave : '/api/foto', blob, tipo, 25000, { 'x-op': chave });
          if (r.status === 200 && r.json && r.json.id) return { id: r.json.id };
        } catch (e) { st.online = false; pill(); }
      }
      var tmp = 'tmp-' + novoId();
      var guardou = await idbPut('fotos', tmp, { blob: blob, type: tipo });
      if (primeiro && !guardou) {
        // o aparelho não guardou (cheio ou janela anônima): com rede, manda agora; sem rede, não aceita a foto
        var rd = null;
        if (st.online && !st.auth) {
          try { rd = await net('POST', APP ? '/api/foto?xop=' + chave : '/api/foto', blob, tipo, 25000, { 'x-op': chave }); }
          catch (e) { rd = null; st.online = false; pill(); }
        }
        if (rd && rd.status === 200 && rd.json && rd.json.id) return { id: rd.json.id };
        if (rd && recusaDefinitiva(rd.status)) throw new Error((rd.json && (rd.json.mensagem || rd.json.erro)) || 'O servidor recusou a foto.');
        throw new Error('Não consegui guardar a foto neste aparelho. Libere espaço e tente de novo.');
      }
      st.tmp[tmp] = URL.createObjectURL(blob);
      st.queue.push({ op: 'foto', tmp: tmp, chave: chave, em: new Date().toISOString() });
      var gravouFoto = await salvar(true); pill();
      if (primeiro && gravouFoto === false) avisoEspaco(); // a foto foi para a fila sem o estado gravado
      if (primeiro) setTimeout(function () { tick(true); }, 50); // sobe logo, sem a tela esperar
      return { id: tmp };
    },
    delete: async function (id) {
      if (st.esconde) throw recusaSemDados(); // sessão vencida (ponto 1)
      id = String(id);
      // tmp- que já subiu: apaga pelo nome que o servidor deu
      if (id.indexOf('tmp-') === 0 && st.trocadas[id]) id = st.trocadas[id];
      if (id.indexOf('tmp-') === 0) {
        esquecerFoto(id, '');
        st.queue = st.queue.filter(function (q) { return q.tmp !== id; });
        if (st.tmp[id]) { try { URL.revokeObjectURL(st.tmp[id]); } catch (e) { } delete st.tmp[id]; }
        await idbDel('fotos', id); salvar(); pill(); return;
      }
      st.queue.push({ op: 'fotodel', id: id, chave: novaChave(), em: new Date().toISOString() }); salvar(true); setTimeout(function () { tick(true); }, 50);
    }
  };
  window.arquivoUrl = function (id, nome, baixar) {
    if (APP) return '/arquivo/' + encodeURIComponent(id);
    var k = chavePc();
    return '/arquivo/' + encodeURIComponent(id) + '?nome=' + encodeURIComponent(nome || id) + (baixar ? '&baixar=1' : '') + (k ? '&k=' + encodeURIComponent(k) : '');
  };
  window.blobUrl = function (id) {
    id = String(id || '');
    if (id.indexOf('tmp-') === 0 && st.trocadas[id]) id = st.trocadas[id];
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
  // ponto 3: recusa de set, update ou delete. A releitura inteira acontece com a fila vazia; o aviso guarda a contagem e o motivo da última
  function contaRecusa(motivo) { st.recusasReler++; st.recusaMotivo = motivo ? String(motivo) : ''; }
  // um aviso só por volta, depois da releitura (ponto 3)
  function avisaRecusas() {
    var n = st.recusasReler, motivo = st.recusaMotivo;
    st.recusasReler = 0; st.recusaMotivo = '';
    if (n !== 1) { avisoTela(n + ' alterações não foram aceitas pelo servidor. A tela voltou ao que está gravado; veja em Conexão.', 10000); return; }
    var frase = motivo ? (motivo.slice(-1) === '.' ? motivo : motivo + '.') : 'o servidor não aceitou a alteração.';
    avisoTela('Não gravado: ' + frase + ' A tela voltou ao que está no servidor.', 10000);
  }
  async function recusar(q, r) {
    var mot = (r.json && (r.json.mensagem || r.json.erro)) || '';
    var item = { em: new Date().toISOString(), status: r.status, motivo: mot, op: q.op, coll: q.coll, id: q.id, data: clone(q.data) };
    // o que já não estava na fila (apagado durante o envio) não entra em "não aceitos"
    var estava = tirar(q);
    if (q.op === 'foto') {
      item.foto = q.tmp; // a foto continua guardada no aparelho; o item dela sai da ficha e dos próximos envios
      esquecerFoto(q.tmp, 'Uma foto não foi aceita e saiu da ficha. Ela continua guardada neste aparelho.');
    }
    if (q.coll === 'medicoes' && q.op !== 'foto') {
      var semComodo = !!r.json && (r.json.erro === 'nao_encontrado' || r.json.erro === 'projeto');
      var irmas = [];
      if (semComodo) {
        // cômodo ou projeto que não existe mais: as gravações deste cômodo na fila saem e viram uma entrada só
        for (var i = st.queue.length - 1; i >= 0; i--) {
          if (st.queue[i].coll === 'medicoes' && st.queue[i].id === q.id) { irmas.unshift(st.queue[i]); st.queue.splice(i, 1); }
        }
        if (irmas.length) estava = true;
        item.data = [clone(q.data)].concat(irmas.map(function (x) { return clone(x.data); }));
      }
      var saindo = [q.data].concat(irmas.map(function (x) { return x.data; }));
      var fotos = {};
      saindo.forEach(function (dados) {
        if (!isObjT(dados)) return;
        Object.keys(dados).forEach(function (k) { if (k.indexOf('i_') === 0 && isObjT(dados[k]) && typeof dados[k].foto === 'string') fotos[dados[k].foto] = true; });
      });
      Object.keys(fotos).forEach(function (f) {
        // foto que outra gravação da fila ainda cita fica
        if (st.queue.some(function (o) { return isObjT(o.data) && JSON.stringify(o.data).indexOf(f) >= 0; })) return;
        if (RE_FOTO_SERVIDOR.test(f)) {
          // foto com nome do servidor que só estas gravações citavam: vai para a lixeira (o servidor recusa se ainda estiver em uso)
          if (!st.queue.some(function (o) { return o.op === 'fotodel' && o.id === f; })) st.queue.push({ op: 'fotodel', id: f, chave: novaChave(), em: new Date().toISOString() });
        } else if (semComodo && f.indexOf('tmp-') === 0) {
          // tmp- que só estas gravações citavam: sai da fila e continua guardada no aparelho
          for (var j = st.queue.length - 1; j >= 0; j--) { if (st.queue[j].op === 'foto' && st.queue[j].tmp === f) st.queue.splice(j, 1); }
        }
      });
      pedirRever(q.id);
      if (estava) avisoTela('Medida não gravada: ' + (mot || 'o servidor recusou.'), 10000);
    }
    if (estava) {
      st.recusados.push(item);
      if (st.recusados.length > 100) st.recusados.splice(0, st.recusados.length - 100);
    }
    // ponto 3: set, update ou delete recusado faz a tela reler tudo (medicoes usa rever; o 409 e o compromisso decidem abaixo).
    // A marca vai antes do primeiro salvar: se a aba fecha agora, a releitura fica para a próxima abertura (rodada B, ponto 2)
    var reler = q.coll !== 'medicoes' && (q.op === 'set' || q.op === 'update' || q.op === 'delete');
    var jaMarcado = st.relerTudo;
    // o aviso único conta só as recusas que ainda não avisaram: não o 409 versao, nem compromisso (já avisam; gcal é gravação automática)
    var conta = q.coll !== 'compromissos';
    if (reler) st.relerTudo = true;
    await salvar(true);
    if (r.status === 409 && r.json && r.json.erro === 'versao') {
      conta = false;
      // a tela passa a mostrar o que está no servidor (se nada mais deste registro espera envio)
      if (q.coll && st.cache[q.coll] && !temPendente(q.coll, q.id)) { if (r.json.atual == null) delete st.cache[q.coll][q.id]; else st.cache[q.coll][q.id] = r.json.atual; reler = false; if (!jaMarcado) st.relerTudo = false; await salvar(true); notificar([q.coll]); }
      avisoTela('Não gravado: ' + (r.json.mensagem || 'este registro mudou enquanto você editava.') + ' A tela foi atualizada com o que está no servidor.', 10000);
    } else if (q.coll === 'compromissos' && !(q.op === 'update' && q.data && Object.keys(q.data).length === 1 && 'gcal' in q.data)) {
      // compromisso recusado (sem permissão ou inválido): avisa e pede tudo de novo ao servidor (a tela volta ao que está lá)
      avisoTela('Não gravado: ' + ((r.json && r.json.mensagem) || 'o servidor recusou o compromisso.'), 10000);
      if (!temPendente(q.coll, q.id)) {
        try {
          var ra = await net('GET', '/api/all');
          var srv = ra.status === 200 && ra.json && ra.json.cols ? ra.json.cols.compromissos : null;
          if (srv) { if (srv[q.id]) st.cache.compromissos[q.id] = srv[q.id]; else delete st.cache.compromissos[q.id]; reler = false; if (!jaMarcado) st.relerTudo = false; await salvar(true); notificar(['compromissos']); }
        } catch (e) { }
      }
    }
    // só a recusa que não avisou entra no aviso único da volta; o motivo é só a mensagem do servidor
    if (reler && conta) contaRecusa((r.json && r.json.mensagem) || '');
  }
  async function enviarFila() {
    if (st.saindo) return false;
    while (st.queue.length) {
      var q = st.queue[0], r;
      try {
        if (q.op === 'foto') {
          if (st.bancoCaiu) { await abrirIdb(); st.bancoCaiu = !idb; if (!idb) return false; await salvar(true); } // o banco caiu: tenta abrir de novo; se abriu, leva ao disco o que ficou só na memória
          var reg;
          try { reg = await idbGet('fotos', q.tmp); } catch (errLeitura) {
            // erro de leitura não é foto sumida: espera; na 10ª seguida, vê se o banco ainda lê o estado
            var seguidas = (st.falhasLeitura[q.tmp] || 0) + 1;
            st.falhasLeitura[q.tmp] = seguidas;
            if (seguidas < 10) return false;
            var leEstado = true;
            try { await idbGet('kv', 'estado'); } catch (e2) { leEstado = false; }
            if (!leEstado) { idb = null; await abrirIdb(); st.bancoCaiu = !idb; st.falhasLeitura[q.tmp] = 0; return false; }
            // só este registro não lê: a foto sai da ficha e a gravação vai para não aceitos; o blob fica no aparelho
            delete st.falhasLeitura[q.tmp];
            esquecerFoto(q.tmp, 'Uma foto não pôde ser lida neste aparelho e saiu da ficha.');
            tirar(q);
            st.recusados.push({ em: new Date().toISOString(), status: 0, motivo: 'foto ilegível neste aparelho', op: 'foto', foto: q.tmp, data: null });
            if (st.recusados.length > 100) st.recusados.splice(0, st.recusados.length - 100);
            await salvar(true); pill(); continue;
          }
          delete st.falhasLeitura[q.tmp];
          if (!reg) { esquecerFoto(q.tmp, 'Uma foto não estava mais neste aparelho e saiu da ficha.'); tirar(q); await salvar(true); continue; }
          // item antigo sem chave ganha uma e guarda antes do envio; toda tentativa manda a mesma
          if (!q.chave) { q.chave = novaChave(); await salvar(true); }
          r = await net('POST', APP ? '/api/foto?xop=' + q.chave : '/api/foto', reg.blob, reg.type, 40000, { 'x-op': q.chave });
          if (r.status === 200 && r.json && r.json.id) { if (!tirar(q)) st.queue.push({ op: 'fotodel', id: r.json.id, chave: novaChave(), em: new Date().toISOString() }); await trocaTmp(q.tmp, r.json.id); continue; }
        } else if (q.op === 'fotodel') {
          r = await net('DELETE', '/api/foto/' + encodeURIComponent(q.id));
          if (!esperarETentar(r.status)) { tirar(q); await salvar(true); continue; }
        } else {
          // fila de antes da chave de operação: ganha uma agora e guarda (as próximas tentativas mandam a mesma)
          if (!q.chave) { q.chave = novaChave(); await salvar(true); }
          var extra = q.versao != null ? { 'x-op': q.chave, 'x-versao': String(q.versao) } : { 'x-op': q.chave };
          r = await net('POST', APP ? '/api/op?xop=' + q.chave : '/api/op', JSON.stringify({ op: q.op, coll: q.coll, id: q.id, data: q.data }), 'application/json', undefined, extra);
          if (r.status === 200) { if (q.coll === 'medicoes' && r.json && r.json.v !== r.json.seq) pedirRever(q.id); tirar(q); await salvar(true); continue; }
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
    if (!st.cache[o.coll]) return; // coleção que esta tela não guarda
    if (temPendente(o.coll, o.id)) { if (o.coll === 'medicoes') pedirRever(o.id); return; } // a mudança de outro aparelho espera em rever
    if (o.doc == null) delete st.cache[o.coll][o.id]; else st.cache[o.coll][o.id] = o.doc;
    if (o.coll === 'medicoes') delete st.rever[PRE_REVER + o.id];
  }
  async function buscar(desde) {
    var r = await net('GET', '/api/changes?since=' + (desde != null ? desde : st.seq), undefined, undefined, desde != null ? 60000 : undefined);
    if (r.status === 401) {
      // na nuvem a tela do escritório entra com usuário e senha; no computador, com a chave
      // o marceneiro pelo link (?campo) entra com a chave de 12 números, nunca com usuário e senha
      st.auth = true; st.online = false; st.login = !APP && !window.KL_CAMPO && !!(r.json && r.json.erro === 'login');
      // na nuvem, sem sessão a tela não mostra a cópia guardada neste navegador (se não há nada esperando envio, apaga)
      if (st.login && !st.queue.length && COLS.some(function (c) { return Object.keys(st.cache[c]).length; })) {
        COLS.forEach(function (c) { st.cache[c] = {}; }); st.seq = 0; st.temCache = false; st.incompleto = true;
        if (!st.semDisco) apagaEstadoSemFila(); notificar(); // sem leitura do disco nesta abertura, o que está guardado não se apaga
      }
      if (st.login) sessaoApagar(); // a sessão guardada era de quem saiu; o aparelho continua sendo da nuvem
      if (!pediuChave) { pediuChave = true; setTimeout(conexao, 300); }
      return;
    }
    if (r.status !== 200 || !r.json) throw new Error('resposta');
    st.auth = false; st.login = false; // com 200 a entrada já não pede usuário e senha (correções 5, ponto 7)
    // a conexão voltou (pontos 5 e 6): as permissões guardadas são conferidas com o servidor, e o ping que falhou repete uma vez
    var voltou = !st.online;
    if (st.sessaoGuardada) sessaoReconecta();
    if (voltou && st.pingFalhou && telaNormal()) { st.pingFalhou = false; pingar(); } // a repetição do ping só na tela normal (ponto 8)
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
        if (c === 'medicoes') revisaRever(novo);
        tocadas.push(c);
      });
    } else (j.ops || []).forEach(function (o) { aplicarOp(o); if (tocadas.indexOf(o.coll) < 0) tocadas.push(o.coll); });
    // ponto 3: a lista inteira com a fila vazia é a releitura pedida: a tela já voltou ao servidor, e o aviso das recusas sai uma vez
    if (j.full && !st.queue.length && st.relerTudo) { st.relerTudo = false; st.relerFalhas = 0; st.relerAte = 0; if (st.recusasReler) avisaRecusas(); }
    var mudou = st.seq !== j.seq || j.full;
    st.seq = j.seq;
    if (mudou) { salvar(); }
    st.online = true;
    var era = st.incompleto || st.esconde; st.incompleto = false; st.esconde = false; // a sessão voltou: a cópia aparece
    if (era) notificar(); else if (tocadas.length) notificar(tocadas);
    try { await buscarRever(); } catch (e) { } // a falha de rede só adia (a chave continua em rever)
  }
  // ---------- versão do programa no servidor (§13.7) ----------
  // Guarda a versão da primeira resposta; quando o servidor é atualizado, a tela recarrega sozinha assim que a fila
  // estiver vazia (com alterações esperando envio, avisa e espera elas chegarem). No app Android a tela vem do próprio app.
  function versaoServidor(v) {
    if (!st.versao) { st.versao = v; telaMem.versao = v; guardaVersaoTela(); return; }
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
    // a versão nova vai para kv/tela antes da recarga: senão a próxima abertura recarregaria de novo (contrato M2b, ponto 1)
    if (st.versao) telaMem.versao = st.versao; // a versão nova só vai ao disco agora, antes da recarga (ponto 6)
    var grava = telaNormal() && telaMem.nuvem ? gravaTela() : Promise.resolve(true);
    Promise.all([salvar(true), grava]).then(function (r) {
      if (r[1] === false && !recargaSemGravar()) return; // a gravação falhou: recarrega só uma vez por versão nesta aba
      try { location.reload(); } catch (e) { }
    });
  }
  function recargaSemGravar() {
    var chave = 'kl_recarga_' + st.versao;
    try { if (sessionStorage.getItem(chave)) return false; sessionStorage.setItem(chave, '1'); return true; } catch (e) { return false; }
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

  // ---------- uma fila por aba (S2) ----------
  function temLocks() { return !APP && typeof navigator !== 'undefined' && !!navigator.locks && typeof navigator.locks.request === 'function'; } // app Android: janela única, sem trava (S2, acerto 6)
  function esperaMs(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function lerSeguro(store, k) { return idbGet(store, k).catch(function () { return undefined; }); }
  // trava da aba: presa enquanto a aba vive (o navegador a solta quando a aba fecha)
  // em no máximo 2 s: se estourar, segue como se a trava tivesse vindo (acerto 9)
  function travaAba() {
    return new Promise(function (ok) {
      if (!temLocks()) return ok();
      var feita = false;
      function fim() { if (!feita) { feita = true; clearTimeout(prazo); ok(); } }
      var prazo = setTimeout(fim, 2000);
      try { navigator.locks.request('kl-aba:' + st.aba, function () { fim(); return new Promise(function () { }); }).catch(fim); }
      catch (e) { fim(); }
    });
  }
  // pede a trava sem esperar: true se veio (e segura até a aba fechar). Em no máximo 2 s: se estourar, devolve false e solta a trava se ela vier depois (acerto 9)
  function travaSem(nome) {
    return new Promise(function (ok) {
      var feita = false;
      function fim(v) { if (!feita) { feita = true; clearTimeout(prazo); ok(v); } }
      var prazo = setTimeout(function () { fim(false); }, 2000);
      try { navigator.locks.request(nome, { ifAvailable: true }, function (lock) { if (!lock || feita) { fim(false); return undefined; } fim(true); return new Promise(function () { }); }).catch(function () { fim(false); }); }
      catch (e) { fim(false); }
    });
  }
  // aparelho da aba: o do estado, se a trava dele vier (3 tentativas, 150 ms); senão sorteia outro, só em memória.
  // sem locks, pergunta às outras abas: um aparelho que outra aba viva usa não é tomado
  async function escolheAparelho(cand) {
    if (temLocks()) {
      if (cand) for (var n = 0; n < 3; n++) { if (await travaSem('kl-ap:' + cand)) return cand; await esperaMs(150); }
    } else if (cand) {
      var vivos = await perguntaVivas();
      if (!Object.keys(vivos).some(function (a) { return vivos[a] === cand; })) return cand;
    }
    var novo = sorteiaAparelho();
    if (temLocks()) await travaSem('kl-ap:' + novo);
    return novo;
  }
  // sem navigator.locks: canal entre abas. Cada aba viva responde 'quem' com o seu id e aparelho; quem não responde em 400 ms está morta
  function canalAbas() {
    if (st.canal !== undefined) return st.canal;
    st.canal = null;
    if (APP || typeof BroadcastChannel !== 'function') return null;
    try {
      var c = new BroadcastChannel('klistocch-abas');
      c.onmessage = function (ev) {
        var m = ev && ev.data;
        if (!m || typeof m !== 'object' || !st.aba) return;
        if (m.t === 'quem') c.postMessage({ t: 'vivo', aba: st.aba, aparelho: st.aparelho });
        else if (m.t === 'vivo' && st.perguntando && typeof m.aba === 'string') st.perguntando[m.aba] = String(m.aparelho || '');
      };
      st.canal = c;
    } catch (e) { st.canal = null; }
    return st.canal;
  }
  // só o relógio diz se a outra aba vive: sem trava e sem canal (fora do app). Com canal, quem não respondeu está morto (rodada E, item 1)
  function soRelogio() { return !APP && !temLocks() && !canalAbas(); }
  function perguntaVivas() {
    var c = canalAbas();
    if (!c) return Promise.resolve({}); // sem canal: todas tidas como mortas
    return new Promise(function (ok) {
      var resp = {};
      st.perguntando = resp;
      try { c.postMessage({ t: 'quem', de: st.aba }); } catch (e) { }
      setTimeout(function () { if (st.perguntando === resp) st.perguntando = null; ok(resp); }, 400);
    });
  }
  function idbChaves() {
    return new Promise(function (ok) {
      if (!idb) return ok([]);
      try { var q = idb.transaction('kv').objectStore('kv').getAllKeys(); q.onsuccess = function () { ok(q.result || []); }; q.onerror = function () { ok(null); }; }
      catch (e) { ok(null); }
    });
  }
  // o Sair conta: a fila desta aba (pela memória), as das outras abas no disco e a sobra do estado
  async function contaPendencias() {
    var n = st.queue.length;
    var chaves = await idbChaves();
    if (chaves) for (var i = 0; i < chaves.length; i++) {
      var k = chaves[i];
      if (typeof k !== 'string' || k.indexOf('fila:') !== 0 || k === 'fila:' + st.aba) continue;
      var v = await lerSeguro('kv', k);
      if (isObjT(v) && Array.isArray(v.queue)) n += v.queue.length;
    }
    var est = await lerSeguro('kv', 'estado');
    if (isObjT(est) && Array.isArray(est.queue)) n += est.queue.length;
    return n;
  }
  // Sair (seção 5): uma transação: geracao + 1, apaga o estado e todas as fila:*
  function idbSair() {
    return new Promise(function (ok) {
      if (!idb) return ok();
      try {
        var t = idb.transaction('kv', 'readwrite'), loja = t.objectStore('kv');
        var g = loja.get('geracao');
        g.onsuccess = function () {
          loja.put((typeof g.result === 'number' ? g.result : 0) + 1, 'geracao');
          loja.delete('estado');
          var c = loja.getAllKeys();
          c.onsuccess = function () { (c.result || []).forEach(function (k) { if (typeof k === 'string' && k.indexOf('fila:') === 0) loja.delete(k); }); };
        };
        t.oncomplete = function () { ok(); }; t.onerror = function () { ok(); }; t.onabort = function () { ok(); };
      } catch (e) { ok(); }
    });
  }
  // 401 de login com a fila desta aba vazia: apaga o estado, mas não se ele tem queue com itens; nunca apaga fila:*
  function apagaEstadoSemFila() {
    return new Promise(function (ok) {
      if (!idb) return ok();
      try {
        var t = idb.transaction('kv', 'readwrite'), loja = t.objectStore('kv');
        var g = loja.get('estado');
        g.onsuccess = function () { var v = g.result; if (!(isObjT(v) && Array.isArray(v.queue) && v.queue.length)) loja.delete('estado'); };
        t.oncomplete = function () { ok(); }; t.onerror = function () { ok(); }; t.onabort = function () { ok(); };
      } catch (e) { ok(); }
    });
  }
  // último item da lista para o registro coll/id, ou null (S2, acerto 1: qual lado tem a pendência mais nova)
  function ultimoDoRegistro(lista, coll, id) {
    var r = null;
    (Array.isArray(lista) ? lista : []).forEach(function (o) { if (isObjT(o) && o.coll === coll && o.id === id) r = o; });
    return r;
  }
  // intercala duas listas por em: sai o de menor em; empate ou sem em: o adotado. Cada lista mantém a ordem interna
  function intercala(adotadas, minhas) {
    var out = [], i = 0, j = 0;
    while (i < adotadas.length && j < minhas.length) {
      var a = adotadas[i].em, m = minhas[j].em;
      if (!a || !m || a <= m) out.push(adotadas[i++]); else out.push(minhas[j++]);
    }
    return out.concat(adotadas.slice(i), minhas.slice(j));
  }
  // junta à memória o que veio de outra fonte (fila de outra aba ou sobra do estado); devolve os itens que entraram (seção 4)
  function juntar(fonte) {
    var novos = [];
    (Array.isArray(fonte.queue) ? fonte.queue : []).forEach(function (q, i) {
      if (!isObjT(q)) return;
      if (!q.chave) {
        // item sem chave (S2G, item 2): mesma posição e mesmo conteúdo, mesma chave em toda tentativa; senão entra de novo na fila
        var chaveDoItem = i + ':' + JSON.stringify(q);
        if (!st.chavesDadas[chaveDoItem]) st.chavesDadas[chaveDoItem] = novaChave();
        q.chave = st.chavesDadas[chaveDoItem];
      }
      if (st.vistas[q.chave]) return;
      st.vistas[q.chave] = true;
      novos.push(q);
    });
    // cômodo sem pendência minha: a medida adotada passa a levar o meu aparelho (corrige a própria sem conflito falso)
    novos.forEach(function (q) {
      if (q.coll !== 'medicoes' || !isObjT(q.data)) return;
      if (st.queue.some(function (o) { return o.coll === 'medicoes' && o.id === q.id; })) return;
      q.data.aparelho = st.aparelho;
      Object.keys(q.data).forEach(function (k) { if (k.indexOf('i_') === 0 && isObjT(q.data[k]) && 'aparelho' in q.data[k]) q.data[k].aparelho = st.aparelho; });
    });
    var mine = st.queue.slice();
    st.queue = intercala(novos, mine); // por em (acerto 1): adotadas e próprias intercaladas, cada lista na sua ordem
    // docs: sempre que veio, medicoes pede revisão e outra coleção relê tudo; a cópia só entra se eu não tenho pendência do registro
    if (isObjT(fonte.docs)) Object.keys(fonte.docs).forEach(function (chaveDoc) {
      var i = chaveDoc.indexOf('/');
      if (i < 0) return;
      var c = chaveDoc.slice(0, i), id = chaveDoc.slice(i + 1);
      // órfã que não sai do disco (S2G, rodada I, item 1): sem item próprio nem adotado deste registro, a cópia dela é velha e não entra
      if (!ultimoDoRegistro(novos, c, id) && !ultimoDoRegistro(mine, c, id)) return;
      if (c === 'medicoes') pedirRever(id); else st.relerTudo = true;
      if (!st.cache[c]) return;
      // pendência dos dois lados: fica a cópia do lado cujo último item do registro é o mais novo; empate ou sem em, a adotada
      var minhaUltima = ultimoDoRegistro(mine, c, id), dela = ultimoDoRegistro(fonte.queue, c, id);
      var minhaMaisNova = !!minhaUltima && (!dela || (!!minhaUltima.em && !!dela.em && minhaUltima.em > dela.em));
      if (minhaMaisNova) return;
      var v = fonte.docs[chaveDoc];
      if (v === null) delete st.cache[c][id]; else st.cache[c][id] = clone(v);
    });
    (Array.isArray(fonte.recusados) ? fonte.recusados : []).forEach(function (r) {
      if (!isObjT(r)) return;
      if (st.recusados.some(function (x) { return x.em === r.em && x.coll === r.coll && x.id === r.id; })) return;
      st.recusados.push(r);
    });
    if (st.recusados.length > 100) { st.recusados.sort(function (a, b) { return a.em < b.em ? -1 : a.em > b.em ? 1 : 0; }); st.recusados.splice(0, st.recusados.length - 100); } // ordena por em: ficam os mais novos (defeito 2)
    if (isObjT(fonte.rever)) Object.keys(fonte.rever).forEach(function (k) { st.rever[k] = fonte.rever[k]; });
    if (fonte.relerTudo === true) st.relerTudo = true;
    return novos;
  }
  async function ligaFotos(novos) {
    for (var i = 0; i < novos.length; i++) {
      var q = novos[i];
      if (q.op !== 'foto' || st.tmp[q.tmp]) continue;
      var reg = await lerSeguro('fotos', q.tmp);
      if (reg && reg.blob) st.tmp[q.tmp] = URL.createObjectURL(reg.blob);
    }
  }
  // uma fonte: fase 1 só lê (a fila da outra aba e a geração) e junta na memória; fase 2 é uma transação que grava a minha fila,
  // apaga a da outra e, se a fonte é a sobra do estado, limpa a sobra (só se a queue é a que foi lida)
  async function adotaUma(id, sobra) {
    var origem = sobra ? 'estado' : 'fila:' + id;
    var orf, g;
    try { orf = await idbGet('kv', origem); g = await idbGet('kv', 'geracao'); } catch (e) { return false; }
    if (!isObjT(orf)) return false;
    var dGer = typeof g === 'number' ? g : 0;
    var apaga = !sobra && (typeof orf.geracao === 'number' ? orf.geracao : 0) < dGer; // alguém saiu depois: apaga sem adotar
    var fonte = sobra ? { queue: orf.queue, recusados: orf.recusados, rever: orf.rever, relerTudo: orf.relerTudo } : orf;
    var lq = JSON.stringify(orf.queue || []); // antes de juntar: juntar dá chave aos itens de orf.queue, e a sobra no disco não tem (defeito 1)
    var novos = apaga ? [] : juntar(fonte);
    var ok2 = await new Promise(function (ok) {
      try {
        var t = idb.transaction('kv', 'readwrite'), loja = t.objectStore('kv');
        if (filaVazia()) loja.delete('fila:' + st.aba); else loja.put(valorFila(), 'fila:' + st.aba); // sem nada para guardar, não grava fila: vazia
        if (!sobra) loja.delete(origem);
        else {
          var gE = loja.get('estado');
          gE.onsuccess = function () {
            var at = gE.result;
            if (!isObjT(at) || JSON.stringify(at.queue || []) !== lq) return;
            delete at.queue; delete at.recusados; delete at.rever; delete at.relerTudo;
            loja.put(at, 'estado');
          };
        }
        t.oncomplete = function () { ok(true); }; t.onerror = function () { ok(false); }; t.onabort = function () { ok(false); };
      } catch (e) { ok(false); }
    });
    if (ok2) { st.filaNoDisco = !filaVazia(); st.adocaoFalhas = 0; }
    else { // fase 2 que falhou (S2G, item 1): a 1ª falha seguida não envia nesta volta e adota na próxima; da 2ª em diante envia e a adoção fica para 30 s (acerto 8)
      st.adocaoFalhas++;
      if (st.adocaoFalhas === 1) { st.adocaoSegura = true; st.adotaAte = 0; }
    }
    await ligaFotos(novos);
    if (ok2) { notificar(); pill(); }
    return ok2;
  }
  // pede a trava sem esperar e roda fazer() com ela. Sem resposta em 2 s vale como "não veio" (null), e a trava que vier depois é solta sem adotar.
  // Depois que o callback começou, não há prazo (S2G, item 3; imita travaSem)
  function travaComPrazo(nome, fazer) {
    return new Promise(function (ok) {
      var feita = false, prazo = null;
      function fim(v) { if (!feita) { feita = true; if (prazo !== null) clearTimeout(prazo); ok(v); } }
      prazo = setTimeout(function () { fim(null); }, 2000);
      try {
        navigator.locks.request(nome, { ifAvailable: true }, function (lock) {
          if (feita) return undefined; // estourou o prazo: não adota, e a trava é solta
          if (!lock) { fim(null); return undefined; }
          clearTimeout(prazo); // o callback começou: sem prazo
          return fazer().then(fim, function () { fim(false); });
        }).catch(function () { fim(null); });
      } catch (e) { fim(null); }
    });
  }
  // órfã: fila de outra aba do mesmo modo que não está viva. Com locks, a trava vem; sem locks, a aba não respondeu. 'viva' se não adota
  // na partida, 3 tentativas; no tick, uma só (acerto 7). Sem espera depois da última.
  async function adotarOrfa(id, vivas, partida) {
    if (!temLocks()) return vivas[id] !== undefined ? 'viva' : adotaUma(id, false);
    var tentativas = partida ? 3 : 1;
    for (var n = 0; n < tentativas; n++) {
      var r = await travaComPrazo('kl-aba:' + id, function () { return adotaUma(id, false); });
      if (r !== null) return r;
      if (n + 1 < tentativas) await esperaMs(150);
    }
    return 'viva';
  }
  // sobra do estado com locks: uma aba de cada vez (trava kl-sobra, sem esperar). null: a trava não veio (acerto 5)
  function sobraComTrava() {
    return travaComPrazo('kl-sobra', function () { return adotaUma(null, true); });
  }
  // adoção (S2, seção 4): órfãs de outras abas do mesmo modo e a sobra de versão antiga do estado. true se entrou algo
  async function adotar(partida) {
    if (!idb || st.semDisco) return false;
    var chaves = await idbChaves();
    if (!chaves) { st.adotaAte = 0; return false; } // leitura falhou: tenta na volta seguinte, não em 30 s (defeito 3)
    var outras = chaves.filter(function (k) { return typeof k === 'string' && k.indexOf('fila:') === 0 && k !== 'fila:' + st.aba; });
    var est = await lerSeguro('kv', 'estado');
    var sobra = isObjT(est) && ((Array.isArray(est.queue) && est.queue.length > 0) || (Array.isArray(est.recusados) && est.recusados.length > 0) || (isObjT(est.rever) && Object.keys(est.rever).length > 0) || est.relerTudo === true);
    if (!outras.length && !sobra) return false;
    var vivas = temLocks() ? {} : await perguntaVivas();
    var tem = false;
    for (var i = 0; i < outras.length; i++) {
      var id = outras[i].slice(5);
      var v = await lerSeguro('kv', outras[i]);
      if (!isObjT(v) || v.modo !== st.modo) continue;
      // só sem trava e sem canal (soRelogio): fila regravada há menos de 120 s é de aba viva; sem o campo vivo, adota (acerto 2; rodada E, item 1)
      var viva = soRelogio() && typeof v.vivo === 'number' && Math.abs(Date.now() - v.vivo) < 120000;
      var r = viva ? 'viva' : await adotarOrfa(id, vivas, partida);
      if (r === 'viva') { if (partida) st.relerTudo = true; continue; } // na partida, fila de aba viva: a cópia pode trazer valor dela ainda não aceito
      if (r) tem = true;
    }
    if (sobra) {
      if (temLocks()) { var pegou = await sobraComTrava(); if (pegou === null) st.adotaAte = 0; else if (pegou) tem = true; } // trava não veio: a próxima volta (acerto 5)
      else if (await adotaUma(null, true)) tem = true;
    }
    return tem;
  }
  // ponto 6 do S2: a leitura inteira falhou com recusas por avisar: aviso já, com a contagem; zera
  function avisaRecusasFalha() {
    var n = st.recusasReler, motivo = st.recusaMotivo;
    st.recusasReler = 0; st.recusaMotivo = '';
    if (n === 1) {
      var frase = motivo ? (motivo.slice(-1) === '.' ? motivo : motivo + '.') : 'o servidor não aceitou a alteração.';
      avisoTela('Não gravado: ' + frase + ' A tela ainda mostra o valor antigo e se corrige quando a conexão melhorar.', 10000);
      return;
    }
    avisoTela(n + ' alterações não foram aceitas pelo servidor. A tela ainda mostra os valores antigos e se corrige quando a conexão melhorar; veja em Conexão.', 10000);
  }

  async function tick(forcar) {
    if (rodando) { outra = true; return; }
    if (st.saindo) return; // saindo: a página vai recarregar; nada mais sai daqui
    rodando = true;
    try {
      if (APP && !cfgApp().addr) { st.online = false; return; }
      // outra aba saiu (seção 5): a geração do disco passou da minha; esta recarrega e não grava mais nada
      if (idb && !st.semDisco) {
        var gDisco = await lerSeguro('kv', 'geracao');
        if (typeof gDisco === 'number' && gDisco > st.geracao) { st.saindo = true; location.reload(); return; }
      }
      // sem locks (seção 3): a minha fila já gravada sumiu do disco, outra aba a adotou enquanto esta estava parada.
      // Recarrega sem sair: esvazia a fila (o pagehide ainda guarda a medida em foco) e confere de novo depois da leitura (acerto 3)
      if (idb && !st.semDisco && !temLocks() && !APP && st.filaNoDisco) {
        var minhaFila = await idbGet('kv', 'fila:' + st.aba).catch(function () { return 'erro'; });
        if (minhaFila === undefined && st.filaNoDisco) { st.queue = []; st.recusados = []; st.rever = {}; st.relerTudo = false; st.filaNoDisco = false; location.reload(); return; }
      }
      // só sem trava e sem canal (soRelogio): a fila com itens é regravada a cada 20 s, com o campo vivo (acerto 2). Vem depois da conferência acima:
      // uma aba parada não regrava a fila que outra já adotou (rodada E, item 2)
      if (idb && !st.semDisco && soRelogio() && st.filaNoDisco && Date.now() >= st.vivoAte) { st.vivoAte = Date.now() + 20000; await salvar(true); }
      // sair sem resposta (ponto 2): repete o sair antes da fila e da leitura; só 200 ou 401 libera
      if (telaMem.sairPendente && !(await sairPendenteTenta())) { st.online = false; return; }
      // sessão vencida com fila: a cópia aparece e a edição é aceita antes de a fila toda subir (correções 5, ponto 4)
      if (st.esconde) {
        try { await buscar(); } catch (e) { }
        if (st.auth) return;
        // o buscar pulou os registros com pendência: depois da fila, a lista inteira (since=-1) traz o que foi pulado e tira o que este perfil não vê
        if (st.queue.length && !st.esconde) { st.seq = -1; salvar(); } // só se o buscar deu certo
      }
      st.adocaoSegura = false; // só desta volta (S2G, item 1)
      if (!document.hidden && Date.now() >= st.adotaAte) { st.adotaAte = Date.now() + 30000; try { await adotar(false); } catch (e) { } }
      var ok = st.adocaoSegura ? false : await enviarFila(); // 1ª falha de adoção desta volta: não envia (acerto 8); da 2ª em diante envia (S2G, item 1)
      await buscar();
      // ponto 3: com a fila vazia e a releitura pedida, lê também a lista inteira (since=-1). Só depois da comum: sem rede, nem tenta.
      // se só a inteira falha (lista pesada em rede lenta), espera (mesma escada de buscarRever) e a tela segue conectada
      if (st.relerTudo && !st.queue.length && !st.auth && Date.now() >= st.relerAte) {
        pill();
        try { await buscar(-1); }
        catch (e) { if (st.recusasReler) avisaRecusasFalha(); var esperasR = window.KL_REVER_ESPERA || ESPERA_REVER; st.relerFalhas++; st.relerAte = Date.now() + esperasR[Math.min(st.relerFalhas, esperasR.length) - 1]; }
      }
      if (!ok && st.online) { /* fila segue na próxima volta */ }
    } catch (e) { st.online = false; }
    finally {
      rodando = false;
      if (st.esconde && !st.online && !st.auth && !st.avisouEsconde) { st.avisouEsconde = true; avisoTela('Entre com internet para ver os dados guardados neste aparelho.', 8000); }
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
  var NOMES = { projetos: 'serviço', clientes: 'cliente', ocorrencias: 'ocorrência', materiais: 'matéria-prima', notas: 'nota', config: 'configuração', medicoes: 'medição' };
  function recusadosHtml() {
    if (!st.recusados.length || st.esconde) return ''; // sessão vencida: nada da cópia aparece (ponto 8)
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
    ligarSw();
  }
  // service worker (sw.js), uma vez só. Chamam: o ?campo (no começo) e a tela normal quando sabe que está na nuvem.
  // Só com https (ou no próprio computador, para testar). Instalação local e app Android nunca chamam.
  var swLigado = false;
  function ligarSw() {
    if (swLigado) return;
    var seguro = location.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (seguro && 'serviceWorker' in navigator) {
      swLigado = true;
      try { navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () { }); } catch (e) { }
    }
  }
  // kv/tela: nuvem (resposta do ping) e sessao (json de /api/sessao). Só na tela normal; fora do estado()
  function telaNormal() { return !APP && !window.KL_CAMPO; }
  // limpaMarca só vai true no login com 200 e no fim do sair pendente (200 ou 401). Sem ele, a marca de sair que outra aba gravou não se apaga (ponto 1)
  function gravaTela(limpaMarca) {
    if (st.saindo) return Promise.resolve(); // saindo da sessão: não grava mais nada neste navegador
    if (!telaMem.nuvem) return idbDel('kv', 'tela'); // sem nuvem, não há registro
    return idbMuda('kv', 'tela', function (lido) {
      // o disco tem a marca de sair (outra aba) e esta aba não: a aba passa a valer a marca, sem a sessão; o próximo tick repete o sair
      if (isObjT(lido) && lido.sairPendente === true && limpaMarca !== true && !telaMem.sairPendente) {
        telaMem.sairPendente = true; telaMem.sessao = null;
        var marca = { nuvem: true, sessao: null, sairPendente: true };
        if (telaMem.versao) marca.versao = telaMem.versao;
        return marca;
      }
      if (limpaMarca === true) telaMem.sairPendente = false; // login com 200 e sair confirmado tiram a marca desta aba também
      var reg = { nuvem: true, sessao: telaMem.sessao };
      if (telaMem.sairPendente) reg.sairPendente = true;
      if (telaMem.versao) reg.versao = telaMem.versao; // a última versão vista na nuvem (pontos 1 e 6)
      return reg;
    });
  }
  // o registro que sair deixa na nuvem: sem sessão; com a marca, quando o sair ainda não chegou ao servidor
  function regTela(sairPend) {
    var r = { nuvem: true, sessao: null };
    if (sairPend) r.sairPendente = true;
    if (telaMem.versao) r.versao = telaMem.versao;
    return r;
  }
  function telaNuvem(nuvem) {
    telaMem.nuvem = nuvem;
    if (!nuvem) telaMem.sessao = null;
    return telaNormal() ? gravaTela() : Promise.resolve();
  }
  function sessaoGuardar(j) { telaMem.sessao = clone(j); return telaNormal() ? gravaTela() : Promise.resolve(); }
  function sessaoApagar(limpaMarca) { telaMem.sessao = null; return telaNormal() ? gravaTela(limpaMarca) : Promise.resolve(); }
  // a versão vista na nuvem vai para kv/tela (ponto 1): só na tela normal e na nuvem
  function guardaVersaoTela() { if (telaNormal() && telaMem.nuvem) gravaTela(); }
  // ping da partida e o que volta com a conexão (ponto 6): só muda kv/tela com 200 e nuvem booleano; senão, repete na volta
  function pingar() {
    return net('GET', '/api/ping').then(function (r) {
      if (r.json && r.json.nuvem && !window.KL_NUVEM) { window.KL_NUVEM = true; try { window.dispatchEvent(new Event('kl-nuvem')); } catch (e) { } }
      var valido = r.status === 200 && !!r.json && typeof r.json.nuvem === 'boolean';
      if (valido && telaNormal()) { telaNuvem(r.json.nuvem); if (r.json.nuvem) ligarSw(); }
      if (r.json && r.json.versao) versaoServidor(r.json.versao);
      st.pingFalhou = !valido;
    }, function () { st.pingFalhou = true; });
  }
  // a conexão voltou com permissões guardadas (ponto 5): pede /api/sessao, no máximo a cada 30 s. Igual: só desmarca;
  // diferente: guarda e avisa a tela uma vez; sem resposta: continua marcada
  async function sessaoReconecta() {
    if (st.sessaoAte && Date.now() < st.sessaoAte) return;
    st.sessaoAte = Date.now() + 30000;
    var r = null;
    try { r = await net('GET', '/api/sessao', undefined, undefined, 15000); } catch (e) { r = null; }
    if (!r || r.status !== 200 || !r.json || !Array.isArray(r.json.perms)) return;
    st.sessaoGuardada = false;
    if (igualMed(r.json, telaMem.sessao)) return;
    await sessaoGuardar(r.json);
    try { if (typeof window.klPermsMudaram === 'function') window.klPermsMudaram(); } catch (e) { }
  }
  // sair sem resposta 200 (ponto 2): repete o POST /api/sair a cada volta; 200 ou 401 encerra de vez e libera a fila e a leitura
  async function sairPendenteTenta() {
    // outra aba pode ter entrado (ponto 5): se o disco já não tem a marca, não sai e vale a sessão do disco
    var lido = null, leu = false;
    try { lido = await idbGet('kv', 'tela'); leu = true; } catch (e) { leu = false; }
    if (leu && !(isObjT(lido) && lido.sairPendente === true)) {
      telaMem.sairPendente = false;
      telaMem.sessao = isObjT(lido) && isObjT(lido.sessao) ? clone(lido.sessao) : null;
      return true;
    }
    var r = null;
    try { r = await net('POST', '/api/sair', '{}', 'application/json', 10000); } catch (e) { r = null; }
    if (!r || (r.status !== 200 && r.status !== 401)) return false;
    telaMem.sairPendente = false;
    await gravaTela(true);
    return true;
  }
  // leitura de kv/tela na partida: erro segue sem (como antes)
  async function lerTela() { try { var v = await idbGet('kv', 'tela'); return isObjT(v) ? v : null; } catch (e) { return null; } }
  // GET /api/sessao na tela normal: 200 guarda; 401 apaga; sem conexão, ou 502/503/504, devolve a guardada, se houver
  function sessaoApi() {
    var guardada = telaMem.sessao;
    var entregue = null; // a guardada que já foi devolvida (a rede demorou mais de 4 s): a resposta que chegar depois é comparada com ela
    var rede = net('GET', '/api/sessao', undefined, undefined, 60000).then(function (r) {
      if (r.status === 200 && r.json && Array.isArray(r.json.perms)) {
        // não guarda com a tela de entrar aberta nem com sair pendente (ponto 4)
        if (!st.login && !telaMem.sairPendente) sessaoGuardar(r.json);
        if (entregue) {
          st.sessaoGuardada = false;
          if (!igualMed(r.json, entregue)) { try { if (typeof window.klPermsMudaram === 'function') window.klPermsMudaram(); } catch (e) { } }
        }
        return r;
      }
      if (r.status === 401) { sessaoApagar(); return r; }
      if ((r.status === 502 || r.status === 503 || r.status === 504) && telaMem.sessao) { st.sessaoGuardada = true; return { status: 200, json: clone(telaMem.sessao) }; }
      return r;
    }, function (err) {
      if (!telaMem.sessao) throw err; // sem guardada: como antes, o erro segue
      st.sessaoGuardada = true;
      return { status: 200, json: clone(telaMem.sessao) };
    });
    // com sessão guardada, não espera mais de 4 s pela rede (ponto 3); a resposta que chegar depois ainda é tratada
    if (!guardada) return rede;
    return new Promise(function (ok, no) {
      var t = setTimeout(function () {
        // a sessão pode ter sido apagada enquanto esperava (401 de outro pedido, login): então não vale mais
        if (!telaMem.sessao) { ok({ status: 401, json: { erro: 'login' } }); return; }
        entregue = clone(telaMem.sessao); st.sessaoGuardada = true; ok({ status: 200, json: clone(entregue) });
      }, 4000);
      rede.then(function (r) { clearTimeout(t); ok(r); }, function (err) { clearTimeout(t); no(err); });
    });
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
        (formularioSujo() ? '<p id="kl-perde" style="margin:0;font-size:14px;color:var(--ink-2,#666)">Há algo aberto nesta tela que ainda não foi salvo. Ao entrar, a tela recarrega e isso se perde. Anote antes.</p>' : '') +
        '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="submit" id="kl-ok" style="' + btp + '">Entrar</button></div></form>';
      document.body.appendChild(fundo);
      var f = caixa.querySelector('#kl-login'), m = caixa.querySelector('#kl-msg');
      // o foco do usuário só vai para o campo se ninguém já está digitando na caixa (correções 5, ponto 3)
      setTimeout(function () { try { var ativo = document.activeElement; if (!ativo || !caixa.contains(ativo)) caixa.querySelector('#kl-u').focus(); } catch (e) { } }, 50);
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
          // a sessão guardada pode ser de outra pessoa. A janela só fecha depois de apagada (correções 5, ponto 2): a página velha não fica clicável
          if (r.status === 200) { st.auth = false; st.login = false; telaMem.sairPendente = false; try { await sessaoApagar(true); } catch (e) { } fechar(); location.reload(); return; }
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
      // nuvem sem conexão (ponto 7): aviso, pendentes e, se alguém está dentro, o botão de sair (sem campo de chave)
      // com kl_chave guardada, a tela segue para a janela da chave (correções 5, ponto 1)
      if (!info && window.KL_NUVEM && telaNormal() && !chavePc()) {
        var dentro = (!!telaMem.sessao || (st.online && !st.auth)) && !telaMem.sairPendente; // ponto 2: quem está dentro sem a sessão guardada também sai
        caixa.innerHTML = '<h2 style="margin:0;font-size:18px">Conexão</h2>' +
          '<div style="font-size:13px;color:var(--ink-2,#666)">' + (st.online ? 'Conectado ao servidor.' : 'Sem conexão com o servidor.') + (st.queue.length ? ' ' + st.queue.length + ' item(ns) aguardando envio.' : '') + '</div>' +
          recusadosHtml() +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' + (dentro ? '<button type="button" id="kl-sair" style="' + bt + '">Sair deste computador</button>' : '') + '<button type="button" id="kl-x" style="' + btp + '">Fechar</button></div>';
        document.body.appendChild(fundo);
        caixa.querySelector('#kl-x').onclick = fechar;
        if (dentro) caixa.querySelector('#kl-sair').onclick = function () { window.KlNet.sair(); };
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

  // lê uma chave da loja kv. Erro: tenta mais 3 vezes, 300 ms entre elas, reabrindo o banco. Sem banco, não é erro (devolve undefined)
  async function lerChave(chave) {
    for (var n = 0; n < 4; n++) {
      if (n > 0) { await new Promise(function (ok) { setTimeout(ok, 300); }); await abrirIdb(); }
      try { return { ok: true, v: await idbGet('kv', chave) }; } catch (err) { /* tenta de novo */ }
    }
    return { ok: false };
  }
  // ---------- partida ----------
  (async function () {
    campoPwa();
    await abrirIdb();
    // a geração é lida antes do estado (S2, acerto 4); erro em qualquer das duas vale como sem disco, com um aviso só
    var lidoG = await lerChave('geracao');
    var lido = await lerChave('estado');
    if (!lidoG.ok || !lido.ok) { st.semDisco = true; avisoTela('Não consegui ler o que está guardado neste aparelho. Feche e abra a tela de novo.', 10000); }
    var e = lido.ok ? lido.v : undefined;
    st.aba = novoId(); st.modo = window.KL_CAMPO ? 'campo' : 'tela';
    // geração do disco: ausente vale 0 (S2, seção 2)
    if (lidoG.ok) st.geracao = typeof lidoG.v === 'number' ? lidoG.v : 0;
    // a tela normal lê kv/tela antes da primeira mostra: se a nuvem já foi vista, sabe que é nuvem e tem as permissões guardadas
    if (telaNormal()) {
      var kvTela = await lerTela();
      if (kvTela && kvTela.nuvem === true) {
        telaMem.nuvem = true; telaMem.sessao = kvTela.sessao || null; telaMem.sairPendente = kvTela.sairPendente === true;
        if (typeof kvTela.versao === 'string' && kvTela.versao) { st.versao = kvTela.versao; telaMem.versao = kvTela.versao; } // a última versão vista na nuvem (ponto 1)
        if (!telaMem.sessao) st.esconde = true; // nuvem sem sessão (saiu ou venceu): a cópia fica no aparelho, mas não aparece (ponto 4)
        window.KL_NUVEM = true; try { window.dispatchEvent(new Event('kl-nuvem')); } catch (ex) { } ligarSw();
      }
    }
    liberaTela();
    // número do aparelho (ficha de medição): sorteado uma vez e guardado; estado antigo sem ele sorteia e salva
    var apValido = !!e && RE_APARELHO_TELA.test(String(e.aparelho || ''));
    if (!temLocks()) canalAbas();
    await travaAba(); // a trava da aba: as outras abas veem que esta está viva
    st.aparelho = await escolheAparelho(apValido ? e.aparelho : '');
    st.rever = {}; st.relerTudo = false; // a fila desta aba nasce vazia; o que era de antes é adotado abaixo
    if (e && e.cache) {
      COLS.forEach(function (c) { st.cache[c] = e.cache[c] || {}; });
      // cache de antes da atualização (falta alguma coleção nova): pede a lista de novo, senão o servidor não manda o que falta
      var faltaColecao = COLS.some(function (c) { return !e.cache[c]; });
      st.seq = faltaColecao ? 0 : (e.seq || 0); st.recorte = e.recorte || ''; st.temCache = true;
      // a cópia guardada só conta como completa se tem todas as coleções e já foi confirmada pelo servidor (seq > 0)
      st.incompleto = faltaColecao || !(e.seq > 0);
      // estado antigo sem número de aparelho: grava só agora, com a cópia e a fila já carregadas (antes gravava um estado vazio)
      if (!apValido) salvar(true);
    }
    // se o servidor não responder de primeira, libera a tela com o que há guardado
    setTimeout(function () { if (!st.pronto) { st.pronto = true; notificar(); } }, 4000);
    try { await adotar(true); } catch (eA) { } // adoção antes da primeira mostra (seção 4): só espera quando há outra fila ou sobra
    if (st.temCache) { st.pronto = true; notificar(); }
    // a tela precisa saber se o servidor está na nuvem (login, backup, textos)
    if (!APP) pingar();
    function inicia() { pill(); tick(true); setInterval(function () { tick(); }, 3000); }
    if (document.body) inicia(); else document.addEventListener('DOMContentLoaded', inicia);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(true); });
    window.addEventListener('online', function () { tick(true); });
    window.addEventListener('pageshow', function (ev) { if (ev && ev.persisted === true) { if (soRelogio()) st.saindo = true; location.reload(); } }); // S2G, item 4: saindo só sem trava e sem canal
    // aba fechando (rodada E, item 3): sem trava e sem canal, grava a fila agora com vivo 0, para a outra aba adotar sem esperar 120 s
    window.addEventListener('pagehide', function () {
      st.fechando = true;
      if (soRelogio() && idb && !st.semDisco && !st.saindo && !filaVazia()) salvar(true);
    });
  })();
})();
