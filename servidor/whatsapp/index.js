'use strict';
/*
 * WhatsApp oficial da empresa (Cloud API da Meta): a base (bloco A) e a ligação com a atendente com IA (bloco B, atendente.js).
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
 *  - Questionário de primeiro uso (bloco C, questionario.js): "configurar" e "confirmar" e as respostas do dono vão
 *    para o questionário, não para a atendente (marcadas no arquivo com questionario: true).
 *  - Pedidos de aprovação e visita técnica (bloco D, aprovacoes.js): o toque num botão "ap:..." e a data que a pessoa da
 *    equipe escreve depois de "Outra data" vão para as aprovações, não para a atendente. O agendador (a cada minuto)
 *    cuida dos prazos, do lembrete de véspera e da pergunta "virar projeto?".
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
const claudeMod = require('./claude');
const transcricaoMod = require('./transcricao');
const atendenteMod = require('./atendente');
const questionarioMod = require('./questionario');
const aprovacoesMod = require('./aprovacoes');
const { ErroCobranca } = require('../cobranca-erro');

const JANELA = 24 * 3600 * 1000;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'application/pdf': 'pdf' };
const extDe = (mime) => EXT[String(mime || '').split(';')[0].trim().toLowerCase()] || 'bin';
const idContato = (numero) => 'wa' + telefone.chave(numero);
const idConversa = (numero) => 'wc' + telefone.chave(numero);
const previa = (m) => String(m.texto || (m.tipo === 'audio' ? '[áudio]' : m.tipo === 'imagem' ? '[foto]' : m.tipo === 'documento' ? '[documento]' : m.tipo === 'video' ? '[vídeo]' : '[' + m.tipo + ']')).slice(0, 120);

/*
 * ctx: { cfg, salvarConfig, db, aplicarVarios, dados, arquivos, segredo, acesso, avisar, empresa: () => nome,
 *        segmentos: () => ['marcenaria'|'estofaria', ...] (segmento.js; sem ele, marcenaria),
 *        chaves: { claude, transcricao } (variáveis da implantação), modulo: (nome) => bool (modulos.js), teste? }
 * Módulo "atendente" (vendido à parte, /planos/atendente-modulo.md): sem ele, o WhatsApp oficial só recebe, guarda e a
 * equipe responde pela tela. A IA, a transcrição, o questionário, as aprovações e os lembretes só rodam com ele.
 *   teste: { base, claude, transcricao, esperaMs } endereços da Meta, do Claude e da transcrição simulados (testes)
 */
