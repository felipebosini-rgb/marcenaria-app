'use strict';
// Montagem da tela. O web/index.html pode guardar, no lugar de um trecho do script, uma linha marcadora
//   /*@@PARTE nome@@*/
// sozinha na linha, a partir da coluna 1. A linha inteira, com a quebra dela, vira o conteúdo de partes/nome.js (na pasta do
// próprio arquivo), tal como está. O navegador recebe a página inteira e não sabe que ela foi dividida.
// Quem precisa do texto da tela (rota, política de conteúdo, versão, demonstração e testes) lê por aqui, não do disco.
const fs = require('fs');
const path = require('path');

// (?<=^|\n) em vez de ^ com /m, que também aceitaria \r, U+2028 e U+2029 como começo de linha
const MARCADOR = /(?<=^|\n)\/\*@@PARTE ([a-z0-9-]+)@@\*\/\r?\n/g;
const SOBRA = '@@PARTE';

// texto e assinatura do arquivo. A data e o tamanho são lidos antes do conteúdo: se ele mudar depois, a próxima conferência vê
function lerComData(arq) {
  const st = fs.statSync(arq);
  return { texto: fs.readFileSync(arq, 'utf8'), arquivo: { arq, mtimeMs: st.mtimeMs, size: st.size } };
}
// o marcador que sobrou, do @@PARTE até o fim da linha, para a mensagem de erro
const trecho = (texto, i) => texto.slice(i, i + 80).split(/[\r\n]/)[0];

function lerParte(arq, nome) {
  let p;
  try { p = lerComData(path.join(path.dirname(arq), 'partes', nome + '.js')); } catch (e) {
    throw new Error('a parte "' + nome + '" da tela ' + (e.code === 'ENOENT' ? 'não existe' : 'não pôde ser lida (' + (e.code || e.message) + ')') + ': partes/' + nome + '.js');
  }
  if (!p.texto) throw new Error('a parte "' + nome + '" da tela está vazia: partes/' + nome + '.js');
  if (!p.texto.endsWith('\n')) throw new Error('a parte "' + nome + '" da tela não termina em quebra de linha: partes/' + nome + '.js');
  const i = p.texto.indexOf(SOBRA);
  if (i >= 0) throw new Error('a parte "' + nome + '" da tela tem um marcador dentro dela: ' + trecho(p.texto, i));
  return p;
}

// { texto, arquivos: [{ arq, mtimeMs, size }] }: a página inteira e os arquivos de que ela saiu (o próprio arq é o primeiro).
// Parte que falta ou marcador errado lança Error com o nome da parte; falta do próprio arq lança o erro do fs (com e.code).
function montar(arq) {
  const base = lerComData(arq);
  const arquivos = [base.arquivo];
  const usadas = new Set();
  // troca por função: o texto da parte entra literal ($& e $' não são interpretados)
  const texto = base.texto.replace(MARCADOR, (linha, nome) => {
    if (usadas.has(nome)) throw new Error('a parte "' + nome + '" da tela é citada mais de uma vez');
    usadas.add(nome);
    const p = lerParte(arq, nome);
    arquivos.push(p.arquivo);
    return p.texto;
  });
  const i = texto.indexOf(SOBRA);
  if (i >= 0) throw new Error('marcador de parte inválido na tela: ' + trecho(texto, i));
  return { texto, arquivos };
}

// só o texto montado (testes e ferramentas)
const ler = (arq) => montar(arq).texto;

module.exports = { montar, ler };
