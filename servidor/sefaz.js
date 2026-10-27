'use strict';
/*
 * Notas de compra direto da Receita (Ambiente Nacional da NF-e).
 *
 * 1. Distribuição de DF-e: com o certificado A1 da empresa, busca as NF-e emitidas contra o CNPJ,
 *    em lotes de até 50, continuando sempre do último NSU recebido. Só existem os últimos 90 dias.
 * 2. Antes da manifestação, a Receita entrega só o resumo da nota (resNFe). O servidor envia a
 *    "Ciência da Operação" (evento 210210, assinado com o certificado) e o XML completo chega
 *    nas próximas consultas.
 * 3. A Receita bloqueia quem consulta sem necessidade (cStat 656). Quando não há nada novo,
 *    o servidor espera uma hora antes de consultar de novo.
 *
 * A assinatura do evento usa o próprio Windows (.NET SignedXml, RSA-SHA1 + C14N, como pede a NF-e).
 */
const https = require('https');
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const { spawnSync } = require('child_process');
const { ErroCobranca } = require('./cobranca-erro');
const notas = require('./notas');

const URLS = {
  producao: {
    dist: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
    evento: 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
  },
  homologacao: {
    dist: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
    evento: 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
  },
};
const UF = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
  MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 };
const UMA_HORA = 3600 * 1000;
const NS = 'http://www.portalfiscal.inf.br/nfe';

// Autoridades certificadoras ICP-Brasil (o pacote do Windows traz o arquivo; ver o CI). Somadas às raízes comuns.
let caExtra = null;
function cas() {
  if (caExtra === null) {
    try { caExtra = fs.readFileSync(path.join(__dirname, 'icp-brasil.pem'), 'utf8'); } catch (e) { caExtra = ''; }
    // arquivo estragado não pode derrubar a conexão: testa antes de usar
    if (caExtra) { try { tls.createSecureContext({ ca: tls.rootCertificates.concat([caExtra]) }); } catch (e) { console.error('icp-brasil.pem ignorado:', e.message); caExtra = ''; } }
  }
  return caExtra ? tls.rootCertificates.concat([caExtra]) : undefined;
}

function soap(url, acao, servico, corpo, cert, opcoes) {
  const env = '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">' +
    '<soap12:Body>' + (acao === 'nfeDistDFeInteresse'
      ? '<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/' + servico + '"><nfeDadosMsg>' + corpo + '</nfeDadosMsg></nfeDistDFeInteresse>'
      : '<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/' + servico + '">' + corpo + '</nfeDadosMsg>') +
    '</soap12:Body></soap12:Envelope>';
  const u = new URL(url);
  return new Promise((ok, falha) => {
    const rq = https.request({
      host: u.hostname, port: u.port || 443, path: u.pathname, method: 'POST',
      pfx: cert.pfx, passphrase: cert.passphrase, ca: (opcoes && opcoes.ca) || cas(),
      rejectUnauthorized: !(opcoes && opcoes.inseguroSoParaTeste),
      headers: { 'content-type': 'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/' + servico + '/' + acao + '"', 'content-length': Buffer.byteLength(env) },
      timeout: 40000,
    }, (rs) => {
      const ps = []; rs.on('data', (c) => ps.push(c));
      rs.on('end', () => {
        const t = Buffer.concat(ps).toString('utf8');
        if (rs.statusCode >= 500 && !/<cStat>/.test(t)) return falha(new ErroCobranca('indisponivel', 'A Receita está indisponível agora (' + rs.statusCode + ').', 503));
        ok(t);
      });
    });
    rq.on('timeout', () => rq.destroy(new Error('tempo')));
    rq.on('error', (e) => {
      if (/certificate|self.signed|issuer|CERT_/i.test(e.code + ' ' + e.message)) falha(new ErroCobranca('tls', 'Não consegui validar o certificado da Receita (' + (e.code || e.message) + '). Atualize o Klistocch para receber a cadeia ICP-Brasil.', 503));
      else falha(new ErroCobranca('sem_conexao', 'Sem conexão com a Receita. Tente de novo quando a internet voltar.', 503));
    });
    rq.end(env);
  });
}

