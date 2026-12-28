'use strict';
// Rotinas do porteiro (servidor/rotinas.js: ocupado e próxima tarefa) e o horário da empresa (servidor/fuso.js).
// calcular: cada regra, os limites e as coleções estranhas. Fuso: num processo filho com TZ de Manaus, no modo do
// porteiro (hora da empresa) e fora dele (sempre Brasília). Fiscal: sefaz.agoraBrasilia() não muda com o TZ da máquina.
// Os filhos são encerrados pelo spawnSync (com timeout), mesmo quando um teste falha.
// Uso: node tools/teste-rotinas.js
const path = require('path');
const { spawnSync } = require('child_process');
const { test } = require('node:test');
const assert = require('node:assert');
const { calcular } = require('../servidor/rotinas');

const RAIZ = path.join(__dirname, '..', 'servidor');
const MIN = 60 * 1000, HORA = 60 * MIN, DIA = 24 * HORA;
// 15/01/2026 15:00 UTC = 12:00 em Brasília (dia 15)
const AG = Date.UTC(2026, 0, 15, 15, 0);
const iso = (ms) => new Date(ms).toISOString();
const base = (extra) => Object.assign({ agora: AG }, extra || {});
const NADA = { ocupado: false, proximaTarefa: null };

// roda um trecho num processo filho com o TZ dado (e o porteiro ligado ou não); devolve as linhas da saída
function filho(codigo, tz, porteiro) {
  const env = Object.assign({}, process.env, { TZ: tz });
  delete env.KLISTOCCH_PORTEIRO;
  delete env.KLISTOCCH_NUVEM;
  if (porteiro) env.KLISTOCCH_PORTEIRO = '1';
  const r = spawnSync(process.execPath, ['-e', codigo], { env, input: '', timeout: 20000, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('processo filho falhou: ' + String(r.stderr || '').split('\n').slice(0, 3).join(' | ').slice(0, 300));
  return r.stdout.trim().split('\n');
}

// ---------- calcular ----------

test('sem nada: livre e sem tarefa; sem argumento ou com lixo, não lança', () => {
  assert.deepStrictEqual(calcular(base()), NADA);
  assert.deepStrictEqual(calcular(), NADA);
  assert.deepStrictEqual(calcular(null), NADA);
  const lixo = base({ notasFiscais: { a: null, b: 'x', c: 5, d: [] }, projetos: { p: null, q: { parcelas: 'x' } },
    compromissos: [null, 3], aprovacoes: null, nfe: 'x', cobrancaPronta: true, whatsappAtivo: true });
  assert.deepStrictEqual(calcular(lixo), NADA);
});

test('ocupado: cada trabalho em andamento segura o servidor ligado', () => {
  for (const campo of ['emAndamento', 'consultandoReceita', 'verificandoBoletos', 'backupRodando', 'whatsappOcupado']) {
    const e = base({ [campo]: campo === 'emAndamento' ? 1 : true });
    assert.deepStrictEqual(calcular(e), { ocupado: true, proximaTarefa: null }, campo);
  }
  assert.deepStrictEqual(calcular(base({ emAndamento: 0 })), NADA);
});

test('nota enviando: ocupada nos 15 min; depois confere a cada 10 min até 2 dias', () => {
  const nota = (idade, extra) => Object.assign({ id: 'n1', provedor: 'focus', status: 'enviando', emitidaEm: iso(AG - idade) }, extra);
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n1: nota(14 * MIN) } })), { ocupado: true, proximaTarefa: null });
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n1: nota(15 * MIN) } })), { ocupado: false, proximaTarefa: iso(AG + 10 * MIN) });
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n1: nota(2 * DIA - MIN) } })), { ocupado: false, proximaTarefa: iso(AG + 10 * MIN) });
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n1: nota(2 * DIA) } })), NADA);
  // sem provedor (emissão fora do provedor): não é trabalho do servidor
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n1: nota(MIN, { provedor: '' }) } })), NADA);
});

test('nota autorizada ou cancelada sem XML: tenta de hora em hora por 7 dias', () => {
  const nota = (status, idade, extra) => Object.assign({ id: 'n2', status, faltaXml: true, emitidaEm: iso(AG - idade) }, extra);
  const esperado = { ocupado: false, proximaTarefa: iso(AG + HORA) };
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n2: nota('autorizada', DIA) } })), esperado);
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n2: nota('cancelada', DIA) } })), esperado);
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n2: nota('autorizada', 7 * DIA - MIN) } })), esperado);
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n2: nota('autorizada', 7 * DIA) } })), NADA);
  assert.deepStrictEqual(calcular(base({ notasFiscais: { n2: nota('autorizada', DIA, { faltaXml: false }) } })), NADA);
});

