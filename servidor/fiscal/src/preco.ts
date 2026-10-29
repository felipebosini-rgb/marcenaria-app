import type { EntradaPreco, ParametrosST, ResultadoPreco } from './tipos.ts';

/**
 * Formação de preço e ICMS-ST, portada da planilha de referência
 * (abas "Preço de Venda SC" / "Preço de Venda Interestadual").
 *
 * Presumido e Real usam o mesmo cálculo de preço; a diferença entre eles está no
 * custo líquido de crédito, que chega pronto em `custoLiquido`.
 *
 * Atenção (a validar com o contador): na planilha, o ICMS próprio deduzido da ST
 * é calculado sobre o custo em presumido/real (custo ÷ (1 − ICMS) × ICMS) e sobre o
 * preço no Simples. Este código reproduz a planilha tal como está.
 */
export function formarPreco(e: EntradaPreco): ResultadoPreco {
  if (!(e.custoLiquido >= 0)) throw new RangeError('custoLiquido inválido');
  const simples = e.regime === 'simples';
  let valorMinimo: number;
  let preco: number;
  let ganho: number;
  let icmsProprioDeSt: (precoMercadoria: number) => number;
  let icmsNominal: number | undefined = e.st?.icmsNominal;

  if (simples) {
    const s = e.simples;
    if (!s) throw new TypeError('parâmetros do Simples ausentes');
    valorMinimo = e.custoLiquido / (1 - s.aliquotaDas);
    preco = valorMinimo / (1 - (s.margem + s.comissao + s.frete));
    ganho = preco - valorMinimo - s.frete * valorMinimo - s.comissao * preco;
    icmsProprioDeSt = (p) => (s.deducaoIcmsProprio === 'parcela_das' && !s.icmsForaDoDas ? p * s.icmsNoDas : p * (icmsNominal ?? 0));
  } else {
    const c = e.cenario;
    if (!c) throw new TypeError('cenário de venda ausente');
    const k = e.custoLiquido;
    const icmsProprio = (k / (1 - c.icms)) * c.icms;
    valorMinimo = k + k * c.pis + k * c.cofins + icmsProprio + k * c.ipi;
    preco = valorMinimo / (1 - (c.margem + c.comissao + c.frete));
    ganho = preco - valorMinimo - c.frete * valorMinimo - c.comissao * preco;
    icmsProprioDeSt = () => icmsProprio;
  }

  const r: ResultadoPreco = { valorMinimo, preco, ganho, icmsProprioSt: 0, baseSt: 0, icmsSt: 0, precoComSt: preco };
  if (!e.st) return r;

  const st = e.st;
  r.baseSt = baseSt(st, preco);
  r.icmsProprioSt = icmsProprioDeSt(preco);
  r.icmsSt = r.baseSt * st.icmsNominal - r.icmsProprioSt;
  r.precoComSt = preco + r.icmsSt;

  if (e.creditoPresumido !== undefined && !simples) {
    const cp = e.creditoPresumido;
    const icmsComCredito = (e.custoLiquido / (1 - cp)) * cp;
    const icmsStComCredito = r.baseSt * cp - icmsComCredito;
    r.presumido = {
      icmsComCredito,
      icmsStComCredito,
      precoComCredito: preco - icmsComCredito,
      precoComStComCredito: r.precoComSt - icmsStComCredito - icmsComCredito,
    };
  }
  return r;
}

export function baseSt(st: ParametrosST, preco: number): number {
  return st.base === 'mva' ? preco * (1 + st.mva) : st.pauta;
}
