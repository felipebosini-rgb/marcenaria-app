#!/usr/bin/env bash
# Fumaça da implantação na nuvem (roda no CI, onde há Docker): constrói a imagem, valida o Caddyfile e o compose,
# liga o contêiner, espera ficar "healthy", entra com usuário e senha, faz um backup e desliga com SIGTERM.
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -f nuvem/Dockerfile -t klistocch:ci .
docker run --rm -v "$PWD/nuvem/Caddyfile:/etc/caddy/Caddyfile:ro" -e KLISTOCCH_DOMINIO=gestao.exemplo.com.br -e KLISTOCCH_EMAIL_TLS=ti@exemplo.com.br \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
cp nuvem/.env.exemplo nuvem/.env && (cd nuvem && docker compose config -q) && rm nuvem/.env
docker rm -f kl-ci >/dev/null 2>&1 || true
docker run -d --name kl-ci -p 127.0.0.1:18080:8080 -e KLISTOCCH_DOMINIO=localhost -e KLISTOCCH_CONFIAR_PROXY=0 \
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
CK=$(curl -s -D - -o /dev/null -H 'Origin: http://localhost:18080' -H 'Content-Type: application/json' -d '{"usuario":"ci-teste","senha":"senha-do-ci-123"}' $U/api/login | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \(kl_sessao=[^;]*\).*/\1/p')
[ -n "$CK" ] || { echo "login falhou"; docker logs kl-ci; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $CK" $U/api/all)" = 200 ] || { echo "com login deveria ser 200"; exit 1; }
# (resposta numa variável: com pipefail, "curl | grep -q" falha quando o grep fecha o cano antes do fim)
bk=$(curl -s -H "Cookie: $CK" -H 'Origin: http://localhost:18080' -X POST $U/api/backup/agora)
grep -q '"provado":true' <<<"$bk" || { echo "backup falhou: $bk"; docker logs kl-ci; exit 1; }
pagina=$(curl -s $U/)
grep -q 'Klistocch' <<<"$pagina" || { echo "tela não abriu"; exit 1; }
docker exec kl-ci test -s /srv/servidor/icp-brasil.pem && echo "cadeia ICP-Brasil presente" || echo "Aviso: sem a cadeia ICP-Brasil na imagem"
docker stop -t 40 kl-ci >/dev/null
codigo=$(docker inspect -f '{{.State.ExitCode}}' kl-ci)
docker logs kl-ci | tail -5
docker rm kl-ci >/dev/null
[ "$codigo" = 0 ] || { echo "saiu com $codigo"; exit 1; }
echo "Nuvem OK: imagem, Caddyfile, compose, saúde, login, backup e desligamento."
