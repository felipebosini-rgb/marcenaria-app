'use strict';
/*
 * Emissor de NF-e (modelo 55) do projeto: a nota do móvel vendido ao cliente.
 *
 * Dois modos (cfg.fiscal.provedor):
 *  - 'focus' ou 'nuvemfiscal' (recomendado): um provedor (API) assina e fala com a SEFAZ; ver emissao-api.js.
 * O modo antigo 'sefaz' (o Klistocch falando direto com a SEFAZ) foi retirado: tudo passa pelo provedor. Instalação que
 * estava nele volta para "escolha o modo" e as notas antigas são levadas para a Focus (importação do XML) ao cancelar ou corrigir.
 * Nos dois, o rascunho, os padrões, as conferências e a numeração são os daqui.
 *
 * Marcenaria no Simples Nacional (emitente em qualquer UF pelo provedor), venda de produção própria. Os impostos vêm da tabela com vigência
 * (cfg.fiscal.linhas) e o CFOP da operação fiscal pelo destino (cfg.fiscal.operacoes): regras em fiscal-regras.js.
 * Padrão de quem já emitia (migração): uma linha "Venda de móveis" CSOSN 102 e PIS/COFINS 49 sem fim e a operação
 * "Venda de móveis" com 5101 (dentro do estado), 6101 (outra UF, contribuinte) e 6107 (outra UF, não contribuinte). Sem grupo de IPI,
 * NCM 9403 por tipo de móvel. Tudo isso o contador confirma.
 *
 * O XML, a assinatura, o protocolo SOAP e o DANFE vêm do pacote fiscal (servidor/fiscal). Aqui fica a regra do Klistocch:
 * numeração (reservada e gravada antes de chamar a SEFAZ), coleção notasFiscais, arquivos XML e o tratamento de cada retorno.
 *
 * ctx: { fiscal, cfg, aberto, gravarConfig, db, aplicar, dados, certificado?, teste? }
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ErroCobranca } = require('./cobranca-erro');
const sefaz = require('./sefaz');
const api = require('./emissao-api');
const regras = require('./fiscal-regras');
const segmento = require('./segmento');

const erro = (codigo, mensagem, status) => new ErroCobranca(codigo, mensagem, status || 422);
const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const VERSAO = 'Klistocch 1.0';

// Municípios da região de Curitiba (código IBGE), só para cliente no PR sem o código no cadastro. Para os demais, o código
// vem do "Buscar CEP" do cadastro do cliente ou é digitado na nota uma vez e fica no cliente.
const MUNICIPIOS_PR = {
  'curitiba': '4106902', 'sao jose dos pinhais': '4125506', 'pinhais': '4119152', 'colombo': '4105805', 'araucaria': '4101804',
  'campo largo': '4104204', 'almirante tamandare': '4100400', 'fazenda rio grande': '4107652', 'piraquara': '4119509',
  'campina grande do sul': '4104006', 'quatro barras': '4120804', 'campo magro': '4104253',
};
const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

// Dicas para os retornos mais comuns da SEFAZ (o que fazer, em português)
const DICAS = {
  '204': 'Esta nota já tinha sido recebida pela SEFAZ. O Klistocch consulta a situação dela antes de qualquer nova tentativa.',
  '539': 'A SEFAZ já tem uma nota com este número. O Klistocch consulta a situação antes de qualquer nova tentativa; se continuar, inutilize o número e emita de novo.',
  '217': 'A SEFAZ não encontrou esta nota. Se o envio falhou pela internet, use "Enviar de novo".',
  '225': 'O arquivo da nota saiu com erro de formato. Confira os dados (nomes, endereço, NCM) e emita de novo. Se repetir, avise o suporte.',
  '778': 'NCM inválido para a SEFAZ. Confira o NCM do móvel com o contador (padrão 9403.40.00 cozinha, 9403.50.00 dormitório, 9403.60.00 demais).',
  '999': 'Erro interno da SEFAZ. Espere alguns minutos e tente de novo.',
  '213': 'O CNPJ do emitente não bate com o do certificado digital. Confira o CNPJ em Configurações → Nota fiscal eletrônica.',
  '297': 'A assinatura não foi aceita. Confira se o certificado digital é o A1 da empresa e se não venceu.',
  '301': 'Uso denegado: há irregularidade fiscal do emitente. Fale com o contador.',
  '302': 'Uso denegado: há irregularidade fiscal do destinatário. Fale com o contador.',
  '252': 'O ambiente da nota não bate com o da SEFAZ (homologação × produção). Confira em Configurações.',
};
const dica = (cStat) => DICAS[String(cStat)] || '';

// ---------- configuração (cfg.fiscal) ----------
function padrao() {
  return {
    emitente: { razaoSocial: '', fantasia: '', cnpj: '', ie: '', crt: 1, endereco: { logradouro: '', numero: '', complemento: '', bairro: '', codMunicipio: '', municipio: '', uf: '', cep: '', fone: '' } },
    serie: 1, proximoNumero: 1, ambiente: 2, certificado: '', provedor: '', api: {},
    responsavelTecnico: { cnpj: '', contato: '', email: '', fone: '' },
    padroes: { cfop: '5101', csosn: '102', pisCofinsCst: '49', presenca: 1, naturezaOperacao: 'Venda de moveis de fabricacao propria',
      // estofado: 9401.61.00 (assento estofado com armação de madeira), sugestão para a estofaria; o contador confirma
      ncm: { cozinha: '94034000', dormitorio: '94035000', outros: '94036000', estofado: '94016100' } },
    informacoesComplementares: 'Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI.',
    inutilizadas: [],
  };
}
function config(cfg) {
  const p = padrao(), f = cfg.fiscal || {};
  const padroes = Object.assign({}, p.padroes, f.padroes);
  const mig = regras.migrar(Object.assign({}, f, { padroes }));
  return Object.assign({}, p, f, {
    linhas: mig.linhas, operacoes: mig.operacoes,
    // só Simples Nacional: o regime é sempre o CRT 1, mesmo que um cadastro antigo tenha gravado outro
    emitente: Object.assign({}, p.emitente, f.emitente, { crt: 1, endereco: Object.assign({}, p.emitente.endereco, f.emitente && f.emitente.endereco) }),
    responsavelTecnico: Object.assign({}, p.responsavelTecnico, f.responsavelTecnico),
    padroes: Object.assign({}, p.padroes, f.padroes, { ncm: Object.assign({}, p.padroes.ncm, f.padroes && f.padroes.ncm) }),
    inutilizadas: f.inutilizadas || [],
    api: Object.assign({}, f.api),
    // o modo direto na SEFAZ foi retirado: quem estava nele (ou numa instalação antiga sem modo) escolhe o provedor
    provedor: f.provedor === 'focus' || f.provedor === 'nuvemfiscal' ? f.provedor : '',
  });
}
// instalação existente sem a tabela de impostos: grava a linha e a operação padrão (com os padrões que já usava).
// Devolve true quando mudou (quem chama grava o config.json).
function migrarFiscal(cfg) {
  if (!cfg.fiscal) return false;
  const padroes = Object.assign({}, padrao().padroes, cfg.fiscal.padroes);
  const m = regras.migrar(Object.assign({}, cfg.fiscal, { padroes }));
  if (!m.mudou) return false;
  cfg.fiscal.linhas = m.linhas;
  cfg.fiscal.operacoes = m.operacoes;
  return true;
}
// UF do emitente: a do endereço da empresa (cadastro). Sem UF gravada: '' (a nota não sai até a empresa informar)
function ufEmitente(em) {
  return String((em && em.endereco && em.endereco.uf) || '').trim().toUpperCase();
}
const MODOS = {
  focus: { nome: 'Focus NFe (API)', descricao: 'O provedor guarda o certificado, assina e fala com a SEFAZ (e com a contingência). Plano pago por nota ou mensal.' },
  nuvemfiscal: { nome: 'Nuvem Fiscal (API)', descricao: 'Mesmo papel da Focus, com outra tabela de preço. Credenciais OAuth (Client ID e Client Secret).' },
};
// maior número já usado (nota ou inutilização) na série e no ambiente
function maiorUsado(ctx, serie, ambiente) {
  const f = config(ctx.cfg);
  let m = 0;
  for (const n of Object.values(ctx.db.cols.notasFiscais || {})) if (n.serie === serie && n.ambiente === ambiente && !n.numeroDevolvido) m = Math.max(m, Number(n.numero) || 0);
  for (const x of f.inutilizadas || []) if (x.serie === serie && x.ambiente === ambiente) m = Math.max(m, Number(x.ate) || 0);
  return m;
}
// próximo número: o da configuração, mas nunca um já usado (configuração restaurada ou copiada de outro lugar)
function proximoSeguro(ctx) {
  const f = config(ctx.cfg);
  return Math.max(Number(f.proximoNumero) || 1, maiorUsado(ctx, f.serie, f.ambiente) + 1);
}
// número que o provedor recusou antes da SEFAZ volta a ser o próximo, se ninguém reservou outro depois dele
function devolverNumero(ctx, numero) {
  const fcfg = ctx.cfg.fiscal || {};
  if (Number(fcfg.proximoNumero) !== numero + 1) return false;
  fcfg.proximoNumero = numero;
  ctx.gravarConfig();
  return true;
}
// reserva o número e grava a configuração ANTES de chamar a SEFAZ ou o provedor
function reservarNumero(ctx) {
  const fcfg = ctx.cfg.fiscal || (ctx.cfg.fiscal = {});
  const numero = proximoSeguro(ctx);
  fcfg.proximoNumero = numero + 1;
  ctx.gravarConfig();
  return numero;
}

function cpfValido(c) {
  c = dig(c);
  if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (let t = 9; t < 11; t++) {
    let s = 0;
    for (let i = 0; i < t; i++) s += Number(c[i]) * (t + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[t])) return false;
  }
  return true;
}
// CNPJ numérico ou alfanumérico (regra de 07/2026)
function cnpjValido(fiscal, c) { return regras.cnpjValido(c); }

// o que a tela vê (sem segredos)
function resumo(ctx) {
  const f = config(ctx.cfg);
  const cert = f.certificado && ctx.cfg.certificados && ctx.cfg.certificados[f.certificado];
  const rt = Object.assign({}, f.responsavelTecnico);
  rt.temCsrt = !!rt.csrtCodigo; delete rt.csrtCodigo;
  return {
    disponivel: !!ctx.fiscal, emitente: f.emitente, serie: f.serie, proximoNumero: f.proximoNumero, ambiente: f.ambiente, certificado: f.certificado,
    certificadoInfo: cert ? { nome: cert.nome, validade: cert.validade || '', cnpj: cert.cnpj || '' } : null,
    responsavelTecnico: rt, padroes: padroesTela(f), informacoesComplementares: f.informacoesComplementares, inutilizadas: f.inutilizadas.slice(-20),
    linhas: f.linhas, operacoes: regras.operacoesLista(f.operacoes), conflitos: regras.conflitos(f.linhas), fichas: fichas(f),
    listas: { csosn: regras.CSOSN, pisCofins: regras.PIS_COFINS, destinos: regras.DESTINOS, ufs: regras.UFS, indIe: regras.IND_IE },
    rbt12: f.rbt12 == null ? null : f.rbt12, anexo: f.anexo || 'II', aliquotaManual: f.aliquotaManual == null ? null : f.aliquotaManual,
    precificacao: f.precificacao || null,
    pisCofinsCst2027: f.pisCofinsCst2027 || '', simples2027Liberacao: f.simples2027Liberacao || null,
    simples2027: { inicio: regras.INICIO_REFORMA, focusTemCampos: regras.FOCUS_TEM_CAMPOS_SIMPLES_2027, csts: regras.PISCOFINS_CST_2027 },
    certificados: Object.keys(ctx.cfg.certificados || {}).map((id) => ({ id, nome: ctx.cfg.certificados[id].nome, validade: ctx.cfg.certificados[id].validade || '' })),
    provedor: f.provedor, modos: MODOS, proximoSeguro: proximoSeguro(ctx),
    api: {
      focus: { temHomologacao: !!(f.api.focus && f.api.focus.tokenHomologacao), temProducao: !!(f.api.focus && f.api.focus.tokenProducao), temWebhook: !!(f.api.focus && f.api.focus.webhookSegredo) },
      nuvemfiscal: { clientId: (f.api.nuvemfiscal && f.api.nuvemfiscal.clientId) || '', temSegredo: !!(f.api.nuvemfiscal && f.api.nuvemfiscal.clientSecret) },
    },
  };
}

// F5: o sinal e o "o que falta para emitir" de cada operação (pasta), no dia de hoje em Brasília
function fichas(f) {
  const hoje = sefaz.agoraBrasilia().slice(0, 10), cfgT = { operacoes: f.operacoes, linhas: f.linhas };
  return Object.fromEntries(regras.operacoesLista(f.operacoes).map((o) => [o.id, regras.checklistOperacao(cfgT, o.id, hoje)]));
}
// padrões que a tela mostra: o CFOP e a natureza vêm da operação padrão
function padroesTela(f) {
  const op = regras.operacaoEscolhida(regras.operacoesLista(f.operacoes)) || {};
  return { cfop: op.cfopInterna || f.padroes.cfop, presenca: f.padroes.presenca, naturezaOperacao: op.naturezaOperacao || f.padroes.naturezaOperacao, ncm: f.padroes.ncm };
}
// grava o que veio da tela; devolve a mensagem de erro ou ''
// quem: { por, em } de quem grava (anotado na liberação do Simples de 2027)
function salvar(ctx, m, segredo, quem) {
  const atual = config(ctx.cfg);
  const e = m.emitente || {}, en = e.endereco || {};
  const novo = Object.assign({}, ctx.cfg.fiscal || {});
  if (m.emitente) {
    const cnpj = regras.docNormal(e.cnpj); // numérico ou alfanumérico (07/2026)
    if (cnpj && !cnpjValido(ctx.fiscal, cnpj)) return 'CNPJ do emitente inválido. Confira os números (o CNPJ novo pode ter letras nas 12 primeiras posições).';
    const cep = dig(en.cep);
    if (cep && cep.length !== 8) return 'O CEP do emitente tem 8 números.';
    const cMun = dig(en.codMunicipio);
    const uf = String(en.uf || '').trim().toUpperCase() || ufEmitente(atual.emitente);
    if (!uf) return 'Escolha a UF da empresa.';
    if (!regras.UFS.includes(uf)) return 'UF da empresa inválida (' + uf + ').';
    // só Simples Nacional (CRT 1): sem Lucro Presumido nem Lucro Real (CRT 3) e sem o sublimite excedido (CRT 2)
    if (e.crt != null && e.crt !== '' && Number(e.crt) !== 1) return 'O sistema atende só empresas do Simples Nacional (regime tributário 1). Lucro Presumido e Lucro Real não são aceitos.';
    if (cMun && cMun.length !== 7) return 'O código IBGE da cidade tem 7 números ("Buscar CEP" preenche; ou consulte em ibge.gov.br).';
    if (cMun && cMun.slice(0, 2) !== regras.COD_UF[uf]) return 'O código IBGE ' + cMun + ' não é de uma cidade de ' + uf + ' (lá começa com ' + regras.COD_UF[uf] + ').';
    const t = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    novo.emitente = {
      razaoSocial: t(e.razaoSocial, 60), fantasia: t(e.fantasia, 60), cnpj, ie: /^isento$/i.test(String(e.ie || '').trim()) ? 'ISENTO' : dig(e.ie), crt: 1,
      endereco: { logradouro: t(en.logradouro, 60), numero: t(en.numero, 60) || 'S/N', complemento: t(en.complemento, 60), bairro: t(en.bairro, 60), codMunicipio: cMun, municipio: t(en.municipio, 60), uf, cep, fone: dig(en.fone).slice(0, 14) },
    };
  }
  if (m.serie != null) { const s = Number(m.serie); if (!Number.isInteger(s) || s < 0 || s > 889) return 'A série vai de 0 a 889 (normalmente 1).'; novo.serie = s; }
  if (m.proximoNumero != null) {
    const n = Number(m.proximoNumero);
    if (!Number.isInteger(n) || n < 1 || n > 999999999) return 'O próximo número precisa ser de 1 a 999.999.999.';
    const usados = Object.values(ctx.db.cols.notasFiscais || {}).filter((x) => x.serie === (novo.serie != null ? novo.serie : atual.serie) && x.ambiente === (m.ambiente != null ? Number(m.ambiente) : atual.ambiente));
    const maior = usados.reduce((a, x) => Math.max(a, x.numero || 0), 0);
    if (n <= maior) return 'O número ' + n + ' já foi usado nesta série. O próximo precisa ser maior que ' + maior + '.';
    novo.proximoNumero = n;
  }
  if (m.ambiente != null) { if (![1, 2].includes(Number(m.ambiente))) return 'Ambiente inválido.'; novo.ambiente = Number(m.ambiente); }
  if (m.certificado != null) {
    if (m.certificado && !(ctx.cfg.certificados && ctx.cfg.certificados[m.certificado])) return 'Certificado não encontrado. Cadastre-o em Certificado digital.';
    novo.certificado = String(m.certificado || '');
  }
  if (m.responsavelTecnico) {
    const r = m.responsavelTecnico, cnpj = regras.docNormal(r.cnpj);
    if (cnpj && !cnpjValido(ctx.fiscal, cnpj)) return 'CNPJ do responsável técnico inválido.';
    const ant = (ctx.cfg.fiscal && ctx.cfg.fiscal.responsavelTecnico) || {};
    novo.responsavelTecnico = { cnpj, contato: String(r.contato || '').trim().slice(0, 60), email: String(r.email || '').trim().slice(0, 60), fone: dig(r.fone).slice(0, 14),
      csrtId: dig(r.csrtId).slice(0, 2), csrtCodigo: r.csrtCodigo ? segredo.proteger(String(r.csrtCodigo).trim(), 'fiscal/responsavelTecnico/csrtCodigo') : (ant.csrtCodigo || '') };
  }
  // tabela de impostos e operações: começa da atual (ou da migrada) e recebe o que veio
  let ops = regras.operacoesLista(atual.operacoes), linhas = atual.linhas;
  if (m.operacoes != null) {
    if (!Array.isArray(m.operacoes)) return 'Lista de operações inválida.';
    if (!m.operacoes.every((o) => o && typeof o === 'object' && !Array.isArray(o))) return 'Lista de operações inválida: cada operação precisa ter nome, natureza e os três CFOP.';
    ops = m.operacoes.map(regras.normalizarOperacao);
    const e = regras.errosOperacoes(ops);
    if (e.length) return e[0];
  }
  if (m.padroes) {
    const p = m.padroes, ncm = p.ncm || {};
    // CFOP e natureza "padrão" (telas antigas) mudam a operação padrão; CSOSN e PIS/COFINS agora ficam na tabela de impostos
    if (p.cfop != null && !/^5\d{3}$/.test(String(p.cfop))) return 'O CFOP de venda dentro do estado começa com 5 (padrão 5101).';
    for (const k of ['cozinha', 'dormitorio', 'outros', 'estofado']) if (ncm[k] != null && dig(ncm[k]).length !== 8) return 'O NCM tem 8 números (ex.: 9403.40.00).';
    const pad = ops.find((o) => o.padrao);
    if (pad && (p.cfop != null || p.naturezaOperacao)) {
      ops = ops.map((o) => (o === pad ? Object.assign({}, o, p.cfop != null ? { cfopInterna: String(p.cfop) } : {}, p.naturezaOperacao ? { naturezaOperacao: String(p.naturezaOperacao).replace(/\s+/g, ' ').trim().slice(0, 60) } : {}) : o));
    }
    novo.padroes = Object.assign({}, atual.padroes, {
      cfop: p.cfop != null ? String(p.cfop) : atual.padroes.cfop,
      presenca: [0, 1, 2, 3, 4, 5, 9].includes(Number(p.presenca)) ? Number(p.presenca) : atual.padroes.presenca,
      naturezaOperacao: String(p.naturezaOperacao || atual.padroes.naturezaOperacao).trim().slice(0, 60),
      ncm: { cozinha: dig(ncm.cozinha) || atual.padroes.ncm.cozinha, dormitorio: dig(ncm.dormitorio) || atual.padroes.ncm.dormitorio, outros: dig(ncm.outros) || atual.padroes.ncm.outros,
        estofado: dig(ncm.estofado) || atual.padroes.ncm.estofado },
    });
  }
  if (m.linhas != null) {
    if (!Array.isArray(m.linhas)) return 'Tabela de impostos inválida.';
    if (m.linhas.length > 200) return 'A tabela de impostos aceita no máximo 200 linhas.';
    if (!m.linhas.every((l) => l && typeof l === 'object' && !Array.isArray(l))) return 'Tabela de impostos inválida: cada regra precisa ter nome, vigência e CSOSN.';
    linhas = m.linhas.map((l, i) => regras.normalizarLinha(Object.assign({}, l, { id: l.id || 'l' + Date.now().toString(36) + i })));
  }
  if (m.linhas != null || m.operacoes != null || m.padroes) {
    // F5: a tabela inteira passa por validarTabela (operações, linhas, vigências que se cruzam, observação até 500 letras e
    // "regra nova só dentro de uma operação"); a conferência é contra o que está GRAVADO (ctx.cfg.fiscal), não o migrado
    const e = regras.validarTabela({ operacoes: ops, linhas }, ctx.cfg.fiscal || null);
    if (e.length) return e[0];
    novo.linhas = linhas;
    novo.operacoes = Object.fromEntries(ops.map((o) => [o.id, o]));
  }
  // Simples de 2027: CST geral do PIS/COFINS (padrão das operações sem código próprio) e a liberação de produção do administrador
  if (m.pisCofinsCst2027 !== undefined) {
    const v = m.pisCofinsCst2027 == null ? '' : dig(m.pisCofinsCst2027) ? dig(m.pisCofinsCst2027).padStart(2, '0') : '';
    if (v && !regras.PISCOFINS_CST_2027.includes(v)) return 'CST do PIS/COFINS em 2027 não aceito (use ' + regras.PISCOFINS_CST_2027.join(', ') + ', ou deixe em branco).';
    novo.pisCofinsCst2027 = v;
  }
  if (m.simples2027Liberacao !== undefined) {
    const x = m.simples2027Liberacao;
    if (x == null || x === '' || (x && x.liberar === false)) delete novo.simples2027Liberacao;
    else {
      const e = regras.errosSimples2027Liberacao(x);
      if (e.length) return e[0];
      novo.simples2027Liberacao = regras.prepararSimples2027Liberacao(atual.simples2027Liberacao, x, quem || { por: '?', em: new Date().toISOString() });
    }
  }
  if (m.informacoesComplementares != null) novo.informacoesComplementares = String(m.informacoesComplementares).trim().slice(0, 2000);
  if (m.provedor != null) {
    if (String(m.provedor) === 'sefaz') return 'A emissão direta na SEFAZ foi retirada. Escolha a Focus NFe ou a Nuvem Fiscal.';
    if (!['', 'focus', 'nuvemfiscal'].includes(String(m.provedor))) return 'Modo de emissão inválido.';
    const emEnvio = Object.values(ctx.db.cols.notasFiscais || {}).find((n) => n.status === 'enviando' && n.provedor && n.provedor !== String(m.provedor));
    if (emEnvio && String(m.provedor) !== atual.provedor) return 'A NF-e nº ' + emEnvio.numero + ' ainda está em envio pelo modo atual. Consulte até ela terminar antes de trocar o modo de emissão.';
    novo.provedor = String(m.provedor);
  }
  if (m.api) {
    // senha em branco = mantém a guardada
    const ant = Object.assign({}, (ctx.cfg.fiscal && ctx.cfg.fiscal.api) || {});
    const fo = Object.assign({}, ant.focus), nf = Object.assign({}, ant.nuvemfiscal);
    const a = m.api, limpa = (v) => String(v || '').trim();
    if (a.focus) {
      for (const k of ['tokenHomologacao', 'tokenProducao']) {
        const v = limpa(a.focus[k]);
        if (v && !/^[A-Za-z0-9_-]{10,200}$/.test(v)) return 'O token da Focus NFe tem só letras e números (copie do painel da Focus).';
        if (v) fo[k] = segredo.proteger(v, 'fiscal/api/focus/' + k);
      }
      // segredo do aviso (webhook): o mesmo valor é cadastrado no gatilho da Focus; '-' apaga
      const w = limpa(a.focus.webhookSegredo);
      if (w === '-') delete fo.webhookSegredo;
      else if (w) {
        if (!/^[A-Za-z0-9_-]{32,200}$/.test(w)) return 'O segredo do aviso da Focus precisa de pelo menos 32 letras e números (use "Gerar segredo").';
        fo.webhookSegredo = segredo.proteger(w, 'fiscal/api/focus/webhookSegredo');
      }
    }
    if (a.nuvemfiscal) {
      if (a.nuvemfiscal.clientId != null) nf.clientId = limpa(a.nuvemfiscal.clientId).slice(0, 200);
      const sec = limpa(a.nuvemfiscal.clientSecret);
      if (sec) nf.clientSecret = segredo.proteger(sec.slice(0, 400), 'fiscal/api/nuvemfiscal/clientSecret');
    }
    novo.api = { focus: fo, nuvemfiscal: nf };
  }
  if (m.rbt12 !== undefined) { const v = m.rbt12 === null || m.rbt12 === '' ? null : Number(m.rbt12); if (v != null && !(v >= 0)) return 'Receita dos últimos 12 meses inválida.'; novo.rbt12 = v; }
  if (m.anexo != null) { if (!['I', 'II', 'III'].includes(m.anexo)) return 'Anexo inválido.'; novo.anexo = m.anexo; }
  if (m.aliquotaManual !== undefined) { const v = m.aliquotaManual === null || m.aliquotaManual === '' ? null : Number(m.aliquotaManual); if (v != null && !(v >= 0 && v < 1)) return 'Alíquota inválida (use fração, ex.: 0.10 para 10%).'; novo.aliquotaManual = v; }
  if (m.precificacao) {
    const q = m.precificacao, frac = (v, d) => { const n = Number(v); return v === '' || v == null || !isFinite(n) ? d : n; };
    const ant = (ctx.cfg.fiscal && ctx.cfg.fiscal.precificacao) || {};
    const pr = { margem: frac(q.margem, ant.margem != null ? ant.margem : 0.2), comissao: frac(q.comissao, ant.comissao || 0), frete: frac(q.frete, ant.frete || 0), rt: frac(q.rt, ant.rt || 0) };
    // despesas fixas: null = calcula das contas "Despesa fixa" ÷ faturamento médio; número = a porcentagem informada
    pr.fixos = q.fixos === undefined ? (ant.fixos != null ? ant.fixos : null) : q.fixos === null || q.fixos === '' ? null : Number(q.fixos);
    // valor da hora de produção e montagem (reais), padrão dos projetos novos
    pr.valorHora = q.valorHora === undefined ? (ant.valorHora != null ? ant.valorHora : null) : q.valorHora === null || q.valorHora === '' ? null : Number(q.valorHora);
    if ([pr.margem, pr.comissao, pr.frete, pr.rt].some((v) => !(v >= 0))) return 'Margem, comissão, RT e frete não podem ser negativos.';
    if (pr.margem + pr.comissao + pr.frete > 0.9 - 1e-9) return 'Margem, comissão e frete juntos precisam ficar abaixo de 90%.';
    if (pr.rt > 0.5) return 'A RT do arquiteto vai até 50%.';
    if (pr.fixos != null && !(pr.fixos >= 0 && pr.fixos <= 0.6)) return 'As despesas fixas vão de 0% a 60% do faturamento.';
    if (pr.valorHora != null && !(pr.valorHora >= 0 && pr.valorHora <= 10000)) return 'Valor da hora inválido (de R$ 0 a R$ 10.000).';
    novo.precificacao = pr;
  }
  ctx.cfg.fiscal = novo;
  ctx.gravarConfig();
  return '';
}

// ---------- dados da nota ----------
// seg: segmento do projeto (segmento.js). Projeto de estofaria usa o NCM de estofado em todos os itens
function tipoMovel(nome, seg) {
  if (seg === 'estofaria') return 'estofado';
  const n = semAcento(nome);
  if (/cozinha/.test(n)) return 'cozinha';
  if (/dormit|quarto|closet|guarda.?roupa|cama|cabeceira/.test(n)) return 'dormitorio';
  return 'outros';
}
// "Rua X, 123" → logradouro "Rua X", número "123"
function separarNumero(end) {
  const s = String(end || '').trim();
  const m = /^(.*?)[,\s]+(?:n[ºo°.]?\s*)?(\d+[A-Za-z]?|s\/?n)$/i.exec(s);
  return m ? { logradouro: m[1].trim(), numero: m[2].toUpperCase().replace('SN', 'S/N') } : { logradouro: s, numero: 'S/N' };
}
const tPagDe = (x) => (x && x.cobranca && x.cobranca.id ? '15' : /pix/i.test(String(x && x.tipo || '')) ? '17' : '01');
const MEIOS = { '01': 'Dinheiro', '03': 'Cartão de crédito', '04': 'Cartão de débito', '15': 'Boleto', '17': 'PIX', '99': 'Outros', '90': 'Sem pagamento' };

/*
 * Rascunho: tudo o que vai na nota, já com os padrões, e a lista de problemas que impedem a emissão.
 * ajustes (da tela): { item: {descricao, ncm, cfop, valor}, destinatario: {codMunicipio, logradouro, numero, bairro}, meioPagamento, informacoesComplementares }
 */
