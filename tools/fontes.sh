#!/usr/bin/env bash
# Baixa as fontes da marca (Jost e Nunito Sans) para dentro do programa,
# para a tela ficar igual mesmo sem internet (app no celular e PC da marcenaria).
set -euo pipefail
RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$RAIZ/web/fonts"
TMP="$(mktemp -d)"
mkdir -p "$DEST"
cd "$TMP"
npm pack @fontsource/jost@5 @fontsource/nunito-sans@5 >/dev/null
i=0
for f in fontsource-*.tgz; do i=$((i+1)); mkdir "d$i"; tar xzf "$f" -C "d$i"; done
CSS="$DEST/fonts.css"
: > "$CSS"
add() { # família arquivo-base peso
  local arq
  arq=$(ls d*/package/files/"$2"-latin-"$3"-normal.woff2 2>/dev/null | head -1 || true)
  if [ -z "$arq" ]; then echo "faltou $2 $3"; return; fi
  cp "$arq" "$DEST/"
  printf "@font-face{font-family:'%s';font-style:normal;font-weight:%s;font-display:swap;src:url(%s) format('woff2')}\n" "$1" "$3" "$(basename "$arq")" >> "$CSS"
}
for w in 300 400 500 600; do add "Jost" "jost" "$w"; done
for w in 400 600 700; do add "Nunito Sans" "nunito-sans" "$w"; done
cat "$CSS"
ls "$DEST"