// ---------- distribuição ----------
function pedidoDist(c, nsuOuChave) {
  const consulta = /^\d{44}$/.test(nsuOuChave)
    ? '<consChNFe><chNFe>' + nsuOuChave + '</chNFe></consChNFe>'
    : '<distNSU><ultNSU>' + String(nsuOuChave || '0').padStart(15, '0') + '</ultNSU></distNSU>';
  return '<distDFeInt xmlns="' + NS + '" versao="1.01"><tpAmb>' + (c.ambiente === 'producao' ? 1 : 2) + '</tpAmb><cUFAutor>' + (UF[c.uf] || 41) +
    '</cUFAutor><CNPJ>' + c.cnpj + '</CNPJ>' + consulta + '</distDFeInt>';
}
function lerRetDist(t) {
  const ret = notas.tag(t, 'retDistDFeInt');
  if (!ret) throw new ErroCobranca('resposta', 'Resposta inesperada da Receita.', 502);
  const docs = [];
  const re = /<docZip\b[^>]*NSU="(\d+)"[^>]*schema="([^"]+)"[^>]*>([^<]+)<\/docZip>/g;
  let m;
  while ((m = re.exec(ret))) {
    let xml = '';
    try { xml = zlib.gunzipSync(Buffer.from(m[3], 'base64')).toString('utf8'); } catch (e) { xml = ''; }
    docs.push({ nsu: m[1], schema: m[2], xml });
  }
  return { cStat: notas.texto(ret, 'cStat'), xMotivo: notas.texto(ret, 'xMotivo'), ultNSU: notas.texto(ret, 'ultNSU'), maxNSU: notas.texto(ret, 'maxNSU'), docs };
}

// ---------- ciência da operação ----------
function agoraBrasilia() {
  const d = new Date(Date.now() - 3 * UMA_HORA);
  return d.toISOString().slice(0, 19) + '-03:00';
}
function eventoCiencia(c, chave) {
  const id = 'ID210210' + chave + '01';
  return '<evento xmlns="' + NS + '" versao="1.00"><infEvento Id="' + id + '"><cOrgao>91</cOrgao><tpAmb>' + (c.ambiente === 'producao' ? 1 : 2) + '</tpAmb>' +
    '<CNPJ>' + c.cnpj + '</CNPJ><chNFe>' + chave + '</chNFe><dhEvento>' + agoraBrasilia() + '</dhEvento><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento>' +
    '<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Ciencia da Operacao</descEvento></detEvento></infEvento></evento>';
}

// assinatura XMLDSig pelo .NET do Windows (SignedXml), RSA-SHA1 e C14N
const SCRIPT_ASSINA = [
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName System.Security',
  '$e=[Console]::In.ReadToEnd() | ConvertFrom-Json',
  '$pfx=[Convert]::FromBase64String($e.pfx)',
  "$flags=[System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]'Exportable,UserKeySet'",
  '$cert=New-Object System.Security.Cryptography.X509Certificates.X509Certificate2 -ArgumentList @($pfx,$e.senha,$flags)',
  '$doc=New-Object System.Xml.XmlDocument',
  '$doc.PreserveWhitespace=$false',
  '$doc.LoadXml($e.xml)',
  '$sx=New-Object System.Security.Cryptography.Xml.SignedXml($doc)',
  '$sx.SigningKey=[System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)',
  "$sx.SignedInfo.SignatureMethod='http://www.w3.org/2000/09/xmldsig#rsa-sha1'",
  "$sx.SignedInfo.CanonicalizationMethod='http://www.w3.org/TR/2001/REC-xml-c14n-20010315'",
  '$ref=New-Object System.Security.Cryptography.Xml.Reference',
  "$ref.Uri='#'+$e.id",
  "$ref.DigestMethod='http://www.w3.org/2000/09/xmldsig#sha1'",
  '$ref.AddTransform((New-Object System.Security.Cryptography.Xml.XmlDsigEnvelopedSignatureTransform))',
  '$ref.AddTransform((New-Object System.Security.Cryptography.Xml.XmlDsigC14NTransform))',
  '$sx.AddReference($ref)',
  '$ki=New-Object System.Security.Cryptography.Xml.KeyInfo',
  '$ki.AddClause((New-Object System.Security.Cryptography.Xml.KeyInfoX509Data($cert)))',
  '$sx.KeyInfo=$ki',
  '$sx.ComputeSignature()',
  '[void]$doc.DocumentElement.AppendChild($doc.ImportNode($sx.GetXml(),$true))',
  '[Console]::Out.Write($doc.DocumentElement.OuterXml)',
].join('\n');
function assinarWindows(xml, id, cert) {
  if (process.platform !== 'win32') throw new ErroCobranca('assinatura', 'A assinatura do evento só funciona no Windows.', 503);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT_ASSINA], {
    input: JSON.stringify({ xml, id, pfx: cert.pfx.toString('base64'), senha: cert.passphrase }), encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  if (r.status !== 0 || !/<Signature/.test(r.stdout || '')) throw new ErroCobranca('assinatura', 'Não consegui assinar o evento com o certificado: ' + String(r.stderr || r.error || '').trim().slice(0, 300), 503);
  return r.stdout.trim();
}

