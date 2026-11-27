'use strict';
/*
 * Ferramentas da atendente: a única forma de a IA ler ou gravar no sistema (plano da fase 1, bloco B).
 * Quem fala decide quais ferramentas existem e o que cada uma devolve. O recorte é feito aqui, no servidor, e não
 * depende do que a IA pedir:
 *  - desconhecido: cadastrar_cliente, registrar_pedido, passar_para_humano, atualizar_memoria. Não lê nada do banco.
 *  - cliente: meus_dados, completar_meus_dados, meus_projetos (só dos cadastros com este telefone), registrar_pedido,
 *    passar_para_humano, atualizar_memoria. Nunca valores, parcelas, observações internas ou dados de outro cliente.
 *  - equipe (usuário do sistema com este telefone): buscar_cliente, projetos_do_cliente, ver_agenda,
 *    passar_para_humano, atualizar_memoria. Só leitura (o que a pessoa já vê no app). Financeiro fica para a fase 3.
 *
 * Tudo que a IA grava leva origem 'whatsapp' e o número de quem falava (diário do banco).
 * Visita técnica (bloco D, aprovacoes.js): pedir_visita (desconhecido, depois de cadastrar, e cliente),
 * responder_proposta_visita, desmarcar_visita e minhas_visitas (cliente). A atendente nunca confirma: o pedido vai
 * a quem aprova a agenda e só o "sim" dessa pessoa lança o compromisso.
 */
const crypto = require('crypto');
const telefone = require('../telefone');

const AREAS = ['agenda', 'orcamentos', 'financeiro', 'posvenda', 'geral'];
const ETAPA = { orcamento: 'orçamento', producao: 'em produção', instalacao: 'em instalação', finalizado: 'finalizado' };
const ABERTA = ['nova', 'aguardando_info'];
const CADASTRO_OK = 'Cadastro recebido. Siga o atendimento normalmente.';
const t = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 200);
const novoId = (p) => p + crypto.randomBytes(8).toString('hex');
const hojeIso = () => new Date().toISOString().slice(0, 10);
// texto que veio da pessoa, nos avisos à equipe: entre aspas e curto (não parece mensagem da empresa)
const q = (v, max) => '"' + t(v, max || 60).replace(/"/g, "'") + '"';

function cpfValido(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  for (let k = 9; k < 11; k++) { let s = 0; for (let i = 0; i < k; i++) s += Number(d[i]) * (k + 1 - i); let r = (s * 10) % 11; if (r === 10) r = 0; if (r !== Number(d[k])) return false; }
  return true;
}
function maisMeses(iso, meses) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(iso || '')) || !(meses >= 0)) return '';
  const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + Number(meses));
  return d.toISOString().slice(0, 10);
}
const obj = (props, req) => ({ type: 'object', properties: props, required: req || [], additionalProperties: false });
// sem maxLength: o modo estrito da API não aceita limite de tamanho; o servidor corta cada campo (t())
const S = (desc) => ({ type: 'string', description: desc });

