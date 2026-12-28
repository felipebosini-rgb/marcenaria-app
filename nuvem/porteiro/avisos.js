'use strict';
/*
 * Avisos de fora (Asaas, Focus NFe, WhatsApp) guardados em disco enquanto a empresa está fechada ou ainda tem avisos
 * na fila dessa origem (para não passar na frente). O porteiro (porteiro.js) guarda e responde à origem; a entrega
 * acontece aqui: cada aviso vai para a empresa com o mesmo corpo e os mesmos cabeçalhos, na ordem em que chegou,
 * dentro da origem.
 *  - Filas separadas por origem: <pasta>/<empresa>/<asaas|focus|whatsapp>/. Um 5xx de uma origem não segura as outras.
 *  - Cada aviso é um arquivo cifrado (AES-256-GCM, chave derivada da chave da empresa; empresa, origem e nome entram no
 *    AAD). Arquivo copiado para outra empresa ou origem, adulterado ou de outra chave não abre: vai para nao-entregues.
 *  - Uma entrega por vez por fila; no máximo duas filas entregando ao mesmo tempo. Quando a fila ganha a vaga, entrega
 *    até 20 avisos e volta para o fim da espera.
 *  - 2xx apaga. 408, 429, 5xx, erro de ligação e abertura recusada ficam e tentam de novo (tempos.esperas). Outros 4xx
 *    são recusa: o aviso vai para nao-entregues/<empresa>/<origem>/recusados/ com aviso, sem ser apagado. Essa pasta
 *    tem teto de 500 arquivos ou 10 MB por empresa e origem; se chegou ao teto, o que ia entrar é apagado, com aviso.
 *  - 401, 403 e 404 marcam (empresa, caminho, endereço) por tempos.marcaRecusa: nesse prazo o porteiro manda o pedido
 *    direto para a empresa (deveGuardar devolve false). Uma entrega 2xx do mesmo trio apaga a marca.
 *  - Aviso com mais de tempos.validade desde a chegada vai para nao-entregues/<empresa>/<origem>/ (sem teto) só depois
 *    de uma tentativa que falhou nesta partida; quem nunca foi tentado é tentado. De lá, some depois de
 *    tempos.guardaNaoEntregue (recusados e os outros, nas duas pastas).
 *  - esperarFila(empresa, caminho, endereço): true se o endereço está marcado por recusa e a fila da origem não está
 *    vazia (o pedido não pode passar na frente dela).
 *  - Empresa encerrada ou inexistente descarta a fila dela, com um aviso.
 *  - Entrega é pelo menos uma vez: queda entre a resposta 2xx e o apagar repete o aviso.
 *  - Nunca grava nem registra corpo, cabeçalho, token ou chave: erro sai só com o código.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const disco = require('../../servidor/disco');
const { chaveIp } = require('../../servidor/acesso');

const MB = 1024 * 1024;
const DIA = 24 * 3600 * 1000;
const TEMPOS_PADRAO = {
  prazo: 60000,                                // tempo máximo de uma tentativa (até a resposta)
  esperas: [60000, 300000, 1800000, 3600000],  // após cada falha; a última vale para as seguintes
  validade: 3 * DIA,                           // mais que isso desde a chegada (e já tentado): vai para nao-entregues
  guardaNaoEntregue: 30 * DIA,                 // o que está em nao-entregues por mais que isso some
  limpezaDia: DIA,                             // de quanto em quanto tempo a limpeza roda com o porteiro ligado
  encerrar: 25000,                             // quanto espera a entrega em curso ao encerrar
  marcaRecusa: 3600000,                        // 401, 403 e 404: por quanto tempo o endereço vai direto para a empresa
};
const LIMITES_PADRAO = {
  avisos: 200, bytes: 5 * MB,                  // por fila (empresa e origem), na fila
  avisosPorIp: 100,                            // por fila e endereço: só os guardados nesta partida
  naoEntregues: 500, bytesNaoEntregues: 10 * MB, // recusados: por empresa e origem, na pasta recusados/
  marcasRecusa: 5000,                          // (empresa, caminho, endereço) marcados na memória
};
const ORIGENS = { '/webhooks/asaas': 'asaas', '/webhooks/focus': 'focus', '/webhooks/whatsapp': 'whatsapp' };
const ORIGENS_LISTA = Object.values(ORIGENS);
const CAMINHOS = Object.keys(ORIGENS);
const EMPRESAS_AO_MESMO_TEMPO = 2;   // filas (empresa e origem) entregando ao mesmo tempo
const LOTE_ENTREGA = 20;             // avisos que uma fila entrega de cada vez que ganha a vaga
const CABECALHOS = ['content-type', 'asaas-access-token', 'x-hub-signature-256', 'x-focus-webhook',
  'authorization', 'host'];
const PASTA_NAO_ENTREGUES = 'nao-entregues';
const PASTA_RECUSADOS = 'recusados';   // dentro de nao-entregues/<empresa>/<origem>/: só ela tem teto
const FRASE_BANCO = 'Se for do banco, confira pagamentos e estornos.';
const RE_ID = /^[0-9a-f]{16}$/;
const RE_NOME = /^(\d{15})-(\d{6})-([0-9a-f]{32})\.av$/;
const TAM_IV = 12;
const TAM_TAG = 16;

function erro(mensagem, codigo) {
  const e = new Error(mensagem);
  if (codigo) e.codigo = codigo;
  return e;
}

function removerArquivo(arq) {
  try { fs.rmSync(arq, { force: true }); } catch (e) { /* sem permissão ou é pasta: segue */ }
}

