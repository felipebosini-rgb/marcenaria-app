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
  assim, ou só avisa o horário uma vez a cada 12 h) e o modelo aprovado para avisar a equipe fora das 24 h. O
  questionário pelo WhatsApp (bloco C) preenche os mesmos campos (`cfg.whatsapp.atendente`).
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

## Bloco C: o questionário de primeiro uso

`questionario.js`. A conversa de configuração com o dono pelo WhatsApp (§3 do plano da fase 1), sem IA nas perguntas:
um roteiro fixo, uma pergunta por vez, com botões quando dá.

- **Como começa:** um administrador toca em "Gerar código" em Configurações › WhatsApp (rota
  `POST /api/whatsapp/questionario/codigo`, só administrador com `whatsapp.config`). O código tem 6 números, vale 15
  minutos e serve uma vez. Cada número tem 5 tentativas erradas por hora; muitos erros no total travam as tentativas por
  5 minutos, sem apagar o código (um estranho não consegue derrubar a configuração). A resposta é a mesma para código
  errado e vencido. O código não fica no arquivo de mensagens nem na prévia da conversa (aparece como ••••••). Ele manda "configurar 123456" do WhatsApp dele, e o número
  fica ligado ao usuário que gerou o código. Depois disso, "configurar" (sem código) desse número continua de onde parou,
  ou, se já concluiu, mostra o resumo para mudar o que quiser. Número que não é de administrador recebe "só um
  administrador configura"; número desconhecido sem código segue para a atendente normalmente.
- **Perguntas, na ordem do plano:** nome da atendente (sugestão Lia), emojis, nome da empresa; dias, horário e o que faz
  fora do horário; quem aprova agenda e visitas, orçamentos, financeiro e pós-venda (lista numerada dos usuários,
  responde com os números); prazo de aprovação (lembrar e repassar); marceneiros; base de respostas (região, prazo
  médio, materiais, garantia em meses, formas de pagamento sem valores, endereço e horário, link de avaliação no Google,
  outras dúvidas); cobrança (dias antes, no dia, dias de atraso para o aviso gentil, até onde vai sozinha); mensagens
  modelo da Meta. No fim, o resumo para confirmar ("Mudar algo" volta para a parte escolhida e depois ao resumo) e, se a
  atendente estiver desligada e houver a chave do Claude, a pergunta "Posso ligar agora?".
- **Cada resposta grava na hora** no lugar de destino: `cfg.whatsapp.atendente` (nome, emojis, empresa, horário,
  `baseQ` com as respostas da base, `base` com as outras dúvidas), `usuarios.json` (`aprova`, `marceneiro`, `telefone`),
  `cfg.whatsapp.aprovacao` (`lembrarMin`, `repassarMin`, usados no bloco D), `cfg.whatsapp.cobranca` (`diasAntes`,
  `noDia`, `diasAtraso`, `ate`, usados na fase 3) e `cfg.whatsapp.modelos`. O andamento fica em
  `cfg.whatsapp.questionario`. Se o disco falhar, a configuração não muda e a pergunta se repete.
- **Comandos:** "parar" pausa (tudo já está salvo), "voltar" volta uma pergunta, "configurar" continua. Sem resposta por
  24 horas, ele pausa sozinho e as mensagens voltam para a atendente. Botão de uma pergunta antiga é ignorado (ela repete
  a pergunta atual).
- **Telefone de quem foi escolhido e não tem WhatsApp no sistema:** o dono informa o número; a própria pessoa manda
  "confirmar 654321" desse número (o código vale 2 dias, 5 tentativas). Só então o telefone entra no cadastro, e a pessoa
  e o dono recebem a confirmação. Desvio do plano: o plano dizia "código enviado para ela"; mandar a ela o código exigiria
  um modelo aprovado pela Meta (ela ainda não escreveu, fora das 24 h). Com a própria pessoa mandando o código, o número
  fica provado pela mensagem dela, sem modelo.
- **Outras dúvidas:** o texto livre do dono vai para o Claude Haiku 5.5 (um pedido, sem ferramentas, o texto marcado
  como dado), que devolve perguntas e respostas, sem acrescentar nada e sem preços. O dono vê e escolhe "Ficou bom" ou
  "Usar meu texto". Sem a chave do Claude (ou no limite de gasto), guarda o texto como veio.
