/**
 * Leitor mínimo de NF-e (XML 4.00) para a escrita de entradas.
 * Não usa dependências nem resolve entidades: XML com DOCTYPE ou ENTITY é recusado.
 */
export interface ItemNfe {
  numero: number;
  descricao: string;
  ncm: string;
  cfop: string;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  valorProduto: number;
  frete: number;
  seguro: number;
  desconto: number;
  outras: number;
  icms: { cst: string; base: number; valor: number; valorSt: number };
  ipi: { base: number; valor: number };
  pis: { base: number; valor: number };
  cofins: { base: number; valor: number };
  /** Produto + frete + seguro + outras − desconto + IPI + ICMS-ST: o custo de aquisição na nota. */
  totalItem: number;
}

export interface Nfe {
  chave: string;
  numero: string;
  emissao: string;
  emitenteCnpj: string;
  emitenteNome: string;
  destinatarioCnpj: string;
  itens: ItemNfe[];
}

const tag = (xml: string, nome: string): string | undefined => {
  const m = new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`).exec(xml);
  return m ? m[1] : undefined;
};
const texto = (xml: string, nome: string): string => decodificar(tag(xml, nome) ?? '').trim();
const numero = (xml: string, nome: string): number => {
  const v = tag(xml, nome);
  if (v === undefined) return 0;
  const n = Number(v.trim());
  if (!Number.isFinite(n)) throw new Error(`NF-e inválida: <${nome}> não é número`);
  return n;
};
const decodificar = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!);

export function lerNfe(xml: string): Nfe {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('NF-e recusada: XML com DOCTYPE/ENTITY');
  const limpo = xml.replace(/<(\/?)[A-Za-z0-9_]+:/g, '<$1');
  const inf = /<infNFe(?:\s[^>]*)?>([\s\S]*?)<\/infNFe>/.exec(limpo);
  if (!inf) throw new Error('NF-e inválida: infNFe não encontrado');
  const idMatch = /<infNFe[^>]*\sId="NFe([0-9A-Z]{44})"/.exec(limpo);
  const corpo = inf[1];
  const emit = tag(corpo, 'emit') ?? '';
  const dest = tag(corpo, 'dest') ?? '';
  const itens: ItemNfe[] = [];
  const reDet = /<det\s+nItem="(\d+)"[^>]*>([\s\S]*?)<\/det>/g;
  for (let m = reDet.exec(corpo); m; m = reDet.exec(corpo)) {
    const det = m[2];
    const prod = tag(det, 'prod') ?? '';
    const imposto = tag(det, 'imposto') ?? '';
    const icmsBloco = tag(imposto, 'ICMS') ?? '';
    const ipiBloco = tag(imposto, 'IPI') ?? '';
    const pisBloco = tag(imposto, 'PIS') ?? '';
    const cofinsBloco = tag(imposto, 'COFINS') ?? '';
    const item: ItemNfe = {
      numero: Number(m[1]),
      descricao: texto(prod, 'xProd'),
      ncm: texto(prod, 'NCM'),
      cfop: texto(prod, 'CFOP'),
      unidade: texto(prod, 'uCom'),
      quantidade: numero(prod, 'qCom'),
      valorUnitario: numero(prod, 'vUnCom'),
      valorProduto: numero(prod, 'vProd'),
      frete: numero(prod, 'vFrete'),
      seguro: numero(prod, 'vSeg'),
      desconto: numero(prod, 'vDesc'),
      outras: numero(prod, 'vOutro'),
      icms: { cst: texto(icmsBloco, 'CST') || texto(icmsBloco, 'CSOSN'), base: numero(icmsBloco, 'vBC'), valor: numero(icmsBloco, 'vICMS'), valorSt: numero(icmsBloco, 'vICMSST') },
      ipi: { base: numero(ipiBloco, 'vBC'), valor: numero(ipiBloco, 'vIPI') },
      pis: { base: numero(pisBloco, 'vBC'), valor: numero(pisBloco, 'vPIS') },
      cofins: { base: numero(cofinsBloco, 'vBC'), valor: numero(cofinsBloco, 'vCOFINS') },
      totalItem: 0,
    };
    item.totalItem = item.valorProduto + item.frete + item.seguro + item.outras - item.desconto + item.ipi.valor + item.icms.valorSt;
    itens.push(item);
  }
  if (itens.length === 0) throw new Error('NF-e inválida: sem itens');
  return {
    chave: idMatch?.[1] ?? '',
    numero: texto(tag(corpo, 'ide') ?? '', 'nNF'),
    emissao: texto(tag(corpo, 'ide') ?? '', 'dhEmi'),
    emitenteCnpj: texto(emit, 'CNPJ'),
    emitenteNome: texto(emit, 'xNome'),
    destinatarioCnpj: texto(dest, 'CNPJ'),
    itens,
  };
}
