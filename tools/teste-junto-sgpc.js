// Klistocch no mesmo servidor do SGPC (um Caddy só): confere, sem Docker, os dois arquivos desse modo.
//   nuvem/sites/klistocch.caddy          bloco com o endereço fixo e as mesmas regras de nuvem/Caddyfile
//   nuvem/docker-compose.junto-sgpc.yml  tira o caddy, liga o klistocch à rede externa sgpc_default
// O Node não lê YAML: a sobreposição é conferida por linhas (estrutura simples, indentação de 2 espaços).
// A conferência de verdade (caddy validate / docker compose config) está no LEIA-ME, passo a passo.
// Uso: node tools/teste-junto-sgpc.js
'use strict';
const fs = require('fs');
const path = require('path');

const NUVEM = path.join(__dirname, '..', 'nuvem');
const falhas = [];
function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe || '').slice(0, 300)));
  if (!ok) falhas.push(nome);
}
const ler = (f) => { try { return fs.readFileSync(path.join(NUVEM, f), 'utf8'); } catch (e) { return null; } };
const semComentario = (t) => t.split('\n').map((l) => l.replace(/(^|\s)#.*$/, '').replace(/\s+$/, '')).filter((l) => l.trim()).join('\n');

// ---------- bloco do Caddy ----------
const caddy = ler('sites/klistocch.caddy');
confere('sites/klistocch.caddy existe', caddy !== null);
const c = semComentario(caddy || '');
confere('bloco com o endereço fixo klistocch.marceneiro.app', /^klistocch\.marceneiro\.app \{$/m.test(c), c.split('\n')[0]);
confere('sem variável de ambiente no endereço (o Caddy do SGPC não tem KLISTOCCH_DOMINIO)', !/\{\$/.test(c));
confere('sem on_demand (certificado normal, fora do /tls-permitido)', !/on_demand/.test(c));
confere('reverse_proxy klistocch:8080', /^\treverse_proxy klistocch:8080 \{$/m.test(c));
confere('header_up X-Real-IP {client_ip}', /^\t\theader_up X-Real-IP \{client_ip\}$/m.test(c));
confere('header_up -X-Forwarded-Host', /^\t\theader_up -X-Forwarded-Host$/m.test(c));
// mesmas regras do Caddyfile do modo com Caddy próprio: o corpo do bloco do site, linha a linha, tem de ser igual
const proprio = semComentario(ler('Caddyfile') || '');
const corpo = (t, cab) => { const i = t.indexOf(cab); if (i < 0) return null; const r = t.slice(i + cab.length); return r.slice(0, r.lastIndexOf('}')).trim(); };
const a = corpo(proprio, '{$KLISTOCCH_DOMINIO} {'), b = corpo(c, 'klistocch.marceneiro.app {');
confere('mesmas regras de nuvem/Caddyfile (encode, 410MB, HSTS, -Server, /api/saude, proxy)', a !== null && a === b,
  a === null ? 'bloco {$KLISTOCCH_DOMINIO} não achado em nuvem/Caddyfile' : 'diferença entre os blocos');
for (const r of ['encode gzip', 'max_size 410MB', 'Strict-Transport-Security "max-age=31536000"', '-Server', '@saude path /api/saude', 'respond @saude 404', 'health_uri /api/saude', 'lb_try_duration 30s']) {
  confere('regra: ' + r, c.includes(r));
}
const chaves = (c.match(/\{/g) || []).length - (c.match(/\{client_ip\}/g) || []).length;
const fechas = (c.match(/\}/g) || []).length - (c.match(/\{client_ip\}/g) || []).length;
confere('chaves { } equilibradas', chaves === fechas, chaves + ' abertas, ' + fechas + ' fechadas');

// ---------- sobreposição do compose ----------
const yml = ler('docker-compose.junto-sgpc.yml');
confere('docker-compose.junto-sgpc.yml existe', yml !== null);
const y = semComentario(yml || '');
const linhas = y.split('\n');
confere('sem tabulação (YAML não aceita)', !/\t/.test(y));
confere('indentação em múltiplos de 2', linhas.every((l) => (l.match(/^ */)[0].length % 2) === 0));
confere('name: klistocch (mesmo projeto do docker-compose.yml)', /^name: klistocch$/m.test(y));
// dentro de services:, o caddy só aparece como "!reset null" (apagado), e nada mais nele
const blocoDe = (chave, nivel) => {
  const ind = ' '.repeat(nivel), i = linhas.findIndex((l) => l === ind + chave + ':' || l.startsWith(ind + chave + ': '));
  if (i < 0) return null;
  const fim = linhas.findIndex((l, j) => j > i && l.match(/^ */)[0].length <= nivel);
  return { linha: linhas[i], corpo: linhas.slice(i + 1, fim < 0 ? undefined : fim) };
};
const servicos = blocoDe('services', 0);
confere('tem services:', !!servicos);
const svCaddy = servicos && servicos.corpo.find((l) => /^  caddy:/.test(l));
confere('serviço caddy apagado com "!reset null"', svCaddy === '  caddy: !reset null', svCaddy);
const svNomes = servicos ? servicos.corpo.filter((l) => /^  [a-z]/.test(l)).map((l) => l.trim().split(':')[0]) : [];
confere('só caddy e klistocch em services', JSON.stringify(svNomes.sort()) === '["caddy","klistocch"]', svNomes);
const kl = servicos ? servicos.corpo.slice(servicos.corpo.indexOf('  klistocch:') + 1) : [];
const klCorpo = kl.slice(0, (kl.findIndex((l) => /^  \S/.test(l)) + 1 || kl.length + 1) - 1);
confere('klistocch não publica portas', !klCorpo.some((l) => /^\s*ports:/.test(l)), klCorpo.join(' | '));
confere('klistocch na rede padrão', klCorpo.includes('      default: {}'));
confere('klistocch na rede sgpc com alias klistocch', klCorpo.includes('      sgpc:') && klCorpo.includes('        aliases: [klistocch]'), klCorpo.join(' | '));
const redes = blocoDe('networks', 0);
confere('rede sgpc externa com o nome sgpc_default', !!redes && redes.corpo.join('\n') === '  sgpc:\n    external: true\n    name: sgpc_default', redes && redes.corpo.join(' | '));
confere('volume do Caddy apagado', /^  caddy: !reset null$/m.test((blocoDe('volumes', 0) || { corpo: [] }).corpo.join('\n')));
// a base continua com o que a sobreposição pressupõe
const base = ler('docker-compose.yml') || '';
confere('base: KLISTOCCH_CONFIAR_PROXY "1" (o Caddy do SGPC escreve o X-Real-IP)', /KLISTOCCH_CONFIAR_PROXY: "1"/.test(base));
const baseKl = (base.split(/^  klistocch:$/m)[1] || '').split(/^  \S/m)[0];
confere('base: klistocch sem ports', !!baseKl && !/^\s+ports:/m.test(baseKl), baseKl.slice(0, 200));
const ex = ler('.env.exemplo') || '';
confere('.env.exemplo ensina COMPOSE_FILE com os dois arquivos', /^# COMPOSE_FILE=docker-compose\.yml:docker-compose\.junto-sgpc\.yml$/m.test(ex));

if (falhas.length) { console.log('\n' + falhas.length + ' falha(s)'); process.exit(1); }
console.log('\nJunto do SGPC OK: bloco do Caddy e sobreposição do compose.');