test('NF-e ligada: espera o aguardarAte se for em até 24 h; senão, uma hora', () => {
  const nfe = (estado) => ({ ligado: true, estado });
  const em = (e) => calcular(base({ nfe: e })).proximaTarefa;
  assert.strictEqual(em(nfe({})), iso(AG + HORA), 'sem aguardarAte');
  assert.strictEqual(em(nfe({ aguardarAte: iso(AG + 30 * MIN) })), iso(AG + 30 * MIN), 'ISO futuro');
  assert.strictEqual(em(nfe({ aguardarAte: AG + 2 * HORA })), iso(AG + 2 * HORA), 'ms futuro');
  assert.strictEqual(em(nfe({ aguardarAte: iso(AG + 25 * HORA) })), iso(AG + HORA), 'mais de 24 h: uma hora');
  assert.strictEqual(em(nfe({ aguardarAte: iso(AG - HORA) })), iso(AG + HORA), 'já passou: uma hora');
  assert.strictEqual(em(nfe({ aguardarAte: 'não é data' })), iso(AG + HORA), 'lixo: uma hora');
  assert.deepStrictEqual(calcular(base({ nfe: { ligado: false, estado: { aguardarAte: iso(AG + HORA) } } })), NADA);
});

test('cobranças: confere a cada 3 h a partir da última verificação, com boleto em aberto', () => {
  const projetos = (status, id = 'c1') => ({ p1: { parcelas: [{ cobranca: { id, status } }] } });
  const ate = (extra) => calcular(base(Object.assign({ cobrancaPronta: true, projetos: projetos('pendente') }, extra)));
  assert.deepStrictEqual(ate({ ultimaVerificacaoMs: AG - HORA }), { ocupado: false, proximaTarefa: iso(AG + 2 * HORA) });
  assert.deepStrictEqual(ate({ ultimaVerificacaoMs: 0 }), { ocupado: false, proximaTarefa: iso(AG + 3 * HORA) });
  assert.deepStrictEqual(calcular(base({ cobrancaPronta: false, projetos: projetos('pendente') })), NADA);
  assert.deepStrictEqual(calcular(base({ cobrancaPronta: true, projetos: projetos('paga') })), NADA);
  assert.deepStrictEqual(calcular(base({ cobrancaPronta: true, projetos: projetos('cancelada') })), NADA);
  assert.deepStrictEqual(calcular(base({ cobrancaPronta: true, projetos: projetos('pendente', '') })), NADA);
});

test('o menor prazo vence, e nenhum sai antes de 1 min', () => {
  const e = base({ nfe: { ligado: true }, cobrancaPronta: true, projetos: { p: { parcelas: [{ cobranca: { id: 'c', status: 'x' } }] } } });
  assert.strictEqual(calcular(e).proximaTarefa, iso(AG + HORA), 'nfe (1 h) antes da cobrança (3 h)');
  // a última verificação foi há quase 3 h: o próximo prazo cairia em 10 s; sai em 1 min
  const perto = base({ cobrancaPronta: true, ultimaVerificacaoMs: AG - 3 * HORA + 10000, projetos: { p: { parcelas: [{ cobranca: { id: 'c', status: 'x' } }] } } });
  assert.strictEqual(calcular(perto).proximaTarefa, iso(AG + MIN));
});