function lerRetEvento(t) {
  const r = {};
  const re = /<retEvento\b[\s\S]*?<\/retEvento>/g;
  let m;
  while ((m = re.exec(t))) {
    const inf = notas.tag(m[0], 'infEvento');
    r[notas.texto(inf, 'chNFe')] = { cStat: notas.texto(inf, 'cStat'), xMotivo: notas.texto(inf, 'xMotivo') };
  }
  return { cStat: notas.texto(notas.tag(t, 'retEnvEvento'), 'cStat'), xMotivo: notas.texto(notas.tag(t, 'retEnvEvento'), 'xMotivo'), eventos: r };
}

// ---------- rotina ----------
function lerResumo(xml) {
  return {
    chave: notas.texto(xml, 'chNFe'),
    emitente: { cnpj: notas.texto(xml, 'CNPJ') || notas.texto(xml, 'CPF'), nome: notas.texto(xml, 'xNome') },
    emissao: notas.texto(xml, 'dhEmi').slice(0, 10),
    valor: Number(notas.texto(xml, 'vNF')) || 0,
    situacao: notas.texto(xml, 'cSitNFe'), // 1 autorizada, 2 denegada, 3 cancelada
  };
}

/*
 * Uma rodada: consulta enquanto houver documentos (até 10 lotes), guarda notas e resumos,
 * manda a ciência das notas novas. Estado em cfg.nfe (gravado pelo chamador).
 * ctx: { db, aplicar, cfg (aberto), certificado: {pfx, passphrase}, assinar?, opcoesTls? }
 */
