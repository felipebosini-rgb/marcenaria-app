// Confere no Windows que as senhas são cifradas e abertas pela DPAPI.
'use strict';
const { spawnSync } = require('child_process');
const segredo = require('../servidor/segredo');
if (process.argv[2] === 'abrir') { process.stdout.write(segredo.abrir(process.argv[3])); process.exit(0); }
if (!segredo.disponivel()) { console.log('DPAPI só no Windows; pulando.'); process.exit(0); }
const original = 'Chave-Teste-ção-123';
const v = segredo.proteger(original);
if (!segredo.protegido(v) || v.includes(original)) { console.error('FALHOU: valor não foi cifrado'); process.exit(1); }
const r = spawnSync(process.execPath, [__filename, 'abrir', v], { encoding: 'utf8' });
if (r.stdout !== original) { console.error('FALHOU: abriu "' + r.stdout + '" ' + r.stderr); process.exit(1); }
console.log('DPAPI OK: cifra e abre em outro processo.');
