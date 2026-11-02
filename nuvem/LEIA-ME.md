# Klistocch na nuvem

O mesmo servidor do instalador do Windows (`servidor/` e `web/`), ligado com `KLISTOCCH_NUVEM=1` num servidor Linux com Docker, atrás do Caddy (HTTPS automático). Os celulares e os computadores do escritório entram pelo endereço `https://` da empresa, de qualquer lugar.

## O que muda em relação ao computador da marcenaria

| No computador (Windows) | Na nuvem |
|---|---|
| Quem abre no próprio PC é o escritório; outros PCs usam a chave de 6 números | Cada pessoa do escritório entra com usuário e senha (sessão de 30 dias, cookie seguro) |
| Celular: chave de 6 números, só no Wi-Fi | Celular: endereço `https://…` e chave de 12 números, de qualquer lugar |
| Senhas cifradas pela conta do Windows (DPAPI) | Senhas cifradas com a chave mestra da implantação (AES-256-GCM) |
| Backup para pendrive/HD/Google Drive, de hora em hora | Backup diário para Cloudflare R2/S3 (cifrado) ou um volume, conferido a cada vez |
| "Abrir no SketchUp" abre o arquivo no PC do servidor | Baixe o arquivo e abra no SketchUp do seu computador |
| Aviso de pagamento do Asaas só com endereço público | O webhook funciona direto: `https://SEU_ENDEREÇO/webhooks/asaas` |

A NF-e é emitida pelo provedor escolhido em Configurações → Nota fiscal (Focus NFe ou Nuvem Fiscal), igual nos dois modos. A busca de notas de compra na Receita usa o certificado A1 cadastrado em Configurações → Certificado digital.

## Colocar no ar (um servidor, uma empresa)

1. **Servidor**: uma VPS Linux com 1 GB de memória e 20 GB de disco basta para começar (Hetzner, DigitalOcean, Contabo, Magalu Cloud…). Instale o Docker (`curl -fsSL https://get.docker.com | sh`).
2. **Endereço**: no DNS do domínio, crie um registro **A** (ex.: `gestao.suaempresa.com.br`) apontando para o IP do servidor. Libere as portas 80 e 443.
3. **Backup**: na Cloudflare, crie um balde R2 (ex.: `klistocch-backup`) e um token de API do R2 com permissão *Object Read & Write* só nesse balde. Anote o endpoint (`https://<conta>.r2.cloudflarestorage.com`), a chave e o segredo.
4. **Código**: copie o repositório para o servidor (`git clone`) e entre em `nuvem/`.
5. **Configuração**: `cp .env.exemplo .env` e preencha. Gere a chave mestra com `openssl rand -base64 33`. **Guarde o `.env` num cofre de senhas**: sem a chave mestra as senhas guardadas e os backups não abrem.
6. **Ligar**: `docker compose up -d --build`. Em um ou dois minutos o Caddy tira o certificado e `https://SEU_ENDEREÇO` abre a tela de entrada.
7. **Primeiro acesso**: entre com `KLISTOCCH_ADMIN_USUARIO` / `KLISTOCCH_ADMIN_SENHA` (é o administrador), troque a senha em Configurações → Acesso, crie os usuários e **apague a linha `KLISTOCCH_ADMIN_SENHA` do `.env`**. Dois papéis, como no SGPC: **administrador** (banco, certificado, nota fiscal, backup, usuários, importação) e **escritório** (clientes, projetos, notas, financeiro). Fica sempre pelo menos um administrador; o administrador redefine a senha de quem esqueceu.
8. **Celulares**: Configurações → Acesso mostra o endereço e a chave de 12 números. No app Klistocch Campo, toque no indicador de conexão e digite os dois.
9. **Banco, certificado e nota fiscal**: configure como no computador (Configurações). No Asaas, cadastre o webhook `https://SEU_ENDEREÇO/webhooks/asaas` com o mesmo token salvo no Klistocch.

## Notas de compra pela Receita (cadeia ICP-Brasil)

A busca automática das notas de compra fala direto com a Receita, que usa certificados da ICP-Brasil (o Windows conhece, o Linux não). A imagem tenta baixar a cadeia do site do ITI; se o aviso "sem a cadeia ICP-Brasil" aparecer no `docker compose logs`, gere uma vez na pasta dos dados:

1. Num computador com Windows, baixe `https://acraiz.icpbrasil.gov.br/credenciadas/CertificadosAC-ICP-Brasil/ACcompactado.zip` e copie para o servidor.
2. `docker compose cp ACcompactado.zip klistocch:/tmp/` e `docker compose exec klistocch node servidor/fiscal/bin/icp-brasil.ts --zip /tmp/ACcompactado.zip --saida /dados/icp-brasil.pem`
3. `docker compose restart klistocch`. Confira as impressões SHA-256 das raízes que o comando mostra com as publicadas pelo ITI.

A NF-e emitida pelo provedor (Focus NFe, Nuvem Fiscal) não precisa disso.

## Dia a dia

- **Ver se está no ar**: `docker compose ps` (o Klistocch aparece `healthy`) e `docker compose logs -f klistocch`.
- **Backup**: todo dia às `KLISTOCCH_BACKUP_HORA` (padrão 3h). Configurações → Backup mostra o último, se foi conferido e se está atrasado; "Fazer backup agora" roda na hora. Guarda 30 diários e o primeiro de cada mês por 12 meses. Fotos, arquivos do projeto, XML das NF-e e certificados vão uma vez cada.
- **Atualizar a versão**: `git pull && docker compose up -d --build`. O servidor fica fora do ar alguns segundos: o Caddy segura os pedidos por até 30 s, e os celulares guardam o que fizerem nesse meio-tempo e mandam depois.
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

Uma instalação por empresa: copie a pasta `nuvem/` (ou use outro `name:` no compose) com outro `.env`, outro domínio e outra `KLISTOCCH_INSTANCIA`. Para muitas empresas num servidor só, o caminho é o do SGPC (`nuvem/` do SGPC: um processo por cliente, painel e cobrança de assinaturas), que fica para quando houver mais clientes.
