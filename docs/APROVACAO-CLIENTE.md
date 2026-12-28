# Aprovação do cliente (pedido de aprovação nº N)

Status: parte 1a (servidor), com a correção de resposta anulada, parte 1b (tela em Arquivos do projeto, descrita abaixo), parte 2 (envio ao cliente pelo WhatsApp comum, janela "Enviar ao cliente"), parte 3 (avisos antes da produção, selo no cartão e banner no quadro do Axiordos, descritos em "Avisos antes da produção") e parte 4 (foto da conversa na resposta e pessoas que podem responder, descritas em "A tela"). O pedido nasce e muda pelas rotas `/api/aceite`; a tela só chama essas rotas.

## O que é

Um pedido de aprovação é o registro de que o escritório mandou ao cliente um conjunto de arquivos do projeto para ele aprovar, e de qual versão do desenho estava guardada naquele momento. Quando o cliente responde, a resposta fica registrada no pedido, junto de quem respondeu, por qual canal e com a data que ele informou.

Código: `servidor/aceite.js` (regras puras) e as rotas `/api/aceite/*` em `servidor/server.js`. A coleção é `aceitesCliente`, só o servidor grava (`SO_SERVIDOR`).

## A tela (Arquivos do projeto)

- Onde: em Arquivos do projeto, o bloco "Aprovação do cliente" fica logo abaixo do quadro do Axiordos e acima da lista de arquivos. Sem permissão de escrita, aparecem a linha de estado e o histórico.
- Linha principal, pelo pedido que vale (o de maior número não cancelado nem anulado): "O cliente ainda não aprovou este projeto.", "Pedido nº N aguardando resposta, fechado em DD/MM às HH:MM por Fulano." (com envio anotado: "Pedido nº N enviado em DD/MM às HH:MM, aguardando resposta."), "Aprovado pelo cliente em DD/MM, pedido nº N." ou "O cliente pediu mudança no pedido nº N.".
- Botões: **Pedir aprovação** (ou **Fechar outro pedido** se já há pedido); com pedido aberto, **Enviar ao cliente** (o principal enquanto não há envio anotado), **Fechar outro pedido** comum, **Registrar resposta** e **Cancelar pedido**; com aprovado ou mudança, **Anular resposta**; se o último pedido foi anulado, **Registrar a resposta certa**. "Anular resposta" só aparece para administrador na nuvem; no computador do servidor, aparece sempre, e o servidor responde quem pode.
- Janela "Pedir aprovação": marca até 10 arquivos PDF, JPG, PNG ou WebP; escolhe a versão do desenho ou confirma "Fechar sem desenho"; pode mostrar o valor ao cliente; o destinatário é o cliente do cadastro; observação de até 300 letras. Alerta, sem bloquear, se uma imagem é mais antiga que a versão escolhida. Na confirmação, a janela diz que, depois de fechar, use Enviar ao cliente para mandar a mensagem e os arquivos.
- Quem mais pode responder (opcional, na mesma janela "Pedir aprovação", depois da observação): até 3 pessoas além do cliente. Cada linha tem nome (até 80 letras), vínculo (Cônjuge, Arquiteto ou Outro) e telefone (opcional, até 40 letras), e o botão "Tirar" remove a linha. Sem nome ou sem vínculo, a janela não fecha o pedido e diz o que falta. A confirmação lista essas pessoas em "Para", com vínculo e telefone. O cliente do cadastro entra sozinho, e o servidor confere tudo de novo.
- Janela "Enviar ao cliente" (id aceite-envio), aberta por **Enviar ao cliente** no pedido aberto:
  1. **Mande os arquivos:** lista com **Baixar** em cada arquivo do pedido. **Compartilhar arquivos** aparece só quando o navegador deixa (navigator.canShare); os arquivos são buscados ao abrir a janela, se somarem até 50 MB. Falha na busca: a frase "Não deu para preparar o compartilhamento. Baixe os arquivos." e nenhum botão. No computador, a janela diz "Baixe e arraste para a conversa do WhatsApp.".
  2. **Mande a mensagem:** o texto do pedido, com **Copiar mensagem** e **Abrir WhatsApp** (com o telefone da pessoa escolhida; sem telefone, a pessoa escolhe o contato). Texto acima do limite do link: copia e avisa.
  3. **Anote o envio:** "O sistema não envia sozinho." **Marcar como enviado** grava um envio em `/api/aceite/enviado` (a janela continua aberta, com o envio na lista); havendo um, o botão diz **Marcar outro envio**. Cada envio guarda quando, quem anotou, para quem e o número; ficam os 20 últimos.
  Quem recebe é uma das pessoas do pedido (o cliente e até 3 outras). Sem resposta do servidor, o clique seguinte usa a mesma chave e não grava duas vezes; se a sincronização já mostrou esse envio, a janela diz "Este envio já estava anotado. Se mandou de novo, marque outra vez." e não grava outro. Enquanto a resposta estiver perdida, a janela não troca a chave; só 200, 400, 409 e 422 a trocam. Depois de um envio anotado, Marcar fica desligado por 1,5 s (clique duplo não grava dois envios). O botão **Voltar aos arquivos** fecha a janela e abre a lista de arquivos do projeto; Esc e clique fora também fecham. Se o pedido deixa de estar aberto, a janela avisa e desliga Compartilhar, Abrir WhatsApp e Marcar. Sem conexão, Marcar fica desligado; Copiar continua.
