'use strict';
/*
 * Pedidos de aprovação da atendente e a visita técnica (bloco D do plano da fase 1; fluxo do plano geral, §4.1).
 * Ela nunca confirma nada sozinha: pergunta a quem aprova a área, pelo WhatsApp (botões) ou pelo app, e só depois do
 * "sim" grava.
 *
 * Coleção `aprovacoes` (só o servidor grava; a tela lê com whatsapp.aprovar). Tipos:
 *   visita          o cliente deu 1 ou 2 opções de dia; quem aprova a agenda escolhe uma (ou propõe outra data, que
 *                   vai ao cliente). Escolhida: lança o compromisso (tipo visita_tecnica) e confirma ao cliente.
 *   cancelar_visita o cliente pediu para desmarcar; quem aprova a agenda confirma (o compromisso fica cancelado) ou
 *                   mantém (a conversa passa para uma pessoa).
 *   virar_projeto   no dia seguinte à visita, quem aprova orçamentos decide: vira projeto (etapa orçamento),
 *                   descarta o pedido, ou depois (fica para o app).
 * Estados: pendente → decidida | proposta (outra data, esperando o cliente) | expirada (7 dias sem resposta).
 * Duas pessoas respondendo: vale a primeira; a outra recebe "já foi decidido por Fulano".
 *
 * Prazos (Configurações › WhatsApp / questionário: cfg.whatsapp.aprovacao): sem resposta em lembrarMin, lembra quem
 * recebeu (e, na visita, diz ao cliente que ainda está confirmando); em repassarMin, manda também aos administradores.
 * Fora das 24 h da última mensagem da pessoa, o pedido vai pelo modelo de aviso aprovado (sem botões) e os botões
 * seguem assim que ela escrever.
 *
 * Agendador (tick, a cada minuto): prazos acima, lembrete de véspera da visita (cliente e responsável) e a pergunta
 * "virar projeto?" depois da visita.
 */
const crypto = require('crypto');
const telefone = require('../telefone');
const fuso = require('../fuso');
const { ErroCobranca } = require('../cobranca-erro');

const DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const DIA_LONGO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const HORA_PERIODO = { manha: '09:00', tarde: '14:00' };
const NOME_PERIODO = { manha: 'de manhã', tarde: 'à tarde' };
const EXPIRA_DIAS = 7;
const novoId = (p) => p + crypto.randomBytes(8).toString('hex');
const t = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200);
const q = (v, max) => '"' + t(v, max || 60).replace(/"/g, "'") + '"';
const primeiro = (n) => String(n || '').trim().split(' ')[0] || '';
// horário da empresa (fuso.js: Brasília fora do porteiro)
const bsb = (d) => { const x = fuso.local(d); return { dia: x.toISOString().slice(0, 10), hora: x.toISOString().slice(11, 16) }; };
const maisDias = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const semana = (iso) => new Date(iso + 'T12:00:00Z').getUTCDay();
const dataCurta = (iso) => DIA[semana(iso)] + ' ' + iso.slice(8, 10) + '/' + iso.slice(5, 7);
const dataLonga = (iso) => DIA_LONGO[semana(iso)] + ', ' + iso.slice(8, 10) + '/' + iso.slice(5, 7);
const horaTxt = (h) => (h ? Number(h.slice(0, 2)) + 'h' + (h.slice(3) !== '00' ? h.slice(3) : '') : '');
const opcaoTxt = (o) => dataCurta(o.data) + ' ' + (o.periodo && NOME_PERIODO[o.periodo] ? NOME_PERIODO[o.periodo] : 'às ' + horaTxt(o.hora));
const dataOk = (iso) => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) && new Date(iso + 'T12:00:00Z').toISOString().slice(0, 10) === iso;
const ESPERA_OUTRA = 10 * 60000; // "Outra data": quanto tempo a próxima mensagem da pessoa é lida como a data
const quandoTxt = (data, hora) => dataLonga(data) + (hora ? ', às ' + horaTxt(hora) : '');

// "05/12 às 14h", "5/12 14:30", "05/12/2027 9h" → { data, hora } (o ano é o próximo em que a data ainda vem); null se não deu
function lerDataHora(texto, hoje) {
  const s = String(texto || '');
  const d = /(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/.exec(s);
  const h = /(?:^|\D)(\d{1,2})\s*(?:[:h]\s*(\d{2})|h)/i.exec(s.replace(d ? d[0] : '', ' '));
  if (!d || !h) return null;
  const dd = Number(d[1]), mm = Number(d[2]), hh = Number(h[1]), mi = Number(h[2] || 0);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12 || hh > 23 || mi > 59) return null;
  let ano = d[3] ? Number(d[3].length === 2 ? '20' + d[3] : d[3]) : Number(hoje.slice(0, 4));
  let iso = ano + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
  if (!d[3] && iso < hoje) { ano++; iso = ano + iso.slice(4); }
  if (new Date(iso + 'T12:00:00Z').toISOString().slice(0, 10) !== iso) return null; // 31/02
  return { data: iso, hora: String(hh).padStart(2, '0') + ':' + String(mi).padStart(2, '0') };
}

/*
 * ctx: { db (getter), aplicarVarios, enviar(numero, conteudo, autor), acesso, avisar(texto), wa: () => cfg.whatsapp,
 *        modeloAviso: () => {nome, idioma} | null, idConversa(numero), minutoMs?, horaLembrete? (testes) }
 */
