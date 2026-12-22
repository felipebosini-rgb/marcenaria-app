#!/bin/sh
# App do iPad (Axiordos Arq): atualiza o código do moveis-cad, gera o PWA num contêiner Rust e troca a
# pasta que o Caddy serve (nuvem/publicado/arq). Rodar no servidor, dentro de nuvem/: sh publicar-arq.sh
# Não precisa de sudo nem de Rust instalado no servidor; precisa de git e docker. Não lê .env nem segredos.
set -eu

AQUI=$(cd "$(dirname "$0")" && pwd)
MOVEIS_CAD=${MOVEIS_CAD:-$HOME/moveis-cad}
PLATAFORMA=${KLISTOCCH_PLATAFORMA:-linux/arm64}   # Oracle Ampere; num servidor Intel/AMD: KLISTOCCH_PLATAFORMA=linux/amd64
IMAGEM=rust:1.97-bookworm
TRUNK=0.22.3

# a) código do moveis-cad (repositório público; o clone é feito uma vez, à mão)
if [ ! -d "$MOVEIS_CAD" ]; then
  echo "publicar-arq: não achei o moveis-cad em $MOVEIS_CAD." >&2
  echo "Clone-o uma vez:  git clone https://github.com/felipebosini-rgb/moveis-cad.git ~/moveis-cad" >&2
  echo "Ou aponte outra pasta:  MOVEIS_CAD=/caminho/do/moveis-cad sh publicar-arq.sh" >&2
  exit 1
fi
MOVEIS_CAD=$(cd "$MOVEIS_CAD" && pwd)
git -C "$MOVEIS_CAD" pull --ff-only

# b) build num contêiner. Roda como root dentro do contêiner (o trunk precisa escrever em dist/ e em
# target/); no fim o dono de dist/ volta para o usuário que rodou este script.
command -v docker >/dev/null 2>&1 || { echo "publicar-arq: docker não encontrado." >&2; exit 1; }

# as variáveis $... destes comandos são do shell DENTRO do contêiner (só o $TRUNK sai daqui)
# shellcheck disable=SC2016
CMD='set -eu
export PATH=/cargo-home/bin:$PATH
rustup target list --installed | grep -qx wasm32-unknown-unknown || rustup target add wasm32-unknown-unknown
if [ ! -x /cargo-home/bin/trunk ]; then cargo install --locked --version '"$TRUNK"' trunk; fi
cd /src/crates/web
trunk build --release
chown -R "$HOST_UID:$HOST_GID" dist'

docker run --rm --platform "$PLATAFORMA" \
  -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" \
  -e CARGO_HOME=/cargo-home \
  -e CARGO_TARGET_DIR=/alvo \
  -e XDG_CACHE_HOME=/cargo-home/registry/cache \
  -v "$MOVEIS_CAD:/src" \
  -v axiordos-cargo-registry:/cargo-home/registry \
  -v axiordos-cargo-bin:/cargo-home/bin \
  -v axiordos-target:/alvo \
  -w /src/crates/web \
  "$IMAGEM" sh -c "$CMD"

# c) conferir o build e trocar a pasta publicada
DIST="$MOVEIS_CAD/crates/web/dist"
for arquivo in "$DIST/index.html" "$DIST/sw.js"; do
  [ -f "$arquivo" ] || { echo "publicar-arq: o build não gerou $arquivo." >&2; exit 1; }
done
set -- "$DIST"/*.wasm
[ -f "$1" ] || { echo "publicar-arq: o build não gerou nenhum .wasm." >&2; exit 1; }

PUBLICADO="$AQUI/publicado"
mkdir -p "$PUBLICADO" || { echo "publicar-arq: não consigo criar $PUBLICADO (dono errado? rode antes do docker compose up)." >&2; exit 1; }
rm -rf "$PUBLICADO/arq.novo"
cp -R "$DIST" "$PUBLICADO/arq.novo"
if [ -d "$PUBLICADO/arq" ]; then
  mv "$PUBLICADO/arq" "$PUBLICADO/arq.antiga"
fi
if ! mv "$PUBLICADO/arq.novo" "$PUBLICADO/arq"; then
  [ -d "$PUBLICADO/arq.antiga" ] && mv "$PUBLICADO/arq.antiga" "$PUBLICADO/arq"
  echo "publicar-arq: falhou ao trocar a pasta; a versão anterior foi mantida." >&2
  exit 1
fi
rm -rf "$PUBLICADO/arq.antiga"

# d) o que ficou no ar
VERSAO_CACHE=$(grep -o "axiordos-web-[0-9a-f]*" "$PUBLICADO/arq/sw.js" | head -n 1)
echo "publicar-arq: pronto em $PUBLICADO/arq"
echo "versão do cache (sw.js): $VERSAO_CACHE"
echo "commit do moveis-cad publicado: $(git -C "$MOVEIS_CAD" log -1 --format='%H %s')"
