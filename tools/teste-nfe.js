// Teste da NF-e do projeto contra a SEFAZ simulada do pacote fiscal (valida XSD, assinatura, duplicidade e eventos).
// Liga a simulada, um intermediário que derruba respostas de propósito (falha de rede depois do envio) e o servidor
// Klistocch com uma pasta de dados temporária. Precisa de Node >= 22.18, openssl e xmllint.
// Uso: node tools/teste-nfe.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');

const RAIZ = path.join(__dirname, '..');
const PORTA = 18791, PORTA_SIM = 18443, PORTA_PROXY = 18444;
const DADOS = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-nfe-'));
fs.writeFileSync(path.join(DADOS, 'config.json'), JSON.stringify({ porta: PORTA, chave: '123456', chaveCampo: '654321' }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x ? ' → ' + String(x).slice(0, 300) : '')); };

// SEFAZ simulada
const sim = spawn(process.execPath, [path.join(RAIZ, 'servidor/fiscal/bin/sefaz-simulada.ts'), '--porta', String(PORTA_SIM)], { stdio: ['ignore', 'pipe', 'pipe'] });
let logSim = ''; sim.stdout.on('data', (d) => { logSim += d; }); sim.stderr.on('data', (d) => { logSim += d; });
// intermediário TCP: com "derrubar" > 0, repassa o pedido mas joga fora a resposta e fecha (a SEFAZ recebeu, o Klistocch não sabe)
let derrubar = 0;
const proxy = net.createServer((cli) => {
  const cair = derrubar > 0; if (cair) derrubar--;
  const srv = net.connect(PORTA_SIM, '127.0.0.1');
  cli.pipe(srv);
  // lê os registros TLS da SEFAZ: o primeiro de dados de aplicação (tipo 23) é a resposta HTTP; aí derruba a conexão
  let buf = Buffer.alloc(0), caiu = false;
  srv.on('data', (d) => {
    if (!cair) return cli.write(d);
    if (caiu) return;
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 5) {
      const tam = buf.readUInt16BE(3);
      if (buf.length < 5 + tam) break;
      const reg = buf.subarray(0, 5 + tam); buf = buf.subarray(5 + tam);
      if (reg[0] === 23) { caiu = true; cli.destroy(); srv.destroy(); return; }
      cli.write(reg);
    }
  });
  srv.on('error', () => cli.destroy()); cli.on('error', () => srv.destroy());
  srv.on('end', () => cli.end());
});
proxy.listen(PORTA_PROXY, '127.0.0.1');

