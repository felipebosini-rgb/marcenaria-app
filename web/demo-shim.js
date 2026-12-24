/*
 * Demonstração do Klistocch: substitui o shim.js por dados fictícios guardados na memória do navegador.
 * Nada vai para servidor nenhum. Gerado por tools/demo.js.
 *   #campo  → mostra como o app do marceneiro (só Campo e Agenda)
 */
(function () {
  'use strict';
  var CAMPO = location.hash === '#campo';
  window.KL_CAMPO = CAMPO;
  window.confirm = function () { return true; }; // na demonstração, confirmações seguem direto
  var COLS = ['clientes', 'projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'compromissos', 'axiordosProjetos', 'custosPrevistos', 'medicoes', 'aceitesCliente'];
  var CHAVE = 'kl_demo_v9'; // v9: medição com versão (v), a porta da Cozinha com conflito de altura, Despensa excluída e as rotas de conferir, desfazer e apagar (M5 R2)

  // ---------- datas relativas a hoje (a agenda sempre mostra a semana atual) ----------
  function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dia(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return iso(d); }
  function util(n) { var d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); var w = d.getDay(); if (w === 6) d.setDate(d.getDate() + 2); if (w === 0) d.setDate(d.getDate() + 1); return iso(d); }

  // ---------- fotos de exemplo desenhadas na hora ----------
  var fotosEx = {};
  function desenha(id, tipo) {
    try {
      var c = document.createElement('canvas'); c.width = 640; c.height = 480;
      var g = c.getContext('2d');
      var parede = g.createLinearGradient(0, 0, 0, 480); parede.addColorStop(0, '#efe8dc'); parede.addColorStop(1, '#d9cfbf');
      g.fillStyle = parede; g.fillRect(0, 0, 640, 480);
      g.fillStyle = '#b9a48a'; g.fillRect(0, 400, 640, 80); // piso
      function madeira(x, y, w, h, base) {
        g.fillStyle = base; g.fillRect(x, y, w, h);
        g.strokeStyle = 'rgba(80,50,20,.18)'; g.lineWidth = 1;
        for (var i = 0; i < h; i += 7) { g.beginPath(); g.moveTo(x, y + i); g.bezierCurveTo(x + w * .3, y + i + 3, x + w * .6, y + i - 3, x + w, y + i + 1); g.stroke(); }
      }
      if (tipo === 'tv') {
        madeira(90, 70, 460, 300, '#9a6b43');
        g.fillStyle = '#1d1f22'; g.fillRect(170, 120, 300, 170);
        g.fillStyle = '#f4f1ea'; g.fillRect(110, 330, 420, 60);
        g.fillStyle = '#d8d2c6'; g.fillRect(250, 345, 140, 30);
      } else if (tipo === 'quarto') {
        g.fillStyle = '#f7f5f0'; g.fillRect(60, 60, 520, 340);
        for (var k = 0; k < 4; k++) { g.strokeStyle = '#cfc8bb'; g.lineWidth = 3; g.strokeRect(60 + k * 130, 60, 130, 340); g.fillStyle = '#a58a6c'; g.fillRect(60 + k * 130 + 112, 210, 6, 50); }
      } else {
        madeira(60, 60, 520, 120, '#c9a97f');
        g.fillStyle = '#f2efe9'; g.fillRect(60, 240, 520, 160);
        g.fillStyle = '#5b5f63'; g.fillRect(60, 232, 520, 10);
        for (var j = 0; j < 4; j++) { g.strokeStyle = '#d7d1c6'; g.lineWidth = 2; g.strokeRect(60 + j * 130, 245, 130, 150); }
      }
      g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, 446, 640, 34);
      g.fillStyle = '#fff'; g.font = '600 16px system-ui,sans-serif'; g.fillText('Foto de exemplo · demonstração', 16, 469);
      fotosEx[id] = c.toDataURL('image/jpeg', .82);
    } catch (e) { fotosEx[id] = ''; }
  }

  // ---------- dados fictícios ----------
  // medição de exemplo: a Cozinha e a Sala do projeto em produção (p1). A Cozinha tem as quatro paredes, as diagonais, uma
  // altura, uma janela, uma porta, dois pontos e uma viga (M4b, ponto 20). A Sala tem um erro de trecho (1740 no lugar de
  // 1470) para o aviso aparecer. Nunca no p4, que o teste do M3 exige sem cômodo.
  function medicoesEx() {
    var D = new Date(Date.now() - 3 * 3600000).toISOString(), E = new Date(Date.parse(D) + 3600000).toISOString();
    return {
      cozinhamed: { v: 1, projetoId: 'p1', nome: 'Cozinha', ordem: 1, paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'falta', piso: 'acabado' }, estado: 'nao_conferida',
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2610 },
        i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
        i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
        i_altura01: { t: 'altura', comp: 2598 },
        i_vaojan01: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1470, altura: 1100, peitoril: 1000 },
        i_vaopor01: { t: 'vao', tipo: 'porta', parede: 'B', dist: 300, largura: 800, resto: 1510, altura: 2100, rev: 2,
          origem: { altura: { rev: 2, aparelho: 'demoaparelho0001', em: E, por: 'João', medidoEm: E } },
          antes: [{ campo: 'altura', valor: 2050, rev: 2, em: D, por: 'Maria', medidoEm: D }] },
        i_pontom01: { t: 'ponto', tipo: 'tomada', parede: 'C', dist: 1200, altura: 300 },
        i_pontag01: { t: 'ponto', tipo: 'agua_fria', parede: 'D', dist: 500, altura: 600 },
        i_viga0001: { t: 'obstaculo', desc: 'Viga', parede: 'C', dist: 200, largura: 300, alturaPiso: 2250, altura: 340, sai: 150 },
        i_foto0001: { t: 'foto', foto: 'ex-cozinha', legenda: 'Vista geral' }, i_foto0002: { t: 'foto', foto: 'ex-cozinha', legenda: 'Parede A', parede: 'A' } },
      salamedid2: { v: 1, projetoId: 'p1', nome: 'Sala', ordem: 2, paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'falta', piso: 'falta' }, estado: 'nao_conferida',
        i_parede_a: { t: 'parede', rot: 'A', comp: 3520 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2600 },
        i_parede_c: { t: 'parede', rot: 'C', comp: 3520 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 },
        i_vaojan01: { t: 'vao', tipo: 'janela', parede: 'A', dist: 850, largura: 1200, resto: 1740, altura: 1100, peitoril: 1000 } },
      despensad3: { v: 1, projetoId: 'p1', nome: 'Despensa', ordem: 3, paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'falta', piso: 'falta' }, estado: 'nao_conferida',
        excluido: true, excluidoPor: 'Maria', excluidoEm: D, chegouDepois: false,
        i_parede_a: { t: 'parede', rot: 'A', comp: 1800 }, i_parede_b: { t: 'parede', rot: 'B', comp: 2600 },
        i_parede_c: { t: 'parede', rot: 'C', comp: 1800 }, i_parede_d: { t: 'parede', rot: 'D', comp: 2600 } }
    };
  }
  function semente() {
    var cli = {
      c1: { tipoPessoa: 'PF', cpfCnpj: '52998224725', nome: 'Mariana Kowalski', telefone: '(41) 99812-4471', email: 'mariana.k@exemplo.com', cep: '80240210', endereco: 'Rua Carlos de Carvalho, 1180, ap. 902', bairro: 'Batel', cidade: 'Curitiba', uf: 'PR', indicacao: true, indicadoPor: 'Arq. Paula Zanin', criadoEm: dia(-60) },
      c2: { tipoPessoa: 'PF', cpfCnpj: '11144477735', nome: 'Rafael e Bianca Moretti', telefone: '(41) 98455-1032', email: 'moretti.casa@exemplo.com', cep: '81200100', endereco: 'Rua Prof. Pedro Viriato Parigot de Souza, 3500, casa 14', bairro: 'Mossunguê', cidade: 'Curitiba', uf: 'PR', criadoEm: dia(-45) },
      c3: { tipoPessoa: 'PJ', cpfCnpj: '11222333000181', nome: 'Construtora Vale do Barigui Ltda', telefone: '(41) 3022-8800', email: 'compras@valebarigui.exemplo.com', cep: '80730000', endereco: 'Av. Cândido Hartmann, 570, sala 41', bairro: 'Bigorrilho', cidade: 'Curitiba', uf: 'PR', criadoEm: dia(-12) },
      c4: { tipoPessoa: 'PF', cpfCnpj: '', nome: 'Helena Vasconcelos', telefone: '(41) 99107-6620', cidade: 'Curitiba', uf: 'PR', obs: 'Falta o CPF para emitir boleto.', criadoEm: dia(-5) },
      c5: { tipoPessoa: 'PF', cpfCnpj: '12345678909', nome: 'Thiago Nakamura', telefone: '(41) 98872-3354', cep: '82590300', endereco: 'Rua Mateus Leme, 4120', bairro: 'São Lourenço', cidade: 'Curitiba', uf: 'PR', criadoEm: dia(-90) },
      c6: { tipoPessoa: 'PF', cpfCnpj: '39053344705', nome: 'Irene Ferraz', telefone: '(41) 99641-0098', cep: '80050350', endereco: 'Rua Amintas de Barros, 240, ap. 51', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR', criadoEm: dia(-400) }
    };
    var linha = '74891.12114 00102.810004 70531.501045 9 ' + '0000' + '665000';
    var proj = {
      p1: { clienteId: 'c1', nome: 'Cozinha planejada', material: 'MDF Amadeirado', valor: 28500, status: 'producao', fechouEm: dia(-20), criadoEm: dia(-34), garantiaMeses: 12, fotos: [],
        inicioProducao: util(-6), fimProducao: util(8), instalacaoEm: util(11), instalacaoHora: '08:00', instalacaoDias: 2, previsao: util(14), obs: 'Puxadores cava. Bancada em quartzo fornecida pelo cliente.',
        parcelas: [{ tipo: 'Entrada', valor: 8550, vence: dia(-20), pagoEm: dia(-20) },
          { tipo: 'Parcela 1/3', valor: 6650, vence: dia(10), pagoEm: null, cobranca: { ref: 'KL3f9a21c0', id: '262810005', status: 'aberta', url: '', linha: linha, emitidaEm: dia(-2) } },
          { tipo: 'Parcela 2/3', valor: 6650, vence: dia(40), pagoEm: null },
          { tipo: 'Parcela 3/3', valor: 6650, vence: dia(70), pagoEm: null }] },
      p2: { clienteId: 'c2', nome: 'Dormitório casal e closet', material: 'MDF Branco TX', valor: 19800, status: 'instalacao', fechouEm: dia(-38), criadoEm: dia(-44), garantiaMeses: 12, fotos: ['ex-quarto'],
        inicioProducao: util(-30), fimProducao: util(-3), instalacaoEm: dia(0), instalacaoHora: '08:30', instalacaoDias: 2, previsao: dia(1),
        parcelas: [{ tipo: 'Entrada', valor: 5940, vence: dia(-38), pagoEm: dia(-38) },
          { tipo: 'Parcela 1/2', valor: 6930, vence: dia(-8), pagoEm: dia(-7) },
          { tipo: 'Parcela 2/2', valor: 6930, vence: dia(22), pagoEm: null }] },
      p3: { clienteId: 'c5', nome: 'Home office', material: 'MDF Laqueado', valor: 7400, status: 'producao', fechouEm: dia(-55), criadoEm: dia(-60), garantiaMeses: 12, fotos: [],
        inicioProducao: util(2), fimProducao: util(9), previsao: util(16),
        parcelas: [{ tipo: 'Entrada', valor: 2220, vence: dia(-55), pagoEm: dia(-55) },
          { tipo: 'Parcela 1/2', valor: 2590, vence: dia(-25), pagoEm: null, cobranca: { ref: 'KL77b0e412', id: '262810002', status: 'vencida', url: '', linha: '74891.12114 00102.810002 70531.501045 1 00000259000', emitidaEm: dia(-32) } },
          { tipo: 'Parcela 2/2', valor: 2590, vence: dia(5), pagoEm: null }] },
      p4: { clienteId: 'c3', nome: 'Recepção e copa do escritório', material: 'MDF Amadeirado', valor: 46000, status: 'orcamento', criadoEm: dia(-6), garantiaMeses: 12, fotos: [], obs: 'Enviar 2 opções de padrão de madeira.' },
      p5: { clienteId: 'c4', nome: 'Banheiro da suíte', material: 'MDF Branco TX', valor: 5900, status: 'orcamento', criadoEm: dia(-3), garantiaMeses: 12, fotos: [] },
      p6: { clienteId: 'c6', nome: 'Painel de TV e rack', material: 'Madeira maciça (Freijó)', valor: 12300, status: 'finalizado', fechouEm: dia(-120), entregueEm: dia(-75), criadoEm: dia(-130), garantiaMeses: 12, fotos: ['ex-tv'],
        parcelas: [{ tipo: 'Entrada', valor: 6150, vence: dia(-120), pagoEm: dia(-120) }, { tipo: 'Parcela única', valor: 6150, vence: dia(-75), pagoEm: dia(-74) }] },
      p7: { clienteId: 'c6', nome: 'Lavanderia', material: 'MDP', valor: 4800, status: 'finalizado', fechouEm: dia(-370), entregueEm: dia(-340), criadoEm: dia(-380), garantiaMeses: 12, fotos: ['ex-cozinha'] },
      p8: { clienteId: 'c2', nome: 'Área gourmet', material: 'Compensado naval', valor: 15600, status: 'producao', fechouEm: dia(-9), criadoEm: dia(-15), garantiaMeses: 12, fotos: [],
        inicioProducao: util(9), fimProducao: util(20), previsao: util(28),
        parcelas: [{ tipo: 'Entrada', valor: 4680, vence: dia(-9), pagoEm: dia(-9) }, { tipo: 'Parcela 1/2', valor: 5460, vence: dia(21), pagoEm: null }, { tipo: 'Parcela 2/2', valor: 5460, vence: dia(51), pagoEm: null }] }
    };
    var oc = {
      o1: { clienteId: 'c6', projetoId: 'p6', data: dia(-10), causa: 'apurar', descricao: 'Porta basculante do rack não fica aberta. Pistão pode estar fraco.', status: 'aberta', visitas: [], criadoEm: dia(-10) },
      o2: { clienteId: 'c6', projetoId: 'p7', data: dia(-200), causa: 'mau_uso', descricao: 'Prateleira empenada por umidade (vazamento da máquina).', status: 'resolvida', visitas: [{ data: dia(-195), feito: 'Troca da prateleira, cobrado à parte.' }], criadoEm: dia(-200) }
    };
    maisDados(cli, proj, oc);
    var compras = comprasEx(proj);
    var comp = {
      k1: { titulo: 'Medição no apartamento', data: dia(1), hora: '09:00', horaFim: '10:00', clienteId: 'c2', obs: 'Levar trena a laser e fotos do projeto.', criadoEm: dia(-2) },
      k2: { titulo: 'Visita ao fornecedor de ferragens', data: dia(3), hora: '14:30', criadoEm: dia(-1) },
      k3: { titulo: 'Fábrica fechada (manutenção da seccionadora)', data: dia(8), dias: 2, criadoEm: dia(-3) }
    };
    return { materiais: compras.materiais, notas: compras.notas, clientes: cli, projetos: proj, ocorrencias: oc, notasFiscais: notasFiscaisEx(), contasPagar: contasEx(compras.notas), compromissos: comp, aceitesCliente: aceitesEx(proj), medicoes: medicoesEx(),
      config: { geral: { mod: { fiscal: true }, wa: { empresa: 'Klistocch Móveis Planejados', ddi: '55' } } } };
  }

  // ---------- NF-e emitida e contas a pagar de exemplo ----------
  function chaveFalsa(numero) { return '4126101122233300018155001' + String(numero).padStart(9, '0') + '1' + String(10000000 + numero * 7).slice(-8) + String(numero % 10); }
  function notasFiscaisEx() {
    var ch = chaveFalsa(41), n = {};
    n[ch] = { id: ch, projetoId: 'p8', clienteId: 'c2', numero: 41, serie: 1, ambiente: 1, status: 'autorizada', cStat: '100', xMotivo: 'Autorizado o uso da NF-e', protocolo: '141260000123456',
      emitidaEm: dia(-9) + 'T10:12:00-03:00', valor: 15600, destinatario: 'Cliente', itens: [{ descricao: 'Área gourmet - Compensado naval', ncm: '94036000', cfop: '5101', csosn: '102', valor: 15600 }], parcelas: [], meioPagamento: '15', xmlArquivo: ch + '.xml', eventos: [] };
    return n;
  }
  function contasEx(notas) {
    var c = {}, i = 0;
    Object.keys(notas).forEach(function (ch) {
      var nt = notas[ch]; if (nt.resumo || !(nt.valor > 0)) return;
      c['nf' + ch + '-1'] = { descricao: 'NF ' + nt.numero + ' · ' + nt.emitente.nome, fornecedor: nt.emitente.nome, valor: Math.round(nt.valor * 100) / 100, vence: dia(-[20, 6, -4, -15, -25][i % 5]), pagoEm: i % 5 < 1 ? dia(-21) : null, origem: 'nota', notaChave: ch, categoria: 'material', criadoEm: nt.emissao };
      i++;
    });
    c.k1 = { descricao: 'Aluguel do galpão', fornecedor: 'Imobiliária Exemplo', valor: 4200, vence: dia(3), pagoEm: null, origem: 'manual', categoria: 'fixa', recorrente: { cada: 'mes' }, criadoEm: dia(-60) };
    c.k2 = { descricao: 'Energia elétrica', fornecedor: 'Copel', valor: 690.4, vence: dia(9), pagoEm: null, origem: 'manual', categoria: 'fixa', criadoEm: dia(-5) };
    c.k3 = { descricao: 'DAS do Simples', fornecedor: 'Receita Federal', valor: 2310.75, vence: dia(-9), pagoEm: dia(-10), origem: 'manual', categoria: 'imposto', criadoEm: dia(-12) };
    c.k4 = { descricao: 'Contador', fornecedor: 'Escritório Contábil', valor: 650, vence: dia(16), pagoEm: null, origem: 'manual', categoria: 'fixa', recorrente: { cada: 'mes' }, criadoEm: dia(-40) };
    return c;
  }

  // ---------- matérias-primas, notas de compra, custo e arquivos de exemplo ----------
  function comprasEx(proj) {
    var forn = { mad: ['76543210000155', 'Madeireira Barigui Ltda'], fer: ['99888777000166', 'Ferragens Paraná Ltda'], cha: ['55444333000122', 'Chapas Curitiba S.A.'] };
    function hist(precos, f) { return precos.map(function (p, i) { return { data: dia(-132 + i * 40), preco: p, notaId: 'ex', item: 1, fornecedor: forn[f][1] }; }); }
    var mats = {
      mb18: { nome: 'MDF Branco TX 18mm', unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, nomesSketchup: ['MDF Branco TX'], fornecedor: forn.cha[1], historico: hist([289, 295, 302, 318], 'cha') },
      ma18: { nome: 'MDF Amadeirado Freijó 18mm', unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, nomesSketchup: ['MDF Amadeirado'], fornecedor: forn.cha[1], historico: hist([398, 405, 411, 432], 'cha') },
      mb6: { nome: 'MDF Branco 6mm (fundo)', unidade: 'chapa', comprimentoChapa: 2750, larguraChapa: 1850, nomesSketchup: ['MDF Branco 6mm'], fornecedor: forn.mad[1], historico: hist([118, 121, 124, 124], 'mad') },
      fb22: { nome: 'Fita de borda branca 22mm', unidade: 'm', nomesSketchup: ['Fita Branca 22'], fornecedor: forn.mad[1], historico: hist([0.78, 0.8, 0.8, 0.84], 'mad') },
      fa22: { nome: 'Fita de borda Freijó 22mm', unidade: 'm', nomesSketchup: ['Fita Amadeirada'], fornecedor: forn.mad[1], historico: hist([1.1, 1.12, 1.18, 1.22], 'mad') },
      dob: { nome: 'Dobradiça curva 35mm com amortecedor', unidade: 'un', nomesSketchup: ['Dobradiça 35mm'], fornecedor: forn.fer[1], historico: hist([8.1, 8.1, 8.4, 8.9], 'fer') },
      cor: { nome: 'Corrediça telescópica 45cm (par)', unidade: 'par', nomesSketchup: ['Corrediça 45'], fornecedor: forn.fer[1], historico: hist([31, 32.5, 32.5, 34.9], 'fer') },
      pux: { nome: 'Puxador perfil alumínio (barra 3m)', unidade: 'un', fornecedor: forn.fer[1], historico: hist([62, 64, 64, 69.9], 'fer') }
    };
    Object.keys(mats).forEach(function (k) { var m = mats[k], u = m.historico[m.historico.length - 1]; m.preco = u.preco; m.precoEm = u.data; m.precoOrigem = 'nota'; m.criadoEm = dia(-160); });
    function chave(n) { return '4126' + String(10 + n).padStart(2, '0') + forn.cha[0] + '55001' + String(100000000 + n * 7919).slice(-9) + '1' + String(10000000 + n).slice(-8); }
    var notas = {};
    function nota(n, f, d, itens, extra) {
      var ch = chave(n);
      notas[ch] = Object.assign({ chave: ch, numero: String(4500 + n), serie: '1', emissao: dia(d), emitente: { cnpj: forn[f][0], nome: forn[f][1] }, valor: itens.reduce(function (s, i) { return s + i.custo; }, 0),
        itens: itens.map(function (it, i) { return Object.assign({ n: i + 1, ncm: '44111390', qCom: it.q, vUnCom: it.custo / it.q, vProd: it.custo }, it); }), origem: n % 2 ? 'receita' : 'xml', importadaEm: dia(d + 1) }, extra || {});
    }
    nota(1, 'cha', -12, [{ cProd: 'MDF18BTX', xProd: 'CHAPA MDF BRANCO TX 18MM 2750X1850', uCom: 'UN', q: 20, custo: 6360, materialId: 'mb18', fator: 1 },
      { cProd: 'MDF18FRE', xProd: 'CHAPA MDF FREIJO 18MM 2750X1850', uCom: 'UN', q: 6, custo: 2592, materialId: 'ma18', fator: 1 }]);
    nota(2, 'fer', -8, [{ cProd: 'DOB35A', xProd: 'DOBRADICA CURVA 35MM C/ AMORTECEDOR', uCom: 'UN', q: 100, custo: 890, materialId: 'dob', fator: 1 },
      { cProd: 'COR45', xProd: 'CORREDICA TELESCOPICA 450MM PAR', uCom: 'PAR', q: 20, custo: 698, materialId: 'cor', fator: 1 },
      { cProd: 'PIST80', xProd: 'PISTAO A GAS 80N', uCom: 'UN', q: 10, custo: 189, materialId: null }]);
    nota(3, 'mad', -5, [{ cProd: 'FB22B', xProd: 'FITA BORDA BRANCA 22MM RL 50M', uCom: 'RL', q: 6, custo: 252, materialId: 'fb22', fator: 50 },
      { cProd: 'COLA5', xProd: 'COLA PVA 5KG', uCom: 'GL', q: 2, custo: 118, materialId: null }]);
    nota(5, 'fer', -2, [], { resumo: true, itens: [], valor: 1240.5, origem: 'receita' });
    // custo do projeto da cozinha (OpenCutList) e arquivos
    if (proj.p1) {
      proj.p1.custo = { perda: 15, folga: 10, mult: 2.2, atualizadoEm: dia(-18), arquivo: { nome: 'Cozinha Mariana - lista de corte.csv', em: dia(-18), linhas: 64 },
        itens: [{ desc: 'MDF Branco TX · 18 mm', nomeSk: 'MDF Branco TX', origem: 'ocl', tipo: 'chapa', materialId: 'mb18', base: { area: 21.4, pecas: 38 } },
          { desc: 'MDF Amadeirado · 18 mm', nomeSk: 'MDF Amadeirado', origem: 'ocl', tipo: 'chapa', materialId: 'ma18', base: { area: 9.2, pecas: 14 } },
          { desc: 'MDF Branco 6mm · 6 mm', nomeSk: 'MDF Branco 6mm', origem: 'ocl', tipo: 'chapa', materialId: 'mb6', base: { area: 6.1, pecas: 9 } },
          { desc: 'Dobradiça 35mm', nomeSk: 'Dobradiça 35mm', origem: 'ocl', tipo: 'ferragem', materialId: 'dob', base: { pecas: 22 } },
          { desc: 'Corrediça 45', nomeSk: 'Corrediça 45', origem: 'ocl', tipo: 'ferragem', materialId: 'cor', base: { pecas: 6 } },
          { desc: 'Fita: Fita Branca 22', nomeSk: 'Fita Branca 22', origem: 'ocl', tipo: 'fita', materialId: 'fb22', base: { metros: 84.5 } },
          { desc: 'Fita: Fita Amadeirada', nomeSk: 'Fita Amadeirada', origem: 'ocl', tipo: 'fita', materialId: 'fa22', base: { metros: 31.2 } },
          { desc: 'Mão de obra (montagem e instalação)', origem: 'manual', materialId: null, qtd: 1, precoManual: 3800 },
          { desc: 'Frete e descarte', origem: 'manual', materialId: null, qtd: 1, precoManual: 350 }] };
      // cada item com matéria-prima guarda a foto dos preços de 18 dias atrás (historico[2]): o cadastro de hoje tem outros preços
      proj.p1.custo.itens.forEach(function (i) {
        var m = i.materialId && mats[i.materialId];
        if (!m) return;
        i.precoSalvo = { materialId: i.materialId, nome: m.nome, preco: m.historico[2].preco, unidade: m.unidade, em: dia(-18) };
        if (m.unidade === 'chapa') { i.precoSalvo.comprimentoChapa = m.comprimentoChapa; i.precoSalvo.larguraChapa = m.larguraChapa; }
      });
      proj.p1.custo.precosEm = dia(-18);
      proj.p1.custo.total = 7635.67;
      proj.p1.arquivos = [{ id: 'ex-cozinha.png', nome: 'Cozinha Mariana - perspectiva.png', tipo: 'png', tamanho: 412000, enviadoEm: dia(-19) },
        { id: 'ex-planta.pdf', nome: 'Cozinha Mariana - LayOut.pdf', tipo: 'pdf', tamanho: 1830000, enviadoEm: dia(-19) },
        { id: 'ex-sketch.skp', nome: 'Cozinha Mariana v4.skp', tipo: 'skp', tamanho: 18400000, enviadoEm: dia(-19) }];
    }
    if (proj.p2) proj.p2.arquivos = [{ id: 'ex-quarto.png', nome: 'Dormitório - vista frontal.png', tipo: 'png', tamanho: 380000, enviadoEm: dia(-40) }];
    return { materiais: mats, notas: notas };
  }

  // ---------- mais clientes e projetos, gerados sempre iguais (sorteio com semente fixa) ----------
  function maisDados(cli, proj, oc) {
    var semente = 20261023;
    function rnd() { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; }
    function um(l) { return l[Math.floor(rnd() * l.length)]; }
    function cpf() {
      var n = []; for (var i = 0; i < 9; i++) n.push(Math.floor(rnd() * 10));
      for (var t = 9; t < 11; t++) { var soma = 0; for (var j = 0; j < t; j++) soma += n[j] * (t + 1 - j); var d = (soma * 10) % 11; n.push(d === 10 ? 0 : d); }
      return n.join('');
    }
    var nomes = ['Camila Ribeiro', 'Eduardo Schmidt', 'Patrícia Lacerda', 'Gustavo Wiesner', 'Juliana Pacheco', 'André Bortolini', 'Fernanda Okumura', 'Lucas Andrade',
      'Beatriz Zanatta', 'Marcelo Gaioski', 'Larissa Tomasi', 'Diego Carvalho', 'Renata Beltrame', 'Sérgio e Cláudia Ferri', 'Paula Dzierwa', 'Vinícius Reis', 'Clínica Sorriso Água Verde', 'Natália Bueno'];
    var bairros = [['Água Verde', '80240'], ['Batel', '80420'], ['Bigorrilho', '80730'], ['Cabral', '80035'], ['Ecoville', '81200'], ['Juvevê', '80030'], ['Santa Felicidade', '82015'],
      ['Portão', '81070'], ['Cristo Rei', '80050'], ['Ahú', '80540'], ['Mercês', '80810'], ['Bacacheri', '82510']];
    var ruas = ['Rua Padre Anchieta', 'Rua Brasílio Itiberê', 'Av. Sete de Setembro', 'Rua Mauá', 'Rua Fernando Simas', 'Rua Martim Afonso', 'Rua Buenos Aires', 'Av. República Argentina', 'Rua Itupava', 'Rua Chichorro Júnior'];
    var indicadores = ['Arq. Paula Zanin', 'Studio Ripa Arquitetura', 'Cliente Irene Ferraz', 'Instagram', 'Construtora Vale do Barigui'];
    var tipos = [['Cozinha planejada', 18000, 34000], ['Dormitório casal', 11000, 19000], ['Closet', 9000, 16000], ['Quarto infantil', 8000, 14000], ['Home office', 5500, 9500],
      ['Painel de TV e rack', 6000, 13000], ['Banheiro', 4200, 8200], ['Lavanderia', 3800, 7000], ['Área gourmet', 12000, 22000], ['Sala de jantar com aparador', 7000, 12000], ['Hall de entrada', 3000, 6000]];
    var fotos = ['ex-cozinha', 'ex-quarto', 'ex-tv'];
    var ids = [];
    nomes.forEach(function (nome, i) {
      var b = um(bairros), pj = /Clínica/.test(nome), id = 'k' + (i + 1);
      var ind = rnd() < 0.45;
      cli[id] = {
        tipoPessoa: pj ? 'PJ' : 'PF', cpfCnpj: pj ? '45723174000110' : (i === 7 ? '' : cpf()), nome: nome,
        telefone: '(41) 9' + (8000 + Math.floor(rnd() * 1999)) + '-' + String(1000 + Math.floor(rnd() * 8999)),
        email: i % 3 === 0 ? nome.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + '@exemplo.com' : '',
        cep: b[1] + String(Math.floor(rnd() * 900) + 100), endereco: um(ruas) + ', ' + (100 + Math.floor(rnd() * 2900)) + (rnd() < 0.5 ? ', ap. ' + (Math.floor(rnd() * 20) + 1) + '0' + (Math.floor(rnd() * 4) + 1) : ''),
        bairro: b[0], cidade: 'Curitiba', uf: 'PR', indicacao: ind, indicadoPor: ind ? um(indicadores) : '', criadoEm: dia(-Math.floor(rnd() * 500) - 10)
      };
      ids.push(id);
    });
    // etapa de cada projeto novo: muitos finalizados (histórico), alguns em andamento e orçamentos
    var etapas = ['finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado', 'finalizado',
      'orcamento', 'orcamento', 'orcamento', 'orcamento', 'producao', 'producao', 'producao', 'instalacao', 'instalacao', 'finalizado', 'orcamento', 'finalizado'];
    var mats = ['MDF Branco TX', 'MDF Amadeirado', 'MDF Laqueado', 'MDP', 'Madeira maciça (Freijó)', 'Madeira maciça (Cumaru)'];
    etapas.forEach(function (st, i) {
      var cid = ids[i % ids.length], t = um(tipos), valor = Math.round((t[1] + rnd() * (t[2] - t[1])) / 50) * 50, pid = 'q' + (i + 1);
      var p = { clienteId: cid, nome: t[0], material: um(mats), valor: valor, status: st, garantiaMeses: 12, fotos: [] };
      var fechou;
      if (st === 'orcamento') { p.criadoEm = dia(-Math.floor(rnd() * 25) - 1); proj[pid] = p; return; }
      if (st === 'finalizado') {
        fechou = -Math.floor(rnd() * 420) - 60;
        p.fechouEm = dia(fechou); p.entregueEm = dia(fechou + 35 + Math.floor(rnd() * 20)); p.criadoEm = dia(fechou - 10);
        p.fotos = rnd() < 0.85 ? [um(fotos)] : [];
      } else {
        fechou = -Math.floor(rnd() * 35) - 5;
        p.fechouEm = dia(fechou); p.criadoEm = dia(fechou - 8);
        if (st === 'producao') { p.inicioProducao = util(Math.floor(rnd() * 10) - 4); p.fimProducao = util(Math.floor(rnd() * 10) + 8); p.previsao = util(Math.floor(rnd() * 10) + 20); }
        else { var inst = i === 17 ? 2 : Math.floor(rnd() * 6) + 3; p.inicioProducao = util(-30); p.fimProducao = util(-2); p.instalacaoEm = util(inst); p.instalacaoHora = um(['08:00', '08:30', '13:30']); p.instalacaoDias = 1 + Math.floor(rnd() * 2); p.previsao = util(inst + 2); p.fotos = [um(fotos)]; }
      }
      // entrada de 30% e o resto em 2 a 4 parcelas mensais
      var entrada = Math.round(valor * 0.3), n = 2 + Math.floor(rnd() * 3), resto = valor - entrada, base = Math.floor(resto / n);
      p.parcelas = [{ tipo: 'Entrada', valor: entrada, vence: p.fechouEm, pagoEm: p.fechouEm }];
      for (var k = 0; k < n; k++) {
        var vence = dia(fechou + 30 * (k + 1)), v = k === n - 1 ? resto - base * (n - 1) : base;
        var passou = vence <= dia(0);
        var atrasa = passou && (pid === 'q15' || pid === 'q3') && k === n - 1; // dois clientes com parcela atrasada
        p.parcelas.push({ tipo: 'Parcela ' + (k + 1) + '/' + n, valor: v, vence: vence, pagoEm: passou && !atrasa ? dia(fechou + 30 * (k + 1) + Math.floor(rnd() * 3)) : null });
      }
      proj[pid] = p;
    });
    // ocorrências de garantia
    var desc = [['defeito', 'Dobradiça da porta superior soltou.', 'aberta'], ['apurar', 'Gaveta do gaveteiro raspando no trilho.', 'aberta'],
      ['defeito', 'Fita de borda descolando no tampo.', 'resolvida'], ['mau_uso', 'Porta riscada por mudança de móveis.', 'resolvida'], ['apurar', 'Puxador com folga.', 'aberta']];
    var fin = Object.keys(proj).filter(function (id) { return proj[id].status === 'finalizado' && proj[id].entregueEm > dia(-365); });
    desc.forEach(function (d, i) {
      var pid = fin[i % fin.length]; if (!pid) return;
      var data = dia(-Math.floor(rnd() * 60) - 2);
      oc['m' + (i + 1)] = { clienteId: proj[pid].clienteId, projetoId: pid, data: data, causa: d[0], descricao: d[1], status: d[2],
        visitas: d[2] === 'resolvida' ? [{ data: dia(-1), feito: d[0] === 'mau_uso' ? 'Orçamento de troca da porta enviado ao cliente.' : 'Ajuste feito na visita, sem custo (garantia).' }] : [], criadoEm: data };
    });
  }

  // ---------- pedido de aprovação do cliente simulado (servidor/aceite.js: mesmas conferências e respostas, sem disco) ----------
  // a demonstração não tem projeto do Axiordos: os pedidos saem sem versão do desenho ("sem desenho") e uma versão escolhida dá 409 versao
  var ACEITE_ID = /^ac[0-9a-f]{16}$/, ACEITE_ARQ = /\.(pdf|jpg|jpeg|png|webp)$/, ACEITE_COMP = /^demo-[0-9a-z]+\.(pdf|jpg|jpeg|png|webp)$/;
  var ACEITE_FUSO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
  var ACEITE_SHA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', ACEITE_MUDOU = 'Outra pessoa mexeu neste projeto. Confira e feche de novo.';
  var POR_DEMO = 'Demonstração', PEDIDO_ERRO = 'Pedido sem os dados certos.';
  var aceiteChaves = {};
  function falhaAceite(status, codigo, msg, extra) { var e = new Error(msg); e.demoStatus = status; e.demoCodigo = codigo; e.demoExtra = extra || null; throw e; }
  function letrasDemo(s) { return Array.from(String(s)).length; }
  function hexDemo(n) { var s = ''; for (var i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16); return s; }
  // telefone como o servidor guarda (55 + DDD + número); '' se vazio; null se incompleto
  function telDemo(t) { var d = String(t == null ? '' : t).replace(/\D/g, ''); if (!d) return ''; if (d.length === 10 || d.length === 11) return '55' + d; return /^55\d{10,11}$/.test(d) ? d : null; }
  function reaisDemo(v) { var p = (Math.round(v * 100) / 100).toFixed(2).split('.'); return 'R$ ' + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + p[1]; }
  // a data do pedido sai como no servidor (servidor/aceite.js): DD/MM/AAAA
  function dataDemo(iso) { var d = new Date(iso); return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear(); }
  function textoPedidoDemo(n, nome, projeto, arquivos, valor, obs, agora) {
    var imgs = arquivos.filter(function (a) { return a.tipo !== 'pdf'; }).length, pdfs = arquivos.length - imgs;
    var linhas = ['Olá, ' + nome.split(' ')[0] + '! Segue o projeto *' + projeto + '* para sua aprovação (pedido nº ' + n + ', de ' + dataDemo(agora) + ').'];
    if (pdfs === 0) linhas.push(imgs === 1 ? 'É 1 imagem.' : 'São ' + imgs + ' imagens.');
    else if (imgs === 0) linhas.push(pdfs === 1 ? 'É 1 PDF.' : 'São ' + pdfs + ' PDFs.');
    else linhas.push('São ' + arquivos.length + ' arquivos: ' + (imgs === 1 ? '1 imagem' : imgs + ' imagens') + ' e ' + (pdfs === 1 ? '1 PDF' : pdfs + ' PDFs') + '.');
    if (valor != null) linhas.push('Valor: ' + reaisDemo(valor) + '.');
    if (obs) linhas.push(obs);
    linhas.push('Para aprovar, responda: *Aprovo o pedido ' + n + '*. Se quiser mudar algo, é só dizer o quê.');
    return linhas.join('\n');
  }
  function motivoFechadoDemo(doc) {
    if (doc.estado === 'cancelado') return 'O pedido nº ' + doc.n + ' foi cancelado. Se o cliente quer esse conjunto, feche um pedido novo com os mesmos arquivos.';
    if (doc.estado === 'aprovado' || doc.estado === 'mudanca') return 'O pedido nº ' + doc.n + ' já tem resposta registrada.';
    return 'Este pedido não está mais aberto.';
  }
  function aceitesDoProjeto(pid) { return Object.keys(cache.aceitesCliente).filter(function (k) { return cache.aceitesCliente[k].projetoId === pid; }); }
  // o pedido de maior n que não está cancelado (o anulado conta): id ou ''
  function ultimoAceite(pid) { var melhor = ''; aceitesDoProjeto(pid).forEach(function (k) { var d = cache.aceitesCliente[k]; if (d.estado !== 'cancelado' && (!melhor || d.n > cache.aceitesCliente[melhor].n)) melhor = k; }); return melhor; }
  function abertoAceite(pid) { return aceitesDoProjeto(pid).filter(function (k) { return cache.aceitesCliente[k].estado === 'aberto'; })[0] || ''; }
  function proximoNAceite(pid) { return aceitesDoProjeto(pid).reduce(function (m, k) { return Math.max(m, cache.aceitesCliente[k].n || 0); }, 0) + 1; }
  // os comprovantes do pedido: o da resposta e os das respostas anuladas, sem repetir (servidor/aceite.js, comprovantesDe)
  function comprovantesDemo(doc) {
    var ids = [];
    function junta(r) { var id = r && r.comprovante && r.comprovante.id; if (typeof id === 'string' && ids.indexOf(id) < 0) ids.push(id); }
    if (!doc || typeof doc !== 'object') return ids;
    junta(doc.resposta);
    (Array.isArray(doc.respostasAnuladas) ? doc.respostasAnuladas : []).forEach(function (x) { junta(x && x.resposta); });
    return ids;
  }
  // primeiro pedido (menor n) que leva o arquivo, como anexo ou como comprovante da resposta: {id, n, como} ou null (servidor/aceite.js, pedidoComArquivo)
  function arquivoEmPedidoDemo(arquivoId) {
    var melhor = null;
    Object.keys(cache.aceitesCliente || {}).forEach(function (id) {
      var d = cache.aceitesCliente[id], como = null;
      if (!d || typeof d !== 'object') return;
      if (Array.isArray(d.arquivos) && d.arquivos.some(function (a) { return a && a.id === arquivoId; })) como = 'arquivo';
      else if (comprovantesDemo(d).indexOf(arquivoId) >= 0) como = 'comprovante';
      if (como && (!melhor || d.n < melhor.n)) melhor = { id: id, n: d.n, como: como };
    });
    return melhor;
  }
  // grava o pedido, sobe o v e avisa a tela (escrever chama notificar, como o custo previsto)
  function gravaAceite(op, id, data) { var v = ((cache.aceitesCliente[id] || {}).v || 0) + 1; return escrever(op, 'aceitesCliente', id, Object.assign({}, data, { v: v })); }
  // o projeto Cozinha planejada (p1) tem um pedido aprovado de exemplo, com as duas imagens que o projeto já tem
  function aceitesEx(proj) {
    if (!proj.p1) return {};
    function instante(n, h, m) { var d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, m, 0, 0); return d.toISOString(); }
    var fecha = instante(-13, 9, 40), respondeu = instante(-12, 14, 5), tel = '5541998124471', obs = 'Confira a altura da bancada na planta.';
    var arquivos = [{ id: 'ex-cozinha.png', nome: 'Cozinha Mariana - perspectiva.png', tipo: 'png', tamanho: 412000, sha256: ACEITE_SHA },
      { id: 'ex-planta.pdf', nome: 'Cozinha Mariana - LayOut.pdf', tipo: 'pdf', tamanho: 1830000, sha256: ACEITE_SHA }];
    var doc = { projetoId: 'p1', n: 1, estado: 'aprovado', criadoEm: fecha, criadoPor: POR_DEMO, arquivos: arquivos, desenho: null, previsto: null, valor: proj.p1.valor,
      pessoas: [{ nome: 'Mariana Kowalski', vinculo: 'cliente', telefone: tel }], observacao: obs,
      texto: textoPedidoDemo(1, 'Mariana Kowalski', proj.p1.nome, arquivos, proj.p1.valor, obs, fecha),
      envios: [{ em: instante(-13, 9, 55), por: POR_DEMO, canal: 'comum', numero: tel, nome: 'Mariana Kowalski' }],
      resposta: { tipo: 'aprovado', registradoEm: instante(-12, 14, 20), registradoPor: POR_DEMO, quem: 'Mariana Kowalski', vinculo: 'cliente', foraDaLista: false,
        canal: 'whatsapp', numero: tel, respondeuEm: respondeu, textoCliente: 'Aprovado. Pode seguir com a produção.', transcrito: false, comprovante: null, semComprovante: 'Print da conversa não foi guardado.' },
      cancelado: null, anulado: null, substituidoPor: null, respostasAnuladas: [], v: 2 };
    var o = {}; o.ac3f9a21c0b7d24e18 = doc; return o;
  }
  // POST /api/aceite/fechar: as conferências de servidor/aceite.js (sanearFechar, conferir, montar), na ordem do servidor
  function aceiteFechar(obj) {
    var proj = cache.projetos[obj.projetoId];
    if (!proj) falhaAceite(404, 'projeto', 'Projeto não encontrado.');
    if (!Array.isArray(obj.arquivos)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (obj.arquivos.length === 0) falhaAceite(422, 'arquivos', 'Marque pelo menos um arquivo para o cliente.');
    if (obj.arquivos.length > 10) falhaAceite(422, 'arquivos', 'Um pedido leva no máximo 10 arquivos.');
    obj.arquivos.forEach(function (a) { if (typeof a !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO); if (!ACEITE_ARQ.test(a)) falhaAceite(422, 'tipo', 'O pedido só leva PDF, JPG, PNG ou WebP.'); });
    if (new Set(obj.arquivos).size !== obj.arquivos.length) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var versao = obj.versao || '', semDesenho = obj.semDesenho === true;
    if (obj.versao != null && typeof obj.versao !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (semDesenho && versao) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (!versao && !semDesenho) falhaAceite(422, 'sem_desenho', 'Escolha a versão do desenho ou confirme que o projeto não tem desenho guardado.');
    if (typeof obj.mostraValor !== 'boolean') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (obj.pessoas != null && !Array.isArray(obj.pessoas)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if ((obj.pessoas || []).length > 3) falhaAceite(422, 'pessoas', 'Um pedido leva no máximo 4 pessoas, contando o cliente.');
    var lista = (obj.pessoas || []).map(function (p) {
      if (!p || typeof p.nome !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
      var nome = p.nome.trim();
      if (!nome) falhaAceite(422, 'pessoas', 'Escreva o nome de cada pessoa do pedido, ou tire a linha.');
      if (letrasDemo(nome) > 80) falhaAceite(422, 'pessoas', 'O nome de cada pessoa leva até 80 letras.');
      if (['conjuge', 'arquiteto', 'outro'].indexOf(p.vinculo) < 0) falhaAceite(400, 'pedido', PEDIDO_ERRO);
      if (p.telefone != null && typeof p.telefone !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
      if (letrasDemo(p.telefone || '') > 40) falhaAceite(422, 'telefone', 'O telefone leva até 40 letras.');
      var num = telDemo(p.telefone);
      if (num === null) falhaAceite(422, 'telefone', 'O telefone de "' + nome + '" está incompleto. Confira o DDD e o número.');
      return { nome: nome, vinculo: p.vinculo, telefone: num };
    });
    if (obj.observacao != null && typeof obj.observacao !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var obs = String(obj.observacao || '').trim();
    if (letrasDemo(obs) > 300) falhaAceite(422, 'observacao', 'A observação leva até 300 letras.');
    var uv = obj.ultimoVisto;
    if (uv !== null && (!uv || typeof uv.id !== 'string' || !ACEITE_ID.test(uv.id) || ['aberto', 'aprovado', 'mudanca', 'anulado'].indexOf(uv.estado) < 0)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (typeof obj.atualVista !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (obj.valorVisto != null && typeof obj.valorVisto !== 'number') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    // conferir: o que está gravado agora
    var anexos = obj.arquivos.map(function (a) {
      var f = (proj.arquivos || []).filter(function (x) { return x && x.id === a; })[0];
      if (!f) falhaAceite(422, 'arquivo', 'Um dos arquivos marcados não está mais neste projeto. Confira a lista.');
      return f;
    });
    var cli = cache.clientes[proj.clienteId];
    if (!cli || typeof cli.nome !== 'string' || !cli.nome.trim()) falhaAceite(422, 'cliente', 'Este projeto está sem cliente no cadastro. Escolha o cliente antes de pedir a aprovação.');
    var ultimo = ultimoAceite(obj.projetoId), ud = ultimo ? cache.aceitesCliente[ultimo] : null;
    var igual = uv === null ? !ultimo : !!ud && uv.id === ultimo && uv.estado === ud.estado;
    if (!igual || obj.atualVista !== '') falhaAceite(409, 'mudou', ACEITE_MUDOU);
    if (versao) falhaAceite(409, 'versao', 'Essa versão do desenho não está mais guardada. Escolha outra.');
    var valor = null;
    if (obj.mostraValor) {
      var v = proj.valor;
      if (typeof v !== 'number' || !(Math.round(v * 100) > 0)) falhaAceite(422, 'valor', 'O projeto está sem valor, ou com um valor que não dá para mostrar. Corrija o valor do projeto ou feche sem mostrar.');
      if (obj.valorVisto == null || Math.round(obj.valorVisto * 100) !== Math.round(v * 100)) falhaAceite(409, 'valor_mudou', 'O valor do projeto mudou enquanto você olhava. Confira e feche de novo.', { valor: v });
      valor = v;
    }
    // montar: o pedido novo, e o aberto anterior cancelado no mesmo gesto
    var telCli = telDemo(cli.telefone) || '', nome = cli.nome.trim();
    var pessoas = [{ nome: nome, vinculo: 'cliente', telefone: telCli }].concat(lista);
    var id = 'ac' + hexDemo(16), n = proximoNAceite(obj.projetoId), agora = new Date().toISOString();
    var arquivos = anexos.map(function (f) { return { id: f.id, nome: String(f.nome || f.id).slice(0, 120), tipo: f.id.slice(f.id.lastIndexOf('.') + 1), tamanho: f.tamanho || 0, sha256: ACEITE_SHA }; });
    var antigo = abertoAceite(obj.projetoId);
    if (antigo) gravaAceite('update', antigo, { estado: 'cancelado', cancelado: { em: agora, por: POR_DEMO, motivo: 'Substituído pelo pedido nº ' + n }, substituidoPor: id });
    gravaAceite('set', id, { projetoId: obj.projetoId, n: n, estado: 'aberto', criadoEm: agora, criadoPor: POR_DEMO, arquivos: arquivos, desenho: null, previsto: null, valor: valor,
      pessoas: pessoas, observacao: obs, texto: textoPedidoDemo(n, nome, proj.nome, arquivos, valor, obs, agora),
      envios: [], resposta: null, cancelado: null, anulado: null, substituidoPor: null, respostasAnuladas: [] });
    return { ok: true, id: id, n: n, estado: 'aberto' };
  }
  // dono do pedido: a resposta do cliente (sanearResposta) e a conferência de responder()
  function aceiteResposta(obj) {
    var doc = cache.aceitesCliente[obj.id];
    if (!doc) falhaAceite(404, 'aceite', 'Pedido de aprovação não encontrado.');
    var outra = obj.pessoa === 'outra';
    if (obj.tipo !== 'aprovado' && obj.tipo !== 'mudanca') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (!outra && !(Number.isInteger(obj.pessoa) && obj.pessoa >= 0 && obj.pessoa <= 3)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var quem = '', vinculo = '', telefone = '';
    if (outra) {
      quem = typeof obj.quem === 'string' ? obj.quem.trim() : '';
      if (!quem || letrasDemo(quem) > 80) falhaAceite(422, 'quem', 'Escreva quem respondeu.');
      if (['cliente', 'conjuge', 'arquiteto', 'outro'].indexOf(obj.vinculo) < 0) falhaAceite(400, 'pedido', PEDIDO_ERRO);
      vinculo = obj.vinculo;
      if (obj.telefone != null && typeof obj.telefone !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
      telefone = obj.telefone || '';
    }
    if (['whatsapp', 'pessoalmente', 'telefone', 'email', 'outro'].indexOf(obj.canal) < 0) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var quando = typeof obj.respondeuEm === 'string' ? obj.respondeuEm.trim() : '';
    if (!quando || letrasDemo(quando) > 40 || !ACEITE_FUSO.test(quando) || isNaN(Date.parse(quando))) falhaAceite(422, 'quando', 'Informe o dia e a hora da resposta.');
    if (obj.textoCliente != null && typeof obj.textoCliente !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var texto = String(obj.textoCliente || '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').trim();
    if (letrasDemo(texto) > 1000) falhaAceite(422, 'texto', 'O texto do cliente leva até 1000 letras.');
    if (obj.audio != null && typeof obj.audio !== 'boolean') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var audio = obj.audio === true;
    if (texto === '' && (obj.canal === 'whatsapp' || obj.canal === 'email' || audio)) falhaAceite(422, 'texto', audio ? 'Escreva o que o cliente disse no áudio.' : 'Escreva o que o cliente respondeu.');
    if (obj.depoisDoEnvio !== true || obj.citaPedido !== true) falhaAceite(422, 'confirmacoes', 'Marque as duas confirmações antes de registrar.');
    if (obj.comprovante != null && (typeof obj.comprovante !== 'string' || (obj.comprovante !== '' && !ACEITE_COMP.test(obj.comprovante)))) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var comp = obj.comprovante || '';
    if (obj.semComprovante != null && typeof obj.semComprovante !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    // limpo como o servidor (limpar em servidor/aceite.js): controle vira espaço, espaços seguidos viram um
    var semComp = String(obj.semComprovante || '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (letrasDemo(semComp) > 200) falhaAceite(422, 'sem_comprovante', 'O motivo de não ter comprovante leva até 200 letras.');
    if (obj.canal === 'whatsapp' && comp === '' && semComp === '') falhaAceite(422, 'sem_comprovante', 'Anexe a foto da conversa ou escreva por que não tem.');
    // responder(): estado, anulado só no último, datas
    var agora = new Date().toISOString(), u = ultimoAceite(doc.projetoId);
    if (doc.estado !== 'aberto' && doc.estado !== 'anulado') falhaAceite(409, 'estado', motivoFechadoDemo(doc));
    if (doc.estado === 'anulado' && u !== obj.id) falhaAceite(409, 'estado', 'A resposta do pedido nº ' + doc.n + ' foi anulada e já existe um pedido mais novo. ' +
      (cache.aceitesCliente[u].estado === 'aberto' ? 'Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este.' : 'Feche um pedido novo para registrar outra resposta.'));
    var ms = Date.parse(quando);
    if (ms - Date.parse(agora) > 600000) falhaAceite(422, 'quando', 'A resposta está com data no futuro.');
    if (Date.parse(doc.criadoEm) - ms > 600000) falhaAceite(422, 'quando', 'A resposta é de antes deste pedido ser fechado. Confira a data ou o pedido.');
    var nomeR, vincR, fora, numero;
    if (outra) {
      numero = telDemo(telefone);
      if (numero === null) falhaAceite(422, 'telefone', 'O telefone de quem respondeu está incompleto. Confira o DDD e o número.');
      nomeR = quem; vincR = vinculo; fora = true;
    } else {
      var p = doc.pessoas[obj.pessoa];
      if (!p) falhaAceite(400, 'pedido', 'Pessoa fora da lista deste pedido.');
      nomeR = p.nome; vincR = p.vinculo; fora = false; numero = p.telefone;
    }
    if ((Number(doc.v) || 0) !== obj.v) falhaAceite(409, 'versao', 'Este pedido mudou enquanto você olhava. Confira de novo.');
    var nova = { estado: obj.tipo, resposta: { tipo: obj.tipo, registradoEm: agora, registradoPor: POR_DEMO, quem: nomeR, vinculo: vincR, foraDaLista: fora,
      canal: obj.canal, numero: numero, respondeuEm: new Date(ms).toISOString(), textoCliente: texto, transcrito: audio,
      comprovante: comp ? { id: comp, sha256: '' } : null, semComprovante: comp ? '' : semComp } };
    if (doc.estado === 'anulado') {
      nova.anulado = null;
      nova.respostasAnuladas = (doc.respostasAnuladas || []).concat([{ resposta: doc.resposta, anulado: doc.anulado }]);
    }
    gravaAceite('update', obj.id, nova);
    return { ok: true, id: obj.id, n: doc.n, estado: obj.tipo };
  }
  function motivoDemo(obj) {
    if (obj.motivo != null && typeof obj.motivo !== 'string') falhaAceite(400, 'pedido', PEDIDO_ERRO);
    var t = String(obj.motivo || '').replace(/\s+/g, ' ').trim();
    if (!t || letrasDemo(t) > 200) falhaAceite(422, 'motivo', 'Escreva o motivo.');
    return t;
  }
  // POST /api/aceite/cancelar: só pedido aberto
  function aceiteCancelar(obj) {
    var doc = cache.aceitesCliente[obj.id];
    if (!doc) falhaAceite(404, 'aceite', 'Pedido de aprovação não encontrado.');
    var motivo = motivoDemo(obj);
    if (doc.estado !== 'aberto') falhaAceite(409, 'estado', 'Só dá para cancelar um pedido aberto.');
    if ((Number(doc.v) || 0) !== obj.v) falhaAceite(409, 'versao', 'Este pedido mudou enquanto você olhava. Confira de novo.');
    gravaAceite('update', obj.id, { estado: 'cancelado', cancelado: { em: new Date().toISOString(), por: POR_DEMO, motivo: motivo } });
    return { ok: true, id: obj.id, n: doc.n, estado: 'cancelado' };
  }
  // POST /api/aceite/anular: só pedido com resposta. Na demonstração não há login: quem anula é a própria demonstração (no sistema, só administrador na nuvem)
  function aceiteAnular(obj) {
    var doc = cache.aceitesCliente[obj.id];
    if (!doc) falhaAceite(404, 'aceite', 'Pedido de aprovação não encontrado.');
    var motivo = motivoDemo(obj);
    if (doc.estado !== 'aprovado' && doc.estado !== 'mudanca') falhaAceite(409, 'estado', 'Só dá para anular um pedido que já tem resposta.');
    if ((Number(doc.v) || 0) !== obj.v) falhaAceite(409, 'versao', 'Este pedido mudou enquanto você olhava. Confira de novo.');
    gravaAceite('update', obj.id, { estado: 'anulado', anulado: { em: new Date().toISOString(), por: POR_DEMO, motivo: motivo } });
    return { ok: true, id: obj.id, n: doc.n, estado: 'anulado' };
  }
  // POST /api/aceite/enviado: como servidor/aceite.js (sanearEnviado, enviado): sem v, só pedido aberto; anota o envio e não manda nada
  function aceiteEnviado(obj) {
    var doc = cache.aceitesCliente[obj.id];
    if (!doc) falhaAceite(404, 'aceite', 'Pedido de aprovação não encontrado.');
    if (!Number.isInteger(obj.pessoa) || obj.pessoa < 0) falhaAceite(400, 'pedido', PEDIDO_ERRO);
    if (doc.estado !== 'aberto') falhaAceite(409, 'estado', 'Este pedido não está mais aberto.');
    var p = (Array.isArray(doc.pessoas) ? doc.pessoas : [])[obj.pessoa];
    if (!p) falhaAceite(400, 'pedido', 'Pessoa fora da lista deste pedido.');
    var envios = (Array.isArray(doc.envios) ? doc.envios : []).concat([{ em: new Date().toISOString(), por: POR_DEMO, canal: 'comum', numero: p.telefone, nome: p.nome }]).slice(-20);
    gravaAceite('update', obj.id, { envios: envios });
    return { ok: true, id: obj.id, n: doc.n, estado: doc.estado };
  }
  // as rotas /api/aceite/* (servidor/server.js): mesma forma de resposta; erro {erro, mensagem} com o status do servidor
  function aceiteDemo(m, caminho, obj) {
    var acao = caminho.slice('/api/aceite/'.length);
    if (m !== 'POST' || ['fechar', 'resposta', 'cancelar', 'anular', 'enviado'].indexOf(acao) < 0) return resp(404, { erro: 'rota' });
    try {
      if (typeof obj.chave !== 'string' || !obj.chave) falhaAceite(400, 'pedido', PEDIDO_ERRO);
      var alvo;
      if (acao === 'fechar') {
        if (typeof obj.projetoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(obj.projetoId)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
        alvo = 'aceite-fechar/' + obj.projetoId;
      } else {
        if (typeof obj.id !== 'string' || !ACEITE_ID.test(obj.id)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
        if (acao !== 'enviado' && (!Number.isSafeInteger(obj.v) || obj.v < 0)) falhaAceite(400, 'pedido', PEDIDO_ERRO);
        alvo = 'aceite-' + acao + '/' + obj.id;
      }
      // chave repetida: o mesmo alvo devolve a resposta guardada; outro alvo, 409
      var antiga = aceiteChaves[obj.chave];
      if (antiga) {
        if (antiga.alvo !== alvo) falhaAceite(409, 'chave_repetida', 'Esta chave de operação já foi usada em outro registro. Nada foi gravado.');
        var repetido = clone(antiga.corpo);
        if (cache.aceitesCliente[repetido.id]) repetido.pedido = clone(cache.aceitesCliente[repetido.id]);
        return resp(200, repetido);
      }
      var corpo = acao === 'fechar' ? aceiteFechar(obj) : acao === 'resposta' ? aceiteResposta(obj) : acao === 'enviado' ? aceiteEnviado(obj) : acao === 'cancelar' ? aceiteCancelar(obj) : aceiteAnular(obj);
      aceiteChaves[obj.chave] = { alvo: alvo, corpo: clone(corpo) };
      return resp(200, Object.assign({}, corpo, { pedido: clone(cache.aceitesCliente[corpo.id]) }));
    } catch (e) {
      if (!e || !e.demoStatus) throw e;
      return resp(e.demoStatus, Object.assign({ erro: e.demoCodigo, mensagem: e.message }, e.demoExtra || {}));
    }
  }

  var cache;
  try { cache = JSON.parse(sessionStorage.getItem(CHAVE) || 'null'); } catch (e) { cache = null; }
  if (!cache || !cache.projetos) cache = semente();
  COLS.forEach(function (c) { if (!cache[c]) cache[c] = {}; });
  function guarda() { try { sessionStorage.setItem(CHAVE, JSON.stringify(cache)); } catch (e) { } }
  desenha('ex-tv', 'tv'); desenha('ex-quarto', 'quarto'); desenha('ex-cozinha', 'cozinha');

  // ---------- banco na memória, mesma interface do sistema ----------
  var subs = [];
  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function mkDoc(c, id) { var v = cache[c][id]; return { id: id, exists: v != null, data: function () { return clone(v); } }; }
  function docs(c) { return Object.keys(cache[c]).map(function (id) { return mkDoc(c, id); }); }
  function notificar(cols) {
    subs.slice().forEach(function (s) {
      if (cols && cols.indexOf(s.c) < 0) return;
      try { s.id ? s.cb(mkDoc(s.c, s.id)) : s.cb({ docs: docs(s.c), metadata: {} }); } catch (e) { console.error(e); }
    });
  }
  function sub(c, id, cb) {
    var o = { c: c, id: id, cb: cb }; subs.push(o);
    setTimeout(function () { if (subs.indexOf(o) >= 0) { try { id ? cb(mkDoc(c, id)) : cb({ docs: docs(c), metadata: {} }); } catch (e) { console.error(e); } } }, 0);
    return function () { var i = subs.indexOf(o); if (i >= 0) subs.splice(i, 1); };
  }
  // mesmas regras do servidor: fotos são acrescentadas/retiradas e o boleto da parcela é mantido
  function regras(atual, data) {
    data = clone(data) || {};
    if (data.fotosAdd !== undefined || data.fotosRemove !== undefined) {
      var add = data.fotosAdd || [], rem = data.fotosRemove || [];
      var f = ((atual && atual.fotos) || []).filter(function (x) { return rem.indexOf(x) < 0; });
      add.forEach(function (x) { if (f.indexOf(x) < 0) f.push(x); });
      data.fotos = f; delete data.fotosAdd; delete data.fotosRemove;
    }
    if (Array.isArray(data.parcelas)) {
      var velhas = (atual && atual.parcelas) || [];
      data.parcelas = data.parcelas.map(function (n) {
        if (!n || n.cobranca) return n;
        var v = velhas.find(function (x) { return x && x.id && x.id === n.id; }) || velhas.find(function (x) { return x && !x.id && x.cobranca && x.valor === n.valor && x.vence === n.vence; });
        return v && v.cobranca ? Object.assign({}, n, { cobranca: v.cobranca }) : n;
      });
    }
    return data;
  }
  // medição (demo, como servidor/medicao.js): junta um nível dentro de cada item (e acabamento); null apaga o campo;
  // valor novo em item apagado tira o apagado. Campos de controle (revVista, aparelho, resolvido, vistos) nunca entram no documento;
  // resolvido tira de antes as linhas desses campos; todo item gravado ganha rev mais 1; excluido grava quem e quando.
  // Volta sozinha: conferida e mudou medida (valor diferente, item que não é foto nem nota) ou forma, paredes ou acabamento.
  var MED_CONTROLE = ['revVista', 'aparelho', 'resolvido', 'vistos'];
  function juntaMed(atual, data) {
    var antes = atual || {};
    var out = Object.assign({}, antes);
    var agora = new Date().toISOString();
    var mudou = false;
    Object.keys(data || {}).forEach(function (k) {
      var v = data[k];
      if (k === 'excluido') {
        if (v === true) { out.excluido = true; out.excluidoEm = agora; out.excluidoPor = 'Demonstração'; }
        else { delete out.excluido; delete out.excluidoEm; delete out.excluidoPor; delete out.chegouDepois; }
        return;
      }
      if (MED_CONTROLE.indexOf(k) >= 0) return;
      if (v === null || v === undefined) { delete out[k]; return; }
      if (k.indexOf('i_') === 0 && typeof v === 'object' && !Array.isArray(v)) {
        var velho = out[k] && typeof out[k] === 'object' ? out[k] : {};
        var novo = Object.assign({}, velho);
        var tipo = v.t || velho.t;
        Object.keys(v).forEach(function (f) {
          if (MED_CONTROLE.indexOf(f) >= 0) return;
          if (v[f] === null || v[f] === undefined) delete novo[f]; else novo[f] = v[f];
          // compara valor, não presença: gravar o mesmo valor não é mudança
          if (JSON.stringify(velho[f]) !== JSON.stringify(novo[f]) && tipo !== 'foto' && tipo !== 'nota') mudou = true;
        });
        // tipo, de e ate não trazem medida: não tiram o apagado (como no servidor, M4b ponto 20)
        var mandou = Object.keys(v).some(function (f) { return MED_CONTROLE.indexOf(f) < 0 && f !== 'apagado' && f !== 't' && f !== 'rot' && f !== 'tipo' && f !== 'de' && f !== 'ate' && v[f] !== null && v[f] !== undefined && v[f] !== false; });
        if (v.apagado === undefined && mandou) delete novo.apagado;
        // resolvido: a pessoa escolheu o valor; a linha de antes desses campos sai (lista vazia some)
        if (Array.isArray(v.resolvido) && Array.isArray(novo.antes)) {
          novo.antes = novo.antes.filter(function (l) { return v.resolvido.indexOf(l.campo) < 0; });
          if (!novo.antes.length) delete novo.antes;
        }
        novo.rev = (velho.rev || 0) + 1;
        out[k] = novo; return;
      }
      if (k === 'acabamento' && typeof v === 'object' && !Array.isArray(v)) { out[k] = Object.assign({}, out[k] || {}, v); return; }
      out[k] = v;
    });
    ['forma', 'paredes', 'acabamento'].forEach(function (k) { if (JSON.stringify(antes[k]) !== JSON.stringify(out[k])) mudou = true; });
    if (antes.estado === 'conferida' && mudou) {
      out.estado = 'nao_conferida';
      out.conferencia = null;
      out.historico = historicoComLinha(out, { em: agora, por: 'Demonstração', o: 'voltou', motivo: 'Medida' });
    }
    return out;
  }
  function historicoComLinha(doc, linha) { return (Array.isArray(doc.historico) ? doc.historico : []).concat([linha]).slice(-20); }
  function escrever(op, c, id, data) {
    if (op === 'delete') delete cache[c][id];
    else if (c === 'medicoes') {
      var anterior = cache[c][id];
      var doc = juntaMed(op === 'set' ? {} : anterior, data);
      doc.v = op === 'set' ? 1 : ((anterior && anterior.v) || 0) + 1; // a versão sobe a cada gravação
      cache[c][id] = doc;
    }
    else if (op === 'set') cache[c][id] = regras({}, data);
    else cache[c][id] = Object.assign({}, cache[c][id] || {}, regras(cache[c][id], data));
    guarda(); notificar([c]);
    return Promise.resolve();
  }
  function novoId() { return 'd' + Math.random().toString(36).slice(2, 10); }
  function ref(c, id) {
    return { id: id, set: function (d) { return escrever('set', c, id, d); }, update: function (d) { return escrever('update', c, id, d); },
      delete: function () { return escrever('delete', c, id); }, onSnapshot: function (cb) { return sub(c, id, cb); } };
  }
  var db = {
    collection: function (c) { return { onSnapshot: function (cb) { return sub(c, null, cb); }, doc: function (id) { return ref(c, id || novoId()); } }; },
    doc: function (p) { var a = String(p).split('/'); return ref(a[0], a[1]); }
  };

  // ---------- fotos ----------
  var fotosNovas = {};
  var assets = {
    upload: function (blob) { var id = 'demo-' + novoId(); fotosNovas[id] = URL.createObjectURL(blob); return Promise.resolve({ id: id }); },
    delete: function () { return Promise.resolve(); }
  };
  window.arquivoUrl = function (id) {
    id = String(id || '');
    if (fotosNovas[id]) return fotosNovas[id];
    var base = id.split('.')[0];
    if (fotosEx[base]) return fotosEx[base];
    if (/\.pdf$/.test(id)) return fotosEx['ex-cozinha'] || '';
    return '#';
  };
  window.blobUrl = function (id) { id = String(id || ''); if (id.indexOf('demo-') === 0 && !fotosNovas[id]) return ''; return fotosNovas[id] || fotosEx[id] || fotosEx['ex-cozinha'] || ''; };

  // ---------- respostas simuladas do servidor (boleto, banco, certificado, backup) ----------
  function resp(status, json) { return new Promise(function (ok) { setTimeout(function () { ok({ status: status, json: json }); }, 450); }); }
  function parcela(pid, i) { var p = cache.projetos[pid]; return p && p.parcelas ? p.parcelas[i] : null; }
  function gravaParcelas(pid, ps) { return escrever('update', 'projetos', pid, { parcelas: ps }); }
  var nn = 262810010;
  var bancoCfg = { banco: 'sicredi', asaas: { ambiente: 'sandbox', temChave: false, temToken: false },
    sicredi: { ambiente: 'sandbox', beneficiario: '12345', cooperativa: '0710', posto: '08', temChave: true, temCodigo: true },
    senhasProtegidas: true, ultimaVerificacao: { em: new Date(Date.now() - 95 * 60000).toISOString(), conferidas: 2, pagas: 0, erros: 0 } };
  var certs = [{ id: 'sicoob-klistocch', nome: 'sicoob-klistocch', titular: 'KLISTOCCH MOVEIS PLANEJADOS LTDA', validade: dia(240), enviadoEm: dia(-125) }];
  var backup = { pasta: 'E:\\', local: 'C:\\ProgramData\\Klistocch\\dados\\backup', ultimo: new Date(Date.now() - 38 * 60000).toISOString(), fotos: 0, erro: '' };

  // o fechamento do custo previsto, como a rota do servidor: sem recalcular a conta (a demonstração confia no que a tela mostrou)
  var chavesDemo = {};
  // a unidade do item sem matéria-prima pelo tipo, como unidadePeloTipo em servidor/custo-previsto.js
  function unPeloTipo(t) { return t === 'fita' ? 'm' : t === 'ferragem' ? 'un' : t === 'madeira' ? 'm' : 'm2'; }
  function custoFechaDemo(obj) {
    if (chavesDemo[obj.chave]) return resp(200, chavesDemo[obj.chave]);
    var p = cache.projetos[obj.projetoId];
    if (!p) return resp(404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
    if ((Number(p.v) || 0) !== obj.v) return resp(409, { erro: 'versao', mensagem: 'Este projeto mudou enquanto você olhava. Confira e feche de novo.' });
    var atual = Object.keys(cache.custosPrevistos).map(function (k) { return Object.assign({ id: k }, cache.custosPrevistos[k]); })
      .filter(function (x) { return x.projetoId === obj.projetoId && x.substituidoPor == null; })[0] || null;
    if ((atual ? atual.id : '') !== (obj.previstoVisto || '')) return resp(409, { erro: 'previsto', mensagem: 'Outra pessoa fechou um previsto enquanto você olhava. Confira.' });
    var motivo = String(obj.motivo || '').trim();
    if (atual && !motivo) return resp(422, { erro: 'motivo', mensagem: 'Já há um previsto fechado para este projeto. Diga o motivo de fechar outro.' });
    var c = obj.custo || {}, vis = obj.visto || { total: 0, itens: [] }, lista = c.itens || [];
    if (!Array.isArray(lista) || vis.itens.length !== lista.length) return resp(409, { erro: 'numeros', mensagem: 'Os números mudaram enquanto você olhava.' });
    var itens = lista.map(function (it, i) {
      var mt = it.materialId ? cache.materiais[it.materialId] : null, qtd = Number(vis.itens[i].qtd) || 0, preco = Number(vis.itens[i].preco) || 0;
      // a unidade, a base, a chapa e o fornecedor saem como em calcular (servidor/custo-previsto.js)
      var un = mt && mt.unidade ? String(mt.unidade) : it.origem === 'ocl' ? unPeloTipo(it.tipo) : '';
      var fornecedor = mt && typeof mt.fornecedor === 'string' && mt.fornecedor ? mt.fornecedor : null;
      var h = mt && Array.isArray(mt.historico) && mt.historico.length ? mt.historico[mt.historico.length - 1] : null;
      if (mt && mt.precoOrigem === 'nota' && h && typeof h.fornecedor === 'string' && h.fornecedor) fornecedor = h.fornecedor;
      var chapa = mt && un === 'chapa' ? { comprimento: Number(mt.comprimentoChapa) || 2750, largura: Number(mt.larguraChapa) || 1850 } : null;
      return { n: i + 1, desc: String(it.desc || ''), tipo: it.tipo || null, origem: it.origem, materialId: it.materialId || null,
        material: mt ? mt.nome : '', un: un, chapa: chapa, fornecedor: fornecedor,
        base: it.base ? { area: it.base.area, metros: it.base.metros, pecas: it.base.pecas } : null,
        qtd: qtd, preco: preco, total: Math.round(qtd * preco * 100) / 100,
        precoOrigem: it.materialId ? (preco > 0 ? 'manual' : 'sem') : 'digitado', compra: !!it.materialId || it.origem === 'ocl' };
    });
    var semMateria = itens.filter(function (x) { return x.origem === 'ocl' && !x.materialId; }).length,
      semPreco = itens.filter(function (x) { return x.materialId && x.precoOrigem === 'sem'; }).length,
      // os materiais são a soma dos itens (em centavos, como o servidor); o valor da hora nulo usa o padrão da demo
      materiais = itens.reduce(function (a, x) { return a + Math.round(x.total * 100); }, 0) / 100;
    var hr = c.horas || {}, horas = (Number(hr.producao) || 0) + (Number(hr.montagem) || 0),
      vh = hr.valorHora != null ? Number(hr.valorHora) || 0 : Number(fiscalCfg.precificacao.valorHora) || 0;
    var ax = cache.axiordosProjetos[obj.projetoId] || {}, vAx = (ax.versoes || []).filter(function (x) { return x && x.id === ax.atual; })[0];
    var agora = new Date().toISOString(), n = atual ? (Number(atual.n) || 0) + 1 : 1, id = 'cp' + novoId();
    var doc = { projetoId: obj.projetoId, n: n, fechadoEm: agora, fechadoPor: 'Demonstração', motivo: atual ? motivo : '',
      substitui: atual ? atual.id : null, substituidoPor: null,
      desenho: vAx ? { versao: vAx.id, idGravacao: vAx.idGravacao, gravadoEm: vAx.gravadoEm, enviadoEm: vAx.enviadoEm } : null,
      arquivo: c.arquivo || null, perda: c.perda, folga: c.folga, itens: itens, materiais: materiais,
      maoObra: { total: Math.round(horas * vh * 100) / 100, horas: horas, valorHora: vh }, total: vis.total,
      valorProjeto: typeof p.valor === 'number' ? p.valor : null, incompleto: { semMateria: semMateria, semPreco: semPreco } };
    escrever('set', 'custosPrevistos', id, doc);
    if (atual) escrever('update', 'custosPrevistos', atual.id, { substituidoPor: id });
    if (c.horas) c.horas.valorHora = vh;
    escrever('update', 'projetos', obj.projetoId, { custo: c, v: (Number(p.v) || 0) + 1 });
    var ok = { ok: true, id: id, n: n, total: doc.total, fechadoEm: agora, previsto: clone(cache.custosPrevistos[id]) };
    chavesDemo[obj.chave] = ok;
    return resp(200, ok);
  }

  // rotas de medição (contrato M5, R2): as respostas de servidor/server.js; a demonstração não tem login, então não confere quem faz
  function medicaoDemo(acao, obj) {
    var id = String(obj.id || ''), doc = cache.medicoes[id], agora = new Date().toISOString(), por = 'Demonstração';
    if (!doc || (doc.excluido === true && acao !== 'apagar')) return resp(404, { erro: 'nao_encontrado', mensagem: 'Cômodo não encontrado.' });
    if (obj.v !== doc.v) return resp(409, { erro: 'versao', mensagem: 'A ficha mudou. Confira de novo.' });
    if (acao === 'apagar') { escrever('delete', 'medicoes', id); return resp(200, { ok: true, id: id }); }
    if (acao === 'conferir') {
      var temAltura = Object.keys(doc).some(function (k) { return k.indexOf('i_') === 0 && doc[k] && doc[k].t === 'altura' && doc[k].apagado !== true; });
      if (!temAltura) return resp(422, { erro: 'incompleta', mensagem: 'Falta medir: pelo menos uma altura.' });
      var ressalvas = Array.isArray(obj.ressalvas) ? obj.ressalvas : [];
      escrever('update', 'medicoes', id, { estado: 'conferida', conferencia: { em: agora, por: por, ressalvas: ressalvas }, historico: historicoComLinha(doc, { em: agora, por: por, o: 'conferiu', motivo: '' }) });
      return resp(200, { ok: true, id: id, estado: 'conferida', medicao: clone(cache.medicoes[id]) });
    }
    var motivo = String(obj.motivo || '').trim();
    if (!motivo) return resp(422, { erro: 'motivo', mensagem: 'Diga o motivo para desfazer a conferência.' });
    escrever('update', 'medicoes', id, { estado: 'nao_conferida', conferencia: null, historico: historicoComLinha(doc, { em: agora, por: por, o: 'desfez', motivo: motivo }) });
    return resp(200, { ok: true, id: id, estado: 'nao_conferida', medicao: clone(cache.medicoes[id]) });
  }
  function api(m, caminho, obj) {
    obj = obj || {};
    if (caminho === '/api/custo/fechar') return custoFechaDemo(obj);
    if (caminho === '/api/medicao/conferir' || caminho === '/api/medicao/desfazer' || caminho === '/api/medicao/apagar') return medicaoDemo(caminho.slice('/api/medicao/'.length), obj);
    if (caminho.indexOf('/api/aceite/') === 0) return aceiteDemo(m, caminho, obj);
    if (caminho === '/api/cobranca/emitir') {
      var p = cache.projetos[obj.projetoId], par = parcela(obj.projetoId, obj.indice);
      if (!p || !par) return resp(404, { erro: 'nao_encontrado', mensagem: 'Parcela não encontrada.' });
      var cli = cache.clientes[p.clienteId] || {};
      if (!String(cli.cpfCnpj || '').replace(/\D/g, '')) return resp(422, { erro: 'sem_cpf', mensagem: 'Falta o CPF ou CNPJ do cliente. Cadastre-o no cliente antes de gerar o boleto.' });
      if (par.pagoEm) return resp(409, { erro: 'ja_paga', mensagem: 'Esta parcela já está paga.' });
      var n = String(++nn), centavos = String(Math.round(Number(par.valor) * 100)).padStart(10, '0');
      var cob = { ref: 'KL' + novoId().slice(1, 9), id: n, status: 'aberta', url: '', linha: '74891.12114 00102.' + n.slice(0, 6) + ' 70531.501045 7 ' + '0000' + centavos.slice(-6), emitidaEm: dia(0) };
      var ps = clone(p.parcelas); ps[obj.indice].cobranca = cob;
      gravaParcelas(obj.projetoId, ps);
      return resp(200, cob);
    }
    if (caminho === '/api/cobranca/verificar') {
      // simula: o cliente com boleto vencido pagou
      var conferidas = 0, pagas = 0;
      Object.keys(cache.projetos).forEach(function (pid) {
        var pp = cache.projetos[pid]; if (!pp.parcelas) return;
        var ps2 = clone(pp.parcelas), mudou = false;
        ps2.forEach(function (x) {
          if (!x.cobranca || x.pagoEm || x.cobranca.status === 'cancelada') return;
          conferidas++;
          if (x.cobranca.status === 'vencida' || x.vence <= dia(0)) { x.pagoEm = dia(0); x.cobranca.status = 'paga'; x.cobranca.liquido = Math.round((x.valor - 1.89) * 100) / 100; pagas++; mudou = true; }
        });
        if (mudou) gravaParcelas(pid, ps2);
      });
      bancoCfg.ultimaVerificacao = { em: new Date().toISOString(), conferidas: conferidas, pagas: pagas, erros: 0 };
      return resp(200, { conferidas: conferidas, pagas: pagas, erros: 0 });
    }
    if (caminho === '/api/cobranca/liberar') {
      var p3 = cache.projetos[obj.projetoId]; if (!p3) return resp(404, {});
      var ps3 = clone(p3.parcelas); delete ps3[obj.indice].cobranca; gravaParcelas(obj.projetoId, ps3); return resp(200, { ok: true });
    }
    if (caminho === '/api/cobranca/config') {
      if (m === 'POST') {
        bancoCfg.banco = obj.banco || bancoCfg.banco;
        if (obj.sicredi) { ['ambiente', 'beneficiario', 'cooperativa', 'posto'].forEach(function (k) { if (obj.sicredi[k]) bancoCfg.sicredi[k] = obj.sicredi[k]; }); if (obj.sicredi.apiKey) bancoCfg.sicredi.temChave = true; if (obj.sicredi.codigoAcesso) bancoCfg.sicredi.temCodigo = true; }
        if (obj.asaas) { if (obj.asaas.ambiente) bancoCfg.asaas.ambiente = obj.asaas.ambiente; if (obj.asaas.apiKey) bancoCfg.asaas.temChave = true; if (obj.asaas.webhookToken) bancoCfg.asaas.temToken = true; }
      }
      return resp(200, clone(bancoCfg));
    }
    if (caminho === '/api/cobranca/testar') return resp(200, { ok: true });
    if (caminho === '/api/certificado') {
      if (m === 'POST') { var c = { id: String(obj.nome || 'certificado').toLowerCase().replace(/[^a-z0-9]+/g, '-'), nome: obj.nome, titular: 'KLISTOCCH MOVEIS PLANEJADOS LTDA', validade: dia(365), enviadoEm: dia(0) }; certs = certs.filter(function (x) { return x.id !== c.id; }).concat([c]); return resp(200, c); }
      return resp(200, { certificados: clone(certs) });
    }
    if (caminho.indexOf('/api/certificado/') === 0) { var idc = decodeURIComponent(caminho.split('/').pop()); certs = certs.filter(function (x) { return x.id !== idc; }); return resp(200, { ok: true }); }
    if (caminho === '/api/backup') { if (m === 'POST') { backup.pasta = obj.pasta || ''; backup.ultimo = backup.pasta ? new Date().toISOString() : ''; } return resp(200, clone(backup)); }
    if (caminho === '/api/backup/agora') { backup.ultimo = new Date().toISOString(); backup.fotos = 0; return resp(200, clone(backup)); }
    if (caminho === '/api/notas/vincular') {
      var nota = cache.notas[obj.chave]; if (!nota) return resp(404, {});
      var mid = obj.materialId;
      if (obj.novo) { mid = novoId(); cache.materiais[mid] = { nome: obj.novo.nome, unidade: obj.novo.unidade || 'un', criadoEm: dia(0) }; }
      var mat = cache.materiais[mid]; if (!mat) return resp(404, {});
      var its = clone(nota.itens), ix = its.findIndex(function (x) { return x.n === obj.n; }), f = Number(obj.fator) || 1;
      its[ix].materialId = mid; its[ix].fator = f;
      var preco = Math.round(its[ix].custo / its[ix].qCom / f * 10000) / 10000;
      escrever('update', 'notas', obj.chave, { itens: its });
      escrever('update', 'materiais', mid, { preco: preco, precoEm: nota.emissao, precoOrigem: 'nota', fornecedor: nota.emitente.nome, historico: (mat.historico || []).concat([{ data: nota.emissao, preco: preco, fornecedor: nota.emitente.nome }]) });
      return resp(200, { ok: true, preco: preco, materialId: mid });
    }
    if (caminho === '/api/nfe/config') {
      if (m === 'POST') nfeDemo = Object.assign(nfeDemo, { ligado: !!obj.ligado, cnpj: String(obj.cnpj || '').replace(/\D/g, ''), uf: obj.uf, ambiente: obj.ambiente, certificado: obj.certificado });
      return resp(200, Object.assign({ certificados: clone(certs) }, nfeDemo));
    }
    if (caminho === '/api/nfe/agora') {
      // simula: o XML completo da nota que estava aguardando chegou
      var pend = Object.keys(cache.notas).filter(function (k) { return cache.notas[k].resumo; })[0], x = { lotes: 1, notas: 0, resumos: 0 };
      if (pend) {
        escrever('update', 'notas', pend, { resumo: false, itens: [{ n: 1, cProd: 'DOB35A', xProd: 'DOBRADICA CURVA 35MM C/ AMORTECEDOR', uCom: 'UN', qCom: 120, custo: 1068, vProd: 1068, materialId: 'dob', fator: 1 },
          { n: 2, cProd: 'PUX3M', xProd: 'PUXADOR PERFIL ALUMINIO 3M', uCom: 'UN', qCom: 2.5, custo: 172.5, vProd: 172.5, materialId: null }] });
        x.notas = 1;
      } else x.mensagem = 'Receita: nenhuma nota nova.';
      nfeDemo.ultimaRodada = { em: new Date().toISOString() }; nfeDemo.aguardandoXml = 0;
      return resp(200, Object.assign({ certificados: clone(certs), rodada: x }, nfeDemo));
    }
    if (/^\/api\/arquivo\/[^/]+\/abrir$/.test(caminho)) return resp(403, { erro: 'demo', mensagem: 'Na demonstração não há SketchUp para abrir. No sistema instalado, o arquivo abre direto no SketchUp do computador.' });
    if (/^\/api\/arquivo\//.test(caminho)) {
      // como o servidor (server.js, DELETE /api/arquivo): anexo ou comprovante de pedido de aprovação não se apaga
      var emPedido = m === 'DELETE' ? arquivoEmPedidoDemo(caminho.slice('/api/arquivo/'.length)) : null;
      if (emPedido) return resp(409, { erro: 'em_uso', mensagem: emPedido.como === 'comprovante' ? 'Este arquivo é o comprovante do pedido de aprovação nº ' + emPedido.n + ' e não pode ser apagado.' : 'Este arquivo está no pedido de aprovação nº ' + emPedido.n + ' e não pode ser apagado.' });
      return resp(200, { ok: true });
    }
    if (caminho === '/api/marca' || caminho.indexOf('/api/empresa') === 0) return empresaDemo(m, caminho, obj);
    if (caminho.indexOf('/api/fiscal/') === 0 || caminho.indexOf('/api/financeiro/') === 0) return fiscalDemo(m, caminho, obj);
    return resp(404, { erro: 'rota' });
  }
  // ---------- cadastro da empresa simulado (no sistema instalado: servidor/empresa.js) ----------
  var empresaCfg = { nome: '', email: 'contato@exemplo.com.br', site: 'https://www.exemplo.com.br/', rodape: '', logo: '' };
  function empresaPublico() {
    var em = fiscalCfg.emitente, en = em.endereco || {}, nome = empresaCfg.nome || em.fantasia || em.razaoSocial || '';
    return { nome: nome, site: empresaCfg.site, rodape: empresaCfg.rodape || [nome, en.municipio ? en.municipio + '/' + en.uf : ''].filter(Boolean).join(' · '), logo: empresaCfg.logo };
  }
  function empresaDemo(m, caminho, obj) {
    if (caminho === '/api/marca') return resp(200, empresaPublico());
    if (caminho === '/api/empresa' && m === 'POST') {
      ['nome', 'email', 'site', 'rodape'].forEach(function (k) { empresaCfg[k] = String(obj[k] || '').trim(); });
      if (obj.emitente) fiscalCfg.emitente = clone(obj.emitente);
    }
    if (caminho === '/api/empresa/logo') empresaCfg.logo = m === 'POST' && obj.arquivoB64 ? 'data:image/png;base64,' + obj.arquivoB64 : '';
    return resp(200, Object.assign(clone(empresaCfg), { logo: undefined, emitente: clone(fiscalCfg.emitente), publico: empresaPublico() }));
  }
  // ---------- nota fiscal e financeiro simulados (o sistema instalado emite pelo provedor: Focus NFe ou Nuvem Fiscal) ----------
  var fiscalCfg = { disponivel: true, ambiente: 1, serie: 1, proximoNumero: 42, certificado: 'sicoob-klistocch', certificadoInfo: { nome: 'sicoob-klistocch', validade: dia(240), cnpj: '11222333000181' },
    emitente: { razaoSocial: 'KLISTOCCH MOVEIS PLANEJADOS LTDA', fantasia: 'Klistocch', cnpj: '11222333000181', ie: '9044016688', crt: 1, endereco: { logradouro: 'Rua Exemplo', numero: '100', complemento: '', bairro: 'Centro', codMunicipio: '4106902', municipio: 'Curitiba', uf: 'PR', cep: '80010010', fone: '' } },
    responsavelTecnico: { cnpj: '', contato: 'Felipe Bosini', email: '', fone: '' }, padroes: { cfop: '5101', csosn: '102', pisCofinsCst: '49', presenca: 1, naturezaOperacao: 'Venda de moveis de fabricacao propria', ncm: { cozinha: '94034000', dormitorio: '94035000', outros: '94036000' } },
    informacoesComplementares: 'Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI.', inutilizadas: [], pulados: [], rbt12: null, anexo: 'II', aliquotaManual: null, precificacao: { margem: 0.25, comissao: 0.03, frete: 0, valorHora: 45 },
    // tabela de impostos e operações (no sistema instalado: servidor/fiscal-regras.js)
    linhas: [{ id: 'padrao', nome: 'Venda de móveis', operacaoId: '*', uf: '*', destino: '*', inicio: '2000-01-01', fim: '', csosn: '102', creditoAliq: null, pisCofinsCst: '49' }],
    operacoes: [{ id: 'venda', nome: 'Venda de móveis', naturezaOperacao: 'Venda de moveis de fabricacao propria', cfopInterna: '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: true }],
    listas: { csosn: { '101': 'Com permissão de crédito de ICMS (cliente que revende ou industrializa)', '102': 'Sem permissão de crédito (padrão)', '103': 'Isenção do ICMS para a faixa de receita bruta', '300': 'Imune', '400': 'Não tributada pelo Simples Nacional' },
      pisCofins: { '49': 'Outras operações de saída (padrão do Simples)', '99': 'Outras operações', '07': 'Operação isenta', '08': 'Sem incidência' }, destinos: { '*': 'Qualquer cliente', consumidor: 'Consumidor final', contribuinte: 'Contribuinte que revende ou industrializa' },
      ufs: ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'] } };
  var ANEXO2 = [[180000, 0.045, 0], [360000, 0.078, 5940], [720000, 0.1, 13860], [1800000, 0.112, 22500], [3600000, 0.147, 85500], [4800000, 0.3, 720000]];
  function mesDe(d) { return String(d || '').slice(0, 7); }
  function resumoFin(mes) {
    var porMes = {};
    Object.keys(cache.projetos).forEach(function (k) { (cache.projetos[k].parcelas || []).forEach(function (x) { if (x.pagoEm) porMes[mesDe(x.pagoEm)] = (porMes[mesDe(x.pagoEm)] || 0) + Number(x.valor || 0); }); });
    var sug = 0, a = Number(mes.slice(0, 4)), mm = Number(mes.slice(5, 7));
    for (var i = 1; i <= 12; i++) { var d = new Date(a, mm - 1 - i, 1); sug += porMes[d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')] || 0; }
    sug = Math.max(Math.round(sug * 100) / 100, 286000); // a demonstração tem poucos meses de histórico
    var rb = fiscalCfg.rbt12 != null ? fiscalCfg.rbt12 : sug, f = ANEXO2.filter(function (x) { return rb <= x[0]; })[0] || ANEXO2[5];
    var al = fiscalCfg.anexo !== 'II' ? fiscalCfg.aliquotaManual : (rb > 0 ? (rb * f[1] - f[2]) / rb : 0.045), fat = Math.round((porMes[mes] || 0) * 100) / 100;
    var das = { mes: mes, anexo: fiscalCfg.anexo, rbt12: rb, rbt12Informado: fiscalCfg.rbt12 != null, sugestaoRbt12: sug, base: 'recebimentos', faturamentoMes: fat, aliquota: al, partilha: null, das: al == null ? null : Math.round(al * fat * 100) / 100, aviso: al == null ? 'Para o Anexo ' + fiscalCfg.anexo + ' o Klistocch não tem a tabela: informe a alíquota efetiva que o contador passar.' : '' };
    var q = fiscalCfg.precificacao, prec = al == null ? { disponivel: false } : { disponivel: true, fator: 1 / (1 - al - (q.fixos || 0) - q.margem - q.comissao - q.frete), fatorMinimo: 1 / (1 - al - (q.fixos || 0) - q.comissao - q.frete), aliquotaDas: al, margem: q.margem, comissao: q.comissao, frete: q.frete, fixos: q.fixos || 0, fixosInformado: q.fixos != null, fixosAuto: null, rt: 0, valorHora: q.valorHora != null ? q.valorHora : null };
    return { das: das, precificacao: prec };
  }
  function fiscalDemo(m, caminho, obj) {
    var mes = new Date().toISOString().slice(0, 7);
    if (caminho.indexOf('/api/financeiro/resumo') === 0) return resp(200, resumoFin((/mes=(\d{4}-\d{2})/.exec(caminho) || [])[1] || mes));
    if (caminho === '/api/financeiro/config') { ['rbt12', 'anexo', 'aliquotaManual', 'precificacao'].forEach(function (k) { if (obj[k] !== undefined) fiscalCfg[k] = obj[k]; }); return resp(200, resumoFin(obj.mes || mes)); }
    if (caminho === '/api/fiscal/config') { if (m === 'POST') ['emitente', 'serie', 'proximoNumero', 'ambiente', 'certificado', 'padroes', 'informacoesComplementares', 'responsavelTecnico', 'linhas', 'operacoes'].forEach(function (k) { if (obj[k] !== undefined) fiscalCfg[k] = obj[k]; }); return resp(200, Object.assign({ certificados: clone(certs) }, clone(fiscalCfg))); }
    if (caminho === '/api/fiscal/status') return resp(200, { cStat: '107', xMotivo: 'Servico em Operacao', emOperacao: true, ambiente: fiscalCfg.ambiente });
    if (caminho === '/api/fiscal/rascunho' || caminho === '/api/fiscal/emitir') {
      var p = cache.projetos[obj.projetoId]; if (!p) return resp(404, { erro: 'nao_encontrado', mensagem: 'Projeto não encontrado.' });
      var c = cache.clientes[p.clienteId] || {}, doc = String(c.cpfCnpj || '').replace(/\D/g, ''), prob = [];
      if (!doc) prob.push('Cadastre o CPF do cliente.');
      if (!c.cep || !c.bairro) prob.push('Complete o endereço do cliente (rua e número, bairro, cidade, UF e CEP).');
      var nm = String(p.nome || '').toLowerCase(), ncm = /cozinha/.test(nm) ? '94034000' : /dormit|quarto|closet|guarda/.test(nm) ? '94035000' : '94036000';
      var aj = (obj.ajustes && obj.ajustes.item) || {}, aa = obj.ajustes || {}, its = Array.isArray(aa.itens) && aa.itens.length ? aa.itens : null;
      var bruto = its ? its.reduce(function (t, x) { return t + Math.round((Number(x.quantidade) || 1) * (Number(x.valorUnitario) || 0) * 100); }, 0) / 100 : (aj.valor ? Number(aj.valor) : Number(p.valor || 0));
      var desc = Number(aa.desconto) || 0, fre = Number(aa.frete) || 0, valor = Math.round((bruto - desc + fre) * 100) / 100;
      var uf = c.uf || 'PR', ie = c.indIe != null && c.indIe !== '' ? Number(c.indIe) : (c.tipoPessoa === 'PJ' && c.rgIe && !/isent/i.test(c.rgIe) ? 1 : 9);
      var cfop = uf === 'PR' ? '5101' : ie === 1 ? '6101' : '6107', mot = uf === 'PR' ? 'Cliente no PR, mesma UF da empresa: venda dentro do estado (CFOP 5101).' : ie === 1 ? 'Cliente em ' + uf + ' com inscrição estadual: venda para outro estado a contribuinte (CFOP 6101).' : 'Cliente em ' + uf + ' sem inscrição estadual (não contribuinte): venda para outro estado a não contribuinte (CFOP 6107).';
      var parc = (p.parcelas || []).map(function (x, i) { return { numero: i + 1, vencimento: x.vence < dia(0) ? dia(0) : x.vence, valor: x.valor, tipo: x.tipo, paga: !!x.pagoEm }; });
      if (Math.round(parc.reduce(function (t, x) { return t + x.valor; }, 0) * 100) !== Math.round(valor * 100)) parc = [];
      if (caminho === '/api/fiscal/rascunho') return resp(200, { projetoId: p.id, ambiente: fiscalCfg.ambiente, serie: 1, proximoNumero: fiscalCfg.proximoNumero, emitente: { razaoSocial: fiscalCfg.emitente.razaoSocial, cnpj: fiscalCfg.emitente.cnpj, ie: fiscalCfg.emitente.ie },
        destinatario: { nome: c.nome || '', tipo: c.tipoPessoa === 'PJ' ? 'PJ' : 'PF', documento: doc, endereco: { logradouro: c.endereco || '', numero: '', bairro: c.bairro || '', municipio: c.cidade || 'Curitiba', uf: c.uf || 'PR', codMunicipio: '4106902', cep: c.cep || '' } },
        item: { descricao: (aj.descricao || [p.nome, p.material].filter(Boolean).join(' - ')), ncm: aj.ncm || ncm, cfop: cfop, csosn: '102', valor: its ? valor : bruto }, parcelas: parc, meioPagamento: parc.length ? '15' : '01',
        itens: its ? its.map(function (x) { return { descricao: x.descricao, ncm: x.ncm || ncm, quantidade: x.quantidade || 1, valorUnitario: x.valorUnitario }; }) : null,
        desconto: desc, frete: fre, totais: { produtos: bruto, desconto: desc, frete: fre, valorNota: valor }, cfop: { cfop: cfop, automatico: cfop, motivo: mot }, idDest: uf === 'PR' ? 1 : 2,
        linha: { id: 'padrao', nome: 'Venda de móveis', csosn: '102', pisCofinsCst: '49', inicio: '2000-01-01', fim: '' }, operacoes: [{ id: 'venda', nome: 'Venda de móveis', padrao: true }], operacao: { id: 'venda', nome: 'Venda de móveis' },
        explicacao: ['Regra de impostos usada: "Venda de móveis" (vale de 01/01/2000 sem data de fim).', 'CFOP ' + cfop + ': ' + mot, 'ICMS: Simples Nacional, CSOSN 102 (sem permissão de crédito). O ICMS não é destacado na nota: ele está dentro do DAS.', 'PIS/COFINS: CST 49, sem base nem valor na nota (no Simples eles também estão no DAS).'],
        meios: { '01': 'Dinheiro', '03': 'Cartão de crédito', '04': 'Cartão de débito', '15': 'Boleto', '17': 'PIX', '99': 'Outros' }, informacoesComplementares: fiscalCfg.informacoesComplementares, problemas: prob,
        avisos: ['Demonstração: a nota não é enviada à SEFAZ. No sistema instalado ela sai pelo provedor (Focus NFe ou Nuvem Fiscal), que fala com a SEFAZ do estado da empresa.'], pisCofinsCst: '49' });
      if (prob.length) return resp(422, { erro: 'dados', mensagem: prob[0] });
      var num = fiscalCfg.proximoNumero++, ch = chaveFalsa(num);
      var nf = { id: ch, projetoId: p.id, clienteId: p.clienteId, numero: num, serie: 1, ambiente: fiscalCfg.ambiente, status: 'autorizada', cStat: '100', xMotivo: 'Autorizado o uso da NF-e', protocolo: '1412600' + String(num).padStart(8, '0'),
        emitidaEm: new Date().toISOString(), valor: valor, destinatario: c.nome, itens: [{ descricao: p.nome, ncm: ncm, cfop: '5101', csosn: '102', valor: valor }], parcelas: parc, meioPagamento: '15', xmlArquivo: ch + '.xml', eventos: [] };
      escrever('set', 'notasFiscais', ch, nf);
      return resp(200, clone(nf));
    }
    var n = cache.notasFiscais[obj.chave];
    if (!n) return resp(404, { erro: 'nao_encontrado', mensagem: 'Nota não encontrada.' });
    if (caminho === '/api/fiscal/consultar') return resp(200, clone(n));
    if (caminho === '/api/fiscal/cancelar' || caminho === '/api/fiscal/cce') {
      var txt = String(obj.justificativa || obj.correcao || '').trim();
      if (txt.length < 15) return resp(422, { erro: 'texto', mensagem: 'Escreva pelo menos 15 letras.' });
      var canc = caminho === '/api/fiscal/cancelar', seq = (n.eventos || []).filter(function (e) { return e.tipo === 'cce'; }).length + 1;
      var ev = canc ? { tipo: 'cancelamento', em: new Date().toISOString(), justificativa: txt, cStat: '135' } : { tipo: 'cce', sequencia: seq, em: new Date().toISOString(), correcao: txt, cStat: '135' };
      escrever('update', 'notasFiscais', n.id, canc ? { status: 'cancelada', eventos: (n.eventos || []).concat([ev]) } : { eventos: (n.eventos || []).concat([ev]) });
      return resp(200, clone(cache.notasFiscais[n.id]));
    }
    return resp(404, { erro: 'rota' });
  }
  function danfeDemo(ch) {
    var n = cache.notasFiscais[ch]; if (!n) return;
    var w = window.open('', '_blank'); if (!w) return;
    w.document.write('<!doctype html><meta charset="utf-8"><title>DANFE de demonstração</title><body style="font:14px sans-serif;max-width:720px;margin:24px auto;padding:0 16px">' +
      '<h2>DANFE · NF-e nº ' + n.numero + ' (demonstração)</h2><p>' + (n.status === 'cancelada' ? '<b style="color:#b00">NOTA CANCELADA</b><br>' : '') + 'Valor: R$ ' + n.valor.toFixed(2).replace('.', ',') + '<br>Protocolo: ' + n.protocolo + '</p>' +
      '<p>No sistema instalado, aqui abre o DANFE completo gerado do XML autorizado pela SEFAZ, pronto para imprimir ou salvar em PDF.</p></body>');
    w.document.close();
  }

  var nfeDemo = { ligado: true, cnpj: '11222333000181', uf: 'PR', ambiente: 'producao', certificado: 'sicoob-klistocch', ultimo: { xMotivo: 'Documento localizado' },
    ultimaRodada: { em: new Date(Date.now() - 50 * 60000).toISOString() }, proxima: new Date(Date.now() + 10 * 60000).toISOString(), aguardandoXml: 1, errosCiencia: [], assinaturaDisponivel: true };
  window.KlNet = { done: function () { }, achou: function () { }, agora: function () { notificar(); }, api: api, url: function (p) { return p; }, danfe: danfeDemo,
    online: function () { return true; }, novaChave: function () { return 'demo' + novoId() + novoId(); }, pendente: function () { return false; }, naFila: function () { return 0; },
    enviar: function (arq) { var ext = (String(arq.name).split('.').pop() || '').toLowerCase(), id = 'demo-' + novoId() + '.' + ext; fotosNovas[id] = URL.createObjectURL(arq); return resp(200, { id: id, nome: arq.name, tipo: ext, tamanho: arq.size, enviadoEm: dia(0) }); },
    enviarAxiordos: function () { return resp(409, { erro: 'demo', mensagem: 'Na demonstração não dá para guardar o projeto do Axiordos. No sistema instalado, cada envio vira uma versão guardada.' }); },
    texto: function () { return resp(422, { erro: 'demo', mensagem: 'Na demonstração as notas já vêm prontas. No sistema instalado, o XML é lido e os itens entram na hora.' }); },
    arquivo: function () { } };

  // ---------- capacidades entregues ao programa ----------
  var caps = { db: db, user: { can: function () { return Promise.resolve(true); } }, assets: assets };
  // o visualizador do Claude reserva window.claude; a demonstração usa um nome próprio
  window.KL_CAPS = { use: function (n) { return Promise.resolve(caps[n] || null); } };
  try { window.claude = window.KL_CAPS; } catch (e) { }

  // ---------- faixa da demonstração ----------
  function faixa() {
    var b = document.createElement('div');
    b.id = 'demo-faixa';
    b.innerHTML = '<span class="demo-tag">Demonstração</span><span class="demo-txt">Dados fictícios. O que você mudar fica só nesta aba.</span>' +
      '<span class="demo-sp"></span>' +
      '<button type="button" id="demo-modo"><span class="l">' + (CAMPO ? 'Ver o sistema do escritório' : 'Ver o app do marceneiro') + '</span><span class="c">' + (CAMPO ? 'Escritório' : 'App da obra') + '</span></button>' +
      '<button type="button" id="demo-zera" title="Volta aos dados de exemplo"><span class="l">Recomeçar</span><span class="c">Zerar</span></button>';
    document.body.appendChild(b);
    document.body.classList.add('com-demo');
    if (CAMPO) document.body.classList.add('demo-celular');
    document.getElementById('demo-modo').onclick = function () {
      try { localStorage.setItem('kl_tab', CAMPO ? 'inicio' : 'campo'); } catch (e) { }
      location.hash = CAMPO ? '' : 'campo'; location.reload();
    };
    document.getElementById('demo-zera').onclick = function () { try { sessionStorage.removeItem(CHAVE); } catch (e) { } location.reload(); };
  }
  if (document.body) faixa(); else document.addEventListener('DOMContentLoaded', faixa);
})();
