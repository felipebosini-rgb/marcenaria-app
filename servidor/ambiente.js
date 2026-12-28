'use strict';
/*
 * Onde o servidor está rodando: no computador da marcenaria (padrão) ou na nuvem (KLISTOCCH_NUVEM=1).
 *
 * No computador: quem abre pelo próprio PC (127.0.0.1) é o escritório; outros computadores usam a chave principal;
 * os celulares usam a chave de campo (6 números). Senhas cifradas pelo Windows (DPAPI).
 *
 * Na nuvem tudo chega pelo Caddy (HTTPS), então "127.0.0.1" não quer dizer nada: o escritório entra com usuário e
 * senha (sessão em cookie), os celulares com a chave de campo longa (12 números), e as senhas guardadas são cifradas
 * com a chave mestra da implantação. Configuração só por variável de ambiente (arquivo .env fora do git):
 *
 *   KLISTOCCH_NUVEM=1                 liga o modo nuvem
 *   KLISTOCCH_PORTEIRO=1              empresa ligada pelo porteiro (nuvem/porteiro): modo nuvem, e a chave da empresa,
 *                                     os domínios, os módulos e as chaves vêm da primeira linha da entrada padrão (entrada.js).
 *                                     Nesse modo não se usam KLISTOCCH_DOMINIO nem KLISTOCCH_CHAVE_MESTRA.
 *   KLISTOCCH_DOMINIO                 endereço público (ex.: gestao.klistocch.com.br); vários separados por vírgula
 *   KLISTOCCH_CHAVE_MESTRA            32 caracteres ou mais; cifra as senhas do config.json e os backups. Guarde fora do servidor.
 *   KLISTOCCH_CONFIAR_PROXY=1         usa o IP e o https informados pelo Caddy (X-Forwarded-For / -Proto)
 *   KLISTOCCH_ADMIN_USUARIO / _SENHA  primeiro usuário do escritório (só vale enquanto não existe nenhum)
 *   KLISTOCCH_PORTA                   porta interna (padrão 8080 na nuvem, 8787 no computador)
 *   KLISTOCCH_DADOS                   pasta dos dados (na nuvem, o volume /dados)
 *   KLISTOCCH_BACKUP_DESTINO          pasta (padrão) ou s3; KLISTOCCH_BACKUP_DIR, KLISTOCCH_S3_* (ver backup-nuvem.js)
 *   KLISTOCCH_BACKUP_HORA             hora do backup diário (padrão 3, horário de Brasília)
 *   KLISTOCCH_INSTANCIA               nome curto desta empresa nos backups (padrão: klistocch)
 */
const entrada = require('./entrada');
const env = process.env;
const sim = (v) => /^(1|sim|true|yes)$/i.test(String(v || '').trim());

// porteiro: lê a primeira linha da entrada padrão uma vez, antes de qualquer outra coisa. Falha não lança: fica em
// ENTRADA_ERRO e o servidor sai por problemasNuvem().
const PORTEIRO = sim(env.KLISTOCCH_PORTEIRO);
let ENTRADA = null, ENTRADA_ERRO = '';
if (PORTEIRO) {
  try { ENTRADA = entrada.conferir(entrada.ler(0)); } catch (e) { ENTRADA_ERRO = e.message; }
}

const NUVEM = PORTEIRO || sim(env.KLISTOCCH_NUVEM);
const DOMINIOS = PORTEIRO
  ? (ENTRADA ? ENTRADA.dominios.slice() : [])
  : String(env.KLISTOCCH_DOMINIO || '').split(',').map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);

// problemas que impedem ligar na nuvem (o servidor não sobe com eles)
function problemasNuvem() {
  if (!NUVEM) return [];
  if (PORTEIRO && ENTRADA_ERRO) return [ENTRADA_ERRO];
  const p = [];
  if (!PORTEIRO && !DOMINIOS.length) p.push('defina KLISTOCCH_DOMINIO com o endereço público (ex.: gestao.suaempresa.com.br)');
  if (!PORTEIRO && String(env.KLISTOCCH_CHAVE_MESTRA || '').length < 32) p.push('defina KLISTOCCH_CHAVE_MESTRA com 32 caracteres ou mais (gere com: openssl rand -base64 33)');
  if (!env.KLISTOCCH_DADOS) p.push('defina KLISTOCCH_DADOS com a pasta dos dados (o volume, ex.: /dados)');
  const dest = String(env.KLISTOCCH_BACKUP_DESTINO || 'pasta');
  if (!['pasta', 's3', 'nenhum'].includes(dest)) p.push('KLISTOCCH_BACKUP_DESTINO precisa ser pasta, s3 ou nenhum');
  if (dest === 's3') for (const k of ['KLISTOCCH_S3_ENDPOINT', 'KLISTOCCH_S3_BALDE', 'KLISTOCCH_S3_CHAVE', 'KLISTOCCH_S3_SEGREDO']) if (!env[k]) p.push('defina ' + k + ' (backup em S3/R2)');
  return p;
}

module.exports = {
  NUVEM,
  PORTEIRO,
  ENTRADA, // null fora do modo porteiro (e quando a entrada falhou)
  DOMINIOS,
  CONFIAR_PROXY: NUVEM && (PORTEIRO || sim(env.KLISTOCCH_CONFIAR_PROXY)),
  CHAVE_MESTRA: PORTEIRO ? (ENTRADA ? ENTRADA.chave : '') : String(env.KLISTOCCH_CHAVE_MESTRA || ''),
  PORTA: Number(env.KLISTOCCH_PORTA) || 0,
  INSTANCIA: String(env.KLISTOCCH_INSTANCIA || 'klistocch').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'klistocch',
  problemasNuvem,
  sim,
};
