'use strict';
/*
 * Impostos da NF-e do Klistocch (marcenaria optante pelo Simples Nacional). PURO: sem disco, sem rede e sem relógio
 * (a data da venda vem de quem chama). Testado em tools/teste-fiscal-regras.js.
 *
 * Adaptado do SGPC (prod/fiscal_calc.js e prod/local/fiscal_srv.js), só com o que vale para o Simples:
 *  - Tabela de LINHAS de impostos, cada uma com vigência (início e fim). Uma linha pode valer para qualquer venda ('*') ou
 *    só para uma operação, uma UF de destino ou um tipo de cliente; a mais específica vence e, entre iguais, a de início mais
 *    recente. Duas linhas com a mesma chave e vigências que se cruzam são ERRO (a empresa fecha uma antes de abrir outra).
 *  - Cada linha diz o CSOSN do ICMS (101 com crédito; 102 sem crédito; 103, 300 e 400 se o contador pedir) e o CST de PIS e
 *    COFINS (49 outras saídas; 99, 07 e 08 como antes). No Simples não há IPI destacado: o NCM 9403 tem IPI 0 e o imposto
 *    vai dentro do DAS. PIS e COFINS também ficam no DAS: na nota só o CST, com base, alíquota e valor zerados.
 *  - OPERAÇÕES fiscais com id próprio (estrutura do SGPC) e uma padrão: natureza da operação e os três CFOP (dentro do estado da empresa,
 *    outra UF a contribuinte, outra UF a não contribuinte). O escritório pode criar, por exemplo, "Venda com montagem".
 *  - DIFAL: NÃO entra. O Simples Nacional está dispensado do diferencial de alíquota na venda a consumidor de outra UF
 *    (STF, ADI 5464, que suspendeu a cláusula nona do Convênio ICMS 93/2015 para o Simples). A alíquota interestadual
 *    (4/7/12%) é só conferida para a explicação da tela; a nota do Simples (CSOSN) não tem campo para ela.
 *  - IBS/CBS: o Simples não informa em 2026. Em 2027 o grupo IBSCBS de cada item entraria em calcularNota (CST e
 *    cClassTrib por linha) e em emissor.dadosNfe (campo ibsCbs do item, que o pacote fiscal já sabe escrever).
 * Valores do cálculo em CENTAVOS inteiros; alíquotas em % (2,56 = 2,56%).
 */

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
// código IBGE da UF: os 2 primeiros números do código do município (Curitiba 4106902 → 41 = PR)
const COD_UF = { RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28', BA: '29',
  MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53' };
const CSOSN = {
  '101': 'Com permissão de crédito de ICMS (cliente que revende ou industrializa)',
  '102': 'Sem permissão de crédito (padrão)',
  '103': 'Isenção do ICMS para a faixa de receita bruta',
  '300': 'Imune',
  '400': 'Não tributada pelo Simples Nacional',
};
const PIS_COFINS = { '49': 'Outras operações de saída (padrão do Simples)', '99': 'Outras operações', '07': 'Operação isenta', '08': 'Sem incidência' };
const DESTINOS = { '*': 'Qualquer cliente', consumidor: 'Consumidor final', contribuinte: 'Contribuinte que revende ou industrializa' };
const IND_IE = { 1: 'Contribuinte do ICMS (tem inscrição estadual)', 2: 'Isento de inscrição estadual', 9: 'Não contribuinte (pessoa física ou empresa sem IE)' };

const dig = (v) => String(v == null ? '' : v).replace(/\D/g, '');
const dia = (d) => String(d || '').slice(0, 10);
const dataOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const dBR = (s) => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);

