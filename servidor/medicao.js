'use strict';
/*
 * Ficha de medição de um cômodo (servidor/medicao.js): regras de gravação, contas e avisos, sem disco, rede,
 * relógio nem sorteio (data, autor, aparelho e tolerância entram por parâmetro).
 *   gravar               monta o que uma gravação muda (criar, editar item, apagar, excluir, conflito entre celulares).
 *                        Não grava nada: quem grava é o server.js, por `aplicar`.
 *   contasDaMedicao      paredes, pé-direito, esquadro (duas diagonais), trechos e avisos. Entre os marcadores fica o
 *                        trecho copiável: a tela leva uma cópia (web/partes/medicao-contas.js), então ele não usa nada de fora.
 *   conferir, desfazer   o selo "conferida" e a volta para "não conferida".
 *   conflitosDaMedicao, seloDaMedicao, fotosDaMedicao   leitura para a tela e o relatório.
 * Conflito é por campo: cada campo guarda em `origem` quem gravou o valor atual dele, e em `antes` os valores que
 * outro celular sobrescreveu. Medidas em milímetros inteiros. Uso dos testes: node tools/teste-medicao.js
 */

// Limites de recusa do servidor (a tela para antes, em LIMITES; o servidor só recusa acima do dobro).
const RECUSA = { itens: 400, fotos: 80, total: 1000, comodos: 40 };

// campos de texto que, mudando sozinhos, não contam como medida (não voltam a ficha para não conferida)
const TEXTO_NAO_MEDIDA = ['obs', 'onde', 'desc'];
// campos sem origem (quem gravou) e sem conflito entre celulares
const SEM_ORIGEM = ['t', 'rot', 'de', 'ate'];
const MAX_ANTES_CAMPO = 5;
const MAX_RESSALVAS = 500;

const CAMPOS_DOC = ['projetoId', 'nome', 'ordem', 'paredes', 'forma', 'acabamento', 'excluido', 'excluidoEm',
  'excluidoPor', 'chegouDepois', 'criadoEm', 'criadoPor', 'estado', 'conferencia', 'historico', 'v'];
const CAMPOS_ITEM = {
  parede: ['rot', 'comp', 'compBaixo', 'compAlto', 'obs'],
  diagonal: ['de', 'ate', 'comp'],
  altura: ['comp', 'onde'],
  vao: ['tipo', 'parede', 'abre', 'dist', 'largura', 'altura', 'peitoril', 'resto', 'guarnicao'],
  // 'cano' (F4) não sai daqui: um servidor sem ele ignora o campo e o apaga na próxima gravação do ponto (docs/MEDICAO.md)
  ponto: ['tipo', 'parede', 'obs', 'dist', 'altura', 'cano'],
  obstaculo: ['desc', 'parede', 'dist', 'largura', 'alturaPiso', 'altura', 'sai'],
  foto: ['foto', 'legenda', 'parede'],
  nota: ['texto'],
};
const ZERO_OK = new Set(['dist', 'peitoril', 'resto', 'guarnicao', 'alturaPiso']);
const TEXTOS = { legenda: 200, onde: 200, obs: 200, desc: 200, texto: 1000 };
const ENUM_TIPO = {
  vao: ['porta', 'janela', 'vao'],
  // registro_agua e registro_gas não saem daqui, nem se a tela for desfeita (docs/MEDICAO.md)
  ponto: ['agua_fria', 'agua_quente', 'registro_agua', 'esgoto', 'tomada', 'interruptor', 'gas', 'registro_gas', 'ar_condicionado', 'luz', 'outro'],
};
const ABRE = ['esquerda', 'direita', 'correr', 'outro'];
const RE_ITEM = /^i_[a-z0-9]{8}$/;
const RE_PAREDE = /^i_parede_([a-h])$/;
const RE_DIAG = /^i_diagonal_([1-8])_([1-8])$/;
const RE_FOTO = /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/;
const RE_APARELHO = /^[a-z0-9]{8,32}$/;
const REMOVER = Symbol('remover');

class ErroMedicao extends Error {
  constructor(status, codigo, mensagem, extra) {
    super(mensagem);
    this.name = 'ErroMedicao';
    this.status = status;
    this.codigo = codigo;
    this.extra = extra || {};
  }
}
const recusa = (codigo, mensagem, extra) => new ErroMedicao(422, codigo, mensagem, extra);

