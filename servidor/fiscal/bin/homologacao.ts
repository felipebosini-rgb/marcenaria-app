#!/usr/bin/env node
/**
 * Transmissão de NF-e para a homologação da SEFAZ, rodada na máquina de quem tem o certificado A1.
 *
 *   node bin/homologacao.ts status   --uf SC --pfx cert.pfx
 *   node bin/homologacao.ts consultar --uf SC --pfx cert.pfx --chave <44 caracteres>
 *   node bin/homologacao.ts emitir   --uf SC --pfx cert.pfx --nota nota.json [--saida nfeProc.xml]
 *     (NFC-e: nota com "modelo": 65; QR Code versão 3 por padrão, ou --qrcode 2 --csc-id 1 com o CSC em SGPC_CSC)
 *   node bin/homologacao.ts cancelar --uf SC --pfx cert.pfx --chave <44> --protocolo <15 dígitos> --justificativa "…" [--saida evento.xml]
 *   node bin/homologacao.ts corrigir --uf SC --pfx cert.pfx --chave <44> --correcao "…" [--sequencia 1] [--saida evento.xml]
 *   node bin/homologacao.ts manifestar --uf SC --pfx cert.pfx --chave <44> --tipo ciencia|confirmacao|desconhecimento|nao-realizada [--justificativa "…"]
 *   node bin/homologacao.ts distribuicao --uf SC --pfx cert.pfx [--nsu 0 | --chave <44>] [--saida pasta]
 *   node bin/homologacao.ts inutilizar --uf SC --pfx cert.pfx --serie 1 --de 10 --ate 12 --justificativa "…" [--ano 26] [--saida inut.xml]
 *
 * Com --simulada https://127.0.0.1:8443 --ca ca.pem a chamada vai para a SEFAZ simulada (bin/sefaz-simulada.ts).
 * O .pfx é aberto pelo próprio programa (src/pkcs12.ts), inclusive os A1 com cifra antiga (RC2-40); não precisa de openssl.
 * A senha do certificado vem da variável SGPC_CERT_SENHA (nunca como argumento, para não ficar no histórico).
 * O certificado é lido só em memória; nada dele é gravado ou impresso. Produção exige --producao.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assinarEvento, assinarInutilizacao, assinarNfe, autorizada, chamar, consSitNFe, consStatServ, enderecoServico, envEvento, enviNFe, eventoRegistrado,
  gerarEventoCancelamento, gerarEventoCce, gerarEventoManifestacao, distPorChave, distPorUltNsu, lerRetornoDistDfe, lerResumoNfe, lerResumoEvento, proximaConsulta, temDocumentos, type ManifestacaoTipo, gerarInutilizacao, gerarXmlNfe, incluirQrCode, inutilizada, lerPfx, lerRetornoConsulta, lerRetornoEnvio, lerRetornoEvento,
  lerRetornoInutilizacao, lerRetornoStatus, montarProcEvento, montarProcInutilizacao, montarProcNfe, CODIGO_UF, type DadosNfe, type Mtls,
} from '../src/index.ts';

const { values: a, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    uf: { type: 'string', default: 'SC' }, pfx: { type: 'string' }, chave: { type: 'string' }, nota: { type: 'string' },
    saida: { type: 'string' }, simulada: { type: 'string' }, ca: { type: 'string' }, producao: { type: 'boolean', default: false }, lote: { type: 'string' },
    protocolo: { type: 'string' }, justificativa: { type: 'string' }, correcao: { type: 'string' }, sequencia: { type: 'string' },
    tipo: { type: 'string' }, nsu: { type: 'string' }, qrcode: { type: 'string', default: '3' }, 'csc-id': { type: 'string' }, serie: { type: 'string' }, de: { type: 'string' }, ate: { type: 'string' }, ano: { type: 'string' },
  },
});
const comando = positionals[0];
const ambiente: 1 | 2 = a.producao ? 1 : 2;
const NOME_EVENTO: Record<string, string> = { cancelar: 'cancelamento', corrigir: 'carta de correção', manifestar: 'manifestação' };
/** Data e hora de Brasília (-03:00), como a SEFAZ espera no dhEvento. */
const agoraBrasilia = (): string => new Date(Date.now() - 3 * 3600_000).toISOString().replace(/\.\d+Z$/, '-03:00');

