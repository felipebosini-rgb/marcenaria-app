'use strict';
/*
 * Diário das gravações (dados/diario.jsonl), regra do SGPC: a gravação vai para o disco ANTES de mudar a memória.
 *
 * Cada linha é um lote {seq, em, ops: [{op, coll, id, data}], chave?, resposta?}, escrito inteiro e forçado ao disco
 * (fsync) num descritor que fica aberto. Se a escrita falhar, o pedaço gravado é cortado de volta e o erro sobe: quem
 * chamou não muda a memória (tudo ou nada).
 *
 * Corte: depois que o db.json (com seq N) foi trocado no disco, o diário atual vira diario.anterior.jsonl e começa um
 * novo. Ao ligar, o servidor lê o anterior e depois o atual, aplicando só as linhas com seq > db.seq, em sequência
 * (seq = db.seq + 1, + 2…). Linha quebrada no fim (queda no meio da escrita) é descartada com aviso. Linha quebrada no
 * meio é pulada só se a próxima continua a sequência (era o pedaço de uma escrita que falhou e nunca foi confirmada);
 * se faltar um número, a leitura para ali e avisa. Ver docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md §13.1 e §13.10.
 */
const fs = require('fs');
const path = require('path');

// sistema de arquivos sem fsync (alguns de rede): segue sem
function fsyncOk(fd) { try { fs.fsyncSync(fd); } catch (e) { if (e.code !== 'EINVAL' && e.code !== 'ENOTSUP') throw e; } }
// a pasta também vai ao disco (arquivo novo ou renomeado); no Windows não se abre pasta: ignora
function fsyncPasta(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch (e) { /* Windows ou sistema sem suporte */ }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* segue */ } } }
}
const erroDisco = (m) => Object.assign(new Error(m), { code: 'EIO' });