// a mensagem sem o "Corrija em…/na aba…" do fim, para não repetir no rascunho o mesmo erro vindo da tabela e da ficha
const semCorrija = (x) => String(x).replace(/ Corrija (em Configurações[^]*|na aba ICMS|os dados da pasta)\.$/, '');
function rascunho(ctx, projetoId, ajustes) {
  ajustes = ajustes || {};
  const f = config(ctx.cfg);
  const p = ctx.db.cols.projetos[projetoId];
  if (!p) throw erro('nao_encontrado', 'Projeto não encontrado.', 404);
  const c = ctx.db.cols.clientes[p.clienteId] || {};
  const problemas = [], avisos = [];
  // emitente
  const em = f.emitente;
  const ufE = ufEmitente(em), cMunE = dig(em.endereco.codMunicipio);
  if (!em.razaoSocial || !em.cnpj || !em.ie || !em.endereco.logradouro || !em.endereco.bairro || !em.endereco.municipio || dig(em.endereco.cep).length !== 8) problemas.push('Complete os dados da empresa em Configurações (razão social, CNPJ, inscrição estadual e endereço com cidade e CEP).');
  if (!ufE) problemas.push('Informe a UF da empresa em Configurações → Empresa.');
  else if (!regras.UFS.includes(ufE)) problemas.push('UF da empresa inválida (' + ufE + '). Confira os dados da empresa em Configurações.');
  else if (cMunE.length !== 7 || cMunE.slice(0, 2) !== regras.COD_UF[ufE]) problemas.push('Informe o código IBGE da cidade da empresa (' + (em.endereco.municipio || 'cidade') + '/' + ufE + '), 7 números começando com ' + regras.COD_UF[ufE] + '. Confira os dados da empresa em Configurações.');
  // a nota sai pelo provedor (ele guarda o certificado A1, assina e fala com a SEFAZ da UF da empresa)
  if (!f.provedor) problemas.push('Escolha o provedor da nota (Focus NFe ou Nuvem Fiscal) em Configurações → Nota fiscal eletrônica.');
  else { const falta = api.faltaCredencial(ctx, f.provedor, f.ambiente); if (falta) problemas.push(falta); }
  // destinatário: documento (CPF ou CNPJ, inclusive alfanumérico), IE e indicador, consumidor final ou não
  const pj = c.tipoPessoa === 'PJ';
  const doc = pj ? regras.docNormal(c.cpfCnpj) : dig(c.cpfCnpj);
  for (const e of regras.errosCliente(c)) problemas.push(e);
  const indIe = regras.indIeDe(c), ie = regras.ieDe(c), indFinal = regras.indFinalDe(c, indIe);
  const ad = ajustes.destinatario || {};
  const sep = separarNumero(c.endereco);
  const uf = String(c.uf || '').trim().toUpperCase();
  const cMun = dig(ad.codMunicipio) || dig(c.codIbge) || ((uf || ufE) === 'PR' ? MUNICIPIOS_PR[semAcento(c.cidade)] : '') || '';
  const destEnd = {
    logradouro: String(ad.logradouro || sep.logradouro || '').trim().slice(0, 60), numero: String(ad.numero || sep.numero).trim().slice(0, 60), complemento: String(c.complemento || '').trim().slice(0, 60) || undefined,
    bairro: String(ad.bairro || c.bairro || '').trim().slice(0, 60), codMunicipio: cMun, municipio: String(c.cidade || '').trim().slice(0, 60), uf, cep: dig(c.cep),
    fone: dig(c.telefone).length >= 10 ? dig(c.telefone).slice(-11) : undefined,
  };
  if (!destEnd.logradouro || !destEnd.bairro || !destEnd.municipio || destEnd.cep.length !== 8 || !uf) problemas.push('Complete o endereço do cliente (rua e número, bairro, cidade, UF e CEP) em Clientes → editar.');
  if (uf && !regras.UFS.includes(uf)) problemas.push('UF do cliente inválida (' + uf + '). Confira em Clientes → editar.');
  if (uf && destEnd.municipio && cMun.length !== 7) problemas.push('Informe o código IBGE da cidade do cliente (' + destEnd.municipio + '/' + uf + '), 7 números. Em Clientes → editar, "Buscar CEP" preenche sozinho; ou consulte em ibge.gov.br.');
  else if (uf && regras.COD_UF[uf] && cMun.length === 7 && cMun.slice(0, 2) !== regras.COD_UF[uf]) problemas.push('O código IBGE ' + cMun + ' não é de uma cidade de ' + uf + ' (lá começa com ' + regras.COD_UF[uf] + '). Confira em Clientes → editar.');
  // operação fiscal e CFOP pelo destino
  const hoje = sefaz.agoraBrasilia().slice(0, 10);
  const ops = regras.operacoesLista(f.operacoes);
  const errOps = regras.errosOperacoes(ops);
  if (errOps.length) problemas.push(errOps[0] + ' Corrija em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.');
  const op = regras.operacaoEscolhida(ops, ajustes.operacaoId);
  if (!op) problemas.push(ajustes.operacaoId ? 'A operação fiscal escolhida não existe mais. Escolha outra na nota.' : 'Marque uma operação fiscal como padrão em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.');
  // F5: a ficha da operação (sinal e o que falta); vermelho bloqueia com as faltas
  const ficha = op ? regras.checklistOperacao({ operacoes: f.operacoes, linhas: f.linhas }, op.id, hoje) : null;
  const auto = op && uf ? regras.escolherCfop(op, { ufEmitente: ufE, ufDestino: uf, indIe }) : { cfop: '', idDest: uf && uf !== ufE ? 2 : 1, motivo: '' };
  const ai = ajustes.item || {};
  const manual = dig(ai.cfop);
  const cfop = { cfop: manual || auto.cfop, automatico: auto.cfop, idDest: auto.idDest, manual: !!manual && manual !== auto.cfop,
    motivo: manual && manual !== auto.cfop ? 'CFOP ' + manual + ' digitado na nota. O automático seria ' + auto.cfop + ': ' + auto.motivo : auto.motivo };
  // o CFOP (automático ou digitado) precisa ser de venda da lista e combinar com o destino e com o cliente (contribuinte ou não)
  if (cfop.cfop) { const e = regras.erroCfop(cfop.cfop, cfop.idDest, indIe); if (e) problemas.push(e); }
  // regra de impostos vigente na data (a mais específica para operação, UF e tipo de cliente)
  const destino = indFinal === 1 ? 'consumidor' : 'contribuinte';
  const errTab = regras.errosTabela(f.linhas, ops.map((o) => o.id));
  if (errTab.length) problemas.push(errTab[0] + ' Corrija em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.');
  const q = { operacaoId: op ? op.id : '', uf, destino, data: hoje };
  const linha = regras.linhaVigente(f.linhas, q);
  if (ficha && ficha.sinal === 'vermelho') {
    // sem linha para a venda a mensagem de baixo já explica; a falta genérica "Falta a regra de ICMS" não se repete
    // a mesma mensagem já veio da tabela ou das operações (com outro "Corrija…" no fim): fica uma só, a mais específica
    // (o caminho da seção e, se a ficha disser, a aba ICMS)
    for (const x of ficha.faltas) {
      if (!linha && /^Falta a regra de ICMS/.test(x)) continue;
      const i = problemas.findIndex((p) => semCorrija(p) === semCorrija(x));
      if (i < 0) problemas.push(x);
      else if (/ Corrija na aba ICMS\.$/.test(x)) problemas[i] = semCorrija(x) + ' Corrija em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos, aba ICMS.';
    }
  }
  if (!linha) {
    problemas.push(regras.linhaForaDaData(f.linhas, q)
      ? 'Há regra de impostos para esta venda, mas nenhuma vale em ' + hoje.split('-').reverse().join('/') + ' (vigência vencida ou ainda não começou). Confira as datas em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.'
      : 'Nenhuma regra de impostos vale para esta venda (' + (uf || 'UF?') + ', ' + regras.DESTINOS[destino].toLowerCase() + '). Cadastre uma regra em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos.');
  }
  // itens: o projeto inteiro em um item (padrão) ou a lista ajustada na nota
  const seg = segmento.doProjeto(p, ((ctx.cfg || {}).empresa || {}).segmentos);
  const tipo = tipoMovel(p.nome, seg);
  const limpaDesc = (v) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  let itensE;
  if (Array.isArray(ajustes.itens) && ajustes.itens.length) {
    itensE = ajustes.itens.slice(0, 990).map((x, i) => {
      const d = limpaDesc(x.descricao), t = tipoMovel(d, seg) !== 'outros' ? tipoMovel(d, seg) : tipo;
      return { codigo: (String(projetoId).slice(0, 55) + (i ? '-' + (i + 1) : '')), descricao: d, ncm: dig(x.ncm) || f.padroes.ncm[t], quantidade: x.quantidade == null || x.quantidade === '' ? 1 : Number(x.quantidade),
        valorUnitario: r2(x.valorUnitario != null && x.valorUnitario !== '' ? x.valorUnitario : x.valor), tipo: t };
    });
  } else {
    const valor = ai.valor != null && ai.valor !== '' ? r2(ai.valor) : r2(p.valor || 0);
    if (!(valor > 0)) problemas.push('Informe o valor do projeto.');
    itensE = [{ codigo: String(projetoId).slice(0, 60), descricao: limpaDesc(ai.descricao || [p.nome, p.material].filter(Boolean).join(' - ')), ncm: dig(ai.ncm) || f.padroes.ncm[tipo], quantidade: 1, valorUnitario: valor, tipo }];
  }
  const numOk = (v) => v == null || v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0);
  if (!numOk(ajustes.desconto)) problemas.push('Desconto inválido: use um valor em reais, zero ou maior.');
  if (!numOk(ajustes.frete)) problemas.push('Frete inválido: use um valor em reais, zero ou maior.');
  const descontoC = numOk(ajustes.desconto) ? regras.centavos(ajustes.desconto || 0) : 0, freteC = numOk(ajustes.frete) ? regras.centavos(ajustes.frete || 0) : 0;
  const calc = regras.calcularNota({ itens: itensE, descontoC, freteC, linha, indFinal });
  for (const e of calc.erros) if (!problemas.includes(e)) problemas.push(e);
  for (const it of calc.itens) it.cfop = cfop.cfop;
  // Simples de 2027 (SGPC): o CST do PIS/COFINS sai do campo de 2027 (da operação ou geral), e a produção fica travada até o provedor ter os campos novos
  const s27 = regras.simples2027Nota(f, op ? op.id : null, hoje, f.ambiente);
  if (s27.aplica && s27.cst) for (const it of calc.itens) { it.pis = { cst: s27.cst }; it.cofins = { cst: s27.cst }; }
  for (const e of s27.problemas) problemas.push(e);
  for (const a of s27.avisos) avisos.push(a);
  const vNF = regras.reais(calc.totais.vNFC);
  // parcelas (viram cobr/dup)
  const lista = (p.parcelas || []).filter((x) => x && Number(x.valor) > 0);
  let parcelas = lista.map((x, i) => ({ numero: i + 1, vencimento: !x.vence || x.vence < hoje ? hoje : x.vence, valor: r2(x.valor), tipo: x.tipo || 'Parcela', paga: !!x.pagoEm }));
  const somaParc = r2(parcelas.reduce((s, x) => s + x.valor, 0));
  if (parcelas.length && somaParc !== vNF) {
    avisos.push('As parcelas somam ' + somaParc.toFixed(2).replace('.', ',') + ' e o valor da nota é ' + vNF.toFixed(2).replace('.', ',') + '. A nota sai à vista, sem as parcelas. Para levar as parcelas, ajuste em Pagamentos ou o valor da nota.');
    parcelas = [];
  }
  if (lista.some((x) => !x.vence || x.vence < hoje)) avisos.push('Parcelas já vencidas ou pagas entram na nota com vencimento na data de hoje.');
  const meio = MEIOS[ajustes.meioPagamento] ? ajustes.meioPagamento : (lista.length ? tPagDe(lista.find((x) => !x.pagoEm) || lista[0]) : '01');
  if (f.ambiente === 2) avisos.push('Ambiente de homologação (teste): a nota não tem valor fiscal. Mude para produção em Configurações quando o contador liberar.');
  if (cfop.idDest === 2) avisos.push('Venda para outro estado: confirme com o contador o CFOP ' + cfop.cfop + ' e a inscrição estadual do cliente antes de emitir em produção.');
  if (linha) for (const a of regras.avisosLinha(linha)) avisos.push(a + ' (Configurações → Nota fiscal eletrônica → Operações fiscais e impostos)');
  // informações complementares: os textos obrigatórios (crédito do 101 e o do Simples) vão PRIMEIRO; o texto livre do escritório
  // fica com o que sobra até o limite do leiaute (5000). Não cabe: bloqueia aqui, antes de reservar número; nada é cortado.
  const info = String(ajustes.informacoesComplementares != null ? ajustes.informacoesComplementares : f.informacoesComplementares || '').replace(/\s+/g, ' ').trim();
  const textoCredito = linha && linha.csosn === '101' && calc.totais.creditoC > 0 ? regras.textoCredito(calc.totais.creditoC, linha.creditoAliq) : '';
  const inf = regras.montarInfCpl({ livre: info, textoCredito, simples: doSimples(em) });
  if (inf.falta) problemas.push('As informações complementares não cabem na nota junto com o texto obrigatório (' + (textoCredito ? 'crédito do CSOSN 101 e Simples Nacional' : 'Simples Nacional') + '; o limite é de ' + regras.MAX_INFCPL + ' caracteres). Encurte as informações complementares em ' + inf.falta + ' caracteres.');
  // DAS estimado do mês (financeiro.das): só para a explicação e para gravar com a nota
  let das = null;
  try { das = require('./financeiro').das(ctx, hoje.slice(0, 7)); } catch (e) { das = null; }
  const aliqInter = cfop.idDest === 2 && uf ? regras.aliquotaInterestadual(ufE, uf, 0) : null;
  const explicacao = regras.explicar(calc, { linha, cfop, idDest: cfop.idDest, ufEmitente: ufE, ufDestino: uf, aliquotaInterestadual: aliqInter, das });
  const ja = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.projetoId === projetoId);
  const aberta = ja.find((n) => n.status === 'autorizada' || n.status === 'enviando');
  const i0 = calc.itens[0] || {};
  const res = {
    projetoId, clienteId: p.clienteId, ambiente: f.ambiente, serie: f.serie, proximoNumero: proximoSeguro(ctx), naturezaOperacao: op ? op.naturezaOperacao : f.padroes.naturezaOperacao, provedor: f.provedor,
    emitente: { razaoSocial: em.razaoSocial, cnpj: em.cnpj, ie: em.ie, municipio: em.endereco.municipio, uf: ufE },
    destinatario: { nome: c.nome || '', tipo: pj ? 'PJ' : 'PF', documento: doc, email: c.email || '', endereco: destEnd, indIe, ie: indIe === 1 ? ie : '', indFinal, consumidorFinal: indFinal === 1 },
    // item: o primeiro (telas e testes antigos); itens: todos, com desconto, frete e impostos em centavos
    item: { codigo: i0.codigo, descricao: i0.descricao, ncm: i0.ncm, cfop: cfop.cfop, csosn: linha ? linha.csosn : '', unidade: 'UN', quantidade: i0.quantidade, valor: i0.valorUnitario, tipo: i0.tipo },
    itens: calc.itens, totais: { produtos: regras.reais(calc.totais.vProdC), desconto: regras.reais(calc.totais.descontoC), frete: regras.reais(calc.totais.freteC), valorNota: vNF, creditoIcms: regras.reais(calc.totais.creditoC) },
    totaisC: calc.totais, desconto: regras.reais(calc.totais.descontoC), frete: regras.reais(calc.totais.freteC),
    operacao: op ? { id: op.id, nome: op.nome, observacao: op.observacao || '', sinal: ficha.sinal, faltas: ficha.faltas, avisos: ficha.avisos } : null, operacoes: ops.map((o) => ({ id: o.id, nome: o.nome, padrao: o.padrao })), cfop,
    linha: linha ? { id: linha.id, nome: linha.nome, csosn: linha.csosn, creditoAliq: linha.creditoAliq, pisCofinsCst: s27.aplica ? s27.cst : regras.pisCofinsDe(linha), inicio: linha.inicio, fim: linha.fim } : null,
    idDest: cfop.idDest, indFinal, aliquotaInterestadual: aliqInter, das: das && das.aliquota != null ? { mes: das.mes, aliquota: das.aliquota } : null,
    parcelas, meioPagamento: meio, meios: MEIOS, informacoesComplementares: info, textoCredito, explicacao,
    // o que vai na nota: obrigatório + texto livre; limiteLivre = quanto o texto livre pode ter
    textoObrigatorio: inf.obrigatorio, informacoesNota: inf.texto, limiteLivre: inf.sobra,
    problemas, avisos, notaAberta: aberta ? { id: aberta.id, status: aberta.status, numero: aberta.numero } : null,
    pisCofinsCst: s27.aplica ? s27.cst : linha ? regras.pisCofinsDe(linha) : '', presenca: f.padroes.presenca,
    simples2027: s27.aplica ? { cst: s27.cst, origem: s27.origem, liberacao: s27.liberacao } : null,
  };
  // Nuvem Fiscal: o corpo é o XML do Klistocch, montado DEPOIS de reservar o número. Monta-se aqui um de ensaio (mesmo
  // cálculo, número de ensaio) para que qualquer recusa do gerador apareça como problema do rascunho, nunca com um número já gasto.
  if (!problemas.length && f.provedor === 'nuvemfiscal' && ctx.fiscal && typeof ctx.fiscal.gerarXmlNfe === 'function') {
    const n = res.proximoNumero || 1;
    try { ctx.fiscal.gerarXmlNfe(dadosNfe(ctx, res, n, n === 12345678 ? '87654321' : '12345678', sefaz.agoraBrasilia())); } catch (e) {
      problemas.push('A nota não passou na conferência do leiaute da NF-e: ' + String(e && e.message || e) + '. Corrija antes de emitir (nenhum número foi usado).');
    }
  }
  return res;
}
// só Simples Nacional: toda nota leva o texto do Simples nas informações complementares
const doSimples = () => true;