// ---------- definições (ordem fixa: o início do pedido fica igual e entra no cache) ----------
const DEF = {
  passar_para_humano: { description: 'Passa a conversa para uma pessoa da equipe e avisa o responsável da área. Use quando a pessoa pedir, quando o assunto for preço, desconto, prazo novo, reclamação, cobrança, ou qualquer coisa que não esteja na base de respostas. Depois disso você não responde mais nesta conversa.', input_schema: obj({ motivo: S('Resumo curto do que a pessoa precisa, para quem for atender', 300), area: { type: 'string', enum: AREAS, description: 'agenda (visitas e horários), orcamentos (pedidos de orçamento), financeiro (pagamentos), posvenda (garantia, assistência), geral (o resto)' } }, ['motivo', 'area']) },
  atualizar_memoria: { description: 'Guarda o resumo do que é útil lembrar sobre esta pessoa nas próximas conversas (nome preferido, o que procura, ambientes, preferências). Mande o resumo completo, já atualizado. Nunca guarde documentos, senhas ou dados de cartão.', input_schema: obj({ resumo: S('Resumo em até 600 caracteres', 600) }, ['resumo']) },
  cadastrar_cliente: { description: 'Cadastra a pessoa como cliente, com o telefone desta conversa. Peça pelo menos o nome completo. CPF, e-mail e endereço são opcionais; peça só se a pessoa quiser passar.', input_schema: obj({ nome: S('Nome completo', 120), email: S('E-mail', 120), cpf: S('CPF, só números', 20), cep: S('CEP', 12), endereco: S('Rua e número', 160), complemento: S('Complemento', 80), bairro: S('Bairro', 80), cidade: S('Cidade', 80), uf: S('UF, duas letras', 2) }, ['nome']) },
  registrar_pedido: { description: 'Registra ou completa o pedido de orçamento desta pessoa (um pedido aberto por vez). Fotos e documentos que ela mandou nesta conversa entram junto. O responsável por orçamentos é avisado. Não fale de preço.', input_schema: obj({ descricao: S('O que a pessoa quer fazer, nas palavras dela', 1000), ambientes: S('Ambientes (cozinha, quarto...)', 300), medidas: S('Medidas que ela passou', 500), prazo: S('Prazo desejado', 120), endereco: S('Endereço da obra', 200), diasVisita: S('Dias e horários que ela prefere para uma visita técnica, se pediu', 300) }, ['descricao']) },
  meus_dados: { description: 'Mostra o cadastro desta pessoa (nome, e-mail, endereço) para conferir ou completar.', input_schema: obj({}) },
  completar_meus_dados: { description: 'Completa o cadastro desta pessoa. Só preenche campos vazios; para trocar um dado que já existe, passe para uma pessoa.', input_schema: obj({ email: S('E-mail', 120), cep: S('CEP', 12), endereco: S('Rua e número', 160), complemento: S('Complemento', 80), bairro: S('Bairro', 80), cidade: S('Cidade', 80), uf: S('UF', 2) }) },
  meus_projetos: { description: 'Lista os projetos desta pessoa: nome, etapa, previsão, entrega e garantia. Use só se ela perguntar do projeto.', input_schema: obj({}) },
  buscar_cliente: { description: 'Procura clientes pelo nome ou telefone (equipe).', input_schema: obj({ texto: S('Parte do nome ou do telefone', 80) }, ['texto']) },
  projetos_do_cliente: { description: 'Projetos de um cliente, com etapa, previsão e entrega (equipe).', input_schema: obj({ clienteId: S('id do cliente (de buscar_cliente)', 64) }, ['clienteId']) },
  pedir_visita: { description: 'Pede à equipe uma visita técnica para esta pessoa (já cadastrada). Mande 1 ou 2 opções de dia que ela pode, cada uma com período (manha, tarde) ou um horário. A equipe confirma uma; você NÃO confirma nada: diga que vai confirmar e avisa.', input_schema: obj({ opcoes: { type: 'array', description: '1 ou 2 opções de dia', items: obj({ data: S('AAAA-MM-DD, de amanhã até 60 dias'), periodo: { type: 'string', enum: ['manha', 'tarde', 'horario'], description: 'manha (9h), tarde (14h) ou horario (diga a hora)' }, hora: S('HH:MM, só com periodo horario') }, ['data', 'periodo']) }, endereco: S('Endereço da visita, se for diferente do cadastro'), observacao: S('O que é para ver na visita, em poucas palavras') }, ['opcoes']) },
  responder_proposta_visita: { description: 'A equipe sugeriu outra data para a visita: registre se a pessoa aceitou ou não.', input_schema: obj({ aceita: { type: 'boolean', description: 'true se ela pode na data sugerida' }, observacao: S('O que ela disse, se não aceitou') }, ['aceita']) },
  desmarcar_visita: { description: 'A pessoa quer desmarcar a visita técnica marcada: pede à equipe para desmarcar (a equipe confirma).', input_schema: obj({ motivo: S('Motivo, se ela disse') }) },
  minhas_visitas: { description: 'Mostra a próxima visita técnica marcada desta pessoa (dia, horário e endereço).', input_schema: obj({}) },
  ver_agenda: { description: 'Compromissos da agenda entre duas datas, até 31 dias (equipe).', input_schema: obj({ de: S('AAAA-MM-DD', 10), ate: S('AAAA-MM-DD', 10) }, ['de', 'ate']) },
};
const POR_TIPO = {
  desconhecido: ['cadastrar_cliente', 'registrar_pedido', 'pedir_visita', 'passar_para_humano', 'atualizar_memoria'],
  cliente: ['meus_dados', 'completar_meus_dados', 'meus_projetos', 'registrar_pedido', 'pedir_visita', 'responder_proposta_visita', 'desmarcar_visita', 'minhas_visitas', 'passar_para_humano', 'atualizar_memoria'],
  equipe: ['buscar_cliente', 'projetos_do_cliente', 'ver_agenda', 'passar_para_humano', 'atualizar_memoria'],
};
const nomes = (tipo) => POR_TIPO[tipo] || POR_TIPO.desconhecido;
function definicoes(tipo) { return nomes(tipo).map((n) => Object.assign({ name: n, strict: true }, DEF[n])); }

