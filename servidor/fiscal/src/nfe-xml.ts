/**
 * Gerador do XML da NF-e (modelo 55) e da NFC-e (modelo 65), leiaute 4.00. Só estrutura e totais: as regras de negócio da SEFAZ
 * (compatibilidade NCM/CFOP/CST, rejeições) só se confirmam em homologação. O XML sai sem espaços entre as tags,
 * pronto para a assinatura de `assinarNfe`.
 */
import { createHash } from 'node:crypto';

export interface EnderecoNfe {
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  /** Código IBGE do município (7 dígitos). */
  codMunicipio: string;
  municipio: string;
  uf: string;
  cep: string;
  fone?: string;
}

export interface EmitenteNfe {
  cnpj: string;
  razaoSocial: string;
  fantasia?: string;
  endereco: EnderecoNfe;
  ie: string;
  /** 1 Simples Nacional, 2 Simples (excesso de sublimite), 3 regime normal. */
  crt: 1 | 2 | 3;
}

export interface DestinatarioNfe {
  cnpj?: string;
  cpf?: string;
  /** Obrigatório na NF-e; na NFC-e pode faltar (consumidor identificado só pelo CPF). */
  razaoSocial?: string;
  /** Obrigatório na NF-e; opcional na NFC-e. */
  endereco?: EnderecoNfe;
  /** 1 contribuinte, 2 isento, 9 não contribuinte. */
  indIe: 1 | 2 | 9;
  ie?: string;
  email?: string;
}

export type IcmsNfe =
  | { cst: '00'; origem: number; base: number; aliquota: number; valor: number }
  | { cst: '10'; origem: number; base: number; aliquota: number; valor: number; modBcSt: 4 | 5; mva?: number; baseSt: number; aliquotaSt: number; valorSt: number }
  | { cst: '40' | '41' | '50'; origem: number }
  /** Simples sem destaque: 102 (sem permissão de crédito), 103 (isenção por faixa de receita), 300 (imune), 400 (não tributada). Mesmo grupo ICMSSN102. */
  | { csosn: '102' | '103' | '300' | '400'; origem: number }
  /** Simples com permissão de crédito (LC 123/2006, art. 23): alíquota em fração (0.0256 = 2,56%) e valor do crédito. */
  | { csosn: '101'; origem: number; aliquotaCredito: number; valorCredito: number }
  | { csosn: '201'; origem: number; modBcSt: 4 | 5; mva?: number; baseSt: number; aliquotaSt: number; valorSt: number };

export type PisCofinsNfe =
  | { cst: '01' | '02'; base: number; aliquota: number; valor: number }
  | { cst: '04' | '05' | '06' | '07' | '08' | '09' }
  | { cst: '49' | '99'; base: number; aliquota: number; valor: number };

export type IpiNfe = { cst: '50' | '49' | '99'; enquadramento: string; base: number; aliquota: number; valor: number } | { cst: '51' | '52' | '53' | '54' | '55'; enquadramento: string };

/**
 * IBS e CBS da reforma tributária (LC 214/2025; grupo UB da NT 2025.002). Em 2026 é o ano de teste: CBS 0,9% e IBS 0,1%
 * (estadual), destacados na nota sem cobrança efetiva. Alíquotas em fração (0.009 = 0,9%). A base vem do motor
 * tributário (pré-preenchida e editável); os valores são calculados aqui.
 */
export interface IbsCbsNfe {
  /** CST do IBS/CBS (3 dígitos), ex.: 000 tributação integral. */
  cst: string;
  /** Código de classificação tributária (6 dígitos), ex.: 000001. */
  cClassTrib: string;
  base: number;
  aliquotaIbsUf: number;
  aliquotaIbsMun: number;
  aliquotaCbs: number;
  /** Redução de alíquota em fração (0.6 = 60%), por tributo. */
  reducao?: { ibsUf?: number; ibsMun?: number; cbs?: number };
}

/** Imposto Seletivo (a partir de 2027; atinge bebidas alcoólicas e açucaradas). Ad valorem e, opcionalmente, específico por unidade. */
export interface IsNfe {
  cst: string;
  cClassTrib: string;
  base: number;
  aliquota: number;
  especifico?: { valorPorUnidade: number; unidade: string; quantidade: number };
}

/** Alíquotas do ano de teste (2026): CBS 0,9%, IBS estadual 0,1%, IBS municipal 0%. */
export const ALIQUOTAS_IBS_CBS_2026 = { aliquotaIbsUf: 0.001, aliquotaIbsMun: 0, aliquotaCbs: 0.009 } as const;