function dadosNfe(ctx, r, numero, codigoNumerico, emissao) {
  const f = config(ctx.cfg), em = f.emitente;
  const d = r.destinatario;
  // PIS/COFINS no Simples: só o CST; 49/99 com o grupo de base, alíquota e valor zerados; 07/08 sem grupo de valores
  const pcDe = (cst) => (cst === '49' || cst === '99' ? { cst, base: 0, aliquota: 0, valor: 0 } : { cst });
  // ICMS do Simples: 101 com o crédito (alíquota em fração para o pacote fiscal); 102/103/300/400 só o código
  const icmsDe = (ic) => (ic.csosn === '101' ? { csosn: '101', origem: 0, aliquotaCredito: Number(ic.creditoAliq) / 100, valorCredito: regras.reais(ic.creditoC) } : { csosn: ic.csosn, origem: 0 });
  const rt = f.responsavelTecnico;
  // obrigatórios primeiro (crédito do 101 e Simples) e o texto livre depois; passou do leiaute, não monta (o rascunho já bloqueia)
  const inf = regras.montarInfCpl({ livre: r.informacoesComplementares, textoCredito: r.textoCredito, simples: doSimples(em) });
  if (inf.falta) throw erro('dados', 'Encurte as informações complementares em ' + inf.falta + ' caracteres (o texto obrigatório não pode ficar de fora).', 422);
  const info = inf.texto;
  const dados = {
    modelo: 55, ambiente: r.ambiente, cUF: regras.COD_UF[ufEmitente(em)], serie: r.serie, numero, codigoNumerico, emissao,
    naturezaOperacao: r.naturezaOperacao, tipoOperacao: 1, destinoOperacao: r.idDest || 1, consumidorFinal: r.indFinal === 0 ? 0 : 1, presenca: r.presenca,
    codMunicipioFatoGerador: em.endereco.codMunicipio, versaoAplicativo: VERSAO,
    emitente: { cnpj: em.cnpj, razaoSocial: em.razaoSocial, fantasia: em.fantasia || undefined, ie: em.ie, crt: 1,
      endereco: { logradouro: em.endereco.logradouro, numero: em.endereco.numero || 'S/N', complemento: em.endereco.complemento || undefined, bairro: em.endereco.bairro, codMunicipio: em.endereco.codMunicipio, municipio: em.endereco.municipio, uf: ufEmitente(em), cep: em.endereco.cep, fone: em.endereco.fone || undefined } },
    destinatario: Object.assign(d.tipo === 'PJ' ? { cnpj: d.documento } : { cpf: d.documento }, { razaoSocial: d.nome.slice(0, 60), endereco: d.endereco, indIe: d.indIe || 9, ie: d.indIe === 1 ? d.ie : undefined, email: d.email && /@/.test(d.email) ? d.email.slice(0, 60) : undefined }),
    itens: r.itens.map((it) => {
      const o = { codigo: it.codigo, descricao: it.descricao, ncm: it.ncm, cfop: it.cfop, unidade: 'UN', quantidade: it.quantidade, valorUnitario: it.valorUnitario, icms: icmsDe(it.icms), pis: pcDe(it.pis.cst), cofins: pcDe(it.cofins.cst) };
      if (it.descontoC) o.desconto = regras.reais(it.descontoC);
      if (it.freteC) o.frete = regras.reais(it.freteC);
      return o;
    }),
    parcelas: r.parcelas.map((x) => ({ numero: x.numero, vencimento: x.vencimento, valor: x.valor })),
    // frete cobrado na nota: contratado pela marcenaria (modFrete 0); sem frete, "sem transporte" (9) como antes
    meioPagamento: r.meioPagamento, modalidadeFrete: r.totaisC && r.totaisC.freteC > 0 ? 0 : 9, informacoesComplementares: info || undefined,
    // IBS/CBS (reforma): o Simples não informa em 2026. Em 2027 o campo ibsCbs de cada item entra aqui (fiscal-regras.js).
  };
  if (rt.cnpj && rt.contato && rt.email && rt.fone) {
    dados.responsavelTecnico = { cnpj: rt.cnpj, contato: rt.contato, email: rt.email, fone: rt.fone };
    if (rt.csrtId && rt.csrtCodigo) dados.responsavelTecnico.csrt = { id: rt.csrtId, codigo: ctx.segredoAberto(rt.csrtCodigo, 'fiscal/responsavelTecnico/csrtCodigo') };
  }
  return dados;
}
// o que fica gravado na nota emitida: itens com os valores e os impostos por item (T7: base do resultado por projeto)
function registroNota(ctx, r) {
  return {
    valor: r.totais.valorNota,
    itens: r.itens.map((it) => ({ descricao: it.descricao, ncm: it.ncm, cfop: it.cfop, csosn: it.icms.csosn, quantidade: it.quantidade, valor: regras.reais(it.vOperC), desconto: regras.reais(it.descontoC), frete: regras.reais(it.freteC) })),
    impostos: regras.impostosGravados({ itens: r.itens, totais: r.totaisC }, r.das ? Object.assign({}, r.das) : (() => { try { return require('./financeiro').das(ctx, sefaz.agoraBrasilia().slice(0, 7)); } catch (e) { return null; } })()),
    operacao: r.operacao ? r.operacao.id : '', idDest: r.idDest, indFinal: r.indFinal,
    // nota do Simples de 2027 em produção por liberação do administrador: fica guardada com a nota (quem, quando e por quê)
    ...(r.simples2027 && r.simples2027.liberacao ? { simples2027Liberacao: r.simples2027.liberacao } : {}),
  };
}