- **Mensagens modelo:** com a identificação da conta (WABA) preenchida, envia à Meta para aprovação, na categoria
  utilidade: `aviso_equipe` (avisos à equipe fora das 24 h), `lembrete_visita` (bloco D) e `lembrete_vencimento`
  (fase 3). "Conferir na Meta" atualiza a situação; aprovado o `aviso_equipe`, ele passa a ser o modelo de aviso.
- **A atendente não vê a configuração:** as mensagens do questionário ficam no arquivo com `questionario: true` (ou autor
  `questionario`) e saem do histórico que vai para o Claude. Durante o questionário, a atendente não responde ao dono.
- **Base de respostas no sistema da atendente:** as respostas do questionário entram como linhas ("Região que
  atendemos: ...", "Garantia padrão: 60 meses (5 anos)") antes do texto livre. A regra 3 deixa dizer só as formas de
  pagamento aceitas que estiverem na base; preço, desconto, parcelamento e condição continuam com uma pessoa.
- **Tela:** Configurações › WhatsApp mostra a situação do questionário, quem falta confirmar o telefone e os modelos;
  Usuários › WhatsApp ganhou a marca "Marceneiro". As telas completas (conversas, decisões) são do bloco E.

## Bloco D: visita técnica com aprovação, agenda e lembretes

Plano: bloco D da fase 1. Código: `servidor/whatsapp/aprovacoes.js` (pedidos de aprovação, visita e agendador), as
ferramentas novas em `ferramentas.js` e a ligação em `index.js`.

- **A atendente nunca confirma.** Com a pessoa cadastrada e o endereço (do cadastro ou informado), ela pede 1 ou 2
  opções de dia e período e usa `pedir_visita` (manhã = 9h, tarde = 14h, ou um horário; de amanhã até 60 dias; um pedido
  de visita por vez). O servidor valida tudo e devolve "não confirme nada".
- **Pedido de aprovação** (coleção `aprovacoes`, só o servidor grava; a tela lê com `whatsapp.aprovar`): vai a quem
  aprova a agenda (Usuários › WhatsApp ou questionário; sem ninguém, os administradores), com cliente, telefone,
  endereço, o pedido de orçamento, as opções e o que já está na agenda nesses dias. Botões: as opções e "Outra data"
  (ids `ap:<id>:<opção>`, até 3, título até 20 letras). Fora das 24 h, vai pelo modelo de aviso, sem botões; quando a
  pessoa escrever, os botões seguem. Ninguém recebeu: aviso na tela do sistema.
- **A primeira resposta vale.** A decisão é gravada antes de qualquer envio; quem tocar depois (ou decidir pelo app)
  recebe "já foi decidido por Fulano". Só quem recebeu o pedido decide pelo WhatsApp; pelo app, quem tem
  `whatsapp.aprovar` (`POST /api/whatsapp/aprovacao`).
- **Confirmada:** compromisso `tipo: 'visita_tecnica'` com o responsável (quem decidiu), `clienteConfirmou`, origem
  WhatsApp e a ligação com o pedido de orçamento (que fica `visita_marcada` e ganha o cliente, se foi registrado antes do
  cadastro). Aprovação, compromisso e pedido gravam num lote só. A cliente recebe dia, hora e endereço por texto fixo;
  fora das 24 h, pelo modelo `lembrete_visita` (se aprovado); senão, quem decidiu é avisado para ligar. Opção cujo dia
  já chegou (o pedido esperou dias) não é aceita: a pessoa usa "Outra data". Choque com outro compromisso do dia (até 2 h de
  diferença, ou sem horário) é avisado a quem decidiu.
- **Outra data:** a pessoa da equipe escreve, por exemplo, "05/12 às 14h", em até 10 minutos e com o pedido ainda
  aberto (depois disso, ou decidido por outro caminho, a mensagem dela volta para a atendente); essa mensagem e os toques
  nos botões não entram no histórico da IA. A data vai à
  cliente; quando ela responder, a atendente usa `responder_proposta_visita` (aceitou: compromisso com quem propôs de
  responsável; não: ela pede novas opções). Sem resposta em 7 dias, a proposta vence.
- **Desmarcar:** `desmarcar_visita` abre um pedido com "Desmarcar" e "Manter". Desmarcar deixa o compromisso na agenda
  riscado (`cancelado`, quem e quando), tira do Google Agenda e o pedido de orçamento volta a "nova". Manter passa a
  conversa para uma pessoa.
- **Prazos** (questionário ou `aprovacao` em Configurações): sem resposta em `lembrarMin` (padrão 60), lembra quem
  recebeu e diz à cliente que ainda está confirmando; em `repassarMin` (padrão 180), manda também aos administradores
  que não tinham recebido (no mesmo minuto, só o repasse). Pedido sem resposta vence em 7 dias, com aviso na tela. Pelo
  WhatsApp decide quem recebeu o pedido e ainda aprova a área (ou é administrador).
- **Lembrete de véspera** (das 9h às 20h de Brasília; vale também para visita técnica lançada à mão na agenda, com o
  telefone do cadastro; remarcada pela tela, lembra de novo): à cliente (texto; fora das 24 h, o modelo `lembrete_visita` se
  estiver aprovado) e ao responsável. Não chegou: aviso na tela. Visita marcada hoje pela atendente para amanhã não
  ganha lembrete (acabaram de combinar).
- **Virar projeto:** no dia seguinte à visita (ligada a um pedido de orçamento), quem aprova orçamentos recebe "Virar
  projeto", "Descartar", "Depois". Virar cria o projeto na etapa orçamento (sem valor, garantia da base ou 12 meses, o
  pedido nas observações); pelo app, `POST /api/whatsapp/solicitacao` (`acao: projeto | descartar`).