- Janela "Registrar resposta": aprovou ou pediu mudança; quem respondeu (pessoa do pedido ou "Outra pessoa"); por onde; dia e hora; texto do cliente; duas confirmações antes de registrar. Quem respondeu pode ser uma das pessoas do pedido ou "Outra pessoa" (nome, vínculo e telefone opcional). Quem não está na lista do pedido fica marcado como fora da lista: na caixa "Antes de iniciar a produção", a primeira linha de qualquer aprovação (verde ou não) ganha a frase "Quem respondeu não estava na lista do pedido.", sem mudar a cor nem o selo. A mesma frase aparece no banner do quadro do Axiordos, quando ele mostra essa aprovação.
- Foto da conversa (no registro): pelo WhatsApp, anexe a foto da conversa (JPG, PNG, WebP ou PDF) ou escreva por que não tem, em até 200 letras. Sem uma coisa nem a outra, a tela não registra. Nos outros canais a foto é opcional, e o rótulo diz "(opcional)". Recorte a imagem para mostrar só a conversa deste pedido; só o escritório vê o arquivo. Depois do registro, a foto fica guardada com o pedido e não pode ser apagada (409).
  - A foto só sobe quando a pessoa toca em Registrar, antes da resposta. Se o registro é recusado (400, 403, 404, 409 ou 422), a tela apaga em silêncio o arquivo que acabou de subir e mantém a foto na janela para a nova tentativa.
  - Sem resposta do servidor ou erro 5xx, o arquivo não é apagado: a nova tentativa usa o mesmo arquivo e a mesma chave, e não grava duas vezes.
  - Se a janela fecha enquanto a foto sobe, o arquivo que subiu é apagado, nada é registrado e aparece o aviso: "A resposta do pedido nº N não foi registrada: a janela foi fechada antes de a foto terminar de subir." Se a subida falhou com a janela já fechada, o aviso é "A resposta do pedido nº N não foi registrada: a foto não subiu."
  - Se o pedido muda antes do clique em Registrar, a foto não sobe: se a versão mudou, a janela diz "Este pedido mudou. Confira e registre de novo." e passa a usar a versão nova; se o pedido já não aceita resposta, a janela mostra o aviso de estado.
  - Se o pedido muda enquanto a foto sobe (o estado ou a versão do pedido, por exemplo porque alguém anotou um envio), o arquivo que subiu é apagado e nada é registrado. Se ele ainda aceita resposta, a janela diz "Este pedido mudou enquanto a foto subia. Confira e registre de novo."; se o pedido já não aceita resposta, a janela mostra o aviso de estado.
  - Enquanto a foto sobe, os campos da janela ficam desligados. O que foi digitado continua na janela, também se a subida falhar.
  - Foto órfã: se falta algo para registrar depois da subida, a tela apaga a foto e a nova tentativa sobe de novo. Com a janela aberta, se o pedido deixa de aceitar resposta depois da subida, a foto que já subiu também é apagada (se ela já entrou em um pedido, o servidor recusa apagar).
  - Tirar ou trocar uma foto já enviada apaga o arquivo antigo. Se ele já está preso a um pedido, o servidor recusa (409) e a tela não mostra erro por isso.
