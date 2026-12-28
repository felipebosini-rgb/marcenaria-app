'use strict';
/*
 * Processos das empresas da nuvem: liga um servidor/server.js por empresa, preso à pasta dela (permissões do Node) e
 * com chave própria. Acorda no primeiro pedido (ou na hora que a empresa marcou) e fecha quando fica parada e sem
 * trabalho. Quem chama é o porteiro (porteiro.js): abrir() para pedido de gente, acordar() para tarefa e aviso.
 *  - Um processo por empresa, mesmo com muitos pedidos juntos. Queda sem pedido nosso: espera crescente e religa.
 *    Três quedas em tempos.janelaQuedas → manutenção (um aviso por entrada); depois, a próxima abertura tenta uma vez.
 *  - Nada de chave ou token em erro, aviso ou registro: o que a empresa escrever com eles sai como [oculto].
 *  - A agenda (próxima tarefa de cada empresa) é só lembrança: sem ela, cada empresa acorda uma vez ao iniciar.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { gravarJsonComCopia } = require('../../servidor/arquivo');

const TEMPOS_PADRAO = {
  pronto: 60000, parada: 900000, paradaTarefa: 150000, matar: 30000, passada: 5000,
  janelaQuedas: 600000, manutencao: 600000, esperas: [1000, 5000, 30000],
};
const LIMITE_LINHA = 65536;      // linha da empresa sem fim de linha: é cortada aqui
const LIMITE_REGISTRO = 2000;    // o que vai para o registro, por linha
const MAX_ADIANTE_MS = 365 * 24 * 3600 * 1000;
const MAX_TAREFAS_LIGANDO = 2;   // acordar por tarefa: no máximo duas ligações ao mesmo tempo
const ESPERA_ERRO_LIGAR = 60000; // ligar lançou (ex.: chave que não abre): a passada espera este tempo antes de tentar
const UMA_HORA = 3600000;        // chave que não abre: no máximo um aviso por hora (a primeira falha avisa logo)
const CAMPOS_PROTOCOLO = ['pronto', 'ocupado', 'proximaTarefa'];

function erro(codigo, mensagem) {
  const e = new Error(mensagem);
  if (codigo) e.codigo = codigo;
  return e;
}

function pausa(ms) { return new Promise((ok) => setTimeout(ok, Math.max(0, ms))); }

function matar(proc, sinal) {
  try { proc.kill(sinal); } catch (e) { /* já saiu */ }
}

// argumentos do Node para o programa de uma empresa: permissões só para a pasta dela (e para ler servidor/ e web/)
function argumentos(raiz, pasta, entrada) {
  return ['--permission',
    '--allow-fs-read=' + path.join(raiz, 'servidor'),
    '--allow-fs-read=' + path.join(raiz, 'web'),
    '--allow-fs-read=' + pasta,
    '--allow-fs-write=' + pasta,
    '--max-old-space-size=256',
    entrada];
}

function removerArquivo(arq) {
  try { fs.rmSync(arq, { force: true }); } catch (e) { /* sem permissão ou é pasta: segue */ }
}

// troca chave e token por [oculto] antes de qualquer registro
function mascarar(texto, segredos) {
  let r = texto;
  for (const s of segredos) if (s && r.includes(s)) r = r.split(s).join('[oculto]');
  return r;
}

// agenda: Map id → ISO ou null. Ausente ou danificada → vazia (todas viram sem registro)
function lerAgenda(arq) {
  const m = new Map();
  let j = null;
  try { j = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { return m; }
  if (!j || typeof j !== 'object' || j.v !== 1 || !j.proximas || typeof j.proximas !== 'object') return m;
  for (const id of Object.keys(j.proximas)) {
    const v = j.proximas[id];
    if (v === null) m.set(id, null);
    else if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) m.set(id, v);
  }
  return m;
}

