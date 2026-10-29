/** Anexo II do Simples Nacional (indústria), LC 123/2006 com LC 155/2016. Valores da planilha de referência; conferir com a tabela vigente. */
export interface FaixaSimples {
  ate: number;
  nominal: number;
  deduzir: number;
  /** Partilha em fração da alíquota efetiva. */
  partilha: { irpj: number; csll: number; cofins: number; pis: number; cpp: number; ipi: number; icms: number };
}

const P = { irpj: 0.055, csll: 0.035, cofins: 0.1151, pis: 0.0249, cpp: 0.375, ipi: 0.075, icms: 0.32 };
const P6 = { irpj: 0.085, csll: 0.075, cofins: 0.2096, pis: 0.0454, cpp: 0.235, ipi: 0.35, icms: 0 };

export const ANEXO_II: readonly FaixaSimples[] = [
  { ate: 180_000, nominal: 0.045, deduzir: 0, partilha: P },
  { ate: 360_000, nominal: 0.078, deduzir: 5_940, partilha: P },
  { ate: 720_000, nominal: 0.1, deduzir: 13_860, partilha: P },
  { ate: 1_800_000, nominal: 0.112, deduzir: 22_500, partilha: P },
  { ate: 3_600_000, nominal: 0.147, deduzir: 85_500, partilha: P },
  { ate: 4_800_000, nominal: 0.3, deduzir: 720_000, partilha: P6 },
];

export const LIMITE_SIMPLES = 4_800_000;
export const SUBLIMITE_ESTADUAL = 3_600_000;

export function faixaSimples(rbt12: number): FaixaSimples {
  if (!(rbt12 > 0)) throw new RangeError('RBT12 deve ser maior que zero');
  if (rbt12 > LIMITE_SIMPLES) throw new RangeError('RBT12 acima do limite do Simples Nacional');
  return ANEXO_II.find((f) => rbt12 <= f.ate)!;
}

/** Alíquota efetiva = (RBT12 × nominal − parcela a deduzir) ÷ RBT12. */
export function aliquotaEfetiva(rbt12: number): number {
  const f = faixaSimples(rbt12);
  return (rbt12 * f.nominal - f.deduzir) / rbt12;
}

export interface PartilhaDas {
  efetiva: number;
  irpj: number;
  csll: number;
  cofins: number;
  pis: number;
  cpp: number;
  ipi: number;
  icms: number;
  /** Alíquota que entra na formação do preço: a efetiva, sem o ICMS quando ele é pago fora do DAS. */
  aliquotaNoPreco: number;
  icmsForaDoDas: boolean;
}

/**
 * Partilha do DAS pela faixa do RBT12. O ICMS sai do DAS na 6ª faixa e
 * acima do sublimite estadual (ou quando forçado por `icmsForaDoDas`).
 */
export function partilhaDas(rbt12: number, opcoes: { icmsForaDoDas?: boolean; aliquotaFixa?: number } = {}): PartilhaDas {
  const f = faixaSimples(rbt12);
  const efetiva = opcoes.aliquotaFixa ?? aliquotaEfetiva(rbt12);
  const fora = opcoes.icmsForaDoDas ?? (f === ANEXO_II[5] || rbt12 > SUBLIMITE_ESTADUAL);
  const p = f.partilha;
  const icms = efetiva * p.icms;
  return {
    efetiva,
    irpj: efetiva * p.irpj,
    csll: efetiva * p.csll,
    cofins: efetiva * p.cofins,
    pis: efetiva * p.pis,
    cpp: efetiva * p.cpp,
    ipi: efetiva * p.ipi,
    icms,
    aliquotaNoPreco: fora ? efetiva - icms : efetiva,
    icmsForaDoDas: fora,
  };
}
