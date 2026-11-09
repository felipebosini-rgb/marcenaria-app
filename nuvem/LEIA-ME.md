# Klistocch na nuvem

O mesmo servidor (`servidor/` e `web/`), ligado com `KLISTOCCH_NUVEM=1` num servidor Linux com Docker, atrás do Caddy (HTTPS automático). O escritório entra pelo endereço `https://` da empresa (hoje `https://klistocch.marceneiro.app`), e os marceneiros pelo link `https://klistocch.marceneiro.app/?campo` no navegador do celular, de qualquer lugar.

Servidor de produção: **Oracle Cloud, Ampere A1 (ARM64)**. A imagem e o compose saem para `linux/arm64` por padrão (`KLISTOCCH_PLATAFORMA` no `.env` troca para `linux/amd64` num servidor Intel/AMD). Não há mais APK nem instalador do Windows novos: os que já existem continuam funcionando, e o código deles (`app/`, `launcher/`, `instalador/`) fica no repositório só como histórico.

## O que muda em relação ao computador da marcenaria

| No computador (Windows, instalações antigas) | Na nuvem |
|---|---|
| Quem abre no próprio PC é o escritório; outros PCs usam a chave de 6 números | Cada pessoa do escritório entra com usuário e senha (sessão de 30 dias, cookie seguro) |
| Celular: app Klistocch Campo (APK antigo) com chave de 6 números, só no Wi-Fi | Celular: o link `https://…/?campo` no navegador, "adicionar à tela inicial" e chave de 12 números, de qualquer lugar. Sem APK |
| Atualizar: instalador novo | Atualizar: `git pull && docker compose up -d --build` no servidor |
| Senhas cifradas pela conta do Windows (DPAPI) | Senhas cifradas com a chave mestra da implantação (AES-256-GCM) |
| Backup para pendrive/HD/Google Drive, de hora em hora | Backup diário para Cloudflare R2/S3 (cifrado) ou um volume, conferido a cada vez |
| "Abrir no SketchUp" abre o arquivo no PC do servidor | Baixe o arquivo e abra no SketchUp do seu computador |
| Aviso de pagamento do Asaas só com endereço público | O webhook funciona direto: `https://SEU_ENDEREÇO/webhooks/asaas` |

A NF-e é emitida pelo provedor escolhido em Configurações → Nota fiscal (Focus NFe ou Nuvem Fiscal), igual nos dois modos. A busca de notas de compra na Receita usa o certificado A1 cadastrado em Configurações → Certificado digital.

## Colocar no ar (um servidor, uma empresa)