// ---------------- auxiliares ----------------
const ehItem = (k) => k.startsWith('i_');
const ausente = (v) => v === undefined || v === null;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const cortar = (s, max) => Array.from(s).slice(0, max).join('');
const clona = (x) => JSON.parse(JSON.stringify(x));
function igual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && igual(a[k], b[k]));
}
function definidos(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}
function medidoEmValido(v) {
  if (typeof v !== 'string' || Array.from(v).length > 40) return null;
  const ms = Date.parse(v);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
function nomeDoComodo(v) {
  if (typeof v !== 'string') throw recusa('nome', 'O nome do cômodo precisa ser texto.');
  return cortar(v.trim(), 60) || 'Cômodo';
}
function nomeCombina(nome, tipo) {
  if (tipo === 'parede') return RE_PAREDE.test(nome);
  if (tipo === 'diagonal') {
    const m = RE_DIAG.exec(nome);
    return !!m && Number(m[1]) < Number(m[2]);
  }
  return RE_ITEM.test(nome);
}
function historicoDe(doc) {
  return Array.isArray(doc.historico) ? doc.historico : [];
}
function motivoDe(lista) {
  return cortar([...new Set(lista)].join(', '), 200);
}
function copiaDoc(atual) {
  const out = {};
  for (const k of Object.keys(atual)) {
    if (atual[k] === undefined) continue;
    if (CAMPOS_DOC.includes(k) || ehItem(k)) out[k] = clona(atual[k]);
  }
  return out;
}
// conteúdo de um item: tipo, apagado e campos do tipo (sem rev, em, por, medidoEm, origem e antes)
function conteudoDe(item) {
  const out = {};
  const campos = ['t', 'apagado', ...CAMPOS_ITEM[item.t]];
  for (const k of campos) if (Object.hasOwn(item, k)) out[k] = item[k];
  return out;
}
// item que o módulo entende: objeto com tipo conhecido. O resto é tratado como se não existisse.
function ehItemValido(x) {
  return isObj(x) && TIPOS.includes(x.t);
}
function contagem(doc) {
  let total = 0, ativos = 0, fotos = 0;
  for (const k of Object.keys(doc)) {
    if (!ehItem(k) || !ehItemValido(doc[k])) continue;
    total++;
    if (doc[k].apagado) continue;
    ativos++;
    if (doc[k].t === 'foto') fotos++;
  }
  return { total, ativos, fotos };
}
// revisão de um item (ou de uma linha de antes): o que não é inteiro não nulo vale 0
function revDe(x) {
  return x && Number.isInteger(x.rev) && x.rev >= 0 ? x.rev : 0;
}
// quem gravou o valor atual do campo. Sem origem gravada (dado importado), vale o próprio item, de outro aparelho.
function origemDoCampo(item, campo) {
  const o = isObj(item.origem) && Object.hasOwn(item.origem, campo) ? item.origem[campo] : null;
  if (isObj(o)) {
    return { rev: revDe(o), aparelho: typeof o.aparelho === 'string' ? o.aparelho : '', em: o.em, por: o.por, medidoEm: o.medidoEm };
  }
  return { rev: revDe(item), aparelho: '', em: item.em, por: item.por, medidoEm: item.medidoEm };
}
// a gravação chega de outro celular (ou sem celular) e o campo mudou depois da revisão que ela viu
function atrasadoNoCampo(item, campo, revVista, aparelho) {
  const o = origemDoCampo(item, campo);
  return o.rev > revVista && (aparelho === '' || o.aparelho !== aparelho);
}
// o item tem medida que quem grava não viu: algum campo de conteúdo mudou por outro celular depois da revisão vista,
// ou alguma linha de antes (que não é apagado) é mais nova que ela
function itemNaoVisto(item, revVista, aparelho) {
  const campos = Object.keys(conteudoDe(item)).filter((k) => !SEM_ORIGEM.includes(k) && k !== 'apagado');
  if (campos.some((k) => atrasadoNoCampo(item, k, revVista, aparelho))) return true;
  return antesDoItem(item).some((l) => l.campo !== 'apagado' && revDe(l) > revVista);
}
function escrita(rev, aparelho, agora, por, medidoEm) {
  return definidos({ rev, aparelho, em: agora, por, medidoEm: medidoEm || undefined });
}
function linhaDe(campo, valor, rev, o) {
  return definidos({ campo, valor, rev, em: o.em, por: o.por, medidoEm: o.medidoEm || undefined });
}
function temConteudo(d, tipo) {
  return CAMPOS_ITEM[tipo].some((c) => c !== 'rot' && c !== 'de' && c !== 'ate' && c !== 'tipo' && !ausente(d[c]));
}
// no máximo 5 linhas por campo; as que ficam são as últimas, na ordem em que entraram
function limitaPorCampo(lista) {
  const n = new Map();
  const out = [];
  for (let i = lista.length - 1; i >= 0; i--) {
    const campo = lista[i].campo;
    const q = (n.get(campo) || 0) + 1;
    n.set(campo, q);
    if (q <= MAX_ANTES_CAMPO) out.unshift(lista[i]);
  }
  return out;
}
function recebidasRessalvas(lista) {
  if (ausente(lista)) return [];
  if (!Array.isArray(lista)) throw recusa('ressalva', 'As ressalvas vieram em formato errado.');
  if (lista.length > MAX_RESSALVAS) throw recusa('ressalva', 'Ressalvas demais: no máximo 500 por pedido.');
  return lista.map((r) => {
    if (!isObj(r) || typeof r.conta !== 'string' || typeof r.texto !== 'string') {
      throw recusa('ressalva', 'Uma ressalva veio em formato errado.');
    }
    return { conta: r.conta.trim(), texto: cortar(r.texto.trim(), 500) };
  });
}

// ---------------- valor de cada campo do item ----------------
// devolve o valor a gravar, REMOVER (campo some) ou recusa (422) dizendo o campo, nunca o conteúdo
function valorDoCampo(tipo, campo, v, nome) {
  if (campo === 'apagado') {
    if (v === true) return true;
    if (v === false || v === null) return REMOVER;
    throw recusa('apagado', 'O campo apagado aceita só true, false ou nulo.');
  }
  if (campo === 'foto') {
    if (typeof v !== 'string' || !RE_FOTO.test(v)) throw recusa('foto', 'Foto com nome inválido.');
    return v;
  }
  if (campo === 'rot') {
    const letra = RE_PAREDE.exec(nome)[1].toUpperCase();
    if (v === null || v === letra) return letra;
    throw recusa('item_nome', 'A letra da parede não bate com o nome do item.');
  }
  if (MEDIDAS.has(campo)) {
    if (v === null) return REMOVER;
    const zero = ZERO_OK.has(campo) || (tipo === 'ponto' && campo === 'altura');
    if (!Number.isInteger(v) || v < (zero ? 0 : 1) || v > 100000) {
      throw recusa('medida', `Medida "${campo}" precisa ser um número inteiro de 1 a 100000${zero ? ' (ou 0)' : ''}.`);
    }
    return v;
  }
  if (Object.hasOwn(TEXTOS, campo)) {
    if (v === null) return REMOVER;
    if (typeof v !== 'string') throw recusa('texto', `O campo "${campo}" precisa ser texto.`);
    const t = cortar(v.trim(), TEXTOS[campo]);
    return t === '' ? REMOVER : t;
  }
  if (campo === 'cano') {
    const c = leCano(v);
    if (c === null) throw recusa('cano', 'A tubulação veio em formato errado.');
    if (c.texto === '') return REMOVER;
    return c.texto;
  }
  if (campo === 'tipo') {
    if (!Object.hasOwn(ENUM_TIPO, tipo) || !ENUM_TIPO[tipo].includes(v)) throw recusa('tipo', 'Tipo em formato errado.');
    return v;
  }
  if (campo === 'abre') {
    if (v === null || v === '') return REMOVER;
    if (!ABRE.includes(v)) throw recusa('abre', 'O campo abre veio em formato errado.');
    return v;
  }
  if (campo === 'parede') {
    if (v === null || v === '') return REMOVER;
    if (typeof v !== 'string' || !/^[A-H]$/.test(v)) throw recusa('parede', 'A parede precisa ser uma letra de A a H.');
    return v;
  }
  throw recusa('campo', 'Campo desconhecido.');
}

// ---------------- trecho copiável: as contas ----------------
/*@@MEDICAO-INICIO@@*/
const LIMITES = { itens: 200, fotos: 40, comodos: 20 };
// listas do módulo inteiro (ficam aqui porque o trecho copiável precisa delas)
const TIPOS = ['parede', 'diagonal', 'altura', 'vao', 'ponto', 'obstaculo', 'foto', 'nota'];
const MEDIDA_TIPOS = new Set(['parede', 'diagonal', 'altura', 'vao', 'ponto', 'obstaculo']);
const MEDIDAS = new Set(['comp', 'compBaixo', 'compAlto', 'dist', 'largura', 'altura', 'peitoril', 'resto',
  'guarnicao', 'alturaPiso', 'sai']);
function arred1(v) { return Math.round(v * 10) / 10; }
function itensVivos(doc) {
  const out = {};
  for (const k of Object.keys(doc)) {
    const it = doc[k];
    if (k.startsWith('i_') && it && typeof it === 'object' && !Array.isArray(it) && TIPOS.includes(it.t) && !it.apagado) {
      out[k] = it;
    }
  }
  return out;
}
// linhas de antes que o módulo entende (com campo em texto)
function antesDoItem(it) {
  if (!it || !Array.isArray(it.antes)) return [];
  return it.antes.filter((l) => l && typeof l === 'object' && !Array.isArray(l) && typeof l.campo === 'string');
}
// valor atual de um campo do item (null se está limpo)
function valorDoItem(it, campo) {
  const v = Object.prototype.hasOwnProperty.call(it, campo) ? it[campo] : null;
  return v === undefined ? null : v;
}
// linhas de antes que ainda diferem do valor atual do campo. Linha igual ao atual não é conflito (fica guardada).
function antesQueConflitam(it) {
  return antesDoItem(it).filter((l) => l.valor !== valorDoItem(it, l.campo));
}
function rotuloItem(nome, it) {
  const t = it.t;
  if (t === 'parede') return 'Parede ' + nome.slice(-1).toUpperCase();
  if (t === 'diagonal') return 'Diagonal ' + nome.slice(-3).replace('_', '-');
  if (t === 'altura') return 'Altura';
  if (t === 'vao') return 'Vão';
  if (t === 'ponto') return 'Ponto';
  if (t === 'obstaculo') return 'Obstáculo';
  if (t === 'foto') return 'Foto';
  if (t === 'nota') return 'Nota';
  return 'Item';
}
// comprimento × |cos(ângulo)|: quanto a parede se afasta do esquadro no canto
function desvioNoCanto(graus, comprimento) {
  return comprimento * Math.abs(Math.cos(graus * Math.PI / 180));
}
// ângulo (radianos) entre os lados a e b, sendo `oposto` o lado do outro lado do triângulo
function anguloEntre(a, b, oposto) {
  const x = (a * a + b * b - oposto * oposto) / (2 * a * b);
  return Math.acos(Math.max(-1, Math.min(1, x)));
}
function trianguloPossivel(a, b, c) {
  return a + b > c && a + c > b && b + c > a;
}
// com a diagonal 1-3: dois triângulos (A,B,d13) e (C,D,d13). Devolve os cantos (rad) e a d24 esperada
function cantosPorD13(A, B, C, D, d13) {
  if (!trianguloPossivel(A, B, d13) || !trianguloPossivel(C, D, d13)) return null;
  const t1_1 = anguloEntre(A, d13, B), t1_2 = anguloEntre(A, B, d13), t1_3 = anguloEntre(B, d13, A);
  const t2_1 = anguloEntre(D, d13, C), t2_3 = anguloEntre(C, d13, D), t2_4 = anguloEntre(C, D, d13);
  const c1 = t1_1 + t2_1, c2 = t1_2, c3 = t1_3 + t2_3, c4 = t2_4;
  const d24 = Math.sqrt(Math.max(0, A * A + D * D - 2 * A * D * Math.cos(c1)));
  return { c: [c1, c2, c3, c4], d24 };
}
// com a diagonal 2-4: dois triângulos (A,D,d24) e (B,C,d24). Devolve os cantos (rad) e a d13 esperada
function cantosPorD24(A, B, C, D, d24) {
  if (!trianguloPossivel(A, D, d24) || !trianguloPossivel(B, C, d24)) return null;
  const t1_1 = anguloEntre(A, D, d24), t1_2 = anguloEntre(A, d24, D), t1_4 = anguloEntre(D, d24, A);
  const t2_2 = anguloEntre(B, d24, C), t2_3 = anguloEntre(B, C, d24), t2_4 = anguloEntre(C, d24, B);
  const c1 = t1_1, c2 = t1_2 + t2_2, c3 = t2_3, c4 = t1_4 + t2_4;
  const d13 = Math.sqrt(Math.max(0, A * A + B * B - 2 * A * B * Math.cos(c2)));
  return { c: [c1, c2, c3, c4], d13 };
}
function contasDaMedicao(doc, tolerancia) {
  const tol = Number.isInteger(tolerancia) && tolerancia >= 1 && tolerancia <= 30 ? tolerancia : 5;
  const vivos = itensVivos(doc);
  const chaves = Object.keys(vivos);
  const avisos = [];
  const aviso = (conta, exigeRessalva, texto) => avisos.push({ conta, exigeRessalva, texto });

  const paredes = [];
  const comp = {};
  for (const L of 'ABCDEFGH') {
    const it = vivos['i_parede_' + L.toLowerCase()];
    if (!it) continue;
    if (typeof it.comp === 'number') comp[L] = it.comp;
    const medidas = [it.comp, it.compBaixo, it.compAlto].filter((v) => typeof v === 'number');
    if (!medidas.length) continue;
    paredes.push({
      rot: L,
      comp: typeof it.comp === 'number' ? it.comp : null,
      vaoMinimo: Math.min(...medidas),
      diferenca: Math.max(...medidas) - Math.min(...medidas),
    });
  }
  const alturas = chaves.filter((k) => vivos[k].t === 'altura' && typeof vivos[k].comp === 'number')
    .map((k) => vivos[k].comp);
  const alturaMinima = alturas.length ? Math.min(...alturas) : null;

  let esquadro = null;
  const d13 = vivos.i_diagonal_1_3 && typeof vivos.i_diagonal_1_3.comp === 'number' ? vivos.i_diagonal_1_3.comp : null;
  const d24 = vivos.i_diagonal_2_4 && typeof vivos.i_diagonal_2_4.comp === 'number' ? vivos.i_diagonal_2_4.comp : null;
  if (doc.forma === 'quatro' && doc.paredes === 'ficha' && ['A', 'B', 'C', 'D'].every((L) => comp[L] !== undefined)) {
    const { A, B, C, D } = comp;
    if (d13 === null && d24 === null) {
      aviso('esquadro', false, 'Esquadro não medido.');
    } else {
      const base = d13 !== null ? cantosPorD13(A, B, C, D, d13) : cantosPorD24(A, B, C, D, d24);
      if (!base) {
        aviso('diagonal', true, 'As diagonais não formam triângulos possíveis com as paredes. Confira as medidas.');
      } else {
        const medido = d13 !== null && d24 !== null;
        const cantos = base.c.map((r) => r * 180 / Math.PI);
        const letras = ['D', 'B', 'B', 'D'];
        const desvios = [0, 1, 2, 3].map((i) => ({
          canto: i + 1,
          parede: letras[i],
          comprimento: comp[letras[i]],
          mm: desvioNoCanto(cantos[i], comp[letras[i]]),
        }));
        esquadro = {
          diagonais: { d13: d13 !== null ? d13 : base.d13, d24: d24 !== null ? d24 : base.d24 },
          diferenca: medido ? Math.abs(d13 - d24) : null,
          calculada: medido ? null : (d13 !== null ? 'd24' : 'd13'),
          cantos,
          desvios,
          prova: null,
        };
        if (medido) {
          esquadro.prova = { esperada: base.d24, medida: d24, diferenca: arred1(Math.abs(base.d24 - d24)) };
          if (esquadro.prova.diferenca > tol) {
            aviso('diagonal', true, `Pelas paredes e pela diagonal 1-3, a diagonal 2-4 deveria medir ${Math.round(base.d24)} e foi anotada ${d24}. Confira as medidas.`);
          }
        } else {
          aviso('esquadro', false, 'Só uma diagonal medida: sem prova das medidas.');
        }
        // um aviso só: o maior desvio de canto passou da tolerância, ou as duas diagonais se afastam mais que ela
        const maior = desvios.reduce((m, x) => (x.mm > m.mm ? x : m));
        const difAcima = medido && arred1(Math.abs(d13 - d24)) > tol;
        if (arred1(maior.mm) > tol || difAcima) {
          let texto = `Cômodo fora de esquadro: o maior desvio é de ${Math.round(maior.mm)} mm, no canto ${maior.canto} (parede ${maior.parede}).`;
          if (medido) texto += ` As diagonais medem ${d13} e ${d24}: diferença de ${Math.abs(d13 - d24)} mm.`;
          aviso('fora_esquadro', false, texto);
        }
      }
    }
  }

  if (doc.paredes === 'ficha') {
    for (const k of chaves) {
      const it = vivos[k];
      if (it.t !== 'vao' || typeof it.parede !== 'string') continue;
      const L = it.parede;
      const parede = vivos['i_parede_' + L.toLowerCase()];
      if (!parede || typeof parede.comp !== 'number' || typeof it.dist !== 'number' || typeof it.largura !== 'number') continue;
      const temResto = typeof it.resto === 'number';
      const soma = temResto ? it.dist + it.largura + it.resto : it.dist + it.largura;
      const nao = temResto ? Math.abs(soma - parede.comp) > tol : soma > parede.comp + tol;
      if (nao) aviso('trechos:' + k, true, `A soma dos trechos da parede ${L} dá ${soma} e a parede mede ${parede.comp}. Confira.`);
    }
  }

  const ac = doc.acabamento || {};
  if (ac.paredes !== 'acabadas') aviso('paredes_acabadas', true, 'As paredes não estão acabadas: a medida serve para orçar, não para cortar.');
  if (ac.piso !== 'acabado') aviso('piso_acabado', false, 'O piso não está acabado: confira a altura depois do acabamento.');

  for (const k of chaves) {
    const it = vivos[k];
    if (it.t === 'parede' && doc.paredes === 'croqui') continue;
    if (it.t === 'diagonal' && (doc.paredes === 'croqui' || doc.forma !== 'quatro')) continue;
    const linhas = antesQueConflitam(it);
    if (!linhas.length) continue;
    const medida = MEDIDA_TIPOS.has(it.t)
      && linhas.some((l) => MEDIDAS.has(l.campo) || l.campo === 'parede' || l.campo === 'tipo' || l.campo === 'apagado' || l.campo === 'cano');
    aviso('conflito:' + k, medida, `${rotuloItem(k, it)} tem valores diferentes de dois celulares. Escolha qual vale.`);
  }

  const fotos = chaves.filter((k) => vivos[k].t === 'foto').length;
  if (chaves.length > LIMITES.itens || fotos > LIMITES.fotos) {
    aviso('limite', false, 'A ficha passou do ponto em que a tela para (200 itens ou 40 fotos). Divida o cômodo.');
  }
  return { paredes, alturaMinima, esquadro, avisos };
}

// ---------------- a parede de frente: o desenho da parede vista de frente (contrato f1a) ----------------
const SIGLA_ALTURA = 14;   // altura da caixa da sigla, em unidades do desenho
const SIMBOLO_PONTO = 14;  // o símbolo do ponto é um quadrado deste lado
const SIGLAS_PONTO = { agua_fria: 'AF', agua_quente: 'AQ', registro_agua: 'RA', esgoto: 'ESG', tomada: 'T', interruptor: 'S', gas: 'GAS', registro_gas: 'RG', ar_condicionado: 'AC', luz: 'L', outro: 'O' };
const SIGLAS_VAO = { porta: 'P', janela: 'J', vao: 'V' };
const CANTOS_DA_PAREDE = {
  A: { esq: { canto: 1, parede: 'D' }, dir: { canto: 2, parede: 'B' } },
  B: { esq: { canto: 2, parede: 'A' }, dir: { canto: 3, parede: 'C' } },
  C: { esq: { canto: 3, parede: 'B' }, dir: { canto: 4, parede: 'D' } },
  D: { esq: { canto: 4, parede: 'C' }, dir: { canto: 1, parede: 'A' } },
};
const ehNumero = (v) => typeof v === 'number' && Number.isFinite(v);
const temChavePropria = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const ehPosicionavel = (it) => it.t === 'vao' || it.t === 'ponto' || it.t === 'obstaculo';
const ordemDaFrente = (a, b) => (a.x - b.x) || (a.y - b.y) || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));

