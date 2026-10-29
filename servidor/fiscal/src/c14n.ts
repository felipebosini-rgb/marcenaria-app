/**
 * Canonicalização XML 1.0 inclusiva (http://www.w3.org/TR/2001/REC-xml-c14n-20010315), sem comentários,
 * para o XML que o próprio SGPC gera (sem DTD, CDATA, instruções de processamento nem atributos com prefixo).
 * Fora desse perfil a função recusa em vez de adivinhar.
 */
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodificar(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e];
  });
}
const escTexto = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
const escAttr = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');

const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[|<!DOCTYPE|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export type Escopo = Readonly<Record<string, string>>;

/** Canonicaliza um elemento. `escopo` traz os xmlns herdados dos ancestrais (prefixo '' = padrão). */
export function canonicalizar(xml: string, escopo: Escopo = {}): string {
  let saida = '';
  const pilha: { nome: string; ns: Escopo }[] = [];
  let atual: Escopo = escopo;
  let raizVista = false;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(xml); m; m = TOKEN.exec(xml)) {
    const t = m[0];
    if (t.startsWith('<!--') || t.startsWith('<?')) continue;
    if (t.startsWith('<![CDATA[') || t.startsWith('<!DOCTYPE')) throw new Error('c14n: CDATA/DOCTYPE fora do perfil suportado');
    if (m[1] !== undefined) {
      const topo = pilha.pop();
      if (!topo || topo.nome !== m[1]) throw new Error('c14n: XML mal formado');
      saida += `</${m[1]}>`;
      atual = pilha.length ? pilha[pilha.length - 1].ns : escopo;
      continue;
    }
    if (m[2] !== undefined) {
      const nome = m[2];
      const decls: Record<string, string> = {};
      const attrs: [string, string][] = [];
      ATTR.lastIndex = 0;
      for (let a = ATTR.exec(m[3] ?? ''); a; a = ATTR.exec(m[3] ?? '')) {
        const valor = decodificar(a[2] ?? a[3] ?? '');
        if (a[1] === 'xmlns') decls[''] = valor;
        else if (a[1].startsWith('xmlns:')) decls[a[1].slice(6)] = valor;
        else if (a[1].includes(':')) throw new Error('c14n: atributo com prefixo fora do perfil suportado');
        else attrs.push([a[1], valor]);
      }
      const novo: Record<string, string> = { ...atual, ...decls };
      // O elemento raiz imprime todos os namespaces em escopo; os demais, só os que mudaram.
      const imprimir = Object.keys(novo)
        .filter((p) => (!raizVista ? true : novo[p] !== atual[p]))
        .sort();
      let s = `<${nome}`;
      for (const p of imprimir) s += p === '' ? ` xmlns="${escAttr(novo[p])}"` : ` xmlns:${p}="${escAttr(novo[p])}"`;
      attrs.sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
      for (const [k, v] of attrs) s += ` ${k}="${escAttr(v)}"`;
      saida += `${s}>`;
      raizVista = true;
      if (m[4] === '/') {
        saida += `</${nome}>`;
      } else {
        pilha.push({ nome, ns: novo });
        atual = novo;
      }
      continue;
    }
    if (m[5] !== undefined) {
      if (pilha.length) saida += escTexto(decodificar(m[5]));
      else if (m[5].trim()) throw new Error('c14n: texto fora do elemento raiz');
    }
  }
  if (pilha.length) throw new Error('c14n: XML mal formado');
  return saida;
}
