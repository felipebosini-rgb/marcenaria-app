'use strict';
/*
 * Servidor Klistocch — roda no computador da marcenaria (Windows) ou na nuvem (KLISTOCCH_NUVEM=1, ver ambiente.js).
 * Sem dependências: só o Node. Guarda tudo em ./dados (db.json + fotos/).
 * No computador, o sistema do escritório abre em http://localhost:8787 e os celulares dos marceneiros
 * conectam pelo Wi-Fi (app Klistocch Campo). Na nuvem, todos entram pelo endereço https da empresa.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const cobranca = require('./cobranca');
const certificado = require('./certificado');
const segredo = require('./segredo');
const notas = require('./notas');
const sefaz = require('./sefaz');
const emissor = require('./emissor');
const empresa = require('./empresa');
const novidadesMod = require('./novidades-sistema');
const financeiro = require('./financeiro');
// pacote fiscal (TypeScript rodado direto pelo Node >= 22.18); carregado em iniciar(), null se o Node for antigo
let fiscal = null;
const parcelas = require('./parcelas');
const amb = require('./ambiente');
const acessoMod = require('./acesso');
const backupNuvem = require('./backup-nuvem');
const diarioMod = require('./diario');
const rotinas = require('./rotinas');
const axiordos = require('./axiordos');
const custoPrevisto = require('./custo-previsto');
const aceite = require('./aceite');
const medicao = require('./medicao');
const csp = require('./csp');
const tela = require('./tela');
const whatsappMod = require('./whatsapp');
// módulos vendidos à parte: o fornecedor liga no .env da instalação (KLISTOCCH_MODULOS=atendente). Ver servidor/modulos.js.
// porteiro: os módulos vêm da entrada (sem entrada válida, a lista fica vazia e o processo sai logo abaixo)
const modulos = require('./modulos').criar(amb.PORTEIRO ? { KLISTOCCH_MODULOS: (amb.ENTRADA ? amb.ENTRADA.modulos : []).join(',') } : process.env);
const { gravarArquivoSeguro, lerJson } = require('./arquivo');
const disco = require('./disco');
const NUVEM = amb.NUVEM;
if (NUVEM && amb.problemasNuvem().length) {
  console.error('\nO Klistocch na nuvem não liga sem estas variáveis:\n - ' + amb.problemasNuvem().join('\n - ') + '\n');
  process.exit(2);
}
// porteiro: a pasta do programa não pode ter dados nem configuração de outra instalação (a empresa tem pasta própria)
if (amb.PORTEIRO && (fs.existsSync(path.join(__dirname, 'dados')) || fs.existsSync(path.join(__dirname, 'config.json')))) {
  console.error('Não ligo: há dados de outra instalação na pasta do programa.');
  process.exit(2);
}

const RAIZ = __dirname;
// Instalado no Windows: os dados ficam em ProgramData (o launcher informa por KLISTOCCH_DADOS).
const DADOS = process.env.KLISTOCCH_DADOS ? path.resolve(process.env.KLISTOCCH_DADOS) : path.join(RAIZ, 'dados');
const FOTOS = path.join(DADOS, 'fotos');
const BACKUP = path.join(DADOS, 'backup');
const ARQUIVOS = path.join(DADOS, 'arquivos');
const WEB = fs.existsSync(path.join(RAIZ, 'web')) ? path.join(RAIZ, 'web') : path.join(RAIZ, '..', 'web');
const CFG_ARQ = path.join(process.env.KLISTOCCH_DADOS ? DADOS : RAIZ, 'config.json');
const DB_ARQ = path.join(DADOS, 'db.json');
const COLS = ['clientes', 'projetos', 'ocorrencias', 'config', 'materiais', 'notas', 'notasFiscais', 'contasPagar', 'chavesOp', 'compromissos', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'novidadesVistas', 'axiordosProjetos', 'custosPrevistos', 'aceitesCliente', 'medicoes'];
// coleções que só o servidor grava (a tela lê, mas não escreve por /api/op nem por /api/import).
// novidadesVistas: até qual novidade do sistema cada pessoa já viu (novidades-sistema.js); nunca vai à tela (vista).
// chavesOp: chave de operação → resposta guardada por 72 h (§13.2); nunca vai a tela nem ao celular (vista).
// contatosWhatsapp e conversas: o servidor grava a cada mensagem do WhatsApp (whatsapp/index.js); a tela só lê, com whatsapp.atender.
// solicitacoes: pedidos de orçamento que a atendente registra (whatsapp/ferramentas.js); a tela só lê, com whatsapp.atender.
// aprovacoes: pedidos de aprovação da atendente (visita, desmarcar, virar projeto; whatsapp/aprovacoes.js); a tela lê
// com whatsapp.aprovar e decide por /api/whatsapp/aprovacao.
// axiordosProjetos: o .axarq do Axiordos por projeto, com as versões (axiordos.js); grava só por /api/axiordos.
// aceitesCliente: o pedido de aprovação do cliente (aceite.js); grava só pelas rotas /api/aceite
// custosPrevistos: o custo previsto fechado de cada projeto (custo-previsto.js); grava só por /api/custo/fechar.
// Quem não tem proj.custo recebe a lista sem dinheiro (vista.js); o celular da obra não recebe a coleção.
// medicoes: a ficha de medição (medicao.js) é gravada pela tela por /api/op, com conferência do módulo; por isso NÃO está em SO_SERVIDOR.
const SO_SERVIDOR = ['notasFiscais', 'chavesOp', 'contatosWhatsapp', 'conversas', 'solicitacoes', 'aprovacoes', 'novidadesVistas', 'axiordosProjetos', 'custosPrevistos', 'aceitesCliente'];
const PRAZO_CHAVE = 72 * 3600 * 1000;
const CHAVE_OP = /^op[0-9a-f]{24}$/;
// chave de operação (op…) vale 72 h; a do aviso do Asaas (av…) vale 30 dias, para o aviso repetido não voltar a valer
const PRAZO_AVISO = 30 * 24 * 3600 * 1000;
function chaveVencida(k, x, agora) {
  const prazo = String(k).startsWith('av') ? PRAZO_AVISO : PRAZO_CHAVE;
  return !(x && Number(x.em) > agora - prazo);
}
// chave do aviso do Asaas: 'av' + 32 letras do sha256 do id do evento (o mesmo aviso repetido tem a mesma chave)
function chaveAviso(corpo) {
  const id = corpo && corpo.id;
  if (typeof id !== 'string' || id.length < 1 || id.length > 200) return '';
  return 'av' + crypto.createHash('sha256').update('asaas|' + id).digest('hex').slice(0, 32);
}
const MAX_FOTO = 20 * 1024 * 1024;
const MAX_JSON = 2 * 1024 * 1024;

for (const d of [DADOS, FOTOS, BACKUP, ARQUIVOS]) fs.mkdirSync(d, { recursive: true });

// ---------- trava da pasta dos dados (nuvem) ----------
// Dois servidores na mesma pasta estragam o db.json (troca de versão malfeita, contêiner esquecido ligado).
// A trava diz quem é o dono e recebe uma batida a cada 10 s; quem chega espera até 45 s ela ficar velha (30 s sem batida).
const TRAVA = path.join(DADOS, 'servidor.trava');
const EU = crypto.randomBytes(8).toString('hex');
function lerTrava() { try { return JSON.parse(fs.readFileSync(TRAVA, 'utf8')); } catch (e) { return null; } }
function bater() { try { gravarArquivoSeguro(TRAVA, JSON.stringify({ dono: EU, host: os.hostname(), pid: process.pid, batida: Date.now() })); } catch (e) { console.error('Trava:', e.message); } }
function dormir(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function soltarTrava() { const t = lerTrava(); if (t && t.dono === EU) { try { fs.unlinkSync(TRAVA); } catch (e) { /* segue */ } } }
if (NUVEM) {
  const ate = Date.now() + (Number(process.env.KLISTOCCH_TRAVA_ESPERA_S) || 45) * 1000;
  for (;;) {
    const t = lerTrava();
    if (!t || Date.now() - Number(t.batida || 0) > 30000) {
      bater(); dormir(amb.PORTEIRO ? 200 : 1500); // porteiro: um processo por empresa já é garantido; a trava é a segunda proteção
      const depois = lerTrava();
      if (depois && depois.dono === EU) break; // outro chegou junto e ganhou: espera de novo
    }
    if (Date.now() > ate) { console.error('\nOutro servidor Klistocch está usando a pasta ' + DADOS + ' (' + ((lerTrava() || {}).host || '?') + '). Pare o outro antes de ligar este.\n'); process.exit(3); }
    dormir(1000);
  }
  setInterval(bater, 10000).unref();
  process.on('exit', soltarTrava); // qualquer saída (inclusive "não ligo: volume errado") solta a trava
}

// ---------- gravação segura (arquivo.js): cópia, fsync e troca ----------
// avisos que a tela do escritório mostra (dados recuperados de backup etc.)
const avisos = [];
function avisar(texto) { avisos.push({ em: new Date().toISOString(), texto }); console.error('AVISO: ' + texto); }
function guardarIlegivel(arq) {
  const ruim = arq + '.ilegivel-' + Date.now();
  try { fs.copyFileSync(arq, ruim); } catch (e) { /* segue */ }
  return ruim;
}

// ---------- configuração (porta e chave de acesso) ----------
let cfg = {};
if (fs.existsSync(CFG_ARQ)) {
  try { cfg = lerJson(CFG_ARQ); }
  catch (e) {
    const ruim = guardarIlegivel(CFG_ARQ);
    try { cfg = lerJson(CFG_ARQ + '.bak'); avisar('As configurações estavam danificadas e foram recuperadas da última cópia. O arquivo danificado ficou em ' + ruim + '.'); }
    catch (e2) { cfg = {}; avisar('As configurações estavam danificadas e não havia cópia. Confira banco, certificado, Receita e backup em Configurações, e passe a nova chave aos celulares. O arquivo danificado ficou em ' + ruim + '.'); }
  }
}
if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) cfg = {};
if (!cfg.porta) cfg.porta = 8787;
const PORTA = amb.PORTA || (NUVEM ? 8080 : cfg.porta);
if (!cfg.chave) cfg.chave = String(crypto.randomInt(100000, 1000000));
if (!cfg.chaveCampo || cfg.chaveCampo === cfg.chave) cfg.chaveCampo = String(crypto.randomInt(100000, 1000000));
// na nuvem a chave dos celulares tem 12 números (pela internet, 6 números se adivinham); digitada com ou sem os traços
const soDigitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');
if (NUVEM && soDigitos(cfg.chaveCampo).length < 12) {
  cfg.chaveCampo = [0, 1, 2].map(() => String(crypto.randomInt(0, 10000)).padStart(4, '0')).join('-');
  console.log('Chave nova dos celulares para a nuvem (12 números). Veja em Configurações → Celulares e passe aos marceneiros.');
}
// guarda também a versão anterior (config.json.bak) para recuperar se o arquivo se perder
// devolve true quando o arquivo ficou gravado (ou já estava igual)
function salvarConfig() {
  try {
    const texto = JSON.stringify(cfg, null, 2);
    let atual = null;
    try { atual = fs.readFileSync(CFG_ARQ, 'utf8'); } catch (e) { atual = null; }
    if (atual === texto) return true;
    if (atual) { try { JSON.parse(atual); gravarArquivoSeguro(CFG_ARQ + '.bak', atual); } catch (e) { /* atual ilegível: não vira cópia */ } }
    gravarArquivoSeguro(CFG_ARQ, texto);
    return true;
  } catch (e) { console.error('Erro ao gravar a configuração:', e.message); return false; }
}
segredo.protegerTudo(cfg); // no Windows, cifra senhas que ainda estejam em texto
// senhas da versão anterior (aes1) viram aes2, presas ao campo. Antes, cópia do config.json; sem cópia, não converte
let convertidas = null; // número de senhas convertidas; a mensagem só sai depois de o config.json ficar gravado
if (segredo.antigos(cfg).length) {
  let copiou = false;
  try { gravarArquivoSeguro(CFG_ARQ + '.antes-aes2', JSON.stringify(cfg, null, 2)); copiou = true; }
  catch (e) { console.error('Não consegui guardar a cópia do config.json antes de converter as senhas. Elas seguem no formato antigo: ' + e.message); }
  if (copiou) convertidas = segredo.converterAntigos(cfg);
}
// nota fiscal: instalação que já emitia ganha a tabela de impostos e a operação padrão (a nota de hoje sai igual)
emissor.migrarFiscal(cfg);
const gravou = salvarConfig();
if (convertidas !== null) {
  if (gravou) console.log('Senhas convertidas para o formato novo: ' + convertidas + '. Cópia do config.json: config.json.antes-aes2.');
  else console.error('Não consegui gravar o config.json com as senhas convertidas. Elas seguem no formato antigo no disco; tento de novo ao ligar o servidor.');
}
// configuração da cobrança com as senhas abertas (só em memória)
const cfgCobranca = () => cobranca.configAsaas(segredo.aberto(cfg));

// ---------- banco (arquivo JSON, gravação atômica) ----------
let db = { seq: 0, cols: { clientes: {}, projetos: {}, ocorrencias: {}, config: {}, materiais: {}, notas: {}, notasFiscais: {}, contasPagar: {}, chavesOp: {}, compromissos: {}, contatosWhatsapp: {}, conversas: {}, solicitacoes: {}, aprovacoes: {}, novidadesVistas: {}, axiordosProjetos: {}, custosPrevistos: {}, aceitesCliente: {}, medicoes: {} } };
// diário das gravações (diario.js): cada gravação vai ao disco antes de mudar a memória
const diario = diarioMod.criar(DADOS, { teste: !!process.env.KLISTOCCH_TESTE_DIARIO });
function bancoValido(o) { return o && typeof o === 'object' && o.cols && typeof o.cols === 'object'; }
// o backup mais recente que abre (cópias do dia guardadas neste computador)
function ultimoBackupBom() {
  let nomes = [];
  try { nomes = fs.readdirSync(BACKUP).filter((f) => /^db-.*\.json$/.test(f)).sort().reverse(); } catch (e) { nomes = []; }
  for (const n of nomes) { try { const o = lerJson(path.join(BACKUP, n)); if (bancoValido(o)) return { nome: n, db: o }; } catch (e) { /* tenta o anterior */ } }
  return null;
}
// Na nuvem: já houve usuários nesta pasta, mas o banco sumiu (volume montado errado, cópia pela metade). Ligar vazio
// faria os celulares apagarem o que têm e o backup do dia esconder os anteriores: não liga.
if (NUVEM && !fs.existsSync(DB_ARQ) && !ultimoBackupBom() && fs.existsSync(path.join(DADOS, 'usuarios.json')) && !amb.sim(process.env.KLISTOCCH_INICIAR_VAZIO)) {
  console.error('\nA pasta dos dados (' + DADOS + ') tem usuários mas não tem o banco (db.json). Confira se o volume certo está montado ou restaure um backup (servidor/restaurar.js).' +
    '\nSe for mesmo para começar vazio, ligue uma vez com KLISTOCCH_INICIAR_VAZIO=1.\n');
  process.exit(2);
}
{
  let lido = null, problema = '';
  if (fs.existsSync(DB_ARQ)) {
    try { lido = lerJson(DB_ARQ); if (!bancoValido(lido)) { lido = null; problema = 'danificados'; } } catch (e) { problema = 'danificados'; }
  } else if (ultimoBackupBom()) problema = 'ausentes';
  if (problema) {
    const ruim = problema === 'danificados' ? guardarIlegivel(DB_ARQ) : '';
    const bk = ultimoBackupBom();
    if (!bk) {
      // não sobe vazio: os celulares apagariam o que têm guardado e a próxima gravação cobriria o arquivo
      console.error('\nOs dados (db.json) estão ' + problema + ' e não há backup neste computador para recuperar.' + (ruim ? ' Cópia do arquivo em ' + ruim + '.' : '') +
        '\nRestaure uma cópia do backup externo (pasta Klistocch-backup) como db.json na pasta dos dados e ligue de novo.');
      process.exit(2);
    }
    lido = bk.db;
    // salto na numeração: toda tela e celular recebe a lista inteira de novo (não mistura com o que tinha antes)
    lido.seq = (Number(lido.seq) || 0) + 1000000;
    avisar('Os dados do servidor estavam ' + problema + ' e foram recuperados do backup ' + bk.nome + '. O que foi feito depois desse backup pode faltar: confira os últimos lançamentos.' + (ruim ? ' O arquivo danificado ficou em ' + ruim + '.' : ''));
  }
  if (lido) { db = lido; db.seq = Number(db.seq) || 0; for (const c of COLS) if (!db.cols[c] || typeof db.cols[c] !== 'object') db.cols[c] = {}; }
  // diário: o que foi confirmado à tela depois do último db.json (§13.1)
  let reaplicados = 0;
  if (diario.existe()) {
    if (problema) {
      // banco recuperado do backup (seq com salto): o diário é do banco perdido e não se encaixa; fica guardado
      const g = diario.guardar(BACKUP);
      avisar('O diário de gravações do banco danificado não foi aplicado sobre o backup e ficou guardado em ' + g.join(', ') + '.');
    } else {
      const r = diario.ler(db.seq);
      for (const l of r.lotes) { aplicarLote(l, false); reaplicados++; }
      for (const a of r.avisos) avisar(a);
      if (r.parou) { const g = diario.guardar(BACKUP); avisar('Os diários de gravação foram guardados para conferência em ' + g.join(', ') + '.'); }
      if (reaplicados) console.log('Diário: ' + reaplicados + ' gravação(ões) reaplicada(s) depois do último db.json (seq ' + db.seq + ').');
    }
  }
  let mudou = !!problema || reaplicados > 0;
  // parcelas antigas ganham id (o boleto passa a ser achado pelo id, não pela posição)
  let migrou = false;
  for (const p of Object.values(db.cols.projetos)) if (p && Array.isArray(p.parcelas) && p.parcelas.some((x) => x && !x.id)) { p.parcelas = parcelas.comIds(p.parcelas); migrou = true; }
  // versão (v) em todo documento (§13.2): os de antes desta versão ganham a de agora
  const semV = COLS.some((c) => c !== 'chavesOp' && Object.values(db.cols[c]).some((d) => d && typeof d === 'object' && !Number.isInteger(d.v)));
  let subiuSeq = false; const ganharamV = [];
  if (migrou || semV) {
    db.seq += 1; subiuSeq = true; // as telas recebem a lista nova inteira
    for (const c of COLS) if (c !== 'chavesOp') for (const d of Object.values(db.cols[c])) if (d && typeof d === 'object' && !Number.isInteger(d.v)) { d.v = db.seq; ganharamV.push(d); }
    mudou = true;
  }
  // chaves vencidas (op… 72 h; av… do aviso do Asaas, 30 dias)
  for (const [k, x] of Object.entries(db.cols.chavesOp)) if (chaveVencida(k, x, Date.now())) { delete db.cols.chavesOp[k]; mudou = true; }
  // primeira vez: o banco vazio já vai para o disco (assim um banco que some depois é percebido).
  // Com tudo no db.json, os diários são apagados; se a gravação falhar, ficam (o próximo corte cuida deles).
  if (mudou || diario.existe() || !fs.existsSync(DB_ARQ)) {
    try { gravarArquivoSeguro(DB_ARQ, JSON.stringify(db)); diarioMod.fsyncPasta(DADOS); diario.apagar(); }
    catch (e) {
      console.error('Erro ao gravar os dados ao ligar (o diário fica até a próxima gravação):', e.message);
      // O +1 da migração não passou pelo diário: sem registro, as próximas linhas pulariam um número em relação ao
      // db.json do disco e a partida seguinte pararia ("pulou"). Registra a migração como um lote vazio com esse número
      // (memória = disco + diário). Se nem o diário gravar, desfaz a migração inteira na memória (seq e os v dados
      // agora): sem isso o próximo lote repetiria o número e uma tela com a versão velha passaria (revisão, achado 1).
      if (subiuSeq) {
        try { diario.escrever(JSON.stringify({ seq: db.seq, em: Date.now(), ops: [], migracao: 'versao' })); }
        catch (e2) { db.seq -= 1; for (const d of ganharamV) delete d.v; console.error('O diário também não gravou ao ligar:', e2.message); }
      }
    }
  }
  diario.abrir();
}
const log = []; // últimas operações para os celulares acompanharem
let sujo = false, gravando = false;
let geracao = 0; // muda a cada gravação imediata: uma gravação em segundo plano mais velha não cobre a nova
function gravarAgora() {
  if (gravando) { sujo = true; return; }
  gravando = true; sujo = false;
  const tmp = DB_ARQ + '.tmp';
  const minha = geracao;
  // grava e força a ida ao disco antes de trocar o arquivo (disco.js: também com as permissões do Node)
  disco.gravarComSync(tmp, JSON.stringify(db), (err) => {
    if (err) { console.error('Erro ao gravar os dados:', err.message); return falhou(); }
    renomear(5);
  });
  // no Windows o antivírus ou o backup podem segurar o arquivo por um instante: tenta de novo
  // A conferência da geração e a troca do arquivo acontecem juntas (rename síncrono): uma gravação imediata
  // (gravarSincrono) não consegue entrar no meio e ser coberta depois por este db.json mais velho, nem o diário
  // ser cortado duas vezes.
  function renomear(n) {
    if (minha !== geracao) { fs.unlink(tmp, () => {}); return fim(); }
    try { fs.renameSync(tmp, DB_ARQ); }
    catch (e) {
      if (n > 1) return setTimeout(() => renomear(n - 1), 200);
      console.error('Erro ao gravar os dados:', e.message);
      return falhou();
    }
    cortarDiario();
    fim();
  }
  function falhou() { gravando = false; clearTimeout(tmrGravar); tmrGravar = setTimeout(gravarAgora, 5000); }
  function fim() { gravando = false; if (sujo) agendarGravacao(); }
}
let tmrGravar = null;
function agendarGravacao() { clearTimeout(tmrGravar); tmrGravar = setTimeout(gravarAgora, 300); }
// o db.json com tudo o que está no diário foi trocado no disco: o diário atual vira o anterior e começa outro
function cortarDiario() {
  diarioMod.fsyncPasta(DADOS);
  try { diario.cortar(); } catch (e) { console.error('Erro ao cortar o diário:', e.message); }
}
// gravação imediata (antes de importar, de falar com a Receita, ao desligar): não espera o intervalo
function gravarSincrono() {
  clearTimeout(tmrGravar);
  geracao++;
  sujo = false;
  try { gravarArquivoSeguro(DB_ARQ, JSON.stringify(db), '.saida.tmp'); cortarDiario(); return true; }
  catch (e) { console.error('Erro ao gravar os dados:', e.message); agendarGravacao(); return false; }
}
// ao desligar: com tudo no db.json, os diários são apagados (se a gravação falhar, ficam para a próxima partida)
function gravarSaida() { if (gravarSincrono()) diario.apagar(); }

