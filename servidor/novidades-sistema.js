'use strict';
/*
 * Novidades do SISTEMA: o que melhorou ou foi corrigido no programa (pedido do Felipe, 30/11/2026, no molde do app da
 * cerimonialista). Cada novidade aparece UMA vez para cada pessoa, numa caixa ao entrar; "Entendi" marca como vista.
 *
 * A lista fica no repositório (servidor/novidades-sistema-lista.js). Quem já viu o quê fica na coleção novidadesVistas,
 * que só o servidor grava e nunca vai para a tela (vista.js): um documento por pessoa, { ate: maior id visto, em }.
 *  - Na nuvem: um por login (id = usuário). Login sem registro ainda conta como visto tudo o que é de antes do dia em que
 *    a conta foi criada (quem ganha acesso hoje não recebe a história inteira).
 *  - No computador do servidor (sem login): um registro só para o escritório (id = COMPUTADOR).
 *  - No celular do marceneiro (entra pela chave, sem login): o servidor manda a lista do celular e o próprio aparelho
 *    guarda o que já viu (a tela cuida disso).
 * Para quem: 'todos', 'escritorio' (quem usa o escritório, administradores inclusive), 'admin' (só administradores) ou
 * 'campo' (só o celular do marceneiro).
 * modulo (opcional): nome de um módulo vendido à parte (modulos.js, ex.: 'atendente'). A novidade só aparece onde o
 * módulo está ligado. Ligado depois, as novidades dele mais antigas que o "Entendi" da pessoa não voltam.
 */
const PARA = new Set(['todos', 'escritorio', 'admin', 'campo']);
const MAX_TITULO = 60, MAX_TEXTO = 280;
const COMPUTADOR = '_computador';
const COL = 'novidadesVistas';

// dia (AAAA-MM-DD) no horário de Brasília: as datas da lista são dias de Brasília e criadoEm vem em UTC
const fmtDia = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const diaBrasilia = (d) => fmtDia.format(d);

// confere a lista: um erro aqui para o servidor na largada (melhor do que mostrar caixa errada)
function conferir(lista) {
  if (!Array.isArray(lista)) throw new Error('novidades do sistema: a lista precisa ser um array');
  let ant = 0, dataAnt = '';
  for (const x of lista) {
    const onde = 'novidade ' + (x && x.id);
    if (!x || !Number.isInteger(x.id) || x.id <= ant) throw new Error(onde + ': o id precisa ser um número inteiro maior que o anterior');
    ant = x.id;
    // a data precisa existir no calendário (2026-11-31 não passa)
    const d = /^\d{4}-\d{2}-\d{2}$/.test(x.data || '') ? new Date(x.data + 'T12:00:00Z') : null;
    if (!d || isNaN(d) || d.toISOString().slice(0, 10) !== x.data) throw new Error(onde + ': data no formato AAAA-MM-DD, num dia que existe');
    // datas nunca andam para trás: quem ganha acesso num dia só deixa de ver o que é de antes, e isso depende da ordem
    if (x.data < dataAnt) throw new Error(onde + ': a data não pode ser anterior à da novidade de cima (' + dataAnt + ')');
    dataAnt = x.data;
    if (!PARA.has(x.para)) throw new Error(onde + ': "para" precisa ser todos, escritorio, admin ou campo');
    if (!x.titulo || String(x.titulo).length > MAX_TITULO) throw new Error(onde + ': título vazio ou com mais de ' + MAX_TITULO + ' letras');
    if (!x.texto || String(x.texto).length > MAX_TEXTO) throw new Error(onde + ': texto vazio ou com mais de ' + MAX_TEXTO + ' letras');
    if (x.modulo !== undefined && !/^[a-z]+$/.test(String(x.modulo))) throw new Error(onde + ': "modulo" é o nome de um módulo (letras minúsculas)');
  }
  return lista;
}

// opcoes: { lista, cols: () => db.cols, modulo?: (nome) => bool }
function criar(opcoes) {
  const lista = conferir(opcoes.lista);
  const vistas = () => (opcoes.cols()[COL] || {});
  const ultimo = lista.length ? lista[lista.length - 1].id : 0;
  // papel: 'admin', 'escritorio' ou 'campo'
  const temModulo = (x) => !x.modulo || !!(opcoes.modulo && opcoes.modulo(x.modulo));
  const doPapel = (papel) => lista.filter((x) => temModulo(x) && (x.para === 'todos' || x.para === papel || (x.para === 'escritorio' && papel === 'admin')));
  const publico = (x) => ({ id: x.id, data: x.data, titulo: x.titulo, texto: x.texto });

  // até qual id esta pessoa já viu
  function visto(quem, papel, criadoEm) {
    const v = vistas()[quem];
    const t = Date.parse(criadoEm || '');
    // registro de uma conta apagada e criada de novo com o mesmo nome (gravado antes da criação) não vale
    if (v && Number.isInteger(v.ate) && !(t > Date.parse(v.em || ''))) return v.ate;
    if (isNaN(t)) return 0;
    const dia = diaBrasilia(new Date(t));
    return Math.max(0, ...doPapel(papel).filter((x) => x.data < dia).map((x) => x.id));
  }
  // o que mostrar na caixa (mais nova primeiro). Celular: a lista inteira do celular (o aparelho filtra o que já viu).
  function paraQuem(quem, papel, criadoEm) {
    const ate = papel === 'campo' ? 0 : visto(quem, papel, criadoEm);
    return doPapel(papel).filter((x) => x.id > ate).reverse().map(publico);
  }
  // "Entendi": grava até o id `ate` (nunca volta para trás, nunca passa do último). Aproveita para tirar o registro de
  // quem já não tem conta (existe(usuario) === false). Devolve as operações para gravar ([] = nada mudou).
  function opsVistas(quem, ate, existe) {
    const n = Math.min(ultimo, Math.max(0, Math.floor(Number(ate) || 0)));
    const atual = vistas();
    const ops = [];
    for (const u of Object.keys(atual)) if (u !== quem && u !== COMPUTADOR && existe && !existe(u)) ops.push({ op: 'delete', coll: COL, id: u });
    const antes = atual[quem] && Number.isInteger(atual[quem].ate) ? atual[quem].ate : -1;
    if (n > antes) ops.push({ op: 'set', coll: COL, id: quem, data: { ate: n, em: new Date().toISOString() } });
    return ops;
  }
  return { paraQuem, opsVistas, visto };
}

module.exports = { criar, conferir, diaBrasilia, MAX_TITULO, MAX_TEXTO, COMPUTADOR, COL, PARA };
