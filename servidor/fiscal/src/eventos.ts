/**
 * Eventos da NF-e (cancelamento 110111, carta de correção 110110) e inutilização de numeração, nos leiautes
 * oficiais (schemas/eventos e schemas/nfe). Os XMLs saem sem Signature: assine com assinarEvento / assinarInutilizacao.
 */
import { normalizarCnpj } from './nfe-xml.ts';

const NS = 'http://www.portalfiscal.inf.br/nfe';
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const tag = (xml: string, nome: string): string | undefined => new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1];

/** Condição de uso da CCe, texto fixo do leiaute (versão sem acentos, também aceita pelo XSD). */
const COND_USO_CCE =
  'A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.';

export interface DadosEvento {
  ambiente: 1 | 2;
  /** Chave de acesso da NF-e (44 dígitos). */
  chave: string;
  /** CNPJ de quem registra o evento (o emitente). */
  cnpj: string;
  /** Data e hora com fuso, ex.: 2026-10-27T10:00:00-03:00. */
  dhEvento: string;
  /** Sequência do evento; só a CCe tem mais de uma (1 a 20). */
  sequencia?: number;
}

function texto(s: string, nome: string, min: number, max: number): string {
  const v = s.replace(/\s+/g, ' ').trim();
  if (v.length < min || v.length > max) throw new RangeError(`${nome} deve ter de ${min} a ${max} caracteres`);
  if (/[^ -ÿ]/.test(v)) throw new RangeError(`${nome} tem caractere fora do Latin-1`);
  return v;
}

function validar(d: DadosEvento): { cnpj: string; seq: number } {
  if (!/^\d{44}$/.test(d.chave)) throw new RangeError('chave inválida');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[-+]\d{2}:00$/.test(d.dhEvento)) throw new RangeError('dhEvento deve ter fuso, ex.: 2026-10-27T10:00:00-03:00');
  const seq = d.sequencia ?? 1;
  if (!Number.isInteger(seq) || seq < 1 || seq > 20) throw new RangeError('sequência do evento deve ir de 1 a 20');
  return { cnpj: normalizarCnpj(d.cnpj, 'cnpj'), seq };
}

/** Id do evento: "ID" + tipo (6) + chave (44) + sequência (2). */
export const idEvento = (tipo: string, chave: string, seq: number): string => `ID${tipo}${chave}${String(seq).padStart(2, '0')}`;

function evento(d: DadosEvento, tipo: string, det: string, seqFixa?: number, cOrgao = d.chave.slice(0, 2)): { xml: string; id: string } {
  const v = validar(seqFixa ? { ...d, sequencia: seqFixa } : d);
  const id = idEvento(tipo, d.chave, v.seq);
  const xml =
    `<evento xmlns="${NS}" versao="1.00"><infEvento Id="${id}"><cOrgao>${cOrgao}</cOrgao><tpAmb>${d.ambiente}</tpAmb>` +
    `<CNPJ>${v.cnpj}</CNPJ><chNFe>${d.chave}</chNFe><dhEvento>${d.dhEvento}</dhEvento><tpEvento>${tipo}</tpEvento>` +
    `<nSeqEvento>${v.seq}</nSeqEvento><verEvento>1.00</verEvento><detEvento versao="1.00">${det}</detEvento></infEvento></evento>`;
  return { xml, id };
}

/** Cancelamento (110111) de NF-e autorizada; `protocolo` é o nProt da autorização. */
export function gerarEventoCancelamento(d: DadosEvento & { protocolo: string; justificativa: string }): { xml: string; id: string } {
  if (!/^\d{15}$/.test(d.protocolo)) throw new RangeError('protocolo deve ter 15 dígitos');
  const just = texto(d.justificativa, 'justificativa', 15, 255);
  return evento(d, '110111', `<descEvento>Cancelamento</descEvento><nProt>${d.protocolo}</nProt><xJust>${esc(just)}</xJust>`, 1);
}

