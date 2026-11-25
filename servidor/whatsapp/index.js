'use strict';
/*
 * WhatsApp oficial da empresa (Cloud API da Meta), parte 1: a base, sem a atendente com IA.
 * Plano: /planos/atendente-whatsapp-fase1.md (bloco A). Só na nuvem: a Meta precisa de um endereço https público.
 *
 * O que faz:
 *  - Configuração (cfg.whatsapp): id do número, id da conta (WABA), token e segredo do app (cifrados pelo segredo.js),
 *    token de verificação do aviso (gerado aqui), ligado/desligado. Desligado por padrão: nada muda no sistema.
 *  - Aviso da Meta (/webhooks/whatsapp): confere a assinatura, ignora repetidas, guarda cada mensagem no arquivo do mês
 *    (mensagens.js), reconhece quem escreveu pelo número (equipe pelo telefone do usuário, cliente pelo telefone do
 *    cadastro) e atualiza o contato e a conversa (coleções contatosWhatsapp e conversas, só o servidor grava).
 *    Foto, áudio, vídeo e documento são baixados depois de responder à Meta e guardados na pasta dos arquivos.
 *  - Envio: texto, botões e modelo aprovado; cada envio também vai para o arquivo e para a conversa.
 *
 * Contato: id 'wa' + chave do número (telefone.chave). tipo 'equipe' | 'cliente' | 'desconhecido'.
 * Conversa: uma por contato, id 'wc' + chave. estado 'humano' (sem atendente, quem responde é uma pessoa).
 * A janela de 24 h (quando dá para mandar texto livre) conta da última mensagem que a pessoa mandou.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const meta = require('./meta');
const mensagensMod = require('./mensagens');
const telefone = require('../telefone');
const { ErroCobranca } = require('../cobranca-erro');

const JANELA = 24 * 3600 * 1000;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/pdf': 'pdf' };
const extDe = (mime) => EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || 'bin';
const idContato = (numero) => 'wa' + telefone.chave(numero);
const idConversa = (numero) => 'wc' + telefone.chave(numero);
const previa = (m) => String(m.texto || (m.tipo === 'audio' ? '[áudio]' : m.tipo === 'imagem' ? '[foto]' : m.tipo === 'documento' ? '[documento]' : m.tipo === 'video' ? '[vídeo]' : '[' + m.tipo + ']')).slice(0, 120);

/*
 * ctx: { cfg, salvarConfig, db, aplicarVarios, dados, arquivos, segredo, acesso, avisar, teste? }
 *   teste: { base } endereço da Meta simulada (testes automáticos)
 */