function criar(opcoes) {
  const o = opcoes || {};
  if (!o.registro || typeof o.registro.porId !== 'function' || typeof o.registro.listar !== 'function') {
    throw new Error('processos: falta registro');
  }
  if (typeof o.dominio !== 'string' || o.dominio === '') throw new Error('processos: falta dominio');
  if (typeof o.pastaEmpresas !== 'string' || o.pastaEmpresas === '') throw new Error('processos: falta pastaEmpresas');
  if (!o.programa || typeof o.programa.raiz !== 'string') throw new Error('processos: falta programa.raiz');
  if (typeof o.agenda !== 'string' || o.agenda === '') throw new Error('processos: falta agenda');
  const registro = o.registro;
  const dominio = o.dominio;
  const pastaEmpresas = o.pastaEmpresas;
  const agendaArq = o.agenda;
  const registrar = o.registrar || ((l) => console.log(l));
  const avisar = o.avisar || ((t) => console.error('AVISO: ' + t));
  const agora = o.agora || (() => Date.now());
  const lancar = o.spawn || spawn; // injetável nos testes: falha de descritores (EMFILE) não se reproduz de outro jeito
  const tempos = Object.assign({}, TEMPOS_PADRAO, o.tempos || {});
  const chavesIA = Object.assign({ claude: '', transcricao: '' }, o.chaves || {});
  const raiz = fs.realpathSync(o.programa.raiz);
  const arquivoPrograma = fs.realpathSync(o.programa.entrada || path.join(raiz, 'servidor', 'server.js'));
  fs.mkdirSync(pastaEmpresas, { recursive: true, mode: 0o700 });
  const agendaLida = lerAgenda(agendaArq);
  const entradas = new Map();
  let encerrando = false;
  let promessaEncerrar = null;
  let tmrPassada = null;
  let iniciado = false;

  // grava a agenda (só empresas que já têm registro; as sem registro acordam de novo na próxima partida)
  function gravarAgenda() {
    const proximas = {};
    for (const e of entradas.values()) if (!e.semRegistro) proximas[e.id] = e.proxima;
    try { gravarJsonComCopia(agendaArq, { v: 1, proximas }); }
    catch (err) { avisar('Não consegui gravar a agenda das empresas (' + (err.code || 'erro') + ').'); }
  }

  // estado de uma empresa; criado na primeira vez que o porteiro ou a passada a procura
  function estadoDe(r) {
    let e = entradas.get(r.id);
    if (!e) {
      e = {
        id: r.id, slug: r.slug, estado: 'fechada', proc: null, pasta: null, token: null,
        pronta: false, prontaEm: 0, ocupado: false, pedidos: 0, tevePedido: false, ultimoPedido: 0,
        porTarefa: false, saidaPedida: false, quedas: [], religar: false, esperaAte: 0,
        manutencaoAte: 0, tentativaFinal: false, proxima: agendaLida.has(r.id) ? agendaLida.get(r.id) : null,
        semRegistro: !agendaLida.has(r.id), saiu: Promise.resolve(), resolverSaiu: null,
        lancamento: null, prontaOk: null, prontaFalha: null, tmrPronto: null, chaveAvisadaEm: 0,
      };
      entradas.set(r.id, e);
    }
    return e;
  }

  // liga o programa da empresa. Só chamada com a empresa fechada e fora de espera.
  function ligar(e, tarefa) {
    const r = registro.porId(e.id);
    if (!r || r.estado === 'encerrada') throw new Error('Empresa encerrada ou inexistente: não é ligada.');
    const caminhoPasta = path.join(pastaEmpresas, e.slug);
    fs.mkdirSync(caminhoPasta, { recursive: true, mode: 0o700 });
    const pasta = fs.realpathSync(caminhoPasta);
    const token = crypto.randomBytes(32).toString('hex');
    let chave = null;
    try {
      chave = registro.chaveDe(e.id);
    } catch (err) {
      throw erro('chave', err.message);
    }
    e.chaveAvisadaEm = 0; // a chave abriu: a próxima falha volta a avisar logo
    const chaveTexto = chave.toString('base64');
    const ia = r.modulos.includes('atendente');
    let linhaEntrada = '';
    try {
      linhaEntrada = JSON.stringify({
        chave: chaveTexto,
        token,
        dominios: [e.slug + '.' + dominio, ...r.dominios],
        modulos: [...r.modulos],
        chaves: { claude: ia ? chavesIA.claude : '', transcricao: ia ? chavesIA.transcricao : '' },
      }) + '\n';
    } finally {
      chave.fill(0);
    }
    const args = argumentos(raiz, pasta, arquivoPrograma);
    const env = {
      PATH: process.env.PATH || '', TZ: r.fuso, NODE_ENV: 'production', KLISTOCCH_NUVEM: '1',
      KLISTOCCH_PORTEIRO: '1', KLISTOCCH_DADOS: pasta, KLISTOCCH_INSTANCIA: e.slug, KLISTOCCH_BACKUP_DESTINO: 'nenhum',
    };
    const segredos = [token, chaveTexto, chavesIA.claude, chavesIA.transcricao];
    e.pasta = pasta;
    e.token = token;
    e.pronta = false;
    e.ocupado = false;
    e.tevePedido = false;
    e.porTarefa = !!tarefa;
    e.religar = false;
    e.estado = 'abrindo';
    e.saidaPedida = false;
    e.proc = null;
    e.saiu = new Promise((ok) => { e.resolverSaiu = ok; });
    e.lancamento = new Promise((ok, falha) => { e.prontaOk = ok; e.prontaFalha = falha; });
    e.lancamento.catch(() => {});
    let proc = null;
    try {
      proc = lancar(process.execPath, args, { cwd: pasta, env, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      falharLancamento(e, (err && err.code) || 'erro');
      return;
    }
    // o 'error' fica ouvido sempre; a falha de quem não tem pid é contada abaixo, nunca de novo aqui
    proc.on('error', () => { /* falha ao iniciar: já tratada (ou tratada agora), sem contar duas vezes */ });
    if (proc.pid === undefined || !proc.stdin || !proc.stdout || !proc.stderr) {
      falharLancamento(e, 'sem processo');
      return;
    }
    e.proc = proc;
    e.tmrPronto = setTimeout(() => {
      e.tmrPronto = null;
      if (e.proc === proc && !e.pronta) matar(proc, 'SIGKILL');
    }, tempos.pronto);
    e.tmrPronto.unref();
    proc.stdin.on('error', () => { /* EPIPE: a empresa saiu; a queda é tratada na saída */ });
    proc.stdin.write(linhaEntrada);
    linhaEntrada = '';
    ouvirSaida(e, proc, proc.stdout, true, segredos);
    ouvirSaida(e, proc, proc.stderr, false, segredos);
    proc.on('exit', () => aoSair(e, proc));
  }

  // o processo nem chegou a nascer (spawn lançou, ou devolveu sem pid): conta como queda, avisa e rejeita a abertura
  function falharLancamento(e, motivo) {
    e.proc = null;
    e.pronta = false;
    e.ocupado = false;
    e.saidaPedida = false;
    e.resolverSaiu();
    e.prontaFalha(erro('nao_iniciou', 'A empresa não iniciou (' + motivo + ').'));
    contarQueda(e, false);
    avisar('Empresa ' + e.slug + ' não iniciou (' + motivo + ').');
  }

  // conta uma queda sem pedido nosso: espera crescente antes de religar; três quedas na janela viram manutenção
  function contarQueda(e, eraPronta) {
    const agoraMs = agora();
    e.quedas = e.quedas.filter((t) => agoraMs - t <= tempos.janelaQuedas);
    e.quedas.push(agoraMs);
    e.religar = eraPronta || e.proxima !== null;
    if ((e.tentativaFinal && !eraPronta) || e.quedas.length >= 3) {
      entrarManutencao(e);
      return;
    }
    e.estado = 'fechada';
    e.esperaAte = agoraMs + (tempos.esperas[e.quedas.length - 1] || 0);
  }

  // lê a saída da empresa por linha: protocolo (JSON com pronto, ocupado ou proximaTarefa) ou registro
  function ouvirSaida(e, proc, fluxo, protocolo, segredos) {
    const dec = new StringDecoder('utf8');
    let resto = '';
    let descartando = false;
    const tratar = (texto) => {
      if (protocolo && protocoloDe(e, proc, texto)) return;
      registrar('[' + e.slug + '] ' + mascarar(texto, segredos).slice(0, LIMITE_REGISTRO));
    };
    fluxo.on('data', (parte) => {
      resto += dec.write(parte);
      let i = resto.indexOf('\n');
      while (i !== -1) {
        const texto = resto.slice(0, i).replace(/\r$/, '');
        resto = resto.slice(i + 1);
        if (descartando) descartando = false; else tratar(texto);
        i = resto.indexOf('\n');
      }
      if (resto.length > LIMITE_LINHA) {
        if (!descartando) tratar(resto.slice(0, LIMITE_LINHA));
        descartando = true;
        resto = '';
      }
    });
    fluxo.on('end', () => {
      resto += dec.end();
      if (resto !== '' && !descartando) tratar(resto);
      resto = '';
    });
    fluxo.on('error', () => {});
  }

  // true se a linha era protocolo (e não vai para o registro)
  function protocoloDe(e, proc, texto) {
    let m = null;
    try { m = JSON.parse(texto); } catch (err) { return false; }
    if (!m || typeof m !== 'object' || Array.isArray(m)) return false;
    if (!CAMPOS_PROTOCOLO.some((k) => Object.prototype.hasOwnProperty.call(m, k))) return false;
    if (e.proc !== proc) return true; // linha de processo que já saiu: não muda nada
    if (m.pronto === true) marcarPronta(e, proc);
    if (typeof m.ocupado === 'boolean') e.ocupado = m.ocupado;
    if (Object.prototype.hasOwnProperty.call(m, 'proximaTarefa')) mudarProxima(e, m.proximaTarefa);
    return true;
  }

  function marcarPronta(e, proc) {
    if (e.proc !== proc || e.pronta) return;
    clearTimeout(e.tmrPronto);
    e.tmrPronto = null;
    e.pronta = true;
    e.prontaEm = agora();
    e.tentativaFinal = false;
    // a empresa manda a próxima tarefa logo depois do pronto: só aqui a tarefa vencida sai da agenda
    e.proxima = null;
    e.semRegistro = false;
    gravarAgenda();
    if (e.estado === 'abrindo') e.estado = 'aberta';
    e.prontaOk({ socketPath: path.join(e.pasta, 'kl.sock'), token: e.token });
  }

  // a empresa disse quando é a próxima tarefa dela. Data inválida ou mais de um ano à frente é ignorada.
  function mudarProxima(e, valor) {
    let novo;
    if (valor === null) {
      novo = null;
    } else if (typeof valor === 'string') {
      const ms = Date.parse(valor);
      if (Number.isNaN(ms) || ms > agora() + MAX_ADIANTE_MS) return;
      novo = valor;
    } else {
      return;
    }
    if (novo === e.proxima) return;
    e.proxima = novo;
    gravarAgenda();
  }

  function aoSair(e, proc) {
    if (e.proc !== proc) return;
    const pedida = e.saidaPedida;
    const eraPronta = e.pronta;
    const pasta = e.pasta;
    e.proc = null;
    e.pronta = false;
    e.ocupado = false;
    e.saidaPedida = false;
    clearTimeout(e.tmrPronto);
    e.tmrPronto = null;
    e.prontaFalha(erro('', 'A empresa caiu antes de ficar pronta.'));
    e.resolverSaiu();
    removerArquivo(path.join(pasta, 'kl.sock'));
    // o processo é nosso e já saiu (também quando foi pedido, e ele ignorou o SIGTERM): sem apagar a trava, a próxima partida esperaria 30 s
    removerArquivo(path.join(pasta, 'servidor.trava'));
    if (pedida) {
      e.estado = 'fechada';
      gravarAgenda();
      return;
    }
    contarQueda(e, eraPronta);
  }

  function entrarManutencao(e) {
    e.estado = 'manutencao';
    e.religar = false;
    e.tentativaFinal = false;
    e.manutencaoAte = agora() + tempos.manutencao;
    avisar('Empresa ' + e.slug + ' em manutenção: caiu 3 vezes em 10 minutos.');
  }

  // manda SIGTERM e, se a empresa não sair em tempos.matar, SIGKILL. Devolve a promessa da saída.
  function pararProcesso(e) {
    const proc = e.proc;
    if (!proc) return Promise.resolve();
    e.estado = 'fechando';
    e.saidaPedida = true;
    const saiu = e.saiu;
    matar(proc, 'SIGTERM');
    const tmr = setTimeout(() => { if (e.proc === proc) matar(proc, 'SIGKILL'); }, tempos.matar);
    tmr.unref();
    saiu.then(() => clearTimeout(tmr));
    return saiu;
  }

  // espera até a empresa estar aberta (liga se preciso). Devolve {socketPath, token}. contar (opcional) é chamado uma
  // vez, quando a espera chega em 'abrindo' ou 'aberta' (pedido de gente): antes disso o pedido não segura a parada.
  async function alcancarAberta(e, tarefa, contar) {
    for (;;) {
      if (encerrando) throw new Error('O porteiro está encerrando: nenhuma empresa é ligada agora.');
      switch (e.estado) {
        case 'aberta':
          if (contar) contar();
          return { socketPath: path.join(e.pasta, 'kl.sock'), token: e.token };
        case 'abrindo':
          if (contar) contar();
          return await e.lancamento;
        case 'fechando':
          await e.saiu;
          break;
        case 'manutencao':
          if (agora() < e.manutencaoAte) throw erro('manutencao', 'Empresa em manutenção.');
          e.estado = 'fechada';
          e.tentativaFinal = true;
          break;
        case 'fechada':
          if (e.esperaAte > agora()) {
            await pausa(e.esperaAte - agora());
            break;
          }
          try {
            ligar(e, tarefa);
          } catch (err) {
            e.esperaAte = agora() + ESPERA_ERRO_LIGAR;
            throw err;
          }
          if (contar) contar();
          return await e.lancamento;
        default:
          throw erro('', 'Estado desconhecido da empresa.');
      }
    }
  }

  // 'não acordou' de uma empresa. Chave que não abre avisa na primeira falha e depois no máximo uma vez por hora
  // (ligar() zera o contador quando a chave abre). Manutenção e não iniciou já avisaram.
  function avisarNaoAcordou(e, err) {
    if (err && (err.codigo === 'manutencao' || err.codigo === 'nao_iniciou')) return;
    if (err && err.codigo === 'chave') {
      const t = agora();
      if (e.chaveAvisadaEm && t - e.chaveAvisadaEm < UMA_HORA) return;
      e.chaveAvisadaEm = t;
    }
    avisar('Empresa ' + e.slug + ' não acordou (' + ((err && err.message) || 'erro') + ').');
  }

  // liga a empresa para acordar por tarefa ou queda; erro vira aviso
  function acordarEm(e) {
    alcancarAberta(e, true).catch((err) => avisarNaoAcordou(e, err));
  }

  // a cada tempos.passada: acorda as que têm tarefa vencida (ou nunca foram vistas), religa as que caíram,
  // fecha as paradas e sai da manutenção quando o tempo passa
  function passada() {
    if (encerrando) return;
    try {
      const t = agora();
      let ligando = 0;
      for (const e of entradas.values()) if (e.estado === 'abrindo' && e.porTarefa) ligando++;
      for (const e of entradas.values()) {
        const r = registro.porId(e.id);
        const ativa = !!r && r.estado !== 'encerrada';
        if (e.estado === 'manutencao' && t >= e.manutencaoAte) {
          e.estado = 'fechada';
          e.tentativaFinal = true;
        }
        if (!ativa && e.estado === 'aberta') {
          pararProcesso(e); // encerrada no cadastro: fecha sem esperar a parada (pararProcesso espera o que está em andamento)
          continue;
        }
        if (ativa && e.estado === 'fechada' && t >= e.esperaAte) {
          if (e.religar) {
            acordarEm(e);
            continue;
          }
          const vencida = e.proxima !== null && Date.parse(e.proxima) <= t;
          if ((vencida || e.semRegistro) && ligando < MAX_TAREFAS_LIGANDO) {
            ligando++;
            acordarEm(e);
            continue;
          }
        }
        if (e.estado === 'aberta' && e.pedidos === 0 && !e.ocupado) {
          const marco = e.tevePedido ? e.ultimoPedido : e.prontaEm;
          const espera = e.tevePedido ? tempos.parada : tempos.paradaTarefa;
          if (t - marco >= espera) pararProcesso(e);
        }
      }
    } catch (err) {
      avisar('Erro ao cuidar das empresas (' + (err.name || 'erro') + ').');
    }
  }

  // pedido de gente: conta um pedido em andamento até o fim() ser chamado (uma vez). Conta antes de esperar a
  // abertura, para reabrir() não derrubar a empresa enquanto o pedido está na fila; se a abertura falha, desconta.
  async function abrir(empresa) {
    const r = registro.porId(empresa && empresa.id);
    if (!r || r.estado === 'encerrada') throw new Error('Empresa encerrada ou inexistente.');
    const e = estadoDe(r);
    // o pedido conta só ao chegar em 'abrindo' ou 'aberta': enquanto espera uma empresa em 'fechando', não segura a parada
    let contado = false;
    const contar = () => { if (!contado) { contado = true; e.pedidos += 1; } };
    let base;
    try {
      base = await alcancarAberta(e, false, contar);
    } catch (err) {
      if (contado) e.pedidos = Math.max(0, e.pedidos - 1);
      throw err;
    }
    let feito = false;
    return {
      socketPath: base.socketPath,
      token: base.token,
      fim: () => {
        if (feito) return;
        feito = true;
        e.pedidos = Math.max(0, e.pedidos - 1);
        e.tevePedido = true;
        e.ultimoPedido = agora();
      },
    };
  }

  // tarefa ou aviso: liga sem contar pedido. Erro vira aviso; nunca rejeita.
  async function acordar(id) {
    const r = registro.porId(id);
    if (!r || r.estado === 'encerrada') return;
    const e = estadoDe(r);
    try {
      await alcancarAberta(e, true);
    } catch (err) {
      avisarNaoAcordou(e, err);
    }
  }

  // módulos, domínios ou fuso mudaram: para de entregar pedidos novos, espera os em andamento (até tempos.matar),
  // fecha. O próximo abrir liga com os dados novos. Se a empresa cair enquanto espera, não mata a partida nova.
  async function reabrir(id) {
    const e = entradas.get(id);
    if (!e) return;
    const proc = e.proc;
    if (e.estado === 'abrindo') await e.lancamento.catch(() => {});
    if (e.estado === 'fechando') {
      await e.saiu;
      return;
    }
    if (e.estado !== 'aberta') return;
    e.estado = 'fechando';
    const limite = agora() + tempos.matar;
    while ((e.pedidos > 0 || e.ocupado) && agora() < limite && e.proc === proc) await pausa(20);
    if (e.proc === proc) await pararProcesso(e);
  }

  function aberta(id) {
    const e = entradas.get(id);
    return !!e && e.estado === 'aberta';
  }

  function situacao() {
    const t = agora();
    return [...entradas.values()].map((e) => ({
      id: e.id,
      slug: e.slug,
      estado: e.estado,
      pedidos: e.pedidos,
      ocupado: e.ocupado,
      proxima: e.proxima,
      quedas: e.quedas.filter((x) => t - x <= tempos.janelaQuedas).length,
    }));
  }

  // lê o cadastro, cria o estado de cada empresa que não está encerrada e começa a passada
  function iniciar() {
    iniciado = true;
    for (const r of registro.listar()) if (r.estado !== 'encerrada') estadoDe(r);
    if (!tmrPassada && !encerrando) {
      tmrPassada = setInterval(passada, tempos.passada);
      tmrPassada.unref();
    }
    passada();
  }

  // não liga mais nada; manda SIGTERM em todas e espera a saída (SIGKILL em tempos.matar); grava a agenda
  function encerrar() {
    if (promessaEncerrar) return promessaEncerrar;
    encerrando = true;
    if (tmrPassada) clearInterval(tmrPassada);
    tmrPassada = null;
    const saidas = [];
    for (const e of entradas.values()) if (e.proc) saidas.push(pararProcesso(e));
    promessaEncerrar = Promise.all(saidas).then(() => {
      for (const e of entradas.values()) {
        if (e.tmrPronto) clearTimeout(e.tmrPronto);
        e.tmrPronto = null;
      }
      if (iniciado) gravarAgenda(); // sem iniciar, a agenda lida não pode ser apagada
    });
    return promessaEncerrar;
  }

  return { abrir, iniciar, reabrir, aberta, acordar, situacao, encerrar };
}

module.exports = { criar, TEMPOS_PADRAO, argumentos };
