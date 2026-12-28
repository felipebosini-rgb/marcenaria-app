'use strict';
/*
 * Testes do servidor da ficha de medição (M1): sobe o servidor de verdade em pasta temporária e confere a gravação por
 * /api/op, as rotas /api/medicao, as fotos, o celular da obra, a exclusão do projeto, a queda, a importação e o tamanho.
 * Uso: node tools/teste-medicao-servidor.js servidor
 * Saída: uma linha por teste (ok/FALHOU); código 1 se algum falhar. Fecha os servidores e apaga as pastas no fim.
 */
const crypto = require('crypto');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const PASTA = path.resolve(process.argv[2] || path.join(RAIZ, 'servidor'));
const esp = (ms) => new Promise((ok) => setTimeout(ok, ms));
const falhas = [];
const pastas = [];
const servidores = [];
// porta sorteada a partir de 20900: duas rodadas em paralelo não brigam pela mesma porta
let porta = 20900 + Math.floor(Math.random() * 1000);
let chN = 0;
const chave = () => 'op' + (++chN).toString(16).padStart(24, '0');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const mid = (n) => 'm' + String(n).padStart(9, '0');
const M1 = mid(1), M2 = mid(2), M3 = mid(3), M4 = mid(4), M5 = mid(5), M6 = mid(6), M7 = mid(7), M8 = mid(8), M9 = mid(9), M10 = mid(10);
const CAMPO = { 'x-chave': '222222' };

function confere(nome, ok, detalhe) {
  console.log((ok ? 'ok    ' : 'FALHOU ') + nome + (ok ? '' : ' — ' + String(detalhe).slice(0, 400)));
  if (!ok) falhas.push(nome);
}
const novaPasta = () => { const p = fs.mkdtempSync(path.join(os.tmpdir(), 'kl-medicao-')); pastas.push(p); return p; };
async function roda(nome, fn) { try { await fn(); } catch (e) { confere(nome + ' (execução)', false, (e && e.stack) || e); } }

// ---------- pedido HTTP (o Content-Type da foto vem do teste) ----------
function rede(porta, metodo, caminho, corpo, headers, deFora) {
  return new Promise((ok) => {
    const h = Object.assign({}, headers || {});
    let b = null;
    if (Buffer.isBuffer(corpo)) { b = corpo; if (!h['content-type']) h['content-type'] = 'application/octet-stream'; }
    else if (corpo !== undefined) { b = Buffer.from(JSON.stringify(corpo)); h['content-type'] = 'application/json'; }
    if (b) h['content-length'] = b.length;
    // deFora: sai por 127.0.0.2, que o servidor não trata como o próprio computador (o celular da obra entra só com a chave)
    const opc = { host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: h };
    if (deFora) opc.localAddress = '127.0.0.2';
    const rq = http.request(opc, (rs) => {
      const partes = []; rs.on('data', (c) => partes.push(c));
      rs.on('end', () => {
        const t = Buffer.concat(partes).toString('utf8');
        let j = null; try { j = JSON.parse(t); } catch (e) { j = null; }
        ok({ s: rs.statusCode, j, t, h: rs.headers });
      });
    });
    rq.on('error', (e) => ok({ s: 0, j: null, t: e.message, h: {} }));
    rq.end(b || undefined);
  });
}
const pedido = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h, false);
const deFora = (s, metodo, caminho, corpo, h) => rede(s.porta, metodo, caminho, corpo, h, true);

// ---------- servidor ligado de verdade ----------
async function liga(dados) {
  const p0 = porta++;
  fs.writeFileSync(path.join(dados, 'config.json'), JSON.stringify({ porta: p0, chave: '111111', chaveCampo: '222222' }));
  const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env: Object.assign({}, process.env, { KLISTOCCH_DADOS: dados, KLISTOCCH_SEM_NAVEGADOR: '1' }) });
  let log = ''; proc.stdout.on('data', (d) => { log += d; }); proc.stderr.on('data', (d) => { log += d; });
  let saiu = null, morreu = false; proc.on('exit', (c) => { saiu = c; morreu = true; });
  const s = { porta: p0, proc, saiu: () => (morreu ? (saiu === null ? 'sinal' : saiu) : null) };
  servidores.push(s);
  for (let i = 0; i < 100; i++) {
    await esp(50);
    if (morreu) throw new Error('o servidor fechou: ' + log);
    const m = /localhost:(\d+)/.exec(log);
    if (m) { s.porta = Number(m[1]); return s; }
  }
  throw new Error('o servidor não ligou: ' + log);
}
function desliga(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(s.saiu()); s.proc.once('exit', (c) => ok(c)); s.proc.kill('SIGTERM'); });
}
function matar(s) {
  return new Promise((ok) => { if (s.saiu() !== null) return ok(); s.proc.once('exit', () => ok()); s.proc.kill('SIGKILL'); });
}

// ---------- auxiliares de leitura e de gravação ----------
const todos = async (s) => (await pedido(s, 'GET', '/api/all')).j;
async function medicoesDe(s) { const j = await todos(s); return (j && j.cols && j.cols.medicoes) || {}; }
async function docM(s, id) { return (await medicoesDe(s))[id] || null; }
const op = (s, coll, id, opr, data, k) => pedido(s, 'POST', '/api/op', { coll, id, op: opr, data }, k ? { 'x-op': k } : undefined);
const opM = (s, id, opr, data, k) => op(s, 'medicoes', id, opr, data, k);
// a revisão que a tela viu do item, com o aparelho: sem isso a gravação conta como não vista e vira conflito
async function itemVisto(s, id, item, campos) {
  const d = await docM(s, id);
  return { [item]: Object.assign(campos, { revVista: d[item].rev, aparelho: 'aparelhoteste1' }) };
}
async function sobeFoto(s) { const r = await pedido(s, 'POST', '/api/foto', PNG, { 'content-type': 'image/png' }); return r.j && r.j.id; }

