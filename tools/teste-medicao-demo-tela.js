// Demonstração da medição (contrato M5, rodada R2): exemplos novos (porta com conflito, Despensa excluída, p4 sem cômodo),
// conferir, desfazer e apagar com cada erro, excluir e restaurar, e nenhum campo de controle gravado no documento.
// Não usa servidor: a página é a demonstração (tools/demo.js) aberta como arquivo; tudo passa por KL_CAPS.use('db') e KlNet.api.
// Precisa do Playwright (não entra no CI, que não tem navegador): sem ele, diz NÃO EXECUTADO e sai com 0.
// Navegador: KL_CHROME=/caminho/do/chrome se o Playwright não trouxer o seu.
// Uso: node tools/teste-medicao-demo-tela.js
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

let playwright = null;
try { playwright = require('playwright'); } catch (e) { console.log('NÃO EXECUTADO: Playwright não instalado.'); process.exit(0); }
const RAIZ = path.join(__dirname, '..');
let falhas = 0;
const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'PASSOU ' : 'FALHOU ') + n + (!c && x !== undefined ? ' → ' + String(x).slice(0, 400) : '')); };

// a demonstração gerada pelo tools/demo.js, como arquivo (sem servidor)
function geraDemo(tmp) {
  const demo = path.join(tmp, 'demo.html');
  execFileSync(process.execPath, [path.join(RAIZ, 'tools/demo.js'), demo], { stdio: 'ignore' });
  return demo;
}

async function abre(browser, arquivo) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', (e) => erros.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto('file://' + arquivo);
  await page.waitForFunction(() => window.KlNet && window.KL_CAPS, null, { timeout: 15000 });
  return { ctx, page, erros };
}

