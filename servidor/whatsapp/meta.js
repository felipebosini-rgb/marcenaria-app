'use strict';
/*
 * WhatsApp Cloud API (Meta), sem dependências: conferir o aviso (webhook), ler o que chegou, mandar mensagens e
 * baixar a mídia. Não guarda estado; quem chama passa a configuração já aberta (token e segredo em texto, só em memória).
 *
 *   conf = { numeroId, token, segredoApp, versao?, base? }   base: outro endereço nos testes (Meta simulada)
 *
 * Aviso da Meta: POST com o corpo assinado em X-Hub-Signature-256 ("sha256=" + HMAC-SHA256 do corpo cru com o segredo
 * do app). A verificação inicial é um GET com hub.mode=subscribe, hub.verify_token e hub.challenge.
 * Mensagem fora da janela de 24 h (o cliente não escreveu nas últimas 24 h) só sai por modelo aprovado.
 */
const crypto = require('crypto');
const { pedir, indisponivel } = require('../provedor-http');
const { ErroCobranca } = require('../cobranca-erro');

const VERSAO = 'v23.0';
const MAX_MIDIA = 25 * 1024 * 1024;
const base = (conf) => String(conf.base || 'https://graph.facebook.com').replace(/\/+$/, '') + '/' + (conf.versao || VERSAO);

// ---------- aviso (webhook) ----------
function assinaturaOk(corpo, cabecalho, segredoApp) {
  if (!segredoApp || !cabecalho) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(cabecalho).trim());
  if (!m) return false;
  const esperado = crypto.createHmac('sha256', String(segredoApp)).update(Buffer.isBuffer(corpo) ? corpo : Buffer.from(String(corpo))).digest();
  const recebido = Buffer.from(m[1], 'hex');
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
}

// GET de verificação: devolve o desafio para responder, ou null (não é a Meta ou o token não confere)
function verificacao(params, tokenVerificacao) {
  const g = (k) => (params && typeof params.get === 'function' ? params.get(k) : params && params[k]);
  if (g('hub.mode') !== 'subscribe' || !tokenVerificacao) return null;
  const a = Buffer.from(String(g('hub.verify_token') || '')), b = Buffer.from(String(tokenVerificacao));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  const c = String(g('hub.challenge') || '');
  return /^[A-Za-z0-9_-]{1,128}$/.test(c) ? c : null;
}

const texto = (v, max) => String(v == null ? '' : v).slice(0, max || 4096);
const MIDIAS = ['image', 'audio', 'video', 'document', 'sticker'];
const TIPO = { text: 'texto', image: 'imagem', audio: 'audio', video: 'video', document: 'documento', sticker: 'figurinha', location: 'local', contacts: 'contato', button: 'botao', interactive: 'botao', reaction: 'reacao' };

// corpo do aviso → { mensagens: [...], status: [...] } (o que não é mensagem do WhatsApp fica de fora)
function eventos(corpo) {
  const r = { mensagens: [], status: [] };
  if (!corpo || corpo.object !== 'whatsapp_business_account' || !Array.isArray(corpo.entry)) return r;
  for (const e of corpo.entry) {
    for (const ch of (e && Array.isArray(e.changes) ? e.changes : [])) {
      const v = ch && ch.field === 'messages' && ch.value;
      if (!v || typeof v !== 'object') continue;
      const numeroId = String((v.metadata && v.metadata.phone_number_id) || '');
      const nomes = {};
      for (const c of Array.isArray(v.contacts) ? v.contacts : []) if (c && c.wa_id) nomes[String(c.wa_id)] = texto(c.profile && c.profile.name, 120);
      for (const m of Array.isArray(v.messages) ? v.messages : []) {
        if (!m || !m.id || !m.from) continue;
        const de = String(m.from).replace(/\D/g, '');
        const x = { id: texto(m.id, 200), numeroId, de, nome: nomes[de] || '', em: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString(), tipo: TIPO[m.type] || 'outro', texto: '' };
        if (m.type === 'text') x.texto = texto(m.text && m.text.body);
        if (MIDIAS.includes(m.type) && m[m.type]) {
          const md = m[m.type];
          x.midia = { id: texto(md.id, 200), mime: texto(md.mime_type, 100), nome: texto(md.filename, 200) };
          x.texto = texto(md.caption);
        }
        if (m.type === 'button' && m.button) { x.texto = texto(m.button.text, 200); x.resposta = texto(m.button.payload, 200); }
        if (m.type === 'interactive' && m.interactive) {
          const b = m.interactive.button_reply || m.interactive.list_reply || {};
          x.texto = texto(b.title, 200); x.resposta = texto(b.id, 200);
        }
        if (m.type === 'location' && m.location) x.texto = texto([m.location.name, m.location.address, m.location.latitude + ',' + m.location.longitude].filter(Boolean).join(' · '), 500);
        if (m.type === 'reaction' && m.reaction) { x.texto = texto(m.reaction.emoji, 20); x.respondeA = texto(m.reaction.message_id, 200); }
        if (m.context && m.context.id && !x.respondeA) x.respondeA = texto(m.context.id, 200);
        r.mensagens.push(x);
      }
      for (const st of Array.isArray(v.statuses) ? v.statuses : []) {
        if (!st || !st.id || !st.status) continue;
        const erro = Array.isArray(st.errors) && st.errors[0] ? { codigo: st.errors[0].code, texto: texto(st.errors[0].title || st.errors[0].message, 300) } : null;
        r.status.push({ id: texto(st.id, 200), numeroId, status: texto(st.status, 20), para: String(st.recipient_id || '').replace(/\D/g, ''), em: st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString(), erro });
      }
    }
  }
  return r;
}

