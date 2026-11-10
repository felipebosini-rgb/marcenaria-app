// Cadastro da empresa e marca: salvar e ler, logo (tipo e tamanho), rota pública, manifesto e quem pode mudar.
// Uso: node tools/teste-empresa.js <pasta-do-servidor>
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const pasta = path.resolve(process.argv[2] || 'servidor');
const empresa = require(path.join(pasta, 'empresa.js'));
const dados = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-empresa-'));
const porta = 18797;
fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta, chave: '111111', chaveCampo: '222222' }));
const srv = spawn(process.execPath, [path.join(pasta, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
let saida = '';
srv.stdout.on('data', (d) => { saida += d; });
srv.stderr.on('data', (d) => { saida += d; });

// host: '127.0.0.1' é o computador do servidor (admin); outro endereço da máquina simula um computador da rede
const rede = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
function pedido(metodo, caminho, corpo, op) {
  op = op || {};
  return new Promise((ok) => {
    const cab = Object.assign({ 'content-type': 'application/json' }, op.cab);
    const rq = http.request({ host: op.host || '127.0.0.1', port: porta, path: caminho, method: metodo, headers: cab }, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => { const b = Buffer.concat(partes), t = b.toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) { /* não é JSON */ } ok({ s: rs.statusCode, t, j, b, h: rs.headers }); });
    });
    rq.on('error', (e) => ok({ s: 0, t: e.message }));
    if (corpo) rq.write(typeof corpo === 'string' ? corpo : JSON.stringify(corpo));
    rq.end();
  });
}
let n = 0;
const falha = (m) => { console.error('FALHOU: ' + m + '\n' + saida.slice(-2000)); try { srv.kill(); } catch (e) {} process.exit(1); };
const certo = (c, m) => { if (!c) falha(m); n++; };

// PNG 1x1 válido
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