// sigla do item (AF, T, P, J, V, OB...); '?' para tipo que não conhece
function siglaDoItem(it) {
  if (!it || typeof it !== 'object') return '?';
  if (it.t === 'obstaculo') return 'OB';
  if (it.t === 'vao') {
    if (it.tipo === undefined || it.tipo === null || it.tipo === '') return 'V';
    return temChavePropria(SIGLAS_VAO, it.tipo) ? SIGLAS_VAO[it.tipo] : '?';
  }
  if (it.t === 'ponto') return temChavePropria(SIGLAS_PONTO, it.tipo) ? SIGLAS_PONTO[it.tipo] : '?';
  return '?';
}

// letras de parede: as oferecidas mais as que os vãos, pontos e obstáculos vivos usam (A a H, sem repetir)
function letrasDeFrente(doc, oferecidas) {
  const letras = new Set();
  const valida = (l) => typeof l === 'string' && /^[A-H]$/.test(l);
  for (const l of Array.isArray(oferecidas) ? oferecidas : []) if (valida(l)) letras.add(l);
  for (const it of Object.values(itensVivos(doc))) if (ehPosicionavel(it) && valida(it.parede)) letras.add(it.parede);
  return [...letras].sort();
}

// os dois cantos de uma parede (só no quadrilátero, paredes A a D)
function cantosDaParede(doc, letra) {
  if (!doc || doc.forma !== 'quatro' || !temChavePropria(CANTOS_DA_PAREDE, letra)) return null;
  const c = CANTOS_DA_PAREDE[letra];
  return { esq: Object.assign({}, c.esq), dir: Object.assign({}, c.dir) };
}

// quanto sobra até o canto direito (mm); passa quando a distância é maior que a parede
function doCantoDireito(dist, largura) {
  if (!ehNumero(dist) || !ehNumero(largura)) return null;
  if (dist > largura) return { mm: null, passa: true };
  return { mm: largura - dist, passa: false };
}

// posição de um vão, ponto ou obstáculo na parede (mm); null quando não há medida para desenhar (semMedida)
function posicaoDoItem(it, w, h) {
  if (it.t === 'ponto') {
    const temD = ehNumero(it.dist), temA = ehNumero(it.altura);
    if (temD && temA) return { forma: 'ponto', x1: it.dist, x2: it.dist, y1: it.altura, y2: it.altura, falta: '', bordas: null };
    if (temD) return { forma: 'linhaV', x1: it.dist, x2: it.dist, y1: 0, y2: h, falta: 'altura', bordas: null };
    if (temA) return { forma: 'linhaH', x1: 0, x2: w, y1: it.altura, y2: it.altura, falta: 'distância', bordas: null };
    return null;
  }
  if (!ehNumero(it.dist)) return null;
  if (!ehNumero(it.largura)) return { forma: 'linhaV', x1: it.dist, x2: it.dist, y1: 0, y2: h, falta: 'largura', bordas: null };
  const x1 = it.dist, x2 = it.dist + it.largura;
  const cheia = { esq: true, dir: true, base: true, topo: true };
  const semTopo = { esq: true, dir: true, base: true, topo: false };
  const semNada = { esq: false, dir: false, base: false, topo: false };
  if (it.t === 'vao' && it.tipo === 'porta') {
    const base = ehNumero(it.peitoril) ? it.peitoril : 0;
    if (ehNumero(it.altura)) return { forma: 'ret', x1, x2, y1: base, y2: base + it.altura, falta: '', bordas: cheia };
    return { forma: 'ret', x1, x2, y1: base, y2: h, falta: 'altura', bordas: semTopo };
  }
  // janela, vão livre, vão sem tipo e obstáculo: o de baixo é o peitoril (ou a altura do piso, no obstáculo)
  const ehObs = it.t === 'obstaculo';
  const fundo = ehObs ? it.alturaPiso : it.peitoril;
  if (!ehNumero(fundo)) return { forma: 'ret', x1, x2, y1: 0, y2: h, falta: ehObs ? 'altura do piso' : 'peitoril', bordas: semNada };
  if (!ehNumero(it.altura)) return { forma: 'ret', x1, x2, y1: fundo, y2: h, falta: 'altura', bordas: semTopo };
  return { forma: 'ret', x1, x2, y1: fundo, y2: fundo + it.altura, falta: '', bordas: cheia };
}

