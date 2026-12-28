'use strict';
/*
 * Arquivo das mensagens do WhatsApp: um arquivo por mês (whatsapp/mensagens-AAAA-MM.jsonl na pasta dos dados), uma
 * linha JSON por registro, só acrescentando (nunca reescreve). Fica fora do db.json para o banco não crescer com as
 * conversas; vai no backup da nuvem junto com as outras pastas.
 *
 * Registros:
 *   { t: 'msg', id, conversa, dir: 'entrada' | 'saida', autor, numero, tipo, texto, midia?, metaId, em, ... }
 *   { t: 'status', metaId, status: 'sent' | 'delivered' | 'read' | 'failed', erro?, em }
 *   { t: 'status', metaId, status: 'midia_ok' | 'midia_erro', arquivo?, erro? } (mídia recebida baixada ou não)
 *   { t: 'status', metaId, status: 'transcricao', texto } | { ..., status: 'transcricao_erro', erro } (áudio)
 *
 * jaVisto(metaId): a Meta reenvia o mesmo aviso quando não recebe resposta a tempo; a mensagem repetida é ignorada.
 * Os ids das mensagens recebidas no mês atual e no anterior são lidos ao ligar (até 50 mil).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const disco = require('../disco');

const MAX_VISTOS = 50000;
const mesDe = (iso) => String(iso || new Date().toISOString()).slice(0, 7);
function mesAnterior(mes) { const [a, m] = mes.split('-').map(Number); const d = new Date(Date.UTC(a, m - 2, 1)); return d.toISOString().slice(0, 7); }

function criar(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const arqDe = (mes) => path.join(dir, 'mensagens-' + mes + '.jsonl');
  const vistos = new Set();
  function lembrar(id) {
    if (!id) return;
    vistos.add(id);
    if (vistos.size > MAX_VISTOS) { const primeiro = vistos.values().next().value; vistos.delete(primeiro); }
  }
  function linhas(mes) {
    let t = '';
    try { t = fs.readFileSync(arqDe(mes), 'utf8'); } catch (e) { return []; }
    const r = [];
    for (const l of t.split('\n')) { if (!l) continue; try { r.push(JSON.parse(l)); } catch (e) { /* linha cortada por queda de energia: pula */ } }
    return r;
  }
  {
    const agora = mesDe();
    for (const mes of [mesAnterior(agora), agora]) for (const x of linhas(mes)) if (x.t === 'msg' && x.dir === 'entrada') lembrar(x.metaId);
  }
  // grava uma linha e força para o disco (o aviso só é respondido depois disso)
  function acrescentar(reg) {
    const fd = disco.abrirParaAcrescentar(arqDe(mesDe(reg.em)));
    try { disco.escreverTudo(fd, JSON.stringify(reg) + '\n'); disco.forcar(fd); } finally { fs.closeSync(fd); }
  }
  // opcoes.lembrar === false: quem chama marca o id como visto depois (só quando o resto também gravou)
  function registrar(reg, opcoes) {
    const r = Object.assign({ t: 'msg', id: 'wm' + crypto.randomBytes(8).toString('hex'), em: new Date().toISOString() }, reg);
    acrescentar(r);
    if (r.dir === 'entrada' && !(opcoes && opcoes.lembrar === false)) lembrar(r.metaId);
    return r;
  }
  function status(st) { acrescentar(Object.assign({ t: 'status' }, st, { em: st.em || new Date().toISOString() })); }
  // mensagens de uma conversa, das mais antigas para as mais novas, com o último status de cada enviada.
  // Lê do mês atual para trás (até `meses`), parando quando juntou `limite`.
  function daConversa(conversa, opcoes) {
    const o = opcoes || {}, limite = o.limite || 200, meses = o.meses || 12;
    let mes = mesDe(), juntas = [];
    for (let i = 0; i < meses && juntas.length < limite; i++, mes = mesAnterior(mes)) {
      const L = linhas(mes);
      // por mensagem: último status de entrega, situação da mídia e transcrição do áudio (registros separados)
      const st = {}, md = {}, tr = {};
      for (const x of L) {
        if (x.t !== 'status' || !x.metaId) continue;
        if (x.status === 'midia_ok' || x.status === 'midia_erro') md[x.metaId] = x;
        else if (x.status === 'transcricao' || x.status === 'transcricao_erro') tr[x.metaId] = x;
        else st[x.metaId] = x;
      }
      const ja = new Set();
      const doMes = L.filter((x) => x.t === 'msg' && x.conversa === conversa && !(x.dir === 'entrada' && x.metaId && (ja.has(x.metaId) || !ja.add(x.metaId)))).map((x) => {
        if (!x.metaId || !(st[x.metaId] || md[x.metaId] || tr[x.metaId])) return x;
        const o = Object.assign({}, x);
        if (st[x.metaId]) { o.status = st[x.metaId].status; o.erroEnvio = st[x.metaId].erro || undefined; }
        if (md[x.metaId]) o.midiaOk = md[x.metaId].status === 'midia_ok';
        if (tr[x.metaId]) { if (tr[x.metaId].status === 'transcricao') o.transcricao = tr[x.metaId].texto || ''; else o.transcricaoErro = true; o.transcricaoEm = tr[x.metaId].em; }
        return o;
      });
      juntas = doMes.concat(juntas);
    }
    return juntas.slice(-limite);
  }
  return { registrar, status, daConversa, lembrar, jaVisto: (id) => !!id && vistos.has(id), dir };
}

module.exports = { criar, mesAnterior };
