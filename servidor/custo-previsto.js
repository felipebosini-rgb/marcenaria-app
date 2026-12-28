'use strict';
/*
 * Custo previsto fechado (contrato PR 3, parte A): a conta do custo do projeto feita no servidor, sem disco nem rede.
 *   sanear          confere o que a tela mandou e joga fora o que não é do formato (campo desconhecido, preço da tela)
 *   calcular        refaz a conta com o cadastro de agora, em centavos inteiros (BigInt); reais só ao gravar (DIN.reais)
 *   conferirVisto   compara com os números que a pessoa viu (1 centavo por item de diferença é aceito)
 *   montar          o documento que a coleção custosPrevistos guarda, e a marca no anterior
 *   semDinheiro     o que sai para quem não tem proj.custo (lista fechada, nenhum campo de dinheiro)
 * Quem grava é o server.js (rota /api/custo/fechar, parte B). A quantidade é a de qtdCusto (web/partes/custo-contas.js) e
 * areaChapa (web/index.html), copiada; tools/teste-custo-previsto.js confere com o trecho da tela.
 */
const DIN = require('./dinheiro');

const MAX_ITENS = 400, MAX_AMB = 200, MAX_NOME = 120, MAX_DESC = 300, MAX_TEXTO = 200, TETO = 1e7;
const LIMITE_CENTAVOS = 1e13; // o mesmo teto de DIN.cent: acima disso o número deixa de ser exato em ponto flutuante
const TIPOS = ['chapa', 'madeira', 'ferragem', 'fita'];
const RE_MATERIA = /^[A-Za-z0-9_-]{1,64}$/;
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;

class ErroCusto extends Error {
  constructor(status, codigo, mensagem, extra) {
    super(mensagem);
    this.name = 'ErroCusto';
    this.status = status;
    this.codigo = codigo;
    this.extra = extra || {};
  }
}
const invalido = (mensagem) => new ErroCusto(422, 'custo_invalido', mensagem);
const rot = (n, desc) => 'Item ' + n + (desc ? ' ("' + desc + '")' : '');

// ---------------- números em escala decimal (BigInt) ----------------
// escala(v, casas): número ou texto → inteiro em 10^-casas, arredondado meio para cima pelo TEXTO do número
// (1.005 com 2 casas dá 101, e não 100 como daria a multiplicação em ponto flutuante). null se não for número finito
// ou se for negativo (zero com sinal vale zero).
function escala(v, casas) {
  let s;
  if (typeof v === 'number') { if (!Number.isFinite(v)) return null; s = String(v); }
  else if (typeof v === 'string') s = v.trim();
  else return null;
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(s);
  if (!m || (!m[2] && !m[3])) return null;
  const ex = m[4] ? Number(m[4]) : 0;
  if (Math.abs(ex) > 350) return null;
  const digitos = (m[2] || '') + (m[3] || '');
  const ponto = (m[2] || '').length + ex; // posição da vírgula dentro de `digitos`
  let inteiro, frac;
  if (ponto <= 0) { inteiro = '0'; frac = '0'.repeat(-ponto) + digitos; }
  else if (ponto >= digitos.length) { inteiro = digitos + '0'.repeat(ponto - digitos.length); frac = ''; }
  else { inteiro = digitos.slice(0, ponto); frac = digitos.slice(ponto); }
  if (m[1] === '-' && /[1-9]/.test(digitos)) return null; // negativo dá null antes de arredondar (-1,005 e -0,005 também)
  const n = BigInt(inteiro + frac.slice(0, casas).padEnd(casas, '0'));
  if (frac.length > casas && frac.charCodeAt(casas) >= 53) return n + 1n; // dígito 5 ou mais: sobe
  return n;
}
// número arredondado em casas decimais, pelo texto (só para valores já conferidos como números finitos)
const arred = (v, casas) => Number(escala(v, casas)) / 10 ** casas;
// preço (10^-4) × quantidade ou horas (10^-3) → centavos, meio para cima: 0,8433 × 120,5 = 101,62
const centavos = (preco4, qtd3) => (preco4 * qtd3 + 50000n) / 100000n;
const reais = (c) => DIN.reais(Number(c));