// cômodo com as medidas que fecham: paredes A-D, diagonais 4410 e 4348 (a prova fecha com tolerância de 5 mm)
const FECHA = () => ({
  i_parede_a: { t: 'parede', comp: 3520 }, i_parede_b: { t: 'parede', comp: 2610 },
  i_parede_c: { t: 'parede', comp: 3520 }, i_parede_d: { t: 'parede', comp: 2600 },
  i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
  i_alt00001: { t: 'altura', comp: 2700 },
  i_vao00001: { t: 'vao', tipo: 'porta', parede: 'A', abre: 'esquerda', dist: 300, largura: 800, altura: 2100, peitoril: 0 },
});
const cru = (projetoId, nome, extra) => Object.assign({ projetoId, nome, paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'acabadas', piso: 'acabado' } }, extra || {});
const comodo = (projetoId, nome, extra) => cru(projetoId, nome, Object.assign({}, FECHA(), extra || {}));

// ---------- grupos ----------
async function principal() {
  const dados = novaPasta();
  let s = await liga(dados);
  const st = {};

  await roda('preparo', async () => {
    await op(s, 'projetos', 'p1', 'set', { nome: 'Cozinha', status: 'producao' });
    await op(s, 'projetos', 'p2', 'set', { nome: 'Sala', status: 'producao' });
    st.fA = await sobeFoto(s); st.fB = await sobeFoto(s); st.fC = await sobeFoto(s);
    st.fD = await sobeFoto(s); st.fE = await sobeFoto(s); st.fG = await sobeFoto(s);
    st.fH = await sobeFoto(s); st.fI = await sobeFoto(s); st.fJ = await sobeFoto(s); st.fK = await sobeFoto(s);
    if (![st.fA, st.fB, st.fC, st.fD, st.fE, st.fG, st.fH, st.fI, st.fJ, st.fK].every(Boolean)) throw new Error('upload de foto falhou');
    // foto de projeto: fA só do projeto 1; fC é compartilhada pelo projeto 1 e pelo projeto 2 (que será excluído); fI só do projeto 2
    await op(s, 'projetos', 'p1', 'update', { fotos: [st.fA, st.fC] });
    await op(s, 'projetos', 'p2', 'update', { fotos: [st.fC, st.fI] });
  });

  await roda('criar e campos que a tela manda e o servidor ignora', async () => {
    const antes = (await todos(s)).seq;
    const r = await opM(s, M1, 'set', comodo('p1', 'Cozinha', {
      estado: 'conferida', criadoPor: 'forjado', criadoEm: '2000-01-01T00:00:00.000Z', v: 1,
      i_alt00001: { t: 'altura', comp: 2700, rev: 99, por: 'forjado', em: '2000-01-01T00:00:00.000Z' },
    }), chave());
    confere('criar: 200 e v igual ao número da gravação', r.s === 200 && r.j && r.j.v === r.j.seq && r.j.v > antes, r.s + ' ' + r.t);
    const d = await docM(s, M1);
    confere('criar: estado, autor e data vêm do servidor', !!d && d.estado === 'nao_conferida' && d.criadoPor === 'Computador do sistema' && d.criadoEm !== '2000-01-01T00:00:00.000Z',
      JSON.stringify(d && { estado: d.estado, criadoPor: d.criadoPor, criadoEm: d.criadoEm }));
    confere('criar: rev, em e por do item vêm do servidor', !!d && d.i_alt00001.rev === 1 && d.i_alt00001.por === 'Computador do sistema' &&
      typeof d.i_alt00001.em === 'string' && d.i_alt00001.em !== '2000-01-01T00:00:00.000Z', JSON.stringify(d && d.i_alt00001));
    const ch = await pedido(s, 'GET', '/api/changes?since=' + antes);
    confere('criar: a coleção aparece em /api/all e a mudança em /api/changes', !!d && (ch.j.ops || []).some((o) => o.coll === 'medicoes' && o.id === M1), ch.t.slice(0, 300));
  });

  await roda('chave de operação: repetida, sem mudança e depois de matar (SIGKILL) e religar', async () => {
    const k1 = chave();
    const r1 = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2750 }), k1);
    const r2 = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2750 }), k1);
    confere('mesma chave duas vezes: grava uma vez, mesma resposta, X-Op-Repetida', r1.s === 200 && r2.s === 200 && r2.h['x-op-repetida'] === '1' && r2.j.v === r1.j.v && r2.j.seq === r1.j.seq, r2.t);
    const v0 = (await docM(s, M1)).v;
    const k2 = chave();
    const r3 = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2750 }), k2);
    confere('gravação sem mudança: 200 e v do documento igual', r3.s === 200 && r3.j.v === v0 && (await docM(s, M1)).v === v0, r3.t);
    await matar(s);
    s = await liga(dados);
    const r4 = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2750 }), k2);
    confere('gravação sem mudança: a chave volta depois de matar e religar (X-Op-Repetida, mesmo v)', r4.s === 200 && r4.h['x-op-repetida'] === '1' && r4.j.v === v0, r4.s + ' ' + r4.t);
    const r5 = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2770 }), chave());
    confere('depois de religar, uma gravação seguinte funciona', r5.s === 200 && r5.j.v > v0, r5.s + ' ' + r5.t);
  });

  await roda('dois aparelhos: itens diferentes ficam; mesma medida, vale o último e o outro vai para antes', async () => {
    const d0 = await docM(s, M1);
    const rA = await opM(s, M1, 'update', { i_alt00001: { t: 'altura', comp: 2800, revVista: d0.i_alt00001.rev, aparelho: 'aparelhoaaa1' } }, chave());
    const rB = await opM(s, M1, 'update', { i_vao00001: { t: 'vao', largura: 900, revVista: d0.i_vao00001.rev, aparelho: 'aparelhobbb2' } }, chave());
    const d1 = await docM(s, M1);
    confere('itens diferentes com a mesma revisão vista: os dois valem, sem conflito',
      rA.s === 200 && rB.s === 200 && d1.i_alt00001.comp === 2800 && d1.i_vao00001.largura === 900 && !(d1.i_alt00001.antes || []).length && !(d1.i_vao00001.antes || []).length,
      JSON.stringify([rA.t, rB.t]));
    // mesma medida num cômodo próprio (M10): dois aparelhos mudam o mesmo comp com a mesma revisão vista
    await opM(s, M10, 'set', comodo('p1', 'Quarto 2'), chave());
    const d10 = await docM(s, M10);
    const rA2 = await opM(s, M10, 'update', { i_parede_a: { t: 'parede', comp: 3522, revVista: d10.i_parede_a.rev, aparelho: 'aparelhoaaa1' } }, chave());
    const rB2 = await opM(s, M10, 'update', { i_parede_a: { t: 'parede', comp: 3518, revVista: d10.i_parede_a.rev, aparelho: 'aparelhobbb2' } }, chave());
    const d11 = await docM(s, M10);
    const antesA = (d11.i_parede_a.antes || []).find((l) => l.campo === 'comp' && l.valor === 3522);
    confere('mesma medida: vale o último (3518) e o outro (3522) fica em antes', rA2.s === 200 && rB2.s === 200 && d11.i_parede_a.comp === 3518 && !!antesA, JSON.stringify(d11.i_parede_a));
    const rq10 = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M10, v: d11.v, ressalvas: [] });
    confere('mesma medida: conferir sem ressalva dá 422 com a conta conflito:i_parede_a', rq10.s === 422 && rq10.j.erro === 'ressalva' && (rq10.j.contas || []).includes('conflito:i_parede_a'), rq10.t);
  });

  await roda('recusas: set mantém itens; delete 403; update sem documento 404; projeto 422; id 400; medida decimal 422', async () => {
    const r0 = await opM(s, M1, 'set', { projetoId: 'p1', nome: 'Cozinha' }, chave());
    const d = await docM(s, M1);
    confere('set em documento existente não apaga item', r0.s === 200 && !!d && !!d.i_parede_a && !!d.i_diagonal_2_4 && !!d.i_vao00001, JSON.stringify(Object.keys(d || {})));
    const rd = await opM(s, M1, 'delete');
    confere('delete por /api/op: 403', rd.s === 403 && rd.j && rd.j.erro === 'medicao_apagar', rd.t);
    const ru = await opM(s, mid(99), 'update', { nome: 'x' });
    confere('update em documento inexistente: 404', ru.s === 404 && ru.j.erro === 'nao_encontrado', ru.t);
    const rp = await opM(s, mid(50), 'set', comodo('nope', 'X'));
    confere('projeto inexistente: 422', rp.s === 422 && rp.j.erro === 'projeto', rp.t);
    for (const id of ['__proto__', 'X', 'ABCDEFGHIJ']) {
      const ri = await opM(s, id, 'set', comodo('p1', 'X'));
      confere('id fora do formato (' + id + '): 400', ri.s === 400 && ri.j.erro === 'op', ri.t);
    }
    confere('o servidor segue de pé depois dos ids ruins', (await pedido(s, 'GET', '/api/saude')).s === 200, '');
    const rdec = await opM(s, M1, 'update', { i_parede_a: { t: 'parede', comp: 3520.5 } });
    confere('medida decimal: 422 com a mensagem do campo', rdec.s === 422 && rdec.j.erro === 'medida' && /comp/.test(rdec.j.mensagem || ''), rdec.t);
  });

  await roda('rotas de conferência: id bem formado que não existe dá 404; id mal formado dá 400', async () => {
    // formato bom, cômodo inexistente: 404 nas três ações (chaves novas, sem gravar)
    for (const id of ['nao-existe-1', '__proto__']) {
      const rc = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id, v: 1, ressalvas: [] });
      confere('conferir id inexistente (' + id + '): 404 nao_encontrado', rc.s === 404 && !!rc.j && rc.j.erro === 'nao_encontrado', rc.t);
      const rd = await pedido(s, 'POST', '/api/medicao/desfazer', { chave: chave(), id, motivo: 'teste' });
      confere('desfazer id inexistente (' + id + '): 404 nao_encontrado', rd.s === 404 && !!rd.j && rd.j.erro === 'nao_encontrado', rd.t);
      const ra = await pedido(s, 'POST', '/api/medicao/apagar', { chave: chave(), id, v: 1 });
      confere('apagar id inexistente (' + id + '): 404 nao_encontrado', ra.s === 404 && !!ra.j && ra.j.erro === 'nao_encontrado', ra.t);
    }
    // formato ruim (ponto, barra, vazio, número, mais de 64): 400 pedido nas três ações
    for (const id of ['a.b', 'a/b', '', 12345, 'x'.repeat(65)]) {
      for (const [rota, corpo] of [['conferir', { v: 1, ressalvas: [] }], ['desfazer', { motivo: 'teste' }], ['apagar', { v: 1 }]]) {
        const r = await pedido(s, 'POST', '/api/medicao/' + rota, Object.assign({ chave: chave(), id }, corpo));
        confere(rota + ' id mal formado (' + JSON.stringify(id).slice(0, 20) + '): 400 pedido', r.s === 400 && !!r.j && r.j.erro === 'pedido', r.t);
      }
    }
  });

  await roda('fotos: inexistente 422; em uso 409; apagada vai para a lixeira', async () => {
    const r1 = await opM(s, M1, 'update', { i_fot00001: { t: 'foto', foto: st.fB, legenda: 'Parede A' } }, chave());
    confere('foto enviada por /api/foto: 200', r1.s === 200, r1.t);
    const r2 = await opM(s, M1, 'update', { i_fot00002: { t: 'foto', foto: 'aaaaaaaaaaaaaaaa.png' } }, chave());
    confere('foto que não existe no servidor: 422', r2.s === 422 && r2.j.erro === 'foto', r2.t);
    const r3 = await pedido(s, 'DELETE', '/api/foto/' + st.fB);
    confere('DELETE /api/foto de foto em medição: 409 com a mensagem nova', r3.s === 409 && r3.j.mensagem === 'A foto ainda está em um projeto ou em uma medição.', r3.t);
    const r3b = await opM(s, M1, 'update', { i_fot00003: { t: 'foto', foto: st.fG, legenda: 'Fundo' } }, chave());
    confere('segunda foto na medição (para o celular): 200', r3b.s === 200, r3b.t);
    await opM(s, M1, 'update', await itemVisto(s, M1, 'i_fot00001', { t: 'foto', foto: st.fB, apagado: true }), chave());
    const r4 = await pedido(s, 'DELETE', '/api/foto/' + st.fB);
    const lixo = path.join(dados, 'fotos', 'lixeira');
    confere('item apagado: DELETE 200 e o arquivo na lixeira', r4.s === 200 && fs.existsSync(path.join(lixo, st.fB)) && !fs.existsSync(path.join(dados, 'fotos', st.fB)), r4.s + ' ' + r4.t);
  });

  await roda('conferir: contas, ressalva, versão, chave, tolerância, volta e desfazer', async () => {
    const d = await docM(s, M1);
    const rv = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M1, v: d.v - 1, ressalvas: [] });
    confere('conferir com versão antiga: 409', rv.s === 409 && rv.j.erro === 'versao', rv.t);
    const kc = chave();
    const rc = await pedido(s, 'POST', '/api/medicao/conferir', { chave: kc, id: M1, v: d.v, ressalvas: [] });
    confere('contas fechando: 200 e conferida', rc.s === 200 && rc.j.estado === 'conferida' && !!rc.j.medicao && rc.j.medicao.estado === 'conferida', rc.t);
    const rc2 = await pedido(s, 'POST', '/api/medicao/conferir', { chave: kc, id: M1, v: d.v, ressalvas: [] });
    confere('mesma chave de novo: mesma resposta', rc2.s === 200 && rc2.h['x-op-repetida'] === '1' && rc2.j.estado === rc.j.estado, rc2.t);
    const rx = await pedido(s, 'POST', '/api/medicao/desfazer', { chave: kc, id: M1, motivo: 'teste' });
    confere('chave usada em outro alvo: 409 chave_repetida', rx.s === 409 && rx.j.erro === 'chave_repetida', rx.t);

    await opM(s, M2, 'set', comodo('p1', 'Banheiro', { i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4600 } }));
    const dm2 = await docM(s, M2);
    const rq = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M2, v: dm2.v, ressalvas: [] });
    confere('diagonal que não fecha sem ressalva: 422 com a conta', rq.s === 422 && rq.j.erro === 'ressalva' && (rq.j.contas || []).includes('diagonal'), rq.t);
    const rq2 = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M2, v: dm2.v, ressalvas: [{ conta: 'diagonal', texto: 'Armário antigo no caminho.' }] });
    confere('com ressalva escrita: 200 e conferida com ressalva', rq2.s === 200 && rq2.j.estado === 'conferida_ressalva', rq2.t);

    const rm = await opM(s, M1, 'update', await itemVisto(s, M1, 'i_alt00001', { t: 'altura', comp: 2760 }), chave());
    const dm = await docM(s, M1);
    confere('medida mudou depois de conferir: volta para não conferida com a linha voltou', rm.s === 200 && dm.estado === 'nao_conferida' && dm.historico.slice(-1)[0].o === 'voltou', JSON.stringify(dm && dm.historico.slice(-1)));
    const dm3 = await docM(s, M1);
    await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M1, v: dm3.v, ressalvas: [] });
    const sem = await pedido(s, 'POST', '/api/medicao/desfazer', { chave: chave(), id: M1 });
    confere('desfazer sem motivo: 422 motivo', sem.s === 422 && sem.j.erro === 'motivo', sem.t);
    const com = await pedido(s, 'POST', '/api/medicao/desfazer', { chave: chave(), id: M1, motivo: 'Medida errada' });
    const dm4 = await docM(s, M1);
    confere('desfazer com motivo: 200 e volta para não conferida', com.s === 200 && com.j.estado === 'nao_conferida' && dm4.estado === 'nao_conferida' && dm4.historico.slice(-1)[0].o === 'desfez', com.t);

    // tolerância vinda da configuração: parede B 2601 pede ressalva com 5 mm e não pede com 6 mm
    await opM(s, M3, 'set', comodo('p1', 'Lavabo', { i_parede_b: { t: 'parede', comp: 2601 } }));
    const dm5 = await docM(s, M3);
    const t5 = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M3, v: dm5.v, ressalvas: [] });
    confere('tolerância padrão (5 mm): parede B 2601 pede ressalva', t5.s === 422 && (t5.j.contas || []).includes('diagonal'), t5.t);
    const cfgR = await op(s, 'config', 'geral', 'update', { medicaoTolerancia: 6 }, chave());
    const t6 = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M3, v: dm5.v, ressalvas: [] });
    confere('tolerância 6 na configuração: sem ressalva, conferida', cfgR.s === 200 && t6.s === 200 && t6.j.estado === 'conferida', cfgR.t + ' ' + t6.t);
  });

  await roda('celular da obra: sem medição nas rotas, no /api/op, nas fotos e nas listas', async () => {
    const v1 = (await docM(s, M1)).v;
    const rs = [
      await deFora(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: M1, v: v1, ressalvas: [] }, CAMPO),
      await deFora(s, 'POST', '/api/medicao/desfazer', { chave: chave(), id: M1, motivo: 'x' }, CAMPO),
      await deFora(s, 'POST', '/api/medicao/apagar', { chave: chave(), id: M1, v: v1 }, CAMPO),
    ];
    confere('celular: conferir, desfazer e apagar dão 403', rs.every((r) => r.s === 403), rs.map((r) => r.s).join(','));
    const ro = await deFora(s, 'POST', '/api/op', { coll: 'medicoes', id: M1, op: 'update', data: { nome: 'x' } }, CAMPO);
    confere('celular: /api/op em medicoes dá 403', ro.s === 403, ro.s + ' ' + ro.t);
    // o celular não vê a lista de mudanças de medicoes: lê o seq, o escritório grava na medição e pede a partir dele
    const seqCh = (await todos(s)).seq;
    const rf1 = await opM(s, M1, 'update', { i_fot00004: { t: 'foto', foto: st.fA, legenda: 'Projeto' } }, chave());
    const rf2 = await opM(s, M1, 'update', { i_fot00005: { t: 'foto', foto: st.fH, legenda: 'Antiga' } }, chave());
    await opM(s, M1, 'update', await itemVisto(s, M1, 'i_fot00005', { t: 'foto', foto: st.fH, apagado: true }), chave());
    confere('medição com foto do projeto e foto de item que vai ser apagado: 200', rf1.s === 200 && rf2.s === 200, rf1.t + ' ' + rf2.t);
    const bM = await deFora(s, 'GET', '/blob/' + st.fG, undefined, CAMPO);
    confere('celular: foto só de medição não sai (403)', bM.s === 403, bM.s);
    const bPM = await deFora(s, 'GET', '/blob/' + st.fA, undefined, CAMPO);
    confere('celular: foto de projeto que também está numa medição sai (200)', bPM.s === 200, bPM.s);
    const bAp = await deFora(s, 'GET', '/blob/' + st.fH, undefined, CAMPO);
    confere('celular: foto só de item apagado de medição, com o arquivo em fotos/: 403', fs.existsSync(path.join(dados, 'fotos', st.fH)) && bAp.s === 403, bAp.s);
    const bP = await deFora(s, 'GET', '/blob/' + st.fC, undefined, CAMPO);
    confere('celular: foto de projeto em produção continua saindo (200)', bP.s === 200, bP.s);
    const bE = await pedido(s, 'GET', '/blob/' + st.fG);
    confere('escritório vê a foto de medição (200)', bE.s === 200, bE.s);
    const ca = await deFora(s, 'GET', '/api/all', undefined, CAMPO);
    confere('celular: medicoes não vem em /api/all', ca.s === 200 && !(ca.j.cols && ca.j.cols.medicoes), ca.t.slice(0, 200));
    const cc = await deFora(s, 'GET', '/api/changes?since=0', undefined, CAMPO);
    confere('celular: medicoes não vem em /api/changes', cc.s === 200 && !(cc.j.ops || []).some((o) => o.coll === 'medicoes') && !(cc.j.cols && cc.j.cols.medicoes), cc.t.slice(0, 200));
    const cs = await deFora(s, 'GET', '/api/changes?since=' + seqCh, undefined, CAMPO);
    confere('celular: /api/changes desde o seq lido não traz a gravação de medicoes', cs.s === 200 && !(cs.j.ops || []).some((o) => o.coll === 'medicoes') && !(cs.j.cols && cs.j.cols.medicoes), cs.t.slice(0, 200));
    const es = await pedido(s, 'GET', '/api/changes?since=' + seqCh);
    confere('escritório: /api/changes desde o mesmo seq traz a gravação de medicoes', es.s === 200 && (es.j.ops || []).some((o) => o.coll === 'medicoes' && o.id === M1), es.t.slice(0, 200));
  });

  await roda('excluir projeto: cômodos (um excluído) saem no mesmo seq; fotos vão para a lixeira; foto em uso por outro projeto fica', async () => {
    await opM(s, M4, 'set', comodo('p2', 'Sala', { i_fot00001: { t: 'foto', foto: st.fC } }));
    await opM(s, M5, 'set', comodo('p2', 'Quarto', { i_fot00001: { t: 'foto', foto: st.fD }, i_fot00002: { t: 'foto', foto: st.fK } }));
    await opM(s, M5, 'update', await itemVisto(s, M5, 'i_fot00002', { t: 'foto', foto: st.fK, apagado: true }));
    await opM(s, M5, 'update', { excluido: true });
    // foto de cômodo excluído ainda segura o arquivo: DELETE /api/foto dá 409
    const rfx = await pedido(s, 'DELETE', '/api/foto/' + st.fD);
    confere('DELETE /api/foto de foto em cômodo excluído: 409', rfx.s === 409 && rfx.j.erro === 'em_uso', rfx.t);
    // foto do projeto 2 usada na medição do projeto 1: fica em fotos/ depois de excluir o projeto 2
    const rI = await opM(s, M1, 'update', { i_fot00006: { t: 'foto', foto: st.fI, legenda: 'Sala vizinha' } }, chave());
    confere('foto do projeto 2 numa medição do projeto 1: 200', rI.s === 200, rI.t);
    const rd = await op(s, 'projetos', 'p2', 'delete');
    const seqDel = rd.j && rd.j.seq;
    const med = await medicoesDe(s);
    confere('excluir projeto: os cômodos dele somem; o de outro projeto fica', rd.s === 200 && !med[M4] && !med[M5] && !!med[M1], rd.s + ' ' + rd.t);
    const ch = await pedido(s, 'GET', '/api/changes?since=' + (seqDel - 1));
    const apagados = (ch.j.ops || []).filter((o) => o.coll === 'medicoes' && o.seq === seqDel && o.doc === null).map((o) => o.id).sort();
    confere('excluir projeto: os dois cômodos saem no mesmo seq', JSON.stringify(apagados) === JSON.stringify([M4, M5].sort()), ch.t.slice(0, 300));
    const lixo = path.join(dados, 'fotos', 'lixeira');
    confere('excluir projeto: foto só do cômodo excluído vai para a lixeira', fs.existsSync(path.join(lixo, st.fD)), '');
    confere('excluir projeto: foto de item apagado (sem DELETE /api/foto) vai para a lixeira', fs.existsSync(path.join(lixo, st.fK)) && !fs.existsSync(path.join(dados, 'fotos', st.fK)), '');
    confere('excluir projeto: foto compartilhada com outro projeto fica', fs.existsSync(path.join(dados, 'fotos', st.fC)) && !fs.existsSync(path.join(lixo, st.fC)), '');
    confere('excluir projeto: foto do projeto excluído usada na medição de outro projeto fica', fs.existsSync(path.join(dados, 'fotos', st.fI)) && !fs.existsSync(path.join(lixo, st.fI)), '');
  });

  await roda('apagar de vez: versão, lixeira (inclusive foto de item apagado), gravação atrasada, outro computador', async () => {
    await opM(s, M6, 'set', comodo('p1', 'Lavanderia', { i_fot00001: { t: 'foto', foto: st.fE } }));
    await opM(s, M6, 'update', { i_fot00002: { t: 'foto', foto: st.fJ } }, chave());
    await opM(s, M6, 'update', await itemVisto(s, M6, 'i_fot00002', { t: 'foto', foto: st.fJ, apagado: true }), chave());
    const v6 = (await docM(s, M6)).v;
    const ra = await pedido(s, 'POST', '/api/medicao/apagar', { chave: chave(), id: M6, v: v6 - 1 });
    confere('apagar com versão antiga: 409 e o cômodo fica', ra.s === 409 && ra.j.erro === 'versao' && !!(await docM(s, M6)), ra.t);
    const ko = chave();
    const rb = await pedido(s, 'POST', '/api/medicao/apagar', { chave: ko, id: M6, v: v6 });
    const lixo = path.join(dados, 'fotos', 'lixeira');
    confere('apagar: 200, some, foto em uso vai para a lixeira', rb.s === 200 && rb.j.ok === true && !(await docM(s, M6)) && fs.existsSync(path.join(lixo, st.fE)), rb.t);
    confere('apagar: foto de item apagado (sem DELETE /api/foto) vai para a lixeira', fs.existsSync(path.join(lixo, st.fJ)) && !fs.existsSync(path.join(dados, 'fotos', st.fJ)), '');
    const rc = await pedido(s, 'POST', '/api/medicao/apagar', { chave: ko, id: M6, v: v6 });
    confere('apagar com a mesma chave: resposta guardada', rc.s === 200 && rc.h['x-op-repetida'] === '1', rc.t);
    const rg = await opM(s, M6, 'update', { nome: 'Atrasado' }, chave());
    confere('gravação atrasada depois de apagar: 404', rg.s === 404 && rg.j.erro === 'nao_encontrado', rg.t);
    const vM1 = (await docM(s, M1)).v;
    const rf = await deFora(s, 'POST', '/api/medicao/apagar', { chave: chave(), id: M1, v: vM1 }, { 'x-chave': '111111' });
    confere('apagar de outro computador com a chave do escritório: 403 so_admin', rf.s === 403 && rf.j.erro === 'so_admin', rf.t);
    confere('o cômodo do outro computador continua', !!(await docM(s, M1)), '');
  });

  await roda('tamanho: um cômodo de exemplo fica abaixo de 20 KB', async () => {
    const fotos = [];
    for (let i = 0; i < 6; i++) { const nome = crypto.randomBytes(8).toString('hex') + '.png'; fs.writeFileSync(path.join(dados, 'fotos', nome), PNG); fotos.push(nome); }
    const ex = {
      i_parede_a: { t: 'parede', comp: 3520, compBaixo: 3518, compAlto: 3522, obs: 'Parede da pia' },
      i_parede_b: { t: 'parede', comp: 2610 }, i_parede_c: { t: 'parede', comp: 3520 }, i_parede_d: { t: 'parede', comp: 2600 },
      i_diagonal_1_3: { t: 'diagonal', de: 1, ate: 3, comp: 4410 }, i_diagonal_2_4: { t: 'diagonal', de: 2, ate: 4, comp: 4348 },
      i_alt00001: { t: 'altura', comp: 2700, onde: 'Canto' }, i_alt00002: { t: 'altura', comp: 2680 }, i_alt00003: { t: 'altura', comp: 2720 },
      i_vao00001: { t: 'vao', tipo: 'porta', parede: 'A', abre: 'esquerda', dist: 300, largura: 800, altura: 2100, peitoril: 0 },
      i_vao00002: { t: 'vao', tipo: 'janela', parede: 'B', dist: 500, largura: 1200, altura: 1100, peitoril: 1000, resto: 910 },
      i_vao00003: { t: 'vao', tipo: 'vao', parede: 'C', dist: 200, largura: 900, altura: 2200 },
      i_vao00004: { t: 'vao', tipo: 'janela', parede: 'D', dist: 300, largura: 1000, altura: 1200, peitoril: 900 },
      i_obs00001: { t: 'obstaculo', desc: 'Pilar', parede: 'B', dist: 1000, largura: 400, alturaPiso: 0, altura: 2700, sai: 50 },
      i_obs00002: { t: 'obstaculo', desc: 'Viga', parede: 'D', dist: 200, largura: 300, alturaPiso: 2400, altura: 2700, sai: 80 },
      i_not00001: { t: 'nota', texto: 'Confirmar a posição da janela' }, i_not00002: { t: 'nota', texto: 'Cliente quer tomada extra' },
    };
    for (let i = 1; i <= 8; i++) ex['i_pto0000' + i] = { t: 'ponto', tipo: 'tomada', parede: 'A', obs: 'Atrás da pia', dist: 500, altura: 300 };
    for (let i = 0; i < 6; i++) ex['i_fot0000' + (i + 1)] = { t: 'foto', foto: fotos[i], legenda: 'Parede ' + 'ABCDEF'[i] };
    const rt = await opM(s, M7, 'set', cru('p1', 'Cômodo de exemplo', ex), chave());
    const doc7 = await docM(s, M7);
    const kb = Buffer.byteLength(JSON.stringify(doc7)) / 1024;
    console.log('      tamanho do cômodo de exemplo: ' + kb.toFixed(1) + ' KB');
    confere('tamanho: o cômodo de exemplo grava e fica abaixo de 20 KB', rt.s === 200 && kb < 20, rt.t.slice(0, 200) + ' ' + kb.toFixed(1) + ' KB');
  });

  await roda('registros de água e de gás: aceitos e voltam iguais; registro_luz recusado; ponto gas antigo continua gas', async () => {
    const ponto = (tipo) => ({ t: 'ponto', tipo, parede: 'A', dist: 600, altura: 1100 });
    const igual = (d, tipo) => !!d && !!d.i_reg00001 && d.i_reg00001.tipo === tipo && d.i_reg00001.parede === 'A' &&
      d.i_reg00001.dist === 600 && d.i_reg00001.altura === 1100;
    const ra = await opM(s, mid(11), 'set', comodo('p1', 'Registros', { i_reg00001: ponto('registro_agua') }), chave());
    const rg = await opM(s, mid(12), 'set', comodo('p1', 'Registros', { i_reg00001: ponto('registro_gas') }), chave());
    confere('registro de água: 200 e volta com tipo, parede A, dist 600 e altura 1100', ra.s === 200 && igual(await docM(s, mid(11)), 'registro_agua'), ra.t.slice(0, 200));
    confere('registro de gás: 200 e volta com tipo, parede A, dist 600 e altura 1100', rg.s === 200 && igual(await docM(s, mid(12)), 'registro_gas'), rg.t.slice(0, 200));
    const rl = await opM(s, mid(13), 'set', comodo('p1', 'Registros', { i_reg00001: ponto('registro_luz') }), chave());
    confere('registro_luz (tipo que não existe) continua recusado com 422', rl.s === 422 && rl.j && rl.j.erro === 'tipo', rl.t.slice(0, 200));
    const gas = await opM(s, mid(14), 'set', comodo('p1', 'Registros', { i_gas00001: { t: 'ponto', tipo: 'gas', parede: 'A', dist: 600 } }), chave());
    const rv = await opM(s, mid(14), 'update', await itemVisto(s, mid(14), 'i_gas00001', { altura: 1100 }), chave());
    const dg = await docM(s, mid(14));
    confere('ponto gas antigo recebe só a altura e continua gas', gas.s === 200 && rv.s === 200 && !!dg && dg.i_gas00001.tipo === 'gas' && dg.i_gas00001.altura === 1100,
      gas.t.slice(0, 120) + ' ' + rv.t.slice(0, 200));
  });

  await roda('tubulação (cano) no servidor: inválido não barra o resto; válido grava e arruma; sem cano não apaga; null tira', async () => {
    const id = mid(15);
    const r1 = await opM(s, id, 'set', comodo('p1', 'Canos', { i_cano0001: { t: 'ponto', tipo: 'tomada', parede: 'A', dist: 600, altura: 1100, cano: 'cima+diagonal' } }), chave());
    const d1 = await docM(s, id);
    confere('cano inválido na criação: 200, dist 600 e altura 1100 gravam, e o cano não entra', r1.s === 200 && !!d1 && d1.i_cano0001.dist === 600 && d1.i_cano0001.altura === 1100 && !('cano' in d1.i_cano0001), r1.t.slice(0, 200));
    const r2 = await opM(s, id, 'update', await itemVisto(s, id, 'i_cano0001', { cano: 'baixo+cima' }), chave());
    const d2 = await docM(s, id);
    confere('cano "baixo+cima": 200 e volta como "cima+baixo"', r2.s === 200 && !!d2 && d2.i_cano0001.cano === 'cima+baixo', r2.t.slice(0, 200));
    const r3 = await opM(s, id, 'update', await itemVisto(s, id, 'i_cano0001', { dist: 700 }), chave());
    const d3 = await docM(s, id);
    confere('gravação só de dist: 200, dist 700 e o cano continua', r3.s === 200 && !!d3 && d3.i_cano0001.dist === 700 && d3.i_cano0001.cano === 'cima+baixo', r3.t.slice(0, 200));
    const r4 = await opM(s, id, 'update', await itemVisto(s, id, 'i_cano0001', { cano: 'cima+diagonal' }), chave());
    const d4 = await docM(s, id);
    confere('cano inválido sozinho numa gravação: 200 e o cano continua "cima+baixo"', r4.s === 200 && !!d4 && d4.i_cano0001.cano === 'cima+baixo', r4.t.slice(0, 200));
    const r5 = await opM(s, id, 'update', await itemVisto(s, id, 'i_cano0001', { cano: null }), chave());
    const d5 = await docM(s, id);
    confere('cano null: 200 e tira o campo', r5.s === 200 && !!d5 && d5.i_cano0001.cano === undefined, r5.t.slice(0, 200));
  });

  await desliga(s);
}

