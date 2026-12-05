'use strict';
/*
 * Cadastro da empresa (Configurações → Empresa).
 *
 * Duas partes, guardadas em lugares diferentes:
 *  - identificação fiscal (razão social, fantasia, CNPJ, IE, endereço, telefone): cfg.fiscal.emitente, a mesma que a NF-e usa.
 *    Quem valida e grava é emissor.salvar(ctx, { emitente }); aqui só se lê.
 *  - contato e marca (nome na tela, e-mail, site, rodapé, logo): cfg.empresa, deste arquivo.
 *  - segmento (marcenaria, estofaria ou os dois): cfg.empresa.segmentos; as regras ficam em segmento.js.
 * Regime: só Simples Nacional (crt 1) por enquanto. As cores da tela são fixas (não fazem parte do cadastro).
 *
 * A logo é um arquivo em dados/arquivos/<16 hex>.<png|jpg|webp> (entra no backup junto com os arquivos dos projetos).
 * SVG não é aceito: pode levar código. O tipo é conferido pelos primeiros bytes, não pelo nome do arquivo.
 */
const MAX_LOGO = 1024 * 1024;
const TIPOS_LOGO = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

const fs = require('fs');
const path = require('path');
const segmento = require('./segmento');
const t = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

// tipo da imagem pelos primeiros bytes (PNG, JPEG ou WebP); '' para o resto
function tipoImagem(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return '';
}

function dados(cfg) {
  const e = cfg.empresa || {};
  return { nome: e.nome || '', email: e.email || '', site: e.site || '', rodape: e.rodape || '', logo: e.logo || '', segmentos: segmento.daEmpresa(e.segmentos) };
}

// site como o usuário digitou → endereço com https:// (ou '' se não parece um endereço)
function normalizarSite(v) {
  let s = t(v, 200);
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return u.href;
  } catch (e) { return null; }
}

// grava contato e marca (sem a logo, que tem rota própria); devolve a mensagem de erro ou ''
function salvar(cfg, m) {
  const atual = dados(cfg);
  const email = t(m.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'E-mail da empresa inválido.';
  const site = normalizarSite(m.site);
  if (site === null) return 'Site inválido. Use algo como www.suamarcenaria.com.br.';
  // segmento: só muda quando vem (telas antigas não mandam)
  let segmentos = atual.segmentos;
  if (m.segmentos !== undefined) {
    segmentos = segmento.normalizar(m.segmentos);
    if (!segmentos) return 'Escolha o segmento da empresa: marcenaria, estofaria ou os dois.';
  }
  cfg.empresa = Object.assign({}, cfg.empresa, { nome: t(m.nome, 60), email, site, rodape: t(m.rodape, 120), logo: atual.logo, segmentos });
  return '';
}

// nome que a tela mostra: o "nome na tela" do cadastro, senão o fantasia, senão a razão social
function nomeExibicao(cfg) {
  const e = dados(cfg), em = (cfg.fiscal && cfg.fiscal.emitente) || {};
  return e.nome || em.fantasia || em.razaoSocial || '';
}

// o que qualquer tela pode ver, inclusive antes de entrar (tela de login) e o celular da obra: nada fiscal.
// pasta (dados/arquivos): com ela, uma logo cujo arquivo sumiu não vira imagem quebrada
function publico(cfg, pasta) {
  const e = dados(cfg), en = ((cfg.fiscal && cfg.fiscal.emitente) || {}).endereco || {};
  const nome = nomeExibicao(cfg);
  const cidade = en.municipio ? en.municipio + (en.uf ? '/' + en.uf : '') : '';
  return {
    nome, site: e.site, segmentos: e.segmentos,
    rodape: e.rodape || [nome, cidade].filter(Boolean).join(' · '),
    logo: e.logo && (!pasta || fs.existsSync(path.join(pasta, e.logo))) ? '/marca?v=' + e.logo.split('.')[0] : '',
  };
}

// o cadastro inteiro, para a seção Empresa das Configurações
function resumo(cfg, pasta) {
  const em = (cfg.fiscal && cfg.fiscal.emitente) || {};
  return Object.assign(dados(cfg), { emitente: em, publico: publico(cfg, pasta), maxLogo: MAX_LOGO, tiposLogo: Object.keys(TIPOS_LOGO) });
}

module.exports = { MAX_LOGO, TIPOS_LOGO, tipoImagem, dados, salvar, publico, resumo, nomeExibicao, normalizarSite };