async function rodada(ctx) {
  const c = ctx.cfg.nfe;
  const est = c.estado || (c.estado = {});
  const res = { lotes: 0, notas: 0, resumos: 0, ciencias: 0, mensagem: '' };
  if (est.aguardarAte && Date.now() < est.aguardarAte && !ctx.forcar) {
    res.mensagem = 'Aguardando a Receita liberar nova consulta.';
    return res;
  }
  const urls = URLS[c.ambiente === 'producao' ? 'producao' : 'homologacao'];
  const u = (ctx.urls && ctx.urls.dist) || urls.dist;
  const ue = (ctx.urls && ctx.urls.evento) || urls.evento;
  const assinar = ctx.assinar || assinarWindows;
  est.pendentes = est.pendentes || {};
  for (let i = 0; i < 10; i++) {
    const t = await soap(u, 'nfeDistDFeInteresse', 'NFeDistribuicaoDFe', pedidoDist(c, est.ultNSU || '0'), ctx.certificado, ctx.opcoesTls);
    const r = lerRetDist(t);
    res.lotes++;
    est.ultimo = { em: new Date().toISOString(), cStat: r.cStat, xMotivo: r.xMotivo };
    if (r.cStat === '656') { est.aguardarAte = Date.now() + UMA_HORA; res.mensagem = 'A Receita pediu para esperar uma hora (consumo indevido).'; break; }
    if (r.ultNSU) est.ultNSU = r.ultNSU;
    if (r.cStat === '137') { est.aguardarAte = Date.now() + UMA_HORA; break; }
    if (r.cStat !== '138') { res.mensagem = 'Receita: ' + r.cStat + ' ' + r.xMotivo; est.aguardarAte = Date.now() + UMA_HORA; break; }
    for (const d of r.docs) {
      if (/^procNFe|^nfeProc/i.test(d.schema)) {
        try {
          const nota = notas.lerNFe(d.xml);
          delete est.pendentes[nota.chave];
          // a Receita também entrega notas em que a empresa é só transportadora ou autorizada: não são compras
          if (nota.destinatario && nota.destinatario !== c.cnpj) { res.ignoradas = (res.ignoradas || 0) + 1; continue; }
          notas.guardarNota(ctx, nota, 'receita'); res.notas++;
        } catch (e) { /* xml estranho: segue */ }
      } else if (/^resNFe/i.test(d.schema)) {
        const s = lerResumo(d.xml);
        if (!s.chave) continue;
        const ja = ctx.db.cols.notas[s.chave];
        if (!ja || ja.resumo) {
          ctx.aplicar('set', 'notas', s.chave, { chave: s.chave, resumo: true, emitente: s.emitente, emissao: s.emissao, valor: s.valor, itens: [], origem: 'receita', situacao: s.situacao, importadaEm: new Date().toISOString().slice(0, 10) });
          res.resumos++;
        }
        if (s.situacao === '1' && !est.pendentes[s.chave] && !(ja && !ja.resumo)) est.pendentes[s.chave] = { desde: Date.now(), ciencia: false };
      } else if (/^procEventoNFe|^resEvento/i.test(d.schema)) {
        // cancelamento pelo fornecedor
        if (notas.texto(d.xml, 'tpEvento') === '110111') {
          const ch = notas.texto(d.xml, 'chNFe');
          if (ctx.db.cols.notas[ch]) { notas.tirarPrecoDaNota(ctx, ch); ctx.aplicar('update', 'notas', ch, { cancelada: true }); }
          delete est.pendentes[ch];
        }
      }
    }
    if (!r.maxNSU || Number(r.ultNSU) >= Number(r.maxNSU)) { est.aguardarAte = Date.now() + UMA_HORA; break; }
  }
  // ciência das notas novas (até 20 por lote)
  const semCiencia = Object.keys(est.pendentes).filter((k) => !est.pendentes[k].ciencia).slice(0, 20);
  if (semCiencia.length) {
    const eventos = semCiencia.map((ch) => assinar(eventoCiencia(c, ch), 'ID210210' + ch + '01', ctx.certificado));
    const lote = '<envEvento xmlns="' + NS + '" versao="1.00"><idLote>' + String(Date.now()).slice(-15) + '</idLote>' + eventos.join('') + '</envEvento>';
    const t = await soap(ue, 'nfeRecepcaoEventoNF', 'NFeRecepcaoEvento4', lote, ctx.certificado, ctx.opcoesTls);
    const r = lerRetEvento(t);
    for (const ch of semCiencia) {
      const ev = r.eventos[ch];
      // 135 registrado; 573 duplicidade (já tinha ciência); 596 fora do prazo
      if (ev && ['135', '136', '573'].includes(ev.cStat)) { est.pendentes[ch].ciencia = true; res.ciencias++; }
      else if (ev && ev.cStat === '596') delete est.pendentes[ch];
      else est.pendentes[ch].erro = ev ? ev.cStat + ' ' + ev.xMotivo : r.cStat + ' ' + r.xMotivo;
    }
    // o XML completo chega nos próximos lotes (na próxima consulta, daqui a uma hora)
  }
  // pendências antigas (mais de 7 dias sem XML) saem da fila
  for (const k of Object.keys(est.pendentes)) if (Date.now() - est.pendentes[k].desde > 7 * 24 * UMA_HORA) delete est.pendentes[k];
  return res;
}

module.exports = { rodada, pedidoDist, lerRetDist, eventoCiencia, lerRetEvento, assinarWindows, URLS, UF, SCRIPT_ASSINA };