- **Agenda:** compromisso ganhou `tipo` (Compromisso, Visita técnica, Assistência), com cor própria (cores da marca) e o
  responsável no formulário; desmarcada aparece riscada. Os campos da atendente (`origem`, `clienteConfirmou`,
  `aprovacaoId`, `solicitacaoId`, marcas do lembrete) só o servidor grava; desmarcar pela tela registra quem e quando.
- **Agendador:** a cada minuto, com o WhatsApp ligado (`setInterval` no servidor).

## Bloco E: as telas

Plano: bloco E da fase 1. Código: a aba **WhatsApp** em `web/partes/whatsapp-conversas.js` (`viewWhatsapp` e funções `wa*`), as rotas em
`server.js` e `conversaApp`, `responderApp` e `arquivoMidia` em `whatsapp/index.js`.

- **Aba WhatsApp** (só na nuvem): aparece para quem tem `whatsapp.atender` ou `whatsapp.aprovar`. O número ao lado soma
  as conversas com mensagem não lida (quem atende) e os pedidos esperando decisão (quem aprova).
- **Aguardando sua decisão** (`whatsapp.aprovar`): cada pedido da atendente com os mesmos botões do WhatsApp (as opções
  e "Outra data" da visita, com dia e horário ali mesmo; Desmarcar e Manter; Virar projeto, Descartar e Depois), por
  `POST /api/whatsapp/aprovacao`. Abaixo, as datas propostas que esperam a cliente responder e os pedidos de orçamento
  ainda abertos, com Virar projeto e Descartar (`POST /api/whatsapp/solicitacao`).
- **Conversas** (`whatsapp.atender`): lista com nome (do cadastro ou do WhatsApp), situação (Atendente, Equipe,
  Encerrada), não lidas e a última mensagem. A conversa aberta (`GET /api/whatsapp/conversa?id=`, as últimas 300 de até 12
  meses) mostra fotos, áudios com a transcrição, vídeos, documentos, os botões que foram mandados e se a mensagem foi
  entregue ou lida. Abrir marca como lida (só com a aba do navegador à vista, `lida=1`); mensagem nova, foto baixada,
  transcrição e "entregue/lida" aparecem sozinhos na conversa aberta (o servidor marca `msgsEm` na conversa).
- **O que a atendente gravou:** em cima da conversa, o cadastro (com link), a memória que ela guardou, os pedidos de
  orçamento e as visitas.
- **Assumir, Devolver à atendente e Encerrar** (`POST /api/whatsapp/conversa/estado`). Encerrada: ninguém responde e a
  próxima mensagem da pessoa reabre a conversa (com a atendente, se ela estiver ligada).
