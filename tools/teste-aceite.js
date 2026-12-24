// Pedido de aprovação do cliente, parte 1a-A (servidor/aceite.js): regras puras, sem servidor, disco nem rede.
// Uso: node tools/teste-aceite.js
'use strict';
const assert = require('assert');
const A = require('../servidor/aceite');

const { ErroAceite, limpar, limparTexto, sanearFechar, aberto, doProjeto, proximoN, ultimo, usadoEmPedido, conferir, segurar, soltar, montar, mensagem,
  sanearEnviado, enviado, sanearResposta, responder, sanearMotivo, cancelar, anular, prendeDesenho, pedidoComArquivo, ehComprovante } = A;

const AGORA = '2026-12-23T12:00:00.000Z';
const HOJE = '2026-12-23';
const ID1 = 'ac0123456789abcdef', ID2 = 'acfedcba9876543210';
const hex = (i) => i.toString(16).padStart(16, '0');
const arq = (i, ext) => hex(i) + '.' + ext;
const VER1 = hex(0xabc) + '.axarq', VER2 = hex(0xdef) + '.axarq';
const SHA = 'a'.repeat(64);
const MIN = 60 * 1000;

let falhas = 0, passou = 0;
function confere(nome, fn) {
  try { fn(); passou++; console.log('PASSOU ' + nome); }
  catch (e) { falhas++; console.log('FALHOU ' + nome + ' → ' + e.message); }
}
const copia = (x) => JSON.parse(JSON.stringify(x));
function recusa(fn, codigo, status) {
  let erro = null;
  try { fn(); } catch (e) { erro = e; }
  assert.ok(erro instanceof ErroAceite, 'devia recusar com ErroAceite, deu: ' + (erro && erro.message));
  assert.strictEqual(erro.codigo, codigo);
  if (status) assert.strictEqual(erro.status, status);
  return erro;
}
const letrasDe = (n, s) => s.repeat(n);

// ---- dados-base ----
const corpoBase = (extra) => Object.assign({
  arquivos: [arq(1, 'jpg')], versao: VER1, semDesenho: false, mostraValor: true, pessoas: [],
  observacao: '', ultimoVisto: null, atualVista: VER1, valorVisto: 18500,
}, extra || {});
const projetoBase = () => ({ nome: 'Cozinha', valor: 18500, arquivos: [
  { id: arq(1, 'jpg'), nome: 'Planta.jpg' }, { id: arq(2, 'jpg'), nome: 'Frente.jpg' },
  { id: arq(3, 'png'), nome: 'Detalhe.png' }, { id: arq(4, 'pdf'), nome: 'Orçamento.pdf' },
] });
const clienteBase = () => ({ nome: 'Ana Souza', telefone: '(41) 99876-5432' });
const axBase = () => ({ atual: VER1, versoes: [{ id: VER1, idGravacao: 'g1', gravadoEm: AGORA, enviadoEm: AGORA, sha256: SHA }] });
const atualBase = (extra) => Object.assign({ projeto: projetoBase(), cliente: clienteBase(), axiordos: axBase(), col: {}, projetoId: 'p1' }, extra || {});
const hashesDe = (ids) => Object.fromEntries(ids.map((i) => [i, SHA]));
const tamanhosDe = (ids) => Object.fromEntries(ids.map((i) => [i, 1000]));
function montarBase(pedido, atual, extra) {
  const conf = conferir(pedido, atual);
  const ids = conf.anexos.map((a) => a.id);
  return montar(Object.assign({
    id: ID1, projetoId: 'p1', pedido, conf, projeto: atual.projeto, cliente: atual.cliente, axiordos: atual.axiordos,
    col: atual.col, previsto: null, hashes: hashesDe(ids), tamanhos: tamanhosDe(ids), agora: AGORA, hoje: HOJE, por: 'Ana', ddi: '55',
  }, extra || {}));
}
const docAberto = (extra) => Object.assign({
  projetoId: 'p1', n: 1, estado: 'aberto', criadoEm: AGORA, criadoPor: 'Ana',
  pessoas: [{ nome: 'Ana Souza', vinculo: 'cliente', telefone: '5541998765432' }, { nome: 'Carlos', vinculo: 'conjuge', telefone: '' }],
  envios: [], resposta: null,
}, extra || {});
const respBase = (extra) => Object.assign({
  tipo: 'aprovado', pessoa: 0, canal: 'whatsapp', respondeuEm: '2026-12-23T11:50:00.000Z', textoCliente: 'Pode seguir, aprovado.',
  audio: false, depoisDoEnvio: true, citaPedido: true, comprovante: '', semComprovante: 'Cliente só respondeu pelo WhatsApp',
}, extra || {});
const opsResp = (extra) => Object.assign({ agora: AGORA, por: 'Ana', comprovante: null, ddi: '55' }, extra || {});
const LINHA_FINAL = (n) => 'Para aprovar, responda: *Aprovo o pedido ' + n + '*. Se quiser mudar algo, é só dizer o quê.';
const msg = (extra) => mensagem(Object.assign({ n: 1, cliente: 'Ana Souza', projeto: 'Cozinha', arquivos: [{ tipo: 'jpg' }], valor: null, observacao: '', hoje: HOJE }, extra));

// ---- limpar e limparTexto ----
confere('limpar: uma linha, controle vira espaço, espaços seguidos viram um, sem as pontas', () => {
  assert.strictEqual(limpar(' a\n\tb  '), 'a b');
  assert.strictEqual(limpar('x\u0007\u0007y'), 'x y');
  assert.strictEqual(limpar(null), '');
});
confere('limparTexto: \\r\\n e \\r viram \\n; outros controles saem', () => {
  assert.strictEqual(limparTexto('a\r\nb\rc'), 'a\nb\nc');
  assert.strictEqual(limparTexto('a\u0007b\u0001'), 'ab');
  assert.strictEqual(limparTexto('  x  '), 'x');
});

