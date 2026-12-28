// Confere a tela: o script tem sintaxe válida e toda função chamada (modal…, sub…, view…) existe.
// Pega o tipo de erro que apagou modalProjeto/modalAprovar/modalConcluir sem ninguém perceber.
'use strict';
const tela = require('../servidor/tela');
const html = tela.ler(process.argv[2] || 'web/index.html');
const m = html.match(/<script>\n([\s\S]*?)<\/script>/);
if (!m) { console.error('FALHOU: script principal não encontrado'); process.exit(1); }
const js = m[1];
try { new Function(js); } catch (e) { console.error('FALHOU: erro de sintaxe na tela: ' + e.message); process.exit(1); }
// a mesma função declarada duas vezes: em JavaScript vale a última, e a primeira some sem erro (foi o defeito dos avisos do Início).
// Só as que começam na coluna 1, todas do mesmo escopo: função de dentro de outra pode repetir o nome.
const vezes = new Map();
for (const x of js.matchAll(/^(?:async )?function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) vezes.set(x[1], (vezes.get(x[1]) || 0) + 1);
const repetidas = [...vezes].filter((x) => x[1] > 1).map((x) => x[0]);
if (repetidas.length) { console.error('FALHOU: função declarada mais de uma vez: ' + repetidas.join(', ')); process.exit(1); }
const definidas = new Set([...js.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map((x) => x[1]));
for (const x of js.matchAll(/(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function/g)) definidas.add(x[1]);
const faltam = new Set();
for (const x of js.matchAll(/(?<![\w$.'"])((?:modal|sub|view|render)[A-Z]\w*)\s*\(/g)) if (!definidas.has(x[1])) faltam.add(x[1]);
if (faltam.size) { console.error('FALHOU: funções chamadas e não definidas: ' + [...faltam].join(', ')); process.exit(1); }
console.log('Tela OK: sintaxe válida, ' + definidas.size + ' funções, nenhuma chamada sem definição.');