export interface LoteNfe {
  lote: string;
  quantidade: number;
  /** AAAA-MM-DD. */
  fabricacao: string;
  validade: string;
}

export interface ItemEmissao {
  codigo: string;
  /** GTIN, ou ausente para "SEM GTIN". */
  gtin?: string;
  descricao: string;
  ncm: string;
  cest?: string;
  /** Código de benefício fiscal da UF (cBenef). SC exige quando o CST indica benefício (isenção, redução, diferimento…); rejeição 930. */
  codigoBeneficio?: string;
  cfop: string;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  frete?: number;
  seguro?: number;
  desconto?: number;
  outras?: number;
  lotes?: LoteNfe[];
  icms: IcmsNfe;
  pis: PisCofinsNfe;
  cofins: PisCofinsNfe;
  ipi?: IpiNfe;
  ibsCbs?: IbsCbsNfe;
  is?: IsNfe;
}

export interface ParcelaNfe {
  numero: number;
  vencimento: string;
  valor: number;
}

export interface CartaoNfe {
  /** true: pagamento integrado ao sistema (TEF/POS integrado); false: maquininha avulsa. */
  integrado: boolean;
  cnpjCredenciadora?: string;
  /** Bandeira (tBand), ex.: 01 Visa, 02 Mastercard. */
  bandeira?: string;
  autorizacao?: string;
}

export interface DadosNfe {
  /** 55 NF-e (padrão) ou 65 NFC-e. */
  modelo?: 55 | 65;
  /** 1 normal (padrão) ou 9 contingência off-line da NFC-e; a contingência exige `contingencia`. */
  tipoEmissao?: 1 | 9;
  /** Entrada em contingência: data e hora (com fuso) e justificativa (15 a 256 caracteres). */
  contingencia?: { inicio: string; justificativa: string };
  /** 1 produção, 2 homologação. */
  ambiente: 1 | 2;
  /** Código IBGE da UF do emitente (SC = 42). */
  cUF: string;
  serie: number;
  numero: number;
  /** Código numérico aleatório de 8 dígitos que compõe a chave. */
  codigoNumerico: string;
  /** Com fuso, ex.: 2026-10-27T10:00:00-03:00. */
  emissao: string;
  naturezaOperacao: string;
  /** 0 entrada, 1 saída. */
  tipoOperacao: 0 | 1;
  /** 1 operação interna, 2 interestadual, 3 exterior. */
  destinoOperacao: 1 | 2 | 3;
  consumidorFinal: 0 | 1;
  /** 1 presencial, 2 internet, 9 outros, 0 não se aplica. */
  presenca: number;
  /**
   * Intermediador (marketplace) da venda não presencial. Sem ele, e com presença 2, 3, 4 ou 9, a nota sai com
   * indIntermed=0 (venda em plataforma própria), que a SEFAZ exige nesses casos (rejeição 434).
   */
  intermediador?: { cnpj: string; idCadastro: string };
  codMunicipioFatoGerador: string;
  versaoAplicativo: string;
  emitente: EmitenteNfe;
  /** Obrigatório na NF-e; opcional na NFC-e. */
  destinatario?: DestinatarioNfe;
  itens: ItemEmissao[];
  /** Vazio = venda à vista. */
  parcelas?: ParcelaNfe[];
  /** Código tPag (ex.: 01 dinheiro, 15 boleto, 17 PIX, 90 sem pagamento). */
  meioPagamento: string;
  /** Valor entregue pelo cliente (NFC-e em dinheiro): a diferença para o total vai em vTroco. */
  valorPago?: number;
  /** Dados do cartão, exigidos pela SEFAZ quando o meio é cartão de crédito (03) ou débito (04). */
  cartao?: CartaoNfe;
  /** 0 emitente, 1 destinatário, 9 sem ocorrência de transporte. */
  modalidadeFrete?: number;
  informacoesComplementares?: string;
  /**
   * Responsável técnico pelo software emissor (a empresa do SGPC). Obrigatório em SC (rejeição 972).
   * `csrt` é o código de segurança que a SEFAZ fornece ao responsável técnico, quando a UF exige.
   */
  responsavelTecnico?: { cnpj: string; contato: string; email: string; fone: string; csrt?: { id: string; codigo: string } };
}

