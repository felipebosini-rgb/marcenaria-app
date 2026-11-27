'use strict';
/*
 * Questionário de primeiro uso (bloco C do plano da fase 1, §3): a conversa de configuração da atendente pelo WhatsApp,
 * com o dono. Sem IA nas perguntas: é um roteiro fixo, uma pergunta por vez, com botões quando dá. A única chamada ao
 * Claude organiza o texto livre das "outras dúvidas" em perguntas e respostas (sem o Claude, guarda o texto como veio).
 *
 * Como começa: um administrador gera no app (Configurações › WhatsApp) um código de 6 números, que vale 15 minutos, e
 * manda "configurar 123456" do WhatsApp dele para o número da atendente. O número fica ligado ao usuário que gerou o
 * código (só quem tem o app aberto vê o código). Depois disso, "configurar" (sem código) desse número reabre.
 *
 * Cada resposta grava na hora no lugar de destino:
 *   cfg.whatsapp.atendente (nome, emojis, empresa, horário, baseQ e base), usuarios.json (áreas que aprova, marceneiro,
 *   telefone), cfg.whatsapp.aprovacao (prazos), cfg.whatsapp.cobranca (régua, usada na fase 3), cfg.whatsapp.modelos
 *   (modelos de mensagem enviados à Meta). O andamento fica em cfg.whatsapp.questionario: parou no meio, continua de onde
 *   parou ("configurar"). Concluído, "configurar" mostra o resumo para mudar o que quiser.
 *
 * Telefone de um responsável ou marceneiro: o dono informa o número, e a própria pessoa confirma mandando
 * "confirmar 654321" desse número (vale 2 dias). Só então o telefone entra no cadastro: o número é provado pela própria
 * mensagem, sem precisar de modelo aprovado pela Meta para mandar o código.
 *
 * Comandos durante o questionário: "parar" (pausa; tudo que já respondeu fica salvo), "voltar" (pergunta anterior).
 * Sem resposta por 24 horas, ele pausa sozinho e as mensagens voltam para a atendente.
 */
const crypto = require('crypto');
const telefone = require('../telefone');
const claudeMod = require('./claude');
const { ErroCobranca } = require('../cobranca-erro');

const VALE_CODIGO = 15 * 60000;
const VALE_CONFIRMAR = 2 * 864e5;
const PAUSA_SOZINHO = 24 * 3600000;
const TENTATIVAS = 5;
const NAO_GRAVOU = 'Não consegui gravar no servidor agora. Mande a resposta de novo daqui a pouco.';
const NOME_AREA = { agenda: 'agenda e visitas técnicas', orcamentos: 'orçamentos', financeiro: 'financeiro', posvenda: 'pós-venda (garantia e assistência)' };
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const DIA_LONGO = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const CAMPOS_BASE = {
  b_regiao: { campo: 'regiao', pergunta: 'Qual região vocês atendem? (cidades ou bairros)', rotulo: 'Região que atende' },
  b_prazo: { campo: 'prazo', pergunta: 'Qual o prazo médio de entrega, depois que o cliente aprova o projeto?', rotulo: 'Prazo médio de entrega' },
  b_materiais: { campo: 'materiais', pergunta: 'Com que materiais vocês trabalham? (por exemplo: MDF, laca, madeira maciça)', rotulo: 'Materiais' },
  b_pagamento: { campo: 'pagamento', pergunta: 'Quais formas de pagamento vocês aceitam? Só as formas (Pix, cartão, boleto...), sem valores nem descontos: preço é sempre com uma pessoa.', rotulo: 'Formas de pagamento' },
  b_endereco: { campo: 'endereco', pergunta: 'Qual o endereço e o horário da loja ou da fábrica, para quem quiser visitar?', rotulo: 'Endereço e horário da loja/fábrica' },
  b_avaliacao: { campo: 'avaliacao', pergunta: 'Qual o link para avaliar vocês no Google? (começa com https://)', rotulo: 'Link de avaliação no Google' },
};
// modelos de mensagem propostos à Meta (categoria utilidade). Variáveis no meio do texto, como a Meta exige.
const MODELOS = [
  { nome: 'aviso_equipe', uso: 'avisos da atendente para a equipe fora das 24 h', texto: 'Olá! Você tem um aviso novo do atendimento pelo WhatsApp:\n\n{{1}}\n\nResponda esta mensagem para ver os detalhes.', exemplo: ['Pedido de orçamento novo de Maria (cozinha planejada).'] },
  { nome: 'lembrete_visita', uso: 'lembrete de véspera da visita técnica (bloco D)', texto: 'Olá, {{1}}! Passando para lembrar da visita técnica marcada para {{2}}. Qualquer coisa, é só responder esta mensagem.', exemplo: ['Maria', 'amanhã, 14h'] },
  { nome: 'lembrete_vencimento', uso: 'lembrete de vencimento de parcela (fase 3)', texto: 'Olá, {{1}}! Passando para lembrar que a parcela do seu projeto vence em {{2}}. Se já pagou, pode desconsiderar esta mensagem.', exemplo: ['Maria', '10/12/2026'] },
];

const SECOES = [
  { id: 'atendente', nome: 'Atendente (nome, emojis, empresa)', passos: ['nome', 'emojis', 'empresa'] },
  { id: 'horario', nome: 'Horário de atendimento', passos: ['dias', 'horas', 'fora'] },
  { id: 'responsaveis', nome: 'Responsáveis por área', passos: ['r_agenda', 'r_orcamentos', 'r_financeiro', 'r_posvenda', 'tel_resp'] },
  { id: 'prazo', nome: 'Prazo de aprovação', passos: ['prazo'] },
  { id: 'marceneiros', nome: 'Marceneiros', passos: ['marceneiros', 'tel_marc'] },
  { id: 'base', nome: 'Base de respostas', passos: ['b_regiao', 'b_prazo', 'b_materiais', 'b_garantia', 'b_pagamento', 'b_endereco', 'b_avaliacao', 'b_outras', 'b_outras_ok'] },
  { id: 'cobranca', nome: 'Lembretes de cobrança', passos: ['c_antes', 'c_nodia', 'c_atraso', 'c_ate'] },
  { id: 'modelos', nome: 'Mensagens modelo da Meta', passos: ['modelos'] },
];
const PASSOS = SECOES.reduce((l, s) => l.concat(s.passos), []);
const secaoDe = (p) => SECOES.find((s) => s.passos.includes(p));