async function main(): Promise<void> {
  if (!comando || !a.pfx) throw new Error('uso: homologacao.ts <status|consultar|emitir|cancelar|corrigir|manifestar|distribuicao|inutilizar> --pfx arquivo.pfx [--uf SC] [--chave …] [--nota nota.json]');
  const senha = process.env.SGPC_CERT_SENHA;
  if (!senha) throw new Error('defina SGPC_CERT_SENHA com a senha do certificado');
  const cert = lerPfx(readFileSync(a.pfx), senha);
  const { chavePrivadaPem: chavePem, certificadoPem } = cert;
  console.log(`certificado: ${cert.titular} (válido até ${cert.validoAte.toLocaleDateString('pt-BR')})`);
  if (cert.validoAte < new Date()) throw new Error('o certificado está vencido');
  if (cert.cadeia.length === 0) console.log('aviso: o .pfx não traz a cadeia da AC; se a SEFAZ responder 403, exporte o certificado incluindo a cadeia');
  const mtls: Mtls = { chavePem, certificadoPem, cadeiaPem: cert.cadeia, ca: a.ca ? readFileSync(a.ca) : undefined };
  const uf = a.uf!;
  const cnpjCert = /:([0-9A-Z]{14})$/.exec(cert.titular)?.[1];
  const ir = (servico: Parameters<typeof enderecoServico>[2], xmlMsg: string, modelo: 55 | 65 = 55): Promise<string> => {
    const e = enderecoServico(uf, ambiente, servico, modelo);
    const url = a.simulada ? a.simulada.replace(/\/$/, '') + new URL(e.url).pathname : e.url;
    return chamar({ url, wsdl: e.wsdl, operacao: e.operacao, xmlMsg, mtls });
  };
  console.log(a.simulada ? `SEFAZ SIMULADA em ${a.simulada}` : `ambiente: ${ambiente === 2 ? 'HOMOLOGAÇÃO' : 'PRODUÇÃO'} (${uf})`);

  if (comando === 'status') {
    const r = lerRetornoStatus(await ir('statusServico', consStatServ(uf, ambiente)));
    console.log(`${r.cStat} ${r.xMotivo}${r.tMed ? ` (tempo médio ${r.tMed}s)` : ''}`);
  } else if (comando === 'consultar') {
    if (!a.chave) throw new Error('informe --chave');
    const r = lerRetornoConsulta(await ir('consultaProtocolo', consSitNFe(ambiente, a.chave)));
    console.log(`${r.cStat} ${r.xMotivo}${r.protocolo ? ` | protocolo ${r.protocolo.nProt ?? '-'}` : ''}`);
  } else if (comando === 'emitir') {
    if (!a.nota) throw new Error('informe --nota com o JSON dos dados da NF-e');
    const dados = JSON.parse(readFileSync(a.nota, 'utf8').replace(/^\uFEFF/, '')) as DadosNfe;
    // O CNPJ do emitente tem de ser o do certificado (senão a SEFAZ rejeita); "DO_CERTIFICADO" preenche a partir dele.
    if (dados.emitente.cnpj === 'DO_CERTIFICADO') {
      if (!cnpjCert) throw new Error('o certificado não traz CNPJ no nome; informe o CNPJ do emitente na nota');
      dados.emitente.cnpj = cnpjCert;
    }
    if (dados.responsavelTecnico?.cnpj === 'DO_CERTIFICADO') {
      if (!cnpjCert) throw new Error('o certificado não traz CNPJ no nome; informe o CNPJ do responsável técnico');
      dados.responsavelTecnico.cnpj = cnpjCert;
    }
    if (cnpjCert && dados.emitente.cnpj.replace(/[.\/-]/g, '').toUpperCase() !== cnpjCert) {
      console.log(`aviso: o CNPJ do emitente (${dados.emitente.cnpj}) difere do certificado (${cnpjCert}); a SEFAZ deve rejeitar`);
    }
    if (dados.ambiente !== ambiente) throw new Error(`a nota está com ambiente ${dados.ambiente}, mas o comando roda em ${ambiente}`);
    const { xml, chave } = gerarXmlNfe(dados);
    const modelo = dados.modelo ?? 55;
    let assinada = assinarNfe(xml, { chavePrivadaPem: chavePem, certificadoPem });
    if (modelo === 65) {
      const versao = Number(a.qrcode) as 2 | 3;
      const csc = versao === 2 ? { id: a['csc-id'] ?? '', codigo: process.env.SGPC_CSC ?? '' } : undefined;
      if (csc && (!csc.id || !csc.codigo)) throw new Error('QR Code versão 2 exige --csc-id e o CSC na variável SGPC_CSC');
      assinada = incluirQrCode(assinada, { uf, versao, csc, chavePrivadaPem: chavePem });
      console.log(`NFC-e, QR Code versão ${versao}`);
    }
    const idLote = Number(a.lote ?? Date.now().toString().slice(-9));
    const r = lerRetornoEnvio(await ir('autorizacao', enviNFe(idLote, assinada, true), modelo));
    console.log(`lote: ${r.cStat} ${r.xMotivo}`);
    if (!r.protocolo) throw new Error('a SEFAZ não devolveu protocolo');
    console.log(`nota ${chave}: ${r.protocolo.cStat} ${r.protocolo.xMotivo}${r.protocolo.nProt ? ` | protocolo ${r.protocolo.nProt}` : ''}`);
    if (autorizada(r.protocolo.cStat)) {
      const saida = a.saida ?? `${chave}-nfeProc.xml`;
      writeFileSync(saida, montarProcNfe(assinada, r.protocolo.xml));
      console.log(`salvo em ${saida}`);
    } else {
      process.exitCode = 2;
    }
  } else if (comando === 'cancelar' || comando === 'corrigir' || comando === 'manifestar') {
    if (!a.chave) throw new Error('informe --chave');
    if (!cnpjCert) throw new Error('o certificado não traz CNPJ no nome');
    const d = { ambiente, chave: a.chave, cnpj: cnpjCert, dhEvento: agoraBrasilia() };
    const { xml } =
      comando === 'cancelar'
        ? gerarEventoCancelamento({ ...d, protocolo: a.protocolo ?? '', justificativa: a.justificativa ?? '' })
        : comando === 'manifestar'
          ? gerarEventoManifestacao({ ...d, manifestacao: (a.tipo ?? '') as ManifestacaoTipo, justificativa: a.justificativa })
          : gerarEventoCce({ ...d, sequencia: Number(a.sequencia ?? 1), correcao: a.correcao ?? '' });
    const assinado = assinarEvento(xml, { chavePrivadaPem: chavePem, certificadoPem });
    const idLote = Number(a.lote ?? Date.now().toString().slice(-9));
    const r = lerRetornoEvento(await ir(comando === 'manifestar' ? 'recepcaoEventoNacional' : 'recepcaoEvento', envEvento(idLote, [assinado])));
    console.log(`lote: ${r.cStat} ${r.xMotivo}`);
    const ev = r.eventos[0];
    if (!ev) throw new Error('a SEFAZ não devolveu o resultado do evento');
    console.log(`${NOME_EVENTO[comando]} ${a.chave}: ${ev.cStat} ${ev.xMotivo}${ev.nProt ? ` | protocolo ${ev.nProt}` : ''}`);
    if (eventoRegistrado(ev.cStat)) {
      const saida = a.saida ?? `${a.chave}-${comando === 'cancelar' ? 'cancelamento' : comando === 'manifestar' ? `manifestacao-${a.tipo}` : 'cce'}.xml`;
      writeFileSync(saida, montarProcEvento(assinado, ev.xml));
      console.log(`salvo em ${saida}`);
    } else {
      process.exitCode = 2;
    }
  } else if (comando === 'distribuicao') {
    if (!cnpjCert) throw new Error('o certificado não traz CNPJ no nome');
    const b = { ambiente, cnpj: cnpjCert, cUFAutor: CODIGO_UF[uf.toUpperCase()] };
    const msg = a.chave ? distPorChave({ ...b, chave: a.chave }) : distPorUltNsu({ ...b, ultNSU: a.nsu ?? 0 });
    const r = lerRetornoDistDfe(await ir('distribuicaoDFe', msg));
    console.log(`distribuição: ${r.cStat} ${r.xMotivo} | ultNSU ${r.ultNSU} maxNSU ${r.maxNSU}`);
    if (a.saida && r.documentos.length) mkdirSync(a.saida, { recursive: true });
    for (const doc of r.documentos) {
      const resumo =
        doc.tipo === 'resNFe' ? ((n) => `${n.chave} ${n.nomeEmitente} R$ ${n.valor.toFixed(2)} situação ${n.situacao}`)(lerResumoNfe(doc.xml))
        : doc.tipo === 'resEvento' || doc.tipo === 'procEventoNFe' ? ((e) => `${e.chave} ${e.descricao} (${e.tipoEvento})`)(lerResumoEvento(doc.xml))
        : doc.tipo === 'procNFe' ? `${/Id="NFe(\d{44})"/.exec(doc.xml)?.[1] ?? ''} NF-e completa`
        : doc.schema;
      console.log(`NSU ${doc.nsu} ${doc.schema}: ${resumo}`);
      if (a.saida) writeFileSync(join(a.saida, `${doc.nsu}-${doc.schema.replace(/\.xsd$/, '')}.xml`), doc.xml);
    }
    if (a.chave) {
      // consulta por chave: não mexe na sequência de NSU
    } else if (!temDocumentos(r.cStat) || r.ultNSU === r.maxNSU) {
      console.log(`aguarde uma hora antes de consultar de novo (próxima a partir de ${proximaConsulta(r).toLocaleTimeString('pt-BR')}); antes disso a RFB responde 656 e bloqueia o CNPJ`);
    } else {
      console.log(`há mais documentos: consulte de novo com --nsu ${r.ultNSU}`);
    }
  } else if (comando === 'inutilizar') {
    if (!cnpjCert) throw new Error('o certificado não traz CNPJ no nome');
    if (!a.serie || !a.de || !a.ate) throw new Error('informe --serie, --de e --ate');
    const ano = a.ano ? Number(a.ano) : new Date(Date.now() - 3 * 3600_000).getUTCFullYear() % 100;
    const { xml } = gerarInutilizacao({ ambiente, cUF: CODIGO_UF[uf.toUpperCase()], ano, cnpj: cnpjCert, serie: Number(a.serie), numeroInicial: Number(a.de), numeroFinal: Number(a.ate), justificativa: a.justificativa ?? '' });
    const assinado = assinarInutilizacao(xml, { chavePrivadaPem: chavePem, certificadoPem });
    const r = lerRetornoInutilizacao(await ir('inutilizacao', assinado));
    console.log(`inutilização ${a.de}-${a.ate} (série ${a.serie}): ${r.cStat} ${r.xMotivo}${r.nProt ? ` | protocolo ${r.nProt}` : ''}`);
    if (inutilizada(r.cStat)) {
      const saida = a.saida ?? `inutilizacao-${a.serie}-${a.de}-${a.ate}.xml`;
      writeFileSync(saida, montarProcInutilizacao(assinado, r.xml));
      console.log(`salvo em ${saida}`);
    } else {
      process.exitCode = 2;
    }
  } else {
    throw new Error(`comando desconhecido: ${comando}`);
  }
}

main().catch((e: unknown) => {
  console.error(`erro: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
});
