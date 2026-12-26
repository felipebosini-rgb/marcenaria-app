'use strict';
/*
 * Volta as senhas do config.json para o formato da versão anterior (aes1, sem o campo).
 * Use antes de subir uma versão antiga do Klistocch, com o servidor DESLIGADO:
 *
 *   node servidor/segredo-voltar.js [pasta dos dados]
 *
 * Padrão: a pasta em KLISTOCCH_DADOS (ou a pasta do servidor). Usa a mesma KLISTOCCH_CHAVE_MESTRA do servidor.
 * Guarda a cópia config.json.antes-de-voltar antes de gravar. Se alguma senha não confere, não grava nada e sai com 1.
 * Nunca imprime senha nem trecho do config.json.
 */
const fs = require('fs');
const path = require('path');
const segredo = require('./segredo');
const amb = require('./ambiente');
const { gravarArquivoSeguro } = require('./arquivo');

const pasta = path.resolve(process.argv[2] || process.env.KLISTOCCH_DADOS || path.join(__dirname));
const arq = path.join(pasta, 'config.json');

function falha(msg) { console.error(msg); process.exitCode = 1; }
// o servidor grava a batida da trava (servidor.trava) a cada 10 s; batida com mais de 30 s é trava velha (mesmo critério de server.js)
function servidorLigado() {
  try {
    const t = JSON.parse(fs.readFileSync(path.join(pasta, 'servidor.trava'), 'utf8'));
    return !!t && Date.now() - Number(t.batida || 0) <= 30000;
  } catch (e) { return false; }
}

if (!amb.CHAVE_MESTRA) falha('Falta KLISTOCCH_CHAVE_MESTRA (a mesma do servidor). Nada foi alterado.');
else if (!fs.existsSync(arq)) falha('Não encontrei o config.json em ' + pasta + '. Nada foi alterado.');
else if (servidorLigado()) falha('O servidor está ligado nesta pasta; pare antes. Nada foi alterado. Se ele acabou de cair, espere 30 segundos e tente de novo.');
else {
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { cfg = null; } // a mensagem do JSON pode trazer um trecho do arquivo: não a mostro
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) falha('Não consegui ler o config.json em ' + pasta + '. Nada foi alterado.');
  else {
    const r = segredo.voltarAntigo(cfg);
    if (r.falhou > 0) falha('Não voltei: ' + r.falhou + ' senha(s) não conferiram (copiadas de outro campo, ou o config.json foi mexido). Campos: ' + r.campos.join(', ') + '. Nada foi gravado.');
    else if (!r.voltou) console.log('Nenhuma senha no formato novo. Nada a fazer.');
    else {
      fs.copyFileSync(arq, arq + '.antes-de-voltar');
      gravarArquivoSeguro(arq, JSON.stringify(cfg, null, 2));
      console.log('Senhas voltadas para o formato antigo: ' + r.voltou + '. Cópia do config.json: config.json.antes-de-voltar. Agora pode subir a versão antiga.');
    }
  }
}