// ---------- documentos ----------
// CNPJ alfanumérico (a partir de 07/2026): 12 posições [0-9A-Z] e 2 dígitos verificadores; cada caractere vale o código ASCII − 48
const docNormal = (s) => String(s == null ? '' : s).toUpperCase().replace(/[^0-9A-Z]/g, '');
function cnpjValido(s) {
  const c = docNormal(s);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const v = [...c].map((ch) => ch.charCodeAt(0) - 48);
  const dv = (n) => { let soma = 0, p = n - 7; for (let i = 0; i < n; i++) { soma += v[i] * p--; if (p < 2) p = 9; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === v[12] && dv(13) === v[13];
}
function cpfValido(s) {
  const c = dig(s);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => { let soma = 0; for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i); const r = (soma * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
// '' quando o documento vale; senão a mensagem para o cadastro do cliente
function erroDocumento(tipoPessoa, doc) {
  const pj = tipoPessoa === 'PJ', d = pj ? docNormal(doc) : dig(doc);
  if (!d) return 'Cadastre o ' + (pj ? 'CNPJ' : 'CPF') + ' do cliente (Clientes → editar).';
  if (pj) {
    if (d.length !== 14) return 'O CNPJ do cliente tem 14 caracteres (números, ou letras e números no CNPJ novo). Confira em Clientes → editar.';
    return cnpjValido(d) ? '' : 'CNPJ do cliente inválido (os dígitos verificadores não batem). Confira em Clientes → editar.';
  }
  if (d.length !== 11) return 'O CPF do cliente tem 11 números. Confira em Clientes → editar.';
  return cpfValido(d) ? '' : 'CPF do cliente inválido (os dígitos verificadores não batem). Confira em Clientes → editar.';
}

// indicador de IE do cliente: o escolhido no cadastro; sem ele, deduzido como antes (empresa com IE = contribuinte)
function ieDe(c) {
  const bruto = String((c && (c.ie != null && c.ie !== '' ? c.ie : c.tipoPessoa === 'PJ' ? c.rgIe : '')) || '').trim();
  return /^isent/i.test(bruto) ? 'ISENTO' : dig(bruto);
}
function indIeDe(c) {
  const n = Number(c && c.indIe);
  if ([1, 2, 9].includes(n)) return n;
  const ie = ieDe(c);
  if (c && c.tipoPessoa === 'PJ' && ie === 'ISENTO') return 2;
  if (c && c.tipoPessoa === 'PJ' && ie) return 1;
  return 9;
}
// consumidor final (indFinal 1): todo não contribuinte; o contribuinte só deixa de ser quando compra para revender ou industrializar
const indFinalDe = (c, indIe) => (indIe === 9 || !(c && c.revenda === true) ? 1 : 0);
// erros do cadastro fiscal do cliente (T5), com a tela onde se corrige
function errosCliente(c) {
  const e = [];
  const doc = erroDocumento(c && c.tipoPessoa, c && c.cpfCnpj);
  if (doc) e.push(doc);
  const ind = indIeDe(c), ie = ieDe(c);
  if (c && c.indIe != null && c.indIe !== '' && ![1, 2, 9].includes(Number(c.indIe))) e.push('Indicador de inscrição estadual inválido no cadastro do cliente (use contribuinte, isento ou não contribuinte).');
  if (ind === 1 && (!ie || ie === 'ISENTO')) e.push('O cliente está marcado como contribuinte do ICMS, mas sem a inscrição estadual. Informe a IE em Clientes → editar (ou marque "isento" ou "não contribuinte").');
  if (ind === 1 && ie && ie !== 'ISENTO' && (ie.length < 2 || ie.length > 14)) e.push('A inscrição estadual do cliente tem de 2 a 14 números. Confira em Clientes → editar.');
  if (c && c.codIbge && !/^\d{7}$/.test(dig(c.codIbge))) e.push('O código IBGE da cidade do cliente tem 7 números. Use "Buscar CEP" em Clientes → editar.');
  return e;
}

// ---------- centavos e porcentagens (conta exata) ----------
// reais → centavos arredondando meio para cima, sem o erro de ponto flutuante (1,005 → 101)
function centavos(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  const s = String(Math.abs(n));
  const c = s.includes('e') ? Math.round(Math.abs(n) * 100) : Math.round(Number(s + 'e2'));
  return n < 0 ? -c : c;
}
const reais = (c) => c / 100;
// número decimal → [inteiro, casas] para conta em BigInt
function dec(x) {
  let s = String(Number.isFinite(Number(x)) ? Number(x) : 0);
  const neg = s[0] === '-'; if (neg) s = s.slice(1);
  if (s.includes('e')) s = Number(s).toFixed(12);
  const [i, f = ''] = s.split('.');
  const b = BigInt((i || '0') + f);
  return [neg ? -b : b, f.length];
}
// centavos × alíquota% arredondado meio para cima (2,56% de R$ 1.000,00 = 2560 centavos)
function porcentagem(baseC, aliqPct) {
  const [a, casas] = dec(aliqPct), b = BigInt(Math.round(baseC));
  const div = 100n * 10n ** BigInt(casas), P = b * a;
  let q = P / div, r = P % div; if (r < 0n) r = -r;
  if (r * 2n >= div) q += P < 0n ? -1n : 1n;
  return Number(q);
}
// quantidade × preço unitário (reais, até 10 casas) → centavos, exato
function produtoC(qtd, unit) {
  const [qa, qs] = dec(qtd), [ua, us] = dec(unit);
  const s = qs + us, P = qa * ua;
  if (s <= 2) return Number(P * 10n ** BigInt(2 - s));
  const div = 10n ** BigInt(s - 2);
  let q = P / div; if ((P % div) * 2n >= div) q += 1n;
  return Number(q);
}
/*
 * Rateio de totalC (centavos) entre os itens, proporcional aos pesos (centavos de cada item), pelos MAIORES RESTOS: cada
 * parte é truncada e os centavos que faltam vão, um a um, para os itens com a maior fração perdida (empate: o item mais
 * para o fim da lista). A soma bate exatamente com o total e nenhum item recebe mais que a sua parte arredondada para
 * cima (com total <= soma dos pesos, nenhum item passa do próprio valor). Sem peso nenhum, tudo vai para o último.
 */
function rateia(totalC, pesos) {
  if (!pesos.length) return [];
  const P = pesos.map((p) => BigInt(Math.max(0, Math.round(p))));
  const W = P.reduce((a, p) => a + p, 0n);
  if (W <= 0n) return pesos.map((p, i) => (i === pesos.length - 1 ? totalC : 0));
  const T = BigInt(totalC);
  const L = P.map((p) => (T * p) / W), resto = P.map((p) => (T * p) % W);
  let falta = Number(T - L.reduce((a, x) => a + x, 0n));
  const ordem = P.map((_, i) => i).sort((a, b) => (resto[b] > resto[a] ? 1 : resto[b] < resto[a] ? -1 : b - a));
  for (let k = 0; falta > 0 && k < ordem.length; k++, falta--) L[ordem[k]] += 1n;
  return L.map(Number);
}

// ---------- operações fiscais ----------
const OPERACAO_PADRAO = 'venda';
function operacaoPadrao(padroes) {
  const p = padroes || {};
  return { id: OPERACAO_PADRAO, nome: 'Venda de móveis', naturezaOperacao: String(p.naturezaOperacao || 'Venda de moveis de fabricacao propria').slice(0, 60),
    cfopInterna: /^5\d{3}$/.test(String(p.cfop || '')) ? String(p.cfop) : '5101', cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: true };
}
// lista a partir do objeto guardado ({id: operação}); registro antigo só com o nome vira operação de CFOP próprio (como no SGPC)
function operacoesLista(operacoes) {
  return Object.entries(operacoes || {}).map(([id, o]) => (typeof o === 'string' ? { id, nome: o, naturezaOperacao: o, cfopInterna: id, cfopContribuinte: '6101', cfopNaoContribuinte: '6107', padrao: false } : Object.assign({}, o, { id })));
}
function normalizarOperacao(o) {
  const t = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  // observação da operação (F5): texto livre do escritório/contador, até 500 letras. Não é cortada aqui: validarTabela recusa a maior.
  const obs = o.observacao == null ? '' : typeof o.observacao === 'string' ? o.observacao.replace(/\r\n?/g, '\n').trim() : o.observacao;
  const r = { id: t(o.id, 32).toLowerCase(), nome: t(o.nome, 60), naturezaOperacao: t(o.naturezaOperacao || o.nome, 60), cfopInterna: dig(o.cfopInterna), cfopContribuinte: dig(o.cfopContribuinte), cfopNaoContribuinte: dig(o.cfopNaoContribuinte), padrao: o.padrao === true, observacao: obs };
  // código próprio do PIS/COFINS de 2027 (SGPC D1/E2): só entra no registro quando existe, para a operação sem ele ficar como antes
  if (dig(o.pisCofinsCst2027)) {
    r.pisCofinsCst2027 = dig(o.pisCofinsCst2027).padStart(2, '0');
    if (o.pisCofinsCst2027Inicio) r.pisCofinsCst2027Inicio = t(o.pisCofinsCst2027Inicio, 10);
    r.pisCofinsCst2027Fonte = t(o.pisCofinsCst2027Fonte, 300);
  }
  return r;
}
function errosOperacao(o) {
  const e = [], q = 'Operação "' + (o.nome || o.id || '?') + '": ';
  if (!/^[a-z0-9_-]{1,32}$/.test(o.id || '')) e.push(q + 'identificador inválido (letras minúsculas, números, - e _).');
  if (!o.nome) e.push(q + 'dê um nome.');
  if (!o.naturezaOperacao) e.push(q + 'informe a natureza da operação (vai na nota).');
  if (!/^5\d{3}$/.test(o.cfopInterna || '')) e.push(q + 'o CFOP dentro do estado começa com 5 (ex.: 5101).');
  if (!/^6\d{3}$/.test(o.cfopContribuinte || '')) e.push(q + 'o CFOP para contribuinte de outra UF começa com 6 (ex.: 6101).');
  if (!/^6\d{3}$/.test(o.cfopNaoContribuinte || '')) e.push(q + 'o CFOP para não contribuinte de outra UF começa com 6 (ex.: 6107).');
  for (const c of [o.cfopInterna, o.cfopContribuinte, o.cfopNaoContribuinte]) if (/^\d{4}$/.test(c || '') && !CFOP_VENDA.includes(c)) e.push(q + 'o CFOP ' + c + ' não é de venda aceito na nota (aceitos: ' + CFOP_VENDA.join(', ') + ').');
  if (CFOP_CONTRIBUINTE[o.cfopContribuinte]) e.push(q + 'o CFOP para contribuinte de outra UF não pode ser o ' + o.cfopContribuinte + ' (é de não contribuinte); use o ' + CFOP_CONTRIBUINTE[o.cfopContribuinte] + '.');
  if (CFOP_NAO_CONTRIBUINTE[o.cfopNaoContribuinte]) e.push(q + 'o CFOP para não contribuinte de outra UF não pode ser o ' + o.cfopNaoContribuinte + ' (é de contribuinte); use o ' + CFOP_NAO_CONTRIBUINTE[o.cfopNaoContribuinte] + '.');
  if (o.pisCofinsCst2027 != null && o.pisCofinsCst2027 !== '') {
    if (!PISCOFINS_CST_2027.includes(String(o.pisCofinsCst2027))) e.push(q + 'o CST do PIS/COFINS de 2027 ' + o.pisCofinsCst2027 + ' não é aceito (use ' + PISCOFINS_CST_2027.join(', ') + ').');
    if (o.pisCofinsCst2027Inicio && !dataOk(o.pisCofinsCst2027Inicio)) e.push(q + PC27_INICIO_ERRO + '.');
    const f = String(o.pisCofinsCst2027Fonte || '').trim();
    if (f.length < 5 || f.length > 300) e.push(q + 'diga de onde veio o CST do PIS/COFINS de 2027 (orientação do contador, norma), de 5 a 300 letras.');
  }
  return e;
}
function errosOperacoes(lista) {
  const e = [];
  if (!lista.length) e.push('Cadastre ao menos uma operação fiscal.');
  const ids = new Set();
  for (const o of lista) { e.push(...errosOperacao(o)); if (ids.has(o.id)) e.push('Duas operações com o mesmo identificador "' + o.id + '".'); ids.add(o.id); }
  const padroes = lista.filter((o) => o.padrao).length;
  if (lista.length && padroes !== 1) e.push('Marque exatamente uma operação como padrão (hoje: ' + padroes + ').');
  return e;
}
// a operação pedida, ou a padrão
function operacaoEscolhida(lista, id) {
  if (id) return lista.find((o) => o.id === id) || null;
  return lista.find((o) => o.padrao) || null;
}

// ---------- linhas de impostos ----------
function linhaPadrao(padroes) {
  const p = padroes || {};
  return { id: 'padrao', nome: 'Venda de móveis', operacaoId: '*', uf: '*', destino: '*', inicio: '2000-01-01', fim: '',
    csosn: CSOSN[p.csosn] && p.csosn !== '101' ? String(p.csosn) : '102', creditoAliq: null, pisCofinsCst: PIS_COFINS[p.pisCofinsCst] ? String(p.pisCofinsCst) : '49' };
}
// instalação existente sem tabela: ganha a linha e a operação padrão, com os padrões que já usava (a nota de hoje sai igual)
function migrar(fiscal) {
  const f = fiscal || {};
  const linhas = Array.isArray(f.linhas) ? f.linhas : [linhaPadrao(f.padroes)];
  const operacoes = f.operacoes && typeof f.operacoes === 'object' && Object.keys(f.operacoes).length ? f.operacoes : { [OPERACAO_PADRAO]: operacaoPadrao(f.padroes) };
  return { linhas, operacoes, mudou: linhas !== f.linhas || operacoes !== f.operacoes };
}
function normalizarLinha(l) {
  const t = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
  const csosn = dig(l.csosn).padStart(3, '0').slice(-3);
  const aliq = l.creditoAliq === '' || l.creditoAliq == null ? null : Number(l.creditoAliq);
  return { id: t(l.id, 32), nome: t(l.nome, 60), operacaoId: t(l.operacaoId || '*', 32), uf: t(l.uf || '*', 2).toUpperCase() || '*', destino: DESTINOS[l.destino] ? l.destino : String(l.destino || '*'),
    inicio: t(l.inicio, 10), fim: t(l.fim, 10), csosn, creditoAliq: csosn === '101' ? aliq : null,
    // PIS/COFINS em branco (F5): a nota usa o 49 (padrão do Simples); checklistOperacao avisa
    pisCofinsCst: dig(l.pisCofinsCst) ? dig(l.pisCofinsCst).padStart(2, '0').slice(-2) : '' };
}
// erros de uma linha (alíquota em %); ids das operações para conferir a ligação
function errosLinha(l, idsOperacoes) {
  const e = [], q = 'Linha "' + (l.nome || l.id || '?') + '": ';
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(l.id || '')) e.push(q + 'identificador inválido.');
  if (!dataOk(l.inicio)) e.push(q + 'informe o início da vigência (dia/mês/ano).');
  if (l.fim && (!dataOk(l.fim) || l.fim < l.inicio)) e.push(q + 'o fim da vigência não pode ser antes do início.');
  if (!CSOSN[l.csosn]) e.push(q + 'CSOSN ' + (l.csosn || 'vazio') + ' não é aceito. Use 102 (padrão), 101 (com crédito) ou, se o contador pedir, 103, 300 ou 400.');
  if (l.csosn === '101' && !(Number.isFinite(l.creditoAliq) && l.creditoAliq > 0 && l.creditoAliq < 100)) e.push(q + 'o CSOSN 101 precisa da alíquota do crédito (em %, maior que zero e menor que 100), que o contador informa pela faixa do Simples.');
  if (l.pisCofinsCst && !PIS_COFINS[l.pisCofinsCst]) e.push(q + 'CST de PIS/COFINS ' + (l.pisCofinsCst || 'vazio') + ' não é aceito no Simples. Use 49 (padrão), 99, 07 ou 08.');
  if (l.uf !== '*' && !UFS.includes(l.uf)) e.push(q + 'UF de destino inválida.');
  if (!DESTINOS[l.destino]) e.push(q + 'tipo de cliente inválido.');
  if (l.operacaoId !== '*' && idsOperacoes && !idsOperacoes.includes(l.operacaoId)) e.push(q + 'a operação "' + l.operacaoId + '" não existe mais. Escolha outra ou "Qualquer operação".');
  return e;
}
// avisos que não bloqueiam: alíquota do crédito acima de 10% é rara no Simples (a faixa mais alta do ICMS no Anexo II fica perto de 4%)
function avisosLinha(l) {
  const a = [];
  if (l && l.csosn === '101' && Number.isFinite(l.creditoAliq) && l.creditoAliq > 10 && l.creditoAliq < 100) a.push('Linha "' + (l.nome || l.id || '?') + '": alíquota do crédito de ' + fmtPct(l.creditoAliq) + ' é alta para o Simples (passa de 10%). Confira com o contador.');
  return a;
}
// CST de PIS/COFINS da linha; em branco = 49 (outras saídas, padrão do Simples)
const pisCofinsDe = (l) => (l && l.pisCofinsCst) || '49';
const chaveIgual = (a, b) => a.operacaoId === b.operacaoId && a.uf === b.uf && a.destino === b.destino;
// duas linhas com a mesma chave e vigências que se cruzam: erro (a empresa fecha uma antes de abrir a outra)
function conflitos(linhas) {
  const L = linhas || [], out = [];
  for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
    const a = L[i], b = L[j];
    if (!chaveIgual(a, b)) continue;
    if ((!a.fim || b.inicio <= a.fim) && (!b.fim || a.inicio <= b.fim)) out.push({ a: a.id, b: b.id, motivo: 'As linhas "' + (a.nome || a.id) + '" e "' + (b.nome || b.id) + '" valem para as mesmas vendas em datas que se cruzam. Feche a vigência de uma (data de fim) antes do início da outra.' });
  }
  return out;
}
function errosTabela(linhas, idsOperacoes) {
  const e = [];
  if (!(linhas || []).length) e.push('A tabela de impostos está vazia: cadastre ao menos uma linha.');
  const ids = new Set();
  for (const l of linhas || []) { e.push(...errosLinha(l, idsOperacoes)); if (ids.has(l.id)) e.push('Duas linhas com o mesmo identificador "' + l.id + '".'); ids.add(l.id); }
  for (const c of conflitos(linhas)) e.push(c.motivo);
  return e;
}
const casaChave = (l, q) => (l.operacaoId === '*' || l.operacaoId === q.operacaoId) && (l.uf === '*' || l.uf === q.uf) && (l.destino === '*' || l.destino === q.destino);
const vale = (l, d) => l.inicio <= d && (!l.fim || d <= l.fim);
const peso = (l) => (l.operacaoId !== '*' ? 4 : 0) + (l.uf !== '*' ? 2 : 0) + (l.destino !== '*' ? 1 : 0);
// a linha que vale para a venda (q: {operacaoId, uf, destino, data}): a mais específica; empate, a de início mais recente
function linhaVigente(linhas, q) {
  const d = dia(q.data);
  const c = (linhas || []).filter((l) => casaChave(l, q) && vale(l, d)).sort((a, b) => peso(b) - peso(a) || (b.inicio > a.inicio ? 1 : b.inicio < a.inicio ? -1 : 0));
  return c[0] || null;
}
// há linha para esta venda, mas nenhuma vale na data (vencida ou ainda não começou)
const linhaForaDaData = (linhas, q) => !linhaVigente(linhas, q) && (linhas || []).some((l) => casaChave(l, q));

// ---------- CFOP e destino ----------
// alíquota interestadual do ICMS (Res. SF 22/1989 e 13/2012): importado 4% (origem 1, 2, 3 e 8); do Sul/Sudeste (menos ES)
// para N/NE/CO/ES 7%; nos outros casos 12%. No Simples (CSOSN) não vai na nota: serve só para a explicação.
const SUL_SUDESTE = ['SP', 'RJ', 'MG', 'PR', 'SC', 'RS'];
const aliquotaInterestadual = (ufO, ufD, origem) => ([1, 2, 3, 8].includes(Number(origem)) ? 4 : SUL_SUDESTE.includes(ufO) && !SUL_SUDESTE.includes(ufD) ? 7 : 12);
// CFOP pela operação e pelo destino: no estado da empresa → interna; outra UF com IE (indIEDest 1) → contribuinte; outra UF isento (2) ou não contribuinte (9) → não contribuinte
function escolherCfop(op, o) {
  const interna = o.ufDestino === o.ufEmitente;
  if (interna) return { cfop: op.cfopInterna, idDest: 1, motivo: 'Cliente no ' + o.ufDestino + ', mesma UF da empresa: venda dentro do estado (CFOP ' + op.cfopInterna + ').' };
  if (o.indIe === 1) return { cfop: op.cfopContribuinte, idDest: 2, motivo: 'Cliente em ' + o.ufDestino + ' com inscrição estadual (contribuinte do ICMS): venda para outro estado a contribuinte (CFOP ' + op.cfopContribuinte + ').' };
  return { cfop: op.cfopNaoContribuinte, idDest: 2, motivo: 'Cliente em ' + o.ufDestino + (o.indIe === 2 ? ' isento de inscrição estadual' : ' sem inscrição estadual (não contribuinte)') + ': venda para outro estado a não contribuinte (CFOP ' + op.cfopNaoContribuinte + ').' };
}
/*
 * CFOP de VENDA aceitos na nota do Klistocch (Simples Nacional). Qualquer outro é recusado, digitado na nota ou gravado
 * numa operação. A lista é do contador: para acrescentar ou tirar um código, mexa só aqui (e rode tools/teste-fiscal-regras.js).
 *   5101 / 6101  venda de produção do estabelecimento (móvel fabricado aqui)
 *   5102 / 6102  venda de mercadoria comprada de terceiros (revenda)
 *   5103 / 6103  venda de produção do estabelecimento, efetuada fora do estabelecimento
 *   5104 / 6104  venda de mercadoria de terceiros, efetuada fora do estabelecimento
 *   5116 / 6116  venda de produção originada de encomenda para entrega futura
 *   5117 / 6117  venda de mercadoria de terceiros originada de encomenda para entrega futura
 *          6107  venda de produção a NÃO contribuinte de outra UF
 *          6108  venda de mercadoria de terceiros a NÃO contribuinte de outra UF
 */
const CFOP_VENDA = ['5101', '5102', '5103', '5104', '5116', '5117', '6101', '6102', '6103', '6104', '6107', '6108', '6116', '6117'];
// para outra UF: o par "contribuinte" ↔ "não contribuinte" de cada CFOP (6101 ↔ 6107, 6102 ↔ 6108)
const CFOP_NAO_CONTRIBUINTE = { '6101': '6107', '6102': '6108' };
const CFOP_CONTRIBUINTE = { '6107': '6101', '6108': '6102' };
/*
 * CFOP que vai na nota (digitado à mão ou da operação) precisa: estar na lista de venda; combinar com o destino (5xxx dentro
 * do estado, 6xxx para outra UF); e combinar com o cliente (indIe: 1 contribuinte, 2 isento, 9 não contribuinte), quando
 * informado: 6107/6108 são só para quem NÃO é contribuinte; 6101/6102 para outra UF, só para contribuinte.
 */
function erroCfop(cfop, idDest, indIe) {
  if (!/^\d{4}$/.test(cfop || '')) return 'O CFOP tem 4 números.';
  const onde = ' Corrija na nota ou na operação em Configurações → Nota fiscal eletrônica.';
  if (!CFOP_VENDA.includes(cfop)) return 'O CFOP ' + cfop + ' não é de venda aceito na nota (aceitos: ' + CFOP_VENDA.join(', ') + '). Se o contador pedir outro, ele precisa entrar na lista do programa.' + onde;
  if (idDest === 1 && cfop[0] !== '5') return 'Venda dentro do estado usa CFOP que começa com 5 (o ' + cfop + ' é de outra UF).' + onde;
  if (idDest === 2 && cfop[0] !== '6') return 'Venda para outra UF usa CFOP que começa com 6 (o ' + cfop + ' é de dentro do estado).' + onde;
  if (idDest === 2 && indIe === 1 && CFOP_CONTRIBUINTE[cfop]) return 'O CFOP ' + cfop + ' é de venda a quem não é contribuinte do ICMS, mas o cliente tem inscrição estadual (contribuinte). Use o ' + CFOP_CONTRIBUINTE[cfop] + '.' + onde;
  if (idDest === 2 && (indIe === 2 || indIe === 9) && CFOP_NAO_CONTRIBUINTE[cfop]) return 'O CFOP ' + cfop + ' é de venda a contribuinte do ICMS de outra UF, mas o cliente ' + (indIe === 2 ? 'é isento de inscrição estadual' : 'não tem inscrição estadual') + ' (não contribuinte). Use o ' + CFOP_NAO_CONTRIBUINTE[cfop] + '.' + onde;
  return '';
}

// ---------- cálculo da nota ----------
/*
 * n: { itens: [{ codigo, descricao, ncm, quantidade, valorUnitario (reais) }], descontoC, freteC, linha, indFinal }
 * Devolve { itens (com tributos), totais (centavos), erros }. Desconto e frete da nota são rateados pelos itens (rateia).
 */
function calcularNota(n) {
  const erros = [], itensE = n.itens || [], l = n.linha;
  if (!itensE.length) erros.push('A nota precisa de ao menos um item.');
  if (itensE.length > 990) erros.push('A NF-e aceita no máximo 990 itens.');
  const base = itensE.map((it, i) => {
    const q = Number(it.quantidade), u = Number(it.valorUnitario);
    const ok = Number.isFinite(q) && q > 0 && q <= 1e9 && Number.isFinite(u) && u > 0 && u <= 1e10;
    const nome = it.descricao || 'item ' + (i + 1);
    if (!ok) erros.push(nome + ': quantidade e valor precisam ser maiores que zero.');
    if (!/^\d{8}$/.test(dig(it.ncm))) erros.push(nome + ': o NCM tem 8 números (ex.: 9403.40.00). Corrija na nota ou em Configurações → Nota fiscal eletrônica → NCM por tipo de móvel.');
    if (!String(it.descricao || '').trim()) erros.push('Item ' + (i + 1) + ': escreva a descrição.');
    return { it, vProdC: ok ? produtoC(q, u) : 0 };
  });
  const descC = Math.round(Number(n.descontoC) || 0), freteC = Math.round(Number(n.freteC) || 0);
  if (!Number.isInteger(descC) || descC < 0) erros.push('Desconto inválido.');
  if (!Number.isInteger(freteC) || freteC < 0) erros.push('Frete inválido.');
  const vProdC = base.reduce((a, b) => a + b.vProdC, 0);
  if (descC >= vProdC && vProdC > 0) erros.push('O desconto não pode ser igual ou maior que o valor dos produtos.');
  const pesos = base.map((b) => b.vProdC);
  const rd = rateia(Math.max(0, descC), pesos), rf = rateia(Math.max(0, freteC), pesos);
  const csosn = l ? l.csosn : '', credito = l && l.csosn === '101';
  if (credito && n.indFinal === 1) erros.push('O CSOSN 101 (crédito do Simples) só vale para cliente contribuinte que revende ou industrializa. Para consumidor final use uma linha com CSOSN 102 em Configurações → Nota fiscal eletrônica → Operações fiscais e impostos, ou marque no cadastro do cliente que a compra é para revenda.');
  const itens = base.map((b, i) => {
    const it = b.it, dC = rd[i] || 0, fC = rf[i] || 0;
    if (dC > b.vProdC) erros.push((it.descricao || 'item ' + (i + 1)) + ': o desconto rateado (' + fmtR$(dC) + ') passa do valor do item. Ajuste o desconto ou os valores.');
    const vOperC = b.vProdC - dC + fC;
    const icms = { csosn, creditoAliq: credito ? l.creditoAliq : null, creditoC: credito && Number.isFinite(l.creditoAliq) ? porcentagem(vOperC, l.creditoAliq) : 0 };
    const pc = l ? pisCofinsDe(l) : '';
    return { codigo: it.codigo, descricao: it.descricao, ncm: dig(it.ncm), quantidade: Number(it.quantidade), valorUnitario: Number(it.valorUnitario), tipo: it.tipo,
      vProdC: b.vProdC, descontoC: dC, freteC: fC, vOperC, icms, pis: { cst: pc }, cofins: { cst: pc } };
  });
  const somaD = itens.reduce((a, x) => a + x.descontoC, 0), somaF = itens.reduce((a, x) => a + x.freteC, 0);
  const totais = { vProdC, descontoC: somaD, freteC: somaF, vNFC: itens.reduce((a, x) => a + x.vOperC, 0), creditoC: itens.reduce((a, x) => a + x.icms.creditoC, 0) };
  // conferência do rateio: a soma das partes é o total digitado e o valor da nota fecha
  if (somaD !== Math.max(0, descC) || somaF !== Math.max(0, freteC) || totais.vNFC !== vProdC - somaD + somaF) erros.push('O rateio do desconto ou do frete não fechou com o total da nota. Avise o suporte.');
  return { itens, totais, erros };
}

// ---------- textos ----------
const fmtR$ = (c) => 'R$ ' + (c / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const fmtPct = (v) => String(Number(v)).replace('.', ',') + '%';
// texto obrigatório no infCpl do CSOSN 101 (Resolução CGSN 140/2018, art. 59), sem acento como o resto das informações
const textoCredito = (creditoC, aliq) => 'Permite o aproveitamento do credito de ICMS no valor de ' + fmtR$(creditoC) + '; correspondente a aliquota de ' + fmtPct(aliq) + ', nos termos do art. 23 da LC 123/2006.';
// texto obrigatório de toda nota do Simples (Resolução CGSN 140/2018, art. 59, I e II); é o padrão das informações complementares
const TEXTO_SIMPLES = 'Documento emitido por ME ou EPP optante pelo Simples Nacional. Nao gera direito a credito fiscal de IPI.';
const MAX_INFCPL = 5000; // leiaute da NF-e 4.00: infCpl de 1 a 5000 caracteres
/*
 * Informações complementares da nota: os textos OBRIGATÓRIOS vêm primeiro (crédito do 101, quando houver, e o do Simples)
 * e o texto livre do escritório fica com o que sobra até 5000. O texto do Simples que já estiver no texto livre (é o padrão)
 * não se repete. Se não couber, `falta` diz quantos caracteres o escritório precisa tirar; nada é cortado em silêncio.
 * o: { livre, textoCredito, simples (true para empresa do Simples) }
 */
function montarInfCpl(o) {
  const limpa = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  let livre = limpa(o.livre);
  const obrig = [limpa(o.textoCredito), o.simples ? TEXTO_SIMPLES : ''].filter(Boolean);
  if (o.simples) {
    const i = livre.toLowerCase().indexOf(TEXTO_SIMPLES.toLowerCase());
    if (i >= 0) livre = limpa(livre.slice(0, i) + ' ' + livre.slice(i + TEXTO_SIMPLES.length));
  }
  const obrigatorio = obrig.join(' ');
  const texto = [obrigatorio, livre].filter(Boolean).join(' ');
  return { texto, obrigatorio, livre, falta: Math.max(0, texto.length - MAX_INFCPL), sobra: Math.max(0, MAX_INFCPL - (obrigatorio ? obrigatorio.length + 1 : 0)) };
}
// explicação do cálculo para a tela, em português
function explicar(calc, o) {
  const x = [];
  o = o || {};
  if (o.linha) x.push('Regra de impostos usada: "' + (o.linha.nome || o.linha.id) + '" (vale de ' + dBR(o.linha.inicio) + (o.linha.fim ? ' até ' + dBR(o.linha.fim) : ' sem data de fim') + ').');
  if (o.cfop) x.push('CFOP ' + o.cfop.cfop + ': ' + o.cfop.motivo);
  const t = calc.totais;
  x.push('Produtos ' + fmtR$(t.vProdC) + (t.descontoC ? ' − desconto ' + fmtR$(t.descontoC) : '') + (t.freteC ? ' + frete ' + fmtR$(t.freteC) : '') + ' = valor da nota ' + fmtR$(t.vNFC) + '.' +
    (calc.itens.length > 1 && (t.descontoC || t.freteC) ? ' Desconto e frete são divididos entre os itens pelo valor de cada um; os centavos que sobram da divisão vão para os itens que ficaram com a maior fração.' : ''));
  const l = o.linha;
  if (l) {
    if (l.csosn === '101') x.push('ICMS: Simples Nacional, CSOSN 101. O ICMS não é destacado (vai no DAS), mas o cliente pode aproveitar o crédito de ' + fmtPct(l.creditoAliq) + ' sobre ' + fmtR$(t.vNFC) + ' = ' + fmtR$(t.creditoC) + ' (texto obrigatório nas informações complementares).');
    else x.push('ICMS: Simples Nacional, CSOSN ' + l.csosn + ' (' + (CSOSN[l.csosn] || 'código não aceito').replace(' (padrão)', '').toLowerCase() + '). O ICMS não é destacado na nota: ele está dentro do DAS.');
    x.push('PIS/COFINS: CST ' + pisCofinsDe(l) + (l.pisCofinsCst ? '' : ' (a regra não escolheu: vale o padrão do Simples)') + ', com base e valor zerados na nota (no Simples eles também estão no DAS). IPI: não vai na nota (NCM 9403 tem IPI zero e, no Simples, ele fica no DAS).');
  }
  if (o.idDest === 2 && o.ufDestino) x.push('Venda para outro estado: a alíquota interestadual seria ' + o.aliquotaInterestadual + '% (' + (o.ufEmitente || '?') + ' → ' + o.ufDestino + '). No Simples não há DIFAL na nota nem recolhimento do diferencial pelo remetente (STF, ADI 5464).');
  if (o.das && o.das.aliquota != null) x.push('DAS estimado desta nota: ' + fmtR$(t.vNFC) + ' × alíquota efetiva de ' + fmtPct(Math.round(o.das.aliquota * 1e6) / 1e4) + ' (' + o.das.mes.split('-').reverse().join('/') + ') = ' + fmtR$(porcentagem(t.vNFC, o.das.aliquota * 100)) + '. Estimativa: quem apura o DAS é o contador.');
  return x;
}

// ---------- impostos gravados com a nota (T7) ----------
/*
 * Por item, em reais: ICMS destacado (zero no Simples), crédito do 101, PIS e COFINS (zero: estão no DAS) e o DAS estimado
 * = valor do item × alíquota efetiva do mês (financeiro.das). Base para o resultado por projeto.
 */
function impostosGravados(calc, das) {
  const aliq = das && das.aliquota != null ? Number(das.aliquota) : null;
  const itens = calc.itens.map((it) => ({ descricao: it.descricao, cfop: it.cfop, csosn: it.icms.csosn, valor: reais(it.vOperC), desconto: reais(it.descontoC), frete: reais(it.freteC),
    icms: 0, creditoIcms: reais(it.icms.creditoC), creditoAliq: it.icms.creditoAliq, pis: 0, cofins: 0, pisCofinsCst: it.pis.cst, ipi: 0,
    dasEstimado: aliq == null ? null : reais(porcentagem(it.vOperC, aliq * 100)) }));
  return { regime: 'simples', mesDas: das ? das.mes : '', aliquotaDas: aliq, avisoDas: aliq == null ? (das && das.aviso) || 'Sem a alíquota do Simples do mês.' : '',
    itens, totais: { valor: reais(calc.totais.vNFC), icms: 0, creditoIcms: reais(calc.totais.creditoC), pis: 0, cofins: 0, ipi: 0,
      dasEstimado: aliq == null ? null : reais(itens.reduce((a, x) => a + centavos(x.dasEstimado), 0)) } };
}

// ---------- ficha de impostos por operação (F5, portada do SGPC PR #125: FISCAL.checklistOperacao e validarTabela) ----------
/*
 * Cada operação fiscal (natureza + os três CFOP) é uma "pasta" com as suas regras (linhas com operacaoId = id da operação).
 * Linha sem operação (operacaoId '*', as de antes da F5, como a linha padrão migrada 102/49) continua valendo para todas
 * as operações: é "herdada". A tela mostra as herdadas dentro de cada pasta com "Copiar para esta operação" e "Copiar todas";
 * regra NOVA só nasce dentro de uma pasta (validarTabela recusa nova sem operação, menos na primeira gravação da tabela).
 *
 * Diferenças do SGPC, porque o Klistocch é do Simples Nacional (ver docs/EMISSAO-POR-API.md, "Ficha por operação"):
 *  - uma linha leva o CSOSN do ICMS e o CST do PIS/COFINS juntos (no SGPC é uma linha por tributo); as abas da tela são
 *    vistas da mesma linha. PIS/COFINS em branco usa 49 (aviso, não falta).
 *  - só o ICMS é obrigatório; IBS/CBS é texto informativo (o Simples não informa em 2026; entra em 2027).
 *  - FORA da F5 (regime normal e bebidas, não portados): CST 51 com diferimento (vICMSOp/vICMSDif), desoneração
 *    (vICMSDeson/motDesICMS), crédito presumido (gCred/cBenef), ICMS-ST, DIFAL na nota, IS, IPI, GTIN/CEST por embalagem e
 *    devoluções. Se a empresa sair do Simples (CRT 3), eles entrariam: campos novos da linha em normalizarLinha/errosLinha e
 *    validarTabela; cálculo por item em calcularNota (grupo do ICMS por CST, IPI, ST); faltas por tributo em
 *    checklistOperacao (como o ORDEM_TRIB do SGPC); e os grupos do XML em emissor.dadosNfe e provedor-focus.corpoNfe.
 */
const herdada = (l) => !l.operacaoId || l.operacaoId === '*';
const somaDias = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const listaOps = (operacoes) => (Array.isArray(operacoes) ? operacoes : operacoesLista(operacoes)).map(normalizarOperacao);
const nomeLinha = (l) => '"' + (l.nome || l.id || '?') + '"';
const ehObjeto = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
// a data de hoje em Brasília (UTC−3, sem horário de verão desde 2019), para quem chamar sem `hoje` válido
const hojeBrasilia = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
// a regra x cobre (para a pasta opId) todas as vendas da regra l: da mesma pasta ou herdada, UF e cliente iguais ou "qualquer"
const cobre = (x, l, opId) => (herdada(x) || x.operacaoId === opId) && (x.uf === '*' || x.uf === l.uf) && (x.destino === '*' || x.destino === l.destino);
// regras que juntas valem para qualquer venda: uma "qualquer UF e qualquer cliente", ou uma de qualquer UF para cada tipo de cliente
const cobreTudo = (ls) => ls.some((l) => l.uf === '*' && l.destino === '*') || ['consumidor', 'contribuinte'].every((t) => ls.some((l) => l.uf === '*' && l.destino === t));
const AVISO_GERAIS = 'Esta operação usa as regras gerais; confira se valem para ela e copie para a pasta.';
/*
 * O que falta para emitir com esta operação, na data `hoje` ('AAAA-MM-DD', vem de quem chama). cfg: { operacoes, linhas };
 * operacao: o objeto ou o id. Devolve { sinal, faltas, avisos, info, proprias, herdadas }:
 *   faltas → vermelho: a nota desta operação não sai (o rascunho bloqueia com elas);
 *   avisos → amarelo: sai, mas confira (vencendo em 30 dias, PIS/COFINS em branco, regra que não cobre toda venda, sem padrão,
 *            pasta que não é a padrão apoiada só nas herdadas: D32);
 *   info   → não muda a cor (a operação padrão usando regra herdada, IBS/CBS a partir de 2027).
 * `hoje` inválido ou ausente: usa a data de agora em Brasília. Linha ou operação que não é registro é ignorada aqui.
 */
function checklistOperacao(cfg, operacao, hoje) {
  const faltas = [], avisos = [], info = [];
  // `hoje` inválido ou ausente: vale a data de agora em Brasília (não lança)
  const d = typeof hoje === 'string' && dataOk(dia(hoje)) ? dia(hoje) : hojeBrasilia();
  const ops = listaOps(((cfg && cfg.operacoes) && (Array.isArray(cfg.operacoes) ? cfg.operacoes.filter(ehObjeto) : cfg.operacoes)) || {});
  const op = typeof operacao === 'string' ? ops.find((o) => o.id === operacao) : ehObjeto(operacao) ? normalizarOperacao(operacao) : null;
  if (!op) return { sinal: 'vermelho', faltas: ['A operação fiscal não existe. Escolha outra ou crie a pasta em Configurações → Nota fiscal eletrônica.'], avisos, info, proprias: 0, herdadas: 0 };
  for (const e of errosOperacao(op)) faltas.push(e + ' Corrija os dados da pasta.');
  // linha que não é um registro (gravada à mão) não pesa aqui; validarTabela recusa ao gravar
  const L = (Array.isArray(cfg && cfg.linhas) ? cfg.linhas : []).filter(ehObjeto).map(normalizarLinha), ids = ops.map((o) => o.id);
  const proprias = L.filter((l) => l.operacaoId === op.id), herd = L.filter(herdada);
  const valeHoje = (l) => !!l.inicio && vale(l, d);
  const validas = proprias.concat(herd).filter(valeHoje);
  if (!validas.length) {
    faltas.push(proprias.concat(herd).length
      ? 'Falta a regra de ICMS (CSOSN) valendo hoje: as regras desta operação estão vencidas ou ainda não começaram. Na aba ICMS, feche a antiga e crie a nova com início hoje.'
      : 'Falta a regra de ICMS (CSOSN) desta operação. Na aba ICMS use "Nova regra" (o padrão do Simples é o CSOSN 102) ou copie uma herdada.');
  } else if (!cobreTudo(validas)) {
    avisos.push('As regras desta operação valem só para algumas vendas (UF ou tipo de cliente escolhidos). Venda fora delas fica bloqueada: crie uma regra para "Qualquer UF" e "Qualquer cliente".');
  }
  // erros de cada regra que ainda vale ou vai valer (a vencida não pesa): 101 sem alíquota, CSOSN fora da lista, operação sumida…
  for (const l of proprias.concat(herd)) {
    if (l.fim && l.fim < d) continue;
    for (const e of errosLinha(l, ids)) faltas.push(e + ' Corrija na aba ICMS.');
    for (const a of avisosLinha(l)) avisos.push(a);
  }
  for (const c of conflitos(proprias)) faltas.push(c.motivo);
  // vencendo em até 30 dias sem a regra seguinte. A herdada só avisa se a pasta não tem regra própria valendo hoje que cubra
  // as mesmas vendas (é a própria que vale); a seguinte é qualquer regra desta pasta ou herdada que cubra as mesmas vendas
  // e já valha no dia seguinte ao fim
  const ate = somaDias(d, 30);
  for (const l of proprias.concat(herd)) {
    if (!l.fim || !dataOk(l.fim) || l.fim < d || l.fim > ate) continue; // fim inválido já é falta da regra
    // …e que continue valendo depois do fim da herdada (se a própria vence antes, a emissão para no fim da herdada: avisa)
    if (herdada(l) && proprias.some((x) => valeHoje(x) && cobre(x, l, op.id) && (!x.fim || x.fim > l.fim))) continue;
    const depois = somaDias(l.fim, 1);
    if (L.some((x) => x !== l && cobre(x, l, op.id) && !!x.inicio && vale(x, depois))) continue;
    avisos.push('A regra ' + nomeLinha(l) + ' vence em ' + dBR(l.fim) + ' e não tem regra seguinte. Cadastre a próxima começando em ' + dBR(somaDias(l.fim, 1)) + ' para a emissão não parar.');
  }
  for (const l of validas) if (!l.pisCofinsCst) avisos.push('A regra ' + nomeLinha(l) + ' está sem CST de PIS/COFINS: a nota usa o 49 (outras saídas, padrão do Simples). Escolha na aba PIS/COFINS se o contador pedir outro.');
  if (!ops.some((o) => o.padrao)) avisos.push('Nenhuma operação está marcada como padrão: a nota que não escolher a operação não sai. Use "Marcar como padrão" numa pasta.');
  const herdUsadas = herd.filter(valeHoje);
  // D32 (meio-termo): só a operação padrão fica verde apoiada nas herdadas; as outras pastas ficam amarelas até ter regra própria
  if (herdUsadas.length && !proprias.some(valeHoje) && !op.padrao) avisos.push(AVISO_GERAIS);
  if (herdUsadas.length && !proprias.some(valeHoje) && op.padrao) info.push('Usa regra herdada (vale para todas as operações): ' + herdUsadas.map(nomeLinha).join(', ') + '. Use "Copiar para esta operação" para deixar a regra dentro desta pasta.');
  info.push('IBS/CBS: no Simples Nacional a nota não informa IBS e CBS em 2026. A partir de 2027 cada regra ganha o CST e o cClassTrib do IBS/CBS, que o contador vai passar.');
  const uniq = (a) => [...new Set(a)];
  const F = uniq(faltas), A = uniq(avisos);
  return { sinal: F.length ? 'vermelho' : A.length ? 'amarelo' : 'verde', faltas: F, avisos: A, info: uniq(info), proprias: proprias.length, herdadas: herd.length };
}
// ---------- Simples Nacional em 2027 (reforma tributária) ----------
// Portado do SGPC (prod/fiscal_calc.js: C2, D1 e E2 do parecer; NT 2026.005), só a parte que vale para a nota de venda do Simples:
//  - PIS/COFINS: de 01/01/2027 o PIS e a COFINS acabam (EC 132/2023; LC 214/2025, art. 542), mas a Focus ainda pede o CST em cada item.
//    O 49 deixa de ser automático: o código vem do campo geral (cfg.fiscal.pisCofinsCst2027) ou do código próprio da operação
//    (operacoes.<id>.pisCofinsCst2027, com início opcional e a fonte), que vence o geral. Sem nenhum dos dois a nota de 2027 não sai.
//  - Produção: a nota do Simples de 2027 fica BLOQUEADA enquanto a Focus não recebe os campos novos do Simples (tpRegimeIBSCBS, cAtivSN,
//    gTribSN), salvo liberação do administrador com justificativa (cfg.fiscal.simples2027Liberacao). Homologação só avisa.
//  - Fica de fora por ora (o provedor ainda não envia): o IBS/CBS do Simples por item (gTribSN), o cAtivSN e o regime regular do IBS/CBS.
const INICIO_REFORMA = '2027-01-01';
const cobraReforma = (data) => dataOk(dia(data)) && dia(data) >= INICIO_REFORMA;
const PISCOFINS_CST_2027 = ['04', '05', '06', '07', '08', '09', '49', '99'];
// ponto único para ligar quando a Focus (e o programa) enviarem os campos novos do Simples
const FOCUS_TEM_CAMPOS_SIMPLES_2027 = false;
const PC27_INICIO_ERRO = 'início do código próprio do PIS/COFINS de 2027 no formato AAAA-MM-DD';
const ERRO_SIMPLES_PISCOFINS_2027 = 'Nota do Simples Nacional de 2027 em diante: falta o código de situação (CST) do PIS e da COFINS. O PIS e a COFINS acabaram em 01/01/2027, mas o provedor ainda pede esse código em cada item, e o sistema não escolhe sozinho (até 31/12/2026 ia o 49). Peça o código ao contador e informe em Configurações → Nota fiscal eletrônica, no campo "CST do PIS/COFINS em 2027" (padrão de todas as operações) ou na ficha da operação; ele vai com base e valor zerados (49 e 99) ou só com o código (04 a 09).';
const ERRO_SIMPLES_2027_PRODUCAO = 'Nota do Simples de 2027 em produção bloqueada: o provedor ainda não recebe os campos novos do Simples (NT 2026.005). O que fazer: teste em homologação e fale com o contador; se ele confirmar, o administrador grava a liberação, com justificativa, em Configurações → Nota fiscal eletrônica, quadro "Nota do Simples em 2027". Sem esses campos (o tipo de regime do IBS e da CBS, a atividade de cada item e o IBS e a CBS do Simples) a SEFAZ pode rejeitar a nota, ou ela sai sem o crédito de IBS e CBS que o cliente espera. O bloqueio sai sozinho quando o sistema passar a enviar os campos novos.';
const cstPc27 = (v) => (v != null && v !== '' && PISCOFINS_CST_2027.includes(String(v)) ? String(v) : '');
// código do PIS/COFINS de 2027 de um item: o da operação (válido e já começado na data) vence o geral
// cfg: { pisCofinsCst2027, operacoes (objeto ou lista) }; devolve { cst, origem: 'operacao' | 'geral' | null }
function pisCofinsCst2027Item(cfg, operacaoId, data) {
  const C = ehObjeto(cfg) ? cfg : {};
  const O = operacaoId == null ? null : Array.isArray(C.operacoes) ? C.operacoes.find((o) => ehObjeto(o) && o.id === operacaoId) || null
    : ehObjeto(C.operacoes) && Object.prototype.hasOwnProperty.call(C.operacoes, operacaoId) && ehObjeto(C.operacoes[operacaoId]) ? C.operacoes[operacaoId] : null;
  const ini = O && typeof O.pisCofinsCst2027Inicio === 'string' && dataOk(O.pisCofinsCst2027Inicio) ? O.pisCofinsCst2027Inicio : '';
  const antes = !!ini && !!data && dia(data) < ini;
  const op = O && !antes ? cstPc27(O.pisCofinsCst2027) : '', ge = cstPc27(C.pisCofinsCst2027);
  return op ? { cst: op, origem: 'operacao' } : ge ? { cst: ge, origem: 'geral' } : { cst: '', origem: null };
}
// liberação do administrador: { liberar: true, justificativa (10 a 500 letras), por, em } (por e em o servidor anota)
const SIMPLES2027_CAMPOS = ['liberar', 'justificativa', 'por', 'em'];
function errosSimples2027Liberacao(x) {
  if (x == null || x === '') return [];
  const q = 'Liberação da nota do Simples em produção em 2027: ';
  if (!ehObjeto(x)) return [q + 'dados em formato inválido.'];
  const e = [];
  for (const k of Object.keys(x)) if (!SIMPLES2027_CAMPOS.includes(k)) e.push(q + 'campo desconhecido (' + k + ').');
  if (x.liberar !== true) e.push(q + 'marque "liberar" (ou apague a liberação).');
  for (const k of ['justificativa', 'por', 'em']) if (x[k] != null && typeof x[k] !== 'string') e.push(q + k + ' precisa ser texto.');
  const j = typeof x.justificativa === 'string' ? x.justificativa.trim() : '';
  if (j.length < 10 || j.length > 500) e.push(q + 'escreva a justificativa (por que emitir assim: orientação do contador, teste aceito pela SEFAZ), de 10 a 500 letras.');
  return e;
}
// a liberação válida (com quem e quando), ou null
function simples2027Liberada(x) {
  if (!x || errosSimples2027Liberacao(x).length) return null;
  return typeof x.por === 'string' && x.por.trim() && typeof x.em === 'string' && x.em.trim() ? { justificativa: x.justificativa.trim(), por: x.por, em: x.em } : null;
}
// gravação: a mesma justificativa guarda quem e quando de antes; nova = quem grava agora (quem = { por, em })
function prepararSimples2027Liberacao(ant, x, quem) {
  if (x == null || x === '' || errosSimples2027Liberacao(x).length) return x;
  const j = x.justificativa.trim(), a = simples2027Liberada(ant);
  return a && a.justificativa === j ? Object.assign({ liberar: true }, a) : { liberar: true, justificativa: j, por: String((quem && quem.por) || '').slice(0, 80), em: String((quem && quem.em) || '') };
}
// decisão da emissão: null = não se aplica (nota até 31/12/2026 ou a Focus já tem os campos);
// { bloqueada: true, erro } = produção sem liberação; { bloqueada: false, liberacao?, aviso } = homologação ou produção liberada.
// ambiente: 1 produção, 2 homologação (como na NF-e)
function emissaoSimples2027(x, focusTemCampos = FOCUS_TEM_CAMPOS_SIMPLES_2027) {
  const X = x || {};
  if (!cobraReforma(X.data) || focusTemCampos) return null;
  if (Number(X.ambiente) !== 1) return { bloqueada: false, aviso: 'Homologação: em produção esta nota do Simples de 2027 ficaria bloqueada enquanto o provedor não recebe os campos novos do Simples (NT 2026.005), salvo liberação do administrador com justificativa.' };
  const lib = simples2027Liberada(X.liberacao);
  if (!lib) return { bloqueada: true, erro: ERRO_SIMPLES_2027_PRODUCAO };
  return { bloqueada: false, liberacao: lib, aviso: 'Nota do Simples de 2027 em produção por liberação do administrador (' + (lib.por || '?') + ' em ' + dBR(dia(lib.em)) + '): ' + lib.justificativa + '. O provedor ainda não envia os campos novos do Simples (NT 2026.005): a nota pode ser rejeitada; confira com o contador.' };
}
// tudo o que a nota de uma data precisa saber de 2027: o CST do PIS/COFINS (vazio = segue o da regra, até 2026) e o que bloqueia ou avisa
// cfg: config.fiscal (pisCofinsCst2027, operacoes, simples2027Liberacao); ambiente 1 ou 2
function simples2027Nota(cfg, operacaoId, data, ambiente) {
  const r = { aplica: cobraReforma(data), cst: '', origem: null, problemas: [], avisos: [], liberacao: null };
  if (!r.aplica) return r;
  const c = pisCofinsCst2027Item(cfg, operacaoId, data);
  r.cst = c.cst; r.origem = c.origem;
  if (!c.cst) r.problemas.push(ERRO_SIMPLES_PISCOFINS_2027);
  const em = emissaoSimples2027({ data, ambiente, liberacao: cfg && cfg.simples2027Liberacao });
  if (em && em.bloqueada) r.problemas.push(em.erro);
  else if (em) { r.avisos.push(em.aviso); if (em.liberacao) r.liberacao = em.liberacao; }
  return r;
}
/*
 * Conferência da tabela inteira antes de gravar (o servidor chama em emissor.salvar, que é o único caminho que grava
 * operações e linhas de config.fiscal; a rota POST /api/fiscal/config devolve 422 com a primeira mensagem).
 * cfg: { operacoes (lista ou objeto), linhas } que vai ser gravada; antes: config.fiscal gravado (ou null).
 * Primeira gravação (antes sem linhas gravadas: instalação nova, restauração): a tabela entra como veio, como no SGPC.
 * Daí em diante, linha NOVA (id que não existia) precisa de operação; linha que já existia pode continuar herdada.
 */
function validarTabela(cfg, antes) {
  const e = [];
  // item que não é um registro (null, texto, número, lista): 422 com mensagem, nunca erro 500
  if (Array.isArray(cfg && cfg.operacoes) && !cfg.operacoes.every(ehObjeto)) return ['Lista de operações inválida: cada operação precisa ter nome, natureza e os três CFOP.'];
  if (cfg && cfg.linhas != null && (!Array.isArray(cfg.linhas) || !cfg.linhas.every(ehObjeto))) return ['Tabela de impostos inválida: cada regra precisa ter nome, vigência e CSOSN.'];
  const brutas = Array.isArray(cfg && cfg.operacoes) ? cfg.operacoes : Object.entries((cfg && cfg.operacoes) || {}).map(([id, o]) => Object.assign({}, typeof o === 'object' ? o : {}, { id }));
  for (const o of brutas) {
    if (!o || o.observacao == null || o.observacao === '') continue;
    // conta como a tela e a gravação: quebra de linha do Windows (CRLF) vale uma letra
    const obs = typeof o.observacao === 'string' ? o.observacao.replace(/\r\n?/g, '\n').trim() : null;
    if (obs == null) e.push('Observação da operação "' + (o.nome || o.id || '?') + '": precisa ser um texto.');
    else if (obs.length > 500) e.push('Observação da operação "' + (o.nome || o.id || '?') + '": até 500 letras (hoje tem ' + obs.length + '). Encurte o texto.');
  }
  const ops = listaOps(cfg && cfg.operacoes), ids = ops.map((o) => o.id);
  e.push(...errosOperacoes(ops));
  const linhas = ((cfg && cfg.linhas) || []).map(normalizarLinha);
  e.push(...errosTabela(linhas, ids));
  const primeira = !antes || typeof antes !== 'object' || !Array.isArray(antes.linhas);
  if (!primeira) {
    const antigas = new Map(antes.linhas.filter((l) => ehObjeto(l) && l.id).map((l) => { const n = normalizarLinha(l); return [n.id, n]; }));
    for (const l of linhas) {
      const a = antigas.get(l.id);
      if (herdada(l) && !a) e.push('Regra ' + nomeLinha(l) + ': regra nova precisa estar dentro de uma operação. Abra a pasta da operação e use "Nova regra" (ou "Copiar para esta operação" numa herdada).');
      // própria não vira herdada: passaria a valer para todas as operações sem ninguém ter decidido isso
      else if (herdada(l) && !herdada(a)) e.push('Regra ' + nomeLinha(l) + ': era da operação "' + a.operacaoId + '" e não pode virar regra geral (de todas as operações). Deixe-a na pasta, ou copie para cada operação que precisar dela.');
      // herdada só muda vigência, CSOSN e PIS/COFINS: com outra UF ou outro cliente seria uma regra geral nova (id reciclado)
      else if (herdada(l) && (a.uf !== l.uf || a.destino !== l.destino)) e.push('Regra ' + nomeLinha(l) + ': numa regra geral (herdada) dá para mudar a vigência, o CSOSN e o PIS/COFINS, não a UF nem o tipo de cliente. Para outras vendas, crie a regra dentro da pasta da operação.');
    }
  }
  return [...new Set(e)];
}

module.exports = {
  UFS, COD_UF, CSOSN, PIS_COFINS, DESTINOS, IND_IE, OPERACAO_PADRAO,
  docNormal, cnpjValido, cpfValido, erroDocumento, ieDe, indIeDe, indFinalDe, errosCliente,
  centavos, reais, porcentagem, produtoC, rateia,
  operacaoPadrao, operacoesLista, normalizarOperacao, errosOperacao, errosOperacoes, operacaoEscolhida,
  linhaPadrao, migrar, normalizarLinha, errosLinha, errosTabela, conflitos, linhaVigente, linhaForaDaData,
  aliquotaInterestadual, escolherCfop, erroCfop, CFOP_VENDA, avisosLinha,
  calcularNota, textoCredito, TEXTO_SIMPLES, MAX_INFCPL, montarInfCpl, explicar, impostosGravados, fmtR$, dataOk,
  checklistOperacao, validarTabela, herdada, pisCofinsDe,
  INICIO_REFORMA, cobraReforma, PISCOFINS_CST_2027, FOCUS_TEM_CAMPOS_SIMPLES_2027, ERRO_SIMPLES_PISCOFINS_2027, ERRO_SIMPLES_2027_PRODUCAO,
  pisCofinsCst2027Item, errosSimples2027Liberacao, simples2027Liberada, prepararSimples2027Liberacao, emissaoSimples2027, simples2027Nota,
};
