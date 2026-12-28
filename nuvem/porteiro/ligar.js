'use strict';
/*
 * Liga o porteiro da nuvem: um processo só, na frente de um servidor/server.js por empresa. Lê as variáveis, prepara
 * as pastas, confere a chave mestra com as chaves das empresas, liga as empresas e os avisos e só então ouve nas duas
 * portas.
 *  - Variáveis: PORTEIRO_DOMINIO, PORTEIRO_DADOS (caminho absoluto), KLISTOCCH_CHAVE_MESTRA (32 caracteres ou mais),
 *    PORTEIRO_PORTA (8080), PORTEIRO_PORTA_INTERNA (8081), KLISTOCCH_CLAUDE_CHAVE e KLISTOCCH_TRANSCRICAO_CHAVE
 *    (opcionais).
 *    Falta ou valor inválido: sai com 2 listando só os nomes, nunca os valores.
 *  - Pastas: <dados>/plataforma (empresas.json, travas.json, agenda.json, avisos/) e <dados>/empresas, 0700.
 *  - Um dono só: <dados>/plataforma/porteiro.trava recebe batida a cada 10 s. Quem chega espera a trava ficar velha
 *    (30 s sem batida) e, se não ficar em 45 s, sai com 3.
 *  - Sinal (SIGTERM ou SIGINT): para de aceitar, encerra os avisos e as empresas, solta a trava e sai com 0. Segundo
 *    sinal não repete. Erro sem tratamento: registra tipo e mensagem e segue ligado; antes de ouvir, sai com 1.
 *  - Chave mestra e chaves de IA saem de process.env assim que são lidas (só quando o ambiente é o do processo).
 *  - Uso: node nuvem/porteiro/ligar.js. Testes usam iniciar(env, extra), que devolve {portas, encerrar, partes}.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { criar: criarRegistro } = require('./empresas');
const { criarTentativas } = require('./limites');
const { criar: criarPorteiro } = require('./porteiro');
const { criar: criarProcessos } = require('./processos');
const { criar: criarAvisos } = require('./avisos');
const chaves = require('./chaves');
const { gravarArquivoSeguro } = require('../../servidor/arquivo');

const RAIZ = path.join(__dirname, '..', '..');
const OBRIGATORIAS = ['PORTEIRO_DOMINIO', 'PORTEIRO_DADOS', 'KLISTOCCH_CHAVE_MESTRA'];
const SEGREDOS_AMBIENTE = ['KLISTOCCH_CHAVE_MESTRA', 'KLISTOCCH_CLAUDE_CHAVE', 'KLISTOCCH_TRANSCRICAO_CHAVE'];
const TRAVA_BATIDA_MS = 10000;
const TRAVA_VELHA_MS = 30000;
const TRAVA_ESPERA_MS = 45000;
const RE_DOMINIO = /^[a-z0-9.-]+\.[a-z0-9.-]+$/;

function erroSaida(saida, mensagem) {
  const e = new Error(mensagem);
  e.saida = saida;
  return e;
}

// true se o caminho é a pasta ou está dentro dela (caminhos resolvidos: ".." e barras não enganam)
function dentroDe(caminho, pasta) {
  const rel = path.relative(path.resolve(pasta), path.resolve(caminho));
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function portaValida(texto) {
  return /^\d{1,5}$/.test(texto) && Number(texto) <= 65535;
}

// confere e lê a configuração. Erro: saída 2 com os nomes das variáveis (nunca os valores)
function lerConfig(env) {
  const ruins = [];
  for (const nome of OBRIGATORIAS) if (!env[nome]) ruins.push(nome);
  const dominio = env.PORTEIRO_DOMINIO || '';
  if (dominio && !RE_DOMINIO.test(dominio)) ruins.push('PORTEIRO_DOMINIO');
  const dados = env.PORTEIRO_DADOS || '';
  if (dados && !path.isAbsolute(dados)) ruins.push('PORTEIRO_DADOS');
  // a pasta de dados não pode estar no código (servidor/ ou web/): a empresa leria e gravaria no programa
  const codigo = [path.join(RAIZ, 'servidor'), path.join(RAIZ, 'web')];
  if (dados && path.isAbsolute(dados) && codigo.some((pasta) => dentroDe(dados, pasta))) ruins.push('PORTEIRO_DADOS');
  if (env.KLISTOCCH_CHAVE_MESTRA && !chaves.mestraOk(env.KLISTOCCH_CHAVE_MESTRA)) ruins.push('KLISTOCCH_CHAVE_MESTRA');
  const portas = { PORTEIRO_PORTA: 8080, PORTEIRO_PORTA_INTERNA: 8081 };
  for (const nome of Object.keys(portas)) {
    if (env[nome] === undefined || env[nome] === '') continue;
    if (portaValida(env[nome])) portas[nome] = Number(env[nome]);
    else ruins.push(nome);
  }
  if (ruins.length) {
    const nomes = [...new Set(ruins)].join(', ');
    throw erroSaida(2, 'Configuração do porteiro incompleta ou inválida: ' + nomes + '. Não ligo.');
  }
  return {
    dominio, dados, mestra: env.KLISTOCCH_CHAVE_MESTRA,
    portaPublica: portas.PORTEIRO_PORTA, portaInterna: portas.PORTEIRO_PORTA_INTERNA,
    claude: env.KLISTOCCH_CLAUDE_CHAVE || '', transcricao: env.KLISTOCCH_TRANSCRICAO_CHAVE || '',
  };
}

// trava da pasta de dados: espera a anterior ficar velha; devolve a função que a solta
function travar(arq, avisar) {
  const EU = crypto.randomBytes(8).toString('hex');
  const lerTrava = () => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return null; } };
  const bater = () => {
    try {
      gravarArquivoSeguro(arq, JSON.stringify({ dono: EU, host: os.hostname(), pid: process.pid, batida: Date.now() }));
    } catch (e) { avisar('Trava do porteiro não gravou (' + (e.code || 'erro') + ').'); }
  };
  const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const ate = Date.now() + TRAVA_ESPERA_MS;
  for (;;) {
    const t = lerTrava();
    if (!t || Date.now() - Number(t.batida || 0) > TRAVA_VELHA_MS) {
      bater();
      dormir(200);
      const depois = lerTrava();
      if (depois && depois.dono === EU) break; // outro chegou junto e ganhou: espera de novo
    }
    if (Date.now() > ate) {
      throw erroSaida(3, 'Outro porteiro está usando esta pasta de dados. Pare o outro antes de ligar este.');
    }
    dormir(1000);
  }
  const tmr = setInterval(bater, TRAVA_BATIDA_MS);
  tmr.unref();
  return () => {
    clearInterval(tmr);
    const t = lerTrava();
    if (t && t.dono === EU) { try { fs.unlinkSync(arq); } catch (e) { /* já saiu */ } }
  };
}

