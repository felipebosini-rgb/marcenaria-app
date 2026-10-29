/**
 * Código de barras Code 128 (subconjunto C, pares de dígitos) em SVG, que é o da chave de acesso no DANFE (44 dígitos).
 */

// Larguras (barra, espaço, barra, espaço, barra, espaço) dos valores 0 a 106 do Code 128; 106 é o final (7 elementos).
const PADROES = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_C = 105;
const FIM = 106;

/** Valores do Code 128 C (início, pares, dígito verificador, final) de uma cadeia de dígitos de tamanho par. */
export function code128c(digitos: string): number[] {
  if (!/^(\d\d)+$/.test(digitos)) throw new RangeError('Code 128 C exige dígitos em quantidade par');
  const valores = [START_C];
  for (let i = 0; i < digitos.length; i += 2) valores.push(Number(digitos.slice(i, i + 2)));
  let soma = START_C;
  for (let i = 1; i < valores.length; i++) soma += i * valores[i];
  valores.push(soma % 103, FIM);
  return valores;
}

/** Larguras em módulos, na ordem barra/espaço, de todo o símbolo. */
export function larguras(digitos: string): number[] {
  return code128c(digitos).flatMap((v) => [...PADROES[v]].map(Number));
}

/** SVG do código de barras com zona de silêncio de 10 módulos. `altura` em pixels, `modulo` é a largura da barra mais fina. */
export function code128cSvg(digitos: string, opcoes: { altura?: number; modulo?: number } = {}): string {
  const mod = opcoes.modulo ?? 1;
  const altura = opcoes.altura ?? 40;
  const w = larguras(digitos);
  const quieto = 10 * mod;
  let x = quieto;
  const barras: string[] = [];
  w.forEach((largura, i) => {
    if (i % 2 === 0) barras.push(`M${x},0h${largura * mod}v${altura}h${-largura * mod}z`);
    x += largura * mod;
  });
  const total = x + quieto;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="${altura}" viewBox="0 0 ${total} ${altura}" preserveAspectRatio="none" shape-rendering="crispEdges"><rect width="${total}" height="${altura}" fill="#fff"/><path d="${barras.join('')}" fill="#000"/></svg>`;
}