// ---- sanearFechar: forma ----
confere('sanearFechar: corpo que não é objeto simples dá 400 pedido', () => {
  recusa(() => sanearFechar([]), 'pedido', 400);
  recusa(() => sanearFechar(null), 'pedido', 400);
  recusa(() => sanearFechar('x'), 'pedido', 400);
});
confere('sanearFechar: devolve só os campos do pedido (campos forjados saem)', () => {
  const p = sanearFechar(corpoBase({ n: 99, criadoPor: 'Hacker', valor: 1, texto: 'x', estado: 'aprovado', sha256: 'z' }));
  assert.deepStrictEqual(Object.keys(p).sort(), ['arquivos', 'atualVista', 'mostraValor', 'observacao', 'pessoas', 'semDesenho', 'ultimoVisto', 'valorVisto', 'versao']);
});
confere('sanearFechar: arquivos — vazia 422, 10 passa, 11 dá 422, não texto 400, tipo 422, repetido 400', () => {
  const dez = Array.from({ length: 10 }, (_, i) => arq(i + 1, 'jpg'));
  assert.deepStrictEqual(sanearFechar(corpoBase({ arquivos: dez })).arquivos, dez);
  recusa(() => sanearFechar(corpoBase({ arquivos: [] })), 'arquivos', 422);
  recusa(() => sanearFechar(corpoBase({ arquivos: Array.from({ length: 11 }, (_, i) => arq(i + 1, 'jpg')) })), 'arquivos', 422);
  recusa(() => sanearFechar(corpoBase({ arquivos: [5] })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ arquivos: [arq(1, 'gif')] })), 'tipo', 422);
  recusa(() => sanearFechar(corpoBase({ arquivos: [arq(1, 'jpg'), arq(1, 'jpg')] })), 'pedido', 400);
  for (const ext of ['pdf', 'jpg', 'jpeg', 'png', 'webp']) sanearFechar(corpoBase({ arquivos: [arq(1, ext)] }));
});
confere('sanearFechar: versão e sem desenho', () => {
  recusa(() => sanearFechar(corpoBase({ versao: 'x.axarq' })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ semDesenho: 'sim' })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ semDesenho: true })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ versao: '', semDesenho: false })), 'sem_desenho', 422);
  const s = sanearFechar(corpoBase({ versao: '', semDesenho: true, atualVista: '' }));
  assert.strictEqual(s.semDesenho, true);
  assert.strictEqual(s.versao, '');
  assert.strictEqual(sanearFechar(corpoBase({ versao: undefined, semDesenho: true })).versao, '');
  recusa(() => sanearFechar(Object.assign(corpoBase(), { mostraValor: undefined })), 'pedido', 400);
});
confere('sanearFechar: pessoas — 3 além do cliente passa, 4 dá 422; vínculo, nome e telefone com limite exato', () => {
  const p = (extra) => Object.assign({ nome: 'Carlos', vinculo: 'conjuge', telefone: '' }, extra);
  assert.strictEqual(sanearFechar(corpoBase({ pessoas: [p(), p(), p()] })).pessoas.length, 3);
  recusa(() => sanearFechar(corpoBase({ pessoas: [p(), p(), p(), p()] })), 'pessoas', 422);
  recusa(() => sanearFechar(corpoBase({ pessoas: [p({ vinculo: 'cliente' })] })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ pessoas: [p({ nome: '   ' })] })), 'pessoas', 422);
  recusa(() => sanearFechar(corpoBase({ pessoas: [p({ nome: letrasDe(81, 'a') })] })), 'pessoas', 422);
  assert.strictEqual(sanearFechar(corpoBase({ pessoas: [p({ nome: letrasDe(80, 'a') })] })).pessoas[0].nome.length, 80);
  recusa(() => sanearFechar(corpoBase({ pessoas: [p({ telefone: letrasDe(41, '1') })] })), 'telefone', 422);
  assert.strictEqual(sanearFechar(corpoBase({ pessoas: [p({ telefone: letrasDe(40, '1') })] })).pessoas[0].telefone.length, 40);
  recusa(() => sanearFechar(corpoBase({ pessoas: 'Ana' })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ pessoas: ['Ana'] })), 'pedido', 400);
});
confere('sanearFechar: observação — 300 passa, 301 dá 422; quebras de linha preservadas, controle sai', () => {
  assert.strictEqual(sanearFechar(corpoBase({ observacao: letrasDe(300, 'é') })).observacao.length, 300);
  recusa(() => sanearFechar(corpoBase({ observacao: letrasDe(301, 'é') })), 'observacao', 422);
  assert.strictEqual(sanearFechar(corpoBase({ observacao: 'a\r\nb\u0007c' })).observacao, 'a\nbc');
  assert.strictEqual(sanearFechar(corpoBase({ observacao: undefined })).observacao, '');
});
confere('sanearFechar: último visto (ultimoVisto, atualVista) e valorVisto', () => {
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: undefined })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: '' })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: ID1 })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: 5 })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: [] })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: { id: ID1 } })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: { estado: 'aberto' } })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: { id: 'x', estado: 'aberto' } })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado: 'cancelado' } })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado: 'ABERTO' } })), 'pedido', 400);
  for (const estado of ['aberto', 'aprovado', 'mudanca', 'anulado']) sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado } }));
  assert.deepStrictEqual(sanearFechar(corpoBase({ ultimoVisto: null })).ultimoVisto, null);
  assert.deepStrictEqual(sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado: 'anulado', n: 9, por: 'x' } })).ultimoVisto, { id: ID1, estado: 'anulado' });
  recusa(() => sanearFechar(corpoBase({ atualVista: undefined })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ atualVista: 'x' })), 'pedido', 400);
  assert.strictEqual(sanearFechar(corpoBase({ valorVisto: undefined })).valorVisto, null);
  assert.strictEqual(sanearFechar(corpoBase({ valorVisto: null })).valorVisto, null);
  recusa(() => sanearFechar(corpoBase({ valorVisto: '18500' })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ valorVisto: NaN })), 'pedido', 400);
  recusa(() => sanearFechar(corpoBase({ valorVisto: Infinity })), 'pedido', 400);
});

// ---- consultas sobre a coleção ----
confere('aberto, doProjeto e proximoN: cancelados e anulados contam no número', () => {
  const col = {
    a: { projetoId: 'p1', estado: 'cancelado', n: 1 },
    b: { projetoId: 'p1', estado: 'aberto', n: 2 },
    c: { projetoId: 'p2', estado: 'aberto', n: 5 },
  };
  assert.deepStrictEqual(aberto(col, 'p1'), { id: 'b', doc: col.b });
  assert.strictEqual(aberto(col, 'p3'), null);
  assert.deepStrictEqual(doProjeto(col, 'p1'), ['a', 'b']);
  assert.strictEqual(proximoN(col, 'p1'), 3);
  assert.strictEqual(proximoN(col, 'p9'), 1);
  assert.strictEqual(proximoN({}, 'p1'), 1);
});