// ---------------- validação (sanear) ----------------
// número finito entre min e max; ausente (undefined ou null) vira o padrão, se houver
function lerNum(v, min, max, mensagem, padrao) {
  if (v === undefined || v === null) { if (padrao !== undefined) return padrao; throw invalido(mensagem); }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw invalido(mensagem);
  return v;
}
// texto cortado em `max` letras (o nome não entra na conta; cortar evita recusar o orçamento inteiro por um nome comprido)
function cortar(v, max) { return Array.from(v).slice(0, max).join(''); }
function dataValida(s) {
  if (typeof s !== 'string' || !RE_DATA.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
function medidas(m, mensagem) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw invalido(mensagem);
  // ausente ou null vale 0: a tela grava null na área da fita (decisão do diretor, contrato PR 3)
  return {
    area: lerNum(m.area, 0, TETO, mensagem, 0),
    metros: lerNum(m.metros, 0, TETO, mensagem, 0),
    pecas: lerNum(m.pecas, 0, TETO, mensagem, 0),
  };
}
function sanearAmb(amb, r) {
  if (typeof amb !== 'object' || Array.isArray(amb)) throw invalido(r + ': ambientes em formato errado.');
  const out = {};
  let distintos = 0;
  for (const nome0 of Object.keys(amb)) {
    const a = medidas(amb[nome0], r + ': medidas de um ambiente inválidas.');
    // nome cortado em 120 letras; ambientes que ficam iguais depois do corte somam as medidas
    const nome = cortar(nome0, MAX_NOME);
    if (Object.hasOwn(out, nome)) {
      const b = out[nome];
      b.area += a.area; b.metros += a.metros; b.pecas += a.pecas;
    } else {
      if (++distintos > MAX_AMB) throw invalido(r + ': mais de ' + MAX_AMB + ' ambientes. Corrija os ambientes no desenho e importe o orçamento de novo.');
      // defineProperty: uma chave como __proto__ vira propriedade comum e não troca o protótipo
      Object.defineProperty(out, nome, { value: a, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}
function sanearItem(it, n) {
  if (!it || typeof it !== 'object' || Array.isArray(it)) throw invalido('Item ' + n + ': está em formato errado.');
  if (it.desc !== undefined && it.desc !== null && typeof it.desc !== 'string') throw invalido('Item ' + n + ': a descrição está em formato errado.');
  const desc = cortar(it.desc || '', MAX_DESC);
  const r = rot(n, desc);
  const tipo = it.tipo === undefined || it.tipo === null ? null : it.tipo;
  if (tipo !== null && !TIPOS.includes(tipo)) throw invalido(r + ': tipo de material inválido.');
  let materialId = null;
  if (it.materialId !== undefined && it.materialId !== null) {
    if (typeof it.materialId !== 'string' || !RE_MATERIA.test(it.materialId)) throw invalido(r + ': matéria-prima inválida.');
    materialId = it.materialId;
  }
  const item = {
    desc,
    origem: it.origem === 'ocl' ? 'ocl' : 'manual',
    tipo,
    materialId,
    qtd: arred(lerNum(it.qtd, 0, TETO, r + ': quantidade inválida (de 0 a 10.000.000).', 0), 3),
    precoManual: arred(lerNum(it.precoManual, 0, TETO, r + ': preço inválido (de 0 a 10.000.000).', 0), 4),
    qtdManual: it.qtdManual === true,
  };
  if (it.nomeSk !== undefined && it.nomeSk !== null) {
    if (typeof it.nomeSk !== 'string') throw invalido(r + ': nome do material no desenho em formato errado.');
    item.nomeSk = cortar(it.nomeSk, MAX_TEXTO);
  }
  if (it.base === undefined || it.base === null) item.base = null;
  else {
    item.base = medidas(it.base, r + ': área, metros ou peças inválidos (de 0 a 10.000.000).');
    if (it.base.amb !== undefined && it.base.amb !== null) item.base.amb = sanearAmb(it.base.amb, r);
  }
  return item;
}
function sanearHoras(h) {
  if (h === undefined || h === null) return null;
  if (typeof h !== 'object' || Array.isArray(h)) throw invalido('As horas estão em formato errado.');
  return {
    producao: lerNum(h.producao, 0, 1e5, 'As horas de produção têm de ficar entre 0 e 100.000.'),
    montagem: lerNum(h.montagem, 0, 1e5, 'As horas de montagem têm de ficar entre 0 e 100.000.'),
    valorHora: h.valorHora === undefined || h.valorHora === null ? null : lerNum(h.valorHora, 0, 1e4, 'O valor da hora tem de ficar entre 0 e 10.000.'),
  };
}
function sanearArquivo(a) {
  if (a === undefined || a === null) return null;
  const msg = 'O arquivo do orçamento está em formato errado.';
  if (typeof a !== 'object' || Array.isArray(a)) throw invalido(msg);
  if (!dataValida(a.em) || !Number.isSafeInteger(a.linhas) || a.linhas < 0 || a.linhas > TETO) throw invalido(msg);
  if (typeof a.nome !== 'string') throw invalido(msg);
  return { nome: cortar(a.nome, MAX_TEXTO), em: a.em, linhas: a.linhas };
}
// confere o que a tela mandou e devolve o rascunho limpo (o que vai para projetos.custo, antes da conta).
// Campo desconhecido é descartado; precoSalvo, total e materiais que vierem são ignorados.
function sanear(custo) {
  if (!custo || typeof custo !== 'object' || Array.isArray(custo)) throw invalido('Os dados do custo estão em formato errado.');
  if (!Array.isArray(custo.itens) || custo.itens.length > MAX_ITENS) throw invalido('O custo precisa de uma lista de itens (até ' + MAX_ITENS + ').');
  const horas = sanearHoras(custo.horas);
  if (custo.itens.length === 0 && !(horas && horas.producao + horas.montagem > 0)) throw invalido('Não há nada para fechar.');
  return {
    itens: custo.itens.map((it, i) => sanearItem(it, i + 1)),
    perda: lerNum(custo.perda, 0, 80, 'A perda tem de ficar entre 0 e 80%.', 15),
    folga: lerNum(custo.folga, 0, 80, 'A folga tem de ficar entre 0 e 80%.', 10),
    mult: lerNum(custo.mult, 1, 100, 'O multiplicador tem de ficar entre 1 e 100.', 2.2),
    rt: custo.rt === undefined || custo.rt === null ? null : lerNum(custo.rt, 0, 0.5, 'O RT tem de ficar entre 0% e 50%.'),
    horas,
    arquivo: sanearArquivo(custo.arquivo),
  };
}

// ---------------- conta (calcular) ----------------
// unidade que a conta supõe quando não há matéria-prima (a mesma de qtdCusto)
const unidadePeloTipo = (tipo) => (tipo === 'fita' ? 'm' : tipo === 'ferragem' ? 'un' : tipo === 'madeira' ? 'm' : 'm2');
// área de uma chapa em m² (a de areaChapa em web/index.html): sem medida no cadastro, 2750 × 1850 mm
function areaChapa(m) {
  const c = Number(m && m.comprimentoChapa) || 2750, l = Number(m && m.larguraChapa) || 1850;
  return c * l / 1e6;
}
// quantidade na unidade da matéria-prima, com a perda do corte: a conta de qtdCusto em web/partes/custo-contas.js
function qtdCusto(it, m, perda, folga) {
  if (it.qtdManual || !it.base) return Number(it.qtd) || 0;
  const b = it.base, un = m ? m.unidade : unidadePeloTipo(it.tipo);
  const sobra = it.tipo === 'fita' ? folga : perda; // fita: folga; chapa e madeira: perda do corte
  if (un === 'chapa') return b.area ? Math.ceil(b.area * (1 + perda / 100) / areaChapa(m) - 1e-9) : 0;
  if (un === 'm2') return Math.round(b.area * (1 + sobra / 100) * 100) / 100;
  if (un === 'm') return Math.round((b.metros || 0) * (1 + sobra / 100) * 10) / 10;
  return b.pecas || 0;
}
// foto da matéria-prima usada na conta (o formato de fotoPreco em web/partes/custo-contas.js)
function fotoPreco(m, id, hoje) {
  const f = { materialId: id, nome: m.nome || '', preco: typeof m.preco === 'number' ? m.preco : null, unidade: m.unidade || null, em: hoje };
  if (m.unidade === 'chapa') { f.comprimentoChapa = Number(m.comprimentoChapa) || 2750; f.larguraChapa = Number(m.larguraChapa) || 1850; }
  return f;
}

// refaz a conta do rascunho com o cadastro de agora. materiais: { id: matéria-prima }. Devolve os itens, os totais
// (reais) e o rascunho que será gravado em projetos.custo, no formato que subCusto grava hoje.
function calcular(rascunho, materiais, valorHoraPadrao, hoje) {
  const mats = materiais || {};
  const { perda, folga } = rascunho;
  const itens = [], rascItens = [];
  let matC = 0n, semMateria = 0, semPreco = 0;
  rascunho.itens.forEach((it, i) => {
    const n = i + 1, r = rot(n, it.desc);
    let mat = null;
    if (it.materialId !== null) {
      if (!Object.hasOwn(mats, it.materialId)) throw new ErroCusto(422, 'materia_excluida', 'A matéria-prima do item "' + it.desc + '" não existe mais no cadastro. Escolha outra.');
      mat = mats[it.materialId] || null;
    }
    // como a tela: a unidade do cadastro manda na quantidade; sem unidade, vale o tipo
    const mu = mat && mat.unidade ? mat : null;
    const qMil = escala(qtdCusto(it, mu, perda, folga), 3);
    if (qMil === null) throw invalido(r + ': a quantidade não pôde ser calculada.');
    // preço: com matéria-prima, só o preço do cadastro (senão 0, origem sem); sem ela, o digitado à mão
    let preco4, precoOrigem = 'digitado', precoEm = null, notaChave = null, fornecedor = null;
    if (it.materialId !== null) {
      fornecedor = mat && typeof mat.fornecedor === 'string' && mat.fornecedor ? mat.fornecedor : null;
      const p = mat && typeof mat.preco === 'number' ? escala(mat.preco, 4) : null;
      // preço zero no cadastro é sem preço (contrato PR 3, correção 4)
      if (p === null || p === 0n) { preco4 = 0n; precoOrigem = 'sem'; }
      else {
        preco4 = p;
        precoOrigem = mat.precoOrigem === 'nota' ? 'nota' : 'manual';
        precoEm = typeof mat.precoEm === 'string' ? mat.precoEm : null;
        // com nota, a nota, a data e o fornecedor são os da última entrada do histórico (de onde veio o preço)
        const h = Array.isArray(mat.historico) && mat.historico.length ? mat.historico[mat.historico.length - 1] : null;
        if (precoOrigem === 'nota' && h) {
          notaChave = typeof h.notaId === 'string' ? h.notaId : null;
          precoEm = typeof h.data === 'string' ? h.data : null;
          fornecedor = typeof h.fornecedor === 'string' && h.fornecedor ? h.fornecedor : null;
        }
      }
    } else preco4 = escala(it.precoManual, 4);
    const tot = centavos(preco4, qMil);
    matC += tot;
    if (it.materialId === null && it.origem === 'ocl') semMateria++;
    if (it.materialId !== null && precoOrigem === 'sem') semPreco++;
    const un = mat && mat.unidade ? String(mat.unidade) : it.origem === 'ocl' ? unidadePeloTipo(it.tipo) : '';
    const item = {
      n, desc: cortar(it.desc, MAX_NOME), tipo: it.tipo, origem: it.origem, materialId: it.materialId,
      material: mat && mat.nome ? String(mat.nome) : '', un,
    };
    if (mu && un === 'chapa') item.chapa = { comprimento: Number(mu.comprimentoChapa) || 2750, largura: Number(mu.larguraChapa) || 1850 };
    item.base = it.base ? { area: it.base.area, metros: it.base.metros, pecas: it.base.pecas } : null;
    item.qtd = Number(qMil) / 1000;
    item.qtdManual = it.qtdManual;
    item.preco = Number(preco4) / 10000;
    item.precoOrigem = precoOrigem;
    item.precoEm = precoEm;
    item.notaChave = notaChave;
    item.fornecedor = fornecedor;
    item.total = reais(tot);
    item.compra = it.materialId !== null || it.origem === 'ocl';
    itens.push(item);
    // o que vai para projetos.custo: o item como subCusto guarda, com a foto da matéria-prima
    const guardado = { desc: it.desc, origem: it.origem, materialId: it.materialId, qtd: item.qtd, tipo: it.tipo };
    if (it.base) guardado.base = it.base;
    if (it.qtdManual) guardado.qtdManual = true;
    // com matéria-prima, o preço é só o do cadastro: o precoManual da tela (se a foto não tem preço) não entra
    if (it.materialId === null && it.precoManual) guardado.precoManual = it.precoManual;
    if (it.nomeSk !== undefined) guardado.nomeSk = it.nomeSk;
    if (mat) guardado.precoSalvo = fotoPreco(mat, it.materialId, hoje);
    rascItens.push(guardado);
  });
  // mão de obra: (produção + montagem) × valor da hora (o do projeto ou, sem ele, o padrão da empresa)
  const hr = rascunho.horas;
  let horasC = 0n, vh4 = 0n, maoC = 0n;
  if (hr) {
    horasC = escala(hr.producao, 3) + escala(hr.montagem, 3);
    const vh = hr.valorHora !== null && hr.valorHora !== undefined ? hr.valorHora : valorHoraPadrao;
    // valor zero do projeto não cai no padrão: com horas, zero é recusa, como na tela
    const v = vh === null || vh === undefined ? null : escala(vh, 4);
    vh4 = v === null ? 0n : v;
    if (horasC > 0n && vh4 === 0n) throw new ErroCusto(422, 'valor_hora', 'Há horas de mão de obra sem valor da hora.');
    maoC = centavos(vh4, horasC);
  }
  const totalC = matC + maoC;
  if (totalC > BigInt(LIMITE_CENTAVOS)) throw new ErroCusto(422, 'valor_alto', 'O total passou do limite do sistema. Confira as quantidades e os preços.');
  const maoObra = { horas: Number(horasC) / 1000, valorHora: Number(vh4) / 10000, total: reais(maoC) };
  const materiaisR = reais(matC), totalR = reais(totalC);
  return {
    itens,
    materiais: materiaisR,
    maoObra,
    total: totalR,
    incompleto: { semMateria, semPreco },
    rascunho: {
      itens: rascItens, perda, folga, mult: rascunho.mult, rt: rascunho.rt, arquivo: rascunho.arquivo,
      total: totalR, materiais: materiaisR,
      horas: hr ? { producao: hr.producao, montagem: hr.montagem, valorHora: maoObra.valorHora } : null,
      precosEm: hoje, atualizadoEm: hoje,
    },
  };
}

// ---------------- conferência com o que a pessoa viu ----------------
function resumo(calc) {
  return {
    total: calc.total, materiais: calc.materiais, maoObra: calc.maoObra, incompleto: calc.incompleto,
    itens: calc.itens.map((it) => ({ n: it.n, desc: it.desc, un: it.un, qtd: it.qtd, preco: it.preco, precoOrigem: it.precoOrigem, total: it.total })),
  };
}
// visto = { total, itens: [{qtd, preco}] }. Quantidade em milésimos e preço em 4 casas têm de ser iguais;
// o total pode diferir até 1 centavo por item (mais 1), por causa do arredondamento da tela.
function conferirVisto(calc, visto) {
  const forma = !visto || typeof visto !== 'object' || !Array.isArray(visto.itens) || typeof visto.total !== 'number' || !Number.isFinite(visto.total)
    || visto.itens.some((x) => !x || typeof x.qtd !== 'number' || !Number.isFinite(x.qtd) || typeof x.preco !== 'number' || !Number.isFinite(x.preco));
  if (forma) throw new ErroCusto(400, 'pedido', 'O pedido do fechamento está em formato errado.');
  const mudou = () => new ErroCusto(409, 'numeros', 'Os números mudaram: confira o antes e o depois.', { calculado: resumo(calc) });
  if (visto.itens.length !== calc.itens.length) throw mudou();
  calc.itens.forEach((it, i) => {
    const v = visto.itens[i];
    if (escala(v.qtd, 3) !== escala(it.qtd, 3) || escala(v.preco, 4) !== escala(it.preco, 4)) throw mudou();
  });
  const vt = escala(visto.total, 2), ct = escala(calc.total, 2);
  if (vt === null || ct === null) throw mudou();
  const dif = vt > ct ? vt - ct : ct - vt;
  if (dif > BigInt(calc.itens.length + 1)) throw mudou();
}

// ---------------- documento e lista sem dinheiro ----------------
// o previsto atual do projeto: o documento com substituidoPor nulo, ou null
function atualDe(col, projetoId) {
  for (const id of Object.keys(col || {})) {
    const doc = col[id];
    if (doc && doc.projetoId === projetoId && doc.substituidoPor == null) return { id, doc };
  }
  return null;
}
function doProjeto(col, projetoId) {
  return Object.keys(col || {}).filter((id) => col[id] && col[id].projetoId === projetoId);
}
// o documento novo (set) e, se havia um atual, a marca nele (update só com substituidoPor). Não muda o atual.
function montar(o) {
  const { calc, projeto, projetoId, atual, id, motivo, agora, por, desenho, arquivo } = o;
  const perda = o.perda !== undefined ? o.perda : calc.rascunho.perda;
  const folga = o.folga !== undefined ? o.folga : calc.rascunho.folga;
  const n = atual ? (Number(atual.doc.n) || 0) + 1 : 1;
  const valor = projeto && typeof projeto.valor === 'number' && Number.isFinite(projeto.valor) ? projeto.valor : null;
  const doc = {
    projetoId, n, fechadoEm: agora, fechadoPor: por,
    motivo: atual ? String(motivo || '') : '',
    substitui: atual ? atual.id : null,
    substituidoPor: null,
    desenho: desenho || null,
    arquivo: arquivo || null,
    perda, folga,
    itens: calc.itens,
    materiais: calc.materiais,
    maoObra: calc.maoObra,
    total: calc.total,
    valorProjeto: valor,
    incompleto: calc.incompleto,
  };
  const ops = [{ op: 'set', coll: 'custosPrevistos', id, data: doc }];
  if (atual) ops.push({ op: 'update', coll: 'custosPrevistos', id: atual.id, data: { substituidoPor: id } });
  return { ops };
}
// só os campos listados, e só valor simples (texto, número, verdadeiro/falso ou nulo): o resto não sai
function simples(o, campos) {
  if (!o || typeof o !== 'object') return null;
  const out = {};
  for (const k of campos) { const v = o[k]; out[k] = v === undefined || (v !== null && typeof v === 'object') ? null : v; }
  return out;
}
// o que sai para quem não tem proj.custo: lista fechada. Nada de preço, total, nota, motivo, valor do projeto
// nem a conta de mão de obra. Documento já substituído: null.
function semDinheiro(doc) {
  if (!doc || doc.substituidoPor != null) return null;
  const inc = doc.incompleto || {};
  const itens = (doc.itens || []).filter((x) => x.compra === true).map((x) => {
    const o = {
      n: x.n, desc: x.desc, tipo: x.tipo, origem: x.origem, materialId: x.materialId, material: x.material, un: x.un,
      chapa: simples(x.chapa, ['comprimento', 'largura']),
      base: x.base ? { area: x.base.area, metros: x.base.metros, pecas: x.base.pecas } : null,
      qtd: x.qtd, qtdManual: x.qtdManual, fornecedor: x.fornecedor,
    };
    if (x.precoOrigem === 'sem') o.semPreco = true;
    return o;
  });
  return {
    projetoId: doc.projetoId, n: doc.n, fechadoEm: doc.fechadoEm, fechadoPor: doc.fechadoPor,
    substitui: doc.substitui ?? null, substituidoPor: null,
    desenho: simples(doc.desenho, ['versao', 'idGravacao', 'gravadoEm', 'enviadoEm']), arquivo: simples(doc.arquivo, ['nome', 'em', 'linhas']),
    perda: doc.perda, folga: doc.folga, v: doc.v ?? null,
    incompleto: { semMateria: inc.semMateria || 0, semPreco: inc.semPreco || 0 },
    foraDaLista: (doc.itens || []).filter((x) => x.compra !== true).length,
    itens,
  };
}

module.exports = { ErroCusto, escala, sanear, calcular, conferirVisto, atualDe, doProjeto, montar, semDinheiro };