async function importacao() {
  await roda('importar pelo /api/import (item null, item sem rev, foto com nome estranho): gravar, conferir e apagar, nada dá 500', async () => {
    const dados = novaPasta();
    const s = await liga(dados);
    const doc = Object.assign(FECHA(), {
      projetoId: 'p1', nome: 'Cômodo antigo', paredes: 'ficha', forma: 'quatro', acabamento: { paredes: 'acabadas', piso: 'acabado' },
      estado: 'nao_conferida', conferencia: null, historico: [], v: 3,
      i_parede_a: null,
      i_alt00001: { t: 'altura', comp: 2700 },
      i_fot00001: { t: 'foto', foto: 'foto estranha (1).png', legenda: 'Nome estranho' },
    });
    const imp = await pedido(s, 'POST', '/api/import', { cols: { projetos: { p1: { nome: 'Cozinha', v: 1 } }, medicoes: { 'comodo-antigo': doc } } });
    confere('importação do documento com id comodo-antigo: 200', imp.s === 200, imp.s + ' ' + imp.t.slice(0, 200));
    const r0 = await opM(s, 'comodo-novo', 'set', comodo('p1', 'Novo'), chave());
    confere('id novo fora do formato de 10 caracteres: 400', r0.s === 400 && r0.j.erro === 'op', r0.t);
    const r1 = await opM(s, 'comodo-antigo', 'update', { i_parede_a: { t: 'parede', comp: 3520 } }, chave());
    confere('item null importado: gravar dá 200', r1.s === 200, r1.s + ' ' + r1.t);
    const r2 = await opM(s, 'comodo-antigo', 'update', { i_alt00001: { t: 'altura', comp: 2750 } }, chave());
    confere('item sem rev importado: gravar dá 200', r2.s === 200, r2.s + ' ' + r2.t);
    const d = await docM(s, 'comodo-antigo');
    confere('importado: o item gravado tem rev do servidor e o valor novo', !!d && d.i_parede_a.rev === 1 && d.i_alt00001.comp === 2750, JSON.stringify(d && d.i_parede_a));
    const rc = await pedido(s, 'POST', '/api/medicao/conferir', { chave: chave(), id: 'comodo-antigo', v: d.v, ressalvas: [] });
    confere('importado: conferir dá 200 e estado conferida', rc.s === 200 && !!rc.j && rc.j.estado === 'conferida', rc.s + ' ' + rc.t.slice(0, 200));
    const dc = await docM(s, 'comodo-antigo');
    const ko = chave();
    const ra = await pedido(s, 'POST', '/api/medicao/apagar', { chave: ko, id: 'comodo-antigo', v: dc.v });
    confere('importado: apagar dá 200 e some', ra.s === 200 && !(await docM(s, 'comodo-antigo')), ra.s + ' ' + ra.t);
    const rr = await pedido(s, 'POST', '/api/medicao/apagar', { chave: ko, id: 'comodo-antigo', v: dc.v });
    confere('importado: repetir o apagar com a mesma chave dá 200 e X-Op-Repetida: 1', rr.s === 200 && rr.h['x-op-repetida'] === '1', rr.s + ' ' + rr.t);
    await desliga(s);
  });
}