// aplica na memória um lote que já está no diário (também ao ligar, na reaplicação). Todo documento gravado ganha
// v = seq do lote (versão global e sempre crescente, §13.2).
function aplicarLote(l, registrar) {
  for (const o of l.ops) {
    const col = db.cols[o.coll];
    if (!col) continue;
    if (o.op === 'delete') delete col[o.id];
    else {
      const base = o.op === 'set' ? {} : (col[o.id] && typeof col[o.id] === 'object' ? col[o.id] : {});
      col[o.id] = Object.assign({}, base, o.data || {}, { v: l.seq });
    }
    if (registrar && o.coll !== 'chavesOp') log.push({ seq: l.seq, coll: o.coll, id: o.id, doc: o.op === 'delete' ? null : col[o.id] });
  }
  // a chave de operação vai no mesmo lote: gravou a operação = gravou a chave (§13.10 item 1)
  if (l.chave && l.resposta) db.cols.chavesOp[l.chave] = { em: l.em, status: l.resposta.status || 200, corpo: l.resposta.corpo == null ? null : l.resposta.corpo, alvo: l.resposta.alvo || '' };
  db.seq = l.seq;
}
let avisouDisco = 0;
// grava um lote de operações: uma linha no diário com fsync e só então a memória. Tudo ou nada. Síncrono de propósito
// (dezenas de chamadores não esperam promessa). Falha no disco: lança 503 e nada muda.
// opcoes: { chave: 'op…', alvo: 'coll/id', status, resposta: corpo ou (seq) => corpo } (a resposta repetida da chave)
function aplicarVarios(ops, opcoes) {
  opcoes = opcoes || {};
  const seq = db.seq + 1;
  const linha = { seq, em: Date.now(), ops: ops.map((o) => {
    if (!db.cols[o.coll] || !['set', 'update', 'delete'].includes(o.op)) throw new Error('operação inválida: ' + o.op + ' em ' + o.coll);
    const x = { op: o.op, coll: o.coll, id: String(o.id) };
    if (o.op !== 'delete') x.data = o.data;
    return x;
  }) };
  if (opcoes.chave) {
    let corpo = typeof opcoes.resposta === 'function' ? opcoes.resposta(seq) : (opcoes.resposta == null ? null : opcoes.resposta);
    if (JSON.stringify(corpo).length > 4096) corpo = null; // resposta grande não é guardada (só o "deu certo")
    linha.chave = opcoes.chave;
    linha.resposta = { status: opcoes.status || 200, corpo, alvo: opcoes.alvo || '' };
  }
  const texto = JSON.stringify(linha);
  try { diario.escrever(texto); }
  catch (e) {
    if (Date.now() - avisouDisco > 10 * 60000) { avisouDisco = Date.now(); avisar('O servidor não conseguiu gravar no disco (' + (e.code || e.message) + '). As alterações estão sendo recusadas até o disco voltar: confira o espaço livre e o disco do servidor.'); }
    throw Object.assign(new Error('Não consegui gravar no disco do servidor (' + (e.code || e.message) + '). Nada foi alterado: tente de novo.'), { status: e.code === 'ENOSPC' ? 507 : 503, codigo: 'gravacao' });
  }
  // a memória recebe exatamente o que está no diário (o mesmo que a reaplicação ao ligar faria)
  aplicarLote(JSON.parse(texto), true);
  if (log.length > 3000) log.splice(0, log.length - 3000);
  agendarGravacao();
  return seq;
}
function aplicar(op, coll, id, data) { return aplicarVarios([{ op, coll, id, data }]); }
// chaves vencidas (op… com mais de 72 h, av… com mais de 30 dias) saem (um lote só); ao ligar já saíram da memória
function podarChaves() {
  const agora = Date.now();
  const velhas = Object.keys(db.cols.chavesOp).filter((k) => chaveVencida(k, db.cols.chavesOp[k], agora));
  if (velhas.length) { try { aplicarVarios(velhas.map((k) => ({ op: 'delete', coll: 'chavesOp', id: k }))); } catch (e) { /* tenta na próxima hora */ } }
}
setInterval(podarChaves, 3600 * 1000).unref();