(async () => {
  // funções puras
  certo(empresa.tipoImagem(PNG) === 'png', 'PNG reconhecido');
  certo(empresa.tipoImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])) === 'jpg', 'JPEG reconhecido');
  certo(empresa.tipoImagem(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1')) === 'webp', 'WebP reconhecido');
  certo(empresa.tipoImagem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')) === '', 'SVG recusado');
  certo(empresa.normalizarSite('www.exemplo.com.br') === 'https://www.exemplo.com.br/', 'site ganha https://');
  certo(empresa.normalizarSite('javascript:alert(1)') === null, 'site javascript: recusado');
  certo(empresa.normalizarSite('user:senha@exemplo.com.br') === null, 'site com usuário e senha recusado');

  let r = { s: 0 };
  for (let i = 0; i < 40 && r.s !== 200; i++) { await new Promise((ok) => setTimeout(ok, 250)); r = await pedido('GET', '/api/ping'); }
  if (r.s !== 200) falha('o servidor não respondeu');

  // instalação nova: cadastro em branco
  r = await pedido('GET', '/api/marca');
  certo(r.s === 200 && r.j.nome === '' && r.j.logo === '', 'marca começa em branco: ' + r.t);
  r = await pedido('GET', '/marca');
  certo(r.s === 404, 'sem logo, /marca dá 404');

  // salvar: contato inválido não grava nada (nem o emitente)
  const emitente = { razaoSocial: 'MARCENARIA EXEMPLO LTDA', fantasia: 'Marcenaria Exemplo', cnpj: '11222333000181', ie: '9044016688',
    endereco: { logradouro: 'Rua das Tábuas', numero: '10', bairro: 'Centro', codMunicipio: '4106902', municipio: 'Curitiba', uf: 'PR', cep: '80010010', fone: '4133334444' } };
  r = await pedido('POST', '/api/empresa', { email: 'sem-arroba', emitente });
  certo(r.s === 422 && /E-mail/.test(r.j.mensagem), 'e-mail inválido recusado: ' + r.t);
  r = await pedido('GET', '/api/empresa');
  certo(r.s === 200 && !r.j.emitente.razaoSocial, 'erro no contato não gravou o emitente');
  r = await pedido('POST', '/api/empresa', { emitente: Object.assign({}, emitente, { cnpj: '11222333000100' }) });
  certo(r.s === 422 && /CNPJ/.test(r.j.mensagem), 'CNPJ inválido recusado pelo emissor: ' + r.t);

  // salvar certo
  r = await pedido('POST', '/api/empresa', { site: 'www.exemplo.com.br', email: 'contato@exemplo.com.br', emitente: Object.assign({}, emitente, { crt: 3 }) });
  certo(r.s === 200 && r.j.site === 'https://www.exemplo.com.br/' && r.j.emitente.razaoSocial === 'MARCENARIA EXEMPLO LTDA', 'empresa salva: ' + r.t);
  certo(r.j.emitente.crt === 1, 'regime fica no Simples Nacional (crt 1)');
  certo(r.j.publico.nome === 'Marcenaria Exemplo' && r.j.publico.rodape === 'Marcenaria Exemplo · Curitiba/PR', 'nome e rodapé padrão: ' + JSON.stringify(r.j.publico));
  r = await pedido('GET', '/api/fiscal/config');
  certo(r.s === 200 && r.j.emitente.cnpj === '11222333000181', 'a NF-e lê o emitente do cadastro');
  r = await pedido('POST', '/api/empresa', { nome: 'Exemplo Móveis', rodape: 'Móveis sob medida', site: 'https://www.exemplo.com.br/' });
  certo(r.s === 200 && r.j.publico.nome === 'Exemplo Móveis' && r.j.publico.rodape === 'Móveis sob medida' && r.j.emitente.cnpj === '11222333000181', 'nome na tela e rodapé próprios; emitente mantido');

  // logo
  r = await pedido('POST', '/api/empresa/logo', { arquivoB64: Buffer.from('<svg></svg>').toString('base64') });
  certo(r.s === 415, 'logo SVG recusada: ' + r.t);
  r = await pedido('POST', '/api/empresa/logo', { arquivoB64: Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]).toString('base64') });
  certo(r.s === 413, 'logo acima de 1 MB recusada: ' + r.s);
  r = await pedido('POST', '/api/empresa/logo', { arquivoB64: PNG.toString('base64') });
  certo(r.s === 200 && /^\/marca\?v=[a-f0-9]{16}$/.test(r.j.publico.logo), 'logo PNG aceita: ' + r.t);
  const id1 = r.j.logo;
  certo(fs.existsSync(path.join(dados, 'arquivos', id1)), 'logo gravada em dados/arquivos (entra no backup)');
  r = await pedido('GET', '/marca');
  certo(r.s === 200 && r.h['content-type'] === 'image/png' && r.b.equals(PNG), '/marca devolve a logo sem login');
  r = await pedido('POST', '/api/empresa/logo', { arquivoB64: PNG.toString('base64') });
  certo(r.s === 200 && r.j.logo !== id1 && fs.existsSync(path.join(dados, 'arquivos', 'lixeira', id1)), 'trocar a logo manda a antiga para a lixeira');
  r = await pedido('DELETE', '/api/arquivo/' + r.j.logo);
  certo(r.s === 409, 'a logo não sai pela rota de arquivos de projeto: ' + r.s);
  r = await pedido('GET', '/manifest.webmanifest');
  certo(r.s === 200 && r.j && r.j.name === 'Exemplo Móveis Campo', 'manifesto com o nome da empresa: ' + r.t.slice(0, 120));

  // quem pode mudar: computador da rede com a chave do escritório lê, mas não muda; celular da obra nem lê o cadastro
  if (rede) {
    const op = (k) => ({ host: rede.address, cab: { 'x-chave': k } });
    r = await pedido('GET', '/api/empresa', null, op('111111'));
    certo(r.s === 200, 'computador da rede lê o cadastro: ' + r.s);
    r = await pedido('POST', '/api/empresa', { nome: 'Outro' }, op('111111'));
    certo(r.s === 403, 'computador da rede não muda o cadastro: ' + r.s);
    r = await pedido('DELETE', '/api/empresa/logo', null, op('111111'));
    certo(r.s === 403, 'computador da rede não remove a logo: ' + r.s);
    r = await pedido('GET', '/api/empresa', null, op('222222'));
    certo(r.s === 403, 'celular da obra não lê o cadastro (dados fiscais): ' + r.s);
    r = await pedido('GET', '/api/marca', null, { host: rede.address });
    certo(r.s === 200 && r.j.nome === 'Exemplo Móveis' && !('emitente' in r.j), 'marca pública sem dados fiscais');
  } else console.log('(sem endereço de rede nesta máquina: pulando os testes de permissão pela rede)');

  r = await pedido('DELETE', '/api/empresa/logo');
  certo(r.s === 200 && r.j.publico.logo === '', 'logo removida');
  r = await pedido('GET', '/marca');
  certo(r.s === 404, 'sem logo de novo, /marca dá 404');

  r = await pedido('POST', '/api/desligar');
  await new Promise((ok) => setTimeout(ok, 800));
  const cfg = JSON.parse(fs.readFileSync(path.join(dados, 'config.json'), 'utf8'));
  certo(cfg.empresa && cfg.empresa.nome === 'Exemplo Móveis' && cfg.fiscal.emitente.cnpj === '11222333000181', 'cadastro gravado no config.json');
  console.log('Empresa OK: ' + n + ' conferências (cadastro, dados fiscais, logo, marca pública, manifesto e permissões).');
  process.exit(0);
})();
