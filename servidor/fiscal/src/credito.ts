import type { Regime } from './tipos.ts';

/** Perfil tributário de uma compra (aba "Parâmetros" da planilha): alíquotas de crédito em fração sobre a base. */
export interface PerfilCredito {
  pis: number;
  cofins: number;
  ipi: number;
  icms: number;
}

/** Créditos em R$ lidos diretamente da nota ("Manual (NF)" na planilha). */
export type CreditosDaNota = PerfilCredito;

export interface EntradaCompra {
  regime: Regime;
  quantidade: number;
  /** Total da linha na nota (R$), com IPI, frete e ST quando for o caso. */
  totalNota: number;
  /** Base de cálculo usada nos créditos (BC do ICMS na planilha). */
  baseCalculo: number;
  /** Alíquotas do perfil, ou valores em R$ da própria nota. */
  credito: { tipo: 'perfil'; perfil: PerfilCredito } | { tipo: 'nota'; valores: CreditosDaNota };
}

export interface ResultadoCompra {
  pis: number;
  cofins: number;
  ipi: number;
  icms: number;
  totalCreditos: number;
  custoLiquidoTotal: number;
  custoLiquidoUnitario: number;
}

/**
 * Custo líquido de crédito de uma linha de compra, como na aba "Custo matérias primas":
 * - PIS e COFINS geram crédito só no Lucro Real;
 * - IPI e ICMS geram crédito em Presumido e Real (nunca no Simples);
 * - custo líquido = (total da nota − créditos) ÷ quantidade.
 */
export function custoLiquidoCompra(e: EntradaCompra): ResultadoCompra {
  if (!(e.quantidade > 0)) throw new RangeError('quantidade deve ser maior que zero');
  if (!(e.totalNota >= 0)) throw new RangeError('totalNota inválido');
  const valor = (campo: keyof PerfilCredito): number =>
    e.credito.tipo === 'nota' ? e.credito.valores[campo] : e.baseCalculo * e.credito.perfil[campo];
  const real = e.regime === 'real';
  const comCredito = e.regime !== 'simples';
  const pis = real ? valor('pis') : 0;
  const cofins = real ? valor('cofins') : 0;
  const ipi = comCredito ? valor('ipi') : 0;
  const icms = comCredito ? valor('icms') : 0;
  const totalCreditos = pis + cofins + ipi + icms;
  const custoLiquidoTotal = e.totalNota - totalCreditos;
  return { pis, cofins, ipi, icms, totalCreditos, custoLiquidoTotal, custoLiquidoUnitario: custoLiquidoTotal / e.quantidade };
}