// ---------- mensagens para mandar (corpo do pedido à API) ----------
function corpoTexto(para, t) {
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: String(para), type: 'text', text: { body: texto(t), preview_url: false } };
}
// até 3 botões; título até 20 letras; id até 256
function corpoBotoes(para, t, botoes) {
  const L = (Array.isArray(botoes) ? botoes : []).slice(0, 3).map((b, i) => ({ type: 'reply', reply: { id: texto(b.id || 'b' + i, 256), title: texto(b.titulo, 20) } }));
  if (!L.length) throw new RangeError('botões');
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: String(para), type: 'interactive', interactive: { type: 'button', body: { text: texto(t, 1024) }, action: { buttons: L } } };
}
// modelo aprovado: nome, idioma e as variáveis do corpo ({{1}}, {{2}}...)
function corpoModelo(para, nome, idioma, variaveis) {
  const tpl = { name: String(nome), language: { code: String(idioma || 'pt_BR') } };
  const vs = (Array.isArray(variaveis) ? variaveis : []).map((v) => ({ type: 'text', text: texto(v, 1024) }));
  if (vs.length) tpl.components = [{ type: 'body', parameters: vs }];
  return { messaging_product: 'whatsapp', recipient_type: 'individual', to: String(para), type: 'template', template: tpl };
}

// ---------- pedidos à API ----------
// erro da Meta → mensagem em português, com o código para quem chama decidir
function erroMeta(r) {
  const e = (r.json && r.json.error) || {};
  const c = Number(e.code) || 0;
  const detalhe = String(e.message || r.texto || '').slice(0, 300);
  if (r.status >= 500) return indisponivel('O WhatsApp (Meta)', r);
  const m = (codigo, msg, st) => Object.assign(new ErroCobranca(codigo, msg, st || 502), { codigoMeta: c, detalhe });
  if (c === 190 || r.status === 401) return m('token', 'O token do WhatsApp está errado ou venceu. Gere um token novo no painel da Meta e salve em Configurações › WhatsApp.', 502);
  if (c === 131030) return m('fora_da_lista', 'Com o número de teste da Meta, só dá para mandar para os números cadastrados como destinatários no painel da Meta.', 422);
  if (c === 131047) return m('janela_24h', 'Passaram mais de 24 horas desde a última mensagem desta pessoa: só dá para mandar um modelo aprovado.', 422);
  if (c === 131026) return m('nao_entregue', 'O WhatsApp não conseguiu entregar: o número pode não ter WhatsApp.', 422);
  if (c === 132000 || c === 132001 || c === 132005 || c === 132007 || c === 132012) return m('modelo', 'O modelo de mensagem não existe, não está aprovado ou as variáveis não batem: ' + detalhe, 422);
  if ([4, 80007, 130429, 131048, 131056].includes(c)) return m('limite', 'O WhatsApp limitou os envios agora. Tente de novo em alguns minutos.', 503);
  if (c === 100 || r.status === 400) return m('parametro', 'O WhatsApp recusou o pedido: ' + detalhe, 422);
  return m('meta', 'O WhatsApp recusou o pedido (erro ' + (c || r.status) + '): ' + detalhe, 502);
}
function exigeConf(conf) {
  if (!conf || !conf.numeroId || !conf.token) throw new ErroCobranca('sem_config', 'O WhatsApp ainda não está configurado (Configurações › WhatsApp).', 409);
}
// manda uma mensagem (corpo montado acima) → id da mensagem na Meta
async function enviar(conf, corpo) {
  exigeConf(conf);
  const r = await pedir({ url: base(conf) + '/' + encodeURIComponent(conf.numeroId) + '/messages', metodo: 'POST', cabecalhos: { authorization: 'Bearer ' + conf.token }, corpo, tempoMs: 30000, nome: 'o WhatsApp' });
  if (r.status < 200 || r.status >= 300) throw erroMeta(r);
  const id = r.json && Array.isArray(r.json.messages) && r.json.messages[0] && r.json.messages[0].id;
  if (!id) throw new ErroCobranca('meta', 'O WhatsApp não devolveu o número da mensagem.', 502);
  return String(id);
}
// dados do número (para conferir a configuração): nome verificado e número exibido
async function numero(conf) {
  exigeConf(conf);
  const r = await pedir({ url: base(conf) + '/' + encodeURIComponent(conf.numeroId) + '?fields=display_phone_number,verified_name,quality_rating', cabecalhos: { authorization: 'Bearer ' + conf.token }, tempoMs: 20000, nome: 'o WhatsApp' });
  if (r.status < 200 || r.status >= 300) throw erroMeta(r);
  const j = r.json || {};
  return { exibido: String(j.display_phone_number || ''), nome: String(j.verified_name || ''), qualidade: String(j.quality_rating || '') };
}
// baixa a mídia de uma mensagem → { buffer, mime }. Duas etapas: endereço temporário, depois o arquivo (com o token).
async function baixarMidia(conf, midiaId) {
  exigeConf(conf);
  const cab = { authorization: 'Bearer ' + conf.token };
  const r = await pedir({ url: base(conf) + '/' + encodeURIComponent(midiaId), cabecalhos: cab, tempoMs: 20000, nome: 'o WhatsApp' });
  if (r.status < 200 || r.status >= 300) throw erroMeta(r);
  const j = r.json || {};
  if (!j.url) throw new ErroCobranca('meta', 'O WhatsApp não devolveu o endereço da mídia.', 502);
  // o token só segue para o endereço da própria Meta, por https (na Meta simulada dos testes, o endereço dela)
  let destino;
  try { destino = new URL(String(j.url)); } catch (e) { throw new ErroCobranca('meta', 'Endereço de mídia inválido.', 502); }
  const daMeta = destino.protocol === 'https:' && /(^|\.)(fbsbx\.com|facebook\.com|whatsapp\.net|fbcdn\.net)$/.test(destino.hostname);
  if (!daMeta && !(conf.base && destino.origin === new URL(conf.base).origin)) throw new ErroCobranca('meta', 'Endereço de mídia fora da Meta: não baixado.', 502);
  if (Number(j.file_size) > MAX_MIDIA) throw new ErroCobranca('grande', 'Arquivo grande demais para guardar (' + Math.round(Number(j.file_size) / 1048576) + ' MB).', 413);
  const a = await pedir({ url: String(j.url), cabecalhos: Object.assign({ accept: '*/*' }, cab), tempoMs: 120000, nome: 'o WhatsApp' });
  if (a.status < 200 || a.status >= 300) throw erroMeta(a);
  if (a.buffer.length > MAX_MIDIA) throw new ErroCobranca('grande', 'Arquivo grande demais para guardar.', 413);
  return { buffer: a.buffer, mime: String(j.mime_type || a.cabecalhos['content-type'] || '') };
}

