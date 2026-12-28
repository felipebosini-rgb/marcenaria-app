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

1. **Servidor**: na Oracle Cloud, siga a seção [Oracle Cloud (Ampere ARM64)](#oracle-cloud-ampere-arm64) abaixo. Em outra VPS Linux (1 GB de memória e 20 GB de disco bastam para começar), instale o Docker (`curl -fsSL https://get.docker.com | sh`) e, se ela for Intel/AMD, ponha `KLISTOCCH_PLATAFORMA=linux/amd64` no `.env`.
2. **Endereço**: no DNS do domínio, crie um registro **A** (ex.: `gestao.suaempresa.com.br`) apontando para o IP do servidor. Libere as portas 80 e 443.
3. **Backup**: na Cloudflare, crie um balde R2 (ex.: `klistocch-backup`) e um token de API do R2 com permissão *Object Read & Write* só nesse balde. Anote o endpoint (`https://<conta>.r2.cloudflarestorage.com`), a chave e o segredo.
4. **Código**: copie o repositório para o servidor (`git clone`) e entre em `nuvem/`.
5. **Configuração**: `cp .env.exemplo .env` e preencha. Gere a chave mestra com `openssl rand -base64 33`. **Guarde o `.env` num cofre de senhas**: sem a chave mestra as senhas guardadas e os backups não abrem.
6. **Ligar**: `docker compose up -d --build`. Em um ou dois minutos o Caddy tira o certificado e `https://SEU_ENDEREÇO` abre a tela de entrada.
7. **Primeiro acesso**: entre com `KLISTOCCH_ADMIN_USUARIO` / `KLISTOCCH_ADMIN_SENHA` (é o administrador), troque a senha em Configurações → Acesso, crie os usuários e **apague a linha `KLISTOCCH_ADMIN_SENHA` do `.env`**. Dois papéis, como no SGPC: **administrador** (banco, certificado, nota fiscal, backup, usuários, importação) e **escritório** (clientes, projetos, notas, financeiro). Fica sempre pelo menos um administrador; o administrador redefine a senha de quem esqueceu.
8. **Marceneiros (celular)**: Configurações → Acesso mostra a chave de 12 números. Mande ao marceneiro o link `https://SEU_ENDEREÇO/?campo` e a chave. Ele abre no Chrome (Android) ou no Safari (iPhone), digita a chave e toca em "Adicionar à tela inicial" (a própria tela ensina). Depois disso o Klistocch Campo abre pelo ícone, em tela cheia, e a tela abre mesmo sem internet na obra; fotos e alterações ficam guardadas no celular e seguem quando a internet voltar. (O app Android antigo, se alguém ainda tiver, continua entrando com o endereço e a chave.)
9. **Banco, certificado e nota fiscal**: configure como no computador (Configurações). No Asaas, cadastre o webhook `https://SEU_ENDEREÇO/webhooks/asaas` com o mesmo token salvo no Klistocch.
10. **WhatsApp oficial (opcional)**: em Configurações › WhatsApp oficial, cole a identificação do número, o token e a chave secreta do app da Meta, e cadastre no painel da Meta o webhook `https://SEU_ENDEREÇO/webhooks/whatsapp` com o token de verificação mostrado na tela. A **atendente com IA** é um módulo vendido à parte: só funciona com a linha `KLISTOCCH_MODULOS=atendente` no `.env` (sem ela, as mensagens continuam chegando e a equipe responde pela aba WhatsApp; na instalação do piloto da Klistocch, ponha essa linha). Com o módulo, ponha também no `.env` `KLISTOCCH_CLAUDE_CHAVE=` (chave da API do Claude) e, para transcrever os áudios, `KLISTOCCH_TRANSCRICAO_CHAVE=` (chave da API da OpenAI); religue com `docker compose up -d`, toque em "Gerar código" na mesma tela e mande `configurar` e o código do seu WhatsApp para o número da atendente: ela faz o questionário de primeiro uso e, no fim, pergunta se pode ligar. Passo a passo e decisões em `docs/WHATSAPP.md`.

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
10. **Ligar**: siga os passos 3 a 7 de "Colocar no ar" acima (backup R2, `git clone`, `.env`, `docker compose up -d --build`, primeiro acesso).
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
- **Voltar uma versão**: `git checkout <versão anterior> && docker compose up -d --build`. Para voltar a uma versão de antes de 26/12/2026, faça antes a seção **Voltar para uma versão antiga**, mais abaixo.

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

## Voltar para uma versão antiga

As senhas guardadas (banco, certificado, provedor da NF-e) agora ficam presas ao campo onde foram gravadas. Uma versão antiga só abre o formato anterior, então, antes de subi-la:

1. Pare o serviço: `docker compose stop klistocch`.
2. Volte as senhas para o formato antigo: `docker compose run --rm --no-deps klistocch node servidor/segredo-voltar.js`. Ele guarda a cópia `config.json.antes-de-voltar` e não grava nada se alguma senha não conferir.
3. Só então suba a versão antiga (o comando está em **Voltar uma versão**, acima).

Sem o passo 2, as senhas do banco e da nota fiscal deixam de funcionar na versão antiga.

Depois de conferir que o banco e a nota fiscal funcionam na versão nova, dá para apagar `config.json.antes-aes2` da pasta dos dados.

## Levar os dados do computador da marcenaria para a nuvem

1. No computador, feche o Klistocch (bandeja → Encerrar) e copie da pasta dos dados (`C:\ProgramData\Klistocch\dados`) o `db.json` e as pastas `fotos`, `arquivos` e `certificados` para o servidor da nuvem (ex.: com o WinSCP).
2. Na nuvem, com o Klistocch parado (`docker compose stop klistocch`), copie para o volume: `docker compose cp db.json klistocch:/dados/db.json` e o mesmo para cada pasta (`docker compose cp fotos klistocch:/dados/`). Depois `docker compose start klistocch`.
3. **Cadastre de novo as senhas** (banco, certificados, provedor da NF-e) em Configurações: as do Windows estão cifradas pela conta do Windows e não abrem em outro lugar. Passe a nova chave aos celulares. A numeração da NF-e continua depois da maior nota que está no `db.json` (mesmo sem o `config.json` antigo); confira o próximo número em Configurações → Nota fiscal antes de emitir.

## Segurança (o que já vem feito)

- Só o Caddy fala com a internet; o Klistocch ouve na rede interna do Docker. O endereço de quem pede vem do `X-Real-IP` que o Caddy escreve (só com `KLISTOCCH_CONFIAR_PROXY=1`, ligado no compose); o `X-Forwarded-For` e o `X-Forwarded-Host` não são usados. O Caddy recebe só o domínio e o e-mail, não a chave mestra.
- Só o endereço de `KLISTOCCH_DOMINIO` é aceito; pedidos de outros sites (Origin diferente) são recusados.
- Senhas com scrypt (fora do laço do servidor); 12 tentativas por minuto por endereço (IPv6 pela faixa /64) e 10 senhas erradas travam o usuário por 15 minutos; 10 chaves erradas travam o endereço por 10 minutos, mas quem já entrou (ou o celular com a chave certa) continua entrando. As travas continuam valendo depois de reiniciar o servidor; redefinir a senha do usuário destrava ele.
- O primeiro usuário vem só do `.env`. Arquivo de usuários danificado nunca vira "primeiro acesso": recupera da cópia ou o login fica fora até restaurar.
- Dois servidores na mesma pasta de dados não ligam juntos (trava com batida a cada 10 s).
- Pedido grande demais é recusado antes de ler (413); envio parado por 60 s cai (408).
- `docker stop` espera até 25 s os pedidos em andamento (uma nota sendo emitida, um arquivo chegando) e grava tudo antes de sair.
- Com a Cloudflare na frente (proxy laranja), configure `trusted_proxies` e `client_ip_headers CF-Connecting-IP` no Caddyfile (comentário no arquivo), senão todos aparecem com o mesmo IP.
- Fotos e arquivos: na nuvem o navegador confere a sessão a cada uso (sem cópia válida depois de "Sair"); "Sair" também apaga a cópia dos dados e as fotos pendentes guardadas no navegador.

## Testar no próprio computador

Com o Docker Desktop: `cd nuvem/teste-local && docker compose up --build` e abra `http://localhost:8090` (usuário `teste`, senha `teste-local-123`). Sem HTTPS e sem backup externo: só para ver funcionando.

## App do iPad (Axiordos Arq)

O PWA do iPad fica no mesmo servidor, em endereço próprio (`https://arq.marceneiro.app`). O Caddy serve a pasta `nuvem/publicado/arq`, que o `publicar-arq.sh` gera a partir do repositório `moveis-cad` (pasta `crates/web`). Essa pasta é ignorada pelo git.

1. **DNS**: no domínio, registro **A** `arq` apontando para o mesmo IP do servidor. Enquanto o certificado não sai, deixe a nuvem da Cloudflare cinza (sem proxy).
2. **`.env`**: acrescente `AXIORDOS_ARQ_DOMINIO=arq.marceneiro.app`. Sem a linha, o padrão é esse mesmo endereço.
3. **Código**: clone o moveis-cad uma vez, `git clone https://github.com/felipebosini-rgb/moveis-cad.git ~/moveis-cad`.
4. **Publicar** (antes do `docker compose up`, para a pasta `publicado` ser criada com o seu usuário): em `nuvem/`, rode `sh publicar-arq.sh`. Ele atualiza o moveis-cad, gera o PWA num contêiner `rust:1.97-bookworm` (não precisa de Rust no servidor) e troca `publicado/arq`. Num servidor Intel/AMD: `KLISTOCCH_PLATAFORMA=linux/amd64 sh publicar-arq.sh`.
5. **Ligar o endereço**: `docker compose up -d`. Isso recria só o Caddy, que ganhou o bloco novo; o klistocch não reinicia, porque nada mudou nele.
6. **Conferir** (troque `NOME.wasm` pelo arquivo que está em `publicado/arq`, que você lista com `ls publicado/arq/*.wasm`):
   ```
   curl -sI https://arq.marceneiro.app/ | head -n 1                             # HTTP/2 200
   curl -sI https://arq.marceneiro.app/sw.js | grep -i cache-control            # no-cache
   curl -sI https://arq.marceneiro.app/manifest.webmanifest | grep -i content-type   # application/manifest+json
   curl -sI https://arq.marceneiro.app/NOME.wasm | grep -i content-type        # application/wasm
   ```
7. **Atualizar**: só `sh publicar-arq.sh`. O Caddy lê a pasta a cada pedido, então não precisa reiniciar. Se a troca falhar, a versão anterior continua no ar.

## Mais de uma empresa

Uma instalação por empresa: copie a pasta `nuvem/` (ou use outro `name:` no compose) com outro `.env`, outro domínio (ex.: `outra.marceneiro.app`, com o seu registro A) e outra `KLISTOCCH_INSTANCIA`. Cada empresa tem o seu link de marceneiro (`https://<domínio dela>/?campo`) e a sua chave de 12 números; não há APK nem instalador por empresa. Sem SGPC, num servidor só, o Caddy de uma instalação ocupa as portas 80/443: para a segunda empresa no mesmo servidor, acrescente o domínio dela ao Caddyfile da primeira apontando para o contêiner da segunda, ou espere o porteiro (vários processos, um por empresa, desenhado em `docs/PROJETO-FINANCEIRO-MULTIEMPRESA.md` §8), que fica para quando houver mais clientes. O porteiro está em construção (`nuvem/porteiro/`); por enquanto, vale o passo a passo acima.

## Porteiro (várias empresas), ainda não usado em produção

O programa é `nuvem/porteiro/ligar.js`. Ainda não está no `docker-compose.yml` nem no ar. Ele liga um processo por
empresa, cada um preso à pasta dela. Variáveis (o programa lê os valores e nunca os imprime):

| Variável | O que é |
|---|---|
| `PORTEIRO_DOMINIO` | domínio raiz; cada empresa tem o endereço `<slug>.<domínio>`. Obrigatória |
| `PORTEIRO_DADOS` | pasta de dados, em caminho absoluto. Obrigatória |
| `KLISTOCCH_CHAVE_MESTRA` | chave mestra, 32 caracteres ou mais. Cifra a chave de cada empresa. Obrigatória |
| `PORTEIRO_PORTA` | porta pública, 8080 por padrão. O Caddy aponta para ela |
| `PORTEIRO_PORTA_INTERNA` | porta da rede interna, 8081 por padrão: `/saude` e `/tls-permitido` (certificado) |
| `KLISTOCCH_CLAUDE_CHAVE` | chave da API do Claude. Opcional; só vai às empresas com o módulo `atendente` |
| `KLISTOCCH_TRANSCRICAO_CHAVE` | chave da transcrição de áudio. Opcional; mesma regra |

- Variável faltando ou inválida: o porteiro sai com código 2 e diz só os nomes das variáveis.
- Chave mestra errada: se nenhuma empresa não encerrada abrir com ela, o porteiro não liga (código 2). Se só algumas não
  abrirem, ele avisa quais, elas ficam fora do ar e as outras funcionam. Sem empresa cadastrada não há como conferir:
  a primeira empresa criada fica presa à chave mestra em uso, então confira a chave antes de criar.
- `PORTEIRO_DADOS` não pode ficar dentro de `servidor/` nem de `web/` do programa.
- Dois porteiros na mesma pasta de dados não ligam juntos (trava `porteiro.trava`; sai com código 3).
- Parar: SIGTERM ou SIGINT. Segundo sinal não repete.
- Quando entrar no `docker-compose`, o `stop_grace_period` do contêiner tem de passar de 90 s. O encerramento espera,
  um depois do outro, 25 s dos pedidos, 25 s dos avisos e 30 s das empresas.