// ---- conferir ----
confere('conferir: caminho feliz devolve anexos, versão, aberto atual e valor', () => {
  const p = sanearFechar(corpoBase({ arquivos: [arq(1, 'jpg'), arq(4, 'pdf')] }));
  const r = conferir(p, atualBase());
  assert.deepStrictEqual(r.anexos.map((a) => a.id), [arq(1, 'jpg'), arq(4, 'pdf')]);
  assert.strictEqual(r.versao, VER1);
  assert.strictEqual(r.abertoAtual, '');
  assert.strictEqual(r.valor, 18500);
});
confere('conferir: não tem efeito (chamar duas vezes dá o mesmo e não mexe no que recebeu)', () => {
  const p = sanearFechar(corpoBase());
  const a = atualBase();
  const antes = JSON.stringify([p, a]);
  const r1 = conferir(p, a), r2 = conferir(p, a);
  assert.deepStrictEqual(r1, r2);
  assert.strictEqual(JSON.stringify([p, a]), antes);
});
confere('conferir: arquivo que saiu do projeto 422 arquivo; cliente sem nome 422 cliente', () => {
  const sem = atualBase({ projeto: Object.assign(projetoBase(), { arquivos: [] }) });
  recusa(() => conferir(sanearFechar(corpoBase()), sem), 'arquivo', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), atualBase({ cliente: null })), 'cliente', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), atualBase({ cliente: { nome: '   ' } })), 'cliente', 422);
});
confere('conferir: último visto diferente (id ou estado) 409 mudou; igual passa', () => {
  const col = { [ID2]: { projetoId: 'p1', estado: 'aberto', n: 1 } };
  recusa(() => conferir(sanearFechar(corpoBase({ ultimoVisto: null })), atualBase({ col })), 'mudou', 409);
  recusa(() => conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado: 'aberto' } })), atualBase({ col })), 'mudou', 409);
  recusa(() => conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID2, estado: 'aprovado' } })), atualBase({ col })), 'mudou', 409);
  const r = conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID2, estado: 'aberto' } })), atualBase({ col }));
  assert.strictEqual(r.abertoAtual, ID2);
});
confere('conferir: o último é o de maior n sem cancelados; anulado mais novo conta e muda o visto', () => {
  const col = { [ID2]: { projetoId: 'p1', estado: 'aprovado', n: 1 }, [ID1]: { projetoId: 'p1', estado: 'cancelado', n: 2 } };
  const r = conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID2, estado: 'aprovado' } })), atualBase({ col }));
  assert.strictEqual(r.abertoAtual, '');
  const col2 = Object.assign({}, col, { [ID1]: { projetoId: 'p1', estado: 'anulado', n: 3 } });
  recusa(() => conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID2, estado: 'aprovado' } })), atualBase({ col: col2 })), 'mudou', 409);
  conferir(sanearFechar(corpoBase({ ultimoVisto: { id: ID1, estado: 'anulado' } })), atualBase({ col: col2 }));
});
confere('conferir: versão atual diferente da vista 409 mudou', () => {
  recusa(() => conferir(sanearFechar(corpoBase({ atualVista: VER2 })), atualBase()), 'mudou', 409);
  recusa(() => conferir(sanearFechar(corpoBase({ atualVista: '' })), atualBase()), 'mudou', 409);
});
confere('conferir: versões paralelas 409 paralelas, também sem desenho', () => {
  const ax = axBase(); ax.versoes.push({ id: VER2, idGravacao: 'g2', sha256: SHA, paralela: true });
  recusa(() => conferir(sanearFechar(corpoBase()), atualBase({ axiordos: ax })), 'paralelas', 409);
  recusa(() => conferir(sanearFechar(corpoBase({ versao: '', semDesenho: true, atualVista: VER1 })), atualBase({ axiordos: ax })), 'paralelas', 409);
});
confere('conferir: sem desenho com desenho guardado 409 tem_desenho; sem desenho e sem nada guardado passa', () => {
  recusa(() => conferir(sanearFechar(corpoBase({ versao: '', semDesenho: true })), atualBase()), 'tem_desenho', 409);
  const r = conferir(sanearFechar(corpoBase({ versao: '', semDesenho: true, atualVista: '' })), atualBase({ axiordos: null }));
  assert.strictEqual(r.versao, '');
});
confere('conferir: versão que não está mais guardada 409 versao', () => {
  recusa(() => conferir(sanearFechar(corpoBase({ versao: VER2 })), atualBase()), 'versao', 409);
});
confere('conferir: valor — zero, negativo, texto, mais de 2 casas dão 422; sem mostrar não olha o valor', () => {
  const com = (v) => atualBase({ projeto: Object.assign(projetoBase(), { valor: v }) });
  recusa(() => conferir(sanearFechar(corpoBase()), com(0)), 'valor', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), com(-5)), 'valor', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), com('18500')), 'valor', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), com(1.005)), 'valor', 422);
  recusa(() => conferir(sanearFechar(corpoBase()), atualBase({ projeto: Object.assign(projetoBase(), { valor: undefined }) })), 'valor', 422);
  const r = conferir(sanearFechar(corpoBase({ mostraValor: false, valorVisto: 1 })), com(0));
  assert.strictEqual(r.valor, null);
});
confere('conferir: valor mudou 409 valor_mudou com o valor de agora em extra; decimal certo passa', () => {
  const e = recusa(() => conferir(sanearFechar(corpoBase({ valorVisto: 18499 })), atualBase()), 'valor_mudou', 409);
  assert.strictEqual(e.extra.valor, 18500);
  recusa(() => conferir(sanearFechar(corpoBase({ valorVisto: null })), atualBase()), 'valor_mudou', 409);
  const com = atualBase({ projeto: Object.assign(projetoBase(), { valor: 1234.5 }) });
  assert.strictEqual(conferir(sanearFechar(corpoBase({ valorVisto: 1234.5 })), com).valor, 1234.5);
  recusa(() => conferir(sanearFechar(corpoBase({ valorVisto: 1234.51 })), com), 'valor_mudou', 409);
});

// ---- segurar e soltar ----
confere('segurar e soltar: duas pessoas seguram a mesma versão; soltar tira só a sua; lista vazia some; não mexe no recebido', () => {
  const ax = { atual: VER1, versoes: [{ id: VER1, idGravacao: 'g1', sha256: SHA }, { id: VER2, idGravacao: 'g2', sha256: SHA, paralela: true }], v: 7 };
  const antes = JSON.stringify(ax);
  const s1 = segurar(ax, VER1, ID1);
  assert.ok(!('v' in s1), 'segurar devolve o documento sem o campo v');
  assert.deepStrictEqual(s1.versoes[0].seguradaPor, [ID1]);
  assert.ok(!('seguradaPor' in s1.versoes[1]));
  const s2 = segurar(s1, VER1, ID2);
  assert.deepStrictEqual(s2.versoes[0].seguradaPor, [ID1, ID2]);
  assert.deepStrictEqual(segurar(s2, VER1, ID1).versoes[0].seguradaPor, [ID1, ID2], 'não repete');
  const s3 = soltar(s2, ID1);
  assert.deepStrictEqual(s3.versoes[0].seguradaPor, [ID2]);
  assert.strictEqual(s3.versoes[1].paralela, true);
  assert.strictEqual(s3.versoes[1].idGravacao, 'g2');
  const s4 = soltar(s3, ID2);
  assert.ok(!('seguradaPor' in s4.versoes[0]), 'lista vazia: o campo some');
  assert.strictEqual(soltar(s4, ID2), null, 'não estava em versão nenhuma');
  assert.strictEqual(soltar(null, ID1), null);
  assert.strictEqual(segurar(null, VER1, ID1), null);
  assert.strictEqual(JSON.stringify(ax), antes);
});

