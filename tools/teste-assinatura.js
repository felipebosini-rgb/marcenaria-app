// Confere a assinatura do evento "Ciência da Operação" (XMLDSig RSA-SHA1, C14N) feita em Node puro pelo pacote fiscal,
// do jeito que a Receita valida: assinatura válida, resumo (DigestValue) do infEvento correto e certificado no KeyInfo.
// Usa um certificado de teste (autoassinado, sem valor fiscal). Roda em qualquer sistema (Node >= 22.18).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sefaz = require('../servidor/sefaz');
const certificado = require('../servidor/certificado');

(async () => {
  const fiscal = await import('../servidor/fiscal/src/index.ts');
  const pasta = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kl-assina-'));
  const cfg = {};
  certificado.guardar({ dados: pasta, cfg, nome: 'teste', senha: 'SENHA123', arquivo: fs.readFileSync(path.join(__dirname, 'teste-certificado.pfx')), fiscal });
  const cert = certificado.tlsDe(cfg, 'teste', fiscal);
  fs.rmSync(pasta, { recursive: true, force: true });
  const chave = '41261099888777000166550010000045671000045678';
  const assinado = sefaz.eventoCiencia(fiscal, { cnpj: '11222333000181', ambiente: 'homologacao', uf: 'PR' }, chave, cert);
  const id = 'ID210210' + chave + '01';
  const falha = (m) => { console.error('FALHOU: ' + m + '\n' + assinado); process.exit(1); };
  if (!/<SignatureMethod Algorithm="http:\/\/www.w3.org\/2000\/09\/xmldsig#rsa-sha1"/.test(assinado)) falha('SignatureMethod não é rsa-sha1');
  if (!/<DigestMethod Algorithm="http:\/\/www.w3.org\/2000\/09\/xmldsig#sha1"/.test(assinado)) falha('DigestMethod não é sha1');
  if (!assinado.includes('<Reference URI="#' + id + '">')) falha('Reference URI errado');
  if (!/<cOrgao>91<\/cOrgao>/.test(assinado)) falha('a ciência vai ao Ambiente Nacional (cOrgao 91)');
  if (!/<dhEvento>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00<\/dhEvento>/.test(assinado)) falha('dhEvento sem fuso de Brasília');
  // resumo esperado: infEvento canônico (herda o xmlns do evento), calculado aqui de forma independente
  const inf = /<infEvento[\s\S]*<\/infEvento>/.exec(assinado)[0].replace('<infEvento ', '<infEvento xmlns="http://www.portalfiscal.inf.br/nfe" ');
  const esperado = crypto.createHash('sha1').update(inf, 'utf8').digest('base64');
  const digest = (/<DigestValue>([^<]+)<\/DigestValue>/.exec(assinado) || [])[1];
  if (digest !== esperado) falha('DigestValue ' + digest + ' diferente do esperado ' + esperado);
  const x509 = (/<X509Certificate>([A-Za-z0-9+/=]+)<\/X509Certificate>/.exec(assinado) || [])[1];
  if (!x509 || new crypto.X509Certificate(Buffer.from(x509, 'base64')).subject.indexOf('Klistocch Teste') < 0) falha('certificado errado no KeyInfo');
  if (!fiscal.verificarAssinatura(assinado, 'infEvento')) falha('a assinatura não confere');
  const adulterado = assinado.replace('<nSeqEvento>1</nSeqEvento>', '<nSeqEvento>2</nSeqEvento>');
  if (fiscal.verificarAssinatura(adulterado, 'infEvento')) falha('assinatura de XML adulterado passou');
  console.log('Assinatura do evento: ok');
})().catch((e) => { console.error('FALHOU:', e); process.exit(1); });