// ---------- utilidades ----------

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const t = (nome: string, v: string | number): string => `<${nome}>${esc(String(v))}</${nome}>`;
const opt = (nome: string, v: string | number | undefined): string => (v === undefined || v === '' ? '' : t(nome, v));
const d2 = (n: number): string => n.toFixed(2);
const d4 = (n: number): string => n.toFixed(4);
const d10 = (n: number): string => {
  const s = n.toFixed(10).replace(/0+$/, '');
  return s.endsWith('.') ? `${s}00` : s.split('.')[1].length < 2 ? `${s}0` : s;
};
const soDigitos = (s: string, n: number, nome: string): string => {
  const x = s.replace(/\D/g, '');
  if (x.length !== n) throw new RangeError(`${nome} deve ter ${n} dígitos`);
  return x;
};
/** CNPJ alfanumérico (NT 2026.004): 12 posições [0-9A-Z] seguidas de 2 dígitos verificadores; aceita pontuação e minúsculas. */
export function normalizarCnpj(s: string, nome: string): string {
  const x = s.replace(/[.\/-]/g, '').toUpperCase();
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(x)) throw new RangeError(`${nome} inválido: esperado 12 caracteres [0-9A-Z] e 2 dígitos verificadores`);
  return x;
}

/** Confere os dois dígitos verificadores do CNPJ (módulo 11; cada caractere vale o código ASCII menos 48, então A=17). */
export function cnpjValido(cnpj: string): boolean {
  const x = normalizarCnpj(cnpj, 'CNPJ');
  const dv = (base: string): number => {
    let soma = 0;
    let peso = 2;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(x.slice(0, 12));
  return d1 === Number(x[12]) && dv(x.slice(0, 12) + d1) === Number(x[13]);
}

const pad = (n: number | string, tam: number): string => String(n).padStart(tam, '0');

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda). */
export function digitoVerificador(chave43: string): number {
  if (!/^[0-9A-Z]{43}$/.test(chave43)) throw new RangeError('a chave sem DV deve ter 43 caracteres [0-9A-Z]');
  let soma = 0;
  let peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) {
    soma += (chave43.charCodeAt(i) - 48) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto === 0 || resto === 1 ? 0 : 11 - resto;
}

export function chaveAcesso(d: Pick<DadosNfe, 'cUF' | 'emissao' | 'serie' | 'numero' | 'codigoNumerico' | 'emitente' | 'modelo' | 'tipoEmissao'>): string {
  const m = /^(\d{4})-(\d{2})-/.exec(d.emissao);
  if (!m) throw new RangeError('emissao inválida');
  const base =
    soDigitos(d.cUF, 2, 'cUF') +
    m[1].slice(2) +
    m[2] +
    normalizarCnpj(d.emitente.cnpj, 'CNPJ do emitente') +
    String(d.modelo ?? 55) +
    pad(d.serie, 3) +
    pad(d.numero, 9) +
    String(d.tipoEmissao ?? 1) +
    soDigitos(d.codigoNumerico, 8, 'codigoNumerico');
  return base + digitoVerificador(base);
}

// ---------- blocos ----------

function endereco(tag: string, e: EnderecoNfe): string {
  return `<${tag}>${t('xLgr', e.logradouro)}${t('nro', e.numero)}${opt('xCpl', e.complemento)}${t('xBairro', e.bairro)}${t('cMun', soDigitos(e.codMunicipio, 7, 'cMun'))}${t('xMun', e.municipio)}${t('UF', e.uf)}${t('CEP', soDigitos(e.cep, 8, 'CEP'))}${t('cPais', '1058')}${t('xPais', 'BRASIL')}${opt('fone', e.fone?.replace(/\D/g, ''))}</${tag}>`;
}