- Em 409 (o projeto, o pedido ou o valor mudaram): a janela mostra a mensagem, relê o estado e mantém o que está marcado ou digitado. O que não existe mais sai da lista com aviso. Enquanto espera o dado novo (até 8 s), cada aviso de dado relê o estado, e o botão de enviar fica desligado com "Atualizando…" até o dado mudar ou acabar o prazo.
- Sem resposta do servidor ou erro 5xx: "Sem resposta do servidor. Clique de novo: não fecha duas vezes." Nas janelas de resposta, cancelamento e anulação, a mensagem é "não grava duas vezes". Com a janela já fechada: "Não deu para confirmar se foi gravado. Abra os arquivos do projeto e confira." O clique seguinte reenvia a mesma chave de operação; o servidor devolve o que já foi gravado. Nas janelas de resposta e de motivo, o botão desliga se a sincronização já trouxe a gravação.
- Sem conexão: botões desligados e "Sem conexão com o servidor. Isto só funciona com conexão." Nada entra em fila.
- Anexo que está em algum pedido não tem o "×" e mostra "No pedido nº N" (o maior).
- Histórico: bloco "Histórico (N)", do pedido mais novo para o mais antigo, com quem respondeu, por onde, quando, cancelamento, anulação e respostas anuladas. A foto da conversa aparece como "Foto da conversa", com o link "Ver" (abre em outra aba); sem foto, "Sem foto da conversa: motivo." ou "Sem foto da conversa.". Quem mais pode responder aparece em "Também podem responder: ...".

O pedido de aprovação também mostra o aviso da medição (cômodo não conferido ou com ressalva), sem bloquear; ver `docs/MEDICAO.md`.

## Avisos antes da produção

Código: `web/partes/aceite-situacao.js`, trecho `/*@@ACEITE-INICIO@@ ... @@ACEITE-FIM@@*/` (função pura `aceiteSituacao`). Conferido por `node tools/teste-aceite-avisos.js` (rodar também com `TZ=America/Sao_Paulo` e `TZ=UTC`).