- **Responder pelo app** (`POST /api/whatsapp/responder`, até 4.000 letras): vai como texto e fica registrada com o nome
  de quem mandou; a conversa passa para essa pessoa antes do envio, para a atendente não responder por cima (se o envio
  falhar, a conversa continua com ela). Passadas 24 h da última
  mensagem da pessoa, a caixa fica travada (o WhatsApp só entrega modelo aprovado). O texto que está sendo escrito não é
  apagado quando chega mensagem nova.
- **Fotos e áudios** (`GET /api/whatsapp/midia/<arquivo>`, com `whatsapp.atender`): só nomes que o servidor gerou
  (`wa-` + 16 letras), abertos no navegador (imagem, áudio, vídeo) ou baixados (o resto), com `sandbox`.
- **Celular:** a lista ocupa a tela; ao abrir uma conversa, só ela, com o botão de voltar.
- **Configurações › WhatsApp:** botão **Desligar atendente**, que desliga na hora sem mexer no resto (as conversas novas
  ficam com a equipe). Número, situação do webhook, respostas do questionário e limite de gasto já estavam lá.

## Módulo "Atendente de WhatsApp" (vendido à parte)

Pedido do Felipe de 30/11/2026, plano `planos/atendente-modulo.md`. Como no SGPC, quem liga é o fornecedor, no servidor.

- **Como liga:** linha `KLISTOCCH_MODULOS=atendente` no `.env` da instalação e religar o contêiner. Vários módulos:
  separados por vírgula. Nome desconhecido só gera um aviso no log. Lido por `servidor/modulos.js` (catálogo dos
  módulos); a lista vai para a tela em `GET /api/sessao` (`modulos`). Quando o painel do fornecedor unificado existir,
  é ele que passa a decidir.
- **Grátis (sem o módulo):** configurar o número da Meta, receber mensagens e mídia, a aba WhatsApp (lista, conversa,
  responder pela tela, Assumir, Encerrar), mensagem de teste e "Mensagens prontas pelo WhatsApp" (os links wa.me, que
  antes se chamavam "Avisos pelo WhatsApp").
- **Do módulo:** a atendente com IA, a transcrição dos áudios, o questionário de primeiro uso, visitas com aprovação,
  lembretes e "virar projeto?", "Aguardando sua decisão" e os pedidos de orçamento na tela, "Devolver à atendente",
  limite de gasto e base de respostas.
- **Sem o módulo** (`whatsapp/index.js`, `vista.js`, `server.js`):
  - conversa nova nasce com a equipe; ao ligar o servidor, as que estavam com a atendente (`ia`) passam para `humano`
    com o motivo "A atendente com IA não está ativa nesta instalação.";
  - `/api/whatsapp/aprovacao`, `/api/whatsapp/solicitacao`, `/api/whatsapp/questionario/codigo` e devolver à atendente
    respondem 403 (`sem_modulo`); `POST /api/whatsapp/config` recusa mudar a atendente e a aprovação (só "desligar" vale);
  - `aprovacoes` e `solicitacoes` não vão para a tela; o agendador (lembretes, prazos, "virar projeto?") para;
  - áudio só baixa para tocar, sem transcrição; o questionário e os botões de aprovação pelo WhatsApp não são tratados;
  - a permissão `whatsapp.aprovar` some da tela de perfis, mas o que estava marcado continua gravado (a tela manda de
    volta escondido) e volta a valer quando o módulo for religado;
  - Configurações › WhatsApp oficial mostra "Atendente com IA: módulo não contratado. Fale com o fornecedor.";
  - novidades com `modulo: 'atendente'` (nº 8) não aparecem. A nº 11 (conversas na aba WhatsApp) vale para todos.
  - **Nada é apagado**: memória dos contatos, pedidos, aprovações e configuração da atendente voltam ao religar.
- **Gasto:** a transcrição conta no mesmo limite do dia que as respostas da IA. `whatsapp/gasto.json` guarda também o
  gasto de cada mês (`meses['AAAA-MM']`: total, respostas, transcrições e o custo só das transcrições; 24 meses), para o
  fornecedor cobrar o excedente. Na tela: gasto de hoje, respostas, áudios transcritos e gasto do mês.
