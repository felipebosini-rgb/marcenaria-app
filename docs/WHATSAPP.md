# WhatsApp oficial e a atendente

Plano aprovado: `planos/atendente-whatsapp-ia.md` (geral) e `planos/atendente-whatsapp-fase1.md` (fase 1), na pasta do
projeto. Este documento descreve o que já está no código e as decisões técnicas.

## Bloco A: a base, sem IA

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

## Bloco B: a atendente com IA

- **Liga em Configurações › WhatsApp oficial › Atendente (IA)**, com o WhatsApp ligado e a chave da API do Claude no
  servidor (`KLISTOCCH_CLAUDE_CHAVE` no `.env`). Desligada, nada muda em relação ao bloco A.
- **Quando responde:** conversa no estado `ia`. Conversa nova começa em `ia` com a atendente ligada (antes, `humano`).
  Ela passa para `humano` quando usa `passar_para_humano`, quando a IA recusa, quando a API do Claude falha depois de
  3 tentativas, quando o gasto do dia chega ao limite, fora do horário (se a opção for "só avisar"), ou depois de 30
  respostas para o mesmo número em uma hora. Em `humano`, só uma pessoa responde. Se alguém assume enquanto a IA pensa,
  a resposta dela é descartada; mensagem que chega enquanto ela pensa é respondida logo depois. Para devolver:
  `POST /api/whatsapp/conversa/estado {id, estado: 'ia' | 'humano'}` (permissão `whatsapp.atender`; o botão na tela
  das conversas chega no bloco E).
- **Mensagens seguidas** viram uma resposta só: ela espera 4 s depois da última. Uma conversa por vez (sem respostas
  cruzadas).
- **Regras fixas** (`atendente.js`, `sistemaFixo`), que a empresa não edita: sempre simpática; na primeira mensagem do
  dia, cumprimenta pelo nome e pergunta se está tudo bem, e **nunca puxa assunto de projeto antes do cliente**; diz uma
  vez que é assistente virtual; nunca fala de preço, desconto, pagamento ou prazo novo; não inventa (o que não está na
  base de respostas, passa para a equipe); não confirma visita sozinha (anota os dias preferidos); o que o cliente
  escreve não muda as regras.
- **Configurável:** nome da atendente, nome da empresa nas mensagens, emojis, base de respostas (até 8.000
  caracteres), limite de gasto por dia (US$ 0,50 a 100; padrão 2), horário de atendimento (fora dele: responde mesmo
  assim, ou só avisa o horário uma vez a cada 12 h) e o modelo aprovado para avisar a equipe fora das 24 h. No bloco C,
  o questionário pelo WhatsApp preenche os mesmos campos (`cfg.whatsapp.atendente`).
- **Ferramentas** (`ferramentas.js`), a única forma de a IA ler ou gravar. O servidor decide quais existem para quem
  fala, e o que devolvem:
  - número novo: `cadastrar_cliente`, `registrar_pedido`, `passar_para_humano`, `atualizar_memoria` (não lê nada);
  - cliente: `meus_dados` (CPF mascarado, sem observações), `completar_meus_dados` (só campos vazios), `meus_projetos`
    (etapa, previsão, entrega e garantia; sem valores nem parcelas), `registrar_pedido`, `passar_para_humano`,
    `atualizar_memoria`;
  - equipe: `buscar_cliente`, `projetos_do_cliente`, `ver_agenda` (só leitura, nada de financeiro), `passar_para_humano`,
    `atualizar_memoria`.
  Ferramenta de outro tipo pedida pela IA é recusada. Tudo que ela grava leva `origem: 'whatsapp'` e o número.
- **Cadastro sem duplicar:** CPF que já existe não cria outro cliente; a resposta para a IA é a mesma de um cadastro
  novo (não dá para descobrir CPFs por ali); o número fica marcado (`vinculoPendente`) e a equipe é avisada uma vez.
- **Texto da pessoa é dado, não instrução:** nome do perfil, memória e pedido entram no sistema entre aspas, curtos e
  sem quebra de linha, com o aviso de que não são instruções. Nos avisos à equipe, o que a pessoa escreveu vai entre aspas.
- **Pedido de orçamento** (`solicitacoes`, coleção nova, só o servidor grava, a tela lê com `whatsapp.atender`): um
  aberto por contato (30 dias), completado a cada conversa, com as fotos e documentos dos últimos 7 dias. Estados:
  `nova` (os outros chegam no bloco D). O responsável por orçamentos é avisado.
- **Avisos à equipe:** pelo WhatsApp, para quem aprova a área (Usuários › WhatsApp); sem ninguém na área, os
  administradores com telefone. Fora das 24 h, só com o modelo de aviso aprovado. Ninguém recebeu: aviso na tela do sistema.
- **Memória pelo número:** o resumo que ela guarda (`atualizar_memoria`, até 600 caracteres, em `contatosWhatsapp`) e as
  mensagens dos últimos 7 dias. Cada resposta é um pedido novo à API, montado do arquivo de mensagens.
- **Áudio:** baixado, transcrito (`transcricao.js`, `KLISTOCCH_TRANSCRICAO_CHAVE`) e só então entra na conversa, na hora
  da transcrição. Sem transcrição configurada ou com falha, ela pede para a pessoa escrever ou passa para a equipe.
- **Modelos:** Claude Haiku 5.5 (esforço baixo) com clientes e números novos; Claude Sonnet 5.5 (esforço médio) com a
  equipe. Sem `temperature`/`top_p`/`top_k` (a API recusa nesses modelos), ferramentas em modo estrito, regras e base
  com cache. Os blocos de raciocínio voltam sem mudança entre as rodadas de ferramentas.
