'use strict';
/*
 * Projeto do Axiordos Arq (.axarq) guardado no servidor, com histórico de versões (contrato M1-A).
 * O .axarq é um ZIP. Aqui só se lê o manifesto.json (sem extrair nada) para conferir de qual projeto e de qual gravação
 * é o arquivo. Cada versão ganha um nome novo na pasta arquivos. O documento do projeto (axiordosProjetos) diz qual versão
 * vale e quais esperam escolha quando duas pessoas enviaram ao mesmo tempo (paralelas).
 * enviar e escolher são puras: quem grava é o server.js (pelo diário) e quem manda para a lixeira também.
 */
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');

const MAX_VERSOES = 10;
const MAX_MANIFESTO = 64 * 1024;
const MAX_DIRETORIO = 16 * 1024 * 1024;
const ASS_LOCAL = 0x04034b50, ASS_CENTRAL = 0x02014b50, ASS_FIM = 0x06054b50;
const NOME_MANIFESTO = Buffer.from('manifesto.json', 'latin1');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ErroAxiordos extends Error {
  constructor(status, codigo, mensagem) { super(mensagem); this.name = 'ErroAxiordos'; this.status = status; this.codigo = codigo; }
}
const invalido = () => new ErroAxiordos(415, 'arquivo_invalido', 'Este arquivo não é um projeto do Axiordos ou está danificado.');
const versaoOk = (id) => typeof id === 'string' && /^[a-f0-9]{16}\.axarq$/.test(id);
// cópia sem o campo v, que o servidor põe em todo documento gravado
const semV = (d) => { const o = Object.assign({}, d); delete o.v; return o; };

// lê o manifesto.json de dentro do .axarq, por partes, e confere a identificação do projeto
async function lerManifesto(caminho) {
  const fh = await fs.promises.open(caminho, 'r');
  try {
    return await lerDoZip(fh, (await fh.stat()).size);
  } catch (e) {
    // conteúdo ruim vira 415; erro do próprio disco (ex.: EIO) segue como está
    if (e instanceof ErroAxiordos || e.syscall) throw e;
    throw invalido();
  } finally {
    await fh.close();
  }
}

