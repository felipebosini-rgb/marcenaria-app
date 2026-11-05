'use strict';
/*
 * Regras que protegem os dados de um projeto quando mais de uma tela grava ao mesmo tempo.
 *
 * Parcelas: cada uma tem um id fixo. A tela do escritório regrava a lista inteira ao salvar
 * "Editar pagamentos"; aqui o vínculo com o boleto (cobranca) é mantido, para não perder o
 * boleto emitido nem gerar outro em duplicidade.
 *
 * Fotos: os celulares e o escritório só acrescentam ou retiram fotos (fotosAdd / fotosRemove).
 * Assim um celular que estava sem rede não apaga as fotos que outro enviou.
 */
const crypto = require('crypto');

const novoId = () => 'pc' + crypto.randomBytes(5).toString('hex');

// devolve uma cópia com id em todas as parcelas
function comIds(parcelas) {
  return (Array.isArray(parcelas) ? parcelas : []).map((p) => (p && typeof p === 'object' && !p.id ? Object.assign({}, p, { id: novoId() }) : p));
}

// posição da parcela: pelo id quando vier, senão pela posição informada
function posicao(parcelas, parcelaId, indice) {
  const L = Array.isArray(parcelas) ? parcelas : [];
  if (parcelaId) return L.findIndex((p) => p && p.id === parcelaId);
  return Number.isInteger(indice) && L[indice] ? indice : -1;
}

// a lista nova (vinda da tela) mantém o boleto das parcelas que já existiam
function preservarCobranca(atuais, novas) {
  const velhas = Array.isArray(atuais) ? atuais : [];
  const usadas = new Set();
  return comIds((Array.isArray(novas) ? novas : []).map((n) => {
    if (!n || typeof n !== 'object' || Object.prototype.hasOwnProperty.call(n, 'cobranca')) return n;
    let i = n.id ? velhas.findIndex((v) => v && v.id === n.id) : -1;
    // parcela gravada antes de existir id: reconhece pelo mesmo valor e vencimento
    if (i < 0) i = velhas.findIndex((v, k) => v && v.cobranca && !v.id && !usadas.has(k) && v.valor === n.valor && v.vence === n.vence);
    if (i < 0) return n;
    usadas.add(i);
    const v = velhas[i];
    const r = Object.assign({}, n);
    if (!r.id && v.id) r.id = v.id;
    if (v.cobranca) r.cobranca = v.cobranca;
    // pago pelo boleto (aviso do banco) enquanto a tela estava aberta: a data do pagamento fica
    if (v.cobranca && v.cobranca.status === 'paga' && v.pagoEm && !r.pagoEm) r.pagoEm = v.pagoEm;
    return r;
  }));
}

// boleto que ainda vale no banco (emitido ou em emissão, nem pago nem cancelado)
function boletoAtivo(p) {
  const c = p && p.cobranca;
  return !!(c && (c.id || c.status === 'emitindo') && !['paga', 'cancelada'].includes(c.status));
}

// parcelas com boleto ativo que a lista nova removeu ou mudou de valor/vencimento
function conflitosBoleto(atuais, novas) {
  const L = Array.isArray(novas) ? novas : [];
  return (Array.isArray(atuais) ? atuais : []).filter((v) => {
    if (!boletoAtivo(v) || v.pagoEm) return false;
    const n = L.find((x) => x && x.cobranca && v.cobranca && x.cobranca.ref === v.cobranca.ref);
    if (!n) return true;
    return n.valor !== v.valor || n.vence !== v.vence;
  });
}

// aplica fotosAdd / fotosRemove sobre a lista atual
function mesclarFotos(atual, data) {
  if (!data || (data.fotosAdd === undefined && data.fotosRemove === undefined)) return data;
  const add = Array.isArray(data.fotosAdd) ? data.fotosAdd.map(String) : [];
  const rem = new Set(Array.isArray(data.fotosRemove) ? data.fotosRemove.map(String) : []);
  const base = Array.isArray(atual && atual.fotos) ? atual.fotos : [];
  const fotos = base.filter((f) => !rem.has(f));
  for (const f of add) if (!fotos.includes(f) && !rem.has(f)) fotos.push(f);
  const r = Object.assign({}, data, { fotos });
  delete r.fotosAdd; delete r.fotosRemove;
  return r;
}

module.exports = { novoId, comIds, posicao, preservarCobranca, conflitosBoleto, boletoAtivo, mesclarFotos };