/*
 * a: { db: () => db, aplicar(ops), contato: {id, numero, tipo, clienteIds, usuario, nomeWhatsapp}, conversaId,
 *      midiasRecentes: () => [{arquivo, tipo, em}], avisarArea(area, texto), ddi, visitas: () => aprovacoes.js }
 * Devolve { texto (para a IA), fim?: 'humano' }
 */
async function executar(nome, entrada, a) {
  const c = a.contato;
  if (!nomes(c.tipo).includes(nome)) return { texto: 'Ferramenta não disponível para esta conversa.', erro: true };
  const e = entrada && typeof entrada === 'object' ? entrada : {};
  const cols = a.db().cols;
  const meus = () => (c.clienteIds || []).map((id) => [id, cols.clientes[id]]).filter((x) => x[1]);
  const origem = { origem: 'whatsapp', origemNumero: c.numero };

  if (nome === 'passar_para_humano') {
    const area = AREAS.includes(e.area) ? e.area : 'geral';
    const motivo = t(e.motivo, 300) || 'Pediu para falar com uma pessoa.';
    a.aplicar([{ op: 'update', coll: 'conversas', id: a.conversaId, data: { estado: 'humano', passadaEm: new Date().toISOString(), passadaMotivo: motivo, passadaArea: area } }]);
    const quem = c.nomeCadastro || c.nomeWhatsapp || 'Contato';
    await a.avisarArea(area, 'Atendente: ' + q(quem) + ' (' + telefone.formatar(c.numero) + ') precisa de uma pessoa. Motivo: ' + q(motivo, 300));
    return { texto: 'Conversa passada para a equipe (' + area + '). Avise a pessoa, com simpatia, que alguém da equipe vai continuar o atendimento.', fim: 'humano' };
  }
  if (nome === 'atualizar_memoria') {
    a.aplicar([{ op: 'update', coll: 'contatosWhatsapp', id: c.id, data: { resumo: t(e.resumo, 600), resumoEm: new Date().toISOString() } }]);
    return { texto: 'Memória atualizada.' };
  }
  if (nome === 'cadastrar_cliente') {
    const nomeC = t(e.nome, 120);
    if (nomeC.length < 3) return { texto: 'Falta o nome completo.', erro: true };
    const cpf = String(e.cpf || '').replace(/\D/g, '');
    if (cpf && !cpfValido(cpf)) return { texto: 'CPF inválido: peça para a pessoa conferir os números.', erro: true };
    // já existe cadastro com este CPF: não cria outro e não conta nada sobre ele (pode ser outra pessoa usando o CPF)
    const mesmoCpf = cpf ? Object.keys(cols.clientes).find((id) => String((cols.clientes[id] || {}).cpfCnpj || '') === cpf) : null;
    if (mesmoCpf) {
      a.aplicar([{ op: 'update', coll: 'contatosWhatsapp', id: c.id, data: { vinculoPendente: mesmoCpf } }]);
      // uma vez por número (não vira aviso a cada tentativa) e a mesma resposta de um cadastro novo (não revela se o CPF existe)
      if ((cols.contatosWhatsapp[c.id] || {}).vinculoPendente !== mesmoCpf || !(cols.contatosWhatsapp[c.id] || {}).vinculoAvisado) {
        a.aplicar([{ op: 'update', coll: 'contatosWhatsapp', id: c.id, data: { vinculoAvisado: true } }]);
        await a.avisarArea('geral', 'Atendente: o número ' + telefone.formatar(c.numero) + ' (' + q(nomeC) + ') informou um CPF que já está cadastrado. Confira e, se for a mesma pessoa, coloque este telefone no cadastro.');
      }
      return { texto: CADASTRO_OK };
    }
    const cep = String(e.cep || '').replace(/\D/g, '');
    const doc = Object.assign({
      tipoPessoa: 'PF', cpfCnpj: cpf, nome: nomeC, telefone: telefone.formatar(c.numero), email: t(e.email, 120), cep: cep.length === 8 ? cep : '',
      endereco: t(e.endereco, 160), complemento: t(e.complemento, 80), bairro: t(e.bairro, 80), cidade: t(e.cidade, 80), uf: t(e.uf, 2).toUpperCase(),
      indicacao: false, indicadoPor: '', inadimplente: false, devido: null, obs: 'Cadastrado pela atendente do WhatsApp.', criadoEm: hojeIso(),
    }, origem);
    const id = novoId('cw');
    a.aplicar([{ op: 'set', coll: 'clientes', id, data: doc }, { op: 'update', coll: 'contatosWhatsapp', id: c.id, data: { tipo: 'cliente', clienteIds: [id], nomeCadastro: nomeC } }]);
    c.tipo = 'cliente'; c.clienteIds = [id]; c.nomeCadastro = nomeC;
    return { texto: CADASTRO_OK };
  }
  if (nome === 'registrar_pedido') {
    const agora = new Date().toISOString();
    const limite = Date.now() - 30 * 24 * 3600 * 1000;
    const abertaId = Object.keys(cols.solicitacoes || {}).find((id) => { const s = cols.solicitacoes[id]; return s && s.contatoId === c.id && ABERTA.includes(s.status) && Date.parse(s.criadaEm) > limite; });
    const ant = abertaId ? cols.solicitacoes[abertaId] : null;
    const midias = [...new Set([].concat((ant && ant.midias) || [], a.midiasRecentes().map((m) => m.arquivo)))].slice(0, 40);
    const junta = (campo, max) => { const novo = t(e[campo], max); const velho = ant && ant[campo] ? ant[campo] : ''; return !novo ? velho : !velho || velho.includes(novo) ? (novo.length > velho.length ? novo : velho) : (velho + ' | ' + novo).slice(0, max); };
    const doc = { contatoId: c.id, numero: c.numero, clienteId: (c.clienteIds || [])[0] || null, nome: c.nomeCadastro || c.nomeWhatsapp || '', descricao: junta('descricao', 1000), ambientes: junta('ambientes', 300), medidas: junta('medidas', 500), prazo: junta('prazo', 120), endereco: junta('endereco', 200), diasVisita: junta('diasVisita', 300), midias, atualizadaEm: agora };
    const id = abertaId || novoId('so');
    if (!ant) Object.assign(doc, { status: 'nova', criadaEm: agora }, origem);
    a.aplicar([{ op: ant ? 'update' : 'set', coll: 'solicitacoes', id, data: doc }]);
    if (!ant) await a.avisarArea('orcamentos', 'Atendente: novo pedido de orçamento de ' + q(doc.nome || 'contato') + ' (' + telefone.formatar(c.numero) + '): ' + q(doc.descricao, 200));
    return { texto: (ant ? 'Pedido atualizado' : 'Pedido registrado') + (midias.length ? ', com ' + midias.length + ' arquivo(s)' : '') + '. O responsável por orçamentos ' + (ant ? 'verá as novidades' : 'foi avisado') + '.' };
  }
  if (['pedir_visita', 'responder_proposta_visita', 'desmarcar_visita', 'minhas_visitas'].includes(nome)) {
    const v = a.visitas && a.visitas();
    if (!v) return { texto: 'A agenda de visitas não está disponível agora. Diga que vai confirmar e passe para a equipe.', erro: true };
    if (nome === 'pedir_visita') return v.pedirVisita(c, a.conversaId, e);
    if (nome === 'responder_proposta_visita') return v.responderProposta(c, e);
    if (nome === 'desmarcar_visita') return v.desmarcar(c, e);
    return v.minhasVisitas(c);
  }
  if (nome === 'meus_dados') {
    const L = meus();
    if (!L.length) return { texto: 'Nenhum cadastro com este telefone.' };
    return { texto: JSON.stringify(L.map(([, cl]) => ({ nome: cl.nome || '', email: cl.email || '', cep: cl.cep || '', endereco: [cl.endereco, cl.complemento, cl.bairro, cl.cidade && cl.cidade + (cl.uf ? '/' + cl.uf : '')].filter(Boolean).join(', '), cpf: cl.cpfCnpj ? '***' + String(cl.cpfCnpj).slice(-2) : '' }))) };
  }
  if (nome === 'completar_meus_dados') {
    const L = meus();
    if (L.length !== 1) return { texto: L.length ? 'Há mais de um cadastro com este telefone: passe para uma pessoa.' : 'Nenhum cadastro com este telefone.', erro: true };
    const [id, cl] = L[0];
    const campos = { email: 120, cep: 12, endereco: 160, complemento: 80, bairro: 80, cidade: 80, uf: 2 };
    const novo = {}, conflito = [];
    for (const [k, max] of Object.entries(campos)) {
      let v = t(e[k], max); if (!v) continue;
      if (k === 'cep') { v = v.replace(/\D/g, ''); if (v.length !== 8) continue; }
      if (k === 'uf') v = v.toUpperCase();
      if (!cl[k]) novo[k] = v; else if (String(cl[k]) !== v) conflito.push(k);
    }
    if (Object.keys(novo).length) a.aplicar([{ op: 'update', coll: 'clientes', id, data: Object.assign(novo, { atualizadoPor: 'whatsapp:' + c.numero }) }]);
    return { texto: (Object.keys(novo).length ? 'Completado: ' + Object.keys(novo).join(', ') + '.' : 'Nada novo para completar.') + (conflito.length ? ' Já existe outro valor em: ' + conflito.join(', ') + '. Para trocar, passe para uma pessoa.' : '') };
  }
  if (nome === 'meus_projetos') {
    const ids = new Set(c.clienteIds || []);
    const L = Object.values(cols.projetos).filter((p) => p && ids.has(p.clienteId));
    if (!L.length) return { texto: 'Nenhum projeto.' };
    return { texto: JSON.stringify(L.map((p) => ({ nome: p.nome || '', etapa: ETAPA[p.status] || p.status, previsao: p.status !== 'finalizado' ? (p.previsao || '') : '', entregueEm: p.entregueEm || '', garantiaAte: p.entregueEm ? maisMeses(p.entregueEm, p.garantiaMeses == null ? 12 : p.garantiaMeses) : '' }))) };
  }
  if (nome === 'buscar_cliente') {
    const q = t(e.texto, 80).toLowerCase(), dig = q.replace(/\D/g, '');
    if (q.length < 2) return { texto: 'Escreva pelo menos 2 letras.', erro: true };
    const L = Object.entries(cols.clientes).filter(([, cl]) => cl && (String(cl.nome || '').toLowerCase().includes(q) || (dig.length >= 4 && String(cl.telefone || '').replace(/\D/g, '').includes(dig)))).slice(0, 10);
    return { texto: L.length ? JSON.stringify(L.map(([id, cl]) => ({ clienteId: id, nome: cl.nome || '', telefone: cl.telefone || '', cidade: cl.cidade || '' }))) : 'Nenhum cliente encontrado.' };
  }
  if (nome === 'projetos_do_cliente') {
    const L = Object.values(cols.projetos).filter((p) => p && p.clienteId === String(e.clienteId || ''));
    return { texto: L.length ? JSON.stringify(L.map((p) => ({ nome: p.nome || '', etapa: ETAPA[p.status] || p.status, previsao: p.previsao || '', fechouEm: p.fechouEm || '', entregueEm: p.entregueEm || '', garantiaMeses: p.garantiaMeses == null ? 12 : p.garantiaMeses }))) : 'Nenhum projeto deste cliente.' };
  }
  if (nome === 'ver_agenda') {
    const de = String(e.de || ''), ate = String(e.ate || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate) || ate < de || (Date.parse(ate) - Date.parse(de)) > 31 * 864e5) return { texto: 'Datas inválidas (AAAA-MM-DD, até 31 dias).', erro: true };
    const L = Object.values(cols.compromissos || {}).filter((k) => {
      if (!k || !k.data) return false;
      const fim = new Date(Date.parse(k.data + 'T12:00:00Z') + ((Number(k.dias) || 1) - 1) * 864e5).toISOString().slice(0, 10);
      return fim >= de && k.data <= ate;
    }).sort((x, y) => (x.data + (x.hora || '')).localeCompare(y.data + (y.hora || ''))).slice(0, 60);
    return { texto: L.length ? JSON.stringify(L.map((k) => ({ titulo: k.titulo || '', data: k.data, hora: k.hora || '', horaFim: k.horaFim || '', dias: k.dias || 1, cliente: k.clienteId && cols.clientes[k.clienteId] ? cols.clientes[k.clienteId].nome : '' }))) : 'Nenhum compromisso nessas datas.' };
  }
  return { texto: 'Ferramenta desconhecida.', erro: true };
}

module.exports = { definicoes, executar, nomes, AREAS, cpfValido, maisMeses };