// põe o servidor para ouvir em 0.0.0.0 e devolve a porta real (0 pede uma livre)
function ouvir(servidor, porta) {
  return new Promise((ok, falha) => {
    const aoErro = (e) => falha(e);
    servidor.once('error', aoErro);
    servidor.listen(porta, '0.0.0.0', () => {
      servidor.removeListener('error', aoErro);
      ok(servidor.address().port);
    });
  });
}

// liga tudo. env: as variáveis (process.env no arquivo principal); extra: tempos para os testes
async function iniciar(env, extra) {
  const x = extra || {};
  const cfg = lerConfig(env);
  if (env === process.env) for (const nome of SEGREDOS_AMBIENTE) delete process.env[nome];
  const avisar = x.avisar || ((t) => console.error('AVISO: ' + t));
  const pasta = path.join(cfg.dados, 'plataforma');
  const pastaEmpresas = path.join(cfg.dados, 'empresas');
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
  fs.mkdirSync(pastaEmpresas, { recursive: true, mode: 0o700 });
  const soltarTrava = travar(path.join(pasta, 'porteiro.trava'), avisar);
  let porteiro = null, avisos = null, processos = null;
  try {
    const registro = criarRegistro(pasta, { dominio: cfg.dominio, mestra: cfg.mestra, avisar });
    // algumas chaves que não abrem: essas empresas ficam fora do ar e as outras ligam; só recusa se nenhuma abre
    const ruins = registro.conferirChaves();
    const ativas = registro.listar().filter((r) => r.estado !== 'encerrada').length;
    if (ruins.length && ruins.length >= ativas) {
      throw erroSaida(2, 'A chave mestra não abre a chave das empresas: ' + ruins.join(', ') + '. Não ligo.');
    }
    if (ruins.length) avisar('A chave destas empresas não abre: ' + ruins.join(', ') + '. Elas ficam fora do ar.');
    const tentativas = criarTentativas({ arq: path.join(pasta, 'travas.json'), avisar });
    processos = criarProcessos({
      registro, dominio: cfg.dominio, pastaEmpresas, programa: { raiz: RAIZ },
      agenda: path.join(pasta, 'agenda.json'),
      chaves: { claude: cfg.claude, transcricao: cfg.transcricao },
      registrar: x.registrar, avisar, tempos: (x.tempos || {}).processos,
    });
    avisos = criarAvisos({
      registro, processos, pasta: path.join(pasta, 'avisos'), avisar, tempos: (x.tempos || {}).avisos,
    });
    porteiro = criarPorteiro({
      registro, tentativas, abrir: processos.abrir, avisos, avisar, tempos: (x.tempos || {}).porteiro,
    });
    // processos e avisos antes de a porta ouvir: quem chega já encontra a fila carregada (senão um aviso novo passa na
    // frente dos que estavam guardados)
    processos.iniciar();
    avisos.iniciar();
    const portas = {
      publica: await ouvir(porteiro.publico, cfg.portaPublica),
      interna: await ouvir(porteiro.interno, cfg.portaInterna),
    };
    let encerrando = null;
    // não aceita mais pedido; encerra avisos e empresas; solta a trava. Chamar de novo devolve a mesma promessa.
    const encerrar = () => {
      if (!encerrando) {
        encerrando = (async () => {
          await porteiro.encerrar();
          await avisos.encerrar();
          await processos.encerrar();
          soltarTrava();
        })();
      }
      return encerrando;
    };
    return { portas, encerrar, partes: { registro, tentativas, processos, avisos, porteiro } };
  } catch (e) {
    // o que já foi criado sai antes de soltar a trava: nada fica ouvindo nem ligado
    if (porteiro) await porteiro.encerrar().catch(() => {});
    if (avisos) await avisos.encerrar().catch(() => {});
    if (processos) await processos.encerrar().catch(() => {});
    soltarTrava();
    throw e;
  }
}