async function lerDoZip(fh, tam) {
  // uma faixa do arquivo, sempre dentro dos limites
  async function faixa(pos, n) {
    if (!(pos >= 0 && n >= 0 && pos + n <= tam)) throw invalido();
    const b = Buffer.alloc(n);
    const { bytesRead } = await fh.read(b, 0, n, pos);
    if (bytesRead !== n) throw invalido();
    return b;
  }
  if (tam < 52) throw invalido(); // 22 do fim do diretório + 30 do cabeçalho local
  if ((await faixa(0, 4)).readUInt32LE(0) !== ASS_LOCAL) throw invalido();
  // fim do diretório: procura nos últimos 64 KB + 22 bytes, de trás para frente; tem de acabar exatamente no fim do arquivo
  const jan = Math.min(tam, 65557);
  const cauda = await faixa(tam - jan, jan);
  let fim = -1;
  for (let i = jan - 22; i >= 0 && fim < 0; i--) {
    if (cauda.readUInt32LE(i) === ASS_FIM && i + 22 + cauda.readUInt16LE(i + 20) === jan) fim = i;
  }
  if (fim < 0) throw invalido();
  const posFim = tam - jan + fim;
  const disco = cauda.readUInt16LE(fim + 4), discoDir = cauda.readUInt16LE(fim + 6);
  const noDisco = cauda.readUInt16LE(fim + 8), entradas = cauda.readUInt16LE(fim + 10);
  const tamDir = cauda.readUInt32LE(fim + 12), posDir = cauda.readUInt32LE(fim + 16);
  if (disco !== 0 || discoDir !== 0 || noDisco !== entradas) throw invalido(); // mais de um disco
  if (entradas === 0 || entradas === 0xffff || tamDir === 0xffffffff || posDir === 0xffffffff) throw invalido(); // ZIP64 e vazio
  if (tamDir > MAX_DIRETORIO || posDir + tamDir > posFim) throw invalido();
  // diretório central: exatamente as entradas informadas; só pode haver uma manifesto.json
  const dir = await faixa(posDir, tamDir);
  let p = 0, achado = null, achados = 0;
  for (let i = 0; i < entradas; i++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== ASS_CENTRAL) throw invalido();
    const nl = dir.readUInt16LE(p + 28), el = dir.readUInt16LE(p + 30), cl = dir.readUInt16LE(p + 32);
    const fimEntrada = p + 46 + nl + el + cl;
    if (fimEntrada > dir.length) throw invalido();
    const nome = dir.subarray(p + 46, p + 46 + nl);
    if (nome.equals(NOME_MANIFESTO)) {
      achados++;
      achado = { flags: dir.readUInt16LE(p + 8), metodo: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16),
        csize: dir.readUInt32LE(p + 20), usize: dir.readUInt32LE(p + 24), lho: dir.readUInt32LE(p + 42), nome: Buffer.from(nome) };
    }
    p = fimEntrada;
  }
  if (p !== dir.length || achados !== 1) throw invalido();
  const e = achado;
  if ((e.metodo !== 0 && e.metodo !== 8) || (e.flags & 1) || e.csize > MAX_MANIFESTO || e.usize > MAX_MANIFESTO) throw invalido();
  if (e.metodo === 0 && e.csize !== e.usize) throw invalido();
  // cabeçalho local (antes do diretório): mesmo nome, dados inteiros antes do diretório
  if (e.lho + 30 > posDir) throw invalido();
  const loc = await faixa(e.lho, 30);
  if (loc.readUInt32LE(0) !== ASS_LOCAL || loc.readUInt16LE(26) !== e.nome.length) throw invalido();
  if (!(await faixa(e.lho + 30, e.nome.length)).equals(e.nome)) throw invalido();
  const ini = e.lho + 30 + e.nome.length + loc.readUInt16LE(28);
  if (ini + e.csize > posDir) throw invalido();
  const dados = await faixa(ini, e.csize);
  // descompacta com teto de 64 KB (bomba) e confere tamanho e CRC-32 com o que o diretório diz
  let conteudo = dados;
  if (e.metodo === 8) {
    try { conteudo = zlib.inflateRawSync(dados, { maxOutputLength: MAX_MANIFESTO }); } catch (x) { throw invalido(); }
  }
  if (conteudo.length !== e.usize || zlib.crc32(conteudo) !== e.crc) throw invalido();
  let o;
  try { o = JSON.parse(conteudo.toString('utf8')); } catch (x) { throw invalido(); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw invalido();
  const fmt = o.versao_formato;
  if (o.formato !== 'axiordos-arq-projeto' || !Number.isInteger(fmt) || fmt < 1 || fmt > 100000) throw invalido();
  if (typeof o.id_projeto !== 'string' || !UUID.test(o.id_projeto) || typeof o.id_gravacao !== 'string' || !UUID.test(o.id_gravacao)) throw invalido();
  if (typeof o.gravado_em !== 'string' || o.gravado_em.length > 40 || Number.isNaN(Date.parse(o.gravado_em))) throw invalido();
  const pr = o.versao_programa;
  const programa = typeof pr === 'string' || typeof pr === 'number' ? String(pr).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40) : '';
  return { idProjeto: o.id_projeto.toLowerCase(), idGravacao: o.id_gravacao.toLowerCase(), gravadoEm: o.gravado_em, formato: fmt, programa };
}

// hash SHA-256 do arquivo inteiro, em fluxo
function sha256Arquivo(caminho) {
  return new Promise((ok, falha) => {
    const h = crypto.createHash('sha256');
    const fluxo = fs.createReadStream(caminho);
    fluxo.on('data', (c) => h.update(c));
    fluxo.on('error', falha);
    fluxo.on('end', () => ok(h.digest('hex')));
  });
}

