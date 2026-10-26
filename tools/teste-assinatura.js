// Confere no Windows a assinatura do evento "Ciência da Operação" (XMLDSig RSA-SHA1, C14N),
// do jeito que a Receita valida: assinatura válida e resumo (DigestValue) do infEvento correto.
// Usa um certificado de teste (autoassinado, sem valor fiscal).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const sefaz = require('../servidor/sefaz');
if (process.platform !== 'win32') { console.log('Assinatura só no Windows; pulando.'); process.exit(0); }
const cert = { pfx: fs.readFileSync(path.join(__dirname, 'teste-certificado.pfx')), passphrase: 'SENHA123' };
const chave = '41261099888777000166550010000045671000045678';
const xml = sefaz.eventoCiencia({ cnpj: '11222333000181', ambiente: 'homologacao' }, chave);
const id = 'ID210210' + chave + '01';
const assinado = sefaz.assinarWindows(xml, id, cert);
const falha = (m) => { console.error('FALHOU: ' + m + '\n' + assinado); process.exit(1); };
if (!/<SignatureMethod Algorithm="http:\/\/www.w3.org\/2000\/09\/xmldsig#rsa-sha1"/.test(assinado)) falha('SignatureMethod não é rsa-sha1');
if (!/<DigestMethod Algorithm="http:\/\/www.w3.org\/2000\/09\/xmldsig#sha1"/.test(assinado)) falha('DigestMethod não é sha1');
if (!assinado.includes('<Reference URI="#' + id + '">')) falha('Reference URI errado');
if (!/<X509Certificate>[A-Za-z0-9+/=]+<\/X509Certificate>/.test(assinado)) falha('sem X509Certificate');
// resumo esperado: infEvento canônico (herda o xmlns do evento)
const inf = /<infEvento[\s\S]*<\/infEvento>/.exec(xml)[0].replace('<infEvento ', '<infEvento xmlns="http://www.portalfiscal.inf.br/nfe" ');
const esperado = crypto.createHash('sha1').update(inf, 'utf8').digest('base64');
const digest = (/<DigestValue>([^<]+)<\/DigestValue>/.exec(assinado) || [])[1];
if (digest !== esperado) falha('DigestValue ' + digest + ' diferente do esperado ' + esperado);
// e o próprio .NET confere a assinatura
const ps = ["$ErrorActionPreference='Stop'", 'Add-Type -AssemblyName System.Security', '$d=New-Object System.Xml.XmlDocument', '$d.PreserveWhitespace=$true',
  '$d.LoadXml([Console]::In.ReadToEnd())', '$s=New-Object System.Security.Cryptography.Xml.SignedXml($d)',
  "$s.LoadXml($d.GetElementsByTagName('Signature')[0])", '[Console]::Out.Write($s.CheckSignature())'].join(';');
const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { input: assinado, encoding: 'utf8' });
if (String(r.stdout).trim() !== 'True') falha('CheckSignature: ' + r.stdout + r.stderr);
console.log('Assinatura OK: rsa-sha1, resumo do infEvento confere e o .NET valida a assinatura.');