function criar(ctx) {
  const cols = () => ctx.db.cols;
  const wa = () => ctx.wa() || {};
  const minuto = ctx.minutoMs || 60000;
  const filas = new Map();
  const aguardando = new Map(); // usuario → id da aprovação em que ele tocou "Outra data" (esperando o texto)

  // ---------- mensagens ----------
  const modeloAprovado = (nome) => (wa().modelos || []).some((m) => m.nome === nome && m.status === 'APPROVED');
  // para alguém da equipe: com botões dentro das 24 h; fora, o modelo de aviso (sem botões). → 'ok' | 'modelo' | ''
  async function paraEquipe(u, texto, botoes) {
    if (!u || !u.telefone) return '';
    try { await ctx.enviar(u.telefone, botoes && botoes.length ? { texto, botoes } : { texto }, 'atendente'); return 'ok'; }
    catch (e) { if (!(e instanceof ErroCobranca && e.codigo === 'janela_24h')) { console.error('Aprovações: aviso para', u.usuario, 'falhou:', e.message); return ''; } }
    const m = ctx.modeloAviso();
    if (!m || !m.nome) return '';
    const v = (texto + (botoes && botoes.length ? ' Responda esta mensagem para ver as opções.' : '')).replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').slice(0, 900);
    try { await ctx.enviar(u.telefone, { modelo: { nome: m.nome, idioma: m.idioma || 'pt_BR', variaveis: [v] } }, 'atendente'); return 'modelo'; }
    catch (e) { console.error('Aprovações: modelo de aviso para', u.usuario, 'falhou:', e.message); return ''; }
  }
  // para o cliente: texto dentro das 24 h; fora, o modelo indicado (se aprovado). → true se saiu
  async function paraCliente(numero, texto, modelo) {
    if (!numero) return false;
    try { await ctx.enviar(numero, { texto }, 'atendente'); return true; }
    catch (e) { if (!(e instanceof ErroCobranca && e.codigo === 'janela_24h')) { console.error('Aprovações: mensagem ao cliente falhou:', e.message); return false; } }
    if (!modelo || !modeloAprovado(modelo.nome)) return false;
    try { await ctx.enviar(numero, { modelo: { nome: modelo.nome, idioma: 'pt_BR', variaveis: modelo.variaveis } }, 'atendente'); return true; }
    catch (e) { console.error('Aprovações: modelo ao cliente falhou:', e.message); return false; }
  }

  // confirmação da visita para a cliente: texto; fora das 24 h, o modelo de lembrete de visita (se aprovado)
  function confirmarCliente(ap, o) {
    const quando = quandoTxt(o.data, o.hora) + (o.periodo ? ' (' + NOME_PERIODO[o.periodo] + ')' : '');
    const vespera = o.data > maisDias(bsb().dia, 1); // marcada para amanhã: não há véspera para lembrar
    return paraCliente(ap.numero, 'Prontinho, ' + primeiro(ap.nome) + '! Sua visita técnica ficou marcada para ' + quando + ', em ' + t(ap.endereco, 120) + '.' + (vespera ? ' Na véspera eu te lembro 😊' : ' Até lá 😊'),
      { nome: 'lembrete_visita', variaveis: [primeiro(ap.nome) || 'tudo bem', quando + ', confirmada pela nossa equipe'] });
  }

  // ---------- quem aprova ----------
  const usuarios = () => (ctx.acesso ? ctx.acesso.lista() : []);
  const usuario = (u) => usuarios().find((x) => x.usuario === u) || null;
  function responsaveis(area) {
    const todos = usuarios().filter((u) => u.telefone);
    const L = todos.filter((u) => (u.aprova || []).includes(area));
    return L.length ? L : todos.filter((u) => u.papel === 'admin');
  }
  const nomeU = (u) => { const x = usuario(u); return (x && (x.nome || x.usuario)) || u || 'alguém'; };

  // ---------- agenda ----------
  // o que já está na agenda no dia (compromissos não cancelados e instalações)
  function naAgenda(data, responsavel) {
    const c = cols();
    const L = [];
    for (const k of Object.values(c.compromissos || {})) {
      if (!k || k.cancelado || !k.data) continue;
      const fim = maisDias(k.data, Math.max(1, Number(k.dias) || 1) - 1);
      if (data < k.data || data > fim) continue;
      if (responsavel && k.responsavel && k.responsavel !== responsavel) continue;
      L.push({ hora: k.hora || '', titulo: k.titulo || 'Compromisso' });
    }
    for (const p of Object.values(c.projetos || {})) {
      if (!p || !p.instalacaoEm) continue;
      const fim = maisDias(p.instalacaoEm, Math.max(1, Number(p.instalacaoDias) || 1) - 1);
      if (data >= p.instalacaoEm && data <= fim) L.push({ hora: p.instalacaoHora || '', titulo: 'Instalação: ' + (p.nome || '') });
    }
    return L.sort((a, b) => a.hora.localeCompare(b.hora));
  }
  const agendaTxt = (L) => (L.length ? L.slice(0, 4).map((x) => (x.hora ? horaTxt(x.hora) + ' ' : 'dia inteiro: ') + t(x.titulo, 50)).join('; ') + (L.length > 4 ? ' (e mais ' + (L.length - 4) + ')' : '') : 'livre');
  // compromisso que bate com o horário (mesmo dia, sem horário ou até 2 h de diferença)
  function choque(data, hora, responsavel) {
    const min = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3));
    return naAgenda(data, responsavel).filter((x) => !x.hora || !hora || Math.abs(min(x.hora) - min(hora)) < 120);
  }

  // ---------- gravar ----------
  function gravarAp(id, data, op) { ctx.aplicarVarios([{ op: op || 'update', coll: 'aprovacoes', id, data }]); }
  function botoesDe(ap) {
    if (ap.tipo === 'visita') return ap.opcoes.map((o, i) => ({ id: 'ap:' + ap.id + ':o' + i, titulo: (dataCurta(o.data) + ' ' + (o.periodo === 'manha' ? 'manhã' : o.periodo === 'tarde' ? 'tarde' : horaTxt(o.hora))).slice(0, 20) })).concat([{ id: 'ap:' + ap.id + ':outra', titulo: 'Outra data' }]);
    if (ap.tipo === 'cancelar_visita') return [{ id: 'ap:' + ap.id + ':cancelar', titulo: 'Desmarcar' }, { id: 'ap:' + ap.id + ':manter', titulo: 'Manter' }];
    if (ap.tipo === 'virar_projeto') return [{ id: 'ap:' + ap.id + ':projeto', titulo: 'Virar projeto' }, { id: 'ap:' + ap.id + ':descartar', titulo: 'Descartar' }, { id: 'ap:' + ap.id + ':depois', titulo: 'Depois' }];
    return [];
  }
  // cria e manda aos responsáveis da área. Devolve a aprovação.
  async function abrir(doc) {
    const id = novoId('ap');
    const para = responsaveis(doc.area).map((u) => u.usuario);
    const ap = Object.assign({ status: 'pendente', para, semBotoes: [], criadaEm: new Date().toISOString(), origem: 'whatsapp' }, doc);
    gravarAp(id, ap, 'set');
    ap.id = id;
    await mandarPedido(ap, para, '');
    return ap;
  }
  async function mandarPedido(ap, quem, antes) {
    const semB = [];
    let foi = 0;
    for (const u of quem) {
      const r = await paraEquipe(usuario(u), (antes ? antes + '\n\n' : '') + ap.resumo, botoesDe(ap));
      if (r) foi++;
      if (r === 'modelo') semB.push(u);
    }
    if (semB.length) gravarAp(ap.id, { semBotoes: [...new Set((cols().aprovacoes[ap.id].semBotoes || []).concat(semB))] });
    if (!foi) ctx.avisar('Atendente: pedido de aprovação esperando no app (ninguém recebeu pelo WhatsApp): ' + ap.resumo.split('\n')[0]);
    return foi;
  }

  // ---------- visita: pedido do cliente (ferramenta pedir_visita) ----------
  const pendenteDe = (contatoId, tipos) => Object.entries(cols().aprovacoes || {}).map(([id, a]) => Object.assign({ id }, a)).filter((a) => a.contatoId === contatoId && tipos.includes(a.tipo) && ['pendente', 'proposta'].includes(a.status));
  // c: contato (id, numero, clienteIds, nomeCadastro), e: { opcoes: [{data, periodo, hora}], endereco, observacao }
  async function pedirVisita(c, conversaId, e) {
    if ((c.clienteIds || []).length > 1) return { texto: 'Há mais de um cadastro com este telefone: passe para uma pessoa (passar_para_humano, área agenda) para marcar a visita.', erro: true };
    const cl = (c.clienteIds || [])[0] ? cols().clientes[c.clienteIds[0]] : null;
    if (!cl) return { texto: 'Antes de pedir a visita, cadastre a pessoa (cadastrar_cliente, com o nome completo).', erro: true };
    if (pendenteDe(c.id, ['visita']).length) return { texto: 'Já existe um pedido de visita desta pessoa esperando a equipe. Diga que ainda está confirmando.', erro: true };
    const hoje = bsb().dia;
    const L = (Array.isArray(e.opcoes) ? e.opcoes : []).slice(0, 2).map((o) => {
      const data = String(o && o.data || ''), periodo = ['manha', 'tarde', 'horario'].includes(o && o.periodo) ? o.periodo : '';
      const hora = periodo === 'horario' ? String(o.hora || '') : HORA_PERIODO[periodo] || '';
      return { data, periodo: periodo === 'horario' ? '' : periodo, hora };
    });
    // duas opções iguais viram uma (a Meta recusa botões com o mesmo título)
    if (L.length === 2 && L[0].data === L[1].data && L[0].hora === L[1].hora) L.pop();
    if (!L.length) return { texto: 'Peça 1 ou 2 opções de dia e período (manhã, tarde ou um horário).', erro: true };
    for (const o of L) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(o.data) || new Date(o.data + 'T12:00:00Z').toISOString().slice(0, 10) !== o.data) return { texto: 'Data inválida (AAAA-MM-DD).', erro: true };
      if (o.data <= hoje || o.data > maisDias(hoje, 60)) return { texto: 'A visita precisa ser de amanhã até daqui a 60 dias. Peça outra data.', erro: true };
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(o.hora)) return { texto: 'Horário inválido: use manhã, tarde ou um horário HH:MM.', erro: true };
    }
    const endereco = t(e.endereco, 200) || [cl.endereco, cl.complemento, cl.bairro, cl.cidade].filter(Boolean).join(', ');
    if (!endereco) return { texto: 'Pergunte o endereço da visita antes de pedir.', erro: true };
    const sol = Object.entries(cols().solicitacoes || {}).filter(([, s]) => s && s.contatoId === c.id && ['nova', 'aguardando_info', 'visita_marcada'].includes(s.status)).sort((a, b) => String(b[1].criadaEm).localeCompare(String(a[1].criadaEm)))[0];
    const nome = cl.nome || c.nomeCadastro || 'Cliente';
    const sobre = sol ? t([sol[1].ambientes, sol[1].descricao].filter(Boolean).join(': '), 160) : '';
    // a mensagem com botões aceita até 1024 letras: os textos do cliente são curtos e a pergunta fica sempre no fim
    const resumo = ('Visita técnica para ' + q(nome) + ' (' + telefone.formatar(c.numero) + '), em ' + q(endereco, 120) + (sobre ? '. Pedido: ' + q(sobre, 140) : '') + (t(e.observacao, 200) ? '. Obs.: ' + q(e.observacao, 140) : '') + '.\n' +
      'Ela pode: ' + L.map(opcaoTxt).join(' ou ') + '.\n' +
      'Na agenda: ' + L.map((o) => dataCurta(o.data) + ' ' + agendaTxt(naAgenda(o.data))).join('; ')).slice(0, 960) + '.\nQual confirmo?';
    const ap = await abrir({ tipo: 'visita', area: 'agenda', resumo, opcoes: L, endereco, obs: t(e.observacao, 300), contatoId: c.id, conversaId, numero: c.numero, clienteId: c.clienteIds[0], nome, solicitacaoId: sol ? sol[0] : null });
    return { texto: 'Pedido de visita enviado à equipe (' + L.map(opcaoTxt).join(' ou ') + '). Diga que vai confirmar com a equipe e avisa assim que tiver a resposta. Não confirme nada.' + (ap.para.length ? '' : ' (Ninguém da equipe tem WhatsApp cadastrado: a resposta pode demorar.)') };
  }

  // as gravações do compromisso da visita (e do pedido de orçamento): quem chama junta com a aprovação num lote só
  // (aplicarVarios é tudo ou nada). o: { data, hora, periodo? }. Devolve { kid, ops }.
  function marcar(ap, o, decisor) {
    const kid = novoId('kw');
    const cl = cols().clientes[ap.clienteId] || {};
    const sol = ap.solicitacaoId ? cols().solicitacoes[ap.solicitacaoId] : null;
    const doc = {
      titulo: ('Visita técnica: ' + (cl.nome || ap.nome || 'cliente')).slice(0, 120), data: o.data, hora: o.hora, horaFim: '', dias: 1,
      clienteId: cols().clientes[ap.clienteId] ? ap.clienteId : '', projetoId: '', endereco: t(ap.endereco, 300),
      obs: t([sol && sol.ambientes, sol && sol.descricao, ap.obs].filter(Boolean).join(' · '), 1900),
      tipo: 'visita_tecnica', responsavel: decisor, origem: 'whatsapp', origemNumero: ap.numero, aprovacaoId: ap.id, clienteConfirmou: true,
      solicitacaoId: ap.solicitacaoId || '', criadoEm: bsb().dia, criadoPor: 'atendente',
    };
    const ops = [{ op: 'set', coll: 'compromissos', id: kid, data: doc }];
    // pedido registrado antes do cadastro: ganha o cliente agora (para poder virar projeto depois)
    if (sol) ops.push({ op: 'update', coll: 'solicitacoes', id: ap.solicitacaoId, data: Object.assign({ status: 'visita_marcada', compromissoId: kid, atualizadaEm: new Date().toISOString() }, !sol.clienteId && doc.clienteId ? { clienteId: doc.clienteId } : {}) });
    return { kid, ops };
  }

  // ---------- decisões ----------
  // núcleo: decide a aprovação (a primeira resposta vale). canal: 'whatsapp' | 'app'. extra: { proposta: {data, hora} }
  // devolve { ok, texto (para quem decidiu) }
  async function decidir(id, opcao, quem, canal, extra) {
    const ap0 = (cols().aprovacoes || {})[id];
    if (!ap0) return { ok: false, texto: 'Este pedido não existe mais.' };
    const ap = Object.assign({ id }, ap0);
    if (ap.status !== 'pendente') {
      const d = ap.decisao || {};
      return { ok: false, texto: ap.status === 'expirada' ? 'Este pedido venceu (passou de ' + EXPIRA_DIAS + ' dias).' : 'Este pedido já foi decidido por ' + nomeU(d.por) + (d.titulo ? ' (' + d.titulo + ')' : '') + '.' };
    }
    const agora = new Date().toISOString();
    const outros = (ap.para || []).filter((u) => u !== quem);
    // decidido (por qualquer caminho): ninguém mais fica esperando o texto de "Outra data" deste pedido
    const soltar = () => { for (const [u, v] of aguardando) if (v.id === id) aguardando.delete(u); };
    // ----- visita -----
    if (ap.tipo === 'visita') {
      if (opcao === 'outra') {
        const p = extra && extra.proposta;
        if (!p) { aguardando.set(quem, { id, ate: Date.now() + ESPERA_OUTRA }); return { ok: true, texto: 'Qual dia e horário você propõe? Escreva, por exemplo: 05/12 às 14h.' }; }
        if (!dataOk(p.data) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.hora || '') || p.data <= bsb().dia || p.data > maisDias(bsb().dia, 60)) return { ok: false, texto: 'Data ou horário inválido (de amanhã até daqui a 60 dias).' };
        // grava antes de qualquer espera: quem vier depois já encontra decidido
        gravarAp(id, { status: 'proposta', proposta: { data: p.data, hora: p.hora, por: quem, em: agora }, decisao: { opcao: 'outra', titulo: 'outra data: ' + quandoTxt(p.data, p.hora), por: quem, em: agora, canal } });
        soltar();
        const foi = await paraCliente(ap.numero, 'Oi, ' + primeiro(ap.nome) + '! Para a visita técnica, nossa equipe sugeriu ' + quandoTxt(p.data, p.hora) + '. Pode ser? 😊');
        for (const u of outros) await paraEquipe(usuario(u), 'Visita de ' + q(ap.nome) + ': ' + nomeU(quem) + ' propôs outra data (' + quandoTxt(p.data, p.hora) + ').');
        const ch = choque(p.data, p.hora, quem);
        return { ok: true, texto: (foi ? 'Mandei a sugestão (' + quandoTxt(p.data, p.hora) + ') para ' + q(ap.nome) + '. Quando ela responder, eu aviso.' : 'Não consegui mandar a sugestão para ' + q(ap.nome) + ' pelo WhatsApp (passou das 24 h). Fale com ela por telefone: ' + telefone.formatar(ap.numero) + '.') + (ch.length ? '\nAtenção: nesse dia você já tem ' + agendaTxt(ch) + '.' : '') };
      }
      const i = Number(String(opcao).replace(/^o/, ''));
      const o = /^o\d$/.test(opcao) ? ap.opcoes[i] : null;
      if (!o) return { ok: false, texto: 'Opção inválida.' };
      // o pedido pode ter esperado dias: dia que já chegou não se marca
      if (o.data <= bsb().dia) return { ok: false, texto: 'Essa data já passou (ou é hoje). Toque em "Outra data" e proponha um dia.' };
      const ch = choque(o.data, o.hora, quem);
      const m = marcar(ap, o, quem);
      ctx.aplicarVarios([{ op: 'update', coll: 'aprovacoes', id, data: { status: 'decidida', decisao: { opcao, titulo: opcaoTxt(o), por: quem, em: agora, canal }, compromissoId: m.kid } }].concat(m.ops));
      soltar();
      const foi = await confirmarCliente(ap, o);
      for (const u of outros) await paraEquipe(usuario(u), 'Visita de ' + q(ap.nome) + ': já foi decidido por ' + nomeU(quem) + ' (' + opcaoTxt(o) + ').');
      return { ok: true, texto: 'Visita confirmada: ' + quandoTxt(o.data, o.hora) + ', ' + q(ap.nome) + '. Lancei na agenda' + (foi ? ' e avisei a cliente.' : ', mas não consegui avisar a cliente pelo WhatsApp (passou das 24 h). Avise por telefone: ' + telefone.formatar(ap.numero) + '.') + (ch.length ? '\nAtenção: nesse dia você já tem ' + agendaTxt(ch) + '.' : '') };
    }
    // ----- desmarcar visita -----
    if (ap.tipo === 'cancelar_visita') {
      if (!['cancelar', 'manter'].includes(opcao)) return { ok: false, texto: 'Opção inválida.' };
      const k = cols().compromissos[ap.compromissoId];
      if (opcao === 'cancelar') {
        const ops = [{ op: 'update', coll: 'aprovacoes', id, data: { status: 'decidida', decisao: { opcao, titulo: 'desmarcar', por: quem, em: agora, canal } } }];
        if (k) ops.push({ op: 'update', coll: 'compromissos', id: ap.compromissoId, data: { cancelado: true, canceladoEm: agora, canceladoPor: quem } });
        if (k && k.solicitacaoId && cols().solicitacoes[k.solicitacaoId]) ops.push({ op: 'update', coll: 'solicitacoes', id: k.solicitacaoId, data: { status: 'nova', atualizadaEm: agora } });
        ctx.aplicarVarios(ops);
        await paraCliente(ap.numero, 'Pronto, ' + primeiro(ap.nome) + ', desmarcamos a visita' + (k ? ' de ' + quandoTxt(k.data, k.hora) : '') + '. Quando quiser remarcar, é só me chamar 😊');
      } else {
        gravarAp(id, { status: 'decidida', decisao: { opcao, titulo: 'manter', por: quem, em: agora, canal } });
        const cv = ap.conversaId && cols().conversas[ap.conversaId];
        if (cv) ctx.aplicarVarios([{ op: 'update', coll: 'conversas', id: ap.conversaId, data: { estado: 'humano', passadaEm: agora, passadaMotivo: 'Cliente pediu para desmarcar a visita; ' + nomeU(quem) + ' pediu para manter e falar com ela.', passadaArea: 'agenda' } }]);
        await paraCliente(ap.numero, 'Vou pedir para alguém da nossa equipe falar com você sobre a visita, tá? Já já te chamam 😊');
      }
      for (const u of outros) await paraEquipe(usuario(u), 'Desmarcar a visita de ' + q(ap.nome) + ': já foi decidido por ' + nomeU(quem) + '.');
      return { ok: true, texto: opcao === 'cancelar' ? 'Visita desmarcada na agenda e cliente avisada.' : 'Mantive a visita. A conversa com ' + q(ap.nome) + ' ficou com a equipe: fale com ela.' };
    }
    // ----- virar projeto -----
    if (ap.tipo === 'virar_projeto') {
      if (!['projeto', 'descartar', 'depois'].includes(opcao)) return { ok: false, texto: 'Opção inválida.' };
      if (opcao === 'projeto') {
        const r = criarProjeto(ap.solicitacaoId, quem, [{ op: 'update', coll: 'aprovacoes', id, data: { status: 'decidida', decisao: { opcao, titulo: 'virou projeto', por: quem, em: agora, canal } } }]);
        if (r.erro) return { ok: false, texto: r.erro };
      } else if (opcao === 'descartar') {
        const s = cols().solicitacoes[ap.solicitacaoId];
        ctx.aplicarVarios([{ op: 'update', coll: 'aprovacoes', id, data: { status: 'decidida', decisao: { opcao, titulo: 'descartado', por: quem, em: agora, canal } } }]
          .concat(s && s.status !== 'virou_projeto' ? [{ op: 'update', coll: 'solicitacoes', id: ap.solicitacaoId, data: { status: 'descartada', descartadaPor: quem, atualizadaEm: agora } }] : []));
      } else gravarAp(id, { status: 'decidida', decisao: { opcao, titulo: 'depois', por: quem, em: agora, canal } });
      for (const u of outros) await paraEquipe(usuario(u), 'Pedido de ' + q(ap.nome) + ': já foi decidido por ' + nomeU(quem) + '.');
      return { ok: true, texto: opcao === 'projeto' ? 'Projeto criado na etapa orçamento para ' + q(ap.nome) + '.' : opcao === 'descartar' ? 'Pedido descartado.' : 'Combinado: fica para depois, pelo app.' };
    }
    return { ok: false, texto: 'Tipo de pedido desconhecido.' };
  }

  // pedido de orçamento → projeto na etapa orçamento (confirmado por alguém da equipe, no WhatsApp ou no app)
  // extra: gravações que vão no mesmo lote (a decisão da aprovação)
  function criarProjeto(solId, quem, extra) {
    const s = solId && cols().solicitacoes[solId];
    if (!s) return { erro: 'Pedido de orçamento não encontrado.' };
    if (s.status === 'virou_projeto') return { erro: 'Este pedido já virou projeto.' };
    if (s.status === 'descartada') return { erro: 'Este pedido foi descartado.' };
    // pedido registrado antes do cadastro: o cliente do número (um cadastro só)
    const ct = s.contatoId && (cols().contatosWhatsapp || {})[s.contatoId];
    const clienteId = s.clienteId && cols().clientes[s.clienteId] ? s.clienteId : ct && (ct.clienteIds || []).length === 1 && cols().clientes[ct.clienteIds[0]] ? ct.clienteIds[0] : '';
    if (!clienteId) return { erro: 'O pedido não tem cliente cadastrado: cadastre o cliente antes.' };
    const pid = novoId('pw');
    const bq = ((wa().atendente || {}).baseQ) || {};
    const obs = [s.descricao && 'Pedido: ' + s.descricao, s.ambientes && 'Ambientes: ' + s.ambientes, s.medidas && 'Medidas: ' + s.medidas, s.prazo && 'Prazo desejado: ' + s.prazo, s.endereco && 'Endereço: ' + s.endereco, (s.midias || []).length ? (s.midias.length + ' arquivo(s) no pedido do WhatsApp') : ''].filter(Boolean).join('\n').slice(0, 2000);
    const agora = new Date().toISOString();
    // virou projeto pelo app: o pedido "virar projeto?" que ainda estava aberto fecha junto
    const abertas = Object.entries(cols().aprovacoes || {}).filter(([, a]) => a.tipo === 'virar_projeto' && a.solicitacaoId === solId && a.status === 'pendente').map(([id]) => id);
    const fecha = (extra || []).map((x) => Object.assign({}, x, { data: Object.assign({ projetoId: pid }, x.data) }));
    for (const id of abertas) if (!fecha.some((x) => x.id === id)) fecha.push({ op: 'update', coll: 'aprovacoes', id, data: { status: 'decidida', decisao: { opcao: 'projeto', titulo: 'virou projeto', por: quem, em: agora, canal: 'app' }, projetoId: pid } });
    ctx.aplicarVarios(fecha.concat([
      { op: 'set', coll: 'projetos', id: pid, data: { clienteId, nome: t('Orçamento: ' + (s.ambientes || s.descricao || 'pedido do WhatsApp'), 80), material: '', valor: null, status: 'orcamento', previsao: null, garantiaMeses: bq.garantiaMeses || 12, obs, fechouEm: null, entregueEm: null, fotos: [], criadoEm: bsb().dia, origem: 'whatsapp', solicitacaoId: solId, criadoPor: quem } },
      { op: 'update', coll: 'solicitacoes', id: solId, data: Object.assign({ status: 'virou_projeto', projetoId: pid, virouPor: quem, atualizadaEm: agora }, s.clienteId ? {} : { clienteId }) },
    ]));
    return { projetoId: pid };
  }

  // ---------- cliente responde à data proposta / pede para desmarcar (ferramentas) ----------
  async function responderProposta(c, e) {
    const ap = pendenteDe(c.id, ['visita']).find((a) => a.status === 'proposta');
    if (!ap) return { texto: 'Não há data proposta esperando resposta.', erro: true };
    const p = ap.proposta, agora = new Date().toISOString();
    if (e.aceita === true && p.data <= bsb().dia) {
      gravarAp(ap.id, { status: 'expirada', expiradaEm: agora });
      await paraEquipe(usuario(p.por), q(ap.nome) + ' respondeu à data sugerida (' + quandoTxt(p.data, p.hora) + ') quando ela já tinha passado. Vou pedir novas opções a ela.');
      return { texto: 'A data sugerida já passou. Peça desculpas e 1 ou 2 novas opções de dia e período, e use pedir_visita de novo.', erro: true };
    }
    if (e.aceita === true) {
      const m = marcar(ap, { data: p.data, hora: p.hora }, p.por);
      ctx.aplicarVarios([{ op: 'update', coll: 'aprovacoes', id: ap.id, data: { status: 'decidida', clienteAceitouEm: agora, compromissoId: m.kid } }].concat(m.ops));
      await paraEquipe(usuario(p.por), q(ap.nome) + ' aceitou a visita de ' + quandoTxt(p.data, p.hora) + '. Lancei na agenda.');
      return { texto: 'Visita marcada para ' + quandoTxt(p.data, p.hora) + '. Confirme à pessoa' + (p.data > maisDias(bsb().dia, 1) ? ' e diga que na véspera ela recebe um lembrete.' : '.') };
    }
    gravarAp(ap.id, { status: 'decidida', clienteRecusouEm: agora, clienteObs: t(e.observacao, 300) });
    await paraEquipe(usuario(p.por), q(ap.nome) + ' não pode em ' + quandoTxt(p.data, p.hora) + (t(e.observacao, 200) ? ': ' + q(e.observacao, 200) : '') + '. Vou pedir novas opções a ela.');
    return { texto: 'A pessoa não aceitou a data. Peça 1 ou 2 novas opções de dia e período e use pedir_visita de novo.' };
  }
  // próxima visita marcada (não cancelada) dos cadastros deste número
  function proximaVisita(c) {
    const ids = new Set(c.clienteIds || []), hoje = bsb().dia;
    return Object.entries(cols().compromissos || {}).map(([id, k]) => Object.assign({ id }, k))
      .filter((k) => k.tipo === 'visita_tecnica' && !k.cancelado && k.data >= hoje && (ids.has(k.clienteId) || telefone.mesmo(k.origemNumero, c.numero)))
      .sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora))[0] || null;
  }
  async function desmarcar(c, e) {
    const k = proximaVisita(c);
    if (!k) return { texto: 'Não há visita marcada para esta pessoa.', erro: true };
    if (pendenteDe(c.id, ['cancelar_visita']).length) return { texto: 'O pedido para desmarcar já está com a equipe. Diga que está confirmando.', erro: true };
    const cl = cols().clientes[k.clienteId] || {};
    const nome = cl.nome || c.nomeCadastro || 'Cliente';
    await abrir({ tipo: 'cancelar_visita', area: 'agenda', resumo: q(nome) + ' (' + telefone.formatar(c.numero) + ') pediu para desmarcar a visita técnica de ' + quandoTxt(k.data, k.hora) + (t(e.motivo, 200) ? '. Motivo: ' + q(e.motivo, 200) : '') + '.\nDesmarco?', compromissoId: k.id, contatoId: c.id, conversaId: ctx.idConversa(c.numero), numero: c.numero, clienteId: k.clienteId, nome });
    return { texto: 'Pedido para desmarcar enviado à equipe. Diga que vai confirmar e avisa.' };
  }
  function minhasVisitas(c) {
    const k = proximaVisita(c);
    return { texto: k ? JSON.stringify({ visita: quandoTxt(k.data, k.hora), endereco: k.endereco || '' }) : 'Nenhuma visita marcada.' };
  }
  // o que a atendente precisa saber agora sobre a visita desta pessoa (bloco do momento)
  function situacao(c) {
    const L = [];
    for (const a of pendenteDe(c.id, ['visita', 'cancelar_visita'])) {
      if (a.tipo === 'visita' && a.status === 'pendente') L.push('Pedido de visita esperando a equipe confirmar (' + a.opcoes.map(opcaoTxt).join(' ou ') + '): diga que ainda está confirmando.');
      if (a.tipo === 'visita' && a.status === 'proposta') L.push('A equipe sugeriu outra data para a visita: ' + quandoTxt(a.proposta.data, a.proposta.hora) + '. Quando a pessoa responder, use responder_proposta_visita.');
      if (a.tipo === 'cancelar_visita') L.push('Pedido para desmarcar a visita esperando a equipe.');
    }
    const k = proximaVisita(c);
    if (k) L.push('Visita técnica marcada: ' + quandoTxt(k.data, k.hora) + '.');
    return L.join(' ');
  }

  // ---------- respostas pelo WhatsApp (botões e o texto de "Outra data") ----------
  // a pessoa tocou "Outra data" há pouco e o pedido ainda está aberto: a próxima mensagem dela é a data
  function esperandoData(usuarioEq) {
    const v = aguardando.get(usuarioEq);
    if (!v) return null;
    const a = (cols().aprovacoes || {})[v.id];
    if (Date.now() > v.ate || !a || a.status !== 'pendente') { aguardando.delete(usuarioEq); return null; }
    return v.id;
  }
  function quer(numero, m, quem) {
    if (/^ap:/.test(String(m.resposta || ''))) return true;
    return quem.tipo === 'equipe' && !!quem.usuario && (m.tipo || 'texto') === 'texto' && !!esperandoData(quem.usuario);
  }
  function tratar(numero, m, quem) {
    const antes = filas.get(numero) || Promise.resolve();
    const p = antes.then(() => tratarJa(numero, m, quem)).catch((e) => { console.error('Aprovações: erro:', e.message); return falar(numero, 'Tive um problema para registrar essa resposta. Tente de novo ou responda pelo app.'); });
    const pf = p.finally(() => { if (filas.get(numero) === pf) filas.delete(numero); });
    filas.set(numero, pf);
    return p;
  }
  async function falar(numero, texto) { try { await ctx.enviar(numero, { texto }, 'atendente'); } catch (e) { console.error('Aprovações: resposta não enviada:', e.message); } }
  async function tratarJa(numero, m, quem) {
    const eq = ctx.acesso && ctx.acesso.porTelefone(numero);
    if (!eq) return falar(numero, 'Este número não é da equipe.');
    const id = String(m.resposta || '');
    if (/^ap:/.test(id)) {
      const [, apId, op] = id.split(':');
      const ap = (cols().aprovacoes || {})[apId];
      if (!ap) return falar(numero, 'Este pedido não existe mais.');
      if (!(ap.para || []).includes(eq.usuario)) return falar(numero, 'Este pedido não foi enviado para você.');
      // quem recebeu pode ter perdido a área depois: confere de novo agora (pelo WhatsApp vale a área que a pessoa
      // aprova, marcada em Usuários › WhatsApp ou no questionário; pelo app, a permissão whatsapp.aprovar)
      if (!eq.admin && !(eq.aprova || []).includes(ap.area)) return falar(numero, 'Você não aprova mais esta área. Peça para um administrador decidir.');
      const r = await decidir(apId, op, eq.usuario, 'whatsapp');
      return falar(numero, r.texto);
    }
    const apId = esperandoData(eq.usuario);
    if (!apId) return falar(numero, 'O pedido de outra data já foi resolvido (ou passou o tempo). Se precisar, toque de novo no botão.');
    const hoje = bsb().dia;
    if (/^(cancelar|deixa|esquece|voltar)$/i.test(String(m.texto || '').trim())) { aguardando.delete(eq.usuario); return falar(numero, 'Combinado, o pedido continua esperando. Toque em uma das opções quando decidir.'); }
    const p = lerDataHora(m.texto, hoje);
    if (!p || p.data <= hoje) return falar(numero, 'Não entendi a data. Escreva o dia e o horário, por exemplo: 05/12 às 14h (de amanhã em diante). Ou "cancelar".');
    const r = await decidir(apId, 'outra', eq.usuario, 'whatsapp', { proposta: p });
    return falar(numero, r.texto);
  }
  // alguém da equipe escreveu: os pedidos que chegaram a ela sem botões (pelo modelo) seguem agora com os botões
  async function aoReceber(numero, quem) {
    if (quem.tipo !== 'equipe' || !quem.usuario) return;
    for (const [id, a] of Object.entries(cols().aprovacoes || {})) {
      if (a.status !== 'pendente' || !(a.semBotoes || []).includes(quem.usuario)) continue;
      gravarAp(id, { semBotoes: a.semBotoes.filter((u) => u !== quem.usuario) });
      await paraEquipe(usuario(quem.usuario), a.resumo, botoesDe(Object.assign({ id }, a)));
    }
  }

  // ---------- agendador ----------
  let rodando = false;
  async function tick() {
    if (rodando) return;
    rodando = true;
    try { await prazos(); await vespera(); await posVisita(); }
    catch (e) { console.error('Agendador do WhatsApp: erro:', e.message); }
    finally { rodando = false; }
  }
  async function prazos() {
    const cf = wa().aprovacao || {};
    const lembrar = (cf.lembrarMin > 0 ? cf.lembrarMin : 60) * minuto, repassar = (cf.repassarMin > 0 ? cf.repassarMin : 180) * minuto;
    const agora = Date.now();
    for (const [id, a0] of Object.entries(cols().aprovacoes || {})) {
      const a = Object.assign({ id }, a0);
      // data sugerida pela equipe sem resposta do cliente em 7 dias: vence (a atendente para de falar dela)
      if (a.status === 'proposta' && a.proposta && agora - Date.parse(a.proposta.em) > EXPIRA_DIAS * 864e5) { gravarAp(id, { status: 'expirada', expiradaEm: new Date().toISOString() }); continue; }
      if (a.status !== 'pendente') continue;
      const idade = agora - Date.parse(a.criadaEm);
      if (idade > EXPIRA_DIAS * 864e5) {
        gravarAp(id, { status: 'expirada', expiradaEm: new Date().toISOString() });
        ctx.avisar('Atendente: pedido de aprovação venceu sem resposta (' + EXPIRA_DIAS + ' dias): ' + a.resumo.split('\n')[0] + (a.numero ? ' Fale com ' + telefone.formatar(a.numero) + '.' : ''));
        continue;
      }
      // lembrete e repasse no mesmo minuto (servidor desligado no meio, prazos quase iguais): só o repasse
      if (idade >= lembrar && !a.lembradaEm && idade < repassar) {
        gravarAp(id, { lembradaEm: new Date().toISOString() });
        await mandarPedido(a, a.para || [], 'Lembrete: ainda preciso da sua resposta.');
        if (a.tipo === 'visita') await paraCliente(a.numero, 'Oi, ' + primeiro(a.nome) + '! Ainda estou confirmando o horário da visita com a equipe, tá? Assim que tiver a resposta, te aviso 😊');
      }
      if (idade >= repassar && !a.repassadaEm) {
        if (!a.lembradaEm) gravarAp(id, { lembradaEm: new Date().toISOString() });
        const novos = usuarios().filter((u) => u.papel === 'admin' && u.telefone && !(a.para || []).includes(u.usuario)).map((u) => u.usuario);
        gravarAp(id, { repassadaEm: new Date().toISOString(), para: (a.para || []).concat(novos) });
        if (novos.length) await mandarPedido(Object.assign({}, a, { para: (a.para || []).concat(novos) }), novos, 'Pedido sem resposta de ' + (a.para || []).map(nomeU).join(', ') + ' há ' + Math.round(idade / minuto) + ' min. Pode decidir?');
        else ctx.avisar('Atendente: pedido de aprovação sem resposta há ' + Math.round(idade / minuto) + ' min: ' + a.resumo.split('\n')[0]);
      }
    }
  }
  const horaLembrete = () => ctx.horaLembrete || '09:00';
  const horaFimLembrete = () => ctx.horaFimLembrete || '20:00'; // servidor religado à noite não manda lembrete fora de hora
  async function vespera() {
    const b = bsb();
    if (b.hora < horaLembrete() || b.hora >= horaFimLembrete()) return;
    const amanha = maisDias(b.dia, 1);
    for (const [id, k] of Object.entries(cols().compromissos || {})) {
      if (!k || k.tipo !== 'visita_tecnica' || k.cancelado || k.data !== amanha || k.lembreteEm) continue;
      ctx.aplicarVarios([{ op: 'update', coll: 'compromissos', id, data: { lembreteEm: new Date().toISOString() } }]);
      // marcada hoje pela atendente para amanhã: cliente e responsável acabaram de combinar, não precisa lembrar
      if (k.criadoPor === 'atendente' && k.criadoEm === b.dia) continue;
      const cl = cols().clientes[k.clienteId] || {};
      const numero = k.origemNumero || telefone.normalizar(cl.telefone || '');
      const foi = await paraCliente(numero, 'Oi, ' + primeiro(cl.nome) + '! Passando para lembrar da visita técnica amanhã, ' + quandoTxt(k.data, k.hora) + (k.endereco ? ', em ' + t(k.endereco, 120) : '') + '. Qualquer coisa, é só responder aqui 😊', { nome: 'lembrete_visita', variaveis: [primeiro(cl.nome) || 'tudo bem', 'amanhã, ' + quandoTxt(k.data, k.hora)] });
      const resp = usuario(k.responsavel);
      const r = resp ? await paraEquipe(resp, 'Lembrete: amanhã, ' + quandoTxt(k.data, k.hora) + ', visita técnica em ' + q(cl.nome || 'cliente') + (k.endereco ? ', ' + q(k.endereco, 120) : '') + '.') : '';
      if (!foi || !r) ctx.avisar('Atendente: lembrete da visita de amanhã (' + (cl.nome || 'cliente') + ', ' + quandoTxt(k.data, k.hora) + ') não chegou ' + (!foi ? 'ao cliente' : 'ao responsável') + ' pelo WhatsApp. Avise por telefone.');
    }
  }
  async function posVisita() {
    const b = bsb();
    if (b.hora < horaLembrete() || b.hora >= horaFimLembrete()) return;
    for (const [id, k] of Object.entries(cols().compromissos || {})) {
      if (!k || k.tipo !== 'visita_tecnica' || k.cancelado || !k.solicitacaoId || k.perguntouProjetoEm || k.data >= b.dia) continue;
      const s = cols().solicitacoes[k.solicitacaoId];
      ctx.aplicarVarios([{ op: 'update', coll: 'compromissos', id, data: { perguntouProjetoEm: new Date().toISOString() } }]);
      if (!s || s.status !== 'visita_marcada') continue;
      const nome = (cols().clientes[k.clienteId] || {}).nome || s.nome || 'cliente';
      await abrir({ tipo: 'virar_projeto', area: 'orcamentos', resumo: 'A visita técnica em ' + q(nome) + ' foi ' + dataLonga(k.data) + '. Pedido: ' + q([s.ambientes, s.descricao].filter(Boolean).join(': '), 160) + '.\nVira projeto (etapa orçamento)?', solicitacaoId: k.solicitacaoId, compromissoId: id, clienteId: k.clienteId, nome, numero: s.numero });
    }
  }

  // ---------- app ----------
  // pelo app: quem tem whatsapp.aprovar decide qualquer pedido pendente
  async function decidirApp(id, opcao, quem, proposta) {
    if (opcao === 'outra' && !proposta) throw new ErroCobranca('proposta', 'Informe a data e o horário propostos.', 422);
    const r = await decidir(String(id || ''), String(opcao || ''), quem, 'app', proposta ? { proposta } : undefined);
    if (!r.ok) throw new ErroCobranca('aprovacao', r.texto, 409);
    return r;
  }
  function solicitacaoApp(id, acao, quem) {
    const s = cols().solicitacoes[id];
    if (!s) throw new ErroCobranca('nao_encontrado', 'Pedido de orçamento não encontrado.', 404);
    if (acao === 'projeto') { const r = criarProjeto(id, quem); if (r.erro) throw new ErroCobranca('solicitacao', r.erro, 409); return r; }
    if (acao === 'descartar') {
      if (s.status === 'virou_projeto') throw new ErroCobranca('solicitacao', 'Este pedido já virou projeto.', 409);
      const agora = new Date().toISOString();
      const abertas = Object.entries(cols().aprovacoes || {}).filter(([, a]) => a.tipo === 'virar_projeto' && a.solicitacaoId === id && a.status === 'pendente').map(([aid]) => ({ op: 'update', coll: 'aprovacoes', id: aid, data: { status: 'decidida', decisao: { opcao: 'descartar', titulo: 'descartado', por: quem, em: agora, canal: 'app' } } }));
      ctx.aplicarVarios(abertas.concat([{ op: 'update', coll: 'solicitacoes', id, data: { status: 'descartada', descartadaPor: quem, atualizadaEm: agora } }]));
      return {};
    }
    throw new ErroCobranca('acao', 'Ação inválida.', 422);
  }

  return { pedirVisita, responderProposta, desmarcar, minhasVisitas, situacao, quer, tratar, aoReceber, tick, decidirApp, solicitacaoApp, _aguardando: aguardando };
}

module.exports = { criar, lerDataHora };
