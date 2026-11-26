'use strict';
/*
 * Números de telefone para o WhatsApp (puro, sem estado).
 *
 * normalizar: o número como a API do WhatsApp espera (só dígitos, com o código do país). Aceita como foi digitado
 * no cadastro: "(41) 99876-5432", "41 3333-4444", "+55 41 99876 5432", "0055...". Sem o código do país, usa o DDI
 * informado (padrão 55). Devolve '' quando não dá para ser um telefone.
 *
 * chave: forma para comparar dois números do mesmo aparelho. No Brasil o WhatsApp às vezes identifica um celular sem o
 * 9 da frente (contas antigas: 55 41 8765-4321 em vez de 55 41 98765-4321); a chave tira esse 9 para os dois lados
 * ficarem iguais. Fixo tem 8 dígitos depois do DDD e não muda.
 */
function normalizar(valor, ddi) {
  const bruto = String(valor == null ? '' : valor).trim();
  let d = bruto.replace(/\D/g, '');
  if (!d) return '';
  // "+..." ou "00...": já vem com o código do país, não acrescenta nada
  const internacional = bruto.startsWith('+') || d.startsWith('00');
  if (d.startsWith('00')) d = d.slice(2);
  const pais = internacional ? '' : String(ddi == null || ddi === '' ? '55' : ddi).replace(/\D/g, '') || '55';
  // brasileiro sem o país: DDD (2) + 8 ou 9 dígitos; com o zero do interurbano ("041...") tira o zero
  if (pais === '55' && /^0[1-9]{2}\d{8,9}$/.test(d)) d = d.slice(1);
  if (pais === '55' && /^[1-9]{2}\d{8,9}$/.test(d) && !(d.startsWith('55') && (d.length === 12 || d.length === 13))) d = '55' + d;
  else if (pais && pais !== '55' && d.length <= 10 && !d.startsWith(pais)) d = pais + d;
  if (d.startsWith('55')) {
    // Brasil: 55 + DDD (11 a 99, sem zero) + 8 dígitos (fixo ou celular antigo) ou 9 dígitos começando com 9
    if (!/^55[1-9]{2}(\d{8}|9\d{8})$/.test(d)) return '';
    return d;
  }
  return d.length >= 10 && d.length <= 15 ? d : '';
}

function chave(numero) {
  const d = String(numero == null ? '' : numero).replace(/\D/g, '');
  if (/^55[1-9]{2}9\d{8}$/.test(d)) return d.slice(0, 4) + d.slice(5);
  return d;
}

const mesmo = (a, b) => { const x = chave(a), y = chave(b); return !!x && x === y; };

// para mostrar: +55 (41) 99876-5432
function formatar(numero) {
  const d = String(numero == null ? '' : numero).replace(/\D/g, '');
  const m = /^55([1-9]{2})(9?\d{4})(\d{4})$/.exec(d);
  return m ? '+55 (' + m[1] + ') ' + m[2] + '-' + m[3] : (d ? '+' + d : '');
}

module.exports = { normalizar, chave, mesmo, formatar };