// ---- mensagem para o cliente (texto exato) ----
confere('mensagem: 1 imagem sem valor, texto exato', () => {
  assert.strictEqual(msg(), ['Olá, Ana! Segue o projeto *Cozinha* para sua aprovação (pedido nº 1, de 23/12/2026).', 'É 1 imagem.', LINHA_FINAL(1)].join('\n'));
});
confere('mensagem: 3 imagens e 1 PDF com R$ 18.500,00, texto exato', () => {
  const t = msg({ n: 3, arquivos: [{ tipo: 'jpg' }, { tipo: 'jpeg' }, { tipo: 'webp' }, { tipo: 'pdf' }], valor: 18500 });
  assert.strictEqual(t, ['Olá, Ana! Segue o projeto *Cozinha* para sua aprovação (pedido nº 3, de 23/12/2026).', 'São 4 arquivos: 3 imagens e 1 PDF.', 'Valor: R$ 18.500,00.', LINHA_FINAL(3)].join('\n'));
});
confere('mensagem: 2 PDFs com observação, texto exato', () => {
  const t = msg({ n: 2, arquivos: [{ tipo: 'pdf' }, { tipo: 'pdf' }], observacao: 'Confira a medida da pia.' });
  assert.strictEqual(t, ['Olá, Ana! Segue o projeto *Cozinha* para sua aprovação (pedido nº 2, de 23/12/2026).', 'São 2 PDFs.', 'Confira a medida da pia.', LINHA_FINAL(2)].join('\n'));
});
confere('mensagem: nome com acento e com *, _, ~ e crase; texto exato', () => {
  const t = msg({ n: 2, cliente: 'João Érico', projeto: 'Sala *Gourmet* de `Vidro`_~', arquivos: [{ tipo: 'jpg' }] });
  assert.strictEqual(t, ['Olá, João! Segue o projeto *Sala Gourmet de Vidro* para sua aprovação (pedido nº 2, de 23/12/2026).', 'É 1 imagem.', LINHA_FINAL(2)].join('\n'));
});
confere('mensagem: valor 1234.5 vira R$ 1.234,50; nome vazio vira "do seu móvel", sem asterisco', () => {
  const t = msg({ projeto: '', arquivos: [{ tipo: 'pdf' }], valor: 1234.5 });
  assert.strictEqual(t, ['Olá, Ana! Segue o projeto do seu móvel para sua aprovação (pedido nº 1, de 23/12/2026).', 'É 1 PDF.', 'Valor: R$ 1.234,50.', LINHA_FINAL(1)].join('\n'));
});
confere('mensagem: plural e singular das contagens mistas', () => {
  assert.ok(msg({ arquivos: [{ tipo: 'jpg' }, { tipo: 'jpg' }] }).includes('\nSão 2 imagens.\n'));
  assert.ok(msg({ arquivos: [{ tipo: 'pdf' }] }).includes('\nÉ 1 PDF.\n'));
  assert.ok(msg({ arquivos: [{ tipo: 'jpg' }, { tipo: 'pdf' }] }).includes('\nSão 2 arquivos: 1 imagem e 1 PDF.\n'));
  assert.ok(msg({ arquivos: [{ tipo: 'jpg' }, { tipo: 'pdf' }, { tipo: 'pdf' }] }).includes('\nSão 3 arquivos: 1 imagem e 2 PDFs.\n'));
});

// ---- montar ----
confere('montar: documento e ops (pedido novo e projeto do Axiordos com a versão segurada)', () => {
  const { doc, ops } = montarBase(sanearFechar(corpoBase()), atualBase());
  assert.strictEqual(ops.length, 2);
  assert.deepStrictEqual(ops[0], { op: 'set', coll: 'aceitesCliente', id: ID1, data: doc });
  assert.deepStrictEqual(ops[1], { op: 'set', coll: 'axiordosProjetos', id: 'p1', data: ops[1].data });
  assert.deepStrictEqual(ops[1].data.versoes[0].seguradaPor, [ID1]);
  assert.strictEqual(doc.n, 1);
  assert.strictEqual(doc.estado, 'aberto');
  assert.strictEqual(doc.criadoPor, 'Ana');
  assert.strictEqual(doc.criadoEm, AGORA);
  assert.strictEqual(doc.valor, 18500);
  assert.deepStrictEqual(doc.desenho, { versao: VER1, idGravacao: 'g1', gravadoEm: AGORA, enviadoEm: AGORA, sha256: SHA });
  assert.deepStrictEqual(doc.arquivos, [{ id: arq(1, 'jpg'), nome: 'Planta.jpg', tipo: 'jpg', tamanho: 1000, sha256: SHA }]);
  assert.deepStrictEqual(doc.pessoas, [{ nome: 'Ana Souza', vinculo: 'cliente', telefone: '5541998765432' }]);
  assert.strictEqual(doc.texto, msg({ arquivos: [{ tipo: 'jpg' }], valor: 18500, projeto: 'Cozinha' }));
  assert.deepStrictEqual(Object.keys(doc).sort(), ['anulado', 'arquivos', 'cancelado', 'criadoEm', 'criadoPor', 'desenho', 'envios', 'estado', 'n', 'observacao', 'pessoas', 'previsto', 'projetoId', 'resposta', 'respostasAnuladas', 'substituidoPor', 'texto', 'valor'].sort());
});
confere('montar: campos forjados (n, criadoPor, valor, texto, estado) não chegam ao documento', () => {
  const p = sanearFechar(corpoBase({ n: 99, criadoPor: 'Hacker', valor: 1, texto: 'x', estado: 'aprovado' }));
  const { doc } = montarBase(p, atualBase());
  assert.strictEqual(doc.n, 1);
  assert.strictEqual(doc.criadoPor, 'Ana');
  assert.strictEqual(doc.valor, 18500);
  assert.notStrictEqual(doc.texto, 'x');
  assert.strictEqual(doc.estado, 'aberto');
});
confere('montar: com pedido aberto antigo, cancela o antigo e troca a versão segurada numa op só', () => {
  const col = { [ID2]: { projetoId: 'p1', estado: 'aberto', n: 1, criadoEm: AGORA } };
  const ax = axBase(); ax.versoes[0].seguradaPor = [ID2];
  const { doc, ops } = montarBase(sanearFechar(corpoBase({ ultimoVisto: { id: ID2, estado: 'aberto' } })), atualBase({ col, axiordos: ax }));
  assert.strictEqual(doc.n, 2);
  assert.strictEqual(ops.length, 3);
  assert.deepStrictEqual(ops[1], { op: 'update', coll: 'aceitesCliente', id: ID2, data: {
    estado: 'cancelado', cancelado: { em: AGORA, por: 'Ana', motivo: 'Substituído pelo pedido nº 2' }, substituidoPor: ID1,
  } });
  assert.deepStrictEqual(ops[2].data.versoes[0].seguradaPor, [ID1]);
  assert.deepStrictEqual(ax.versoes[0].seguradaPor, [ID2], 'não mexe no recebido');
});
confere('montar: sem desenho e sem projeto do Axiordos: uma op só, desenho nulo', () => {
  const p = sanearFechar(corpoBase({ versao: '', semDesenho: true, atualVista: '' }));
  const { doc, ops } = montarBase(p, atualBase({ axiordos: null }));
  assert.strictEqual(doc.desenho, null);
  assert.strictEqual(ops.length, 1);
});
confere('montar: falta hash ou tamanho dá Error comum (não ErroAceite)', () => {
  const p = sanearFechar(corpoBase());
  assert.throws(() => montarBase(p, atualBase(), { hashes: {} }), (e) => e instanceof Error && !(e instanceof ErroAceite));
  assert.throws(() => montarBase(p, atualBase(), { tamanhos: {} }), (e) => e instanceof Error && !(e instanceof ErroAceite));
});
confere('montar: nome do arquivo corta em 120 letras e, vazio, vira o id', () => {
  const comNome = (nome) => atualBase({ projeto: Object.assign(projetoBase(), { arquivos: [{ id: arq(1, 'jpg'), nome }] }) });
  const { doc } = montarBase(sanearFechar(corpoBase()), comNome(letrasDe(130, 'b')));
  assert.strictEqual(doc.arquivos[0].nome.length, 120);
  const { doc: d2 } = montarBase(sanearFechar(corpoBase()), comNome('   '));
  assert.strictEqual(d2.arquivos[0].nome, arq(1, 'jpg'));
});
confere('montar: telefones — cliente inválido vira vazio; pessoa válida normaliza; pessoa inválida 422 sem mostrar o número', () => {
  const cli = atualBase({ cliente: { nome: 'Ana Souza', telefone: '123' } });
  const pessoa = (tel) => corpoBase({ pessoas: [{ nome: 'Carlos', vinculo: 'conjuge', telefone: tel }] });
  const { doc } = montarBase(sanearFechar(pessoa('(41) 3333-4444')), cli);
  assert.strictEqual(doc.pessoas[0].telefone, '');
  assert.strictEqual(doc.pessoas[1].telefone, '554133334444');
  const e = recusa(() => montarBase(sanearFechar(pessoa('123')), atualBase()), 'telefone', 422);
  assert.ok(e.message.includes('Carlos'));
  assert.ok(!e.message.includes('123'));
  const { doc: semTel } = montarBase(sanearFechar(pessoa('')), atualBase());
  assert.strictEqual(semTel.pessoas[1].telefone, '');
});
confere('montar: não altera o pedido nem a conferência recebidos', () => {
  const p = sanearFechar(corpoBase({ pessoas: [{ nome: 'Carlos', vinculo: 'outro', telefone: '(41) 3333-4444' }] }));
  const a = atualBase();
  const antes = JSON.stringify([p, a, conferir(p, a)]);
  montarBase(p, a);
  assert.strictEqual(JSON.stringify([p, a, conferir(p, a)]), antes);
});