// texto sem acento, minúsculo, sem espaço sobrando (para comparar respostas digitadas)
const simples = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const limpa = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const codigo6 = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');
const igual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// "seg a sex", "segunda, quarta e sexta", "todos os dias" → [1..5]; null se não entendeu
function lerDias(texto) {
  const t = simples(texto).replace(/-?feira/g, '');
  if (/^(todos|todo dia|todos os dias|diariamente)\b/.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  const re = /\b(dom|seg|ter|qua|qui|sex|sab)[a-z]*/g;
  const set = new Set();
  let usou = false;
  const faixa = /\b(dom|seg|ter|qua|qui|sex|sab)[a-z]*\s*(?:a|ate|-|ao)\s*(dom|seg|ter|qua|qui|sex|sab)[a-z]*/g;
  let m;
  let resto = t;
  while ((m = faixa.exec(t))) {
    let i = DIAS.indexOf(m[1]); const f = DIAS.indexOf(m[2]);
    for (let n = 0; n < 7; n++) { set.add(i); if (i === f) break; i = (i + 1) % 7; }
    usou = true;
    resto = resto.replace(m[0], ' ');
  }
  while ((m = re.exec(resto))) { set.add(DIAS.indexOf(m[1])); usou = true; }
  if (!usou || !set.size) return null;
  return [...set].sort();
}
// "8h às 18h", "08:00 - 17:30", "8 as 18" → { inicio, fim }; null se não entendeu
function lerHoras(texto) {
  const t = simples(texto);
  const L = [];
  const re = /(\d{1,2})(?:\s*[:h]\s*(\d{2}))?\s*(?:h|hs|horas)?/g;
  let m;
  while ((m = re.exec(t)) && L.length < 3) {
    const h = Number(m[1]), mi = Number(m[2] || 0);
    if (h > 23 || mi > 59) return null;
    L.push(String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0'));
  }
  if (L.length !== 2 || L[1] <= L[0]) return null;
  return { inicio: L[0], fim: L[1] };
}
// "1 h e 3 h", "30 min e 2 horas", "2 e 6" (horas) → [minutos, minutos]; null se não entendeu
function lerPrazos(texto) {
  const t = simples(texto).replace(/,/g, '.');
  const re = /(\d+(?:\.\d+)?)\s*(min|minuto|minutos|h|hs|hora|horas|dia|dias)?/g;
  const L = [];
  let m;
  while ((m = re.exec(t))) L.push(Math.round(Number(m[1]) * (/^min/.test(m[2] || '') ? 1 : /^dia/.test(m[2] || '') ? 1440 : 60)));
  if (L.length !== 2) return null;
  return L;
}
// "1, 3 e 4" → [1, 3, 4]
const lerNumeros = (texto) => (String(texto).match(/\d+/g) || []).map(Number);
const horaTexto = (hm) => { const [h, m] = hm.split(':'); return Number(h) + 'h' + (m !== '00' ? m : ''); };
function diasTexto(d) {
  const s = d.slice().sort();
  if (s.length === 7) return 'todos os dias';
  const seguidos = s.every((x, i) => i === 0 || x === s[i - 1] + 1);
  if (seguidos && s.length >= 3) return 'de ' + DIA_LONGO[s[0]] + ' a ' + DIA_LONGO[s[s.length - 1]];
  return s.map((x) => DIA_LONGO[x]).join(', ').replace(/, ([^,]*)$/, ' e $1');
}
const minTexto = (n) => (n % 60 === 0 ? n / 60 + ' h' : n < 60 ? n + ' min' : Math.floor(n / 60) + ' h ' + (n % 60) + ' min');

/*
 * ctx: { wa: () => cfg.whatsapp, gravarWa: (fn) => bool (aplica fn numa cópia de cfg.whatsapp e grava; false = não gravou),
 *        enviar(numero, conteudo, autor), acesso, aplicarVarios, claude (claude.js), empresa: () => nome,
 *        validarAtendente(m, atual) → { a } | { erro }, confAt: () => cfg.whatsapp.atendente, idContato(numero),
 *        meta: { criarModelo(waba, modelo), conf } , claudePronto: () => bool }
 */
function criar(ctx) {
  const q = () => { const w = ctx.wa(); return w.questionario && typeof w.questionario === 'object' ? w.questionario : null; };
  let codigoAtivo = null; // { hash, usuario, expira, tentativas } (só em memória: servidor religado = gere outro)
  const filas = new Map(); // número → promessa (uma mensagem por vez)
  const erros = new Map(); // número → horários dos códigos errados (5 por hora por número)
  let travadoAte = 0; // muitos códigos errados no total: novas tentativas esperam alguns minutos (o código continua valendo)
  const reservados = new Set(); // números que mandaram "configurar": as mensagens seguintes também vão para o questionário
  const MSG_CODIGO = 'Código errado ou vencido. Confira no app (Configurações › WhatsApp) ou gere outro, e mande de novo.';

  // grava o andamento (junto com o que mais mudar em cfg.whatsapp); false se o disco falhou
  // manterHora: não conta como resposta do dono (confirmação de outra pessoa não adia a pausa de 24 h)
  function gravarQ(mudar, fnWa, manterHora) {
    return ctx.gravarWa((w) => {
      const atual = Object.assign({ confirmacoes: [] }, w.questionario || {});
      if (mudar) Object.assign(atual, mudar);
      if (!manterHora || !atual.atualizadoEm) atual.atualizadoEm = new Date().toISOString();
      w.questionario = atual;
      if (fnWa) fnWa(w);
    });
  }
  function gravarAtendente(m) {
    const r = ctx.validarAtendente(m, ctx.confAt());
    if (r.erro) return r.erro;
    if (!ctx.gravarWa((w) => { w.atendente = r.a; })) return 'Não consegui gravar no servidor. Tente de novo.';
    return '';
  }

  // ---------- código do app ----------
  function gerarCodigo(usuario) {
    const c = codigo6();
    codigoAtivo = { hash: sha(c), usuario, expira: Date.now() + VALE_CODIGO, tentativas: 0 };
    return { codigo: c, expiraEm: new Date(codigoAtivo.expira).toISOString() };
  }

  // ---------- quem vai para o questionário ----------
  // decide na hora em que a mensagem chega (antes de gravar), sem esperar nada
  function quer(numero, m, quem) {
    const txt = simples(m.texto);
    if (/^configurar(\s+\d{6})?$/.test(txt)) {
      const vai = /\d{6}$/.test(txt) || quem.tipo === 'equipe';
      if (vai) reservados.add(numero);
      return vai;
    }
    // chegou logo depois de "configurar", antes de o questionário começar: vai junto (senão a atendente responderia)
    if (reservados.has(numero)) return true;
    if (/^confirmar\s+\d{6}$/.test(txt)) return pendentesDe(numero).length > 0;
    const st = q();
    if (st && st.ativo && st.numero && telefone.mesmo(st.numero, numero)) {
      if (Date.now() - Date.parse(st.atualizadoEm || 0) > PAUSA_SOZINHO) { gravarQ({ ativo: false, pausadoEm: new Date().toISOString() }); return false; }
      return true;
    }
    return false;
  }
  const pendentesDe = (numero) => ((q() || {}).confirmacoes || []).filter((x) => Date.parse(x.expira) > Date.now() && telefone.mesmo(x.numero, numero));

  function tratar(numero, m, quem) {
    const antes = filas.get(numero) || Promise.resolve();
    const p = antes.then(() => tratarJa(numero, m, quem)).catch((e) => {
      console.error('Questionário: erro:', e.message);
      return falar(numero, 'Tive um problema para gravar essa resposta. Pode mandar de novo?');
    });
    const pf = p.finally(() => { if (filas.get(numero) === pf) { filas.delete(numero); reservados.delete(numero); } });
    filas.set(numero, pf);
    return p;
  }

  // registro: o texto que fica no arquivo de mensagens, quando o enviado tem um código (que não deve ficar guardado)
  async function falar(numero, texto, botoes, registro) {
    try { await ctx.enviar(numero, botoes && botoes.length ? { texto, botoes } : { texto }, 'questionario', registro ? { textoRegistro: registro } : undefined); }
    catch (e) { console.error('Questionário: mensagem não enviada:', e.message); }
  }

  async function tratarJa(numero, m, quem) {
    const txt = simples(m.texto);
    const mc = /^confirmar\s+(\d{6})$/.exec(txt);
    if (mc) return confirmarTelefone(numero, mc[1]);
    const mk = /^configurar(?:\s+(\d{6}))?$/.exec(txt);
    if (mk) return comecar(numero, mk[1], quem);
    const st = q();
    if (!st || !st.ativo || !telefone.mesmo(st.numero, numero)) return;
    if (/^(parar|pausar|sair|depois|pare)$/.test(txt)) {
      if (!gravarQ({ ativo: false, pausadoEm: new Date().toISOString() })) return falar(numero, NAO_GRAVOU);
      return falar(numero, 'Combinado, paramos aqui. Tudo que você respondeu já está salvo. Quando quiser continuar, é só mandar *configurar*.');
    }
    if (/^voltar$/.test(txt)) {
      const ant = anterior(st.passo);
      if (!ant) return perguntar(numero, st.passo, 'Esta é a primeira pergunta.');
      if (!gravarQ({ passo: ant })) return falar(numero, NAO_GRAVOU);
      return perguntar(numero, ant);
    }
    // áudio, foto, figurinha: aqui só dá para responder escrevendo ou tocando nos botões
    if (!['texto', 'botao'].includes(m.tipo || 'texto')) return perguntar(numero, st.passo, 'Na configuração eu só entendo mensagens escritas ou os botões.');
    const valor = respostaDe(m, st.passo);
    if (valor === null) return perguntar(numero, st.passo, 'Esse botão era de uma pergunta anterior. Estamos aqui:');
    const r = await responder(st, st.passo, valor, numero);
    if (r && r.erro) return perguntar(numero, st.passo, r.erro);
    if (r && r.msg) await falar(numero, r.msg, null, r.msgRegistro);
    if (r && r.fim) return;
    const prox = r && r.ir ? r.ir : proximo(st.passo, q());
    if (!gravarQ({ passo: prox })) return falar(numero, NAO_GRAVOU + ' (A resposta anterior pode já ter ficado salva.)');
    return perguntar(numero, prox);
  }
  // botão: o id traz o passo (q:passo:valor); botão de outra pergunta = null. Texto: o próprio texto.
  function respostaDe(m, passo) {
    const id = String(m.resposta || '');
    if (/^q:/.test(id)) { const [, p, v] = id.split(':'); return p === passo ? { botao: v, texto: '' } : null; }
    return { botao: '', texto: String(m.texto || '') };
  }

  async function comecar(numero, cod, quem) {
    let usuario = null;
    if (cod) {
      const agora = Date.now();
      const meus = (erros.get(numero) || []).filter((x) => agora - x < 3600000);
      if (meus.length >= TENTATIVAS || agora < travadoAte) return falar(numero, 'Muitas tentativas. Espere um pouco e tente de novo.');
      const c = codigoAtivo;
      if (!c || agora > c.expira || !igual(sha(cod), c.hash)) {
        meus.push(agora); erros.set(numero, meus);
        // um teto para todos os números juntos: muitos erros travam por 5 minutos (o código não é apagado)
        if (c) { c.tentativas++; if (c.tentativas % 30 === 0) travadoAte = agora + 5 * 60000; }
        if (c && agora > c.expira) codigoAtivo = null;
        return falar(numero, MSG_CODIGO);
      }
      // o código é de um administrador: confere antes de gastar o código
      const dono = ctx.acesso.lista().find((u) => u.usuario === c.usuario);
      if (!dono || dono.papel !== 'admin') { codigoAtivo = null; return falar(numero, 'Só um administrador do sistema configura a atendente.'); }
      codigoAtivo = null;
      erros.delete(numero);
      usuario = c.usuario;
      // liga este número ao administrador que gerou o código
      try { ctx.acesso.alterar(usuario, { telefone: numero }, usuario); }
      catch (e) { return falar(numero, 'Não consegui ligar este número ao seu usuário: ' + e.message); }
      try { ctx.aplicarVarios([{ op: 'update', coll: 'contatosWhatsapp', id: ctx.idContato(numero), data: { tipo: 'equipe', usuario, clienteIds: [], nomeCadastro: (ctx.acesso.porTelefone(numero) || {}).nome || '' } }]); } catch (e) { console.error('Questionário: contato não atualizado:', e.message); }
    } else {
      const eq = ctx.acesso.porTelefone(numero);
      if (!eq || !eq.admin) return falar(numero, 'Só um administrador do sistema configura a atendente. Peça para ele gerar o código em Configurações › WhatsApp.');
      usuario = eq.usuario;
    }
    const eq = ctx.acesso.porTelefone(numero);
    if (!eq || !eq.admin) return falar(numero, 'Só um administrador do sistema configura a atendente.');
    const st = q();
    const nome = String(eq.nome || '').split(' ')[0];
    // concluído antes: mostra o resumo para mudar o que quiser
    if (st && st.concluidoEm) {
      if (!gravarQ({ usuario, numero, ativo: true, passo: 'resumo', voltarResumo: true })) return falar(numero, NAO_GRAVOU);
      return perguntar(numero, 'resumo', 'Oi, ' + nome + '! Esta é a configuração da atendente hoje.');
    }
    // parou no meio: continua de onde parou
    if (st && st.passo && PASSOS.concat(['resumo', 'mudar', 'ligar']).includes(st.passo)) {
      if (!gravarQ({ usuario, numero, ativo: true })) return falar(numero, NAO_GRAVOU);
      return perguntar(numero, st.passo, 'Oi, ' + nome + '! Vamos continuar a configuração de onde paramos.');
    }
    if (!gravarQ({ usuario, numero, ativo: true, passo: 'nome', iniciadoEm: new Date().toISOString(), voltarResumo: false })) return falar(numero, 'Não consegui gravar no servidor. Tente de novo daqui a pouco.');
    await falar(numero, 'Oi, ' + nome + '! Vamos configurar a atendente do WhatsApp. São perguntas rápidas, uma por vez, e cada resposta já fica salva.\n\nSe precisar parar, mande *parar*; para continuar depois, *configurar*. Para corrigir a resposta anterior, mande *voltar*.');
    return perguntar(numero, 'nome');
  }

  // ---------- ordem das perguntas ----------
  function pula(passo, st) {
    if (passo === 'tel_resp') return !faltaTelefone('resp', st).length;
    if (passo === 'tel_marc') return !faltaTelefone('marc', st).length;
    if (passo === 'b_outras_ok') return !(st.rascunho && st.rascunho.organizado);
    return false;
  }
  function proximo(passo, st) {
    st = st || {};
    if (passo === 'resumo' || passo === 'mudar') return 'resumo';
    let i = PASSOS.indexOf(passo);
    const sec = secaoDe(passo);
    for (;;) {
      i++;
      const p = PASSOS[i];
      if (!p) return 'resumo';
      if (st.voltarResumo && sec && !sec.passos.includes(p)) return 'resumo';
      if (!pula(p, st)) return p;
    }
  }
  function anterior(passo) {
    const st = q() || {};
    let i = ['resumo', 'mudar', 'ligar'].includes(passo) ? PASSOS.length : PASSOS.indexOf(passo);
    while (--i >= 0) if (!pula(PASSOS[i], st)) return PASSOS[i];
    return null;
  }

  // ---------- usuários ----------
  const usuarios = () => (ctx.acesso ? ctx.acesso.lista() : []);
  function listaNumerada(marcar) {
    const L = usuarios();
    return { L, texto: L.map((u, i) => (i + 1) + '. ' + (u.nome || u.usuario) + (marcar(u) ? ' ✅' : '') + (u.telefone ? '' : ' (sem WhatsApp)')).join('\n') };
  }
  // quem foi escolhido (área ou marceneiro) e ainda não tem telefone nem confirmação pendente
  function faltaTelefone(tipo, st) {
    const pend = new Set(((st || q() || {}).confirmacoes || []).filter((x) => Date.parse(x.expira) > Date.now()).map((x) => x.usuario));
    const pulados = new Set(((st || q() || {}).telPulados) || []);
    return usuarios().filter((u) => !u.telefone && !pend.has(u.usuario) && !pulados.has(u.usuario) && (tipo === 'marc' ? u.marceneiro : (u.aprova || []).some((a) => NOME_AREA[a])));
  }
  function escolher(texto, L) {
    const t = simples(texto);
    if (/^(ninguem|nenhum|nenhuma|nao|não)$/.test(t)) return [];
    if (/^(todos|todas)$/.test(t)) return L.map((u) => u.usuario);
    const ns = lerNumeros(texto);
    if (!ns.length || ns.some((n) => n < 1 || n > L.length)) return null;
    return [...new Set(ns.map((n) => L[n - 1].usuario))];
  }

  // ---------- perguntas ----------
  const a = () => ctx.confAt() || {};
  const BQ = () => (a().baseQ && typeof a().baseQ === 'object' ? a().baseQ : {});
  const B = (p, v, titulo) => ({ id: 'q:' + p + ':' + v, titulo });
  const manter = (p) => B(p, 'manter', 'Manter');
  function pergunta(passo) {
    const st = q() || {};
    const at = a();
    switch (passo) {
      case 'nome': return { texto: '1/8 · Atendente\nQual nome a atendente usa com os clientes? Pode escrever outro, ou tocar na sugestão.' + (at.nome ? '\nHoje: ' + at.nome + '.' : ''), botoes: [B(passo, 'lia', 'Lia')].concat(at.nome && at.nome !== 'Lia' ? [manter(passo)] : []) };
      case 'emojis': return { texto: 'Ela usa emojis nas mensagens?', botoes: [B(passo, 'sim', 'Sim, poucos'), B(passo, 'nao', 'Não')] };
      case 'empresa': {
        const pad = ctx.empresa() || '';
        return { texto: 'Como ela chama a empresa nas mensagens?' + (at.empresa ? '\nHoje: ' + at.empresa + '.' : pad ? '\nNo cadastro está "' + pad + '".' : ''), botoes: (pad ? [B(passo, 'cadastro', 'Usar o do cadastro')] : []).concat(at.empresa ? [manter(passo)] : []) };
      }
      case 'dias': return { texto: '2/8 · Horário\nEm quais dias vocês atendem? Pode escrever, por exemplo, "segunda a sábado".' + (at.horario ? '\nHoje: ' + diasTexto(at.horario.dias) + '.' : ''), botoes: [B(passo, 'segsex', 'Segunda a sexta'), B(passo, 'segsab', 'Segunda a sábado')].concat(at.horario ? [manter(passo)] : [B(passo, 'todos', 'Todos os dias')]) };
      case 'horas': return { texto: 'Qual o horário de atendimento? Por exemplo: 8h às 18h.' + (at.horario ? '\nHoje: das ' + horaTexto(at.horario.inicio) + ' às ' + horaTexto(at.horario.fim) + '.' : ''), botoes: at.horario ? [manter(passo)] : [] };
      case 'fora': return { texto: 'Fora do horário, o que ela faz?\n• Responder: atende normalmente.\n• Só anotar: avisa o horário, guarda a mensagem e a equipe responde no próximo dia útil.', botoes: [B(passo, 'responder', 'Responder'), B(passo, 'anotar', 'Só anotar')] };
      case 'r_agenda': case 'r_orcamentos': case 'r_financeiro': case 'r_posvenda': {
        const area = passo.slice(2);
        const { texto } = listaNumerada((u) => (u.aprova || []).includes(area));
        return { texto: (area === 'agenda' ? '3/8 · Responsáveis\nAgora, quem aprova cada área. Quando precisar, a atendente pede a confirmação dessas pessoas pelo WhatsApp.\n\n' : '') + 'Quem aprova *' + NOME_AREA[area] + '*? Responda com os números (por exemplo: 1 e 3), ou "ninguém". O ✅ mostra quem aprova hoje.\n\n' + texto, botoes: [manter(passo)], lista: true };
      }
      case 'tel_resp': case 'tel_marc': {
        const u = faltaTelefone(passo === 'tel_resp' ? 'resp' : 'marc', st)[0];
        if (!u) return { texto: 'Todos os escolhidos já têm WhatsApp.', botoes: [B(passo, 'ok', 'Seguir')] };
        return { texto: (u.nome || u.usuario) + ' ainda não tem WhatsApp no sistema. Qual o número dele(a), com DDD? Se não usar, toque em Pular.', botoes: [B(passo, 'pular', 'Pular')] };
      }
      case 'prazo': {
        const ap = ctx.wa().aprovacao;
        return { texto: '4/8 · Prazo de aprovação\nSe o responsável não responder a um pedido de aprovação, depois de quanto tempo eu lembro, e depois de quanto tempo aviso o próximo (ou o dono)? Pode escrever, por exemplo, "1 h e 3 h".' + (ap ? '\nHoje: lembro com ' + minTexto(ap.lembrarMin) + ' e aviso o próximo com ' + minTexto(ap.repassarMin) + '.' : ''), botoes: [B(passo, '60-180', '1 h e 3 h'), B(passo, '120-360', '2 h e 6 h')].concat(ap ? [manter(passo)] : [B(passo, '30-120', '30 min e 2 h')]) };
      }
      case 'marceneiros': {
        const { texto } = listaNumerada((u) => !!u.marceneiro);
        return { texto: '5/8 · Marceneiros\nQuais destas pessoas são marceneiros (nas próximas fases, recebem o serviço do dia e a agenda)? Responda com os números, ou "nenhum".\n\n' + texto, botoes: [manter(passo)], lista: true };
      }
      case 'b_garantia': return { texto: 'Qual a garantia padrão dos móveis, em meses? (por exemplo: 60 para 5 anos)' + (BQ().garantiaMeses ? '\nHoje: ' + BQ().garantiaMeses + ' meses.' : ''), botoes: [B(passo, 'pular', 'Pular')].concat(BQ().garantiaMeses ? [manter(passo)] : []) };
      case 'b_outras': return { texto: 'Por último na base: tem outras dúvidas que os clientes costumam ter? Mande as perguntas com as respostas, num texto só. Eu organizo em perguntas e respostas. Sem preços.' + (at.base ? '\nHoje já tem uma base com ' + at.base.length + ' caracteres: um texto novo substitui essa base (para ficar com ela, toque em Manter).' : ''), botoes: [B(passo, 'pular', 'Pular')].concat(at.base ? [manter(passo)] : []) };
      case 'b_outras_ok': {
        const org = (st.rascunho && st.rascunho.organizado) || '';
        return { texto: 'Organizei assim:\n\n' + org.slice(0, 3000) + (org.length > 3000 ? '\n(...)' : '') + '\n\nFicou bom?', botoes: [B(passo, 'sim', 'Ficou bom'), B(passo, 'meu', 'Usar meu texto')] };
      }
      case 'c_antes': {
        const c = ctx.wa().cobranca;
        return { texto: '7/8 · Cobrança (usada mais para a frente, quando ela lembrar as parcelas)\nQuantos dias antes do vencimento ela lembra o cliente? Pode escrever o número de dias.' + (c ? '\nHoje: ' + (c.diasAntes ? c.diasAntes + ' dia(s) antes.' : 'não lembra antes.') : ''), botoes: [B(passo, '3', '3 dias antes'), B(passo, '1', '1 dia antes'), B(passo, '0', 'Não lembrar antes')] };
      }
      case 'c_nodia': return { texto: 'E no dia do vencimento, ela lembra?', botoes: [B(passo, 'sim', 'Sim'), B(passo, 'nao', 'Não')] };
      case 'c_atraso': return { texto: 'Depois de quantos dias de atraso ela manda um aviso gentil?', botoes: [B(passo, '1', '1 dia'), B(passo, '3', '3 dias'), B(passo, '5', '5 dias')] };
      case 'c_ate': return { texto: 'Até onde ela vai sozinha na cobrança? Depois disso, ela passa para o responsável do financeiro.', botoes: [B(passo, 'primeiro', 'Só o 1º aviso'), B(passo, 'segundo', 'Até o 2º aviso'), B(passo, 'nenhum', 'Nenhum aviso')] };
      case 'modelos': {
        const enviados = ctx.wa().modelos || [];
        const lista = MODELOS.map((x) => '• ' + x.nome + ' (' + x.uso + ')' + (enviados.find((e) => e.nome === x.nome) ? ' — ' + nomeStatus(enviados.find((e) => e.nome === x.nome).status) : '') + ':\n"' + x.texto + '"').join('\n\n');
        return { texto: '8/8 · Mensagens modelo\nFora das 24 h depois da última mensagem da pessoa, o WhatsApp só deixa mandar mensagens modelo aprovadas pela Meta (lembretes e avisos). Estes são os textos que proponho:\n\n' + lista + '\n\nPosso enviar para a Meta aprovar? A aprovação costuma levar de minutos a um dia.', botoes: [B(passo, 'sim', 'Pode enviar'), B(passo, 'nao', 'Agora não')] };
      }
      case 'resumo': return { texto: textoResumo() + '\n\nEstá tudo certo?', botoes: [B(passo, 'ok', 'Está certo'), B(passo, 'mudar', 'Mudar algo')] };
      case 'mudar': return { texto: 'O que você quer mudar? Responda com o número.\n\n' + SECOES.map((s, i) => (i + 1) + '. ' + s.nome).join('\n'), botoes: [], lista: true };
      case 'ligar': return { texto: 'A atendente ainda está desligada. Posso ligar agora? Ela passa a responder as conversas novas.', botoes: [B(passo, 'sim', 'Ligar agora'), B(passo, 'nao', 'Depois')] };
      default: {
        const b = CAMPOS_BASE[passo];
        if (b) return { texto: (passo === 'b_regiao' ? '6/8 · Base de respostas\nAgora, o que ela pode responder sobre a empresa. Se não quiser responder alguma, toque em Pular.\n\n' : '') + b.pergunta + (BQ()[b.campo] ? '\nHoje: ' + BQ()[b.campo] : ''), botoes: [B(passo, 'pular', 'Pular')].concat(BQ()[b.campo] ? [manter(passo)] : []) };
        return { texto: 'Pronto.' };
      }
    }
  }
  async function perguntar(numero, passo, antes) {
    const p = pergunta(passo);
    const texto = (antes ? antes + '\n\n' : '') + p.texto;
    // a lista numerada pode passar de 1.024 caracteres (limite do texto com botões): manda o texto e os botões separados
    if (p.botoes && p.botoes.length && texto.length > 1000) { await falar(numero, texto); return falar(numero, 'Ou toque abaixo:', p.botoes); }
    return falar(numero, texto, p.botoes);
  }
  const nomeStatus = (s) => ({ APPROVED: 'aprovado', PENDING: 'em análise', REJECTED: 'recusado', PAUSED: 'pausado', DISABLED: 'desativado', EXISTENTE: 'já existia na Meta (confira em "Conferir na Meta")', erro: 'não enviado' }[s] || String(s || '').toLowerCase());

  function textoResumo() {
    const at = a(), bq = BQ(), w = ctx.wa();
    const L = ['*Resumo da configuração*', '', '*Atendente:* ' + (at.nome || 'Lia') + ', ' + (at.emojis === false ? 'sem emojis' : 'com poucos emojis') + ', fala em nome de "' + (at.empresa || ctx.empresa() || 'nossa marcenaria') + '".'];
    L.push('*Horário:* ' + (at.horario ? diasTexto(at.horario.dias) + ', das ' + horaTexto(at.horario.inicio) + ' às ' + horaTexto(at.horario.fim) + '; fora do horário ' + (at.horario.fora === 'anotar' ? 'só anota' : 'responde') : 'não definido (responde a qualquer hora)') + '.');
    const us = usuarios();
    for (const area of Object.keys(NOME_AREA)) { const n = us.filter((u) => (u.aprova || []).includes(area)).map((u) => u.nome || u.usuario); L.push('*' + NOME_AREA[area][0].toUpperCase() + NOME_AREA[area].slice(1) + ':* ' + (n.length ? n.join(', ') : 'ninguém (vai para o administrador)')); }
    L.push('*Prazo de aprovação:* ' + (w.aprovacao ? 'lembra com ' + minTexto(w.aprovacao.lembrarMin) + ', avisa o próximo com ' + minTexto(w.aprovacao.repassarMin) : 'não definido') + '.');
    const mc = us.filter((u) => u.marceneiro).map((u) => u.nome || u.usuario);
    L.push('*Marceneiros:* ' + (mc.length ? mc.join(', ') : 'nenhum') + '.');
    const pend = ((q() || {}).confirmacoes || []).filter((x) => Date.parse(x.expira) > Date.now());
    if (pend.length) L.push('*Esperando confirmar o WhatsApp:* ' + pend.map((x) => x.nome + ' (' + telefone.formatar(x.numero) + ')').join(', ') + '.');
    const base = Object.values(CAMPOS_BASE).filter((b) => bq[b.campo]).map((b) => b.rotulo.toLowerCase());
    if (bq.garantiaMeses) base.push('garantia');
    L.push('*Base de respostas:* ' + (base.length ? base.join(', ') : 'nada do questionário') + (at.base ? '; outras dúvidas (' + at.base.length + ' caracteres)' : '') + '.');
    const c = w.cobranca;
    L.push('*Cobrança:* ' + (c ? (c.diasAntes ? 'lembra ' + c.diasAntes + ' dia(s) antes' : 'não lembra antes') + ', ' + (c.noDia ? 'lembra no dia' : 'não lembra no dia') + ', aviso gentil com ' + c.diasAtraso + ' dia(s) de atraso, ' + ({ primeiro: 'vai sozinha só até o 1º aviso', segundo: 'vai sozinha até o 2º aviso', nenhum: 'não cobra sozinha' }[c.ate]) : 'não definida') + '.');
    const md = w.modelos || [];
    L.push('*Mensagens modelo:* ' + (md.length ? md.map((x) => x.nome + ' ' + nomeStatus(x.status)).join(', ') : 'não enviadas') + '.');
    return L.join('\n');
  }

  // ---------- respostas ----------
  // devolve { erro } (repete a pergunta), { msg } (mensagem antes da próxima), { ir } (outro passo) ou { fim }
  async function responder(st, passo, v, numero) {
    const b = v.botao, t = limpa(v.texto, 6000), s = simples(t);
    if (b === 'manter') {
      // manteve os dias: o horário usa os dias gravados, não um rascunho antigo
      if (passo === 'dias') gravarQ({ rascunho: Object.assign({}, st.rascunho, { dias: null }) });
      return {};
    }
    switch (passo) {
      case 'nome': {
        const nome = b === 'lia' ? 'Lia' : t.replace(/\s+/g, ' ');
        if (nome.length < 2 || nome.length > 30) return { erro: 'O nome precisa ter de 2 a 30 letras.' };
        const e = gravarAtendente({ nome }); return e ? { erro: e } : {};
      }
      case 'emojis': {
        const sim = b === 'sim' || /^(sim|s|pode|poucos|sim,? poucos)$/.test(s), nao = b === 'nao' || /^(nao|n)$/.test(s);
        if (!sim && !nao) return { erro: 'Toque em um dos botões.' };
        const e = gravarAtendente({ emojis: sim }); return e ? { erro: e } : {};
      }
      case 'empresa': {
        const nome = b === 'cadastro' ? '' : t.replace(/\s+/g, ' ');
        if (b !== 'cadastro' && (nome.length < 2 || nome.length > 60)) return { erro: 'O nome da empresa precisa ter de 2 a 60 letras.' };
        const e = gravarAtendente({ empresa: nome }); return e ? { erro: e } : {};
      }
      case 'dias': {
        const dias = b === 'segsex' ? [1, 2, 3, 4, 5] : b === 'segsab' ? [1, 2, 3, 4, 5, 6] : b === 'todos' ? [0, 1, 2, 3, 4, 5, 6] : lerDias(t);
        if (!dias) return { erro: 'Não entendi os dias. Escreva, por exemplo, "segunda a sexta" ou "segunda, quarta e sexta".' };
        gravarQ({ rascunho: Object.assign({}, st.rascunho, { dias }) });
        // já tinha horário: grava os dias novos com o horário de antes
        if (a().horario) { const h = a().horario; const e = gravarAtendente({ horario: Object.assign({}, h, { dias, texto: diasTexto(dias) + ', das ' + horaTexto(h.inicio) + ' às ' + horaTexto(h.fim) }) }); if (e) return { erro: e }; }
        return {};
      }
      case 'horas': {
        const hs = lerHoras(t);
        if (!hs) return { erro: 'Não entendi o horário. Escreva o início e o fim, por exemplo "8h às 18h" ou "8:30 às 17:30".' };
        const dias = (q().rascunho && q().rascunho.dias) || (a().horario && a().horario.dias) || [1, 2, 3, 4, 5];
        const e = gravarAtendente({ horario: { dias, inicio: hs.inicio, fim: hs.fim, fora: (a().horario && a().horario.fora) || 'responder', texto: diasTexto(dias) + ', das ' + horaTexto(hs.inicio) + ' às ' + horaTexto(hs.fim) } });
        if (e) return { erro: e };
        gravarQ({ rascunho: Object.assign({}, q().rascunho, { dias: null }) });
        return {};
      }
      case 'fora': {
        const fora = b || (/anot/.test(s) ? 'anotar' : /respond/.test(s) ? 'responder' : '');
        if (!fora) return { erro: 'Toque em um dos botões.' };
        if (!a().horario) return { ir: 'horas', msg: 'Antes, preciso do horário.' };
        const e = gravarAtendente({ horario: Object.assign({}, a().horario, { fora }) }); return e ? { erro: e } : {};
      }
      case 'r_agenda': case 'r_orcamentos': case 'r_financeiro': case 'r_posvenda': {
        const area = passo.slice(2);
        const L = usuarios();
        const esc = escolher(t, L);
        if (esc === null) return { erro: 'Não entendi. Responda com os números da lista (por exemplo: 1 e 3), ou "ninguém".' };
        try {
          for (const u of L) {
            const tem = (u.aprova || []).includes(area), quer = esc.includes(u.usuario);
            if (tem === quer) continue;
            const nova = quer ? (u.aprova || []).concat([area]) : (u.aprova || []).filter((x) => x !== area);
            ctx.acesso.alterar(u.usuario, { aprova: nova }, st.usuario);
          }
        } catch (e) { return { erro: 'Não consegui gravar tudo (parte pode já ter ficado salva): ' + e.message }; }
        if (area === 'agenda') gravarQ({ telPulados: [] });
        return {};
      }
      case 'tel_resp': case 'tel_marc': {
        if (b === 'ok') return {};
        const u = faltaTelefone(passo === 'tel_resp' ? 'resp' : 'marc', q())[0];
        if (!u) return {};
        if (b === 'pular' || /^(pular|nao usa|não usa)$/.test(s)) { gravarQ({ telPulados: ((q().telPulados) || []).concat([u.usuario]) }); return faltaTelefone(passo === 'tel_resp' ? 'resp' : 'marc', q()).length ? { ir: passo } : {}; }
        const n = telefone.normalizar(t);
        if (!n) return { erro: 'Esse número não parece válido. Mande com DDD, por exemplo (41) 99876-5432.' };
        const dono = ctx.acesso.porTelefone(n);
        if (dono && dono.usuario !== u.usuario) return { erro: 'Esse número já é de ' + (dono.nome || dono.usuario) + ' no sistema. Cada pessoa precisa de um número próprio.' };
        const outro = ((q().confirmacoes) || []).find((x) => x.usuario !== u.usuario && Date.parse(x.expira) > Date.now() && telefone.mesmo(x.numero, n));
        if (outro) return { erro: 'Esse número está esperando a confirmação de ' + outro.nome + '. Cada pessoa precisa de um número próprio.' };
        const c = codigo6();
        const conf = ((q().confirmacoes) || []).filter((x) => x.usuario !== u.usuario && Date.parse(x.expira) > Date.now());
        conf.push({ usuario: u.usuario, nome: u.nome || u.usuario, numero: n, hash: sha(n + ':' + c), expira: new Date(Date.now() + VALE_CONFIRMAR).toISOString(), tentativas: 0 });
        if (!gravarQ({ confirmacoes: conf })) return { erro: 'Não consegui gravar no servidor. Tente de novo.' };
        const resto = faltaTelefone(passo === 'tel_resp' ? 'resp' : 'marc', q());
        const aviso = (cod) => 'Anotado. Para confirmar que o número é mesmo de ' + (u.nome || u.usuario) + ', peça para mandar *confirmar ' + cod + '* para este WhatsApp, do número ' + telefone.formatar(n) + ' (vale por 2 dias). Só depois disso ele entra no sistema.';
        return Object.assign({ msg: aviso(c), msgRegistro: aviso('••••••') }, resto.length ? { ir: passo } : {});
      }
      case 'prazo': {
        const L = b ? b.split('-').map(Number) : lerPrazos(t);
        if (!L) return { erro: 'Não entendi. Escreva os dois tempos, por exemplo "1 h e 3 h" ou "30 min e 2 h".' };
        const [lembrarMin, repassarMin] = L;
        if (lembrarMin < 15 || repassarMin > 72 * 60 || repassarMin <= lembrarMin) return { erro: 'O lembrete vem primeiro (no mínimo 15 min) e o aviso ao próximo depois (no máximo 72 h).' };
        if (!ctx.gravarWa((w) => { w.aprovacao = { lembrarMin, repassarMin }; })) return { erro: 'Não consegui gravar no servidor. Tente de novo.' };
        return {};
      }
      case 'marceneiros': {
        const L = usuarios();
        const esc = escolher(t, L);
        if (esc === null) return { erro: 'Não entendi. Responda com os números da lista, ou "nenhum".' };
        try { for (const u of L) if (!!u.marceneiro !== esc.includes(u.usuario)) ctx.acesso.alterar(u.usuario, { marceneiro: esc.includes(u.usuario) }, st.usuario); }
        catch (e) { return { erro: 'Não consegui gravar tudo (parte pode já ter ficado salva): ' + e.message }; }
        gravarQ({ telPulados: [] });
        return {};
      }
      case 'b_garantia': {
        if (b === 'pular') return {};
        const ns = lerNumeros(t);
        let meses = ns.length === 1 ? ns[0] : NaN;
        if (/ano/.test(s) && ns.length === 1) meses = ns[0] * 12 + (/e meio/.test(s) ? 6 : 0);
        if (!(meses >= 1 && meses <= 240)) return { erro: 'Mande só o número de meses, por exemplo 60 (ou "5 anos").' };
        const e = gravarAtendente({ baseQ: Object.assign({}, BQ(), { garantiaMeses: meses }) }); return e ? { erro: e } : {};
      }
      case 'b_outras': {
        if (b === 'pular') return {};
        if (t.length < 10) return { erro: 'Mande as perguntas com as respostas num texto só, ou toque em Pular.' };
        if (t.length > 6000) return { erro: 'O texto passa de 6.000 caracteres. Mande um pouco mais curto.' };
        await falar(numero, 'Um instante, estou organizando…');
        const org = await organizar(t);
        if (!org) { const e = gravarAtendente({ base: t }); return e ? { erro: e } : { msg: 'Guardei o seu texto como veio.' }; }
        gravarQ({ rascunho: Object.assign({}, q().rascunho, { original: t, organizado: org }) });
        return { ir: 'b_outras_ok' };
      }
      case 'b_outras_ok': {
        const r = q().rascunho || {};
        const usar = b === 'meu' || /meu/.test(s) ? r.original : b === 'sim' || /^(sim|ficou|ok|bom)/.test(s) ? r.organizado : null;
        if (usar == null) return { erro: 'Toque em um dos botões.' };
        const e = gravarAtendente({ base: usar });
        if (e) return { erro: e };
        gravarQ({ rascunho: Object.assign({}, r, { original: '', organizado: '' }) });
        return {};
      }
      case 'c_antes': case 'c_atraso': {
        const n = b !== '' ? Number(b) : (/^(nao|nenhum|0)$/.test(s) ? 0 : lerNumeros(t).length === 1 ? lerNumeros(t)[0] : NaN);
        const max = passo === 'c_antes' ? 30 : 60, min = passo === 'c_antes' ? 0 : 1;
        if (!(n >= min && n <= max)) return { erro: 'Mande só o número de dias (de ' + min + ' a ' + max + ').' };
        return gravarCobranca(passo === 'c_antes' ? { diasAntes: n } : { diasAtraso: n });
      }
      case 'c_nodia': {
        const sim = b === 'sim' || /^(sim|s)$/.test(s), nao = b === 'nao' || /^(nao|n)$/.test(s);
        if (!sim && !nao) return { erro: 'Toque em um dos botões.' };
        return gravarCobranca({ noDia: sim });
      }
      case 'c_ate': {
        const ate = b || (/2|segund/.test(s) ? 'segundo' : /1|primeir/.test(s) ? 'primeiro' : /nenhum|nao/.test(s) ? 'nenhum' : '');
        if (!['primeiro', 'segundo', 'nenhum'].includes(ate)) return { erro: 'Toque em um dos botões.' };
        return gravarCobranca({ ate });
      }
      case 'modelos': {
        const sim = b === 'sim' || /^(sim|pode)/.test(s), nao = b === 'nao' || /^(nao|agora nao|depois)/.test(s);
        if (!sim && !nao) return { erro: 'Toque em um dos botões.' };
        if (nao) return { msg: 'Tudo bem. Dá para enviar depois, mandando *configurar*.' };
        return { msg: await enviarModelos() };
      }
      case 'resumo': {
        if (b === 'mudar' || /^(mudar|alterar|quero mudar|mudar algo|nao)\b/.test(s)) return { ir: 'mudar' };
        if (!(b === 'ok' || /^(sim|ok|certo|esta certo|tudo certo|confirmo|confirmar)\b/.test(s))) return { erro: 'Toque em um dos botões.' };
        gravarQ({ concluidoEm: new Date().toISOString(), voltarResumo: true });
        if (!a().ligada && ctx.claudePronto()) return { ir: 'ligar' };
        gravarQ({ ativo: false, passo: 'resumo' });
        return { fim: true, msg: 'Configuração concluída ✅ Para mudar algo depois, mande *configurar* ou use Configurações › WhatsApp no app.' + (a().ligada ? '' : ' A atendente continua desligada: para ligar, o servidor precisa da chave da API do Claude.') };
      }
      case 'mudar': {
        const n = lerNumeros(t)[0];
        if (!(n >= 1 && n <= SECOES.length)) return { erro: 'Responda com o número da lista.' };
        gravarQ({ voltarResumo: true, telPulados: [] });
        const p = SECOES[n - 1].passos.find((x) => !pula(x, q()));
        return { ir: p };
      }
      case 'ligar': {
        const sim = b === 'sim' || /^(sim|ligar|pode)/.test(s), nao = b === 'nao' || /^(nao|depois)/.test(s);
        if (!sim && !nao) return { erro: 'Toque em um dos botões.' };
        gravarQ({ ativo: false, passo: 'resumo' });
        if (nao) return { fim: true, msg: 'Combinado. Configuração concluída ✅ Para ligar depois, use Configurações › WhatsApp no app, ou mande *configurar*.' };
        const e = gravarAtendente({ ligada: true });
        if (e) return { fim: true, msg: 'Configuração concluída, mas não consegui ligar: ' + e };
        return { fim: true, msg: 'Pronto! A atendente está ligada ✅ Para mudar algo depois, mande *configurar*.' };
      }
      default: {
        const cb = CAMPOS_BASE[passo];
        if (!cb) return {};
        if (b === 'pular') return {};
        if (t.length < 2) return { erro: 'Escreva a resposta, ou toque em Pular.' };
        if (t.length > 500) return { erro: 'Resuma em até 500 caracteres.' };
        if (passo === 'b_avaliacao' && !/^https:\/\/\S+$/.test(t)) return { erro: 'O link precisa começar com https:// (copie do Google), ou toque em Pular.' };
        const e = gravarAtendente({ baseQ: Object.assign({}, BQ(), { [cb.campo]: t.replace(/\s+/g, ' ') }) }); return e ? { erro: e } : {};
      }
    }
  }
  function gravarCobranca(m) {
    const c = Object.assign({ diasAntes: 3, noDia: true, diasAtraso: 3, ate: 'primeiro' }, ctx.wa().cobranca || {}, m);
    if (!ctx.gravarWa((w) => { w.cobranca = c; })) return { erro: 'Não consegui gravar no servidor. Tente de novo.' };
    return {};
  }

  // organiza o texto livre em perguntas e respostas (Claude Haiku). '' se não deu (sem chave, limite, erro).
  async function organizar(texto) {
    if (!ctx.claude || !ctx.claude.pronto() || ctx.claude.estourou()) return '';
    try {
      const r = await ctx.claude.perguntar({
        modelo: claudeMod.MODELO_ATENDIMENTO, esforco: 'low', maxTokens: 3000,
        sistema: [{ type: 'text', text: 'Você organiza a base de respostas de uma marcenaria. Recebe um texto do dono com dúvidas comuns dos clientes e as respostas. Reescreva como uma lista de perguntas e respostas curtas, no formato:\nP: pergunta\nR: resposta\n(uma linha em branco entre cada par). Use só o que está no texto: não invente, não acrescente informação, não tire nada importante. Se o texto tiver preço ou valor, deixe de fora. Responda só com a lista.' }],
        mensagens: [{ role: 'user', content: '<texto_do_dono>\n' + texto + '\n</texto_do_dono>' }],
      });
      if (r.stop_reason !== 'end_turn') return '';
      const out = (Array.isArray(r.content) ? r.content : []).filter((x) => x.type === 'text').map((x) => x.text).join('\n').trim();
      return out.length >= 10 && out.length <= 8000 ? out : '';
    } catch (e) { console.error('Questionário: não consegui organizar a base:', e.message); return ''; }
  }

  // manda os modelos para a Meta aprovar (os que ainda não foram, ou foram recusados). Devolve a mensagem ao dono.
  async function enviarModelos() {
    const w = ctx.wa();
    if (!w.wabaId) return 'Para enviar os modelos, falta a identificação da conta (WhatsApp Business Account ID) em Configurações › WhatsApp no app. Depois de preencher, mande *configurar* e escolha "Mensagens modelo".';
    const atuais = (w.modelos || []).slice();
    const res = [];
    for (const md of MODELOS) {
      const ja = atuais.find((x) => x.nome === md.nome);
      if (ja && ['APPROVED', 'PENDING', 'EXISTENTE'].includes(ja.status)) { res.push(md.nome + ': ' + nomeStatus(ja.status)); continue; }
      let reg;
      try { const r = await ctx.meta.criarModelo(w.wabaId, md); reg = { nome: md.nome, idioma: 'pt_BR', id: r.id, status: r.status || 'PENDING', enviadoEm: new Date().toISOString() }; }
      catch (e) { reg = { nome: md.nome, idioma: 'pt_BR', status: e.codigo === 'ja_existe' ? 'EXISTENTE' : 'erro', erro: String(e.message).slice(0, 200), enviadoEm: new Date().toISOString() }; }
      const i = atuais.findIndex((x) => x.nome === md.nome);
      if (i >= 0) atuais[i] = reg; else atuais.push(reg);
      res.push(md.nome + ': ' + nomeStatus(reg.status) + (reg.status === 'erro' ? ' (' + reg.erro + ')' : ''));
    }
    ctx.gravarWa((x) => { x.modelos = atuais; if (!x.modeloAviso && atuais.some((m) => m.nome === 'aviso_equipe' && m.status === 'APPROVED')) x.modeloAviso = { nome: 'aviso_equipe', idioma: 'pt_BR' }; });
    return 'Enviei para a Meta:\n' + res.join('\n') + '\n\nO sistema confere a aprovação quando você tocar em "Conferir na Meta" no app.';
  }

  // ---------- confirmação do telefone pela própria pessoa ----------
  async function confirmarTelefone(numero, cod) {
    const st = q();
    const L = (st && st.confirmacoes) || [];
    const x = L.find((c) => Date.parse(c.expira) > Date.now() && telefone.mesmo(c.numero, numero));
    if (!x) return;
    if (!igual(sha(x.numero + ':' + cod), x.hash)) {
      x.tentativas = (x.tentativas || 0) + 1;
      gravarQ({ confirmacoes: x.tentativas >= TENTATIVAS ? L.filter((c) => c !== x) : L }, null, true);
      return falar(numero, x.tentativas >= TENTATIVAS ? 'Código errado muitas vezes. Peça um código novo para quem está configurando o sistema.' : 'Esse código não confere. Confira e mande de novo.');
    }
    try { ctx.acesso.alterar(x.usuario, { telefone: x.numero }, st.usuario); }
    catch (e) { gravarQ({ confirmacoes: L.filter((c) => c !== x) }, null, true); return falar(numero, 'Não consegui ligar este número: ' + e.message); }
    gravarQ({ confirmacoes: L.filter((c) => c !== x) }, null, true);
    try { ctx.aplicarVarios([{ op: 'update', coll: 'contatosWhatsapp', id: ctx.idContato(numero), data: { tipo: 'equipe', usuario: x.usuario, clienteIds: [], nomeCadastro: x.nome } }]); } catch (e) { console.error('Questionário: contato não atualizado:', e.message); }
    await falar(numero, 'Pronto, ' + String(x.nome).split(' ')[0] + '! Seu WhatsApp ficou ligado ao sistema ✅');
    if (st.numero) await falar(st.numero, x.nome + ' confirmou o WhatsApp ' + telefone.formatar(x.numero) + ' ✅');
  }

  // ---------- tela ----------
  function resumo() {
    const st = q() || {};
    return {
      ativo: !!st.ativo, passo: st.passo || '', secao: st.passo ? ((secaoDe(st.passo) || {}).nome || (st.passo === 'resumo' || st.passo === 'mudar' ? 'Resumo' : '')) : '',
      numero: st.numero || '', usuario: st.usuario || '', iniciadoEm: st.iniciadoEm || '', atualizadoEm: st.atualizadoEm || '', concluidoEm: st.concluidoEm || '',
      codigoVale: codigoAtivo && codigoAtivo.expira > Date.now() ? new Date(codigoAtivo.expira).toISOString() : '',
      confirmacoes: (st.confirmacoes || []).filter((x) => Date.parse(x.expira) > Date.now()).map((x) => ({ usuario: x.usuario, nome: x.nome, numero: x.numero, expira: x.expira })),
    };
  }

  return { gerarCodigo, quer, tratar, resumo, textoResumo, _ocupado: () => filas.size };
}

module.exports = { criar, lerDias, lerHoras, lerPrazos, diasTexto, MODELOS, SECOES, PASSOS };
