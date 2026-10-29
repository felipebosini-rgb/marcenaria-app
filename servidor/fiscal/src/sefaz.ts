/**
 * Cliente dos webservices da NF-e 4.00 (SOAP 1.2 com TLS mútuo). O certificado só é usado para o TLS e a assinatura
 * e nunca é gravado nem registrado em log. A tabela de endereços precisa ser conferida contra a oficial do Portal da
 * NF-e antes de usar em produção.
 */
import { request } from 'node:https';
import type { Agent } from 'node:https';
import * as tls from 'node:tls';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Confiança padrão: as raízes do Node, as do sistema operacional e, se houver, o bundle de SGPC_CA_EXTRA (arquivo PEM
 * ou pasta de .pem/.crt). Os servidores da SEFAZ usam certificados da ICP-Brasil (ex.: AC SERPRO → AC Raiz Brasileira
 * v10), que o Node não traz e o Windows confia. No servidor Linux, gere o bundle com bin/icp-brasil.ts e aponte
 * SGPC_CA_EXTRA para ele.
 */
export function confiancaPadrao(): string[] | undefined {
  const t = tls as typeof tls & { getCACertificates?: (tipo: string) => string[] };
  let base: string[] = [];
  try {
    if (t.getCACertificates) base = [...t.getCACertificates('default'), ...t.getCACertificates('system')];
  } catch {
    base = [];
  }
  const caminhoExtra = process.env.KLISTOCCH_CA_EXTRA || process.env.SGPC_CA_EXTRA;
  const extra = caminhoExtra ? lerCertificadosPem(caminhoExtra) : [];
  if (!base.length && !extra.length) return undefined;
  if (!base.length) base = [...tls.rootCertificates];
  return [...new Set([...base, ...extra])];
}

/** Certificados PEM de um arquivo ou de todos os .pem/.crt de uma pasta. */
export function lerCertificadosPem(caminho: string): string[] {
  const arquivos = statSync(caminho).isDirectory()
    ? readdirSync(caminho).filter((f) => /\.(pem|crt)$/i.test(f)).map((f) => join(caminho, f))
    : [caminho];
  const pems = arquivos.flatMap((f) => readFileSync(f, 'latin1').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? []);
  if (!pems.length) throw new Error(`nenhum certificado PEM em ${caminho} (KLISTOCCH_CA_EXTRA / SGPC_CA_EXTRA)`);
  return pems;
}
let confianca: string[] | undefined | null = null;

export type ServicoUf = 'statusServico' | 'autorizacao' | 'retAutorizacao' | 'consultaProtocolo' | 'inutilizacao' | 'recepcaoEvento';
/** Serviços do Ambiente Nacional (RFB), iguais para todas as UFs: distribuição de DF-e e eventos de ator externo (manifestação do destinatário). */
export type ServicoNacional = 'distribuicaoDFe' | 'recepcaoEventoNacional';
export type Servico = ServicoUf | ServicoNacional;

/**
 * Autorizador de uma UF. SC não tem ambiente próprio, nem para a NF-e nem para a NFC-e, e usa a SEFAZ Virtual do RS (SVRS).
 * O PR tem SEFAZ própria para a NF-e (modelo 55); a NFC-e do PR não está cadastrada aqui.
 */
export type Autorizador = 'SVRS' | 'PR';

export const AUTORIZADOR_POR_UF: Record<string, Autorizador> = { SC: 'SVRS', PR: 'PR' };

