// Gera a demonstração (um só arquivo HTML, sem servidor) a partir da tela real.
// Uso: node tools/demo.js [saida.html]
'use strict';
const fs = require('fs');
const path = require('path');
const tela = require('../servidor/tela');
const raiz = path.join(__dirname, '..');
let h = tela.ler(path.join(raiz, 'web/index.html'));
const shim = fs.readFileSync(path.join(raiz, 'web/demo-shim.js'), 'utf8');
const troca = (de, para) => { if (!h.includes(de)) throw new Error('não achei: ' + de); h = h.replace(de, para); };

troca('<script src="shim.js"></script>', '<script>\n' + shim.replace(/<\/script/gi, '<\\/script') + '\n</script>');
troca('<link rel="stylesheet" href="fonts/fonts.css">',
  '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Jost:wght@400;500;600;700&family=Nunito+Sans:opsz,wght@6..12,400;6..12,600;6..12,700&display=swap">');
troca('  var c=window.claude;', '  var c=window.KL_CAPS||window.claude;');
troca('<title>Gestão Klistocch</title>', '<title>Klistocch Demonstração</title>');
// a publicação já envolve a página em doctype/html/head/body
h = h.replace(/<!doctype html>\s*/i, '').replace(/<html[^>]*>/i, '').replace(/<head>/i, '').replace(/<\/head>/i, '')
  .replace(/<body([^>]*)>/i, '').replace(/<\/body>\s*<\/html>\s*$/i, '');
// <title> no começo do arquivo
h = h.replace(/<title>[^<]*<\/title>\n?/, '');
const css = `<style>
#demo-faixa{position:fixed;left:0;right:0;bottom:0;z-index:95;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;
  padding:10px max(16px,env(safe-area-inset-right,0px)) calc(10px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));
  background:var(--ink,#2b2622);color:var(--bg,#fff);font:500 13px var(--font-body,system-ui);box-shadow:0 -2px 12px rgba(0,0,0,.18)}
#demo-faixa .demo-tag{background:var(--accent,#7A6449);color:#fff;border-radius:999px;padding:3px 10px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;font-size:11px}
#demo-faixa .demo-txt{opacity:.85;min-width:0}
#demo-faixa .demo-sp{flex:1}
#demo-faixa button{font:600 13px var(--font-body,system-ui);border-radius:8px;padding:8px 12px;min-height:38px;cursor:pointer;border:1px solid rgba(255,255,255,.35);background:transparent;color:inherit}
#demo-faixa button#demo-modo{background:#fff;color:#2b2622;border-color:#fff}
#demo-faixa button:focus-visible{outline:2px solid #F5886C;outline-offset:2px}
body.com-demo{padding-bottom:84px}
body:has(#modal .modal-wrap) #demo-faixa{display:none}
#demo-faixa .c{display:none}
@media (max-width:560px){#demo-faixa .demo-txt,#demo-faixa .l{display:none}#demo-faixa .c{display:inline}#demo-faixa{flex-wrap:nowrap;gap:8px}#demo-faixa button{padding:7px 10px}}
</style>`;
h = '<title>Klistocch Demonstração</title>\n' + h + '\n' + css + '\n';
const saida = process.argv[2] || path.join(raiz, 'demo', 'klistocch-demonstracao.html');
fs.mkdirSync(path.dirname(saida), { recursive: true });
fs.writeFileSync(saida, h);
console.log('Demonstração gerada: ' + saida + ' (' + Math.round(h.length / 1024) + ' KB)');
