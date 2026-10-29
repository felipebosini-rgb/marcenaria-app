/**
 * Distribuição de DF-e (Ambiente Nacional): as NF-e emitidas contra o CNPJ da empresa, com resumos e eventos.
 * Regras do serviço: no máximo 50 documentos por chamada, sempre a partir do último NSU recebido, e uma hora de
 * espera quando não há mais nada (137 ou ultNSU = maxNSU). Fora disso a RFB responde 656 e bloqueia o CNPJ por uma hora.
 */
import { gunzipSync } from 'node:zlib';
import { normalizarCnpj } from './nfe-xml.ts';

const NS = 'http://www.portalfiscal.inf.br/nfe';
const tag = (xml: string, nome: string): string | undefined => new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1];
const nsu15 = (n: string | number, nome: string): string => {
  const v = String(n);
  if (!/^\d{1,15}$/.test(v)) throw new RangeError(`${nome} deve ter de 1 a 15 dígitos`);
  return v.padStart(15, '0');
};

interface Base {
  ambiente: 1 | 2;
  cnpj: string;
  /** UF do autor da consulta (opcional). */
  cUFAutor?: string;
}

function cabecalho(d: Base): string {
  return `<tpAmb>${d.ambiente}</tpAmb>${d.cUFAutor ? `<cUFAutor>${d.cUFAutor}</cUFAutor>` : ''}<CNPJ>${normalizarCnpj(d.cnpj, 'cnpj')}</CNPJ>`;
}
const envolver = (d: Base, consulta: string): string => `<distDFeInt xmlns="${NS}" versao="1.01">${cabecalho(d)}${consulta}</distDFeInt>`;

/** Documentos com NSU maior que `ultNSU` (use 0 na primeira vez e depois o ultNSU devolvido). */
export const distPorUltNsu = (d: Base & { ultNSU: string | number }): string => envolver(d, `<distNSU><ultNSU>${nsu15(d.ultNSU, 'ultNSU')}</ultNSU></distNSU>`);
/** Um NSU específico, para preencher falhas na sequência. Limite de 20 consultas por hora. */
export const distPorNsu = (d: Base & { nsu: string | number }): string => envolver(d, `<consNSU><NSU>${nsu15(d.nsu, 'nsu')}</NSU></consNSU>`);
/** Só a NF-e (sem eventos) de uma chave em que a empresa é destinatária, transportadora ou autorizada. Limite de 20 por hora. */
export function distPorChave(d: Base & { chave: string }): string {
  if (!/^\d{44}$/.test(d.chave)) throw new RangeError('chave inválida');
  return envolver(d, `<consChNFe><chNFe>${d.chave}</chNFe></consChNFe>`);
}

export type TipoDocumentoDfe = 'resNFe' | 'procNFe' | 'resEvento' | 'procEventoNFe' | 'outro';

export interface DocumentoDfe {
  nsu: string;
  /** Nome do schema informado pela RFB, ex.: resNFe_v1.01.xsd. */
  schema: string;
  tipo: TipoDocumentoDfe;
  /** XML já descompactado. */
  xml: string;
}
export interface RetornoDistDfe {
  cStat: string;
  xMotivo: string;
  ultNSU: string;
  maxNSU: string;
  documentos: DocumentoDfe[];
}

const tipoDoSchema = (schema: string): TipoDocumentoDfe => {
  const nome = schema.split(/[_.]/)[0];
  return nome === 'resNFe' || nome === 'procNFe' || nome === 'resEvento' || nome === 'procEventoNFe' ? nome : 'outro';
};

export function lerRetornoDistDfe(xml: string): RetornoDistDfe {
  const cab = /<retDistDFeInt\b[\s\S]*?(?=<loteDistDFeInt|<\/retDistDFeInt>)/.exec(xml)?.[0] ?? xml;
  const documentos = [...xml.matchAll(/<docZip\b([^>]*)>([^<]*)<\/docZip>/g)].map((m) => {
    const nsu = /\bNSU="(\d+)"/.exec(m[1])?.[1] ?? '';
    const schema = /\bschema="([^"]+)"/.exec(m[1])?.[1] ?? '';
    return { nsu, schema, tipo: tipoDoSchema(schema), xml: gunzipSync(Buffer.from(m[2], 'base64')).toString('utf8') };
  });
  return { cStat: tag(cab, 'cStat') ?? '', xMotivo: tag(cab, 'xMotivo') ?? '', ultNSU: tag(cab, 'ultNSU') ?? '', maxNSU: tag(cab, 'maxNSU') ?? '', documentos };
}

/** 138 = há documentos; 137 = nenhum documento localizado. */
export const temDocumentos = (cStat: string): boolean => cStat === '138';

/**
 * Quando se pode consultar de novo: uma hora após 137, 656 (consumo indevido) ou quando ultNSU alcançou maxNSU;
 * senão há mais documentos e pode seguir logo.
 */
export function proximaConsulta(r: Pick<RetornoDistDfe, 'cStat' | 'ultNSU' | 'maxNSU'>, agora: Date = new Date()): Date {
  const espera = r.cStat === '137' || r.cStat === '656' || r.ultNSU === r.maxNSU;
  return espera ? new Date(agora.getTime() + 3600_000) : agora;
}

export interface ResumoNfe {
  chave: string;
  /** CNPJ ou CPF do emitente. */
  documentoEmitente: string;
  nomeEmitente: string;
  ie?: string;
  dhEmi: string;
  /** 0 = entrada, 1 = saída. */
  tipo: 0 | 1;
  valor: number;
  protocolo: string;
  /** 1 = autorizada, 2 = denegada, 3 = cancelada. */
  situacao: 1 | 2 | 3;
}

export function lerResumoNfe(xml: string): ResumoNfe {
  return {
    chave: tag(xml, 'chNFe') ?? '',
    documentoEmitente: tag(xml, 'CNPJ') ?? tag(xml, 'CPF') ?? '',
    nomeEmitente: tag(xml, 'xNome') ?? '',
    ie: tag(xml, 'IE'),
    dhEmi: tag(xml, 'dhEmi') ?? '',
    tipo: tag(xml, 'tpNF') === '0' ? 0 : 1,
    valor: Number(tag(xml, 'vNF') ?? 0),
    protocolo: tag(xml, 'nProt') ?? '',
    situacao: Number(tag(xml, 'cSitNFe') ?? 1) as 1 | 2 | 3,
  };
}

export interface ResumoEvento {
  chave: string;
  tipoEvento: string;
  descricao: string;
  sequencia: number;
  dhEvento: string;
  protocolo: string;
}

export function lerResumoEvento(xml: string): ResumoEvento {
  return {
    chave: tag(xml, 'chNFe') ?? '',
    tipoEvento: tag(xml, 'tpEvento') ?? '',
    descricao: tag(xml, 'xEvento') ?? tag(xml, 'descEvento') ?? '',
    sequencia: Number(tag(xml, 'nSeqEvento') ?? 1),
    dhEvento: tag(xml, 'dhEvento') ?? '',
    protocolo: tag(xml, 'nProt') ?? '',
  };
}