// a parede (mm): largura, altura, desenho da moldura e os itens com a sua forma; semMedida são os que não entram
function paredeDeFrente(doc, letra) {
  const vivos = itensVivos(doc);
  const chaves = Object.keys(vivos);
  const parede = vivos['i_parede_' + String(letra).toLowerCase()];
  let largura = null;
  if (doc.paredes !== 'croqui' && parede) {
    if (ehNumero(parede.comp)) largura = parede.comp;
    else if (ehNumero(parede.compBaixo)) largura = parede.compBaixo;
    else if (ehNumero(parede.compAlto)) largura = parede.compAlto;
  }
  const alturas = chaves.filter((k) => vivos[k].t === 'altura' && ehNumero(vivos[k].comp)).map((k) => vivos[k].comp);
  const altura = alturas.length ? Math.min(...alturas) : null;
  const daParede = chaves.filter((k) => ehPosicionavel(vivos[k]) && vivos[k].parede === letra);
  let maiorX = 0, maiorY = 0;
  for (const k of daParede) {
    const it = vivos[k];
    if (ehNumero(it.dist)) {
      maiorX = Math.max(maiorX, it.dist);
      if (ehNumero(it.largura)) maiorX = Math.max(maiorX, it.dist + it.largura);
    }
    if (it.t === 'ponto' && ehNumero(it.altura)) maiorY = Math.max(maiorY, it.altura);
    if (it.t === 'vao') maiorY = Math.max(maiorY, (ehNumero(it.peitoril) ? it.peitoril : 0) + (ehNumero(it.altura) ? it.altura : 0));
    if (it.t === 'obstaculo') maiorY = Math.max(maiorY, (ehNumero(it.alturaPiso) ? it.alturaPiso : 0) + (ehNumero(it.altura) ? it.altura : 0));
    // a tubulação só cresce a moldura pelas curvas que caem na parede (estado 'ok')
    if (it.t === 'ponto') {
      for (const cm of tubulacaoDoPonto(it, { largura, altura, w: 0, h: 0 }).caminhos) {
        for (const cv of cm.curvas) {
          if (cv.estado !== 'ok') continue;
          if (cv.eixo === 'esquerda') maiorX = Math.max(maiorX, cv.mm);
          else maiorY = Math.max(maiorY, cv.mm);
        }
      }
    }
  }
  const w = largura !== null ? largura : Math.max(3000, maiorX + 300);
  const h = altura !== null ? altura : Math.max(2600, maiorY + 300);
  const itens = [];
  const semMedida = [];
  const canos = [];
  for (const k of daParede) {
    const it = vivos[k];
    const p = posicaoDoItem(it, w, h);
    if (!p) { semMedida.push(k); continue; }
    const passa = (largura !== null && (p.x1 > w || p.x2 > w)) || (altura !== null && (p.y1 > h || p.y2 > h));
    itens.push({
      id: k, t: it.t, tipo: typeof it.tipo === 'string' ? it.tipo : '', forma: p.forma,
      x1: Math.min(p.x1, w), x2: Math.min(p.x2, w), y1: Math.min(p.y1, h), y2: Math.min(p.y2, h),
      falta: p.falta, passa, bordas: p.bordas,
    });
  }
  for (const k of daParede) {
    const it = vivos[k];
    if (it.t !== 'ponto') continue;
    const tub = tubulacaoDoPonto(it, { largura, altura, w, h });
    if (tub.estado !== 'vazio') canos.push({ id: k, tipo: typeof it.tipo === 'string' ? it.tipo : '', estado: tub.estado, caminhos: tub.caminhos });
  }
  return { letra, largura, altura, w, h, itens, semMedida, canos };
}

// caixa centrada em (cx, cy)
function caixaDe(cx, cy, w, h) { return { l: cx - w / 2, t: cy - h / 2, r: cx + w / 2, b: cy + h / 2 }; }
// duas caixas se tocam quando estão a menos de 1 uma da outra nos dois eixos
function caixasSeTocam(p, q) {
  return Math.max(p.l - q.r, q.l - p.r) < 1 && Math.max(p.t - q.b, q.t - p.b) < 1;
}
// a caixa cabe inteira entre x 2 e 358 e entre y 2 e (altura do desenho - 2)
function caixaCabe(c, H) { return c.l >= 2 && c.r <= 358 && c.t >= 2 && c.b <= H - 2; }
function caixaLivre(c, ocupado, H) { return caixaCabe(c, H) && !ocupado.some((o) => caixasSeTocam(c, o)); }
// empurra o centro para a caixa de largura w caber entre 2 e 358
function empurra(cx, w) { return Math.min(Math.max(cx, 2 + w / 2), 358 - w / 2); }
// risco: da âncora até a borda da sigla mais perto (a de baixo se a sigla está acima)
function riscoDaSigla(ax, ay, cx, cy) {
  const borda = cy < ay ? cy + SIGLA_ALTURA / 2 : cy - SIGLA_ALTURA / 2;
  return { x1: ax, y1: ay, x2: cx, y2: borda };
}
function alocaSigla(l, cx, cy, comRisco, ocupado) {
  l.sigla.x = cx;
  l.sigla.y = cy;
  l.sigla.risco = comRisco ? riscoDaSigla(l.x, l.y, cx, cy) : null;
  ocupado.push(caixaDe(cx, cy, l.sigla.w, SIGLA_ALTURA));
}

// uma sigla sozinha: a primeira posição livre na ordem do contrato
function posicionaUm(l, ocupado, H) {
  const sw = l.sigla.w;
  const cx = empurra(l.x, sw);
  const tentativas = [
    [cx, l.y - 16, false], [cx, l.y + 16, false],
    [l.x + 9 + sw / 2, l.y, false], [l.x - 9 - sw / 2, l.y, false],
  ];
  for (let j = 0; j < 60; j++) {
    const cy = l.y - 31 - 15 * j;
    if (!caixaCabe(caixaDe(cx, cy, sw, SIGLA_ALTURA), H)) break;
    tentativas.push([cx, cy, true]);
  }
  for (let j = 0; j < 60; j++) {
    const cy = l.y + 31 + 15 * j;
    if (!caixaCabe(caixaDe(cx, cy, sw, SIGLA_ALTURA), H)) break;
    tentativas.push([cx, cy, true]);
  }
  for (const [x, y, comRisco] of tentativas) {
    if (caixaLivre(caixaDe(x, y, sw, SIGLA_ALTURA), ocupado, H)) { alocaSigla(l, x, y, comRisco, ocupado); return; }
  }
  // nenhuma livre: a de cima, empurrada para caber, sem risco
  alocaSigla(l, cx, Math.max(9, Math.min(l.y - 16, H - 9)), false, ocupado);
}

// siglas de um grupo (âncoras a menos de 24 umas das outras): fileiras, acima ou abaixo do grupo
function posicionaVarias(grupo, ocupado, H) {
  const ws = grupo.map((l) => l.sigla.w);
  const fileiras = [];
  let atual = [], larg = 0;
  grupo.forEach((l, i) => {
    const nova = atual.length ? larg + 4 + ws[i] : ws[i];
    if (atual.length && nova > 340) { fileiras.push(atual); atual = [i]; larg = ws[i]; }
    else { atual.push(i); larg = nova; }
  });
  fileiras.push(atual);
  const minY = Math.min(...grupo.map((l) => l.y));
  const maxY = Math.max(...grupo.map((l) => l.y));
  const mediaX = grupo.reduce((s, l) => s + l.x, 0) / grupo.length;
  // centro de cada sigla quando a fileira r fica na altura ys[r]
  const posicoes = (ys) => {
    const out = [];
    fileiras.forEach((idx, r) => {
      const W = idx.reduce((s, i) => s + ws[i], 0) + 4 * (idx.length - 1);
      let x = empurra(mediaX, W) - W / 2;
      for (const i of idx) { out[i] = { cx: x + ws[i] / 2, cy: ys[r] }; x += ws[i] + 4; }
    });
    return out;
  };
  const acima = (k) => fileiras.map((_, r) => minY - 24 - 15 * k - 16 * r);
  const abaixo = (k) => fileiras.map((_, r) => maxY + 24 + 15 * k + 16 * r);
  const livres = (ys) => {
    const pos = posicoes(ys);
    return pos.every((p, i) => caixaLivre(caixaDe(p.cx, p.cy, ws[i], SIGLA_ALTURA), ocupado, H)) ? pos : null;
  };
  let escolhido = null;
  for (let k = 0; !escolhido && k < 60; k++) {
    const ys = acima(k);
    if (Math.min(...ys) - SIGLA_ALTURA / 2 < 2) break;
    escolhido = livres(ys);
  }
  for (let k = 0; !escolhido && k < 60; k++) {
    const ys = abaixo(k);
    if (Math.max(...ys) + SIGLA_ALTURA / 2 > H - 2) break;
    escolhido = livres(ys);
  }
  if (!escolhido) escolhido = posicoes(acima(0).map((y) => Math.max(9, y)));
  escolhido.forEach((p, i) => alocaSigla(grupo[i], p.cx, p.cy, true, ocupado));
}