- Caixa única "Antes de iniciar a produção", da janela "Orçamento aprovado" (também pelo botão de avançar) e do formulário do projeto quando a etapa sai de orçamento. Cada linha tem `data-aviso` (`custo`, `aceite`, `aceite-valor`, `aceite-paralelas`, `medicao`). A linha do custo só aparece para quem pode gravar e tem a permissão de custo; a da aprovação aparece para quem pode ver o projeto, desde que a lista de aprovações esteja carregada.
- Nada bloqueia: a caixa avisa e a produção começa do mesmo jeito. Sem a lista carregada, a caixa não afirma "Não há aprovação". Enquanto este aparelho nunca recebeu a lista completa do servidor (primeira abertura, ou cópia antiga sem a coleção), a caixa e o selo não falam da aprovação. Sem conexão, com cópia completa, valem os dados da última vez que o aparelho conversou com o servidor.
- Linhas, pelo pedido que vale (o de maior número que não foi cancelado nem anulado):
  - sem pedido: "Não há aprovação do cliente registrada.";
  - aberto: "O pedido nº N ainda não foi respondido.", com " O último aprovado é o nº M." se há aprovado antigo;
  - mudança: "O cliente pediu mudança no pedido nº N.", com " O último aprovado é o nº M." ou " Não há pedido aprovado.";
  - aprovado sem desenho: "Aprovado pelo cliente em DD/MM, pedido nº N, sem desenho do Axiordos. O sistema não consegue conferir a versão.";
  - aprovado com o mesmo desenho: "✓ Aprovado pelo cliente em DD/MM, pedido nº N. O desenho é o mesmo." (linha verde, a caixa fica verde);
  - aprovado com desenho diferente. As frases saem nesta ordem, e vale a primeira que se aplica (X é a data de envio do desenho aprovado e Y a do desenho atual; no mesmo dia, saem com a hora):
    1. outro projeto: o `idProjeto` da versão aprovada e o da atual são diferentes, e os dois não estão vazios. "O desenho atual é outro projeto do Axiordos (aprovado: o de X; atual: o de Y). Confira qual vai para a produção.". Vale antes das outras;
    2. o que vale hoje é mais antigo que o aprovado: "O desenho que vale hoje é mais antigo que o aprovado (aprovado: o de X; atual: o de Y). Confira qual vai para a produção.";
    3. salvo de novo depois da aprovação: só se a versão atual foi enviada depois da resposta do cliente. "O desenho foi salvo de novo depois da aprovação (aprovado: o de X; atual: o de Y). Confira se algo que o cliente viu mudou.";
    4. mais novo que o aprovado, mas enviado antes da resposta do cliente: "O desenho atual é mais novo que o aprovado (aprovado: o de X; atual: o de Y). Confira se algo que o cliente viu mudou.".
    5. datas ausentes, inválidas ou iguais (enviadoEm empatado), sem cair em outra frase acima: "O desenho atual é diferente do aprovado. Confira qual vai para a produção.". "Mais antigo", "salvo de novo" e "mais novo" só saem com as duas datas válidas e diferentes (e, no "mais novo", a atual é a maior);
    Sem versão atual no Axiordos: "O desenho aprovado não é mais o atual do projeto. Confira qual vai para a produção.".
  - Valor: com o pedido que vale aprovado e o valor mostrado diferente do valor do projeto, "O cliente aprovou R$ X e o projeto está em R$ Y.". Pedido que não mostrou valor não gera a linha.
  - Versões paralelas esperando escolha: "Há duas versões do desenho esperando escolha." (ou "Há N versões..."), com ou sem pedido.
- "Mesmo desenho" quer dizer: a mesma versão atual, ou o mesmo `idGravacao`, ou o mesmo `sha256` (campo não vazio).
- Botão "Abrir Arquivos" só na primeira linha da aprovação que não está verde. Ele abre a lista de arquivos do projeto e, havendo alteração não salva na janela, pergunta antes.
- Selo no cartão do projeto (orçamento, produção e instalação; não aparece em finalizado nem no celular da obra): "Aguardando cliente", "Cliente pediu mudança", "Aprovado pelo cliente" (verde) ou "Aprovado pelo cliente: conferir" (quando o desenho ou o valor é outro).
- Banner "warn" no quadro "Projeto do Axiordos" quando o pedido que vale está aprovado com desenho diferente: a mesma frase da caixa, com a frase de quem respondeu fora da lista quando ela vale para o pedido.
- Dado novo de aprovação ou do Axiordos com a caixa na tela redesenha só a caixa e o quadro; o que foi digitado no formulário fica como está.
- Caixa do formulário do projeto (`#w-avisos`): aparece com o projeto gravado em orçamento e a etapa escolhida fora de orçamento. As linhas usam o valor digitado no campo Valor (R$), lido como o `subProjeto` lê: campo vazio ou inválido não tem valor, e a linha do valor não aparece. Digitar no campo Valor redesenha a caixa (evento `input`, sem esperar o foco sair), para o botão Salvar não sair do lugar no meio do clique. Na janela "Orçamento aprovado", a caixa (`#w-avisos`) é desenhada ao abrir a janela e segue o mesmo redesenho. A caixa também volta quando chega dado novo de aprovação, de projetos ou de custos, mesmo que tenha ficado escondida e vazia. Voltar a etapa para orçamento esconde a caixa.
- "Voltar etapa" (de produção para orçamento ou instalação para produção) não mostra esses avisos: a produção já foi iniciada.