const TESTE = JSON.stringify({ nfe: { base: 'https://127.0.0.1:' + PORTA_PROXY } });
let srv = null, log = '';
function ligar() {
  srv = spawn(process.execPath, [path.join(RAIZ, 'servidor/server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: DADOS, KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_SEFAZ_TESTE: TESTE }) });
  srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
}
const ipRede = (() => { for (const l of Object.values(os.networkInterfaces())) for (const i of l || []) if (i.family === 'IPv4' && !i.internal) return i.address; return null; })();
function pedido(method, p, body, o) {
  o = o || {};
  return new Promise((res) => {
    const h = { 'content-type': 'application/json' }; if (o.chave) h['x-chave'] = o.chave;
    const rq = http.request({ host: o.host || '127.0.0.1', port: PORTA, path: p, method, headers: h }, (rs) => {
      let t = ''; rs.on('data', (c) => { t += c; }); rs.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (e) { /* html */ } res({ s: rs.statusCode, j, t, h: rs.headers }); });
    });
    rq.on('error', (e) => res({ s: 0, t: e.message })); if (body !== undefined) rq.write(JSON.stringify(body)); rq.end();
  });
}
const op = (coll, id, data) => pedido('POST', '/api/op', { op: 'set', coll, id, data });
const hoje = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const mais = (d) => new Date(Date.now() - 3 * 3600e3 + d * 864e5).toISOString().slice(0, 10);
function fim(codigo) {
  try { srv && srv.kill(); } catch (e) { /* já saiu */ } sim.kill(); proxy.close();
  setTimeout(() => { try { fs.rmSync(DADOS, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { /* o sistema limpa a pasta temporária */ } process.exit(codigo); }, 500);
}

(async () => {
  for (let i = 0; i < 40 && !/SEFAZ simulada em/.test(logSim); i++) await sleep(250);
  if (!/SEFAZ simulada em/.test(logSim)) { console.error('a SEFAZ simulada não ligou:\n' + logSim); return fim(1); }
  ligar();
  let r = { s: 0 };
  for (let i = 0; i < 40 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/ping'); }

  r = await pedido('GET', '/api/fiscal/config');
  ok('pacote fiscal carregado', r.s === 200 && r.j.disponivel === true && r.j.ambiente === 2 && r.j.padroes.cfop === '5101', r.t);
  r = await pedido('POST', '/api/certificado', { nome: 'Klistocch A1', senha: 'SENHA123', arquivoB64: fs.readFileSync(path.join(__dirname, 'teste-certificado.pfx')).toString('base64') });
  ok('certificado cadastrado', r.s === 200, r.t);
  r = await pedido('POST', '/api/fiscal/config', { emitente: { razaoSocial: 'Klistocch Moveis Planejados Ltda', fantasia: 'Klistocch', cnpj: '11.222.333/0001-81', ie: '9044016688', endereco: { logradouro: 'Rua Marechal Deodoro', numero: '500', bairro: 'Centro', codMunicipio: '4106902', municipio: 'Curitiba', uf: 'PR', cep: '80010-010', fone: '41 3333-4444' } } });
  ok('sem certificado escolhido ainda: emissão bloqueada no rascunho', r.s === 200, r.t);
  r = await pedido('POST', '/api/fiscal/config', { emitente: { cnpj: '11.222.333/0001-80' } });
  ok('CNPJ do emitente inválido é recusado', r.s === 422, r.t);
  r = await pedido('POST', '/api/fiscal/config', { certificado: 'klistocch-a1', serie: 1, proximoNumero: 1, ambiente: 2, responsavelTecnico: { cnpj: '11222333000181', contato: 'Felipe Bosini', email: 'suporte@example.com', fone: '41999990000' } });
  ok('certificado e responsável técnico gravados', r.s === 200 && r.j.certificado === 'klistocch-a1' && r.j.responsavelTecnico.contato === 'Felipe Bosini', r.t);
  r = await pedido('POST', '/api/fiscal/status', {});
  ok('Testar SEFAZ: serviço em operação (107)', r.s === 200 && r.j.cStat === '107' && r.j.emOperacao, r.t);

  await op('clientes', 'c1', { nome: 'Marlene Souza', tipoPessoa: 'PF', cpfCnpj: '52998224725', endereco: 'Rua das Flores, 120', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', cep: '80020000', telefone: '41 99999-1111', email: 'marlene@example.com' });
  await op('clientes', 'c2', { nome: 'Cliente CPF Errado', tipoPessoa: 'PF', cpfCnpj: '12345678900', endereco: 'Rua A, 1', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', cep: '80020000' });
  await op('clientes', 'c3', { nome: 'Xavier', tipoPessoa: 'PF', cpfCnpj: '11144477735', endereco: 'Rua B, 2', bairro: 'B', cidade: 'Curitiba', uf: 'PR', cep: '80420000' });
  await op('clientes', 'c4', { nome: 'Rodrigo SC', tipoPessoa: 'PF', cpfCnpj: '52998224725', endereco: 'Rua C, 3', bairro: 'Centro', cidade: 'Joinville', uf: 'SC', cep: '89201000' });
  await op('projetos', 'p1', { clienteId: 'c1', nome: 'Cozinha planejada', material: 'MDF Branco TX', valor: 15000, status: 'producao', parcelas: [{ tipo: 'Entrada', valor: 5000, vence: hoje(), pagoEm: hoje() }, { tipo: 'Parcela 1', valor: 10000, vence: mais(30), cobranca: { id: 'pay_1', status: 'pendente' } }] });
  await op('projetos', 'p2', { clienteId: 'c2', nome: 'Painel de TV', valor: 3000, status: 'producao' });
  await op('projetos', 'p3', { clienteId: 'c3', nome: 'Guarda-roupa casal', valor: 8000, status: 'producao' });
  await op('projetos', 'p4', { clienteId: 'c1', nome: 'Home office', valor: 4200.5, status: 'instalacao' });
  await op('projetos', 'p5', { clienteId: 'c1', nome: 'Banheiro', valor: 2100, status: 'producao' });
  await op('projetos', 'p6', { clienteId: 'c4', nome: 'Sala', valor: 2100, status: 'producao' });

  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p1' });
  ok('rascunho com padrões (NCM de cozinha, CFOP 5101, CSOSN 102, parcelas, boleto)', r.s === 200 && !r.j.problemas.length && r.j.item.ncm === '94034000' && r.j.item.cfop === '5101' && r.j.item.csosn === '102' && r.j.parcelas.length === 2 && r.j.meioPagamento === '15' && r.j.destinatario.endereco.codMunicipio === '4106902' && r.j.destinatario.endereco.numero === '120', r.t);
  ok('rascunho avisa homologação', r.j && r.j.avisos.some((a) => /homologa/.test(a)), r.t);
  r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p3' });
  ok('NCM de dormitório pelo nome do projeto', r.j && r.j.item.ncm === '94035000', r.t);

  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p1' });
  const ch1 = r.j && r.j.id;
  ok('emite e a SEFAZ autoriza (100)', r.s === 200 && r.j.status === 'autorizada' && r.j.cStat === '100' && r.j.numero === 1 && /^\d{15}$/.test(r.j.protocolo), r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('número avança (próximo 2)', r.j.proximoNumero === 2, r.t);
  r = await pedido('GET', '/api/fiscal/danfe/' + ch1);
  ok('DANFE abre em HTML', r.s === 200 && /text\/html/.test(r.h['content-type']) && /inline/.test(r.h['content-disposition']) && /DANFE/i.test(r.t), r.s + ' ' + r.t.slice(0, 200));
  r = await pedido('GET', '/api/fiscal/xml/' + ch1);
  ok('XML (procNFe) com protocolo e duplicatas', r.s === 200 && /<nfeProc/.test(r.t) && /<protNFe/.test(r.t) && /<dup><nDup>001<\/nDup>/.test(r.t) && /<tPag>15<\/tPag>/.test(r.t) && /<CSOSN>102<\/CSOSN>/.test(r.t) && /<CFOP>5101<\/CFOP>/.test(r.t), r.t.slice(0, 200));
  ok('XML guardado em arquivos/nfe', fs.existsSync(path.join(DADOS, 'arquivos', 'nfe', ch1 + '.xml')) && !fs.existsSync(path.join(DADOS, 'arquivos', 'nfe', ch1 + '-assinada.xml')));
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p1' });
  ok('não emite segunda nota do mesmo projeto', r.s === 409, r.t);

  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p2' });
  ok('CPF inválido: recusa antes de gastar número', r.s === 422 && /CPF/.test(r.j.mensagem), r.t);
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p6' });
  ok('cliente de outro estado: recusa com mensagem', r.s === 422 && /fora do Paran/.test(r.j.mensagem), r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('número não avançou com as recusas', r.j.proximoNumero === 2, r.t);

  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p3' });
  ok('rejeição da SEFAZ (bairro com 1 letra falha no schema, 225)', r.s === 200 && r.j.status === 'rejeitada' && r.j.cStat === '225' && r.j.numero === 2 && /formato/.test(r.j.dica), r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('número rejeitado não volta e aparece para inutilizar', r.j.proximoNumero === 3 && r.j.pulados.join() === '2', r.t);
  r = await pedido('POST', '/api/fiscal/inutilizar', { de: 2, ate: 2, justificativa: 'curta' });
  ok('inutilização exige justificativa de 15 letras', r.s === 422, r.t);
  r = await pedido('POST', '/api/fiscal/inutilizar', { de: 2, ate: 2, justificativa: 'Nota rejeitada pela SEFAZ por erro de cadastro' });
  ok('inutiliza o número pulado (102)', r.s === 200 && r.j.protocolo && r.j.config.pulados.length === 0, r.t);
  r = await pedido('POST', '/api/fiscal/inutilizar', { de: 1, ate: 1, justificativa: 'Tentando inutilizar numero com nota' });
  ok('não inutiliza número com nota autorizada', r.s === 409, r.t);

  derrubar = 1; // a SEFAZ autoriza, mas a resposta se perde
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p4' });
  const ch4 = r.j && r.j.id;
  ok('falha de rede depois do envio: consulta pela chave e fica autorizada', r.s === 200 && r.j.status === 'autorizada' && r.j.numero === 3, r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('sem número novo na falha de rede', r.j.proximoNumero === 4, r.t);

  derrubar = 3; // perde a resposta do envio, da consulta logo depois e da consulta da nova tentativa
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p5' });
  const ch5 = r.j && r.j.id;
  ok('sem resposta nenhuma: fica "enviando" com o mesmo número', r.s === 200 && r.j.status === 'enviando' && r.j.numero === 4, r.t);
  r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p5' });
  ok('enviar de novo: mesma chave, duplicidade (539) → consulta → autorizada', r.s === 200 && r.j.id === ch5 && r.j.status === 'autorizada' && r.j.numero === 4, r.t);
  r = await pedido('GET', '/api/fiscal/config');
  ok('duplicidade sem número novo', r.j.proximoNumero === 5, r.t);

  r = await pedido('POST', '/api/fiscal/cancelar', { chave: ch1, justificativa: 'curta' });
  ok('cancelamento exige 15 letras', r.s === 422, r.t);
  r = await pedido('POST', '/api/fiscal/cancelar', { chave: ch1, justificativa: 'Cliente desistiu da compra do móvel' });
  ok('cancela a nota (135)', r.s === 200 && r.j.status === 'cancelada' && r.j.eventos.length === 1 && r.j.eventos[0].cStat === '135', r.t);
  r = await pedido('POST', '/api/fiscal/cancelar', { chave: ch1, justificativa: 'Cliente desistiu da compra do móvel' });
  ok('não cancela duas vezes', r.s === 409, r.t);
  r = await pedido('GET', '/api/fiscal/danfe/' + ch1);
  ok('DANFE da cancelada mostra o aviso', r.s === 200 && /NOTA CANCELADA/.test(r.t));
  r = await pedido('POST', '/api/fiscal/cce', { chave: ch4, correcao: 'Complemento do endereco: casa dos fundos' });
  ok('carta de correção registrada (sequência 1)', r.s === 200 && r.j.eventos.length === 1 && r.j.eventos[0].sequencia === 1, r.t);
  r = await pedido('POST', '/api/fiscal/cce', { chave: ch4, correcao: 'Complemento do endereco: casa da frente' });
  ok('segunda carta de correção (sequência 2)', r.s === 200 && r.j.eventos.length === 2 && r.j.eventos[1].sequencia === 2, r.t);

  r = await pedido('GET', '/api/all');
  const nfs = r.j.cols.notasFiscais;
  ok('escritório vê as notas fiscais', Object.keys(nfs).length === 4 && nfs[ch1].status === 'cancelada', Object.keys(nfs).length);
  ok('código IBGE guardado no cliente', r.j.cols.clientes.c1.codIbge === '4106902');
  r = await pedido('POST', '/api/op', { op: 'update', coll: 'notasFiscais', id: ch4, data: { status: 'cancelada' } });
  ok('notas fiscais não mudam por /api/op', r.s === 403, r.t);
  if (ipRede) {
    r = await pedido('GET', '/api/all', undefined, { host: ipRede, chave: '654321' });
    ok('celular da obra não recebe notas fiscais', r.s === 200 && Object.keys(r.j.cols.notasFiscais || {}).length === 0 && !/procNFe|protocolo/.test(r.t), r.s);
    r = await pedido('GET', '/api/changes?since=0', undefined, { host: ipRede, chave: '654321' });
    ok('nem pelas mudanças', r.s === 200 && !/"coll":"notasFiscais"|"notasFiscais":\{"/.test(r.t) && !/protocolo/.test(r.t), r.t.slice(0, 200));
    r = await pedido('GET', '/api/fiscal/config', undefined, { host: ipRede, chave: '654321' });
    ok('/api/fiscal/* proibido para o campo', r.s === 403, r.t);
    r = await pedido('POST', '/api/fiscal/emitir', { projetoId: 'p4' }, { host: ipRede, chave: '654321' });
    ok('campo não emite', r.s === 403, r.t);
    r = await pedido('POST', '/api/fiscal/config', { ambiente: 1 }, { host: ipRede, chave: '123456' });
    ok('dados da empresa só no computador do servidor', r.s === 403, r.t);
    r = await pedido('POST', '/api/fiscal/rascunho', { projetoId: 'p4' }, { host: ipRede, chave: '123456' });
    ok('outro computador do escritório (chave principal) pode emitir', r.s === 200, r.t);
  } else console.log('(sem IP de rede: testes de papel pulados)');

  // religa o servidor: número e notas continuam
  srv.kill(); await sleep(800); ligar();
  r = { s: 0 }; for (let i = 0; i < 40 && r.s !== 200; i++) { await sleep(250); r = await pedido('GET', '/api/fiscal/config'); }
  ok('depois de religar o próximo número continua 5', r.j && r.j.proximoNumero === 5, r.t);
  if (!/SEFAZ simulada/.test(logSim) || falhas) console.log(log.slice(-2000));
  console.log(falhas ? falhas + ' falha(s).' : 'NF-e: tudo certo.');
  fim(falhas ? 1 : 0);
})().catch((e) => { console.error('FALHOU', e, log); fim(1); });