// ---- envio a uma pessoa ----
confere('sanearEnviado: pessoa é inteiro de 0 a 3, senão 400', () => {
  for (const i of [0, 1, 2, 3]) assert.strictEqual(sanearEnviado({ pessoa: i }).pessoa, i);
  recusa(() => sanearEnviado({ pessoa: 4 }), 'pedido', 400);
  recusa(() => sanearEnviado({ pessoa: -1 }), 'pedido', 400);
  recusa(() => sanearEnviado({ pessoa: '1' }), 'pedido', 400);
});
confere('enviado: só com pedido aberto (409); pessoa fora da lista 400', () => {
  recusa(() => enviado(docAberto({ estado: 'cancelado' }), { pessoa: 0 }, { agora: AGORA, por: 'Ana' }), 'estado', 409);
  recusa(() => enviado(docAberto(), { pessoa: 3 }, { agora: AGORA, por: 'Ana' }), 'pedido', 400);
});
confere('enviado: registra no fim com canal comum; 19 anteriores ficam 20; 20 anteriores e 1 novo: sai o mais antigo', () => {
  const r = enviado(docAberto(), { pessoa: 1 }, { agora: AGORA, por: 'Ana' });
  assert.deepStrictEqual(r.envios, [{ em: AGORA, por: 'Ana', canal: 'comum', numero: '', nome: 'Carlos' }]);
  const dezenove = Array.from({ length: 19 }, (_, i) => ({ em: 'x' + i }));
  const r19 = enviado(docAberto({ envios: dezenove }), { pessoa: 0 }, { agora: AGORA, por: 'Ana' });
  assert.strictEqual(r19.envios.length, 20);
  assert.strictEqual(r19.envios[0].em, 'x0');
  const vinte = Array.from({ length: 20 }, (_, i) => ({ em: 'x' + i }));
  const r20 = enviado(docAberto({ envios: vinte }), { pessoa: 0 }, { agora: AGORA, por: 'Ana' });
  assert.strictEqual(r20.envios.length, 20, 'o limite é 20 envios');
  assert.strictEqual(r20.envios[0].em, 'x1');
  assert.strictEqual(r20.envios[19].em, AGORA);
  assert.strictEqual(r20.envios[19].nome, 'Ana Souza');
});