if (require.main === module) {
  let pronto = false;
  let desligando = false;
  const aoErro = (tipo) => (e) => {
    const msg = e && e.message ? String(e.message).slice(0, 300) : '';
    if (!pronto) {
      console.error('Erro ao ligar o porteiro (' + tipo + '): ' + msg);
      process.exit(1);
    }
    console.error('Erro sem tratamento no porteiro (' + tipo + '): ' + msg);
  };
  process.on('uncaughtException', aoErro('excecao'));
  process.on('unhandledRejection', aoErro('promessa'));
  iniciar(process.env).then((servico) => {
    pronto = true;
    const parar = () => {
      if (desligando) return;
      desligando = true;
      servico.encerrar().then(() => process.exit(0), (e) => {
        console.error('Erro ao encerrar o porteiro: ' + ((e && e.message) || ''));
        process.exit(1);
      });
    };
    process.on('SIGTERM', parar);
    process.on('SIGINT', parar);
    console.log('Porteiro ligado: porta pública ' + servico.portas.publica + ', interna ' + servico.portas.interna + '.');
  }, (e) => {
    console.error((e && e.message) || 'Erro ao ligar o porteiro.');
    process.exit(e && e.saida ? e.saida : 1);
  });
}

module.exports = { iniciar, lerConfig };
