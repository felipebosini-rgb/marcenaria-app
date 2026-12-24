'use strict';
/*
 * Pedido de aprovação do cliente, "Pedido de aprovação nº N" (puro, sem disco, rede, relógio nem número aleatório).
 *   sanearFechar, conferir, montar    nasce o pedido: arquivos marcados, versão do desenho e pessoas
 *   sanearEnviado, enviado            registra o envio do pedido a uma pessoa
 *   sanearResposta, responder         registra a resposta do cliente (aprovado ou mudança)
 *   sanearMotivo, cancelar, anular    cancela um pedido aberto ou anula uma resposta
 *   segurar, soltar                   marca no projeto do Axiordos qual versão do desenho o pedido segura
 *   aberto, doProjeto, proximoN, ultimo, ehUltimo, prendeDesenho, pedidoComArquivo, ehComprovante, comprovantesDe, usadoEmPedido   consultas sobre a coleção
 * Quem grava é o server.js (por aplicarVarios). Data, autor e ids vêm por parâmetro. Nada aqui altera o que recebe:
 * devolve cópia. Os telefones passam por servidor/telefone.js e o dinheiro por servidor/dinheiro.js.
 */
const DIN = require('./dinheiro');
const { normalizar } = require('./telefone');

const ID_ACEITE = /^ac[0-9a-f]{16}$/;
const ID_ARQUIVO = /^[a-f0-9]{16}\.(pdf|jpg|jpeg|png|webp)$/;
const ID_AXARQ = /^[a-f0-9]{16}\.axarq$/;
const MAX_ARQUIVOS = 10, MAX_PESSOAS = 4, MAX_ENVIOS = 20;
const TOLERANCIA_MS = 10 * 60 * 1000;
const VINCULOS_PESSOA = ['conjuge', 'arquiteto', 'outro'];
const VINCULOS_RESPOSTA = ['cliente', 'conjuge', 'arquiteto', 'outro'];
const CANAIS = ['whatsapp', 'pessoalmente', 'telefone', 'email', 'outro'];
const EXTENSOES_IMAGEM = ['jpg', 'jpeg', 'png', 'webp'];
const ESTADOS_VISTOS = ['aberto', 'aprovado', 'mudanca', 'anulado']; // os estados que a tela pode ter visto no último pedido
// data e hora com fuso: sem o fuso, o servidor na nuvem (outro fuso) gravaria a hora errada
const FUSO_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

class ErroAceite extends Error {
  constructor(status, codigo, mensagem, extra) {
    super(mensagem);
    this.name = 'ErroAceite';
    this.status = status;
    this.codigo = codigo;
    this.extra = extra || {};
  }
}

const letras = (s) => Array.from(String(s)).length;
const ehObjeto = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const copiaSimples = (x) => (x && typeof x === 'object' ? Object.assign({}, x) : x);
const semV = (d) => { const o = Object.assign({}, d); delete o.v; return o; };
const inteiroPessoa = (p) => Number.isInteger(p) && p >= 0 && p <= MAX_PESSOAS - 1;
const ausente = (x) => x === undefined || x === null;

// uma linha só: controle e quebra viram espaço, espaços seguidos viram um, sem as pontas
function limpar(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
}

// texto com quebras de linha: \r\n e \r viram \n; a tabulação vira espaço; os outros caracteres de controle saem
function limparTexto(s) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim();
}

// ---------------- corpo do "fechar" ----------------