function porNome(a, b) {
  if (a.nome < b.nome) return -1;
  return a.nome > b.nome ? 1 : 0;
}

// chave do cifrado dos avisos, derivada da chave da empresa; quem usa zera com fill(0)
function chaveDoAviso(chave) {
  return crypto.createHmac('sha256', chave).update('marceneiro|avisos').digest();
}

function cabecalhosGuardados(cab) {
  const r = {};
  if (cab && typeof cab === 'object') for (const k of CABECALHOS) if (typeof cab[k] === 'string') r[k] = cab[k];
  return r;
}

// impressão do aviso (32 hex): caminho, cabeçalhos guardados (menos host) e corpo. O mesmo corpo com outro token não é
// repetido; por isso a impressão entra na fila como repetido só se for igual em tudo que a empresa lê
function impressaoDe(chave, caminho, cabecalhos, corpo) {
  const cab = cabecalhosGuardados(cabecalhos);
  delete cab.host;
  const pares = Object.keys(cab).sort().map((k) => [k, cab[k]]);
  return crypto.createHmac('sha256', chave).update('aviso|' + caminho + '|' + JSON.stringify(pares) + '|')
    .update(corpo).digest('hex').slice(0, 32);
}

function cifrar(chave, id, origem, nome, texto) {
  const k = chaveDoAviso(chave);
  try {
    const iv = crypto.randomBytes(TAM_IV);
    const c = crypto.createCipheriv('aes-256-gcm', k, iv);
    c.setAAD(Buffer.from('aviso|' + id + '|' + origem + '|' + nome, 'utf8'));
    const ct = Buffer.concat([c.update(texto), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), ct]);
  } finally { k.fill(0); }
}

// devolve {caminho, cabecalhos, corpo (Buffer), ip}; lança sem dizer o motivo
function decifrar(chave, id, origem, nome, b) {
  if (b.length < TAM_IV + TAM_TAG) throw erro('não abre', 'aviso');
  const k = chaveDoAviso(chave);
  let j = null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', k, b.subarray(0, TAM_IV));
    d.setAAD(Buffer.from('aviso|' + id + '|' + origem + '|' + nome, 'utf8'));
    d.setAuthTag(b.subarray(TAM_IV, TAM_IV + TAM_TAG));
    j = JSON.parse(Buffer.concat([d.update(b.subarray(TAM_IV + TAM_TAG)), d.final()]).toString('utf8'));
  } catch (e) {
    throw erro('não abre', 'aviso');
  } finally {
    k.fill(0);
  }
  if (!j || typeof j.caminho !== 'string' || typeof j.corpo !== 'string' || typeof j.ip !== 'string') {
    throw erro('formato errado', 'aviso');
  }
  return {
    caminho: j.caminho, cabecalhos: cabecalhosGuardados(j.cabecalhos), corpo: Buffer.from(j.corpo, 'base64'), ip: j.ip,
  };
}

