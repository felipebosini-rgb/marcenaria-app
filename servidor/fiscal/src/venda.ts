import type { CenarioVenda, ParametrosST, Regime } from './tipos.ts';

const centavos = (v: number): number => Math.round((v + Number.EPSILON) * 100) / 100;

// ---------- lotes e baixa FEFO ----------

export interface LoteEstoque {
  lote: string;
  produtoId: string;
  saldo: number;
  /** AAAA-MM-DD. */
  validade: string;
  /** 'liberado' é o único que pode ser faturado: quarentena e reprovado vêm do controle de qualidade. */
  status: 'liberado' | 'quarentena' | 'reprovado';
}

export interface Alocacao {
  lote: string;
  quantidade: number;
}

/** Aloca a quantidade pelos lotes liberados e não vencidos, primeiro o que vence primeiro (FEFO). */
export function alocarFefo(lotes: readonly LoteEstoque[], produtoId: string, quantidade: number, data: string): Alocacao[] {
  if (!(quantidade > 0)) throw new RangeError('quantidade deve ser maior que zero');
  const dia = data.slice(0, 10);
  const candidatos = lotes
    .filter((l) => l.produtoId === produtoId && l.status === 'liberado' && l.saldo > 0 && l.validade >= dia)
    .sort((a, b) => a.validade.localeCompare(b.validade) || a.lote.localeCompare(b.lote));
  let falta = quantidade;
  const r: Alocacao[] = [];
  for (const l of candidatos) {
    if (falta <= 0) break;
    const q = Math.min(l.saldo, falta);
    r.push({ lote: l.lote, quantidade: q });
    falta -= q;
  }
  if (falta > 1e-9) throw new Error(`estoque liberado insuficiente para ${produtoId}: faltam ${falta}`);
  return r;
}

// ---------- parcelas ----------

export interface Parcela {
  numero: number;
  vencimento: string;
  valor: number;
}

