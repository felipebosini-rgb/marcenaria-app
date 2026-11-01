'use strict';
/*
 * Emissor de NF-e (modelo 55) do projeto: a nota do móvel vendido ao cliente.
 *
 * Dois modos (cfg.fiscal.provedor):
 *  - 'focus' ou 'nuvemfiscal' (recomendado): um provedor (API) assina e fala com a SEFAZ; ver emissao-api.js.
 *  - 'sefaz': o próprio Klistocch assina com o certificado A1 e fala direto com a SEFAZ do Paraná (este arquivo).
 * Nos dois, o rascunho, os padrões, as conferências e a numeração são os daqui.
 *
 * Primeira versão: marcenaria no Simples Nacional, venda de produção própria dentro do Paraná, para consumidor final
 * não contribuinte (pessoa física, ou empresa sem inscrição estadual). Padrões (editáveis no cadastro fiscal e na nota):
 * CFOP 5101, CSOSN 102, PIS/COFINS CST 49, sem grupo de IPI, NCM 9403 por tipo de móvel. Tudo isso o contador confirma.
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

const erro = (codigo, mensagem, status) => new ErroCobranca(codigo, mensagem, status || 422);
const r2 = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;
const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const VERSAO = 'Klistocch 1.0';

// Municípios da região de Curitiba (código IBGE). Para os demais, o código é digitado na nota uma vez e fica no cliente.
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
    emitente: { razaoSocial: '', fantasia: '', cnpj: '', ie: '', crt: 1, endereco: { logradouro: '', numero: '', complemento: '', bairro: '', codMunicipio: '4106902', municipio: 'Curitiba', uf: 'PR', cep: '', fone: '' } },
    serie: 1, proximoNumero: 1, ambiente: 2, certificado: '', provedor: '', api: {},
    responsavelTecnico: { cnpj: '', contato: '', email: '', fone: '' },
    padroes: { cfop: '5101', csosn: '102', pisCofinsCst: '49', presenca: 1, naturezaOperacao: 'Venda de moveis de fabricacao propria',
      ncm: { cozinha: '94034000', dormitorio: '94035000', outros: '94036000' } },
    informacoesComplementares: 'Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI.',
    inutilizadas: [],
  };
}
function config(cfg) {
  const p = padrao(), f = cfg.fiscal || {};
  return Object.assign({}, p, f, {
    emitente: Object.assign({}, p.emitente, f.emitente, { endereco: Object.assign({}, p.emitente.endereco, f.emitente && f.emitente.endereco) }),
    responsavelTecnico: Object.assign({}, p.responsavelTecnico, f.responsavelTecnico),
    padroes: Object.assign({}, p.padroes, f.padroes, { ncm: Object.assign({}, p.padroes.ncm, f.padroes && f.padroes.ncm) }),
    inutilizadas: f.inutilizadas || [],
    api: Object.assign({}, f.api),
    // instalação antiga que já emitia direto (certificado escolhido e nenhum provedor) continua direto na SEFAZ
    provedor: f.provedor != null ? f.provedor : (f.certificado ? 'sefaz' : ''),
  });
}
const MODOS = {
  focus: { nome: 'Focus NFe (API)', descricao: 'O provedor guarda o certificado, assina e fala com a SEFAZ (e com a contingência). Plano pago por nota ou mensal.' },
  nuvemfiscal: { nome: 'Nuvem Fiscal (API)', descricao: 'Mesmo papel da Focus, com outra tabela de preço. Credenciais OAuth (Client ID e Client Secret).' },
  sefaz: { nome: 'Direto na SEFAZ (sem provedor)', descricao: 'O Klistocch assina com o certificado A1 e fala direto com a SEFAZ do Paraná. Sem mensalidade, mas sem contingência automática: use só se o contador pedir.' },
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
function cnpjValido(fiscal, c) { try { return fiscal.cnpjValido(dig(c)); } catch (e) { return false; } }

// o que a tela vê (sem segredos)
function resumo(ctx) {
  const f = config(ctx.cfg);
  const cert = f.certificado && ctx.cfg.certificados && ctx.cfg.certificados[f.certificado];
  const rt = Object.assign({}, f.responsavelTecnico);
  rt.temCsrt = !!rt.csrtCodigo; delete rt.csrtCodigo;
  return {
    disponivel: !!ctx.fiscal, emitente: f.emitente, serie: f.serie, proximoNumero: f.proximoNumero, ambiente: f.ambiente, certificado: f.certificado,
    certificadoInfo: cert ? { nome: cert.nome, validade: cert.validade || '', cnpj: cert.cnpj || '' } : null,
    responsavelTecnico: rt, padroes: f.padroes, informacoesComplementares: f.informacoesComplementares, inutilizadas: f.inutilizadas.slice(-20),
    rbt12: f.rbt12 == null ? null : f.rbt12, anexo: f.anexo || 'II', aliquotaManual: f.aliquotaManual == null ? null : f.aliquotaManual,
    precificacao: f.precificacao || null,
    certificados: Object.keys(ctx.cfg.certificados || {}).map((id) => ({ id, nome: ctx.cfg.certificados[id].nome, validade: ctx.cfg.certificados[id].validade || '' })),
    provedor: f.provedor, modos: MODOS, proximoSeguro: proximoSeguro(ctx),
    api: {
      focus: { temHomologacao: !!(f.api.focus && f.api.focus.tokenHomologacao), temProducao: !!(f.api.focus && f.api.focus.tokenProducao) },
      nuvemfiscal: { clientId: (f.api.nuvemfiscal && f.api.nuvemfiscal.clientId) || '', temSegredo: !!(f.api.nuvemfiscal && f.api.nuvemfiscal.clientSecret) },
    },
  };
}

// grava o que veio da tela; devolve a mensagem de erro ou ''
function salvar(ctx, m, segredo) {
  const atual = config(ctx.cfg);
  const e = m.emitente || {}, en = e.endereco || {};
  const novo = Object.assign({}, ctx.cfg.fiscal || {});
  if (m.emitente) {
    const cnpj = dig(e.cnpj);
    if (cnpj && !cnpjValido(ctx.fiscal, cnpj)) return 'CNPJ do emitente inválido. Confira os números.';
    const cep = dig(en.cep);
    if (cep && cep.length !== 8) return 'O CEP do emitente tem 8 números.';
    const cMun = dig(en.codMunicipio);
    if (cMun && cMun.length !== 7) return 'O código IBGE da cidade tem 7 números (Curitiba: 4106902).';
    if (en.uf && String(en.uf).toUpperCase() !== 'PR') return 'Nesta versão a emissão é só para empresa do Paraná (UF PR).';
    const t = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    novo.emitente = {
      razaoSocial: t(e.razaoSocial, 60), fantasia: t(e.fantasia, 60), cnpj, ie: /^isento$/i.test(String(e.ie || '').trim()) ? 'ISENTO' : dig(e.ie), crt: [1, 2, 3].includes(Number(e.crt)) ? Number(e.crt) : 1,
      endereco: { logradouro: t(en.logradouro, 60), numero: t(en.numero, 60) || 'S/N', complemento: t(en.complemento, 60), bairro: t(en.bairro, 60), codMunicipio: cMun || '4106902', municipio: t(en.municipio, 60) || 'Curitiba', uf: 'PR', cep, fone: dig(en.fone).slice(0, 14) },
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
    const r = m.responsavelTecnico, cnpj = dig(r.cnpj);
    if (cnpj && !cnpjValido(ctx.fiscal, cnpj)) return 'CNPJ do responsável técnico inválido.';
    const ant = (ctx.cfg.fiscal && ctx.cfg.fiscal.responsavelTecnico) || {};
    novo.responsavelTecnico = { cnpj, contato: String(r.contato || '').trim().slice(0, 60), email: String(r.email || '').trim().slice(0, 60), fone: dig(r.fone).slice(0, 14),
      csrtId: dig(r.csrtId).slice(0, 2), csrtCodigo: r.csrtCodigo ? segredo.proteger(String(r.csrtCodigo).trim()) : (ant.csrtCodigo || '') };
  }
  if (m.padroes) {
    const p = m.padroes, ncm = p.ncm || {};
    if (p.cfop != null && !/^5\d{3}$/.test(String(p.cfop))) return 'Nesta versão o CFOP precisa ser de venda dentro do estado (começa com 5, padrão 5101).';
    if (p.csosn != null && String(p.csosn) !== '102') return 'Nesta versão só o CSOSN 102 (Simples sem permissão de crédito) está disponível.';
    for (const k of ['cozinha', 'dormitorio', 'outros']) if (ncm[k] != null && dig(ncm[k]).length !== 8) return 'O NCM tem 8 números (ex.: 9403.40.00).';
    novo.padroes = {
      cfop: String(p.cfop || atual.padroes.cfop), csosn: '102', pisCofinsCst: ['49', '99', '07', '08'].includes(String(p.pisCofinsCst)) ? String(p.pisCofinsCst) : atual.padroes.pisCofinsCst,
      presenca: [0, 1, 2, 3, 4, 5, 9].includes(Number(p.presenca)) ? Number(p.presenca) : atual.padroes.presenca,
      naturezaOperacao: String(p.naturezaOperacao || atual.padroes.naturezaOperacao).trim().slice(0, 60),
      ncm: { cozinha: dig(ncm.cozinha) || atual.padroes.ncm.cozinha, dormitorio: dig(ncm.dormitorio) || atual.padroes.ncm.dormitorio, outros: dig(ncm.outros) || atual.padroes.ncm.outros },
    };
  }
  if (m.informacoesComplementares != null) novo.informacoesComplementares = String(m.informacoesComplementares).trim().slice(0, 2000);
  if (m.provedor != null) {
    if (!['', 'focus', 'nuvemfiscal', 'sefaz'].includes(String(m.provedor))) return 'Modo de emissão inválido.';
    const emEnvio = Object.values(ctx.db.cols.notasFiscais || {}).find((n) => n.status === 'enviando' && (n.provedor || 'sefaz') !== String(m.provedor));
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
        if (v) fo[k] = segredo.proteger(v);
      }
    }
    if (a.nuvemfiscal) {
      if (a.nuvemfiscal.clientId != null) nf.clientId = limpa(a.nuvemfiscal.clientId).slice(0, 200);
      const sec = limpa(a.nuvemfiscal.clientSecret);
      if (sec) nf.clientSecret = segredo.proteger(sec.slice(0, 400));
    }
    novo.api = { focus: fo, nuvemfiscal: nf };
  }
  if (m.rbt12 !== undefined) { const v = m.rbt12 === null || m.rbt12 === '' ? null : Number(m.rbt12); if (v != null && !(v >= 0)) return 'Receita dos últimos 12 meses inválida.'; novo.rbt12 = v; }
  if (m.anexo != null) { if (!['I', 'II', 'III'].includes(m.anexo)) return 'Anexo inválido.'; novo.anexo = m.anexo; }
  if (m.aliquotaManual !== undefined) { const v = m.aliquotaManual === null || m.aliquotaManual === '' ? null : Number(m.aliquotaManual); if (v != null && !(v >= 0 && v < 1)) return 'Alíquota inválida (use fração, ex.: 0.10 para 10%).'; novo.aliquotaManual = v; }
  if (m.precificacao) {
    const q = m.precificacao, frac = (v, d) => { const n = Number(v); return v === '' || v == null || !isFinite(n) ? d : n; };
    const pr = { margem: frac(q.margem, 0.2), comissao: frac(q.comissao, 0), frete: frac(q.frete, 0) };
    if (pr.margem + pr.comissao + pr.frete > 0.9 - 1e-9 || pr.margem < 0 || pr.comissao < 0 || pr.frete < 0) return 'Margem, comissão e frete juntos precisam ficar abaixo de 90%.';
    novo.precificacao = pr;
  }
  ctx.cfg.fiscal = novo;
  ctx.gravarConfig();
  return '';
}

// ---------- dados da nota ----------
function tipoMovel(nome) {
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
function rascunho(ctx, projetoId, ajustes) {
  ajustes = ajustes || {};
  const f = config(ctx.cfg);
  const p = ctx.db.cols.projetos[projetoId];
  if (!p) throw erro('nao_encontrado', 'Projeto não encontrado.', 404);
  const c = ctx.db.cols.clientes[p.clienteId] || {};
  const problemas = [], avisos = [];
  // emitente
  const em = f.emitente;
  if (!em.razaoSocial || !em.cnpj || !em.ie || !em.endereco.logradouro || !em.endereco.bairro || dig(em.endereco.cep).length !== 8) problemas.push('Complete os dados da empresa em Configurações → Nota fiscal eletrônica (razão social, CNPJ, inscrição estadual e endereço com CEP).');
  // como a nota sai: provedor (o certificado fica com ele) ou direto na SEFAZ (certificado aqui)
  if (!f.provedor) problemas.push('Escolha como a nota é emitida (Focus NFe, Nuvem Fiscal ou direto na SEFAZ) em Configurações → Nota fiscal eletrônica.');
  else if (f.provedor !== 'sefaz') { const falta = api.faltaCredencial(ctx, f.provedor, f.ambiente); if (falta) problemas.push(falta); }
  else {
    const cert = f.certificado && ctx.cfg.certificados && ctx.cfg.certificados[f.certificado];
    if (!cert) problemas.push('Escolha o certificado digital A1 da empresa em Configurações → Nota fiscal eletrônica.');
    else if (cert.validade && cert.validade < new Date().toISOString().slice(0, 10)) problemas.push('O certificado digital venceu em ' + cert.validade.split('-').reverse().join('/') + '. Renove com a certificadora.');
    else if (cert.cnpj && em.cnpj && cert.cnpj.slice(0, 8) !== em.cnpj.slice(0, 8)) problemas.push('O certificado digital é de outro CNPJ (' + cert.cnpj + '). Use o certificado da empresa emitente.');
  }
  // destinatário
  const pj = c.tipoPessoa === 'PJ';
  const doc = dig(c.cpfCnpj);
  if (!doc) problemas.push('Cadastre o ' + (pj ? 'CNPJ' : 'CPF') + ' do cliente.');
  else if (pj ? !cnpjValido(ctx.fiscal, doc) : !cpfValido(doc)) problemas.push((pj ? 'CNPJ' : 'CPF') + ' do cliente inválido. Confira o cadastro.');
  const ie = String(c.rgIe || '').trim();
  if (pj && ie && !/^isent/i.test(ie)) problemas.push('O cliente é empresa com inscrição estadual (contribuinte do ICMS). Esta versão emite só para consumidor final não contribuinte: fale com o contador.');
  const ad = ajustes.destinatario || {};
  const sep = separarNumero(c.endereco);
  const uf = String(c.uf || '').trim().toUpperCase();
  const cMun = dig(ad.codMunicipio) || dig(c.codIbge) || MUNICIPIOS_PR[semAcento(c.cidade)] || '';
  const destEnd = {
    logradouro: String(ad.logradouro || sep.logradouro || '').trim().slice(0, 60), numero: String(ad.numero || sep.numero).trim().slice(0, 60), complemento: String(c.complemento || '').trim().slice(0, 60) || undefined,
    bairro: String(ad.bairro || c.bairro || '').trim().slice(0, 60), codMunicipio: cMun, municipio: String(c.cidade || '').trim().slice(0, 60), uf, cep: dig(c.cep),
    fone: dig(c.telefone).length >= 10 ? dig(c.telefone).slice(-11) : undefined,
  };
  if (!destEnd.logradouro || !destEnd.bairro || !destEnd.municipio || destEnd.cep.length !== 8 || !uf) problemas.push('Complete o endereço do cliente (rua e número, bairro, cidade, UF e CEP).');
  if (uf && uf !== 'PR') problemas.push('O cliente é de fora do Paraná (' + uf + '). Venda interestadual fica para uma próxima versão: fale com o contador.');
  if (uf === 'PR' && destEnd.municipio && cMun.length !== 7) problemas.push('Informe o código IBGE da cidade do cliente (' + destEnd.municipio + '), 7 números. Consulte em ibge.gov.br.');
  // item
  const ai = ajustes.item || {};
  const tipo = tipoMovel(p.nome);
  const valor = ai.valor != null && ai.valor !== '' ? r2(ai.valor) : r2(p.valor || 0);
  if (!(valor > 0)) problemas.push('Informe o valor do projeto.');
  const descricao = String(ai.descricao || [p.nome, p.material].filter(Boolean).join(' - ')).replace(/\s+/g, ' ').trim().slice(0, 120);
  const item = { codigo: String(projetoId).slice(0, 60), descricao, ncm: dig(ai.ncm) || f.padroes.ncm[tipo], cfop: dig(ai.cfop) || f.padroes.cfop, csosn: f.padroes.csosn, unidade: 'UN', quantidade: 1, valor, tipo };
  if (item.ncm.length !== 8) problemas.push('O NCM do móvel tem 8 números.');
  if (!/^5\d{3}$/.test(item.cfop)) problemas.push('Nesta versão o CFOP precisa ser de venda dentro do estado (começa com 5).');
  // parcelas (viram cobr/dup)
  const hoje = sefaz.agoraBrasilia().slice(0, 10);
  const lista = (p.parcelas || []).filter((x) => x && Number(x.valor) > 0);
  let parcelas = lista.map((x, i) => ({ numero: i + 1, vencimento: !x.vence || x.vence < hoje ? hoje : x.vence, valor: r2(x.valor), tipo: x.tipo || 'Parcela', paga: !!x.pagoEm }));
  const somaParc = r2(parcelas.reduce((s, x) => s + x.valor, 0));
  if (parcelas.length && somaParc !== valor) {
    avisos.push('As parcelas somam ' + somaParc.toFixed(2).replace('.', ',') + ' e o valor da nota é ' + valor.toFixed(2).replace('.', ',') + '. A nota sai à vista, sem as parcelas. Para levar as parcelas, ajuste em Pagamentos ou o valor da nota.');
    parcelas = [];
  }
  if (lista.some((x) => !x.vence || x.vence < hoje)) avisos.push('Parcelas já vencidas ou pagas entram na nota com vencimento na data de hoje.');
  const meio = MEIOS[ajustes.meioPagamento] ? ajustes.meioPagamento : (lista.length ? tPagDe(lista.find((x) => !x.pagoEm) || lista[0]) : '01');
  if (f.ambiente === 2) avisos.push('Ambiente de homologação (teste): a nota não tem valor fiscal. Mude para produção em Configurações quando o contador liberar.');
  const info = String(ajustes.informacoesComplementares != null ? ajustes.informacoesComplementares : f.informacoesComplementares).replace(/\s+/g, ' ').trim().slice(0, 2000);
  const ja = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.projetoId === projetoId);
  const aberta = ja.find((n) => n.status === 'autorizada' || n.status === 'enviando');
  return {
    projetoId, clienteId: p.clienteId, ambiente: f.ambiente, serie: f.serie, proximoNumero: proximoSeguro(ctx), naturezaOperacao: f.padroes.naturezaOperacao, provedor: f.provedor,
    emitente: { razaoSocial: em.razaoSocial, cnpj: em.cnpj, ie: em.ie, municipio: em.endereco.municipio, uf: 'PR' },
    destinatario: { nome: c.nome || '', tipo: pj ? 'PJ' : 'PF', documento: doc, email: c.email || '', endereco: destEnd },
    item, parcelas, meioPagamento: meio, meios: MEIOS, informacoesComplementares: info,
    problemas, avisos, notaAberta: aberta ? { id: aberta.id, status: aberta.status, numero: aberta.numero } : null,
    pisCofinsCst: f.padroes.pisCofinsCst, presenca: f.padroes.presenca,
  };
}

function dadosNfe(ctx, r, numero, codigoNumerico, emissao) {
  const f = config(ctx.cfg), em = f.emitente;
  const d = r.destinatario;
  const pc = r.pisCofinsCst === '49' || r.pisCofinsCst === '99' ? { cst: r.pisCofinsCst, base: 0, aliquota: 0, valor: 0 } : { cst: r.pisCofinsCst };
  const rt = f.responsavelTecnico;
  const dados = {
    modelo: 55, ambiente: r.ambiente, cUF: '41', serie: r.serie, numero, codigoNumerico, emissao,
    naturezaOperacao: r.naturezaOperacao, tipoOperacao: 1, destinoOperacao: 1, consumidorFinal: 1, presenca: r.presenca,
    codMunicipioFatoGerador: em.endereco.codMunicipio, versaoAplicativo: VERSAO,
    emitente: { cnpj: em.cnpj, razaoSocial: em.razaoSocial, fantasia: em.fantasia || undefined, ie: em.ie, crt: em.crt || 1,
      endereco: { logradouro: em.endereco.logradouro, numero: em.endereco.numero || 'S/N', complemento: em.endereco.complemento || undefined, bairro: em.endereco.bairro, codMunicipio: em.endereco.codMunicipio, municipio: em.endereco.municipio, uf: 'PR', cep: em.endereco.cep, fone: em.endereco.fone || undefined } },
    destinatario: Object.assign(d.tipo === 'PJ' ? { cnpj: d.documento } : { cpf: d.documento }, { razaoSocial: d.nome.slice(0, 60), endereco: d.endereco, indIe: 9, email: d.email && /@/.test(d.email) ? d.email.slice(0, 60) : undefined }),
    itens: [{ codigo: r.item.codigo, descricao: r.item.descricao, ncm: r.item.ncm, cfop: r.item.cfop, unidade: 'UN', quantidade: 1, valorUnitario: r.item.valor,
      icms: { csosn: '102', origem: 0 }, pis: pc, cofins: pc }],
    parcelas: r.parcelas.map((x) => ({ numero: x.numero, vencimento: x.vencimento, valor: x.valor })),
    meioPagamento: r.meioPagamento, modalidadeFrete: 9, informacoesComplementares: r.informacoesComplementares || undefined,
  };
  if (rt.cnpj && rt.contato && rt.email && rt.fone) {
    dados.responsavelTecnico = { cnpj: rt.cnpj, contato: rt.contato, email: rt.email, fone: rt.fone };
    if (rt.csrtId && rt.csrtCodigo) dados.responsavelTecnico.csrt = { id: rt.csrtId, codigo: ctx.segredoAberto(rt.csrtCodigo) };
  }
  return dados;
}

// ---------- arquivos ----------
const pastaNfe = (ctx) => { const d = path.join(ctx.dados, 'arquivos', 'nfe'); fs.mkdirSync(d, { recursive: true }); return d; };
const arq = (ctx, nome) => path.join(pastaNfe(ctx), nome);
function gravar(ctx, nome, xml) { const a = arq(ctx, nome); fs.writeFileSync(a + '.tmp', xml); fs.renameSync(a + '.tmp', a); return nome; }
function ler(ctx, nome) { try { return fs.readFileSync(arq(ctx, nome), 'utf8'); } catch (e) { return ''; } }

// ---------- SEFAZ ----------
function sefazCtx(ctx) {
  if (!ctx.fiscal) throw erro('sem_fiscal', 'Esta instalação precisa do Node 22.18 ou mais novo para emitir notas. Atualize o Klistocch.', 503);
  const f = config(ctx.cfg);
  if (!f.certificado) throw erro('sem_certificado', 'Escolha o certificado digital em Configurações → Nota fiscal eletrônica.');
  const certificado = require('./certificado');
  const cert = certificado.tlsDe(ctx.aberto, f.certificado, ctx.fiscal);
  if (cert.validoAte && cert.validoAte < new Date()) throw erro('certificado_vencido', 'O certificado digital venceu. Renove com a certificadora.');
  const t = ctx.teste;
  const ir = (servico, xmlMsg) => {
    const e = ctx.fiscal.enderecoServico('PR', f.ambiente, servico);
    if (t && t.base) e.url = t.base.replace(/\/$/, '') + new URL(e.url).pathname;
    return sefaz.chamarSefaz(ctx.fiscal, e, xmlMsg, cert, t ? { inseguroSoParaTeste: true } : null);
  };
  return { f, cert, cred: sefaz.credenciais(cert), ir, amb: f.ambiente };
}

async function status(ctx) {
  const modo = config(ctx.cfg).provedor;
  if (modo && modo !== 'sefaz') {
    const t = await api.testar(ctx, config(ctx.cfg).ambiente);
    return { cStat: t.ok ? '107' : '', xMotivo: t.mensagem, emOperacao: !!t.ok, ambiente: config(ctx.cfg).ambiente, provedor: modo };
  }
  const s = sefazCtx(ctx);
  const r = ctx.fiscal.lerRetornoStatus(await s.ir('statusServico', ctx.fiscal.consStatServ('PR', s.amb)));
  return { cStat: r.cStat, xMotivo: r.xMotivo, emOperacao: r.cStat === '107', ambiente: s.amb };
}

function interpretar(ctx, nota, prot) {
  const F = ctx.fiscal;
  if (!prot) return null;
  if (F.autorizada(prot.cStat)) return { status: 'autorizada', cStat: prot.cStat, xMotivo: prot.xMotivo, protocolo: prot.nProt, protXml: prot.xml };
  if (['110', '205', '301', '302', '303'].includes(prot.cStat)) return { status: 'denegada', cStat: prot.cStat, xMotivo: prot.xMotivo, protocolo: prot.nProt, protXml: prot.xml };
  if (prot.cStat === '204' || prot.cStat === '539') return { duplicidade: true, cStat: prot.cStat, xMotivo: prot.xMotivo };
  return { status: 'rejeitada', cStat: prot.cStat, xMotivo: prot.xMotivo };
}

function concluir(ctx, nota, res, assinada) {
  const patch = { status: res.status, cStat: res.cStat, xMotivo: res.xMotivo, dica: dica(res.cStat), atualizadaEm: new Date().toISOString() };
  if (res.protocolo) patch.protocolo = res.protocolo;
  if ((res.status === 'autorizada' || res.status === 'denegada') && res.protXml && assinada) {
    patch.xmlArquivo = gravar(ctx, nota.id + '.xml', ctx.fiscal.montarProcNfe(assinada, res.protXml));
    patch.autorizadaEm = new Date().toISOString();
    try { fs.unlinkSync(arq(ctx, nota.id + '-assinada.xml')); } catch (e) { /* já não existe */ }
  }
  ctx.aplicar('update', 'notasFiscais', nota.id, patch);
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}