function criar(ctx) {
  const msgs = mensagensMod.criar(path.join(ctx.dados, 'whatsapp'));
  const c = () => (ctx.cfg.whatsapp && typeof ctx.cfg.whatsapp === 'object' ? ctx.cfg.whatsapp : {});
  // configuração com o token e o segredo abertos (só em memória)
  function conf() {
    const w = c();
    return { numeroId: w.numeroId || '', token: ctx.segredo.abrir(w.token), segredoApp: ctx.segredo.abrir(w.segredoApp), base: ctx.teste && ctx.teste.base };
  }
  const ligado = () => !!(c().ligado && c().numeroId && c().token && c().segredoApp);
  // DDI de Configurações › Mensagens do WhatsApp (documento config/geral do banco)
  const ddi = () => { const g = (ctx.db.cols.config || {}).geral; return String((g && g.wa && g.wa.ddi) || '55').replace(/\D/g, '') || '55'; };

  // ---------- quem escreveu ----------
  function identificar(numero) {
    const equipe = ctx.acesso ? ctx.acesso.porTelefone(numero) : null;
    if (equipe) return { tipo: 'equipe', usuario: equipe.usuario, nomeCadastro: equipe.nome, clienteIds: [] };
    const ids = [];
    for (const [id, cl] of Object.entries(ctx.db.cols.clientes || {})) {
      if (cl && cl.telefone && telefone.mesmo(telefone.normalizar(cl.telefone, ddi()), numero)) ids.push(id);
    }
    if (ids.length) return { tipo: 'cliente', clienteIds: ids.sort(), nomeCadastro: ids.length === 1 ? String(ctx.db.cols.clientes[ids[0]].nome || '') : '' };
    return { tipo: 'desconhecido', clienteIds: [] };
  }

  // ---------- mídia (depois de responder à Meta) ----------
  const fila = [];
  let baixando = false;
  function nomeMidia(metaId, mime) { return 'wa-' + crypto.createHash('sha256').update(String(metaId)).digest('hex').slice(0, 16) + '.' + extDe(mime); }
  async function baixarFila() {
    if (baixando) return;
    baixando = true;
    try {
      while (fila.length) {
        const it = fila.shift();
        try {
          const r = await meta.baixarMidia(conf(), it.midiaId);
          fs.writeFileSync(path.join(ctx.arquivos, it.arquivo), r.buffer);
          msgs.status({ metaId: it.metaId, status: 'midia_ok', arquivo: it.arquivo, bytes: r.buffer.length });
        } catch (e) {
          it.tentativas = (it.tentativas || 0) + 1;
          if (it.tentativas < 3 && !(e instanceof ErroCobranca && e.codigo === 'grande')) setTimeout(() => { fila.push(it); baixarFilaSeguro(); }, (ctx.teste ? 200 : 30000) * it.tentativas).unref();
          else { try { msgs.status({ metaId: it.metaId, status: 'midia_erro', erro: { texto: String(e.message || e).slice(0, 300) } }); } catch (e2) { console.error('WhatsApp: não consegui registrar a falha da mídia:', e2.message); } }
        }
      }
    } finally { baixando = false; }
  }
  const baixarFilaSeguro = () => { baixarFila().catch((e) => console.error('WhatsApp: erro ao baixar mídia:', e.message)); };

  // ---------- aviso da Meta ----------
  // corpo: Buffer cru (a assinatura é do corpo exato). Devolve { status, json }.
  function receber(corpo, cabecalhos) {
    const w = c();
    if (!w.segredoApp) return { status: 404, json: { erro: 'desligado' } };
    if (!meta.assinaturaOk(corpo, cabecalhos['x-hub-signature-256'], conf().segredoApp)) return { status: 401, json: { erro: 'assinatura' } };
    let dados;
    try { dados = JSON.parse(corpo.toString('utf8')); } catch (e) { return { status: 400, json: { erro: 'json' } }; }
    // desligado (mas com o segredo): responde 200 para a Meta não insistir, e não guarda nada
    if (!w.ligado) return { status: 200, json: { ok: true, ignorado: 'desligado' } };
    const ev = meta.eventos(dados);
    let novas = 0;
    for (const m of ev.mensagens) {
      if (m.numeroId && w.numeroId && m.numeroId !== w.numeroId) continue; // outro número da mesma conta
      if (msgs.jaVisto(m.id)) continue;
      const numero = m.de;
      if (!telefone.chave(numero)) continue;
      const quem = identificar(numero);
      const idC = idContato(numero), idV = idConversa(numero);
      const contatoAntes = ctx.db.cols.contatosWhatsapp[idC], conversaAntes = ctx.db.cols.conversas[idV];
      const midia = m.midia ? { id: m.midia.id, mime: m.midia.mime, nome: m.midia.nome, arquivo: nomeMidia(m.id, m.midia.mime) } : undefined;
      // primeiro o arquivo (com fsync), depois o banco. O id só passa a contar como visto depois do banco: se o banco
      // falhar, a Meta reenvia e a mensagem entra de novo (no arquivo pode ficar uma linha repetida, nunca uma perdida)
      msgs.registrar({ conversa: idV, dir: 'entrada', autor: 'contato', numero, nome: m.nome, tipo: m.tipo, texto: m.texto, midia, resposta: m.resposta, respondeA: m.respondeA, metaId: m.id, em: m.em }, { lembrar: false });
      const contato = { numero, nomeWhatsapp: m.nome || (contatoAntes && contatoAntes.nomeWhatsapp) || '', tipo: quem.tipo, usuario: quem.usuario || null, clienteIds: quem.clienteIds, nomeCadastro: quem.nomeCadastro || '', situacao: (contatoAntes && contatoAntes.situacao) || 'ativo', ultimaMsgEm: m.em };
      if (!contatoAntes) contato.criadoEm = m.em;
      const conversa = { contatoId: idC, numero, estado: (conversaAntes && conversaAntes.estado) || 'humano', ultimaEntradaEm: m.em, ultimaMsgEm: m.em, previa: previa(m), naoLidas: ((conversaAntes && conversaAntes.naoLidas) || 0) + 1 };
      if (!conversaAntes) conversa.criadaEm = m.em;
      ctx.aplicarVarios([{ op: 'update', coll: 'contatosWhatsapp', id: idC, data: contato }, { op: 'update', coll: 'conversas', id: idV, data: conversa }]);
      msgs.lembrar(m.id);
      if (midia) { fila.push({ metaId: m.id, midiaId: midia.id, arquivo: midia.arquivo }); }
      novas++;
    }
    for (const st of ev.status) {
      if (st.numeroId && w.numeroId && st.numeroId !== w.numeroId) continue;
      msgs.status({ metaId: st.id, status: st.status, erro: st.erro || undefined, em: st.em });
      if (st.status === 'failed' && st.para) {
        const idV = idConversa(st.para);
        if (ctx.db.cols.conversas[idV]) ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: idV, data: { ultimoErro: { em: st.em, texto: (st.erro && st.erro.texto) || 'Não entregue', codigo: (st.erro && st.erro.codigo) || null } } }]);
      }
    }
    if (novas || ev.status.length) avisoEm = new Date().toISOString();
    if (fila.length) setImmediate(baixarFilaSeguro);
    return { status: 200, json: { ok: true, novas } };
  }
  let avisoEm = '';
  function verificar(params) { return meta.verificacao(params, c().tokenVerificacao); }

  // ---------- envio ----------
  // conteudo: { texto } | { texto, botoes: [{id, titulo}] } | { modelo: { nome, idioma, variaveis } }
  async function enviar(numero, conteudo, autor) {
    if (!ligado()) throw new ErroCobranca('desligado', 'O WhatsApp está desligado ou incompleto em Configurações › WhatsApp.', 409);
    const para = telefone.normalizar(numero, ddi());
    if (!para) throw new ErroCobranca('numero', 'Número de WhatsApp inválido.', 422);
    const k = conteudo || {};
    let corpo, tipo;
    if (k.modelo) { corpo = meta.corpoModelo(para, k.modelo.nome, k.modelo.idioma, k.modelo.variaveis); tipo = 'modelo'; }
    else if (k.botoes) { corpo = meta.corpoBotoes(para, k.texto, k.botoes); tipo = 'botoes'; }
    else { if (!String(k.texto || '').trim()) throw new ErroCobranca('texto', 'Escreva a mensagem.', 422); corpo = meta.corpoTexto(para, k.texto); tipo = 'texto'; }
    const idV = idConversa(para), conv = ctx.db.cols.conversas[idV];
    // texto livre fora da janela de 24 h: a Meta recusa; avisa antes de tentar
    if (tipo !== 'modelo' && !(conv && conv.ultimaEntradaEm && Date.now() - Date.parse(conv.ultimaEntradaEm) < JANELA)) {
      throw new ErroCobranca('janela_24h', 'Esta pessoa não escreveu nas últimas 24 horas. Fora desse prazo, o WhatsApp só deixa mandar um modelo aprovado.', 422);
    }
    const metaId = await meta.enviar(conf(), corpo);
    const em = new Date().toISOString();
    const textoReg = tipo === 'modelo' ? '[modelo ' + k.modelo.nome + ']' + ((k.modelo.variaveis || []).length ? ' ' + k.modelo.variaveis.join(' · ') : '') : String(k.texto);
    // a mensagem já saiu: falha ao registrar não vira erro (a pessoa tentaria de novo e o cliente receberia duas vezes)
    let reg = { id: '' };
    try { reg = msgs.registrar({ conversa: idV, dir: 'saida', autor: autor || 'sistema', numero: para, tipo, texto: textoReg, botoes: k.botoes || undefined, metaId, em }); }
    catch (e) { console.error('WhatsApp: mensagem enviada, mas não consegui registrar:', e.message); return { id: '', metaId, semRegistro: true }; }
    const quem = conv ? null : identificar(para);
    const ops = [{ op: 'update', coll: 'conversas', id: idV, data: Object.assign({ contatoId: idContato(para), numero: para, ultimaMsgEm: em, previa: textoReg.slice(0, 120) }, conv ? {} : { estado: 'humano', criadaEm: em, naoLidas: 0 }) }];
    if (!ctx.db.cols.contatosWhatsapp[idContato(para)]) ops.push({ op: 'update', coll: 'contatosWhatsapp', id: idContato(para), data: { numero: para, nomeWhatsapp: '', tipo: quem.tipo, usuario: quem.usuario || null, clienteIds: quem.clienteIds, nomeCadastro: quem.nomeCadastro || '', situacao: 'ativo', criadoEm: em, ultimaMsgEm: em } });
    try { ctx.aplicarVarios(ops); } catch (e) { console.error('WhatsApp: mensagem enviada, conversa não atualizada:', e.message); return { id: reg.id, metaId, semRegistro: true }; }
    return { id: reg.id, metaId };
  }

  // ---------- configuração (tela) ----------
  function resumo() {
    const w = c();
    return {
      ligado: !!w.ligado, pronto: ligado(), numeroId: w.numeroId || '', wabaId: w.wabaId || '', temToken: !!w.token, temSegredo: !!w.segredoApp,
      tokenVerificacao: w.tokenVerificacao || '', numeroExibido: w.numeroExibido || '', nomeVerificado: w.nomeVerificado || '', conferidoEm: w.conferidoEm || '',
      ultimoAviso: avisoEm || w.ultimoAviso || '', ultimoErro: w.ultimoErro || null, versaoApi: meta.VERSAO,
      contatos: Object.keys(ctx.db.cols.contatosWhatsapp || {}).length, conversas: Object.keys(ctx.db.cols.conversas || {}).length,
    };
  }
  // grava o que veio da tela. Token e segredo em branco = mantém os que já existem. Devolve '' ou a mensagem de erro.
  function salvar(m) {
    m = m && typeof m === 'object' ? m : {};
    const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
    if (m.numeroId != null && m.numeroId !== '' && !/^\d{8,20}$/.test(dig(m.numeroId))) return 'A identificação do número (Phone number ID) tem só números, de 8 a 20 dígitos.';
    if (m.wabaId != null && m.wabaId !== '' && !/^\d{8,20}$/.test(dig(m.wabaId))) return 'A identificação da conta (WhatsApp Business Account ID) tem só números, de 8 a 20 dígitos.';
    if (m.token != null && m.token !== '' && !/^[A-Za-z0-9_-]{20,1000}$/.test(String(m.token).trim())) return 'O token da Meta parece incompleto. Copie de novo do painel da Meta.';
    if (m.segredoApp != null && m.segredoApp !== '' && !/^[a-f0-9]{32}$/i.test(String(m.segredoApp).trim())) return 'O segredo do app da Meta tem 32 letras e números (Configurações do app › Básico › Chave secreta do app).';
    const w = Object.assign({}, c());
    if (m.numeroId != null) { const n = dig(m.numeroId); if (n !== w.numeroId) { w.numeroExibido = ''; w.nomeVerificado = ''; w.conferidoEm = ''; } w.numeroId = n; }
    if (m.wabaId != null) w.wabaId = dig(m.wabaId);
    if (m.token) w.token = ctx.segredo.proteger(String(m.token).trim());
    if (m.segredoApp) w.segredoApp = ctx.segredo.proteger(String(m.segredoApp).trim());
    if (!w.tokenVerificacao) w.tokenVerificacao = crypto.randomBytes(18).toString('base64url');
    if (m.ligado != null) {
      if (m.ligado === true && !(w.numeroId && w.token && w.segredoApp)) return 'Para ligar, preencha a identificação do número, o token e o segredo do app.';
      w.ligado = m.ligado === true;
    }
    const antes = ctx.cfg.whatsapp;
    ctx.cfg.whatsapp = w;
    if (!ctx.salvarConfig()) { ctx.cfg.whatsapp = antes; return 'Não consegui gravar a configuração no disco do servidor. Nada foi alterado: tente de novo.'; }
    return '';
  }
  // confere o número na Meta (token e id certos) e guarda o número exibido e o nome verificado
  async function conferir() {
    const w = c();
    try {
      const n = await meta.numero(conf());
      Object.assign(w, { numeroExibido: n.exibido, nomeVerificado: n.nome, conferidoEm: new Date().toISOString(), ultimoErro: null });
      ctx.cfg.whatsapp = w; ctx.salvarConfig();
      return n;
    } catch (e) {
      if (e instanceof ErroCobranca) { w.ultimoErro = { em: new Date().toISOString(), texto: e.message }; ctx.cfg.whatsapp = w; ctx.salvarConfig(); }
      throw e;
    }
  }

  return { receber, verificar, enviar, resumo, salvar, conferir, ligado, identificar, mensagens: msgs, _fila: () => fila.length + (baixando ? 1 : 0) };
}

module.exports = { criar, idContato, idConversa, extDe, JANELA };
