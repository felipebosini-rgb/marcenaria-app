# Ficha de medição

A ficha de medição guarda, por cômodo, as medidas tiradas na obra: paredes, alturas, vãos, pontos (água, esgoto, tomada), obstáculos, fotos e notas. Com as medidas, o sistema faz as contas que pegam erro de trena antes do corte: o esquadro do cômodo, o vão mínimo, o pé-direito mínimo e a soma dos trechos de cada parede.

**Estado atual:** o servidor já guarda a ficha (`coleção medicoes`), confere cada gravação e protege as fotos. As regras e as contas estão em `servidor/medicao.js`, testadas em `tools/teste-medicao.js`; o servidor, em `tools/teste-medicao-servidor.js`. **A tela de medir existe** (no sistema do escritório, também no celular, botão Medição no cartão do projeto): a pessoa cria o cômodo (nome, acabamento, quatro paredes ou outra forma), mede as paredes A a H, as diagonais, as alturas do piso ao teto (até 3), os vãos (porta, janela ou vão livre), os pontos (água, esgoto, tomada) e os obstáculos, escreve anotações e tira fotos com legenda (até 40 por cômodo). Cada valor é gravado ao sair do campo; sem internet, fica na fila do aparelho. Ainda não estão na tela: conferir, excluir cômodo e imprimir. A tela do escritório para conferir vem depois.

## Servidor: como a ficha chega e o que o servidor faz

- **Gravação:** por `POST /api/op` com `coll: 'medicoes'`. O servidor não aceita `delete` (403: o cômodo se exclui marcando `excluido`, e se apaga de vez pela rota abaixo). `set` em documento que já existe não apaga item; `update` em documento inexistente dá 404.
- **Id:** cômodo novo tem 10 letras minúsculas ou números (`^[a-z0-9]{10}$`), o mesmo formato do `novoId` da tela. Cômodo que já existe (inclusive importado com outro id) aceita o id dele, de até 64 letras, números, `_` e `-` (`^[A-Za-z0-9_-]{1,64}$`). Id novo fora do formato dá 400.
- **Projeto:** o cômodo só nasce num projeto que existe (422 `projeto`). Um projeto aceita até 40 cômodos.
- **Fotos:** foto de item tem de existir no servidor (422 `foto` se não existir). Ver a seção de fotos abaixo.
- **Sem mudança:** uma gravação que não muda nada devolve 200 com a mesma versão `v` do documento, e a chave de operação fica guardada (vale também depois de religar).
- **Chave de operação:** a mesma chave duas vezes devolve a resposta guardada com `X-Op-Repetida: 1`.
- **Autor e data:** `criadoEm`, `criadoPor`, `estado`, `rev`, `em` e `por` vêm sempre do servidor; o que a tela mandar nesses campos é ignorado.

### Rotas de conferência (`POST /api/medicao/<ação>`)

Corpo sempre com `chave` (formato de chave de operação) e `id` (letras, números, `_` e `-`, até 64 caracteres: o formato do id acima, sem exigir que o cômodo exista). Chave ou id mal formados (com ponto, barra, vazio, número ou mais de 64 caracteres) dão 400 `pedido`. Id bem formado que não existe dá 404 `nao_encontrado`. Ação desconhecida dá 404 `rota`. A chave fica ligada ao alvo `medicao-<ação>/<id>`: a mesma chave em outro alvo dá 409 `chave_repetida`.

| Rota | Corpo | Resposta |
|---|---|---|
| `conferir` | `v` (versão que a pessoa viu), `ressalvas` | `{ ok, id, estado }` e `medicao` (o documento). `estado` é `conferida`, `conferida_ressalva` ou `nao_conferida`. |
| `desfazer` | `motivo` (obrigatório) | igual ao `conferir` |
| `apagar` | `v` (versão que a pessoa viu) | `{ ok, id }`. Só administrador na nuvem, ou o computador do servidor. |