function criar(dir, opcoes) {
  opcoes = opcoes || {};
  const ATUAL = path.join(dir, 'diario.jsonl');
  const ANTERIOR = path.join(dir, 'diario.anterior.jsonl');
  // só nos testes automáticos: com o arquivo "teste-falha-diario" na pasta, a próxima escrita grava meia linha e falha
  const FALHA = opcoes.teste ? path.join(dir, 'teste-falha-diario') : null;
  let fd = null, tam = 0, quebrado = false; // quebrado: sobrou pedaço no fim que não deu para cortar (a próxima linha começa em outra)
  const estat = { gravacoes: 0, totalMs: 0, maxMs: 0 };

  function abrir() {
    fechar(); // já aberto (gravou ao ligar): não deixa o descritor anterior para trás
    fd = fs.openSync(ATUAL, 'a');
    tam = fs.fstatSync(fd).size;
    quebrado = false;
    if (tam > 0) { // termina sem \n (pedaço de uma queda): a próxima linha começa numa nova
      const b = Buffer.alloc(1); const h = fs.openSync(ATUAL, 'r');
      try { fs.readSync(h, b, 0, 1, tam - 1); } finally { fs.closeSync(h); }
      quebrado = b[0] !== 0x0a;
    }
    fsyncPasta(dir);
  }
  function fechar() { if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* segue */ } fd = null; } }

  // grava o texto de uma linha (sem \n) inteiro ou nada
  function escrever(texto) {
    if (fd === null) abrir();
    const b = Buffer.from((quebrado ? '\n' : '') + texto + '\n');
    try {
      if (FALHA && fs.existsSync(FALHA)) { fs.writeSync(fd, b, 0, Math.max(1, Math.floor(b.length / 2))); throw erroDisco('falha de gravação simulada (teste)'); }
      let p = 0;
      while (p < b.length) { const n = fs.writeSync(fd, b, p, b.length - p); if (!(n > 0)) throw erroDisco('gravação incompleta'); p += n; }
      const t0 = process.hrtime.bigint();
      fsyncOk(fd);
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      estat.gravacoes++; estat.totalMs += ms; if (ms > estat.maxMs) estat.maxMs = ms;
      tam += b.length; quebrado = false;
    } catch (e) {
      // corta o pedaço gravado (no Windows o arquivo aberto para acrescentar pode não cortar: abre de novo só para isso)
      let desfez = false;
      try { fs.ftruncateSync(fd, tam); desfez = true; } catch (x) {
        try { const h = fs.openSync(ATUAL, 'r+'); try { fs.ftruncateSync(h, tam); desfez = true; } finally { fs.closeSync(h); } } catch (x2) { /* fica quebrado */ }
      }
      if (!desfez) { quebrado = true; try { tam = fs.fstatSync(fd).size; } catch (x) { /* segue */ } }
      throw e;
    }
  }

  // depois que o db.json foi trocado no disco: o atual vira o anterior (substitui o que havia) e começa um novo
  function cortar() {
    fechar();
    let ok = false;
    for (let n = 0; n < 5 && !ok; n++) {
      try { fs.renameSync(ATUAL, ANTERIOR); ok = true; }
      catch (e) { if (e.code === 'ENOENT') ok = true; else { const ate = Date.now() + 100; while (Date.now() < ate) { /* antivírus segurando o arquivo */ } } }
    }
    // não renomeou: o atual continua crescendo (ao ligar, as linhas já gravadas no db.json são puladas pelo seq)
    abrir();
    return ok;
  }

  // tudo já está no db.json (saída, ou depois de ligar): apaga os dois
  function apagar() {
    fechar();
    for (const a of [ANTERIOR, ATUAL]) { try { fs.unlinkSync(a); } catch (e) { /* não existia */ } }
    fsyncPasta(dir);
  }

  // diários guardados à parte (não aplicados): vão para a pasta indicada com data no nome
  function guardar(pasta) {
    fechar();
    const nomes = [];
    for (const a of [ANTERIOR, ATUAL]) {
      if (!fs.existsSync(a)) continue;
      const nome = path.join(pasta, path.basename(a, '.jsonl') + '-guardado-' + Date.now() + '.jsonl');
      try { fs.renameSync(a, nome); } catch (e) { fs.copyFileSync(a, nome); fs.unlinkSync(a); }
      nomes.push(nome);
    }
    fsyncPasta(dir);
    return nomes;
  }

  const existe = () => fs.existsSync(ATUAL) || fs.existsSync(ANTERIOR);

  // linhas a reaplicar sobre um banco com seq = seqDb. Devolve { lotes, avisos, parou, incompativel }
  function ler(seqDb) {
    const lotes = [], avisos = [];
    let esperado = seqDb + 1, parou = false, incompativel = false, quebradaPendente = null;
    const arquivos = [ANTERIOR, ATUAL].filter((a) => fs.existsSync(a));
    for (let ia = 0; ia < arquivos.length && !parou; ia++) {
      const arq = arquivos[ia];
      const partes = fs.readFileSync(arq, 'utf8').split('\n');
      for (let i = 0; i < partes.length && !parou; i++) {
        const s = partes[i];
        if (!s.trim()) continue;
        let o = null;
        try { o = JSON.parse(s); } catch (e) { o = null; }
        if (!o || typeof o !== 'object' || !Number.isInteger(o.seq) || !Array.isArray(o.ops)) {
          quebradaPendente = path.basename(arq) + ', linha ' + (i + 1);
          continue;
        }
        if (o.seq <= seqDb) { quebradaPendente = null; continue; } // já está no db.json
        if (o.seq !== esperado) {
          // salto: falta um lote (linha perdida) ou o diário é de outro banco (backup recuperado)
          if (o.seq >= seqDb + 1000000 || o.seq < esperado) incompativel = true;
          avisos.push('O diário de gravações pulou do número ' + (esperado - 1) + ' para ' + o.seq + (quebradaPendente ? ' depois de uma linha danificada (' + quebradaPendente + ')' : '') + '. A recuperação parou ali.');
          parou = true; break;
        }
        if (quebradaPendente) { avisos.push('Uma linha danificada do diário (' + quebradaPendente + ') foi ignorada: era uma gravação que falhou e não chegou a ser confirmada.'); quebradaPendente = null; }
        lotes.push(o);
        esperado++;
      }
    }
    if (quebradaPendente && !parou) avisos.push('A última linha do diário (' + quebradaPendente + ') estava pela metade (o servidor caiu no meio da gravação) e foi descartada. Essa gravação não tinha sido confirmada para a tela.');
    return { lotes, avisos, parou, incompativel };
  }

  const estatistica = () => ({ gravacoes: estat.gravacoes, fsyncMedioMs: estat.gravacoes ? Math.round((estat.totalMs / estat.gravacoes) * 1000) / 1000 : 0, fsyncMaxMs: Math.round(estat.maxMs * 1000) / 1000 });

  return { escrever, cortar, apagar, guardar, ler, existe, abrir, fechar, estatistica, ATUAL, ANTERIOR };
}

module.exports = { criar, fsyncPasta };
