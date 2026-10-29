export type Regime = 'simples' | 'presumido' | 'real';

/** Alíquotas de um cenário de venda (aba "Cenários de Venda" da planilha). Valores em fração: 0,25 = 25%. */
export interface CenarioVenda {
  pis: number;
  cofins: number;
  icms: number;
  ipi: number;
  comissao: number;
  frete: number;
  margem: number;
}

/** Base da substituição tributária: pauta fiscal (R$/un) ou preço × (1 + MVA). */
export interface ParametrosST {
  base: 'pauta' | 'mva';
  /** Pauta fiscal em R$/un. Usada quando base = 'pauta'. */
  pauta: number;
  /** Margem de valor agregado em fração (1,4 = 140%). Usada quando base = 'mva'. */
  mva: number;
  /** ICMS nominal da operação (base da ST). */
  icmsNominal: number;
}

export interface ParametrosSimples {
  /** Alíquota efetiva total do DAS que entra no preço (já sem o ICMS quando ele é pago fora do DAS). */
  aliquotaDas: number;
  /** Parcela do ICMS dentro do DAS (fração do preço). */
  icmsNoDas: number;
  comissao: number;
  frete: number;
  margem: number;
  /** 'nominal' deduz o ICMS próprio pela alíquota nominal; 'parcela_das' só pela parcela paga no DAS. */
  deducaoIcmsProprio: 'nominal' | 'parcela_das';
  /** True quando o ICMS é recolhido fora do DAS (6ª faixa ou acima do sublimite). */
  icmsForaDoDas: boolean;
}

export interface EntradaPreco {
  regime: Regime;
  /** Custo líquido de crédito, R$/un. */
  custoLiquido: number;
  /** Obrigatório em presumido e real. */
  cenario?: CenarioVenda;
  /** Obrigatório em simples. */
  simples?: ParametrosSimples;
  /** Sem st, o resultado traz só o preço da mercadoria. */
  st?: ParametrosST;
  /** Crédito presumido de ICMS (ex.: 0,13 em SC). Não se aplica ao Simples. */
  creditoPresumido?: number;
}

export interface ResultadoPreco {
  valorMinimo: number;
  preco: number;
  ganho: number;
  icmsProprioSt: number;
  baseSt: number;
  icmsSt: number;
  precoComSt: number;
  presumido?: {
    icmsComCredito: number;
    icmsStComCredito: number;
    precoComCredito: number;
    precoComStComCredito: number;
  };
}