function somarDias(data: string, dias: number): string {
  const d = new Date(`${data.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** Divide o total em parcelas em centavos; a diferença de arredondamento fica na última. */
export function gerarParcelas(total: number, emissao: string, prazosEmDias: readonly number[]): Parcela[] {
  if (prazosEmDias.length === 0) throw new RangeError('informe ao menos um prazo');
  const totalCent = Math.round(total * 100);
  const base = Math.floor(totalCent / prazosEmDias.length);
  return prazosEmDias.map((dias, i) => {
    const ultima = i === prazosEmDias.length - 1;
    const cent = ultima ? totalCent - base * (prazosEmDias.length - 1) : base;
    return { numero: i + 1, vencimento: somarDias(emissao, dias), valor: cent / 100 };
  });
}

// ---------- venda faturada ----------

export interface ImpostosItem {
  pis: number;
  cofins: number;
  icms: number;
  ipi: number;
  baseSt: number;
  icmsSt: number;
}

export interface ItemPedido {
  produtoId: string;
  quantidade: number;
  precoUnitario: number;
  /** Cenário de venda e ST pré-preenchem os impostos; ambos continuam editáveis na venda. */
  cenario?: CenarioVenda;
  st?: ParametrosST;
}

export interface ItemVenda {
  produtoId: string;
  quantidade: number;
  precoUnitario: number;
  total: number;
  lotes: Alocacao[];
  impostos: ImpostosItem;
}

export interface Alteracao {
  item: number;
  campo: string;
  valorSugerido: number;
  valorFinal: number;
  usuario: string;
  em: string;
}

export interface Cliente {
  id: string;
  bloqueado?: boolean;
  limiteCredito?: number;
  saldoDevedor?: number;
}

export interface VendaFaturada {
  clienteId: string;
  emissao: string;
  itens: ItemVenda[];
  parcelas: Parcela[];
  total: number;
  /** Alertas de crédito e inadimplência; a empresa decide se emite. */
  avisos: string[];
  alteracoes: Alteracao[];
}

export interface EntradaVenda {
  regime: Regime;
  cliente: Cliente;
  emissao: string;
  itens: readonly ItemPedido[];
  prazosEmDias: readonly number[];
  lotes: readonly LoteEstoque[];
  /** 'bloquear' recusa a venda de cliente bloqueado ou acima do limite; 'avisar' só registra o aviso. */
  politicaCredito?: 'bloquear' | 'avisar';
}

/** Impostos sugeridos para um item: PIS/COFINS/ICMS/IPI pelo cenário (Presumido e Real) e ICMS-ST por pauta ou MVA. */
export function impostosSugeridos(regime: Regime, item: ItemPedido): ImpostosItem {
  const total = item.quantidade * item.precoUnitario;
  const c = item.cenario;
  const base = regime !== 'simples' && c ? total : 0;
  const imp: ImpostosItem = {
    pis: centavos(base * (c?.pis ?? 0)),
    cofins: centavos(base * (c?.cofins ?? 0)),
    icms: centavos(base * (c?.icms ?? 0)),
    ipi: centavos(base * (c?.ipi ?? 0)),
    baseSt: 0,
    icmsSt: 0,
  };
  if (item.st) {
    const baseUnit = item.st.base === 'mva' ? item.precoUnitario * (1 + item.st.mva) : item.st.pauta;
    imp.baseSt = centavos(baseUnit * item.quantidade);
    imp.icmsSt = centavos(Math.max(0, imp.baseSt * item.st.icmsNominal - total * item.st.icmsNominal));
  }
  return imp;
}

/** Monta a venda faturada: último passo antes da NF, com lotes, parcelas e impostos pré-preenchidos. */
export function montarVendaFaturada(e: EntradaVenda): VendaFaturada {
  if (e.itens.length === 0) throw new RangeError('pedido sem itens');
  const politica = e.politicaCredito ?? 'avisar';
  const avisos: string[] = [];
  const itens: ItemVenda[] = e.itens.map((i) => {
    if (!(i.precoUnitario >= 0)) throw new RangeError('precoUnitario inválido');
    return {
      produtoId: i.produtoId,
      quantidade: i.quantidade,
      precoUnitario: i.precoUnitario,
      total: centavos(i.quantidade * i.precoUnitario),
      lotes: alocarFefo(e.lotes, i.produtoId, i.quantidade, e.emissao),
      impostos: impostosSugeridos(e.regime, i),
    };
  });
  const total = centavos(itens.reduce((s, i) => s + i.total + i.impostos.icmsSt + i.impostos.ipi, 0));
  const c = e.cliente;
  if (c.bloqueado) avisos.push('cliente bloqueado');
  if (c.limiteCredito !== undefined && (c.saldoDevedor ?? 0) + total > c.limiteCredito) avisos.push('limite de crédito excedido');
  if (avisos.length && politica === 'bloquear') throw new Error(`venda recusada: ${avisos.join('; ')}`);
  return { clienteId: c.id, emissao: e.emissao, itens, parcelas: gerarParcelas(total, e.emissao, e.prazosEmDias), total, avisos, alteracoes: [] };
}

/** Altera um imposto de um item e registra a alteração (valor sugerido, valor final, quem e quando). */
export function editarImposto(v: VendaFaturada, item: number, campo: keyof ImpostosItem, valor: number, usuario: string, em: string): VendaFaturada {
  const alvo = v.itens[item];
  if (!alvo) throw new RangeError('item inexistente');
  if (!(valor >= 0)) throw new RangeError('valor inválido');
  const sugerido = alvo.impostos[campo];
  if (sugerido === valor) return v;
  const itens = v.itens.map((it, i) => (i === item ? { ...it, impostos: { ...it.impostos, [campo]: valor } } : it));
  const total = centavos(itens.reduce((s, i) => s + i.total + i.impostos.icmsSt + i.impostos.ipi, 0));
  return {
    ...v,
    itens,
    total,
    parcelas: gerarParcelas(total, v.emissao, v.parcelas.map((p) => diasEntre(v.emissao, p.vencimento))),
    alteracoes: [...v.alteracoes, { item, campo, valorSugerido: sugerido, valorFinal: valor, usuario, em }],
  };
}

function diasEntre(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