- `conferir` refaz as contas no servidor. Cada conta que pede ressalva (diagonal que não fecha, trechos que não somam, paredes não acabadas, conflito de medida) precisa de uma ressalva escrita com pelo menos 10 letras; sem ela, 422 `ressalva` com a lista `contas`. A tolerância vem de `config.geral.medicaoTolerancia` (5 mm se faltar ou for inválida).
- Versão diferente da atual em `conferir` ou `apagar`: 409 `versao`.
- Mudar medida numa ficha conferida volta a ficha para "não conferida" e grava a linha `voltou` no histórico (no mesmo lote).
- `desfazer` sem motivo: 422 `motivo`.

## Quem vê

- **Escritório** (sessão na nuvem, ou o computador do servidor): vê a coleção inteira (`medicoes: () => true` em `servidor/vista.js`). Não há dinheiro na ficha. Na instalação local, outro computador com a chave do escritório também é escritório: vê as medições, mas não apaga de vez (`apagar` dá 403 `so_admin`).
- **Celular da obra** (chave de campo): não recebe a coleção em `/api/all` nem em `/api/changes`; `/api/op` e as três rotas de conferência dão 403 (`so_escritorio`).
- **Foto de medição no celular da obra:** `GET /blob/<nome>` dá 403 quando a foto está em alguma medição e em nenhum projeto. Foto que também está em um projeto continua saindo.

## Fotos: apagar e limpeza

- `POST /api/foto` aceita a chave de envio (`x-op` ou `?xop=`): a mesma chave dá o mesmo nome e a repetição devolve a foto já gravada (`X-Op-Repetida: 1`), sem gravar outra; chave usada com outro conteúdo dá 409 `chave_repetida`.
- `DELETE /api/foto/<nome>` dá 409 enquanto a foto estiver em um projeto ou em um item de medição não apagado (inclusive de cômodo excluído).
- Apagar um item de foto só marca o item e libera a foto. O arquivo só vai para a lixeira quando a tela pede `DELETE /api/foto`, ou quando o cômodo ou o projeto é apagado.
- **Apagar de vez um cômodo** (`/api/medicao/apagar`): o documento sai e as fotos dele (inclusive as de itens apagados) vão para a lixeira, se nenhum projeto nem outro cômodo as usa. A lixeira guarda 30 dias.
- **Excluir o projeto:** os cômodos dele (inclusive os excluídos) saem no mesmo lote do projeto, e as fotos deles seguem a mesma regra de lixeira.
- A cópia no backup externo não some com a lixeira: ver a seção 4.10 do plano (LGPD).

## Medidas e unidade

- Todas as medidas são em **milímetros inteiros** (1 a 100000). Zero só nos campos em que faz sentido (distância até a parede, peitoril, ralo no piso).
- Texto, decimal, negativo ou valor fora desses limites é recusado com erro 422 dizendo o campo.
- Parede tem três comprimentos: a 1 m do piso, junto ao piso e junto ao teto. O vão mínimo é o menor dos três.

## Por que medir as duas diagonais

Quatro paredes não dizem a forma do cômodo: um quadro de quatro varetas pode deitar para o lado sem mudar nenhuma vareta. Uma diagonal prende o quadro, e com as quatro paredes e uma diagonal a forma fica definida.

A segunda diagonal serve de prova. Exemplo da cozinha: paredes A 3520, B 2610, C 3520 e D 2600, e diagonal 1-3 de 4410. Com essas cinco medidas, a diagonal 2-4 deveria medir 4347,95. Se a pessoa anotar 4348, a prova fecha. Se anotar 4400, a prova não fecha e o sistema avisa para conferir: alguma medida está errada.

Com as duas diagonais medidas, o sistema também mostra a diferença entre elas e o desvio de cada canto em relação ao esquadro. Diagonais iguais não bastam: um trapézio tem as duas diagonais iguais e cantos fora de 90 graus. Por isso o sistema também calcula quanto cada canto se afasta do esquadro, e avisa quando algum passa da tolerância (5 mm por padrão), mesmo com uma diagonal só. O aviso diz o maior desvio, o canto e a parede.