async function queda() {
  await roda('queda (SIGKILL) logo depois de gravar: ao religar está tudo, inclusive a chave', async () => {
    const dados = novaPasta();
    let s = await liga(dados);
    await op(s, 'projetos', 'p1', 'set', { nome: 'Cozinha' });
    const k = chave();
    const corpo = cru('p1', 'Quarto', { i_parede_a: { t: 'parede', comp: 3000 } });
    const r = await opM(s, M8, 'set', corpo, k);
    confere('queda: gravação antes da queda: 200', r.s === 200, r.t);
    await matar(s);
    s = await liga(dados);
    const d = await docM(s, M8);
    confere('queda: o documento está lá depois de religar', !!d && !!d.i_parede_a && d.i_parede_a.comp === 3000, JSON.stringify(d && d.i_parede_a));
    const r2 = await opM(s, M8, 'set', corpo, k);
    confere('queda: a chave está guardada depois de religar', r2.s === 200 && r2.h['x-op-repetida'] === '1', r2.t);
    await desliga(s);
  });
}

async function nuvem() {
  const DOM = 'gestao.teste.com.br';
  const ligaNuvem = async (dados) => {
    const p0 = porta++;
    const env = Object.assign({}, process.env, {
      KLISTOCCH_NUVEM: '1', KLISTOCCH_DOMINIO: DOM, KLISTOCCH_CHAVE_MESTRA: 'chave-mestra-de-teste-com-mais-de-32-caracteres', KLISTOCCH_DADOS: dados, KLISTOCCH_CONFIAR_PROXY: '1',
      KLISTOCCH_ADMIN_USUARIO: 'felipe', KLISTOCCH_ADMIN_SENHA: 'senha-forte-123', KLISTOCCH_ADMIN_NOME: 'Felipe Teste', KLISTOCCH_BACKUP_DESTINO: 'nenhum',
      KLISTOCCH_SEM_NAVEGADOR: '1', KLISTOCCH_TRAVA_ESPERA_S: '3', KLISTOCCH_PORTA: String(p0),
    });
    const proc = spawn(process.execPath, [path.join(PASTA, 'server.js')], { env });
    let log = ''; proc.stdout.on('data', (x) => { log += x; }); proc.stderr.on('data', (x) => { log += x; });
    let saiu = null, morreu = false; proc.on('exit', (c) => { saiu = c; morreu = true; });
    const s = { porta: p0, proc, saiu: () => (morreu ? (saiu === null ? 'sinal' : saiu) : null) };
    servidores.push(s);
    for (let i = 0; i < 100; i++) {
      await esp(100);
      if (morreu) throw new Error('o servidor (nuvem) fechou: ' + log);
      const r = await nv(s, 'GET', '/api/saude');
      if (r.s === 200) return s;
    }
    throw new Error('o servidor (nuvem) não ligou: ' + log);
  };
  const nv = (s, metodo, caminho, corpo, cookie) => {
    const h = { host: DOM, origin: 'https://' + DOM, 'x-forwarded-proto': 'https', 'x-real-ip': '192.0.2.10' };
    if (cookie) h.cookie = cookie;
    return rede(s.porta, metodo, caminho, corpo, h, false);
  };
  const entra = async (s, usuario, senha) => {
    const r = await nv(s, 'POST', '/api/login', { usuario, senha });
    if (r.s !== 200) throw new Error('não entrou ' + usuario + ': ' + r.t);
    return String((r.h['set-cookie'] || [''])[0]).split(';')[0];
  };
  await roda('nuvem: apagar de vez só para administrador; criadoPor é o nome do usuário', async () => {
    const dados = novaPasta();
    const s = await ligaNuvem(dados);
    const adm = await entra(s, 'felipe', 'senha-forte-123');
    await nv(s, 'POST', '/api/usuarios', { nome: 'Ana', usuario: 'ana', senha: 'ana-senha-boa-1' }, adm);
    const ana = await entra(s, 'ana', 'ana-senha-boa-1');
    await nv(s, 'POST', '/api/op', { coll: 'projetos', id: 'p1', op: 'set', data: { nome: 'Cozinha' } }, adm);
    const rs = await nv(s, 'POST', '/api/op', { coll: 'medicoes', id: M1, op: 'set', data: cru('p1', 'Cozinha', {}) }, adm);
    confere('nuvem: administrador cria o cômodo', rs.s === 200, rs.t);
    const docAdm = (((await nv(s, 'GET', '/api/all', undefined, adm)).j.cols.medicoes || {})[M1]) || {};
    confere('nuvem: criadoPor é o nome do administrador (Felipe Teste)', docAdm.criadoPor === 'Felipe Teste', JSON.stringify({ criadoPor: docAdm.criadoPor }));
    const v = docAdm.v;
    const ra = await nv(s, 'POST', '/api/medicao/apagar', { chave: chave(), id: M1, v }, ana);
    confere('nuvem: usuário comum não apaga: 403 so_admin', ra.s === 403 && ra.j.erro === 'so_admin', ra.s + ' ' + ra.t);
    const rb = await nv(s, 'POST', '/api/medicao/apagar', { chave: chave(), id: M1, v }, adm);
    confere('nuvem: administrador apaga: 200', rb.s === 200 && rb.j.ok === true, rb.s + ' ' + rb.t);
    await desliga(s);
  });
}

async function main() {
  const inicio = Date.now();
  try {
    await principal();
    await importacao();
    await queda();
    await nuvem();
  } catch (e) {
    confere('execução', false, (e && e.stack) || e);
  } finally {
    for (const s of servidores) if (s.saiu() === null) await matar(s);
    for (const p of pastas) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (e) { /* segue */ } }
  }
  console.log('duração: ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s');
  if (falhas.length) {
    console.log('\n' + falhas.length + ' falha(s): ' + falhas.join(' | '));
    process.exitCode = 1;
    return;
  }
  console.log('\ntodos os testes passaram');
}

main();
