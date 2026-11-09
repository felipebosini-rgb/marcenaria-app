// ---------------- dinheiro exato: valores em centavos inteiros (DIN) ----------------
// Portado como está do SGPC (prod/dinheiro.js) para o financeiro do Klistocch (docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md
// §13.3). Puro: roda no servidor (require) e pode ir à tela sem mudar. Testado em tools/teste-dinheiro.js.
// Os documentos guardam valores em reais com no máximo 2 casas; toda soma, rateio e porcentagem passa por aqui em centavos,
// para não acumular erro de ponto flutuante (0,1 + 0,2 = 0,30 e não 0,30000000000000004).
//   cent(v)      reais → centavos (número ou texto com ponto: 12.3 → 1230); null se não for número ou tiver mais de 2 casas
//   reais(c)     centavos → reais (1234 → 12.34)
//   soma(lista)  soma de centavos (ignora o que não for número inteiro)
//   rateio(t, n) n parcelas iguais, a sobra vai na última (10000 em 3 → 3333, 3333, 3334)
//   pct(c, a)    c × a% arredondado meio para cima, em conta exata (300 × 100,5% = 301,5 → 302)
//   fmt(c)       "R$ 1.234,56"; negativo "−R$ 12,00"
//   ok2(v)       true se cent(v) não é null
const DIN = (() => {
  const MAX = 1e13;   // 100 bilhões de reais em centavos: bem abaixo do maior inteiro exato do JavaScript
  // reais → centavos fazendo a conta em texto (Math.round(v * 100) erra: 1.005 * 100 = 100.49999…)
  function cent(v) {
    let s;
    if (typeof v === 'number') { if (!Number.isFinite(v)) return null; s = String(v); if (/e/i.test(s)) { if (Math.abs(v) < 1) return v === 0 ? 0 : null; s = v.toFixed(0); } }
    else if (typeof v === 'string') s = v.trim();
    else return null;
    const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s); if (!m || (!m[2] && !m[3])) return null;
    const fr = (m[3] || '').replace(/0+$/, ''); if (fr.length > 2) return null;
    const c = Number((m[2] || '0') + fr.padEnd(2, '0')); if (!Number.isSafeInteger(c) || c > MAX) return null;
    return m[1] === '-' && c ? -c : c;
  }
  const inteiro = c => typeof c === 'number' && Number.isSafeInteger(c);
  const reais = c => inteiro(c) ? c / 100 : 0;
  const soma = lista => (Array.isArray(lista) ? lista : []).reduce((a, c) => inteiro(c) ? a + c : a, 0);
  function rateio(totalC, n) {
    n = Math.floor(+n || 0); if (n < 1 || !inteiro(totalC)) return [];
    const base = Math.trunc(totalC / n), L = Array(n).fill(base); L[n - 1] = totalC - base * (n - 1); return L;
  }
  // c × aliq ÷ 100 em BigInt, meio para cima (afastando do zero), como mul de fiscal_calc.js
  function pct(c, aliqPct) {
    if (!inteiro(c)) return 0;
    let s = String(+aliqPct || 0); if (/e/i.test(s)) s = (+s).toFixed(12);
    const neg = s[0] === '-'; if (neg) s = s.slice(1);
    const [i, f = ''] = s.split('.'), a = BigInt((i || '0') + f) * (neg ? -1n : 1n), P = BigInt(c) * a, div = 100n * 10n ** BigInt(f.length);
    let q = P / div, r = P % div; if (r < 0n) r = -r; if (r * 2n >= div) q += P < 0n ? -1n : 1n;
    return Number(q);
  }
  // sem toLocaleString: o resultado é o mesmo em qualquer navegador e no Node
  function fmt(c) {
    if (!inteiro(c)) c = 0;
    const neg = c < 0, a = Math.abs(c), r = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'), ct = String(a % 100).padStart(2, '0');
    return (neg ? '−' : '') + 'R$ ' + r + ',' + ct;
  }
  const ok2 = v => cent(v) !== null;
  return { cent, reais, soma, rateio, pct, fmt, ok2 };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DIN;
