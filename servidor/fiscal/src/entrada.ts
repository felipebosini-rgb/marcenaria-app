import { custoLiquidoCompra } from './credito.ts';
import type { PerfilCredito } from './credito.ts';
import type { Nfe } from './nfe.ts';
import type { Regime } from './tipos.ts';

/** Perfil tributário de compra, versionado por vigência (datas ISO AAAA-MM-DD, fim exclusivo). */
export interface PerfilCompra {
  id: string;
  nome: string;
  /** 'perfil' usa as alíquotas × base; 'nota' usa os valores destacados na NF-e. */
  modo: 'perfil' | 'nota';
  aliquotas: PerfilCredito;
  vigenciaInicio: string;
  vigenciaFim?: string;
}

/** Escolhe a versão do perfil vigente na data. Erra se não houver ou se houver mais de uma. */
export function perfilVigente(perfis: readonly PerfilCompra[], id: string, data: string): PerfilCompra {
  const dia = data.slice(0, 10);
  const achados = perfis.filter((p) => p.id === id && p.vigenciaInicio <= dia && (!p.vigenciaFim || dia < p.vigenciaFim));
  if (achados.length === 0) throw new Error(`perfil ${id} sem vigência em ${dia}`);
  if (achados.length > 1) throw new Error(`perfil ${id} com vigências sobrepostas em ${dia}`);
  return achados[0];
}

/** Escolha feita pelo usuário para cada item da nota: pré-preenchida pelo sistema, sempre editável. */
export interface VinculoItem {
  produtoId: string;
  perfilId: string;
  /** Lote que a entrada cria ou alimenta. Obrigatório. */
  lote: string;
}

export interface EntradaEstoque {
  /** Chave de idempotência: a mesma chave não pode entrar duas vezes. */
  chaveUnica: string;
  nfeChave: string;
  itemNumero: number;
  produtoId: string;
  lote: string;
  quantidade: number;
  unidade: string;
  totalNota: number;
  creditos: { pis: number; cofins: number; ipi: number; icms: number; total: number };
  custoLiquidoUnitario: number;
  perfil: { id: string; versaoInicio: string };
}

/**
 * Transforma os itens de uma NF-e de compra em entradas de estoque por lote, com custo líquido de crédito.
 * Todos os itens precisam ter vínculo; entradas já registradas (mesma chave única) são recusadas.
 */
export function entradasDaNfe(
  nfe: Nfe,
  vinculos: Readonly<Record<number, VinculoItem>>,
  regime: Regime,
  perfis: readonly PerfilCompra[],
  jaRegistradas: ReadonlySet<string> = new Set(),
): EntradaEstoque[] {
  if (!nfe.chave) throw new Error('NF-e sem chave de acesso');
  const faltando = nfe.itens.filter((i) => !vinculos[i.numero]).map((i) => i.numero);
  if (faltando.length) throw new Error(`itens sem vínculo: ${faltando.join(', ')}`);
  const data = nfe.emissao.slice(0, 10);
  return nfe.itens.map((item) => {
    const v = vinculos[item.numero];
    if (!v.lote.trim()) throw new Error(`item ${item.numero} sem lote`);
    const chaveUnica = `${nfe.chave}:${item.numero}`;
    if (jaRegistradas.has(chaveUnica)) throw new Error(`entrada já registrada: ${chaveUnica}`);
    const perfil = perfilVigente(perfis, v.perfilId, data);
    const base = item.icms.base || item.valorProduto;
    const r = custoLiquidoCompra({
      regime,
      quantidade: item.quantidade,
      totalNota: item.totalItem,
      baseCalculo: base,
      credito:
        perfil.modo === 'nota'
          ? { tipo: 'nota', valores: { pis: item.pis.valor, cofins: item.cofins.valor, ipi: item.ipi.valor, icms: item.icms.valor } }
          : { tipo: 'perfil', perfil: perfil.aliquotas },
    });
    return {
      chaveUnica,
      nfeChave: nfe.chave,
      itemNumero: item.numero,
      produtoId: v.produtoId,
      lote: v.lote.trim(),
      quantidade: item.quantidade,
      unidade: item.unidade,
      totalNota: item.totalItem,
      creditos: { pis: r.pis, cofins: r.cofins, ipi: r.ipi, icms: r.icms, total: r.totalCreditos },
      custoLiquidoUnitario: r.custoLiquidoUnitario,
      perfil: { id: perfil.id, versaoInicio: perfil.vigenciaInicio },
    };
  });
}