// ---------- arquivos ----------
const pastaNfe = (ctx) => { const d = path.join(ctx.dados, 'arquivos', 'nfe'); fs.mkdirSync(d, { recursive: true }); return d; };
const arq = (ctx, nome) => path.join(pastaNfe(ctx), nome);
function gravar(ctx, nome, xml) { const a = arq(ctx, nome); fs.writeFileSync(a + '.tmp', xml); fs.renameSync(a + '.tmp', a); return nome; }
function ler(ctx, nome) { try { return fs.readFileSync(arq(ctx, nome), 'utf8'); } catch (e) { return ''; } }

// ---------- SEFAZ ----------
async function status(ctx) {
  const f = config(ctx.cfg);
  if (!f.provedor) throw erro('sem_provedor', 'Escolha o provedor da nota (Focus NFe ou Nuvem Fiscal) em Configurações → Nota fiscal eletrônica.', 409);
  const t = await api.testar(ctx, f.ambiente);
  return { cStat: t.ok ? '107' : '', xMotivo: t.mensagem, emOperacao: !!t.ok, ambiente: f.ambiente, provedor: f.provedor };
}

// confere a regra do Simples de 2027 na data do envio. esperado (o simples2027 do rascunho), quando vem, tem de bater:
// senão o rascunho foi montado antes da virada do ano e os impostos dos itens não valem para a data da nota
function conferirSimples2027(ctx, operacaoId, ambiente, data, esperado) {
  const s = regras.simples2027Nota(config(ctx.cfg), operacaoId || null, data, ambiente);
  if (s.problemas.length) return s.problemas[0];
  if (esperado !== undefined && (s.aplica !== !!esperado || (s.aplica && esperado && s.cst !== esperado.cst))) return 'A data da nota passou para outro ano enquanto ela era preparada. Abra a nota de novo para conferir os impostos e emita outra vez.';
  return '';
}
const ajudaApi = { conferirSimples2027, rascunho: (c, p, a) => rascunho(c, p, a), dadosNfe: (...x) => dadosNfe(...x), registro: (c, r) => registroNota(c, r), reservarNumero: (c) => reservarNumero(c), devolverNumero: (c, n) => devolverNumero(c, n), agora: () => sefaz.agoraBrasilia(), dica };
// um projeto por vez: dois cliques em "Enviar de novo" (ou duas abas) não mandam a mesma nota duas vezes
const emitindo = new Set();
async function emitir(ctx, projetoId, ajustes) {
  if (emitindo.has(projetoId)) throw erro('em_andamento', 'A nota deste projeto já está sendo enviada. Aguarde a resposta.', 409);
  emitindo.add(projetoId);
  try {
    const modo = config(ctx.cfg).provedor;
    const pendente = Object.values(ctx.db.cols.notasFiscais || {}).find((n) => n.projetoId === projetoId && n.status === 'enviando' && !n.provedor);
    if (pendente) throw erro('modo_antigo', semModoAntigo(pendente), 409);
    if (!modo) { const r = rascunho(ctx, projetoId, ajustes); throw erro('dados', r.problemas[0], 422); } // sem provedor, o rascunho sempre tem problema
    return await api.emitir(ctx, projetoId, ajustes, ajudaApi);
  } finally { emitindo.delete(projetoId); }
}
// nota enviada pelo modo antigo (direto na SEFAZ) que ficou sem resposta: não há mais como consultá-la daqui
const semModoAntigo = (n) => 'A NF-e nº ' + n.numero + ' foi enviada direto na SEFAZ (modo retirado) e ficou sem resposta. Consulte a chave ' + n.id + ' no portal da NF-e: se estiver autorizada, baixe o XML dela e use "Importar XML autorizado" no projeto (com a Focus NFe); se não constar, inutilize o número ' + n.numero + ' em Configurações → Nota fiscal eletrônica e emita de novo.';
// nota do modo antigo que ficou em envio: não conta como número usado nem como nota aberta do projeto
const antigaEmEnvio = (n) => n.status === 'enviando' && !n.provedor;
async function consultarNota(ctx, chave) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota) throw erro('nao_encontrado', 'Nota não encontrada.', 404);
  if (!nota.provedor) {
    if (nota.status === 'enviando') throw erro('modo_antigo', semModoAntigo(nota), 409);
    return Object.assign({}, nota);
  }
  return api.consultar(ctx, nota, dica);
}