// ---- resposta do cliente ----
confere('sanearResposta: campos e confirmações obrigatórias', () => {
  const s = sanearResposta(respBase());
  assert.strictEqual(s.tipo, 'aprovado');
  assert.strictEqual(s.pessoa, 0);
  assert.strictEqual(s.audio, false);
  recusa(() => sanearResposta(respBase({ tipo: 'talvez' })), 'pedido', 400);
  recusa(() => sanearResposta(respBase({ pessoa: 'x' })), 'pedido', 400);
  recusa(() => sanearResposta(respBase({ canal: 'sms' })), 'pedido', 400);
  recusa(() => sanearResposta(respBase({ depoisDoEnvio: false })), 'confirmacoes', 422);
  recusa(() => sanearResposta(respBase({ citaPedido: false })), 'confirmacoes', 422);
  recusa(() => sanearResposta(respBase({ respondeuEm: '' })), 'quando', 422);
  recusa(() => sanearResposta(respBase({ respondeuEm: 'não é data' })), 'quando', 422);
  recusa(() => sanearResposta(respBase({ textoCliente: letrasDe(1001, 'a') })), 'texto', 422);
  assert.strictEqual(sanearResposta(respBase({ textoCliente: letrasDe(1000, 'a') })).textoCliente.length, 1000);
  recusa(() => sanearResposta(respBase({ comprovante: 'x.pdf' })), 'pedido', 400);
  recusa(() => sanearResposta(respBase({ semComprovante: letrasDe(201, 'a') })), 'sem_comprovante', 422);
});
confere('sanearResposta: outra pessoa exige quem (422) e vínculo de quatro (400)', () => {
  recusa(() => sanearResposta(respBase({ pessoa: 'outra', quem: '', vinculo: 'outro' })), 'quem', 422);
  recusa(() => sanearResposta(respBase({ pessoa: 'outra', quem: letrasDe(81, 'a'), vinculo: 'outro' })), 'quem', 422);
  recusa(() => sanearResposta(respBase({ pessoa: 'outra', quem: 'Vó', vinculo: 'filho' })), 'pedido', 400);
  assert.strictEqual(sanearResposta(respBase({ pessoa: 'outra', quem: 'Vó', vinculo: 'cliente' })).vinculo, 'cliente');
});
confere('sanearResposta: texto vazio com whatsapp, e-mail ou áudio dá 422 com a mensagem certa', () => {
  const e1 = recusa(() => sanearResposta(respBase({ textoCliente: '' })), 'texto', 422);
  assert.strictEqual(e1.message, 'Escreva o que o cliente respondeu.');
  recusa(() => sanearResposta(respBase({ canal: 'email', textoCliente: '' })), 'texto', 422);
  const e2 = recusa(() => sanearResposta(respBase({ canal: 'telefone', audio: true, textoCliente: '' })), 'texto', 422);
  assert.strictEqual(e2.message, 'Escreva o que o cliente disse no áudio.');
  sanearResposta(respBase({ canal: 'telefone', textoCliente: '' }));
});
confere('sanearResposta: whatsapp sem foto e sem motivo dá 422 com a mensagem certa; espaço sozinho não vale', () => {
  const e1 = recusa(() => sanearResposta(respBase({ semComprovante: '' })), 'sem_comprovante', 422);
  assert.strictEqual(e1.message, 'Anexe a foto da conversa ou escreva por que não tem.');
  recusa(() => sanearResposta(respBase({ semComprovante: '   \t  ' })), 'sem_comprovante', 422);
  recusa(() => sanearResposta(respBase({ semComprovante: '\u0007\u0007' })), 'sem_comprovante', 422);
  recusa(() => sanearResposta(respBase({ semComprovante: undefined, comprovante: undefined })), 'sem_comprovante', 422);
});
confere('sanearResposta: whatsapp com foto, ou com motivo, passa; o motivo sai limpo', () => {
  assert.strictEqual(sanearResposta(respBase({ comprovante: arq(9, 'pdf'), semComprovante: '' })).comprovante, arq(9, 'pdf'));
  assert.strictEqual(sanearResposta(respBase({ semComprovante: ' Só\tpelo  zap ' })).semComprovante, 'Só pelo zap');
});
confere('sanearResposta: outros canais não exigem foto nem motivo', () => {
  sanearResposta(respBase({ canal: 'pessoalmente', semComprovante: '', textoCliente: '' }));
  sanearResposta(respBase({ canal: 'telefone', semComprovante: '  ', textoCliente: 'Falei por telefone.' }));
  sanearResposta(respBase({ canal: 'email', semComprovante: '', textoCliente: 'Respondeu por e-mail.' }));
  sanearResposta(respBase({ canal: 'outro', semComprovante: '', textoCliente: 'Outro canal.' }));
});
confere('responder: registra com a pessoa da lista, data e autor; não altera o recebido', () => {
  const dados = sanearResposta(respBase());
  const doc = docAberto();
  const antes = JSON.stringify([doc, dados]);
  const r = responder(doc, dados, opsResp());
  assert.strictEqual(r.estado, 'aprovado');
  assert.strictEqual(r.resposta.tipo, 'aprovado');
  assert.strictEqual(r.resposta.quem, 'Ana Souza');
  assert.strictEqual(r.resposta.vinculo, 'cliente');
  assert.strictEqual(r.resposta.foraDaLista, false);
  assert.strictEqual(r.resposta.numero, '5541998765432');
  assert.strictEqual(r.resposta.canal, 'whatsapp');
  assert.strictEqual(r.resposta.respondeuEm, '2026-12-23T11:50:00.000Z');
  assert.strictEqual(r.resposta.registradoEm, AGORA);
  assert.strictEqual(r.resposta.registradoPor, 'Ana');
  assert.strictEqual(r.resposta.transcrito, false);
  assert.strictEqual(r.resposta.comprovante, null);
  assert.strictEqual(r.resposta.semComprovante, 'Cliente só respondeu pelo WhatsApp');
  assert.strictEqual(JSON.stringify([doc, dados]), antes);
});
confere('responder: mudança, de outra pessoa com telefone normalizado', () => {
  const dados = sanearResposta(respBase({ tipo: 'mudanca', pessoa: 'outra', quem: 'Vó Maria', vinculo: 'outro', telefone: '(41) 3333-4444', canal: 'telefone', textoCliente: '' }));
  const r = responder(docAberto(), dados, opsResp());
  assert.strictEqual(r.estado, 'mudanca');
  assert.strictEqual(r.resposta.quem, 'Vó Maria');
  assert.strictEqual(r.resposta.foraDaLista, true);
  assert.strictEqual(r.resposta.numero, '554133334444');
  const semTel = responder(docAberto(), sanearResposta(respBase({ pessoa: 'outra', quem: 'Vó', vinculo: 'outro', canal: 'telefone', textoCliente: 'ok' })), opsResp());
  assert.strictEqual(semTel.resposta.numero, '');
  recusa(() => responder(docAberto(), sanearResposta(respBase({ pessoa: 'outra', quem: 'Vó', vinculo: 'outro', telefone: '123', canal: 'telefone', textoCliente: 'ok' })), opsResp()), 'telefone', 422);
});
confere('responder: áudio marca transcrito; comprovante confere o id e o sha256', () => {
  const r = responder(docAberto(), sanearResposta(respBase({ audio: true, textoCliente: 'Ok, pode fazer.' })), opsResp());
  assert.strictEqual(r.resposta.transcrito, true);
  const dados = sanearResposta(respBase({ comprovante: arq(9, 'pdf') }));
  const c = responder(docAberto(), dados, opsResp({ comprovante: { id: arq(9, 'pdf'), sha256: SHA } }));
  assert.deepStrictEqual(c.resposta.comprovante, { id: arq(9, 'pdf'), sha256: SHA });
  assert.strictEqual(c.resposta.semComprovante, '');
  const sem = responder(docAberto(), sanearResposta(respBase({ semComprovante: 'Cliente só respondeu pelo WhatsApp' })), opsResp());
  assert.strictEqual(sem.resposta.semComprovante, 'Cliente só respondeu pelo WhatsApp');
});
confere('responder: data no limite de 10 minutos passa; um segundo além, no futuro ou antes do pedido, dá 422 quando', () => {
  const mais = (ms) => new Date(Date.parse(AGORA) + ms).toISOString();
  const menos = (ms) => new Date(Date.parse(AGORA) - ms).toISOString();
  const r = (quando) => responder(docAberto(), sanearResposta(respBase({ respondeuEm: quando })), opsResp());
  r(mais(10 * MIN));
  let e = recusa(() => r(mais(10 * MIN + 1000)), 'quando', 422);
  assert.strictEqual(e.message, 'A resposta está com data no futuro.');
  r(menos(10 * MIN));
  e = recusa(() => r(menos(10 * MIN + 1000)), 'quando', 422);
  assert.strictEqual(e.message, 'A resposta é de antes deste pedido ser fechado. Confira a data ou o pedido.');
});
confere('responder: pedido que não está aberto dá 409 com a mensagem de cada estado', () => {
  const dados = sanearResposta(respBase());
  let e = recusa(() => responder(docAberto({ estado: 'cancelado', n: 2 }), dados, opsResp()), 'estado', 409);
  assert.strictEqual(e.message, 'O pedido nº 2 foi cancelado. Se o cliente quer esse conjunto, feche um pedido novo com os mesmos arquivos.');
  e = recusa(() => responder(docAberto({ estado: 'aprovado', n: 2 }), dados, opsResp()), 'estado', 409);
  assert.strictEqual(e.message, 'O pedido nº 2 já tem resposta registrada.');
  e = recusa(() => responder(docAberto({ estado: 'mudanca', n: 2 }), dados, opsResp()), 'estado', 409);
  assert.strictEqual(e.message, 'O pedido nº 2 já tem resposta registrada.');
  e = recusa(() => responder(docAberto({ estado: 'anulado', n: 2 }), dados, opsResp({ ultimoEstado: 'aberto' })), 'estado', 409);
  assert.strictEqual(e.message, 'A resposta do pedido nº 2 foi anulada e já existe um pedido mais novo. Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.');
});