## Conferida, conferida com ressalva e não conferida

- **Não conferida:** a ficha foi medida, mas ninguém confirmou. É o estado inicial, e volta para ele sempre que uma medida muda depois da conferência: criar, apagar ou restaurar item de medida (parede, diagonal, altura, vão, ponto, obstáculo), mudar a forma, as paredes ou o acabamento. Não voltam: fotos, notas, observação, descrição, onde está a altura, legenda, nome e ordem do cômodo, e excluir o cômodo.
- **Conferida com ressalva (amarelo):** conferida, mas com alguma coisa escrita pelo conferente (por exemplo, "falta o azulejo", ou "sem a segunda diagonal"). Ressalva não é ficha pronta.
- **Conferida (verde):** conferida sem ressalva. Só ela deve travar a medida para cortar, na fase seguinte.

Para conferir, a ficha precisa de pelo menos uma altura e das paredes necessárias para a forma do cômodo. Avisos que pedem ressalva (paredes não acabadas, diagonal que não fecha, trechos que não somam, conflito entre celulares numa medida) só saem da conferência com um texto escrito de pelo menos 10 letras. Para cada aviso, vale a primeira ressalva válida.

## Dois celulares sem rede

Dois aparelhos podem medir o mesmo item sem rede. Cada gravação leva a revisão que a tela viu e um número do aparelho. O conflito é **por campo**: cada campo guarda quem gravou o valor atual dele (aparelho, quem, quando). Se uma gravação atrasada, de outro aparelho, muda um campo que já tinha valor, o valor novo vale e o anterior vai para a lista `antes` do item, com o nome do campo, o valor antigo, quem e quando o gravou. Cada campo guarda no máximo 5 valores anteriores, os mais recentes.

Preencher campo vazio não é conflito. Gravar o mesmo valor não muda nada. Duas gravações seguidas do mesmo aparelho, com a mesma revisão vista, também não são conflito. Uma linha de `antes` com o mesmo valor que o campo tem hoje também não é conflito: não aparece como conflito, mas continua guardada. A gravação nunca é recusada por conflito. A tela mostra o valor que ficou e o do outro celular. Ainda falta dizer quem e quando, e o botão para escolher; a escolha tirar a linha de `antes` também ainda não existe. O `tools/teste-medicao-tela.js` confere só que o valor do outro aparelho fica em `antes`.

Quando um apagar chega atrasado e o item tem medida que quem apagou não viu (um campo mudou por outro aparelho depois da revisão vista, ou há linha de `antes` mais nova que ela, que não seja de apagado), o item continua vivo e o apagar vai para `antes`. Se o apagar já está lá, não se põe outro. Apagar com a revisão atual apaga de verdade. Quando uma medida atrasada chega em item que outro aparelho apagou, o item volta e o apagado vai para `antes`. Foto apagada não volta, nem quando chega legenda nova.

**Cômodo excluído.** Quem exclui manda, junto com o pedido, `vistos` (a revisão que viu de cada item) e o seu aparelho. Esses dois dados não são gravados. Se algum item vivo tem medida que essa pessoa não viu, o cômodo sai excluído com `chegouDepois` verdadeiro, para o conferente saber que há medida de outro aparelho que quem excluiu não viu. Sem `vistos`, conta cada item que outro aparelho gravou; sem aparelho válido, conta todo item gravado. Medida que chega depois de excluído também põe a marca.

## Limites

