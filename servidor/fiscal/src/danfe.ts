/**
 * DANFE da NF-e (A4, retrato) e DANFE NFC-e (cupom de 80 mm) em HTML autônomo, sem dependências. O HTML vira PDF no
 * navegador ou em qualquer conversor (bin/danfe.ts usa o Chromium quando existe). O layout segue os blocos do Manual de
 * Orientação do Contribuinte; a conferência final do leiaute (DANFE é documento auxiliar) fica para a validação fiscal.
 */
import { code128cSvg } from './barcode.ts';
import { qrSvg } from './qrcode.ts';

const tag = (xml: string, nome: string): string | undefined => new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`).exec(xml)?.[1];
const dec = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!);
const txt = (xml: string | undefined, nome: string): string => dec(tag(xml ?? '', nome) ?? '').trim();
const num = (xml: string | undefined, nome: string): number => Number(txt(xml, nome) || 0);
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface DanfeItem {
  codigo: string;
  descricao: string;
  ncm: string;
  /** CST ou CSOSN do ICMS, com a origem na frente (ex.: 000). */
  cst: string;
  cfop: string;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  valor: number;
  desconto: number;
  baseIcms: number;
  icms: number;
  aliquotaIcms: number;
  ipi: number;
  aliquotaIpi: number;
}

export interface DanfeParte {
  nome: string;
  documento: string;
  ie: string;
  endereco: string;
  bairro: string;
  municipio: string;
  uf: string;
  cep: string;
  fone: string;
}

export interface Danfe {
  modelo: 55 | 65;
  chave: string;
  numero: string;
  serie: string;
  naturezaOperacao: string;
  emissao: string;
  saida: string;
  /** 0 entrada, 1 saída. */
  tipoOperacao: number;
  homologacao: boolean;
  /** 1 normal, 9 contingência off-line da NFC-e etc. */
  tipoEmissao: number;
  contingencia?: { inicio: string; justificativa: string };
  protocolo?: { numero: string; data: string; cStat: string };
  emitente: DanfeParte & { fantasia: string };
  destinatario?: DanfeParte;
  itens: DanfeItem[];
  totais: Record<'baseIcms' | 'icms' | 'baseSt' | 'st' | 'produtos' | 'frete' | 'seguro' | 'desconto' | 'outras' | 'ipi' | 'pis' | 'cofins' | 'nota', number>;
  transporte: { modalidade: number; transportadora: string };
  pagamentos: Array<{ meio: string; valor: number }>;
  troco: number;
  duplicatas: Array<{ numero: string; vencimento: string; valor: number }>;
  informacoes: string;
  qrCode?: string;
  urlChave?: string;
}

const MEIOS: Record<string, string> = {
  '01': 'Dinheiro', '02': 'Cheque', '03': 'Cartão de crédito', '04': 'Cartão de débito', '05': 'Crédito loja', '10': 'Vale alimentação', '11': 'Vale refeição', '12': 'Vale presente',
  '13': 'Vale combustível', '15': 'Boleto bancário', '16': 'Depósito bancário', '17': 'PIX', '18': 'Transferência', '19': 'Programa de fidelidade', '90': 'Sem pagamento', '99': 'Outros',
};
const MODALIDADES = ['0 - Emitente', '1 - Destinatário', '2 - Terceiros', '3 - Próprio (remetente)', '4 - Próprio (destinatário)', '9 - Sem frete'];

function parte(xml: string, grupo: 'emit' | 'dest', ender: string): DanfeParte {
  const g = tag(xml, grupo) ?? '';
  const e = tag(g, ender) ?? '';
  return {
    nome: txt(g, 'xNome'),
    documento: txt(g, 'CNPJ') || txt(g, 'CPF'),
    ie: txt(g, 'IE'),
    endereco: [txt(e, 'xLgr'), txt(e, 'nro'), txt(e, 'xCpl')].filter(Boolean).join(', '),
    bairro: txt(e, 'xBairro'),
    municipio: txt(e, 'xMun'),
    uf: txt(e, 'UF'),
    cep: txt(e, 'CEP'),
    fone: txt(e, 'fone'),
  };
}

/** Lê uma NF-e ou NFC-e (com ou sem protocolo, no formato nfeProc ou só NFe) e devolve o que o DANFE precisa. */
export function lerDanfe(xml: string): Danfe {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('XML recusado: DOCTYPE/ENTITY');
  const limpo = xml.replace(/<(\/?)[A-Za-z0-9_]+:/g, '<$1');
  const inf = /<infNFe(?:\s[^>]*)?>([\s\S]*?)<\/infNFe>/.exec(limpo)?.[1];
  const chave = /<infNFe[^>]*\sId="NFe([0-9A-Z]{44})"/.exec(limpo)?.[1];
  if (!inf || !chave) throw new Error('NF-e inválida: infNFe com Id não encontrado');
  const ide = tag(inf, 'ide') ?? '';
  const tot = tag(tag(inf, 'total') ?? '', 'ICMSTot') ?? '';
  const prot = /<protNFe[\s\S]*?<\/protNFe>/.exec(limpo)?.[0];
  const supl = /<infNFeSupl>([\s\S]*?)<\/infNFeSupl>/.exec(limpo)?.[1];
  const dest = tag(inf, 'dest');
  const modelo = num(ide, 'mod') === 65 ? 65 : 55;
  const itens = [...inf.matchAll(/<det\s[^>]*>([\s\S]*?)<\/det>/g)].map((m) => {
    const d = m[1];
    const prod = tag(d, 'prod') ?? '';
    const imp = tag(d, 'imposto') ?? '';
    const icms = tag(imp, 'ICMS') ?? '';
    const ipi = tag(imp, 'IPI') ?? '';
    return {
      codigo: txt(prod, 'cProd'), descricao: txt(prod, 'xProd'), ncm: txt(prod, 'NCM'), cfop: txt(prod, 'CFOP'), unidade: txt(prod, 'uCom'),
      cst: txt(icms, 'orig') + (txt(icms, 'CST') || txt(icms, 'CSOSN')),
      quantidade: num(prod, 'qCom'), valorUnitario: num(prod, 'vUnCom'), valor: num(prod, 'vProd'), desconto: num(prod, 'vDesc'),
      baseIcms: num(icms, 'vBC'), icms: num(icms, 'vICMS'), aliquotaIcms: num(icms, 'pICMS'), ipi: num(ipi, 'vIPI'), aliquotaIpi: num(ipi, 'pIPI'),
    };
  });
  const pag = tag(inf, 'pag') ?? '';
  return {
    modelo,
    chave,
    numero: txt(ide, 'nNF'),
    serie: txt(ide, 'serie'),
    naturezaOperacao: txt(ide, 'natOp'),
    emissao: txt(ide, 'dhEmi'),
    saida: txt(ide, 'dhSaiEnt'),
    tipoOperacao: num(ide, 'tpNF'),
    homologacao: txt(ide, 'tpAmb') === '2',
    tipoEmissao: num(ide, 'tpEmis') || 1,
    contingencia: txt(ide, 'dhCont') ? { inicio: txt(ide, 'dhCont'), justificativa: txt(ide, 'xJust') } : undefined,
    protocolo: prot ? { numero: txt(prot, 'nProt'), data: txt(prot, 'dhRecbto'), cStat: txt(prot, 'cStat') } : undefined,
    emitente: { ...parte(inf, 'emit', 'enderEmit'), fantasia: txt(tag(inf, 'emit'), 'xFant') },
    destinatario: dest ? parte(inf, 'dest', 'enderDest') : undefined,
    itens,
    totais: {
      baseIcms: num(tot, 'vBC'), icms: num(tot, 'vICMS'), baseSt: num(tot, 'vBCST'), st: num(tot, 'vST'), produtos: num(tot, 'vProd'), frete: num(tot, 'vFrete'), seguro: num(tot, 'vSeg'),
      desconto: num(tot, 'vDesc'), outras: num(tot, 'vOutro'), ipi: num(tot, 'vIPI'), pis: num(tot, 'vPIS'), cofins: num(tot, 'vCOFINS'), nota: num(tot, 'vNF'),
    },
    transporte: { modalidade: num(tag(inf, 'transp'), 'modFrete'), transportadora: txt(tag(tag(inf, 'transp') ?? '', 'transporta'), 'xNome') },
    pagamentos: [...pag.matchAll(/<detPag>([\s\S]*?)<\/detPag>/g)].map((m) => ({ meio: txt(m[1], 'tPag'), valor: num(m[1], 'vPag') })),
    troco: num(pag, 'vTroco'),
    duplicatas: [...(tag(inf, 'cobr') ?? '').matchAll(/<dup>([\s\S]*?)<\/dup>/g)].map((m) => ({ numero: txt(m[1], 'nDup'), vencimento: txt(m[1], 'dVenc'), valor: num(m[1], 'vDup') })),
    informacoes: txt(tag(inf, 'infAdic'), 'infCpl'),
    qrCode: supl ? txt(supl, 'qrCode') : undefined,
    urlChave: supl ? txt(supl, 'urlChave') : undefined,
  };
}

// ---------- formatação ----------
const brl = (n: number): string => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtd = (n: number): string => n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
const data = (iso: string): string => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
const dataHora = (iso: string): string => (iso ? `${data(iso)} ${iso.slice(11, 19)}` : '');
const fmtDoc = (d: string): string => (d.length === 14 && /^\d+$/.test(d) ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d);
const fmtChave = (c: string): string => c.replace(/(.{4})/g, '$1 ').trim();
const autorizada = (d: Danfe): boolean => !!d.protocolo && ['100', '150'].includes(d.protocolo.cStat);

const BASE_CSS = `*{box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff}`;

// ---------- DANFE da NF-e (A4) ----------
const campo = (rot: string, valor: string, extra = ''): string => `<div class="c ${extra}"><span>${esc(rot)}</span><b>${valor}</b></div>`;

export function danfeNfeHtml(d: Danfe): string {
  if (d.modelo !== 55) throw new Error('use danfeNfceHtml para a NFC-e');
  const e = d.emitente;
  const dest = d.destinatario;
  const aviso = d.homologacao ? 'SEM VALOR FISCAL — AMBIENTE DE HOMOLOGAÇÃO' : !autorizada(d) ? 'SEM VALOR FISCAL — NF-e SEM AUTORIZAÇÃO DE USO' : '';
  const itens = d.itens
    .map((i) => `<tr><td>${esc(i.codigo)}</td><td class="d">${esc(i.descricao)}</td><td>${esc(i.ncm)}</td><td>${esc(i.cst)}</td><td>${esc(i.cfop)}</td><td>${esc(i.unidade)}</td><td class="n">${qtd(i.quantidade)}</td><td class="n">${brl(i.valorUnitario)}</td><td class="n">${brl(i.valor)}</td><td class="n">${brl(i.desconto)}</td><td class="n">${brl(i.baseIcms)}</td><td class="n">${brl(i.icms)}</td><td class="n">${brl(i.ipi)}</td><td class="n">${i.aliquotaIcms ? brl(i.aliquotaIcms) : ''}</td><td class="n">${i.aliquotaIpi ? brl(i.aliquotaIpi) : ''}</td></tr>`)
    .join('');
  const t = d.totais;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>DANFE ${esc(d.numero)}</title><style>${BASE_CSS}
@page{size:A4;margin:8mm}.p{width:194mm;margin:0 auto;font-size:7.5pt}.g{display:flex;border:1px solid #000;margin-top:-1px}.c{flex:1;padding:1px 3px;border-left:1px solid #000;min-height:8mm}.c:first-child{border-left:0}.c span{display:block;font-size:5.5pt;text-transform:uppercase}.c b{font-weight:600;font-size:8pt;word-break:break-word}
h2{font-size:6.5pt;margin:6px 0 1px;text-transform:uppercase}table{border-collapse:collapse;width:100%;font-size:6.5pt}th,td{border:1px solid #000;padding:1px 2px}th{font-size:5.5pt;text-transform:uppercase;background:#eee}td.n{text-align:right}td.d{text-align:left;width:34%}.t{font-size:12pt;text-align:center}.aviso{border:2px solid #000;text-align:center;font-weight:700;font-size:11pt;padding:4px;margin:4px 0}.bc svg{width:100%;height:11mm;display:block}.w{flex:2}
</style></head><body><div class="p">${aviso ? `<div class="aviso">${aviso}</div>` : ''}
<div class="g"><div class="c w"><span>Recebemos de ${esc(e.nome)} os produtos e serviços constantes da nota fiscal indicada ao lado</span><b>&nbsp;</b></div><div class="c" style="flex:.8;text-align:center"><span>NF-e</span><b>Nº ${esc(d.numero)} — Série ${esc(d.serie)}</b></div></div>
<div class="g"><div class="c">${campo('Data de recebimento', '&nbsp;')}</div><div class="c w">${campo('Identificação e assinatura do recebedor', '&nbsp;')}</div></div>
<div class="g" style="margin-top:6px"><div class="c w" style="flex:2.2"><b style="font-size:10pt">${esc(e.nome)}</b><br>${esc(e.endereco)} — ${esc(e.bairro)}<br>${esc(e.municipio)}/${esc(e.uf)} — CEP ${esc(e.cep)}${e.fone ? ` — Fone ${esc(e.fone)}` : ''}</div>
<div class="c t" style="flex:1.2"><b style="font-size:14pt">DANFE</b><br><span style="font-size:6pt;text-transform:none">Documento Auxiliar da Nota Fiscal Eletrônica</span><br><span style="font-size:7pt">${d.tipoOperacao ? '1 - SAÍDA' : '0 - ENTRADA'}</span><br><b>Nº ${esc(d.numero)}</b><br><span style="font-size:7pt">Série ${esc(d.serie)}</span></div>
<div class="c" style="flex:2"><div class="bc">${code128cSvg(d.chave, { altura: 40 })}</div><span>Chave de acesso</span><b>${esc(fmtChave(d.chave))}</b></div></div>
<div class="g">${campo('Natureza da operação', esc(d.naturezaOperacao), 'w')}${campo('Protocolo de autorização de uso', d.protocolo ? `${esc(d.protocolo.numero)} — ${esc(dataHora(d.protocolo.data))}` : '—', 'w')}</div>
<div class="g">${campo('Inscrição estadual', esc(e.ie))}${campo('CNPJ', esc(fmtDoc(e.documento)))}</div>
<h2>Destinatário / remetente</h2>
<div class="g">${campo('Nome / razão social', esc(dest?.nome ?? ''), 'w')}${campo('CNPJ / CPF', esc(fmtDoc(dest?.documento ?? '')))}${campo('Data da emissão', esc(data(d.emissao)))}</div>
<div class="g">${campo('Endereço', esc(dest?.endereco ?? ''), 'w')}${campo('Bairro', esc(dest?.bairro ?? ''))}${campo('CEP', esc(dest?.cep ?? ''))}${campo('Data da saída', esc(data(d.saida)))}</div>
<div class="g">${campo('Município', esc(dest?.municipio ?? ''), 'w')}${campo('UF', esc(dest?.uf ?? ''))}${campo('Inscrição estadual', esc(dest?.ie ?? ''))}${campo('Hora da saída', esc(d.saida.slice(11, 19)))}</div>
${d.duplicatas.length ? `<h2>Fatura / duplicatas</h2><div class="g" style="flex-wrap:wrap">${d.duplicatas.map((p) => campo(`Dup. ${p.numero} — venc. ${data(p.vencimento)}`, `R$ ${brl(p.valor)}`)).join('')}</div>` : ''}
<h2>Cálculo do imposto</h2>
<div class="g">${campo('Base de cálc. ICMS', brl(t.baseIcms))}${campo('Valor do ICMS', brl(t.icms))}${campo('Base de cálc. ICMS ST', brl(t.baseSt))}${campo('Valor do ICMS ST', brl(t.st))}${campo('Valor total dos produtos', brl(t.produtos))}</div>
<div class="g">${campo('Valor do frete', brl(t.frete))}${campo('Valor do seguro', brl(t.seguro))}${campo('Desconto', brl(t.desconto))}${campo('Outras despesas', brl(t.outras))}${campo('Valor do IPI', brl(t.ipi))}${campo('Valor total da nota', brl(t.nota))}</div>
<h2>Transportador / volumes</h2>
<div class="g">${campo('Nome / razão social', esc(d.transporte.transportadora), 'w')}${campo('Frete por conta', esc(MODALIDADES.find((m) => m.startsWith(String(d.transporte.modalidade))) ?? ''))}</div>
<h2>Dados dos produtos / serviços</h2>
<table><thead><tr><th>Código</th><th>Descrição</th><th>NCM</th><th>CST</th><th>CFOP</th><th>UN</th><th>Qtde</th><th>V. unit.</th><th>V. total</th><th>V. desc.</th><th>BC ICMS</th><th>V. ICMS</th><th>V. IPI</th><th>% ICMS</th><th>% IPI</th></tr></thead><tbody>${itens}</tbody></table>
<h2>Dados adicionais</h2>
<div class="g"><div class="c" style="min-height:18mm"><span>Informações complementares</span><b>${esc(d.informacoes)}</b></div></div>
</div></body></html>`;
}

