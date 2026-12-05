// Segmento da empresa (marcenaria, estofaria ou os dois), bloco A do plano /planos/segmento-estofaria.md:
// regras puras (segmento.js), cadastro em Configurações → Empresa, marca pública, NCM padrão do estofado na nota,
// projeto com o próprio segmento e o texto da atendente do WhatsApp.
// Precisa de Node >= 22.18 (parte fiscal). Uso: node tools/teste-segmento.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const segmento = require(path.join(RAIZ, 'servidor/segmento.js'));
const atendente = require(path.join(RAIZ, 'servidor/whatsapp/atendente.js'));
const PORTA = 18799;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-segmento-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (!c) falhas++; else passou++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
let srv = null, log = '';
function pedido(method, p, body) {
  return new Promise((res) => {
    const rq = http.request({ host: '127.0.0.1', port: PORTA, path: p, method, headers: { 'content-type': 'application/json' } }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
const op = (coll, id, data) => pedido('POST', '/api/op', { op: 'set', coll, id, data });
const lerCfg = () => JSON.parse(fs.readFileSync(path.join(DADOS, 'config.json'), 'utf8'));
function fim(codigo) {
  try { srv && srv.kill(); } catch (e) { /* já saiu */ }
  if (codigo) console.log(log.slice(-1500));
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa */ } process.exit(codigo); }, 400);
}

(async () => {
  // regras puras
  ok('sem marcação a empresa é marcenaria', JSON.stringify(segmento.daEmpresa(undefined)) === '["marcenaria"]');
  ok('lixo gravado vira marcenaria', JSON.stringify(segmento.daEmpresa(['padaria'])) === '["marcenaria"]');
  ok('os dois ficam em ordem fixa e sem repetir', JSON.stringify(segmento.normalizar(['Estofaria', 'marcenaria', 'estofaria'])) === '["marcenaria","estofaria"]');
  ok('lista vazia ou com segmento que não existe é recusada', segmento.normalizar([]) === null && segmento.normalizar(['estofaria', 'x']) === null && segmento.normalizar('estofaria') === null);
  ok('projeto sem campo numa estofaria é estofaria', segmento.doProjeto({}, ['estofaria']) === 'estofaria');
  ok('projeto sem campo numa empresa com os dois é marcenaria (projetos antigos)', segmento.doProjeto({}, ['marcenaria', 'estofaria']) === 'marcenaria');
  ok('projeto com o próprio segmento vale o dele', segmento.doProjeto({ segmento: 'estofaria' }, ['marcenaria', 'estofaria']) === 'estofaria');

  // atendente do WhatsApp: como se apresenta e o que pergunta no pedido de orçamento
  const tM = atendente.sistemaFixo({}), tE = atendente.sistemaFixo({ segmentos: ['estofaria'] }), tA = atendente.sistemaFixo({ segmentos: ['marcenaria', 'estofaria'] });
  ok('atendente sem segmento continua de marcenaria, com o mesmo pedido de orçamento',
    /da nossa marcenaria, uma marcenaria de móveis planejados,/.test(tM) && /o ambiente, as medidas aproximadas, se tem fotos ou projeto/.test(tM));
  // texto inteiro da atendente de marcenaria igual ao de antes do segmento (sha256 do texto da main em 05/12/2026)
  const sha = (t) => require('crypto').createHash('sha256').update(t).digest('hex');
  ok('atendente de marcenaria: texto inteiro igual ao de antes (sem e com marcação)',
    sha(tM) === 'bc776392339c6ff78efe4e0c73866e4f420680f550042edd6d64307ea19bbb24' && atendente.sistemaFixo({ segmentos: ['marcenaria'] }) === tM &&
    sha(atendente.sistemaFixo({ nome: 'Bia', empresa: 'X', emojis: false, base: 'b' })) === 'be631776e35db9958bd74086ceac48cd5d40171f92ab6cafa53f4e2bc46acade');
  ok('atendente de estofaria se apresenta como estofaria e pergunta tecido e cor',
    /da nossa estofaria, uma estofaria/.test(tE) && /o tecido e a cor/.test(tE) && !/marcenaria/.test(tE));
  ok('atendente com os dois pergunta se é planejado ou estofado', /móveis planejados e estofados/.test(tA) && /se é móvel planejado ou estofado/.test(tA));

  // servidor de verdade
  srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  if (r.s !== 200) { console.log('FALHOU: o servidor não respondeu'); return fim(1); }

  r = await pedido('GET', '/api/marca');
  ok('instalação nova: marca pública diz marcenaria', r.s === 200 && JSON.stringify(r.j.segmentos) === '["marcenaria"]', r.t);
  r = await pedido('POST', '/api/empresa', { nome: 'Sofás Exemplo' });
  ok('tela antiga (sem o campo) salva e mantém marcenaria', r.s === 200 && JSON.stringify(r.j.segmentos) === '["marcenaria"]', r.t);
  r = await pedido('POST', '/api/empresa', { nome: 'Sofás Exemplo', segmentos: ['padaria'] });
  ok('segmento que não existe → 422', r.s === 422 && /segmento/.test(r.j.mensagem), r.t);
  r = await pedido('POST', '/api/empresa', { nome: 'Sofás Exemplo', segmentos: [] });
  ok('segmento vazio → 422', r.s === 422, r.t);
  r = await pedido('POST', '/api/empresa', { nome: 'Sofás Exemplo', segmentos: ['estofaria'] });
  ok('estofaria salva', r.s === 200 && JSON.stringify(r.j.segmentos) === '["estofaria"]' && JSON.stringify(r.j.publico.segmentos) === '["estofaria"]', r.t);
  ok('gravado no config.json', JSON.stringify(lerCfg().empresa.segmentos) === '["estofaria"]');
  r = await pedido('GET', '/api/marca');
  ok('marca pública (tela e celular) recebe o segmento', r.s === 200 && JSON.stringify(r.j.segmentos) === '["estofaria"]', r.t);

  // NCM padrão do estofado na nota
  r = await pedido('GET', '/api/fiscal/config');
  if (r.s === 503) { console.log('NÃO EXECUTADO: parte fiscal indisponível (Node < 22.18).'); return fim(1); }
  ok('NCM padrão do estofado: 9401.61.00', r.s === 200 && r.j.padroes.ncm.estofado === '94016100', r.t.slice(0, 300));
  r = await pedido('POST', '/api/fiscal/config', { padroes: { ncm: { estofado: '9401.6' } } });
  ok('NCM do estofado com menos de 8 números → 422', r.s === 422 && /8 números/.test(r.j.mensagem), r.t);
  r = await pedido('POST', '/api/fiscal/config', { padroes: { ncm: { estofado: '9401.71.00' } } });
  ok('NCM do estofado gravado; os outros ficam como estavam', r.s === 200 && r.j.padroes.ncm.estofado === '94017100' && r.j.padroes.ncm.cozinha === '94034000', r.t.slice(0, 300));
  r = await pedido('POST', '/api/fiscal/config', { padroes: { ncm: { cozinha: '94034000', dormitorio: '94035000', outros: '94036000' } } });
  ok('tela sem o campo do estofado não apaga o NCM dele', r.s === 200 && r.j.padroes.ncm.estofado === '94017100', r.t.slice(0, 300));

  await op('clientes', 'c1', { nome: 'Cliente Teste' });
  await op('projetos', 'pe', { clienteId: 'c1', nome: 'Sofá 3 lugares', status: 'orcamento', valor: 3000 });
  await op('projetos', 'pc', { clienteId: 'c1', nome: 'Cozinha planejada', status: 'orcamento', valor: 9000, segmento: 'marcenaria' });
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'pe' });
  ok('estofaria: projeto sem campo sai com o NCM do estofado', r.s === 200 && r.j.item && r.j.item.ncm === '94017100', r.t.slice(0, 400));
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'pe', ajustes: { itens: [{ descricao: 'Cabeceira estofada', valor: 1000 }, { descricao: 'Sofá', valor: 2000 }] } });
  ok('estofaria: itens da nota também (cabeceira não vira dormitório)', r.s === 200 && r.j.itens && r.j.itens.every((x) => x.ncm === '94017100'), r.t.slice(0, 600));

  r = await pedido('POST', '/api/empresa', { nome: 'Sofás Exemplo', segmentos: ['estofaria', 'marcenaria'] });
  ok('os dois salvos', r.s === 200 && JSON.stringify(r.j.segmentos) === '["marcenaria","estofaria"]', r.t);
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'pc' });
  ok('os dois: projeto de marcenaria segue o NCM pelo nome (cozinha)', r.s === 200 && r.j.item.ncm === '94034000', r.t.slice(0, 400));
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'pe' });
  ok('os dois: projeto antigo sem campo é marcenaria (NCM de demais móveis)', r.s === 200 && r.j.item.ncm === '94036000', r.t.slice(0, 400));
  await op('projetos', 'pe', { clienteId: 'c1', nome: 'Sofá 3 lugares', status: 'orcamento', valor: 3000, segmento: 'estofaria' });
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'pe' });
  ok('os dois: projeto marcado como estofaria usa o NCM do estofado', r.s === 200 && r.j.item.ncm === '94017100', r.t.slice(0, 400));

  console.log((falhas ? 'Segmento: ' + falhas + ' falha(s), ' : 'Segmento OK: ') + passou + ' conferências.');
  fim(falhas ? 1 : 0);
})();
