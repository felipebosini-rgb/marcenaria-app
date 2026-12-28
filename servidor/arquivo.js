'use strict';
// Gravação segura de arquivos pequenos (JSON): grava numa cópia, força para o disco (fsync) e só então troca.
// Queda de energia no meio deixa o arquivo antigo inteiro. No Windows o antivírus pode segurar o arquivo: tenta 5 vezes.
const fs = require('fs');
const disco = require('./disco');

function gravarArquivoSeguro(arq, texto, sufixo) {
  const tmp = arq + (sufixo || '.tmp');
  const fd = disco.abrirParaGravar(tmp);
  try { disco.escreverTudo(fd, texto); disco.forcar(fd); } finally { fs.closeSync(fd); }
  for (let n = 5; ; n--) {
    try { fs.renameSync(tmp, arq); return; }
    catch (e) { if (n <= 1) throw e; const ate = Date.now() + 200; while (Date.now() < ate) { /* antivírus segurando o arquivo */ } }
  }
}
function lerJson(arq) { return JSON.parse(fs.readFileSync(arq, 'utf8')); }

// grava o JSON e guarda a versão anterior (arq.bak), para recuperar se o arquivo se perder
function gravarJsonComCopia(arq, obj) {
  const texto = JSON.stringify(obj, null, 2);
  let atual = null;
  try { atual = fs.readFileSync(arq, 'utf8'); } catch (e) { atual = null; }
  if (atual === texto) return;
  if (atual) { try { JSON.parse(atual); gravarArquivoSeguro(arq + '.bak', atual); } catch (e) { /* atual ilegível: não vira cópia */ } }
  gravarArquivoSeguro(arq, texto);
}

module.exports = { gravarArquivoSeguro, lerJson, gravarJsonComCopia };