// ---------- modelos de mensagem (questionário de primeiro uso) ----------
// manda um modelo para a Meta aprovar. md: { nome, texto (com {{1}}, {{2}}...), exemplo: [valores] }. → { id, status }
async function criarModelo(conf, wabaId, md) {
  exigeConf(conf);
  if (!/^\d{8,20}$/.test(String(wabaId || ''))) throw new ErroCobranca('sem_waba', 'Falta a identificação da conta (WhatsApp Business Account ID).', 409);
  const corpo = { name: md.nome, language: md.idioma || 'pt_BR', category: 'UTILITY', components: [{ type: 'BODY', text: md.texto }] };
  if (md.exemplo && md.exemplo.length) corpo.components[0].example = { body_text: [md.exemplo] };
  const r = await pedir({ url: base(conf) + '/' + encodeURIComponent(wabaId) + '/message_templates', metodo: 'POST', cabecalhos: { authorization: 'Bearer ' + conf.token }, corpo, tempoMs: 30000, nome: 'o WhatsApp' });
  if (r.status < 200 || r.status >= 300) {
    const e = erroMeta(r);
    // já existe um modelo com esse nome e idioma: não é erro, é só conferir a situação depois
    if (/already exists|já existe|ja existe/i.test(e.detalhe || '') || (r.json && r.json.error && r.json.error.error_subcode === 2388024)) e.codigo = 'ja_existe';
    throw e;
  }
  return { id: String((r.json && r.json.id) || ''), status: String((r.json && r.json.status) || 'PENDING') };
}
// modelos da conta → [{ nome, idioma, status }]
async function modelos(conf, wabaId) {
  exigeConf(conf);
  const r = await pedir({ url: base(conf) + '/' + encodeURIComponent(wabaId) + '/message_templates?fields=name,status,language&limit=200', cabecalhos: { authorization: 'Bearer ' + conf.token }, tempoMs: 20000, nome: 'o WhatsApp' });
  if (r.status < 200 || r.status >= 300) throw erroMeta(r);
  return (r.json && Array.isArray(r.json.data) ? r.json.data : []).map((x) => ({ nome: String(x.name || ''), idioma: String(x.language || ''), status: String(x.status || '') }));
}

module.exports = { assinaturaOk, verificacao, eventos, corpoTexto, corpoBotoes, corpoModelo, enviar, numero, baixarMidia, criarModelo, modelos, erroMeta, VERSAO, MAX_MIDIA };