test('visita técnica (com WhatsApp ligado): lembrete de dia futuro e pergunta de 7 dias atrás ou de hoje', () => {
  // hoje em Brasília é 15/01/2026
  const com = (compromisso, whatsappAtivo = true) => calcular(base({ whatsappAtivo, compromissos: { k: compromisso } })).proximaTarefa;
  const h = iso(AG + HORA);
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-16' }), h, 'lembrete ainda não feito');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-16', lembreteEm: iso(AG) }), null, 'lembrete já feito');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-16' }, false), null, 'WhatsApp desligado');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-16', cancelado: true }), null, 'cancelada');
  assert.strictEqual(com({ tipo: 'outra', data: '2026-01-16' }), null, 'não é visita técnica');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-08', solicitacaoId: 's1' }), h, 'pergunta: 7 dias atrás');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-15', solicitacaoId: 's1' }), h, 'pergunta: hoje');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-07', solicitacaoId: 's1' }), null, 'pergunta: 8 dias atrás');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-08', solicitacaoId: 's1', perguntouProjetoEm: iso(AG) }), null, 'pergunta já feita');
  assert.strictEqual(com({ tipo: 'visita_tecnica', data: '2026-01-08' }), null, 'passada sem pedido de origem');
  // o dia é o de Brasília, não o de UTC: 02:00 de 15/01 UTC ainda é 14/01 em Brasília, então 15/01 é dia futuro
  const madrugada = calcular({ agora: Date.UTC(2026, 0, 15, 2, 0), whatsappAtivo: true,
    compromissos: { k: { tipo: 'visita_tecnica', data: '2026-01-15' } } });
  assert.strictEqual(madrugada.proximaTarefa, iso(Date.UTC(2026, 0, 15, 2, 0) + HORA));
});

test('aprovação pendente da atendente: ocupa por 7 dias, só com o WhatsApp ligado', () => {
  const ap = (status, idade) => ({ aprovacoes: { a1: { status, criadaEm: iso(AG - idade) } } });
  assert.deepStrictEqual(calcular(base(Object.assign({ whatsappAtivo: true }, ap('pendente', 7 * DIA - HORA)))), { ocupado: true, proximaTarefa: null });
  assert.deepStrictEqual(calcular(base(Object.assign({ whatsappAtivo: true }, ap('pendente', 7 * DIA)))), NADA);
  assert.deepStrictEqual(calcular(base(Object.assign({ whatsappAtivo: true }, ap('decidida', HORA)))), NADA);
  assert.deepStrictEqual(calcular(base(Object.assign({ whatsappAtivo: false }, ap('pendente', HORA)))), NADA);
});

// ---------- fuso ----------

test('fuso fora do porteiro: sempre Brasília, mesmo com o relógio da máquina em Manaus', () => {
  const codigo = "const f = require(" + JSON.stringify(path.join(RAIZ, 'fuso.js')) + ");" +
    "console.log(f.local(Date.UTC(2026,0,15,15,0)).toISOString());" +
    "console.log(f.local(Date.UTC(2026,0,15,2,0)).toISOString());";
  const [a, b] = filho(codigo, 'America/Manaus', false);
  assert.strictEqual(a, '2026-01-15T12:00:00.000Z');
  assert.strictEqual(b, '2026-01-14T23:00:00.000Z');
});

test('fuso no porteiro: hora da empresa pelo TZ (Manaus −4 h; São Paulo −3 h)', () => {
  const codigo = "const f = require(" + JSON.stringify(path.join(RAIZ, 'fuso.js')) + ");" +
    "console.log(f.local(Date.UTC(2026,0,15,15,0)).toISOString());" +
    "console.log(f.local(Date.UTC(2026,0,15,2,0)).toISOString());" +
    "console.log(require(" + JSON.stringify(path.join(RAIZ, 'whatsapp', 'atendente.js')) + ")" +
    ".brasilia(new Date(Date.UTC(2026,0,15,15,0))).hora);";
  const [a, b, hora] = filho(codigo, 'America/Manaus', true);
  assert.strictEqual(a, '2026-01-15T11:00:00.000Z');
  assert.strictEqual(b, '2026-01-14T22:00:00.000Z');
  assert.strictEqual(hora, '11:00', 'a atendente lê a hora de Manaus no porteiro');
  const [c] = filho(codigo, 'America/Sao_Paulo', true);
  assert.strictEqual(c, '2026-01-15T12:00:00.000Z', 'São Paulo no porteiro: −3 h');
});

test('fiscal: sefaz.agoraBrasilia() dá o mesmo com TZ de Manaus e de São Paulo, dentro e fora do porteiro', () => {
  const codigo = "const s = require(" + JSON.stringify(path.join(RAIZ, 'sefaz.js')) + ");" +
    "Date.now = () => " + AG + ";console.log(s.agoraBrasilia());";
  const sp = filho(codigo, 'America/Sao_Paulo', false)[0];
  assert.strictEqual(sp, '2026-01-15T12:00:00-03:00');
  assert.strictEqual(filho(codigo, 'America/Manaus', false)[0], sp);
  assert.strictEqual(filho(codigo, 'America/Manaus', true)[0], sp);
});