## Estados

| Estado | Quando | Prende a versão do desenho |
|---|---|---|
| `aberto` | ao fechar o pedido | sim |
| `aprovado` | resposta de aprovação registrada | sim |
| `mudanca` | cliente pediu alteração | não |
| `cancelado` | cancelado pelo escritório, ou substituído por um pedido novo | não |
| `anulado` | a resposta registrada foi anulada (só administrador) | não |

Um pedido sai de `aberto` para `aprovado` ou `mudanca` (resposta registrada), ou para `cancelado` (cancelado pelo escritório, ou substituído por um pedido novo). `aprovado` e `mudanca` vão para `anulado`. `cancelado` não volta. `anulado` volta a ter resposta só pela correção descrita em "Corrigir uma resposta anulada".

Resposta do canal WhatsApp exige comprovante (foto da conversa) ou motivo de não ter: sem os dois, o servidor recusa com 422 e a mensagem "Anexe a foto da conversa ou escreva por que não tem.". Só espaços não contam. O motivo leva até 200 letras (422 com "O motivo de não ter comprovante leva até 200 letras."). Nos outros canais o comprovante é opcional. A regra vale também na correção de pedido anulado.

## O que fica registrado

- Número `n` do pedido por projeto (cancelados e anulados contam: o número nunca se repete).
- Arquivos marcados, com sha256 e tamanho calculados pelo servidor no momento do fechamento.
- Versão do desenho (`desenho`), com o sha256 e as datas do `.axarq`; `null` quando o projeto não tem desenho guardado e o pedido foi fechado assim de propósito.
- Pessoas do pedido (até 4, contando o cliente), envios e o texto da mensagem gerado pelo servidor.
- Valor do projeto, só quando o pedido mostra o valor.
- Resposta: quem respondeu, vínculo, canal, data informada (com fuso), texto do cliente, se foi transcrito de áudio, e o comprovante (arquivo da conversa, com sha256) ou o motivo de não ter comprovante.
- Respostas anuladas (`respostasAnuladas`), da mais antiga para a mais nova: a resposta errada e a anulação (quem, quando, motivo).
- Quem fez cada passo (`criadoPor`, `registradoPor`, `por`) e quando (`criadoEm`, `registradoEm`).

## Qual pedido vale

**Qual pedido vale como aprovação:** o de maior número que não foi cancelado nem anulado, e só se ele estiver aprovado. Exemplo: nº 1 aprovado e nº 2 anulado, vale o nº 1.

**Último pedido (para fechar e corrigir):** o de maior número que não foi cancelado; o anulado conta. Ele é o que a tela confere no fechamento (`ultimoVisto`: id e estado) e o único que aceita a correção de uma resposta anulada. Um pedido novo, quando fechado, cancela o aberto que estava no projeto e solta a versão dele. `aceite.ultimo()` não serve para o aviso de produção, porque devolve o anulado também.

## Corrigir uma resposta anulada

Quando alguém registra uma resposta por engano e o administrador anula, a resposta certa entra no próprio pedido, se ele for o último do projeto (ver "Último pedido (para fechar e corrigir)"):

- o pedido anulado aceita `/api/aceite/resposta` com as mesmas regras de sempre (data, canal, confirmações, comprovante);
- a resposta errada não se perde: vai para `respostasAnuladas`, com a anulação; `anulado` volta a `null`;
- se o pedido corrigido é `aprovado` e tinha versão do desenho, a versão é presa de novo no mesmo gravar. Se essa versão já não está mais guardada no projeto do Axiordos, a resposta dá 409 `versao_sumiu` ("A versão do desenho deste pedido não está mais guardada. Feche um pedido novo e peça a resposta do cliente nele.") e nada muda;
- se o projeto já tem pedido mais novo que não está cancelado, a resposta do anulado dá 409 `estado` e nada muda. A mensagem depende do estado desse último pedido: se estiver aberto, "A resposta do pedido nº N foi anulada e já existe um pedido mais novo. Peça a resposta do cliente no pedido novo, ou cancele-o para corrigir este."; se já estiver aprovado, em mudança ou anulado, "A resposta do pedido nº N foi anulada e já existe um pedido mais novo. Feche um pedido novo para registrar outra resposta.". Cancelando o pedido mais novo, a correção volta a valer;
- a mesma foto da resposta anulada pode ser usada de novo na correção (o comprovante que já está nas respostas do próprio pedido). A logo da empresa, anexo de projeto e anexo ou comprovante de outro pedido continuam recusados (422);
- `mudanca` não prende a versão.

