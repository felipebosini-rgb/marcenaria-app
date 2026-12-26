#!/usr/bin/env bash
# Fumaça da implantação na nuvem (roda no CI, onde há Docker): constrói a imagem, valida o Caddyfile e o compose,
# liga o contêiner, espera ficar "healthy", entra com usuário e senha, faz um backup e desliga com SIGTERM.
# Plataforma: a mesma do servidor de verdade (ARM64, Oracle Ampere); KLISTOCCH_PLATAFORMA=linux/amd64 para Intel/AMD.
# Nunca toca no nuvem/.env de verdade: o compose é conferido numa pasta temporária com uma cópia do .env.exemplo.
set -euo pipefail
cd "$(dirname "$0")/.."
PLAT="${KLISTOCCH_PLATAFORMA:-linux/arm64}"
echo "plataforma: $PLAT (este computador: $(uname -m))"
docker build --platform "$PLAT" -f nuvem/Dockerfile -t klistocch:ci .
[ "$(docker image inspect -f '{{.Architecture}}' klistocch:ci)" = "${PLAT#linux/}" ] || { echo "a imagem não saiu para $PLAT"; exit 1; }
docker run --rm --platform "$PLAT" -v "$PWD/nuvem/Caddyfile:/etc/caddy/Caddyfile:ro" -e KLISTOCCH_DOMINIO=gestao.exemplo.com.br -e KLISTOCCH_EMAIL_TLS=ti@exemplo.com.br \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
TMPENV=$(mktemp -d)
trap 'rm -rf "$TMPENV"' EXIT
cp nuvem/.env.exemplo "$TMPENV/.env"
cp nuvem/Caddyfile "$TMPENV/Caddyfile"
cfg=$(KLISTOCCH_PLATAFORMA="$PLAT" docker compose --project-directory "$TMPENV" -f nuvem/docker-compose.yml config)
[ "$(grep -c "platform: $PLAT" <<<"$cfg")" = 2 ] || { echo "compose sem a plataforma $PLAT nos dois serviços"; echo "$cfg"; exit 1; }
portas=$(docker compose --project-directory "$TMPENV" -f nuvem/docker-compose.yml config --format json \
  | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(t).services.klistocch.ports||[])))')
[ "$portas" = "[]" ] || { echo "a porta 8080 do Klistocch não pode ser publicada: $portas"; exit 1; }
docker rm -f kl-ci >/dev/null 2>&1 || true
docker run -d --platform "$PLAT" --name kl-ci -p 127.0.0.1:18080:8080 -e KLISTOCCH_DOMINIO=localhost -e KLISTOCCH_CONFIAR_PROXY=0 \
  -e KLISTOCCH_CHAVE_MESTRA=chave-mestra-so-do-ci-com-mais-de-32-caracteres -e KLISTOCCH_ADMIN_USUARIO=ci-teste -e KLISTOCCH_ADMIN_SENHA=senha-do-ci-123 \
  -e KLISTOCCH_BACKUP_DESTINO=pasta klistocch:ci
for i in $(seq 1 60); do
  st=$(docker inspect -f '{{.State.Health.Status}}' kl-ci); [ "$st" = healthy ] && break
  [ "$(docker inspect -f '{{.State.Running}}' kl-ci)" = true ] || { docker logs kl-ci; exit 1; }
  sleep 2
done
echo "saúde: $st"; [ "$st" = healthy ] || { docker logs kl-ci; exit 1; }
U=http://localhost:18080
[ "$(curl -s -o /dev/null -w '%{http_code}' $U/api/all)" = 401 ] || { echo "sem login deveria ser 401"; exit 1; }
CK=$(curl -s -D - -o /dev/null -H 'Origin: http://localhost:18080' -H 'Content-Type: application/json' -d '{"usuario":"ci-teste","senha":"senha-do-ci-123"}' $U/api/login | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \(__Host-kl_sessao=[^;]*\).*/\1/p')
[ -n "$CK" ] || { echo "login falhou"; docker logs kl-ci; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $CK" $U/api/all)" = 200 ] || { echo "com login deveria ser 200"; exit 1; }
# (resposta numa variável: com pipefail, "curl | grep -q" falha quando o grep fecha o cano antes do fim)
bk=$(curl -s -H "Cookie: $CK" -H 'Origin: http://localhost:18080' -X POST $U/api/backup/agora)
grep -q '"provado":true' <<<"$bk" || { echo "backup falhou: $bk"; docker logs kl-ci; exit 1; }
pagina=$(curl -s $U/)
grep -q 'Klistocch' <<<"$pagina" || { echo "tela não abriu"; exit 1; }
# marceneiro pelo link: manifesto e service worker com os tipos certos
cab=$(curl -s -D - -o /dev/null $U/manifest.webmanifest | tr -d '\r')
grep -qi '^content-type: application/manifest+json' <<<"$cab" || { echo "manifesto sem o tipo certo: $cab"; exit 1; }
cab=$(curl -s -D - -o /dev/null $U/sw.js | tr -d '\r')
grep -qi '^service-worker-allowed: /' <<<"$cab" || { echo "service worker sem Service-Worker-Allowed: $cab"; exit 1; }
docker exec kl-ci test -s /srv/servidor/icp-brasil.pem && echo "cadeia ICP-Brasil presente" || echo "Aviso: sem a cadeia ICP-Brasil na imagem"
docker stop -t 40 kl-ci >/dev/null
codigo=$(docker inspect -f '{{.State.ExitCode}}' kl-ci)
docker logs kl-ci | tail -5
docker rm kl-ci >/dev/null
[ "$codigo" = 0 ] || { echo "saiu com $codigo"; exit 1; }
echo "Nuvem OK ($PLAT): imagem, Caddyfile, compose, saúde, login, backup, campo pelo link e desligamento."
