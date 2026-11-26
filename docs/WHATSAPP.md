# WhatsApp oficial e a atendente

Plano aprovado: `planos/atendente-whatsapp-ia.md` (geral) e `planos/atendente-whatsapp-fase1.md` (fase 1), na pasta do
projeto. Este documento descreve o que já está no código e as decisões técnicas.

## O que existe hoje (fase 1, bloco A: a base, sem IA)

- **Só na nuvem.** A Meta avisa as mensagens por um endereço https público; no computador da marcenaria o módulo nem é
  criado e `/webhooks/whatsapp` responde 404.
- **Desligado por padrão.** Sem configuração nada muda: nenhuma rota nova grava nada, as coleções novas ficam vazias.
- **Configuração** (Configurações › WhatsApp oficial, permissão `whatsapp.config`): identificação do número (Phone
  number ID), identificação da conta (WABA, opcional por enquanto), token de acesso e chave secreta do app. Token e
  chave ficam cifrados no `config.json` pelo `segredo.js` (chave mestra da implantação), nunca voltam para a tela.
  O token de verificação do aviso é gerado pelo servidor e mostrado para colar no painel da Meta.
- **Aviso da Meta** (`/webhooks/whatsapp`, fora do login):
  - `GET`: verificação (`hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`), comparação em tempo constante.
  - `POST`: só aceita com `X-Hub-Signature-256` certo (HMAC-SHA256 do corpo cru com a chave secreta do app). Desligado,
    responde 200 sem guardar nada (a Meta não fica reenviando).
  - Cada mensagem vai primeiro para o arquivo do mês (`whatsapp/mensagens-AAAA-MM.jsonl` na pasta dos dados, com fsync)
    e depois para o banco (contato e conversa). A Meta reenvia avisos: o id da mensagem é lembrado e a repetida é
    ignorada, inclusive depois de religar o servidor (lê o mês atual e o anterior ao ligar).
  - Foto, áudio, vídeo e documento: o registro sai na hora; o arquivo é baixado depois de responder à Meta (até 25 MB,
    3 tentativas) e guardado em `arquivos/wa-<16 hex>.<ext>`. Esse nome não sai pela rota `/arquivo/` dos projetos
    (que só aceita os nomes de 16 hex): a tela das conversas (bloco E) terá a sua rota, com permissão.
- **Quem escreveu:** equipe (telefone do usuário), cliente (telefone do cadastro, com o DDI de Configurações ›
  Mensagens) ou desconhecido. O número é comparado pela chave de `telefone.js`, que tira o 9 dos celulares brasileiros:
  o WhatsApp ainda identifica algumas contas antigas sem ele.
- **Coleções novas** (só o servidor grava; a tela só lê com `whatsapp.atender`; nunca vão ao celular da obra):
  - `contatosWhatsapp` (`wa` + chave do número): número, nome no WhatsApp, tipo, usuário ou clientes ligados, situação.
  - `conversas` (`wc` + chave do número): estado (`humano` por enquanto), última mensagem, última recebida (janela de
    24 h), prévia, não lidas, último erro de entrega.
- **Envio:** texto, botões (até 3) e modelo aprovado. Texto e botões só dentro das 24 h depois da última mensagem da
  pessoa; fora disso o servidor recusa antes de chamar a Meta. Erros comuns da Meta voltam em português (token,
  número fora da lista de teste, janela de 24 h, modelo, limite). Em Configurações há um botão de teste com o modelo
  `hello_world`, que vem pronto em toda conta.
- **Usuários:** telefone (normalizado, um por pessoa) e áreas que aprova pela atendente (`agenda`, `orcamentos`,
  `financeiro`, `posvenda`). Só o administrador muda; quem não é administrador não vê o telefone dos colegas.
- **Permissões novas** (grupo WhatsApp): `whatsapp.atender`, `whatsapp.aprovar`, `whatsapp.config`. O Administrador tem
  todas; os outros perfis prontos, nenhuma.
- **Backup:** a pasta `whatsapp/` vai para o backup da nuvem junto com fotos e arquivos, e o `restaurar.js` a traz de volta.

## Decisões técnicas

- **Chamada HTTPS direta à API, sem pacote npm** (pergunta 8 do plano, decidida pelo Claude a pedido do Felipe): o
  servidor não tem nenhuma dependência e a imagem Docker só copia `servidor/` e `web/`. A Meta é chamada por
  `provedor-http.js`, como a Focus NFe e o Asaas. Vale também para a API do Claude no bloco B.
- **Versão da API da Meta:** `v23.0` (`meta.js`). Trocar a constante quando a Meta anunciar o fim dela.
- **Mensagens fora do `db.json`:** o banco inteiro vai para a memória e para cada tela; as conversas crescem sem parar.
  O banco guarda só o resumo da conversa; o texto fica no arquivo do mês, que só cresce (nunca é reescrito).
- **Uma conversa por número**, contínua. Encerrar/reabrir e "assumir" chegam nos blocos B e E.

## Limitações conhecidas

- Se o disco falhar depois de gravar a mensagem no arquivo e antes do banco, o id não conta como visto: a Meta reenvia e
  a mensagem entra de novo. No arquivo pode ficar uma linha repetida (a leitura da conversa mostra uma só).
- Mensagem enviada com sucesso cujo registro falhou (disco) não volta como erro, para ninguém mandar de novo.
- O status de entrega é procurado no mesmo mês da mensagem: na virada do mês, o status de uma mensagem do dia 31 pode
  não aparecer junto dela.
- O backup da nuvem é diário: o arquivo do mês corrente vai uma vez por dia.

## Como testar

`node tools/teste-whatsapp-base.js` liga o servidor na nuvem com a Meta simulada (sem internet, sem custo) e confere
configuração, verificação, assinatura, repetidas, reconhecimento, mídia, envio, erros, recorte por permissão,
telefone dos usuários, desligado e religar; com o Playwright, também a tela.

## Colocar no ar (piloto)

1. No painel da Meta para desenvolvedores: app do tipo Empresa com o produto WhatsApp (o número de teste vem pronto;
   cadastre até 5 destinatários de teste).
2. Copie a identificação do número, um token e a chave secreta do app para Configurações › WhatsApp oficial e salve.
3. No painel da Meta, em Webhook, cole o endereço e o token de verificação mostrados na tela e assine `messages`.
4. Marque "Receber as mensagens deste número", salve, use "Conferir na Meta" e "Enviar teste".
5. Para o número real: conta Meta Business verificada com o CNPJ e token permanente de um usuário do sistema.
