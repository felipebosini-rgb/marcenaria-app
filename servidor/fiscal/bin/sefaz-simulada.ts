#!/usr/bin/env node
/**
 * SEFAZ simulada para ensaiar a transmissão sem certificado real e sem sair da máquina.
 * Faz o que dá para fazer localmente: exige certificado de cliente (TLS mútuo), valida o enviNFe contra o XSD oficial,
 * confere a assinatura XMLDSig, rejeita chave repetida e ambiente de produção, e devolve protocolo.
 * Também recebe eventos (cancelamento, CCe, manifestação) e inutilização, com o mesmo nível de conferência, e
 * distribui como DF-e o que autoriza e registra (com a regra de uma hora de espera, resposta 656).
 * NÃO conhece as regras de negócio da SEFAZ (NCM/CFOP/CST, cadastro, IE); isso só a homologação real mostra.
 *
 *   node bin/sefaz-simulada.ts --porta 8443 --ca-saida /tmp/ca-simulada.pem
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { verificarAssinatura, verificarAssinaturaNfe } from '../src/index.ts';

const { values: a } = parseArgs({ options: { porta: { type: 'string', default: '8443' }, 'ca-saida': { type: 'string' } } });
const SCHEMAS = fileURLToPath(new URL('../schemas/', import.meta.url));

function certificadoDoServidor(): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-sim-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-subj', '/CN=SEFAZ SIMULADA', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-days', '2'], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validarXsd(xml: string, xsd: string): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), 'sgpc-sim-'));
  try {
    writeFileSync(join(dir, 'm.xml'), xml);
    execFileSync('xmllint', ['--noout', '--schema', join(SCHEMAS, xsd), join(dir, 'm.xml')], { stdio: 'pipe' });
    return undefined;
  } catch (e) {
    return String((e as { stderr?: Buffer }).stderr ?? e).split('\n').find((l) => /error|Schemas validity/.test(l))?.replace(/^.*?:\d+: /, '').trim() ?? 'falha de schema';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const autorizadas = new Map<string, string>();
const canceladas = new Set<string>();
const inutilizadas = new Set<string>();
// Distribuição de DF-e: tudo o que a simulada autoriza ou registra vira documento para qualquer consulta (sem separar por destinatário).
const distribuicao: Array<{ nsu: number; schema: string; xml: string }> = [];
let esperaAte = 0;
const publicar = (schema: string, xml: string): void => void distribuicao.push({ nsu: distribuicao.length + 1, schema, xml });
const pega = (xml: string, re: RegExp): string => re.exec(xml)?.[1] ?? '';
let contador = 0;
const agora = (): string => new Date().toISOString().replace(/\.\d+Z$/, '-00:00');
const NS = 'xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"';
const prot = (chave: string, cStat: string, xMotivo: string, nProt?: string): string =>
  `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><chNFe>${chave}</chNFe><dhRecbto>${agora()}</dhRecbto>${nProt ? `<nProt>${nProt}</nProt>` : ''}<digVal>c2ltdWxhZGE=</digVal><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo></infProt></protNFe>`;

function autorizacao(msg: string): string {
  const erroXsd = validarXsd(msg, 'nfe/enviNFe_v4.00.xsd');
  if (erroXsd) return `<retEnviNFe ${NS}><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>225</cStat><xMotivo>Rejeicao: Falha no Schema XML do lote de NFe (${erroXsd.replace(/[<>&]/g, '')})</xMotivo><cUF>42</cUF><dhRecbto>${agora()}</dhRecbto></retEnviNFe>`;
  const nfe = /<NFe\b[\s\S]*<\/NFe>/.exec(msg)![0];
  const chave = /Id="NFe([0-9A-Z]{44})"/.exec(nfe)![1];
  let cStat = '100', motivo = 'Autorizado o uso da NF-e', nProt: string | undefined;
  if (/<tpAmb>1<\/tpAmb>/.test(/<ide>[\s\S]*?<\/ide>/.exec(nfe)![0])) { cStat = '252'; motivo = 'Rejeicao: Ambiente informado diverge do Ambiente de recebimento'; }
  else if (/<mod>65<\/mod>/.test(nfe) && !new RegExp(`<qrCode>[^<]*\\?p=${chave}\\|`).test(nfe)) { cStat = '394'; motivo = 'Rejeicao: Nao informado o QR-Code da NFC-e (ou chave divergente)'; }
  else if (!verificarAssinaturaNfe(nfe)) { cStat = '297'; motivo = 'Rejeicao: Assinatura difere do calculado'; }
  else if (autorizadas.has(chave)) { cStat = '539'; motivo = `Rejeicao: Duplicidade de NF-e, com diferenca na Chave de Acesso [nProt:${autorizadas.get(chave)}]`; }
  else {
    nProt = `3422600${String(++contador).padStart(8, '0')}`;
    autorizadas.set(chave, nProt);
    const emit = pega(nfe, /<emit>([\s\S]*?)<\/emit>/);
    publicar('resNFe_v1.01.xsd', `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${chave}</chNFe><CNPJ>${pega(emit, /<CNPJ>(\d+)<\/CNPJ>/)}</CNPJ><xNome>${pega(emit, /<xNome>([^<]*)<\/xNome>/)}</xNome><IE>${pega(emit, /<IE>([^<]*)<\/IE>/)}</IE><dhEmi>${pega(nfe, /<dhEmi>([^<]*)<\/dhEmi>/)}</dhEmi><tpNF>${pega(nfe, /<tpNF>(\d)<\/tpNF>/)}</tpNF><vNF>${pega(nfe, /<vNF>([^<]*)<\/vNF>/)}</vNF><dhRecbto>${agora()}</dhRecbto><nProt>${nProt}</nProt><cSitNFe>1</cSitNFe></resNFe>`);
  }
  return `<retEnviNFe ${NS}><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>104</cStat><xMotivo>Lote processado</xMotivo><cUF>42</cUF><dhRecbto>${agora()}</dhRecbto>${prot(chave, cStat, motivo, nProt)}</retEnviNFe>`;
}

function recepcaoEvento(msg: string): string {
  const cab = (cStat: string, motivo: string): string => `<retEnvEvento ${NS.replace(' versao="4.00"', ' versao="1.00"')}><idLote>${/<idLote>(\d+)<\/idLote>/.exec(msg)?.[1] ?? '1'}</idLote><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cOrgao>42</cOrgao><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo>`;
  const erroXsd = validarXsd(msg, 'eventos/envelope/envEvento_v1.00.xsd');
  if (erroXsd) return `${cab('215', `Rejeicao: Falha no Schema XML (${erroXsd.replace(/[<>&]/g, '')})`)}</retEnvEvento>`;
  const retornos = [...msg.matchAll(/<evento\b[\s\S]*?<\/evento>/g)].map((m) => {
    const ev = m[0];
    const chave = /<chNFe>(\d{44})<\/chNFe>/.exec(ev)![1];
    const tipo = /<tpEvento>(\d{6})<\/tpEvento>/.exec(ev)![1];
    const seq = /<nSeqEvento>(\d+)<\/nSeqEvento>/.exec(ev)![1];
    let cStat = '135', motivo = 'Evento registrado e vinculado a NF-e', nProt: string | undefined;
    if (!verificarAssinatura(ev, 'infEvento')) { cStat = '297'; motivo = 'Rejeicao: Assinatura difere do calculado'; }
    else if (!autorizadas.has(chave)) { cStat = '217'; motivo = 'Rejeicao: NF-e nao consta na base de dados da SEFAZ'; }
    else if (tipo === '110111' && canceladas.has(chave)) { cStat = '573'; motivo = 'Rejeicao: Duplicidade de Evento'; }
    else if (tipo === '110111' && /<nProt>([^<]+)<\/nProt>/.exec(ev)?.[1] !== autorizadas.get(chave)) { cStat = '494'; motivo = 'Rejeicao: Numero do protocolo difere do da NF-e autorizada'; }
    else if (canceladas.has(chave)) { cStat = '101'; motivo = 'Rejeicao: NF-e ja cancelada'; }
    else {
      nProt = `3422600${String(++contador).padStart(8, '0')}`;
      if (tipo === '110111') canceladas.add(chave);
      publicar('resEvento_v1.01.xsd', `<resEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><cOrgao>${pega(ev, /<cOrgao>(\d+)<\/cOrgao>/)}</cOrgao><CNPJ>${pega(ev, /<CNPJ>(\d+)<\/CNPJ>/)}</CNPJ><chNFe>${chave}</chNFe><dhEvento>${pega(ev, /<dhEvento>([^<]*)<\/dhEvento>/)}</dhEvento><tpEvento>${tipo}</tpEvento><nSeqEvento>${seq}</nSeqEvento><xEvento>${pega(ev, /<descEvento>([^<]*)<\/descEvento>/)}</xEvento><dhRecbto>${agora()}</dhRecbto><nProt>${nProt}</nProt></resEvento>`);
    }
    return `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cOrgao>42</cOrgao><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo><chNFe>${chave}</chNFe><tpEvento>${tipo}</tpEvento><xEvento>${tipo === '110111' ? 'Cancelamento registrado' : 'Carta de Correcao registrada'}</xEvento><nSeqEvento>${seq}</nSeqEvento><dhRegEvento>${agora()}</dhRegEvento>${nProt ? `<nProt>${nProt}</nProt>` : ''}</infEvento></retEvento>`;
  });
  return `${cab('128', 'Lote de Evento Processado')}${retornos.join('')}</retEnvEvento>`;
}

function inutilizacao(msg: string): string {
  const ret = (cStat: string, motivo: string, extra = ''): string => `<retInutNFe ${NS}><infInut><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo><cUF>42</cUF>${extra}</infInut></retInutNFe>`;
  const erroXsd = validarXsd(msg, 'nfe/inutNFe_v4.00.xsd');
  if (erroXsd) return ret('215', `Rejeicao: Falha no Schema XML (${erroXsd.replace(/[<>&]/g, '')})`, `<dhRecbto>${agora()}</dhRecbto>`);
  const id = /<infInut Id="(ID\d+)"/.exec(msg)![1];
  const dh = `<dhRecbto>${agora()}</dhRecbto>`;
  if (!verificarAssinatura(msg, 'infInut')) return ret('297', 'Rejeicao: Assinatura difere do calculado', dh);
  if (inutilizadas.has(id)) return ret('563', 'Rejeicao: Ja existe pedido de Inutilizacao com a mesma faixa de inutilizacao', dh);
  inutilizadas.add(id);
  const campos = ['ano', 'CNPJ', 'mod', 'serie', 'nNFIni', 'nNFFin'].map((c) => `<${c}>${new RegExp(`<${c}>([^<]+)</${c}>`).exec(msg)![1]}</${c}>`).join('');
  return ret('102', 'Inutilizacao de numero homologado', `${campos}${dh}<nProt>3422600${String(++contador).padStart(8, '0')}</nProt>`);
}

const nsu15 = (n: number): string => String(n).padStart(15, '0');
function distribuicaoDfe(msg: string): string {
  const cab = (cStat: string, motivo: string, ult: number, lote = ''): string => `<retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>${cStat}</cStat><xMotivo>${motivo}</xMotivo><dhResp>${agora()}</dhResp><ultNSU>${nsu15(ult)}</ultNSU><maxNSU>${nsu15(distribuicao.length)}</maxNSU>${lote}</retDistDFeInt>`;
  const erroXsd = validarXsd(msg, 'dfe-distribuicao/distDFeInt_v1.01.xsd');
  if (erroXsd) return cab('238', `Rejeicao: Falha no Schema XML (${erroXsd.replace(/[<>&]/g, '')})`, 0);
  const lote = (docs: typeof distribuicao): string => `<loteDistDFeInt>${docs.map((d) => `<docZip NSU="${nsu15(d.nsu)}" schema="${d.schema}">${gzipSync(Buffer.from(d.xml)).toString('base64')}</docZip>`).join('')}</loteDistDFeInt>`;
  const chave = /<chNFe>(\d{44})<\/chNFe>/.exec(msg)?.[1];
  const nsuUnico = /<NSU>(\d+)<\/NSU>/.exec(msg)?.[1];
  if (chave) {
    const nfe = distribuicao.find((d) => d.schema.startsWith('resNFe') && d.xml.includes(chave));
    return nfe ? cab('138', 'Documento localizado', nfe.nsu, lote([nfe])) : cab('137', 'Nenhum documento localizado', 0);
  }
  if (nsuUnico) {
    const d = distribuicao[Number(nsuUnico) - 1];
    return d ? cab('138', 'Documento localizado', d.nsu, lote([d])) : cab('137', 'Nenhum documento localizado', 0);
  }
  if (Date.now() < esperaAte) return cab('656', 'Consumo Indevido: Deve ser aguardado 1 hora para efetuar nova solicitacao', Number(/<ultNSU>(\d+)<\/ultNSU>/.exec(msg)?.[1] ?? 0));
  const ult = Number(/<ultNSU>(\d+)<\/ultNSU>/.exec(msg)![1]);
  const docs = distribuicao.filter((d) => d.nsu > ult).slice(0, 50);
  if (!docs.length) {
    esperaAte = Date.now() + 3600_000;
    return cab('137', 'Nenhum documento localizado', ult);
  }
  if (docs.at(-1)!.nsu === distribuicao.length) esperaAte = Date.now() + 3600_000;
  return cab('138', 'Documento localizado', docs.at(-1)!.nsu, lote(docs));
}

function responder(caminho: string, msg: string): string {
  const c = caminho.toLowerCase();
  if (c.includes('statusservico')) return `<retConsStatServ ${NS}><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><cUF>42</cUF><dhRecbto>${agora()}</dhRecbto><tMed>1</tMed></retConsStatServ>`;
  if (c.includes('nfeautorizacao')) return autorizacao(msg);
  if (c.includes('nfedistribuicaodfe')) return distribuicaoDfe(msg);
  if (c.includes('recepcaoevento')) return recepcaoEvento(msg);
  if (c.includes('nfeinutilizacao')) return inutilizacao(msg);
  if (c.includes('nfeconsulta')) {
    const chave = /<chNFe>([^<]+)<\/chNFe>/.exec(msg)?.[1] ?? '';
    const n = autorizadas.get(chave);
    const corpo = n ? prot(chave, '100', 'Autorizado o uso da NF-e', n) : '';
    return `<retConsSitNFe ${NS}><tpAmb>2</tpAmb><verAplic>SIMULADA</verAplic><cStat>${n ? '100' : '217'}</cStat><xMotivo>${n ? 'Autorizado o uso da NF-e' : 'Rejeicao: NF-e nao consta na base de dados da SEFAZ'}</xMotivo><cUF>42</cUF><dhRecbto>${agora()}</dhRecbto><chNFe>${chave}</chNFe>${corpo}</retConsSitNFe>`;
  }
  throw new Error(`serviço simulado não implementado: ${caminho}`);
}

const { key, cert } = certificadoDoServidor();
if (a['ca-saida']) writeFileSync(a['ca-saida'], cert);
createServer({ key, cert, requestCert: true, rejectUnauthorized: false }, (req, res) => {
  const partes: Buffer[] = [];
  req.on('data', (d: Buffer) => partes.push(d));
  req.on('end', () => {
    const peer = (req.socket as unknown as { getPeerCertificate(): { subject?: { CN?: string } } }).getPeerCertificate();
    try {
      if (!peer.subject?.CN) throw Object.assign(new Error('certificado de cliente ausente'), { http: 403 });
      const corpo = Buffer.concat(partes).toString('utf8');
      const msg = /<nfeDadosMsg\b[^>]*>([\s\S]*)<\/nfeDadosMsg>/.exec(corpo)?.[1] ?? '';
      const ret = responder(req.url ?? '', msg);
      console.log(`[${new Date().toISOString().slice(11, 19)}] ${req.url} cliente=${peer.subject.CN} -> ${/<cStat>(\d+)<\/cStat>(?:(?!<cStat>)[\s\S])*$/.exec(ret)?.[1] ?? '?'}`);
      res.setHeader('Content-Type', 'application/soap+xml; charset=utf-8');
      const dist = (req.url ?? '').toLowerCase().includes('nfedistribuicaodfe');
      res.end(`<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>${dist ? `<nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDistDFeInteresseResult>${ret}</nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse>` : `<nfeResultMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/simulada">${ret}</nfeResultMsg>`}</soap:Body></soap:Envelope>`);
    } catch (e) {
      console.log(`[erro] ${req.url}: ${(e as Error).message}`);
      res.statusCode = (e as { http?: number }).http ?? 500;
      res.end((e as Error).message);
    }
  });
}).listen(Number(a.porta), '127.0.0.1', () => console.log(`SEFAZ simulada em https://127.0.0.1:${a.porta} (Ctrl+C para parar)`));