// nota autorizada pelo modo antigo (direto na SEFAZ): para cancelar ou corrigir, vai para a Focus pela importação do XML
// autorizado guardado aqui (mesmo número, mesma chave; a referência na Focus é a própria chave)
async function levarParaProvedor(ctx, nota) {
  if (nota.provedor) return nota;
  const f = config(ctx.cfg);
  if (f.provedor !== 'focus') throw erro('modo_antigo', 'Esta nota foi emitida direto na SEFAZ (modo retirado). Para cancelar ou corrigir por aqui, escolha a Focus NFe em Configurações → Nota fiscal eletrônica: o Klistocch leva o XML autorizado para ela. Na Nuvem Fiscal isso não existe; faça pelo portal da SEFAZ.', 409);
  const xml = nota.xmlArquivo ? ler(ctx, nota.xmlArquivo) : '';
  if (!xml || !/<protNFe\b/.test(xml)) throw erro('sem_xml', 'Não achei o XML autorizado desta nota para levá-la à Focus NFe.', 409);
  if (nota.ambiente !== f.ambiente) throw erro('xml', 'A nota é de ' + (nota.ambiente === 1 ? 'produção' : 'homologação') + ' e o Klistocch está em ' + (f.ambiente === 1 ? 'produção' : 'homologação') + '. Confira o ambiente em Configurações.', 409);
  const r = await api.provedor(ctx, 'focus').importar({ ref: nota.id, xml, ambiente: f.ambiente });
  if (r.estado !== 'autorizada' && r.estado !== 'cancelada') throw erro('provedor', 'A Focus NFe não confirmou a importação da nota antiga (' + (r.xMotivo || r.estado) + '). Tente de novo em instantes.', 422);
  ctx.aplicar('update', 'notasFiscais', nota.id, { provedor: 'focus', importada: true, chave: nota.chave || nota.id, levadaParaProvedorEm: new Date().toISOString() });
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}