/** Carta de correção (110110). Não vale para valores, dados cadastrais que troquem as partes, nem datas. */
export function gerarEventoCce(d: DadosEvento & { correcao: string }): { xml: string; id: string } {
  const c = texto(d.correcao, 'correcao', 15, 1000);
  return evento(d, '110110', `<descEvento>Carta de Correcao</descEvento><xCorrecao>${esc(c)}</xCorrecao><xCondUso>${COND_USO_CCE}</xCondUso>`);
}

export type ManifestacaoTipo = 'ciencia' | 'confirmacao' | 'desconhecimento' | 'nao-realizada';

const MANIFESTACOES: Record<ManifestacaoTipo, { tipo: string; desc: string }> = {
  confirmacao: { tipo: '210200', desc: 'Confirmacao da Operacao' },
  ciencia: { tipo: '210210', desc: 'Ciencia da Operacao' },
  desconhecimento: { tipo: '210220', desc: 'Desconhecimento da Operacao' },
  'nao-realizada': { tipo: '210240', desc: 'Operacao nao Realizada' },
};

/**
 * Manifestação do destinatário (210200/210210/210220/210240). Quem assina e informa o CNPJ é o destinatário da NF-e,
 * e o evento vai ao Ambiente Nacional (cOrgao 91), não à SEFAZ da UF. "Operação não realizada" exige justificativa.
 */
export function gerarEventoManifestacao(d: DadosEvento & { manifestacao: ManifestacaoTipo; justificativa?: string }): { xml: string; id: string } {
  const m = MANIFESTACOES[d.manifestacao];
  if (!m) throw new RangeError('tipo de manifestação desconhecido');
  const xJust = d.manifestacao === 'nao-realizada' ? `<xJust>${esc(texto(d.justificativa ?? '', 'justificativa', 15, 255))}</xJust>` : '';
  if (d.manifestacao !== 'nao-realizada' && d.justificativa) throw new RangeError('só "operação não realizada" leva justificativa');
  return evento(d, m.tipo, `<descEvento>${m.desc}</descEvento>${xJust}`, undefined, '91');
}

/** Lote de eventos (até 20) já assinados. */
export function envEvento(idLote: number, eventosAssinados: string[]): string {
  if (!/^\d{1,15}$/.test(String(idLote))) throw new RangeError('idLote deve ter de 1 a 15 dígitos');
  if (eventosAssinados.length < 1 || eventosAssinados.length > 20) throw new RangeError('o lote leva de 1 a 20 eventos');
  return `<envEvento xmlns="${NS}" versao="1.00"><idLote>${idLote}</idLote>${eventosAssinados.join('')}</envEvento>`;
}

export interface DadosInutilizacao {
  ambiente: 1 | 2;
  cUF: string;
  /** Ano com 2 dígitos. */
  ano: number;
  cnpj: string;
  modelo?: 55 | 65;
  serie: number;
  numeroInicial: number;
  numeroFinal: number;
  justificativa: string;
}