// ---------- backup ----------
function dataLocal(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// cópia do dia no próprio computador (guarda as últimas 14)
function backupLocal() {
  try {
    const nome = path.join(BACKUP, 'db-' + dataLocal() + '.json');
    if (!fs.existsSync(nome) && fs.existsSync(DB_ARQ)) fs.copyFileSync(DB_ARQ, nome);
    const todos = fs.readdirSync(BACKUP).filter((f) => /^db-.*\.json$/.test(f)).sort();
    while (todos.length > 14) fs.unlinkSync(path.join(BACKUP, todos.shift()));
  } catch (e) { /* segue */ }
}
// cópia fora do computador: pendrive, HD externo ou pasta do Google Drive / OneDrive.
// Leva os dados e as fotos. Não leva config.json nem certificados (têm senhas).
let estadoBackup = { ultimo: '', fotos: 0, erro: '' };
let backupRodando = false;
async function backupExterno() {
  const destino = cfg.backupPasta;
  if (!destino || backupRodando) return estadoBackup;
  backupRodando = true;
  try {
    if (!fs.existsSync(destino)) throw new Error('A pasta de backup não foi encontrada. O pendrive ou HD está conectado?');
    const base = path.join(destino, 'Klistocch-backup');
    await fs.promises.mkdir(path.join(base, 'fotos'), { recursive: true });
    if (fs.existsSync(DB_ARQ)) await fs.promises.copyFile(DB_ARQ, path.join(base, 'db-' + dataLocal() + '.json'));
    const dias = (await fs.promises.readdir(base)).filter((f) => /^db-.*\.json$/.test(f)).sort();
    while (dias.length > 30) await fs.promises.unlink(path.join(base, dias.shift()));
    const novas = await copiarNovos(FOTOS, path.join(base, 'fotos'), /^[a-f0-9]{16}\.(jpg|png|webp|gif)$/);
    // arquivos do projeto (SketchUp, PDF, imagens): também ficam fora do computador
    const arqs = await copiarNovos(ARQUIVOS, path.join(base, 'arquivos'), /^[a-f0-9]{16}\.[a-z0-9]{2,6}$/);
    estadoBackup = { ultimo: new Date().toISOString(), fotos: novas, arquivos: arqs, erro: '' };
  } catch (e) {
    estadoBackup = Object.assign({}, estadoBackup, { erro: e.message, tentativa: new Date().toISOString() });
    console.error('Backup externo:', e.message);
  } finally {
    backupRodando = false;
  }
  return estadoBackup;
}
// copia para o destino o que ainda não está lá (fotos e arquivos nunca mudam depois de enviados)
async function copiarNovos(origem, destino, padrao) {
  await fs.promises.mkdir(destino, { recursive: true });
  const ja = new Set(await fs.promises.readdir(destino));
  let n = 0;
  for (const f of await fs.promises.readdir(origem)) {
    if (ja.has(f) || !padrao.test(f)) continue;
    const tmp = path.join(destino, f + '.parcial');
    await fs.promises.copyFile(path.join(origem, f), tmp);
    await fs.promises.rename(tmp, path.join(destino, f));
    n++;
  }
  return n;
}
// foto ou arquivo excluído vai para a lixeira (some depois de 30 dias), nunca direto para o nada
function paraLixeira(pasta, nome) {
  const lix = path.join(pasta, 'lixeira');
  try { fs.mkdirSync(lix, { recursive: true }); fs.renameSync(path.join(pasta, nome), path.join(lix, nome)); const agora = new Date(); fs.utimesSync(path.join(lix, nome), agora, agora); } catch (e) { /* já não existe, ou a lixeira não abriu: a operação segue */ }
}
// foto nova: grava primeiro como <id>.tmp e só depois troca pelo nome definitivo. Assim, uma foto pela metade nunca
// tem o nome que a repetição de uma chave de envio procura (M2a1). Erro: apaga o .tmp e sai como erro de gravação.
function gravarFoto(id, corpo) {
  const tmp = path.join(FOTOS, id + '.tmp');
  try {
    const fd = disco.abrirParaGravar(tmp);
    try {
      disco.escreverTudo(fd, corpo);
      // disco sem suporte a fsync (EINVAL/ENOTSUP) não recusa a foto: a mesma tolerância do diário
      try { disco.forcar(fd); } catch (e) { if (e.code !== 'EINVAL' && e.code !== 'ENOTSUP') throw e; }
    } finally { fs.closeSync(fd); }
    for (let t = 1; ; t++) {
      try { fs.renameSync(tmp, path.join(FOTOS, id)); break; }
      catch (e) { if (t >= 5) throw e; dormir(100); }
    }
    diarioMod.fsyncPasta(FOTOS);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (x) { /* não chegou a existir */ }
    console.error('Erro ao gravar foto: ' + (e.code || e.message));
    throw erroGravacao(e);
  }
}
function limparLixeira() {
  for (const pasta of [FOTOS, ARQUIVOS]) {
    const lix = path.join(pasta, 'lixeira');
    try {
      for (const f of fs.readdirSync(lix)) {
        const a = path.join(lix, f);
        if (Date.now() - fs.statSync(a).mtimeMs > 30 * 24 * 3600 * 1000) fs.unlinkSync(a);
      }
    } catch (e) { /* sem lixeira */ }
  }
}
// algum projeto ainda usa esta foto ou este arquivo? (as versões do .axarq do Axiordos também seguram o arquivo)
function emUso(campo, id) {
  if (campo === 'arquivos' && aceite.pedidoComArquivo(db.cols.aceitesCliente, id)) return true;
  if (campo === 'arquivos' && Object.values(db.cols.axiordosProjetos).some((d) => d && Array.isArray(d.versoes) && d.versoes.some((v) => v && v.id === id))) return true;
  // a foto de um item de medição (inclusive de cômodo excluído) também segura o arquivo
  if (campo === 'fotos' && Object.values(db.cols.medicoes).some((d) => d && typeof d === 'object' && medicao.fotosDaMedicao(d).includes(id))) return true;
  return Object.values(db.cols.projetos).some((p) => (campo === 'fotos' ? (Array.isArray(p.fotos) ? p.fotos : []).includes(id) : (p.arquivos || []).some((a) => a && a.id === id)));
}
// foto que está numa medição e em nenhum projeto: o celular da obra não recebe (a medição é só do escritório)
function fotoSoDeMedicao(id) {
  const emMedicao = Object.values(db.cols.medicoes).some((d) => d && typeof d === 'object' && medicao.fotosDaMedicao(d, true).includes(id));
  return emMedicao && !Object.values(db.cols.projetos).some((p) => p && Array.isArray(p.fotos) && p.fotos.includes(id));
}
function backup() { backupLocal(); backupExterno(); limparLixeira(); }
setTimeout(backup, 5000);
setInterval(backup, 3600 * 1000);
// confere se a pasta existe e aceita gravação
function pastaGravavel(pasta) {
  if (!pasta || !path.isAbsolute(pasta)) return 'Informe o caminho completo da pasta, por exemplo E:\\ ou C:\\Users\\voce\\Google Drive.';
  try {
    if (!fs.statSync(pasta).isDirectory()) return 'Esse caminho não é uma pasta.';
    const t = path.join(pasta, '.klistocch-teste');
    fs.writeFileSync(t, 'ok'); fs.unlinkSync(t);
    return '';
  } catch (e) { return 'Não consegui gravar nessa pasta. Confira se ela existe e se o pendrive ou HD está conectado.'; }
}

// ---------- utilidades ----------
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.woff2': 'font/woff2' };
const EXT_TIPO = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
// pedido feito no próprio computador do servidor. Na nuvem nunca: lá tudo chega pelo Caddy, de "127.0.0.1" ou da rede interna.
function local(req) {
  if (NUVEM) return false;
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
// endereço de quem pediu: na nuvem, o X-Real-IP que o Caddy escreve ({client_ip}: o endereço real, já considerando a
// Cloudflare quando ela é configurada como proxy confiável). O X-Forwarded-For não é usado: o primeiro item dele pode
// vir escrito pelo próprio cliente.
function ipDe(req) {
  if (amb.CONFIAR_PROXY) {
    const x = String(req.headers['x-real-ip'] || '').trim();
    if (x && net.isIP(x)) return x;
  }
  return req.socket.remoteAddress || '';
}
const seguroHttps = (req) => NUVEM && (!amb.CONFIAR_PROXY || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
function igual(k, esperado) {
  const a = Buffer.from(String(k)), b = Buffer.from(String(esperado || ''));
  return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
// O pedido precisa vir pelo endereço deste computador (localhost, IP da rede ou nome do PC).
// Isso impede que um site aberto no navegador use um domínio próprio apontando para cá (DNS rebinding).
function hostOk(req) {
  const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (NUVEM) return amb.DOMINIOS.includes(h); // na nuvem, só o endereço público da empresa
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
  if (net.isIP(h)) return true; // endereço IP direto: o ataque de DNS rebinding sempre usa um nome de domínio
  const nome = os.hostname().toLowerCase();
  return h === nome || h === nome + '.local';
}
// Um site de terceiros aberto no navegador do escritório não pode falar com o servidor.
// O app Android usa a ponte nativa (sem Origin) e a tela do escritório vem do próprio servidor.
function origemOk(req) {
  const o = req.headers.origin;
  if (!o) return true;
  if (o === 'null') return false;
  try { return new URL(o).host === String(req.headers.host || ''); } catch (e) { return false; }
}
// travas em disco (travas.json): reiniciar o servidor não destrava quem estava travado
const travas = require('./travas').criar(path.join(DADOS, 'travas.json'), { avisar });
// Limite de chaves erradas por endereço: 10 erros em 10 minutos bloqueiam por 10 minutos.
const erros = travas.mapa('chave');
function bloqueado(ip) {
  const e = erros.get(acessoMod.chaveIp(ip));
  return !!(e && e.ate && e.ate > Date.now());
}
function anotaErro(ip) {
  const agora = Date.now(), k = acessoMod.chaveIp(ip);
  let e = erros.get(k);
  const estavaTravado = !!(e && e.ate > agora);
  if (!e || (agora - e.ini > 10 * 60000 && !(e.ate > agora))) e = { n: 0, ini: agora, ate: 0 };
  e.n += 1;
  if (e.n >= 10) e.ate = Math.max(e.ate || 0, agora + 10 * 60000);
  erros.delete(k); erros.set(k, e);
  acessoMod.podar(erros, agora); // nunca zera tudo de uma vez
  travas.marcar(!estavaTravado && e.ate > agora); // trava que acabou de ligar grava já (travas.js)
}
// 'admin' = escritório (computador e chave principal; na nuvem, usuário com sessão); 'campo' = celular da obra; null = sem acesso
function autorizado(req, url) {
  if (NUVEM) {
    const s = acesso.sessao(acessoMod.tokenDe(req, seguroHttps(req)));
    if (s) { req.usuario = s; return 'admin'; }
    const k = req.headers['x-chave'] || '';
    if (k && igual(soDigitos(k), soDigitos(cfg.chaveCampo))) return 'campo';
    return null;
  }
  if (local(req)) return 'admin';
  const k = req.headers['x-chave'] || url.searchParams.get('k') || '';
  if (igual(k, cfg.chave)) return 'admin';
  if (igual(k, cfg.chaveCampo)) return 'campo';
  return null;
}
// configurações sensíveis (banco, certificado, Receita, importação): no computador, só no próprio PC do servidor;
// na nuvem, qualquer usuário do escritório com sessão (as senhas passam pelo https)
// configurações sensíveis (banco, certificado, Receita, nota fiscal, backup, importação): no computador, só no próprio PC
// do servidor; na nuvem, só um usuário com papel de administrador
const podeConfigurar = (req, papel) => (NUVEM ? papel === 'admin' && !!(req.usuario && req.usuario.admin) : local(req));

// o que o celular da obra pode ver: clientes só com nome, telefone e endereço; projetos só em produção ou instalação
const CAMPO_CLIENTE = ['nome', 'telefone', 'endereco', 'complemento', 'bairro', 'cidade', 'uf', 'cep'];
const CAMPO_PROJETO = ['clienteId', 'nome', 'material', 'status', 'fotos', 'obs', 'inicioProducao', 'fimProducao', 'instalacaoEm', 'instalacaoHora', 'instalacaoDias', 'previsao', 'garantiaMeses', 'entregueEm', 'fechouEm', 'criadoEm', 'arquivos', 'segmento'];
const CAMPO_STATUS = ['producao', 'instalacao'];
// o celular não apaga fotos: "fotos" vindo dele vale como acréscimo (apps antigos mandam a lista inteira)
const CAMPO_EDITA = ['status', 'fechouEm', 'entregueEm', 'garantiaMeses', 'fotos', 'fotosAdd'];
function recorte(doc, campos) {
  const o = {};
  for (const k of campos) if (doc[k] !== undefined) o[k] = doc[k];
  return o;
}
// devolve {op, doc} já recortado para o celular da obra, ou null se o celular não deve ver a mudança
function paraCampo(coll, doc) {
  if (coll === 'clientes') return doc ? recorte(doc, CAMPO_CLIENTE) : null;
  if (coll === 'projetos') return doc && CAMPO_STATUS.includes(doc.status) ? recorte(doc, CAMPO_PROJETO) : null;
  return undefined; // ocorrências, configurações, matérias-primas, notas (preços), notas fiscais e compromissos não vão para a obra
}
// compromisso manual da agenda (visita, medição, reunião, feriado): confere o documento como fica depois de gravado.
// Devolve a mensagem do problema ou '' (tudo certo).
const COMP_CAMPOS = ['titulo', 'data', 'hora', 'horaFim', 'dias', 'clienteId', 'projetoId', 'endereco', 'obs', 'gcal', 'criadoEm', 'criadoPor', 'v', 'id',
  // bloco D (visita técnica pela atendente): tipo, quem vai, de onde veio e as marcas do agendador
  'tipo', 'responsavel', 'origem', 'origemNumero', 'aprovacaoId', 'clienteConfirmou', 'solicitacaoId', 'cancelado', 'canceladoEm', 'canceladoPor', 'lembreteEm', 'perguntouProjetoEm'];
const COMP_TIPOS = ['manual', 'visita_tecnica', 'assistencia'];
// gravados só pela atendente (servidor): o que vier da tela é ignorado e o gravado fica
const COMP_SO_SERVIDOR = ['origem', 'origemNumero', 'aprovacaoId', 'clienteConfirmou', 'solicitacaoId', 'canceladoEm', 'canceladoPor', 'lembreteEm', 'perguntouProjetoEm'];
const textoCurto = (x, max) => x == null || x === '' || (typeof x === 'string' && x.length <= max);
const momentoOk = (x) => x == null || x === '' || (typeof x === 'string' && x.length <= 40 && !isNaN(Date.parse(x)));
const dataIsoOk = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && !isNaN(Date.parse(x + 'T12:00:00Z')) && new Date(x + 'T12:00:00Z').toISOString().slice(0, 10) === x;
const horaOk = (x) => x == null || x === '' || (typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
// `mudou`: campos que este pedido grava. Cliente e projeto só são conferidos quando mudam (excluir o cliente depois
// não trava o compromisso, que mostra "Cliente removido").
function compromissoProblema(doc, cols, mudou) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return 'Compromisso inválido.';
  const extra = Object.keys(doc).find((k) => !COMP_CAMPOS.includes(k));
  if (extra) return 'Campo desconhecido no compromisso: ' + extra.slice(0, 40) + '.';
  const t = typeof doc.titulo === 'string' ? doc.titulo.trim() : '';
  if (!t || t.length > 120) return 'Informe o título do compromisso (até 120 letras).';
  if (!dataIsoOk(doc.data)) return 'Informe a data do compromisso.';
  if (!horaOk(doc.hora) || !horaOk(doc.horaFim)) return 'Horário inválido (use HH:MM).';
  if (doc.horaFim && !doc.hora) return 'Informe o horário de início antes do horário de fim.';
  if (doc.hora && doc.horaFim && doc.horaFim <= doc.hora) return 'O horário de fim precisa ser depois do início.';
  if (doc.dias != null && !(Number.isInteger(doc.dias) && doc.dias >= 1 && doc.dias <= 60)) return 'Duração: de 1 a 60 dias.';
  if (doc.hora && doc.dias != null && doc.dias > 1) return 'Compromisso com horário dura um dia só.';
  for (const [k, coll] of [['clienteId', 'clientes'], ['projetoId', 'projetos']]) {
    const v = doc[k];
    if (v == null || v === '' || (mudou && !mudou.includes(k))) continue;
    if (typeof v !== 'string' || !cols[coll][v]) return k === 'clienteId' ? 'Cliente não encontrado.' : 'Projeto não encontrado.';
  }
  const pj = doc.projetoId ? cols.projetos[doc.projetoId] : null;
  if (pj && doc.clienteId && (!mudou || mudou.includes('clienteId') || mudou.includes('projetoId')) && pj.clienteId !== doc.clienteId) return 'O projeto escolhido é de outro cliente.';
  if (doc.endereco != null && (typeof doc.endereco !== 'string' || doc.endereco.length > 300)) return 'Endereço muito longo.';
  if (doc.obs != null && (typeof doc.obs !== 'string' || doc.obs.length > 2000)) return 'Observação muito longa (até 2000 letras).';
  if (doc.gcal != null) {
    const g = doc.gcal;
    if (typeof g !== 'object' || Array.isArray(g) || Object.keys(g).some((k) => !['cal', 'id', 'h'].includes(k))) return 'Dados do Google Agenda inválidos.';
    if ((g.cal != null && (typeof g.cal !== 'string' || g.cal.length > 200)) || (g.id != null && (typeof g.id !== 'string' || g.id.length > 200)) || (g.h != null && (typeof g.h !== 'string' || g.h.length > 4000))) return 'Dados do Google Agenda inválidos.';
  }
  if (doc.criadoEm != null && doc.criadoEm !== '' && !dataIsoOk(doc.criadoEm)) return 'Data de criação inválida.';
  if (doc.criadoPor != null && (typeof doc.criadoPor !== 'string' || doc.criadoPor.length > 60)) return 'Autor inválido.';
  if (doc.tipo != null && doc.tipo !== '' && !COMP_TIPOS.includes(doc.tipo)) return 'Tipo de compromisso inválido.';
  for (const k of ['responsavel', 'origem', 'origemNumero', 'aprovacaoId', 'solicitacaoId', 'canceladoPor']) if (!textoCurto(doc[k], 64)) return 'Campo inválido no compromisso: ' + k + '.';
  for (const k of ['clienteConfirmou', 'cancelado']) if (doc[k] != null && typeof doc[k] !== 'boolean') return 'Campo inválido no compromisso: ' + k + '.';
  for (const k of ['canceladoEm', 'lembreteEm', 'perguntouProjetoEm']) if (!momentoOk(doc[k])) return 'Data inválida no compromisso: ' + k + '.';
  return '';
}
// só os clientes dos serviços em andamento vão para o celular
function colsCampo(cols) {
  const r = { clientes: {}, projetos: {}, ocorrencias: {}, config: {}, materiais: {}, notas: {}, notasFiscais: {}, contasPagar: {}, compromissos: {} };
  for (const id of Object.keys(cols.projetos)) { const d = paraCampo('projetos', cols.projetos[id]); if (d) r.projetos[id] = d; }
  for (const p of Object.values(r.projetos)) { const c = cols.clientes[p.clienteId]; if (c) r.clientes[p.clienteId] = recorte(c, CAMPO_CLIENTE); }
  return r;
}

// ---------- recorte por perfil (§6, §13.6 e §13.10 item 7) ----------
// O servidor manda a cada sessão só o que o perfil lê. No computador (sem login) e com a chave do escritório vale tudo;
// na nuvem, as permissões da sessão (acesso.js). O celular da obra usa o recorte próprio (paraCampo).
const TODAS_PERMS = new Set(acessoMod.PERMISSOES);
function permsDe(req, papel) {
  if (papel === 'campo') return new Set();
  if (NUVEM) return new Set((req.usuario && req.usuario.perms) || []);
  return TODAS_PERMS;
}
const { vista, vistaCols, opVista, colVisivel, regraVista, sem, CAMPOS_RECEBER, CAMPOS_CUSTO } = require('./vista').criar(() => db.cols, modulos.tem);
// novidades do SISTEMA (melhorias e correções): lista no repositório, uma vez por pessoa (servidor/novidades-sistema.js).
// KLISTOCCH_NOVIDADES troca a lista por um arquivo JSON (os testes de tela usam uma lista vazia).
const novidades = novidadesMod.criar({
  modulo: modulos.tem,
  lista: require(process.env.KLISTOCCH_NOVIDADES ? path.resolve(process.env.KLISTOCCH_NOVIDADES) : './novidades-sistema-lista'),
  cols: () => db.cols,
});
// assinatura do recorte: a tela guarda; quando muda (perfil trocado), pede a lista inteira e larga o que não vê mais
// (com os módulos ligados: ligar ou desligar um módulo muda o que a tela recebe)
const assinaturaRecorte = (perms) => crypto.createHash('sha256').update(Array.from(perms).sort().join(',') + '|' + modulos.lista().join(',')).digest('hex').slice(0, 8);
// versão das telas servidas (§13.7): muda quando o programa é atualizado; a tela aberta recarrega sozinha
const VERSAO_TELA = (() => {
  const h = crypto.createHash('sha256');
  // da página montada (tela.js). Parte que falta não impede o servidor de ligar: vai para o log, só a página dá 500, e a versão
  // fica vazia, que a tela já aberta ignora (com outro valor ela recarregaria e cairia no 500)
  try { h.update(tela.ler(path.join(WEB, 'index.html'))); } catch (e) {
    if (!e.code) { console.error('Tela não montada na partida: ' + e.message); return ''; }
    /* com code: sem a tela */
  }
  try { h.update(fs.readFileSync(path.join(WEB, 'shim.js'))); } catch (e) { /* sem a tela */ }
  return h.digest('hex').slice(0, 12);
})();

// pedido de boleto: projeto + parcela (pelo id; a posição fica para telas antigas)
function pedidoParcela(m) {
  const id = /^[A-Za-z0-9_-]{1,64}$/;
  return id.test(String(m.projetoId)) && (m.parcelaId ? id.test(String(m.parcelaId)) : Number.isInteger(m.indice));
}
// fotos e arquivos nunca mudam (o mesmo nome é sempre o mesmo conteúdo). Na nuvem o navegador guarda, mas pergunta a cada uso
// (no-cache + ETag → 304): sem sessão não reaparecem num computador compartilhado depois de "Sair".
const cacheArquivo = (local) => (NUVEM ? 'private, no-cache' : local);
function naoMudou(req, res, id) {
  if (String(req.headers['if-none-match'] || '') !== '"' + id + '"') return false;
  res.writeHead(304, { ETag: '"' + id + '"', 'Cache-Control': cacheArquivo('private') });
  res.end();
  return true;
}
function json(res, status, obj) {
  const corpo = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(corpo);
}
// tamanho anunciado acima do limite: recusa sem ler nada
function grandeDemais(req, max) { const n = Number(req.headers['content-length']); return isFinite(n) && n > max; }
const erroGrande = () => Object.assign(new Error('grande'), { status: 413 });
function lerCorpo(req, max) {
  return new Promise((ok, falha) => {
    if (grandeDemais(req, max)) { falha(erroGrande()); return; }
    const partes = []; let n = 0;
    // 60 s sem chegar nada: desiste (conexão presa não segura memória)
    let parado = setTimeout(() => { falha(Object.assign(new Error('parado'), { status: 408 })); req.destroy(); }, 60000);
    const fim = () => clearTimeout(parado);
    req.on('data', (c) => {
      clearTimeout(parado); parado = setTimeout(() => { falha(Object.assign(new Error('parado'), { status: 408 })); req.destroy(); }, 60000);
      n += c.length; if (n > max) { fim(); falha(erroGrande()); req.destroy(); } else partes.push(c);
    });
    req.on('end', () => { fim(); ok(Buffer.concat(partes)); });
    req.on('error', (e) => { fim(); falha(e); });
    req.on('close', fim);
  });
}
function ips() {
  const r = [];
  for (const lista of Object.values(os.networkInterfaces())) for (const i of lista || []) if (i.family === 'IPv4' && !i.internal) r.push(i.address);
  return r;
}

// ---------- arquivos ----------
const EXT_ARQUIVO = ['skp', 'layout', 'pdf', 'jpg', 'jpeg', 'png', 'webp', 'dwg', 'dxf', 'obj', 'dae', 'csv', 'xlsx', 'zip'];
const TIPO_ARQUIVO = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', csv: 'text/csv; charset=utf-8',
  skp: 'application/vnd.sketchup.skp', zip: 'application/zip', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const MAX_ARQUIVO = 400 * 1024 * 1024;
// erro de disco na gravação: nada foi guardado; o pedido sai com 503 (507 se o disco está cheio) e o servidor segue de pé
function erroGravacao(e) {
  const cod = (e && e.code) || 'desconhecido';
  return Object.assign(new Error('Não consegui gravar o arquivo no disco do servidor (' + cod + '). Nada foi guardado: tente de novo.'), { status: cod === 'ENOSPC' ? 507 : 503, codigo: 'gravacao' });
}
// grava o corpo do pedido direto no disco (arquivos do SketchUp podem ser grandes)
function gravarCorpo(req, destino, max) {
  return new Promise((ok, falha) => {
    if (grandeDemais(req, max)) { falha(erroGrande()); return; }
    const tmp = destino + '.parcial';
    const out = fs.createWriteStream(tmp);
    let n = 0, erro = null, disco = null, terminou = false, feito = false;
    // a promessa resolve ou rejeita uma vez só
    const fecha = (f, v) => { if (feito) return; feito = true; clearTimeout(parado); f(v); };
    const parar = (e) => { if (erro || disco || terminou || feito) return; erro = e; req.unpipe(out); out.destroy(); req.destroy(); };
    // 60 s sem chegar nada, ou envio cortado no meio: apaga o pedaço recebido
    let parado = setTimeout(() => parar(Object.assign(new Error('parado'), { status: 408 })), 60000);
    req.on('data', (c) => {
      if (disco || feito) return; // a gravação já falhou: o resto do pedido só é descartado
      clearTimeout(parado); parado = setTimeout(() => parar(Object.assign(new Error('parado'), { status: 408 })), 60000);
      n += c.length; if (n > max) parar(erroGrande());
    });
    req.on('end', () => { terminou = true; clearTimeout(parado); });
    req.on('close', () => { clearTimeout(parado); if (!terminou && !erro) parar(Object.assign(new Error('cortado'), { status: 400 })); });
    req.on('error', (e) => { parar(e); });
    req.pipe(out);
    // erro do disco (cheio, pasta sumida, antivírus): para de receber e responde 503 depois de apagar o pedaço
    out.on('error', (e) => {
      if (erro || disco || feito) return;
      disco = e; req.unpipe(out); req.resume(); clearTimeout(parado);
    });
    out.on('finish', () => {
      if (erro || disco) return;
      if (!n) { fs.unlink(tmp, () => fecha(ok, 0)); return; }
      fs.rename(tmp, destino, (e) => {
        if (!e) return fecha(ok, n);
        fs.unlink(tmp, () => fecha(falha, erroGravacao(e)));
      });
    });
    out.on('close', () => {
      if (erro) fs.unlink(tmp, () => fecha(falha, erro));
      else if (disco) fs.unlink(tmp, () => fecha(falha, erroGravacao(disco)));
    });
  });
}

// ---------- notas da Receita (Distribuição DF-e) ----------
// UF da empresa (cadastro): padrão das notas da Receita quando ainda não foi escolhida
const ufDaEmpresa = () => String((((cfg.fiscal || {}).emitente || {}).endereco || {}).uf || '').toUpperCase();
function resumoNfe() {
  const n = cfg.nfe || {};
  const est = n.estado || {};
  const pend = est.pendentes || {};
  return {
    ligado: !!n.ligado, cnpj: n.cnpj || '', uf: n.uf || ufDaEmpresa(), ambiente: n.ambiente || 'producao', certificado: n.certificado || '',
    certificados: certificado.listar(cfg),
    ultimo: est.ultimo || null, ultimaRodada: est.ultimaRodada || null, ultNSU: est.ultNSU || '',
    proxima: est.aguardarAte ? new Date(est.aguardarAte).toISOString() : null,
    aguardandoXml: Object.keys(pend).length, errosCiencia: Object.keys(pend).filter((k) => pend[k].erro).map((k) => ({ chave: k, erro: pend[k].erro })).slice(0, 5),
    assinaturaDisponivel: !!fiscal,
  };
}
function salvarNfe(m) {
  const cnpj = String(m.cnpj || '').replace(/\D/g, '');
  if (m.ligado && cnpj.length !== 14) return 'Informe o CNPJ da empresa (14 números).';
  if (m.ligado && !(cfg.certificados && cfg.certificados[m.certificado])) return 'Escolha o certificado digital (cadastre-o acima, em Certificado digital).';
  if (m.uf && !sefaz.UF[m.uf]) return 'UF inválida.';
  if (m.ligado && !(m.uf || (cfg.nfe || {}).uf || ufDaEmpresa())) return 'Escolha a UF da empresa.';
  const antes = cfg.nfe || {};
  const mudouCnpj = antes.cnpj && antes.cnpj !== cnpj;
  cfg.nfe = Object.assign({}, antes, {
    ligado: !!m.ligado, cnpj, uf: m.uf || antes.uf || ufDaEmpresa(),
    ambiente: m.ambiente === 'homologacao' ? 'homologacao' : 'producao', certificado: m.certificado || antes.certificado || '',
  });
  if (mudouCnpj || (antes.ambiente && antes.ambiente !== cfg.nfe.ambiente)) cfg.nfe.estado = {}; // começa do zero para outro CNPJ ou ambiente
  salvarConfig();
  if (cfg.nfe.ligado) setTimeout(() => consultarReceita(false).catch(() => {}), 2000);
  return '';
}
let consultando = false;
async function consultarReceita(automatica, forcar) {
  const n = cfg.nfe || {};
  if (!n.ligado) throw new cobranca.ErroCobranca('desligado', 'A busca de notas na Receita está desligada. Ligue em Configurações.', 409);
  if (consultando) return { mensagem: 'Já existe uma consulta em andamento.' };
  consultando = true;
  try {
    const aberto = segredo.aberto(cfg);
    if (!fiscal) throw new cobranca.ErroCobranca('sem_fiscal', 'Esta instalação precisa do Node 22.18 ou mais novo para falar com a Receita. Atualize o Klistocch.', 503);
    const cert = certificado.tlsDe(aberto, n.certificado, fiscal);
    const opcoes = process.env.KLISTOCCH_SEFAZ_TESTE ? JSON.parse(process.env.KLISTOCCH_SEFAZ_TESTE) : null;
    const ctx = { fiscal, db, aplicar, cfg, certificado: cert, forcar: !!forcar };
    // Receita simulada nos testes automáticos: outro endereço e certificado do servidor sem cadeia (a assinatura é a real)
    if (opcoes) { ctx.urls = opcoes.urls; ctx.opcoesTls = { inseguroSoParaTeste: true }; }
    const r = await sefaz.rodada(ctx);
    gravarSincrono(); // as notas no disco antes de guardar o novo NSU: queda de energia não pula notas
    n.estado = n.estado || {};
    n.estado.ultimaRodada = Object.assign({ em: new Date().toISOString(), automatica: !!automatica }, r);
    salvarConfig();
    return r;
  } catch (e) {
    gravarSincrono();
    n.estado = n.estado || {};
    n.estado.ultimaRodada = { em: new Date().toISOString(), erro: e.message };
    salvarConfig();
    throw e;
  } finally { consultando = false; }
}
// confere a cada 10 minutos; a própria rodada respeita a espera de uma hora da Receita
setInterval(() => { if (cfg.nfe && cfg.nfe.ligado) consultarReceita(true).catch(() => {}); }, 10 * 60 * 1000);
setTimeout(() => { if (cfg.nfe && cfg.nfe.ligado) consultarReceita(true).catch(() => {}); }, 90 * 1000);

// ---------- NF-e do projeto (emissor) ----------
function ctxFiscal() {
  const t = process.env.KLISTOCCH_SEFAZ_TESTE ? JSON.parse(process.env.KLISTOCCH_SEFAZ_TESTE) : null;
  // provedores simulados nos testes automáticos: { focus: url, nuvemfiscal: { api, auth } }
  const tp = process.env.KLISTOCCH_PROVEDOR_TESTE ? JSON.parse(process.env.KLISTOCCH_PROVEDOR_TESTE) : null;
  return { fiscal, cfg, aberto: segredo.aberto(cfg), segredoAberto: segredo.abrir, gravarConfig: salvarConfig, gravarSincrono, db, aplicar, dados: DADOS, teste: t && t.nfe ? t.nfe : null, testeProvedor: tp };
}
// notas enviadas ao provedor e ainda em processamento: confere a cada minuto
setInterval(() => { emissor.acompanhar(ctxFiscal()).catch(() => {}); }, 60 * 1000).unref();
function resumoFiscal() {
  return Object.assign(emissor.resumo(ctxFiscal()), { pulados: emissor.numerosPulados(ctxFiscal()) });
}
// erros conhecidos viram {erro, mensagem}; o resto sobe
function erroFiscal(res, e) {
  if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message, cStat: e.cStat });
  if (e instanceof RangeError) return json(res, 422, { erro: 'dados', mensagem: 'Dado inválido na nota: ' + e.message + '.' });
  throw e;
}

// ---------- configuração do banco (tela do escritório) ----------
const AMBIENTES = ['sandbox', 'producao'];
function resumoCobranca() {
  const a = cfg.asaas || {}, s = cfg.sicredi || {};
  return {
    banco: cfg.banco || 'asaas',
    asaas: { ambiente: a.ambiente || 'sandbox', temChave: !!a.apiKey, temToken: !!a.webhookToken },
    sicredi: { ambiente: s.ambiente || 'sandbox', beneficiario: s.beneficiario || '', cooperativa: s.cooperativa || '', posto: s.posto || '', temChave: !!s.apiKey, temCodigo: !!s.codigoAcesso },
    senhasProtegidas: segredo.disponivel(),
    ultimaVerificacao,
  };
}
// grava o que veio da tela. Senha em branco = mantém a que já existe.
function salvarCobranca(m) {
  const banco = String(m.banco || '');
  if (!['asaas', 'sicredi'].includes(banco)) return 'Escolha o banco.';
  const a = m.asaas || {}, s = m.sicredi || {};
  if (a.ambiente && !AMBIENTES.includes(a.ambiente)) return 'Ambiente inválido.';
  if (s.ambiente && !AMBIENTES.includes(s.ambiente)) return 'Ambiente inválido.';
  const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
  if (s.beneficiario != null && s.beneficiario !== '' && dig(s.beneficiario).length !== 5) return 'O código do beneficiário do Sicredi tem 5 números.';
  if (s.cooperativa != null && s.cooperativa !== '' && dig(s.cooperativa).length !== 4) return 'A cooperativa do Sicredi tem 4 números.';
  if (s.posto != null && s.posto !== '' && dig(s.posto).length !== 2) return 'O posto do Sicredi tem 2 números.';
  cfg.banco = banco;
  cfg.asaas = Object.assign({}, cfg.asaas);
  cfg.sicredi = Object.assign({}, cfg.sicredi);
  if (a.ambiente) cfg.asaas.ambiente = a.ambiente;
  if (s.ambiente) cfg.sicredi.ambiente = s.ambiente;
  for (const k of ['beneficiario', 'cooperativa', 'posto']) if (s[k] != null) cfg.sicredi[k] = dig(s[k]);
  if (a.apiKey) cfg.asaas.apiKey = segredo.proteger(String(a.apiKey).trim(), 'asaas/apiKey');
  if (a.webhookToken) cfg.asaas.webhookToken = segredo.proteger(String(a.webhookToken).trim(), 'asaas/webhookToken');
  if (s.apiKey) cfg.sicredi.apiKey = segredo.proteger(String(s.apiKey).trim(), 'sicredi/apiKey');
  if (s.codigoAcesso) cfg.sicredi.codigoAcesso = segredo.proteger(String(s.codigoAcesso).trim(), 'sicredi/codigoAcesso');
  salvarConfig();
  return '';
}

// ---------- verificação automática dos pagamentos ----------
// Confere os boletos em aberto a cada 3 horas, mesmo sem webhook (Sicredi, ou Asaas sem endereço público).
let ultimaVerificacao = null;
let verificandoBoletos = false, ultimaVerificacaoMs = 0; // rotinas.js: a conferência em andamento e a última
// aviso do Asaas (corpo.id) vale uma vez: a mudança e a marca vão na mesma linha do diário (aplicarVarios)
function tratarAvisoAsaas(corpo) {
  const chave = chaveAviso(corpo);
  if (chave && db.cols.chavesOp[chave]) return { ok: true, repetido: true };
  let mudou = false;
  const ctx = { db, aplicar: (op, coll, id, data) => { aplicarVarios([{ op, coll, id, data }], chave ? { chave, alvo: 'asaas', resposta: { ok: true } } : undefined); mudou = true; } };
  const r = cobranca.tratarWebhook(ctx, corpo);
  // cobrança reconhecida sem mudança (já estava igual): grava só a marca. Desconhecida não marca: o aviso pode chegar antes do boleto.
  if (chave && r && r.evento && !mudou) aplicarVarios([], { chave, alvo: 'asaas', resposta: { ok: true } });
  return r;
}
// banco com as credenciais guardadas (sem abrir as senhas: quem confere de verdade é verificarAuto)
function cobrancaPronta() {
  const c = cobranca.configAsaas(cfg);
  const s = c.sicredi || {};
  return !!(c.banco === 'sicredi' ? (s.apiKey && s.codigoAcesso) : c.apiKey);
}
async function verificarAuto() {
  try {
    const c = cfgCobranca();
    const pronto = c.banco === 'sicredi' ? (c.sicredi.apiKey && c.sicredi.codigoAcesso) : c.apiKey;
    if (!pronto) return;
    const temAberta = Object.values(db.cols.projetos).some((p) => (p.parcelas || []).some((x) => x && x.cobranca && x.cobranca.id && !['paga', 'cancelada'].includes(x.cobranca.status)));
    if (!temAberta) return;
    verificandoBoletos = true;
    try {
      const r = await cobranca.verificarPagamentos({ db, aplicar, asaas: c });
      ultimaVerificacao = Object.assign({ em: new Date().toISOString() }, r);
    } finally { verificandoBoletos = false; ultimaVerificacaoMs = Date.now(); }
  } catch (e) {
    ultimaVerificacao = { em: new Date().toISOString(), erro: e.message };
  }
}
setTimeout(verificarAuto, 60 * 1000);
setInterval(verificarAuto, 3 * 3600 * 1000);

// ---------- porteiro: ocupado e próxima tarefa (rotinas.js) ----------
// Só no modo do porteiro. Avalia já e a cada 5 s; escreve uma linha JSON na saída quando muda.
function estadoRotinas() {
  return rotinas.calcular({
    agora: Date.now(), emAndamento, consultandoReceita: consultando, verificandoBoletos, backupRodando,
    whatsappOcupado: whatsapp ? whatsapp.ocupado() : false, whatsappAtivo: whatsapp ? whatsapp.ativo() : false,
    nfe: cfg.nfe, cobrancaPronta: cobrancaPronta(), ultimaVerificacaoMs,
    projetos: db.cols.projetos, notasFiscais: db.cols.notasFiscais, aprovacoes: db.cols.aprovacoes, compromissos: db.cols.compromissos,
  });
}
function vigiarRotinas() {
  let ocupadoAntes = null, proxAntes = undefined, erroAvisado = false;
  const dizer = () => {
    let e;
    try { e = estadoRotinas(); }
    catch (err) {
      if (!erroAvisado) { erroAvisado = true; console.error('Rotinas: erro ao calcular (trato como livre e confiro em 1 h):', err.message); }
      e = { ocupado: false, proximaTarefa: new Date(Date.now() + 3600 * 1000).toISOString() };
    }
    if (e.ocupado !== ocupadoAntes) { process.stdout.write(JSON.stringify({ ocupado: e.ocupado }) + '\n'); ocupadoAntes = e.ocupado; }
    const prox = e.proximaTarefa;
    const mudou = proxAntes === undefined || (prox === null) !== (proxAntes === null) ||
      (prox !== null && Math.abs(Date.parse(prox) - Date.parse(proxAntes)) > 5 * 60 * 1000);
    if (mudou) { process.stdout.write(JSON.stringify({ proximaTarefa: prox }) + '\n'); proxAntes = prox; }
  };
  dizer();
  setInterval(dizer, 5000).unref();
}

// ---------- usuários e backup da nuvem ----------
const acesso = NUVEM ? acessoMod.criar(DADOS, { adminUsuario: process.env.KLISTOCCH_ADMIN_USUARIO, adminSenha: process.env.KLISTOCCH_ADMIN_SENHA, adminNome: process.env.KLISTOCCH_ADMIN_NOME, avisar, perfis: () => cfg.perfis, gravarPerfis: (lista) => {
  // perfis mexem em permissão: se o arquivo não gravar, nada muda (nem na memória) e o administrador fica sabendo
  const antes = cfg.perfis;
  cfg.perfis = lista;
  if (!salvarConfig()) { cfg.perfis = antes; throw new acessoMod.ErroAcesso('gravacao', 'Não consegui gravar os perfis no disco do servidor. Nada foi alterado: tente de novo.', 503); }
}, travas }) : null;
if (NUVEM && !acesso.temUsuarios() && !acesso.problema()) console.error('\nNenhum usuário do escritório ainda. Defina KLISTOCCH_ADMIN_USUARIO e KLISTOCCH_ADMIN_SENHA (10 caracteres ou mais) no .env e ligue de novo.\n');
const bkNuvem = NUVEM ? backupNuvem.criar({
  dados: DADOS, instancia: amb.INSTANCIA, destino: backupNuvem.destinoDoAmbiente(process.env), chave: segredo.chaveDe('backup'),
  cifrar: String(process.env.KLISTOCCH_BACKUP_DESTINO || 'pasta') === 's3' || amb.sim(process.env.KLISTOCCH_BACKUP_CIFRAR),
  hora: process.env.KLISTOCCH_BACKUP_HORA != null && process.env.KLISTOCCH_BACKUP_HORA !== '' ? Number(process.env.KLISTOCCH_BACKUP_HORA) : 3,
  gravarSincrono, permitirVazio: amb.sim(process.env.KLISTOCCH_BACKUP_PERMITIR_VAZIO),
}) : null;
// WhatsApp oficial (Cloud API da Meta): só na nuvem (a Meta avisa por um endereço https público). Desligado até configurar.
const whatsapp = NUVEM ? whatsappMod.criar({
  cfg, salvarConfig, get db() { return db; }, aplicarVarios, dados: DADOS, arquivos: ARQUIVOS, segredo, acesso, avisar,
  empresa: () => empresa.nomeExibicao(cfg),
  segmentos: () => empresa.dados(cfg).segmentos, // marcenaria, estofaria ou os dois: muda o jeito da atendente se apresentar
  // chaves da implantação (.env): API do Claude e transcrição de áudio da atendente; nunca no config.json nem no log
  chaves: amb.PORTEIRO ? amb.ENTRADA.chaves : { claude: process.env.KLISTOCCH_CLAUDE_CHAVE || '', transcricao: process.env.KLISTOCCH_TRANSCRICAO_CHAVE || '' },
  modulo: modulos.tem,
  // Meta, Claude e transcrição simulados, só nos testes automáticos (tools/teste-whatsapp-*.js); nunca defina em produção
  teste: (() => { try { return process.env.KLISTOCCH_WHATSAPP_TESTE ? JSON.parse(process.env.KLISTOCCH_WHATSAPP_TESTE) : null; } catch (e) { console.error('KLISTOCCH_WHATSAPP_TESTE inválido: ignorado.'); return null; } })(),
}) : null;
const MAX_SEM_LOGIN = 64 * 1024; // pedidos antes do login (entrar, avisos do banco)
let drenando = false, emAndamento = 0;
const msgNaNuvem = (o) => Object.assign({ erro: 'na_nuvem' }, o);

// ---------- rotas ----------
const server = http.createServer(async (req, res) => {
  emAndamento++;
  res.on('close', () => { emAndamento--; });
  // porteiro: a primeira conferência de todo pedido (antes de OPTIONS, da saúde e dos webhooks); sem o token, 403
  if (amb.PORTEIRO && !igual(req.headers['x-klistocch-porteiro'] || '', amb.ENTRADA.token)) return json(res, 403, { erro: 'porteiro' });
  // sem CORS: só a própria tela do servidor e o app falam com a API
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  if (drenando) res.setHeader('Connection', 'close');
  if (req.method === 'OPTIONS') { res.writeHead(405); return res.end(); }
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { return json(res, 400, { erro: 'url' }); }
  const p = url.pathname;
  try {
    if (p === '/api/ping') return json(res, 200, { ok: true, nome: 'Klistocch', v: 1, nuvem: NUVEM, versao: VERSAO_TELA });
    // verificação de saúde (Docker, Caddy): sem login, sem dados
    if (p === '/api/saude' && req.method === 'GET') return json(res, drenando ? 503 : 200, { ok: !drenando });

    // aviso de pagamento do Asaas: autenticado pelo token do cabeçalho, não pela chave dos celulares
    if (p === '/webhooks/asaas' && req.method === 'POST') {
      const asaas = cfgCobranca();
      if (!cobranca.tokenOk(req.headers['asaas-access-token'], asaas.webhookToken)) return json(res, 401, { erro: 'token' });
      let corpo;
      try { corpo = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN * 4)).toString('utf8')); } catch (e) { return json(res, e.status === 413 ? 413 : 400, { erro: 'json' }); }
      return json(res, 200, tratarAvisoAsaas(corpo));
    }

    // aviso do WhatsApp (Meta): GET de verificação com o token de verificação; POST assinado com o segredo do app
    if (p === '/webhooks/whatsapp') {
      if (!whatsapp) return json(res, 404, { erro: 'so_na_nuvem' });
      if (req.method === 'GET') {
        const desafio = whatsapp.verificar(url.searchParams);
        if (!desafio) return json(res, 403, { erro: 'verificacao' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(desafio);
      }
      if (req.method !== 'POST') return json(res, 405, { erro: 'metodo' });
      let corpo;
      try { corpo = await lerCorpo(req, 1024 * 1024); } catch (e) { return json(res, e.status === 413 ? 413 : 400, { erro: 'corpo' }); }
      const r = whatsapp.receber(corpo, req.headers);
      return json(res, r.status, r.json);
    }

    // aviso da Focus NFe (a nota mudou): autenticado pelo segredo próprio do cabeçalho; só dispara uma consulta
    if (p === '/webhooks/focus' && req.method === 'POST') {
      let texto;
      try { texto = (await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8'); } catch (e) { return json(res, e.status === 413 ? 413 : 400, { erro: 'corpo' }); }
      const w = emissor.webhookFocus(ctxFiscal(), req.headers, texto);
      return json(res, w.status, w.json);
    }

    // marca da empresa (nome, rodapé e logo): sem login, para a tela de entrar e o celular da obra. Nada fiscal.
    if ((p === '/api/marca' || p === '/marca') && req.method === 'GET') {
      if (!hostOk(req)) return json(res, 403, { erro: 'origem' });
      if (p === '/api/marca') return json(res, 200, empresa.publico(cfg, ARQUIVOS));
      const logo = empresa.dados(cfg).logo, arq = logo && path.join(ARQUIVOS, logo);
      if (!arq || !fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
      if (naoMudou(req, res, logo)) return;
      res.writeHead(200, { 'Content-Type': empresa.TIPOS_LOGO[path.extname(logo).slice(1)], 'Content-Length': fs.statSync(arq).size,
        'Cache-Control': 'public, max-age=86400', ETag: '"' + logo + '"', 'Content-Security-Policy': "default-src 'none'" });
      return fs.createReadStream(arq).pipe(res);
    }

    if (p.startsWith('/api/') || p.startsWith('/blob/') || p.startsWith('/arquivo/')) {
      if (!hostOk(req) || !origemOk(req)) return json(res, 403, { erro: 'origem' });
      const ip = ipDe(req);
      // ---------- entrar e sair (nuvem) ----------
      if (NUVEM && p === '/api/login' && req.method === 'POST') {
        if (!req.headers.origin) return json(res, 403, { erro: 'origem' }); // só pela tela (o navegador manda Origin no POST)
        const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
        try {
          const r = await acesso.login(m.usuario, m.senha, ip, req.headers['user-agent']);
          res.setHeader('Set-Cookie', acessoMod.cabecalhosCookie(r.token, seguroHttps(req), r.maxAgeS));
          return json(res, 200, { ok: true, usuario: r.usuario, nome: r.nome });
        } catch (e) { if (e instanceof acessoMod.ErroAcesso) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (NUVEM && p === '/api/sair' && req.method === 'POST') {
        acesso.sair(acessoMod.tokenDe(req, seguroHttps(req)));
        res.setHeader('Set-Cookie', acessoMod.cabecalhosCookie('', seguroHttps(req), 0));
        return json(res, 200, { ok: true });
      }
      // credencial válida passa sempre: um celular esquecido com a chave antiga (mesmo IP do escritório na nuvem)
      // não pode travar quem já entrou. O bloqueio só segura quem está tentando adivinhar.
      const papelDe = autorizado(req, url);
      if (!papelDe) {
        if (bloqueado(ip)) return json(res, 429, { erro: 'tentativas', mensagem: 'Muitas chaves erradas. Aguarde 10 minutos.' });
        // só conta como tentativa quem mandou uma chave (sessão vencida não trava o escritório inteiro)
        const tentou = !!(req.headers['x-chave'] || (!NUVEM && url.searchParams.get('k')));
        if (tentou) anotaErro(ip);
        return json(res, 401, { erro: NUVEM && !tentou ? 'login' : 'chave', mensagem: NUVEM && !tentou ? 'Entre com seu usuário e senha.' : undefined });
      }
      const campo = papelDe === 'campo';
      const perms = permsDe(req, papelDe);
      const semPermissao = (mensagem) => json(res, 403, { erro: 'sem_permissao', mensagem: mensagem || 'Seu perfil de acesso não permite isso. Fale com o administrador.' });
      // ---------- usuários do escritório (nuvem) ----------
      if (NUVEM && !campo && (p === '/api/sessao' || p === '/api/usuarios' || p.startsWith('/api/usuarios/') || p === '/api/senha' || p === '/api/perfis' || p.startsWith('/api/perfis/'))) {
        try {
          if (p === '/api/sessao' && req.method === 'GET') return json(res, 200, { usuario: req.usuario.usuario, nome: req.usuario.nome, papel: req.usuario.papel, admin: req.usuario.admin, perfil: req.usuario.perfil, perfilNome: req.usuario.perfilNome, perms: req.usuario.perms, ajustado: !!req.usuario.ajustado, modulos: modulos.lista() });
          // o detalhe do ajuste de cada pessoa (dado, tirado, do perfil) só para o administrador
          if (p === '/api/usuarios' && req.method === 'GET') return json(res, 200, { usuarios: req.usuario.admin ? acesso.lista() : acesso.lista().map((x) => { const o = Object.assign({}, x); delete o.permsMais; delete o.permsMenos; delete o.permsPerfil; delete o.telefone; return o; }), perfis: acesso.listaPerfis() });
          if (p === '/api/usuarios' && req.method === 'POST') return json(res, 200, { usuarios: acesso.adicionar(JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'), req.usuario.usuario) });
          if (p.startsWith('/api/usuarios/') && req.method === 'DELETE') return json(res, 200, { usuarios: acesso.remover(decodeURIComponent(p.slice('/api/usuarios/'.length)), req.usuario.usuario) });
          if (p.startsWith('/api/usuarios/') && req.method === 'PATCH') return json(res, 200, { usuarios: acesso.alterar(decodeURIComponent(p.slice('/api/usuarios/'.length)), JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'), req.usuario.usuario) });
          // perfis e permissões: todos leem (para a tela mostrar), só o administrador grava (acesso confere)
          if (p === '/api/perfis' && req.method === 'GET') return json(res, 200, { perfis: acesso.listaPerfis(), permissoes: acesso.listaPermissoes() });
          if (p === '/api/perfis' && req.method === 'POST') return json(res, 200, { perfis: acesso.criarPerfil(JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'), req.usuario.usuario) });
          if (p.startsWith('/api/perfis/') && req.method === 'PATCH') return json(res, 200, { perfis: acesso.alterarPerfil(decodeURIComponent(p.slice('/api/perfis/'.length)), JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'), req.usuario.usuario) });
          if (p.startsWith('/api/perfis/') && req.method === 'DELETE') return json(res, 200, { perfis: acesso.excluirPerfil(decodeURIComponent(p.slice('/api/perfis/'.length)), req.usuario.usuario) });
          if (p === '/api/senha' && req.method === 'POST') {
            const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
            return json(res, 200, await acesso.trocarSenha(req.usuario.usuario, m.atual, m.nova, acessoMod.tokenDe(req, seguroHttps(req))));
          }
          return json(res, 404, { erro: 'rota' });
        } catch (e) { if (e instanceof acessoMod.ErroAcesso) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (campo && (p.startsWith('/api/whatsapp') || p.startsWith('/api/empresa') || p.startsWith('/api/cobranca') || p.startsWith('/api/notas') || p.startsWith('/api/nfe') || p.startsWith('/api/fiscal') || p.startsWith('/api/financeiro') || p.startsWith('/api/arquivo') || p.startsWith('/api/axiordos') || p.startsWith('/api/custo') || p.startsWith('/api/aceite') || p.startsWith('/api/medicao') || p.startsWith('/api/certificado') || p.startsWith('/api/backup') || p === '/api/desligar' || p === '/api/export' || p === '/api/import' || p === '/api/info')) return json(res, 403, { erro: 'so_escritorio' });

      // ---------- novidades do sistema (caixa ao entrar) ----------
      // na nuvem, por login; no computador (sem login), um registro só para o escritório; no celular do marceneiro, o
      // servidor manda a lista do celular e o aparelho guarda o que já viu (noAparelho)
      if (p === '/api/novidades-sistema' || p === '/api/novidades-sistema/vistas') {
        const quem = campo ? '' : NUVEM ? req.usuario.usuario : novidadesMod.COMPUTADOR;
        const papel = campo ? 'campo' : (!NUVEM || req.usuario.admin) ? 'admin' : 'escritorio';
        const criadoEm = () => { if (!NUVEM || campo) return ''; const u = acesso.lista().find((x) => x.usuario === quem); return u ? u.criadoEm : ''; };
        const resposta = () => ({ novidades: novidades.paraQuem(quem, papel, criadoEm()), noAparelho: campo, nome: NUVEM && !campo ? String(req.usuario.nome || '').split(' ')[0] : '' });
        if (req.method === 'GET' && p === '/api/novidades-sistema') return json(res, 200, resposta());
        if (req.method === 'POST' && p === '/api/novidades-sistema/vistas') {
          if (campo) return json(res, 200, { ok: true, novidades: [] });
          const m = JSON.parse((await lerCorpo(req, 1024)).toString('utf8') || '{}');
          const existe = NUVEM ? new Set(acesso.lista().map((x) => x.usuario)) : null;
          const ops = novidades.opsVistas(quem, m.ate, existe ? (u) => existe.has(u) : null);
          if (ops.length) aplicarVarios(ops);
          return json(res, 200, Object.assign({ ok: true }, resposta()));
        }
        return json(res, 405, { erro: 'metodo' });
      }

      // desligamento pedido pelo launcher: grava tudo e sai
      if (p === '/api/desligar' && req.method === 'POST') {
        if (NUVEM) return json(res, 409, msgNaNuvem({ mensagem: 'Na nuvem o servidor não é desligado pela tela.' }));
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        gravarSaida();
        json(res, 200, { ok: true });
        setTimeout(() => process.exit(0), 100);
        return;
      }
      // na nuvem o backup vai para o destino da implantação (pasta montada ou S3/R2), não para um pendrive
      if (NUVEM && p.startsWith('/api/backup') && !podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_admin', mensagem: 'Só um administrador mexe no backup.' });
      if (NUVEM && p === '/api/backup' && req.method === 'GET') return json(res, 200, Object.assign({ nuvem: true }, bkNuvem.resumo()));
      if (NUVEM && p === '/api/backup' && req.method === 'POST') return json(res, 409, msgNaNuvem({ mensagem: 'Na nuvem o destino do backup é definido na implantação (KLISTOCCH_BACKUP_DESTINO).' }));
      if (NUVEM && p === '/api/backup/agora' && req.method === 'POST') {
        const r = await bkNuvem.rodar('manual');
        return json(res, r.erro ? 502 : 200, Object.assign({ nuvem: true }, r, r.erro ? { mensagem: 'O backup falhou: ' + r.erro } : {}));
      }
      if (p === '/api/backup' && req.method === 'GET') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, Object.assign({ pasta: cfg.backupPasta || '', local: BACKUP }, estadoBackup));
      }
      if (p === '/api/backup' && req.method === 'POST') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        const pasta = String(m.pasta || '').trim();
        if (pasta) {
          const erro = pastaGravavel(pasta);
          if (erro) return json(res, 422, { erro: 'pasta', mensagem: erro });
        }
        cfg.backupPasta = pasta;
        salvarConfig();
        estadoBackup = { ultimo: '', fotos: 0, erro: '' };
        if (pasta) { gravarSincrono(); await backupExterno(); }
        return json(res, 200, Object.assign({ pasta: cfg.backupPasta, local: BACKUP }, estadoBackup));
      }
      if (p === '/api/backup/agora' && req.method === 'POST') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        if (!cfg.backupPasta) return json(res, 422, { erro: 'pasta', mensagem: 'Escolha antes a pasta do backup.' });
        gravarSincrono();
        backupLocal();
        return json(res, 200, Object.assign({ pasta: cfg.backupPasta, local: BACKUP }, await backupExterno()));
      }
      // a chave dos celulares é dado de administrador
      if (NUVEM && p === '/api/info' && req.method === 'GET') return json(res, podeConfigurar(req, papelDe) ? 200 : 403, podeConfigurar(req, papelDe) ? { nuvem: true, endereco: 'https://' + amb.DOMINIOS[0], chaveCampo: cfg.chaveCampo, diario: diario.estatistica() } : { erro: 'so_admin', mensagem: 'Só um administrador vê a chave dos celulares.' });
      if (p === '/api/info' && req.method === 'GET') {
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, { porta: cfg.porta, chave: cfg.chave, chaveCampo: cfg.chaveCampo, ips: ips(), diario: diario.estatistica() });
      }
      // boletos das parcelas: quem cuida do plano de pagamento e de receber (fin.receber)
      if ((p === '/api/cobranca/emitir' || p === '/api/cobranca/verificar' || p === '/api/cobranca/liberar') && !perms.has('fin.receber')) return semPermissao('Seu perfil não cuida das parcelas e boletos dos projetos.');
      if (p === '/api/cobranca/emitir' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        if (!pedidoParcela(m)) return json(res, 400, { erro: 'pedido' });
        try {
          const c = await cobranca.emitirBoleto({ db, aplicar, asaas: cfgCobranca() }, String(m.projetoId), m.indice, m.parcelaId || null);
          return json(res, 200, c);
        } catch (e) {
          if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message });
          throw e;
        }
      }
      if (p === '/api/cobranca/verificar' && req.method === 'POST') {
        try { return json(res, 200, await cobranca.verificarPagamentos({ db, aplicar, asaas: cfgCobranca() })); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (p === '/api/cobranca/liberar' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        if (!pedidoParcela(m)) return json(res, 400, { erro: 'pedido' });
        try { return json(res, 200, cobranca.liberarParcela({ db, aplicar }, String(m.projetoId), m.indice, m.parcelaId || null)); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      // configuração do banco: só no próprio computador (as senhas não passam pela rede)
      if (p === '/api/cobranca/config' && req.method === 'GET') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, resumoCobranca());
      }
      if (p === '/api/cobranca/config' && req.method === 'POST') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        const erro = salvarCobranca(m);
        if (erro) return json(res, 422, { erro: 'config', mensagem: erro });
        return json(res, 200, resumoCobranca());
      }
      if (p === '/api/cobranca/testar' && req.method === 'POST') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        try { await cobranca.testarConexao({ asaas: cfgCobranca() }); return json(res, 200, { ok: true }); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      // ---------- WhatsApp oficial (configuração; só na nuvem, com whatsapp.config) ----------
      if (p.startsWith('/api/whatsapp/')) {
        if (!whatsapp) return json(res, 409, msgNaNuvem({ mensagem: 'O WhatsApp oficial funciona só com o sistema na nuvem (a Meta precisa de um endereço https).' }));
        // assumir a conversa (a atendente para) ou devolver para a atendente: quem atende (whatsapp.atender)
        if (p === '/api/whatsapp/conversa/estado' && req.method === 'POST') {
          if (!perms.has('whatsapp.atender')) return semPermissao('Seu perfil não atende as conversas do WhatsApp.');
          try {
            const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
            return json(res, 200, { ok: true, conversa: whatsapp.definirEstado(String(m.id || ''), String(m.estado || ''), req.usuario ? req.usuario.usuario : 'escritorio') });
          } catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
        }
        // tela das conversas (bloco E): ler a conversa, responder pelo app e ver a mídia: quem atende (whatsapp.atender)
        if (p === '/api/whatsapp/conversa' || p === '/api/whatsapp/responder' || p.startsWith('/api/whatsapp/midia/')) {
          if (!perms.has('whatsapp.atender')) return semPermissao('Seu perfil não atende as conversas do WhatsApp.');
          try {
            if (p === '/api/whatsapp/conversa' && req.method === 'GET') return json(res, 200, whatsapp.conversaApp(String(url.searchParams.get('id') || ''), url.searchParams.get('lida') === '1'));
            if (p === '/api/whatsapp/responder' && req.method === 'POST') {
              const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
              const r = await whatsapp.responderApp(String(m.id || ''), m.texto, req.usuario ? req.usuario.usuario : 'escritorio');
              return json(res, 200, { ok: true, metaId: r.metaId });
            }
            if (p.startsWith('/api/whatsapp/midia/') && req.method === 'GET') {
              const nome = p.slice('/api/whatsapp/midia/'.length), arq = whatsapp.arquivoMidia(nome);
              if (!arq) return json(res, 404, { erro: 'nao_encontrado' });
              const ext = path.extname(arq).slice(1);
              const tipo = ({ ogg: 'audio/ogg', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', amr: 'audio/amr', mp4: 'video/mp4', '3gp': 'video/3gpp' })[ext] || TIPO_ARQUIVO[ext] || 'application/octet-stream';
              res.writeHead(200, {
                // foto, áudio e vídeo abrem na tela; documento (PDF e outros) é baixado
                'Content-Type': tipo, 'Content-Length': fs.statSync(arq).size, 'Content-Disposition': /^(image|audio|video)\//.test(tipo) ? 'inline' : 'attachment; filename="' + nome + '"', 'Cache-Control': 'private, max-age=86400',
                // o que a pessoa mandou nunca roda como página
                'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
              });
              return fs.createReadStream(arq).pipe(res);
            }
            return json(res, 404, { erro: 'rota' });
          } catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
        }
        // pedidos de aprovação da atendente (visita, desmarcar visita, virar projeto) e o pedido de orçamento virar projeto:
        // quem aprova (whatsapp.aprovar), pelo app. A primeira resposta vale (a mesma regra dos botões no WhatsApp).
        if ((p === '/api/whatsapp/aprovacao' || p === '/api/whatsapp/solicitacao') && req.method === 'POST') {
          if (!perms.has('whatsapp.aprovar')) return semPermissao('Seu perfil não responde aos pedidos de aprovação da atendente.');
          try {
            whatsapp.exigeModulo();
            const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
            const quem = req.usuario ? req.usuario.usuario : 'escritorio';
            if (p === '/api/whatsapp/solicitacao') return json(res, 200, Object.assign({ ok: true }, whatsapp.aprovacoes.solicitacaoApp(String(m.id || ''), String(m.acao || ''), quem)));
            const pr = m.proposta && typeof m.proposta === 'object' ? { data: String(m.proposta.data || ''), hora: String(m.proposta.hora || '') } : null;
            const r = await whatsapp.aprovacoes.decidirApp(String(m.id || ''), String(m.opcao || ''), quem, pr);
            return json(res, 200, { ok: true, mensagem: r.texto });
          } catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
        }
        if (!perms.has('whatsapp.config')) return semPermissao('Seu perfil não configura o WhatsApp.');
        const resumoWa = () => Object.assign(whatsapp.resumo(), { enderecoAviso: 'https://' + amb.DOMINIOS[0] + '/webhooks/whatsapp' });
        try {
          if (p === '/api/whatsapp/config' && req.method === 'GET') return json(res, 200, resumoWa());
          if (p === '/api/whatsapp/config' && req.method === 'POST') {
            const erro = whatsapp.salvar(JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'));
            if (erro) return json(res, 422, { erro: 'config', mensagem: erro });
            return json(res, 200, resumoWa());
          }
          if (p === '/api/whatsapp/conferir' && req.method === 'POST') { await whatsapp.conferir(); return json(res, 200, resumoWa()); }
          // questionário de primeiro uso: código de 6 números para o administrador mandar "configurar 123456" do WhatsApp
          // dele (liga o número ao usuário dele). Só administrador: o questionário mexe em usuários e áreas.
          if (p === '/api/whatsapp/questionario/codigo' && req.method === 'POST') {
            whatsapp.exigeModulo();
            if (!(req.usuario && req.usuario.admin)) return json(res, 403, { erro: 'so_admin', mensagem: 'Só um administrador configura a atendente pelo WhatsApp.' });
            if (!whatsapp.ligado()) return json(res, 409, { erro: 'desligado', mensagem: 'Ligue e salve o WhatsApp antes de gerar o código.' });
            return json(res, 200, Object.assign(whatsapp.questionario.gerarCodigo(req.usuario.usuario), { numeroExibido: whatsapp.resumo().numeroExibido }));
          }
          // teste: o modelo hello_world (vem pronto em toda conta da Meta) ou, dentro das 24 h, um texto
          if (p === '/api/whatsapp/testar' && req.method === 'POST') {
            const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
            const conteudo = m.texto ? { texto: String(m.texto).slice(0, 1000) } : { modelo: { nome: 'hello_world', idioma: 'en_US' } };
            const r = await whatsapp.enviar(m.numero, conteudo, 'humano:' + (req.usuario ? req.usuario.usuario : 'escritorio'));
            return json(res, 200, { ok: true, metaId: r.metaId });
          }
          return json(res, 404, { erro: 'rota' });
        } catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      // ---------- cadastro da empresa (dados, contato e logo) ----------
      if (p === '/api/empresa' && req.method === 'GET') return json(res, 200, empresa.resumo(cfg, ARQUIVOS));
      if (p.startsWith('/api/empresa') && req.method !== 'GET' && !podeConfigurar(req, papelDe)) {
        return json(res, 403, { erro: 'so_neste_computador', mensagem: NUVEM ? 'Só um administrador muda o cadastro da empresa.' : 'O cadastro da empresa é mudado no computador do servidor.' });
      }
      if (p === '/api/empresa' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8') || '{}');
        // confere o contato antes de gravar o emitente: um erro não deixa o cadastro pela metade
        const prova = { empresa: cfg.empresa };
        const e1 = empresa.salvar(prova, m);
        if (e1) return json(res, 422, { erro: 'config', mensagem: e1 });
        if (m.emitente) {
          const e2 = emissor.salvar(ctxFiscal(), { emitente: Object.assign({}, m.emitente, { crt: 1 }) }, segredo); // só Simples Nacional
          if (e2) return json(res, 422, { erro: 'config', mensagem: e2 });
        }
        cfg.empresa = prova.empresa;
        salvarConfig();
        return json(res, 200, empresa.resumo(cfg, ARQUIVOS));
      }
      if (p === '/api/empresa/logo' && req.method === 'POST') {
        // como o certificado: JSON com o arquivo em base64 (funciona igual no navegador, no app e na demonstração)
        const m = JSON.parse((await lerCorpo(req, Math.ceil(empresa.MAX_LOGO * 4 / 3) + 4096)).toString('utf8') || '{}');
        const buf = Buffer.from(String(m.arquivoB64 || ''), 'base64');
        if (buf.length > empresa.MAX_LOGO) return json(res, 413, { erro: 'grande', mensagem: 'A logo pode ter até 1 MB. Diminua a imagem e envie de novo.' });
        const ext = empresa.tipoImagem(buf);
        if (!ext) return json(res, 415, { erro: 'tipo', mensagem: 'A logo precisa ser uma imagem PNG, JPG ou WebP.' });
        const id = crypto.randomBytes(8).toString('hex') + '.' + ext;
        fs.writeFileSync(path.join(ARQUIVOS, id), buf);
        const antiga = empresa.dados(cfg).logo;
        cfg.empresa = Object.assign({}, cfg.empresa, { logo: id });
        salvarConfig();
        if (antiga) paraLixeira(ARQUIVOS, antiga);
        return json(res, 200, empresa.resumo(cfg, ARQUIVOS));
      }
      if (p === '/api/empresa/logo' && req.method === 'DELETE') {
        const antiga = empresa.dados(cfg).logo;
        cfg.empresa = Object.assign({}, cfg.empresa, { logo: '' });
        salvarConfig();
        if (antiga) paraLixeira(ARQUIVOS, antiga);
        return json(res, 200, empresa.resumo(cfg, ARQUIVOS));
      }

      // certificado: só no próprio computador (o arquivo e a senha não passam pela rede)
      if (p === '/api/certificado' && req.method === 'GET') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, { certificados: certificado.listar(cfg) });
      }
      if (p === '/api/certificado' && req.method === 'POST') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, 16 * 1024 * 1024)).toString('utf8'));
        try {
          const c = certificado.guardar({ dados: DADOS, cfg, nome: m.nome, validade: m.validade, senha: m.senha, arquivo: Buffer.from(String(m.arquivoB64 || ''), 'base64'), fiscal });
          cfg.certificados[c.id].senha = segredo.proteger(cfg.certificados[c.id].senha, 'certificados/' + c.id + '/senha');
          salvarConfig();
          return json(res, 200, c);
        } catch (e) {
          if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message });
          throw e;
        }
      }
      if (p.startsWith('/api/certificado/') && req.method === 'DELETE') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        const id = decodeURIComponent(p.slice('/api/certificado/'.length));
        if (!certificado.remover(cfg, id)) return json(res, 404, { erro: 'nao_encontrado' });
        salvarConfig();
        return json(res, 200, { ok: true });
      }

      // ---------- arquivos do projeto (SketchUp, PDF, imagens) ----------
      if (p === '/api/arquivo' && req.method === 'POST') {
        const nome = String(url.searchParams.get('nome') || 'arquivo').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120);
        const ext = (path.extname(nome).slice(1) || '').toLowerCase();
        if (ext === 'axarq') return json(res, 415, { erro: 'tipo', mensagem: 'Para o projeto do Axiordos, use o quadro "Projeto do Axiordos" nos arquivos do projeto.' });
        if (!EXT_ARQUIVO.includes(ext)) return json(res, 415, { erro: 'tipo', mensagem: 'Tipo de arquivo não aceito. Use: ' + EXT_ARQUIVO.join(', ') + '.' });
        const id = crypto.randomBytes(8).toString('hex') + '.' + ext;
        const tamanho = await gravarCorpo(req, path.join(ARQUIVOS, id), MAX_ARQUIVO);
        if (!tamanho) return json(res, 400, { erro: 'vazio' });
        return json(res, 200, { id, nome, tipo: ext, tamanho, enviadoEm: dataLocal() });
      }
      let ma = p.match(/^\/api\/arquivo\/([a-f0-9]{16}\.[a-z0-9]{2,6})(\/abrir)?$/);
      if (ma && req.method === 'DELETE' && !ma[2]) {
        // a logo da empresa mora na mesma pasta, mas só sai pelo cadastro (só administrador)
        if (ma[1] === empresa.dados(cfg).logo) return json(res, 409, { erro: 'em_uso', mensagem: 'Esse arquivo é a logo da empresa. Troque ou remova em Configurações → Empresa.' });
        const pedidoDoArquivo = aceite.pedidoComArquivo(db.cols.aceitesCliente, ma[1]);
        if (pedidoDoArquivo) return json(res, 409, { erro: 'em_uso', mensagem: pedidoDoArquivo.como === 'comprovante' ? 'Este arquivo é o comprovante do pedido de aprovação nº ' + pedidoDoArquivo.n + ' e não pode ser apagado.' : 'Este arquivo está no pedido de aprovação nº ' + pedidoDoArquivo.n + ' e não pode ser apagado.' });
        if (emUso('arquivos', ma[1])) return json(res, 409, { erro: 'em_uso', mensagem: 'O arquivo ainda está em um projeto.' });
        paraLixeira(ARQUIVOS, ma[1]);
        return json(res, 200, { ok: true });
      }
      if (ma && req.method === 'POST' && ma[2]) {
        // o .axarq não abre daqui: abriria o arquivo guardado dentro da pasta de dados (baixe e abra pelo Axiordos)
        if (ma[1].endsWith('.axarq')) return json(res, 409, { erro: 'axiordos', mensagem: 'Baixe o projeto do Axiordos para abrir.' });
        // abre o arquivo no programa do Windows (SketchUp para .skp). Só no computador do servidor.
        if (NUVEM) return json(res, 409, msgNaNuvem({ mensagem: 'Na nuvem, baixe o arquivo e abra no SketchUp do seu computador.' }));
        if (!local(req)) return json(res, 403, { erro: 'so_neste_computador', mensagem: 'Abrir direto no programa só funciona no computador do servidor. Baixe o arquivo neste computador.' });
        const arq = path.join(ARQUIVOS, ma[1]);
        if (!fs.existsSync(arq)) return json(res, 404, { erro: 'nao_encontrado' });
        if (process.platform !== 'win32') return json(res, 501, { erro: 'so_windows' });
        require('child_process').spawn('cmd.exe', ['/c', 'start', '""', arq], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        return json(res, 200, { ok: true });
      }
      ma = p.match(/^\/arquivo\/([a-f0-9]{16}\.[a-z0-9]{2,6})$/);
      if (ma && req.method === 'GET') {
        // o celular da obra não recebe o projeto do Axiordos (só o escritório)
        if (campo && ma[1].endsWith('.axarq')) return json(res, 403, { erro: 'so_escritorio' });
        if (campo && aceite.ehComprovante(db.cols.aceitesCliente, ma[1])) return json(res, 403, { erro: 'so_escritorio' });
        const arq = path.join(ARQUIVOS, ma[1]);
        if (!fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
        const nome = String(url.searchParams.get('nome') || ma[1]).replace(/["\r\n]/g, '');
        if (naoMudou(req, res, ma[1])) return;
        res.writeHead(200, {
          'Content-Type': TIPO_ARQUIVO[path.extname(arq).slice(1)] || 'application/octet-stream',
          'Content-Length': fs.statSync(arq).size,
          'Content-Disposition': (url.searchParams.get('baixar') ? 'attachment' : 'inline') + "; filename*=UTF-8''" + encodeURIComponent(nome),
          'Cache-Control': cacheArquivo('private, max-age=86400'), ETag: '"' + ma[1] + '"',
        });
        return fs.createReadStream(arq).pipe(res);
      }

      // ---------- projeto do Axiordos (.axarq) com histórico de versões (axiordos.js) ----------
      // o escritório envia por aqui (não pelo quadro de arquivos): o servidor confere, guarda e decide qual versão vale
      if (p === '/api/axiordos/versao' && req.method === 'POST') {
        const projetoId = url.searchParams.get('projetoId') || '';
        const base = url.searchParams.get('base');
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(projetoId) || base === null || (base !== '' && !axiordos.versaoOk(base))) return json(res, 400, { erro: 'pedido' });
        if (!Object.hasOwn(db.cols.projetos, projetoId)) return json(res, 404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
        const id = crypto.randomBytes(8).toString('hex') + '.axarq';
        const tmp = path.join(ARQUIVOS, id + '.tmp'); // o .tmp no fim faz o backup pular o arquivo enquanto ele é recebido
        const responde = (st, corpo) => { try { fs.unlinkSync(tmp); } catch (e) { /* já foi para o lugar certo */ } return json(res, st, corpo); }; // a cópia temporária sai antes da resposta
        try {
          const tamanho = await gravarCorpo(req, tmp, MAX_ARQUIVO);
          if (!tamanho) return responde(400, { erro: 'vazio' });
          const man = await axiordos.lerManifesto(tmp);
          const sha256 = await axiordos.sha256Arquivo(tmp);
          await disco.forcarArquivoAberto(tmp);
          // daqui até a gravação não há await: dois envios chegando juntos não se atropelam
          if (!Object.hasOwn(db.cols.projetos, projetoId)) return responde(404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
          const doc = Object.hasOwn(db.cols.axiordosProjetos, projetoId) ? db.cols.axiordosProjetos[projetoId] : null;
          const por = NUVEM ? (req.usuario.nome || req.usuario.usuario) : (local(req) ? 'Computador do sistema' : 'Outro computador');
          const r = axiordos.enviar(doc, { id, idProjeto: man.idProjeto, idGravacao: man.idGravacao, gravadoEm: man.gravadoEm, tamanho, sha256,
            formato: man.formato, programa: man.programa, enviadoEm: new Date().toISOString(), por, via: 'tela' },
          { base, substituir: url.searchParams.get('substituir') === '1' });
          if (r.situacao !== 'ja_guardada') {
            // no Windows o antivírus pode segurar o arquivo um instante: tenta de novo antes de desistir (sem await)
            for (let t = 1; ; t++) {
              try { fs.renameSync(tmp, path.join(ARQUIVOS, id)); break; }
              catch (e) { if (t >= 5) throw erroGravacao(e); dormir(100); }
            }
            diarioMod.fsyncPasta(ARQUIVOS);
            try { aplicarVarios([{ op: 'set', coll: 'axiordosProjetos', id: projetoId, data: r.doc }]); }
            catch (e) { try { fs.unlinkSync(path.join(ARQUIVOS, id)); } catch (x) { /* já não existe */ } throw e; }
            for (const x of r.removidas) paraLixeira(ARQUIVOS, x);
          }
          return responde(200, { situacao: r.situacao, versao: r.versao, projeto: db.cols.axiordosProjetos[projetoId] });
        } finally {
          try { fs.unlinkSync(tmp); } catch (e) { /* já foi para o lugar certo ou nunca chegou */ }
        }
      }
      if (p === '/api/axiordos/escolher' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}');
        if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.projetoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(m.projetoId) ||
          !axiordos.versaoOk(m.versao) || typeof m.atualVista !== 'string' || (m.atualVista !== '' && !axiordos.versaoOk(m.atualVista)) ||
          !Array.isArray(m.paralelasVistas) || m.paralelasVistas.length > 1000 || !m.paralelasVistas.every((x) => axiordos.versaoOk(x))) return json(res, 400, { erro: 'pedido' });
        if (!Object.hasOwn(db.cols.projetos, m.projetoId)) return json(res, 404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
        const doc = Object.hasOwn(db.cols.axiordosProjetos, m.projetoId) ? db.cols.axiordosProjetos[m.projetoId] : null;
        const novo = axiordos.escolher(doc, { versao: m.versao, atualVista: m.atualVista, paralelasVistas: m.paralelasVistas });
        aplicarVarios([{ op: 'set', coll: 'axiordosProjetos', id: m.projetoId, data: novo }]);
        return json(res, 200, { ok: true, projeto: db.cols.axiordosProjetos[m.projetoId] });
      }

      // ---------- custo previsto fechado (custo-previsto.js, contrato PR 3): só quem tem proj.custo fecha ----------
      // A tela manda o que a pessoa viu; o servidor refaz a conta com o cadastro de agora e confere. Depois de ler o corpo
      // não há await: o projeto, o previsto novo, a marca no anterior e a chave de operação entram num lote só.
      if (p === '/api/custo/fechar' && req.method === 'POST') {
        if (!perms.has('proj.custo')) return semPermissao('Seu perfil não vê nem fecha o custo do projeto.');
        let m = null;
        try { m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8') || '{}'); }
        catch (e) { if (!(e instanceof SyntaxError)) throw e; m = null; } // 413 e 408 vão ao handler geral; só JSON ruim vira 400
        if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.projetoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(m.projetoId) ||
          typeof m.chave !== 'string' || !CHAVE_OP.test(m.chave) || !Number.isSafeInteger(m.v) || m.v < 0 || typeof m.previstoVisto !== 'string') {
          return json(res, 400, { erro: 'pedido', mensagem: 'O pedido do fechamento está em formato errado.' });
        }
        // o alvo da chave não é uma coleção: /api/op não consegue formá-lo, então a mesma chave lá dá 409 chave_repetida
        const projetoId = m.projetoId, alvo = 'custo-fechar/' + projetoId;
        // chave de operação (§13.2): a mesma chave de novo devolve a resposta guardada, com o previsto de hoje
        const ja = db.cols.chavesOp[m.chave];
        if (ja) {
          if (ja.alvo !== alvo) return json(res, 409, { erro: 'chave_repetida', mensagem: 'Esta chave de operação já foi usada em outro registro. Nada foi gravado.' });
          const corpo = Object.assign({}, ja.corpo || { ok: true });
          if (corpo.id && Object.hasOwn(db.cols.custosPrevistos, corpo.id)) corpo.previsto = db.cols.custosPrevistos[corpo.id];
          res.setHeader('X-Op-Repetida', '1');
          return json(res, ja.status || 200, corpo);
        }
        if (!Object.hasOwn(db.cols.projetos, projetoId)) return json(res, 404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
        const proj = db.cols.projetos[projetoId];
        if ((Number(proj.v) || 0) !== m.v) return json(res, 409, { erro: 'versao', mensagem: 'Este projeto mudou enquanto você olhava. Confira e feche de novo.' });
        const atual = custoPrevisto.atualDe(db.cols.custosPrevistos, projetoId);
        if (m.previstoVisto !== (atual ? atual.id : '')) return json(res, 409, { erro: 'previsto', mensagem: 'Outra pessoa fechou um previsto enquanto você olhava. Confira.' });
        const motivo = m.motivo === undefined || m.motivo === null ? '' : m.motivo;
        if (typeof motivo !== 'string' || Array.from(motivo).length > 200) return json(res, 400, { erro: 'pedido', mensagem: 'O motivo tem de ter até 200 letras.' });
        if (atual && motivo.trim() === '') return json(res, 422, { erro: 'motivo', mensagem: 'Já há um previsto fechado para este projeto. Diga o motivo de fechar outro.' });
        let calc;
        try {
          calc = custoPrevisto.calcular(custoPrevisto.sanear(m.custo), db.cols.materiais, (((cfg.fiscal || {}).precificacao) || {}).valorHora, dataLocal());
          custoPrevisto.conferirVisto(calc, m.visto);
        } catch (e) {
          if (e instanceof custoPrevisto.ErroCusto) return json(res, e.status, Object.assign({ erro: e.codigo, mensagem: e.message }, e.extra));
          throw e;
        }
        const id = 'cp' + crypto.randomBytes(8).toString('hex');
        const agora = new Date().toISOString();
        // quem fechou: o mesmo nome que a rota do Axiordos grava
        const por = NUVEM ? (req.usuario.nome || req.usuario.usuario) : (local(req) ? 'Computador do sistema' : 'Outro computador');
        const ax = Object.hasOwn(db.cols.axiordosProjetos, projetoId) ? db.cols.axiordosProjetos[projetoId] : null;
        const vAx = ax && Array.isArray(ax.versoes) ? ax.versoes.find((x) => x && x.id === ax.atual) : null;
        const desenho = vAx ? { versao: vAx.id, idGravacao: vAx.idGravacao, gravadoEm: vAx.gravadoEm, enviadoEm: vAx.enviadoEm } : null;
        const mont = custoPrevisto.montar({ calc, projeto: proj, projetoId, atual, id, motivo: motivo.trim(), agora, por, desenho, arquivo: calc.rascunho.arquivo });
        const novo = mont.ops[0].data;
        const resposta = { ok: true, id, n: novo.n, total: novo.total, fechadoEm: agora };
        const lote = [{ op: 'update', coll: 'projetos', id: projetoId, data: { custo: calc.rascunho } }].concat(mont.ops);
        try { aplicarVarios(lote, { chave: m.chave, alvo, resposta }); }
        catch (e) { if (e.codigo && e.status) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
        return json(res, 200, Object.assign({}, resposta, { previsto: db.cols.custosPrevistos[id] }));
      }
      // ---------- aprovação do cliente (aceite.js): o pedido nasce, prende a versão do desenho e registra a resposta ----------
      // Só o servidor grava. A tela manda o que a pessoa viu e o servidor confere de novo. Os awaits são só o sha256 dos
      // arquivos e do comprovante; depois deles a conferência é refeita sem await e a gravação sai num lote só (aplicarVarios).
      if (p.startsWith('/api/aceite/') && req.method === 'POST') {
        const acao = p.slice('/api/aceite/'.length);
        if (!['fechar', 'enviado', 'resposta', 'cancelar', 'anular'].includes(acao)) return json(res, 404, { erro: 'rota' });
        if (acao === 'anular' && !podeConfigurar(req, papelDe)) {
          return json(res, 403, { erro: 'so_admin', mensagem: NUVEM ? 'Só um administrador anula uma resposta.' : 'Só o computador do servidor anula uma resposta.' });
        }
        const PEDIDO_ERRO = 'Pedido sem os dados certos.';
        let m = null;
        try { m = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'); }
        catch (e) { if (!(e instanceof SyntaxError)) throw e; m = null; } // 413 e 408 vão ao handler geral; só JSON ruim vira 400
        if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.chave !== 'string' || !CHAVE_OP.test(m.chave)) {
          return json(res, 400, { erro: 'pedido', mensagem: PEDIDO_ERRO });
        }
        // quem fez: o mesmo nome que as outras rotas gravam
        const por = NUVEM ? (req.usuario.nome || req.usuario.usuario) : (local(req) ? 'Computador do sistema' : 'Outro computador');
        // o código do país do WhatsApp (whatsapp/index.js): o telefone entra com ele
        const gWa = (((db.cols.config || {}).geral || {}).wa) || {};
        const ddi = String(gWa.ddi || '55').replace(/\D/g, '') || '55';
        const agora = new Date().toISOString();
        const hoje = dataLocal();
        const docDe = (id) => (Object.hasOwn(db.cols.aceitesCliente, id) ? db.cols.aceitesCliente[id] : null);
        const tamanhoDe = (id) => { try { return fs.statSync(path.join(ARQUIVOS, id)).size; } catch (e) { return 0; } };
        const erroAceite = (e) => json(res, e.status, Object.assign({ erro: e.codigo, mensagem: e.message }, e.extra));
        const tratar = (e) => {
          if (e instanceof aceite.ErroAceite) return erroAceite(e);
          if (e && e.codigo && e.status) return json(res, e.status, { erro: e.codigo, mensagem: e.message });
          throw e;
        };
        // chave já usada: o mesmo alvo devolve a resposta guardada (X-Op-Repetida); outro alvo, 409. Devolve true se respondeu.
        const repetida = (alvo) => {
          const antiga = db.cols.chavesOp[m.chave];
          if (!antiga) return false;
          if (antiga.alvo !== alvo) {
            json(res, 409, { erro: 'chave_repetida', mensagem: 'Esta chave de operação já foi usada em outro registro. Nada foi gravado.' });
            return true;
          }
          const corpo = Object.assign({}, antiga.corpo || { ok: true });
          if (corpo.id && docDe(corpo.id)) corpo.pedido = docDe(corpo.id);
          res.setHeader('X-Op-Repetida', '1');
          json(res, antiga.status || 200, corpo);
          return true;
        };
        const gravar = (ops, alvo, resposta) => aplicarVarios(ops, { chave: m.chave, alvo, resposta });
        const versaoVelha = () => json(res, 409, { erro: 'versao', mensagem: 'Este pedido mudou enquanto você olhava. Confira de novo.' });
        // muda o estado do pedido; se o estado novo não prende mais o desenho, solta a versão no projeto (mesmo lote)
        const gravaEstado = (id, doc, novo, resposta) => {
          const ops = [{ op: 'update', coll: 'aceitesCliente', id, data: novo }];
          const ax = Object.hasOwn(db.cols.axiordosProjetos, doc.projetoId) ? db.cols.axiordosProjetos[doc.projetoId] : null;
          if (!aceite.prendeDesenho(novo.estado)) {
            const solto = aceite.soltar(ax, id);
            if (solto) ops.push({ op: 'set', coll: 'axiordosProjetos', id: doc.projetoId, data: solto });
          } else if (doc.estado === 'anulado' && doc.desenho) {
            // corrigido depois da anulação: a versão tem de estar guardada e volta a ser presa, no mesmo lote
            const guardada = !!ax && Array.isArray(ax.versoes) && ax.versoes.some((v) => v && v.id === doc.desenho.versao);
            if (!guardada) throw new aceite.ErroAceite(409, 'versao_sumiu', 'A versão do desenho deste pedido não está mais guardada. Feche um pedido novo e peça a resposta do cliente nele.');
            ops.push({ op: 'set', coll: 'axiordosProjetos', id: doc.projetoId, data: aceite.segurar(ax, doc.desenho.versao, id) });
          }
          gravar(ops, 'aceite-' + acao + '/' + id, resposta);
        };

        if (acao === 'fechar') {
          const projetoId = m.projetoId;
          if (typeof projetoId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(projetoId)) return json(res, 400, { erro: 'pedido', mensagem: PEDIDO_ERRO });
          const alvo = 'aceite-fechar/' + projetoId;
          if (repetida(alvo)) return;
          if (!Object.hasOwn(db.cols.projetos, projetoId)) return json(res, 404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
          // o que está gravado agora (lido sem await)
          const snap = () => {
            const proj = db.cols.projetos[projetoId];
            const cli = proj && proj.clienteId && Object.hasOwn(db.cols.clientes, proj.clienteId) ? db.cols.clientes[proj.clienteId] : null;
            const ax = Object.hasOwn(db.cols.axiordosProjetos, projetoId) ? db.cols.axiordosProjetos[projetoId] : null;
            return { projeto: proj, cliente: cli, axiordos: ax, col: db.cols.aceitesCliente, projetoId };
          };
          const sumiu = (a) => new aceite.ErroAceite(422, 'arquivo_sumiu', 'O arquivo "' + a.nome + '" não está mais no servidor. Anexe de novo.');
          const faltando = (conf) => {
            for (const a of conf.anexos) if (!(tamanhoDe(a.id) > 0)) throw sumiu(a);
            if (conf.versao && !fs.existsSync(path.join(ARQUIVOS, conf.versao))) throw new aceite.ErroAceite(422, 'desenho_sumiu', 'A versão do desenho não está mais no servidor. Escolha outra.');
          };
          try {
            const dados = aceite.sanearFechar(m);
            const conf1 = aceite.conferir(dados, snap());
            faltando(conf1);
            const hashes = {}, tamanhos = {};
            for (const a of conf1.anexos) {
              try { hashes[a.id] = await axiordos.sha256Arquivo(path.join(ARQUIVOS, a.id)); }
              catch (e) { if (e.code === 'ENOENT') throw sumiu(a); throw e; }
              tamanhos[a.id] = tamanhoDe(a.id);
            }
            // depois do último await: tudo de novo, sem await
            if (repetida(alvo)) return;
            if (!Object.hasOwn(db.cols.projetos, projetoId)) return json(res, 404, { erro: 'projeto', mensagem: 'Projeto não encontrado.' });
            const agoraSnap = snap();
            const conf = aceite.conferir(dados, agoraSnap);
            faltando(conf);
            const atual = custoPrevisto.atualDe(db.cols.custosPrevistos, projetoId);
            const id = 'ac' + crypto.randomBytes(8).toString('hex');
            const mont = aceite.montar({ id, projetoId, pedido: dados, conf, projeto: agoraSnap.projeto, cliente: agoraSnap.cliente,
              axiordos: agoraSnap.axiordos, col: db.cols.aceitesCliente, previsto: atual ? { id: atual.id, n: atual.doc.n } : null,
              hashes, tamanhos, agora, hoje, por, ddi });
            const resposta = { ok: true, id, n: mont.doc.n, estado: 'aberto' };
            gravar(mont.ops, alvo, resposta);
            return json(res, 200, Object.assign({}, resposta, { pedido: docDe(id) }));
          } catch (e) { return tratar(e); }
        }

        if (acao === 'enviado') {
          if (typeof m.id !== 'string' || !aceite.ID_ACEITE.test(m.id)) return json(res, 400, { erro: 'pedido', mensagem: PEDIDO_ERRO });
          const alvo = 'aceite-enviado/' + m.id;
          if (repetida(alvo)) return;
          const doc = docDe(m.id);
          if (!doc) return json(res, 404, { erro: 'aceite', mensagem: 'Pedido de aprovação não encontrado.' });
          try {
            const r = aceite.enviado(doc, aceite.sanearEnviado(m), { agora, por });
            const resposta = { ok: true, id: m.id, n: doc.n, estado: doc.estado };
            gravar([{ op: 'update', coll: 'aceitesCliente', id: m.id, data: { envios: r.envios } }], alvo, resposta);
            return json(res, 200, Object.assign({}, resposta, { pedido: docDe(m.id) }));
          } catch (e) { return tratar(e); }
        }

        // resposta, cancelar e anular: o id e a versão do pedido (o estado vem antes da versão)
        if (typeof m.id !== 'string' || !aceite.ID_ACEITE.test(m.id)) return json(res, 400, { erro: 'pedido', mensagem: PEDIDO_ERRO });
        if (!Number.isSafeInteger(m.v) || m.v < 0) return json(res, 400, { erro: 'pedido', mensagem: PEDIDO_ERRO });
        const alvo = 'aceite-' + acao + '/' + m.id;
        if (repetida(alvo)) return;

        if (acao === 'cancelar' || acao === 'anular') {
          try {
            const doc = docDe(m.id);
            if (!doc) return json(res, 404, { erro: 'aceite', mensagem: 'Pedido de aprovação não encontrado.' });
            const motivo = aceite.sanearMotivo(m);
            const novo = acao === 'cancelar' ? aceite.cancelar(doc, motivo, { agora, por }) : aceite.anular(doc, motivo, { agora, por });
            if ((Number(doc.v) || 0) !== m.v) return versaoVelha();
            const resposta = { ok: true, id: m.id, n: doc.n, estado: novo.estado };
            gravaEstado(m.id, doc, novo, resposta);
            return json(res, 200, Object.assign({}, resposta, { pedido: docDe(m.id) }));
          } catch (e) { return tratar(e); }
        }

        // resposta do cliente
        try {
          const doc = docDe(m.id);
          if (!doc) return json(res, 404, { erro: 'aceite', mensagem: 'Pedido de aprovação não encontrado.' });
          const dados = aceite.sanearResposta(m);
          const cid = dados.comprovante;
          // o pedido é o último do projeto (que não está cancelado) e o estado desse último, para a mensagem certa
          const posicao = (d) => {
            const u = aceite.ultimo(db.cols.aceitesCliente, d.projetoId);
            return { ultimo: !!u && u.id === m.id, ultimoEstado: u ? u.doc.estado : null };
          };
          // estado, data e confirmações antes de qualquer await (o comprovante entra só para conferir o formato)
          aceite.responder(doc, dados, Object.assign({ agora, por, comprovante: cid ? { id: cid, sha256: '' } : null, ddi }, posicao(doc)));
          if ((Number(doc.v) || 0) !== m.v) return versaoVelha();
          // o comprovante não pode ser a logo, um anexo de projeto nem anexo de outro pedido, e tem de estar no disco
          const comprovanteOk = (c) => {
            // o comprovante do próprio pedido anulado é aceito de novo (mesma foto na correção); logo e anexo de projeto não
            const usado = c === empresa.dados(cfg).logo || aceite.usadoEmPedido(db.cols.aceitesCliente, c, m.id) ||
              Object.values(db.cols.projetos).some((x) => x && Array.isArray(x.arquivos) && x.arquivos.some((a) => a && a.id === c));
            if (usado) throw new aceite.ErroAceite(422, 'comprovante', 'Envie a foto da conversa por aqui: este arquivo já é usado em outro lugar.');
            if (!(tamanhoDe(c) > 0)) throw new aceite.ErroAceite(422, 'comprovante', 'O comprovante não chegou ao servidor. Envie de novo.');
          };
          let sha = '';
          if (cid) {
            comprovanteOk(cid);
            try { sha = await axiordos.sha256Arquivo(path.join(ARQUIVOS, cid)); }
            catch (e) { if (e.code === 'ENOENT') throw new aceite.ErroAceite(422, 'comprovante', 'O comprovante não chegou ao servidor. Envie de novo.'); throw e; }
          }
          // depois do último await: tudo de novo, sem await
          if (repetida(alvo)) return;
          const doc2 = docDe(m.id);
          if (!doc2) return json(res, 404, { erro: 'aceite', mensagem: 'Pedido de aprovação não encontrado.' });
          // estado e versão antes do comprovante: quem chega em segundo recebe 409, não "arquivo já usado"
          const r = aceite.responder(doc2, dados, Object.assign({ agora, por, comprovante: cid ? { id: cid, sha256: sha } : null, ddi }, posicao(doc2)));
          if ((Number(doc2.v) || 0) !== m.v) return versaoVelha();
          if (cid) comprovanteOk(cid);
          const resposta = { ok: true, id: m.id, n: doc2.n, estado: r.estado };
          gravaEstado(m.id, doc2, r, resposta);
          return json(res, 200, Object.assign({}, resposta, { pedido: docDe(m.id) }));
        } catch (e) { return tratar(e); }
      }
      // ---------- notas de compra e matérias-primas ----------
      if (p === '/api/notas/xml' && req.method === 'POST') {
        const xml = (await lerCorpo(req, 10 * 1024 * 1024)).toString('utf8');
        try {
          const nota = notas.lerNFe(xml);
          const nfe = cfg.nfe || {};
          if (nfe.cnpj && nota.destinatario && nota.destinatario !== nfe.cnpj) return json(res, 422, { erro: 'outro_destinatario', mensagem: 'Esta nota foi emitida para outro CNPJ (' + nota.destinatario + ').' });
          return json(res, 200, notas.guardarNota({ db, aplicar }, nota, 'xml'));
        } catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (p === '/api/notas/vincular' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        let materialId = String(m.materialId || '');
        // matéria-prima nova criada junto com o vínculo
        if (m.novo && typeof m.novo === 'object' && String(m.novo.nome || '').trim()) {
          materialId = 'm' + crypto.randomBytes(5).toString('hex');
          const nv = { nome: String(m.novo.nome).trim().slice(0, 120), unidade: ['chapa', 'm2', 'm', 'un', 'par', 'kg', 'l', 'cx'].includes(m.novo.unidade) ? m.novo.unidade : 'un', criadoEm: dataLocal() };
          if (nv.unidade === 'chapa') { nv.comprimentoChapa = Number(m.novo.comprimentoChapa) || 2750; nv.larguraChapa = Number(m.novo.larguraChapa) || 1850; }
          aplicar('set', 'materiais', materialId, nv);
        }
        try { return json(res, 200, Object.assign({ materialId }, notas.vincular({ db, aplicar }, String(m.chave), Number(m.n), materialId, m.fator))); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }
      if (p === '/api/nfe/config' && req.method === 'GET') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        return json(res, 200, resumoNfe());
      }
      if (p === '/api/nfe/config' && req.method === 'POST') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        const erro = salvarNfe(m);
        if (erro) return json(res, 422, { erro: 'config', mensagem: erro });
        return json(res, 200, resumoNfe());
      }
      if (p === '/api/nfe/agora' && req.method === 'POST') {
        // "forçar" ignora a espera de uma hora: só nos testes automáticos (com a Receita simulada)
        const forcar = !!process.env.KLISTOCCH_SEFAZ_TESTE && /forcar/.test((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        try { const r = await consultarReceita(false, forcar); return json(res, 200, Object.assign(resumoNfe(), { rodada: r })); }
        catch (e) { if (e instanceof cobranca.ErroCobranca) return json(res, e.status, { erro: e.codigo, mensagem: e.message }); throw e; }
      }

      // ---------- financeiro: DAS estimado e preço sugerido (escritório, de qualquer computador) ----------
      // D27: o resumo (DAS estimado, preço sugerido, faturamento) é de quem vê o financeiro ou o custo do projeto;
      // gravar os parâmetros (RBT12, anexo, alíquota, margem e comissão) é de fin.config
      if (p.startsWith('/api/financeiro/') && !campo) {
        const ler = perms.has('fin.ver') || perms.has('proj.custo');
        if (!ler) return semPermissao('Seu perfil não vê o resumo do financeiro.');
        if (p === '/api/financeiro/config' && !(ler && perms.has('fin.config'))) return semPermissao('Seu perfil não muda os parâmetros do financeiro (DAS e preço).');
        if (p !== '/api/financeiro/resumo' && p !== '/api/financeiro/config') return json(res, 404, { erro: 'nao_encontrado' });
      }
      // quem só vê o custo do projeto (sem fin.ver) recebe só as porcentagens do preço: nada de faturamento, RBT12,
      // valor do DAS nem despesas (lista do que pode ir, não do que sai)
      const PRECIF_CUSTO = ['disponivel', 'aviso', 'aliquotaDas', 'margem', 'comissao', 'frete', 'rt', 'fixos', 'fixosInformado', 'valorHora', 'fator', 'fatorMinimo', 'avisoFixos', 'anexo'];
      const resumoFin = (c, mes, pp) => {
        const q = financeiro.precificacao(c), d = financeiro.das(c, mes);
        if (pp.has('fin.ver')) return { das: d, precificacao: q };
        const so = {}; for (const k of PRECIF_CUSTO) if (q[k] !== undefined) so[k] = q[k];
        return { das: { mes: d.mes, anexo: d.anexo, aliquota: d.aliquota, aviso: d.aviso }, precificacao: so };
      };
      if (p === '/api/financeiro/resumo' && req.method === 'GET') {
        const mes = /^\d{4}-\d{2}$/.test(url.searchParams.get('mes') || '') ? url.searchParams.get('mes') : dataLocal().slice(0, 7);
        const c = ctxFiscal();
        return json(res, 200, resumoFin(c, mes, perms));
      }
      if (p === '/api/financeiro/config' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8') || '{}');
        const so = {};
        for (const k of ['rbt12', 'anexo', 'aliquotaManual', 'precificacao']) if (m[k] !== undefined) so[k] = m[k];
        const e = emissor.salvar(ctxFiscal(), so, segredo);
        if (e) return json(res, 422, { erro: 'config', mensagem: e });
        const c = ctxFiscal();
        const mes = /^\d{4}-\d{2}$/.test(String(m.mes || '')) ? m.mes : dataLocal().slice(0, 7);
        return json(res, 200, resumoFin(c, mes, perms));
      }

      // ---------- nota fiscal eletrônica (NF-e modelo 55 do projeto) ----------
      if (p.startsWith('/api/fiscal/')) {
        if (!fiscal) return json(res, 503, { erro: 'sem_fiscal', mensagem: 'Esta instalação precisa do Node 22.18 ou mais novo para a nota fiscal. Atualize o Klistocch.' });
        const corpo = async () => (req.method === 'POST' ? JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8') || '{}') : {});
        try {
          if (p === '/api/fiscal/config' && req.method === 'GET') return json(res, 200, resumoFiscal());
          if (p === '/api/fiscal/config' && req.method === 'POST') {
            // dados da empresa e escolha do certificado: só no computador do servidor (como banco e certificado)
            if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
            // quem grava fica anotado na liberação da nota do Simples de 2027
            const quem = { por: (req.usuario && (req.usuario.nome || req.usuario.usuario)) || 'computador do servidor', em: new Date().toISOString() };
            const e = emissor.salvar(ctxFiscal(), await corpo(), segredo, quem);
            if (e) return json(res, 422, { erro: 'config', mensagem: e });
            return json(res, 200, resumoFiscal());
          }
          if (p === '/api/fiscal/status' && req.method === 'POST') return json(res, 200, await emissor.status(ctxFiscal()));
          if (p === '/api/fiscal/rascunho' && req.method === 'POST') {
            const m = await corpo();
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(m.projetoId))) return json(res, 400, { erro: 'pedido' });
            return json(res, 200, emissor.rascunho(ctxFiscal(), String(m.projetoId), m.ajustes));
          }
          if (p === '/api/fiscal/emitir' && req.method === 'POST') {
            const m = await corpo();
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(m.projetoId))) return json(res, 400, { erro: 'pedido' });
            return json(res, 200, await emissor.emitir(ctxFiscal(), String(m.projetoId), m.ajustes));
          }
          // XML autorizado de nota emitida em outro sistema (só Focus NFe): passa a ser cancelado ou corrigido por aqui
          if (p === '/api/fiscal/importar' && req.method === 'POST') {
            // grava nota autorizada e mexe na numeração: só o administrador (como /api/fiscal/config)
            if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador', mensagem: NUVEM ? 'Só um administrador importa XML de nota.' : 'Importar XML de nota só no computador do servidor.' });
            const m = await corpo();
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(m.projetoId))) return json(res, 400, { erro: 'pedido' });
            const xml = m.xmlB64 ? Buffer.from(String(m.xmlB64), 'base64').toString('utf8') : String(m.xml || '');
            return json(res, 200, await emissor.importarXml(ctxFiscal(), String(m.projetoId), xml));
          }
          // id da nota: a chave (emissão direta) ou a referência "nf…" (emissão pelo provedor)
          const chaveOk = (c) => /^(\d{44}|nf[0-9a-f]{16})$/.test(String(c || ''));
          if (p === '/api/fiscal/consultar' && req.method === 'POST') {
            const m = await corpo();
            if (!chaveOk(m.chave)) return json(res, 400, { erro: 'pedido' });
            return json(res, 200, await emissor.consultarNota(ctxFiscal(), m.chave));
          }
          if (p === '/api/fiscal/cancelar' && req.method === 'POST') {
            const m = await corpo();
            if (!chaveOk(m.chave)) return json(res, 400, { erro: 'pedido' });
            return json(res, 200, await emissor.cancelar(ctxFiscal(), m.chave, m.justificativa));
          }
          if (p === '/api/fiscal/cce' && req.method === 'POST') {
            const m = await corpo();
            if (!chaveOk(m.chave)) return json(res, 400, { erro: 'pedido' });
            return json(res, 200, await emissor.cartaCorrecao(ctxFiscal(), m.chave, m.correcao));
          }
          if (p === '/api/fiscal/inutilizar' && req.method === 'POST') {
            const m = await corpo();
            const reg = await emissor.inutilizar(ctxFiscal(), m.de, m.ate, m.justificativa);
            return json(res, 200, Object.assign({}, reg, { config: resumoFiscal() }));
          }
          let mf = p.match(/^\/api\/fiscal\/(danfe|xml)\/(\d{44}|nf[0-9a-f]{16})$/);
          if (mf && req.method === 'GET') {
            if (mf[1] === 'danfe') {
              // o PDF do provedor, quando houver; senão o DANFE montado do XML
              const pdf = emissor.danfePdf(ctxFiscal(), mf[2]);
              if (pdf) {
                res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="DANFE-' + mf[2] + '.pdf"', 'Cache-Control': 'no-store' });
                return res.end(pdf);
              }
              const h = emissor.danfe(ctxFiscal(), mf[2]);
              if (!h) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('DANFE indisponível: a nota ainda não foi autorizada.'); }
              res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': 'inline; filename="DANFE-' + mf[2] + '.html"', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" });
              return res.end(h);
            }
            const x = emissor.xmlDe(ctxFiscal(), mf[2]);
            if (!x) return json(res, 404, { erro: 'nao_encontrado' });
            res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': 'attachment; filename="NFe' + mf[2] + '.xml"', 'Cache-Control': 'no-store' });
            return res.end(x);
          }
          return json(res, 404, { erro: 'rota' });
        } catch (e) { return erroFiscal(res, e); }
      }

      if (p === '/api/avisos' && req.method === 'GET') return json(res, 200, { avisos: campo ? [] : avisos });
      // cada sessão recebe só o que o perfil lê (vista); o celular, o recorte da obra
      if (p === '/api/all' && req.method === 'GET') return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, recorte: campo ? undefined : assinaturaRecorte(perms), cols: campo ? colsCampo(db.cols) : vistaCols(perms, db.cols) });
      if (p === '/api/changes' && req.method === 'GET') {
        const recorte = campo ? undefined : assinaturaRecorte(perms);
        const desde = Number(url.searchParams.get('since')) || 0;
        if (desde === db.seq) return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, recorte, full: false, ops: [] });
        const primeiro = log.length ? log[0].seq : db.seq + 1;
        if (desde > db.seq || desde < primeiro - 1) return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, recorte, full: true, cols: campo ? colsCampo(db.cols) : vistaCols(perms, db.cols) });
        const novas = log.filter((o) => o.seq > desde);
        // celular: quando muda cliente ou projeto, recebe a lista recortada inteira (é pequena).
        // Assim o cliente aparece junto com o serviço e some quando o serviço termina.
        if (campo) {
          if (novas.some((o) => o.coll === 'clientes' || o.coll === 'projetos')) return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, full: true, cols: colsCampo(db.cols) });
          return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, full: false, ops: [] });
        }
        // operação por operação (§13.10 item 7): a que o perfil não vê é omitida; o documento que deixa de ser visível vai como null
        const ops = [];
        for (const o of novas) { const x = opVista(perms, o); if (x) ops.push(x); }
        return json(res, 200, { seq: db.seq, versao: VERSAO_TELA, recorte, full: false, ops });
      }
      if (p === '/api/op' && req.method === 'POST') {
        const m = JSON.parse((await lerCorpo(req, MAX_JSON)).toString('utf8'));
        if (!COLS.includes(m.coll) || !/^[A-Za-z0-9_-]{1,64}$/.test(String(m.id)) || !['set', 'update', 'delete'].includes(m.op)) return json(res, 400, { erro: 'op' });
        if (m.op !== 'delete' && (typeof m.data !== 'object' || m.data === null || Array.isArray(m.data))) return json(res, 400, { erro: 'dados' });
        const id = String(m.id);
        // chave de operação (§13.2): a mesma chave de novo devolve a resposta da primeira vez, sem gravar outra vez.
        // Daqui até a gravação não há nenhum await: duas cópias do mesmo pedido chegando juntas não gravam as duas.
        // O app Android não manda cabeçalhos próprios: lá a chave vem em ?xop=
        const xop = String(req.headers['x-op'] || url.searchParams.get('xop') || '');
        const chave = CHAVE_OP.test(xop) ? xop : '';
        const alvo = m.coll + '/' + id;
        if (chave && db.cols.chavesOp[chave]) {
          const ja = db.cols.chavesOp[chave];
          if (ja.alvo && ja.alvo !== alvo) return json(res, 409, { erro: 'chave_repetida', mensagem: 'Esta chave de operação já foi usada em outro registro. Nada foi gravado.' });
          res.setHeader('X-Op-Repetida', '1');
          return json(res, ja.status || 200, ja.corpo == null ? { ok: true } : ja.corpo);
        }
        if (SO_SERVIDOR.includes(m.coll)) return json(res, 403, { erro: 'so_servidor', mensagem: m.coll === 'notasFiscais' ? 'As notas fiscais só mudam pelos botões da nota.' : 'Este registro é gravado só pelo servidor.' });
        // permissões do perfil (o celular da obra tem regra própria logo abaixo)
        if (!campo) {
          if (m.coll === 'contasPagar' && !perms.has('fin.pagar')) return semPermissao('Seu perfil não lança nem paga contas.');
          if (m.coll === 'notas' && regraVista(perms, 'notas') !== true) return semPermissao('Seu perfil não altera as notas de compra.');
          // compromisso manual: só quem tem agenda.editar; a sincronização do Google (só o campo gcal) vale para quem sincroniza
          if (m.coll === 'compromissos' && !perms.has('agenda.editar') && !(m.op === 'update' && Object.keys(m.data).length === 1 && 'gcal' in m.data)) return semPermissao('Seu perfil não cria nem altera compromissos da agenda.');
          // quem não vê o plano de pagamento (fin.receber) ou o custo do projeto (proj.custo, D28) não mexe neles: o que vier
          // é ignorado e o que está gravado fica (num set, os campos escondidos voltam do documento gravado)
          if (m.coll === 'projetos' && m.op !== 'delete') {
            const escondidos = [].concat(perms.has('fin.receber') ? [] : CAMPOS_RECEBER, perms.has('proj.custo') ? [] : CAMPOS_CUSTO);
            if (escondidos.length) {
              const atual = db.cols.projetos[id];
              m.data = sem(m.data, escondidos);
              if (m.op === 'set' && atual) for (const k of escondidos) if (atual[k] !== undefined) m.data[k] = atual[k];
            }
          }
        }
        // versão (§13.2): quem manda X-Versao só grava se o documento ainda está nela (0 = não existe)
        const xv = req.headers['x-versao'];
        if (xv !== undefined && String(xv) !== '') {
          if (!/^\d{1,16}$/.test(String(xv))) return json(res, 400, { erro: 'versao_invalida' });
          const atual = db.cols[m.coll][id];
          const v = atual ? Number(atual.v) || 0 : 0;
          if (Number(xv) !== v) {
            const visto = !atual ? null : campo ? (paraCampo(m.coll, atual) || null) : vista(perms, m.coll, atual);
            return json(res, 409, { erro: 'versao', atual: visto, v, mensagem: v === 0 ? 'Este registro foi apagado enquanto você editava. Nada foi gravado.' : 'Este registro mudou enquanto você editava (outra pessoa gravou antes). Confira e lance de novo.' });
          }
        }
        if (campo) {
          // o celular da obra só mexe no andamento do projeto e acrescenta fotos
          if (m.coll !== 'projetos' || m.op !== 'update' || !db.cols.projetos[id]) return json(res, 403, { erro: 'so_escritorio' });
          if (!Object.keys(m.data).every((k) => CAMPO_EDITA.includes(k))) return json(res, 403, { erro: 'campo_nao_permitido' });
          if (m.data.status !== undefined && !['producao', 'instalacao', 'finalizado'].includes(m.data.status)) return json(res, 400, { erro: 'status' });
          const atual = db.cols.projetos[id];
          m.data = Object.assign({}, m.data);
          if (m.data.fotos !== undefined) { m.data.fotosAdd = [].concat(m.data.fotosAdd || [], Array.isArray(m.data.fotos) ? m.data.fotos : []); delete m.data.fotos; }
          // serviço que saiu de produção enquanto o celular estava sem rede: as fotos entram, o andamento não muda
          if (!CAMPO_STATUS.includes(atual.status) && atual.status !== 'finalizado') {
            if (!m.data.fotosAdd || !m.data.fotosAdd.length) return json(res, 403, { erro: 'campo_nao_permitido' });
            m.data = { fotosAdd: m.data.fotosAdd };
          }
        }
        // ficha de medição (medicao.js): o módulo confere e monta a gravação; aqui entram o id, o projeto e as fotos.
        // Sem mudança, a chave de operação é guardada e a resposta devolve a versão atual (nada grava).
        if (m.coll === 'medicoes') {
          const atualM = Object.hasOwn(db.cols.medicoes, id) ? db.cols.medicoes[id] : null;
          // cômodo importado pode ter outro id (até 64 letras, números, _ e -); cômodo novo tem o id de novoId (10 caracteres)
          if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || (!atualM && !/^[a-z0-9]{10}$/.test(id))) return json(res, 400, { erro: 'op' });
          const dadosM = m.op === 'delete' ? {} : m.data;
          const projetoIdM = typeof dadosM.projetoId === 'string' ? dadosM.projetoId : '';
          const porM = NUVEM ? (req.usuario.nome || req.usuario.usuario) : (local(req) ? 'Computador do sistema' : 'Outro computador');
          let rM = null;
          try {
            rM = medicao.gravar(atualM, m.op, dadosM, {
              agora: new Date().toISOString(), por: porM,
              projetoExiste: Object.hasOwn(db.cols.projetos, projetoIdM),
              comodosNoProjeto: Object.values(db.cols.medicoes).filter((d) => d && d.projetoId === projetoIdM && d.excluido !== true).length,
              fotoExiste: (nome) => fs.existsSync(path.join(FOTOS, nome)),
            });
          } catch (e) {
            if (e instanceof medicao.ErroMedicao) return json(res, e.status, { erro: e.codigo, mensagem: e.message, ...e.extra });
            throw e;
          }
          if (!rM.mudou) {
            const vM = atualM.v;
            const seqM = chave ? aplicarVarios([], { chave, alvo, resposta: (s) => ({ seq: s, v: vM }) }) : db.seq;
            return json(res, 200, { seq: seqM, v: vM });
          }
          const seqM = aplicarVarios([{ op: rM.op, coll: 'medicoes', id, data: rM.data }], chave ? { chave, alvo, resposta: (s) => ({ seq: s, v: s }) } : null);
          return json(res, 200, { seq: seqM, v: seqM });
        }
        if (m.coll === 'compromissos' && m.op !== 'delete') {
          const atual = db.cols.compromissos[id];
          if (m.op === 'update' && !atual) return json(res, 404, { erro: 'nao_encontrado', mensagem: 'Este compromisso foi apagado. Nada foi gravado.' });
          // quem criou e quando: só o servidor decide (o que vier da tela é ignorado; o gravado fica)
          m.data = Object.assign({}, m.data);
          for (const k of ['id', 'v', 'criadoPor'].concat(COMP_SO_SERVIDOR)) delete m.data[k];
          if (atual) { delete m.data.criadoEm; if (m.op === 'set') { for (const k of ['criadoEm', 'criadoPor'].concat(COMP_SO_SERVIDOR)) if (atual[k] !== undefined) m.data[k] = atual[k]; } }
          else if (NUVEM && req.usuario) m.data.criadoPor = req.usuario.usuario;
          // remarcada pela tela (dia ou hora): o lembrete de véspera e o "virar projeto?" valem de novo
          if (atual && ((m.data.data !== undefined && m.data.data !== atual.data) || (m.data.hora !== undefined && m.data.hora !== atual.hora))) Object.assign(m.data, { lembreteEm: '', perguntouProjetoEm: '' });
          // desmarcar pela tela: quem e quando ficam registrados pelo servidor
          if (m.data.cancelado !== undefined && !!m.data.cancelado !== !!(atual && atual.cancelado)) {
            if (m.data.cancelado === true) Object.assign(m.data, { canceladoEm: new Date().toISOString(), canceladoPor: req.usuario ? req.usuario.usuario : 'escritorio' });
            else if (m.op === 'update') Object.assign(m.data, { canceladoEm: '', canceladoPor: '' });
          }
          const depois = m.op === 'set' ? Object.assign({}, m.data) : Object.assign({}, atual, m.data);
          const problema = compromissoProblema(depois, db.cols, m.op === 'set' ? null : Object.keys(m.data));
          if (problema) return json(res, 422, { erro: 'compromisso', mensagem: problema });
        }
        if (m.coll === 'projetos') {
          const atual = db.cols.projetos[id];
          if (m.op === 'delete' && atual && (atual.parcelas || []).some((x) => parcelas.boletoAtivo(x) && !x.pagoEm)) {
            return json(res, 409, { erro: 'boleto_ativo', mensagem: 'Este projeto tem boleto em aberto no banco. Cancele o boleto no banco antes de excluir.' });
          }
          if (m.op !== 'delete') {
            m.data = parcelas.mesclarFotos(m.op === 'set' ? {} : atual, m.data);
            if (Array.isArray(m.data.parcelas)) {
              const L = parcelas.preservarCobranca(atual && atual.parcelas, m.data.parcelas);
              const conflito = parcelas.conflitosBoleto(atual && atual.parcelas, L);
              if (conflito.length) return json(res, 409, { erro: 'boleto_ativo', mensagem: 'A parcela "' + (conflito[0].tipo || 'Parcela') + '" já tem boleto emitido. Para mudar valor, vencimento ou remover, cancele o boleto no banco primeiro.' });
              m.data = Object.assign({}, m.data, { parcelas: L });
            }
          }
        }
        const resposta = (seq) => ({ seq, v: m.op === 'delete' ? 0 : seq });
        // projeto apagado: o histórico do Axiordos sai no mesmo lote (a chave de operação continua a mesma)
        const axDoc = m.coll === 'projetos' && m.op === 'delete' && Object.hasOwn(db.cols.axiordosProjetos, id) ? db.cols.axiordosProjetos[id] : null;
        const lote = [{ op: m.op, coll: m.coll, id, data: m.data }];
        if (axDoc) lote.push({ op: 'delete', coll: 'axiordosProjetos', id });
        // os previstos do custo do projeto excluído saem no mesmo lote (junto do Axiordos)
        if (m.coll === 'projetos' && m.op === 'delete') for (const cid of custoPrevisto.doProjeto(db.cols.custosPrevistos, id)) lote.push({ op: 'delete', coll: 'custosPrevistos', id: cid });
        // os pedidos de aprovação do projeto excluído saem no mesmo lote; o comprovante de cada um vai para a lixeira depois de gravado
        const comprovantesAceite = [];
        if (m.coll === 'projetos' && m.op === 'delete') for (const aid of aceite.doProjeto(db.cols.aceitesCliente, id)) {
          const pa = db.cols.aceitesCliente[aid];
          for (const cid of aceite.comprovantesDe(pa)) comprovantesAceite.push(cid);
          lote.push({ op: 'delete', coll: 'aceitesCliente', id: aid });
        }
        // as fichas de medição do projeto excluído (cômodos excluídos inclusive) saem no mesmo lote; as fotos delas entram na limpeza
        const medicoesDoExcluido = m.coll === 'projetos' && m.op === 'delete' ? Object.keys(db.cols.medicoes).filter((k) => db.cols.medicoes[k] && db.cols.medicoes[k].projetoId === id) : [];
        for (const mid of medicoesDoExcluido) lote.push({ op: 'delete', coll: 'medicoes', id: mid });
        // a lista de fotos do projeto excluído, guardada antes de gravar (a tela não manda; o que vale é o gravado)
        const projExcluido = m.coll === 'projetos' && m.op === 'delete' && Object.hasOwn(db.cols.projetos, id) ? db.cols.projetos[id] : null;
        const fotosDoExcluido = (projExcluido && Array.isArray(projExcluido.fotos) ? projExcluido.fotos.slice() : [])
          .concat(medicoesDoExcluido.flatMap((mid) => medicao.fotosDaMedicao(db.cols.medicoes[mid], true)));
        // arquivos que só o pedido ainda leva (tirados do projeto depois do pedido): os que seguem no projeto não entram
        const arquivosSoDoPedido = [];
        if (m.coll === 'projetos' && m.op === 'delete') {
          const noProjeto = new Set(projExcluido && Array.isArray(projExcluido.arquivos) ? projExcluido.arquivos.map((a) => a && a.id) : []);
          for (const aid of aceite.doProjeto(db.cols.aceitesCliente, id)) {
            const pa = db.cols.aceitesCliente[aid];
            for (const a of pa && Array.isArray(pa.arquivos) ? pa.arquivos : []) if (a && !noProjeto.has(a.id)) arquivosSoDoPedido.push(a.id);
          }
        }
        const seq = aplicarVarios(lote, chave ? { chave, alvo, resposta } : null);
        for (const cid of comprovantesAceite) if (aceite.ID_ARQUIVO.test(cid) && cid !== empresa.dados(cfg).logo && !emUso('arquivos', cid)) paraLixeira(ARQUIVOS, cid);
        for (const aid of new Set(arquivosSoDoPedido)) if (aceite.ID_ARQUIVO.test(aid) && aid !== empresa.dados(cfg).logo && !emUso('arquivos', aid)) paraLixeira(ARQUIVOS, aid);
        // os arquivos das versões vão para a lixeira depois de gravado (a lixeira guarda 30 dias)
        if (axDoc) for (const v of Array.isArray(axDoc.versoes) ? axDoc.versoes : []) if (v && axiordos.versaoOk(v.id)) paraLixeira(ARQUIVOS, v.id);
        // as fotos do projeto excluído: só nome no formato de foto do servidor, sem repetir, e só se nenhum outro projeto usa
        for (const f of new Set(fotosDoExcluido)) if (typeof f === 'string' && /^[a-f0-9]{16}\.(?:jpg|png|webp|gif)$/.test(f) && !emUso('fotos', f)) paraLixeira(FOTOS, f);
        return json(res, 200, resposta(seq));
      }
      // ficha de medição (medicao.js): conferir, desfazer e apagar de vez, no molde de /api/aceite. Chave repetida devolve a
      // resposta guardada; a gravação e a chave vão no mesmo lote (aplicarVarios). Nenhum await depois de ler o corpo.
      if (p.startsWith('/api/medicao/') && req.method === 'POST') {
        const acaoM = p.slice('/api/medicao/'.length);
        if (!['conferir', 'desfazer', 'apagar'].includes(acaoM)) return json(res, 404, { erro: 'rota' });
        if (acaoM === 'apagar' && !podeConfigurar(req, papelDe)) {
          return json(res, 403, { erro: 'so_admin', mensagem: NUVEM ? 'Só um administrador apaga um cômodo medido.' : 'Só o computador do servidor apaga um cômodo medido.' });
        }
        let pM = null;
        try { pM = JSON.parse((await lerCorpo(req, MAX_SEM_LOGIN)).toString('utf8') || '{}'); }
        catch (e) { if (!(e instanceof SyntaxError)) throw e; pM = null; } // 413 e 408 vão ao handler geral; só JSON ruim vira 400
        if (!pM || typeof pM !== 'object' || Array.isArray(pM) || typeof pM.chave !== 'string' || !CHAVE_OP.test(pM.chave) ||
          typeof pM.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(pM.id) ||
          (acaoM !== 'desfazer' && !Number.isSafeInteger(pM.v))) {
          return json(res, 400, { erro: 'pedido', mensagem: 'Pedido sem os dados certos.' });
        }
        const idM = pM.id, alvoM = 'medicao-' + acaoM + '/' + idM;
        const antigaM = db.cols.chavesOp[pM.chave];
        if (antigaM) {
          if (antigaM.alvo !== alvoM) return json(res, 409, { erro: 'chave_repetida', mensagem: 'Esta chave de operação já foi usada em outro registro. Nada foi gravado.' });
          const corpoM = Object.assign({}, antigaM.corpo || { ok: true });
          if (Object.hasOwn(db.cols.medicoes, idM)) corpoM.medicao = db.cols.medicoes[idM];
          res.setHeader('X-Op-Repetida', '1');
          return json(res, antigaM.status || 200, corpoM);
        }
        const docM = Object.hasOwn(db.cols.medicoes, idM) ? db.cols.medicoes[idM] : null;
        const porM = NUVEM ? (req.usuario.nome || req.usuario.usuario) : (local(req) ? 'Computador do sistema' : 'Outro computador');
        const agoraM = new Date().toISOString();
        try {
          if (acaoM === 'apagar') {
            if (!docM) return json(res, 404, { erro: 'nao_encontrado', mensagem: 'Cômodo não encontrado.' });
            if (pM.v !== docM.v) return json(res, 409, { erro: 'versao', mensagem: 'Este cômodo mudou enquanto você olhava. Confira antes de apagar.' });
            const fotosM = [...new Set(medicao.fotosDaMedicao(docM, true))];
            aplicarVarios([{ op: 'delete', coll: 'medicoes', id: idM }], { chave: pM.chave, alvo: alvoM, resposta: { ok: true, id: idM } });
            console.log('[medição] cômodo apagado de vez: ' + idM + ' projeto ' + docM.projetoId + ' fotos ' + fotosM.length + ' por ' + porM + ' em ' + agoraM);
            // as fotos vão para a lixeira depois de gravado, se nenhum outro lugar as usa
            for (const f of fotosM) if (typeof f === 'string' && /^[a-f0-9]{16}\.(?:jpg|png|webp|gif)$/.test(f) && !emUso('fotos', f)) paraLixeira(FOTOS, f);
            return json(res, 200, { ok: true, id: idM });
          }
          const tolM = ((db.cols.config || {}).geral || {}).medicaoTolerancia;
          const rM = acaoM === 'conferir'
            ? medicao.conferir(docM, { versao: pM.v, ressalvas: pM.ressalvas }, { agora: agoraM, por: porM, tolerancia: tolM })
            : medicao.desfazer(docM, { motivo: pM.motivo }, { agora: agoraM, por: porM });
          const corpoOk = { ok: true, id: idM, estado: medicao.seloDaMedicao(rM.doc) };
          aplicarVarios([{ op: 'update', coll: 'medicoes', id: idM, data: rM.data }], { chave: pM.chave, alvo: alvoM, resposta: corpoOk });
          return json(res, 200, Object.assign({}, corpoOk, { medicao: db.cols.medicoes[idM] }));
        } catch (e) {
          if (e instanceof medicao.ErroMedicao) return json(res, e.status, Object.assign({ erro: e.codigo, mensagem: e.message }, e.extra));
          if (e && e.codigo && e.status) return json(res, e.status, { erro: e.codigo, mensagem: e.message });
          throw e;
        }
      }
      if (p === '/api/foto' && req.method === 'POST') {
        const tipo = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        const ext = EXT_TIPO[tipo];
        if (!ext) return json(res, 415, { erro: 'tipo' });
        const corpo = await lerCorpo(req, MAX_FOTO);
        if (!corpo.length) return json(res, 400, { erro: 'vazio' });
        // chave de envio (x-op, ou ?xop= no app Android, como em /api/op): com chave, o nome sai dela, então a mesma
        // chave acha a mesma foto. Daqui até a resposta não há await. Sem chave válida: nome sorteado, como antes.
        const xop = String(req.headers['x-op'] || url.searchParams.get('xop') || '');
        if (CHAVE_OP.test(xop)) {
          const id = crypto.createHash('sha256').update('foto:' + xop).digest('hex').slice(0, 16) + '.' + ext;
          const arq = path.join(FOTOS, id);
          if (fs.existsSync(arq)) {
            if (!fs.readFileSync(arq).equals(corpo)) return json(res, 409, { erro: 'chave_repetida', mensagem: 'Esta chave de envio já foi usada em outra foto. Nada foi gravado.' });
            res.setHeader('X-Op-Repetida', '1');
            return json(res, 200, { id });
          }
          gravarFoto(id, corpo);
          return json(res, 200, { id });
        }
        const id = crypto.randomBytes(8).toString('hex') + '.' + ext;
        gravarFoto(id, corpo);
        return json(res, 200, { id });
      }
      let m2 = p.match(/^\/api\/foto\/([a-f0-9]{16}\.(?:jpg|png|webp|gif))$/);
      if (m2 && req.method === 'DELETE') {
        if (campo) return json(res, 403, { erro: 'so_escritorio' });
        if (emUso('fotos', m2[1])) return json(res, 409, { erro: 'em_uso', mensagem: 'A foto ainda está em um projeto ou em uma medição.' });
        paraLixeira(FOTOS, m2[1]);
        return json(res, 200, { ok: true });
      }
      m2 = p.match(/^\/blob\/([a-f0-9]{16}\.(?:jpg|png|webp|gif))$/);
      if (m2 && req.method === 'GET') {
        if (campo && fotoSoDeMedicao(m2[1])) return json(res, 403, { erro: 'so_escritorio' });
        const arq = path.join(FOTOS, m2[1]);
        if (!fs.existsSync(arq)) { res.writeHead(404); return res.end(); }
        if (naoMudou(req, res, m2[1])) return;
        res.writeHead(200, { 'Content-Type': TIPOS['.' + m2[1].split('.').pop()] || 'application/octet-stream', 'Cache-Control': cacheArquivo('private, max-age=31536000, immutable'), ETag: '"' + m2[1] + '"' });
        return fs.createReadStream(arq).pipe(res);
      }
      // cada um exporta o que pode ver (a cópia completa é do administrador); chaves de operação nunca saem
      if (p === '/api/export' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="klistocch-dados.json"', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ cols: vistaCols(perms, db.cols) }));
      }
      if (p === '/api/import' && req.method === 'POST') {
        if (!podeConfigurar(req, papelDe)) return json(res, 403, { erro: 'so_neste_computador' });
        const m = JSON.parse((await lerCorpo(req, 50 * 1024 * 1024)).toString('utf8'));
        // o que só o servidor grava (notas fiscais, chaves de operação…) nunca entra por importação (§6, §13.6).
        // Recusa com a lista; com ?ignorar=1 importa o resto e diz o que ficou de fora.
        const cols = (m && m.cols && typeof m.cols === 'object') ? m.cols : {};
        const ignoradas = SO_SERVIDOR.filter((c) => cols[c] && typeof cols[c] === 'object' && Object.keys(cols[c]).length).map((c) => ({ colecao: c, documentos: Object.keys(cols[c]).length }));
        if (ignoradas.length && url.searchParams.get('ignorar') !== '1') {
          return json(res, 400, { erro: 'so_servidor', ignoradas, mensagem: 'O arquivo tem partes que só o servidor grava e não entram por importação: ' + ignoradas.map((x) => x.colecao + ' (' + x.documentos + ')').join(', ') + '. Nada foi importado. Para importar o resto, repita com ?ignorar=1.' });
        }
        // cópia do banco antes de importar (a importação substitui os registros com o mesmo id)
        gravarSincrono();
        try { fs.copyFileSync(DB_ARQ, path.join(BACKUP, 'antes-de-importar-' + Date.now() + '.json')); } catch (e) { return json(res, 503, { erro: 'backup', mensagem: 'Não consegui guardar uma cópia antes de importar: ' + e.message }); }
        const ops = [];
        for (const c of COLS) if (!SO_SERVIDOR.includes(c)) for (const [id, doc] of Object.entries(cols[c] || {})) if (/^[A-Za-z0-9_-]{1,64}$/.test(id) && doc && typeof doc === 'object' && !Array.isArray(doc)) ops.push({ op: 'set', coll: c, id, data: doc });
        // em lotes de 200 (um fsync por lote): cada lote entra inteiro ou não entra
        let n = 0;
        try { for (let i = 0; i < ops.length; i += 200) { const lote = ops.slice(i, i + 200); aplicarVarios(lote); n += lote.length; } }
        catch (e) { if (e.codigo) return json(res, e.status, { erro: e.codigo, mensagem: e.message + (n ? ' Já tinham entrado ' + n + ' registro(s).' : ''), importados: n }); throw e; }
        return json(res, 200, { importados: n, ignoradas });
      }
      return json(res, 404, { erro: 'rota' });
    }

    // arquivos do programa (a tela do escritório e o que o app guarda)
    if (req.method === 'GET') {
      let rel = p === '/' ? '/index.html' : p;
      const arq = path.normalize(path.join(WEB, rel));
      if (!arq.startsWith(WEB) || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado'); }
      const cab = { 'Content-Type': TIPOS[path.extname(arq).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' };
      // a tela (.html) sai com a política de conteúdo: sem ela, um texto malicioso na tela pode rodar script (csp.js).
      // Se não der para montar a política, a tela não é enviada.
      // A página e a política vêm da mesma montagem (tela.js), nunca uma de cada leitura.
      let pagina = null;
      if (path.extname(arq).toLowerCase() === '.html') {
        try { pagina = csp.paginaDoArquivo(arq); cab['Content-Security-Policy'] = pagina.politica; } catch (e) {
          console.error('Política de conteúdo da tela não montada: ' + (e && e.message ? e.message : e));
          return json(res, 500, { erro: 'politica', mensagem: 'Não consegui montar a proteção da tela. A tela não foi enviada.' });
        }
      }
      // service worker do Klistocch Campo (marceneiro pelo link): vale para o site todo e é conferido a cada abertura
      if (rel === '/sw.js') cab['Service-Worker-Allowed'] = '/';
      // app do celular com o nome da empresa do cadastro
      if (rel === '/manifest.webmanifest') {
        const nome = empresa.nomeExibicao(cfg);
        let man; try { man = JSON.parse(fs.readFileSync(arq, 'utf8')); } catch (e) { man = null; }
        if (man && nome) {
          Object.assign(man, { name: nome + ' Campo', short_name: nome.slice(0, 12), description: 'Serviços, fotos e ocorrências da obra para os marceneiros da ' + nome + '.' });
          res.writeHead(200, cab);
          return res.end(JSON.stringify(man, null, 2));
        }
      }
      res.writeHead(200, cab);
      if (pagina) return res.end(pagina.corpo);
      return fs.createReadStream(arq).pipe(res);
    }
    res.writeHead(405); res.end();
  } catch (e) {
    if (e instanceof SyntaxError) e.status = 400; // JSON inválido no corpo
    if (!e.status) console.error('Erro em ' + p + ':', e && e.stack ? e.stack.split('\n').slice(0, 4).join(' / ') : e);
    if (!res.headersSent) json(res, e.status || 500, e.codigo ? { erro: e.codigo, mensagem: e.message } : { erro: e.status === 413 ? 'grande' : e.status === 408 ? 'parado' : e.status === 400 ? 'json' : 'erro' });
    else res.end();
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error('\nA porta ' + PORTA + ' já está em uso. O servidor Klistocch já está aberto em outra janela?');
  else console.error(e.message);
  process.exit(1);
});
// cabeçalhos em até 30 s; o corpo pode levar até 30 min (arquivo grande do SketchUp por internet lenta),
// mas 60 s sem chegar nada derruba o envio (lerCorpo e gravarCorpo)
server.headersTimeout = 30000;
server.requestTimeout = 30 * 60 * 1000;
async function iniciar() {
  // cadeia ICP-Brasil baixada pelo instalador (se houver): somada às raízes do sistema na conexão com a SEFAZ
  // (na nuvem também na pasta dos dados, gerada a partir do pacote do ITI: ver nuvem/LEIA-ME.md)
  if (!process.env.KLISTOCCH_CA_EXTRA && !process.env.SGPC_CA_EXTRA) {
    for (const icp of [path.join(RAIZ, 'icp-brasil.pem'), path.join(DADOS, 'icp-brasil.pem')]) {
      try { if (/BEGIN CERTIFICATE/.test(fs.readFileSync(icp, 'latin1'))) { process.env.KLISTOCCH_CA_EXTRA = icp; break; } } catch (e) { /* sem o arquivo: só as raízes do sistema */ }
    }
  }
  try {
    fiscal = await import('./fiscal/src/index.ts');
  } catch (e) {
    fiscal = null;
    console.error('Aviso: Node 22.18 ou mais novo é necessário para a parte fiscal (NF-e, notas da Receita). Seguindo sem ela. (' + String(e && e.message || e).slice(0, 160) + ')');
  }
  if (amb.PORTEIRO) return ouvirSocket();
  server.listen(PORTA, '0.0.0.0', aoLigar);
}
// porteiro: ouve só no socket da pasta da empresa (kl.sock, modo 0600), não numa porta
function ouvirSocket() {
  const sock = path.join(DADOS, 'kl.sock');
  if (Buffer.byteLength(sock) > 100) { console.error('Não ligo: o caminho da pasta dos dados é longo demais para o socket (mais de 100 bytes).'); process.exit(2); }
  try { fs.unlinkSync(sock); } catch (e) { /* não havia socket antigo */ }
  server.listen(sock, () => {
    fs.chmodSync(sock, 0o600);
    aoLigar();
    // a entrada padrão é do porteiro: fechada, a empresa encerra (nenhuma fica órfã). Só agora, depois do listen.
    process.stdin.on('end', () => sair(0));
    process.stdin.on('close', () => sair(0));
    process.stdin.resume();
  });
}
function aoLigar() {
  // sobras de um envio cortado por queda (.tmp e .parcial na pasta arquivos): só a cópia que conseguiu ouvir a porta apaga
  let nomes = [];
  try { nomes = fs.readdirSync(ARQUIVOS); } catch (e) { /* pasta sumiu: segue */ }
  for (const f of nomes) {
    if (!/^[a-f0-9]{16}\.[a-z0-9]{2,6}(\.tmp)?\.parcial$/.test(f) && !/^[a-f0-9]{16}\.axarq\.tmp(\.sinc)?$/.test(f)) continue;
    try { fs.unlinkSync(path.join(ARQUIVOS, f)); } catch (e) { /* já não existe */ }
  }
  if (NUVEM) {
    if (amb.PORTEIRO) console.log('Klistocch na nuvem ligado (atrás do porteiro, dados em ' + DADOS + ').');
    else console.log('Klistocch na nuvem ligado: https://' + amb.DOMINIOS.join(', https://') + ' (porta interna ' + PORTA + ', dados em ' + DADOS + ').');
    console.log('Backup: ' + (bkNuvem.resumo().destino === 'nenhum' ? 'DESLIGADO (KLISTOCCH_BACKUP_DESTINO=nenhum)' : bkNuvem.resumo().destino + ' ' + bkNuvem.resumo().onde) + '.');
    if (amb.PORTEIRO) { process.stdout.write('{"pronto":true}\n'); vigiarRotinas(); } // o porteiro espera esta linha para mandar pedidos
    return;
  }
  console.log('==============================================');
  console.log(' Servidor Klistocch ligado');
  console.log('----------------------------------------------');
  console.log(' Neste computador:  http://localhost:' + PORTA);
  console.log(' Nos celulares (Wi-Fi da marcenaria):');
  for (const ip of ips()) console.log('     ' + ip + ':' + PORTA);
  console.log(' Chave dos celulares (obra): ' + cfg.chaveCampo);
  console.log(' Chave do escritório (outros computadores): ' + cfg.chave);
  console.log(' Dados guardados em: ' + DADOS);
  console.log('==============================================');
  console.log(' Deixe esta janela aberta. Para desligar, feche-a.');
  if (process.platform === 'win32' && !process.env.KLISTOCCH_SEM_NAVEGADOR) {
    require('child_process').exec('start "" http://localhost:' + PORTA);
  }
}
iniciar();
/*
 * Desligar. No computador: grava e sai na hora (o launcher espera no máximo 8 s).
 * Na nuvem (docker stop manda SIGTERM): para de aceitar pedidos, a saúde passa a responder 503 (o Caddy deixa de mandar
 * pedidos), espera até 25 s os pedidos em andamento (uma NF-e sendo emitida, um arquivo chegando), grava e sai.
 */
let saindo = false;
function sair(codigo) {
  if (saindo) return;
  saindo = true;
  const fim = () => {
    try { gravarSaida(); } catch (e) { console.error('Erro ao gravar ao sair:', e.message); }
    try { if (acesso) acesso.encerrar(); } catch (e) { /* segue */ }
    try { travas.encerrar(); } catch (e) { /* segue */ }
    if (NUVEM) soltarTrava();
    if (amb.PORTEIRO) { try { fs.unlinkSync(path.join(DADOS, 'kl.sock')); } catch (e) { /* já saiu ou nunca ligou */ } }
    process.exit(codigo || 0);
  };
  if (!NUVEM) return fim();
  drenando = true;
  server.close();
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  const ate = Date.now() + 25000;
  const t = setInterval(() => { if (emAndamento <= 0 || Date.now() > ate) { clearInterval(t); fim(); } }, 200);
}
for (const sinal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  try { process.on(sinal, () => sair(0)); } catch (e) { /* sinal não existe nesta plataforma */ }
}