- **Áudio:** só transcreve até 1,2 MB (cerca de 10 minutos de nota de voz); maior, fica para ouvir e a atendente pede
  para escrever ou passa para a equipe. Com o módulo, o áudio é transcrito mesmo com a atendente desligada (a equipe
  lê o texto na conversa) e conta no gasto do dia e do mês. Custo pela tabela de `transcricao.js` (uso informado pela OpenAI; sem ele, pela
  duração ou pelo tamanho).

## Decisões técnicas

- **Chamada HTTPS direta à API, sem pacote npm** (pergunta 8 do plano, decidida pelo Claude a pedido do Felipe): o
  servidor não tem nenhuma dependência e a imagem Docker só copia `servidor/` e `web/`. A Meta é chamada por
  `provedor-http.js`, como a Focus NFe e o Asaas. Vale também para a API do Claude no bloco B.
- **Versão da API da Meta:** `v23.0` (`meta.js`). Trocar a constante quando a Meta anunciar o fim dela.
- **Mensagens fora do `db.json`:** o banco inteiro vai para a memória e para cada tela; as conversas crescem sem parar.
  O banco guarda só o resumo da conversa; o texto fica no arquivo do mês, que só cresce (nunca é reescrito).
- **Uma conversa por número**, contínua. Encerrada (bloco E), reabre na próxima mensagem da pessoa.
- **Mensagens da conversa pedidas na hora de abrir** (bloco E), não sincronizadas como as coleções: elas ficam nos
  arquivos do mês, fora do banco. A lista de conversas, contatos, pedidos e aprovações vem pela sincronização normal.
- **Chaves do Claude e da transcrição no `.env` da implantação**, não na tela: no plano, quem paga é o Marceneiro.app, não
  cada marcenaria. Nunca vão para o `config.json`, para a tela nem para o log.
- **Transcrição pela API da OpenAI (`gpt-4o-mini-transcribe`)**, como recomendado no plano. Só `transcricao.js` conhece o
  fornecedor. O áudio vai para esse fornecedor: incluir na política de privacidade.
- **Ordem das mensagens pelo relógio do servidor** (`chegouEm`): a hora da Meta vem em segundos inteiros e empataria com
  a resposta enviada no mesmo segundo.
- **Visita técnica (bloco D):** no máximo 2 opções do cliente (a lista de botões tem 3: duas opções e "Outra data").
  Manhã e tarde viram 9h e 14h no compromisso, para a agenda e o lembrete terem hora.
- **"Outra data" esperando o texto fica na memória:** com o servidor religado no meio, a pessoa toca de novo no botão.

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
  ela; uma pessoa devolve na aba WhatsApp.
- Atendente: número de telefone compartilhado por dois cadastros mostra os projetos dos dois (são do mesmo número).
- Questionário: uma mensagem que chega logo depois de um "configurar" com código errado vai para o questionário e não
  recebe resposta (a pessoa manda de novo).
- Questionário: um questionário por vez (outro administrador que mandar "configurar" assume). O código do app fica só na
  memória: com o servidor religado, gere outro. A pausa sozinha depois de 24 horas não tem teste automático.
- Questionário: a lista de usuários é numerada na ordem do usuário (login); se alguém for criado no meio de uma pergunta,
  os números podem mudar. A pessoa que vai confirmar o telefone recebe o código pelo dono, fora do sistema.
- Telas: a resposta pelo app é só texto (sem foto, áudio ou modelo). A conversa mostra as últimas 300 mensagens.
  A lista de conversas não tem busca nem filtro. Mídia que não baixou aparece como "[foto]" ou "[áudio]".
- Visita: o choque de horário olha só a agenda de quem decide (compromissos dele e os sem responsável) e as instalações.
- Visita: a confirmação e o lembrete para a cliente fora das 24 h dependem do modelo `lembrete_visita` aprovado pela
  Meta. A data sugerida ("Outra data") e o aviso de desmarcada fora das 24 h não têm modelo: quem decidiu é avisado
  para ligar.
- Visita: o horário pedido não é limitado ao horário de atendimento (quem aprova vê e decide). O pedido que vence em 7
  dias não avisa a cliente, só a tela.