function prazoCancelamentoOk(nota) {
  const ini = Date.parse(nota.autorizadaEm || nota.emitidaEm);
  return !isFinite(ini) || Date.now() - ini <= 24 * 3600 * 1000;
}

async function cancelar(ctx, chave, justificativa) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota) throw erro('nao_encontrado', 'Nota não encontrada.', 404);
  if (nota.status !== 'autorizada') throw erro('status', 'Só nota autorizada pode ser cancelada.', 409);
  const just = String(justificativa || '').replace(/\s+/g, ' ').trim();
  if (just.length < 15) throw erro('justificativa', 'Escreva o motivo do cancelamento com pelo menos 15 letras.');
  if (!prazoCancelamentoOk(nota)) throw erro('prazo', 'Passou o prazo de 24 horas para cancelar esta nota. Fale com o contador (confirme com ele o prazo do seu estado).', 409);
  return api.cancelar(ctx, await levarParaProvedor(ctx, nota), semAcentoTexto(just));
}

async function cartaCorrecao(ctx, chave, correcao) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota) throw erro('nao_encontrado', 'Nota não encontrada.', 404);
  if (nota.status !== 'autorizada') throw erro('status', 'Carta de correção só vale para nota autorizada.', 409);
  const txt = String(correcao || '').replace(/\s+/g, ' ').trim();
  if (txt.length < 15) throw erro('correcao', 'Descreva a correção com pelo menos 15 letras.');
  const seq = (nota.eventos || []).filter((x) => x.tipo === 'cce').length + 1;
  if (seq > 20) throw erro('limite', 'Esta nota já tem 20 cartas de correção.', 409);
  return api.cartaCorrecao(ctx, await levarParaProvedor(ctx, nota), semAcentoTexto(txt), seq);
}

