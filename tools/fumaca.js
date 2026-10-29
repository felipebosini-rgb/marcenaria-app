// Teste de fumaça: liga o servidor da pasta indicada, confere se responde e desliga.
// Uso: node tools/fumaca.js <pasta-do-servidor>
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const pasta = path.resolve(process.argv[2] || 'servidor');
const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-fumaca-'));
const porta = 18787;
fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta, chave: '111111', chaveCampo: '222222' }));
const srv = spawn(process.execPath, [path.join(pasta, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
let saida = '';
srv.stdout.on('data', (d) => { saida += d; });
srv.stderr.on('data', (d) => { saida += d; });

function pedido(metodo, caminho, corpo) {
  return new Promise((ok) => {
    const rq = http.request({ host: '127.0.0.1', port: porta, path: caminho, method: metodo, headers: { 'content-type': 'application/json' } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => ok({ s: rs.statusCode, t }));
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    if (corpo) rq.write(JSON.stringify(corpo));
    rq.end();
  });
}
const falha = (m) => { console.error('FALHOU: ' + m + '\n' + saida); try { srv.kill(); } catch (e) {} process.exit(1); };

(async () => {
  let r = { s: 0 };
  for (let i = 0; i < 40 && r.s !== 200; i++) { await new Promise((ok) => setTimeout(ok, 250)); r = await pedido('GET', '/api/ping'); }
  if (r.s !== 200) falha('o servidor não respondeu');
  r = await pedido('POST', '/api/op', { op: 'set', coll: 'clientes', id: 'c1', data: { nome: 'Teste' } });
  if (r.s !== 200) falha('gravar cliente: ' + r.t);
  r = await pedido('GET', '/');
  if (r.s !== 200 || !/Klistocch/.test(r.t)) falha('tela principal não abriu');
  r = await pedido('GET', '/api/cobranca/config');
  if (r.s !== 200) falha('módulo de cobrança: ' + r.t);
  r = await pedido('GET', '/api/fiscal/config');
  if (r.s !== 200 || !/"disponivel":true/.test(r.t)) falha('pacote fiscal (NF-e) não carregou: ' + r.t);
  r = await pedido('POST', '/api/desligar');
  if (r.s !== 200) falha('desligar: ' + r.t);
  await new Promise((ok) => setTimeout(ok, 800));
  const db = JSON.parse(fs.readFileSync(path.join(dados, 'db.json'), 'utf8'));
  if (!db.cols.clientes.c1) falha('os dados não foram gravados ao desligar');
  console.log('Servidor OK: liga, grava, abre a tela, cobrança e parte fiscal carregadas e desliga gravando.');
  process.exit(0);
})();