Servidor que **já roda o SGPC** (é o caso do servidor de produção na Oracle): o passo 6 (ligar) é outro, porque o Caddy é o do SGPC; siga [No mesmo servidor do SGPC](#no-mesmo-servidor-do-sgpc-um-caddy-só).

1. **Servidor**: na Oracle Cloud, siga a seção [Oracle Cloud (Ampere ARM64)](#oracle-cloud-ampere-arm64) abaixo. Em outra VPS Linux (1 GB de memória e 20 GB de disco bastam para começar), instale o Docker (`curl -fsSL https://get.docker.com | sh`) e, se ela for Intel/AMD, ponha `KLISTOCCH_PLATAFORMA=linux/amd64` no `.env`.
2. **Endereço**: no DNS do domínio, crie um registro **A** (ex.: `gestao.suaempresa.com.br`) apontando para o IP do servidor. Libere as portas 80 e 443.
3. **Backup**: na Cloudflare, crie um balde R2 (ex.: `klistocch-backup`) e um token de API do R2 com permissão *Object Read & Write* só nesse balde. Anote o endpoint (`https://<conta>.r2.cloudflarestorage.com`), a chave e o segredo.
4. **Código**: copie o repositório para o servidor (`git clone`) e entre em `nuvem/`.
5. **Configuração**: `cp .env.exemplo .env` e preencha. Gere a chave mestra com `openssl rand -base64 33`. **Guarde o `.env` num cofre de senhas**: sem a chave mestra as senhas guardadas e os backups não abrem.
6. **Ligar**: `docker compose up -d --build`. Em um ou dois minutos o Caddy tira o certificado e `https://SEU_ENDEREÇO` abre a tela de entrada.
7. **Primeiro acesso**: entre com `KLISTOCCH_ADMIN_USUARIO` / `KLISTOCCH_ADMIN_SENHA` (é o administrador), troque a senha em Configurações → Acesso, crie os usuários e **apague a linha `KLISTOCCH_ADMIN_SENHA` do `.env`**. Dois papéis, como no SGPC: **administrador** (banco, certificado, nota fiscal, backup, usuários, importação) e **escritório** (clientes, projetos, notas, financeiro). Fica sempre pelo menos um administrador; o administrador redefine a senha de quem esqueceu.
8. **Marceneiros (celular)**: Configurações → Acesso mostra a chave de 12 números. Mande ao marceneiro o link `https://SEU_ENDEREÇO/?campo` e a chave. Ele abre no Chrome (Android) ou no Safari (iPhone), digita a chave e toca em "Adicionar à tela inicial" (a própria tela ensina). Depois disso o Klistocch Campo abre pelo ícone, em tela cheia, e a tela abre mesmo sem internet na obra; fotos e alterações ficam guardadas no celular e seguem quando a internet voltar. (O app Android antigo, se alguém ainda tiver, continua entrando com o endereço e a chave.)
9. **Banco, certificado e nota fiscal**: configure como no computador (Configurações). No Asaas, cadastre o webhook `https://SEU_ENDEREÇO/webhooks/asaas` com o mesmo token salvo no Klistocch.

## Oracle Cloud (Ampere ARM64)

O servidor de produção é uma instância **VM.Standard.A1.Flex** (Ampere, ARM64) com **Ubuntu 22.04 ou 24.04**. A imagem do Klistocch e a do Caddy saem para `linux/arm64`; nada precisa ser compilado à parte.

1. **Instância**: crie a VM com Ubuntu, 1 OCPU e 6 GB de memória já sobram (o plano gratuito permite até 4 OCPU / 24 GB). Na criação, cole a sua chave SSH pública. Anote o **IP público** (de preferência reservado, para não mudar).
2. **Rede da Oracle (VCN → Security List, ou um Network Security Group da VM)**: regras de entrada (ingress)
   - TCP **22** só do IP do dono (`SEU.IP/32`), nunca `0.0.0.0/0`;
   - TCP **80** de `0.0.0.0/0` (o Let's Encrypt confere por ela e o Caddy manda para o https);
   - TCP **443** de `0.0.0.0/0` (e UDP 443, opcional, para HTTP/3).
3. **Firewall do próprio Ubuntu**: a imagem Ubuntu da Oracle vem com regras `iptables` que **recusam tudo além do SSH**, mesmo com a Security List liberada. Só a Security List não basta: sem os comandos abaixo o site não abre e o certificado não sai. Abra 80 e 443 antes da regra de recusa e grave para valer depois de reiniciar:
   ```sh
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```
   (Confira com `sudo iptables -L INPUT -n --line-numbers`: as duas linhas novas precisam aparecer **antes** do `REJECT`.) Não use `ufw` junto: ele briga com essas regras.
4. **Processador**: `uname -m` precisa responder `aarch64`. Se responder `x86_64`, a instância não é Ampere: ponha `KLISTOCCH_PLATAFORMA=linux/amd64` no `.env`.
5. **Memória de troca**: com 1 GB de memória ou menos (`free -h`), crie 2 GB de swap antes de construir a imagem:
   ```sh
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```
6. **Relógio**: deixe o servidor em UTC (o padrão da Oracle). O contêiner do Klistocch usa `TZ=America/Sao_Paulo` (no `Dockerfile` e no `docker-compose.yml`), então o backup das 3h e as datas do dia saem no horário de Brasília. Não mude o fuso do Ubuntu.
7. **Docker**: `curl -fsSL https://get.docker.com | sh` e `sudo usermod -aG docker $USER` (saia e entre de novo no SSH).
8. **DNS**: no painel do domínio `marceneiro.app`, crie um registro **A** `klistocch` → IP público da instância (se usar a Cloudflare, comece com a nuvem **cinza**, "DNS only", até o certificado sair). Confira de fora: `dig +short klistocch.marceneiro.app` mostra o IP.
9. **HTTPS é obrigatório**: todo domínio `.app` está na lista HSTS dos navegadores, que **só abrem com https** (não existe "entrar por http para testar"). Por isso as portas 80 e 443 têm de estar abertas antes do primeiro `docker compose up`: o Caddy tira o certificado sozinho nos primeiros minutos. O link do marceneiro e o "adicionar à tela inicial" também só funcionam com https.
10. **Ligar**: siga os passos 3 a 7 de "Colocar no ar" acima (backup R2, `git clone`, `.env`, `docker compose up -d --build`, primeiro acesso). Se o servidor já roda o SGPC, ligue pela seção [No mesmo servidor do SGPC](#no-mesmo-servidor-do-sgpc-um-caddy-só).
11. **Conferir de fora** (do seu computador, não do servidor):
    ```sh
    curl -sI https://klistocch.marceneiro.app/ | head -5                       # HTTP/2 200 e strict-transport-security
    curl -s  https://klistocch.marceneiro.app/api/ping                         # {"ok":true,...,"nuvem":true}
    curl -sI https://klistocch.marceneiro.app/manifest.webmanifest | grep -i content-type   # application/manifest+json
    curl -s -o /dev/null -w '%{http_code}\n' https://klistocch.marceneiro.app/api/all       # 401 (sem login)
    curl -s -o /dev/null -w '%{http_code}\n' https://klistocch.marceneiro.app/api/saude     # 404 (a saúde não sai para a internet)
    ```
    E, para conferir que a porta interna está fechada: `curl -m 5 http://IP_DA_INSTANCIA:8080/` precisa **falhar**.
12. **Backup e restauração antes dos dados reais**: com o Klistocch ainda vazio (ou com dados de teste), clique em Configurações → Backup → "Fazer backup agora" e confira "provado". Depois **restaure num volume separado** (seção [Restaurar um backup](#restaurar-um-backup), só até o `restaurar.js` terminar com a mensagem final; não troque o volume) e apague o volume de teste: `docker volume rm klistocch_restaurado`. Só depois disso leve os dados de verdade.
13. **Asaas**: no painel do Asaas, cadastre o webhook `https://klistocch.marceneiro.app/webhooks/asaas`, com o mesmo token salvo no Klistocch. Faça um pagamento de teste no ambiente de homologação e confira que a parcela baixou.

## No mesmo servidor do SGPC (um Caddy só)

Use este modo quando o servidor **já roda o SGPC** (`~/sgpc/nuvem/implantar`, projeto `sgpc`). O SGPC tem o seu
Caddy nas portas 80 e 443; um segundo Caddy (o do `docker-compose.yml` daqui) não consegue ligar nas mesmas portas.
Então o Klistocch sobe **sem** Caddy próprio e o Caddy do SGPC passa a atender também `klistocch.marceneiro.app`:

- `docker-compose.junto-sgpc.yml` (usado junto com o `docker-compose.yml`) tira o serviço `caddy` e liga o
  contêiner do Klistocch à rede do SGPC (`sgpc_default`) com o nome `klistocch`. A porta 8080 continua sem publicar.
- `sites/klistocch.caddy` é o bloco HTTPS do Klistocch (as mesmas regras do `Caddyfile` daqui: envios até 410 MB,
  HSTS, `/api/saude` fechado, `X-Real-IP`). Ele é copiado para a pasta `sites/` do SGPC, que o inclui.
- O certificado sai pelo Let's Encrypt com o e-mail do SGPC (`SGPC_EMAIL_TLS`); `KLISTOCCH_EMAIL_TLS` não é usado.
- Precisa do SGPC com a pasta `sites/` (versão do SGPC com "Outros sistemas no mesmo servidor" no
  `nuvem/implantar/LEIA-ME.md`) e do Docker Compose 2.24 ou mais novo (`docker compose version`).

Passo a passo, no servidor (SSH como `ubuntu@sgpc`). Cada comando tem, embaixo, o que ele faz e o que deve aparecer.

1. **DNS**: no painel do domínio `marceneiro.app`, registro **A** `klistocch` → o mesmo IP público do servidor do
   SGPC (nuvem **cinza** na Cloudflare até o certificado sair). Confira:
   ```sh
   dig +short klistocch.marceneiro.app
   ```
   Mostra o IP do servidor. Se não mostrar nada, espere alguns minutos e repita antes de seguir (sem DNS certo o
   certificado não sai, e o Let's Encrypt bloqueia o endereço por uma hora depois de 5 tentativas erradas).

2. **Atualizar o SGPC** (traz a pasta `sites/` e o `import` no Caddyfile):
   ```sh
   cd ~/sgpc && git pull
   ```
   Baixa a versão nova do repositório do SGPC. Deve listar `nuvem/implantar/Caddyfile` e `sites/LEIA-ME.md` entre os
   arquivos mudados (ou "Already up to date" se já estava).
   ```sh
   cd ~/sgpc/nuvem/implantar && docker compose up -d caddy
   ```
   Recria **só o Caddy** do SGPC para ele enxergar a pasta `sites/`. Aparece `Container sgpc-caddy-1 Started`
   (ou `Recreated`). O SGPC fica alguns segundos sem responder (o HTTPS para enquanto o Caddy reinicia); azul,
   verde e banco não param. Faça fora do horário de uso. Confira:
   ```sh
   docker compose exec caddy ls /etc/caddy/sites
   ```
   Lista `LEIA-ME.md` (a pasta chegou ao Caddy).

3. **Baixar o Klistocch**:
   ```sh
   cd ~ && git clone https://github.com/felipebosini-rgb/klistocch.git && cd ~/klistocch/nuvem
   ```
   Cria a pasta `~/klistocch` e entra em `nuvem/`.

4. **Backup em balde separado**: na Cloudflare, R2 → criar balde `klistocch-backup` (não use o `sgpc-backups`) e um
   token *Object Read & Write* **só nesse balde**. Assim um sistema nunca enxerga nem apaga os backups do outro.

5. **Configuração**:
   ```sh
   cp .env.exemplo .env && nano .env
   ```
   Abre o arquivo para preencher. Deixe `KLISTOCCH_DOMINIO=klistocch.marceneiro.app`; apague a linha
   `KLISTOCCH_EMAIL_TLS` (não é usada aqui); gere a chave mestra com `openssl rand -base64 33`; preencha
   `KLISTOCCH_ADMIN_SENHA` e as `KLISTOCCH_S3_*` do balde do passo 4; e **tire o `#`** da linha
   `COMPOSE_FILE=docker-compose.yml:docker-compose.junto-sgpc.yml`. Essa linha faz todo `docker compose` desta
   pasta (inclusive os de "Dia a dia" e "Restaurar um backup") usar os dois arquivos, sem o Caddy próprio.
   Grave com Ctrl+O, Enter, e saia com Ctrl+X. **Guarde o `.env` num cofre de senhas.**
   ```sh
   docker compose config --services
   ```
   Confere a configuração: deve aparecer só `klistocch` (sem `caddy`). Se aparecer `caddy`, a linha `COMPOSE_FILE`
   ainda está com `#`.

6. **Ligar o Klistocch**:
   ```sh
   docker compose up -d --build --remove-orphans
   ```
   Constrói a imagem (alguns minutos na primeira vez) e liga o contêiner. No fim aparece
   `Container klistocch-klistocch-1 Started`. O `--remove-orphans` apaga um `klistocch-caddy-1` que tenha sobrado de
   uma tentativa anterior com o Caddy próprio. Se aparecer `network sgpc_default declared as external, but could not
   be found`, o SGPC não está no ar: `cd ~/sgpc/nuvem/implantar && docker compose ps`.
   ```sh
   docker compose ps
   ```
   Depois de um minuto, `klistocch` aparece `Up ... (healthy)`.

7. **Entregar o bloco HTTPS ao Caddy do SGPC**:
   ```sh
   cp ~/klistocch/nuvem/sites/klistocch.caddy ~/sgpc/nuvem/implantar/sites/
   ```
   Copia o bloco do Klistocch para a pasta que o Caddy do SGPC lê. Não aparece nada (sem erro = copiou).
   ```sh
   cd ~/sgpc/nuvem/implantar && docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
   ```
   Confere a configuração inteira do Caddy sem aplicar. A última linha deve ser `Valid configuration`.
   ```sh
   docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```
   Aplica sem parar o SGPC (nada cai). Aparecem só linhas `"level":"info"` (ou nada); nenhuma com `"level":"error"`.

8. **Certificado**: em um ou dois minutos o Caddy tira o certificado de `klistocch.marceneiro.app`:
   ```sh
   docker compose logs caddy --since 10m | grep -i 'klistocch.marceneiro.app' | tail -5
   ```
   Mostra o pedido do certificado; a linha boa tem `certificate obtained successfully`.

9. **Conferir de fora** (do seu computador): os mesmos comandos do passo 11 da seção
   [Oracle Cloud](#oracle-cloud-ampere-arm64), a começar por
   ```sh
   curl -sI https://klistocch.marceneiro.app/ | head -5
   ```
   Deve mostrar `HTTP/2 200` e `strict-transport-security`. Confira também que o SGPC continua abrindo (o painel
   e um cliente dele) e que `curl -m 5 http://IP_DO_SERVIDOR:8080/` **falha** (porta interna fechada).

10. **Primeiro acesso, backup provado e Asaas**: passos 7 a 9 de "Colocar no ar" e 12 e 13 da seção Oracle Cloud.

**Se não abrir:**
- `docker compose logs caddy --since 15m | grep -i klistocch` (na pasta do SGPC): `no such host` = o Klistocch não
  está na rede `sgpc_default` (refaça o passo 6, com a linha `COMPOSE_FILE` sem `#`); `NXDOMAIN`, `unauthorized` ou
  `timeout` no pedido do certificado = DNS errado ou porta 80 fechada (passo 1 e o firewall da Oracle, passo 3 da
  seção Oracle Cloud). Corrigido o DNS, `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`.
- `validate` com erro: o recado diz a linha de `klistocch.caddy`. Enquanto isso o Caddy continua com a configuração
  anterior (o SGPC não é afetado). Para desfazer: `rm ~/sgpc/nuvem/implantar/sites/klistocch.caddy` e `reload`.
- `502` no navegador: o Klistocch está fora do ar ou ainda não `healthy` (`cd ~/klistocch/nuvem && docker compose ps`
  e `docker compose logs --tail 50 klistocch`).

**Dia a dia neste modo**: atualizar é `cd ~/klistocch/nuvem && git pull && docker compose up -d --build` (com a
linha `COMPOSE_FILE` no `.env`, os dois arquivos entram sozinhos). Se uma versão nova mudar `sites/klistocch.caddy`,
copie de novo (passo 7: `cp`, `validate`, `reload`). O teste `tools/fumaca-nuvem.sh` confere o modo com Caddy
próprio; ele não se aplica a este modo (aqui quem confere é o passo 7 e o 9). Com a Cloudflare na frente (nuvem
laranja), o `trusted_proxies` vai no bloco global do `Caddyfile` do **SGPC** (vale para os dois sistemas).

## Notas de compra pela Receita (cadeia ICP-Brasil)

A busca automática das notas de compra fala direto com a Receita, que usa certificados da ICP-Brasil (o Windows conhece, o Linux não). A imagem tenta baixar a cadeia do site do ITI; se o aviso "sem a cadeia ICP-Brasil" aparecer no `docker compose logs`, gere uma vez na pasta dos dados:

1. Num computador com Windows, baixe `https://acraiz.icpbrasil.gov.br/credenciadas/CertificadosAC-ICP-Brasil/ACcompactado.zip` e copie para o servidor.
2. `docker compose cp ACcompactado.zip klistocch:/tmp/` e `docker compose exec klistocch node servidor/fiscal/bin/icp-brasil.ts --zip /tmp/ACcompactado.zip --saida /dados/icp-brasil.pem`
3. `docker compose restart klistocch`. Confira as impressões SHA-256 das raízes que o comando mostra com as publicadas pelo ITI.

A NF-e emitida pelo provedor (Focus NFe, Nuvem Fiscal) não precisa disso.

## Dia a dia

- **Ver se está no ar**: `docker compose ps` (o Klistocch aparece `healthy`) e `docker compose logs -f klistocch`.
- **Backup**: todo dia às `KLISTOCCH_BACKUP_HORA` (padrão 3h). Configurações → Backup mostra o último, se foi conferido e se está atrasado; "Fazer backup agora" roda na hora. Guarda 30 diários e o primeiro de cada mês por 12 meses. Fotos, arquivos do projeto, XML das NF-e e certificados vão uma vez cada.
- **Atualizar a versão**: `git pull && docker compose up -d --build` (é a única forma de atualizar: não há mais pacote nem instalador a baixar). O servidor fica fora do ar alguns segundos: o Caddy segura os pedidos por até 30 s, e os celulares guardam o que fizerem nesse meio-tempo e mandam depois. Os celulares pegam a tela nova na próxima abertura com internet.
- **Voltar uma versão**: `git checkout <versão anterior> && docker compose up -d --build`. Os dados não mudam de formato entre versões (só ganham campos novos).

## Restaurar um backup

Sempre num volume novo; o volume em uso fica intacto (dá para voltar a ele).

```sh
cd nuvem
docker compose stop klistocch
# ver os backups (o último é o mais recente)
docker compose run --rm --no-deps -v klistocch_restaurado:/restaurado klistocch node servidor/restaurar.js /restaurado lista
# restaurar o mais recente (ou acrescente o id de um da lista)
docker compose run --rm --no-deps -v klistocch_restaurado:/restaurado klistocch node servidor/restaurar.js /restaurado
```

O banco e cada arquivo são conferidos (sha256); precisa da mesma `KLISTOCCH_CHAVE_MESTRA` do `.env`. Depois de conferir a mensagem final, troque o volume dos dados no `docker-compose.yml`:

```yaml
services:
  klistocch:
    volumes:
      - restaurado:/dados          # era: dados:/dados
      - backups:/backups
volumes:
  restaurado:
    external: true
    name: klistocch_restaurado
```

e ligue: `docker compose up -d`. A pasta restaurada já conhece os backups do destino: o próximo backup continua a lista, sem esconder os anteriores.

**Proteções**: se o volume de dados sumir ou for montado errado (tem usuários mas não tem o banco), o servidor não liga e explica. Se ligar com o banco vazio e o último backup tiver dados, o backup diário fica suspenso (aparece em Configurações → Backup) para não virar "o mais recente". Para começar vazio de propósito: `KLISTOCCH_INICIAR_VAZIO=1` e `KLISTOCCH_BACKUP_PERMITIR_VAZIO=1` (uma vez).

## Levar os dados do computador da marcenaria para a nuvem

1. No computador, feche o Klistocch (bandeja → Encerrar) e copie da pasta dos dados (`C:\ProgramData\Klistocch\dados`) o `db.json` e as pastas `fotos`, `arquivos` e `certificados` para o servidor da nuvem (ex.: com o WinSCP).
2. Na nuvem, com o Klistocch parado (`docker compose stop klistocch`), copie para o volume: `docker compose cp db.json klistocch:/dados/db.json` e o mesmo para cada pasta (`docker compose cp fotos klistocch:/dados/`). Depois `docker compose start klistocch`.
3. **Cadastre de novo as senhas** (banco, certificados, provedor da NF-e) em Configurações: as do Windows estão cifradas pela conta do Windows e não abrem em outro lugar. Passe a nova chave aos celulares. A numeração da NF-e continua depois da maior nota que está no `db.json` (mesmo sem o `config.json` antigo); confira o próximo número em Configurações → Nota fiscal antes de emitir.

## Segurança (o que já vem feito)

- Só o Caddy fala com a internet; o Klistocch ouve na rede interna do Docker. O endereço de quem pede vem do `X-Real-IP` que o Caddy escreve (só com `KLISTOCCH_CONFIAR_PROXY=1`, ligado no compose); o `X-Forwarded-For` e o `X-Forwarded-Host` não são usados. O Caddy recebe só o domínio e o e-mail, não a chave mestra.
- Só o endereço de `KLISTOCCH_DOMINIO` é aceito; pedidos de outros sites (Origin diferente) são recusados.
- Senhas com scrypt (fora do laço do servidor); 12 tentativas por minuto por endereço (IPv6 pela faixa /64) e 10 senhas erradas travam o usuário por 15 minutos; 10 chaves erradas travam o endereço por 10 minutos, mas quem já entrou (ou o celular com a chave certa) continua entrando.
- O primeiro usuário vem só do `.env`. Arquivo de usuários danificado nunca vira "primeiro acesso": recupera da cópia ou o login fica fora até restaurar.
- Dois servidores na mesma pasta de dados não ligam juntos (trava com batida a cada 10 s).
- Pedido grande demais é recusado antes de ler (413); envio parado por 60 s cai (408).
- `docker stop` espera até 25 s os pedidos em andamento (uma nota sendo emitida, um arquivo chegando) e grava tudo antes de sair.
- Com a Cloudflare na frente (proxy laranja), configure `trusted_proxies` e `client_ip_headers CF-Connecting-IP` no Caddyfile (comentário no arquivo), senão todos aparecem com o mesmo IP.
- Fotos e arquivos: na nuvem o navegador confere a sessão a cada uso (sem cópia válida depois de "Sair"); "Sair" também apaga a cópia dos dados e as fotos pendentes guardadas no navegador.

## Testar no próprio computador

Com o Docker Desktop: `cd nuvem/teste-local && docker compose up --build` e abra `http://localhost:8090` (usuário `teste`, senha `teste-local-123`). Sem HTTPS e sem backup externo: só para ver funcionando.

## Mais de uma empresa

Uma instalação por empresa: copie a pasta `nuvem/` (ou use outro `name:` no compose) com outro `.env`, outro domínio (ex.: `outra.marceneiro.app`, com o seu registro A) e outra `KLISTOCCH_INSTANCIA`. Cada empresa tem o seu link de marceneiro (`https://<domínio dela>/?campo`) e a sua chave de 12 números; não há APK nem instalador por empresa. Num servidor que já roda o SGPC, cada empresa entra como em [No mesmo servidor do SGPC](#no-mesmo-servidor-do-sgpc-um-caddy-só): outro nome de projeto (`name:`), outro alias na rede `sgpc_default` e outro arquivo em `sites/` com o domínio dela. Sem SGPC, num servidor só, o Caddy de uma instalação ocupa as portas 80/443: para a segunda empresa no mesmo servidor, acrescente o domínio dela ao Caddyfile da primeira apontando para o contêiner da segunda, ou espere o porteiro (vários processos, um por empresa, desenhado em `docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md` §8), que fica para quando houver mais clientes.