const CAMINHOS: Record<ServicoUf, { caminho: string; wsdl: string }> = {
  statusServico: { caminho: 'NfeStatusServico/NfeStatusServico4.asmx', wsdl: 'NFeStatusServico4' },
  autorizacao: { caminho: 'NfeAutorizacao/NFeAutorizacao4.asmx', wsdl: 'NFeAutorizacao4' },
  retAutorizacao: { caminho: 'NfeRetAutorizacao/NFeRetAutorizacao4.asmx', wsdl: 'NFeRetAutorizacao4' },
  consultaProtocolo: { caminho: 'NfeConsulta/NfeConsulta4.asmx', wsdl: 'NFeConsultaProtocolo4' },
  inutilizacao: { caminho: 'nfeinutilizacao/nfeinutilizacao4.asmx', wsdl: 'NFeInutilizacao4' },
  recepcaoEvento: { caminho: 'recepcaoevento/recepcaoevento4.asmx', wsdl: 'NFeRecepcaoEvento4' },
};

const HOSTS: Record<Autorizador, Partial<Record<55 | 65, Record<1 | 2, string>>>> = {
  SVRS: {
    55: { 1: 'nfe.svrs.rs.gov.br', 2: 'nfe-homologacao.svrs.rs.gov.br' },
    65: { 1: 'nfce.svrs.rs.gov.br', 2: 'nfce-homologacao.svrs.rs.gov.br' },
  },
  // SEFAZ-PR, NF-e 4.00. NÃO CONFERIDO contra a Relação de Serviços Web do Portal da NF-e (ver README): confirmar antes de produção.
  PR: {
    55: { 1: 'nfe.sefa.pr.gov.br', 2: 'homologacao.nfe.sefa.pr.gov.br' },
  },
};

/** Caminhos próprios de um autorizador (o PR usa /nfe/<Serviço>, sem .asmx). Sem entrada aqui vale o padrão /ws/<caminho> de CAMINHOS. */
const CAMINHOS_PROPRIOS: Partial<Record<Autorizador, Record<ServicoUf, string>>> = {
  PR: {
    statusServico: 'nfe/NFeStatusServico4',
    autorizacao: 'nfe/NFeAutorizacao4',
    retAutorizacao: 'nfe/NFeRetAutorizacao4',
    consultaProtocolo: 'nfe/NFeConsultaProtocolo4',
    inutilizacao: 'nfe/NFeInutilizacao4',
    recepcaoEvento: 'nfe/NFeRecepcaoEvento4',
  },
};

/** Endereços do Ambiente Nacional. Conferir contra a Relação de Serviços Web do Portal da NF-e antes de usar em produção. */
const NACIONAL: Record<ServicoNacional, { urls: Record<1 | 2, string>; wsdl: string; operacao?: string }> = {
  distribuicaoDFe: {
    urls: { 1: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx', 2: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx' },
    wsdl: 'NFeDistribuicaoDFe',
    operacao: 'nfeDistDFeInteresse',
  },
  recepcaoEventoNacional: {
    urls: { 1: 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx', 2: 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx' },
    wsdl: 'NFeRecepcaoEvento4',
  },
};

export function enderecoServico(uf: string, ambiente: 1 | 2, servico: Servico, modelo: 55 | 65 = 55): { url: string; wsdl: string; operacao?: string } {
  if (servico === 'distribuicaoDFe' || servico === 'recepcaoEventoNacional') {
    const n = NACIONAL[servico];
    return { url: n.urls[ambiente], wsdl: `http://www.portalfiscal.inf.br/nfe/wsdl/${n.wsdl}`, operacao: n.operacao };
  }
  const aut = AUTORIZADOR_POR_UF[uf.toUpperCase()];
  if (!aut) throw new RangeError(`UF ${uf} sem autorizador cadastrado`);
  const s = CAMINHOS[servico];
  const hosts = HOSTS[aut][modelo];
  if (!hosts) throw new RangeError(`UF ${uf} sem autorizador cadastrado para o modelo ${modelo}`);
  const proprio = CAMINHOS_PROPRIOS[aut]?.[servico];
  return { url: `https://${hosts[ambiente]}/${proprio ?? `ws/${s.caminho}`}`, wsdl: `http://www.portalfiscal.inf.br/nfe/wsdl/${s.wsdl}` };
}