// consulta pela chave (depois de falha de rede ou duplicidade): nunca gera número novo
async function consultar(ctx, s, nota) {
  const F = ctx.fiscal;
  const assinada = ler(ctx, nota.id + '-assinada.xml');
  if (nota.recibo) {
    const rr = F.lerRetornoConsulta(await s.ir('retAutorizacao', F.consReciNFe(s.amb, nota.recibo)));
    const res = interpretar(ctx, nota, rr.protocolo);
    if (res && !res.duplicidade) return concluir(ctx, nota, res, assinada);
    if (rr.cStat === '105') return Object.assign({}, nota, { mensagem: 'A SEFAZ ainda está processando. Consulte de novo em instantes.' });
  }
  const rc = F.lerRetornoConsulta(await s.ir('consultaProtocolo', F.consSitNFe(s.amb, nota.id)));
  const res = interpretar(ctx, nota, rc.protocolo) || (F.autorizada(rc.cStat) ? null : null);
  if (res && !res.duplicidade) return concluir(ctx, nota, res, assinada);
  if (rc.cStat === '217') {
    ctx.aplicar('update', 'notasFiscais', nota.id, { cStat: '217', xMotivo: rc.xMotivo, dica: dica('217'), atualizadaEm: new Date().toISOString() });
    return Object.assign({}, ctx.db.cols.notasFiscais[nota.id], { naoConsta: true });
  }
  ctx.aplicar('update', 'notasFiscais', nota.id, { cStat: rc.cStat, xMotivo: rc.xMotivo, dica: dica(rc.cStat), atualizadaEm: new Date().toISOString() });
  return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
}