/** Inutilização de faixa de numeração não usada. */
export function gerarInutilizacao(d: DadosInutilizacao): { xml: string; id: string } {
  if (!/^\d{2}$/.test(d.cUF)) throw new RangeError('cUF deve ter 2 dígitos');
  if (!Number.isInteger(d.ano) || d.ano < 0 || d.ano > 99) throw new RangeError('ano deve ter 2 dígitos');
  if (!Number.isInteger(d.serie) || d.serie < 0 || d.serie > 999) throw new RangeError('série deve ir de 0 a 999');
  for (const n of [d.numeroInicial, d.numeroFinal]) if (!Number.isInteger(n) || n < 1 || n > 999999999) throw new RangeError('número deve ir de 1 a 999999999');
  if (d.numeroFinal < d.numeroInicial) throw new RangeError('número final menor que o inicial');
  const cnpj = normalizarCnpj(d.cnpj, 'cnpj');
  const mod = d.modelo ?? 55;
  const just = texto(d.justificativa, 'justificativa', 15, 255);
  const ano = String(d.ano).padStart(2, '0');
  const id = `ID${d.cUF}${ano}${cnpj}${mod}${String(d.serie).padStart(3, '0')}${String(d.numeroInicial).padStart(9, '0')}${String(d.numeroFinal).padStart(9, '0')}`;
  const xml =
    `<inutNFe xmlns="${NS}" versao="4.00"><infInut Id="${id}"><tpAmb>${d.ambiente}</tpAmb><xServ>INUTILIZAR</xServ><cUF>${d.cUF}</cUF><ano>${ano}</ano>` +
    `<CNPJ>${cnpj}</CNPJ><mod>${mod}</mod><serie>${d.serie}</serie><nNFIni>${d.numeroInicial}</nNFIni><nNFFin>${d.numeroFinal}</nNFFin><xJust>${esc(just)}</xJust></infInut></inutNFe>`;
  return { xml, id };
}

// ---------- retornos ----------

export interface RetornoEvento {
  cStat: string;
  xMotivo: string;
  chave?: string;
  nProt?: string;
  /** <retEvento> completo, necessário para montar o procEventoNFe. */
  xml: string;
}
export interface RetornoEnvEvento {
  cStat: string;
  xMotivo: string;
  eventos: RetornoEvento[];
}

/** cStat 135 = registrado e vinculado à NF-e; 136 = registrado sem vinculação; 155 = cancelamento fora do prazo, registrado. */
export const eventoRegistrado = (cStat: string): boolean => cStat === '135' || cStat === '136' || cStat === '155';

export function lerRetornoEvento(xml: string): RetornoEnvEvento {
  const lote = /<retEnvEvento\b[\s\S]*?(?=<retEvento|<\/retEnvEvento>)/.exec(xml)?.[0] ?? xml;
  const eventos = [...xml.matchAll(/<retEvento\b[\s\S]*?<\/retEvento>/g)].map((m) => {
    const inf = /<infEvento\b[\s\S]*?<\/infEvento>/.exec(m[0])?.[0] ?? '';
    return { cStat: tag(inf, 'cStat') ?? '', xMotivo: tag(inf, 'xMotivo') ?? '', chave: tag(inf, 'chNFe'), nProt: tag(inf, 'nProt'), xml: m[0] };
  });
  return { cStat: tag(lote, 'cStat') ?? '', xMotivo: tag(lote, 'xMotivo') ?? '', eventos };
}

export interface RetornoInutilizacao {
  cStat: string;
  xMotivo: string;
  nProt?: string;
  xml: string;
}

/** cStat 102 = inutilização homologada. */
export const inutilizada = (cStat: string): boolean => cStat === '102';

export function lerRetornoInutilizacao(xml: string): RetornoInutilizacao {
  const ret = /<retInutNFe\b[\s\S]*?<\/retInutNFe>/.exec(xml)?.[0] ?? xml;
  const inf = /<infInut\b[\s\S]*?<\/infInut>/.exec(ret)?.[0] ?? ret;
  return { cStat: tag(inf, 'cStat') ?? '', xMotivo: tag(inf, 'xMotivo') ?? '', nProt: tag(inf, 'nProt'), xml: ret };
}

/** Evento + protocolo no formato <procEventoNFe>, o XML que se guarda junto da NF-e. */
export function montarProcEvento(eventoAssinado: string, retEvento: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NS}" versao="1.00">${eventoAssinado}${retEvento}</procEventoNFe>`;
}

/** Inutilização + protocolo no formato <ProcInutNFe>. */
export function montarProcInutilizacao(inutAssinada: string, retInut: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><ProcInutNFe xmlns="${NS}" versao="4.00">${inutAssinada}${retInut}</ProcInutNFe>`;
}