/** `operacao` é para o serviço que embrulha o nfeDadosMsg numa operação (a distribuição de DF-e: nfeDistDFeInteresse). */
export function envelopeSoap(wsdl: string, xmlMsg: string, operacao?: string): string {
  const corpo = operacao
    ? `<${operacao} xmlns="${wsdl}"><nfeDadosMsg>${xmlMsg}</nfeDadosMsg></${operacao}>`
    : `<nfeDadosMsg xmlns="${wsdl}">${xmlMsg}</nfeDadosMsg>`;
  return `<?xml version="1.0" encoding="UTF-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>${corpo}</soap12:Body></soap12:Envelope>`;
}

/** Extrai o conteúdo de <nfeResultMsg> (ou <nfeDistDFeInteresseResult>, na distribuição) da resposta SOAP. */
export function extrairResultado(soap: string): string {
  const m = /<(?:\w+:)?(nfeResultMsg|nfeDistDFeInteresseResult)\b[^>]*>([\s\S]*)<\/(?:\w+:)?\1>/.exec(soap);
  if (!m) {
    const falha = /<(?:\w+:)?Text\b[^>]*>([^<]*)</.exec(soap);
    throw new Error(`resposta SOAP sem nfeResultMsg${falha ? `: ${falha[1]}` : ''}`);
  }
  return m[2].trim();
}

const tag = (xml: string, nome: string): string | undefined => new RegExp(`<${nome}>([^<]*)</${nome}>`).exec(xml)?.[1];

// ---------- mensagens ----------

export function consStatServ(uf: string, ambiente: 1 | 2): string {
  const cUF = CODIGO_UF[uf.toUpperCase()];
  if (!cUF) throw new RangeError(`UF ${uf} desconhecida`);
  return `<consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${ambiente}</tpAmb><cUF>${cUF}</cUF><xServ>STATUS</xServ></consStatServ>`;
}

/** Lote de uma NF-e assinada. `sincrono` pede a resposta com o protocolo na mesma chamada (indSinc=1, só aceita 1 NF-e). */
export function enviNFe(idLote: number, nfeAssinada: string, sincrono = true): string {
  if (!/^\d{1,15}$/.test(String(idLote))) throw new RangeError('idLote deve ter de 1 a 15 dígitos');
  return `<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>${idLote}</idLote><indSinc>${sincrono ? 1 : 0}</indSinc>${nfeAssinada}</enviNFe>`;
}

export function consReciNFe(ambiente: 1 | 2, recibo: string): string {
  return `<consReciNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${ambiente}</tpAmb><nRec>${recibo}</nRec></consReciNFe>`;
}

export function consSitNFe(ambiente: 1 | 2, chave: string): string {
  if (!/^[0-9A-Z]{44}$/.test(chave)) throw new RangeError('chave inválida');
  return `<consSitNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>${ambiente}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${chave}</chNFe></consSitNFe>`;
}

export const CODIGO_UF: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26',
  AL: '27', SE: '28', BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
};

// ---------- retornos ----------

export interface Retorno {
  cStat: string;
  xMotivo: string;
}
export interface RetornoEnvio extends Retorno {
  /** Presente no envio assíncrono (cStat 103). */
  recibo?: string;
  protocolo?: ProtocoloNfe;
}
export interface ProtocoloNfe extends Retorno {
  chave: string;
  nProt?: string;
  /** XML <protNFe> completo, necessário para montar o procNFe. */
  xml: string;
}

/** cStat 100 = autorizada; 150 = autorizada fora do prazo. */
export const autorizada = (cStat: string): boolean => cStat === '100' || cStat === '150';

function lerProtNFe(xml: string): ProtocoloNfe | undefined {
  const m = /<protNFe\b[\s\S]*?<\/protNFe>/.exec(xml);
  if (!m) return undefined;
  const inf = /<infProt\b[\s\S]*?<\/infProt>/.exec(m[0])?.[0] ?? '';
  return { cStat: tag(inf, 'cStat') ?? '', xMotivo: tag(inf, 'xMotivo') ?? '', chave: tag(inf, 'chNFe') ?? '', nProt: tag(inf, 'nProt'), xml: m[0] };
}