// envia o XML assinado (novo ou o mesmo de uma tentativa anterior) e trata o retorno
async function enviar(ctx, s, nota, assinada) {
  const F = ctx.fiscal;
  let t;
  try {
    t = await s.ir('autorizacao', F.enviNFe(Number(String(Date.now()).slice(-15)), assinada, true));
  } catch (e) {
    if (e && e.talvezEnviado) {
      // a nota pode ter chegado: consulta pela chave antes de qualquer nova tentativa
      ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'enviando', xMotivo: 'Falha de conexão durante o envio. Consultando a SEFAZ.', atualizadaEm: new Date().toISOString() });
      try { return await consultar(ctx, s, ctx.db.cols.notasFiscais[nota.id]); } catch (e2) {
        ctx.aplicar('update', 'notasFiscais', nota.id, { xMotivo: 'Sem resposta da SEFAZ. A nota pode ter sido recebida: use "Consultar" ou "Enviar de novo" quando a internet voltar (o número é o mesmo).' });
        return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]);
      }
    }
    throw e;
  }
  const r = F.lerRetornoEnvio(t);
  if (!r.protocolo && (r.cStat === '103' || r.cStat === '105') && r.recibo) {
    ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'enviando', recibo: r.recibo, cStat: r.cStat, xMotivo: r.xMotivo });
    return await consultar(ctx, s, ctx.db.cols.notasFiscais[nota.id]);
  }
  const res = interpretar(ctx, nota, r.protocolo);
  if (res && res.duplicidade) {
    ctx.aplicar('update', 'notasFiscais', nota.id, { cStat: res.cStat, xMotivo: res.xMotivo });
    const c = await consultar(ctx, s, ctx.db.cols.notasFiscais[nota.id]);
    if (c.status === 'enviando') { ctx.aplicar('update', 'notasFiscais', nota.id, { status: 'rejeitada', cStat: res.cStat, xMotivo: res.xMotivo, dica: dica(res.cStat) }); return Object.assign({}, ctx.db.cols.notasFiscais[nota.id]); }
    return c;
  }
  if (res) return concluir(ctx, nota, res, assinada);
  // rejeição do lote inteiro (schema, assinatura do lote...): a nota não foi processada
  return concluir(ctx, nota, { status: 'rejeitada', cStat: r.cStat, xMotivo: r.xMotivo }, assinada);
}