function icms(i: IcmsNfe): string {
  if ('csosn' in i) {
    if (i.csosn === '102' || i.csosn === '103' || i.csosn === '300' || i.csosn === '400') return `<ICMS><ICMSSN102>${t('orig', i.origem)}${t('CSOSN', i.csosn)}</ICMSSN102></ICMS>`;
    if (i.csosn === '101') {
      if (!(i.aliquotaCredito > 0 && i.aliquotaCredito < 1) || !(i.valorCredito >= 0)) throw new RangeError('CSOSN 101 exige a alíquota (entre 0 e 100%) e o valor do crédito do Simples');
      return `<ICMS><ICMSSN101>${t('orig', i.origem)}${t('CSOSN', '101')}${t('pCredSN', d4(i.aliquotaCredito * 100))}${t('vCredICMSSN', d2(i.valorCredito))}</ICMSSN101></ICMS>`;
    }
    return `<ICMS><ICMSSN201>${t('orig', i.origem)}${t('CSOSN', '201')}${t('modBCST', i.modBcSt)}${i.modBcSt === 4 ? opt('pMVAST', i.mva === undefined ? undefined : d4(i.mva * 100)) : ''}${t('vBCST', d2(i.baseSt))}${t('pICMSST', d4(i.aliquotaSt * 100))}${t('vICMSST', d2(i.valorSt))}</ICMSSN201></ICMS>`;
  }
  if (i.cst === '00') return `<ICMS><ICMS00>${t('orig', i.origem)}${t('CST', '00')}${t('modBC', 3)}${t('vBC', d2(i.base))}${t('pICMS', d4(i.aliquota * 100))}${t('vICMS', d2(i.valor))}</ICMS00></ICMS>`;
  if (i.cst === '10')
    return `<ICMS><ICMS10>${t('orig', i.origem)}${t('CST', '10')}${t('modBC', 3)}${t('vBC', d2(i.base))}${t('pICMS', d4(i.aliquota * 100))}${t('vICMS', d2(i.valor))}${t('modBCST', i.modBcSt)}${i.modBcSt === 4 ? opt('pMVAST', i.mva === undefined ? undefined : d4(i.mva * 100)) : ''}${t('vBCST', d2(i.baseSt))}${t('pICMSST', d4(i.aliquotaSt * 100))}${t('vICMSST', d2(i.valorSt))}</ICMS10></ICMS>`;
  return `<ICMS><ICMS40>${t('orig', i.origem)}${t('CST', i.cst)}</ICMS40></ICMS>`;
}

function pisCofins(nome: 'PIS' | 'COFINS', v: PisCofinsNfe): string {
  const [aliq, nt, outr] = nome === 'PIS' ? ['PISAliq', 'PISNT', 'PISOutr'] : ['COFINSAliq', 'COFINSNT', 'COFINSOutr'];
  const p = nome === 'PIS' ? 'pPIS' : 'pCOFINS';
  const val = nome === 'PIS' ? 'vPIS' : 'vCOFINS';
  if (v.cst === '01' || v.cst === '02') return `<${nome}><${aliq}>${t('CST', v.cst)}${t('vBC', d2(v.base))}${t(p, d4(v.aliquota * 100))}${t(val, d2(v.valor))}</${aliq}></${nome}>`;
  if ('base' in v) return `<${nome}><${outr}>${t('CST', v.cst)}${t('vBC', d2(v.base))}${t(p, d4(v.aliquota * 100))}${t(val, d2(v.valor))}</${outr}></${nome}>`;
  return `<${nome}><${nt}>${t('CST', v.cst)}</${nt}></${nome}>`;
}

function ipi(i: IpiNfe | undefined): string {
  if (!i) return '';
  if ('base' in i) return `<IPI>${t('cEnq', i.enquadramento)}<IPITrib>${t('CST', i.cst)}${t('vBC', d2(i.base))}${t('pIPI', d4(i.aliquota * 100))}${t('vIPI', d2(i.valor))}</IPITrib></IPI>`;
  return `<IPI>${t('cEnq', i.enquadramento)}<IPINT>${t('CST', i.cst)}</IPINT></IPI>`;
}

const icmsValor = (i: IcmsNfe): { bc: number; v: number; bcSt: number; st: number } =>
  'csosn' in i
    ? { bc: 0, v: 0, bcSt: i.csosn === '201' ? i.baseSt : 0, st: i.csosn === '201' ? i.valorSt : 0 }
    : i.cst === '00'
      ? { bc: i.base, v: i.valor, bcSt: 0, st: 0 }
      : i.cst === '10'
        ? { bc: i.base, v: i.valor, bcSt: i.baseSt, st: i.valorSt }
        : { bc: 0, v: 0, bcSt: 0, st: 0 };

const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Centavos de base × alíquota (fração, até 8 casas), arredondado meio para cima em inteiros, sem erro de ponto flutuante. */
function centavos(base: number, aliquota: number): number {
  const c = BigInt(Math.round(r2(base) * 100));
  const a = BigInt(Math.round(aliquota * 1e8));
  const e = 100_000_000n;
  return Number((c * a + e / 2n) / e) / 100;
}

/** CSTs do IBS/CBS que o gerador sabe escrever (grupo gIBSCBS). Os demais exigem outros grupos e são recusados. */
export const CST_IBS_CBS_SUPORTADOS = ['000', '200'] as const;