export function lerRetornoStatus(xml: string): Retorno & { tMed?: string } {
  return { cStat: tag(xml, 'cStat') ?? '', xMotivo: tag(xml, 'xMotivo') ?? '', tMed: tag(xml, 'tMed') };
}

export function lerRetornoEnvio(xml: string): RetornoEnvio {
  const lote = /<retEnviNFe\b[\s\S]*?(?=<protNFe|<\/retEnviNFe>)/.exec(xml)?.[0] ?? xml;
  return { cStat: tag(lote, 'cStat') ?? '', xMotivo: tag(lote, 'xMotivo') ?? '', recibo: tag(xml, 'nRec'), protocolo: lerProtNFe(xml) };
}

export function lerRetornoConsulta(xml: string): RetornoEnvio {
  return lerRetornoEnvio(xml);
}

/** NF-e + protocolo no formato <nfeProc>, o XML que se guarda por 5 anos e se entrega ao destinatário. */
export function montarProcNfe(nfeAssinada: string, protNFe: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${nfeAssinada}${protNFe}</nfeProc>`;
}

// ---------- transporte ----------

export interface Mtls {
  /** PFX/PKCS#12 (A1) em memória, ou o par PEM. */
  pfx?: Buffer;
  senha?: string;
  chavePem?: string;
  certificadoPem?: string;
  /** Certificados intermediários da AC, enviados junto no TLS: sem eles o servidor da SEFAZ pode recusar com 403. */
  cadeiaPem?: string[];
  /** Cadeia de confiança do servidor; por padrão, a do Node. */
  ca?: string | Buffer | Array<string | Buffer>;
}

export interface OpcoesChamada {
  url: string;
  wsdl: string;
  /** Operação que embrulha a mensagem (distribuição de DF-e); vem de enderecoServico. */
  operacao?: string;
  xmlMsg: string;
  mtls: Mtls;
  timeoutMs?: number;
  agent?: Agent;
}

/** Faz uma chamada SOAP e devolve o XML de dentro de <nfeResultMsg>. */
export function chamar(o: OpcoesChamada): Promise<string> {
  const corpo = envelopeSoap(o.wsdl, o.xmlMsg, o.operacao);
  const u = new URL(o.url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        method: 'POST',
        hostname: u.hostname,
        port: u.port || 443,
        path: u.pathname,
        headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${o.wsdl}/${o.operacao ?? 'nfeDadosMsg'}"`, 'Content-Length': Buffer.byteLength(corpo) },
        pfx: o.mtls.pfx,
        passphrase: o.mtls.senha,
        key: o.mtls.chavePem,
        cert: o.mtls.certificadoPem ? [o.mtls.certificadoPem, ...(o.mtls.cadeiaPem ?? [])].join('\n') : undefined,
        ca: o.mtls.ca ?? (confianca === null ? (confianca = confiancaPadrao()) : confianca),
        minVersion: 'TLSv1.2',
        // Os servidores IIS da SEFAZ pedem o certificado do cliente por renegociação; em TLS 1.3 isso vira autenticação
        // pós-handshake, que o cliente do Node não faz, e o servidor responde 403 por falta de certificado.
        maxVersion: 'TLSv1.2',
        timeout: o.timeoutMs ?? 30000,
        agent: o.agent,
      },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => {
          const texto = Buffer.concat(partes).toString('utf8');
          if ((res.statusCode ?? 0) >= 400) {
            const detalhe = texto.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
            return reject(new Error(`HTTP ${res.statusCode} de ${u.hostname}${detalhe ? `: ${detalhe}` : ''}`));
          }
          try {
            resolve(extrairResultado(texto));
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`tempo esgotado em ${u.hostname}`)));
    req.on('error', reject);
    req.end(corpo);
  });
}