const ajudaApi = { rascunho: (c, p, a) => rascunho(c, p, a), dadosNfe: (...x) => dadosNfe(...x), reservarNumero: (c) => reservarNumero(c), devolverNumero: (c, n) => devolverNumero(c, n), agora: () => sefaz.agoraBrasilia(), dica };
// um projeto por vez: dois cliques em "Enviar de novo" (ou duas abas) não mandam a mesma nota duas vezes
const emitindo = new Set();
async function emitir(ctx, projetoId, ajustes) {
  if (emitindo.has(projetoId)) throw erro('em_andamento', 'A nota deste projeto já está sendo enviada. Aguarde a resposta.', 409);
  emitindo.add(projetoId);
  try {
    const modo = config(ctx.cfg).provedor;
    if (modo && modo !== 'sefaz') return await api.emitir(ctx, projetoId, ajustes, ajudaApi);
    return await emitirSefaz(ctx, projetoId, ajustes);
  } finally { emitindo.delete(projetoId); }
}
async function emitirSefaz(ctx, projetoId, ajustes) {
  const F = ctx.fiscal;
  const s = sefazCtx(ctx);
  // nota em aberto deste projeto: autorizada (não emite outra) ou enviando (manda a mesma de novo, mesmo número)
  const doProjeto = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.projetoId === projetoId);
  if (doProjeto.some((n) => n.status === 'autorizada')) throw erro('ja_emitida', 'Este projeto já tem nota autorizada. Para trocar, cancele a nota antes.', 409);
  const pendente = doProjeto.find((n) => n.status === 'enviando');
  if (pendente && pendente.provedor) throw erro('outro_modo', 'Esta nota está em envio pelo provedor ' + (api.PROVEDORES[pendente.provedor] || {}).nome + '. Volte o modo de emissão para ele para terminar.', 409);
  if (pendente) {
    const assinada = ler(ctx, pendente.id + '-assinada.xml');
    if (!assinada) throw erro('sem_xml', 'Não achei o arquivo da nota em envio. Consulte a situação na SEFAZ.', 409);
    const c = await consultar(ctx, s, pendente).catch(() => null);
    if (c && c.status !== 'enviando') return c;
    return enviar(ctx, s, pendente, assinada);
  }
  const r = rascunho(ctx, projetoId, ajustes);
  if (r.problemas.length) throw erro('dados', r.problemas[0], 422);
  // reserva o número e grava a configuração ANTES de chamar a SEFAZ
  const numero = reservarNumero(ctx);
  let codigo;
  do { codigo = String(crypto.randomInt(10000000, 100000000)); } while (Number(codigo) === numero);
  const emissao = sefaz.agoraBrasilia();
  let gerado;
  try { gerado = F.gerarXmlNfe(dadosNfe(ctx, r, numero, codigo, emissao)); } catch (e) {
    throw erro('dados', 'Não consegui montar a nota: ' + e.message + '. O número ' + numero + ' ficou reservado: inutilize-o se não for usar.', 422);
  }
  const assinada = F.assinarNfe(gerado.xml, s.cred);
  gravar(ctx, gerado.chave + '-assinada.xml', assinada);
  const nota = {
    id: gerado.chave, projetoId, clienteId: r.clienteId, numero, serie: r.serie, ambiente: r.ambiente, status: 'enviando', cStat: '', xMotivo: '',
    protocolo: '', emitidaEm: emissao, valor: gerado.vNF, destinatario: r.destinatario.nome,
    itens: [{ descricao: r.item.descricao, ncm: r.item.ncm, cfop: r.item.cfop, csosn: r.item.csosn, valor: r.item.valor }],
    parcelas: r.parcelas, meioPagamento: r.meioPagamento, xmlArquivo: '', eventos: [],
  };
  ctx.aplicar('set', 'notasFiscais', nota.id, nota);
  // o código IBGE digitado fica no cliente para a próxima nota
  const cMun = r.destinatario.endereco.codMunicipio;
  const cli = ctx.db.cols.clientes[r.clienteId];
  if (cli && cMun && cli.codIbge !== cMun) ctx.aplicar('update', 'clientes', r.clienteId, { codIbge: cMun });
  // a nota "enviando" vai para o disco antes de falar com a SEFAZ (queda do servidor no meio não deixa o projeto sem nota)
  if (ctx.gravarSincrono) ctx.gravarSincrono();
  return enviar(ctx, s, nota, assinada);
}