// ---- cancelar, anular, motivo ----
confere('sanearMotivo: 1 a 200 letras, senão 422 motivo', () => {
  assert.strictEqual(sanearMotivo({ motivo: '  Cliente desistiu ' }), 'Cliente desistiu');
  recusa(() => sanearMotivo({ motivo: '   ' }), 'motivo', 422);
  recusa(() => sanearMotivo({ motivo: letrasDe(201, 'a') }), 'motivo', 422);
  assert.strictEqual(sanearMotivo({ motivo: letrasDe(200, 'a') }).length, 200);
});
confere('cancelar: só aberto; anular: só aprovado ou mudança', () => {
  const c = cancelar(docAberto(), 'Errado', { agora: AGORA, por: 'Ana' });
  assert.deepStrictEqual(c, { estado: 'cancelado', cancelado: { em: AGORA, por: 'Ana', motivo: 'Errado' } });
  recusa(() => cancelar(docAberto({ estado: 'aprovado' }), 'x', { agora: AGORA, por: 'Ana' }), 'estado', 409);
  recusa(() => anular(docAberto(), 'x', { agora: AGORA, por: 'Ana' }), 'estado', 409);
  const a = anular(docAberto({ estado: 'mudanca', resposta: { tipo: 'mudanca' } }), 'Resposta errada', { agora: AGORA, por: 'Ana' });
  assert.deepStrictEqual(a, { estado: 'anulado', anulado: { em: AGORA, por: 'Ana', motivo: 'Resposta errada' } });
});
confere('prendeDesenho: aberto e aprovado prendem; mudança, cancelado e anulado não', () => {
  assert.strictEqual(prendeDesenho('aberto'), true);
  assert.strictEqual(prendeDesenho('aprovado'), true);
  assert.strictEqual(prendeDesenho('mudanca'), false);
  assert.strictEqual(prendeDesenho('cancelado'), false);
  assert.strictEqual(prendeDesenho('anulado'), false);
});
confere('pedidoComArquivo e ehComprovante: menor n, como anexo ou comprovante', () => {
  const col = {
    x: { projetoId: 'p1', n: 2, arquivos: [{ id: arq(1, 'jpg') }], estado: 'aprovado', resposta: { comprovante: { id: arq(9, 'pdf') } } },
    y: { projetoId: 'p1', n: 1, arquivos: [{ id: arq(1, 'jpg') }], estado: 'cancelado' },
  };
  assert.deepStrictEqual(pedidoComArquivo(col, arq(1, 'jpg')), { id: 'y', n: 1, como: 'arquivo' });
  assert.deepStrictEqual(pedidoComArquivo(col, arq(9, 'pdf')), { id: 'x', n: 2, como: 'comprovante' });
  assert.strictEqual(pedidoComArquivo(col, arq(5, 'jpg')), null);
  assert.strictEqual(ehComprovante(col, arq(9, 'pdf')), true);
  assert.strictEqual(ehComprovante(col, arq(1, 'jpg')), false);
});

// ---- limites de contagem do módulo ----
confere('constantes: 10 arquivos, 4 pessoas, 20 envios, e o formato dos ids', () => {
  assert.strictEqual(A.MAX_ARQUIVOS, 10);
  assert.strictEqual(A.MAX_PESSOAS, 4);
  assert.strictEqual(A.MAX_ENVIOS, 20);
  assert.ok(A.ID_ACEITE.test(ID1));
  assert.ok(A.ID_ARQUIVO.test(arq(1, 'webp')));
  assert.ok(!A.ID_ARQUIVO.test(arq(1, 'gif')));
});

confere('limparTexto: a tabulação vira espaço; o resto de controle sai', () => {
  assert.strictEqual(limparTexto('a\tb\u0007c'), 'a bc');
  assert.strictEqual(limparTexto('x\ty\r\nz'), 'x y\nz');
});
confere('respondeuEm: sem o fuso, 422 quando; com o fuso, aceita', () => {
  recusa(() => sanearResposta(respBase({ respondeuEm: '2026-12-23T11:50:00' })), 'quando', 422);
  recusa(() => sanearResposta(respBase({ respondeuEm: '2026-12-23 11:50' })), 'quando', 422);
  assert.strictEqual(sanearResposta(respBase({ respondeuEm: '2026-12-23T11:50:00-03:00' })).respondeuEm, '2026-12-23T11:50:00-03:00');
  assert.strictEqual(sanearResposta(respBase({ respondeuEm: '2026-12-23T11:50:00Z' })).respondeuEm, '2026-12-23T11:50:00Z');
});
// ---- correção depois da anulação, respostas anuladas, comprovantes e nome do projeto na mensagem ----
confere('ehUltimo: o de maior n do projeto que não está cancelado (anulado conta); id fora da coleção dá false', () => {
  const col = { a: { projetoId: 'p1', n: 1 }, b: { projetoId: 'p1', n: 2, estado: 'anulado' }, c: { projetoId: 'p2', n: 1 } };
  assert.strictEqual(A.ehUltimo(col, 'b'), true);
  assert.strictEqual(A.ehUltimo(col, 'a'), false);
  assert.strictEqual(A.ehUltimo(col, 'c'), true);
  assert.strictEqual(A.ehUltimo(col, 'x'), false);
});
const RESP_ERRADA = { tipo: 'mudanca', registradoEm: AGORA, registradoPor: 'Ana', quem: 'Ana Souza', vinculo: 'cliente', foraDaLista: false,
  canal: 'whatsapp', numero: '5541998765432', respondeuEm: '2026-12-23T11:00:00.000Z', textoCliente: 'Pediu mudança', transcrito: false, comprovante: null, semComprovante: 'Conversa só por texto' };
