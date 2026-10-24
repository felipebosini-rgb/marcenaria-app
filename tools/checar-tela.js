// Confere a tela: o script tem sintaxe válida e toda função chamada (modal…, sub…, view…) existe.
// Pega o tipo de erro que apagou modalProjeto/modalAprovar/modalConcluir sem ninguém perceber.
'use strict';
const fs = require('fs');
const html = fs.readFileSync(process.argv[2] || 'web/index.html', 'utf8');
const m = html.match(/<script>\n([\s\S]*?)<\/script>/);
if (!m) { console.error('FALHOU: script principal não encontrado'); process.exit(1); }
const js = m[1];
try { new Function(js); } catch (e) { console.error('FALHOU: erro de sintaxe na tela: ' + e.message); process.exit(1); }
const definidas = new Set([...js.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((x) => x[1]));
for (const x of js.matchAll(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function/g)) definidas.add(x[1]);
const faltam = new Set();
for (const x of js.matchAll(/(?<![\w$.'"])((?:modal|sub|view|render)[A-Z]\w*)\s*\(/g)) if (!definidas.has(x[1])) faltam.add(x[1]);
if (faltam.size) { console.error('FALHOU: funções chamadas e não definidas: ' + [...faltam].join(', ')); process.exit(1); }
console.log('Tela OK: sintaxe válida, ' + definidas.size + ' funções, nenhuma chamada sem definição.');