async function consultarNota(ctx, chave) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota) throw erro('nao_encontrado', 'Nota não encontrada.', 404);
  if (nota.provedor) return api.consultar(ctx, nota, dica);
  return consultar(ctx, sefazCtx(ctx), nota);
}

// ---------- eventos ----------
async function registrarEvento(ctx, s, nota, ev, tipo, extra) {
  const F = ctx.fiscal;
  const assinado = F.assinarEvento(ev.xml, s.cred);
  const r = F.lerRetornoEvento(await s.ir('recepcaoEvento', F.envEvento(Number(String(Date.now()).slice(-15)), [assinado])));
  const re = r.eventos[0];
  if (!re) throw erro('sefaz', 'SEFAZ: ' + r.cStat + ' ' + r.xMotivo, 422);
  if (!F.eventoRegistrado(re.cStat)) throw Object.assign(erro('sefaz', 'A SEFAZ recusou: ' + re.cStat + ' ' + re.xMotivo + (dica(re.cStat) ? ' ' + dica(re.cStat) : ''), 422), { cStat: re.cStat });
  const nome = nota.id + '-' + tipo + '-' + (extra.sequencia || 1) + '.xml';
  gravar(ctx, nome, F.montarProcEvento(assinado, re.xml));
  const evento = Object.assign({ tipo, em: new Date().toISOString(), protocolo: re.nProt || '', cStat: re.cStat, arquivo: nome }, extra);
  return evento;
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
  if (!prazoCancelamentoOk(nota)) throw erro('prazo', 'Passou o prazo de 24 horas para cancelar esta nota. Fale com o contador (confirme o prazo do Paraná com ele).', 409);
  if (nota.provedor) return api.cancelar(ctx, nota, semAcentoTexto(just));
  const s = sefazCtx(ctx);
  const ev = ctx.fiscal.gerarEventoCancelamento({ ambiente: s.amb, chave, cnpj: s.f.emitente.cnpj, dhEvento: sefaz.agoraBrasilia(), protocolo: nota.protocolo, justificativa: semAcentoTexto(just) });
  const e = await registrarEvento(ctx, s, nota, ev, 'cancelamento', { justificativa: just });
  ctx.aplicar('update', 'notasFiscais', chave, { status: 'cancelada', canceladaEm: e.em, eventos: (nota.eventos || []).concat([e]) });
  return Object.assign({}, ctx.db.cols.notasFiscais[chave]);
}