- Atendente: o comportamento (cumprimento, não puxar assunto, não falar de preço) depende da IA seguir as regras. Os
  testes automáticos conferem o que vai no pedido; o roteiro de conversas com a API real (cerca de 30 casos) vem antes do piloto.

## Como testar

`node tools/teste-whatsapp-base.js` liga o servidor na nuvem com a Meta simulada (sem internet, sem custo) e confere
configuração, verificação, assinatura, repetidas, reconhecimento, mídia, envio, erros, recorte por permissão,
telefone dos usuários, desligado e religar; com o Playwright, também a tela.

`node tools/teste-whatsapp-atendente.js` faz o mesmo com o Claude e a transcrição simulados: formato do pedido,
ferramentas por quem fala, recorte dos dados, cadastro e pedido de orçamento, avisos, passar para uma pessoa e devolver,
Claude fora do ar, recusa, áudio, memória, limite de gasto, chaves fora do log; com o Playwright, a tela da atendente.

`node tools/teste-whatsapp-questionario.js` faz o questionário inteiro pelo WhatsApp simulado: quem pode começar, código
certo, errado, usado e com tentativas demais, cada resposta gravada, respostas que não entendeu, voltar, parar e
continuar, botão antigo, telefone já usado, confirmação do telefone pela própria pessoa (e por outro número), base
organizada pelo Claude, modelos enviados à Meta, resumo, mudar algo, ligar a atendente, a atendente usando a base e sem
ver a conversa de configuração; com o Playwright, gerar o código na tela.

`node tools/teste-whatsapp-visita.js` faz a visita técnica inteira: pedido com e sem cadastro e endereço, datas fora do
prazo, botões e modelo fora das 24 h, a primeira resposta vale, compromisso e confirmação, outra data aceita, desmarcar,
prazos (lembrete e repasse), véspera, virar projeto, decisões pelo app e os campos novos do compromisso. A tela da
agenda (cores, riscado, tipo) está em `node tools/teste-agenda-tela.js`.

`node tools/teste-whatsapp-telas.js` confere o bloco E: abrir a conversa (texto, áudio transcrito, foto; marca como
lida), mídia (tipos e nomes inválidos), responder pelo app, encerrar e reabrir, permissões; com o Playwright, a aba
inteira (decidir a visita, abrir a conversa, Assumir, responder, Encerrar, celular) e "Desligar atendente".

`node tools/teste-whatsapp-modulo.js` liga o servidor três vezes na mesma pasta: com o módulo (áudio transcrito no gasto
do dia e do mês, áudio longo sem transcrição), sem o módulo (mensagens chegam e ficam com a equipe, conversa da
atendente passa para a equipe, rotas 403, coleções fora da tela, novidade escondida; com o Playwright, o cartão
"módulo não contratado", sem "Devolver à atendente" e o perfil que guarda a permissão escondida) e com o módulo de novo.
Os outros testes da atendente ligam o módulo (`KLISTOCCH_MODULOS=atendente`); o da base roda sem ele.

## Colocar no ar (piloto)

1. No painel da Meta para desenvolvedores: app do tipo Empresa com o produto WhatsApp (o número de teste vem pronto;
   cadastre até 5 destinatários de teste).
2. Copie a identificação do número, um token e a chave secreta do app para Configurações › WhatsApp oficial e salve.
3. No painel da Meta, em Webhook, cole o endereço e o token de verificação mostrados na tela e assine `messages`.
4. Marque "Receber as mensagens deste número", salve, use "Conferir na Meta" e "Enviar teste".
5. Para o número real: conta Meta Business verificada com o CNPJ e token permanente de um usuário do sistema.
6. Atendente (módulo vendido à parte): ponha `KLISTOCCH_MODULOS=atendente`, `KLISTOCCH_CLAUDE_CHAVE` (console da
   Anthropic) e, para os áudios, `KLISTOCCH_TRANSCRICAO_CHAVE` (OpenAI) no `.env` e religue o contêiner. Preencha a identificação da conta (WABA) em Configurações › WhatsApp, toque
   em "Gerar código" e mande "configurar" e o código do seu WhatsApp para o número da atendente: o questionário preenche
   tudo e, no fim, pergunta se pode ligar a atendente. (Dá também para preencher pela tela e marcar "Ligar a atendente".)
