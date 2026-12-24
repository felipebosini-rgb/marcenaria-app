# Aprovação do cliente (pedido de aprovação nº N)

Status: parte 1a (servidor), com a correção de resposta anulada, parte 1b (tela em Arquivos do projeto, descrita abaixo) e parte 2 (envio ao cliente pelo WhatsApp comum, janela "Enviar ao cliente"). O pedido nasce e muda pelas rotas `/api/aceite`; a tela só chama essas rotas.

## O que é

Um pedido de aprovação é o registro de que o escritório mandou ao cliente um conjunto de arquivos do projeto para ele aprovar, e de qual versão do desenho estava guardada naquele momento. Quando o cliente responde, a resposta fica registrada no pedido, junto de quem respondeu, por qual canal e com a data que ele informou.

Código: `servidor/aceite.js` (regras puras) e as rotas `/api/aceite/*` em `servidor/server.js`. A coleção é `aceitesCliente`, só o servidor grava (`SO_SERVIDOR`).

## A tela (Arquivos do projeto)

- Onde: em Arquivos do projeto, o bloco "Aprovação do cliente" fica logo abaixo do quadro do Axiordos e acima da lista de arquivos. Sem permissão de escrita, aparecem a linha de estado e o histórico.
- Linha principal, pelo pedido que vale (o de maior número não cancelado nem anulado): "O cliente ainda não aprovou este projeto.", "Pedido nº N aguardando resposta, fechado em DD/MM às HH:MM por Fulano." (com envio anotado: "Pedido nº N enviado em DD/MM às HH:MM, aguardando resposta."), "Aprovado pelo cliente em DD/MM, pedido nº N." ou "O cliente pediu mudança no pedido nº N.".
- Botões: **Pedir aprovação** (ou **Fechar outro pedido** se já há pedido); com pedido aberto, **Enviar ao cliente** (o principal enquanto não há envio anotado), **Fechar outro pedido** comum, **Registrar resposta** e **Cancelar pedido**; com aprovado ou mudança, **Anular resposta**; se o último pedido foi anulado, **Registrar a resposta certa**. "Anular resposta" só aparece para administrador na nuvem; no computador do servidor, aparece sempre, e o servidor responde quem pode.
- Janela "Pedir aprovação": marca até 10 arquivos PDF, JPG, PNG ou WebP; escolhe a versão do desenho ou confirma "Fechar sem desenho"; pode mostrar o valor ao cliente; o destinatário é o cliente do cadastro; observação de até 300 letras. Alerta, sem bloquear, se uma imagem é mais antiga que a versão escolhida. Na confirmação, a janela diz que, depois de fechar, use Enviar ao cliente para mandar a mensagem e os arquivos.
- Janela "Enviar ao cliente" (id aceite-envio), aberta por **Enviar ao cliente** no pedido aberto:
  1. **Mande os arquivos:** lista com **Baixar** em cada arquivo do pedido. **Compartilhar arquivos** aparece só quando o navegador deixa (navigator.canShare); os arquivos são buscados ao abrir a janela, se somarem até 50 MB. Falha na busca: a frase "Não deu para preparar o compartilhamento. Baixe os arquivos." e nenhum botão. No computador, a janela diz "Baixe e arraste para a conversa do WhatsApp.".
  2. **Mande a mensagem:** o texto do pedido, com **Copiar mensagem** e **Abrir WhatsApp** (com o telefone da pessoa escolhida; sem telefone, a pessoa escolhe o contato). Texto acima do limite do link: copia e avisa.
  3. **Anote o envio:** "O sistema não envia sozinho." **Marcar como enviado** grava um envio em `/api/aceite/enviado` (a janela continua aberta, com o envio na lista); havendo um, o botão diz **Marcar outro envio**. Cada envio guarda quando, quem anotou, para quem e o número; ficam os 20 últimos.
  Quem recebe é uma das pessoas do pedido (o cliente e até 3 outras). Sem resposta do servidor, o clique seguinte usa a mesma chave e não grava duas vezes; se a sincronização já mostrou esse envio, a janela diz "Este envio já estava anotado. Se mandou de novo, marque outra vez." e não grava outro. Enquanto a resposta estiver perdida, a janela não troca a chave; só 200, 400, 409 e 422 a trocam. Depois de um envio anotado, Marcar fica desligado por 1,5 s (clique duplo não grava dois envios). O botão **Voltar aos arquivos** fecha a janela e abre a lista de arquivos do projeto; Esc e clique fora também fecham. Se o pedido deixa de estar aberto, a janela avisa e desliga Compartilhar, Abrir WhatsApp e Marcar. Sem conexão, Marcar fica desligado; Copiar continua.
- Janela "Registrar resposta": aprovou ou pediu mudança; quem respondeu (pessoa do pedido ou "Outra pessoa"); por onde; dia e hora; texto do cliente; duas confirmações antes de registrar.
- Em 409 (o projeto, o pedido ou o valor mudaram): a janela mostra a mensagem, relê o estado e mantém o que está marcado ou digitado. O que não existe mais sai da lista com aviso. Enquanto espera o dado novo (até 8 s), cada aviso de dado relê o estado, e o botão de enviar fica desligado com "Atualizando…" até o dado mudar ou acabar o prazo.
- Sem resposta do servidor ou erro 5xx: "Sem resposta do servidor. Clique de novo: não fecha duas vezes." Nas janelas de resposta, cancelamento e anulação, a mensagem é "não grava duas vezes". Com a janela já fechada: "Não deu para confirmar se foi gravado. Abra os arquivos do projeto e confira." O clique seguinte reenvia a mesma chave de operação; o servidor devolve o que já foi gravado. Nas janelas de resposta e de motivo, o botão desliga se a sincronização já trouxe a gravação.
- Sem conexão: botões desligados e "Sem conexão com o servidor. Isto só funciona com conexão." Nada entra em fila.
- Anexo que está em algum pedido não tem o "×" e mostra "No pedido nº N" (o maior).
- Histórico: bloco "Histórico (N)", do pedido mais novo para o mais antigo, com quem respondeu, por onde, quando, cancelamento, anulação e respostas anuladas.
- Ainda falta: avisos de produção e selo no cartão (PR 3); foto da conversa, cônjuge e arquiteto na lista (PR 4).

## Estados

| Estado | Quando | Prende a versão do desenho |
|---|---|---|
| `aberto` | ao fechar o pedido | sim |
| `aprovado` | resposta de aprovação registrada | sim |
| `mudanca` | cliente pediu alteração | não |
| `cancelado` | cancelado pelo escritório, ou substituído por um pedido novo | não |
| `anulado` | a resposta registrada foi anulada (só administrador) | não |

Um pedido sai de `aberto` para `aprovado` ou `mudanca` (resposta registrada), ou para `cancelado` (cancelado pelo escritório, ou substituído por um pedido novo). `aprovado` e `mudanca` vão para `anulado`. `cancelado` não volta. `anulado` volta a ter resposta só pela correção descrita em "Corrigir uma resposta anulada".

Até o PR 4 o servidor aceita resposta sem comprovante e sem motivo; a tela ainda não exige comprovante (PR 4).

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