async function cartaCorrecao(ctx, chave, correcao) {
  const nota = ctx.db.cols.notasFiscais && ctx.db.cols.notasFiscais[chave];
  if (!nota) throw erro('nao_encontrado', 'Nota não encontrada.', 404);
  if (nota.status !== 'autorizada') throw erro('status', 'Carta de correção só vale para nota autorizada.', 409);
  const txt = String(correcao || '').replace(/\s+/g, ' ').trim();
  if (txt.length < 15) throw erro('correcao', 'Descreva a correção com pelo menos 15 letras.');
  const seq = (nota.eventos || []).filter((x) => x.tipo === 'cce').length + 1;
  if (seq > 20) throw erro('limite', 'Esta nota já tem 20 cartas de correção.', 409);
  if (nota.provedor) return api.cartaCorrecao(ctx, nota, semAcentoTexto(txt), seq);
  const s = sefazCtx(ctx);
  const ev = ctx.fiscal.gerarEventoCce({ ambiente: s.amb, chave, cnpj: s.f.emitente.cnpj, dhEvento: sefaz.agoraBrasilia(), sequencia: seq, correcao: semAcentoTexto(txt) });
  const e = await registrarEvento(ctx, s, nota, ev, 'cce', { sequencia: seq, correcao: txt });
  ctx.aplicar('update', 'notasFiscais', chave, { eventos: (nota.eventos || []).concat([e]) });
  return Object.assign({}, ctx.db.cols.notasFiscais[chave]);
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
  const usada = Object.values(ctx.db.cols.notasFiscais || {}).find((n) => n.serie === fc.serie && n.ambiente === fc.ambiente && n.numero >= de && n.numero <= ate && ['autorizada', 'cancelada', 'denegada', 'enviando'].includes(n.status));
  if (usada) throw erro('faixa', 'O número ' + usada.numero + ' tem nota ' + usada.status + ' e não pode ser inutilizado.', 409);
  if (fc.provedor && fc.provedor !== 'sefaz') {
    const e = await api.inutilizar(ctx, { cnpj: fc.emitente.cnpj, serie: fc.serie, de, ate, justificativa: semAcentoTexto(just), ambiente: fc.ambiente });
    return registrarInutilizacao(ctx, { serie: fc.serie, de, ate, ambiente: fc.ambiente, protocolo: e.protocolo || '', justificativa: just, arquivo: e.xml ? gravar(ctx, 'inut-' + fc.serie + '-' + de + '-' + ate + '.xml', e.xml) : '' });
  }
  const s = sefazCtx(ctx);
  const F = ctx.fiscal;
  const ano = Number(sefaz.agoraBrasilia().slice(2, 4));
  const inut = F.gerarInutilizacao({ ambiente: s.amb, cUF: '41', ano, cnpj: s.f.emitente.cnpj, modelo: 55, serie: s.f.serie, numeroInicial: de, numeroFinal: ate, justificativa: semAcentoTexto(just) });
  const assinada = F.assinarInutilizacao(inut.xml, s.cred);
  const r = F.lerRetornoInutilizacao(await s.ir('inutilizacao', assinada));
  if (!F.inutilizada(r.cStat)) throw erro('sefaz', 'A SEFAZ recusou a inutilização: ' + r.cStat + ' ' + r.xMotivo, 422);
  const nome = 'inut-' + s.f.serie + '-' + de + '-' + ate + '.xml';
  gravar(ctx, nome, F.montarProcInutilizacao(assinada, r.xml));
  return registrarInutilizacao(ctx, { serie: s.f.serie, de, ate, ambiente: s.amb, protocolo: r.nProt || '', justificativa: just, arquivo: nome });
}
function registrarInutilizacao(ctx, o) {
  const reg = Object.assign({ em: new Date().toISOString() }, o);
  ctx.cfg.fiscal = ctx.cfg.fiscal || {};
  ctx.cfg.fiscal.inutilizadas = (ctx.cfg.fiscal.inutilizadas || []).concat([Object.assign({}, reg)]);
  ctx.gravarConfig();
  for (const n of Object.values(ctx.db.cols.notasFiscais || {})) {
    if (n.status === 'rejeitada' && n.serie === o.serie && n.ambiente === o.ambiente && n.numero >= o.de && n.numero <= o.ate) ctx.aplicar('update', 'notasFiscais', n.id, { inutilizada: true });
  }
  return reg;
}

// números que ficaram para trás sem nota autorizada (rejeitadas ou reservados sem envio), para o botão "Inutilizar"
function numerosPulados(ctx) {
  const f = config(ctx.cfg);
  const notas = Object.values(ctx.db.cols.notasFiscais || {}).filter((n) => n.serie === f.serie && n.ambiente === f.ambiente);
  const ok = new Set(notas.filter((n) => ['autorizada', 'cancelada', 'denegada', 'enviando'].includes(n.status) || n.numeroUsadoFora).map((n) => n.numero));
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

// notas do provedor em processamento: consulta sozinha (chamado a cada minuto pelo servidor)
function acompanhar(ctx) { return api.acompanhar(ctx, dica); }

module.exports = { padrao, config, resumo, salvar, rascunho, emitir, consultarNota, cancelar, cartaCorrecao, inutilizar, numerosPulados, status, danfe, danfePdf, xmlDe, dica, cpfValido, MUNICIPIOS_PR, separarNumero, tipoMovel, acompanhar, proximoSeguro, MODOS };
