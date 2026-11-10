// Ficha de impostos por operação (F5) pela rota de verdade: liga o servidor Klistocch com uma pasta de dados temporária e
// confere o gancho validarTabela em POST /api/fiscal/config (422, nada gravado), as fichas (sinal) no GET e o bloqueio do
// rascunho e da emissão quando a operação está vermelha. Portado do SGPC (fiscal_rotas_interface.test.js, F1).
// Precisa de Node >= 22.18 (parte fiscal). Uso: node tools/teste-ficha-operacao.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const RAIZ = path.join(__dirname, '..');
const PORTA = 18797;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-ficha-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0, passou = 0;
const ok = (n, c, x) => { if (!c) falhas++; else passou++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 400) : '')); };
let srv = null, log = '';
function ligar() {
  srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
}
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
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa */ } process.exit(codigo); }, 400);
}

(async () => {
  ligar();
  let r = { s: 0 };
  for (let i = 0; i < 60 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }
  r = await pedido('GET', '/api/fiscal/config');
  if (r.s === 503) { console.log('NÃO EXECUTADO: parte fiscal indisponível (Node < 22.18).'); return fim(1); }
  ok('instalação nova: operação "Venda de móveis" é a primeira pasta, com a linha padrão 102/49 herdada e ficha verde',
    r.s === 200 && r.j.operacoes.length === 1 && r.j.operacoes[0].id === 'venda' && r.j.linhas.length === 1 && r.j.linhas[0].operacaoId === '*' && r.j.fichas.venda.sinal === 'verde' &&
    r.j.fichas.venda.info.some((x) => /herdada/.test(x)), r.t.slice(0, 400));
  const padrao = r.j.linhas[0], venda = r.j.operacoes[0];
  ok('nada gravado ainda (config.fiscal sem tabela)', !(lerCfg().fiscal && lerCfg().fiscal.linhas));

  // primeira gravação: a tabela entra inteira, mesmo com regra sem operação
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda], linhas: [padrao, { id: 'sc', nome: 'Clientes de SC', operacaoId: '*', uf: 'SC', destino: '*', inicio: '2026-01-01', fim: '', csosn: '102', pisCofinsCst: '49' }] });
  ok('primeira gravação inteira aceita (inclusive regra sem operação)', r.s === 200 && r.j.linhas.length === 2, r.t);

  // daí em diante: regra nova sem operação → 422 e nada gravado
  const antes = JSON.stringify(lerCfg().fiscal.linhas);
  r = await pedido('POST', '/api/fiscal/config', { linhas: [padrao, r.j.linhas[1], { id: 'nova', nome: 'Nova geral', operacaoId: '*', uf: 'RS', destino: '*', inicio: '2026-01-01', csosn: '102', pisCofinsCst: '49' }] });
  ok('regra nova sem operação → 422 com o que fazer', r.s === 422 && r.j.erro === 'config' && /"Nova geral": regra nova precisa estar dentro de uma operação/.test(r.j.mensagem), r.t);
  ok('… e nada gravado', JSON.stringify(lerCfg().fiscal.linhas) === antes);
  r = await pedido('POST', '/api/fiscal/config', { linhas: [padrao, { id: 'sc', nome: 'Clientes de SC', operacaoId: '*', uf: 'SC', destino: '*', inicio: '2026-01-01', fim: '2026-12-31', csosn: '102', pisCofinsCst: '49' }, { id: 'nova', nome: 'Nova da venda', operacaoId: 'venda', uf: 'RS', destino: '*', inicio: '2026-01-01', csosn: '102', pisCofinsCst: '' }] });
  ok('regra nova dentro da operação aceita; herdada antiga pode mudar a vigência; PIS/COFINS em branco gravado em branco',
    r.s === 200 && r.j.linhas.length === 3 && r.j.linhas[1].fim === '2026-12-31' && r.j.linhas[2].pisCofinsCst === '' && r.j.fichas.venda.sinal === 'amarelo' && r.j.fichas.venda.avisos.some((x) => /usa o 49/.test(x)), r.t.slice(0, 600));
  const L3 = r.j.linhas;

  // observação da operação: 500 aceita, 501 recusada
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [Object.assign({}, venda, { observacao: 'x'.repeat(501) })] });
  ok('observação com 501 letras → 422', r.s === 422 && /até 500 letras/.test(r.j.mensagem), r.t);
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [Object.assign({}, venda, { observacao: 'y'.repeat(500) })] });
  ok('observação com 500 letras gravada e devolvida', r.s === 200 && r.j.operacoes[0].observacao === 'y'.repeat(500), r.t.slice(0, 300));

  // F6 · 5: item nulo ou que não é registro → 422 com mensagem (antes: 500) e nada gravado
  const gravado = JSON.stringify(lerCfg().fiscal);
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda, null] });
  ok('F6 · operacoes: [venda, null] → 422 com mensagem', r.s === 422 && /Lista de operações inválida/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda, 'montagem'] });
  ok('F6 · operacoes com um texto no lugar da operação → 422', r.s === 422 && /Lista de operações inválida/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  r = await pedido('POST', '/api/fiscal/config', { linhas: [padrao, null] });
  ok('F6 · linhas com item nulo → 422 com mensagem', r.s === 422 && /Tabela de impostos inválida/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  r = await pedido('POST', '/api/fiscal/config', { linhas: [padrao, 7, ['x']] });
  ok('F6 · linhas com número e lista → 422', r.s === 422 && /Tabela de impostos inválida/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  // F6 · 7: própria → herdada pela API, e herdada com outra UF/cliente (id reciclado) → 422
  r = await pedido('POST', '/api/fiscal/config', { linhas: L3.map((l) => (l.id === 'nova' ? Object.assign({}, l, { operacaoId: '*' }) : l)) });
  ok('F6 · regra própria mandada como herdada ("*") → 422', r.s === 422 && /não pode virar regra geral/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  r = await pedido('POST', '/api/fiscal/config', { linhas: L3.map((l) => (l.id === 'nova' ? Object.assign({}, l, { operacaoId: '' }) : l)) });
  ok('F6 · regra própria com operação em branco → 422', r.s === 422 && /não pode virar regra geral/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  r = await pedido('POST', '/api/fiscal/config', { linhas: [Object.assign({}, padrao, { nome: 'Outra geral', destino: 'contribuinte' })].concat(L3.slice(1)) });
  ok('F6 · id da herdada reciclado com outro tipo de cliente → 422', r.s === 422 && /regra geral \(herdada\)/.test(r.j && r.j.mensagem), r.s + ' ' + r.t);
  ok('F6 · … e nada disso gravou', JSON.stringify(lerCfg().fiscal) === gravado);
  // F6 · 3 (D32): pasta nova sem regra própria (não padrão) → amarela "usa as regras gerais"; a padrão não ganha o aviso
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda, { id: 'outra', nome: 'Outra venda', naturezaOperacao: 'Outra venda', cfopInterna: '5102', cfopContribuinte: '6102', cfopNaoContribuinte: '6108', padrao: false }] });
  ok('F6 · D32: pasta não padrão só com herdadas fica amarela com "usa as regras gerais"; a padrão não',
    r.s === 200 && r.j.fichas.outra.sinal === 'amarelo' && r.j.fichas.outra.avisos.includes('Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta.') &&
    !r.j.fichas.venda.avisos.some((x) => /regras gerais/.test(x)), r.t.slice(0, 700));

  // nova operação sem regra própria; depois tirar as herdadas → vermelha
  const mont = { id: 'montagem', nome: 'Venda com montagem', naturezaOperacao: 'Venda de moveis com montagem', cfopInterna: '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: false };
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda, mont], linhas: [Object.assign({}, L3[2], { pisCofinsCst: '49' }), Object.assign({}, padrao, { id: 'vpad', operacaoId: 'venda' })] });
  ok('sem herdadas, a operação sem regra de ICMS fica vermelha e a venda verde', r.s === 200 && r.j.fichas.montagem.sinal === 'vermelho' && r.j.fichas.montagem.faltas.some((x) => /Falta a regra de ICMS/.test(x)) && r.j.fichas.venda.sinal === 'verde', r.t.slice(0, 600));
  const tabela = r.j.linhas;

  // remover operação que tem regra: recusado; sem regra: aceito
  r = await pedido('POST', '/api/fiscal/config', { operacoes: [mont] , linhas: tabela.map((l) => Object.assign({}, l)) });
  ok('remover a operação que tem regra → 422', r.s === 422 && /não existe mais|exatamente uma operação/.test(r.j.mensagem), r.t);

  // rascunho e emissão com a operação vermelha
  await op('clientes', 'c1', { nome: 'Maria Souza', tipoPessoa: 'PF', cpfCnpj: '52998224725', endereco: 'Rua A, 10', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', cep: '80010000' });
  await op('projetos', 'p1', { clienteId: 'c1', nome: 'Cozinha planejada', valor: 1000, status: 'producao' });
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p1', ajustes: { operacaoId: 'montagem' } });
  ok('rascunho mostra a operação escolhida com o sinal vermelho e bloqueia', r.s === 200 && r.j.operacao.id === 'montagem' && r.j.operacao.sinal === 'vermelho' && r.j.problemas.some((x) => /Nenhuma regra de impostos vale/.test(x)), r.t.slice(0, 600));
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p1' });
  ok('rascunho da operação padrão: verde', r.s === 200 && r.j.operacao.id === 'venda' && r.j.operacao.sinal === 'verde', r.t.slice(0, 300));
  const num = lerCfg().fiscal.proximoNumero;
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p1', ajustes: { operacaoId: 'montagem' } });
  ok('emitir com a operação vermelha → 422 e nenhum número usado', r.s === 422 && lerCfg().fiscal.proximoNumero === num, r.t);

  r = await pedido('POST', '/api/fiscal/config', { operacoes: [venda], linhas: tabela });
  ok('remover a operação sem regra própria: aceito', r.s === 200 && r.j.operacoes.length === 1, r.t.slice(0, 300));

  if (falhas) console.log(log.slice(-1500));
  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Ficha por operação: tudo certo (' + passou + ' testes).');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e); fim(1); });
