# Klistocch na nuvem: a mesma pasta servidor/ e web/ do instalador do Windows, ligada no modo nuvem.
# Construir na raiz do repositório:
#   docker build -f nuvem/Dockerfile -t klistocch:1.0 .
# Node 22.22 (o pacote fiscal em TypeScript roda direto, sem compilar). Sem dependências npm.
FROM node:22.22.0-bookworm-slim
# tzdata: datas do dia (backup, agenda) em Brasília; ca-certificates: https para Asaas, Sicredi e o emissor da NF-e
RUN apt-get update && apt-get install -y --no-install-recommends tzdata ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY servidor/ servidor/
COPY web/ web/
# cadeia ICP-Brasil (a Receita usa certificados que o Linux não conhece): tenta baixar do ITI na construção. Se não der
# (o site do ITI também usa ICP-Brasil), a imagem sobe sem ela: só a busca de notas de compra na Receita e o modo "direto
# na SEFAZ" precisam dela, e ela pode ser gerada depois na pasta dos dados (nuvem/LEIA-ME.md). A NF-e pelo provedor não usa.
RUN node servidor/fiscal/bin/icp-brasil.ts --saida servidor/icp-brasil.pem || echo "Aviso: sem a cadeia ICP-Brasil"
# /restaurado: ponto de montagem para restaurar um backup num volume novo (já com o dono certo)
RUN mkdir -p /dados /backups /restaurado && chown node:node /dados /backups /restaurado
# KLISTOCCH_CONFIAR_PROXY fica no docker-compose (só vale com o Caddy na frente e a porta 8080 fechada)
ENV NODE_ENV=production TZ=America/Sao_Paulo \
    KLISTOCCH_NUVEM=1 KLISTOCCH_DADOS=/dados KLISTOCCH_PORTA=8080 KLISTOCCH_BACKUP_DIR=/backups
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.KLISTOCCH_PORTA||8080)+'/api/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "servidor/server.js"]