function tribRtc(cst: string, cClass: string, suportados?: readonly string[]): void {
  if (suportados && !suportados.includes(cst)) throw new RangeError(`CST ${cst} do IBS/CBS ainda não é suportado (suportados: ${suportados.join(', ')})`);
  if (!/^\d{3}$/.test(cst)) throw new RangeError('CST do IBS/CBS/IS deve ter 3 dígitos');
  if (!/^\d{6}$/.test(cClass)) throw new RangeError('cClassTrib deve ter 6 dígitos');
}

/** Valores de IBS (UF e município) e CBS de um item, com a redução de alíquota aplicada. */
export function calcularIbsCbs(i: IbsCbsNfe): { ibsUf: number; ibsMun: number; ibs: number; cbs: number; efetiva: { ibsUf: number; ibsMun: number; cbs: number } } {
  if (i.base < 0) throw new RangeError('a base do IBS/CBS não pode ser negativa');
  for (const r of [i.reducao?.ibsUf, i.reducao?.ibsMun, i.reducao?.cbs]) {
    if (r !== undefined && (r < 0 || r > 1)) throw new RangeError('a redução de alíquota deve estar entre 0 e 1');
  }
  // A alíquota efetiva é escrita com 4 casas em percentual (6 em fração); o valor usa exatamente a mesma.
  const ef = (a: number, r = 0): number => Math.round(a * (1 - r) * 1e6) / 1e6;
  const efetiva = { ibsUf: ef(i.aliquotaIbsUf, i.reducao?.ibsUf), ibsMun: ef(i.aliquotaIbsMun, i.reducao?.ibsMun), cbs: ef(i.aliquotaCbs, i.reducao?.cbs) };
  const ibsUf = centavos(i.base, efetiva.ibsUf), ibsMun = centavos(i.base, efetiva.ibsMun), cbs = centavos(i.base, efetiva.cbs);
  return { ibsUf, ibsMun, ibs: r2(ibsUf + ibsMun), cbs, efetiva };
}

const pct = (f: number): string => d4(f * 100);

function ibsCbsXml(i: IbsCbsNfe | undefined): string {
  if (!i) return '';
  tribRtc(i.cst, i.cClassTrib, CST_IBS_CBS_SUPORTADOS);
  const v = calcularIbsCbs(i);
  const red = (r: number | undefined, efet: number): string => (r ? `<gRed>${t('pRedAliq', pct(r))}${t('pAliqEfet', pct(efet))}</gRed>` : '');
  return (
    `<IBSCBS>${t('CST', i.cst)}${t('cClassTrib', i.cClassTrib)}<gIBSCBS>${t('vBC', d2(r2(i.base)))}` +
    `<gIBSUF>${t('pIBSUF', pct(i.aliquotaIbsUf))}${red(i.reducao?.ibsUf, v.efetiva.ibsUf)}${t('vIBSUF', d2(v.ibsUf))}</gIBSUF>` +
    `<gIBSMun>${t('pIBSMun', pct(i.aliquotaIbsMun))}${red(i.reducao?.ibsMun, v.efetiva.ibsMun)}${t('vIBSMun', d2(v.ibsMun))}</gIBSMun>${t('vIBS', d2(v.ibs))}` +
    `<gCBS>${t('pCBS', pct(i.aliquotaCbs))}${red(i.reducao?.cbs, v.efetiva.cbs)}${t('vCBS', d2(v.cbs))}</gCBS></gIBSCBS></IBSCBS>`
  );
}

export function calcularIs(i: IsNfe): number {
  if (i.especifico && !(i.especifico.quantidade > 0)) throw new RangeError('a quantidade do IS específico deve ser maior que zero');
  const adValorem = centavos(i.base, Math.round(i.aliquota * 1e6) / 1e6);
  const esp = i.especifico ? r2(Math.round(i.especifico.valorPorUnidade * 1e4) / 1e4 * i.especifico.quantidade) : 0;
  return r2(adValorem + esp);
}

function isXml(i: IsNfe | undefined): string {
  if (!i) return '';
  tribRtc(i.cst, i.cClassTrib);
  const e = i.especifico;
  return `<IS>${t('CSTIS', i.cst)}${t('cClassTribIS', i.cClassTrib)}${t('vBCIS', d2(i.base))}${t('pIS', pct(i.aliquota))}${e ? `${t('adRemIS', d4(e.valorPorUnidade))}${t('uTrib', e.unidade)}${t('qTrib', e.quantidade.toFixed(4))}` : ''}${t('vIS', d2(calcularIs(i)))}</IS>`;
}

