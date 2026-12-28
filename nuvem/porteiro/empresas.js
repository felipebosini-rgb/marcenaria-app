'use strict';
/*
 * Cadastro das empresas da nuvem (empresas.json, na pasta dada). Cada empresa tem um endereço (slug: alfa.<dominio>)
 * e pode ter domínios próprios (ex.: loja.cliente.com.br). doEndereco(host) diz de qual empresa é o endereço
 * do pedido; sem empresa, devolve null. Nunca existe empresa padrão.
 *  - Endereço nunca é reaproveitado: empresa encerrada guarda o slug para sempre.
 *  - Toda mudança grava antes de valer na memória: se a gravação falhar, nada muda e o erro sobe.
 *  - Arquivo danificado lança registro_danificado: não começa vazio nem usa o .bak sozinho
 *    (sumiria com empresas em silêncio).
 *  - Devolve cópias: mexer no que voltou não muda o registro. Usa só Map, nunca objeto comum
 *    ('constructor' não acha nada).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { gravarJsonComCopia } = require('../../servidor/arquivo');

const RESERVADOS = new Set([
  'www', 'painel', 'api', 'admin', 'administrador', 'suporte', 'status', 'arq', 'app', 'demo', 'mail', 'email',
  'smtp', 'imap', 'pop', 'ftp', 'ns1', 'ns2', 'webhook', 'webhooks', 'ajuda', 'site', 'blog', 'loja', 'entrar',
  'login', 'conta', 'contas', 'cobranca', 'static', 'cdn', 'assets',
]);
const ESTADOS = new Set(['teste', 'ativa', 'encerrada']);
const RE_SLUG = /^[a-z][a-z0-9-]{2,30}$/;
const RE_ID = /^[0-9a-f]{16}$/;
const RE_DOMINIO = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
const RE_CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;
const MAX_NOME = 80;
const MAX_HOST = 260;
const MAX_DOMINIOS = 5;

class ErroEmpresa extends Error {
  constructor(codigo, mensagem) {
    super(mensagem || codigo);
    this.name = 'ErroEmpresa';
    this.codigo = codigo;
  }
}

function slugValido(s) {
  return typeof s === 'string' && RE_SLUG.test(s) && !s.endsWith('-') && !s.includes('--') && !RESERVADOS.has(s);
}

function copia(e) {
  return { id: e.id, slug: e.slug, nome: e.nome, estado: e.estado, dominios: [...e.dominios], criadaEm: e.criadaEm };
}

// lê e confere o arquivo; qualquer defeito lança registro_danificado
function lerArquivo(arq) {
  const danificado = (motivo) => new ErroEmpresa('registro_danificado',
    'O arquivo empresas.json não pode ser lido (' + motivo + '). Confira o empresas.json.bak antes de continuar.');
  // só ENOENT quer dizer que o arquivo (ou a cópia) não existe; outro erro de leitura é registro danificado
  let texto = null;
  try { texto = fs.readFileSync(arq, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw danificado('não foi possível ler o arquivo (' + (e.code || 'erro') + ')');
  }
  if (texto === null) {
    let bak = true;
    try { fs.statSync(arq + '.bak'); } catch (e) {
      if (e.code !== 'ENOENT') throw danificado('a cópia empresas.json.bak não pode ser conferida (' + (e.code || 'erro') + ')');
      bak = false;
    }
    if (bak) throw danificado('o arquivo sumiu, mas existe a cópia empresas.json.bak');
    return [];
  }
  let j = null;
  try { j = JSON.parse(texto); } catch (e) { j = null; }
  if (!j || typeof j !== 'object' || j.v !== 1) throw danificado('JSON ilegível ou versão diferente de 1');
  if (!Array.isArray(j.empresas)) throw danificado('a lista de empresas não existe');
  const ids = new Set(), slugs = new Set(), dominios = new Set();
  const lista = [];
  for (const e of j.empresas) {
    if (!e || typeof e !== 'object') throw danificado('empresa fora do formato');
    if (typeof e.id !== 'string' || !RE_ID.test(e.id)) throw danificado('id inválido');
    if (typeof e.slug !== 'string' || !RE_SLUG.test(e.slug)) throw danificado('endereço (slug) inválido');
    if (!ESTADOS.has(e.estado)) throw danificado('estado desconhecido');
    if (!Array.isArray(e.dominios) || e.dominios.some((d) => typeof d !== 'string')) {
      throw danificado('domínios fora do formato');
    }
    if (ids.has(e.id) || slugs.has(e.slug)) throw danificado('id ou endereço repetido');
    for (const d of e.dominios) {
      if (dominios.has(d)) throw danificado('domínio repetido');
      dominios.add(d);
    }
    ids.add(e.id);
    slugs.add(e.slug);
    lista.push({
      id: e.id, slug: e.slug, nome: e.nome, estado: e.estado, dominios: [...e.dominios], criadaEm: e.criadaEm,
    });
  }
  return lista;
}

// índices da memória, sempre montados a partir da lista gravada
function montar(lista) {
  const m = { lista, porId: new Map(), porSlug: new Map(), porDominio: new Map() };
  for (const e of lista) {
    m.porId.set(e.id, e);
    m.porSlug.set(e.slug, e);
    for (const d of e.dominios) m.porDominio.set(d, e);
  }
  return m;
}

function criar(pasta, opcoes) {
  const dominio = opcoes && opcoes.dominio;
  if (typeof dominio !== 'string' || dominio === '' || dominio !== dominio.toLowerCase()) {
    throw new Error('domínio da plataforma inválido: use texto em minúsculas, como exemplo.com');
  }
  const avisar = (opcoes && opcoes.avisar) || ((t) => console.error('AVISO: ' + t));
  const arq = path.join(pasta, 'empresas.json');
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
  let memoria = montar(lerArquivo(arq));

  // grava a lista inteira; só depois de gravar ela passa a valer na memória
  function gravar(novaLista) {
    try { gravarJsonComCopia(arq, { v: 1, empresas: novaLista }); }
    catch (e) { avisar('Não consegui gravar o empresas.json: ' + e.message); throw e; }
    memoria = montar(novaLista);
  }

  function listar() { return memoria.lista.map(copia); }

  function porId(id) {
    const e = memoria.porId.get(id);
    return e ? copia(e) : null;
  }

  function adicionar(dados) {
    const d = dados || {};
    if (!slugValido(d.slug)) {
      throw new ErroEmpresa('slug',
        'Endereço inválido: use letras minúsculas, números e hífen, de 3 a 31 caracteres, sem nome reservado.');
    }
    const nome = d.nome === undefined || d.nome === null ? '' : String(d.nome).trim();
    if (nome === '' || [...nome].length > MAX_NOME || RE_CONTROLE.test(nome)) {
      throw new ErroEmpresa('nome', 'O nome tem de ter de 1 a 80 letras, sem caractere de controle.');
    }
    if (memoria.porSlug.has(d.slug)) {
      throw new ErroEmpresa('existe',
        'Esse endereço já existe. Endereço nunca é reaproveitado, nem de empresa encerrada.');
    }
    let id;
    do { id = crypto.randomBytes(8).toString('hex'); } while (memoria.porId.has(id));
    const nova = { id, slug: d.slug, nome, estado: 'teste', dominios: [], criadaEm: new Date().toISOString() };
    gravar([...memoria.lista.map(copia), nova]);
    return copia(nova);
  }

  function mudarEstado(id, estado) {
    const atual = memoria.porId.get(id);
    if (!atual) throw new ErroEmpresa('nao_encontrada', 'Empresa não encontrada.');
    if (!ESTADOS.has(estado)) throw new ErroEmpresa('estado', 'Estado inválido: use teste, ativa ou encerrada.');
    if (atual.estado === estado) return copia(atual);
    if (atual.estado === 'encerrada') throw new ErroEmpresa('encerrada', 'Empresa encerrada não volta a atender.');
    gravar(memoria.lista.map((e) => (e.id === id ? { ...copia(e), estado } : copia(e))));
    return copia(memoria.porId.get(id));
  }

  function definirDominios(id, lista) {
    if (!memoria.porId.has(id)) throw new ErroEmpresa('nao_encontrada', 'Empresa não encontrada.');
    if (!Array.isArray(lista)) throw new ErroEmpresa('dominio', 'A lista de domínios tem de ser uma lista.');
    const novos = new Set();
    for (const item of lista) {
      const d = typeof item === 'string' ? item.trim().toLowerCase() : '';
      if (!RE_DOMINIO.test(d) || d === dominio || d.endsWith('.' + dominio)) {
        throw new ErroEmpresa('dominio', 'Domínio inválido, ou da própria plataforma.');
      }
      const dono = memoria.porDominio.get(d);
      if (dono && dono.id !== id) throw new ErroEmpresa('dominio_usado', 'Esse domínio já é de outra empresa.');
      novos.add(d);
      if (novos.size > MAX_DOMINIOS) throw new ErroEmpresa('dominio', 'No máximo 5 domínios por empresa.');
    }
    const dominiosNovos = [...novos];
    gravar(memoria.lista.map((e) => (e.id === id ? { ...copia(e), dominios: dominiosNovos } : copia(e))));
    return copia(memoria.porId.get(id));
  }

  function doEndereco(host) {
    if (typeof host !== 'string' || host === '' || host.length > MAX_HOST) return null;
    const h = host.toLowerCase().replace(/:\d{1,5}$/, '');
    if (h === '' || h.endsWith('.')) return null;
    if (h === dominio) return null;
    const sufixo = '.' + dominio;
    if (h.endsWith(sufixo)) {
      const frente = h.slice(0, h.length - sufixo.length);
      if (!slugValido(frente)) return null;
      const e = memoria.porSlug.get(frente);
      return e && e.estado !== 'encerrada' ? copia(e) : null;
    }
    const e = memoria.porDominio.get(h);
    return e && e.estado !== 'encerrada' ? copia(e) : null;
  }

  function tlsPermitido(nome) {
    if (typeof nome !== 'string' || nome.includes(':')) return false;
    const n = nome.toLowerCase();
    if (n === dominio || n === 'painel.' + dominio) return true;
    return doEndereco(n) !== null;
  }

  return { listar, porId, adicionar, mudarEstado, definirDominios, doEndereco, tlsPermitido };
}

module.exports = { criar, slugValido, RESERVADOS, ErroEmpresa };
