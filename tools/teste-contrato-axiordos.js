// Contrato com o CAD Axiordos Arq: o orcamento.csv que ele gera (formato OpenCutList, arquivo de ouro em
// tools/fixtures/axiordos-orcamento.csv, copiado byte a byte de moveis-cad/crates/fabricacao/tests/dados/orcamento.csv)
// tem de ser lido por lerOpenCutList (web/partes/custo-contas.js) do jeito que o CAD pretende: medidas de corte,
// espessura, material, fita por comprimento/largura, ferragem e ambiente. Roda fora do navegador. Uso: node tools/teste-contrato-axiordos.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = require('../servidor/tela').ler(path.join(__dirname, '..', 'web', 'index.html'));
const i = html.indexOf('/*@@CUSTO-INICIO@@'), j = html.indexOf('/*@@CUSTO-FIM@@*/');
if (i < 0 || j < i) { console.error('FALHOU: marcadores do custo não achados em web/index.html'); process.exit(1); }
const a = html.indexOf('async function textoDoArquivo'), b = html.indexOf('\n}\n', a);
if (a < 0 || b < a) { console.error('FALHOU: textoDoArquivo não achada em web/index.html'); process.exit(1); }

function carregar(materiais, precif) {
  const ctx = {
    S: { materiais: materiais || [], precif: precif || null },
    UNIDADES: { chapa: 'chapa', m2: 'm²', m: 'metro', un: 'unidade' },
    todayISO: () => '2026-12-23',
    normaliza: (t) => String(t == null ? '' : t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(),
    areaChapa: (m) => (Number(m && m.comprimentoChapa) || 2750) * (Number(m && m.larguraChapa) || 1850) / 1e6,
    TextDecoder,
  };
  ctx.matById = (id) => ctx.S.materiais.find((m) => m.id === id);
  vm.createContext(ctx);
  vm.runInContext(html.slice(i, j), ctx);
  vm.runInContext(html.slice(a, b + 2), ctx); // textoDoArquivo, a mesma que o app usa para ler o arquivo escolhido
  return ctx;
}

let falhas = 0, passou = 0;
const ok = (n, fn) => { try { fn(); passou++; console.log('PASSOU ' + n); } catch (e) { falhas++; console.log('FALHOU ' + n + ' → ' + e.message); } };
const arred = (v, d) => Math.round(v * Math.pow(10, d)) / Math.pow(10, d);
const m3 = (v) => arred(v, 3);

(async () => {
  const caminho = path.join(__dirname, 'fixtures', 'axiordos-orcamento.csv');
  const bytes = fs.readFileSync(caminho);
  const c = carregar();
  // o app lê o arquivo pelo File.arrayBuffer(): simulamos com o mesmo formato
  const texto = await c.textoDoArquivo({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) });
  const r = c.lerOpenCutList(texto);
  const G = (nome) => r.grupos.find((g) => g.nome === nome);

  ok('arquivo: UTF-8 com BOM, separador ";" e fim de linha CRLF, como o CAD escreve', () => {
    assert.deepStrictEqual([...bytes.slice(0, 3)], [0xEF, 0xBB, 0xBF], 'sem BOM UTF-8');
    assert.ok(/\r\n/.test(bytes.toString('utf8')), 'sem CRLF');
    assert.strictEqual(String(texto).charCodeAt(0) === 0xFEFF, false, 'a leitura do app deveria tirar o BOM');
    assert.strictEqual(texto.split(/\r?\n/)[0].split(';')[1], 'Nome');
    assert.ok(texto.indexOf('Dobradiça caneco 35') >= 0, 'acentos quebrados na decodificação');
  });

  ok('linhas: 14 linhas lidas (9 de peça + 5 de ferragem), sem erro de cabeçalho', () => {
    assert.strictEqual(r.linhas, 14);
  });

  ok('número: o grupo de peças iguais traz todos os números separados por espaço (A-01-04 A-01-05) e o app não usa a coluna Número', () => {
    assert.ok(texto.indexOf('\nA-01-04 A-01-05;Prateleira;2;') >= 0, 'a linha da Prateleira deveria listar os dois números');
    assert.ok(texto.indexOf('\nA-01-05;') < 0, 'o A-01-05 não tem linha própria: está no grupo');
    assert.strictEqual(G('MDF Branco 18').pecas, 6, 'a quantidade não depende da coluna Número');
  });

  ok('grupos de material por espessura: MDF Branco 18, MDF Branco 15 e MDF Carvalho 18 como chapa; sem grupos de sobra', () => {
    const chapas = r.grupos.filter((g) => g.tipo === 'chapa').map((g) => g.desc).sort();
    assert.deepStrictEqual(Array.from(chapas), ['MDF Branco 15 · 15 mm', 'MDF Branco 18 · 18 mm', 'MDF Carvalho 18 · 18 mm']);
    assert.deepStrictEqual(Array.from(r.grupos.filter((g) => g.tipo === 'fita').map((g) => g.nome).sort()), ['Fita Branca 045', 'Fita Branca 1', 'Fita Carvalho 1']);
    assert.deepStrictEqual(Array.from(r.grupos.filter((g) => g.tipo === 'ferragem').map((g) => g.nome).sort()), ['Corrediça telescópica 350', 'Corrediça telescópica 450', 'Dobradiça caneco 35', 'Minifix', 'Puxador barra']);
    assert.strictEqual(r.grupos.length, 11);
  });

  ok('espessura lida da coluna Espessura (18, 15, 18)', () => {
    assert.deepStrictEqual([G('MDF Branco 18').esp, G('MDF Branco 15').esp, G('MDF Carvalho 18').esp], [18, 15, 18]);
  });

  ok('quantidades: Prateleira conta 2; MDF Branco 18 = 1+1+1+2+1 = 6 peças; Fundo 1; Carvalho = 3', () => {
    assert.strictEqual(G('MDF Branco 18').pecas, 6);
    assert.strictEqual(G('MDF Branco 15').pecas, 1);
    assert.strictEqual(G('MDF Carvalho 18').pecas, 3);
  });

  ok('medidas de CORTE (não as finais): Porta 598 x 398 e Base 563 x 559 entram na área; a fita de 0,45 mm não é descontada', () => {
    // MDF Carvalho 18: Porta 598x398 + Tampo 898x448 + Frente 880x200 (finais seriam 600x400, 900x450, 880x200)
    const carv = 0.598 * 0.398 + 0.898 * 0.448 + 0.88 * 0.2;
    assert.strictEqual(m3(G('MDF Carvalho 18').area), m3(carv));
    assert.notStrictEqual(m3(G('MDF Carvalho 18').area), m3(0.6 * 0.4 + 0.9 * 0.45 + 0.88 * 0.2), 'usou as medidas finais');
    // MDF Branco 18: laterais 720x559 (2), Base 563x559, Prateleira 564x539 (2), Lateral 400x299
    const bran = 2 * 0.72 * 0.559 + 0.563 * 0.559 + 2 * 0.564 * 0.539 + 0.4 * 0.299;
    assert.strictEqual(m3(G('MDF Branco 18').area), m3(bran));
    assert.notStrictEqual(m3(G('MDF Branco 18').area), m3(2 * 0.72 * 0.56 + 0.564 * 0.56 + 2 * 0.564 * 0.54 + 0.4 * 0.3), 'usou as medidas finais');
    assert.strictEqual(m3(G('MDF Branco 15').area), m3(0.7 * 0.54));
    // metros lineares de chapa = comprimento de corte × quantidade
    assert.strictEqual(arred(G('MDF Carvalho 18').metros, 3), arred(0.598 + 0.898 + 0.88, 3));
  });

  ok('fita por peça, conta à mão: Porta 598x398 com 4 lados = 2×0,598 + 2×0,398; Tampo 898x448 = 2×0,898 + 2×0,448', () => {
    const porta = 2 * 0.598 + 2 * 0.398; // 1,992 m
    const tampo = 2 * 0.898 + 2 * 0.448; // 2,692 m
    assert.strictEqual(arred(porta, 3), 1.992);
    assert.strictEqual(arred(tampo, 3), 2.692);
    // as duas são as únicas peças com Fita Carvalho 1
    assert.strictEqual(arred(G('Fita Carvalho 1').metros, 3), arred(porta + tampo, 3)); // 4,684 m
    assert.strictEqual(arred(G('Fita Carvalho 1').metros, 3), 4.684);
  });

  ok('fita: ymin/ymax somam pelo COMPRIMENTO de corte e xmin/xmax pela LARGURA (Base 563x559: ymax FB1 + xmin FB1 + xmax FB 0,45)', () => {
    // Fita Branca 1: Lateral esq 0,72 + Lateral dir 0,72 + Base (ymin 0,563 + xmin 0,559) + Prateleira 2×0,564 + Lateral 0,4 (ymin) = 4,09 m
    const fb1 = 0.72 + 0.72 + (0.563 + 0.559) + 2 * 0.564 + 0.4;
    assert.strictEqual(arred(G('Fita Branca 1').metros, 3), arred(fb1, 3));
    assert.strictEqual(arred(fb1, 3), 4.09);
    // Fita Branca 045: Base xmax 0,559 (largura) + Frente 880x200 nos 4 lados 2×0,88 + 2×0,2 = 2,16 → 2,719 m
    const fb045 = 0.559 + (2 * 0.88 + 2 * 0.2);
    assert.strictEqual(arred(G('Fita Branca 045').metros, 3), arred(fb045, 3));
    assert.strictEqual(arred(fb045, 3), 2.719);
  });

  ok('fita: peça sem fita (Fundo) e colunas vazias não criam fita; "Fita Branca 1" e "Fita Branca 045" ficam separadas', () => {
    assert.strictEqual(r.grupos.filter((g) => g.tipo === 'fita').length, 3);
    assert.ok(G('Fita Branca 1') && G('Fita Branca 045'));
  });

  ok('ferragem: Dobradiça caneco 35, Minifix e Puxador barra reconhecidas como ferragem, com quantidades 2, 4 e 1 (sem área nem metros)', () => {
    const f = ['Dobradiça caneco 35', 'Minifix', 'Puxador barra'].map(G);
    assert.ok(f.every((g) => g && g.tipo === 'ferragem'), 'tipo diferente de ferragem');
    assert.deepStrictEqual(f.map((g) => g.pecas), [2, 4, 1]);
    assert.ok(f.every((g) => g.area === 0 && g.metros === 0), 'ferragem não deve ter área/metros');
    assert.ok(f.every((g) => g.desc === g.nome), 'ferragem não leva espessura no nome');
  });

  ok('ferragem em par: duas corrediças de comprimentos nominais diferentes são dois itens, em PARES (unidade de compra): 350 = 1 par, 450 = 2 pares, no Quarto', () => {
    const c = ['Corrediça telescópica 350', 'Corrediça telescópica 450'].map(G);
    assert.ok(c.every((g) => g && g.tipo === 'ferragem' && g.area === 0 && g.metros === 0), 'corrediça deveria ser ferragem sem área/metros');
    // o CAD já converte as aplicadas (2 por par) em pares: 2 aplicadas = 1 par; 4 aplicadas = 2 pares
    assert.deepStrictEqual(c.map((g) => g.pecas), [1, 2]);
    assert.ok(c.every((g) => g.desc === g.nome), 'ferragem não leva espessura no nome');
    c.forEach((g) => assert.deepStrictEqual(Object.keys(g.amb), ['Quarto']));
    assert.deepStrictEqual(c.map((g) => g.amb.Quarto.pecas), [1, 2]);
    // no arquivo, a quantidade da linha é a de pares, não a de peças físicas
    assert.ok(texto.indexOf('\n;Corrediça telescópica 350;1;') >= 0 && texto.indexOf('\n;Corrediça telescópica 450;2;') >= 0);
  });

  ok('ambiente (coluna Etiquetas): só Cozinha e Quarto; Móvel (Balcão, Aéreo, Cômoda) não vira ambiente', () => {
    const nomes = new Set();
    r.grupos.forEach((g) => g.amb && Object.keys(g.amb).forEach((n) => nomes.add(n)));
    assert.deepStrictEqual([...nomes].sort(), ['Cozinha', 'Quarto']);
  });

  ok('rateio por ambiente nos materiais: área, peças e metros de fita em Cozinha e Quarto', () => {
    const carv = G('MDF Carvalho 18').amb;
    assert.deepStrictEqual(Object.keys(carv).sort(), ['Cozinha', 'Quarto']);
    assert.strictEqual(m3(carv.Cozinha.area), m3(0.598 * 0.398));
    assert.strictEqual(m3(carv.Quarto.area), m3(0.898 * 0.448 + 0.88 * 0.2));
    assert.deepStrictEqual([carv.Cozinha.pecas, carv.Quarto.pecas], [1, 2]);
    assert.deepStrictEqual(Object.keys(G('MDF Branco 18').amb), ['Cozinha']);
    assert.deepStrictEqual(Object.keys(G('MDF Branco 15').amb), ['Cozinha']);
    // fita: Carvalho 1 = Porta (Cozinha) 1,992 + Tampo (Quarto) 2,692; Branca 045 = Base (Cozinha) 0,559 + Frente (Quarto) 2,16
    assert.deepStrictEqual([G('Fita Carvalho 1').amb.Cozinha.metros, G('Fita Carvalho 1').amb.Quarto.metros].map((x) => arred(x, 3)), [1.992, 2.692]);
    assert.deepStrictEqual([G('Fita Branca 045').amb.Cozinha.metros, G('Fita Branca 045').amb.Quarto.metros].map((x) => arred(x, 3)), [0.559, 2.16]);
    assert.deepStrictEqual(Object.keys(G('Fita Branca 1').amb), ['Cozinha']);
  });

  ok('rateio por ambiente nas ferragens: Dobradiça 2 e Minifix 4 na Cozinha; Puxador 1 e corrediças (1 + 2 pares) no Quarto', () => {
    assert.deepStrictEqual(Object.keys(G('Dobradiça caneco 35').amb), ['Cozinha']);
    assert.strictEqual(G('Dobradiça caneco 35').amb.Cozinha.pecas, 2);
    assert.strictEqual(G('Minifix').amb.Cozinha.pecas, 4);
    assert.deepStrictEqual(Object.keys(G('Puxador barra').amb), ['Quarto']);
    assert.strictEqual(G('Puxador barra').amb.Quarto.pecas, 1);
  });

  ok('custo por ambiente de ponta a ponta: sem "Geral", soma dos ambientes = custo total; ferragens caem nos ambientes certos', () => {
    const mats = [
      { id: 'a', nome: 'MDF Branco 18', unidade: 'm2', preco: 100 }, { id: 'b', nome: 'MDF Branco 15', unidade: 'm2', preco: 80 },
      { id: 'c', nome: 'MDF Carvalho 18', unidade: 'm2', preco: 150 }, { id: 'd', nome: 'Fita Branca 1', unidade: 'm', preco: 2 },
      { id: 'e', nome: 'Fita Branca 045', unidade: 'm', preco: 2 }, { id: 'f', nome: 'Fita Carvalho 1', unidade: 'm', preco: 3 },
      { id: 'g', nome: 'Dobradiça caneco 35', unidade: 'un', preco: 12 }, { id: 'h', nome: 'Minifix', unidade: 'un', preco: 1.5 },
      { id: 'i', nome: 'Puxador barra', unidade: 'un', preco: 20 },
      { id: 'j', nome: 'Corrediça telescópica 350', unidade: 'un', preco: 30 }, { id: 'k', nome: 'Corrediça telescópica 450', unidade: 'un', preco: 40 },
    ];
    const k2 = carregar(mats, null);
    const lido = k2.lerOpenCutList(texto);
    const mk = (g) => ({ desc: g.desc, origem: 'ocl', tipo: g.tipo, materialId: (mats.find((m) => m.nome === g.nome) || {}).id || null, base: { area: g.area, metros: g.metros, pecas: g.pecas, amb: JSON.parse(JSON.stringify(g.amb)) } });
    const k = { perda: 0, folga: 0, itens: lido.grupos.map(mk) };
    k2.custoCalc(k);
    assert.ok(k.itens.every((it) => it.materialId), 'algum item sem material cadastrado');
    const L = k2.custoPorAmbiente(k);
    assert.deepStrictEqual(Array.from(L, (x) => x.nome), ['Cozinha', 'Quarto']);
    assert.strictEqual(Math.round(L.reduce((t, x) => t + x.custo, 0) * 100), Math.round(k.total * 100));
    // só ferragens: Cozinha = 2×12 + 4×1,5 = 30; Quarto = 1×20 + 1 par×30 + 2 pares×40 = 130
    const kf = { perda: 0, folga: 0, itens: lido.grupos.filter((g) => g.tipo === 'ferragem').map(mk) };
    k2.custoCalc(kf);
    assert.deepStrictEqual(Array.from(k2.custoPorAmbiente(kf), (x) => [x.nome, x.custo]), [['Cozinha', 30], ['Quarto', 130]]);
  });

  ok('borda inclinada (canto diagonal): a fita e o comprimento das colunas novas somam à fita daquele nome, metros × quantidade; linha com só a fita não soma', () => {
    // Base B 322 × 900 com a hipotenusa de 322·√2 = 455,4 mm, em 2 peças: 2 × 0,4554 m = 0,9108 m de fita. Tampo B (1 peça) tem a fita mas não o comprimento: não soma.
    const cab = texto.split(/\r?\n/)[0];
    assert.strictEqual(cab.split(';').length, 20, 'o cabeçalho do orçamento tem 20 colunas');
    const linha = (campos) => { const v = Array(20).fill(''); Object.entries(campos).forEach(([i, x]) => { v[Number(i)] = x; }); return v.join(';'); };
    const csv = '\ufeff' + [
      cab,
      linha({ 0: 'A-00-10', 1: 'Base B', 2: '2', 3: '322', 4: '900', 5: '18', 6: '322', 7: '900', 8: 'MDF Carvalho 18', 9: 'Chapa', 10: 'Cozinha', 16: 'Balcão', 18: 'Fita branca 22 × 1', 19: '455,4' }),
      linha({ 0: 'A-00-11', 1: 'Tampo B', 2: '1', 3: '322', 4: '900', 5: '18', 6: '322', 7: '900', 8: 'MDF Carvalho 18', 9: 'Chapa', 10: 'Quarto', 16: 'Cômoda', 18: 'Fita branca 22 × 1' }),
    ].join('\r\n') + '\r\n';
    const r2 = c.lerOpenCutList(csv);
    const fita = r2.grupos.find((g) => g.nome === 'Fita branca 22 × 1');
    assert.ok(fita && fita.tipo === 'fita', 'a fita inclinada devia virar um grupo de fita');
    assert.strictEqual(arred(fita.metros, 4), arred(2 * 0.4554, 4), 'metros da fita');
    assert.strictEqual(arred(fita.amb.Cozinha.metros, 4), 0.9108, 'o rateio por ambiente leva a Cozinha');
    assert.strictEqual(fita.amb.Quarto, undefined, 'o Tampo B não tem comprimento: não entra no Quarto');
    // o detector de bordas não pega as colunas novas como borda de comprimento ou largura
    assert.strictEqual(r2.grupos.filter((g) => g.tipo === 'fita').length, 1);
  });

  console.log(falhas ? falhas + ' falha(s) de ' + (falhas + passou) + '.' : 'Contrato Axiordos: tudo certo (' + passou + ' testes).');
  process.exit(falhas ? 1 : 0);
})();