const ANULACAO = { em: AGORA, por: 'Ana', motivo: 'Clique errado' };
const anuladoDoc = (extra) => docAberto(Object.assign({ estado: 'anulado', n: 1, resposta: RESP_ERRADA, anulado: ANULACAO }, extra || {}));
confere('responder: anulado que é o último aceita a resposta certa; a errada vai ao histórico; anulado volta a null', () => {
  const doc = anuladoDoc();
  const antes = JSON.stringify(doc);
  const r = responder(doc, sanearResposta(respBase()), opsResp({ ultimo: true }));
  assert.strictEqual(r.estado, 'aprovado');
  assert.strictEqual(r.resposta.tipo, 'aprovado');
  assert.strictEqual(r.anulado, null);
  assert.deepStrictEqual(r.respostasAnuladas, [{ resposta: RESP_ERRADA, anulado: ANULACAO }]);
  assert.strictEqual(JSON.stringify(doc), antes, 'não altera o documento recebido');
});
confere('responder: anulado com histórico: as anteriores ficam na frente, e a entrada antiga não muda', () => {
  const antiga = { resposta: { tipo: 'mudanca' }, anulado: { em: '2026-12-22T10:00:00.000Z', por: 'Ana', motivo: 'Antiga' } };
  const doc = anuladoDoc({ respostasAnuladas: [antiga] });
  const r = responder(doc, sanearResposta(respBase()), opsResp({ ultimo: true }));
  assert.strictEqual(r.respostasAnuladas.length, 2);
  assert.deepStrictEqual(r.respostasAnuladas[0], antiga);
  assert.deepStrictEqual(r.respostasAnuladas[1], { resposta: RESP_ERRADA, anulado: ANULACAO });
  assert.strictEqual(doc.respostasAnuladas.length, 1, 'o documento recebido não muda');
});
confere('responder: anulado sem ser o último, com o último aberto: 409 com a mensagem de pedido aberto (ultimo ausente ou false)', () => {
  const e = recusa(() => responder(anuladoDoc(), sanearResposta(respBase()), opsResp({ ultimoEstado: 'aberto' })), 'estado', 409);
  assert.strictEqual(e.message, 'A resposta do pedido nº 1 foi anulada e já existe um pedido mais novo. Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.');
  const f = recusa(() => responder(anuladoDoc(), sanearResposta(respBase()), opsResp({ ultimo: false, ultimoEstado: 'aberto' })), 'estado', 409);
  assert.strictEqual(f.message, e.message);
});
confere('responder: anulado sem ser o último, com o último já respondido ou anulado: 409 com a mensagem de fechar pedido novo', () => {
  for (const estado of ['aprovado', 'mudanca', 'anulado']) {
    const e = recusa(() => responder(anuladoDoc(), sanearResposta(respBase()), opsResp({ ultimoEstado: estado })), 'estado', 409);
    assert.strictEqual(e.message, 'A resposta do pedido nº 1 foi anulada e já existe um pedido mais novo. Feche um pedido novo para registrar outra resposta.', estado);
  }
  recusa(() => responder(anuladoDoc(), sanearResposta(respBase()), opsResp({ ultimo: false })), 'estado', 409);
});
confere('responder: a correção pode ser mudança de outra pessoa; aberto não ganha campos de anulado', () => {
  const r = responder(anuladoDoc(), sanearResposta(respBase({ tipo: 'mudanca', pessoa: 'outra', quem: 'Vó Maria', vinculo: 'outro', canal: 'telefone', textoCliente: '' })), opsResp({ ultimo: true }));
  assert.strictEqual(r.estado, 'mudanca');
  assert.strictEqual(r.resposta.quem, 'Vó Maria');
  assert.strictEqual(r.anulado, null);
  const a = responder(docAberto(), sanearResposta(respBase()), opsResp());
  assert.ok(!('anulado' in a) && !('respostasAnuladas' in a));
});
confere('cancelar e enviado continuam só de aberto (anulado recusa)', () => {
  recusa(() => cancelar(anuladoDoc(), 'x', { agora: AGORA, por: 'Ana' }), 'estado', 409);
  recusa(() => enviado(anuladoDoc(), { pessoa: 0 }, { agora: AGORA, por: 'Ana' }), 'estado', 409);
});
confere('comprovantesDe: o da resposta e os das anuladas, sem repetir; sem resposta, lista vazia; pedidoComArquivo e ehComprovante leem a lista', () => {
  const com = (id) => ({ id, sha256: SHA });
  const d = { n: 3, projetoId: 'p1', estado: 'aberto', resposta: { comprovante: com(arq(9, 'pdf')) }, respostasAnuladas: [
    { resposta: { comprovante: com(arq(8, 'png')) }, anulado: ANULACAO },
    { resposta: { comprovante: com(arq(9, 'pdf')) }, anulado: ANULACAO },
    { resposta: { comprovante: null }, anulado: ANULACAO },
  ] };
  assert.deepStrictEqual(A.comprovantesDe(d), [arq(9, 'pdf'), arq(8, 'png')]);
  assert.deepStrictEqual(A.comprovantesDe(docAberto()), []);
  assert.deepStrictEqual(A.comprovantesDe(null), []);
  const col = { x: d };
  assert.deepStrictEqual(A.pedidoComArquivo(col, arq(8, 'png')), { id: 'x', n: 3, como: 'comprovante' });
  assert.strictEqual(A.ehComprovante(col, arq(8, 'png')), true);
  assert.strictEqual(A.ehComprovante(col, arq(7, 'png')), false);
});
confere('ultimo: o de maior n que não está cancelado; projeto sem pedido dá null; anulado conta', () => {
  const col = { a: { projetoId: 'p1', n: 1, estado: 'aprovado' }, b: { projetoId: 'p1', n: 2, estado: 'cancelado' }, c: { projetoId: 'p2', n: 1, estado: 'aberto' } };
  assert.deepStrictEqual(A.ultimo(col, 'p1'), { id: 'a', doc: col.a });
  assert.strictEqual(A.ultimo(col, 'p9'), null);
  assert.strictEqual(A.ultimo({}, 'p1'), null);
  const so = { a: { projetoId: 'p1', n: 1, estado: 'cancelado' } };
  assert.strictEqual(A.ultimo(so, 'p1'), null);
  const anulado = { a: { projetoId: 'p1', n: 1, estado: 'aprovado' }, b: { projetoId: 'p1', n: 2, estado: 'anulado' } };
  assert.strictEqual(A.ultimo(anulado, 'p1').id, 'b');
});
confere('ehUltimo: cancelado mais novo não tira o último; anulado mais novo tira', () => {
  const col = { a: { projetoId: 'p1', n: 1, estado: 'anulado' }, b: { projetoId: 'p1', n: 2, estado: 'cancelado' } };
  assert.strictEqual(A.ehUltimo(col, 'a'), true);
  col.c = { projetoId: 'p1', n: 3, estado: 'anulado' };
  assert.strictEqual(A.ehUltimo(col, 'a'), false);
  assert.strictEqual(A.ehUltimo(col, 'c'), true);
  assert.strictEqual(A.ehUltimo(col, 'b'), false);
});
confere('usadoEmPedido: o comprovante do próprio pedido anulado é aceito de novo; anexo do próprio pedido, comprovante de outro e anexo de outro contam', () => {
  const com = (id) => ({ id, sha256: SHA });
  const anulado = { projetoId: 'p1', n: 1, estado: 'anulado', arquivos: [{ id: arq(1, 'jpg') }], resposta: { comprovante: com(arq(8, 'png')) },
    respostasAnuladas: [{ resposta: { comprovante: com(arq(9, 'pdf')) }, anulado: ANULACAO }] };
  const outro = { projetoId: 'p1', n: 2, estado: 'aberto', arquivos: [], resposta: null, respostasAnuladas: [] };
  const col = { [ID1]: anulado, [ID2]: outro };
  assert.strictEqual(A.usadoEmPedido(col, arq(9, 'pdf'), ID1), false, 'comprovante antigo do próprio anulado');
  assert.strictEqual(A.usadoEmPedido(col, arq(8, 'png'), ID1), false, 'comprovante atual do próprio anulado');
  assert.strictEqual(A.usadoEmPedido(col, arq(1, 'jpg'), ID1), true, 'anexo do próprio pedido');
  assert.strictEqual(A.usadoEmPedido(col, arq(5, 'jpg'), ID1), false, 'arquivo sem uso');
  const comOutro = Object.assign({}, col, { [ID2]: Object.assign({}, outro, { resposta: { comprovante: com(arq(9, 'pdf')) } }) });
  assert.strictEqual(A.usadoEmPedido(comOutro, arq(9, 'pdf'), ID1), true, 'comprovante de outro pedido');
  const anexoOutro = Object.assign({}, col, { [ID2]: Object.assign({}, outro, { arquivos: [{ id: arq(7, 'jpg') }] }) });
  assert.strictEqual(A.usadoEmPedido(anexoOutro, arq(7, 'jpg'), ID1), true, 'anexo de outro pedido');
  const naoAnulado = Object.assign({}, col, { [ID1]: Object.assign({}, anulado, { estado: 'aprovado' }) });
  assert.strictEqual(A.usadoEmPedido(naoAnulado, arq(9, 'pdf'), ID1), true, 'pedido que não está anulado não ganha a exceção');
});
confere('mensagem: _ e * e ~ e crase no nome do projeto viram espaço, sem colar as palavras', () => {
  assert.ok(msg({ projeto: 'Cozinha_Apto_302' }).includes('Segue o projeto *Cozinha Apto 302* para sua aprovação'));
  assert.ok(msg({ projeto: 'A~B`C*D' }).includes('Segue o projeto *A B C D* para sua aprovação'));
});

console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Aprovação do cliente (regras) OK');
process.exit(falhas ? 1 : 0);