- A tela para em **200 itens** e **40 fotos** por cômodo, e mostra um aviso.
- A tela para em **20 cômodos** por projeto e avisa que ele já tem 20 (o servidor aceita 40).
- O servidor só recusa quando entra item novo (o total de itens cresce) e a ficha passa do dobro: mais de 400 itens não apagados, mais de 80 fotos não apagadas ou mais de 1000 itens contando os apagados. Para os 400 itens e as 80 fotos, a recusa só vale quando o item novo entra vivo (no caso da foto, quando é foto viva): um item novo que já nasce apagado é aceito mesmo com 400 vivos, e uma parede nova é aceita numa ficha que já tem 81 fotos. Medir de novo um item apagado não é recusado por isso, mesmo com 400 itens vivos.
- Um projeto aceita até 40 cômodos; acima disso, a criação é recusada.
- Gravação que só edita item existente nunca é recusada por limite.

## A fila do aparelho

Medida e foto feitas sem internet ficam na fila do aparelho (`web/shim.js`) até o servidor confirmar. A fila é de todo o sistema; estas são as regras da ficha:

- **Número do aparelho:** 16 letras minúsculas ou números, sorteado uma vez e guardado no aparelho. Vai em toda gravação (`aparelho`), e o servidor usa para decidir conflito. Não aparece na tela.
- **Só o que mudou:** a fila leva só os campos que mudaram em relação à cópia que o aparelho tem (comparação por valor), mais `t`, `revVista`, `aparelho` e `medidoEm`; em diagonal, também `de` e `ate`; em vão e ponto, o `tipo` só se mudou ou se a cópia ainda não tem `rev`. Item que não está na cópia, ou que está apagado, manda tudo o que a tela mandou. `rev`, `em`, `por`, `origem` e `antes` que a tela mandar nunca contam como mudança.
- **Revisão vista:** `revVista` é a que a tela mandou; sem ela, o `rev` do item que veio na gravação; sem ele, o `rev` da cópia. É ela que o servidor compara para achar conflito.
- **Cômodo excluído:** a gravação leva `vistos` (a revisão vista de cada item) e `aparelho`, para o servidor saber o que quem excluiu não viu.
- **Foto primeiro:** a foto vai para o aparelho e para a fila antes de a tela gravar o item. Enquanto ela não subiu, o item leva o nome provisório `tmp-`; quando a foto sobe, a fila troca pelo nome do servidor. Se o aparelho não guardar a foto (sem espaço), ela só sobe direto, com rede; sem rede, a tela recebe o erro e nada entra na fila. Se o estado da fila não gravar, a foto fica no aparelho e o aviso de espaço aparece uma vez por abertura da tela.
- **Sem internet na nuvem:** a tela normal do sistema na nuvem também usa o service worker (`web/sw.js`): depois de uma abertura com internet, ela abre e recarrega sem rede, com a mesma fila do aparelho. As permissões da última sessão ficam guardadas no aparelho só para desenhar a tela; o servidor confere cada pedido. Com a sessão vencida ou depois de sair, a cópia não aparece até entrar de novo.
- **Foto que não vai subir:** recusada, sumida do aparelho ou apagada antes de subir. O item dela sai da ficha da medição (e de toda gravação do mesmo cômodo na fila) e a tela avisa. Foto recusada continua guardada no aparelho.
- **Recusa definitiva (4xx) de medição:** a gravação sai da fila e vai para "Não aceitos", com um aviso. Fotos com nome do servidor que só ela citava vão para a lixeira. Se o cômodo ou o projeto não existe mais, todas as gravações do cômodo na fila viram uma entrada só em "Não aceitos", com um aviso só.
- **Cópia igual ao servidor:** quando uma mudança de outro aparelho chega enquanto a gravação ainda espera, ou quando o servidor não muda nada, a tela pede o cômodo de volta ao servidor (uma vez) e só troca a cópia quando não há gravação do cômodo na fila.
- **Campos do cômodo:** a gravação leva só os campos que mudaram. Exceção: cômodo sem `v` (criado sem rede e ainda não confirmado pelo servidor) leva todos os campos que a tela mandou. O `acabamento` leva só os subcampos que mudaram (sem `v`, leva inteiro).
- **Texto vazio:** `''` em campo de item vale "sem valor", como no servidor.
- **Item sem `t` fora da cópia:** não entra na fila (o servidor recusaria a gravação inteira). Se nada sobra, a gravação não vai.
- **Vão e ponto sem `rev` na cópia:** o `tipo` vai sempre, o da tela ou o da cópia.
- **Linhas de `antes` resolvidas:** quem tira é a cópia do aparelho, não a fila. A cópia tira só as linhas com `rev` menor ou igual à revisão vista (rev que não é inteiro vale 0), como o servidor; a fila leva só os campos `resolvido`.
- **Ler o que está guardado:** erro na leitura do estado é tentado de novo 3 vezes (300 ms entre elas, reabrindo o banco). Se continuar, a tela não grava o estado nesta abertura, avisa para fechar e abrir de novo, e o que está no disco fica intacto.
- **Foto que não se lê:** a leitura de uma foto que dá erro 10 vezes seguidas tira a foto da ficha (vai para "Não aceitos" com o motivo "foto ilegível neste aparelho"); o arquivo continua no aparelho. Se o banco também não lê o estado, a fila espera e o banco é aberto de novo.
- **Aviso de espaço:** aparece uma vez por abertura da tela. Se o estado não grava, a foto fica no aparelho e sai na primeira gravação do estado que der certo. Sem banco nenhum, o aviso diz que o navegador não guarda dados.
- **Buscar de novo:** o pedido de `/api/all` tem 60 s. Depois de falha, espera 30 s, 1 min e 5 min (teto) antes de tentar de novo; sucesso zera a espera.
- **Limite:** foto apagada cuja resposta de envio se perdeu fica no servidor sem dono. O aparelho só sabe que ela foi apagada quando o envio responde, então o arquivo não vai para a lixeira nesse caso.