Um pedido corrigido pode ser anulado de novo. Os comprovantes de todas as respostas (a atual e as anuladas) continuam protegidos: não se apagam (409) e não chegam ao celular da obra (403).

## Desenho preso e solto

- Fechar com versão: o pedido segura a versão escolhida no projeto do Axiordos (`seguradaPor`). A versão não some enquanto o pedido estiver preso.
- `aberto` ou `aprovado`: prende. `mudanca`, `cancelado` ou `anulado`: solta. Corrigir um anulado para `aprovado` prende de novo (ver acima).
- Apagar o projeto apaga os pedidos dele no mesmo lote. O comprovante (o da resposta e os das anuladas) e o arquivo que só o pedido ainda leva (tirado do projeto depois do pedido) vão para a lixeira. Os arquivos que seguem no projeto não são mexidos.

## Rotas (todas POST, com `chave` de operação)

| Rota | Corpo principal | Quem pode |
|---|---|---|
| `/api/aceite/fechar` | `projetoId`, `arquivos`, `versao` ou `semDesenho`, `mostraValor`, `pessoas`, `observacao`, e o que a tela viu (`ultimoVisto`: `null` ou `{id, estado}` do último pedido, em que `estado` é aberto, aprovado, mudanca ou anulado; se mudou, 409 `mudou`; `atualVista`; `valorVisto`) | quem tem acesso ao escritório |
| `/api/aceite/enviado` | `id`, `pessoa` | quem tem acesso ao escritório |
| `/api/aceite/resposta` | `id`, `v`, `tipo` (`aprovado` ou `mudanca`), `pessoa` ou `outra`, `canal`, `respondeuEm` (com fuso), `textoCliente`, `comprovante` ou `semComprovante`, e as duas confirmações | quem tem acesso ao escritório |
| `/api/aceite/cancelar` | `id`, `v`, `motivo` | quem tem acesso ao escritório |
| `/api/aceite/anular` | `id`, `v`, `motivo` | só administrador (na nuvem) ou o computador do servidor (na instalação local) |

A chave de operação (`chave`) segue o padrão de `/api/custo/fechar`: a mesma chave na mesma rota devolve a resposta guardada (`X-Op-Repetida: 1`); a mesma chave em outro alvo dá 409 `chave_repetida`.

`resposta`, `cancelar` e `anular` devolvem também `pedido` (o documento gravado). A repetida devolve o mesmo, com `X-Op-Repetida: 1`. A chave guarda só a resposta curta, nunca o documento.

O celular da obra não usa essas rotas (403) e não recebe a coleção.

## O que o registro NÃO é

- Não é assinatura, nem prova jurídica de que o cliente aprovou.
- O sistema não prova que a imagem enviada saiu daquela versão do desenho: ele guarda o sha256 do arquivo e da versão, não o que a pessoa de fato viu.
- A resposta é o que a pessoa do escritório digitou ou anexou. Se ela registrar errado, o sistema não tem como saber.

## Desfazer

- Antes de reverter esta entrega, copie o banco (`db.json` e o diário) e a pasta de arquivos.
- Revertendo tudo com pedidos gravados: os arquivos do pedido voltam a poder ser apagados, o comprovante deixa de ser barrado ao celular da obra, e excluir projeto deixa pedido sem dono.
- Por isso, com pedidos gravados, prefira desligar só as rotas `/api/aceite` e manter `emUso`, a recusa no `DELETE`, a barreira do celular, a exclusão no lote e a regra do `servidor/vista.js`.