// eventos e inutilização aceitam só Latin-1; tira o que não couber (emojis, aspas curvas)
function semAcentoTexto(s) { return String(s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\xff]/g, ''); }

async function inutilizar(ctx, de, ate, justificativa) {
  de = Number(de); ate = Number(ate == null || ate === '' ? de : ate);
  if (!Number.isInteger(de) || !Number.isInteger(ate) || de < 1 || ate < de) throw erro('faixa', 'Informe o número (ou a faixa) a inutilizar.');
  if (ate - de > 999) throw erro('faixa', 'Faixa grande demais (no máximo 1.000 números de uma vez).');
  const just = String(justificativa || '').replace(/\s+/g, ' ').trim();
  if (just.length < 15) throw erro('justificativa', 'Escreva o motivo com pelo menos 15 letras.');
  const fc = config(ctx.cfg);
  if (ate >= proximoSeguro(ctx)) throw erro('faixa', 'Só dá para inutilizar números que já passaram (o próximo é ' + proximoSeguro(ctx) + ').');
  const usada = Object.values(ctx.db.cols.notasFiscais || {}).find((n) => n.serie === fc.serie && n.ambiente === fc.ambiente && n.numero >= de && n.numero <= ate && ['autorizada', 'cancelada', 'denegada', 'enviando'].includes(n.status) && !antigaEmEnvio(n));
  if (usada) throw erro('faixa', 'O número ' + usada.numero + ' tem nota ' + usada.status + ' e não pode ser inutilizado.', 409);
  if (!fc.provedor) throw erro('sem_provedor', 'Escolha o provedor da nota (Focus NFe ou Nuvem Fiscal) em Configurações → Nota fiscal eletrônica.', 409);
  const e = await api.inutilizar(ctx, { cnpj: fc.emitente.cnpj, serie: fc.serie, de, ate, justificativa: semAcentoTexto(just), ambiente: fc.ambiente });
  return registrarInutilizacao(ctx, { serie: fc.serie, de, ate, ambiente: fc.ambiente, protocolo: e.protocolo || '', justificativa: just, arquivo: e.xml ? gravar(ctx, 'inut-' + fc.serie + '-' + de + '-' + ate + '.xml', e.xml) : '' });
}
function registrarInutilizacao(ctx, o) {
  const reg = Object.assign({ em: new Date().toISOString() }, o);
  ctx.cfg.fiscal = ctx.cfg.fiscal || {};
  ctx.cfg.fiscal.inutilizadas = (ctx.cfg.fiscal.inutilizadas || []).concat([Object.assign({}, reg)]);
  ctx.gravarConfig();
  for (const n of Object.values(ctx.db.cols.notasFiscais || {})) {
    // a nota do modo antigo que ficou em envio e teve o número inutilizado não chegou à SEFAZ: vira rejeitada (o projeto pode emitir de novo)
    if (antigaEmEnvio(n) && n.serie === o.serie && n.ambiente === o.ambiente && n.numero >= o.de && n.numero <= o.ate) ctx.aplicar('update', 'notasFiscais', n.id, { status: 'rejeitada', inutilizada: true, xMotivo: 'Número inutilizado (a nota do modo antigo não chegou à SEFAZ).' });
    else if (n.status === 'rejeitada' && n.serie === o.serie && n.ambiente === o.ambiente && n.numero >= o.de && n.numero <= o.ate) ctx.aplicar('update', 'notasFiscais', n.id, { inutilizada: true });
  }
  return reg;
}

// números que ficaram para trás sem nota autorizada (rejeitadas ou reservados sem envio), para o botão "Inutilizar"
function numerosPulados(ctx) {
  const f = config(ctx.cfg);
  const notas = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.serie === f.serie && n.ambiente === f.ambiente);
  const ok = new Set(notas.filter((n) => (['autorizada', 'cancelada', 'denegada', 'enviando'].includes(n.status) && !antigaEmEnvio(n)) || n.numeroUsadoFora).map((n) => n.numero));
  const inut = f.inutilizadas.filter((x) => x.serie === f.serie && x.ambiente === f.ambiente);
  const r = [];
  const menor = notas.reduce((a, n) => Math.min(a, n.numero), Infinity);
  const prox = proximoSeguro(ctx);
  for (let n = isFinite(menor) ? menor : prox; n < prox && r.length < 50; n++) {
    if (!ok.has(n) && !inut.some((x) => n >= x.de && n <= x.ate)) r.push(n);
  }
  return r;
}

function danfe(ctx, chave) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota || !nota.xmlArquivo) return '';
  const xml = ler(ctx, nota.xmlArquivo);
  if (!xml || !ctx.fiscal) return '';
  let h = ctx.fiscal.danfeHtml(xml);
  if (nota.status === 'cancelada') h = h.replace(/<body([^>]*)>/i, '<body$1><div style="border:3px solid #b00;color:#b00;font:700 22px sans-serif;text-align:center;padding:8px;margin:8px">NOTA CANCELADA</div>');
  return h;
}
// DANFE em PDF entregue pelo provedor (guardado na autorização), ou null
function danfePdf(ctx, chave) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota || !nota.pdfArquivo || nota.status === 'cancelada') return null;
  try { return fs.readFileSync(arq(ctx, nota.pdfArquivo)); } catch (e) { return null; }
}
function xmlDe(ctx, chave) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  return nota && nota.xmlArquivo ? ler(ctx, nota.xmlArquivo) : '';
}