// decide o que fazer com um envio. Não muda doc: devolve o documento novo, a situação e as versões que saem.
// base: a versão que quem enviou tinha como atual ('' se não tinha nenhuma). Se não for a atual, a versão nova é paralela.
function enviar(doc, nova, opcoes) {
  const base = (opcoes && opcoes.base) || '';
  const substituir = !!opcoes && opcoes.substituir === true;
  const antigas = doc && Array.isArray(doc.versoes) ? doc.versoes.filter((v) => v && typeof v === 'object').map(semV) : [];
  const igual = antigas.find((v) => v.idGravacao === nova.idGravacao);
  if (igual) {
    if (igual.sha256 === nova.sha256) return { situacao: 'ja_guardada', versao: igual.id, doc, removidas: [] };
    throw new ErroAxiordos(409, 'gravacao_repetida', 'Este arquivo tem a mesma identificação de uma versão já guardada, mas conteúdo diferente. Abra no Axiordos, salve de novo e envie. Nada foi guardado.');
  }
  if (doc && doc.idProjeto && doc.idProjeto !== nova.idProjeto && !substituir) throw new ErroAxiordos(409, 'outro_projeto', 'Este é outro desenho. Nada foi guardado.');
  const atual = (doc && doc.atual) || '';
  const paralela = !!atual && base !== atual; // sem versão atual, a primeira entra como a atual
  const novoDoc = doc ? semV(doc) : {};
  const versao = { id: nova.id, idProjeto: nova.idProjeto, idGravacao: nova.idGravacao, gravadoEm: nova.gravadoEm, tamanho: nova.tamanho,
    sha256: nova.sha256, formato: nova.formato, programa: nova.programa, enviadoEm: nova.enviadoEm, por: nova.por, via: nova.via,
    base: base || null, paralela };
  const lista = antigas.concat([versao]);
  if (paralela) {
    // a atual e o desenho continuam; a paralela espera escolha
    novoDoc.atual = atual;
    if (!novoDoc.idProjeto) novoDoc.idProjeto = nova.idProjeto;
  } else {
    novoDoc.atual = nova.id;
    novoDoc.idProjeto = nova.idProjeto;
  }
  // fica: as últimas MAX_VERSOES, a atual nova, a que era a atual antes deste envio, as paralelas e as que alguém segura (seguradaPor, reservado)
  const recentes = new Set(lista.slice(-MAX_VERSOES).map((v) => v.id));
  const fica = (v) => recentes.has(v.id) || v.id === novoDoc.atual || (!!atual && v.id === atual) || v.paralela === true || (Array.isArray(v.seguradaPor) && v.seguradaPor.length > 0);
  novoDoc.versoes = lista.filter(fica);
  const removidas = lista.filter((v) => !fica(v)).map((v) => v.id);
  return { situacao: paralela ? 'conflito' : 'guardada', versao: nova.id, doc: novoDoc, removidas };
}

// escolhe a versão que vale. Confere se a tela viu o que está guardado agora (atualVista e paralelasVistas).
function escolher(doc, o) {
  const versoes = doc && Array.isArray(doc.versoes) ? doc.versoes : [];
  const escolhida = versoes.find((v) => v && v.id === o.versao);
  if (!escolhida) throw new ErroAxiordos(404, 'versao', 'Essa versão não está mais guardada. Feche e abra os arquivos do projeto.');
  const paralelas = new Set(versoes.filter((v) => v && v.paralela === true).map((v) => v.id));
  const vistas = new Set(o.paralelasVistas || []);
  const mesmas = paralelas.size === vistas.size && [...paralelas].every((id) => vistas.has(id));
  if (o.atualVista !== doc.atual || !mesmas) throw new ErroAxiordos(409, 'mudou', 'As versões deste projeto mudaram enquanto você olhava. Confira de novo antes de escolher.');
  const novo = semV(doc);
  novo.atual = escolhida.id;
  novo.idProjeto = escolhida.idProjeto;
  novo.versoes = versoes.map((v) => Object.assign(semV(v), { paralela: false }));
  return novo;
}

module.exports = { ErroAxiordos, versaoOk, lerManifesto, sha256Arquivo, enviar, escolher, MAX_VERSOES };