function sanearArquivos(lista) {
  if (!Array.isArray(lista)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  if (lista.length === 0) throw new ErroAceite(422, 'arquivos', 'Marque pelo menos um arquivo para o cliente.');
  if (lista.length > MAX_ARQUIVOS) throw new ErroAceite(422, 'arquivos', 'Um pedido leva no máximo 10 arquivos.');
  for (const a of lista) if (typeof a !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  for (const a of lista) if (!ID_ARQUIVO.test(a)) throw new ErroAceite(422, 'tipo', 'O pedido só leva PDF, JPG, PNG ou WebP.');
  if (new Set(lista).size !== lista.length) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  return lista.slice();
}

function sanearPessoas(lista) {
  if (ausente(lista)) return [];
  if (!Array.isArray(lista)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  if (lista.length > MAX_PESSOAS - 1) throw new ErroAceite(422, 'pessoas', 'Um pedido leva no máximo 4 pessoas, contando o cliente.');
  return lista.map((p) => {
    if (!ehObjeto(p) || typeof p.nome !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    const nome = limpar(p.nome);
    if (!nome) throw new ErroAceite(422, 'pessoas', 'Escreva o nome de cada pessoa do pedido, ou tire a linha.');
    if (letras(nome) > 80) throw new ErroAceite(422, 'pessoas', 'O nome de cada pessoa leva até 80 letras.');
    if (!VINCULOS_PESSOA.includes(p.vinculo)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    if (!ausente(p.telefone) && typeof p.telefone !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    const telefone = ausente(p.telefone) ? '' : p.telefone;
    if (letras(telefone) > 40) throw new ErroAceite(422, 'telefone', 'O telefone leva até 40 letras.');
    return { nome, vinculo: p.vinculo, telefone };
  });
}

function sanearObservacao(v) {
  if (ausente(v)) return '';
  if (typeof v !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const t = limparTexto(v);
  if (letras(t) > 300) throw new ErroAceite(422, 'observacao', 'A observação leva até 300 letras.');
  return t;
}

// confere a forma do que a tela mandou e devolve só os campos que o servidor usa
function sanearFechar(corpo) {
  if (!ehObjeto(corpo)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const arquivos = sanearArquivos(corpo.arquivos);
  const versao = ausente(corpo.versao) ? '' : corpo.versao;
  if (typeof versao !== 'string' || (versao !== '' && !ID_AXARQ.test(versao))) throw new ErroAceite(400, 'pedido', 'Versão do desenho inválida.');
  const semDesenho = ausente(corpo.semDesenho) ? false : corpo.semDesenho;
  if (typeof semDesenho !== 'boolean') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  if (semDesenho && versao) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  if (!versao && !semDesenho) throw new ErroAceite(422, 'sem_desenho', 'Escolha a versão do desenho ou confirme que o projeto não tem desenho guardado.');
  if (typeof corpo.mostraValor !== 'boolean') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const pessoas = sanearPessoas(corpo.pessoas);
  const observacao = sanearObservacao(corpo.observacao);
  // o último pedido do projeto como a tela viu: null (projeto sem pedido) ou { id, estado }; o resto do objeto sai
  let ultimoVisto = null;
  if (corpo.ultimoVisto !== null) {
    const uv = corpo.ultimoVisto;
    if (!ehObjeto(uv) || typeof uv.id !== 'string' || !ID_ACEITE.test(uv.id) || !ESTADOS_VISTOS.includes(uv.estado)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    ultimoVisto = { id: uv.id, estado: uv.estado };
  }
  if (typeof corpo.atualVista !== 'string' || (corpo.atualVista !== '' && !ID_AXARQ.test(corpo.atualVista))) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  let valorVisto = null;
  if (!ausente(corpo.valorVisto)) {
    if (typeof corpo.valorVisto !== 'number' || !Number.isFinite(corpo.valorVisto)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    valorVisto = corpo.valorVisto;
  }
  return { arquivos, versao, semDesenho, mostraValor: corpo.mostraValor, pessoas, observacao, ultimoVisto, atualVista: corpo.atualVista, valorVisto };
}

// ---------------- consultas sobre a coleção (col: objeto por id) ----------------

function aberto(col, projetoId) {
  for (const id of Object.keys(col || {})) {
    const doc = col[id];
    if (doc && doc.projetoId === projetoId && doc.estado === 'aberto') return { id, doc };
  }
  return null;
}

function doProjeto(col, projetoId) {
  return Object.keys(col || {}).filter((id) => col[id] && col[id].projetoId === projetoId);
}

// cancelados e anulados contam: o número nunca se repete
function proximoN(col, projetoId) {
  let maior = 0;
  for (const id of doProjeto(col, projetoId)) {
    const n = col[id].n;
    if (Number.isInteger(n) && n > maior) maior = n;
  }
  return maior + 1;
}

// o pedido de maior n do projeto que não está cancelado (anulado conta): { id, doc } ou null
function ultimo(col, projetoId) {
  let melhor = null;
  for (const id of doProjeto(col, projetoId)) {
    const d = col[id];
    if (!d || d.estado === 'cancelado' || !Number.isInteger(d.n)) continue;
    if (!melhor || d.n > melhor.doc.n) melhor = { id, doc: d };
  }
  return melhor;
}

// o pedido é o último do projeto dele (ultimo). Id que não está na coleção dá false.
function ehUltimo(col, id) {
  const doc = col && Object.hasOwn(col, id) ? col[id] : null;
  if (!doc || !Number.isInteger(doc.n)) return false;
  const u = ultimo(col, doc.projetoId);
  return !!u && u.id === id;
}

// ---------------- conferência contra o que está guardado agora ----------------

// atual = { projeto, cliente, axiordos, col, projetoId }. Não tem efeito: pode ser chamada duas vezes.
function conferir(pedido, atual) {
  const projeto = atual && atual.projeto ? atual.projeto : null;
  const cliente = atual && atual.cliente ? atual.cliente : null;
  const ax = atual && atual.axiordos ? atual.axiordos : null;
  const col = atual && atual.col ? atual.col : {};
  const projetoId = atual ? atual.projetoId : undefined;
  const versoes = ax && Array.isArray(ax.versoes) ? ax.versoes.filter((v) => v && typeof v === 'object') : [];
  const doProjetoArquivos = projeto && Array.isArray(projeto.arquivos) ? projeto.arquivos : [];

  // 1. cada arquivo marcado ainda está no projeto, na ordem do pedido
  const anexos = pedido.arquivos.map((id) => {
    const a = doProjetoArquivos.find((x) => x && x.id === id);
    if (!a) throw new ErroAceite(422, 'arquivo', 'Um dos arquivos marcados não está mais neste projeto. Confira a lista.');
    return copiaSimples(a);
  });
  // 2. cliente com nome
  if (!cliente || typeof cliente.nome !== 'string' || limpar(cliente.nome) === '') {
    throw new ErroAceite(422, 'cliente', 'Este projeto está sem cliente no cadastro. Escolha o cliente antes de pedir a aprovação.');
  }
  const mudou = 'Outra pessoa mexeu neste projeto. Confira e feche de novo.';
  // 3. o último pedido do projeto (id e estado) é o que a pessoa viu; a versão (v) não entra aqui
  const abertoAgora = aberto(col, projetoId);
  const abertoAtual = abertoAgora ? abertoAgora.id : '';
  const ultimoAgora = ultimo(col, projetoId);
  const visto = pedido.ultimoVisto || null;
  const igual = visto === null ? ultimoAgora === null : !!ultimoAgora && visto.id === ultimoAgora.id && visto.estado === ultimoAgora.doc.estado;
  if (!igual) throw new ErroAceite(409, 'mudou', mudou);
  // 4. a versão atual do desenho é a que a pessoa viu
  const atualId = (ax && ax.atual) || '';
  if (pedido.atualVista !== atualId) throw new ErroAceite(409, 'mudou', mudou);
  // 5. versões paralelas esperam escolha (vale também sem desenho)
  if (versoes.some((v) => v.paralela === true)) {
    throw new ErroAceite(409, 'paralelas', 'Há duas versões do desenho esperando escolha. Escolha antes qual versão vale.');
  }
  // 6. sem desenho, mas o projeto tem desenho guardado
  if (pedido.semDesenho && versoes.length > 0) {
    throw new ErroAceite(409, 'tem_desenho', 'Este projeto tem desenho guardado. Escolha a versão que o cliente vai aprovar.');
  }
  // 7. a versão escolhida ainda está guardada
  if (pedido.versao && !versoes.some((v) => v.id === pedido.versao)) {
    throw new ErroAceite(409, 'versao', 'Essa versão do desenho não está mais guardada. Escolha outra.');
  }
  // 8. valor: só olha quando a pessoa vai mostrar o valor
  let valor = null;
  if (pedido.mostraValor) {
    const v = projeto ? projeto.valor : undefined;
    const cent = typeof v === 'number' ? DIN.cent(v) : null;
    if (cent === null || cent <= 0) {
      throw new ErroAceite(422, 'valor', 'O projeto está sem valor, ou com um valor que não dá para mostrar. Corrija o valor do projeto ou feche sem mostrar.');
    }
    const visto = pedido.valorVisto === null ? null : DIN.cent(pedido.valorVisto);
    if (visto !== cent) {
      throw new ErroAceite(409, 'valor_mudou', 'O valor do projeto mudou enquanto você olhava. Confira e feche de novo.', { valor: v });
    }
    valor = v;
  }
  return { anexos, versao: pedido.versao, abertoAtual, valor };
}

// ---------------- Axiordos: quem segura qual versão ----------------

// segura a versão para o pedido. Devolve o documento novo (sem o campo v) ou null se não há documento.
function segurar(axDoc, versaoId, aceiteId) {
  if (!axDoc) return null;
  const novo = semV(axDoc);
  if (Array.isArray(axDoc.versoes)) {
    novo.versoes = axDoc.versoes.map((v) => {
      if (!v || v.id !== versaoId) return copiaSimples(v);
      const lista = Array.isArray(v.seguradaPor) ? v.seguradaPor.slice() : [];
      if (!lista.includes(aceiteId)) lista.push(aceiteId);
      return Object.assign({}, v, { seguradaPor: lista });
    });
  }
  return novo;
}

// solta o pedido de todas as versões. Lista que fica vazia: o campo some. null se não havia nada a soltar.
function soltar(axDoc, aceiteId) {
  if (!axDoc || !Array.isArray(axDoc.versoes)) return null;
  let achou = false;
  const versoes = axDoc.versoes.map((v) => {
    const c = copiaSimples(v);
    if (!v || typeof v !== 'object' || !Array.isArray(v.seguradaPor) || !v.seguradaPor.includes(aceiteId)) return c;
    achou = true;
    const lista = v.seguradaPor.filter((x) => x !== aceiteId);
    if (lista.length) c.seguradaPor = lista; else delete c.seguradaPor;
    return c;
  });
  if (!achou) return null;
  const novo = semV(axDoc);
  novo.versoes = versoes;
  return novo;
}

// ---------------- mensagem para o cliente ----------------

// mensagem({ n, cliente, projeto, arquivos, valor, observacao, hoje }): cliente e projeto são os nomes (texto)
function mensagem(d) {
  const primeiro = limpar(d.cliente).split(' ')[0];
  const projeto = limpar(String(d.projeto == null ? '' : d.projeto).replace(/[*_~`]/g, ' '));
  const segue = projeto
    ? 'Segue o projeto *' + projeto + '* para sua aprovação'
    : 'Segue o projeto do seu móvel para sua aprovação';
  const data = String(d.hoje).split('-').reverse().join('/');
  const linhas = ['Olá, ' + primeiro + '! ' + segue + ' (pedido nº ' + d.n + ', de ' + data + ').'];
  const imagens = d.arquivos.filter((a) => EXTENSOES_IMAGEM.includes(a.tipo)).length;
  const pdfs = d.arquivos.filter((a) => a.tipo === 'pdf').length;
  const nImagens = imagens === 1 ? '1 imagem' : imagens + ' imagens';
  const nPdfs = pdfs === 1 ? '1 PDF' : pdfs + ' PDFs';
  if (pdfs === 0) linhas.push(imagens === 1 ? 'É 1 imagem.' : 'São ' + imagens + ' imagens.');
  else if (imagens === 0) linhas.push(pdfs === 1 ? 'É 1 PDF.' : 'São ' + pdfs + ' PDFs.');
  else linhas.push('São ' + d.arquivos.length + ' arquivos: ' + nImagens + ' e ' + nPdfs + '.');
  if (!ausente(d.valor)) linhas.push('Valor: ' + DIN.fmt(DIN.cent(d.valor)) + '.');
  if (d.observacao) linhas.push(d.observacao);
  linhas.push('Para aprovar, responda: *Aprovo o pedido ' + d.n + '*. Se quiser mudar algo, é só dizer o quê.');
  return linhas.join('\n');
}

// ---------------- montar o documento do pedido ----------------

// o: { id, projetoId, pedido, conf, projeto, cliente, axiordos, col, previsto, hashes, tamanhos, agora, hoje, por, ddi }
// Devolve { doc, ops } com ops no formato de aplicarVarios.
function montar(o) {
  const pedido = o.pedido, conf = o.conf, projeto = o.projeto || {}, cliente = o.cliente;
  const n = proximoN(o.col, o.projetoId);
  const arquivos = conf.anexos.map((a) => {
    const sha256 = o.hashes ? o.hashes[a.id] : undefined;
    if (typeof sha256 !== 'string' || !sha256) throw new Error('Falta o sha256 do arquivo ' + a.id);
    const tamanho = o.tamanhos ? o.tamanhos[a.id] : undefined;
    if (!Number.isInteger(tamanho) || tamanho < 0) throw new Error('Falta o tamanho do arquivo ' + a.id);
    const nome = Array.from(limpar(a.nome)).slice(0, 120).join('') || a.id;
    return { id: a.id, nome, tipo: a.id.slice(a.id.lastIndexOf('.') + 1), tamanho, sha256 };
  });
  const versoesAx = o.axiordos && Array.isArray(o.axiordos.versoes) ? o.axiordos.versoes : [];
  let desenho = null;
  if (pedido.versao) {
    const v = versoesAx.find((x) => x && x.id === pedido.versao);
    if (!v) throw new Error('A versão escolhida não está no projeto do Axiordos.');
    desenho = { versao: v.id, idGravacao: v.idGravacao, gravadoEm: v.gravadoEm, enviadoEm: v.enviadoEm, sha256: v.sha256 };
  }
  const pessoas = [{ nome: limpar(cliente.nome), vinculo: 'cliente', telefone: normalizar(cliente.telefone, o.ddi) || '' }];
  for (const p of pedido.pessoas) {
    let telefone = '';
    if (p.telefone.trim() !== '') {
      telefone = normalizar(p.telefone, o.ddi);
      if (!telefone) throw new ErroAceite(422, 'telefone', 'O telefone de "' + p.nome + '" está incompleto. Confira o DDD e o número.');
    }
    pessoas.push({ nome: p.nome, vinculo: p.vinculo, telefone });
  }
  const valor = conf.valor;
  const doc = {
    projetoId: o.projetoId, n, estado: 'aberto', criadoEm: o.agora, criadoPor: o.por,
    arquivos, desenho, previsto: o.previsto ? { id: o.previsto.id, n: o.previsto.n } : null,
    valor, pessoas, observacao: pedido.observacao, texto: '', envios: [], resposta: null, cancelado: null, anulado: null, substituidoPor: null, respostasAnuladas: [],
  };
  doc.texto = mensagem({ n, cliente: cliente.nome, projeto: projeto.nome, arquivos, valor, observacao: pedido.observacao, hoje: o.hoje });

  const ops = [{ op: 'set', coll: 'aceitesCliente', id: o.id, data: doc }];
  const antigo = aberto(o.col, o.projetoId);
  if (antigo) {
    ops.push({ op: 'update', coll: 'aceitesCliente', id: antigo.id, data: {
      estado: 'cancelado', cancelado: { em: o.agora, por: o.por, motivo: 'Substituído pelo pedido nº ' + n }, substituidoPor: o.id,
    } });
  }
  // o projeto do Axiordos: solta a versão do pedido antigo e segura a escolhida; uma op só, se mudou
  let ax = o.axiordos || null;
  if (antigo) {
    const solto = soltar(ax, antigo.id);
    if (solto) ax = solto;
  }
  if (desenho) ax = segurar(ax, desenho.versao, o.id);
  const antes = o.axiordos ? JSON.stringify(semV(o.axiordos)) : null;
  if (ax && JSON.stringify(ax) !== antes) ops.push({ op: 'set', coll: 'axiordosProjetos', id: o.projetoId, data: ax });
  return { doc, ops };
}

// ---------------- envio a uma pessoa ----------------

function sanearEnviado(corpo) {
  if (!ehObjeto(corpo) || !inteiroPessoa(corpo.pessoa)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  return { pessoa: corpo.pessoa };
}

function enviado(doc, dados, opcoes) {
  if (!doc || doc.estado !== 'aberto') throw new ErroAceite(409, 'estado', 'Este pedido não está mais aberto.');
  const pessoas = Array.isArray(doc.pessoas) ? doc.pessoas : [];
  const p = inteiroPessoa(dados.pessoa) ? pessoas[dados.pessoa] : undefined;
  if (!p) throw new ErroAceite(400, 'pedido', 'Pessoa fora da lista deste pedido.');
  const anteriores = Array.isArray(doc.envios) ? doc.envios : [];
  const envios = anteriores.concat([{ em: opcoes.agora, por: opcoes.por, canal: 'comum', numero: p.telefone, nome: p.nome }]);
  return { envios: envios.slice(-MAX_ENVIOS) };
}

// ---------------- resposta do cliente ----------------

function sanearResposta(corpo) {
  if (!ehObjeto(corpo)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const tipo = corpo.tipo;
  if (tipo !== 'aprovado' && tipo !== 'mudanca') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const outra = corpo.pessoa === 'outra';
  if (!outra && !inteiroPessoa(corpo.pessoa)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  let quem = '', vinculo = '', telefone = '';
  if (outra) {
    quem = typeof corpo.quem === 'string' ? limpar(corpo.quem) : '';
    if (!quem || letras(quem) > 80) throw new ErroAceite(422, 'quem', 'Escreva quem respondeu.');
    if (!VINCULOS_RESPOSTA.includes(corpo.vinculo)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
    vinculo = corpo.vinculo;
    if (!ausente(corpo.telefone)) {
      if (typeof corpo.telefone !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
      telefone = corpo.telefone;
    }
  }
  if (!CANAIS.includes(corpo.canal)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const respondeuEm = typeof corpo.respondeuEm === 'string' ? limpar(corpo.respondeuEm) : '';
  if (!respondeuEm || letras(respondeuEm) > 40 || !FUSO_ISO.test(respondeuEm) || Number.isNaN(Date.parse(respondeuEm))) {
    throw new ErroAceite(422, 'quando', 'Informe o dia e a hora da resposta.');
  }
  if (!ausente(corpo.textoCliente) && typeof corpo.textoCliente !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const textoCliente = limparTexto(corpo.textoCliente);
  if (letras(textoCliente) > 1000) throw new ErroAceite(422, 'texto', 'O texto do cliente leva até 1000 letras.');
  if (!ausente(corpo.audio) && typeof corpo.audio !== 'boolean') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const audio = corpo.audio === true;
  if (textoCliente === '' && (corpo.canal === 'whatsapp' || corpo.canal === 'email' || audio)) {
    throw new ErroAceite(422, 'texto', audio ? 'Escreva o que o cliente disse no áudio.' : 'Escreva o que o cliente respondeu.');
  }
  if (corpo.depoisDoEnvio !== true || corpo.citaPedido !== true) {
    throw new ErroAceite(422, 'confirmacoes', 'Marque as duas confirmações antes de registrar.');
  }
  const comprovante = ausente(corpo.comprovante) ? '' : corpo.comprovante;
  if (typeof comprovante !== 'string' || (comprovante !== '' && !ID_ARQUIVO.test(comprovante))) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  if (!ausente(corpo.semComprovante) && typeof corpo.semComprovante !== 'string') throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const semComprovante = limpar(corpo.semComprovante);
  if (letras(semComprovante) > 200) throw new ErroAceite(422, 'sem_comprovante', 'O motivo de não ter comprovante leva até 200 letras.');
  // pelo WhatsApp a prova é obrigatória: a foto da conversa ou o motivo (depois de limpar, espaço sozinho não vale)
  if (corpo.canal === 'whatsapp' && comprovante === '' && semComprovante === '') {
    throw new ErroAceite(422, 'sem_comprovante', 'Anexe a foto da conversa ou escreva por que não tem.');
  }
  return {
    tipo, pessoa: outra ? 'outra' : corpo.pessoa, quem, vinculo, telefone, canal: corpo.canal,
    respondeuEm, textoCliente, audio, comprovante, semComprovante,
  };
}

// mensagem de quem não pode mais responder, conforme o estado do pedido
function motivoFechado(doc) {
  const n = doc ? doc.n : '';
  if (doc && doc.estado === 'cancelado') {
    return 'O pedido nº ' + n + ' foi cancelado. Se o cliente quer esse conjunto, feche um pedido novo com os mesmos arquivos.';
  }
  if (doc && (doc.estado === 'aprovado' || doc.estado === 'mudanca')) return 'O pedido nº ' + n + ' já tem resposta registrada.';
  return 'Este pedido não está mais aberto.';
}

// dados: saída de sanearResposta. opcoes: { agora, por, comprovante: {id, sha256}|null, ddi, ultimo }
// ultimo: o pedido é o de maior n do projeto que não está cancelado (calculado por quem chama com ultimo). Só ele aceita a resposta certa depois de anulado.
// ultimoEstado: o estado desse último pedido. Se for aberto, a mensagem manda pedir a resposta nele ou cancelá-lo; senão, manda fechar um pedido novo.
function responder(doc, dados, opcoes) {
  if (!doc || (doc.estado !== 'aberto' && doc.estado !== 'anulado')) throw new ErroAceite(409, 'estado', motivoFechado(doc));
  if (doc.estado === 'anulado' && opcoes.ultimo !== true) {
    const aviso = opcoes.ultimoEstado === 'aberto'
      ? 'Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.'
      : 'Feche um pedido novo para registrar outra resposta.';
    throw new ErroAceite(409, 'estado', 'A resposta do pedido nº ' + doc.n + ' foi anulada e já existe um pedido mais novo. ' + aviso);
  }
  const ms = Date.parse(dados.respondeuEm);
  if (Number.isNaN(ms)) throw new ErroAceite(422, 'quando', 'Informe o dia e a hora da resposta.');
  if (ms - Date.parse(opcoes.agora) > TOLERANCIA_MS) throw new ErroAceite(422, 'quando', 'A resposta está com data no futuro.');
  if (Date.parse(doc.criadoEm) - ms > TOLERANCIA_MS) {
    throw new ErroAceite(422, 'quando', 'A resposta é de antes deste pedido ser fechado. Confira a data ou o pedido.');
  }
  let quem, vinculo, foraDaLista, numero;
  if (dados.pessoa === 'outra') {
    numero = '';
    if (dados.telefone && dados.telefone.trim() !== '') {
      numero = normalizar(dados.telefone, opcoes.ddi);
      if (!numero) throw new ErroAceite(422, 'telefone', 'O telefone de quem respondeu está incompleto. Confira o DDD e o número.');
    }
    quem = dados.quem; vinculo = dados.vinculo; foraDaLista = true;
  } else {
    const p = inteiroPessoa(dados.pessoa) && Array.isArray(doc.pessoas) ? doc.pessoas[dados.pessoa] : undefined;
    if (!p) throw new ErroAceite(400, 'pedido', 'Pessoa fora da lista deste pedido.');
    quem = p.nome; vinculo = p.vinculo; foraDaLista = false; numero = p.telefone;
  }
  let comprovante = null;
  if (dados.comprovante) {
    const c = opcoes.comprovante;
    if (!c || c.id !== dados.comprovante) throw new Error('Falta o comprovante informado.');
    comprovante = { id: c.id, sha256: c.sha256 };
  }
  const nova = {
    estado: dados.tipo,
    resposta: {
      tipo: dados.tipo, registradoEm: opcoes.agora, registradoPor: opcoes.por, quem, vinculo, foraDaLista,
      canal: dados.canal, numero, respondeuEm: new Date(ms).toISOString(), textoCliente: dados.textoCliente,
      transcrito: dados.audio === true, comprovante, semComprovante: comprovante ? '' : dados.semComprovante || '',
    },
  };
  if (doc.estado !== 'anulado') return nova;
  // vinda de anulado: a resposta errada vai ao histórico (da mais antiga para a mais nova) e o pedido volta a ter resposta
  const antigas = Array.isArray(doc.respostasAnuladas) ? doc.respostasAnuladas : [];
  return Object.assign(nova, { anulado: null, respostasAnuladas: antigas.concat([{ resposta: doc.resposta, anulado: doc.anulado }]) });
}

// ---------------- cancelar e anular ----------------

function sanearMotivo(corpo) {
  if (!ehObjeto(corpo)) throw new ErroAceite(400, 'pedido', 'Pedido sem os dados certos.');
  const motivo = typeof corpo.motivo === 'string' ? limpar(corpo.motivo) : '';
  if (!motivo || letras(motivo) > 200) throw new ErroAceite(422, 'motivo', 'Escreva o motivo.');
  return motivo;
}

function cancelar(doc, motivo, opcoes) {
  if (!doc || doc.estado !== 'aberto') throw new ErroAceite(409, 'estado', 'Só dá para cancelar um pedido aberto.');
  return { estado: 'cancelado', cancelado: { em: opcoes.agora, por: opcoes.por, motivo } };
}

function anular(doc, motivo, opcoes) {
  if (!doc || (doc.estado !== 'aprovado' && doc.estado !== 'mudanca')) {
    throw new ErroAceite(409, 'estado', 'Só dá para anular um pedido que já tem resposta.');
  }
  return { estado: 'anulado', anulado: { em: opcoes.agora, por: opcoes.por, motivo } };
}

// o desenho fica preso enquanto o pedido está aberto ou aprovado
const prendeDesenho = (estado) => estado === 'aberto' || estado === 'aprovado';

// os comprovantes do pedido: o da resposta e os das respostas anuladas, sem repetir (nenhum deles se apaga)
function comprovantesDe(doc) {
  const ids = [];
  const junta = (r) => {
    const id = r && r.comprovante && r.comprovante.id;
    if (typeof id === 'string' && !ids.includes(id)) ids.push(id);
  };
  if (!doc || typeof doc !== 'object') return ids;
  junta(doc.resposta);
  for (const x of Array.isArray(doc.respostasAnuladas) ? doc.respostasAnuladas : []) junta(x && x.resposta);
  return ids;
}

// o arquivo é anexo de algum pedido, ou comprovante de um pedido que não é o docId. O comprovante do próprio pedido,
// quando ele está anulado, não conta: a correção aceita a mesma foto. Anexo do próprio pedido sempre conta.
function usadoEmPedido(col, arquivoId, docId) {
  const proprio = col && Object.hasOwn(col, docId) ? col[docId] : null;
  const propria = !!proprio && proprio.estado === 'anulado' && comprovantesDe(proprio).includes(arquivoId);
  for (const id of Object.keys(col || {})) {
    const d = col[id];
    if (!d || typeof d !== 'object') continue;
    if (Array.isArray(d.arquivos) && d.arquivos.some((a) => a && a.id === arquivoId)) return true;
    if (id === docId && propria) continue;
    if (comprovantesDe(d).includes(arquivoId)) return true;
  }
  return false;
}

// primeiro pedido (menor n) que leva o arquivo, como anexo ou como comprovante da resposta
function pedidoComArquivo(col, arquivoId) {
  let melhor = null;
  for (const id of Object.keys(col || {})) {
    const d = col[id];
    if (!d || typeof d !== 'object') continue;
    let como = null;
    if (Array.isArray(d.arquivos) && d.arquivos.some((a) => a && a.id === arquivoId)) como = 'arquivo';
    else if (comprovantesDe(d).includes(arquivoId)) como = 'comprovante';
    if (como && (!melhor || d.n < melhor.n)) melhor = { id, n: d.n, como };
  }
  return melhor;
}

function ehComprovante(col, arquivoId) {
  return Object.keys(col || {}).some((id) => {
    const d = col[id];
    return comprovantesDe(d).includes(arquivoId);
  });
}

module.exports = {
  ErroAceite, ID_ACEITE, ID_ARQUIVO, MAX_ARQUIVOS, MAX_PESSOAS, MAX_ENVIOS,
  limpar, limparTexto, sanearFechar, aberto, doProjeto, proximoN, ultimo, ehUltimo, conferir, segurar, soltar, montar, mensagem,
  sanearEnviado, enviado, sanearResposta, responder, sanearMotivo, cancelar, anular, prendeDesenho, pedidoComArquivo, ehComprovante, comprovantesDe, usadoEmPedido,
};