const LIMITE_DIA_PADRAO = 2; // US$ por dia, até a empresa mudar em Configurações
// áudio maior que isso não vai para a transcrição (nota de voz do WhatsApp ≈ 120 kB por minuto: cerca de 10 minutos e
// mais, nas gravações de qualidade maior); a atendente pede para a pessoa escrever ou passa para a equipe ouvir
const MAX_AUDIO_TRANSCREVER = 10 * 120000; // 10 minutos de nota de voz (≈ 120 kB por minuto, ver transcricao.js)
const SEM_MODULO = 'O módulo Atendente de WhatsApp não está ativo nesta instalação. Fale com o fornecedor.';
const BASE_Q = ['regiao', 'prazo', 'materiais', 'pagamento', 'endereco', 'avaliacao'];
function criar(ctx) {
  const msgs = mensagensMod.criar(path.join(ctx.dados, 'whatsapp'));
  const c = () => (ctx.cfg.whatsapp && typeof ctx.cfg.whatsapp === 'object' ? ctx.cfg.whatsapp : {});
  const confAt = () => (c().atendente && typeof c().atendente === 'object' ? c().atendente : {});
  const teste = ctx.teste || {};
  const modOn = () => !!(ctx.modulo && ctx.modulo('atendente'));
  const exigeModulo = () => { if (!modOn()) throw new ErroCobranca('sem_modulo', SEM_MODULO, 403); };
  const chaves = ctx.chaves || {};
  const claude = claudeMod.criar({ chave: chaves.claude || '', base: teste.claude, dir: msgs.dir, limiteDia: () => (confAt().limiteDia > 0 ? confAt().limiteDia : LIMITE_DIA_PADRAO), esperaMs: teste.esperaMs });
  const transcricao = transcricaoMod.criar({ chave: chaves.transcricao || '', base: teste.transcricao, esperaMs: teste.esperaMs });
  // configuração com o token e o segredo abertos (só em memória)
  function conf() {
    const w = c();
    return { numeroId: w.numeroId || '', token: ctx.segredo.abrir(w.token, 'whatsapp/token'), segredoApp: ctx.segredo.abrir(w.segredoApp, 'whatsapp/segredoApp'), base: ctx.teste && ctx.teste.base };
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
  let agendadas = 0, transcrevendo = 0; // para o porteiro saber se a empresa está ocupada (ocupado())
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
          mexeu([it.idV]);
          if (it.tipo === 'audio') await transcrever(it, r.buffer);
        } catch (e) {
          it.tentativas = (it.tentativas || 0) + 1;
          if (it.tentativas < 3 && !(e instanceof ErroCobranca && e.codigo === 'grande')) {
            agendadas++;
            setTimeout(() => { agendadas--; fila.push(it); baixarFilaSeguro(); }, (ctx.teste ? 200 : 30000) * it.tentativas).unref();
          }
          else {
            try { msgs.status({ metaId: it.metaId, status: 'midia_erro', erro: { texto: String(e.message || e).slice(0, 300) } }); } catch (e2) { console.error('WhatsApp: não consegui registrar a falha da mídia:', e2.message); }
            mexeu([it.idV]);
            if (it.tipo === 'audio' && modOn()) fimAudio(it, null, 'não baixou');
          }
        }
      }
    } finally { baixando = false; }
  }
  // áudio: transcreve e só então a atendente olha a conversa (o texto entra na hora da transcrição)
  async function transcrever(it, buffer) {
    if (!modOn()) return; // sem o módulo: o áudio só fica para tocar na tela
    if (!transcricao.pronto()) return fimAudio(it, null, 'sem transcrição configurada');
    if (buffer.length > MAX_AUDIO_TRANSCREVER) return fimAudio(it, null, 'áudio longo demais para transcrever (mais de 10 minutos)');
    if (claude.estourou()) return fimAudio(it, null, 'limite de gasto do dia');
    transcrevendo++;
    try { const r = await transcricao.transcrever(buffer, it.mime, it.arquivo); claude.somarTranscricao(r.usd); fimAudio(it, r.texto, null); }
    catch (e) { console.error('WhatsApp: transcrição falhou:', e.message); fimAudio(it, null, String(e.message).slice(0, 200)); }
    finally { transcrevendo--; }
  }
  function fimAudio(it, texto, erro) {
    try { msgs.status(texto != null ? { metaId: it.metaId, status: 'transcricao', texto } : { metaId: it.metaId, status: 'transcricao_erro', erro: { texto: erro } }); }
    catch (e) { console.error('WhatsApp: não consegui registrar a transcrição:', e.message); }
    mexeu([it.idV]);
    if (it.conversa) atendente.agendar(it.conversa);
  }
  // a mídia baixou, a transcrição chegou ou a Meta mandou "entregue/lida": a tela com a conversa aberta recarrega (bloco E)
  function mexeu(ids) {
    const ops = [...new Set(ids)].filter((id) => id && ctx.db.cols.conversas[id]).map((id) => ({ op: 'update', coll: 'conversas', id, data: { msgsEm: new Date().toISOString() } }));
    if (!ops.length) return;
    try { ctx.aplicarVarios(ops); } catch (e) { console.error('WhatsApp: não consegui marcar a conversa para a tela:', e.message); }
  }
  const baixarFilaSeguro = () => { baixarFila().catch((e) => console.error('WhatsApp: erro ao baixar mídia:', e.message)); };

  // conversa nova: com a atendente ligada, ela responde; senão, fica com a equipe
  const estadoInicial = () => (atendente && atendente.pronta() ? 'ia' : 'humano');
  let atendente = null, questionario = null, aprovacoes = null;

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
    const responder = new Set(), paraQuestionario = [], paraAprovacao = [], equipeEscreveu = new Map();
    for (const m of ev.mensagens) {
      if (m.numeroId && w.numeroId && m.numeroId !== w.numeroId) continue; // outro número da mesma conta
      if (msgs.jaVisto(m.id)) continue;
      const numero = m.de;
      if (!telefone.chave(numero)) continue;
      const quem = identificar(numero);
      const idC = idContato(numero), idV = idConversa(numero);
      const contatoAntes = ctx.db.cols.contatosWhatsapp[idC], conversaAntes = ctx.db.cols.conversas[idV];
      const midia = m.midia ? { id: m.midia.id, mime: m.midia.mime, nome: m.midia.nome, arquivo: nomeMidia(m.id, m.midia.mime) } : undefined;
      // configuração pelo WhatsApp: decide aqui (antes de gravar) para a atendente não ver nem responder essa mensagem
      let doQuestionario = false, daAprovacao = false;
      try { doQuestionario = modOn() && questionario.quer(numero, m, quem); } catch (e) { console.error('Questionário: erro ao conferir a mensagem:', e.message); }
      if (!doQuestionario && modOn()) { try { daAprovacao = aprovacoes.quer(numero, m, quem); } catch (e) { console.error('Aprovações: erro ao conferir a mensagem:', e.message); } }
      // primeiro o arquivo (com fsync), depois o banco. O id só passa a contar como visto depois do banco: se o banco
      // falhar, a Meta reenvia e a mensagem entra de novo (no arquivo pode ficar uma linha repetida, nunca uma perdida)
      // o código de "configurar" e "confirmar" não fica no arquivo nem na prévia (quem atende lê os dois)
      const textoReg = doQuestionario || /^\s*(configurar|confirmar)\s+\d{6}\s*$/i.test(m.texto || '') ? String(m.texto || '').replace(/\b(\d{6})\b/g, '••••••') : m.texto;
      msgs.registrar({ conversa: idV, dir: 'entrada', autor: 'contato', numero, nome: m.nome, tipo: m.tipo, texto: textoReg, midia, resposta: m.resposta, respondeA: m.respondeA, metaId: m.id, em: m.em, chegouEm: new Date().toISOString(), questionario: doQuestionario || undefined, aprovacao: daAprovacao || undefined }, { lembrar: false });
      const contato = { numero, nomeWhatsapp: m.nome || (contatoAntes && contatoAntes.nomeWhatsapp) || '', tipo: quem.tipo, usuario: quem.usuario || null, clienteIds: quem.clienteIds, nomeCadastro: quem.nomeCadastro || '', situacao: (contatoAntes && contatoAntes.situacao) || 'ativo', ultimaMsgEm: m.em };
      if (!contatoAntes) contato.criadoEm = m.em;
      // conversa encerrada (bloco E): a mensagem nova reabre, como uma conversa nova
      const reabre = !!(conversaAntes && conversaAntes.estado === 'encerrada');
      const conversa = { contatoId: idC, numero, estado: conversaAntes && conversaAntes.estado && !reabre ? conversaAntes.estado : estadoInicial(), ultimaEntradaEm: m.em, ultimaMsgEm: m.em, previa: previa(Object.assign({}, m, { texto: textoReg })), naoLidas: ((conversaAntes && conversaAntes.naoLidas) || 0) + 1 };
      // reaberta: começa limpa (o motivo de ter passado para a equipe e quem encerrou eram da conversa anterior)
      if (reabre) Object.assign(conversa, { passadaMotivo: null, passadaEm: null, passadaArea: null, encerradaPor: null, encerradaEm: null, reabertaEm: m.em });
      if (!conversaAntes) conversa.criadaEm = m.em;
      ctx.aplicarVarios([{ op: 'update', coll: 'contatosWhatsapp', id: idC, data: contato }, { op: 'update', coll: 'conversas', id: idV, data: conversa }]);
      msgs.lembrar(m.id);
      if (midia) { fila.push({ metaId: m.id, midiaId: midia.id, arquivo: midia.arquivo, tipo: m.tipo, mime: midia.mime, conversa: doQuestionario ? null : idV, idV }); }
      if (doQuestionario) paraQuestionario.push({ numero, m, quem });
      else if (daAprovacao) paraAprovacao.push({ numero, m, quem });
      else if (m.tipo !== 'audio') responder.add(idV); // áudio: depois da transcrição
      if (quem.tipo === 'equipe' && modOn()) equipeEscreveu.set(numero, quem);
      novas++;
    }
    const comStatus = [];
    for (const st of ev.status) {
      if (st.numeroId && w.numeroId && st.numeroId !== w.numeroId) continue;
      msgs.status({ metaId: st.id, status: st.status, erro: st.erro || undefined, em: st.em });
      if (st.para) comStatus.push(idConversa(st.para));
      if (st.status === 'failed' && st.para) {
        const idV = idConversa(st.para);
        if (ctx.db.cols.conversas[idV]) ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: idV, data: { ultimoErro: { em: st.em, texto: (st.erro && st.erro.texto) || 'Não entregue', codigo: (st.erro && st.erro.codigo) || null } } }]);
      }
    }
    mexeu(comStatus);
    if (novas || ev.status.length) avisoEm = new Date().toISOString();
    if (fila.length) setImmediate(baixarFilaSeguro);
    for (const idV of responder) atendente.agendar(idV);
    for (const x of paraQuestionario) questionario.tratar(x.numero, x.m, x.quem);
    for (const x of paraAprovacao) aprovacoes.tratar(x.numero, x.m, x.quem);
    // a janela de 24 h abriu: pedidos que chegaram só pelo modelo de aviso seguem agora com os botões
    for (const [numero, quem] of equipeEscreveu) aprovacoes.aoReceber(numero, quem).catch((e) => console.error('Aprovações: erro ao reenviar os botões:', e.message));
    return { status: 200, json: { ok: true, novas } };
  }
  let avisoEm = '';
  function verificar(params) { return meta.verificacao(params, c().tokenVerificacao); }

  // ---------- envio ----------
  // conteudo: { texto } | { texto, botoes: [{id, titulo}] } | { modelo: { nome, idioma, variaveis } }
  // extra: campos a mais no registro (a atendente guarda respondeAte: até que momento ela leu a conversa)
  async function enviar(numero, conteudo, autor, extra) {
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
    // extra.textoRegistro: o que fica no arquivo, quando o texto enviado tem um código que não deve ficar guardado
    const textoReg = extra && extra.textoRegistro ? String(extra.textoRegistro) : tipo === 'modelo' ? '[modelo ' + k.modelo.nome + ']' + ((k.modelo.variaveis || []).length ? ' ' + k.modelo.variaveis.join(' · ') : '') : String(k.texto);
    // a mensagem já saiu: falha ao registrar não vira erro (a pessoa tentaria de novo e o cliente receberia duas vezes)
    let reg = { id: '' };
    try { reg = msgs.registrar(Object.assign({}, extra && extra.respondeAte ? { respondeAte: extra.respondeAte } : {}, { conversa: idV, dir: 'saida', autor: autor || 'sistema', numero: para, tipo, texto: textoReg, botoes: k.botoes || undefined, metaId, em })); }
    catch (e) { console.error('WhatsApp: mensagem enviada, mas não consegui registrar:', e.message); return { id: '', metaId, semRegistro: true }; }
    const quem = conv ? null : identificar(para);
    const ops = [{ op: 'update', coll: 'conversas', id: idV, data: Object.assign({ contatoId: idContato(para), numero: para, ultimaMsgEm: em, previa: textoReg.slice(0, 120) }, conv ? {} : { estado: estadoInicial(), criadaEm: em, naoLidas: 0 }) }];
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
      moduloAtendente: modOn(), atendente: resumoAtendente(), modeloAviso: w.modeloAviso || null,
      questionario: questionario.resumo(), aprovacao: w.aprovacao || null, cobranca: w.cobranca || null, modelos: (w.modelos || []).map((x) => ({ nome: x.nome, status: x.status, erro: x.erro || '' })),
    };
  }
  function resumoAtendente() {
    const a = confAt(), g = claude.gastoHoje(), mes = claude.gastoMeses()[g.dia.slice(0, 7)] || { usd: 0 };
    return {
      ligada: !!a.ligada, pronta: atendente.pronta(), nome: a.nome || '', empresa: a.empresa || '', empresaPadrao: ctx.empresa ? ctx.empresa() : '', emojis: a.emojis !== false, base: a.base || '', baseQ: a.baseQ || {},
      limiteDia: a.limiteDia > 0 ? a.limiteDia : LIMITE_DIA_PADRAO, horario: a.horario || null,
      chaveClaude: claude.pronto(), transcricao: transcricao.pronto(), gastoHoje: g.usd, pedidosHoje: g.pedidos, transcricoesHoje: g.transcricoes, gastoMes: mes.usd,
      modelos: { atendimento: claudeMod.MODELO_ATENDIMENTO, equipe: claudeMod.MODELO_EQUIPE },
    };
  }
  // dados da atendente vindos da tela (no bloco C, também do questionário). Devolve '' ou a mensagem de erro.
  function validarAtendente(m, atual) {
    const a = Object.assign({}, atual);
    const txt = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
    if (m.nome != null) { a.nome = txt(m.nome, 30).replace(/\s+/g, ' '); }
    if (m.empresa != null) { a.empresa = txt(m.empresa, 60).replace(/\s+/g, ' '); }
    if (m.emojis != null) a.emojis = m.emojis !== false;
    // respostas do questionário para a base (região, prazo, materiais, garantia, pagamento, endereço, avaliação)
    if (m.baseQ != null) {
      if (typeof m.baseQ !== 'object' || Array.isArray(m.baseQ)) return { erro: 'Base do questionário inválida.' };
      const bq = {};
      for (const k of BASE_Q) { const v = txt(m.baseQ[k], 500).replace(/\s+/g, ' '); if (v) bq[k] = v; }
      if (m.baseQ.avaliacao && !/^https:\/\/\S+$/.test(bq.avaliacao || '')) return { erro: 'O link de avaliação precisa começar com https://.' };
      if (m.baseQ.garantiaMeses != null && m.baseQ.garantiaMeses !== '') { const g = Number(m.baseQ.garantiaMeses); if (!(Number.isInteger(g) && g >= 1 && g <= 240)) return { erro: 'A garantia vai de 1 a 240 meses.' }; bq.garantiaMeses = g; }
      a.baseQ = bq;
    }
    if (m.base != null) { if (String(m.base).length > 8000) return { erro: 'A base de respostas passa de 8.000 caracteres. Resuma um pouco.' }; a.base = txt(m.base, 8000); }
    if (m.limiteDia != null) { const l = Number(String(m.limiteDia).replace(',', '.')); if (!(l >= 0.5 && l <= 100)) return { erro: 'O limite de gasto por dia vai de US$ 0,50 a US$ 100.' }; a.limiteDia = Math.round(l * 100) / 100; }
    if (m.horario !== undefined) {
      if (m.horario === null) delete a.horario;
      else {
        const h = m.horario || {};
        const dias = Array.isArray(h.dias) ? [...new Set(h.dias.map(Number).filter((d) => d >= 0 && d <= 6))].sort() : [];
        if (!dias.length || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.inicio || '') || !/^([01]\d|2[0-3]):[0-5]\d$/.test(h.fim || '') || h.fim <= h.inicio) return { erro: 'Horário de atendimento inválido: escolha os dias e um início antes do fim.' };
        a.horario = { dias, inicio: h.inicio, fim: h.fim, fora: h.fora === 'anotar' ? 'anotar' : 'responder', texto: txt(h.texto, 80) };
      }
    }
    if (m.ligada != null) {
      if (m.ligada === true && !claude.pronto()) return { erro: 'Para ligar a atendente, o servidor precisa da chave da API do Claude (KLISTOCCH_CLAUDE_CHAVE). Veja nuvem/LEIA-ME.md.' };
      a.ligada = m.ligada === true;
    }
    return { a };
  }
  // grava o que veio da tela. Token e segredo em branco = mantém os que já existem. Devolve '' ou a mensagem de erro.
  function salvar(m) {
    m = m && typeof m === 'object' ? m : {};
    const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
    // sem o módulo, a parte da atendente não muda (desligar ela continua valendo)
    const soDesliga = m.atendente && typeof m.atendente === 'object' && Object.keys(m.atendente).length === 1 && m.atendente.ligada === false;
    if (!modOn() && ((m.atendente != null && !soDesliga) || m.aprovacao !== undefined)) return SEM_MODULO;
    if (m.numeroId != null && m.numeroId !== '' && !/^\d{8,20}$/.test(dig(m.numeroId))) return 'A identificação do número (Phone number ID) tem só números, de 8 a 20 dígitos.';
    if (m.wabaId != null && m.wabaId !== '' && !/^\d{8,20}$/.test(dig(m.wabaId))) return 'A identificação da conta (WhatsApp Business Account ID) tem só números, de 8 a 20 dígitos.';
    if (m.token != null && m.token !== '' && !/^[A-Za-z0-9_-]{20,1000}$/.test(String(m.token).trim())) return 'O token da Meta parece incompleto. Copie de novo do painel da Meta.';
    if (m.segredoApp != null && m.segredoApp !== '' && !/^[a-f0-9]{32}$/i.test(String(m.segredoApp).trim())) return 'O segredo do app da Meta tem 32 letras e números (Configurações do app › Básico › Chave secreta do app).';
    const w = Object.assign({}, c());
    if (m.atendente != null) {
      if (typeof m.atendente !== 'object') return 'Dados da atendente inválidos.';
      const r = validarAtendente(m.atendente, confAt());
      if (r.erro) return r.erro;
      w.atendente = r.a;
    }
    // prazos dos pedidos de aprovação (também pelo questionário): lembrar e repassar, em minutos
    if (m.aprovacao !== undefined) {
      if (m.aprovacao === null) delete w.aprovacao;
      else {
        const L = Number(m.aprovacao && m.aprovacao.lembrarMin), R = Number(m.aprovacao && m.aprovacao.repassarMin);
        if (!(Number.isInteger(L) && L >= 1 && L <= 10080 && Number.isInteger(R) && R >= 1 && R <= 10080 && R >= L)) return 'Prazos de aprovação inválidos: de 1 minuto a 7 dias, e repassar depois de lembrar.';
        w.aprovacao = { lembrarMin: L, repassarMin: R };
      }
    }
    if (m.modeloAviso !== undefined) {
      if (!m.modeloAviso || !m.modeloAviso.nome) delete w.modeloAviso;
      else if (!/^[a-z0-9_]{1,512}$/.test(String(m.modeloAviso.nome)) || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(String(m.modeloAviso.idioma || 'pt_BR'))) return 'Modelo de aviso inválido: o nome tem letras minúsculas, números e _ (como está na Meta), e o idioma é como pt_BR.';
      else w.modeloAviso = { nome: String(m.modeloAviso.nome), idioma: String(m.modeloAviso.idioma || 'pt_BR') };
    }
    if (m.numeroId != null) { const n = dig(m.numeroId); if (n !== w.numeroId) { w.numeroExibido = ''; w.nomeVerificado = ''; w.conferidoEm = ''; } w.numeroId = n; }
    if (m.wabaId != null) w.wabaId = dig(m.wabaId);
    if (m.token) w.token = ctx.segredo.proteger(String(m.token).trim(), 'whatsapp/token');
    if (m.segredoApp) w.segredoApp = ctx.segredo.proteger(String(m.segredoApp).trim(), 'whatsapp/segredoApp');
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
  // as chamadas à Meta demoram: o resultado entra por gravarWa sobre a configuração de agora (o questionário pode ter
  // gravado no meio), mexendo só nos campos da conferência
  async function conferir() {
    const w0 = c();
    let n;
    try { n = await meta.numero(conf()); }
    catch (e) {
      if (e instanceof ErroCobranca) gravarWa((w) => { w.ultimoErro = { em: new Date().toISOString(), texto: e.message }; });
      throw e;
    }
    // modelos enviados pelo questionário: atualiza a situação na Meta (falha aqui não atrapalha a conferência)
    let L = null;
    if (w0.wabaId && Array.isArray(w0.modelos) && w0.modelos.length) {
      try { L = await meta.modelos(conf(), w0.wabaId); } catch (e) { console.error('WhatsApp: não consegui conferir os modelos:', e.message); }
    }
    gravarWa((w) => {
      Object.assign(w, { numeroExibido: n.exibido, nomeVerificado: n.nome, conferidoEm: new Date().toISOString(), ultimoErro: null });
      if (L && Array.isArray(w.modelos)) {
        w.modelos = w.modelos.map((x) => { const r = L.find((y) => y.nome === x.nome && (!y.idioma || y.idioma === (x.idioma || 'pt_BR'))); return r ? Object.assign({}, x, { status: r.status, erro: '' }) : x; });
        if (!w.modeloAviso && w.modelos.some((x) => x.nome === 'aviso_equipe' && x.status === 'APPROVED')) w.modeloAviso = { nome: 'aviso_equipe', idioma: 'pt_BR' };
      }
    });
    return n;
  }

  // uma pessoa assume a conversa (a atendente para) ou devolve para a atendente (responde a partir da próxima mensagem)
  // encerrada (bloco E): ninguém responde; a próxima mensagem da pessoa reabre
  function definirEstado(conversaId, estado, usuario) {
    const conv = ctx.db.cols.conversas[conversaId];
    if (!conv) throw new ErroCobranca('nao_encontrado', 'Conversa não encontrada.', 404);
    if (!['ia', 'humano', 'encerrada'].includes(estado)) throw new ErroCobranca('estado', 'Estado inválido.', 422);
    if (estado === 'ia') exigeModulo();
    if (estado === 'ia' && !atendente.pronta()) throw new ErroCobranca('desligada', 'A atendente está desligada em Configurações › WhatsApp.', 409);
    const agora = new Date().toISOString();
    const data = estado === 'humano' ? { estado, assumidaPor: usuario || '', assumidaEm: agora } : estado === 'ia' ? { estado, devolvidaPor: usuario || '', devolvidaEm: agora } : { estado, encerradaPor: usuario || '', encerradaEm: agora, naoLidas: 0 };
    ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: conversaId, data }]);
    return ctx.db.cols.conversas[conversaId];
  }

  // ---------- tela das conversas (bloco E) ----------
  // as mensagens de uma conversa, como a tela mostra (só o que a pessoa que atende precisa ver); marca como lida
  function conversaApp(conversaId, marcarLida) {
    const conv = ctx.db.cols.conversas[conversaId];
    if (!conv) throw new ErroCobranca('nao_encontrado', 'Conversa não encontrada.', 404);
    const L = msgs.daConversa(conversaId, { limite: 300, meses: 12 }).map((m) => ({
      id: m.id, dir: m.dir, autor: m.autor || '', tipo: m.tipo || 'texto', texto: m.texto || '', em: m.chegouEm || m.em,
      midia: m.midia ? { arquivo: m.midia.arquivo || '', mime: m.midia.mime || '', nome: m.midia.nome || '' } : undefined,
      midiaOk: m.midiaOk, transcricao: m.transcricao, transcricaoErro: m.transcricaoErro || undefined,
      status: m.status || undefined, erro: m.erroEnvio ? String(m.erroEnvio.texto || m.erroEnvio.codigo || 'erro') : undefined,
      botoes: Array.isArray(m.botoes) ? m.botoes.map((b) => b.titulo) : undefined,
      config: m.questionario || m.aprovacao || m.autor === 'questionario' ? true : undefined,
    }));
    if (marcarLida && conv.naoLidas) ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: conversaId, data: { naoLidas: 0 } }]);
    return { conversa: Object.assign({ id: conversaId }, ctx.db.cols.conversas[conversaId]), mensagens: L, janelaAberta: !!(conv.ultimaEntradaEm && Date.now() - Date.parse(conv.ultimaEntradaEm) < JANELA) };
  }
  // resposta escrita no app por uma pessoa: a conversa passa para ela (a atendente não responde por cima)
  async function responderApp(conversaId, texto, usuario) {
    const conv = ctx.db.cols.conversas[conversaId];
    if (!conv) throw new ErroCobranca('nao_encontrado', 'Conversa não encontrada.', 404);
    const tx = String(texto == null ? '' : texto).replace(/\r\n?/g, '\n').trim();
    if (!tx) throw new ErroCobranca('texto', 'Escreva a mensagem.', 422);
    if (tx.length > 4000) throw new ErroCobranca('texto', 'Mensagem longa demais (até 4.000 letras).', 422);
    // assume antes de enviar: a atendente confere o estado antes de mandar e não responde por cima enquanto a Meta demora.
    // Se o envio falhar (fora das 24 h, número inválido), a conversa continua com quem tentou responder.
    if (ctx.db.cols.conversas[conversaId].estado !== 'humano') ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: conversaId, data: { estado: 'humano', assumidaPor: usuario || '', assumidaEm: new Date().toISOString() } }]);
    return enviar(conv.numero, { texto: tx }, 'humano:' + (usuario || 'escritorio'));
  }
  // foto, áudio ou documento de uma conversa (nome gerado aqui: wa- + 16 letras); null se não existe
  function arquivoMidia(nome) {
    if (!/^wa-[a-f0-9]{16}\.[a-z0-9]{2,4}$/.test(String(nome || ''))) return null;
    const f = path.join(ctx.arquivos, nome);
    return fs.existsSync(f) ? f : null;
  }

  atendente = atendenteMod.criar({
    get db() { return ctx.db; }, aplicarVarios: ctx.aplicarVarios, enviar, msgs, conf: confAt, empresa: () => (ctx.empresa ? ctx.empresa() : ''),
    segmentos: () => (ctx.segmentos ? ctx.segmentos() : ['marcenaria']),
    claude, acesso: ctx.acesso, avisar: ctx.avisar, modeloAviso: () => c().modeloAviso || null, esperaMs: teste.esperaMs,
    whatsappLigado: () => ligado() && modOn(), // a atendente só trabalha com o WhatsApp ligado e o módulo contratado
    visitas: () => aprovacoes,
  });
  // grava uma mudança em cfg.whatsapp (numa cópia); se o disco falhar, nada muda. Devolve true se gravou.
  function gravarWa(fn) {
    const antes = ctx.cfg.whatsapp;
    const w = JSON.parse(JSON.stringify(c()));
    fn(w);
    ctx.cfg.whatsapp = w;
    if (!ctx.salvarConfig()) { ctx.cfg.whatsapp = antes; return false; }
    return true;
  }
  questionario = questionarioMod.criar({
    wa: c, gravarWa, enviar, acesso: ctx.acesso, aplicarVarios: ctx.aplicarVarios, claude, empresa: () => (ctx.empresa ? ctx.empresa() : ''),
    validarAtendente, confAt, idContato, claudePronto: () => claude.pronto(),
    meta: { criarModelo: (waba, md) => meta.criarModelo(conf(), waba, md) },
  });
  aprovacoes = aprovacoesMod.criar({
    get db() { return ctx.db; }, aplicarVarios: ctx.aplicarVarios, enviar, acesso: ctx.acesso, avisar: ctx.avisar, wa: c,
    modeloAviso: () => c().modeloAviso || null, idConversa, minutoMs: teste.minutoMs, horaLembrete: teste.horaLembrete, horaFimLembrete: teste.horaFimLembrete,
  });
  // agendador: prazos dos pedidos, lembrete de véspera e "virar projeto?" (só com o WhatsApp ligado)
  const agendador = setInterval(() => { if (ligado() && modOn()) aprovacoes.tick(); }, teste.tickMs || 60000);
  agendador.unref();
  // ao ligar: o que ficou sem resposta (servidor religado no meio) volta para a fila
  // sem o módulo: as conversas que estavam com a atendente passam para a equipe (ninguém fica esperando resposta dela)
  const semModuloParaEquipe = () => {
    if (modOn()) return 0;
    const agora = new Date().toISOString();
    const ops = Object.entries(ctx.db.cols.conversas || {}).filter(([, cv]) => cv && cv.estado === 'ia')
      .map(([id]) => ({ op: 'update', coll: 'conversas', id, data: { estado: 'humano', passadaEm: agora, passadaMotivo: 'A atendente com IA não está ativa nesta instalação.', passadaArea: 'geral' } }));
    if (ops.length) ctx.aplicarVarios(ops);
    return ops.length;
  };
  setTimeout(() => { try { const n = semModuloParaEquipe(); if (n) console.log('WhatsApp: ' + n + ' conversa(s) passada(s) para a equipe (sem o módulo da atendente).'); } catch (e) { console.error('WhatsApp: não consegui passar as conversas para a equipe:', e.message); } }, teste.esperaMs != null ? 200 : 4000).unref();
  setTimeout(() => { try { const n = atendente.retomar(); if (n) console.log('Atendente: ' + n + ' conversa(s) conferida(s) ao ligar.'); } catch (e) { console.error('Atendente: não consegui retomar as conversas:', e.message); } }, teste.esperaMs != null ? 300 : 5000).unref();

  // porteiro (servidor/rotinas.js): mídia baixando, transcrevendo ou com tentativa agendada, ou a atendente em andamento
  const ocupado = () => fila.length > 0 || baixando || agendadas > 0 || transcrevendo > 0 || atendente._rodando() > 0;
  const ativo = () => ligado() && modOn();
  return { moduloAtendente: modOn, exigeModulo, receber, verificar, enviar, resumo, salvar, conferir, ligado, ativo, ocupado, identificar, definirEstado, conversaApp, responderApp, arquivoMidia, atendente, questionario, aprovacoes, mensagens: msgs, _fila: () => fila.length + (baixando ? 1 : 0) };
}

module.exports = { criar, idContato, idConversa, extDe, JANELA };