## Conferência na tela e a cópia das contas

A ficha mostra as contas que o servidor faz: vão mínimo por parede, altura mínima, esquadro pelas diagonais, fresta de canto e os avisos de trecho, de diagonal e de conflito. Quem conta é o servidor. A tela guarda uma cópia do trecho de `servidor/medicao.js` entre `@@MEDICAO-INICIO@@` e `@@MEDICAO-FIM@@`, dentro de `medContas` em `web/index.html`, byte a byte. A cópia nasce no servidor: quando mudar lá, copie para cá. `tools/teste-medicao.js` compara as duas (C1: o trecho é igual; C2: as duas dão o mesmo resultado em vários cômodos de exemplo).

- O botão do topo, "N avisos de conferência", conta só diagonal que não fecha e trechos que não somam. Conflito entre dois celulares e o acabamento de paredes e piso são texto comum e não contam.
- Com medidas de parede ou diagonal por salvar, a escolha "Onde estão as medidas das paredes?" fica travada até a pessoa resolver.
- O esquema (A em cima, B à direita, C embaixo, D à esquerda, cantos 1 a 4, diagonais tracejadas) aparece só em cômodo de quatro paredes, inclusive no croqui.
- No croqui (medidas no desenho do Axiordos) os campos de parede e de diagonal saem da ficha, mas as medidas já digitadas ficam guardadas e voltam se a pessoa trocar de novo.
- Quando a diagonal não fecha, a tela não mostra o desvio de esquadro nem a fresta.
- A tela lê a tolerância em `config/geral.medicaoTolerancia` (padrão 5 mm, de 1 a 30). Ainda não há tela de Configurações para mudá-la: isso é da próxima rodada.

## O que a ficha NÃO promete

- A prova não pega erro pequeno numa parede só. Se a parede errada tem um erro pequeno, a diagonal pode continuar fechando.
- A ficha não substitui conferir no local, principalmente com a obra em andamento: medida com azulejo ou gesso ainda não colocado serve para orçar, não para cortar.
- Cômodo que não tem quatro paredes (forma "outra" ou croqui) não tem conta de esquadro: o sistema não calcula esquadro para ele e, por enquanto, não mostra aviso sobre isso. Esse cômodo não tem prova.
- A folga para cada parede ou vão é da marcenaria, não do sistema.