function respTec(r: DadosNfe['responsavelTecnico'], chave: string): string {
  if (!r) return '';
  const csrt = r.csrt
    ? `${t('idCSRT', r.csrt.id.padStart(2, '0'))}${t('hashCSRT', createHash('sha1').update(r.csrt.codigo + chave).digest('base64'))}`
    : '';
  return `<infRespTec>${t('CNPJ', normalizarCnpj(r.cnpj, 'CNPJ do responsável técnico'))}${t('xContato', r.contato)}${t('email', r.email)}${t('fone', r.fone.replace(/\D/g, ''))}${csrt}</infRespTec>`;
}

/** Regras da NFC-e que o XSD não pega e que a SEFAZ rejeita. */
function validarNfce(d: DadosNfe): void {
  if (d.consumidorFinal !== 1) throw new RangeError('NFC-e é sempre para consumidor final (indFinal 1)');
  if (![1, 4, 5].includes(d.presenca)) throw new RangeError('NFC-e só admite venda presencial (1), entrega em domicílio (4) ou presencial fora do estabelecimento (5)');
  if (d.destinoOperacao !== 1) throw new RangeError('NFC-e é só para operação interna (idDest 1)');
  if (d.tipoOperacao !== 1) throw new RangeError('NFC-e é só de saída');
  if (d.parcelas?.length) throw new RangeError('NFC-e não leva grupo de cobrança (parcelas)');
  if (d.destinatario && d.destinatario.indIe !== 9) throw new RangeError('na NFC-e o destinatário é sempre não contribuinte (indIEDest 9)');
  if (d.presenca === 4 && !d.destinatario?.endereco) throw new RangeError('NFC-e com entrega em domicílio exige o endereço do destinatário');
  for (const it of d.itens) if (!it.cfop.startsWith('5')) throw new RangeError(`NFC-e só admite CFOP de operação interna (item ${it.codigo})`);
}