// sigla de retângulo (vão ou obstáculo): no centro, sem risco; se não couber, em cima ou embaixo
function posicionaRet(l, ocupado, H, mx) {
  const sw = l.sigla.w;
  const cx = empurra(l.x + l.w / 2, sw);
  // o mesmo centro, mas nunca mais à esquerda que a borda da parede: retângulo junto ao canto esquerdo
  const cx2 = empurra(Math.max(cx, mx + sw / 2), sw);
  const yc = l.y + l.h / 2;
  const deslocados = [];
  for (let j = 1; j < 60 && 15 * j <= l.h / 2; j++) deslocados.push(yc - 15 * j, yc + 15 * j);
  deslocados.push(l.y - 9, l.y + l.h + 9);
  const tentativas = [[cx, yc], [cx2, yc]];
  for (const cy of deslocados) tentativas.push([cx, cy]);
  for (const cy of deslocados) tentativas.push([cx2, cy]);
  for (const [x, y] of tentativas) {
    if (caixaLivre(caixaDe(x, y, sw, SIGLA_ALTURA), ocupado, H)) { alocaSigla(l, x, y, false, ocupado); return; }
  }
  alocaSigla(l, cx, yc, false, ocupado);
}

// o desenho da parede: posições em unidades do desenho (largura 360) e as siglas, sem uma por cima da outra
function desenhoDaFrente(frente, siglas) {
  const mapa = siglas || {};
  const escala = Math.min(316 / frente.w, 240 / frente.h);
  const mw = frente.w * escala, mh = frente.h * escala;
  const mx = 28 + (316 - mw) / 2, my = 46;
  const X = (mm) => mx + mm * escala;
  const Y = (mm) => my + mh - mm * escala;
  const H = my + mh + 26;
  const linhas = frente.itens.map((it) => {
    let x, y, w, h, x1, y1, x2, y2;
    if (it.forma === 'ponto') {
      x = X(it.x1); y = Y(it.y1); w = 0; h = 0;
      x1 = x; y1 = y; x2 = x; y2 = y;
    } else if (it.forma === 'ret') {
      const esq = X(it.x1), dir = X(it.x2), topo = Y(it.y2), fundo = Y(it.y1);
      w = Math.max(3, dir - esq); h = Math.max(3, fundo - topo);
      x = esq; y = topo;
      if (x + w > mx + mw) x = mx + mw - w;
      if (y + h > my + mh) y = my + mh - h;
      x1 = x; y1 = y; x2 = x + w; y2 = y + h;
    } else {
      x1 = X(it.x1); y1 = Y(it.y1); x2 = X(it.x2); y2 = Y(it.y2);
      x = (x1 + x2) / 2; y = (y1 + y2) / 2; w = 0; h = 0;
    }
    const textoBase = temChavePropria(mapa, it.id) && typeof mapa[it.id] === 'string' ? mapa[it.id] : siglaDoItem(it);
    let texto = textoBase;
    if (it.passa) texto += ' passa da parede?';
    else if (it.falta) texto += ' ' + it.falta + '?';
    return {
      id: it.id, t: it.t, tipo: it.tipo, forma: it.forma, falta: it.falta, passa: it.passa, bordas: it.bordas,
      x, y, w, h, x1, y1, x2, y2,
      sigla: { texto, x: 0, y: 0, w: texto.length * 6.4 + 6, h: SIGLA_ALTURA, risco: null },
    };
  });
  // o ocupado começa com o símbolo de cada ponto
  const ocupado = [];
  for (const l of linhas) if (l.forma === 'ponto') ocupado.push(caixaDe(l.x, l.y, SIMBOLO_PONTO, SIMBOLO_PONTO));
  // as duas cotas que a tela escreve (medida da parede) também ocupam lugar
  if (frente.largura !== null) {
    const texto = frente.largura + ' mm';
    ocupado.push(caixaDe(mx + mw / 2, my + mh + 16, texto.length * 6.4 + 6, SIGLA_ALTURA));
  }
  if (frente.altura !== null) {
    const texto = frente.altura + ' mm';
    ocupado.push(caixaDe(mx - 10, my + mh / 2, SIGLA_ALTURA, texto.length * 6.4 + 6));
  }
  // primeiro as siglas que não são retângulo, em grupos de âncoras a menos de 24
  const porAncora = linhas.filter((l) => l.forma !== 'ret').sort(ordemDaFrente);
  const visto = new Set();
  for (const a of porAncora) {
    if (visto.has(a.id)) continue;
    visto.add(a.id);
    const grupo = [a];
    for (let i = 0; i < grupo.length; i++) {
      for (const b of porAncora) {
        if (!visto.has(b.id) && Math.hypot(grupo[i].x - b.x, grupo[i].y - b.y) < 24) { visto.add(b.id); grupo.push(b); }
      }
    }
    grupo.sort(ordemDaFrente);
    if (grupo.length === 1) posicionaUm(grupo[0], ocupado, H);
    else posicionaVarias(grupo, ocupado, H);
  }
  // depois os retângulos, sem risco
  for (const l of linhas) if (l.forma === 'ret') posicionaRet(l, ocupado, H, mx);
  const r = arred1;
  // a tubulação: só os caminhos que cabem na parede (estado 'ok'), em unidades do desenho; sem nada escrito
  const canos = (frente.canos || []).filter((c) => c.estado === 'ok').map((c) => ({
    id: c.id, tipo: c.tipo,
    caminhos: c.caminhos.map((cm) => ({
      trechos: cm.trechos.map((t) => ({ x1: r(X(t.x1)), y1: r(Y(t.y1)), x2: r(X(t.x2)), y2: r(Y(t.y2)), estado: t.estado })),
    })),
  }));
  return {
    largura: 360,
    altura: r(H),
    escala,
    moldura: { x: r(mx), y: r(my), w: r(mw), h: r(mh) },
    canos,
    itens: linhas.map((l) => {
      const s = l.sigla;
      return {
        id: l.id, t: l.t, tipo: l.tipo, forma: l.forma, falta: l.falta, passa: l.passa,
        bordas: l.bordas ? Object.assign({}, l.bordas) : null,
        x: r(l.x), y: r(l.y), w: r(l.w), h: r(l.h),
        x1: r(l.x1), y1: r(l.y1), x2: r(l.x2), y2: r(l.y2),
        sigla: {
          texto: s.texto, x: r(s.x), y: r(s.y), w: r(s.w), h: r(s.h),
          risco: s.risco ? { x1: r(s.risco.x1), y1: r(s.risco.y1), x2: r(s.risco.x2), y2: r(s.risco.y2) } : null,
        },
      };
    }),
  };
}

// distância de um ponto do toque até o item do desenho
function distanciaAoItem(it, x, y) {
  if (it.forma === 'ret') {
    const esq = Math.min(it.x1, it.x2), dir = Math.max(it.x1, it.x2);
    const topo = Math.min(it.y1, it.y2), fundo = Math.max(it.y1, it.y2);
    return Math.hypot(Math.max(esq - x, 0, x - dir), Math.max(topo - y, 0, y - fundo));
  }
  if (it.forma === 'ponto') return Math.hypot(x - it.x, y - it.y);
  const dx = it.x2 - it.x1, dy = it.y2 - it.y1;
  const comp2 = dx * dx + dy * dy;
  const k = comp2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - it.x1) * dx + (y - it.y1) * dy) / comp2));
  return Math.hypot(x - (it.x1 + k * dx), y - (it.y1 + k * dy));
}