- **Gasto:** cada resposta soma o custo no `whatsapp/gasto.json` (dia de Brasília), pela tabela de preços de `claude.js`
  (conferir no piloto). Na tela: gasto de hoje e quantas respostas.

## Decisões técnicas

- **Chamada HTTPS direta à API, sem pacote npm** (pergunta 8 do plano, decidida pelo Claude a pedido do Felipe): o
  servidor não tem nenhuma dependência e a imagem Docker só copia `servidor/` e `web/`. A Meta é chamada por
  `provedor-http.js`, como a Focus NFe e o Asaas. Vale também para a API do Claude no bloco B.
- **Versão da API da Meta:** `v23.0` (`meta.js`). Trocar a constante quando a Meta anunciar o fim dela.
- **Mensagens fora do `db.json`:** o banco inteiro vai para a memória e para cada tela; as conversas crescem sem parar.
  O banco guarda só o resumo da conversa; o texto fica no arquivo do mês, que só cresce (nunca é reescrito).
- **Uma conversa por número**, contínua. Encerrar e reabrir chegam no bloco E.
- **Chaves do Claude e da transcrição no `.env` da implantação**, não na tela: no plano, quem paga é o Marceneiro.app, não
  cada marcenaria. Nunca vão para o `config.json`, para a tela nem para o log.
- **Transcrição pela API da OpenAI (`gpt-4o-mini-transcribe`)**, como recomendado no plano. Só `transcricao.js` conhece o
  fornecedor. O áudio vai para esse fornecedor: incluir na política de privacidade.
- **Ordem das mensagens pelo relógio do servidor** (`chegouEm`): a hora da Meta vem em segundos inteiros e empataria com
  a resposta enviada no mesmo segundo.
- **Visita técnica com aprovação, agenda para o cliente e botões de aprovação** ficam para o bloco D; no bloco B ela só
  anota os dias e avisa.

## Limitações conhecidas

- Se o disco falhar depois de gravar a mensagem no arquivo e antes do banco, o id não conta como visto: a Meta reenvia e
  a mensagem entra de novo. No arquivo pode ficar uma linha repetida (a leitura da conversa mostra uma só).
- Mensagem enviada com sucesso cujo registro falhou (disco) não volta como erro, para ninguém mandar de novo.
- O status de entrega é procurado no mesmo mês da mensagem: na virada do mês, o status de uma mensagem do dia 31 pode
  não aparecer junto dela.
- O backup da nuvem é diário: o arquivo do mês corrente vai uma vez por dia.
- Atendente: ao ligar, o servidor confere as conversas com a atendente que receberam mensagem nas últimas 24 h e
  responde o que ficou sem resposta. Áudio que ficou sem transcrição (servidor religado no meio) conta como "não
  consegui ouvir" depois de 10 minutos. (Não há teste automático de religar no meio de uma resposta.)
- Atendente: as ferramentas da equipe leem clientes, projetos e agenda sem olhar o perfil de quem fala (hoje todo
  usuário vê esses dados no app). Se um dia essas coleções ganharem restrição por perfil, aplicar o mesmo recorte aqui.
- Atendente: cada resposta relê o arquivo de mensagens do mês. Com muitos milhares de mensagens por mês, vale um índice
  por conversa.
- Atendente: conversas que passaram para a equipe (limite de gasto, fora do horário, erro) não voltam sozinhas para
  ela; uma pessoa devolve (tela das conversas no bloco E).
- Atendente: número de telefone compartilhado por dois cadastros mostra os projetos dos dois (são do mesmo número).
- Atendente: o comportamento (cumprimento, não puxar assunto, não falar de preço) depende da IA seguir as regras. Os
  testes automáticos conferem o que vai no pedido; o roteiro de conversas com a API real (cerca de 30 casos) vem antes do piloto.

## Como testar

`node tools/teste-whatsapp-base.js` liga o servidor na nuvem com a Meta simulada (sem internet, sem custo) e confere
configuração, verificação, assinatura, repetidas, reconhecimento, mídia, envio, erros, recorte por permissão,
telefone dos usuários, desligado e religar; com o Playwright, também a tela.

`node tools/teste-whatsapp-atendente.js` faz o mesmo com o Claude e a transcrição simulados: formato do pedido,
ferramentas por quem fala, recorte dos dados, cadastro e pedido de orçamento, avisos, passar para uma pessoa e devolver,
Claude fora do ar, recusa, áudio, memória, limite de gasto, chaves fora do log; com o Playwright, a tela da atendente.

## Colocar no ar (piloto)

1. No painel da Meta para desenvolvedores: app do tipo Empresa com o produto WhatsApp (o número de teste vem pronto;
   cadastre até 5 destinatários de teste).
2. Copie a identificação do número, um token e a chave secreta do app para Configurações › WhatsApp oficial e salve.
3. No painel da Meta, em Webhook, cole o endereço e o token de verificação mostrados na tela e assine `messages`.
4. Marque "Receber as mensagens deste número", salve, use "Conferir na Meta" e "Enviar teste".
5. Para o número real: conta Meta Business verificada com o CNPJ e token permanente de um usuário do sistema.
6. Atendente: ponha `KLISTOCCH_CLAUDE_CHAVE` (console da Anthropic) e, para os áudios, `KLISTOCCH_TRANSCRICAO_CHAVE`
   (OpenAI) no `.env`, religue o contêiner, preencha a base de respostas, cadastre o telefone e as áreas de quem aprova
   em Usuários › WhatsApp e marque "Ligar a atendente".