// leitura e escrita dentro da página, pelo mesmo banco que o programa usa
const colecao = (page) => page.evaluate(async () => {
  const db = await window.KL_CAPS.use('db');
  return new Promise((res) => {
    const off = db.collection('medicoes').onSnapshot((s) => { off(); res(s.docs.map((d) => Object.assign({ id: d.id }, d.data()))); });
  });
});
const doc = (page, id) => page.evaluate(async (id) => {
  const db = await window.KL_CAPS.use('db');
  return new Promise((res) => {
    const off = db.collection('medicoes').doc(id).onSnapshot((d) => { off(); res(d.exists ? Object.assign({ id: id }, d.data()) : null); });
  });
}, id);
const escreve = (page, id, dados) => page.evaluate(async ([id, dados]) => {
  const db = await window.KL_CAPS.use('db');
  await db.collection('medicoes').doc(id).update(dados);
}, [id, dados]);
const chama = (page, m, caminho, obj) => page.evaluate(([m, caminho, obj]) => window.KlNet.api(m, caminho, obj), [m, caminho, obj]);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'm5-r2-'));
  const demo = geraDemo(tmp);
  const browser = await playwright.chromium.launch(process.env.KL_CHROME ? { executablePath: process.env.KL_CHROME } : {});
  const bloco = async (nome, fn) => {
    const { ctx, page, erros } = await abre(browser, demo);
    try { await fn(page); ok(nome + ' sem erro de JavaScript', erros.length === 0, erros.join(' | ')); }
    catch (e) { falhas++; console.log('FALHOU execução do bloco ' + nome + ': ' + String(e.message).slice(0, 300)); }
    finally { await ctx.close(); }
  };
  try {
    // Z1: exemplos da demonstração
    await bloco('Z1', async (page) => {
      const lista = await colecao(page);
      const cozinha = await doc(page, 'cozinhamed');
      const porta = cozinha && cozinha.i_vaopor01;
      ok('Z1 todo cômodo ganha v 1', lista.length > 0 && lista.every((d) => d.v === 1), JSON.stringify(lista.map((d) => [d.id, d.v])));
      ok('Z1 porta da Cozinha: altura 2100, rev 2', !!porta && porta.altura === 2100 && porta.rev === 2, JSON.stringify(porta));
      ok('Z1 porta: origem da altura é de João, no aparelho de demonstração', !!porta && !!porta.origem && !!porta.origem.altura && porta.origem.altura.por === 'João' && porta.origem.altura.aparelho === 'demoaparelho0001' && porta.origem.altura.rev === 2, JSON.stringify(porta && porta.origem));
      ok('Z1 porta: Maria tem 2050 em antes, medido antes do de João', !!porta && Array.isArray(porta.antes) && porta.antes.length === 1 && porta.antes[0].campo === 'altura' && porta.antes[0].valor === 2050 && porta.antes[0].por === 'Maria' && porta.antes[0].em < porta.origem.altura.em, JSON.stringify(porta && porta.antes));
      const dep = await doc(page, 'despensad3');
      ok('Z1 Despensa: nome, ordem 3, excluída por Maria, não chegou depois', !!dep && dep.nome === 'Despensa' && dep.ordem === 3 && dep.excluido === true && dep.excluidoPor === 'Maria' && typeof dep.excluidoEm === 'string' && dep.chegouDepois === false, JSON.stringify(dep));
      ok('Z1 Despensa: quatro paredes, a A com 1800', !!dep && dep.paredes === 'ficha' && dep.forma === 'quatro' && !!dep.i_parede_a && dep.i_parede_a.comp === 1800, JSON.stringify(dep && dep.i_parede_a));
      ok('Z1 nenhum cômodo do p4', !lista.some((d) => d.projetoId === 'p4'));
    });

    // Z2: resolvido, e a volta sozinha só com mudança de valor
    await bloco('Z2', async (page) => {
      const conf = await chama(page, 'POST', '/api/medicao/conferir', { id: 'cozinhamed', v: 1, ressalvas: [{ conta: 'Conflito da porta', texto: 'Porta a confirmar com o cliente' }] });
      ok('Z2 Cozinha conferida com ressalva', conf.status === 200 && conf.json.estado === 'conferida', JSON.stringify(conf));
      await escreve(page, 'cozinhamed', { i_vaopor01: { resolvido: ['altura'] } });
      let d = await doc(page, 'cozinhamed');
      ok('Z2 resolvido tira a altura de antes (lista vazia some)', !!d.i_vaopor01 && d.i_vaopor01.antes === undefined, JSON.stringify(d.i_vaopor01));
      ok('Z2 resolvido não grava o campo resolvido', !!d.i_vaopor01 && !('resolvido' in d.i_vaopor01), JSON.stringify(d.i_vaopor01));
      ok('Z2 resolvido sem mudar valor não desfaz a conferência', d.estado === 'conferida' && !!d.conferencia, d.estado);
      await escreve(page, 'cozinhamed', { i_vaopor01: { altura: 2100 } });
      d = await doc(page, 'cozinhamed');
      ok('Z2 mesmo valor (2100) não desfaz: compara valor, não presença', d.estado === 'conferida', d.estado);
      await escreve(page, 'cozinhamed', { i_vaopor01: { altura: 2080 } });
      d = await doc(page, 'cozinhamed');
      const ult = Array.isArray(d.historico) ? d.historico[d.historico.length - 1] : null;
      ok('Z2 mudar a altura volta para não conferida, sem conferencia', d.estado === 'nao_conferida' && !d.conferencia, JSON.stringify({ estado: d.estado, conferencia: d.conferencia }));
      ok('Z2 a volta fica no histórico com quem mudou e o motivo Medida', !!ult && ult.o === 'voltou' && ult.por === 'Demonstração' && ult.motivo === 'Medida', JSON.stringify(ult));
    });

    // Z3: conferir, desfazer e apagar, com cada erro da lista
    await bloco('Z3', async (page) => {
      const nao = await chama(page, 'POST', '/api/medicao/conferir', { id: 'nao_existe', v: 1, ressalvas: [] });
      ok('Z3 conferir cômodo que não existe: 404', nao.status === 404 && nao.json.erro === 'nao_encontrado' && nao.json.mensagem === 'Cômodo não encontrado.', JSON.stringify(nao));
      const exc = await chama(page, 'POST', '/api/medicao/conferir', { id: 'despensad3', v: 1, ressalvas: [] });
      ok('Z3 conferir cômodo excluído: 404', exc.status === 404 && exc.json.erro === 'nao_encontrado', JSON.stringify(exc));
      const sem = await chama(page, 'POST', '/api/medicao/conferir', { id: 'salamedid2', v: 1, ressalvas: [] });
      ok('Z3 conferir sem altura: 422 incompleta', sem.status === 422 && sem.json.erro === 'incompleta' && sem.json.mensagem === 'Falta medir: pelo menos uma altura.', JSON.stringify(sem));
      const vers = await chama(page, 'POST', '/api/medicao/conferir', { id: 'cozinhamed', v: 99, ressalvas: [] });
      ok('Z3 conferir com v antigo: 409 versao', vers.status === 409 && vers.json.erro === 'versao' && vers.json.mensagem === 'A ficha mudou. Confira de novo.', JSON.stringify(vers));
      const v1 = (await doc(page, 'cozinhamed')).v;
      const conf = await chama(page, 'POST', '/api/medicao/conferir', { id: 'cozinhamed', v: v1, ressalvas: [{ conta: 'Conflito da porta', texto: 'Porta a confirmar com o cliente' }] });
      ok('Z3 conferir certo: 200 com ok, id, estado e a medição', conf.status === 200 && conf.json.ok === true && conf.json.id === 'cozinhamed' && conf.json.estado === 'conferida' && !!conf.json.medicao, JSON.stringify(conf));
      let d = await doc(page, 'cozinhamed');
      ok('Z3 conferência: por Demonstração, com a ressalva, e a linha conferiu', d.estado === 'conferida' && d.conferencia && d.conferencia.por === 'Demonstração' && d.conferencia.ressalvas.length === 1 && d.historico[d.historico.length - 1].o === 'conferiu', JSON.stringify(d.conferencia));
      const semMotivo = await chama(page, 'POST', '/api/medicao/desfazer', { id: 'cozinhamed', v: d.v, motivo: '' });
      ok('Z3 desfazer sem motivo: 422 motivo', semMotivo.status === 422 && semMotivo.json.erro === 'motivo' && semMotivo.json.mensagem === 'Diga o motivo para desfazer a conferência.', JSON.stringify(semMotivo));
      const des = await chama(page, 'POST', '/api/medicao/desfazer', { id: 'cozinhamed', v: d.v, motivo: 'Medida a refazer' });
      ok('Z3 desfazer com motivo: 200 e volta para não conferida', des.status === 200 && des.json.estado === 'nao_conferida', JSON.stringify(des));
      d = await doc(page, 'cozinhamed');
      const ultDes = d.historico[d.historico.length - 1];
      ok('Z3 desfazer deixa a linha desfez com o motivo', d.estado === 'nao_conferida' && ultDes.o === 'desfez' && ultDes.motivo === 'Medida a refazer', JSON.stringify(ultDes));
      const apVers = await chama(page, 'POST', '/api/medicao/apagar', { id: 'despensad3', v: 99 });
      ok('Z3 apagar com v antigo: 409 versao', apVers.status === 409 && apVers.json.erro === 'versao' && apVers.json.mensagem === 'A ficha mudou. Confira de novo.', JSON.stringify(apVers));
      const apNao = await chama(page, 'POST', '/api/medicao/apagar', { id: 'nao_existe', v: 1 });
      ok('Z3 apagar cômodo que não existe: 404', apNao.status === 404 && apNao.json.erro === 'nao_encontrado', JSON.stringify(apNao));
      const ap = await chama(page, 'POST', '/api/medicao/apagar', { id: 'despensad3', v: 1 });
      ok('Z3 apagar aceita o excluído: 200 e o documento sai', ap.status === 200 && ap.json.ok === true && ap.json.id === 'despensad3' && (await doc(page, 'despensad3')) === null, JSON.stringify(ap));
    });

    // Z4: excluir e restaurar
    await bloco('Z4', async (page) => {
      await escreve(page, 'salamedid2', { excluido: true });
      let d = await doc(page, 'salamedid2');
      ok('Z4 excluir: marca excluído, por Demonstração, com a hora', d.excluido === true && d.excluidoPor === 'Demonstração' && typeof d.excluidoEm === 'string' && d.excluidoEm.length > 0, JSON.stringify(d));
      const exc = await chama(page, 'POST', '/api/medicao/conferir', { id: 'salamedid2', v: d.v, ressalvas: [] });
      ok('Z4 cômodo excluído não confere: 404', exc.status === 404, JSON.stringify(exc));
      await escreve(page, 'salamedid2', { excluido: false });
      d = await doc(page, 'salamedid2');
      ok('Z4 restaurar: tira excluido, excluidoEm, excluidoPor e chegouDepois', d.excluido === undefined && d.excluidoEm === undefined && d.excluidoPor === undefined && d.chegouDepois === undefined, JSON.stringify(d));
    });

    // Z5: campos de controle nunca ficam no documento
    await bloco('Z5', async (page) => {
      await escreve(page, 'cozinhamed', { revVista: 2, aparelho: 'demoaparelho0002', vistos: ['i_parede_a'], i_pontom01: { tipo: 'luz', revVista: 1, aparelho: 'demoaparelho0002', resolvido: ['tipo'], vistos: [1] } });
      const lista = await colecao(page);
      const CONTROLE = ['revVista', 'aparelho', 'resolvido', 'vistos'];
      const suja = [];
      lista.forEach((d) => {
        Object.keys(d).forEach((k) => {
          if (CONTROLE.indexOf(k) >= 0) suja.push(d.id + '.' + k);
          if (k.indexOf('i_') === 0 && d[k] && typeof d[k] === 'object') Object.keys(d[k]).forEach((f) => { if (CONTROLE.indexOf(f) >= 0) suja.push(d.id + '.' + k + '.' + f); });
        });
      });
      ok('Z5 nenhum documento guarda revVista, aparelho, resolvido ou vistos', suja.length === 0, suja.join(', '));
      const cozinha = await doc(page, 'cozinhamed');
      ok('Z5 a troca de tipo passou (luz) e o rev do item subiu', cozinha.i_pontom01.tipo === 'luz' && cozinha.i_pontom01.rev >= 1, JSON.stringify(cozinha.i_pontom01));
    });
  } finally {
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(falhas ? falhas + ' falha(s)' : 'todos os casos desta rodada passaram');
  process.exit(falhas ? 1 : 0);
})().catch((e) => { console.log('FALHOU: ' + e.message); process.exit(1); });