// ids dos itens perto do toque: primeiro os tocados na sigla, depois os que não são retângulo, por último os retângulos
function itensNoToque(desenho, x, y, raio) {
  const achados = [];
  for (const it of desenho.itens) {
    const s = it.sigla;
    const toca = x >= s.x - s.w / 2 && x <= s.x + s.w / 2 && y >= s.y - s.h / 2 && y <= s.y + s.h / 2;
    const d = distanciaAoItem(it, x, y);
    if (!toca && !(d <= raio)) continue;
    const turma = toca ? 0 : (it.forma === 'ret' ? 2 : 1);
    // dentro de um retângulo, o que está completo vem antes do que falta medida, e o menor antes do maior
    const falta = it.forma === 'ret' && it.falta ? 1 : 0;
    const area = it.forma === 'ret' ? it.w * it.h : 0;
    achados.push({ id: it.id, turma, d, falta, area });
  }
  achados.sort((a, b) => (a.turma - b.turma) || (a.d - b.d) || (a.falta - b.falta) || (a.area - b.area) || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
  return achados.map((a) => a.id);
}
// ---------------- tubulação (campo `cano` do ponto): caminho em trechos (plano, D13) ----------------
// forma gravada: caminhos unidos por "+", trechos por ">", trecho com medida "lado:mm", medida que falta "lado:?"; o último só o lado
const CANO_LADOS = ['cima', 'baixo', 'esquerda', 'direita'];
const CANO_TEXTO = 300;
const CANO_CURVAS = 4;
const CANO_MM_MAX = 100000;
const RE_TRECHO_CANO = /^(cima|baixo|esquerda|direita)(?::([1-9][0-9]{0,5}|\?))?$/;

// lê o texto do cano: { texto, caminhos } ou null se for inválido. Vazio, nulo ou só espaços: sem caminho.
// caminhos: listas de { lado, mm, falta }; texto: o arrumado (ordem dos lados, repetidos tirados)
function leCano(valor) {
  if (valor === undefined || valor === null) return { texto: '', caminhos: [] };
  if (typeof valor !== 'string') return null;
  const t = valor.trim();
  if (t === '') return { texto: '', caminhos: [] };
  if (t.length > CANO_TEXTO) return null;
  const todos = [];
  for (const pedaco of t.split('+')) {
    const trechos = [];
    const partes = pedaco.split('>');
    for (let i = 0; i < partes.length; i++) {
      const m = RE_TRECHO_CANO.exec(partes[i]);
      if (!m) return null;
      const ultimo = i === partes.length - 1;
      const temMedida = m[2] !== undefined;
      if (ultimo === temMedida) return null; // o último não tem medida; os outros têm
      if (temMedida && m[2] !== '?' && Number(m[2]) > CANO_MM_MAX) return null;
      const lado = m[1];
      if (i > 0) {
        const ladoAnt = trechos[i - 1].lado;
        if ((lado === 'cima' || lado === 'baixo') === (ladoAnt === 'cima' || ladoAnt === 'baixo')) return null; // a curva vira de lado
      }
      trechos.push({ lado, mm: temMedida && m[2] !== '?' ? Number(m[2]) : null, falta: m[2] === '?' });
    }
    if (trechos.length > CANO_CURVAS + 1) return null;
    const txt = trechos.map((tr) => tr.lado + (tr.falta ? ':?' : tr.mm !== null ? ':' + tr.mm : '')).join('>');
    todos.push({ txt, trechos });
  }
  const vistos = new Set();
  const unicos = [];
  for (const c of todos) if (!vistos.has(c.txt)) { vistos.add(c.txt); unicos.push(c); }
  const lados = new Set();
  for (const c of unicos) {
    const lado = c.trechos[0].lado;
    if (lados.has(lado)) return null; // dois caminhos saindo do mesmo lado
    lados.add(lado);
  }
  unicos.sort((a, b) => CANO_LADOS.indexOf(a.trechos[0].lado) - CANO_LADOS.indexOf(b.trechos[0].lado));
  return { texto: unicos.map((c) => c.txt).join('+'), caminhos: unicos.map((c) => c.trechos) };
}

const CANO_BORDA = { cima: 'até o teto', baixo: 'até o piso', esquerda: 'até o canto esquerdo', direita: 'até o canto direito' };
const CANO_VERBO = { cima: 'sobe', baixo: 'desce' };
function trechoPorExtenso(t, ultimo) {
  const vertical = t.lado === 'cima' || t.lado === 'baixo';
  if (ultimo) return vertical ? `${CANO_VERBO[t.lado]} ${CANO_BORDA[t.lado]}` : `vai para a ${t.lado} ${CANO_BORDA[t.lado]}`;
  const medida = t.falta ? '(medida?)' : String(t.mm);
  return vertical ? `${CANO_VERBO[t.lado]} ${medida}` : `vai ${medida} para a ${t.lado}`;
}
// o caminho escrito por extenso, para o cartão, a tabela e a conferência
function canoPorExtenso(valor) {
  const c = leCano(valor);
  if (c === null || c.caminhos.length === 0) return 'não informado';
  return c.caminhos.map((trechos) => trechos.map((t, i) => trechoPorExtenso(t, i === trechos.length - 1)).join(', ')).join('; ');
}

function fraseDePassa(lado, p, lim) {
  if (lado === 'cima') return `A curva ficaria a ${p} mm do piso e a parede tem ${lim.A} mm de altura. Confira.`;
  if (lado === 'direita') return `A curva ficaria a ${p} mm do canto esquerdo e a parede tem ${lim.L} mm. Confira.`;
  return `A curva ficaria ${-p} mm ${lado === 'baixo' ? 'abaixo do piso' : 'além do canto esquerdo'}. Confira.`;
}
// um caminho a partir de (x0, y0) = (distância, altura): trechos em mm e as curvas, cada uma com a sua posição
function caminhoDoPonto(trechosDoCano, x0, y0, lim) {
  const trechos = [];
  const curvas = [];
  let x = x0, y = y0;
  const borda = (lado) => (lado === 'cima' ? lim.h : lado === 'direita' ? lim.w : 0);
  const anda = (lado, alvo, estado) => {
    const vertical = lado === 'cima' || lado === 'baixo';
    const x2 = vertical ? x : alvo, y2 = vertical ? alvo : y;
    if (x2 !== x || y2 !== y) trechos.push({ x1: x, y1: y, x2, y2, estado });
    x = x2; y = y2;
  };
  for (let i = 0; i < trechosDoCano.length; i++) {
    const t = trechosDoCano[i];
    const vertical = t.lado === 'cima' || t.lado === 'baixo';
    const eixo = vertical ? 'piso' : 'esquerda';
    if (t.falta) {
      anda(t.lado, borda(t.lado), 'falta');
      curvas.push({ eixo, mm: null, estado: 'falta', frase: '' });
      break;
    }
    if (i === trechosDoCano.length - 1) {
      anda(t.lado, borda(t.lado), 'ok');
      break;
    }
    const p = (vertical ? y : x) + (t.lado === 'cima' || t.lado === 'direita' ? t.mm : -t.mm);
    const passa = (t.lado === 'cima' && lim.A !== null && p > lim.A) || (t.lado === 'baixo' && p < 0) ||
      (t.lado === 'esquerda' && p < 0) || (t.lado === 'direita' && lim.L !== null && p > lim.L);
    if (passa) {
      anda(t.lado, t.lado === 'cima' ? lim.A : t.lado === 'direita' ? lim.L : 0, 'passa');
      curvas.push({ eixo, mm: null, estado: 'passa', frase: fraseDePassa(t.lado, p, lim) });
      break;
    }
    anda(t.lado, p, 'ok');
    curvas.push({ eixo, mm: p, estado: 'ok', frase: vertical ? `curva a ${p} mm do piso` : `curva a ${p} mm do canto esquerdo` });
  }
  return { trechos, curvas };
}
// o caminho do ponto na parede: { estado, caminhos }. parede = { largura, altura, w, h }; largura e altura null = não medida
function tubulacaoDoPonto(it, parede) {
  const cano = leCano(it && typeof it === 'object' ? it.cano : undefined);
  if (cano === null || cano.caminhos.length === 0) return { estado: 'vazio', caminhos: [] };
  if (!parede || typeof parede !== 'object' || !it || typeof it.parede !== 'string' || !ehNumero(it.dist) || !ehNumero(it.altura)) {
    return { estado: 'sem_lugar', caminhos: [] };
  }
  const lim = {
    L: ehNumero(parede.largura) ? parede.largura : null,
    A: ehNumero(parede.altura) ? parede.altura : null,
    w: parede.w, h: parede.h,
  };
  if ((lim.L !== null && it.dist > lim.L) || (lim.A !== null && it.altura > lim.A)) return { estado: 'fora', caminhos: [] };
  return { estado: 'ok', caminhos: cano.caminhos.map((trechos) => caminhoDoPonto(trechos, it.dist, it.altura, lim)) };
}

/*@@MEDICAO-FIM@@*/

// ---------------- gravação de um item ----------------
// devolve { nome, item, regrava, medida, rotulo }; recusa (422) se o item vier errado. Não mexe em atualItem nem em raw.
function processaItem(nome, raw, atualItem, ctx) {
  if (!isObj(raw)) throw recusa('item', 'Um item veio em formato errado.');
  if (atualItem && raw.t !== undefined && raw.t !== atualItem.t) throw recusa('item_tipo', 'O tipo de um item não muda depois de criado.');
  const tipo = atualItem ? atualItem.t : raw.t;
  if (!TIPOS.includes(tipo)) throw recusa('item_tipo', 'Tipo de item desconhecido.');
  if (!nomeCombina(nome, tipo)) throw recusa('item_nome', 'O nome do item não combina com o tipo.');

  const revAtual = atualItem ? revDe(atualItem) : 0;
  const revVista = Number.isInteger(raw.revVista) && raw.revVista >= 0 && raw.revVista <= revAtual ? raw.revVista : 0;
  const aparelho = typeof raw.aparelho === 'string' && RE_APARELHO.test(raw.aparelho) ? raw.aparelho : '';
  const medidoEm = medidoEmValido(raw.medidoEm);
  let resolvido = Array.isArray(raw.resolvido) ? raw.resolvido.filter((x) => typeof x === 'string') : [];
  const { agora, por } = ctx;
  const d = { ...raw };
  // exceção de propósito ao 422 (docs/MEDICAO.md): um cano inválido sai do item e de "resolvido", e o resto grava
  if (tipo === 'ponto' && Object.hasOwn(d, 'cano') && leCano(d.cano) === null) {
    delete d.cano;
    resolvido = resolvido.filter((x) => x !== 'cano');
  }
  // tipo ausente ou null ao criar: vão vira 'vao', ponto vira 'outro'
  if ((tipo === 'vao' || tipo === 'ponto') && !atualItem && ausente(d.tipo)) d.tipo = tipo === 'vao' ? 'vao' : 'outro';

  // diagonal: os números de de/ate vêm em qualquer ordem, mas têm de ser os do nome
  const pares = tipo === 'diagonal' ? RE_DIAG.exec(nome).slice(1).map(Number) : null;
  if (pares) {
    const valores = ['de', 'ate'].filter((k) => !ausente(d[k])).map((k) => d[k]);
    if (!atualItem && valores.length < 2) throw recusa('diagonal', 'A diagonal precisa dos dois números.');
    if (valores.some((v) => !pares.includes(v)) || (valores.length === 2 && valores[0] === valores[1])) {
      throw recusa('item_nome', 'Os números da diagonal não batem com o nome do item.');
    }
  }

  // o que cada campo da gravação muda em relação ao que já estava
  const conteudoAtual = atualItem ? conteudoDe(atualItem) : { t: tipo };
  const mudancas = [];
  for (const campo of [...CAMPOS_ITEM[tipo], 'apagado']) {
    if (!Object.hasOwn(d, campo)) continue;
    if (pares && (campo === 'de' || campo === 'ate')) continue;
    if (campo === 'tipo' && d.tipo === null) continue; // null: mantém o atual
    const v = valorDoCampo(tipo, campo, d[campo], nome);
    if (campo === 'foto' && atualItem && v !== atualItem.foto) throw recusa('foto', 'A foto não muda de nome depois de criada.');
    if (tipo === 'foto' && campo === 'apagado' && atualItem && atualItem.apagado === true && v === REMOVER) continue;
    const novoTem = v !== REMOVER;
    const tinha = Object.hasOwn(conteudoAtual, campo);
    if (tinha === novoTem && (!novoTem || conteudoAtual[campo] === v)) continue;
    mudancas.push({ campo, antigoTem: tinha, antigo: conteudoAtual[campo], novoTem, novo: v });
  }

  // trocar o tipo de um item que outro celular removeu, sem ter visto a remoção, também o traz de volta (contrato M5)
  const trocouTipo = !!atualItem && mudancas.some((m) => m.campo === 'tipo') && atrasadoNoCampo(atualItem, 'apagado', revVista, aparelho);
  // medida nova em item apagado (que não é foto) volta: o apagado sai do item
  if (atualItem && tipo !== 'foto' && atualItem.apagado === true && !Object.hasOwn(d, 'apagado') && (temConteudo(d, tipo) || trocouTipo)) {
    mudancas.push({ campo: 'apagado', antigoTem: true, antigo: true, novoTem: false });
  }
  // apagar atrasado: se o item tem medida que a pessoa não viu, ele continua vivo e o apagar vai para antes.
  // Uma linha só: se já há apagado mais novo que a revisão vista, não se põe outro.
  let linhaApagado = false;
  const iAp = mudancas.findIndex((m) => m.campo === 'apagado' && m.novoTem);
  if (atualItem && iAp >= 0 && atualItem.apagado !== true && itemNaoVisto(atualItem, revVista, aparelho)) {
    mudancas.splice(iAp, 1);
    const jaTem = antesDoItem(atualItem).some((l) => l.campo === 'apagado' && revDe(l) > revVista);
    linhaApagado = !jaTem;
  }

  // o item como ficará
  const conteudo = { ...conteudoAtual };
  for (const m of mudancas) {
    if (m.novoTem) conteudo[m.campo] = m.novo;
    else delete conteudo[m.campo];
  }
  if (tipo === 'parede') conteudo.rot = RE_PAREDE.exec(nome)[1].toUpperCase();
  if (pares) {
    conteudo.de = pares[0];
    conteudo.ate = pares[1];
  }
  if (tipo === 'foto') {
    if (typeof conteudo.foto !== 'string') throw recusa('foto', 'A foto é obrigatória.');
    if (!atualItem && conteudo.apagado !== true && !(typeof ctx.fotoExiste === 'function' && ctx.fotoExiste(conteudo.foto))) {
      throw recusa('foto', 'A foto ainda não chegou ao servidor.');
    }
  }

  // origem de cada campo e linhas de antes (conflito por campo)
  const newRev = revAtual + 1;
  const origem = {};
  if (atualItem && isObj(atualItem.origem)) {
    for (const campo of [...CAMPOS_ITEM[tipo], 'apagado']) {
      if (Object.hasOwn(atualItem.origem, campo) && isObj(atualItem.origem[campo])) origem[campo] = clona(atualItem.origem[campo]);
    }
  }
  // dado importado sem origem em algum campo: o campo que já estava recebe a origem que o item antigo dá (rev, em, por,
  // medidoEm). Sem isso, a próxima gravação leria a rev nova do item como se fosse a do campo e acusaria conflito à toa.
  if (atualItem) {
    for (const campo of Object.keys(conteudoAtual)) {
      if (SEM_ORIGEM.includes(campo) || Object.hasOwn(origem, campo)) continue;
      origem[campo] = definidos(origemDoCampo(atualItem, campo));
    }
  }
  const novasLinhas = [];
  for (const m of mudancas) {
    if (SEM_ORIGEM.includes(m.campo)) continue;
    if (m.antigoTem && atrasadoNoCampo(atualItem, m.campo, revVista, aparelho)) {
      novasLinhas.push(linhaDe(m.campo, m.antigo, newRev, origemDoCampo(atualItem, m.campo)));
    }
    if (m.novoTem) origem[m.campo] = escrita(newRev, aparelho, agora, por, medidoEm);
    else delete origem[m.campo];
  }
  if (linhaApagado) novasLinhas.push(linhaDe('apagado', true, newRev, { em: agora, por, medidoEm }));

  // resolvido: lista de campos; tira de antes as linhas desses campos que a tela já viu
  const antesAtuais = atualItem ? antesDoItem(atualItem).map(clona) : [];
  const antes = antesAtuais.filter((l) => !(resolvido.includes(l.campo) && revDe(l) <= revVista));
  const limpou = antes.length !== antesAtuais.length;
  const antesNovo = limitaPorCampo([...antes, ...novasLinhas]);

  const regrava = !atualItem || mudancas.length > 0 || novasLinhas.length > 0 || limpou;
  if (!regrava) return { nome, item: atualItem, regrava: false, medida: false, rotulo: rotuloItem(nome, atualItem) };

  const medida = MEDIDA_TIPOS.has(tipo) && (!atualItem || linhaApagado || mudancas.some((m) => !TEXTO_NAO_MEDIDA.includes(m.campo)));
  const item = { ...conteudo, rev: newRev, em: agora, por };
  const medidoFinal = mudancas.length > 0 || !atualItem ? medidoEm : atualItem.medidoEm;
  if (medidoFinal) item.medidoEm = medidoFinal;
  if (Object.keys(origem).length) item.origem = origem;
  if (antesNovo.length) item.antes = antesNovo;
  return { nome, item, regrava: true, medida, rotulo: rotuloItem(nome, conteudo) };
}

// ---------------- gravar ----------------
// Quem exclui o cômodo diz, em `vistos`, a revisão que viu de cada item (e em `aparelho`, o seu). Ausente, inválido ou
// maior que a revisão do item vale 0. Se algum item vivo não foi visto, o cômodo chega excluído com chegouDepois.
function algumItemNaoVisto(atual, dados) {
  const vistos = isObj(dados.vistos) ? dados.vistos : {};
  const aparelho = typeof dados.aparelho === 'string' && RE_APARELHO.test(dados.aparelho) ? dados.aparelho : '';
  return Object.keys(itensVivos(atual)).some((k) => {
    const it = atual[k];
    const v = Object.hasOwn(vistos, k) ? vistos[k] : undefined;
    const revVista = Number.isInteger(v) && v >= 0 && v <= revDe(it) ? v : 0;
    return itemNaoVisto(it, revVista, aparelho);
  });
}
// Não altera `atual` nem `dados`. Devolve { op, data, doc, mudou }. Erro: ErroMedicao.
function gravar(atual, op, dados, ctx) {
  const c = ctx || {};
  if (op === 'delete') throw new ErroMedicao(403, 'medicao_apagar', 'A medição não se apaga: exclua o cômodo.');
  if (op !== 'set' && op !== 'update') throw recusa('operacao', 'Operação desconhecida.');
  if (op === 'update' && !atual) throw new ErroMedicao(404, 'nao_encontrado', 'Cômodo não encontrado.');
  if (!isObj(dados)) throw recusa('dados', 'Os dados vieram em formato errado.');
  const criando = !atual;
  const agora = c.agora;
  const por = c.por;
  const doc = criando ? {} : copiaDoc(atual);
  const medidas = [];

  if (criando) {
    if (!c.projetoExiste || typeof dados.projetoId !== 'string') throw recusa('projeto', 'O projeto não existe.');
    if ((c.comodosNoProjeto || 0) >= RECUSA.comodos) throw new ErroMedicao(422, 'limite', 'O projeto já tem cômodos demais.');
    Object.assign(doc, {
      projetoId: dados.projetoId, criadoEm: agora, criadoPor: por, estado: 'nao_conferida', conferencia: null,
      historico: [], nome: 'Cômodo', ordem: 0, paredes: 'ficha', forma: 'quatro',
      acabamento: { paredes: 'falta', piso: 'falta' },
    });
  }

  // campos do cômodo
  if (!ausente(dados.nome)) doc.nome = nomeDoComodo(dados.nome);
  if (Number.isInteger(dados.ordem) && dados.ordem >= 0 && dados.ordem <= 1000) doc.ordem = dados.ordem;
  if (!ausente(dados.paredes)) {
    if (!['ficha', 'croqui'].includes(dados.paredes)) throw recusa('paredes', 'Paredes: ficha ou croqui.');
    doc.paredes = dados.paredes;
  }
  if (!ausente(dados.forma)) {
    if (!['quatro', 'outra'].includes(dados.forma)) throw recusa('forma', 'Forma: quatro ou outra.');
    doc.forma = dados.forma;
  }
  if (!ausente(dados.acabamento)) {
    const a = dados.acabamento;
    if (!isObj(a)) throw recusa('acabamento', 'O acabamento veio em formato errado.');
    if (!ausente(a.paredes) && !['acabadas', 'falta'].includes(a.paredes)) throw recusa('acabamento', 'Acabamento das paredes: acabadas ou falta.');
    if (!ausente(a.piso) && !['acabado', 'falta'].includes(a.piso)) throw recusa('acabamento', 'Acabamento do piso: acabado ou falta.');
    const base = doc.acabamento || {};
    doc.acabamento = {
      paredes: ausente(a.paredes) ? (base.paredes || 'falta') : a.paredes,
      piso: ausente(a.piso) ? (base.piso || 'falta') : a.piso,
    };
  }
  if (!criando) {
    if (doc.forma !== atual.forma) medidas.push('Forma');
    if (doc.paredes !== atual.paredes) medidas.push('Paredes');
    if (!igual(doc.acabamento, atual.acabamento)) medidas.push('Acabamento');
  }

  // cômodo excluído
  const ex = dados.excluido;
  if (ex === true) {
    if (doc.excluido !== true) {
      const chegou = !!atual && algumItemNaoVisto(atual, dados);
      Object.assign(doc, { excluido: true, excluidoEm: agora, excluidoPor: por, chegouDepois: chegou });
    }
  } else if (ex === false || ex === null) {
    if (doc.excluido === true) {
      Object.assign(doc, { excluido: false, excluidoEm: '', excluidoPor: '', chegouDepois: false });
    }
  } else if (ex !== undefined) {
    throw recusa('excluido', 'Excluído: true, false ou ausente.');
  }

  // itens
  let itemMudou = false;
  for (const k of Object.keys(dados)) {
    if (!ehItem(k)) continue;
    const atualItem = atual && ehItemValido(atual[k]) ? atual[k] : undefined;
    const r = processaItem(k, dados[k], atualItem, { agora, por, fotoExiste: c.fotoExiste });
    if (!r.regrava) continue;
    doc[k] = r.item;
    itemMudou = true;
    if (r.medida) medidas.push(r.rotulo);
  }

  // limites: só recusa quando entra item novo (o total cresce) e a ficha passa do dobro
  const antesCont = atual ? contagem(atual) : { total: 0, ativos: 0, fotos: 0 };
  const depoisCont = contagem(doc);
  const entrouItem = depoisCont.total > antesCont.total;
  if (entrouItem && depoisCont.ativos > antesCont.ativos && depoisCont.ativos > RECUSA.itens) {
    throw recusa('limite', 'A ficha passa de 400 itens. Divida o cômodo.');
  }
  if (entrouItem && depoisCont.fotos > antesCont.fotos && depoisCont.fotos > RECUSA.fotos) {
    throw recusa('limite', 'A ficha passa de 80 fotos. Divida o cômodo.');
  }
  if (entrouItem && depoisCont.total > RECUSA.total) {
    throw recusa('limite', 'A ficha passa de 1000 itens contando os apagados.');
  }

  // medida mudou numa ficha conferida: volta para não conferida, com a linha no histórico
  if (!criando && atual.estado === 'conferida' && medidas.length) {
    doc.estado = 'nao_conferida';
    doc.conferencia = null;
    doc.historico = [...historicoDe(doc), { em: agora, por, o: 'voltou', motivo: motivoDe(medidas) }].slice(-20);
  }
  // cômodo que já estava excluído e recebe medida: chegou depois. (Na gravação que exclui, vale a regra de vistos.)
  if (atual && atual.excluido === true && doc.excluido === true && itemMudou) doc.chegouDepois = true;

  const data = {};
  for (const k of Object.keys(doc)) {
    if (k === 'v') continue;
    if (criando || !Object.hasOwn(atual, k) || !igual(doc[k], atual[k])) data[k] = doc[k];
  }
  return { op: criando ? 'set' : 'update', data, doc, mudou: Object.keys(data).length > 0 };
}

// ---------------- conferência e desfazer ----------------
function conferir(doc, pedido, ctx) {
  if (!isObj(doc) || doc.excluido === true) throw new ErroMedicao(404, 'nao_encontrado', 'Cômodo não encontrado.');
  const p = isObj(pedido) ? pedido : {};
  const c = ctx || {};
  if (p.versao !== doc.v) throw new ErroMedicao(409, 'versao', 'A ficha mudou. Confira de novo.');

  const vivos = itensVivos(doc);
  const compDe = (L) => {
    const x = vivos['i_parede_' + L.toLowerCase()];
    return x && typeof x.comp === 'number' ? x.comp : null;
  };
  const faltas = [];
  const temAltura = Object.keys(vivos).some((k) => vivos[k].t === 'altura' && typeof vivos[k].comp === 'number');
  if (!temAltura) faltas.push('pelo menos uma altura');
  if (doc.paredes === 'ficha') {
    if (doc.forma === 'quatro') {
      const falta = 'ABCD'.split('').filter((L) => compDe(L) === null);
      if (falta.length) faltas.push('as paredes ' + falta.join(', '));
    } else if (!'ABCDEFGH'.split('').some((L) => compDe(L) !== null)) {
      faltas.push('pelo menos uma parede');
    }
  }
  if (faltas.length) throw new ErroMedicao(422, 'incompleta', 'Falta medir: ' + faltas.join('; ') + '.', { faltas });

  const { avisos } = contasDaMedicao(doc, c.tolerancia);
  const exigidos = avisos.filter((a) => a.exigeRessalva);
  const recebidas = recebidasRessalvas(p.ressalvas);
  // para cada conta que exige, guarda só a primeira ressalva válida (10 letras ou mais)
  const contas = [...new Set(exigidos.map((a) => a.conta))];
  const ressalvas = [];
  const faltam = [];
  for (const conta of contas) {
    const r = recebidas.find((x) => x.conta === conta && Array.from(x.texto).length >= 10);
    if (r) ressalvas.push({ conta: r.conta, texto: r.texto });
    else faltam.push(conta);
  }
  if (faltam.length) {
    throw new ErroMedicao(422, 'ressalva', 'Falta a ressalva escrita de: ' + faltam.join(', ') + '. Escreva pelo menos 10 letras.', { contas: faltam });
  }
  const esq = avisos.find((a) => a.conta === 'esquadro');
  if (esq) ressalvas.push({ conta: 'esquadro', texto: esq.texto });

  const conferencia = { em: c.agora, por: c.por, ressalvas };
  const historico = [...historicoDe(doc), { em: c.agora, por: c.por, o: 'conferiu', motivo: '' }].slice(-20);
  return {
    op: 'update',
    data: { estado: 'conferida', conferencia, historico },
    doc: { ...doc, estado: 'conferida', conferencia, historico },
  };
}

function desfazer(doc, pedido, ctx) {
  if (!isObj(doc) || doc.excluido === true) throw new ErroMedicao(404, 'nao_encontrado', 'Cômodo não encontrado.');
  if (doc.estado !== 'conferida') throw new ErroMedicao(409, 'nao_conferida', 'A ficha não está conferida.');
  const bruto = isObj(pedido) ? pedido.motivo : undefined;
  if (typeof bruto !== 'string' || !cortar(bruto.trim(), 200)) throw recusa('motivo', 'Diga o motivo para desfazer a conferência.');
  const motivo = cortar(bruto.trim(), 200);
  const c = ctx || {};
  const historico = [...historicoDe(doc), { em: c.agora, por: c.por, o: 'desfez', motivo }].slice(-20);
  return {
    op: 'update',
    data: { estado: 'nao_conferida', conferencia: null, historico },
    doc: { ...doc, estado: 'nao_conferida', conferencia: null, historico },
  };
}

// ---------------- leituras ----------------
// uma entrada por item e campo que tem linhas em antes que ainda conflitam (inclusive item apagado)
function conflitosDaMedicao(doc) {
  const out = [];
  for (const k of Object.keys(doc)) {
    if (!ehItem(k) || !ehItemValido(doc[k])) continue;
    const it = doc[k];
    const linhas = antesQueConflitam(it);
    const campos = [...new Set(linhas.map((l) => l.campo))];
    for (const campo of campos) {
      const ls = linhas.filter((l) => l.campo === campo);
      const o = origemDoCampo(it, campo);
      const ult = ls[ls.length - 1];
      const medidoAtual = typeof o.medidoEm === 'string' ? o.medidoEm : null;
      const medidoUlt = typeof ult.medidoEm === 'string' ? ult.medidoEm : null;
      const maisAntigo = !!(medidoAtual && medidoUlt && Date.parse(medidoAtual) < Date.parse(medidoUlt));
      out.push({
        item: k,
        campo,
        atual: {
          valor: Object.hasOwn(it, campo) && !ausente(it[campo]) ? it[campo] : null,
          em: o.em ?? null,
          por: o.por ?? null,
          medidoEm: medidoAtual,
        },
        antes: clona(ls),
        maisAntigo,
      });
    }
  }
  return out;
}

function seloDaMedicao(doc) {
  if (!doc || doc.estado !== 'conferida') return 'nao_conferida';
  const r = doc.conferencia && Array.isArray(doc.conferencia.ressalvas) ? doc.conferencia.ressalvas : [];
  return r.length ? 'conferida_ressalva' : 'conferida';
}

function fotosDaMedicao(doc, incluirApagadas) {
  return Object.keys(doc)
    .filter((k) => ehItem(k) && ehItemValido(doc[k]) && doc[k].t === 'foto' && (incluirApagadas || !doc[k].apagado))
    .map((k) => doc[k].foto);
}

module.exports = {
  ErroMedicao, LIMITES, gravar, conferir, desfazer, contasDaMedicao, desvioNoCanto,
  conflitosDaMedicao, seloDaMedicao, fotosDaMedicao,
  siglaDoItem, letrasDeFrente, cantosDaParede, doCantoDireito, paredeDeFrente, desenhoDaFrente, itensNoToque,
  leCano, canoPorExtenso, tubulacaoDoPonto,
};