/** Gera o XML (não assinado) e devolve também a chave de acesso e os totais calculados. */
export function gerarXmlNfe(d: DadosNfe): { xml: string; chave: string; vNF: number } {
  if (d.itens.length === 0 || d.itens.length > 990) throw new RangeError('a NF-e aceita de 1 a 990 itens');
  const chave = chaveAcesso(d);
  const cDV = chave.slice(-1);
  const emit = d.emitente;
  const dest = d.destinatario;
  const nfce = d.modelo === 65;
  const tpEmis = d.tipoEmissao ?? 1;
  if (nfce) validarNfce(d);
  else {
    if (!dest || !dest.razaoSocial || !dest.endereco) throw new RangeError('a NF-e exige destinatário com nome e endereço');
    if (tpEmis !== 1) throw new RangeError('contingência off-line (tpEmis 9) é só da NFC-e');
  }
  if (dest && !dest.cnpj === !dest.cpf) throw new RangeError('informe CNPJ ou CPF do destinatário');
  if (tpEmis !== 1 && !d.contingencia) throw new RangeError('emissão em contingência exige data de entrada e justificativa');
  const homolog = d.ambiente === 2;

  let vBCIBSCBS = 0, vIBSUF = 0, vIBSMun = 0, vCBS = 0, vIS = 0, temIbsCbs = false, temIs = false;
  let vProd = 0, vFrete = 0, vSeg = 0, vDesc = 0, vOutro = 0, vIPI = 0, vPIS = 0, vCOFINS = 0, vBC = 0, vICMS = 0, vBCST = 0, vST = 0;
  const dets = d.itens.map((it, idx) => {
    const prodTotal = r2(it.quantidade * it.valorUnitario);
    const frete = it.frete ?? 0, seguro = it.seguro ?? 0, desc = it.desconto ?? 0, outras = it.outras ?? 0;
    vProd += prodTotal; vFrete += frete; vSeg += seguro; vDesc += desc; vOutro += outras;
    const iv = icmsValor(it.icms);
    vBC += iv.bc; vICMS += iv.v; vBCST += iv.bcSt; vST += iv.st;
    vIPI += it.ipi && 'valor' in it.ipi ? it.ipi.valor : 0;
    vPIS += 'valor' in it.pis ? it.pis.valor : 0;
    vCOFINS += 'valor' in it.cofins ? it.cofins.valor : 0;
    if (it.ibsCbs) {
      const v = calcularIbsCbs(it.ibsCbs);
      temIbsCbs = true; vBCIBSCBS += r2(it.ibsCbs.base); vIBSUF += v.ibsUf; vIBSMun += v.ibsMun; vCBS += v.cbs;
    }
    if (it.is) { temIs = true; vIS += calcularIs(it.is); }
    const descricao = idx === 0 && homolog ? 'NOTA FISCAL EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL' : it.descricao;
    const rastro = (it.lotes ?? [])
      .map((l) => `<rastro>${t('nLote', l.lote)}${t('qLote', l.quantidade.toFixed(3))}${t('dFab', l.fabricacao)}${t('dVal', l.validade)}</rastro>`)
      .join('');
    const gtin = it.gtin ?? 'SEM GTIN';
    const prod =
      `<prod>${t('cProd', it.codigo)}${t('cEAN', gtin)}${t('xProd', descricao)}${t('NCM', soDigitos(it.ncm, 8, 'NCM'))}${opt('CEST', it.cest)}${opt('cBenef', it.codigoBeneficio)}${t('CFOP', it.cfop)}${t('uCom', it.unidade)}` +
      `${t('qCom', it.quantidade.toFixed(4))}${t('vUnCom', d10(it.valorUnitario))}${t('vProd', d2(prodTotal))}${t('cEANTrib', gtin)}${t('uTrib', it.unidade)}${t('qTrib', it.quantidade.toFixed(4))}${t('vUnTrib', d10(it.valorUnitario))}` +
      `${frete ? t('vFrete', d2(frete)) : ''}${seguro ? t('vSeg', d2(seguro)) : ''}${desc ? t('vDesc', d2(desc)) : ''}${outras ? t('vOutro', d2(outras)) : ''}${t('indTot', 1)}${rastro}</prod>`;
    return `<det nItem="${idx + 1}">${prod}<imposto>${icms(it.icms)}${ipi(it.ipi)}${pisCofins('PIS', it.pis)}${pisCofins('COFINS', it.cofins)}${isXml(it.is)}${ibsCbsXml(it.ibsCbs)}</imposto></det>`;
  });

  const vNF = r2(vProd + vST + vFrete + vSeg + vOutro + vIPI - vDesc);
  const total =
    `<total><ICMSTot>${t('vBC', d2(vBC))}${t('vICMS', d2(vICMS))}${t('vICMSDeson', '0.00')}${t('vFCP', '0.00')}${t('vBCST', d2(vBCST))}${t('vST', d2(vST))}${t('vFCPST', '0.00')}${t('vFCPSTRet', '0.00')}` +
    `${t('vProd', d2(vProd))}${t('vFrete', d2(vFrete))}${t('vSeg', d2(vSeg))}${t('vDesc', d2(vDesc))}${t('vII', '0.00')}${t('vIPI', d2(vIPI))}${t('vIPIDevol', '0.00')}${t('vPIS', d2(vPIS))}${t('vCOFINS', d2(vCOFINS))}${t('vOutro', d2(vOutro))}${t('vNF', d2(vNF))}</ICMSTot>` +
    `${temIs ? `<ISTot>${t('vIS', d2(vIS))}</ISTot>` : ''}` +
    `${temIbsCbs ? `<IBSCBSTot>${t('vBCIBSCBS', d2(vBCIBSCBS))}<gIBS><gIBSUF>${t('vDif', '0.00')}${t('vDevTrib', '0.00')}${t('vIBSUF', d2(vIBSUF))}</gIBSUF><gIBSMun>${t('vDif', '0.00')}${t('vDevTrib', '0.00')}${t('vIBSMun', d2(vIBSMun))}</gIBSMun>${t('vIBS', d2(vIBSUF + vIBSMun))}${t('vCredPres', '0.00')}${t('vCredPresCondSus', '0.00')}</gIBS><gCBS>${t('vDif', '0.00')}${t('vDevTrib', '0.00')}${t('vCBS', d2(vCBS))}${t('vCredPres', '0.00')}${t('vCredPresCondSus', '0.00')}</gCBS></IBSCBSTot>` : ''}</total>`;

  const parcelas = d.parcelas ?? [];
  if (parcelas.length && r2(parcelas.reduce((s, p) => s + p.valor, 0)) !== vNF) throw new RangeError('a soma das parcelas difere do valor da nota');
  const cobr = parcelas.length
    ? `<cobr><fat>${t('nFat', pad(d.numero, 9))}${t('vOrig', d2(vNF))}${t('vLiq', d2(vNF))}</fat>${parcelas.map((p) => `<dup>${t('nDup', pad(p.numero, 3))}${t('dVenc', p.vencimento)}${t('vDup', d2(p.valor))}</dup>`).join('')}</cobr>`
    : '';
  const vPag = d.meioPagamento === '90' ? 0 : r2(d.valorPago ?? vNF);
  if (vPag < (d.meioPagamento === '90' ? 0 : vNF)) throw new RangeError('valor pago menor que o total da nota');
  const vTroco = r2(vPag - (d.meioPagamento === '90' ? 0 : vNF));
  if (['03', '04'].includes(d.meioPagamento) && !d.cartao) throw new RangeError('pagamento com cartão exige os dados do cartão (tpIntegra)');
  const card = d.cartao
    ? `<card>${t('tpIntegra', d.cartao.integrado ? 1 : 2)}${d.cartao.cnpjCredenciadora ? t('CNPJ', normalizarCnpj(d.cartao.cnpjCredenciadora, 'CNPJ da credenciadora')) : ''}${opt('tBand', d.cartao.bandeira)}${opt('cAut', d.cartao.autorizacao)}</card>`
    : '';
  const pag = `<pag><detPag>${t('indPag', parcelas.length ? 1 : 0)}${t('tPag', d.meioPagamento)}${t('vPag', d2(vPag))}${card}</detPag>${vTroco > 0 ? t('vTroco', d2(vTroco)) : ''}</pag>`;

  let destXml = '';
  if (dest) {
    const destDoc = dest.cnpj ? t('CNPJ', normalizarCnpj(dest.cnpj, 'CNPJ do destinatário')) : t('CPF', soDigitos(dest.cpf!, 11, 'CPF do destinatário'));
    const nome = homolog ? 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL' : dest.razaoSocial;
    destXml =
      `<dest>${destDoc}${opt('xNome', nome)}${dest.endereco ? endereco('enderDest', dest.endereco) : ''}${t('indIEDest', dest.indIe)}${dest.indIe === 1 ? opt('IE', dest.ie?.replace(/\D/g, '')) : ''}${opt('email', dest.email)}</dest>`;
  }
  const contingencia = tpEmis !== 1 ? `${t('dhCont', d.contingencia!.inicio)}${t('xJust', d.contingencia!.justificativa)}` : '';

  const xml =
    `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe${chave}" versao="4.00">` +
    `<ide>${t('cUF', d.cUF)}${t('cNF', d.codigoNumerico)}${t('natOp', d.naturezaOperacao)}${t('mod', d.modelo ?? 55)}${t('serie', d.serie)}${t('nNF', d.numero)}${t('dhEmi', d.emissao)}${t('tpNF', d.tipoOperacao)}${t('idDest', d.destinoOperacao)}${t('cMunFG', soDigitos(d.codMunicipioFatoGerador, 7, 'cMunFG'))}` +
    `${t('tpImp', nfce ? 4 : 1)}${t('tpEmis', tpEmis)}${t('cDV', cDV)}${t('tpAmb', d.ambiente)}${t('finNFe', 1)}${t('indFinal', d.consumidorFinal)}${t('indPres', d.presenca)}${[2, 3, 4, 9].includes(d.presenca) || d.intermediador ? t('indIntermed', d.intermediador ? 1 : 0) : ''}${t('procEmi', 0)}${t('verProc', d.versaoAplicativo)}${contingencia}</ide>` +
    `<emit>${t('CNPJ', normalizarCnpj(emit.cnpj, 'CNPJ do emitente'))}${t('xNome', emit.razaoSocial)}${opt('xFant', emit.fantasia)}${endereco('enderEmit', emit.endereco)}${t('IE', /^isento$/i.test(emit.ie.trim()) ? 'ISENTO' : emit.ie.replace(/\D/g, ''))}${t('CRT', emit.crt)}</emit>` +
    `${destXml}${dets.join('')}${total}<transp>${t('modFrete', d.modalidadeFrete ?? 9)}</transp>${cobr}${pag}${d.intermediador ? `<infIntermed>${t('CNPJ', normalizarCnpj(d.intermediador.cnpj, 'CNPJ do intermediador'))}${t('idCadIntTran', d.intermediador.idCadastro)}</infIntermed>` : ''}` +
    `${d.informacoesComplementares ? `<infAdic>${t('infCpl', d.informacoesComplementares)}</infAdic>` : ''}${respTec(d.responsavelTecnico, chave)}</infNFe></NFe>`;
  return { xml, chave, vNF };
}