// ---------- DANFE NFC-e (cupom) ----------
export function danfeNfceHtml(d: Danfe, opcoes: { larguraMm?: number } = {}): string {
  if (d.modelo !== 65) throw new Error('use danfeNfeHtml para a NF-e');
  const larg = opcoes.larguraMm ?? 80;
  const e = d.emitente;
  const contingencia = d.tipoEmissao === 9;
  const avisos: string[] = [];
  if (d.homologacao) avisos.push('EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO — SEM VALOR FISCAL');
  if (contingencia) avisos.push('EMITIDA EM CONTINGÊNCIA<br>Pendente de autorização');
  const linhas = d.itens
    .map((i, k) => `<tr><td>${String(k + 1).padStart(3, '0')} ${esc(i.codigo)}</td><td colspan="3">${esc(i.descricao)}</td></tr><tr class="v"><td></td><td class="n">${qtd(i.quantidade)} ${esc(i.unidade)}</td><td class="n">x ${brl(i.valorUnitario)}</td><td class="n">${brl(i.valor)}</td></tr>`)
    .join('');
  const desc = d.totais.desconto ? `<div class="l"><span>Desconto R$</span><span>${brl(d.totais.desconto)}</span></div>` : '';
  const pagamentos = d.pagamentos.filter((p) => p.meio !== '90').map((p) => `<div class="l"><span>${esc(MEIOS[p.meio] ?? p.meio)}</span><span>${brl(p.valor)}</span></div>`).join('');
  const consumidor = d.destinatario?.documento ? `CONSUMIDOR — ${d.destinatario.documento.length === 11 ? 'CPF' : 'CNPJ'} ${esc(fmtDoc(d.destinatario.documento))}${d.destinatario.nome ? `<br>${esc(d.destinatario.nome)}` : ''}` : 'CONSUMIDOR NÃO IDENTIFICADO';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>DANFE NFC-e ${esc(d.numero)}</title><style>${BASE_CSS}
@page{size:${larg}mm auto;margin:3mm}.p{width:${larg - 6}mm;margin:0 auto;font-size:8pt;line-height:1.25}.c{text-align:center}.s{border-top:1px dashed #000;margin:4px 0}table{width:100%;border-collapse:collapse;font-size:7.5pt}td{padding:0 1px;vertical-align:top}td.n{text-align:right;white-space:nowrap}.l{display:flex;justify-content:space-between}.t{font-weight:700;font-size:10pt}.av{border:1px solid #000;font-weight:700;text-align:center;padding:2px;margin:3px 0}.q svg{width:38mm;height:38mm}.ch{font-size:7pt;word-break:break-all}
</style></head><body><div class="p">
<div class="c"><b>${esc(e.nome)}</b><br>CNPJ ${esc(fmtDoc(e.documento))}${e.ie ? ` — IE ${esc(e.ie)}` : ''}<br>${esc(e.endereco)}, ${esc(e.bairro)}<br>${esc(e.municipio)}/${esc(e.uf)}${e.fone ? ` — ${esc(e.fone)}` : ''}</div>
<div class="s"></div><div class="c"><b>DANFE NFC-e — Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</b></div>
${avisos.map((a) => `<div class="av">${a}</div>`).join('')}<div class="s"></div>
<table><thead><tr><td>Cód.</td><td colspan="3">Descrição</td></tr></thead><tbody>${linhas}</tbody></table><div class="s"></div>
<div class="l"><span>Qtde total de itens</span><span>${d.itens.length}</span></div>
<div class="l"><span>Valor total R$</span><span>${brl(d.totais.produtos)}</span></div>${desc}
<div class="l t"><span>Valor a pagar R$</span><span>${brl(d.totais.nota)}</span></div>
<div class="s"></div><div class="l"><b>Forma de pagamento</b><b>Valor pago R$</b></div>${pagamentos}${d.troco ? `<div class="l"><span>Troco R$</span><span>${brl(d.troco)}</span></div>` : ''}
<div class="s"></div><div class="c"><b>Número ${esc(d.numero)} Série ${esc(d.serie)}</b><br>Emissão ${esc(dataHora(d.emissao))}${contingencia ? ' — via consumidor' : ''}<br>${d.urlChave ? `Consulte pela Chave de Acesso em<br>${esc(d.urlChave)}<br>` : ''}<span class="ch">${esc(fmtChave(d.chave))}</span></div>
<div class="s"></div><div class="c">${consumidor}</div>
<div class="s"></div>${d.qrCode ? `<div class="c q">${qrSvg(d.qrCode, { modulo: 3 })}</div>` : ''}
<div class="c">${autorizada(d) && d.protocolo ? `Protocolo de autorização: ${esc(d.protocolo.numero)}<br>Data de autorização ${esc(dataHora(d.protocolo.data))}` : contingencia ? '' : 'NFC-e sem autorização de uso'}</div>
${d.informacoes ? `<div class="s"></div><div>${esc(d.informacoes)}</div>` : ''}
</div></body></html>`;
}

/** Escolhe o DANFE pelo modelo do documento. */
export function danfeHtml(xml: string): string {
  const d = lerDanfe(xml);
  return d.modelo === 65 ? danfeNfceHtml(d) : danfeNfeHtml(d);
}