// ---------- aviso (webhook) da Focus NFe ----------
/*
 * A Focus chama POST /webhooks/focus quando uma nota muda. O aviso é só um sinal: autenticado pelo segredo próprio
 * (cabeçalho X-Focus-Webhook, ou Authorization com o mesmo valor), comparado em tempo constante; com nota conhecida em
 * envio (ou autorizada, para pegar um cancelamento feito no painel), dispara UMA consulta na API autenticada e nunca
 * reemite. Responde 200 a todo aviso autenticado (a Focus não precisa repetir); segredo errado 401; sem segredo 404.
 * cab: cabeçalhos do pedido; texto: corpo. Devolve { status, json }.
 */
function webhookFocus(ctx, cab, texto) {
  const a = (ctx.aberto && ctx.aberto.fiscal && ctx.aberto.fiscal.api && ctx.aberto.fiscal.api.focus) || {};
  const segredoCfg = String(a.webhookSegredo || '');
  if (segredoCfg.length < 32) return { status: 404, json: { erro: 'webhook_desligado' } };
  const recebido = String((cab && (cab['x-focus-webhook'] || cab.authorization)) || '').replace(/^Bearer\s+/i, '').trim();
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  if (!crypto.timingSafeEqual(h(recebido), h(segredoCfg))) return { status: 401, json: { erro: 'nao_autenticado' } };
  let b = null;
  // autenticado: a resposta é sempre a mesma ({ ok: true }), para não revelar se a nota existe ou o que foi feito
  const OK = { status: 200, json: { ok: true } };
  try { b = JSON.parse(String(texto || '')); } catch (e) { return OK; }
  const ref = b && typeof b.ref === 'string' ? b.ref : '';
  const f = config(ctx.cfg);
  if (!/^nf[0-9a-f]{16}$/.test(ref)) return OK;
  if (regras.docNormal(b.cnpj_emitente) !== regras.docNormal(f.emitente.cnpj)) return OK;
  const n = ctx.db.cols.notasFiscais && Object.prototype.hasOwnProperty.call(ctx.db.cols.notasFiscais, ref) ? ctx.db.cols.notasFiscais[ref] : null;
  if (!n || n.provedor !== 'focus' || !['enviando', 'autorizada'].includes(n.status) || emitindo.has(n.projetoId)) return OK;
  ctx.aplicar('update', 'notasFiscais', n.id, { consultadaEm: new Date().toISOString(), avisoFocusEm: new Date().toISOString() });
  // só consulta (api.consultar nunca envia a nota); o resultado chega pela sincronização
  api.consultar(ctx, ctx.db.cols.notasFiscais[n.id], dica).catch(() => { /* o acompanhamento tenta de novo */ });
  return OK;
}

// ---------- importação de XML de nota emitida em outro sistema (só Focus NFe) ----------
const tagXml = (xml, nome) => { const m = new RegExp('<' + nome + '(?:\\s[^>]*)?>([^<]*)</' + nome + '>').exec(xml); return m ? m[1].trim() : ''; };
async function importarXml(ctx, projetoId, xml) {
  const f = config(ctx.cfg);
  if (f.provedor !== 'focus') throw erro('so_focus', 'A importação de XML de nota emitida em outro sistema só existe na Focus NFe. Escolha a Focus em Configurações → Nota fiscal eletrônica.', 409);
  const p = ctx.db.cols.projetos[projetoId];
  if (!p) throw erro('nao_encontrado', 'Projeto não encontrado.', 404);
  xml = String(xml || '').replace(/^﻿/, '');
  if (xml.length > 2 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw erro('xml', 'Arquivo recusado: não parece o XML de uma NF-e.');
  const limpo = xml.replace(/<(\/?)[A-Za-z0-9_]+:/g, '<$1');
  const idM = /<infNFe[^>]*\sId="NFe([0-9A-Z]{44})"/.exec(limpo);
  if (!idM || !/<protNFe\b/.test(limpo)) throw erro('xml', 'Use o XML autorizado (com o protocolo da SEFAZ, arquivo "procNFe"), não o rascunho da nota.');
  const chave = idM[1];
  const prot = (/<protNFe[\s\S]*<\/protNFe>/.exec(limpo) || [''])[0];
  if (!['100', '150'].includes(tagXml(prot, 'cStat'))) throw erro('xml', 'Esta NF-e não está autorizada no XML (situação ' + (tagXml(prot, 'cStat') || '?') + ').');
  if (tagXml(limpo, 'mod') !== '55') throw erro('xml', 'Só NF-e (modelo 55) pode ser importada aqui.');
  const emit = (/<emit>[\s\S]*?<\/emit>/.exec(limpo) || [''])[0];
  if (regras.docNormal(tagXml(emit, 'CNPJ')) !== regras.docNormal(f.emitente.cnpj)) throw erro('xml', 'Esta NF-e é de outro emitente (CNPJ ' + tagXml(emit, 'CNPJ') + '). Só notas da própria empresa podem ser importadas.');
  const amb = Number(tagXml(limpo, 'tpAmb'));
  if (amb !== f.ambiente) throw erro('xml', 'A nota é de ' + (amb === 1 ? 'produção' : 'homologação') + ' e o Klistocch está em ' + (f.ambiente === 1 ? 'produção' : 'homologação') + '. Confira o ambiente em Configurações.', 409);
  const todas = Object.values(ctx.db.cols.notasFiscais || {});
  // nota do modo antigo (direto na SEFAZ) que ficou em envio com esta chave: a importação a completa (mesmo registro, ref = chave)
  const antiga = todas.find((n) => n.id === chave && antigaEmEnvio(n) && n.projetoId === projetoId);
  if (!antiga && todas.some((n) => n.id === chave || n.chave === chave)) throw erro('ja_importada', 'Esta NF-e já está no Klistocch.', 409);
  const doProjeto = todas.filter((n) => n.projetoId === projetoId && n !== antiga);
  if (doProjeto.some((n) => n.status === 'autorizada' || n.status === 'enviando')) throw erro('ja_emitida', 'Este projeto já tem nota autorizada ou em envio.', 409);
  if (antiga) {
    const ra = await api.provedor(ctx, 'focus').importar({ ref: chave, xml, ambiente: f.ambiente });
    if (ra.estado !== 'autorizada' && ra.estado !== 'cancelada') throw erro('provedor', 'A Focus NFe não confirmou a importação (' + (ra.xMotivo || ra.estado) + '). Tente de novo em instantes.', 422);
    ctx.aplicar('update', 'notasFiscais', chave, { provedor: 'focus', importada: true, chave, status: ra.estado === 'cancelada' ? 'cancelada' : 'autorizada', cStat: ra.cStat || tagXml(prot, 'cStat'), xMotivo: ra.xMotivo || tagXml(prot, 'xMotivo'),
      protocolo: ra.protocolo || tagXml(prot, 'nProt'), autorizadaEm: new Date().toISOString(), xmlArquivo: gravar(ctx, chave + '.xml', xml) });
    return Object.assign({}, ctx.db.cols.notasFiscais[chave]);
  }
  const ref = 'nf' + crypto.randomBytes(8).toString('hex');
  const prov = api.provedor(ctx, 'focus');
  const r = await prov.importar({ ref, xml, ambiente: f.ambiente });
  if (r.estado !== 'autorizada' && r.estado !== 'cancelada') throw erro('provedor', 'A Focus NFe não confirmou a importação (' + (r.xMotivo || r.estado) + '). Tente de novo em instantes.', 422);
  const dest = (/<dest>[\s\S]*?<\/dest>/.exec(limpo) || [''])[0];
  const numero = Number(tagXml(limpo, 'nNF')), serie = Number(tagXml(limpo, 'serie'));
  const nota = {
    id: ref, provedor: 'focus', importada: true, projetoId, clienteId: p.clienteId, numero, serie, ambiente: amb, status: r.estado === 'cancelada' ? 'cancelada' : 'autorizada',
    cStat: r.cStat || tagXml(prot, 'cStat'), xMotivo: r.xMotivo || tagXml(prot, 'xMotivo'), protocolo: r.protocolo || tagXml(prot, 'nProt'), chave,
    emitidaEm: tagXml(limpo, 'dhEmi'), autorizadaEm: new Date().toISOString(), valor: Number(tagXml(limpo, 'vNF')) || 0, destinatario: tagXml(dest, 'xNome'),
    itens: [], parcelas: [], meioPagamento: '', xmlArquivo: gravar(ctx, ref + '.xml', xml), pdfArquivo: '', eventos: [],
  };
  ctx.aplicar('set', 'notasFiscais', ref, nota);
  try { const pdf = await prov.baixarPdf(nota); if (pdf && pdf.length > 100 && pdf.subarray(0, 4).toString('latin1') === '%PDF') ctx.aplicar('update', 'notasFiscais', ref, { pdfArquivo: gravar(ctx, ref + '.pdf', pdf) }); } catch (e) { /* o DANFE sai do XML */ }
  return Object.assign({}, ctx.db.cols.notasFiscais[ref]);
}

// notas do provedor em processamento: consulta sozinha (chamado a cada minuto pelo servidor)
function acompanhar(ctx) { return api.acompanhar(ctx, dica); }

module.exports = { padrao, config, migrarFiscal, dadosNfe, registroNota, conferirSimples2027, webhookFocus, importarXml, resumo, salvar, rascunho, emitir, consultarNota, cancelar, cartaCorrecao, inutilizar, numerosPulados, status, danfe, danfePdf, xmlDe, dica, cpfValido, MUNICIPIOS_PR, separarNumero, ufEmitente, tipoMovel, acompanhar, proximoSeguro, MODOS };