// o que fazer com o status da empresa: apagar (2xx), recusar (4xx menos 408 e 429: vai para nao-entregues) ou
// repetir (o resto, sem perder o aviso)
function tipoDoStatus(s) {
  if (s === null) return 'repetir';
  if (s >= 200 && s < 300) return 'apagar';
  if (s === 408 || s === 429) return 'repetir';
  if (s >= 400 && s < 500) return 'recusar';
  return 'repetir'; // 5xx, 1xx e 3xx: fica, para não perder o aviso
}

function origemDe(caminho) {
  return CAMINHOS.includes(caminho) ? ORIGENS[caminho] : null;
}

// avisos que a rota aceita (POST, caminho exato)
function ehAviso(metodo, caminho) {
  return metodo === 'POST' && CAMINHOS.includes(caminho);
}

function criar(opcoes) {
  const o = opcoes || {};
  if (!o.registro || typeof o.registro.porId !== 'function' || typeof o.registro.chaveDe !== 'function') {
    throw new Error('avisos: falta registro');
  }
  if (!o.processos || typeof o.processos.aberta !== 'function' || typeof o.processos.abrir !== 'function') {
    throw new Error('avisos: falta processos');
  }
  if (typeof o.pasta !== 'string' || o.pasta === '') throw new Error('avisos: falta pasta');
  const registro = o.registro;
  const processos = o.processos;
  const pasta = o.pasta;
  const avisar = o.avisar || ((t) => console.error('AVISO: ' + t));
  const tempos = Object.assign({}, TEMPOS_PADRAO, o.tempos || {});
  const limites = Object.assign({}, LIMITES_PADRAO, o.limites || {});
  const agora = typeof o.agora === 'function' ? o.agora : () => Date.now();
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });

  // 'empresa origem' → { id, origem, itens: [{nome, impr, tam, ipk, tentou}], impressoes: Set, porIp: Map,
  // bytes, falhas,
  // tmr, esperaAte, ocupada }
  const filas = new Map();
  const esperando = [];       // filas com entrega a fazer, na ordem de chegada
  const emCurso = new Set();  // entregas em andamento (promessas)
  const marcas = new Map();   // (empresa, caminho, endereço) → até quando (ms): recusa recente
  let ativas = 0;
  let seq = 0;
  let encerrando = false;
  let promessaEncerrar = null;
  let iniciado = false;
  let tmrLimpeza = null;

  function fila(id, origem) {
    const chave = id + ' ' + origem;
    let f = filas.get(chave);
    if (!f) {
      f = {
        id, origem, itens: [], impressoes: new Set(), porIp: new Map(), bytes: 0, falhas: 0, tmr: null, esperaAte: 0,
        ocupada: false,
      };
      filas.set(chave, f);
    }
    return f;
  }

  // chave aberta da empresa só durante fn; zerada ao fim
  function comChave(id, fn) {
    const chave = registro.chaveDe(id);
    try { return fn(chave); } finally { chave.fill(0); }
  }

  function ativa(id) {
    const r = registro.porId(id);
    return !!r && r.estado !== 'encerrada';
  }

  function gravarArquivo(f, nome, dado) {
    const dir = path.join(pasta, f.id, f.origem);
    const arq = path.join(dir, nome);
    const tmp = arq + '.tmp';
    let fd = null;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fd = disco.abrirParaGravar(tmp);
      disco.escreverTudo(fd, dado);
      disco.forcar(fd);
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmp, arq);
      disco.forcarPasta(dir);
    } catch (e) {
      if (fd !== null) { try { fs.closeSync(fd); } catch (x) { /* já fechado */ } }
      removerArquivo(tmp);
      throw erro('Não consegui gravar o aviso (' + (e.code || 'erro') + ').', e.code || 'gravacao');
    }
  }

  // guarda um aviso da empresa. 'guardado' | 'repetido' (já está na fila) | 'cheio' (limite da fila ou do endereço)
  function guardar(empresaId, aviso) {
    if (typeof empresaId !== 'string' || !RE_ID.test(empresaId)) throw erro('id da empresa inválido', 'id');
    if (!aviso || !CAMINHOS.includes(aviso.caminho) || !Buffer.isBuffer(aviso.corpo)) {
      throw erro('aviso inválido', 'aviso');
    }
    const origem = origemDe(aviso.caminho);
    const f = fila(empresaId, origem);
    const impr = comChave(empresaId, (k) => impressaoDe(k, aviso.caminho, aviso.cabecalhos, aviso.corpo));
    if (f.impressoes.has(impr)) return 'repetido';
    const ip = String(aviso.ip || '');
    const ipk = chaveIp(ip);
    if ((f.porIp.get(ipk) || 0) >= limites.avisosPorIp) return 'cheio';
    const t = agora();
    seq = (seq + 1) % 1000000;
    const nome = String(t).padStart(15, '0') + '-' + String(seq).padStart(6, '0') + '-' + impr + '.av';
    const texto = JSON.stringify({
      caminho: aviso.caminho, cabecalhos: cabecalhosGuardados(aviso.cabecalhos),
      corpo: aviso.corpo.toString('base64'), ip, em: t,
    });
    const dado = comChave(empresaId, (k) => cifrar(k, empresaId, origem, nome, Buffer.from(texto, 'utf8')));
    if (f.itens.length >= limites.avisos || f.bytes + dado.length > limites.bytes) return 'cheio';
    gravarArquivo(f, nome, dado);
    f.itens.push({ nome, impr, tam: dado.length, ipk, tentou: false });
    f.itens.sort(porNome);
    f.impressoes.add(impr);
    f.porIp.set(ipk, (f.porIp.get(ipk) || 0) + 1);
    f.bytes += dado.length;
    pedirEntrega(f);
    return 'guardado';
  }

  // põe a fila na espera de entrega (se há aviso, nenhum timer e nenhuma entrega em andamento)
  function pedirEntrega(f) {
    if (encerrando) return;
    if (f.itens.length === 0 || f.tmr || f.ocupada) return;
    if (!esperando.includes(f)) esperando.push(f);
    pumpar();
  }

  // começa entregas enquanto houver vaga (no máximo EMPRESAS_AO_MESMO_TEMPO filas)
  function pumpar() {
    while (!encerrando && ativas < EMPRESAS_AO_MESMO_TEMPO && esperando.length > 0) {
      const f = esperando.shift();
      if (f.ocupada || f.tmr) continue;
      f.ocupada = true;
      ativas += 1;
      const trabalho = Promise.resolve()
        .then(() => entregarFila(f))
        .catch((err) => avisar('Erro ao entregar avisos da empresa ' + f.id + ' (' + f.origem + ', ' +
          ((err && err.name) || 'erro') + ').'))
        .then(() => {
          f.ocupada = false;
          ativas -= 1;
          emCurso.delete(trabalho);
          pedirEntrega(f);
          pumpar();
        });
      emCurso.add(trabalho);
    }
  }

  // falha que pede nova tentativa: o aviso da frente fica; a espera cresce até a última de tempos.esperas
  function atrasar(f) {
    if (encerrando) return;
    f.falhas += 1;
    const esperas = tempos.esperas;
    const espera = esperas[Math.min(f.falhas, esperas.length) - 1];
    f.esperaAte = Date.now() + espera;
    f.tmr = setTimeout(() => { f.tmr = null; f.esperaAte = 0; pedirEntrega(f); }, espera);
    f.tmr.unref();
  }

  function tirarDaFila(f, it) {
    const i = f.itens.indexOf(it);
    if (i < 0) return;
    f.itens.splice(i, 1);
    f.impressoes.delete(it.impr);
    if (it.ipk) {
      const n = (f.porIp.get(it.ipk) || 0) - 1;
      if (n > 0) f.porIp.set(it.ipk, n); else f.porIp.delete(it.ipk);
    }
    f.bytes -= it.tam;
    f.falhas = 0;
  }

  function apagarArquivo(f, it) {
    tirarDaFila(f, it);
    removerArquivo(path.join(pasta, f.id, f.origem, it.nome));
    disco.forcarPasta(path.join(pasta, f.id, f.origem));
  }

  // quantos arquivos e bytes a empresa tem em recusados/ desta origem (só essa pasta tem teto)
  function contarRecusados(id, origem) {
    const dir = path.join(pasta, PASTA_NAO_ENTREGUES, id, origem, PASTA_RECUSADOS);
    let n = 0, bytes = 0;
    let nomes = [];
    try { nomes = fs.readdirSync(dir); } catch (e) { return { n, bytes }; }
    for (const nome of nomes) {
      if (!RE_NOME.test(nome)) continue;
      n += 1;
      try { bytes += fs.statSync(path.join(dir, nome)).size; } catch (e) { /* sumiu: não conta */ }
    }
    return { n, bytes };
  }

  // leva o aviso para nao-entregues/<empresa>/<origem>/ (ou para recusados/, se recusado). Devolve true se saiu da
  // fila; false se não deu (tenta de novo). Recusado com a pasta cheia: o aviso que ia entrar é apagado, com msgCheia.
  // Vencido e 'não abre' (recusado = false) não têm teto: vão sempre, com msgOk.
  function moverNaoEntregue(f, it, msgOk, msgCheia, recusado) {
    const origem = path.join(pasta, f.id, f.origem, it.nome);
    const dirOrigem = path.join(pasta, PASTA_NAO_ENTREGUES, f.id, f.origem);
    const destino = recusado ? path.join(dirOrigem, PASTA_RECUSADOS) : dirOrigem;
    let cheia = false;
    try {
      if (recusado) {
        const uso = contarRecusados(f.id, f.origem);
        cheia = uso.n >= limites.naoEntregues || uso.bytes + it.tam > limites.bytesNaoEntregues;
      }
      if (cheia) {
        removerArquivo(origem);
        disco.forcarPasta(path.join(pasta, f.id, f.origem));
      } else {
        fs.mkdirSync(destino, { recursive: true, mode: 0o700 });
        fs.renameSync(origem, path.join(destino, it.nome));
        disco.forcarPasta(destino);
        disco.forcarPasta(path.join(pasta, f.id, f.origem));
      }
    } catch (e) {
      if (e.code === 'ENOENT') { tirarDaFila(f, it); return true; }
      avisar('Não consegui mover aviso para nao-entregues (' + (e.code || 'erro') + ').');
      return false;
    }
    tirarDaFila(f, it);
    avisar(cheia ? msgCheia : msgOk);
    return true;
  }

  // empresa encerrada ou inexistente: tira toda a fila dela, com um aviso só
  function descartarFila(f) {
    const n = f.itens.length;
    for (const it of f.itens) removerArquivo(path.join(pasta, f.id, f.origem, it.nome));
    f.itens = [];
    f.impressoes.clear();
    f.porIp.clear();
    f.bytes = 0;
    f.falhas = 0;
    disco.forcarPasta(path.join(pasta, f.id, f.origem));
    avisar('Empresa ' + f.id + ' encerrada ou inexistente: ' + n + ' aviso(s) guardado(s) descartado(s).');
  }

  // uma tentativa: abre a empresa, manda o aviso e devolve o status (null se não chegou resposta)
  async function entregar(id, aviso) {
    let d = null;
    try { d = await processos.abrir({ id }); } catch (err) { return null; }
    try { return await postar(d, aviso); } finally { d.fim(); }
  }

  // manda o aviso como chegou; nunca rejeita: sem resposta vira null. A resposta vale assim que chega; o pedido é
  // fechado depois de a resposta ser lida inteira (a empresa pode responder sem ler o corpo)
  function postar(d, aviso) {
    return new Promise((ok) => {
      let feito = false;
      const dar = (status) => { if (!feito) { feito = true; ok(status); } };
      let req = null;
      try {
        req = http.request({
          socketPath: d.socketPath, method: 'POST', path: aviso.caminho, agent: false,
          headers: Object.assign({}, aviso.cabecalhos, {
            'content-length': aviso.corpo.length, 'x-klistocch-porteiro': d.token, 'x-real-ip': aviso.ip,
            'x-forwarded-proto': 'https', connection: 'keep-alive',
          }),
        });
      } catch (err) {
        return dar(null);
      }
      const tmr = setTimeout(() => { req.destroy(); dar(null); }, tempos.prazo);
      req.on('response', (res) => {
        dar(res.statusCode);
        res.on('end', () => req.destroy());
        res.resume();
      });
      req.on('error', () => dar(null));
      req.on('close', () => { clearTimeout(tmr); dar(null); });
      req.end(aviso.corpo);
    });
  }

  // chave da marca de recusa: empresa, caminho e endereço (por faixa, como os outros contadores)
  function chaveMarca(id, caminho, ip) {
    return id + ' ' + caminho + ' ' + chaveIp(String(ip || ''));
  }

  // 401, 403 ou 404 de um aviso: o endereço vai direto para a empresa por tempos.marcaRecusa
  function marcarRecusa(id, caminho, ip) {
    const k = chaveMarca(id, caminho, ip);
    marcas.delete(k);
    marcas.set(k, Date.now() + tempos.marcaRecusa);
    while (marcas.size > limites.marcasRecusa) marcas.delete(marcas.keys().next().value);
  }

  function marcado(id, caminho, ip) {
    const k = chaveMarca(id, caminho, ip);
    const ate = marcas.get(k);
    if (ate === undefined) return false;
    if (ate > Date.now()) return true;
    marcas.delete(k);
    return false;
  }

  // entrega a fila da empresa em ordem; para no primeiro aviso que pede nova tentativa (com timer), quando acaba, ou
  // quando já entregou LOTE_ENTREGA avisos nesta vaga (aí volta para o fim da espera)
  async function entregarFila(f) {
    let lote = 0;
    while (f.itens.length > 0 && !encerrando) {
      if (lote >= LOTE_ENTREGA) return;
      if (!ativa(f.id)) { descartarFila(f); return; }
      const it = f.itens[0];
      lote += 1;
      const vencido = agora() - Number(it.nome.slice(0, 15)) > tempos.validade;
      if (vencido && it.tentou) {
        const msgOk = 'Aviso da empresa ' + f.id + ' passou do prazo de entrega: foi para nao-entregues. ' +
          FRASE_BANCO;
        if (!moverNaoEntregue(f, it, msgOk, null, false)) return atrasar(f);
        continue;
      }
      let chave = null;
      try {
        chave = registro.chaveDe(f.id);
      } catch (err) {
        avisar('Não consegui abrir a chave da empresa ' + f.id + ' (' + (err.name || 'erro') + ').' +
          ' O aviso fica para depois.');
        return atrasar(f);
      }
      let aviso = null;
      let sumiu = false;
      try {
        aviso = decifrar(chave, f.id, f.origem, it.nome, fs.readFileSync(path.join(pasta, f.id, f.origem, it.nome)));
      } catch (err) {
        sumiu = err.code === 'ENOENT';
      } finally {
        chave.fill(0);
      }
      if (sumiu) { tirarDaFila(f, it); continue; }
      if (!aviso) {
        const msgOk = 'Aviso da empresa ' + f.id + ' não abre (copiado, adulterado ou de outra chave): ' +
          'foi para nao-entregues.';
        if (!moverNaoEntregue(f, it, msgOk, null, false)) return atrasar(f);
        continue;
      }
      it.tentou = true;
      const status = await entregar(f.id, aviso);
      const tipo = tipoDoStatus(status);
      if (tipo === 'repetir') return atrasar(f);
      if (tipo === 'apagar') {
        marcas.delete(chaveMarca(f.id, aviso.caminho, aviso.ip));
        apagarArquivo(f, it);
        continue;
      }
      // recusa (4xx menos 408 e 429): guarda para o dono ver; não apaga
      if (status === 401 || status === 403 || status === 404) marcarRecusa(f.id, aviso.caminho, aviso.ip);
      const base = 'Aviso recusado pela empresa ' + f.id + ' (' + aviso.caminho + ', status ' + status + '): ';
      const msgOk = base + 'guardado em nao-entregues. ' + FRASE_BANCO;
      const msgCheia = base + 'nao-entregues cheia, apagado. ' + FRASE_BANCO;
      if (!moverNaoEntregue(f, it, msgOk, msgCheia, true)) return atrasar(f);
    }
  }

  // true se o aviso deve ser guardado (empresa fechada, ou já há aviso dessa origem esperando). Recusa recente do
  // endereço: false, o pedido segue direto para a empresa
  function deveGuardar(id, caminho, ip) {
    if (!origemDe(caminho)) return false;
    if (marcado(id, caminho, ip)) return false;
    if (!processos.aberta(id)) return true;
    const f = filas.get(id + ' ' + origemDe(caminho));
    return !!f && f.itens.length > 0;
  }

  // true se o endereço está marcado por recusa e a fila da origem não está vazia: o pedido não passa na frente da fila
  function esperarFila(id, caminho, ip) {
    if (!origemDe(caminho)) return false;
    if (!marcado(id, caminho, ip)) return false;
    const f = filas.get(id + ' ' + origemDe(caminho));
    return !!f && f.itens.length > 0;
  }

  // lê a pasta: apaga o que ficou pela metade (.tmp) e conta o que está na fila de cada empresa e origem. Pasta que não
  // se lê: avisa e segue com as outras
  function carregarFilas() {
    let entradas = [];
    try { entradas = fs.readdirSync(pasta, { withFileTypes: true }); } catch (e) { return; }
    for (const d of entradas) {
      if (!d.isDirectory() || !RE_ID.test(d.name)) continue;
      for (const origem of ORIGENS_LISTA) {
        const dir = path.join(pasta, d.name, origem);
        let nomes = [];
        try {
          nomes = fs.readdirSync(dir);
        } catch (e) {
          if (e.code !== 'ENOENT') {
            avisar('Não consegui ler a fila ' + origem + ' da empresa ' + d.name + ' (' + (e.code || 'erro') + ').');
          }
          continue;
        }
        const f = fila(d.name, origem);
        for (const nome of nomes) {
          if (nome.endsWith('.tmp')) { removerArquivo(path.join(dir, nome)); continue; }
          const m = RE_NOME.exec(nome);
          if (!m) continue;
          let tam = 0;
          try { tam = fs.statSync(path.join(dir, nome)).size; } catch (e) { continue; }
          f.itens.push({ nome, impr: m[3], tam, ipk: null, tentou: false });
          f.impressoes.add(m[3]);
          f.bytes += tam;
        }
        f.itens.sort(porNome);
      }
    }
  }

  // apaga, em nao-entregues, o que passou de tempos.guardaNaoEntregue desde a chegada
  function limparNaoEntregues() {
    const base = path.join(pasta, PASTA_NAO_ENTREGUES);
    let empresas = [];
    try { empresas = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return; }
    const t = agora();
    for (const d of empresas) {
      if (!d.isDirectory() || !RE_ID.test(d.name)) continue;
      for (const origem of ORIGENS_LISTA) {
        for (const dir of [path.join(base, d.name, origem), path.join(base, d.name, origem, PASTA_RECUSADOS)]) {
          let nomes = [];
          try { nomes = fs.readdirSync(dir); } catch (e) { continue; }
          for (const nome of nomes) {
            const m = RE_NOME.exec(nome);
            if (m && t - Number(m[1]) > tempos.guardaNaoEntregue) removerArquivo(path.join(dir, nome));
          }
        }
      }
    }
  }

  // lê a fila do disco e agenda a entrega de cada fila. Só a primeira chamada faz efeito.
  function iniciar() {
    if (iniciado) return;
    iniciado = true;
    carregarFilas();
    limparNaoEntregues();
    tmrLimpeza = setInterval(limparNaoEntregues, tempos.limpezaDia);
    tmrLimpeza.unref();
    for (const f of [...filas.values()]) pedirEntrega(f);
  }

  function situacao() {
    let avisos = 0;
    let bytes = 0;
    const empresas = [];
    for (const f of filas.values()) {
      if (f.itens.length === 0) continue;
      avisos += f.itens.length;
      bytes += f.bytes;
      empresas.push({
        id: f.id, origem: f.origem, avisos: f.itens.length, falhas: f.falhas, esperaAte: f.esperaAte || null,
      });
    }
    return { avisos, bytes, entregando: ativas, empresas };
  }

  // não entrega mais nada; espera a entrega em curso (até tempos.encerrar) e para os timers. Os avisos ficam no disco.
  function encerrar() {
    if (promessaEncerrar) return promessaEncerrar;
    encerrando = true;
    esperando.length = 0;
    if (tmrLimpeza) clearInterval(tmrLimpeza);
    tmrLimpeza = null;
    for (const f of filas.values()) {
      if (f.tmr) clearTimeout(f.tmr);
      f.tmr = null;
    }
    let tmr = null;
    const limite = new Promise((ok) => { tmr = setTimeout(ok, tempos.encerrar); });
    promessaEncerrar = Promise.race([Promise.allSettled([...emCurso]), limite]).then(() => clearTimeout(tmr));
    return promessaEncerrar;
  }

  return { ehAviso, deveGuardar, esperarFila, guardar, iniciar, situacao, encerrar };
}

module.exports = { criar, TEMPOS_PADRAO, LIMITES_PADRAO };
